import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NemligClient } from '../src/modules/nemlig/client.js';

function fixture(body: unknown) {
  const urls: URL[] = [];
  const client = new NemligClient('test', 'test', async (url) => {
    const u = new URL(String(url));
    urls.push(u);
    const path = u.pathname;
    if (path === '/webapi/AntiForgery') return Response.json({ Value: 'xsrf' });
    if (path === '/webapi/Token') return Response.json({ access_token: 'token' });
    if (path === '/webapi/login') return Response.json({ IsLoggedIn: true, MergeSuccessful: true });
    if (path === '/webapi/User/GetCurrentUser') return Response.json({ DebitorId: 7 });
    if (path === '/webapi/v2/AppSettings/Website') return Response.json({ CombinedProductsAndSitecoreTimestamp: 'ts' });
    if (path === '/') return new Response('<!DOCTYPE html>');
    if (path === '/productbff/api/v2/web/search/products') return Response.json(body);
    throw new Error(`Unexpected request: ${path}`);
  });
  return { client, urls };
}

test('product search does not depend on the HTML homepage; maps øre and organic certificates', async () => {
  const f = fixture({ searchResult: { items: [
    { type: 'banner' },
    { type: 'product', product: { id: '42', title: 'Havregryn', description: '1 kg', price: 995,
      certificates: [{ type: 'dkOrganic', text: 'Øko (dansk)' }], pricePerUnit: { value: 995 }, unitOfMeasure: 'Kg.' } },
    { type: 'product', product: { id: '43', title: 'Mælk', price: null } },
  ] } });
  const hits = await f.client.search('mælk & gryn', 2);
  assert.deepEqual(hits.map((p) => [p.id, p.price, p.organic]), [[42, 9.95, true], [43, null, false]]);
  assert.match(hits[0]!.unitPrice, /9[.,]95/);
  assert.deepEqual(hits[0]!.labels, ['Øko (dansk)']);
  const url = f.urls.at(-1)!;
  assert.equal(url.origin, 'https://webapi.prod.knl.nemlig.it');
  assert.deepEqual(Object.fromEntries(url.searchParams), { query: 'mælk & gryn', take: '2', skip: '0' });
  assert.ok(!f.urls.some((u) => u.pathname === '/'));
});

test('only a valid empty result is a search miss', async () => {
  assert.deepEqual(await fixture({ searchResult: { items: [] } }).client.search('test'), []);
  for (const body of [null, {}, { searchResult: { items: {} } },
    { searchResult: { items: [{ type: 'product', product: { id: 'invalid' } }] } }]) {
    await assert.rejects(fixture(body).client.search('test'), /search/i);
  }
});
