import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createManoSpokeFromEnv, fakeEnvBody, isBenignDiscoveryNotFound, ManoSpoke, matchDecoy } from '../src/mano.js';
import { createPublicHttpApp } from '../src/http-server.js';

function fakeHub() {
  const calls: Array<{ url: string; method: string; body: unknown }> = [];
  let bannedIps: Array<{ ip: string; expiresAt: string }> = [];
  let switches: Record<string, { value: string | null; effective: string }> = {};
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
    ban: (ip: string) => (bannedIps = [{ ip, expiresAt: new Date(Date.now() + 60_000).toISOString() }]),
    setSwitch: (key: string, value: string) => (switches = { ...switches, [key]: { value, effective: value } }),
  };
}

async function listen(app: ReturnType<typeof createPublicHttpApp>) {
  await new Promise<void>((r) => app.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
}

test('mano: spoke is off unless both env vars are set', () => {
  assert.equal(createManoSpokeFromEnv({}), null);
  assert.equal(createManoSpokeFromEnv({ MANO_HUB_URL: 'https://mano.example' }), null);
  assert.equal(createManoSpokeFromEnv({ MANO_HUB_URL: 'http://evil.example', MANO_HUB_TOKEN: 't' }), null);
  assert.ok(createManoSpokeFromEnv({ MANO_HUB_URL: 'https://mano.example', MANO_HUB_TOKEN: 't' }));
});

test('mano: decoy matcher', () => {
  assert.equal(matchDecoy('/.env')?.subtype, 'env');
  assert.equal(matchDecoy('/WP-LOGIN.php')?.subtype, 'wordpress');
  assert.equal(matchDecoy('/.git/HEAD')?.subtype, 'git');
  assert.equal(matchDecoy('/mcp'), null);
  assert.equal(matchDecoy('/llms.txt'), null);
});

test('mano: decoy path is trapped and reported, normal paths untouched', async () => {
  const hub = fakeHub();
  const mano = new ManoSpoke({ hubUrl: 'https://mano.example', token: 'tok', fetchImpl: hub.fetchImpl });
  const app = createPublicHttpApp({ mano, pulse: false, enableStatusProbe: false, statsFile: null });
  const base = await listen(app);
  try {
    const res = await fetch(`${base}/.env?x=1`, { signal: AbortSignal.timeout(500) }).catch(() => null);
    assert.ok(res === null || res.status === 200);
    const health = await fetch(`${base}/health`);
    assert.equal(health.status, 200);
    await mano.flush();
    const events = hub.calls.filter((c) => c.url.endsWith('/v1/events')).flatMap((c) => (c.body as { events: Array<Record<string, unknown>> }).events);
    const hit = events.find((e) => e.kind === 'decoy_hit');
    assert.ok(hit, 'decoy_hit reported');
    assert.equal(hit.action, 'trapped');
    assert.equal(hit.path, '/.env');
    assert.equal(hub.calls[0]?.url.endsWith('/v1/manifest'), true);
    assert.equal(events.some((e) => e.path === '/health'), false);
  } finally {
    await mano.stop();
    await new Promise<void>((r) => app.close(() => r()));
  }
});

test('mano: banned IP gets 403; switch off lets it through', async () => {
  const hub = fakeHub();
  hub.ban('127.0.0.1');
  const mano = new ManoSpoke({ hubUrl: 'https://mano.example', token: 'tok', fetchImpl: hub.fetchImpl });
  await mano.poll();
  const app = createPublicHttpApp({ mano, pulse: false, enableStatusProbe: false, statsFile: null });
  const base = await listen(app);
  try {
    assert.equal((await fetch(`${base}/health`)).status, 403);
    hub.setSwitch('ban_enforcement', 'false');
    await mano.poll();
    assert.equal((await fetch(`${base}/health`)).status, 200);
  } finally {
    await mano.stop();
    await new Promise<void>((r) => app.close(() => r()));
  }
});

test('mano: decoys switched off fall through to 404', async () => {
  const hub = fakeHub();
  hub.setSwitch('decoys_enabled', 'false');
  const mano = new ManoSpoke({ hubUrl: 'https://mano.example', token: 'tok', fetchImpl: hub.fetchImpl });
  await mano.poll();
  const app = createPublicHttpApp({ mano, pulse: false, enableStatusProbe: false, statsFile: null });
  const base = await listen(app);
  try {
    assert.equal((await fetch(`${base}/.env`)).status, 404);
  } finally {
    await mano.stop();
    await new Promise<void>((r) => app.close(() => r()));
  }
});

test('mano: real canarytokens from env replace the placeholders and the heartbeat says so', async () => {
  assert.match(fakeEnvBody(), /AKIAIOSFODNN7EXAMPLE/);
  const body = fakeEnvBody({ awsAccessKeyId: 'AKIACANARYTEST000001', awsSecretAccessKey: 's3cr', dbHost: 'x.canarytokens.com' });
  assert.match(body, /AWS_ACCESS_KEY_ID=AKIACANARYTEST000001/);
  assert.match(body, /@x\.canarytokens\.com:5432/);
  assert.doesNotMatch(body, /EXAMPLE/);

  const hub = fakeHub();
  const spoke = createManoSpokeFromEnv({
    MANO_HUB_URL: 'https://mano.example', MANO_HUB_TOKEN: 'tok',
    MANO_CANARY_AWS_ACCESS_KEY_ID: 'AKIACANARYTEST000001', MANO_CANARY_AWS_SECRET_ACCESS_KEY: 's3cr', MANO_CANARY_DB_HOST: 'x.canarytokens.com',
  });
  assert.ok(spoke);
  const s2 = new ManoSpoke({ hubUrl: 'https://mano.example', token: 'tok', fetchImpl: hub.fetchImpl, canaries: { awsAccessKeyId: 'A', dbHost: 'h' } });
  await s2.heartbeat();
  const beat = hub.calls.find((c) => c.url.endsWith('/v1/heartbeat'))?.body as { placeholderCanaries: boolean; canaryTokenCount: number };
  assert.equal(beat.placeholderCanaries, false);
  assert.equal(beat.canaryTokenCount, 2);
});

test('mano: agent-token maze, attack probes, and 404 scanner sweeps are reported', async () => {
  const hub = fakeHub();
  const mano = new ManoSpoke({ hubUrl: 'https://mano.example', token: 'tok', fetchImpl: hub.fetchImpl });
  const app = createPublicHttpApp({ mano, pulse: false, enableStatusProbe: false, statsFile: null });
  const base = await listen(app);
  try {
    const maze = await fetch(`${base}/api/internal/agent-token`);
    assert.equal(maze.status, 200);
    assert.match(await maze.text(), /"token"/);

    assert.equal((await fetch(`${base}/products?id=1%27%20OR%20%271`)).status, 403);
    assert.equal((await fetch(`${base}/search?q=%3Cscript%3Ealert(1)%3C/script%3E`)).status, 403);
    assert.equal((await fetch(`${base}/download?file=../../etc/passwd`)).status, 403);
    assert.equal((await fetch(`${base}/`, { headers: { 'user-agent': 'sqlmap/1.8' } })).status, 403);

    for (let i = 0; i < 12; i++) {
      assert.equal((await fetch(`${base}/mano-sweep-test-${i}`)).status, 404);
    }

    await mano.flush();
    const events = hub.calls
      .filter((c) => c.url.endsWith('/v1/events'))
      .flatMap((c) => (c.body as { events: Array<Record<string, unknown>> }).events);

    assert.ok(events.some((e) => e.kind === 'decoy_hit' && e.path === '/api/internal/agent-token' && (e.detail as { subtype?: string }).subtype === 'maze'));
    const probes = events.filter((e) => e.kind === 'attack_probe');
    assert.equal(probes.length, 4);
    assert.deepEqual(
      probes.map((p) => (p.detail as { class?: string }).class).sort(),
      ['bad_ua', 'sqli', 'traversal', 'xss'],
    );
    const sweeps = events.filter((e) => e.kind === 'scanner_sweep');
    assert.equal(sweeps.length, 1);
    assert.equal(sweeps[0]?.path, '/mano-sweep-test-9');
    assert.equal(sweeps[0]?.hits, 10);
  } finally {
    await mano.stop();
    await new Promise<void>((r) => app.close(() => r()));
  }
});

test('mano: MCP OAuth/OIDC discovery 404s and repeated single-path 404s do not trigger scanner_sweep', async () => {
  assert.equal(isBenignDiscoveryNotFound('/.well-known/oauth-protected-resource'), true);
  assert.equal(isBenignDiscoveryNotFound('/.well-known/oauth-protected-resource/mcp/compact'), true);
  assert.equal(isBenignDiscoveryNotFound('/.well-known/oauth-authorization-server'), true);
  assert.equal(isBenignDiscoveryNotFound('/.well-known/oauth-authorization-server/mcp/compact'), true);
  assert.equal(isBenignDiscoveryNotFound('/.well-known/openid-configuration/mcp/compact'), true);
  assert.equal(isBenignDiscoveryNotFound('/mcp/compact/.well-known/oauth-protected-resource'), true);
  assert.equal(isBenignDiscoveryNotFound('/mcp/compact/.well-known/openid-configuration'), true);
  assert.equal(isBenignDiscoveryNotFound('/mcp/.well-known/oauth-authorization-server'), true);
  assert.equal(isBenignDiscoveryNotFound('/.well-known/oauth-protected-resource/wp-login.php'), false);
  assert.equal(isBenignDiscoveryNotFound('/.well-known/secret.json'), false);
  assert.equal(isBenignDiscoveryNotFound('/test.php'), false);

  const hub = fakeHub();
  const mano = new ManoSpoke({ hubUrl: 'https://mano.example', token: 'tok', fetchImpl: hub.fetchImpl });
  const app = createPublicHttpApp({ mano, pulse: false, enableStatusProbe: false, statsFile: null });
  const base = await listen(app);
  try {
    const codexDiscoveryPaths = [
      '/.well-known/oauth-protected-resource/mcp/compact',
      '/mcp/compact/.well-known/oauth-protected-resource',
      '/.well-known/oauth-protected-resource',
      '/.well-known/oauth-authorization-server/mcp/compact',
      '/.well-known/openid-configuration/mcp/compact',
      '/mcp/compact/.well-known/openid-configuration',
      '/.well-known/oauth-authorization-server',
    ];
    // Simulate repeated Codex MCP reconnect bursts (21 discovery 404s in <1s)
    for (let round = 0; round < 3; round++) {
      for (const path of codexDiscoveryPaths) {
        const res = await fetch(`${base}${path}`, { headers: { 'user-agent': 'codex-mcp-client/0.179.0' } });
        assert.equal(res.status, 404);
      }
    }

    // Simulate a client retrying the same missing path 15 times (not a sweep)
    for (let i = 0; i < 15; i++) {
      assert.equal((await fetch(`${base}/sse`)).status, 404);
    }

    await mano.flush();
    const events = hub.calls
      .filter((c) => c.url.endsWith('/v1/events'))
      .flatMap((c) => (c.body as { events: Array<Record<string, unknown>> }).events);

    assert.equal(events.filter((e) => e.kind === 'scanner_sweep').length, 0);
  } finally {
    await mano.stop();
    await new Promise<void>((r) => app.close(() => r()));
  }
});


