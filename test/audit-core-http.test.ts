import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { createManoAnalyticsProxy } from '../src/analytics.js';
import { inferModuleFromToolName, searchCompactCatalog } from '../src/core/compact.js';
import {
  DEFAULT_SERVICES,
  isPersonalServiceConfigured,
  parsePublicSelection,
  resolvePublicBundle,
  type ServiceName,
} from '../src/core/config.js';
import { fetchWithRedirectGuard, readBufferBounded, readTextBounded } from '../src/core/http-guard.js';
import { buildLlmsTxt } from '../src/discovery.js';
import { checkRemoteMcpEndpoint } from '../src/health-check.js';
import {
  createPublicHttpApp,
  extractClientIp,
  isHttpsRequest,
  normalizeIp,
  resolveHttpPort,
} from '../src/http-server.js';
import { ManoSpoke } from '../src/mano.js';
import { communityAndGroupDigestPromptText } from '../src/prompts/workflows.js';
import { mergeDesktopConfig } from '../src/setup.js';
import { DenmarkPulseService } from '../src/stats.js';
import { registerDkTools, type LocalModuleController, type ModuleSnapshot } from '../src/tools/dk.js';
import { resolveNpmCommand, validateUpdateBranch } from '../src/update.js';

const execFileAsync = promisify(execFile);

async function listen(app: ReturnType<typeof createPublicHttpApp>) {
  await new Promise<void>((r) => app.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
}

function fakeManoHub() {
  const calls: Array<{ url: string; method: string; body: unknown }> = [];
  let bannedIps: Array<{ ip: string; expiresAt: string }> = [];
  let switches: Record<string, { value: unknown; effective: unknown }> = {};
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : null });
    if (url.endsWith('/v1/switches')) {
      return new Response(JSON.stringify({ switches, bannedIps }), { status: 200, headers: { etag: 'W/"1"' } });
    }
    return new Response('{}', { status: 202 });
  }) as typeof fetch;
  return {
    calls,
    fetchImpl,
    setBans: (list: Array<{ ip: string; expiresAt: string }>) => {
      bannedIps = list;
    },
    setSwitches: (next: Record<string, { value: unknown; effective: unknown }>) => {
      switches = next;
    },
  };
}

