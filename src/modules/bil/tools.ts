/** MCP tools for Danish Motorregister / Nummerplade lookup (zero-PII). */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { fail, ok } from '../../core/result.js';
import { BilClient } from './client.js';

export function registerBilTools(server: McpServer, client: BilClient = new BilClient()): void {
  server.registerTool(
    'bil_lookup',
    {
      title: 'Danish license plate & Motorregister lookup',
      description:
        'Look up any Danish vehicle by license plate (nummerplade, e.g. "AB12345") in Motorregisteret (DMR): make/model/year, fuel & km/L, trailer weight (med/uden bremser), full periodic inspection (syn) & odometer history, active insurance, and debt/lien check (restgæld).',
      inputSchema: {
        plate: z.string().trim().min(2).max(12).describe('Danish registration plate, e.g. "AB12345" or "AB 12 345"'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ plate }) => {
      try {
        const data = await client.lookup(plate);
        const b = data.basic!;
        const title = [b.maerkeTypeNavn, b.modelTypeNavn, b.variantTypeNavn, b.modelAar ? `(${b.modelAar})` : undefined]
          .filter(Boolean)
          .join(' ');
        const lines: string[] = [
          `# ${b.regNr} — ${title}`,
          [
            b.status ? `Status: ${b.status}` : undefined,
            b.foersteRegistreringDatoFormateret ? `1. reg.: ${b.foersteRegistreringDatoFormateret}` : undefined,
            b.koeretoejArtNavn ? `Art: ${b.koeretoejArtNavn}` : undefined,
            b.farveTypeNavn ? `Farve: ${b.farveTypeNavn}` : undefined,
            b.karrosseriTypeNavn,
          ]
            .filter(Boolean)
            .join(' | '),
          b.stelNr ? `Stelnummer (VIN): ${b.stelNr}` : undefined,
          b.bilLeaset
            ? `Leasing: JA (${b.leasingGyldigFra ?? '?'} → ${b.leasingGyldigTil ?? '?'})`
            : 'Leasing: Nej',
          [
            b.drivkraftTypeNavn ? `Drivkraft: ${b.drivkraftTypeNavn}` : undefined,
            b.motorHestekraefter ? `${b.motorHestekraefter} HK` : undefined,
            b.motorKmPerLiter ? `${b.motorKmPerLiter} km/l` : undefined,
            b.miljoeOplysningCO2Udslip !== undefined && b.miljoeOplysningCO2Udslip !== null
              ? `${b.miljoeOplysningCO2Udslip} g CO2/km`
              : undefined,
            b.normTypeNavn,
          ]
            .filter(Boolean)
            .join(' | '),
          [
            b.koereklarVaegtMinimum ? `Køreklar vægt: ${b.koereklarVaegtMinimum} kg` : undefined,
            b.totalVaegt ? `Totalvægt: ${b.totalVaegt} kg` : undefined,
            b.tilkoblingsmulighed
              ? `Træk: Ja (m/bremser ${b.tilkoblingsvaegtMedBremser ?? '?'} kg, u/bremser ${b.tilkoblingsvaegtUdenBremser ?? '?'} kg)`
              : b.tilkoblingsmulighed === false
                ? 'Træk: Nej'
                : undefined,
          ]
            .filter(Boolean)
            .join(' | '),
        ].filter((x): x is string => Boolean(x));

        const ins = data.extended?.insurance;
        if (ins?.selskab) {
          lines.push(`Forsikring: ${ins.selskab} (${ins.status ?? '?'}, oprettet ${ins.oprettet ?? '?'})`);
        }

        const debt = data.debtData?.laaneDokumenter;
        if (Array.isArray(debt)) {
          lines.push(
            debt.length
              ? `Tinglyst gæld/pant: JA (${debt.length} dokument${debt.length === 1 ? '' : 'er'})`
              : 'Tinglyst gæld/pant: Ingen registreret',
          );
        }

        const reports = Array.isArray(data.inspectionData?.rapporter) ? data.inspectionData.rapporter : [];
        if (reports.length) {
          lines.push('', `Synsrapporter (${reports.length} seneste vist op til 8):`);
          for (const r of reports.slice(0, 8)) {
            if (!r || typeof r !== 'object') continue;
            const km = typeof r.kmstand === 'number' ? `${r.kmstand.toLocaleString('da-DK')} km` : '? km';
            const faults = Array.isArray(r.fejl) && r.fejl.length ? ` · ${r.fejl.length} fejl` : '';
            lines.push(`- ${r.synsdato ?? '?'}: ${r.synsresultat ?? '?'} (${r.synstype ?? 'Syn'}) | ${km}${faults}${r.firma ? ` — ${r.firma}` : ''}`);
          }
        }

        return ok(lines.join('\n'));
      } catch (e) {
        return fail(e);
      }
    },
  );
}
