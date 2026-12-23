import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createManoAnalyticsFromEnv, createManoAnalyticsProxy } from '../src/analytics.js';
import { createPublicHttpApp } from '../src/http-server.js';

function createFakeAnalyticsHub(scriptBody = 'window.manoTrack=function(){};') {
  const calls: Array<{ url: string; method: string; headers: Record<string, string>; body: unknown }> = [];
  let failScript = false;
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const headers: Record<string, string> = {};
    if (init?.headers) {
      for (const [k, v] of Object.entries(init.headers as Record<string, string>)) {
        headers[k.toLowerCase()] = String(v);
      }
    }
    calls.push({ url, method, headers, body: init?.body ? JSON.parse(String(init.body)) : null });
    if (url.endsWith('/v1/a.js')) {
      if (failScript) return new Response('err', { status: 500 });
      return new Response(scriptBody, { status: 200, headers: { 'content-type': 'application/javascript' } });
    }
    return new Response(JSON.stringify({ ok: true, accepted: 1 }), { status: 202 });
  }) as typeof fetch;
  return {
    calls,
    fetchImpl,
    setFailScript: (v: boolean) => {
      failScript = v;
    },
  };
}

test('createManoAnalyticsFromEnv stays off unless configured and non-test', () => {
  assert.equal(createManoAnalyticsFromEnv({ NODE_ENV: 'production' }), null);
  assert.equal(
    createManoAnalyticsFromEnv({
      NODE_ENV: 'test',
      MANO_HUB_URL: 'https://mano.skarnlabs.dk',
      MANO_ANALYTICS_TOKEN: 'mano_dkmcp_production_analytics_testtoken',
    }),
    null,
  );
  assert.equal(
    createManoAnalyticsFromEnv({
      NODE_ENV: 'production',
      MANO_HUB_URL: 'http://insecure.example.com',
      MANO_ANALYTICS_TOKEN: 'mano_dkmcp_production_analytics_testtoken',
    }),
    null,
  );
  assert.equal(
    createManoAnalyticsFromEnv({
      NODE_ENV: 'production',
      DK_MANO_ANALYTICS_ENABLED: 'false',
      MANO_HUB_URL: 'https://mano.skarnlabs.dk',
      MANO_ANALYTICS_TOKEN: 'mano_dkmcp_production_analytics_testtoken',
    }),
    null,
  );
  const enabled = createManoAnalyticsFromEnv({
    NODE_ENV: 'production',
    MANO_HUB_URL: 'https://mano.skarnlabs.dk',
    MANO_ANALYTICS_TOKEN: 'mano_dkmcp_production_analytics_testtoken',
  });
  assert.ok(enabled?.enabled);
});

