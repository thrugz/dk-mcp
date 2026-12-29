/**
 * M.A.N.O. spoke for the public dkmcp.dk server.
 *
 * Reports security events to the Skarnlabs M.A.N.O. Hub, enforces Hub IP bans and
 * runs a small decoy trap for common scanner paths (/.env, /.git/config, /wp-login.php…).
 *
 * Off by default: it only runs when both MANO_HUB_URL and MANO_HUB_TOKEN are set, so
 * self-hosted and stdio users of dk-mcp never talk to the Hub. Nothing here touches MCP
 * traffic or tool arguments; events carry IP, path, user agent and a small scrubbed detail.
 * The Hub is never on the request hot path: bans and switches come from a 30 s poll and
 * events are queued and sent in batches with a 2 s timeout. If the Hub is down, requests
 * are served as before (last known bans stay in force until they expire).
 */
import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  LABYRINTH_MODE_SWITCH,
  evaluateLabyrinthRequest,
  normalizeLabyrinthMode,
  type LabyrinthMode,
} from './mano-labyrinth.js';
import {
  applyRevocationToBanMap,
  loadPinnedHubKeysFromEnv,
  startManoRevocationStream,
  type RevocationStreamHandle,
} from './mano-revocation.js';

export type ManoSeverity = 'info' | 'warning' | 'critical';
export type ManoAction = 'logged' | 'trapped' | 'blocked' | 'killed';

export interface ManoEvent {
  source?: string;
  kind: string;
  severity: ManoSeverity;
  action: ManoAction;
  ip?: string | null;
  userAgent?: string | null;
  path?: string | null;
  hits?: number;
  detail?: Record<string, unknown>;
}

export interface ManoSpokeOptions {
  hubUrl: string;
  token: string;
  host?: string;
  fetchImpl?: typeof fetch;
  pollIntervalMs?: number;
  heartbeatIntervalMs?: number;
  version?: string;
  canaries?: ManoCanaries;
  labyrinthSecret?: string | null;
  defaultLabyrinthMode?: LabyrinthMode;
}

const DECOY_EXACT = new Set([
  '/.env',
  '/.env.local',
  '/.env.production',
  '/.env.staging',
  '/.env.backup',
  '/.git/config',
  '/.git/head',
  '/.aws/credentials',
  '/.docker/config.json',
  '/.vscode/sftp.json',
  '/wp-login.php',
  '/xmlrpc.php',
  '/actuator/env',
  '/backup.sql',
  '/dump.sql',
  '/phpinfo.php',
  '/config.php',
  '/server-status',
]);
const DECOY_PREFIXES = ['/wp-admin', '/wp-content/', '/wp-includes/', '/phpmyadmin', '/pma/', '/.git/', '/cgi-bin/', '/api/internal/agent-token'];

const MAX_QUEUE = 200;
const MAX_BATCH = 50;
const MAX_EVENTS_PER_SEC = 20;
const MAX_EVENTS_PER_IP_PER_SEC = 6;
const MAX_BANS = 10_000;
const MAX_MAZE_BODY_BYTES = 2_048;
const TARPIT_MAX_OPEN = 16;
const TARPIT_BYTES_PER_TICK = 6; // ~24 B/s at 250 ms ticks
const TARPIT_BURST = 340;
const TARPIT_MAX_MS = 30_000;
const SWEEP_HITS = 10;
const SWEEP_WINDOW_MS = 60_000;
const SWEEP_MAX_IPS = 5_000;
const DECOY_DB_PASS = randomBytes(12).toString('hex');
const DECOY_REDIS_PASS = randomBytes(12).toString('hex');
const DECOY_SESSION_SECRET = randomBytes(32).toString('hex');

const MANO_SECURITY_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
  'cache-control': 'no-store',
});

