/** MCP tools for Fødevarestyrelsen's official Danish Smiley food inspection reports (FindSmiley.dk). */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { fail, ok } from '../../core/result.js';
import { FindSmileyClient, renderSmileySummary } from './client.js';

export function registerFindSmileyTools(server: McpServer, client: FindSmileyClient = new FindSmileyClient()): void {
  server.registerTool(
    'smiley_search',
    {
      title: 'Search Danish food safety Smiley reports (Fødevarestyrelsen)',
      description:
        'Search Fødevarestyrelsen’s official Smiley registry for Danish restaurants, cafés, bakeries, supermarkets, and food businesses by name, city/postcode, CVR number, or Smiley rating (1 = glad/no remarks, 2 = mellem/indskærpelse, 3 = sur/påbud or fine, 4 = meget sur).',
      inputSchema: {
        query: z.string().trim().max(200).optional().describe('Restaurant, café, bakery, or company name — e.g. "Lagkagehuset", "Gasoline Grill", "Noma"'),
        cityOrPostcode: z.string().trim().max(200).optional().describe('Optional Danish city or 4-digit postcode, e.g. "Aarhus", "2100", "Odense"'),
        cvr: z.string().trim().max(200).optional().describe('Optional 8-digit Danish CVR number'),
        smiley: z
          .number()
          .int()
          .min(1)
          .max(4)
          .optional()
          .describe('Optional filter by latest Smiley rating: 1 (glad), 2 (mellem), 3 (sur), 4 (meget sur)'),
        limit: z.number().int().min(1).max(25).default(10),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => {
      try {
        const res = await client.search(args);
        if (!res.items.length) {
          return ok('No establishments matched those filters in Fødevarestyrelsen’s Smileydata.');
        }
        const header = [
          `FindSmiley (${res.totalMatched} match, viser ${res.items.length})`,
          `Kilde: Fødevarestyrelsen (findsmiley.dk)${res.updatedHeader ? ` · Data opdateret: ${res.updatedHeader}` : ''}`,
        ].join('\n');
        return ok(`${header}\n\n${res.items.map(renderSmileySummary).join('\n\n')}`);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'smiley_lookup',
    {
      title: 'Look up Danish Smiley inspection history by ID or CVR',
      description:
        'Look up full Fødevarestyrelsen inspection history (up to the last 4 inspections) and official FindSmiley report link by FindSmiley establishment ID or 8-digit CVR number.',
      inputSchema: {
        idOrCvr: z.string().trim().min(4).max(200).describe('FindSmiley establishment ID (e.g. "786308") or 8-digit Danish CVR number'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ idOrCvr }) => {
      try {
        const res = await client.lookup(idOrCvr);
        if (!res.items.length) {
          return ok(`No FindSmiley establishment found for ID/CVR "${idOrCvr}". Try smiley_search by name or city.`);
        }
        const header = `Fødevarestyrelsen Smiley-opslag for "${idOrCvr}" (${res.items.length} fundet)\nKilde: Fødevarestyrelsen (findsmiley.dk)`;
        return ok(`${header}\n\n${res.items.map(renderSmileySummary).join('\n\n')}`);
      } catch (e) {
        return fail(e);
      }
    },
  );
}
