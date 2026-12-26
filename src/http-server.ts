/**
 * Public, stateless, read-only Streamable HTTP MCP server (`dk-mcp serve-http`).
 * Built for hosting on https://dkmcp.dk/mcp with zero privacy risk:
 *   - Exposes ONLY public Danish tools (34 modules, 66 tools) with URL filtering (`?services=`),
 *     topic bundles (`/mcp/everyday`, `/mcp/shopping`, `/mcp/home`, `/mcp/civic`), and a 2-tool
 *     compact router (`/mcp/compact` or `?mode=compact`).
 *   - Zero login, zero cookies, zero MitID, zero personal data stored or processed.
 *   - Proxy-safe per-IP sliding-window rate limiting, batch & concurrency caps,
 *     strict security headers + SHA-256 CSP, shared polite upstream caches,
 *     Slowloris timeouts, and graceful shutdown.
 *   - Full web-agent discovery: MCP Server Cards, AI Catalog, Agent Skills Index,
 *     RFC 9727 API Catalog, llms.txt / llms-full.txt, Accept: text/markdown, robots.txt & sitemap.xml.
 */

import { createServer as createHttpServer, IncomingMessage, Server, ServerResponse } from 'node:http';
import { isIP } from 'node:net';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  parsePublicSelection,
  parseServerMode,
  PUBLIC_BUNDLES,
  resolvePublicBundle,
  ServerMode,
} from './core/config.js';
import {
  buildAgentSkillsIndex,
  buildApiCatalog,
  buildDiscoveryLinkHeader,
  buildHomepageMarkdown,
  buildLlmsFullTxt,
  buildLlmsTxt,
  buildRobotsTxt,
  buildSitemapXml,
  CONTENT_SIGNAL_HEADER,
  estimateMarkdownTokens,
  findHostedSkill,
  loadHostedSkills,
  prefersJson,
  prefersMarkdown,
} from './discovery.js';
import { listPublicPromptNames, listPublicTools, LiveCheckReport, StatusMonitor } from './health-check.js';
import { Http as DbaHttp } from './modules/dba/http.js';
import { ElpriserClient } from './modules/elpriser/client.js';
import { createPublicClients, createPublicServer, PUBLIC_SERVER_INFO, PublicClients } from './server.js';
import { DenmarkPulseService, PublicStatsResponse, PublicStatsStore } from './stats.js';
import { DK_FONT_ROUTES } from './ui/brand.js';
import { DK_ICON_ROUTES } from './ui/flag-icon.js';
import { renderLandingPage } from './ui/landing.js';
import { detectLang } from './ui/i18n.js';
import { VERSION } from './version.js';
import { createManoSpokeFromEnv, ManoSpoke, matchDecoy } from './mano.js';
import { createManoAnalyticsFromEnv, ManoAnalyticsProxy } from './analytics.js';

export interface HttpServerOptions {
  /** M.A.N.O. Hub spoke; undefined = build from MANO_HUB_URL/MANO_HUB_TOKEN, null = off. */
  mano?: ManoSpoke | null;
  /** M.A.N.O. first-party analytics proxy; undefined = build from MANO_HUB_URL/MANO_ANALYTICS_TOKEN, null = off. */
  analytics?: ManoAnalyticsProxy | null;
  port?: number;
  host?: string;
  corsOrigin?: string;
  skillsDir?: string;
  allowedOrigins?: string[];
  allowedHosts?: string[];
  /** Number of trusted reverse-proxy hops for X-Forwarded-For (0 = ignore XFF; undefined = auto 1 for private/loopback peers). */
  trustProxy?: number | boolean;
  rateLimitPerMin?: number;
  readRateLimitPerMin?: number;
  maxConcurrentMcp?: number;
  dbaHttp?: DbaHttp;
  elpriser?: ElpriserClient;
  publicClients?: PublicClients;
  stats?: PublicStatsStore;
  statsFile?: string | null;
  pulse?: DenmarkPulseService | false;
  statusMonitor?: StatusMonitor;
  initialStatusReport?: LiveCheckReport;
  enableStatusProbe?: boolean;
  statusIntervalHours?: number;
  log?: (s: string) => void;
}

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetSeconds: number;
}

export class RateLimiter {
  private hits = new Map<string, number[]>();

  constructor(
    private readonly maxRequests: number,
    private readonly windowMs = 60_000,
    private readonly maxKeys = 10_000,
  ) {}

  check(ip: string, now = Date.now(), cost = 1): RateLimitResult {
    const units = Math.max(1, Math.floor(cost));
    if (this.maxRequests <= 0) {
      return { allowed: true, limit: 0, remaining: 0, resetSeconds: 0 };
    }
    const cutoff = now - this.windowMs;
    const prev = this.hits.get(ip);
    const list = prev ? prev.filter((t) => t > cutoff) : [];

    if (list.length + units > this.maxRequests) {
      if (list.length > 0) {
        this.hits.delete(ip);
        this.hits.set(ip, list);
      } else {
        this.hits.delete(ip);
      }
      const oldest = list[0] ?? now;
      const resetSeconds = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      return { allowed: false, limit: this.maxRequests, remaining: 0, resetSeconds };
    }

    for (let i = 0; i < units; i++) list.push(now);
    this.hits.delete(ip);
    this.hits.set(ip, list);
    this.evictIfNeeded(cutoff);

    const oldest = list[0] ?? now;
    const resetSeconds = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
    return {
      allowed: true,
      limit: this.maxRequests,
      remaining: Math.max(0, this.maxRequests - list.length),
      resetSeconds,
    };
  }

  allow(ip: string, now = Date.now(), cost = 1): boolean {
    return this.check(ip, now, cost).allowed;
  }

  private evictIfNeeded(cutoff: number): void {
    if (this.hits.size <= this.maxKeys) return;
    for (const [k, v] of this.hits) {
      if (!v.some((t) => t > cutoff)) this.hits.delete(k);
    }
    while (this.hits.size > this.maxKeys) {
      const oldestKey = this.hits.keys().next().value;
      if (oldestKey === undefined) break;
      this.hits.delete(oldestKey);
    }
  }
}

export function normalizeIp(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return 'unknown';
  const unmapped = /^::ffff:/i.test(trimmed) ? trimmed.slice(7) : trimmed;
  return unmapped.slice(0, 64);
}

function isLoopbackPeerIp(ip: string): boolean {
  return ip === '::1' || ip === '127.0.0.1' || ip.startsWith('127.');
}

