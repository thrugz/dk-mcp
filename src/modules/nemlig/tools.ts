/** MCP tools for nemlig.com (Danish online groceries). Checkout always stays with the user. */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { formatDkk } from '../../core/format.js';
import { fail, ok } from '../../core/result.js';
import { NemligClient } from './client.js';

export function registerNemligTools(
  server: McpServer,
  opts: { writeEnabled: boolean; allowLocalLogin?: boolean; clientFactory?: () => NemligClient },
): void {
  let cached: NemligClient | undefined;
  const getClient = () => {
    if (opts.allowLocalLogin === false) throw new Error('Local Nemlig login is disabled.');
    if (!cached?.connected) throw new Error('No active Nemlig session. Ask before connecting with nemlig_login.');
    return cached;
  };

  // Even the first login can affect a shared basket. A read must never initiate it.
  if (opts.allowLocalLogin !== false) {
    let connecting = false;
    let previewUntil = 0;
    server.registerTool(
      'nemlig_login',
      {
        title: 'Connect to Nemlig.com',
        description: 'Preview first. Login may merge baskets. Only confirm after explicit user approval.',
        inputSchema: { confirm: z.boolean().optional() },
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
      },
      async ({ confirm }) => {
        if (cached?.connected) return ok('Already connected to Nemlig.');
        if (connecting) return fail('A Nemlig login is already in progress.');
        if (!confirm) {
          previewUntil = Date.now() + 300_000;
          return ok('PREVIEW: Signing in may merge your Nemlig basket. Ask the user before calling with confirm=true.');
        }
        if (Date.now() >= previewUntil) return fail('Preview nemlig_login first, then ask for approval.');
        previewUntil = 0;
        connecting = true;
        try {
          const client = opts.clientFactory ? opts.clientFactory() : NemligClient.fromEnv();
          await client.connect();
          cached = client;
          return ok('Connected to Nemlig. Check the basket before editing it.');
        } catch (e) {
          return fail(e);
        } finally {
          connecting = false;
        }
      },
    );
  }

  server.registerTool(
    'nemlig_search',
    {
      title: 'Search Nemlig.com products',
      description: 'Search groceries on nemlig.com (uses your delivery zone and timeslot). Returns product id, name, price, unit price, and organic label.',
      inputSchema: {
        query: z.string().min(1).describe('Danish product query, e.g. "mælk", "rugbrød", "æbler"'),
        limit: z.number().int().min(1).max(30).default(10),
        organicOnly: z.boolean().optional().describe('Only show organic (økologisk) items'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ query, limit, organicOnly }) => {
      try {
        const fetchLimit = organicOnly ? Math.min(60, limit * 3) : limit;
        let hits = await getClient().search(query, fetchLimit);
        if (organicOnly) hits = hits.filter((p) => p.organic).slice(0, limit);
        if (!hits.length) return ok(`No Nemlig products found for "${query}"${organicOnly ? ' (organic only)' : ''}.`);
        const lines = hits.map(
          (p) =>
            `- [${p.id}] ${p.name} | ${formatDkk(p.price)}${p.unitPrice ? ` (${p.unitPrice})` : ''}${p.organic ? ' [Øko]' : ''}`,
        );
        return ok([`Nemlig results for "${query}" (${hits.length}):`, ...lines].join('\n'));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'nemlig_basket',
    {
      title: 'View Nemlig.com basket',
      description: 'Show all items currently in your nemlig.com basket and the total price.',
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async () => {
      try {
        const b = await getClient().basket();
        if (!b.lines.length) return ok('Your Nemlig basket is empty.');
        const lines = b.lines.map(
          (l) => `- [${l.productId}] ${l.quantity}x ${l.name}${l.totalPrice !== undefined ? ` (${formatDkk(l.totalPrice)})` : ''}`,
        );
        return ok(
          [
            `Nemlig basket (${b.lines.length} lines${b.total !== undefined ? `, total ${formatDkk(b.total)}` : ''}):`,
            ...lines,
            '',
            'Checkout stays with you on https://www.nemlig.com.',
          ].join('\n'),
        );
      } catch (e) {
        return fail(e);
      }
    },
  );

  if (!opts.writeEnabled) return;

  server.registerTool(
    'nemlig_add',
    {
      title: 'Add product to Nemlig basket',
      description: 'Add a product to your nemlig.com basket (increments existing quantity). Never places an order.',
      inputSchema: {
        productId: z.number().int().positive().describe('Product id from nemlig_search'),
        quantity: z.number().int().min(1).max(50).default(1),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async ({ productId, quantity }) => {
      try {
        const nextQty = await getClient().add(productId, quantity);
        return ok(`Added ${quantity}x product ${productId} to your Nemlig basket (quantity is now ${nextQty}).`);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'nemlig_set_quantity',
    {
      title: 'Set product quantity in Nemlig basket',
      description: 'Set the exact quantity of a product in your nemlig.com basket (0 removes it).',
      inputSchema: {
        productId: z.number().int().positive(),
        quantity: z.number().int().min(0).max(50),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    },
    async ({ productId, quantity }) => {
      try {
        await getClient().setQuantity(productId, quantity);
        return ok(quantity === 0 ? `Removed product ${productId} from your Nemlig basket.` : `Set product ${productId} quantity to ${quantity}.`);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'nemlig_clear',
    {
      title: 'Empty Nemlig basket',
      description: 'Remove all items from your nemlig.com basket. Previews first; pass confirm=true only after the user says yes.',
      inputSchema: { confirm: z.boolean().optional() },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    },
    async ({ confirm }) => {
      try {
        const b = await getClient().basket();
        const removableCount = b.lines.filter((l) => l.productId > 0).length;
        if (!removableCount) return ok('Your Nemlig basket is already empty.');
        if (!confirm) {
          return ok(`PREVIEW: This will remove all ${removableCount} items from your Nemlig basket. Pass confirm=true after the user confirms.`);
        }
        const removed = await getClient().clear(b);
        return ok(`Cleared ${removed} items from your Nemlig basket.`);
      } catch (e) {
        return fail(e);
      }
    },
  );
}