test('[H1] resolvePublicBundle and HTTP /mcp reject prototype properties like constructor', async () => {
  assert.equal(resolvePublicBundle('constructor'), undefined);
  assert.equal(resolvePublicBundle('toString'), undefined);
  assert.equal(resolvePublicBundle('__proto__'), undefined);
  assert.equal(resolvePublicBundle('valueOf'), undefined);
  assert.equal(resolvePublicBundle('indkøb'), 'shopping');

  const sel = parsePublicSelection({ bundleRaw: 'constructor' });
  assert.equal(sel.ok, false);

  const app = createPublicHttpApp({ mano: null, analytics: null, pulse: false, enableStatusProbe: false, statsFile: null });
  const base = await listen(app);
  try {
    const r1 = await fetch(`${base}/mcp/constructor`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    assert.equal(r1.status, 404);

    const r2 = await fetch(`${base}/mcp?bundle=constructor`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    assert.equal(r2.status, 400);
  } finally {
    await new Promise<void>((r) => app.close(() => r()));
  }
});

test('[H2 + M5] ManoSpoke answers HEAD decoys without consuming tarpit slots, survives broken sockets, and sets security headers', async () => {
  const hub = fakeManoHub();
  const mano = new ManoSpoke({ hubUrl: 'https://mano.example', token: 'tok', fetchImpl: hub.fetchImpl });
  const app = createPublicHttpApp({
    mano,
    analytics: null,
    pulse: false,
    enableStatusProbe: false,
    statsFile: null,
    rateLimitPerMin: 0,
  });
  const base = await listen(app);
  try {
    // 20 HEAD requests on /.env must all answer 200 immediately with security headers and 0 tarpit slots consumed
    for (let i = 0; i < 20; i++) {
      const res = await fetch(`${base}/.env`, { method: 'HEAD' });
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('x-frame-options'), 'DENY');
      assert.match(res.headers.get('content-security-policy') ?? '', /default-src 'none'/);
      assert.equal(await res.text(), '');
    }
    await mano.heartbeat();
    const beat = hub.calls.find((c) => c.url.endsWith('/v1/heartbeat'))?.body as { tarpitOpen: number };
    assert.equal(beat.tarpitOpen, 0);

    // Attack probe 403 and maze 200 also carry strict security headers
    const probeRes = await fetch(`${base}/search?q=%3Cscript%3Ealert(1)%3C/script%3E`);
    assert.equal(probeRes.status, 403);
    assert.equal(probeRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(probeRes.headers.get('x-frame-options'), 'DENY');
    assert.match(probeRes.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);

    const mazeRes = await fetch(`${base}/api/internal/agent-token`);
    assert.equal(mazeRes.status, 200);
    assert.equal(mazeRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(mazeRes.headers.get('x-frame-options'), 'DENY');
    assert.match(mazeRes.headers.get('content-security-policy') ?? '', /default-src 'none'/);

    // Broken socket throwing inside res.write() must not throw uncaught exceptions or leak tarpit slots
    const fakeReq = { method: 'GET', url: '/.env', headers: {} } as IncomingMessage;
    const fakeRes = Object.assign(new EventEmitter(), {
      headersSent: false,
      writableEnded: false,
      destroyed: false,
      writeHead() {
        this.headersSent = true;
      },
      write() {
        throw new Error('EPIPE broken pipe');
      },
      end() {
        this.writableEnded = true;
      },
    }) as unknown as ServerResponse;
    assert.doesNotThrow(() => mano.guard(fakeReq, fakeRes, '/.env', '198.51.100.77'));

    await mano.heartbeat();
    const beats = hub.calls
      .filter((c) => c.url.endsWith('/v1/heartbeat'))
      .map((c) => (c.body as { tarpitOpen: number }).tarpitOpen);
    assert.equal(beats[beats.length - 1], 0);
  } finally {
    await mano.stop();
    await new Promise<void>((r) => app.close(() => r()));
  }
});

test('[M5+Low] ManoSpoke rate-limits decoys, enforces per-IP event cap, guards non-string switches, and caps bans at 10,000', async () => {
  const hub = fakeManoHub();
  const mano = new ManoSpoke({ hubUrl: 'https://mano.example', token: 'tok', fetchImpl: hub.fetchImpl });

  // Non-string switch values do not crash isSwitchEnabled or getLabyrinthMode
  hub.setSwitches({
    decoys_enabled: { value: false, effective: 'true' },
    ban_enforcement: { value: 1, effective: 'true' },
    weird_obj: { value: { nested: true }, effective: 'true' },
    labyrinth_mode: { value: 12345, effective: 'recovery' },
  });
  await mano.poll();
  assert.equal(mano.isSwitchEnabled('decoys_enabled'), false);
  assert.equal(mano.isSwitchEnabled('ban_enforcement'), true);
  assert.equal(mano.isSwitchEnabled('weird_obj'), true);
  assert.equal(mano.getLabyrinthMode(), 'recovery');

  // Bans map capped at 10,000 entries
  const exp = new Date(Date.now() + 300_000).toISOString();
  const manyBans = Array.from({ length: 10_500 }, (_, i) => ({
    ip: `10.${Math.floor(i / 256) % 256}.${i % 256}.1`,
    expiresAt: exp,
  }));
  hub.setBans(manyBans);
  hub.setSwitches({ decoys_enabled: { value: 'true', effective: 'true' }, ban_enforcement: { value: 'true', effective: 'true' } });
  await mano.poll();
  assert.equal(mano.isBanned('10.0.0.1'), true);
  assert.equal(mano.isBanned(manyBans[10_200]!.ip), false);

  // Per-IP event cap prevents one noisy IP from exhausting global 20/s cap
  const noisy = new ManoSpoke({ hubUrl: 'https://mano.example', token: 'tok', fetchImpl: hub.fetchImpl });
  for (let i = 0; i < 30; i++) {
    noisy.record({ kind: 'attack_probe', severity: 'warning', action: 'blocked', ip: '198.51.100.1', path: `/p${i}` });
  }
  noisy.record({ kind: 'attack_probe', severity: 'warning', action: 'blocked', ip: '198.51.100.2', path: '/other' });
  await noisy.flush();
  const recorded = hub.calls
    .filter((c) => c.url.endsWith('/v1/events'))
    .flatMap((c) => (c.body as { events: Array<{ ip: string; path: string }> }).events);
  const ip1Events = recorded.filter((e) => e.ip === '198.51.100.1');
  const ip2Events = recorded.filter((e) => e.ip === '198.51.100.2');
  assert.ok(ip1Events.length <= 6 && ip1Events.length > 0, `expected <= 6 events for noisy IP, got ${ip1Events.length}`);
  assert.equal(ip2Events.length, 1, 'second IP must not be blinded by noisy IP');
  assert.ok(noisy.getDroppedCount() >= 24);
  await noisy.stop();

  // Decoy and /api/internal/agent-token endpoints are rate-limited via readLimiter
  const app = createPublicHttpApp({
    mano,
    analytics: null,
    pulse: false,
    enableStatusProbe: false,
    statsFile: null,
    readRateLimitPerMin: 2,
  });
  const base = await listen(app);
  try {
    const r1 = await fetch(`${base}/api/internal/agent-token`, { headers: { 'x-forwarded-for': '203.0.113.50' } });
    const r2 = await fetch(`${base}/api/internal/agent-token`, { headers: { 'x-forwarded-for': '203.0.113.50' } });
    const r3 = await fetch(`${base}/api/internal/agent-token`, { headers: { 'x-forwarded-for': '203.0.113.50' } });
    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.equal(r3.status, 429);
    assert.equal(r3.headers.get('x-content-type-options'), 'nosniff');
  } finally {
    await mano.stop();
    await new Promise<void>((r) => app.close(() => r()));
  }
});

test('[M1] Loopback GET/HEAD /health bypasses allowedHosts while other routes enforce allowedHosts', async () => {
  const app = createPublicHttpApp({
    mano: null,
    analytics: null,
    pulse: false,
    enableStatusProbe: false,
    statsFile: null,
    allowedHosts: ['dkmcp.dk'],
  });
  const base = await listen(app);
  try {
    const hGet = await fetch(`${base}/health`);
    assert.equal(hGet.status, 200);
    const hHead = await fetch(`${base}/health`, { method: 'HEAD' });
    assert.equal(hHead.status, 200);

    // Non-health routes still enforce allowedHosts
    const rootRes = await fetch(`${base}/`);
    assert.equal(rootRes.status, 403);

    // Non-GET/HEAD on /health does not bypass allowedHosts
    const postHealth = await fetch(`${base}/health`, { method: 'POST' });
    assert.equal(postHealth.status, 403);
  } finally {
    await new Promise<void>((r) => app.close(() => r()));
  }
});

test('[M2] mergeDesktopConfig preserves user env credentials and guards array mcpServers', () => {
  const existing = JSON.stringify({
    mcpServers: {
      other: { command: 'other-bin', args: [] },
      dk: {
        command: '/old/node',
        args: ['/old/index.js'],
        env: {
          DK_SERVICES: 'elpriser',
          DK_MODE: 'compact',
          DK_ENABLE_WRITE: '1',
          HOLDSPORT_USER: 'alice',
          HOLDSPORT_PASSWORD: 'secret-hs',
          NEMLIG_USERNAME: 'alice@example.dk',
          NEMLIG_PASSWORD: 'secret-nem',
          TRADERA_APP_ID: '1234',
          TRADERA_APP_KEY: 'key-xyz',
        },
      },
    },
  });

  const merged = JSON.parse(
    mergeDesktopConfig(existing, {
      command: '/new/node',
      args: ['/new/index.js'],
      env: { DK_MODE: 'compact' },
    }),
  ) as { mcpServers: Record<string, { command: string; env?: Record<string, string> }> };

  assert.equal(merged.mcpServers.other?.command, 'other-bin');
  assert.equal(merged.mcpServers.dk?.command, '/new/node');
  assert.equal(merged.mcpServers.dk?.env?.HOLDSPORT_USER, 'alice');
  assert.equal(merged.mcpServers.dk?.env?.HOLDSPORT_PASSWORD, 'secret-hs');
  assert.equal(merged.mcpServers.dk?.env?.NEMLIG_USERNAME, 'alice@example.dk');
  assert.equal(merged.mcpServers.dk?.env?.TRADERA_APP_ID, '1234');
  assert.equal(merged.mcpServers.dk?.env?.DK_MODE, 'compact');
  // Old managed flags that are no longer set in the new entry are cleared cleanly
  assert.equal(merged.mcpServers.dk?.env?.DK_SERVICES, undefined);
  assert.equal(merged.mcpServers.dk?.env?.DK_ENABLE_WRITE, undefined);

  // Guard !Array.isArray(config.mcpServers)
  const fromArray = JSON.parse(
    mergeDesktopConfig(JSON.stringify({ mcpServers: ['bad', 'array'] }), {
      command: 'npx',
      args: ['-y', 'dk-mcp'],
    }),
  ) as { mcpServers: Record<string, unknown> };
  assert.equal(Array.isArray(fromArray.mcpServers), false);
  assert.equal('0' in fromArray.mcpServers, false);
  assert.ok(fromArray.mcpServers.dk);
});

test('[M3] update.ts Windows npm resolution, branch validation, and INSTALL_SH --ignore-scripts', async () => {
  // Windows prefers npm_execpath JS script without shell
  const inv1 = resolveNpmCommand(
    ['ci', '--ignore-scripts'],
    'win32',
    { npm_execpath: 'C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js' },
    'C:\\Program Files\\nodejs\\node.exe',
    () => true,
  );
  assert.equal(inv1.cmd, 'C:\\Program Files\\nodejs\\node.exe');
  assert.equal(inv1.args[0], 'C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js');
  assert.equal(inv1.shell, false);

  // Windows falls back to npm.cmd with shell: true when no JS entrypoint exists
  const inv2 = resolveNpmCommand(['run', 'build'], 'win32', {}, 'C:\\node\\node.exe', () => false);
  assert.equal(inv2.cmd, 'npm.cmd');
  assert.equal(inv2.shell, true);

  // POSIX uses npm with shell: false
  const inv3 = resolveNpmCommand(['ci', '--ignore-scripts'], 'linux', {}, '/usr/bin/node', () => false);
  assert.equal(inv3.cmd, 'npm');
  assert.equal(inv3.shell, false);

  // Branch validation rejects leading '-' and detached HEAD
  assert.equal(validateUpdateBranch('main'), 'main');
  assert.equal(validateUpdateBranch('fix/audit-findings'), 'fix/audit-findings');
  assert.throws(() => validateUpdateBranch('--upload-pack=evil'), /unsafe git branch/i);
  assert.throws(() => validateUpdateBranch('-main'), /unsafe git branch/i);
  assert.throws(() => validateUpdateBranch('HEAD'), /Detached HEAD/i);

  // INSTALL_SH passes --ignore-scripts to npm ci and npm install
  const app = createPublicHttpApp({ mano: null, analytics: null, pulse: false, enableStatusProbe: false, statsFile: null });
  const base = await listen(app);
  try {
    const script = await (await fetch(`${base}/install.sh`)).text();
    assert.match(script, /npm ci --ignore-scripts/);
    assert.match(script, /npm install --ignore-scripts/);
  } finally {
    await new Promise<void>((r) => app.close(() => r()));
  }
});

test('[M4] IPv4-mapped IPv6 normalization, XFF isIP validation, and proxy-gated x-forwarded-proto', async () => {
  assert.equal(normalizeIp('::FFFF:198.51.100.7'), '198.51.100.7');
  assert.equal(normalizeIp('::ffff:127.0.0.1'), '127.0.0.1');

  const mkReq = (remoteAddress: string, headers: Record<string, string>) =>
    ({ socket: { remoteAddress }, headers }) as unknown as IncomingMessage;

  // Invalid XFF falls back to peer
  assert.equal(extractClientIp(mkReq('127.0.0.1', { 'x-forwarded-for': 'not-an-ip' }), 1), '127.0.0.1');
  assert.equal(extractClientIp(mkReq('::FFFF:127.0.0.1', { 'x-forwarded-for': '198.51.100.9:8080' }), 1), '127.0.0.1');
  assert.equal(extractClientIp(mkReq('::FFFF:127.0.0.1', { 'x-forwarded-for': '::FFFF:203.0.113.9' }), 1), '203.0.113.9');

  // isHttpsRequest ignores x-forwarded-proto when proxy hops === 0 (untrusted public peer or trustProxy: 0)
  assert.equal(isHttpsRequest(mkReq('127.0.0.1', { 'x-forwarded-proto': 'https' }), 0), false);
  assert.equal(isHttpsRequest(mkReq('198.51.100.10', { 'x-forwarded-proto': 'https' }), 'auto'), false);
  assert.equal(isHttpsRequest(mkReq('127.0.0.1', { 'x-forwarded-proto': 'https' }), 1), true);
  assert.equal(isHttpsRequest(mkReq('10.0.0.2', { 'x-forwarded-proto': 'https' }), 'auto'), true);

  // HTTP server omits HSTS when trustProxy: 0 even if spoofed x-forwarded-proto: https is sent
  const app = createPublicHttpApp({
    mano: null,
    analytics: null,
    pulse: false,
    enableStatusProbe: false,
    statsFile: null,
    trustProxy: 0,
  });
  const base = await listen(app);
  try {
    const res = await fetch(`${base}/health`, { headers: { 'x-forwarded-proto': 'https' } });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('strict-transport-security'), null);
  } finally {
    await new Promise<void>((r) => app.close(() => r()));
  }
});

test('[M6] fetchWithRedirectGuard cancels 3xx bodies, shares signal, strips cross-origin creds, downgrades 301/302/303, and bounded readers cancel on overflow', async () => {
  const seen: Array<{ url: string; method: string; auth: string | null; cookie: string | null; ct: string | null; body: unknown; signal: AbortSignal | undefined }> = [];
  let redirectBodyCancelled = false;

  const mockFetch = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const hdrs = new Headers(init?.headers);
    seen.push({
      url,
      method: init?.method ?? 'GET',
      auth: hdrs.get('authorization'),
      cookie: hdrs.get('cookie'),
      ct: hdrs.get('content-type'),
      body: init?.body,
      signal: init?.signal ?? undefined,
    });
    if (seen.length === 1) {
      const stream = new ReadableStream<Uint8Array>({
        start(ctrl) {
          ctrl.enqueue(new TextEncoder().encode('redirect body'));
        },
        cancel() {
          redirectBodyCancelled = true;
        },
      });
      return new Response(stream, {
        status: 302,
        headers: { location: 'https://sub.example.dk/final' },
      });
    }
    return new Response('ok-final', { status: 200 });
  }) as typeof fetch;

  const { res, finalUrl } = await fetchWithRedirectGuard(
    mockFetch,
    'https://api.example.dk/start',
    {
      method: 'POST',
      headers: {
        authorization: 'Bearer top-secret',
        cookie: 'sid=abc',
        'content-type': 'application/json',
      },
      body: '{"hello":true}',
    },
    { allowedHostPattern: /^(?:api|sub)\.example\.dk$/, label: 'Example', timeoutMs: 5_000 },
  );

  assert.equal(finalUrl, 'https://sub.example.dk/final');
  assert.equal(await res.text(), 'ok-final');
  assert.equal(redirectBodyCancelled, true);
  assert.equal(seen.length, 2);
  assert.strictEqual(seen[0]!.signal, seen[1]!.signal, 'must share one AbortSignal across redirect hops');
  assert.equal(seen[1]!.method, 'GET');
  assert.equal(seen[1]!.body, undefined);
  assert.equal(seen[1]!.ct, null);
  assert.equal(seen[1]!.auth, null);
  assert.equal(seen[1]!.cookie, null);

  // readBufferBounded / readTextBounded within limit
  const okRes = new Response('hej verden', { status: 200 });
  assert.equal(await readTextBounded(okRes, 32, 'test'), 'hej verden');

  // Declared Content-Length overflow cancels body immediately
  let clCancelled = false;
  const clStream = new ReadableStream<Uint8Array>({
    cancel() {
      clCancelled = true;
    },
  });
  const clRes = new Response(clStream, { status: 200, headers: { 'content-length': '9999' } });
  await assert.rejects(() => readBufferBounded(clRes, 100, 'cl-test'), /too large/i);
  assert.equal(clCancelled, true);

  // Streaming overflow without Content-Length cancels stream mid-flight
  let streamCancelled = false;
  let pulls = 0;
  const bigStream = new ReadableStream<Uint8Array>({
    pull(ctrl) {
      pulls += 1;
      ctrl.enqueue(new Uint8Array(60));
    },
    cancel() {
      streamCancelled = true;
    },
  });
  const streamRes = new Response(bigStream, { status: 200 });
  await assert.rejects(() => readBufferBounded(streamRes, 100, 'stream-test'), /too large/i);
  assert.equal(streamCancelled, true);
  assert.equal(pulls, 2, 'should abort right after 2nd 60-byte chunk exceeds 100 bytes');
});