function isPrivateOrLoopbackIp(ip: string): boolean {
  if (isLoopbackPeerIp(ip)) return true;
  if (ip.startsWith('10.') || ip.startsWith('192.168.')) return true;
  const m172 = /^172\.(\d+)\./.exec(ip);
  if (m172) {
    const second = Number(m172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  const low = ip.toLowerCase();
  if (low.startsWith('fc') || low.startsWith('fd') || low.startsWith('fe80:')) return true;
  return false;
}

function resolveTrustProxyHops(opt: number | boolean | undefined, envVal: string | undefined): number | 'auto' {
  if (typeof opt === 'boolean') return opt ? 1 : 0;
  if (typeof opt === 'number' && Number.isFinite(opt) && opt >= 0) return Math.floor(opt);
  if (envVal !== undefined && envVal.trim() !== '') {
    const low = envVal.trim().toLowerCase();
    if (low === 'true') return 1;
    if (low === 'false') return 0;
    const n = Number.parseInt(low, 10);
    if (Number.isFinite(n) && n >= 0) return n;
  }
  return 'auto';
}

function resolveEffectiveProxyHops(peer: string, trustProxy: number | 'auto'): number {
  return trustProxy === 'auto' ? (isPrivateOrLoopbackIp(peer) ? 1 : 0) : trustProxy;
}

/**
 * Extract the client IP safely without allowing leftmost X-Forwarded-For spoofing.
 * Reverse proxies (Traefik/Coolify, Caddy, Nginx) append the real client IP to the
 * RIGHT of X-Forwarded-For, so we select from the right based on trusted proxy hops
 * and ignore X-Forwarded-For completely when the peer socket is not a trusted proxy.
 */
export function extractClientIp(req: IncomingMessage, trustProxy: number | 'auto' = 'auto'): string {
  const peer = normalizeIp(req.socket?.remoteAddress ?? 'unknown');
  const hops = resolveEffectiveProxyHops(peer, trustProxy);
  if (hops > 0) {
    const xff = req.headers['x-forwarded-for'];
    const raw = Array.isArray(xff) ? xff.join(',') : xff;
    if (typeof raw === 'string' && raw.trim()) {
      const parts = raw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (parts.length > 0) {
        const idx = Math.max(0, parts.length - hops);
        const candidate = normalizeIp(parts[idx]!);
        if (isIP(candidate) !== 0) {
          return candidate;
        }
      }
    }
  }
  return peer;
}

function parseCsvList(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function isLoopbackBindHost(host: string | undefined): boolean {
  if (!host) return false;
  const h = host.trim().toLowerCase();
  return h === '127.0.0.1' || h === 'localhost' || h === '::1';
}

function isLoopbackHostHeader(hostHeader: string): boolean {
  return /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(hostHeader.trim());
}

function isLoopbackOriginHeader(origin: string): boolean {
  try {
    const u = new URL(origin);
    return (u.protocol === 'http:' || u.protocol === 'https:') && (u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '[::1]');
  } catch {
    return false;
  }
}

export function isHttpsRequest(req: IncomingMessage, trustProxy: number | 'auto' = 'auto'): boolean {
  if ((req.socket as { encrypted?: boolean } | undefined)?.encrypted) return true;
  const peer = normalizeIp(req.socket?.remoteAddress ?? 'unknown');
  const hops = resolveEffectiveProxyHops(peer, trustProxy);
  if (hops > 0) {
    const xfp = req.headers['x-forwarded-proto'];
    const raw = Array.isArray(xfp) ? xfp.join(',') : xfp;
    if (typeof raw === 'string' && raw.split(',')[0]!.trim().toLowerCase() === 'https') return true;
  }
  return false;
}

function applyBaseSecurityHeaders(
  res: ServerResponse,
  req: IncomingMessage,
  kind: 'html' | 'api',
  scriptHash?: string,
  allowSelfScript = false,
  trustProxy: number | 'auto' = 'auto',
): void {
  const https = isHttpsRequest(req, trustProxy);
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('x-frame-options', 'DENY');
  res.setHeader('referrer-policy', 'strict-origin-when-cross-origin');
  res.setHeader('permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()');
  res.setHeader('x-permitted-cross-domain-policies', 'none');
  if (https) {
    res.setHeader('strict-transport-security', 'max-age=31536000; includeSubDomains');
  }
  if (kind === 'html') {
    const scriptSrc = scriptHash
      ? allowSelfScript
        ? `script-src 'self' ${scriptHash}`
        : `script-src ${scriptHash}`
      : allowSelfScript
        ? "script-src 'self'"
        : "script-src 'none'";
    const cspParts = [
      "default-src 'none'",
      scriptSrc,
      "style-src 'self' 'unsafe-inline'",
      "font-src 'self'",
      "img-src 'self' data:",
      "connect-src 'self'",
      "manifest-src 'self'",
      "base-uri 'none'",
      "form-action 'none'",
      "frame-ancestors 'none'",
      "object-src 'none'",
    ];
    if (https) cspParts.push('upgrade-insecure-requests');
    res.setHeader('content-security-policy', cspParts.join('; '));
    res.setHeader('cross-origin-opener-policy', 'same-origin');
    res.setHeader('cross-origin-resource-policy', 'same-origin');
  } else {
    res.setHeader('content-security-policy', "default-src 'none'; frame-ancestors 'none'");
    res.setHeader('cross-origin-resource-policy', 'cross-origin');
  }
}

const serverShutdownHooks = new WeakMap<Server, () => Promise<void>>();

function setCors(res: ServerResponse, req: IncomingMessage, corsOrigin: string, allowedOrigins: Set<string> | null): void {
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  if (allowedOrigins && allowedOrigins.size > 0) {
    if (origin && allowedOrigins.has(origin)) {
      res.setHeader('access-control-allow-origin', origin);
      res.setHeader('vary', 'Origin');
    }
  } else {
    res.setHeader('access-control-allow-origin', corsOrigin);
  }
  res.setHeader('access-control-allow-methods', 'GET, HEAD, POST, OPTIONS');
  res.setHeader('access-control-allow-headers', 'content-type, accept, mcp-session-id, mcp-protocol-version, x-dk-mcp-bg');
  res.setHeader('access-control-expose-headers', 'mcp-session-id, x-markdown-tokens');
}

function setRateLimitHeaders(res: ServerResponse, rl: RateLimitResult): void {
  if (rl.limit <= 0) return;
  res.setHeader('ratelimit-limit', String(rl.limit));
  res.setHeader('ratelimit-remaining', String(rl.remaining));
  res.setHeader('ratelimit-reset', String(rl.resetSeconds));
}

function setExtraHeaders(res: ServerResponse, extraHeaders?: Record<string, string>): void {
  if (!extraHeaders) return;
  for (const [k, v] of Object.entries(extraHeaders)) {
    if (k.toLowerCase() === 'vary') {
      const existing = res.getHeader('vary');
      if (existing) {
        const parts = new Set(
          `${Array.isArray(existing) ? existing.join(', ') : String(existing)}, ${v}`
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
        );
        res.setHeader('vary', [...parts].join(', '));
        continue;
      }
    }
    res.setHeader(k, v);
  }
}

function sendBody(
  req: IncomingMessage,
  res: ServerResponse,
  status: number,
  contentType: string,
  body: string | Buffer,
  extraHeaders?: Record<string, string>,
): void {
  const buf = typeof body === 'string' ? Buffer.from(body, 'utf8') : body;
  res.statusCode = status;
  res.setHeader('content-type', contentType);
  res.setHeader('content-length', String(buf.length));
  setExtraHeaders(res, extraHeaders);
  res.end(req.method === 'HEAD' ? undefined : buf);
}

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  extraHeaders?: Record<string, string>,
  headOnly = false,
): void {
  const buf = Buffer.from(JSON.stringify(body), 'utf8');
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('content-length', String(buf.length));
  setExtraHeaders(res, extraHeaders);
  res.end(headOnly ? undefined : buf);
}

const MAX_MCP_BODY_BYTES = 256 * 1024;
const MAX_MCP_BATCH_SIZE = 10;

class PayloadTooLargeError extends Error {
  constructor() {
    super('Request body too large');
  }
}

async function readJsonBody(req: IncomingMessage): Promise<{ ok: true; value: unknown } | { ok: false; status: number; message: string }> {
  const cl = req.headers['content-length'];
  if (typeof cl === 'string' && cl.trim()) {
    const declared = Number(cl);
    if (Number.isFinite(declared) && declared > MAX_MCP_BODY_BYTES) {
      return { ok: false, status: 413, message: 'Request payload too large.' };
    }
  }
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for await (const chunk of req) {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer);
      total += buf.length;
      if (total > MAX_MCP_BODY_BYTES) throw new PayloadTooLargeError();
      chunks.push(buf);
    }
  } catch (e) {
    if (e instanceof PayloadTooLargeError) {
      return { ok: false, status: 413, message: 'Request payload too large.' };
    }
    return { ok: false, status: 400, message: 'Failed to read request body.' };
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return { ok: false, status: 400, message: 'Empty JSON-RPC request body.' };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return { ok: false, status: 400, message: 'JSON-RPC payload must be an object or array.' };
    }
    if (Array.isArray(parsed)) {
      if (parsed.length === 0) {
        return { ok: false, status: 400, message: 'Empty JSON-RPC batch.' };
      }
      if (parsed.length > MAX_MCP_BATCH_SIZE) {
        return { ok: false, status: 400, message: `JSON-RPC batch too large (max ${MAX_MCP_BATCH_SIZE}).` };
      }
    }
    return { ok: true, value: parsed };
  } catch {
    return { ok: false, status: 400, message: 'Invalid JSON-RPC payload.' };
  }
}

