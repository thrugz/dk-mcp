/** MCP tools for Statstidende (official Danish legal gazette: bankruptcies, auctions, probate proklama). */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { fail, ok } from '../../core/result.js';
import { StatstidendeClient } from './client.js';

export function registerStatstidendeTools(server: McpServer, client: StatstidendeClient = new StatstidendeClient()): void {
  server.registerTool(
    'statstidende_latest',
    {
      title: 'Latest official Statstidende gazette edition (konkurser, tvangsauktioner, proklama)',
      description:
        'Get the latest official Danish Statstidende publication from Civilstyrelsen (edition number, date, total legal notices, breakdown by official section such as Konkursboer, Tvangsauktioner, Proklama, Aktie- og anpartsselskaber, and top notice types with direct search links).',
      inputSchema: {
        queryHint: z
          .string()
          .trim()
          .max(200)
          .optional()
          .describe('Optional company name, CVR, or topic to generate a direct Statstidende search link alongside today’s edition'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ queryHint }) => {
      try {
        const ed = await client.getLatestEdition();
        const lines: string[] = [
          `# Statstidende — Udgave nr. ${ed.number} (${ed.date})`,
          `I alt ${ed.totalNotices} officielle kundgørelser i seneste udgave (Kilde: Civilstyrelsen / statstidende.dk)`,
          '',
          'Fordeling på rubrikker:',
          ...ed.sections.map((s) => `- **${s.sectionName}**: ${s.count} meddelelser · ${s.searchUrl}`),
        ];
        if (ed.topMessageTypes.length) {
          lines.push('', 'Hyppigste meddelelsestyper i udgaven:');
          for (const t of ed.topMessageTypes) {
            lines.push(`- ${t.name}: ${t.count}${t.sectionName ? ` (${t.sectionName})` : ''}`);
          }
        }
        if (queryHint?.trim()) {
          lines.push(
            '',
            `Direkte søgning på Statstidende for "${queryHint.trim()}":`,
            `https://www.statstidende.dk/messages?q=${encodeURIComponent(queryHint.trim())}`,
          );
        }
        return ok(lines.join('\n'));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'statstidende_sections',
    {
      title: 'Browse official Statstidende sections & legal notice types',
      description:
        'List or filter official Statstidende rubrikker (sections) and legal notice types (e.g. "konkurs", "tvangsauktion", "proklama", "fusion", "gældssanering").',
      inputSchema: {
        filter: z
          .string()
          .trim()
          .max(200)
          .optional()
          .describe('Optional Danish keyword filter, e.g. "konkurs", "tvangsauktion", "proklama"'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ filter }) => {
      try {
        const sections = await client.getSections();
        const q = filter?.trim().toLowerCase() ?? '';
        const filtered = q
          ? sections
              .map((s) => ({
                ...s,
                messageTypes: s.name.toLowerCase().includes(q)
                  ? s.messageTypes
                  : s.messageTypes.filter((m) => m.name.toLowerCase().includes(q)),
              }))
              .filter((s) => s.name.toLowerCase().includes(q) || s.messageTypes.length > 0)
          : sections;

        if (!filtered.length) {
          return ok(`No Statstidende sections or notice types matched "${filter}".`);
        }

        const lines = filtered.map((s) => {
          const sample = s.messageTypes.slice(0, 5).map((m) => m.name).join(', ');
          const extra = s.messageTypes.length > 5 ? ` (+${s.messageTypes.length - 5} flere)` : '';
          return `- **${s.name}** (sektion \`${s.id}\`, ${s.messageTypes.length} typer): ${sample}${extra}\n  https://www.statstidende.dk/messages?s=${s.id}`;
        });
        return ok(`Statstidende officielle rubrikker (${filtered.length}):\n\n${lines.join('\n\n')}`);
      } catch (e) {
        return fail(e);
      }
    },
  );
}
