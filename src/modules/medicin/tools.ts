/** MCP tools for Danish medicine & pharmacy reference (Min.Medicin.dk / Medicinpriser.dk). */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { fail, ok } from '../../core/result.js';
import { MedicinClient } from './client.js';

export function registerMedicinTools(server: McpServer, client: MedicinClient = new MedicinClient()): void {
  server.registerTool(
    'medicin_search',
    {
      title: 'Search Danish medicines & active substances (Min.Medicin.dk)',
      description:
        'Search Danish prescription and OTC medicines by brand name or active substance on Min.Medicin.dk (e.g. "Panodil", "Ipren", "Cetirizin", "Paracetamol"). Returns official Danish preparation IDs and links.',
      inputSchema: {
        query: z
          .string()
          .trim()
          .min(2)
          .max(200)
          .describe('Medicine brand name or active ingredient, e.g. "Panodil", "Ibuprofen", "Wegovy", "Cetirizin"'),
        limit: z.number().int().min(1).max(20).default(10),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ query, limit }) => {
      try {
        const hits = await client.search(query, limit);
        if (!hits.length) return ok(`No Danish medicines matched "${query}" on Min.Medicin.dk.`);
        const lines = hits.map(
          (h) => `- **${h.title}**${h.kind ? ` (${h.kind})` : ''}${/^\d+$/.test(h.id) ? ` · ID \`${h.id}\`` : ''}\n  ${h.url}`,
        );
        return ok(
          `Min.Medicin.dk søgning for "${query}" (${hits.length} resultater — brug medicin_info for graviditet, alkohol, bloddonor & anvendelse):\n\n${lines.join('\n')}\n\nPrissammenligning & generisk substitution: https://www.medicinpriser.dk/`,
        );
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'medicin_info',
    {
      title: 'Get Danish medicine summary (uses, pregnancy, alcohol, blood donor, doping)',
      description:
        'Look up official Danish consumer medicine facts on Min.Medicin.dk by name or preparation ID: what it treats, pregnancy & breastfeeding guidance, alcohol caution, blood donor eligibility, and doping status. Informational only — not medical advice.',
      inputSchema: {
        medicine: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .describe('Medicine name or Min.Medicin.dk preparation ID, e.g. "Panodil" or "670"'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ medicine }) => {
      try {
        const d = await client.getPreparation(medicine);
        if (!d) return ok(`Could not find a Danish preparation matching "${medicine}" on Min.Medicin.dk.`);
        const lines = [
          `# ${d.title} (Min.Medicin.dk #${d.id})`,
          d.activeSubstance ? `Virksomt stof: ${d.activeSubstance}` : undefined,
          d.usesSummary ? `\nAnvendelse: ${d.usesSummary}` : undefined,
          '',
          d.pregnancy ? `- **Graviditet**: ${d.pregnancy}` : undefined,
          d.breastfeeding ? `- **Amning**: ${d.breastfeeding}` : undefined,
          d.alcohol ? `- **Alkohol**: ${d.alcohol}` : undefined,
          d.bloodDonor ? `- **Bloddonor**: ${d.bloodDonor}` : undefined,
          d.doping ? `- **Doping**: ${d.doping}` : undefined,
          '',
          `Fuldt opslag & indlægsseddel: ${d.url}`,
          `Aktuelle apotekspriser & tilskud: ${d.medicinpriserUrl}`,
          'Bemærk: Kun til generel information — kontakt egen læge eller apotek ved tvivl.',
        ].filter((x): x is string => x !== undefined);
        return ok(lines.join('\n'));
      } catch (e) {
        return fail(e);
      }
    },
  );
}