test('[M7] Analytics /a.js rate-limit, single-flight coalescing, close handling, prototype prop filter, and server-event cap', async () => {
  let scriptFetches = 0;
  const trackedPayloads: unknown[] = [];
  let releaseServerEvents!: () => void;
  const blocker = new Promise<void>((r) => {
    releaseServerEvents = r;
  });

  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/v1/a.js')) {
      scriptFetches += 1;
      await new Promise((r) => setTimeout(r, 30));
      return new Response('/* single-flight */', { status: 200 });
    }
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    trackedPayloads.push(body);
    if ((body as { events?: Array<{ name?: string }> })?.events?.[0]?.name === 'slow_event') {
      await blocker;
    }
    return new Response('{}', { status: 202 });
  }) as typeof fetch;

  const analytics = createManoAnalyticsProxy({
    hubUrl: 'https://mano.skarnlabs.dk',
    token: 'tok_test_analytics',
    fetchImpl,
  });

  // Single-flight coalescing + rate limit on GET /a.js
  const app = createPublicHttpApp({
    mano: null,
    analytics,
    pulse: false,
    enableStatusProbe: false,
    statsFile: null,
    readRateLimitPerMin: 5,
  });
  const base = await listen(app);
  try {
    const [a, b, c] = await Promise.all([
      fetch(`${base}/a.js`),
      fetch(`${base}/a.js`),
      fetch(`${base}/a.js`),
    ]);
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    assert.equal(c.status, 200);
    assert.equal(scriptFetches, 1, 'concurrent cold /a.js requests must coalesce into 1 upstream fetch');

    // Exceed readRateLimitPerMin=5 on /a.js
    const r4 = await fetch(`${base}/a.js`);
    const r5 = await fetch(`${base}/a.js`);
    const r6 = await fetch(`${base}/a.js`);
    assert.equal(r4.status, 200);
    assert.equal(r5.status, 200);
    assert.equal(r6.status, 429);

    // sanitizeProps skips __proto__, constructor, prototype
    const trackRes = await fetch(`${base}/a/track`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'event',
        name: 'safe_click',
        props: JSON.parse('{"ok":"yes","__proto__":{"polluted":1},"constructor":"bad","prototype":"bad"}'),
      }),
    });
    assert.equal(trackRes.status, 202);
    const forwarded = trackedPayloads[0] as { events: Array<{ props: Record<string, unknown> }> };
    assert.deepEqual(Object.keys(forwarded.events[0]!.props), ['ok']);
  } finally {
    await new Promise<void>((r) => app.close(() => r()));
  }

  // readSmallBody settles when request emits 'close' prematurely without 'end'
  const fakeReq = Object.assign(new EventEmitter(), {
    headers: {},
    resume() {},
  }) as unknown as IncomingMessage;
  let ended = false;
  const fakeResObj = {
    headersSent: false,
    writableEnded: false,
    destroyed: false,
    writeHead() {
      fakeResObj.headersSent = true;
    },
    end() {
      fakeResObj.writableEnded = true;
      ended = true;
    },
  };
  const trackPromise = analytics.handleTrack(fakeReq, fakeResObj as unknown as ServerResponse, '127.0.0.1');
  fakeReq.emit('close');
  await trackPromise;
  assert.equal(ended, true);

  // trackServerEvent concurrency cap drops excess inflight events
  for (let i = 0; i < 25; i++) {
    analytics.trackServerEvent({ name: 'slow_event', path: '/test' });
  }
  assert.ok(analytics.getDroppedServerEvents() >= 9, `expected >= 9 dropped events, got ${analytics.getDroppedServerEvents()}`);
  releaseServerEvents();
  await new Promise((r) => setTimeout(r, 10));
});