const INSTALL_SH = `#!/usr/bin/env sh
set -eu

echo "DK-MCP (Skarnlabs) — 1-line local installer"
echo ""

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 22+ is required. Install it via https://nodejs.org or: brew install node"
  exit 1
fi

if ! command -v git >/dev/null 2>&1; then
  echo "git is required. Install it via https://git-scm.com or: xcode-select --install"
  exit 1
fi

if ! command -v npm >/dev/null 2>&1; then
  echo "npm is required alongside Node.js 22+."
  exit 1
fi

MAJOR=$(node -p "process.versions.node.split('.')[0]")
if [ "$MAJOR" -lt 22 ]; then
  echo "Node.js 22+ is required (found $(node -v)). Upgrade via https://nodejs.org or: brew install node"
  exit 1
fi

DIR="\${DK_MCP_HOME:-\$HOME/.dk-mcp}"
if [ -d "$DIR/.git" ]; then
  echo "Updating existing DK-MCP in $DIR..."
  git -C "$DIR" pull --ff-only
else
  echo "Installing DK-MCP into $DIR..."
  git clone --depth 1 https://github.com/thrugz/dk-mcp.git "$DIR"
fi

cd "$DIR"
if [ -f package-lock.json ]; then
  npm ci --ignore-scripts --no-fund --no-audit
else
  npm install --ignore-scripts --no-fund --no-audit
fi
npm run build
node dist/index.js setup --write

BIN_TARGET="$DIR/dist/index.js"
if [ -d "/opt/homebrew/bin" ] && [ -w "/opt/homebrew/bin" ]; then
  ln -sf "$BIN_TARGET" /opt/homebrew/bin/dk-mcp
elif [ -d "/usr/local/bin" ] && [ -w "/usr/local/bin" ]; then
  ln -sf "$BIN_TARGET" /usr/local/bin/dk-mcp
else
  mkdir -p "$HOME/.local/bin"
  ln -sf "$BIN_TARGET" "$HOME/.local/bin/dk-mcp"
  case ":$PATH:" in
    *":$HOME/.local/bin:"*) ;;
    *) echo "Note: add \$HOME/.local/bin to your PATH to run 'dk-mcp' from anywhere (or run: node $BIN_TARGET <cmd>)." ;;
  esac
fi

echo ""
echo "Opening Skarnlabs local setup UI at http://127.0.0.1:4317 ..."
(sleep 1 && (open "http://127.0.0.1:4317" 2>/dev/null || xdg-open "http://127.0.0.1:4317" 2>/dev/null || true)) &
exec node dist/index.js ui
`;

