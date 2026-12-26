import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

import { expandImagePaths, matchesImageMagic, uploadImages } from '../src/modules/dba/create.js';
import { DbaError, Http as DbaHttp, type SessionProvider } from '../src/modules/dba/http.js';
import { clearUserIdCache, listConversations, userId as dbaUserId } from '../src/modules/dba/messages.js';
import { registerPrompts as registerDbaPrompts, sellPromptText } from '../src/modules/dba/prompts.js';
import { CookieJar as DbaCookieJar } from '../src/modules/dba/store/session.js';
import { registerWriteTools as registerDbaWriteTools } from '../src/modules/dba/tools/write.js';

import { HoldsportClient, HoldsportError, userAnswerForActivity } from '../src/modules/holdsport/client.js';
import { registerHoldsportTools } from '../src/modules/holdsport/tools.js';

import { NemligClient, NemligError, parseNonNegInt, parsePositiveInt } from '../src/modules/nemlig/client.js';

import { StepUpRequiredError, threadMessages } from '../src/modules/aula/aula/messages.js';
import { easyiqLektier } from '../src/modules/aula/aula/vendors/easyiq.js';
import { fetchAll } from '../src/modules/aula/aula/vendors/index.js';
import { stripLocationQuery, vendorJson, WidgetTokens } from '../src/modules/aula/aula/vendors/types.js';
import { MitidParallelSessionError } from '../src/modules/aula/auth/mitid.js';
import { ApiError, LOGIN_HINT } from '../src/modules/aula/errors.js';
import { keychainArgs } from '../src/modules/aula/store/key.js';
import { timeout } from '../src/modules/aula/tools/read.js';

const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
const GIF_BYTES = Buffer.from('GIF89a\x01\x00\x01\x00', 'binary');
const WEBP_BYTES = Buffer.from('RIFF\x10\x00\x00\x00WEBPVP8 ', 'binary');
const HEIC_BYTES = Buffer.from('\x00\x00\x00\x18ftypheic\x00\x00\x00\x00mif1heic', 'binary');
const AVIF_BYTES = Buffer.from('\x00\x00\x00\x18ftypavif\x00\x00\x00\x00mif1avif', 'binary');

async function connectMcp(server: McpServer): Promise<{ client: Client; close: () => Promise<void> }> {
  const [clientTx, serverTx] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'audit-sibling-parity-test', version: '1.0.0' });
  await Promise.all([server.connect(serverTx), client.connect(clientTx)]);
  return {
    client,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

function makeDbaSession(cookie = 'sid=abc'): SessionProvider {
  return {
    cookieHeader: async () => cookie,
    onSetCookie: async () => undefined,
  };
}

function makeTrackedResponse(status: number, headers: Record<string, string>, bodyText = 'body') {
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(bodyText));
      controller.close();
    },
    cancel() {
      cancelled = true;
    },
  });
  const res = new Response(stream, { status, headers });
  return { res, wasCancelled: () => cancelled };
}

// ============================================================================
// 1. DBA (H8 + M17 + Low)
// ============================================================================

test('DBA matchesImageMagic validates JPEG, PNG, GIF, WEBP, HEIC, AVIF and rejects mismatches', () => {
  assert.equal(matchesImageMagic('.jpg', JPEG_BYTES), true);
  assert.equal(matchesImageMagic('.jpeg', JPEG_BYTES), true);
  assert.equal(matchesImageMagic('.png', PNG_BYTES), true);
  assert.equal(matchesImageMagic('.gif', GIF_BYTES), true);
  assert.equal(matchesImageMagic('.webp', WEBP_BYTES), true);
  assert.equal(matchesImageMagic('.heic', HEIC_BYTES), true);
  assert.equal(matchesImageMagic('.avif', AVIF_BYTES), true);

  assert.equal(matchesImageMagic('.jpg', PNG_BYTES), false);
  assert.equal(matchesImageMagic('.png', JPEG_BYTES), false);
  assert.equal(matchesImageMagic('.jpg', Buffer.from('root:x:0:0:root:/root:/bin/bash')), false);
  assert.equal(matchesImageMagic('.avif', HEIC_BYTES), false);
});

