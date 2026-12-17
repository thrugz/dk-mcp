import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerDkTools } from '../src/tools/dk.js';

async function status(env: NodeJS.ProcessEnv) {
  const server = new McpServer({ name: 'test', version: '1' });
  registerDkTools(server, new Set(['nemlig', 'holdsport', 'tradera']), env);
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '1' });
  try {
    await server.connect(st);
    await client.connect(ct);
    const tool = (await client.listTools()).tools.find(t => t.name === 'dk_status');
    const result = await client.callTool({ name: 'dk_status', arguments: {} });
    assert.ok(!result.isError);
    return { text: (result.content as { text: string }[])[0]!.text, open: tool?.annotations?.openWorldHint };
  } finally {
    await client.close();
    await server.close();
  }
}

test('status stays local by default and respects the explicit update setting', async t => {
  const requests: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    requests.push(String(input));
    return Response.json({ version: '99.0.0' });
  });
  for (const env of [{}, { DK_NO_UPDATE_CHECK: '1' }]) {
    const result = await status(env);
    assert.equal(result.open, false);
    assert.deepEqual(requests, []);
    assert.doesNotMatch(result.text, /Update available/);
  }
  const opted = await status({ DK_NO_UPDATE_CHECK: '0' });
  assert.equal(opted.open, true);
  assert.deepEqual(requests, ['https://dkmcp.dk/health']);
  assert.match(opted.text, /Update available: v99.0.0/);
});

test('status reports configured services without disclosing identifiers in the tool result', async () => {
  const result = await status({
    DK_NO_UPDATE_CHECK: '1', NEMLIG_USERNAME: 'example-user@invalid.test', NEMLIG_PASSWORD: 'synthetic-only',
    HOLDSPORT_USERNAME: 'example-team-user', HOLDSPORT_PASSWORD: 'synthetic-only',
    TRADERA_APP_ID: '9472951', TRADERA_APP_KEY: 'synthetic-only',
  });
  for (const name of ['nemlig', 'holdsport', 'tradera']) {
    assert.match(result.text, new RegExp(name + ': ENABLED .*configured'));
  }
  assert.doesNotMatch(result.text, /example-user|example-team-user|9472951|synthetic-only/);
});