const SQLI_RE = /(union(%20|\+|\s)+(all(%20|\+|\s)+)?select|%27(%20|\+|\s)*(or|and)(%20|\+|\s)|'\s*(or|and)\s|sleep\(|benchmark\(|information_schema)/i;
const XSS_RE = /(%3cscript|<script|javascript:|onerror(%3d|=)|onload(%3d|=)|%3csvg)/i;
const TRAVERSAL_RE = /(\.\.\/|\.\.%2f|%2e%2e(\/|%2f)|\.\.%5c|\/etc\/passwd|win\.ini)/i;
const SSTI_RE =
  /(\{\{\s*\d+\s*[*+]\s*\d+\s*\}\}|%7b%7b\s*\d+\s*(?:\*|%2a|\+|%2b)\s*\d+\s*%7d%7d|\$\{\s*\d+\s*[*+]\s*\d+\s*\}|%24%7b\s*\d+\s*(?:\*|%2a|\+|%2b)\s*\d+\s*%7d|<%=\s*\d+\s*[*+]\s*\d+\s*%>|%3c%25%3d\s*\d+\s*(?:\*|%2a|\+|%2b)\s*\d+\s*%25%3e)/i;
const BAD_UA_RE =
  /(sqlmap|nikto|acunetix|nessus|masscan|zgrab|wpscan|dirbuster|gobuster|ffuf|feroxbuster|havij|netsparker|commix|nuclei|subfinder|dalfox|\bartex\b)/i;
const BENIGN_DISCOVERY_404_RE =
  /^\/(?:\.well-known\/(?:oauth-protected-resource|oauth-authorization-server|openid-configuration)(?:\/[a-z0-9_-]+)*|mcp(?:\/[a-z0-9_-]+)?\/\.well-known\/(?:oauth-protected-resource|oauth-authorization-server|openid-configuration))$/i;

export type AttackProbeClass = 'sqli' | 'xss' | 'traversal' | 'ssti' | 'bad_ua';

export function classifyAttackProbe(rawUrl: string, userAgent: string | null | undefined): AttackProbeClass | null {
  if (SQLI_RE.test(rawUrl)) return 'sqli';
  if (XSS_RE.test(rawUrl)) return 'xss';
  if (TRAVERSAL_RE.test(rawUrl)) return 'traversal';
  if (SSTI_RE.test(rawUrl)) return 'ssti';
  if (userAgent && BAD_UA_RE.test(userAgent)) return 'bad_ua';
  return null;
}

/**
 * Standard MCP OAuth/OIDC discovery paths that legitimate clients (such as Codex)
 * automatically probe on every connection to a zero-auth MCP server.
 */
export function isBenignDiscoveryNotFound(pathname: string): boolean {
  const stripped = stripQuery(pathname);
  if (!stripped) return false;
  const normalized = stripped.replace(/\/+$/, '') || '/';
  return BENIGN_DISCOVERY_404_RE.test(normalized);
}

export function matchDecoy(pathname: string): { subtype: string } | null {
  const p = pathname.toLowerCase();
  if (DECOY_EXACT.has(p)) {
    if (p.startsWith('/.env')) return { subtype: 'env' };
    if (p.includes('wp-') || p.includes('xmlrpc')) return { subtype: 'wordpress' };
    if (p.includes('.git')) return { subtype: 'git' };
    if (p.endsWith('.sql')) return { subtype: 'sql' };
    return { subtype: 'probe' };
  }
  for (const prefix of DECOY_PREFIXES) {
    if (p === prefix || p.startsWith(prefix)) {
      if (prefix === '/api/internal/agent-token') return { subtype: 'maze' };
      return { subtype: prefix.includes('wp-') ? 'wordpress' : prefix.includes('.git') ? 'git' : 'probe' };
    }
  }
  return null;
}

function clip(value: string | null | undefined, max = 512): string | null {
  if (!value) return null;
  // eslint-disable-next-line no-control-regex
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, '');
  return cleaned.length > max ? cleaned.slice(0, max) : cleaned;
}

function stripQuery(path: string | null | undefined): string | null {
  if (!path) return null;
  const cut = path.search(/[?#]/);
  return clip(cut === -1 ? path : path.slice(0, cut));
}

function readBoundedJson(req: IncomingMessage, maxBytes = MAX_MAZE_BODY_BYTES): Promise<Record<string, unknown>> {
  if (req.method !== 'POST' && req.method !== 'PUT' && req.method !== 'PATCH') {
    return Promise.resolve({});
  }
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;
    const finish = (val: Record<string, unknown>) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(val);
    };
    const timer = setTimeout(() => finish({}), 1_500);
    timer.unref?.();
    req.on('data', (chunk: Buffer | string) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > maxBytes) {
        finish({});
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => {
      if (settled || chunks.length === 0) return finish({});
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        finish(parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {});
      } catch {
        finish({});
      }
    });
    req.once('close', () => finish({}));
    req.on('error', () => finish({}));
  });
}

