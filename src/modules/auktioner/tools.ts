/** MCP tool for searching Danish design, furniture & art auctions (Bruun Rasmussen). */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { fail, ok } from '../../core/result.js';
import { AuktionerClient } from './client.js';

export function registerAuktionerTools(server: McpServer, client: AuktionerClient = new AuktionerClient()): void {
  server.registerTool(
    'auktion_search',
    {
      title: 'Search Danish design, art & furniture auctions (Bruun Rasmussen)',
      description:
        'Search Bruun Rasmussen auction lots across Danish modern design, furniture, art, silver, watches, wine & collectibles (e.g. "Wegner", "Poul Henningsen", "Børge Mogensen", "Royal Copenhagen", "Omega"). Great alongside DBA & GulogGratis for Danish design benchmarks.',
      inputSchema: {
        query: z
          .string()
          .trim()
          .min(2)
          .max(200)
          .describe('Designer, artist, brand, or item — e.g. "Wegner", "PH lampe", "Arne Jacobsen", "Georg Jensen"'),
        limit: z.number().int().min(1).max(24).default(10),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ query, limit }) => {
      try {
        const lots = await client.search(query, limit);
        if (!lots.length) {
          return ok(`No Bruun Rasmussen auction lots matched "${query}".`);
        }
        const lines = lots.map((l) => {
          const meta = [
            l.lotNumber ? `Lot ${l.lotNumber}` : undefined,
            l.estimate ? `Vurdering: ${l.estimate}` : undefined,
            l.priceText ? `Bud/pris: ${l.priceText}` : undefined,
            l.status,
          ]
            .filter(Boolean)
            .join(' · ');
          return `- **${l.title}**\n  ${meta || 'Bruun Rasmussen'}\n  ${l.url}`;
        });
        return ok(`Bruun Rasmussen auktioner for "${query}" (${lots.length} lots):\n\n${lines.join('\n\n')}`);
      } catch (e) {
        return fail(e);
      }
    },
  );
}
