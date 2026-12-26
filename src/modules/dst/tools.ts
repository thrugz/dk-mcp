/** MCP tools for Danmarks Statistik (StatBank API, zero-PII). */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { fail, ok } from '../../core/result.js';
import { DstClient } from './client.js';

export function registerDstTools(server: McpServer, client: DstClient = new DstClient()): void {
  server.registerTool(
    'dst_search_tables',
    {
      title: 'Search Danmarks Statistik tables',
      description:
        'Search official Statistics Denmark (StatBank) datasets in Danish or English with automatic synonym expansion — e.g. "inflation", "boligpriser", "ejerlejlighed pris", "befolkning", "løn", "arbejdsløshed", "house prices".',
      inputSchema: {
        query: z.string().trim().min(2).max(200).describe('Danish or English topic or table id, e.g. "boligpriser", "inflation", "befolkning", "EJ5"'),
        limit: z.number().int().min(1).max(25).default(10),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ query, limit }) => {
      try {
        const hits = await client.searchTables(query, limit);
        if (!hits.length) return ok(`No StatBank tables matched "${query}".`);
        return ok(
          [
            `Danmarks Statistik tables matching "${query}" (${hits.length}):`,
            ...hits.map(
              (t) =>
                `- [${t.id}] ${t.text} (${t.firstPeriod ?? '?'}–${t.latestPeriod ?? '?'}${t.unit ? `, unit: ${t.unit}` : ''})`,
            ),
          ].join('\n'),
        );
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'dst_table_info',
    {
      title: 'Inspect a Danmarks Statistik table',
      description: 'Get metadata, description, and available dimensions/variables for a StatBank table ID (e.g. FOLK1A, PRIS111, EJ5).',
      inputSchema: {
        tableId: z.string().trim().min(2).max(200).describe('StatBank table ID from dst_search_tables, e.g. "FOLK1A"'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ tableId }) => {
      try {
        const info = await client.tableInfo(tableId);
        const vars = (info.variables ?? []).map((v) => {
          const vals = v.values ?? [];
          if (vals.length <= 8) {
            return `- ${v.id} (${v.text}): ${vals.map((x) => `${x.id}=${x.text}`).join(', ')}`;
          }
          const head = vals.slice(0, 4).map((x) => `${x.id}=${x.text}`).join(', ');
          const tail = vals.slice(-3).map((x) => `${x.id}=${x.text}`).join(', ');
          return `- ${v.id} (${v.text}): ${head} … ${tail} (${vals.length} total)`;
        });
        return ok(
          [
            `# [${info.id}] ${info.text}`,
            info.description ? info.description : undefined,
            info.unit ? `Unit: ${info.unit}` : undefined,
            info.updated ? `Updated: ${info.updated}` : undefined,
            '',
            'Variables:',
            ...vars,
            '',
            `Open on Statistikbanken: https://www.statistikbanken.dk/${info.id}`,
          ]
            .filter((x) => x !== undefined)
            .join('\n'),
        );
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'dst_query_data',
    {
      title: 'Query Danmarks Statistik data',
      description:
        'Fetch live official numbers from a Statistics Denmark (StatBank) table via POST /v1/data. Call dst_table_info first to see exact variable codes and value IDs (e.g. tableId="FOLK1A", variables=[{code:"OMRÅDE", values:["000"]}, {code:"Tid", values:["2025K4","2026K4"]}]). Supports "*" or "(-3)" (last 3 periods).',
      inputSchema: {
        tableId: z.string().trim().min(2).max(200).describe('StatBank table ID, e.g. "FOLK1A", "PRIS111"'),
        variables: z
          .array(
            z.object({
              code: z.string().trim().min(1).max(200).describe('Variable code from dst_table_info, e.g. "OMRÅDE", "Tid"'),
              values: z.array(z.string().trim().min(1).max(200)).min(1).max(200).describe('Value codes, e.g. ["000"] or ["*"] or ["(-4)"]'),
            }),
          )
          .min(1)
          .max(15)
          .describe('Variable selections for the query'),
        maxRows: z.number().int().min(1).max(150).default(40).describe('Maximum data rows to return'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ tableId, variables, maxRows }) => {
      try {
        const result = await client.queryData(tableId, variables, maxRows);
        if (!result.rows.length) return ok(`No data rows returned for ${tableId.toUpperCase()}.`);
        const shown = result.rows.map((r) => r.join(' | '));
        const truncated =
          result.totalRows > result.rows.length
            ? `\n… (${result.totalRows - result.rows.length} more rows omitted; narrow variables or raise maxRows)`
            : result.truncated
              ? '\n… (additional rows omitted; narrow variables or raise maxRows)'
              : '';
        return ok(
          [
            `Danmarks Statistik [${tableId.toUpperCase()}] — ${result.rows.length}${result.truncated ? '+' : ` of ${result.totalRows}`} rows:`,
            result.header.join(' | '),
            '---',
            ...shown,
          ].join('\n') + truncated,
        );
      } catch (e) {
        return fail(e);
      }
    },
  );
}