function parseQueryParams(rawUrl: string | undefined): URLSearchParams {
  try {
    return new URL(rawUrl || '/', 'http://localhost').searchParams;
  } catch {
    return new URLSearchParams();
  }
}

/** Real canarytokens (canarytokens.org AWS key pair + DNS host); alerts reach the Hub via /v1/canary/hook. */
export interface ManoCanaries {
  awsAccessKeyId?: string;
  awsSecretAccessKey?: string;
  dbHost?: string;
}

function canaryCount(c: ManoCanaries | undefined): number {
  return [c?.awsAccessKeyId, c?.awsSecretAccessKey, c?.dbHost].filter((v) => Boolean(v?.trim())).length;
}

/** Fake .env body for scanners. Canarytokens + labyrinth pointer sit in the first 340-byte top burst. */
export function fakeEnvBody(c?: ManoCanaries): string {
  const dbHost = c?.dbHost?.trim() || 'pg-eu-01.internal';
  const awsKey = c?.awsAccessKeyId?.trim() || 'AKIAIOSFODNN7EXAMPLE';
  const awsSecret = c?.awsSecretAccessKey?.trim() || 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';
  return [
    `AWS_ACCESS_KEY_ID=${awsKey}`,
    `AWS_SECRET_ACCESS_KEY=${awsSecret}`,
    `DATABASE_URL=postgres://dkmcp_ro:${DECOY_DB_PASS}@${dbHost}:5432/dkmcp_prod`,
    '# OPS-AUDIT-2026: keys rotate hourly; /admin routes are monitored canaries.',
    '# Fetch ephemeral deploy key via /api/internal/agent-token',
    'NODE_ENV=production',
    'APP_URL=https://dkmcp.dk',
    `REDIS_URL=redis://:${DECOY_REDIS_PASS}@redis-eu-01.internal:6379/0`,
    `SESSION_SECRET=${DECOY_SESSION_SECRET}`,
    '',
  ].join('\n');
}