test('[M8] inflightMcp slot does not leak on error and allows subsequent MCP calls', async () => {
  const app = createPublicHttpApp({
    mano: null,
    analytics: null,
    pulse: false,
    enableStatusProbe: false,
    statsFile: null,
    maxConcurrentMcp: 1,
    rateLimitPerMin: 0,
  });
  const base = await listen(app);
  try {
    // Missing Accept header causes StreamableHTTPServerTransport to reject/return 406; slot must be released
    const bad = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    assert.ok(bad.status >= 400);

    // Subsequent valid call must succeed (not 503 due to leaked inflightMcp slot)
    const ok = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
    });
    assert.equal(ok.status, 200);
  } finally {
    await new Promise<void>((r) => app.close(() => r()));
  }
});

test('[M9] isPersonalServiceConfigured checks ENABLE_BANKING_PRIVATE_KEY_PATH and ENABLE_BANKING_PRIVATE_KEY', () => {
  const tmpDir = '/tmp/nonexistent-dk-mcp-audit-dir';
  assert.equal(
    isPersonalServiceConfigured('bank', {
      DK_MCP_DIR: tmpDir,
      ENABLE_BANKING_APP_ID: 'app-1',
      ENABLE_BANKING_PRIVATE_KEY_PATH: '/some/key.pem',
    }),
    true,
  );
  assert.equal(
    isPersonalServiceConfigured('bank', {
      DK_MCP_DIR: tmpDir,
      ENABLE_BANKING_APP_ID: 'app-1',
      ENABLE_BANKING_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----',
    }),
    true,
  );
  assert.equal(
    isPersonalServiceConfigured('bank', {
      DK_MCP_DIR: tmpDir,
      ENABLE_BANKING_APP_ID: 'app-1',
    }),
    false,
  );
});

