/** MCP tools for Danish guest harbours & marinas (Havneguide.dk). */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { fail, ok } from '../../core/result.js';
import { HavneClient } from './client.js';

export function registerHavneTools(server: McpServer, client: HavneClient = new HavneClient()): void {
  server.registerTool(
    'havne_search',
    {
      title: 'Search Danish guest harbours & marinas (Havneguide.dk)',
      description:
        'Search 390+ Danish guest harbours and marinas by name, region (Nordjylland, Midtjylland, Sydjylland og Fyn, Hovedstaden, Sjælland, Bornholm, Småøerne), minimum water depth in meters, or facility (e.g. "sauna", "bad", "el", "diesel", "slæbested", "wi-fi", "legeplads").',
      inputSchema: {
        query: z
          .string()
          .trim()
          .max(200)
          .optional()
          .describe('Harbour name, island, or town — e.g. "Ærøskøbing", "Skagen", "Christianshavn", "Samsø"'),
        region: z
          .string()
          .trim()
          .max(200)
          .optional()
          .describe('Optional Danish region: Nordjylland, Midtjylland, Sydjylland og Fyn, Hovedstaden, Sjælland, Bornholm, Småøerne'),
        facility: z
          .string()
          .trim()
          .max(200)
          .optional()
          .describe('Optional facility filter, e.g. "sauna", "bad", "el", "diesel", "slæbested", "vask"'),
        minDepthM: z.number().min(0).max(20).optional().describe('Minimum harbour depth in meters, e.g. 2.0'),
        limit: z.number().int().min(1).max(30).default(12),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => {
      try {
        const hits = await client.search(args);
        if (!hits.length) {
          return ok('No Danish guest harbours matched those criteria on Havneguide.dk.');
        }
        const lines = hits.map((h) => {
          const depth = h.depthM !== undefined ? `Dybde: ${h.depthM} m` : 'Dybde: ikke oplyst';
          const facs = h.facilities.length ? h.facilities.slice(0, 8).join(', ') : 'Se havneside';
          return [
            `- **${h.name}** (\`${h.id}\`)${h.region ? ` — ${h.region}` : ''} | ${depth}`,
            `  Faciliteter: ${facs}${h.facilities.length > 8 ? ` (+${h.facilities.length - 8})` : ''}`,
            `  ${h.url}`,
          ].join('\n');
        });
        return ok(`Danske gæstehavne via Havneguide.dk (${hits.length} vist — brug havne_info for alle faciliteter og koordinater):\n\n${lines.join('\n\n')}`);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'havne_info',
    {
      title: 'Get full details for a Danish harbour or marina',
      description: 'Get depth, coordinates, region, complete facility list, and Havneguide.dk link for a Danish guest harbour by name or ID.',
      inputSchema: {
        harbour: z
          .string()
          .trim()
          .min(2)
          .max(200)
          .describe('Harbour name or ID from havne_search, e.g. "Marstal Havn" or "2334"'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ harbour }) => {
      try {
        const h = await client.findOne(harbour);
        if (!h) return ok(`No Danish harbour matched "${harbour}". Call havne_search to browse harbours.`);
        const lines = [
          `# ${h.name}`,
          `Kategori: ${h.category}${h.region ? ` · Region: ${h.region}` : ''}`,
          `Vanddybde: ${h.depthM !== undefined ? `${h.depthM} m` : 'Ikke oplyst'}`,
          h.lat !== undefined && h.lon !== undefined ? `Koordinater: ${h.lat.toFixed(5)}, ${h.lon.toFixed(5)}` : undefined,
          h.facilities.length ? `Faciliteter (${h.facilities.length}): ${h.facilities.join(', ')}` : undefined,
          `Havneguide: ${h.url}`,
        ].filter(Boolean);
        return ok(lines.join('\n'));
      } catch (e) {
        return fail(e);
      }
    },
  );
}
