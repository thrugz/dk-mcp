/** MCP tool for live Danish bridge traffic status (Storebælt & Øresundsbron) and island ferries. */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { fail, ok } from '../../core/result.js';
import { BroerClient } from './client.js';

export function registerBroerTools(server: McpServer, client: BroerClient = new BroerClient()): void {
  server.registerTool(
    'broer_status',
    {
      title: 'Live Danish bridge status (Storebælt & Øresundsbron) & island ferries',
      description:
        'Check live open/closed/wind-warning status for Storebæltsbroen and Øresundsbron, plus major Danish island ferry operators (Molslinjen, Bornholmslinjen, Samsø, Ærø, Fanø, Læsø, Als, Langeland, Øresundslinjen).',
      inputSchema: {
        ferryQuery: z
          .string()
          .trim()
          .max(200)
          .optional()
          .describe('Optional island or ferry filter, e.g. "Bornholm", "Samsø", "Ærø", "Molslinjen", "Fanø"'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ ferryQuery }) => {
      try {
        const bridges = await client.getBridgeStatus();
        const ferries = client.filterFerries(ferryQuery);
        const lines: string[] = ['Danske broer — live trafikstatus:', ''];
        for (const b of bridges) {
          lines.push(`- **${b.name}**: ${b.status}`);
          if (b.details) lines.push(`  Bemærk: ${b.details}`);
          lines.push(`  ${b.url}`);
        }
        if (ferries.length) {
          lines.push('', ferryQuery ? `Færgeruter der matcher "${ferryQuery}":` : 'Vigtigste danske færgeruter (Ø-færger):');
          for (const f of ferries) {
            lines.push(`- **${f.route}** — ${f.operator} (${f.region}) · ${f.url}`);
          }
        }
        return ok(lines.join('\n'));
      } catch (e) {
        return fail(e);
      }
    },
  );
}