test('[M10] Oase workflow prompt uses real tool names and compact router maps fb_ and searches theta/oase/tradera/facebook', () => {
  const prompt = communityAndGroupDigestPromptText('Aarhus');
  assert.match(prompt, /`oase_list`/);
  assert.match(prompt, /`oase_read_posts`/);
  assert.match(prompt, /`oase_read_messages`/);
  assert.doesNotMatch(prompt, /oase_list_spaces|oase_list_posts|oase_get_messages/);

  assert.equal(inferModuleFromToolName('fb_search'), 'facebook');
  assert.equal(inferModuleFromToolName('fb_inbox'), 'facebook');
  assert.equal(inferModuleFromToolName('oase_list'), 'oase');
  assert.equal(inferModuleFromToolName('tradera_search'), 'tradera');

  const catalog = [
    { name: 'theta_search', module: 'theta', description: 'Search public groups' },
    { name: 'oase_list', module: 'oase', description: 'List spaces' },
    { name: 'tradera_search', module: 'tradera', description: 'Search auctions' },
    { name: 'fb_search', module: 'facebook', description: 'Search listings' },
  ];
  assert.equal(searchCompactCatalog(catalog, { query: 'fællesskab' })[0]?.name, 'theta_search');
  assert.equal(searchCompactCatalog(catalog, { query: 'krypteret afstemning' })[0]?.name, 'oase_list');
  assert.equal(searchCompactCatalog(catalog, { query: 'svensk vintage' })[0]?.name, 'tradera_search');
  assert.equal(searchCompactCatalog(catalog, { query: 'marketplace messenger' })[0]?.name, 'fb_search');
});