test('DBA expandImagePaths and uploadImages reject symlinks and forged image signatures', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dk-mcp-dba-img-'));
  try {
    const goodJpg = join(dir, 'good.jpg');
    const badJpg = join(dir, 'fake.jpg');
    const linkJpg = join(dir, 'link.jpg');
    const subDir = join(dir, 'folder');
    const subLink = join(dir, 'folder-link');
    writeFileSync(goodJpg, JPEG_BYTES);
    writeFileSync(badJpg, 'not actually a jpeg');
    symlinkSync(goodJpg, linkJpg);
    symlinkSync(dir, subLink);

    // Valid file passes expandImagePaths
    assert.deepEqual(await expandImagePaths([goodJpg]), [goodJpg]);

    // Direct symlink rejected
    await assert.rejects(() => expandImagePaths([linkJpg]), /symbolic link/i);
    // Symlinked directory rejected
    await assert.rejects(() => expandImagePaths([subLink]), /symbolic link/i);
    // Forged extension rejected
    await assert.rejects(() => expandImagePaths([badJpg]), /image signature/i);

    // Symlink inside directory rejected
    const folder = mkdtempSync(join(tmpdir(), 'dk-mcp-dba-dir-'));
    try {
      writeFileSync(join(folder, '1.png'), PNG_BYTES);
      symlinkSync(goodJpg, join(folder, '2.jpg'));
      await assert.rejects(() => expandImagePaths([folder]), /symbolic link/i);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }

    // uploadImages also rejects symlinks & magic mismatches directly (without HTTP calls)
    let called = false;
    const http = new DbaHttp({
      minGapMs: 0,
      session: makeDbaSession(),
      fetchImpl: (async () => {
        called = true;
        return new Response('{}', { status: 200 });
      }) as unknown as typeof fetch,
    });
    await assert.rejects(() => uploadImages(http, '123456', [linkJpg]), /symbolic link/i);
    await assert.rejects(() => uploadImages(http, '123456', [badJpg]), /image signature/i);
    assert.equal(called, false);
    void subDir;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('DBA dba_draft_ad requires confirm=true and previews resolved image paths + byte sizes without network writes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dk-mcp-dba-draft-'));
  try {
    const imgPath = join(dir, 'photo1.png');
    writeFileSync(imgPath, PNG_BYTES);

    let fetchCount = 0;
    const http = new DbaHttp({
      minGapMs: 0,
      session: makeDbaSession(),
      fetchImpl: (async () => {
        fetchCount++;
        return new Response('{}', { status: 200 });
      }) as unknown as typeof fetch,
    });

    const server = new McpServer({ name: 'test-dba', version: '1.0.0' });
    registerDbaWriteTools(server, http);
    const { client, close } = await connectMcp(server);
    try {
      const res = await client.callTool({
        name: 'dba_draft_ad',
        arguments: {
          title: 'Test cykel',
          price: 1500,
          category: '2.93.3215.43',
          images: [imgPath],
        },
      });
      const text = (res.content as Array<{ type: string; text: string }>)[0]!.text;
      assert.equal(fetchCount, 0, 'preview must not make any HTTP requests');
      assert.match(text, /PREVIEW, nothing uploaded or saved on DBA/);
      assert.match(text, /Title: Test cykel/);
      assert.match(text, /1\.500 kr/);
      assert.match(text, /Category: 2\.93\.3215\.43/);
      assert.match(text, new RegExp(imgPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      assert.match(text, new RegExp(`${PNG_BYTES.length} bytes`));
      assert.match(text, /confirm=true/);

      // Invalid category fails during preview validation
      const bad = await client.callTool({
        name: 'dba_draft_ad',
        arguments: {
          title: 'Bad cat',
          category: 'not-a-category',
        },
      });
      assert.equal(bad.isError, true);
      assert.equal(fetchCount, 0);
    } finally {
      await close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('DBA prompts omit photos arg and local photo instructions when writeEnabled=false while keeping install DK-MCP locally', async () => {
  const roText = sellPromptText('MacBook Air', undefined, false);
  assert.doesNotMatch(roText, /where the photos are on my computer/i);
  assert.doesNotMatch(roText, /Look at the photos/i);
  assert.match(roText, /install DK-MCP locally/);

  const rwText = sellPromptText('MacBook Air', undefined, true);
  assert.match(rwText, /where the photos are on my computer/i);
  assert.match(rwText, /Look at the photos/i);

  const roServer = new McpServer({ name: 'test-dba-ro', version: '1.0.0' });
  registerDbaPrompts(roServer, false, false);
  const ro = await connectMcp(roServer);
  try {
    const listed = await ro.client.listPrompts();
    const sell = listed.prompts.find((p) => p.name === 'sell_item');
    assert.ok(sell);
    const argNames = (sell.arguments ?? []).map((a) => a.name);
    assert.deepEqual(argNames, ['item']);
  } finally {
    await ro.close();
  }

  const rwServer = new McpServer({ name: 'test-dba-rw', version: '1.0.0' });
  registerDbaPrompts(rwServer, true, false);
  const rw = await connectMcp(rwServer);
  try {
    const listed = await rw.client.listPrompts();
    const sell = listed.prompts.find((p) => p.name === 'sell_item');
    assert.ok(sell);
    const argNames = (sell.arguments ?? []).map((a) => a.name);
    assert.deepEqual(argNames, ['item', 'photos']);
  } finally {
    await rw.close();
  }
});

test('DBA CookieJar.update enforces RFC 6265 domain matching and dba.dk suffix', () => {
  const jar = new DbaCookieJar();

  // Valid domain attributes on dba.dk
  assert.equal(jar.update('https://www.dba.dk/my-items', ['ok1=1; Domain=.dba.dk; Path=/']), true);
  assert.equal(jar.update('https://www.dba.dk/my-items', ['ok2=2; Domain=www.dba.dk; Path=/']), true);

  // Invalid domain attributes must be rejected completely
  assert.equal(jar.update('https://www.dba.dk/my-items', ['bad1=x; Domain=.evil.com; Path=/']), false);
  assert.equal(jar.update('https://www.dba.dk/my-items', ['bad2=x; Domain=.dk; Path=/']), false);
  assert.equal(jar.update('https://www.dba.dk/my-items', ['bad3=x; Domain=.api.dba.dk; Path=/']), false);
  assert.equal(jar.update('https://evil.com/', ['bad4=x; Domain=.dba.dk; Path=/']), false);

  const names = jar.cookies.map((c) => c.name);
  assert.deepEqual(names, ['ok1', 'ok2']);
});

test('DBA Http cancels bodies on redirects/retries and strips sensitive headers on GET downgrade and origin change', async () => {
  const redirect1 = makeTrackedResponse(302, { location: 'https://www.dba.dk/next' }, 'redir');
  const seenHeaders: Record<string, string>[] = [];
  const fetchDowngrade = (async (_url: string, init?: RequestInit) => {
    seenHeaders.push({ ...(init?.headers as Record<string, string>) });
    if (seenHeaders.length === 1) return redirect1.res;
    return new Response('{"ok":true}', { status: 200 });
  }) as unknown as typeof fetch;

  const http1 = new DbaHttp({ minGapMs: 0, session: makeDbaSession(), fetchImpl: fetchDowngrade });
  await http1.authed('POST', '/start', {
    body: '{"a":1}',
    headers: { 'CSRF-Token': 'c1', 'X-CSRF-Token': 'c2', 'E-Tag': 'et1', 'Content-Type': 'application/json', 'X-Custom': 'keep' },
  });
  assert.equal(redirect1.wasCancelled(), true, '302 body must be cancelled');
  const hop2 = seenHeaders[1]!;
  const hop2Lower = Object.keys(hop2).map((k) => k.toLowerCase());
  assert.ok(!hop2Lower.includes('csrf-token'));
  assert.ok(!hop2Lower.includes('x-csrf-token'));
  assert.ok(!hop2Lower.includes('e-tag'));
  assert.ok(!hop2Lower.includes('content-type'));
  assert.equal(hop2['X-Custom'], 'keep');

  // Origin change on 307 also strips sensitive headers
  const redirect307 = makeTrackedResponse(307, { location: 'https://api.dba.dk/next' }, 'redir');
  const seen307: Record<string, string>[] = [];
  const fetch307 = (async (_url: string, init?: RequestInit) => {
    seen307.push({ ...(init?.headers as Record<string, string>) });
    if (seen307.length === 1) return redirect307.res;
    return new Response('{"ok":true}', { status: 200 });
  }) as unknown as typeof fetch;

  const http2 = new DbaHttp({ minGapMs: 0, session: makeDbaSession(), fetchImpl: fetch307 });
  await http2.authed('POST', 'https://www.dba.dk/start', {
    headers: { 'csrf-token': 'c1', 'x-csrf-token': 'c2', 'e-tag': 'et1', 'content-type': 'text/plain', Authorization: 'Bearer sec' },
  });
  assert.equal(redirect307.wasCancelled(), true);
  const hop307Lower = Object.keys(seen307[1]!).map((k) => k.toLowerCase());
  assert.ok(!hop307Lower.includes('csrf-token'));
  assert.ok(!hop307Lower.includes('x-csrf-token'));
  assert.ok(!hop307Lower.includes('e-tag'));
  assert.ok(!hop307Lower.includes('content-type'));
  assert.ok(!hop307Lower.includes('authorization'));

  // Retry on 503 cancels unconsumed body before retrying
  const err503 = makeTrackedResponse(503, { 'retry-after': '0.001' }, 'busy');
  let retryCalls = 0;
  const http3 = new DbaHttp({
    minGapMs: 0,
    fetchImpl: (async () => {
      retryCalls++;
      if (retryCalls === 1) return err503.res;
      return new Response('recovered', { status: 200 });
    }) as unknown as typeof fetch,
  });
  const text = await http3.getText('/recommerce/forsale/item/1', { noCache: true });
  assert.equal(text, 'recovered');
  assert.equal(err503.wasCancelled(), true);
});

test('DBA messages caches userId per Http instance via WeakMap and clears on 401', async () => {
  let callsA = 0;
  let fail401A = false;
  const httpA = new DbaHttp({
    minGapMs: 0,
    session: makeDbaSession(),
    fetchImpl: (async (url: string) => {
      if (url.endsWith('/my-items')) {
        callsA++;
        return new Response(`<html>"userId":"${100 + callsA}"</html>`, { status: 200 });
      }
      if (fail401A) return new Response('unauth', { status: 401 });
      return new Response('[]', { status: 200 });
    }) as unknown as typeof fetch,
  });

  let callsB = 0;
  const httpB = new DbaHttp({
    minGapMs: 0,
    session: makeDbaSession(),
    fetchImpl: (async () => {
      callsB++;
      return new Response('<html>"userId":"999"</html>', { status: 200 });
    }) as unknown as typeof fetch,
  });

  assert.equal(await dbaUserId(httpA), '101');
  assert.equal(await dbaUserId(httpB), '999');
  // Cached independently per Http instance
  assert.equal(await dbaUserId(httpA), '101');
  assert.equal(callsA, 1);
  assert.equal(callsB, 1);

  // 401 on listConversations clears httpA's cache without touching httpB
  fail401A = true;
  await assert.rejects(() => listConversations(httpA), (e: unknown) => e instanceof DbaError && e.status === 401 && /dk-mcp login dba/.test(e.message));
  fail401A = false;
  assert.equal(await dbaUserId(httpA), '102');
  assert.equal(await dbaUserId(httpB), '999');
  assert.equal(callsB, 1);

  clearUserIdCache(httpB);
  assert.equal(await dbaUserId(httpB), '999');
  assert.equal(callsB, 2);
});

// ============================================================================
// 2. Holdsport (H10 + M15 + Low)
// ============================================================================

test('Holdsport me(), authenticatedUserId(), and fail-closed cross-user join() website fallback', async () => {
  let meCalls = 0;
  let webCalls = 0;
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    if (url.startsWith('https://www.holdsport.dk')) {
      webCalls++;
      return new Response('<html></html>', { status: 200 });
    }
    if (url === 'https://api.holdsport.dk/v1/user') {
      meCalls++;
      return new Response(JSON.stringify({ id: 42, name: 'Mikkel', email: 'mikkel@example.dk' }), { status: 200 });
    }
    if (url === 'https://api.holdsport.dk/v1/activities/100/activities_users' && init?.method === 'POST') {
      // API returns 201 without status_code === 1 (already answered case)
      return new Response(JSON.stringify({ status_code: 2 }), { status: 201 });
    }
    return new Response('not found', { status: 404 });
  }) as unknown as typeof fetch;

  const client = new HoldsportClient('mikkel@example.dk', 'secret', fetchImpl, 0);
  const profile = await client.me();
  assert.equal(profile.id, 42);
  await client.me();
  assert.equal(meCalls, 1, 'me() must be cached');
  assert.equal(await client.authenticatedUserId(), 42);

  // Cross-user join (userId=99 !== authUserId=42) MUST fail closed without touching website
  await assert.rejects(() => client.join(100, 99), /logged-in account \(user_id=42\)/);
  assert.equal(webCalls, 0);

  // Unknown authenticated user (404 /user and no team member match) MUST also fail closed
  const noMeClient = new HoldsportClient(
    'unknown@example.dk',
    'secret',
    (async (url: string) => {
      if (url.includes('/activities_users')) return new Response(JSON.stringify({ status_code: 2 }), { status: 201 });
      if (url.endsWith('/teams')) return new Response(JSON.stringify([]), { status: 200 });
      return new Response('nope', { status: 404 });
    }) as unknown as typeof fetch,
    0,
  );
  await assert.rejects(() => noMeClient.join(100, 42), /could not verify the authenticated user/);
});

test('Holdsport join() website fallback handles false 500 via expectStatus and decline() scopes CSRF strictly to unattends form or meta', async () => {
  let state: 'attending' | 'not_attending' = 'not_attending';
  let omitUnattendAndMeta = false;
  let declinePostCount = 0;
  let declineFailSilent = false;

  const fetchImpl = (async (url: string, init?: RequestInit) => {
    if (url === 'https://api.holdsport.dk/v1/user') {
      return new Response(JSON.stringify({ id: 42 }), { status: 200 });
    }
    if (url === 'https://api.holdsport.dk/v1/activities/100/activities_users') {
      return new Response(JSON.stringify({ status_code: 2 }), { status: 201 });
    }
    if (url === 'https://www.holdsport.dk/') {
      return new Response('<meta name="csrf-token" content="login-tok"><input name="_csrf_token" value="f-tok">', { status: 200 });
    }
    if (url === 'https://www.holdsport.dk/sessions') {
      return new Response('<a href="/sign_out">Log ud</a>', { status: 200 });
    }
    if (url === 'https://www.holdsport.dk/activities/100' && init?.method === 'GET') {
      if (omitUnattendAndMeta) {
        // Unrelated form has an authenticity_token, but neither /unattends form nor <meta csrf-token> exists!
        return new Response(
          '<a href="/sign_out">Log ud</a><form action="/other"><input name="authenticity_token" value="wrong-tok"></form>',
          { status: 200 },
        );
      }
      return new Response(
        `<a href="/sign_out">Log ud</a>
         <div class="${state} choice"></div>
         <form action="/activities/100/activities_users/777"><input name="authenticity_token" value="join-tok"></form>
         <form action="/other"><input name="authenticity_token" value="other-tok"></form>
         <form action="/activities/100/unattends"><input name="authenticity_token" value="unattend-tok"></form>`,
        { status: 200 },
      );
    }
    if (url === 'https://www.holdsport.dk/activities/100/activities_users/777' && init?.method === 'POST') {
      state = 'attending';
      // Holdsport sometimes returns HTTP 500 while saving the RSVP!
      return new Response('Internal Server Error', { status: 500 });
    }
    if (url === 'https://www.holdsport.dk/activities/100/unattends' && init?.method === 'POST') {
      declinePostCount++;
      const headers = init.headers as Record<string, string>;
      assert.equal(headers['X-CSRF-Token'], 'unattend-tok');
      if (!declineFailSilent) state = 'not_attending';
      return new Response('<a href="/sign_out">Log ud</a>', { status: 200 });
    }
    return new Response('not found', { status: 404 });
  }) as unknown as typeof fetch;

  const client = new HoldsportClient('mikkel@example.dk', 'secret', fetchImpl, 0);

  // Join succeeds despite HTTP 500 because expectStatus verifies `attending`
  await client.join(100, 42);
  assert.equal(state, 'attending');

  // Decline rejects if only unrelated form token exists (no unsafe page-wide fallback)
  omitUnattendAndMeta = true;
  await assert.rejects(() => client.decline(100, 'Syg'), /no CSRF token/);
  assert.equal(declinePostCount, 0);
  omitUnattendAndMeta = false;

  // Decline fails if server silently ignores it (page still shows attending)
  declineFailSilent = true;
  await assert.rejects(() => client.decline(100, 'Syg'), /still not declined/);
  declineFailSilent = false;

  // Decline succeeds when page transitions to not_attending
  await client.decline(100, 'Syg');
  assert.equal(state, 'not_attending');
});

test('Holdsport apiReq enforces redirect guard + transient 429/5xx retry and webReq strips cross-origin auth/CSRF headers', async () => {
  // 1. apiReq blocks redirect to non-api.holdsport.dk and cancels body
  const badRedir = makeTrackedResponse(302, { location: 'https://evil.example/steal' }, 'redir');
  const c1 = new HoldsportClient('u', 'p', (async () => badRedir.res) as unknown as typeof fetch, 0);
  await assert.rejects(() => c1.teams(), /Refusing to fetch non-Holdsport API host/);
  assert.equal(badRedir.wasCancelled(), true);

  // 2. apiReq retries transient 429/503 and cancels error body
  const resp429 = makeTrackedResponse(429, {}, 'rate limited');
  let apiAttempts = 0;
  const c2 = new HoldsportClient(
    'u',
    'p',
    (async () => {
      apiAttempts++;
      if (apiAttempts === 1) return resp429.res;
      return new Response(JSON.stringify([{ id: 1, name: 'U12' }]), { status: 200 });
    }) as unknown as typeof fetch,
    0,
  );
  const teams = await c2.teams();
  assert.equal(teams.length, 1);
  assert.equal(apiAttempts, 2);
  assert.equal(resp429.wasCancelled(), true);

  // 2b. apiReq does NOT retry non-idempotent POST requests on HTTP 500
  let postAttempts = 0;
  const cPost = new HoldsportClient(
    'u',
    'p',
    (async () => {
      postAttempts++;
      return new Response('server error', { status: 500 });
    }) as unknown as typeof fetch,
    0,
  );
  await assert.rejects(() => cPost.join(100, 42), /HTTP 500/);
  assert.equal(postAttempts, 1, 'POST join must not be retried on HTTP 500');

  // 3. webReq strips X-CSRF-Token on cross-origin 307 redirect (www.holdsport.dk -> holdsport.dk)
  const seenDeclineHeaders: Record<string, string>[] = [];
  let webState: 'attending' | 'not_attending' = 'attending';
  const c3 = new HoldsportClient(
    'u',
    'p',
    (async (url: string, init?: RequestInit) => {
      if (url === 'https://www.holdsport.dk/') {
        return new Response('<meta name="csrf-token" content="t1">', { status: 200 });
      }
      if (url === 'https://www.holdsport.dk/sessions') {
        return new Response('<a href="/sign_out">Log ud</a>', { status: 200 });
      }
      if (url === 'https://www.holdsport.dk/activities/55' && init?.method === 'GET') {
        return new Response(
          `<a href="/sign_out">Log ud</a><div class="${webState} choice"></div><form action="/activities/55/unattends"><input name="authenticity_token" value="csrf-secret"></form>`,
          { status: 200 },
        );
      }
      if (url === 'https://www.holdsport.dk/activities/55/unattends' && init?.method === 'POST') {
        seenDeclineHeaders.push({ ...(init.headers as Record<string, string>) });
        return new Response('', { status: 307, headers: { location: 'https://holdsport.dk/activities/55/unattends' } });
      }
      if (url === 'https://holdsport.dk/activities/55/unattends' && init?.method === 'POST') {
        seenDeclineHeaders.push({ ...(init.headers as Record<string, string>) });
        webState = 'not_attending';
        return new Response('<a href="/sign_out">Log ud</a>', { status: 200 });
      }
      return new Response('404', { status: 404 });
    }) as unknown as typeof fetch,
    0,
  );
  await c3.decline(55, 'Ferie');
  assert.equal(seenDeclineHeaders.length, 2);
  assert.equal(seenDeclineHeaders[0]!['X-CSRF-Token'], 'csrf-secret');
  const hop2Keys = Object.keys(seenDeclineHeaders[1]!).map((k) => k.toLowerCase());
  assert.ok(!hop2Keys.includes('x-csrf-token'));
  assert.ok(!hop2Keys.includes('authorization'));
});

test('Holdsport tools verify join status, short-circuit already-declined, name logged-in user in decline preview, and verify post-decline status', async () => {
  let userStatus: 'Tilmeldt' | 'Afmeldt' | null = null;
  let joinShouldUpdate = false;
  let declinePosts = 0;

  const client = new HoldsportClient(
    'mikkel@example.dk',
    'secret',
    (async (url: string, init?: RequestInit) => {
      if (url === 'https://api.holdsport.dk/v1/user') {
        return new Response(JSON.stringify({ id: 42, name: 'Mikkel Sørensen' }), { status: 200 });
      }
      if (url === 'https://api.holdsport.dk/v1/teams') {
        return new Response(JSON.stringify([{ id: 10, name: 'U12 Drenge' }]), { status: 200 });
      }
      if (url === 'https://api.holdsport.dk/v1/teams/10/members') {
        return new Response(JSON.stringify([{ id: 42, name: 'Mikkel Sørensen', email: 'mikkel@example.dk' }]), { status: 200 });
      }
      if (url === 'https://api.holdsport.dk/v1/teams/10/activities') {
        const users = userStatus
          ? [{ user_id: 42, name: 'Mikkel Sørensen', status: userStatus, status_code: userStatus === 'Tilmeldt' ? 1 : 2 }]
          : [];
        const noRsvp = userStatus ? [] : [{ id: 42, name: 'Mikkel Sørensen' }];
        return new Response(
          JSON.stringify([{ id: 101, name: 'Træning', starttime: '2026-12-28T17:00:00Z', activities_users: users, no_rsvp: noRsvp }]),
          { status: 200 },
        );
      }
      if (url === 'https://api.holdsport.dk/v1/activities/101/activities_users' && init?.method === 'POST') {
        if (joinShouldUpdate) userStatus = 'Tilmeldt';
        return new Response(JSON.stringify({ status_code: 1 }), { status: 201 });
      }
      if (url === 'https://www.holdsport.dk/') {
        return new Response('<meta name="csrf-token" content="lt">', { status: 200 });
      }
      if (url === 'https://www.holdsport.dk/sessions') {
        return new Response('<a href="/sign_out">Log ud</a>', { status: 200 });
      }
      if (url === 'https://www.holdsport.dk/activities/101' && init?.method === 'GET') {
        const choice = userStatus === 'Afmeldt' ? 'not_attending' : 'attending';
        return new Response(
          `<a href="/sign_out">Log ud</a><div class="${choice} choice"></div><form action="/activities/101/unattends"><input name="authenticity_token" value="ut"></form>`,
          { status: 200 },
        );
      }
      if (url === 'https://www.holdsport.dk/activities/101/unattends' && init?.method === 'POST') {
        declinePosts++;
        userStatus = 'Afmeldt';
        return new Response('<a href="/sign_out">Log ud</a>', { status: 200 });
      }
      return new Response('404', { status: 404 });
    }) as unknown as typeof fetch,
    0,
  );

  // Verify userAnswerForActivity prioritizes user_id over id
  assert.equal(
    userAnswerForActivity({ id: 1, name: 'X', activities_users: [{ id: 42, user_id: 99, status: 'Afmeldt' }] }, 42),
    undefined,
  );

  const server = new McpServer({ name: 'test-holdsport', version: '1.0.0' });
  registerHoldsportTools(server, { writeEnabled: true, clientFactory: () => client });
  const { client: mcp, close } = await connectMcp(server);
  try {
    // holdsport_join fails when API status does not become Tilmeldt
    const joinFail = await mcp.callTool({
      name: 'holdsport_join',
      arguments: { team: 'U12', activityId: 101, confirm: true },
    });
    assert.equal(joinFail.isError, true);
    assert.match((joinFail.content as Array<{ text: string }>)[0]!.text, /could not be verified/);

    // holdsport_join succeeds when status becomes Tilmeldt
    joinShouldUpdate = true;
    const joinOk = await mcp.callTool({
      name: 'holdsport_join',
      arguments: { team: 'U12', activityId: 101, confirm: true },
    });
    assert.ok(!joinOk.isError);
    assert.match((joinOk.content as Array<{ text: string }>)[0]!.text, /Verified status: Tilmeldt/);

    // holdsport_decline preview names logged-in account
    const decPreview = await mcp.callTool({
      name: 'holdsport_decline',
      arguments: { team: 'U12', activityId: 101, reason: 'Syg' },
    });
    assert.match((decPreview.content as Array<{ text: string }>)[0]!.text, /logged-in account Mikkel Sørensen \(id=42\)/);
    assert.equal(declinePosts, 0);

    // holdsport_decline with confirm=true executes and verifies
    const decOk = await mcp.callTool({
      name: 'holdsport_decline',
      arguments: { team: 'U12', activityId: 101, reason: 'Syg', confirm: true },
    });
    assert.ok(!decOk.isError);
    assert.match((decOk.content as Array<{ text: string }>)[0]!.text, /Verified status: Afmeldt/);
    assert.equal(declinePosts, 1);

    // Second decline short-circuits cleanly as already declined
    const decNoop = await mcp.callTool({
      name: 'holdsport_decline',
      arguments: { team: 'U12', activityId: 101, reason: 'Syg', confirm: true },
    });
    assert.ok(!decNoop.isError);
    assert.match((decNoop.content as Array<{ text: string }>)[0]!.text, /Already declined \(no change sent\)/);
    assert.equal(declinePosts, 1);
  } finally {
    await close();
  }
});

// ============================================================================
// 3. Nemlig (H11 + H12 + M16 + Low)
// ============================================================================

test('Nemlig enforces allowlisted hosts, strips headers on cross-origin redirect, and wraps fetch errors in NemligError', async () => {
  // 1. Disallowed redirect host (e.g. evil.nemlig.com or attacker.com) blocked
  const redirEvil = makeTrackedResponse(302, { location: 'https://evil.nemlig.com/steal' });
  const cEvil = new NemligClient('u@example.dk', 'p', (async () => redirEvil.res) as unknown as typeof fetch);
  await assert.rejects(() => cEvil.basket(), (e: unknown) => e instanceof NemligError && /Refusing to fetch non-Nemlig host/.test(e.message));
  assert.equal(redirEvil.wasCancelled(), true);

  // 2. Cross-origin redirect between allowlisted Nemlig origins strips auth/xsrf/cookie/origin/referer
  const seenHeaders: Record<string, string>[] = [];
  const cCross = new NemligClient('u@example.dk', 'p', (async (url: string, init?: RequestInit) => {
    if (url.endsWith('/webapi/AntiForgery')) return new Response(JSON.stringify({ Value: 'xsrf-secret' }), { status: 200 });
    if (url.endsWith('/webapi/Token')) return new Response(JSON.stringify('tok-secret'), { status: 200 });
    if (url.endsWith('/webapi/login')) return new Response(JSON.stringify({ IsLoggedIn: true }), { status: 200 });
    if (url.endsWith('/webapi/basket/GetBasket')) {
      seenHeaders.push({ ...(init?.headers as Record<string, string>) });
      return new Response('', {
        status: 307,
        headers: { location: 'https://webapi.prod.knl.nemlig.it/basket' },
      });
    }
    if (url === 'https://webapi.prod.knl.nemlig.it/basket') {
      seenHeaders.push({ ...(init?.headers as Record<string, string>) });
      return new Response(JSON.stringify({ Lines: [] }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  }) as unknown as typeof fetch);
  await cCross.basket();
  assert.equal(seenHeaders.length, 2);
  const hop2Keys = Object.keys(seenHeaders[1]!).map((k) => k.toLowerCase());
  for (const h of ['authorization', 'x-xsrf-token', 'cookie', 'origin', 'referer']) {
    assert.ok(!hop2Keys.includes(h), `expected ${h} stripped on cross-origin redirect`);
  }

  // 3. Fetch network error is wrapped in NemligError
  const cNet = new NemligClient('u@example.dk', 'p', (async () => {
    throw new TypeError('socket hang up');
  }) as unknown as typeof fetch);
  await assert.rejects(() => cNet.basket(), (e: unknown) => e instanceof NemligError && /socket hang up/.test(e.message));
});

test('Nemlig login() rejects IsLoggedIn=false unconditionally and requires string tokens', async () => {
  // IsLoggedIn: false with ErrorCode only
  const cCode = new NemligClient('u@example.dk', 'p', (async (url: string) => {
    if (url.endsWith('/webapi/AntiForgery')) return new Response(JSON.stringify({ Value: 'x1' }), { status: 200 });
    if (url.endsWith('/webapi/Token')) return new Response(JSON.stringify({ token: 'b1' }), { status: 200 });
    if (url.endsWith('/webapi/login')) return new Response(JSON.stringify({ IsLoggedIn: false, ErrorCode: 17 }), { status: 200 });
    return new Response('{}', { status: 404 });
  }) as unknown as typeof fetch);
  await assert.rejects(() => cCode.basket(), (e: unknown) => e instanceof NemligError && /ErrorCode 17/.test(e.message));

  // IsLoggedIn: false with no message or code
  const cUnknown = new NemligClient('u@example.dk', 'p', (async (url: string) => {
    if (url.endsWith('/webapi/AntiForgery')) return new Response(JSON.stringify({ Value: 'x1' }), { status: 200 });
    if (url.endsWith('/webapi/Token')) return new Response(JSON.stringify({ token: 'b1' }), { status: 200 });
    if (url.endsWith('/webapi/login')) return new Response(JSON.stringify({ IsLoggedIn: false }), { status: 200 });
    return new Response('{}', { status: 404 });
  }) as unknown as typeof fetch);
  await assert.rejects(() => cUnknown.basket(), (e: unknown) => e instanceof NemligError && /login refused: unknown reason/.test(e.message));

  // Non-string xsrf / bearer tokens rejected
  const cBadXsrf = new NemligClient('u@example.dk', 'p', (async () => new Response(JSON.stringify({ Value: true }), { status: 200 })) as unknown as typeof fetch);
  await assert.rejects(() => cBadXsrf.basket(), (e: unknown) => e instanceof NemligError && /no anti-forgery token/.test(e.message));

  const cBadBearer = new NemligClient('u@example.dk', 'p', (async (url: string) => {
    if (url.endsWith('/webapi/AntiForgery')) return new Response(JSON.stringify({ Value: 'x1' }), { status: 200 });
    return new Response(JSON.stringify({ access_token: 12345 }), { status: 200 });
  }) as unknown as typeof fetch);
  await assert.rejects(() => cBadBearer.basket(), (e: unknown) => e instanceof NemligError && /no bearer token/.test(e.message));
});

test('Nemlig strict integer parsing, null/non-object payload guards, method validation, and monotonic performance.now() TTLs', async () => {
  assert.equal(parsePositiveInt(true), undefined);
  assert.equal(parsePositiveInt(false), undefined);
  assert.equal(parsePositiveInt(0), undefined);
  assert.equal(parsePositiveInt(-5), undefined);
  assert.equal(parsePositiveInt(Number.NaN), undefined);
  assert.equal(parsePositiveInt(1.5), undefined);
  assert.equal(parsePositiveInt('42'), 42);
  assert.equal(parseNonNegInt(0), 0);
  assert.equal(parseNonNegInt(false), undefined);
  assert.equal(parseNonNegInt(-1), undefined);

  let fakeNow = 10_000;
  const origNow = performance.now.bind(performance);
  performance.now = () => fakeNow;
  try {
    let loginCount = 0;
    let settingsCount = 0;
    const c = new NemligClient('u@example.dk', 'p', (async (url: string) => {
      if (url.endsWith('/webapi/AntiForgery')) return new Response(JSON.stringify({ Value: 'x1' }), { status: 200 });
      if (url.endsWith('/webapi/Token')) return new Response(JSON.stringify(`tok-${loginCount + 1}`), { status: 200 });
      if (url.endsWith('/webapi/login')) {
        loginCount++;
        return new Response(JSON.stringify({ IsLoggedIn: true }), { status: 200 });
      }
      if (url.endsWith('/webapi/v2/AppSettings/Website')) {
        settingsCount++;
        return new Response(JSON.stringify({ CombinedProductsAndSitecoreTimestamp: 'ts1' }), { status: 200 });
      }
      if (url.endsWith('/?GetAsJson=1')) {
        return new Response(JSON.stringify({ Settings: { TimeslotUtc: 'slot1', DeliveryZoneId: '1' } }), { status: 200 });
      }
      if (url.includes('/searchgateway/api/search')) {
        return new Response(
          JSON.stringify({
            products: {
              products: [
                null,
                'not-an-object',
                { Id: true, Name: 'Bool ID', Price: 10 },
                { productId: '77', Name: 'Lowercase productId', Price: true },
                { ProductId: 88, Name: 'Valid', Price: 19.5 },
              ],
            },
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/webapi/basket/GetBasket')) {
        return new Response(
          JSON.stringify({
            lines: [null, 42, { ProductId: 88, Quantity: true, Name: 'Bool qty' }, { productId: '99', quantity: 2, Name: 'Good' }],
          }),
          { status: 200 },
        );
      }
      return new Response('{}', { status: 404 });
    }) as unknown as typeof fetch);

    // Client-side integer validation rejects bad args before any HTTP call
    await assert.rejects(() => c.search('mælk', 0), /positive integer/);
    await assert.rejects(() => c.search('mælk', Number.NaN), /positive integer/);
    await assert.rejects(() => c.setQuantity(0, 1), /positive integer/);
    await assert.rejects(() => c.setQuantity(10, -1), /non-negative integer/);
    await assert.rejects(() => c.add(10, Number.NaN), /non-negative integer/);
    await assert.rejects(() => c.remove(-5), /positive integer/);
    assert.equal(loginCount, 0);

    const hits = await c.search('mælk', 5);
    assert.deepEqual(
      hits.map((h) => ({ id: h.id, price: h.price })),
      [
        { id: 77, price: null },
        { id: 88, price: 19.5 },
      ],
    );
    assert.equal(loginCount, 1);
    assert.equal(settingsCount, 1);

    const b = await c.basket();
    assert.equal(b.lines.length, 2);
    assert.equal(b.lines[0]!.quantity, 0, 'boolean quantity must not coerce to 1');
    assert.equal(b.lines[1]!.productId, 99);
    assert.equal(b.lines[1]!.quantity, 2);

    // Advance past TOKEN_TTL_MS (280s) -> re-logins, keeps search params
    fakeNow += 300_000;
    await c.search('mælk', 5);
    assert.equal(loginCount, 2);
    assert.equal(settingsCount, 1);

    // Advance past PARAMS_TTL_MS (1800s) -> refreshes both
    fakeNow += 1_900_000;
    await c.search('mælk', 5);
    assert.equal(loginCount, 3);
    assert.equal(settingsCount, 2);
  } finally {
    performance.now = origNow;
  }
});

// ============================================================================
// 4. Aula (M18 + Low)
// ============================================================================

test('Aula strips redirect location query strings in VendorError and redacts non-fatal warnings', async () => {
  assert.equal(
    stripLocationQuery('https://idp.example.dk/login?access_token=SUPERSECRET&code=123#frag'),
    'https://idp.example.dk/login',
  );
  assert.equal(stripLocationQuery('/sso/callback?token=leak'), '/sso/callback');
  assert.equal(stripLocationQuery(null), 'a login page');

  assert.throws(
    () =>
      vendorJson('TestVendor', {
        status: 302,
        url: 'https://vendor.example/',
        headers: new Headers({ location: 'https://login.example/auth?access_token=secret123&state=xyz' }),
        body: '',
      }),
    (e: unknown) =>
      e instanceof Error &&
      e.message.includes('https://login.example/auth') &&
      !e.message.includes('secret123') &&
      !e.message.includes('access_token'),
  );

  // fetchAll redacts warnings containing bearer tokens, JWTs, or secret query params
  const fakeJwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop';
  const result = await fetchAll({
    client: {
      get: async () => {
        throw new Error(`failed with Bearer topsecret123 and ${fakeJwt} at https://x/?access_token=abc`);
      },
    } as never,
    family: {
      guardianName: 'Parent',
      guardianProfileIds: [1],
      guardianUserId: 'g1',
      institutionCodes: ['100'],
      widgets: ['0142'],
      children: [{ id: 1, name: 'Child', firstName: 'Child', userId: 'u1' }],
    },
    children: [{ id: 1, name: 'Child', firstName: 'Child', userId: 'u1' }],
    week: '2026-W52',
    monday: '2026-12-21',
    username: 'parent',
    label: (c) => c.name,
    tokens: new WidgetTokens({
      get: async () => {
        throw new Error(`failed with Bearer topsecret123 and ${fakeJwt} at https://x/?access_token=abc`);
      },
    } as never),
  });
  assert.equal(result.warnings.length, 1);
  assert.ok(!result.warnings[0]!.includes('topsecret123'));
  assert.ok(!result.warnings[0]!.includes(fakeJwt));
  assert.ok(!result.warnings[0]!.includes('access_token=abc'));
  assert.match(result.warnings[0]!, /<redacted>/);
  assert.match(result.warnings[0]!, /<jwt>/);
  void easyiqLektier;
});

test('Aula keychainArgs rejects leading dash and control characters', () => {
  const prev = process.env.AULA_MCP_KEYCHAIN;
  try {
    process.env.AULA_MCP_KEYCHAIN = '-evil-flag';
    assert.throws(() => keychainArgs(), /must not start with "-"/);

    process.env.AULA_MCP_KEYCHAIN = 'login.keychain\nadd-generic-password';
    assert.throws(() => keychainArgs(), /control characters/);

    process.env.AULA_MCP_KEYCHAIN = 'login.keychain-db';
    assert.deepEqual(keychainArgs(), ['login.keychain-db']);

    delete process.env.AULA_MCP_KEYCHAIN;
    assert.deepEqual(keychainArgs(), []);
  } finally {
    if (prev === undefined) delete process.env.AULA_MCP_KEYCHAIN;
    else process.env.AULA_MCP_KEYCHAIN = prev;
  }
});

test('Aula timeout() clears timers on settlement and prevents unhandled rejections after timeout', async () => {
  let unhandled = false;
  const onUnhandled = () => {
    unhandled = true;
  };
  process.on('unhandledRejection', onUnhandled);
  try {
    // Fast resolution
    assert.equal(await timeout(Promise.resolve('ok'), 5_000, 'slow'), 'ok');

    // Slow promise that rejects AFTER timeout fires
    let rejectLate!: (err: Error) => void;
    const late = new Promise<string>((_, reject) => {
      rejectLate = reject;
    });
    await assert.rejects(() => timeout(late, 15, 'timed out'), /timed out/);
    rejectLate(new Error('late boom'));
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(unhandled, false, 'late rejection after timeout must not become unhandledRejection');
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});

test('Aula WidgetTokens.get identity-guards cache eviction on rejection', async () => {
  let rejectFirst!: (err: Error) => void;
  let call = 0;
  const tokens = new WidgetTokens({
    get: () => {
      call++;
      if (call === 1) {
        return new Promise<string>((_, reject) => {
          rejectFirst = reject;
        });
      }
      return Promise.resolve('Bearer fresh-token-2');
    },
  } as never);

  const p1 = tokens.get('0001');
  p1.catch(() => undefined);
  const p2 = tokens.get('0001', true);
  assert.equal(await p2, 'fresh-token-2');

  // Now reject p1; it MUST NOT delete p2 from the cache!
  rejectFirst(new Error('stale failure'));
  await new Promise((r) => setTimeout(r, 10));

  assert.equal(await tokens.get('0001'), 'fresh-token-2');
  assert.equal(call, 2, 'cache entry for p2 must survive p1 rejection');
});

test('Aula login hints reference dk-mcp login aula', async () => {
  assert.match(LOGIN_HINT, /dk-mcp login aula/);
  assert.doesNotMatch(LOGIN_HINT, /aula-mcp login/);

  const parallel = new MitidParallelSessionError();
  assert.match(parallel.hint ?? '', /dk-mcp login aula/);

  await assert.rejects(
    () =>
      threadMessages(
        {
          get: async () => {
            throw new ApiError('forbidden', { status: 403, code: 403 });
          },
        } as never,
        123,
      ),
    (e: unknown) => e instanceof StepUpRequiredError && /dk-mcp login aula/.test(e.hint ?? ''),
  );
});
