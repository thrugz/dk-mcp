/** MCP tools for Domsdatabasen (official published Danish court rulings). */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { fail, ok } from '../../core/result.js';
import { DOMME_CASE_ID_RE, DommeClient } from './client.js';

export function registerDommeTools(server: McpServer, client: DommeClient = new DommeClient()): void {
  server.registerTool(
    'domme_search',
    {
      title: 'Search Danish court judgments (Domsdatabasen)',
      description:
        'Search official published judgments from Danish courts (Højesteret, Østre/Vestre Landsret, Sø- og Handelsretten & byretterne) via Domstolsstyrelsen’s Domsdatabasen. Ideal alongside Retsinformation (love_search/love_read) to see real Danish case precedent.',
      inputSchema: {
        query: z
          .string()
          .trim()
          .min(2)
          .max(200)
          .describe('Danish legal topic, statute, or keywords — e.g. "lejeloven depositum", "skimmelsvamp", "funktionærloven opsigelse"'),
        limit: z.number().int().min(1).max(20).default(8),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ query, limit }) => {
      try {
        const res = await client.search(query, limit);
        if (!res.cases.length) {
          return ok(`No published Danish court rulings matched "${query}" in Domsdatabasen.`);
        }
        const lines = res.cases.map((c) => {
          const meta = [c.court, c.instance, c.profession, c.verdictDate].filter(Boolean).join(' · ');
          const subs = c.subjects.length ? `Emner: ${c.subjects.join(', ')}` : undefined;
          return [
            `- **Sag #${c.id}**${c.caseNumber ? ` (${c.caseNumber})` : ''}${c.ecli ? ` · ${c.ecli}` : ''}`,
            meta ? `  ${meta}` : undefined,
            subs ? `  ${subs}` : undefined,
            `  Resumé: ${c.headline}`,
            `  ${c.url}`,
          ]
            .filter(Boolean)
            .join('\n');
        });
        return ok(
          `Domsdatabasen (${res.totalCount} afgørelser fundet for "${query}", viser ${res.cases.length} — brug domme_get for fulde sagsdetaljer):\nKilde: Danmarks Domstole / Domstolsstyrelsen\n\n${lines.join('\n\n')}`,
        );
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'domme_get',
    {
      title: 'Get Danish court case details from Domsdatabasen',
      description:
        'Fetch full metadata, appeal status (Endelig / Appelleret), court, subjects, headline summary, and document list for a specific Domsdatabasen case ID.',
      inputSchema: {
        caseId: z
          .string()
          .trim()
          .min(1)
          .max(64)
          .regex(DOMME_CASE_ID_RE, 'Expected a valid Domsdatabasen case ID (letters, digits, hyphens, or underscores)')
          .describe('Case ID returned by domme_search, e.g. "2553"'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ caseId }) => {
      try {
        const c = await client.getCase(caseId);
        if (!c) return ok(`No case found with ID "${caseId}" in Domsdatabasen.`);
        const lines = [
          `# Domsdatabasen — Sag #${c.id}${c.caseNumber ? ` (${c.caseNumber})` : ''}`,
          [c.court, c.instance, c.profession, c.caseType].filter(Boolean).join(' · ') || undefined,
          c.verdictStatus ? `Status: ${c.verdictStatus}` : undefined,
          c.verdictDate ? `Afgørelsesdato: ${c.verdictDate}` : undefined,
          c.ecli ? `ECLI: ${c.ecli}` : undefined,
          c.subjects.length ? `Emner: ${c.subjects.join(', ')}` : undefined,
          '',
          `Resumé: ${c.headline}`,
          c.documents.length
            ? `\nDokumenter:\n${c.documents.map((d) => `- ${d.title ?? d.type ?? 'Dokument'} (ID ${d.id}${d.ecli ? `, ${d.ecli}` : ''}${d.verdictDate ? `, ${d.verdictDate}` : ''})`).join('\n')}`
            : undefined,
          `\nOfficiel sagsside: ${c.url}`,
        ].filter((x): x is string => x !== undefined);
        return ok(lines.join('\n'));
      } catch (e) {
        return fail(e);
      }
    },
  );
}
