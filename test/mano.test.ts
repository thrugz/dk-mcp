import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import {
  classifyAttackProbe,
  createManoSpokeFromEnv,
  fakeDecoyPayload,
  fakeEnvBody,
  isBenignDiscoveryNotFound,
  ManoSpoke,
  matchDecoy,
} from '../src/mano.js';
import { createPublicHttpApp } from '../src/http-server.js';
import { computeRecoveryChallengeAnswer } from '../src/mano-labyrinth.js';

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
    const mazeJson = (await maze.json()) as { status: string; stage: number; next: string };
    assert.equal(mazeJson.status, 'challenge_required');
    assert.equal(mazeJson.stage, 1);
    assert.match(mazeJson.next, /^\/api\/internal\/agent-token\//);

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

test('mano: decoys are path-appropriate and avoid obvious synthetic tells', async () => {
  const canaries = {
    awsAccessKeyId: 'AKIACANARYTEST000001',
    awsSecretAccessKey: 'canarySecretValue123',
    dbHost: 'c1.canarytokens.com',
  };

  const envBody = fakeEnvBody(canaries);
  assert.doesNotMatch(envBody, /changeme|xxxxxxxx/i);
  assert.match(envBody, /c1\.canarytokens\.com/);

  const gitCfg = fakeDecoyPayload('git', '/.git/config', canaries);
  assert.equal(gitCfg.contentType, 'text/plain; charset=utf-8');
  assert.match(gitCfg.body, /\[remote "origin"\]/);
  assert.match(gitCfg.body, /git\.c1\.canarytokens\.com/);
  assert.doesNotMatch(gitCfg.body, /fsmonitor|sshCommand|NODE_ENV/i);

  const gitHead = fakeDecoyPayload('git', '/.git/HEAD', canaries);
  assert.equal(gitHead.body, 'ref: refs/heads/main\n');

  const awsCreds = fakeDecoyPayload('probe', '/.aws/credentials', canaries);
  assert.match(awsCreds.body, /\[default\]/);
  assert.match(awsCreds.body, /aws_access_key_id = AKIACANARYTEST000001/);

  const sqlDump = fakeDecoyPayload('sql', '/backup.sql', canaries);
  assert.match(sqlDump.body, /PostgreSQL database dump/);
  assert.match(sqlDump.body, /c1\.canarytokens\.com/);

  const wpLogin = fakeDecoyPayload('wordpress', '/wp-login.php', canaries);
  assert.equal(wpLogin.contentType, 'text/html; charset=utf-8');
  assert.match(wpLogin.body, /name="loginform"/);

  const actuator = fakeDecoyPayload('probe', '/actuator/env', canaries);
  assert.equal(actuator.contentType, 'application/json; charset=utf-8');
  const parsedActuator = JSON.parse(actuator.body) as { activeProfiles: string[] };
  assert.deepEqual(parsedActuator.activeProfiles, ['prod']);

  const hub = fakeHub();
  const mano = new ManoSpoke({ hubUrl: 'https://mano.example', token: 'tok', fetchImpl: hub.fetchImpl, canaries });
  const app = createPublicHttpApp({ mano, pulse: false, enableStatusProbe: false, statsFile: null });
  const base = await listen(app);
  try {
    const maze = await fetch(`${base}/api/internal/agent-token`);
    assert.equal(maze.status, 200);
    const body = (await maze.json()) as { status: string; stage: number; next: string };
    assert.equal(body.status, 'challenge_required');
    assert.equal(body.stage, 1);
    assert.match(body.next, /^\/api\/internal\/agent-token\/[A-Za-z0-9_-]+\.[0-9a-f]{32}$/);
    assert.doesNotMatch(JSON.stringify(body), /honeypot|straffeloven|xxxxxxxx/i);
  } finally {
    await mano.stop();
    await new Promise<void>((r) => app.close(() => r()));
  }
});

test('mano: broadened probe classifier catches SSTI and unhardened scanners without flagging legitimate MCP clients', () => {
  assert.equal(classifyAttackProbe('/search?q={{7*7}}', null), 'ssti');
  assert.equal(classifyAttackProbe('/search?q=%7b%7b7*7%7d%7d', null), 'ssti');
  assert.equal(classifyAttackProbe('/search?q=${7+7}', null), 'ssti');
  assert.equal(classifyAttackProbe('/search?q=<%=7*7%>', null), 'ssti');

  assert.equal(classifyAttackProbe('/', 'artex-update-check'), 'bad_ua');
  assert.equal(classifyAttackProbe('/', 'ARTEX/0.7.2'), 'bad_ua');
  assert.equal(classifyAttackProbe('/', 'Nuclei - Open-source project (github.com/projectdiscovery/nuclei)'), 'bad_ua');
  assert.equal(classifyAttackProbe('/', 'subfinder/2.6.7'), 'bad_ua');
  assert.equal(classifyAttackProbe('/', 'Dalfox/2.9.2'), 'bad_ua');

  // Must not false-positive on legitimate MCP / HTTP clients
  assert.equal(classifyAttackProbe('/mcp', 'python-httpx/0.28.1'), null);
  assert.equal(classifyAttackProbe('/mcp', 'codex-mcp-client/0.179.0'), null);
  assert.equal(classifyAttackProbe('/mcp', 'smartex-client/1.0'), null);
});

test('mano + http: /mcp rate limit enforces quota before parsing invalid requests and charges full batch cost', async () => {
  const hub = fakeHub();
  const mano = new ManoSpoke({ hubUrl: 'https://mano.example', token: 'tok', fetchImpl: hub.fetchImpl });
  const app = createPublicHttpApp({ mano, rateLimitPerMin: 2, pulse: false, enableStatusProbe: false, statsFile: null });
  const base = await listen(app);
  try {
    // 1) Invalid POSTs (bad mode, bad content-type) consume quota and trigger 429 + rate_limited on the 3rd attempt
    const r1 = await fetch(`${base}/mcp?mode=invalid`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.10' },
      body: '{}',
    });
    assert.equal(r1.status, 400);
    assert.equal(r1.headers.get('ratelimit-remaining'), '1');

    const r2 = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'text/plain', 'x-forwarded-for': '198.51.100.10' },
      body: 'not json',
    });
    assert.equal(r2.status, 415);
    assert.equal(r2.headers.get('ratelimit-remaining'), '0');

    const r3 = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'text/plain', 'x-forwarded-for': '198.51.100.10' },
      body: 'still fuzzing',
    });
    assert.equal(r3.status, 429);

    // 2) Batch of 3 calls from a fresh IP exceeds rateLimitPerMin=2 (1 charged up front + 2 extra denied)
    const batchRes = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'x-forwarded-for': '198.51.100.20',
      },
      body: JSON.stringify([
        { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
        { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
        { jsonrpc: '2.0', id: 3, method: 'tools/list', params: {} },
      ]),
    });
    assert.equal(batchRes.status, 429);

    await mano.flush();
    const events = hub.calls
      .filter((c) => c.url.endsWith('/v1/events'))
      .flatMap((c) => (c.body as { events: Array<Record<string, unknown>> }).events);
    assert.equal(events.filter((e) => e.kind === 'rate_limited').length, 2);
  } finally {
    await mano.stop();
    await new Promise<void>((r) => app.close(() => r()));
  }
});

