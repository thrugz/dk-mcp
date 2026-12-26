/** MCP tool for searching active Danish public sector tenders (TED / Udbud.dk). */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { fail, ok } from '../../core/result.js';
import { UdbudClient } from './client.js';

export function registerUdbudTools(server: McpServer, client: UdbudClient = new UdbudClient()): void {
  server.registerTool(
    'udbud_search',
    {
      title: 'Search Danish public sector tenders (Offentlige Udbud / TED)',
      description:
        'Search active and recent Danish public procurement tenders from Danish municipalities, regions, state agencies, and utilities via the official EU TED API (`buyer-country=DNK`), with direct links to TED & udbud.dk.',
      inputSchema: {
        query: z
          .string()
          .trim()
          .max(200)
          .optional()
          .describe('Keyword or sector — e.g. "software", "AI", "konsulent", "byggeri", "rengøring", "cybersikkerhed"'),
        buyer: z
          .string()
          .trim()
          .max(200)
          .optional()
          .describe('Optional Danish contracting authority, e.g. "Københavns Kommune", "Region Hovedstaden", "SKI"'),
        activeOnly: z.boolean().default(true).describe('Only return active/open tenders (default true)'),
        limit: z.number().int().min(1).max(25).default(10),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => {
      try {
        const res = await client.search(args);
        if (!res.items.length) {
          return ok('No Danish public tenders matched those filters right now. Try broadening the query or setting activeOnly=false.');
        }
        const lines = res.items.map((t) => {
          const meta = [
            `Ordregiver: ${t.buyer}`,
            t.city ? `Sted: ${t.city}` : undefined,
            t.publicationDate ? `Offentliggjort: ${t.publicationDate}` : undefined,
            t.deadline ? `Frist: **${t.deadline}**` : undefined,
          ]
            .filter(Boolean)
            .join(' · ');
          return [
            `- **${t.title}** (\`${t.publicationNumber}\`)`,
            `  ${meta}`,
            t.cpvCodes.length ? `  CPV: ${t.cpvCodes.join(', ')}` : undefined,
            `  TED: ${t.tedUrl} · Udbud.dk: ${t.udbudUrl}`,
          ]
            .filter(Boolean)
            .join('\n');
        });
        return ok(
          `Danske offentlige udbud (${res.total.toLocaleString('da-DK')} fundet, viser ${res.items.length})\nKilde: EU TED (buyer-country=DNK) · Se også https://udbud.dk/\n\n${lines.join('\n\n')}`,
        );
      } catch (e) {
        return fail(e);
      }
    },
  );
}