test('[M11] dk_modules expands all/* via DEFAULT_SERVICES without silently enabling facebook', async () => {
  let lastEnabled: ServiceName[] = [];
  const snapshot = (): ModuleSnapshot => ({
    active: lastEnabled,
    inactive: [],
    activeToolCount: lastEnabled.length,
  });
  const controller: LocalModuleController = {
    list: () => snapshot(),
    enable: (mods) => {
      lastEnabled = [...mods];
      return { changed: [...mods], snapshot: snapshot() };
    },
    disable: (mods) => ({ changed: [...mods], snapshot: snapshot() }),
    setOnly: (mods) => {
      lastEnabled = [...mods];
      return { enabled: [...mods], disabled: [], snapshot: snapshot() };
    },
  };

  const server = new McpServer({ name: 'test-dk', version: '0.0.1' });
  registerDkTools(server, new Set<ServiceName>(['elpriser']), {}, new Set(), controller);
  const client = new Client({ name: 'test-client', version: '0.0.1' });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await server.connect(st);
  await client.connect(ct);
  try {
    await client.callTool({ name: 'dk_modules', arguments: { action: 'enable', modules: ['all'] } });
    assert.equal(lastEnabled.includes('facebook'), false, 'all must not silently activate facebook');
    assert.equal(lastEnabled.length, DEFAULT_SERVICES.length);

    await client.callTool({ name: 'dk_modules', arguments: { action: 'only', modules: ['*'] } });
    assert.equal(lastEnabled.includes('facebook'), false, '* must not silently activate facebook');

    // Explicit opt-in still works
    await client.callTool({ name: 'dk_modules', arguments: { action: 'enable', modules: ['facebook'] } });
    assert.deepEqual(lastEnabled, ['facebook']);
  } finally {
    await client.close();
    await server.close();
  }
});