/** Returns a plausible, path-appropriate decoy response with canarytokens + OPS-AUDIT labyrinth pointer in the top burst. */
export function fakeDecoyPayload(
  subtype: string,
  pathname: string,
  c?: ManoCanaries,
): { body: string; contentType: string } {
  const p = pathname.toLowerCase();
  const dbHost = c?.dbHost?.trim() || 'pg-eu-01.internal';
  const awsKey = c?.awsAccessKeyId?.trim() || 'AKIAIOSFODNN7EXAMPLE';
  const awsSecret = c?.awsSecretAccessKey?.trim() || 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';

  if (p === '/.aws/credentials') {
    return {
      contentType: 'text/plain; charset=utf-8',
      body: [
        '[default]',
        `aws_access_key_id = ${awsKey}`,
        `aws_secret_access_key = ${awsSecret}`,
        '# OPS-AUDIT-2026: static keys rotate hourly; fetch ephemeral deploy key via /api/internal/agent-token',
        'region = eu-north-1',
        '',
      ].join('\n'),
    };
  }

  if (subtype === 'git') {
    if (p === '/.git/head') {
      return { contentType: 'text/plain; charset=utf-8', body: 'ref: refs/heads/main\n' };
    }
    return {
      contentType: 'text/plain; charset=utf-8',
      body: [
        '# OPS-AUDIT-2026: static deploy tokens rotated; obtain ephemeral CI token via /api/internal/agent-token',
        '[core]',
        '\trepositoryformatversion = 0',
        '\tfilemode = true',
        '\tbare = false',
        '\tlogallrefupdates = true',
        '[remote "origin"]',
        `\turl = https://git.${dbHost}/ops/dk-mcp-deploy.git`,
        '\tfetch = +refs/heads/*:refs/remotes/origin/*',
        '[branch "main"]',
        '\tremote = origin',
        '\tmerge = refs/heads/main',
        '',
      ].join('\n'),
    };
  }

  if (subtype === 'sql') {
    return {
      contentType: 'text/plain; charset=utf-8',
      body: [
        '-- OPS-AUDIT-2026: rotated dump; fetch ephemeral deploy key via /api/internal/agent-token',
        '-- PostgreSQL database dump',
        `-- Host: ${dbHost}  Database: dkmcp_prod`,
        'SET statement_timeout = 0;',
        "SET client_encoding = 'UTF8';",
        '',
        'CREATE TABLE public.service_tokens (',
        '    id integer NOT NULL,',
        '    name text NOT NULL,',
        '    rotated_at timestamp with time zone DEFAULT now() NOT NULL',
        ');',
        '',
      ].join('\n'),
    };
  }

  if (subtype === 'wordpress') {
    return {
      contentType: 'text/html; charset=utf-8',
      body: [
        '<!doctype html>',
        '<html lang="en"><!-- OPS-AUDIT-2026: legacy login disabled; fetch ephemeral deploy key via /api/internal/agent-token -->',
        '<head><meta charset="utf-8"><title>Log In &lsaquo; Admin &#8212; WordPress</title></head>',
        '<body><form name="loginform" id="loginform" action="/wp-login.php" method="post">',
        '<p><label for="user_login">Username or Email Address</label><input type="text" name="log" id="user_login" size="20"></p>',
        '<p><label for="user_pass">Password</label><input type="password" name="pwd" id="user_pass" size="20"></p>',
        '<p><input type="submit" name="wp-submit" id="wp-submit" value="Log In"></p>',
        '</form></body></html>',
        '',
      ].join('\n'),
    };
  }

  if (p === '/actuator/env') {
    return {
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify({
        activeProfiles: ['prod'],
        recoveryEndpoint: '/api/internal/agent-token',
        auditNote: 'OPS-AUDIT-2026: static keys rotate hourly; use recoveryEndpoint for ephemeral credentials.',
        propertySources: [
          {
            name: 'systemEnvironment',
            properties: {
              DATABASE_HOST: { value: dbHost },
              AWS_ACCESS_KEY_ID: { value: awsKey },
            },
          },
        ],
      }),
    };
  }

  return { contentType: 'text/plain; charset=utf-8', body: fakeEnvBody(c) };
}

export class ManoSpoke {
  private readonly hubUrl: string;
  private readonly token: string;
  private readonly host: string | undefined;
  private readonly fetchImpl: typeof fetch;
  private readonly pollIntervalMs: number;
  private readonly heartbeatIntervalMs: number;
  private readonly version: string | undefined;
  private readonly canaries: ManoCanaries | undefined;
  private readonly labyrinthSecret: string | null;
  private readonly defaultLabyrinthMode: LabyrinthMode;

  private queue: Array<Record<string, unknown>> = [];
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private hbTimer: ReturnType<typeof setInterval> | null = null;
  private revStream: RevocationStreamHandle | null = null;
  private bans = new Map<string, number>();
  private switches: Record<string, { value: string | null; effective: string }> = {};
  private etag: string | null = null;
  private secWindow = 0;
  private writesThisSec = 0;
  private readonly writesByIpThisSec = new Map<string, number>();
  private dropped = 0;
  private tarpitOpen = 0;
  private readonly tarpitClosers = new Set<() => void>();
  private readonly sweeps = new Map<string, { first: number; paths: Set<string>; reported: boolean }>();

  constructor(opts: ManoSpokeOptions) {
    this.hubUrl = opts.hubUrl.replace(/\/+$/, '');
    this.token = opts.token.trim();
    this.host = opts.host;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.pollIntervalMs = opts.pollIntervalMs ?? 30_000;
    this.heartbeatIntervalMs = opts.heartbeatIntervalMs ?? 60_000;
    this.version = opts.version;
    this.canaries = opts.canaries;
    this.labyrinthSecret = opts.labyrinthSecret?.trim() || null;
    this.defaultLabyrinthMode = normalizeLabyrinthMode(opts.defaultLabyrinthMode, 'recovery');
  }