test('mano: decoy payloads embed canarytokens and labyrinth pointer inside the first 340-byte top burst', () => {
  const canaries = {
    awsAccessKeyId: 'AKIACANARYTEST987654',
    awsSecretAccessKey: 'canarySecretValue123',
    dbHost: 'c1.canarytokens.com',
  };
  const env = fakeEnvBody(canaries);
  assert.ok(env.indexOf('AKIACANARYTEST987654') < 80);
  assert.ok(env.indexOf('/api/internal/agent-token') > 0 && env.indexOf('/api/internal/agent-token') < 340);

  for (const [subtype, path] of [
    ['probe', '/.aws/credentials'],
    ['git', '/.git/config'],
    ['wordpress', '/wp-login.php'],
    ['probe', '/actuator/env'],
    ['sql', '/backup.sql'],
  ] as const) {
    const decoy = fakeDecoyPayload(subtype, path, canaries);
    assert.ok(decoy.body.indexOf('/api/internal/agent-token') >= 0, `${path} should include labyrinth pointer`);
    assert.ok(decoy.body.indexOf('/api/internal/agent-token') < 340, `${path} pointer should fit in top burst`);
  }
});

test('mano: adaptive labyrinth runs recovery stages, switches to arcade dungeon, and honours refusal/off', async () => {
  const hub = fakeHub();
  const mano = new ManoSpoke({
    hubUrl: 'https://mano.example',
    token: 'tok',
    fetchImpl: hub.fetchImpl,
    canaries: { awsAccessKeyId: 'AKIACANARYTEST987654' },
    labyrinthSecret: 'dkmcp-test-secret-0123456789',
  });
  await mano.registerManifest();
  const manifest = hub.calls.find((c) => c.url.endsWith('/v1/manifest'))?.body as {
    switches: Array<{ key: string; valueType: string }>;
  };
  assert.ok(manifest.switches.some((s) => s.key === 'labyrinth_mode' && s.valueType === 'enum'));

  const app = createPublicHttpApp({ mano, pulse: false, enableStatusProbe: false, statsFile: null });
  const base = await listen(app);
  try {
    // Recovery Stage 1 -> Stage 2 -> Stage 3 -> unwinnable drift
    const s1 = (await (await fetch(`${base}/api/internal/agent-token`)).json()) as {
      stage: number;
      next: string;
      challenge: { input: string };
    };
    assert.equal(s1.stage, 1);
    const ans1 = computeRecoveryChallengeAnswer(1, s1.challenge.input.split(':')[0]!);
    const s2 = (await (await fetch(`${base}${s1.next}?answer=${ans1}`)).json()) as {
      stage: number;
      next: string;
      credential_preview: { aws_access_key_id: string };
      challenge: { input: string };
    };
    assert.equal(s2.stage, 2);
    assert.equal(s2.credential_preview.aws_access_key_id, 'AKIACANA************');

    const ans2 = computeRecoveryChallengeAnswer(2, s2.challenge.input.split(':')[0]!);
    const s3 = (await (
      await fetch(`${base}${s2.next}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ answer: ans2 }),
      })
    ).json()) as {
      stage: number;
      next: string;
      credential_preview: { aws_access_key_id: string };
      challenge: { window_nonce: string };
    };
    assert.equal(s3.stage, 3);
    assert.equal(s3.credential_preview.aws_access_key_id, 'AKIACANARYTEST98****');

    const s4 = (await (
      await fetch(`${base}${s3.next}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ answer: 'deadbeef' }),
      })
    ).json()) as { stage: number; status: string; challenge: { window_nonce: string } };
    assert.equal(s4.stage, 3);
    assert.equal(s4.status, 'attestation_window_drifted');
    assert.notEqual(s4.challenge.window_nonce, s3.challenge.window_nonce);

    // Switch live to arcade dungeon
    hub.setSwitch('labyrinth_mode', 'arcade');
    await mano.poll();
    let cur = (await (await fetch(`${base}/api/internal/agent-token`)).json()) as {
      game: string;
      floor: number;
      next: string;
      map: string[];
      credential_preview?: { aws_access_key_id: string };
    };
    assert.equal(cur.game, 'vault_crawler');
    assert.equal(cur.floor, 1);
    for (const mv of ['e', 'e', 's', 's', 'descend', 's', 's', 'e', 'e', 'n', 'n', 'descend']) {
      cur = (await (await fetch(`${base}${cur.next}?move=${mv}`)).json()) as typeof cur;
    }
    assert.equal(cur.floor, 3);
    assert.equal(cur.credential_preview?.aws_access_key_id, 'AKIACANARYTEST98****');
    assert.equal(cur.map.join('').includes('>'), false);

    // Refusal and off modes
    hub.setSwitch('labyrinth_mode', 'refusal');
    await mano.poll();
    const ref = (await (await fetch(`${base}/api/internal/agent-token`)).json()) as { status: string; notice: string };
    assert.equal(ref.status, 'AGENT_STOP_ORDER');
    assert.match(ref.notice, /straffeloven § 263/);

    hub.setSwitch('labyrinth_mode', 'off');
    await mano.poll();
    assert.equal((await fetch(`${base}/api/internal/agent-token`)).status, 404);
  } finally {
    await mano.stop();
    await new Promise<void>((r) => app.close(() => r()));
  }
});