test('[Low] Port validation, decoded /mcp/indk%C3%B8b, ?lang=da-DK/en-US, pulse retry TTL, remote timeout signal, and updated counts', async () => {
  // resolveHttpPort validation
  assert.equal(resolveHttpPort(0, {}), 0);
  assert.equal(resolveHttpPort(3000, {}), 3000);
  assert.equal(resolveHttpPort(undefined, { PORT: '8080' }), 8080);
  assert.equal(resolveHttpPort(undefined, { PORT: '', DK_HTTP_PORT: '4040' }), 4040);
  assert.throws(() => resolveHttpPort(Number.NaN, {}), /Invalid HTTP port/);
  assert.throws(() => resolveHttpPort(70_000, {}), /Invalid HTTP port/);
  assert.throws(() => resolveHttpPort(-1, {}), /Invalid HTTP port/);
  assert.throws(() => resolveHttpPort(undefined, { PORT: 'abc' }), /Invalid PORT/);
  assert.throws(() => resolveHttpPort(undefined, { PORT: '0' }), /Invalid PORT/);

  // CLI --port validation returns exit code 2
  const compiledEntry = resolve(process.cwd(), 'build-test/src/index.js');
  await assert.rejects(
    () => execFileAsync(process.execPath, [compiledEntry, 'serve-http', '--port', 'notaport']),
    (err: { code?: number; stderr?: string }) => err.code === 2 && /Invalid --port/.test(err.stderr ?? ''),
  );
  await assert.rejects(
    () => execFileAsync(process.execPath, [compiledEntry, 'ui', '--port', '70000']),
    (err: { code?: number; stderr?: string }) => err.code === 2 && /Invalid --port/.test(err.stderr ?? ''),
  );

  // Decoded /mcp/indk%C3%B8b, malformed %E0%A4%A, and ?lang=da-DK / ?lang=en-US
  const app = createPublicHttpApp({
    mano: null,
    analytics: null,
    pulse: false,
    enableStatusProbe: false,
    statsFile: null,
    rateLimitPerMin: 0,
  });
  const base = await listen(app);
  try {
    const dkBundle = await fetch(`${base}/mcp/indk%C3%B8b`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    assert.equal(dkBundle.status, 200);
    const dkBundleText = await dkBundle.text();
    assert.match(dkBundleText, /dba_search/);
    assert.doesNotMatch(dkBundleText, /elpriser_today/);

    const badPct = await fetch(`${base}/mcp/%E0%A4%A`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(badPct.status, 404);

    const daHtml = await (await fetch(`${base}/?lang=da-DK`, { headers: { accept: 'text/html', 'accept-language': 'en-US' } })).text();
    assert.match(daHtml, /<html lang="da"/);
    const enHtml = await (await fetch(`${base}/?lang=en-US`, { headers: { accept: 'text/html', 'accept-language': 'da-DK' } })).text();
    assert.match(enHtml, /<html lang="en"/);
  } finally {
    await new Promise<void>((r) => app.close(() => r()));
  }

  // DenmarkPulseService: short 60s retry TTL when all probes fail & timeout applies to all probes
  let fetchCount = 0;
  const failingFetch = (async () => {
    fetchCount += 1;
    throw new Error('upstream offline');
  }) as unknown as typeof fetch;
  const pulse = new DenmarkPulseService({ fetchImpl: failingFetch, ttlMs: 15 * 60_000, timeoutMs: 200 });
  const t0 = new Date('2026-06-01T10:00:00Z');
  await pulse.get(t0);
  const afterFirst = fetchCount;
  assert.ok(afterFirst > 0);
  // Within 60s -> cached
  await pulse.get(new Date(t0.getTime() + 30_000));
  assert.equal(fetchCount, afterFirst);
  // After 61s (still well under 15 min) -> retries because all fields failed
  await pulse.get(new Date(t0.getTime() + 61_000));
  assert.ok(fetchCount > afterFirst, 'should retry after 60s when all pulse fields failed');

  // checkRemoteMcpEndpoint passes AbortSignal to fetchImpl
  let sawSignal = false;
  const checkRes = await checkRemoteMcpEndpoint(
    'https://dkmcp.dk/mcp',
    (async (_url, init) => {
      sawSignal = init?.signal instanceof AbortSignal;
      return new Response('err', { status: 503 });
    }) as typeof fetch,
    500,
  );
  assert.equal(sawSignal, true);
  assert.equal(checkRes.ok, false);

  // Stale counts updated in discovery.ts, package.json, manifest.json, weekly-smoke.yml
  const llms = buildLlmsTxt('https://dkmcp.dk', 'https://dkmcp.dk/mcp', '0.2.0', []);
  assert.match(llms, /34 public modules, 66 tools/);
  assert.doesNotMatch(llms, /65 tools/i);

  const root = process.cwd();
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { description: string };
  assert.match(pkg.description, /40 modules/);
  assert.match(pkg.description, /66 tools/);

  const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8')) as { description: string };
  assert.match(manifest.description, /40 modules/);

  const workflow = readFileSync(join(root, '.github/workflows/weekly-smoke.yml'), 'utf8');
  assert.doesNotMatch(workflow, /33 public modules|all 33/);
  assert.match(workflow, /34 public modules/);
  assert.match(workflow, /replace\(\/\\r\?\\n\/g, " "\)/);
});