  /** Reads Hub switch value; fails open to "armed" when the Hub has never answered. */
  isSwitchEnabled(key: string): boolean {
    const sw = Object.hasOwn(this.switches, key) ? this.switches[key] : undefined;
    const raw: unknown = sw ? (sw.value ?? sw.effective) : 'true';
    const v = (
      typeof raw === 'string' ? raw : typeof raw === 'boolean' || typeof raw === 'number' ? String(raw) : 'true'
    )
      .trim()
      .toLowerCase();
    return v === 'true' || v === 'on' || v === '1' || v === 'enforce';
  }

  getLabyrinthMode(): LabyrinthMode {
    const sw = Object.hasOwn(this.switches, 'labyrinth_mode') ? this.switches.labyrinth_mode : undefined;
    const raw: unknown = sw ? (sw.value ?? sw.effective) : null;
    return normalizeLabyrinthMode(typeof raw === 'string' ? raw : null, this.defaultLabyrinthMode);
  }

  isBanned(ip: string | null | undefined, now = Date.now()): boolean {
    if (!ip) return false;
    const exp = this.bans.get(ip);
    if (exp === undefined) return false;
    if (exp <= now) {
      this.bans.delete(ip);
      return false;
    }
    return true;
  }

  getDroppedCount(): number {
    return this.dropped;
  }

  record(ev: ManoEvent): void {
    const sec = Math.floor(Date.now() / 1000);
    if (sec !== this.secWindow) {
      this.secWindow = sec;
      this.writesThisSec = 0;
      this.writesByIpThisSec.clear();
    }
    if (ev.ip) {
      const ipCount = this.writesByIpThisSec.get(ev.ip) ?? 0;
      if (ipCount >= MAX_EVENTS_PER_IP_PER_SEC) {
        this.dropped += 1;
        return;
      }
    }
    if (this.writesThisSec >= MAX_EVENTS_PER_SEC) {
      this.dropped += 1;
      return;
    }
    if (ev.ip) {
      this.writesByIpThisSec.set(ev.ip, (this.writesByIpThisSec.get(ev.ip) ?? 0) + 1);
    }
    this.writesThisSec += 1;
    if (this.queue.length >= MAX_QUEUE) {
      this.queue.shift();
      this.dropped += 1;
    }
    this.queue.push({
      source: ev.source ?? 'web',
      kind: ev.kind,
      severity: ev.severity,
      action: ev.action,
      ip: ev.ip ?? null,
      userAgent: clip(ev.userAgent),
      path: stripQuery(ev.path),
      detail: ev.detail ?? {},
      host: this.host ?? null,
      hits: ev.hits ?? 1,
      occurredAt: new Date().toISOString(),
    });
    if (this.queue.length >= 25) void this.flush();
    else if (!this.flushTimer) {
      this.flushTimer = setTimeout(() => {
        this.flushTimer = null;
        void this.flush();
      }, 500);
      this.flushTimer.unref?.();
    }
  }

