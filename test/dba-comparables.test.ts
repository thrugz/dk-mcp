import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Http } from '../src/modules/dba/http.js';
import { filterComparable } from '../src/modules/dba/price.js';
import { registerReadTools } from '../src/modules/dba/tools/read.js';

test('numeric model and size terms match whole numbers, including unit suffixes', () => {
  const titles = ['Watch Series 5 44mm', 'Watch Series 50 44mm', 'Watch Series 5 144mm', 'Watch Series 5 440mm'];
  const result = filterComparable(titles.map((title) => ({ title })), { mustContain: ['series 5', '44'] });
  assert.deepEqual(result.kept, [{ title: titles[0] }]);
});

test('a repeated ad between pages cannot shift the median or appear twice', async (t) => {
  const http = new Http({ minGapMs: 0, fetchImpl: async (url) => {
    const second = new URL(String(url)).searchParams.get('page') === '2';
    const docs = (second ? [1, 3] : [1, 2]).map((id) => ({
      id: String(id), heading: 'Test', price: { amount: id * 100 },
    }));
    return Response.json({ docs, metadata: { paging: { last: 2 }, result_size: { match_count: 3 } } });
  } });
  const server = new McpServer({ name: 'test', version: '1' });
  registerReadTools(server, http);
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '1' });
  await server.connect(st);
  await client.connect(ct);
  t.after(async () => { await client.close(); await server.close(); });
  const res = await client.callTool({ name: 'dba_price_check', arguments: { query: 'Test', pages: 2 } });
  const text = (res.content as { text: string }[])[0]!.text;
  assert.match(text, /sampled 3, compared 3/);
  assert.match(text, /median 200 kr/);
  assert.equal((text.match(/\[2\] Test/g) ?? []).length, 1);
});