export function createPublicHttpApp(opts: HttpServerOptions = {}): Server {
  const corsOrigin = opts.corsOrigin ?? process.env.DK_HTTP_CORS_ORIGIN ?? '*';
  const configuredOrigins = opts.allowedOrigins ?? parseCsvList(process.env.DK_HTTP_ALLOWED_ORIGINS);
  const allowedOrigins = configuredOrigins.length > 0 ? new Set(configuredOrigins) : null;
  const configuredHosts = opts.allowedHosts ?? parseCsvList(process.env.DK_HTTP_ALLOWED_HOSTS);
  const allowedHosts = configuredHosts.length > 0 ? new Set(configuredHosts.map((h) => h.toLowerCase())) : null;
  const loopbackOnly = isLoopbackBindHost(opts.host);
  const trustProxy = resolveTrustProxyHops(opts.trustProxy, process.env.DK_TRUST_PROXY);

  const rawRateLimit = process.env.DK_HTTP_RATE_LIMIT;
  const parsedRateLimit = rawRateLimit !== undefined && rawRateLimit.trim() !== '' ? Number(rawRateLimit) : Number.NaN;
  const rateLimit = opts.rateLimitPerMin ?? (Number.isFinite(parsedRateLimit) ? parsedRateLimit : 30);
  const readRateLimit = opts.readRateLimitPerMin ?? (rateLimit <= 0 ? 0 : Math.max(120, rateLimit * 4));
  const maxConcurrentMcp = Math.max(1, opts.maxConcurrentMcp ?? (Number(process.env.DK_HTTP_MAX_CONCURRENT) || 24));
  const mcpLimiter = new RateLimiter(rateLimit);
  const readLimiter = new RateLimiter(readRateLimit);

  const publicClients = createPublicClients({
    ...opts.publicClients,
    ...(opts.dbaHttp ? { dbaHttp: opts.dbaHttp } : {}),
    ...(opts.elpriser ? { elpriser: opts.elpriser } : {}),
  });

  const stats = opts.stats ?? new PublicStatsStore({ statsFile: opts.statsFile });
  const pulse =
    opts.pulse === false
      ? null
      : (opts.pulse ??
        new DenmarkPulseService({
          elpriser: publicClients.elpriser,
          kalender: publicClients.kalender,
          valuta: publicClients.valuta,
          bolig: publicClients.bolig,
          tilbud: publicClients.tilbud,
          dbaHttp: publicClients.dbaHttp,
        }));
  const mcpUrl = process.env.DK_PUBLIC_MCP_URL || 'https://dkmcp.dk/mcp';
  let publicOrigin = 'https://dkmcp.dk';
  let publicHost = 'dkmcp.dk';
  try {
    const parsedMcpUrl = new URL(mcpUrl);
    publicOrigin = parsedMcpUrl.origin;
    publicHost = parsedMcpUrl.host;
  } catch {
    // keep default origin
  }
  const hostedSkills = loadHostedSkills(opts.skillsDir);
  const discoveryLinkHeader = buildDiscoveryLinkHeader(publicOrigin);
  const serverCard = {
    $schema: 'https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json',
    name: 'io.github.thrugz/dk-mcp',
    title: PUBLIC_SERVER_INFO.title,
    version: PUBLIC_SERVER_INFO.version,
    description: PUBLIC_SERVER_INFO.description,
    websiteUrl: publicOrigin,
    icons: [
      { src: `${publicOrigin}/favicon.svg`, mimeType: 'image/svg+xml', sizes: ['any'] },
      { src: `${publicOrigin}/icon.png`, mimeType: 'image/png', sizes: ['128x128'] },
    ],
    repository: {
      url: 'https://github.com/thrugz/dk-mcp',
      source: 'github',
    },
    remotes: [
      {
        type: 'streamable-http',
        url: mcpUrl,
        supportedProtocolVersions: ['2025-11-25', '2025-06-18', '2025-03-26'],
      },
    ],
    authentication: {
      required: false,
      schemes: [],
    },
    documentation: `${publicOrigin}/llms.txt`,
    skillsIndex: `${publicOrigin}/.well-known/agent-skills/index.json`,
  };
  const aiCatalog = {
    specVersion: '0.1',
    host: {
      name: PUBLIC_SERVER_INFO.title,
      url: publicOrigin,
    },
    entries: [
      {
        identifier: `urn:air:${publicHost}:mcp:dk-mcp`,
        displayName: PUBLIC_SERVER_INFO.title,
        description: PUBLIC_SERVER_INFO.description,
        type: 'application/mcp-server-card+json',
        url: `${publicOrigin}/mcp/server-card`,
      },
      {
        identifier: `urn:air:${publicHost}:skills:dk-mcp`,
        displayName: 'DK-MCP Agent Skills',
        description: 'Installable SKILL.md workflows for Danish weekly briefings and company/price vetting.',
        type: 'application/json',
        url: `${publicOrigin}/.well-known/agent-skills/index.json`,
      },
      {
        identifier: `urn:air:${publicHost}:docs:llms`,
        displayName: 'DK-MCP Agent Guide (llms.txt)',
        description: 'Compact Markdown guide and complete tool reference for AI agents.',
        type: 'text/markdown',
        url: `${publicOrigin}/llms.txt`,
      },
      {
        identifier: `urn:air:${publicHost}:api:catalog`,
        displayName: 'DK-MCP API Catalog (RFC 9727)',
        description: 'Machine-readable Linkset catalog of HTTP endpoints.',
        type: 'application/linkset+json',
        url: `${publicOrigin}/.well-known/api-catalog`,
      },
    ],
  };

  // Precomputed static discovery payloads (zero per-request disk I/O or serialization churn)
  const apiCatalogJson = JSON.stringify(buildApiCatalog(publicOrigin, mcpUrl), null, 2);
  const agentSkillsIndexJson = JSON.stringify(buildAgentSkillsIndex(publicOrigin, hostedSkills), null, 2);
  const robotsTxt = buildRobotsTxt(publicOrigin);
  const sitemapXml = buildSitemapXml(publicOrigin, hostedSkills);
  const llmsTxt = buildLlmsTxt(publicOrigin, mcpUrl, VERSION, hostedSkills);

  let cachedLlmsFull: { text: string; tokens: number } | undefined;
  let cachedHomepageMd: { text: string; tokens: number } | undefined;

  const getLlmsFull = async () => {
    if (!cachedLlmsFull) {
      const tools = await listPublicTools();
      const text = buildLlmsFullTxt(publicOrigin, mcpUrl, VERSION, tools, hostedSkills);
      cachedLlmsFull = { text, tokens: estimateMarkdownTokens(text) };
    }
    return cachedLlmsFull;
  };

  const getHomepageMd = async () => {
    if (!cachedHomepageMd) {
      const tools = await listPublicTools();
      const text = buildHomepageMarkdown(publicOrigin, mcpUrl, VERSION, tools, hostedSkills);
      cachedHomepageMd = { text, tokens: estimateMarkdownTokens(text) };
    }
    return cachedHomepageMd;
  };

  const intervalHours = opts.statusIntervalHours ?? (Number(process.env.DK_STATUS_INTERVAL_HOURS) || 12);
  const log = opts.log ?? (() => undefined);
  const statusMonitor =
    opts.statusMonitor ??
    new StatusMonitor({
      intervalMs: Math.max(1, intervalHours) * 60 * 60 * 1000,
      initialReport: opts.initialStatusReport,
      log,
    });
  if (opts.enableStatusProbe) {
    statusMonitor.start();
  }

  if (pulse) {
    // Warm the cached Denmark snapshot in the background so the first crawler/visitor sees live prices immediately
    void pulse.get().catch(() => undefined);
  }

  const mano = opts.mano === undefined ? createManoSpokeFromEnv(process.env, VERSION) : opts.mano;
  mano?.start();
  const analytics = opts.analytics === undefined ? createManoAnalyticsFromEnv(process.env) : opts.analytics;
  const analyticsLimiter = new RateLimiter(rateLimit <= 0 ? 0 : Math.max(120, readRateLimit));
  const noteRateLimited = (ip: string, path: string, req: IncomingMessage) =>
    mano?.record({
      kind: 'rate_limited',
      severity: 'info',
      action: 'blocked',
      ip,
      path,
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null,
    });

  let inflightMcp = 0;

  const getSsrPulse = async () => {
    if (!pulse) return null;
    try {
      return await Promise.race([
        pulse.get(),
        new Promise<null>((resolve) => {
          const t = setTimeout(() => resolve(null), 2500);
          t.unref?.();
        }),
      ]);
    } catch {
      return null;
    }
  };

  const setBaseSecurityHeaders = (
    res: ServerResponse,
    req: IncomingMessage,
    kind: 'html' | 'api',
    scriptHash?: string,
    allowSelfScript = false,
  ): void => applyBaseSecurityHeaders(res, req, kind, scriptHash, allowSelfScript, trustProxy);

  const server = createHttpServer((req, res) => {
    void handleRequest(req, res).catch((err: unknown) => {
      log(`dk-mcp unhandled HTTP error: ${err instanceof Error ? err.message : String(err)}`);
      if (!res.headersSent && !res.writableEnded) {
        setBaseSecurityHeaders(res, req, 'api');
        sendJson(res, 500, { error: 'Internal server error' }, { 'cache-control': 'no-store' });
      } else if (!res.writableEnded) {
        res.end();
      }
    });
  });

  const handleRequest = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const method = (req.method ?? 'GET').toUpperCase();
    const isRead = method === 'GET' || method === 'HEAD';
    const headOnly = method === 'HEAD';

    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://localhost');
    } catch {
      setBaseSecurityHeaders(res, req, 'api');
      sendJson(res, 400, { error: 'Malformed request URL.' }, { 'cache-control': 'no-store' }, headOnly);
      return;
    }

    // Host header validation (DNS rebinding defense when allowlisted or loopback-bound)
    // Exempt direct loopback-peer GET/HEAD /health so Docker HEALTHCHECK succeeds with DK_HTTP_ALLOWED_HOSTS.
    const peerIp = normalizeIp(req.socket?.remoteAddress ?? 'unknown');
    const isLoopbackHealthCheck = isRead && url.pathname === '/health' && isLoopbackPeerIp(peerIp);
    const rawHost = typeof req.headers.host === 'string' ? req.headers.host.trim() : '';
    const hostHostname = rawHost.replace(/:\d+$/, '').toLowerCase();
    if (
      allowedHosts &&
      !isLoopbackHealthCheck &&
      (!rawHost || (!allowedHosts.has(rawHost.toLowerCase()) && !allowedHosts.has(hostHostname)))
    ) {
      setBaseSecurityHeaders(res, req, 'api');
      sendJson(res, 403, { error: 'Forbidden host.' }, { 'cache-control': 'no-store' }, headOnly);
      return;
    }
    if (loopbackOnly && (!rawHost || !isLoopbackHostHeader(rawHost))) {
      setBaseSecurityHeaders(res, req, 'api');
      sendJson(res, 403, { error: 'Forbidden host.' }, { 'cache-control': 'no-store' }, headOnly);
      return;
    }

    if (method === 'OPTIONS') {
      setBaseSecurityHeaders(res, req, 'api');
      setCors(res, req, corsOrigin, allowedOrigins);
      res.statusCode = 204;
      res.end();
      return;
    }

    const ip = extractClientIp(req, trustProxy);
    if (mano && matchDecoy(url.pathname) && !(mano.isBanned(ip) && mano.isSwitchEnabled('ban_enforcement'))) {
      const rl = readLimiter.check(ip);
      setRateLimitHeaders(res, rl);
      if (!rl.allowed) {
        setBaseSecurityHeaders(res, req, 'api');
        noteRateLimited(ip, url.pathname, req);
        sendJson(
          res,
          429,
          { error: 'Rate limit exceeded. Please slow down.' },
          { 'cache-control': 'no-store', 'retry-after': String(rl.resetSeconds) },
          headOnly,
        );
        return;
      }
    }
    if (mano && mano.guard(req, res, url.pathname, ip)) return;

    if (url.pathname === '/health' && isRead) {
      setBaseSecurityHeaders(res, req, 'api');
      setCors(res, req, corsOrigin, allowedOrigins);
      sendJson(
        res,
        200,
        {
          status: 'ok',
          name: PUBLIC_SERVER_INFO.name,
          title: PUBLIC_SERVER_INFO.title,
          mode: 'public-read-only',
          version: VERSION,
        },
        { 'cache-control': 'no-store' },
        headOnly,
      );
      return;
    }

    if (url.pathname === '/a.js' && isRead) {
      setBaseSecurityHeaders(res, req, 'api');
      const rl = readLimiter.check(ip);
      setRateLimitHeaders(res, rl);
      if (!rl.allowed) {
        noteRateLimited(ip, url.pathname, req);
        sendJson(
          res,
          429,
          { error: 'Rate limit exceeded. Please slow down.' },
          { 'cache-control': 'no-store', 'retry-after': String(rl.resetSeconds) },
          headOnly,
        );
        return;
      }
      if (!analytics?.enabled) {
        sendBody(req, res, 404, 'text/plain; charset=utf-8', '', { 'cache-control': 'no-store' });
        return;
      }
      await analytics.serveScript(req, res);
      return;
    }

    if (url.pathname === '/a/track' && method === 'POST') {
      setBaseSecurityHeaders(res, req, 'api');
      if (!analytics?.enabled) {
        res.writeHead(202, { 'cache-control': 'no-store' });
        res.end();
        return;
      }
      const rl = analyticsLimiter.check(ip);
      if (!rl.allowed) {
        res.writeHead(202, { 'cache-control': 'no-store' });
        res.end();
        return;
      }
      await analytics.handleTrack(req, res, ip);
      return;
    }

    const iconAsset = DK_ICON_ROUTES[url.pathname];
    if (iconAsset && isRead) {
      setBaseSecurityHeaders(res, req, 'api');
      sendBody(req, res, 200, iconAsset.contentType, iconAsset.body, {
        'cache-control': 'public, max-age=86400',
      });
      return;
    }

    const fontAsset = DK_FONT_ROUTES[url.pathname];
    if (fontAsset && isRead) {
      setBaseSecurityHeaders(res, req, 'api');
      sendBody(req, res, 200, fontAsset.contentType, fontAsset.body, {
        'cache-control': 'public, max-age=31536000, immutable',
      });
      return;
    }


    if (
      isRead &&
      (url.pathname === '/mcp/server-card' ||
        url.pathname === '/.well-known/mcp/server-card.json' ||
        url.pathname === '/.well-known/mcp.json')
    ) {
      setBaseSecurityHeaders(res, req, 'api');
      setCors(res, req, corsOrigin, allowedOrigins);
      const contentType =
        url.pathname === '/mcp/server-card' ? 'application/mcp-server-card+json; charset=utf-8' : 'application/json; charset=utf-8';
      sendJson(
        res,
        200,
        serverCard,
        {
          'content-type': contentType,
          'cache-control': 'public, max-age=3600',
        },
        headOnly,
      );
      return;
    }

    if ((url.pathname === '/.well-known/ai-catalog.json' || url.pathname === '/.well-known/ard.json') && isRead) {
      setBaseSecurityHeaders(res, req, 'api');
      setCors(res, req, corsOrigin, allowedOrigins);
      sendJson(res, 200, aiCatalog, { 'cache-control': 'public, max-age=3600' }, headOnly);
      return;
    }

    if (url.pathname === '/.well-known/api-catalog' && isRead) {
      setBaseSecurityHeaders(res, req, 'api');
      setCors(res, req, corsOrigin, allowedOrigins);
      sendBody(
        req,
        res,
        200,
        'application/linkset+json; profile="https://www.rfc-editor.org/info/rfc9727"; charset=utf-8',
        apiCatalogJson,
        { 'cache-control': 'public, max-age=3600' },
      );
      return;
    }

    if (url.pathname === '/.well-known/agent-skills/index.json' && isRead) {
      setBaseSecurityHeaders(res, req, 'api');
      setCors(res, req, corsOrigin, allowedOrigins);
      sendBody(req, res, 200, 'application/json; charset=utf-8', agentSkillsIndexJson, {
        'cache-control': 'public, max-age=3600',
      });
      return;
    }

    const skillMatch = url.pathname.match(/^\/(?:\.well-known\/agent-skills|skills)\/([a-z0-9-]+)\/SKILL\.md$/);
    if (skillMatch && isRead) {
      const skill = findHostedSkill(skillMatch[1]!, hostedSkills);
      if (skill) {
        setBaseSecurityHeaders(res, req, 'api');
        setCors(res, req, corsOrigin, allowedOrigins);
        sendBody(req, res, 200, 'text/markdown; charset=utf-8', skill.raw, {
          'cache-control': 'public, max-age=3600',
          'content-signal': CONTENT_SIGNAL_HEADER,
          'x-markdown-tokens': String(estimateMarkdownTokens(skill.raw.toString('utf8'))),
        });
        return;
      }
    }

    if (url.pathname === '/robots.txt' && isRead) {
      setBaseSecurityHeaders(res, req, 'api');
      sendBody(req, res, 200, 'text/plain; charset=utf-8', robotsTxt, {
        'cache-control': 'public, max-age=3600',
        'content-signal': CONTENT_SIGNAL_HEADER,
      });
      return;
    }

    if (url.pathname === '/sitemap.xml' && isRead) {
      setBaseSecurityHeaders(res, req, 'api');
      sendBody(req, res, 200, 'application/xml; charset=utf-8', sitemapXml, {
        'cache-control': 'public, max-age=3600',
      });
      return;
    }

    if (url.pathname === '/llms.txt' && isRead) {
      setBaseSecurityHeaders(res, req, 'api');
      setCors(res, req, corsOrigin, allowedOrigins);
      sendBody(req, res, 200, 'text/markdown; charset=utf-8', llmsTxt, {
        'cache-control': 'public, max-age=3600',
        'content-signal': CONTENT_SIGNAL_HEADER,
        'x-markdown-tokens': String(estimateMarkdownTokens(llmsTxt)),
      });
      return;
    }

    if (url.pathname === '/llms-full.txt' && isRead) {
      setBaseSecurityHeaders(res, req, 'api');
      setCors(res, req, corsOrigin, allowedOrigins);
      const rl = readLimiter.check(ip);
      setRateLimitHeaders(res, rl);
      if (!rl.allowed) {
        noteRateLimited(ip, url.pathname, req);
        sendJson(res, 429, { error: 'Rate limit exceeded. Please slow down.' }, { 'retry-after': String(rl.resetSeconds) }, headOnly);
        return;
      }
      const full = await getLlmsFull();
      sendBody(req, res, 200, 'text/markdown; charset=utf-8', full.text, {
        'cache-control': 'public, max-age=3600',
        'content-signal': CONTENT_SIGNAL_HEADER,
        'x-markdown-tokens': String(full.tokens),
      });
      return;
    }

    if (url.pathname === '/index.md' && isRead) {
      setBaseSecurityHeaders(res, req, 'api');
      setCors(res, req, corsOrigin, allowedOrigins);
      const rl = readLimiter.check(ip);
      setRateLimitHeaders(res, rl);
      if (!rl.allowed) {
        noteRateLimited(ip, url.pathname, req);
        sendJson(res, 429, { error: 'Rate limit exceeded. Please slow down.' }, { 'retry-after': String(rl.resetSeconds) }, headOnly);
        return;
      }
      const md = await getHomepageMd();
      sendBody(req, res, 200, 'text/markdown; charset=utf-8', md.text, {
        'cache-control': 'public, max-age=3600',
        'content-signal': CONTENT_SIGNAL_HEADER,
        'x-markdown-tokens': String(md.tokens),
        link: discoveryLinkHeader,
      });
      return;
    }

    if (url.pathname === '/status.json' && isRead) {
      setBaseSecurityHeaders(res, req, 'api');
      setCors(res, req, corsOrigin, allowedOrigins);
      const rl = readLimiter.check(ip);
      setRateLimitHeaders(res, rl);
      if (!rl.allowed) {
        noteRateLimited(ip, url.pathname, req);
        sendJson(res, 429, { error: 'Rate limit exceeded. Please slow down.' }, { 'retry-after': String(rl.resetSeconds) }, headOnly);
        return;
      }
      sendJson(res, 200, statusMonitor.getSnapshot(), { 'cache-control': 'public, max-age=60' }, headOnly);
      return;
    }

    if (url.pathname === '/stats' && isRead) {
      setBaseSecurityHeaders(res, req, 'api');
      setCors(res, req, corsOrigin, allowedOrigins);
      const rl = readLimiter.check(ip);
      setRateLimitHeaders(res, rl);
      if (!rl.allowed) {
        noteRateLimited(ip, url.pathname, req);
        sendJson(res, 429, { error: 'Rate limit exceeded. Please slow down.' }, { 'retry-after': String(rl.resetSeconds) }, headOnly);
        return;
      }
      const base = stats.snapshot();
      const wantPulse = pulse !== null && url.searchParams.get('pulse') !== '0';
      const body: PublicStatsResponse = wantPulse ? { ...base, pulse: await pulse.get() } : base;
      sendJson(res, 200, body, { 'cache-control': 'no-store' }, headOnly);
      return;
    }

    if (url.pathname === '/install.sh' && isRead) {
      setBaseSecurityHeaders(res, req, 'api');
      const rl = readLimiter.check(ip);
      setRateLimitHeaders(res, rl);
      if (!rl.allowed) {
        noteRateLimited(ip, url.pathname, req);
        sendJson(res, 429, { error: 'Rate limit exceeded. Please slow down.' }, { 'retry-after': String(rl.resetSeconds) }, headOnly);
        return;
      }
      if (!headOnly) {
        stats.recordInstallFetch();
        analytics?.trackServerEvent({ name: 'install_script_fetch', path: '/install.sh' });
      }
      sendBody(req, res, 200, 'text/x-shellscript; charset=utf-8', INSTALL_SH, {
        'cache-control': 'public, max-age=300',
      });
      return;
    }

    if (url.pathname === '/' && isRead) {
      const rl = readLimiter.check(ip);
      setRateLimitHeaders(res, rl);
      if (!rl.allowed) {
        setBaseSecurityHeaders(res, req, 'api');
        noteRateLimited(ip, url.pathname, req);
        sendJson(res, 429, { error: 'Rate limit exceeded. Please slow down.' }, { 'retry-after': String(rl.resetSeconds) }, headOnly);
        return;
      }
      if (prefersMarkdown(req.headers.accept)) {
        setBaseSecurityHeaders(res, req, 'api');
        setCors(res, req, corsOrigin, allowedOrigins);
        const md = await getHomepageMd();
        sendBody(req, res, 200, 'text/markdown; charset=utf-8', md.text, {
          'cache-control': 'public, max-age=300',
          vary: 'Accept, Accept-Language',
          link: discoveryLinkHeader,
          'content-signal': CONTENT_SIGNAL_HEADER,
          'x-markdown-tokens': String(md.tokens),
        });
        return;
      }
      if (!prefersJson(req.headers.accept)) {
        const queryLangRaw = (url.searchParams.get('lang') ?? '').trim().toLowerCase();
        const explicitLang =
          queryLangRaw === 'da' || queryLangRaw.startsWith('da-') || queryLangRaw.startsWith('da_')
            ? 'da'
            : queryLangRaw === 'en' || queryLangRaw.startsWith('en-') || queryLangRaw.startsWith('en_')
              ? 'en'
              : undefined;
        const lang = detectLang(req.headers['accept-language'], explicitLang);
        const pulseSnap = await getSsrPulse();
        const statsSnap = stats.snapshot();
        const analyticsEnabled = Boolean(analytics?.enabled);
        const { html, scriptHash } = renderLandingPage({
          mcpUrl,
          version: VERSION,
          lang,
          explicitLang,
          pulse: pulseSnap,
          stats: statsSnap,
          analyticsEnabled,
        });
        setBaseSecurityHeaders(res, req, 'html', scriptHash, analyticsEnabled);
        sendBody(req, res, 200, 'text/html; charset=utf-8', html, {
          'cache-control': 'public, max-age=60, stale-while-revalidate=300',
          vary: 'Accept, Accept-Language',
          link: discoveryLinkHeader,
          'content-signal': CONTENT_SIGNAL_HEADER,
        });
        return;
      }
      setBaseSecurityHeaders(res, req, 'api');
      setCors(res, req, corsOrigin, allowedOrigins);
      const [toolDefs, prompts] = await Promise.all([listPublicTools(), listPublicPromptNames()]);
      const tools = toolDefs.map((t) => t.name);
      sendJson(
        res,
        200,
        {
          name: PUBLIC_SERVER_INFO.name,
          title: PUBLIC_SERVER_INFO.title,
          version: VERSION,
          mode: 'public-read-only',
          origin: publicOrigin,
          mcpEndpoint: '/mcp',
          compactEndpoint: '/mcp/compact',
          bundles: Object.keys(PUBLIC_BUNDLES),
          serverCardEndpoint: '/mcp/server-card',
          wellKnownServerCard: '/.well-known/mcp/server-card.json',
          aiCatalog: '/.well-known/ai-catalog.json',
          apiCatalog: '/.well-known/api-catalog',
          agentSkills: '/.well-known/agent-skills/index.json',
          llmsTxt: '/llms.txt',
          llmsFullTxt: '/llms-full.txt',
          statusEndpoint: '/status.json',
          statsEndpoint: '/stats',
          installer: '/install.sh',
          tools,
          prompts,
          privacy: 'Public Danish tools only. Zero login, zero cookies, zero user data stored.',
          localRepo: 'https://github.com/thrugz/dk-mcp',
        },
        {
          vary: 'Accept, Accept-Language',
          link: discoveryLinkHeader,
          'content-signal': CONTENT_SIGNAL_HEADER,
        },
        headOnly,
      );
      return;
    }

    const mcpPathMatch = url.pathname === '/mcp' || url.pathname.startsWith('/mcp/');
    const rawMcpSubpath = url.pathname.startsWith('/mcp/') ? url.pathname.slice(5).replace(/\/+$/, '') : '';
    let mcpSubpath = '';
    let mcpSubpathValid = true;
    if (rawMcpSubpath) {
      try {
        mcpSubpath = decodeURIComponent(rawMcpSubpath);
      } catch {
        mcpSubpathValid = false;
      }
    }
    const isKnownMcpSubpath =
      mcpSubpathValid && (!mcpSubpath || mcpSubpath === 'compact' || resolvePublicBundle(mcpSubpath) !== undefined);

    if (mcpPathMatch && isKnownMcpSubpath) {
      setBaseSecurityHeaders(res, req, 'api');
      setCors(res, req, corsOrigin, allowedOrigins);
      res.setHeader('cache-control', 'no-store');

      // Origin validation for MCP Streamable HTTP (DNS rebinding & cross-site protection)
      const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
      if (origin) {
        if (allowedOrigins && !allowedOrigins.has(origin)) {
          sendJson(res, 403, { jsonrpc: '2.0', error: { code: -32000, message: 'Forbidden origin.' }, id: null });
          return;
        }
        if (loopbackOnly && !allowedOrigins && !isLoopbackOriginHeader(origin)) {
          sendJson(res, 403, { jsonrpc: '2.0', error: { code: -32000, message: 'Forbidden origin.' }, id: null });
          return;
        }
      }

      if (method !== 'POST') {
        res.setHeader('allow', 'POST, OPTIONS');
        sendJson(
          res,
          405,
          {
            jsonrpc: '2.0',
            error: { code: -32000, message: 'Method not allowed. Use POST /mcp (stateless Streamable HTTP).' },
            id: null,
          },
          undefined,
          headOnly,
        );
        return;
      }

      const baseRl = mcpLimiter.check(ip, Date.now(), 1);
      setRateLimitHeaders(res, baseRl);
      if (!baseRl.allowed) {
        res.setHeader('retry-after', String(baseRl.resetSeconds));
        noteRateLimited(ip, url.pathname, req);
        sendJson(res, 429, {
          jsonrpc: '2.0',
          error: { code: -32000, message: 'Rate limit exceeded. Please slow down.' },
          id: null,
        });
        return;
      }

      const modeParam = url.searchParams.get('mode') ?? undefined;
      const parsedMode: ServerMode | undefined =
        mcpSubpath === 'compact' ? (modeParam ? parseServerMode(modeParam) : 'compact') : parseServerMode(modeParam);
      if (!parsedMode) {
        sendJson(res, 400, {
          jsonrpc: '2.0',
          error: { code: -32602, message: `Invalid mode "${modeParam}". Valid modes: full, compact.` },
          id: null,
        });
        return;
      }

      const pathBundle = mcpSubpath && mcpSubpath !== 'compact' ? mcpSubpath : undefined;
      const selection = parsePublicSelection({
        servicesRaw: url.searchParams.get('services') ?? url.searchParams.get('modules') ?? undefined,
        bundleRaw: url.searchParams.get('bundle') ?? pathBundle,
      });
      if (!selection.ok) {
        sendJson(res, 400, {
          jsonrpc: '2.0',
          error: { code: -32602, message: selection.error },
          id: null,
        });
        return;
      }

      const contentType = (req.headers['content-type'] ?? '').toLowerCase();
      if (!contentType.includes('application/json')) {
        sendJson(res, 415, {
          jsonrpc: '2.0',
          error: { code: -32700, message: 'Unsupported Media Type. Expected application/json.' },
          id: null,
        });
        return;
      }

      const parsed = await readJsonBody(req);
      if (!parsed.ok) {
        sendJson(res, parsed.status, {
          jsonrpc: '2.0',
          error: { code: -32700, message: parsed.message },
          id: null,
        });
        return;
      }

      const batchCost = Array.isArray(parsed.value) ? parsed.value.length : 1;
      if (batchCost > 1) {
        const batchRl = mcpLimiter.check(ip, Date.now(), batchCost - 1);
        setRateLimitHeaders(res, batchRl);
        if (!batchRl.allowed) {
          res.setHeader('retry-after', String(batchRl.resetSeconds));
          noteRateLimited(ip, url.pathname, req);
          sendJson(res, 429, {
            jsonrpc: '2.0',
            error: { code: -32000, message: 'Rate limit exceeded. Please slow down.' },
            id: null,
          });
          return;
        }
      }

      if (inflightMcp >= maxConcurrentMcp) {
        res.setHeader('retry-after', '5');
        sendJson(res, 503, {
          jsonrpc: '2.0',
          error: { code: -32000, message: 'Server busy. Please retry shortly.' },
          id: null,
        });
        return;
      }

      const isBg = req.headers['x-dk-mcp-bg'] === '1';
      if (!isBg) {
        stats.recordFromJsonRpcBody(parsed.value);
      }

      inflightMcp += 1;
      let mcpServer: ReturnType<typeof createPublicServer> | undefined;
      let transport: StreamableHTTPServerTransport | undefined;
      let cleanedUp = false;
      const cleanup = () => {
        if (cleanedUp) return;
        cleanedUp = true;
        inflightMcp = Math.max(0, inflightMcp - 1);
        if (transport) void transport.close().catch(() => undefined);
        if (mcpServer) void mcpServer.close().catch(() => undefined);
      };
      res.once('close', cleanup);
      try {
        mcpServer = createPublicServer({
          ...publicClients,
          websiteUrl: publicOrigin,
          services: selection.services,
          mode: parsedMode,
          onToolCall: isBg
            ? undefined
            : (toolName) => {
                stats.recordToolCall(toolName);
                analytics?.trackServerEvent({ name: 'mcp_tool_call', path: url.pathname, props: { tool: toolName } });
              },
        });
        transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
        await mcpServer.connect(transport);
        await transport.handleRequest(req, res, parsed.value);
      } catch (e) {
        log(`dk-mcp /mcp error: ${(e as Error).message}`);
        if (!res.headersSent) {
          sendJson(res, 500, {
            jsonrpc: '2.0',
            error: { code: -32603, message: 'Internal server error' },
            id: null,
          });
        } else if (!res.writableEnded) {
          res.end();
        }
        cleanup();
      } finally {
        if (res.writableEnded || !mcpServer || !transport) cleanup();
      }
      return;
    }

    mano?.recordNotFound(ip, url.pathname, typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null);
    setBaseSecurityHeaders(res, req, 'api');
    sendJson(
      res,
      404,
      {
        error:
          'Not found. MCP endpoint is POST /mcp; discovery is GET /.well-known/mcp/server-card.json, GET /.well-known/ai-catalog.json, GET /.well-known/agent-skills/index.json, GET /llms.txt; health is GET /health; status is GET /status.json.',
      },
      undefined,
      headOnly,
    );
  };

  // Harden Node HTTP server timeouts against Slowloris / slow-body attacks
  server.headersTimeout = 10_000;
  server.requestTimeout = 30_000;
  server.keepAliveTimeout = 5_000;
  server.maxHeadersCount = 64;

  let manoStopPromise: Promise<void> | undefined;
  const stopManoOnce = (): Promise<void> => {
    if (!mano) return Promise.resolve();
    if (!manoStopPromise) manoStopPromise = mano.stop().catch(() => undefined);
    return manoStopPromise;
  };
  serverShutdownHooks.set(server, stopManoOnce);

  server.on('close', () => {
    statusMonitor.stop();
    void stopManoOnce();
  });
  return server;
}

