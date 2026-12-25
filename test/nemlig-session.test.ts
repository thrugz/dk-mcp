import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { NemligClient } from '../src/modules/nemlig/client.js';
import { registerNemligTools } from '../src/modules/nemlig/tools.js';

function fixture(login: unknown = { IsLoggedIn: true, MergeSuccessful: true }) {
  const paths: string[] = [];
  const bodies: unknown[] = [];
  const state = { account: 7, status: 200, guest: false };
  const client = new NemligClient('test', 'test', async (url, init) => {
    const path = new URL(String(url)).pathname;
    paths.push(path);
    if (path === '/webapi/AntiForgery') return Response.json({ Value: 'xsrf' });
    if (path === '/webapi/Token') return Response.json({ access_token: 'token' });
    if (path === '/webapi/login') {
      bodies.push(JSON.parse(String(init?.body)));
      return Response.json(login);
    }
    if (path === '/webapi/User/GetCurrentUser') return Response.json({ DebitorId: state.account, IsLoggedIn: !state.guest });
    if (path === '/webapi/basket/GetBasket' || path === '/webapi/basket/AddToBasket') {
      return Response.json({ BasketId: 'fixture', Lines: [{ Id: 1, Quantity: 1 }] }, { status: path.endsWith('/AddToBasket') ? state.status : 200 });
    }
    throw new Error(`Unexpected request: ${path}`);
  });
  return { client, paths, bodies, state };
}

test('cold MCP reads and login preview make no requests; confirmation connects once', async (t) => {
  const f = fixture();
  const server = new McpServer({ name: 'test', version: '1' });
  registerNemligTools(server, { writeEnabled: false, clientFactory: () => f.client });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '1' });
  await server.connect(st);
  await client.connect(ct);
  t.after(async () => { await client.close(); await server.close(); });
  const call = (name: string, args = {}) => client.callTool({ name, arguments: args });
  assert.ok((await call('nemlig_basket')).isError);
  assert.ok((await call('nemlig_search', { query: 'mælk' })).isError);
  assert.ok((await call('nemlig_login', { confirm: true })).isError);
  assert.ok(!(await call('nemlig_login')).isError);
  assert.equal(f.paths.length, 0);
  assert.ok(!(await call('nemlig_login', { confirm: true })).isError);
  assert.ok(!(await call('nemlig_basket')).isError);
  assert.equal(f.bodies.length, 1);
  assert.ok(!(await client.listTools()).tools.some((tool) => tool.name === 'nemlig_add'));
});

test('one merge-aware login for parallel calls; idle reads only renew the bearer', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000 });
  const f = fixture();
  const burst = () => Promise.all(Array.from({ length: 6 }, () => f.client.basket()));
  await burst();
  assert.deepEqual(f.bodies, [{
    username: 'test', password: 'test', AppInstalled: false,
    CheckForExistingProducts: true, DoMerge: true, SaveExistingBasket: false,
  }]);
  f.paths.length = 0;
  t.mock.timers.tick(667_000);
  await burst();
  assert.equal(f.bodies.length, 1);
  assert.equal(f.paths.filter((p) => p === '/webapi/Token').length, 1);
  assert.equal(f.paths.filter((p) => p.endsWith('/GetBasket')).length, 6);
});

test('a rejected or ambiguous login stops before the basket, without a second merge attempt', async () => {
  for (const result of [{ IsLoggedIn: false, MergeSuccessful: true }, { MergeSuccessful: false }, {}, null]) {
    const f = fixture(result);
    await assert.rejects(f.client.basket(), /login/i);
    assert.equal(f.bodies.length, 1);
    assert.ok(!f.paths.some((p) => p.includes('/basket/')));
  }
});

test('an expired or different account cannot silently replace the basket on refresh', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000 });
  for (const account of [0, 8]) {
    const f = fixture();
    await f.client.basket();
    f.state.account = account;
    t.mock.timers.tick(280_001);
    await assert.rejects(f.client.basket(), /session/i);
    await assert.rejects(f.client.basket(), /session/i);
    assert.equal(f.paths.filter((p) => p.endsWith('/GetBasket')).length, 1);
    assert.equal(f.bodies.length, 1);
  }
});

test('401 never replays a write, logs in again or silently continues as a guest', async () => {
  const f = fixture();
  await f.client.basket();
  f.state.status = 401;
  await assert.rejects(f.client.setQuantity(1, 2), /401/);
  f.state.status = 200;
  await assert.rejects(f.client.basket(), /session/i);
  assert.equal(f.bodies.length, 1);
  assert.equal(f.paths.filter((p) => p.endsWith('/AddToBasket')).length, 1);
});

test('a positive merge flag cannot override a missing login or unresolved merge', async () => {
  for (const extra of [{ IsLoggedIn: undefined }, { RequiresMerge: true }, { mergeRequired: true },
    { ShowMergeDialog: true }, { isLoggedIn: false }, { mergeSuccessful: false }, { isPartial: true }]) {
    const f = fixture({ IsLoggedIn: true, MergeSuccessful: true, ...extra });
    await assert.rejects(f.client.connect());
    await assert.rejects(f.client.connect());
    assert.equal(f.paths.at(-1), '/webapi/login');
    assert.equal(f.bodies.length, 1);
  }
});

test('a changed account stops the next read even before the token expires', async () => {
  const f = fixture({ IsLoggedIn: true, MergeSuccessful: true });
  await f.client.connect();
  f.state.account = 8;
  await assert.rejects(f.client.basket(), /session/i);
  await assert.rejects(f.client.basket(), /session/i);
  assert.equal(f.paths.filter(p => p.endsWith('/GetBasket')).length, 0);
  assert.equal(f.bodies.length, 1);
});

test('current user and login must identify the same account when both supply an ID', async () => {
  const f = fixture({ IsLoggedIn: true, MergeSuccessful: true, DebitorId: 8 });
  await assert.rejects(f.client.connect());
  assert.equal(f.client.connected, false);
});

test('a guest result does not authenticate with a retained account number', async () => {
  const f = fixture();
  f.state.guest = true;
  await assert.rejects(f.client.connect());
  assert.equal(f.client.connected, false);
});

test('empty problem lists are allowed, and a burst shares one current-user check', async () => {
  const f = fixture({ MergeSuccessful: true, IsLoggedIn: true, errors: [] });
  await f.client.connect();
  f.paths.length = 0;
  await Promise.all(Array.from({ length: 6 }, () => f.client.basket()));
  assert.equal(f.paths.filter(p => p.endsWith('/GetCurrentUser')).length, 1);
  assert.equal(f.bodies.length, 1);
});