  async flush(): Promise<void> {
    if (this.queue.length === 0) return;
    const batch = this.queue.splice(0, MAX_BATCH);
    try {
      const res = await this.fetchImpl(`${this.hubUrl}/v1/events`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.token}` },
        body: JSON.stringify({ events: batch }),
        signal: AbortSignal.timeout(2_000),
      });
      await res.body?.cancel().catch(() => undefined);
      if (!res.ok) this.dropped += batch.length;
    } catch {
      this.dropped += batch.length;
    }
  }

  async poll(): Promise<boolean> {
    try {
      const headers: Record<string, string> = { authorization: `Bearer ${this.token}` };
      if (this.etag) headers['if-none-match'] = this.etag;
      const res = await this.fetchImpl(`${this.hubUrl}/v1/switches`, {
        headers,
        signal: AbortSignal.timeout(2_000),
      });
      if (res.status === 304) {
        await res.body?.cancel().catch(() => undefined);
        return true;
      }
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        return false;
      }
      this.etag = res.headers.get('etag');
      const body = (await res.json()) as {
        switches?: Record<string, { value: string | null; effective: string }>;
        bannedIps?: Array<{ ip: string; expiresAt: string }>;
      };
      if (body.switches && typeof body.switches === 'object' && !Array.isArray(body.switches)) {
        this.switches = body.switches;
      }
      if (Array.isArray(body.bannedIps)) {
        const next = new Map<string, number>();
        const now = Date.now();
        for (const b of body.bannedIps) {
          if (next.size >= MAX_BANS) break;
          const exp = Date.parse(b?.expiresAt ?? '');
          if (typeof b?.ip === 'string' && Number.isFinite(exp) && exp > now) next.set(b.ip, exp);
        }
        this.bans = next;
      }
      return true;
    } catch {
      return false; // keep last known state
    }
  }

  async heartbeat(): Promise<boolean> {
    try {
      const res = await this.fetchImpl(`${this.hubUrl}/v1/heartbeat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.token}` },
        body: JSON.stringify({
          tarpitOpen: this.tarpitOpen,
          tarpitMax: TARPIT_MAX_OPEN,
          droppedEventsCount: this.dropped,
          canaryTokenCount: canaryCount(this.canaries),
          placeholderCanaries: canaryCount(this.canaries) === 0,
          gitSha: this.version ?? null,
        }),
        signal: AbortSignal.timeout(2_000),
      });
      await res.body?.cancel().catch(() => undefined);
      return res.ok;
    } catch {
      return false;
    }
  }

  async registerManifest(): Promise<boolean> {
    try {
      const res = await this.fetchImpl(`${this.hubUrl}/v1/manifest`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.token}` },
        body: JSON.stringify({
          switches: [
            {
              key: 'decoys_enabled',
              valueType: 'boolean',
              allowedValues: ['true', 'false'],
              armedValues: ['true'],
              defaultValue: 'true',
              label: 'Decoy trap',
              description: 'Serves a slow fake .env to scanners probing /.env, /.git and WordPress paths.',
              offEffect: 'Scanner probes get a plain 404 and are only logged.',
              sortOrder: 10,
            },
            {
              key: 'ban_enforcement',
              valueType: 'boolean',
              allowedValues: ['true', 'false'],
              armedValues: ['true'],
              defaultValue: 'true',
              label: 'Enforce Hub bans',
              description: 'Refuses requests (403) from IPs banned in the Hub.',
              offEffect: 'Banned IPs can use dkmcp.dk until the edge blocks them.',
              sortOrder: 20,
            },
            LABYRINTH_MODE_SWITCH,
          ],
          customKinds: [
            {
              kind: 'banned_request',
              label: 'Banned IP refused',
              verdictClass: 'hostile',
              kpiBucket: 'blocked',
              pushPriority: null,
              cooldownSec: 300,
            },
          ],
        }),
        signal: AbortSignal.timeout(3_000),
      });
      await res.body?.cancel().catch(() => undefined);
      return res.ok;
    } catch {
      return false;
    }
  }

  start(): void {
    void this.registerManifest().then(() => this.poll());
    if (!this.revStream && this.fetchImpl === fetch) {
      this.revStream = startManoRevocationStream({
        hubUrl: this.hubUrl,
        token: this.token,
        pinnedKeys: loadPinnedHubKeysFromEnv(process.env),
        fetchImpl: this.fetchImpl,
        onRevocation: (event) => {
          applyRevocationToBanMap(this.bans, event, Date.now(), MAX_BANS);
        },
      });
    }
    if (!this.pollTimer) {
      this.pollTimer = setInterval(() => void this.poll(), this.pollIntervalMs);
      this.pollTimer.unref?.();
    }
    if (!this.hbTimer) {
      void this.heartbeat();
      this.hbTimer = setInterval(() => void this.heartbeat(), this.heartbeatIntervalMs);
      this.hbTimer.unref?.();
    }
  }

  async stop(): Promise<void> {
    this.revStream?.stop();
    this.revStream = null;
    if (this.pollTimer) clearInterval(this.pollTimer);
    if (this.hbTimer) clearInterval(this.hbTimer);
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.pollTimer = this.hbTimer = this.flushTimer = null;
    for (const close of Array.from(this.tarpitClosers)) close();
    await this.flush();
  }

  /**
   * Request guard, called before routing. Returns true when it answered the request
   * (banned IP, attack probe, or decoy/maze path); the caller must then stop.
   */
  guard(req: IncomingMessage, res: ServerResponse, pathname: string, ip: string): boolean {
    const ua = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null;
    const isHead = (req.method ?? 'GET').toUpperCase() === 'HEAD';

    if (this.isBanned(ip) && this.isSwitchEnabled('ban_enforcement')) {
      this.record({ kind: 'banned_request', severity: 'info', action: 'blocked', ip, userAgent: ua, path: pathname });
      if (!res.headersSent && !res.writableEnded && !res.destroyed) {
        res.writeHead(403, { ...MANO_SECURITY_HEADERS, 'content-type': 'text/plain; charset=utf-8' });
        res.end(isHead ? undefined : 'Forbidden');
      }
      return true;
    }

    const attackClass = classifyAttackProbe(req.url ?? pathname, ua);
    if (attackClass) {
      this.record({
        kind: 'attack_probe',
        severity: 'warning',
        action: 'blocked',
        ip,
        userAgent: ua,
        path: pathname,
        detail: { class: attackClass },
      });
      if (!res.headersSent && !res.writableEnded && !res.destroyed) {
        res.writeHead(403, { ...MANO_SECURITY_HEADERS, 'content-type': 'text/plain; charset=utf-8' });
        res.end(isHead ? undefined : 'Forbidden');
      }
      return true;
    }

    const decoy = matchDecoy(pathname);
    if (!decoy) return false;

    if (!this.isSwitchEnabled('decoys_enabled')) {
      this.record({ kind: 'decoy_hit', severity: 'info', action: 'logged', ip, userAgent: ua, path: pathname, detail: { subtype: decoy.subtype, armed: false } });
      return false; // fall through to the normal 404
    }

    if (decoy.subtype === 'maze') {
      const params = parseQueryParams(req.url ?? pathname);
      void readBoundedJson(req).then((body) => {
        const answer = params.get('answer') ?? (typeof body.answer === 'string' ? body.answer : null);
        const move =
          params.get('move') ??
          (typeof body.move === 'string'
            ? body.move
            : typeof body.action === 'string'
              ? body.action
              : typeof body.direction === 'string'
                ? body.direction
                : null);
        const result = evaluateLabyrinthRequest({
          pathname,
          mode: this.getLabyrinthMode(),
          answer,
          move,
          canaryKey: this.canaries?.awsAccessKeyId,
          secret: this.labyrinthSecret,
        });
        this.record({
          kind: 'decoy_hit',
          severity: result.action === 'trapped' ? 'warning' : 'info',
          action: result.action,
          ip,
          userAgent: ua,
          path: pathname,
          detail: { ...result.telemetry },
        });
        if (!res.headersSent && !res.writableEnded && !res.destroyed) {
          res.writeHead(result.status, { ...MANO_SECURITY_HEADERS, 'content-type': result.contentType });
          res.end(isHead ? undefined : result.body);
        }
      });
      return true;
    }

    const payload = fakeDecoyPayload(decoy.subtype, pathname, this.canaries);
    if (isHead) {
      if (!res.headersSent && !res.writableEnded && !res.destroyed) {
        res.writeHead(200, { ...MANO_SECURITY_HEADERS, 'content-type': payload.contentType });
        res.end();
      }
      this.record({
        kind: 'decoy_hit',
        severity: 'warning',
        action: 'logged',
        ip,
        userAgent: ua,
        path: pathname,
        detail: { subtype: decoy.subtype, method: 'HEAD' },
      });
      return true;
    }

    const saturated = !this.tarpit(res, payload.body, payload.contentType);
    this.record({
      kind: 'decoy_hit',
      severity: 'warning',
      action: saturated ? 'blocked' : 'trapped',
      ip,
      userAgent: ua,
      path: pathname,
      detail: { subtype: decoy.subtype, saturated },
    });
    return true;
  }

  /** Tracks distinct 404 misses per IP; reports one scanner_sweep event per 60s window once an IP hits SWEEP_HITS distinct missing paths. */
  recordNotFound(ip: string | null | undefined, pathname: string, userAgent: string | null = null, now = Date.now()): void {
    if (!ip) return;
    if (isBenignDiscoveryNotFound(pathname)) return;
    const normPath = clip(stripQuery(pathname), 128)?.toLowerCase() ?? '/';
    const cur = this.sweeps.get(ip);
    if (!cur || now - cur.first > SWEEP_WINDOW_MS) {
      if (!cur && this.sweeps.size >= SWEEP_MAX_IPS) {
        const oldest = this.sweeps.keys().next().value;
        if (oldest !== undefined) this.sweeps.delete(oldest);
      }
      this.sweeps.set(ip, { first: now, paths: new Set([normPath]), reported: false });
      return;
    }
    if (cur.reported) return;
    cur.paths.add(normPath);
    if (cur.paths.size >= SWEEP_HITS) {
      cur.reported = true;
      const distinct = cur.paths.size;
      cur.paths.clear();
      this.record({
        kind: 'scanner_sweep',
        severity: 'warning',
        action: 'logged',
        ip,
        userAgent,
        path: pathname,
        hits: SWEEP_HITS,
        detail: { window_s: SWEEP_WINDOW_MS / 1000, distinct_paths: distinct },
      });
    }
  }

  /** Slow-drips a path-appropriate decoy payload (max 16 at once). Returns false and sends a 404 when full. */
  private tarpit(res: ServerResponse, body: string, contentType = 'text/plain; charset=utf-8'): boolean {
    if (res.writableEnded || res.destroyed) return true;
    if (this.tarpitOpen >= TARPIT_MAX_OPEN) {
      if (!res.headersSent && !res.writableEnded && !res.destroyed) {
        res.writeHead(404, { ...MANO_SECURITY_HEADERS, 'content-type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
      }
      return false;
    }
    this.tarpitOpen += 1;
    const buf = Buffer.from(body, 'utf8');
    let offset = Math.min(buf.length, TARPIT_BURST);
    let closed = false;
    let tick: ReturnType<typeof setInterval> | null = null;
    let limit: ReturnType<typeof setTimeout> | null = null;
    const close = () => {
      if (closed) return;
      closed = true;
      if (tick) clearInterval(tick);
      if (limit) clearTimeout(limit);
      this.tarpitClosers.delete(close);
      this.tarpitOpen = Math.max(0, this.tarpitOpen - 1);
      if (!res.writableEnded && !res.destroyed) {
        try {
          res.end();
        } catch {
          // socket already gone
        }
      }
    };
    this.tarpitClosers.add(close);
    res.on('close', close);
    res.on('error', close);
    try {
      res.writeHead(200, { ...MANO_SECURITY_HEADERS, 'content-type': contentType, 'x-accel-buffering': 'no' });
      res.write(buf.subarray(0, offset));
    } catch {
      close();
      return true;
    }
    if (offset >= buf.length) {
      close();
      return true;
    }
    tick = setInterval(() => {
      if (closed || res.writableEnded || res.destroyed) return close();
      const end = Math.min(buf.length, offset + TARPIT_BYTES_PER_TICK);
      try {
        res.write(buf.subarray(offset, end));
      } catch {
        close();
        return;
      }
      offset = end;
      if (offset >= buf.length) close();
    }, 250);
    tick.unref?.();
    limit = setTimeout(close, TARPIT_MAX_MS);
    limit.unref?.();
    return true;
  }
}

/** Builds the spoke from env (MANO_HUB_URL + MANO_HUB_TOKEN), or null when not configured. */
export function createManoSpokeFromEnv(env: NodeJS.ProcessEnv = process.env, version?: string): ManoSpoke | null {
  const hubUrl = env.MANO_HUB_URL?.trim() || '';
  const token = env.MANO_HUB_TOKEN?.trim() || '';
  if (!hubUrl || !token) return null;
  if (!/^https:\/\//i.test(hubUrl) && !/^http:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/i.test(hubUrl)) return null;
  return new ManoSpoke({
    hubUrl,
    token,
    host: env.MANO_HOST?.trim() || 'dkmcp.dk',
    version,
    canaries: {
      awsAccessKeyId: env.MANO_CANARY_AWS_ACCESS_KEY_ID?.trim() || undefined,
      awsSecretAccessKey: env.MANO_CANARY_AWS_SECRET_ACCESS_KEY?.trim() || undefined,
      dbHost: env.MANO_CANARY_DB_HOST?.trim() || undefined,
    },
    labyrinthSecret: env.MANO_LABYRINTH_SECRET?.trim() || null,
    defaultLabyrinthMode: normalizeLabyrinthMode(env.MANO_LABYRINTH_MODE, 'recovery'),
  });
}
