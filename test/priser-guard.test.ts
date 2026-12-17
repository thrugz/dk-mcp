import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { PriserClient } from '../src/modules/priser/client.js';
import { registerPriserTools } from '../src/modules/priser/tools.js';

const product = { id: 11, name: 'Demo 128 GB', prices: { nodes: [] } };
for (const [label, body] of Object.entries({
  'partial GraphQL result': { data: { product }, errors: [{ message: 'private-value' }] },
  'different variant': { data: { product: { ...product, id: 12 } } },
  'missing ID': { data: { product: { ...product, id: undefined } } },
  'missing price rows': { data: { product: { ...product, prices: {} } } },
})) {
  test('do not return or cache a ' + label, async () => {
    let n = 0;
    const c = new PriserClient(async () => Response.json(++n === 1 ? body : { data: { product } }));
    await assert.rejects(c.getPrisjagtOffers(11), e => !String(e).includes('private-value'));
    assert.deepEqual((await c.getPrisjagtOffers(11)).offers, []);
    assert.equal(n, 2);
  });
}

test('the header cannot advertise the price of an excluded or unavailable shop', async t => {
  const prices = { nodes: [
    { store: { name: 'A' }, stock: { status: 'out_of_stock' }, price: { exclShipping: 100, inclShipping: 120 } },
    { store: { name: 'B' }, stock: { status: 'in_stock' }, price: { exclShipping: 200, inclShipping: null } },
  ] };
  const client = new PriserClient(async () => Response.json({ data: {
    product: { ...product, prices, priceSummary: { regular: 100 } },
  } }));
  const server = new McpServer({ name: 'test', version: '1' });
  registerPriserTools(server, client);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const c = new Client({ name: 'test', version: '1' });
  await server.connect(b);
  await c.connect(a);
  t.after(async () => { await c.close(); await server.close(); });
  const res = await c.callTool({ name: 'priser_offers', arguments: { productId: 11, inStockOnly: true } });
  const text = (res.content as { text: string }[])[0]!.text;
  assert.ok(!res.isError);
  assert.match(text, /200,00 kr/);
  assert.doesNotMatch(text, /100,00 kr|Laveste pris/);
  assert.match(text, /fragt ukendt/i);
});