test('HTTP server wires /a.js, /a/track, CSP, landing tag, GPC/DNT, and server events', async () => {
  const hub = createFakeAnalyticsHub('/* mano-a-js */');
  const analytics = createManoAnalyticsProxy({
    hubUrl: 'https://mano.skarnlabs.dk',
    token: 'mano_dkmcp_production_analytics_testtoken1234',
    fetchImpl: hub.fetchImpl,
  });

  const server = createPublicHttpApp({
    mano: null,
    analytics,
    pulse: false,
    statsFile: null,
    trustProxy: 1,
    rateLimitPerMin: 0,
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;

  try {
    // 1. Landing HTML injects /a.js tag and allows 'self' alongside inline SHA-256 hash in CSP
    const landing = await fetch(`${base}/`, { headers: { accept: 'text/html' } });
    assert.equal(landing.status, 200);
    const html = await landing.text();
    assert.ok(html.includes('<script defer src="/a.js" data-site="proxy" data-api="/a/track"></script>'));
    const csp = landing.headers.get('content-security-policy') ?? '';
    assert.match(csp, /script-src 'self' 'sha256-[^']+'/);
    assert.doesNotMatch(csp, /script-src[^;]*unsafe-inline/);

    // 2. GET /a.js proxies and caches script from Hub
    const script1 = await fetch(`${base}/a.js`);
    assert.equal(script1.status, 200);
    assert.match(script1.headers.get('content-type') ?? '', /application\/javascript/);
    assert.equal(await script1.text(), '/* mano-a-js */');
    const script2 = await fetch(`${base}/a.js`);
    assert.equal(script2.status, 200);
    assert.equal(hub.calls.filter((c) => c.url.endsWith('/v1/a.js')).length, 1);

    // 3. POST /a/track forwards pageview, event, and vitals with bearer token + real IP + UA
    const trackRes = await fetch(`${base}/a/track`, {
      method: 'POST',
      headers: {
        'content-type': 'text/plain',
        'x-forwarded-for': '203.0.113.42',
        'user-agent': 'TestBrowser/1.0',
      },
      body: JSON.stringify({
        events: [
          { type: 'pageview', url: 'https://dkmcp.dk/?utm_source=linkedin', referrer: 'https://www.linkedin.com/' },
          { type: 'event', name: 'copy_mcp_url', url: 'https://dkmcp.dk/', props: { via: 'hero' } },
          { type: 'vitals', url: 'https://dkmcp.dk/', vitals: { lcp: 920, cls: 0.01 } },
          { type: 'event', name: 'INVALID NAME!!', url: 'https://dkmcp.dk/' },
        ],
      }),
    });
    assert.equal(trackRes.status, 202);
    const trackCall = hub.calls.find((c) => c.url === 'https://mano.skarnlabs.dk/v1/track');
    assert.ok(trackCall, 'expected forwarded /v1/track call');
    assert.equal(trackCall.headers.authorization, 'Bearer mano_dkmcp_production_analytics_testtoken1234');
    assert.equal(trackCall.headers['x-mano-client-ip'], '203.0.113.42');
    assert.equal(trackCall.headers['x-mano-client-ua'], 'TestBrowser/1.0');
    const sent = trackCall.body as { events: Array<{ type: string; name?: string | null; vitals?: Record<string, number> }> };
    assert.equal(sent.events.length, 3);
    assert.equal(sent.events[0]!.type, 'pageview');
    assert.equal(sent.events[1]!.name, 'copy_mcp_url');
    assert.equal(sent.events[2]!.type, 'vitals');
    assert.equal(sent.events[2]!.vitals?.lcp, 920);

    // 4. Respects Sec-GPC and DNT without forwarding
    const beforeCount = hub.calls.length;
    const gpcRes = await fetch(`${base}/a/track`, {
      method: 'POST',
      headers: { 'content-type': 'text/plain', 'sec-gpc': '1' },
      body: JSON.stringify({ type: 'pageview', url: 'https://dkmcp.dk/' }),
    });
    assert.equal(gpcRes.status, 202);
    const dntRes = await fetch(`${base}/a/track`, {
      method: 'POST',
      headers: { 'content-type': 'text/plain', dnt: '1' },
      body: JSON.stringify({ type: 'pageview', url: 'https://dkmcp.dk/' }),
    });
    assert.equal(dntRes.status, 202);
    assert.equal(hub.calls.length, beforeCount);

    // 5. Drops oversized payloads quietly with 202
    const bigRes = await fetch(`${base}/a/track`, {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: JSON.stringify({ type: 'pageview', url: 'https://dkmcp.dk/' + 'a'.repeat(20_000) }),
    });
    assert.equal(bigRes.status, 202);
    assert.equal(hub.calls.length, beforeCount);

    // 6. GET /install.sh records install_script_fetch server event
    const installRes = await fetch(`${base}/install.sh`);
    assert.equal(installRes.status, 200);
    await new Promise((r) => setTimeout(r, 20));
    const installEventCall = hub.calls.find(
      (c) =>
        c.url === 'https://mano.skarnlabs.dk/v1/track' &&
        (c.body as { events?: Array<{ name?: string }> })?.events?.[0]?.name === 'install_script_fetch',
    );
    assert.ok(installEventCall, 'expected install_script_fetch server event');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('HTTP server omits analytics tag and returns 404 for /a.js when analytics is off', async () => {
  const server = createPublicHttpApp({
    mano: null,
    analytics: null,
    pulse: false,
    statsFile: null,
    rateLimitPerMin: 0,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;
  try {
    const landing = await fetch(`${base}/`, { headers: { accept: 'text/html' } });
    const html = await landing.text();
    assert.ok(!html.includes('/a.js'));
    const scriptRes = await fetch(`${base}/a.js`);
    assert.equal(scriptRes.status, 404);
    const trackRes = await fetch(`${base}/a/track`, { method: 'POST', body: '{}' });
    assert.equal(trackRes.status, 202);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
