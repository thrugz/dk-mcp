/** MCP tools for Danish electricity grid tariffs (Nettariffer) & district heating prices (Fjernvarmepriser). */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { fail, ok } from '../../core/result.js';
import { EnergiClient } from './client.js';

function fmtKr(n: number): string {
  return `${n.toFixed(2).replace('.', ',')} kr./kWh`;
}

export function registerEnergiTools(server: McpServer, client: EnergiClient = new EnergiClient()): void {
  server.registerTool(
    'nettarif_lookup',
    {
      title: 'Look up Danish electricity grid tariffs (Nettarif C via Energinet)',
      description:
        'Fetch official 24-hour residential electricity grid tariffs (Nettarif C — Lavlast / Højlast / Spidslast 17–21) from Energinet DatahubPricelist for Danish DSOs (Radius, N1, Cerius, TREFOR, KONSTANT, Vores Elnet, Dinel, Nord Energi, etc.). Combine with elpriser_today for true all-in DKK/kWh.',
      inputSchema: {
        dsoOrCity: z
          .string()
          .trim()
          .min(2)
          .max(200)
          .default('Radius')
          .describe('Danish netselskab or city/region — e.g. "Radius", "København", "N1", "Cerius", "TREFOR", "Aarhus", "Fyn", "Bornholm"'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ dsoOrCity }) => {
      try {
        const s = await client.lookupNettarif(dsoOrCity);
        if (!s) {
          return ok(
            `No active DatahubPricelist grid tariff found for "${dsoOrCity}". Try one of: Radius, N1, Cerius, TREFOR, KONSTANT, Vores Elnet, Dinel, Nord Energi.`,
          );
        }
        const rows = s.hourlyInclVat.map(
          (incl, i) =>
            `- ${String(i).padStart(2, '0')}:00–${String((i + 1) % 24).padStart(2, '0')}:00: ${fmtKr(incl)} inkl. moms (${fmtKr(s.hourlyExclVat[i]!)} ekskl. moms)`,
        );
        return ok(
          [
            `# Nettarif — ${s.chargeOwner} (${s.note}, kode \`${s.chargeTypeCode}\`)`,
            `Gyldig fra: ${s.validFrom}${s.validTo ? ` til ${s.validTo}` : ''} · Kilde: Energinet DatahubPricelist`,
            `Lavlast: ${fmtKr(s.lowDkkInclVat)} | Højlast: ${fmtKr(s.highDkkInclVat)} | Spidslast: ${fmtKr(s.peakDkkInclVat)} (inkl. 25% moms)`,
            'Tip: Læg spotpris (`elpriser_today`) + systemtarif/elafgift oveni for total elpris.',
            '',
            ...rows,
          ].join('\n'),
        );
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'fjernvarme_priser',
    {
      title: 'Compare Danish district heating prices (Forsyningstilsynet)',
      description:
        'Search and compare official Forsyningstilsynet district heating (fjernvarme) prices across ~380 Danish utilities — kr./MWh incl. VAT, annual standard apartment cost (75 m²), annual single-family house cost (130 m²), and 1-year / 3-year price changes. Great for Boligtjek.',
      inputSchema: {
        query: z
          .string()
          .trim()
          .max(200)
          .optional()
          .describe('Utility name or town — e.g. "HOFOR", "Aarhus", "Odense", "Albertslund", "Frederiksberg"'),
        postcode: z.string().trim().max(200).optional().describe('Optional 4-digit Danish postcode, e.g. "2620"'),
        sort: z
          .enum(['match', 'cheapest', 'most_expensive'])
          .default('match')
          .describe('Sort order: match, cheapest (lowest annual house cost), or most_expensive'),
        limit: z.number().int().min(1).max(25).default(10),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => {
      try {
        const res = await client.searchFjernvarme(args);
        if (!res.items.length) {
          return ok('No Danish district heating utilities matched that query in Forsyningstilsynet’s dataset.');
        }
        const medianStr = res.medianHouseDkk ? `${res.medianHouseDkk.toLocaleString('da-DK')} kr./år` : '—';
        const lines = res.items.map((u) => {
          const house = u.annualHouseDkk ? `${u.annualHouseDkk.toLocaleString('da-DK')} kr./år` : '—';
          const apt = u.annualApartmentDkk ? `${u.annualApartmentDkk.toLocaleString('da-DK')} kr./år` : '—';
          const mwh = u.mwhPriceInclVat ? `${u.mwhPriceInclVat.toLocaleString('da-DK')} kr./MWh` : '—';
          const chg = u.change1yPct ? ` · Ændring 1 år: ${u.change1yPct}` : '';
          return [
            `- **${u.name}** (${u.postcode})`,
            `  Enfamilieshus (130 m²): **${house}** | Lejlighed (75 m²): ${apt} | ${mwh} inkl. moms${chg}`,
          ].join('\n');
        });
        return ok(
          `Danske fjernvarmepriser (${res.items.length} vist af ${res.totalUtilities} værker · DK-median enfamilieshus: ${medianStr})\nKilde: Forsyningstilsynet (${res.sourceUrl})\n\n${lines.join('\n\n')}`,
        );
      } catch (e) {
        return fail(e);
      }
    },
  );
}