export function resolveHttpPort(optPort: number | undefined, env: NodeJS.ProcessEnv = process.env): number {
  if (optPort !== undefined) {
    if (!Number.isInteger(optPort) || optPort < 0 || optPort > 65535) {
      throw new Error(`Invalid HTTP port "${optPort}". Expected an integer between 1 and 65535.`);
    }
    return optPort;
  }
  const rawEnv = env.PORT?.trim() || env.DK_HTTP_PORT?.trim() || '';
  if (!rawEnv) return 3000;
  if (!/^\d+$/.test(rawEnv)) {
    throw new Error(`Invalid PORT/DK_HTTP_PORT "${rawEnv}". Expected an integer between 1 and 65535.`);
  }
  const parsed = Number(rawEnv);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new Error(`Invalid PORT/DK_HTTP_PORT "${rawEnv}". Expected an integer between 1 and 65535.`);
  }
  return parsed;
}

export async function runPublicHttp(opts: HttpServerOptions = {}): Promise<Server> {
  const port = resolveHttpPort(opts.port, process.env);
  const explicitHost = opts.host ?? process.env.HOST ?? process.env.DK_HTTP_HOST;
  const host = explicitHost ?? '::';
  const log = opts.log ?? ((s: string) => process.stderr.write(`${s}\n`));
  const enableStatusProbe = opts.enableStatusProbe ?? process.env.DK_STATUS_PROBE !== '0';
  const stats = opts.stats ?? new PublicStatsStore({ statsFile: opts.statsFile });
  const server = createPublicHttpApp({ ...opts, host, stats, log, enableStatusProbe });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log(`dk-mcp received ${signal}; draining connections and flushing stats...`);
    stats.flushNow();
    server.closeIdleConnections?.();
    const forceTimer = setTimeout(() => {
      log('dk-mcp shutdown timed out; forcing exit.');
      process.exit(0);
    }, 8_000);
    forceTimer.unref?.();
    server.close(() => {
      void (serverShutdownHooks.get(server)?.() ?? Promise.resolve()).finally(() => {
        clearTimeout(forceTimer);
        stats.flushNow();
        process.exit(0);
      });
    });
  };
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));

  const listenOn = (targetHost: string) =>
    new Promise<void>((resolve, reject) => {
      const onError = (err: NodeJS.ErrnoException) => {
        server.off('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        server.off('error', onError);
        resolve();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(targetHost === '::' ? { port, host: targetHost, ipv6Only: false } : { port, host: targetHost });
    });

  let boundHost = host;
  try {
    await listenOn(host);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (!explicitHost && (code === 'EAFNOSUPPORT' || code === 'EADDRNOTAVAIL' || code === 'EINVAL')) {
      boundHost = '0.0.0.0';
      await listenOn(boundHost);
    } else {
      throw err;
    }
  }
  const displayHost = boundHost.includes(':') ? `[${boundHost}]` : boundHost;
  log(`dk-mcp (public read-only Streamable HTTP) listening on http://${displayHost}:${port}/mcp`);
  log('Privacy mode: 34 public Danish modules (zero login, zero cookies, zero user tracking; anonymous integer counters at /stats).');
  return server;
}
