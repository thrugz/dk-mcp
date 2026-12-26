/** MCP tools for GulogGratis.dk (Danish classifieds, public read-only). */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { formatDkk } from '../../core/format.js';
import { fail, ok } from '../../core/result.js';
import { GulogGratisClient } from './client.js';

export function registerGulogGratisTools(server: McpServer, client: GulogGratisClient = new GulogGratisClient()): void {
  server.registerTool(
    'gg_search',
    {
      title: 'Search GulogGratis.dk',
      description:
        'Search second-hand listings on GulogGratis.dk (Denmark). Great to combine with dba_search / dba_price_check to compare across Danish marketplaces.',
      inputSchema: {
        query: z.string().trim().min(1).max(200).describe('Danish search text, e.g. "ladcykel", "sofa", "iphone 15"'),
        minPrice: z.number().int().nonnegative().optional().describe('Minimum price in DKK'),
        maxPrice: z.number().int().nonnegative().optional().describe('Maximum price in DKK'),
        limit: z.number().int().min(1).max(50).default(15),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ query, minPrice, maxPrice, limit }) => {
      try {
        const items = await client.search(query, { minPrice, maxPrice, limit });
        if (!items.length) return ok(`No GulogGratis.dk listings matched "${query}".`);
        return ok(
          [
            `GulogGratis.dk results for "${query}" (${items.length}):`,
            ...items.map(
              (i) =>
                `- ${i.name} | ${i.price !== undefined ? formatDkk(i.price, 0) : '?'}${i.condition ? ` | ${i.condition}` : ''}\n  ${i.url}`,
            ),
          ].join('\n'),
        );
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'gg_get_listing',
    {
      title: 'Get a GulogGratis.dk listing',
      description: 'Read full details (title, price, condition, location, description) of a GulogGratis.dk listing URL.',
      inputSchema: {
        url: z.string().trim().url().max(500).describe('Full https://www.guloggratis.dk/annonce/... URL from gg_search'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ url }) => {
      try {
        const d = await client.getListing(url);
        return ok(
          [
            `# ${d.name}`,
            `Price: ${d.price !== undefined ? formatDkk(d.price, 0) : '?'}${d.condition ? ` | Condition: ${d.condition}` : ''}${d.location ? ` | Location: ${d.location}` : ''}`,
            `URL: ${d.url}`,
            d.description ? `\n${d.description}` : undefined,
          ]
            .filter(Boolean)
            .join('\n'),
        );
      } catch (e) {
        return fail(e);
      }
    },
  );
}
