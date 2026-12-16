import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NemligClient } from '../src/modules/nemlig/client.js';

function fixture(initial: unknown, afterWrite?: unknown) {
  let basket = initial;
  const writes: unknown[] = [];
  const client = new NemligClient('test', 'test', async (url, init) => {
    const path = new URL(String(url)).pathname;
    if (path === '/webapi/AntiForgery') return Response.json({ Value: 'xsrf' });
    if (path === '/webapi/Token') return Response.json({ access_token: 'token' });
    if (path === '/webapi/login') return Response.json({ IsLoggedIn: true, MergeSuccessful: true });
    if (path === '/webapi/User/GetCurrentUser') return Response.json({ DebitorId: 7 });
    if (path.endsWith('/GetBasket')) return Response.json(basket);
    if (path.endsWith('/AddToBasket')) {
      writes.push(JSON.parse(String(init?.body)));
      if (afterWrite !== undefined) basket = afterWrite;
      return Response.json({});
    }
    throw new Error(`Unexpected request: ${path}`);
  });
  return { client, writes, replace: (value: unknown) => { basket = value; } };
}

test('missing, malformed and partial baskets are not empty and cannot drive a write', async () => {
  for (const response of [null, {}, { Lines: null }, { lines: 'unknown' }, { Lines: [null] },
    { Lines: [{}] }, { Lines: [{ Id: 42, Quantity: 'unknown' }] }, { Lines: [{ Id: 0, Quantity: 1 }] },
    { Lines: [{ Id: 1, Quantity: 1 }, { Id: 1, Quantity: 2 }] }, { Lines: [], NumberOfProducts: 1 },
    { Lines: [], Recipes: [{}] }, { Lines: [], MealBoxes: [{}] }]) {
    const f = fixture(response);
    await assert.rejects(f.client.basket(), /basket/i);
    await assert.rejects(f.client.add(42), /basket/i);
    await assert.rejects(f.client.clear(), /basket/i);
    assert.equal(f.writes.length, 0);
  }
});

test('explicitly empty baskets and both line formats still work', async () => {
  assert.deepEqual((await fixture({ Lines: [] }).client.basket()).lines, []);
  const f = fixture({ lines: [{ productId: '42', quantity: '2' }] },
    { Lines: [{ Id: 42, Quantity: 3 }], TotalProductsPrice: 12.5 });
  assert.equal(await f.client.add(42), 3);
  assert.deepEqual(f.writes, [{ ProductId: 42, Quantity: 3 }]);
  assert.equal((await f.client.basket()).total, 12.5);
});

test('HTTP 200 is not confirmation: reject ignored edits and stop a partial clear', async () => {
  const initial = { Lines: [{ Id: 42, Quantity: 2 }, { Id: 1, Quantity: 1 }] };
  const f = fixture(initial);
  await assert.rejects(f.client.add(42), /verify/i);
  await assert.rejects(f.client.setQuantity(42, 0), /verify/i);
  await assert.rejects(f.client.clear(), /verify/i);
  assert.equal(f.writes.length, 3);
  const lost = fixture(initial, { Lines: [{ Id: 42, Quantity: 3 }] });
  await assert.rejects(lost.client.add(42), /verify/i);
  assert.equal(lost.writes.length, 1);
});

test('an unexpected empty read stops further edits, but removing the last line is allowed', async () => {
  const initial = { Lines: [{ Id: 42, Quantity: 2 }] };
  const f = fixture(initial, { Lines: [] });
  await f.client.basket();
  f.replace({ Lines: [] });
  await assert.rejects(f.client.basket(), /unexpectedly empty/i);
  await assert.rejects(f.client.setQuantity(1, 1), /unexpectedly empty/i);
  assert.equal(f.writes.length, 0);
  f.replace(initial);
  await f.client.remove(42);
  assert.deepEqual((await f.client.basket()).lines, []);
});
