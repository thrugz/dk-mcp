import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Http } from '../src/modules/dba/http.js';
import { registerReadTools } from '../src/modules/dba/tools/read.js';
import { parseItem } from '../src/modules/dba/item.js';

const url = 'https://www.dba.dk/recommerce/forsale/item/12345';
const canonical = '<link rel="canonical" href="' + url + '">';
const listing = (fields: Record<string, unknown> = {}) => {
  const product = { '@type': 'Product', name: 'Desk', offers: { price: '450', priceCurrency: 'DKK' }, ...fields };
  return '<script type="application/ld+json">' + JSON.stringify(product) + '</script>';
};

test('a provider shell, generic HTML or unbound product does not identify a listing', () => {
  for (const html of ['<main><h1>Consent</h1></main>', canonical + '<main></main>', listing()]) {
    assert.throws(() => parseItem(html, '12345'), /listing/i);
  }
});

test('reject conflicting canonical, product and offer identities', () => {
  const other = url.replace('12345', '54321');
  for (const html of [
    canonical + listing({ sku: '54321' }),
    canonical.replace(url, other) + listing({ sku: 12345 }),
    listing({ url, productID: 54321 }),
    listing({ sku: '12345', offers: { url: other, price: '900' } }),
    canonical + listing({ url: 'https://example.invalid/recommerce/forsale/item/12345' }),
    canonical + listing({ sku: '12345' }) + listing({ sku: '54321' }),
  ]) assert.throws(() => parseItem(html, '12345'), /listing/i);
});

test('a matching ID, product URL or canonical identifies one structured listing', () => {
  for (const html of [canonical + listing(), listing({ sku: 12345 }), listing({ url: url + '?ref=test' }),
    listing({ productID: '12345' }), listing({ url: '/recommerce/forsale/item/12345' })]) {
    const item = parseItem(html, '12345');
    assert.deepEqual([item.title, item.id, item.priceAmount, item.url], ['Desk', '12345', 450, url]);
  }
});

test('error, partial or non-DKK data cannot become a plausible local price', () => {
  for (const fields of [
    { errors: ['unavailable'] }, { partial: true }, { name: '' },
    { offers: { price: 450, priceCurrency: 'EUR' } }, { offers: { price: ' ' } },
  ]) assert.throws(() => parseItem(canonical + listing(fields), '12345'), /listing/i);
});

test('generic page headings cannot override the verified product name', () => {
  const html = '<main><h1>Recommended items</h1></main>' + listing({ sku: '12345' });
  assert.equal(parseItem(html, '12345').title, 'Desk');
});

test('dba_get_listing reports partial content as an error without caching a false success', async t => {
  let requests = 0;
  const server = new McpServer({ name: 'test', version: '1' });
  registerReadTools(server, new Http({
    minGapMs: 0,
    fetchImpl: async () => new Response(listing({ sku: '12345' }), { status: ++requests === 1 ? 206 : 200 }),
  }));
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '1' });
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(st);
  await client.connect(ct);
  const call = () => client.callTool({ name: 'dba_get_listing', arguments: { listing: '12345' } });
  assert.ok((await call()).isError);
  const valid = await call();
  assert.ok(!valid.isError);
  assert.match(JSON.stringify(valid.content), /Desk/);
  assert.equal(requests, 2);
});
