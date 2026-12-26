/**
 * Compact 2-tool MCP router (`dk_find_tool` + `dk_call`) for polite context-window usage.
 *
 * Exposes just 2 tools (~600 tokens upfront) while keeping every allowed tool in the
 * underlying DK-MCP server discoverable on demand and strictly allowlisted against the
 * active scope (public-only on HTTP, filtered bundles/services, or local stdio with
 * configured personal accounts and write flags).
 */

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { PUBLIC_TOOL_TO_MODULE } from '../stats.js';
import { VERSION } from '../version.js';
import { fail, ok } from './result.js';

export interface CompactToolEntry {
  name: string;
  module: string;
  title?: string;
  description: string;
  inputSchema?: Record<string, unknown>;
  readOnly?: boolean;
}

export interface CompactServerOptions {
  serverInfo: ConstructorParameters<typeof McpServer>[0];
  instructions: string;
  /** Factory that builds the full underlying server with exact allowed tools/clients. */
  buildFullServer: () => McpServer;
  /** Optional registration callback for MCP workflow prompts on the compact server. */
  registerPrompts?: (server: McpServer) => void;
  /** Optional cache key for bounded catalog caching across stateless HTTP requests. */
  catalogCacheKey?: string;
  /** When true (HTTP), create and close the underlying bridge per dk_call; when false (stdio), reuse lazily. */
  stateless?: boolean;
  /** When true (public read-only HTTP), advertise dk_call with readOnlyHint: true. */
  readOnly?: boolean;
  /** Optional callback fired with the validated target tool name (for anonymous public stats). */
  onToolCall?: (toolName: string) => void;
}

const MAX_CATALOG_CACHE = 64;
const catalogCache = new Map<string, CompactToolEntry[]>();

const MODULE_KEYWORDS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  elpriser: ['strøm', 'el', 'elpris', 'electricity', 'power', 'spot', 'kwh', 'co2', 'dk1', 'dk2', 'opladning', 'ev'],
  bolig: ['hus', 'lejlighed', 'byggegrund', 'bbr', 'leje', 'husleje', 'rent', 'realkredit', 'mortgage', 'lån', 'boligsiden', 'lejebolig', 'home', 'property'],
  dba: ['brugt', 'secondhand', 'annonce', 'listing', 'sælg', 'køb', 'dba'],
  guloggratis: ['brugt', 'secondhand', 'guloggratis', 'annonce'],
  priser: ['pris', 'price', 'elektronik', 'prisjagt', 'proshop', 'komplett', 'elgiganten', 'power', 'shop', 'butik', 'tilbud'],
  tilbud: ['tilbudsavis', 'supermarked', 'dagligvarer', 'groceries', 'netto', 'føtex', 'bilka', 'lidl', 'meny', 'flyer', 'offer'],
  rema: ['rema', 'rema1000', 'dagligvarer', 'groceries', 'supermarked', 'mælk'],
  bil: ['bil', 'car', 'nummerplade', 'plate', 'motorregister', 'dmr', 'syn', 'mot', 'km', 'gæld', 'trailer', 'trækvægt'],
  cvr: ['cvr', 'firma', 'virksomhed', 'company', 'aps', 'ejer', 'konkurs', 'reklamebeskyttelse'],
  adresser: ['adresse', 'address', 'postnr', 'postcode', 'koordinat', 'dawa', 'dar'],
  vejr: ['vejr', 'weather', 'dmi', 'regn', 'vind', 'temperatur', 'forecast'],
  hav: ['hav', 'vand', 'badevand', 'vinterbadning', 'strand', 'sea', 'beach', 'waves', 'bølger'],
  luft: ['pollen', 'aqi', 'luft', 'luftkvalitet', 'uv', 'solopgang', 'solnedgang', 'dagslys', 'daylight'],
  dr: ['nyheder', 'news', 'dr', 'overskrifter', 'headlines'],
  folketinget: ['folketing', 'parliament', 'lovforslag', 'politiker', 'bills', 'oda'],
  dst: ['statistik', 'statbank', 'dst', 'danmarks statistik', 'befolkning', 'inflation', 'data'],
  valuta: ['valuta', 'currency', 'dkk', 'eur', 'usd', 'kurs', 'exchange', 'ecb'],
  kalender: ['helligdag', 'holiday', 'uge', 'ugenr', 'week', 'ferie', 'skoleferie', 'kalender'],
  love: ['lov', 'love', 'law', 'retsinformation', 'lejeloven', 'paragraf', 'statute', 'bekendtgørelse'],
  svoemmehal: ['svømmehal', 'pool', 'swimming', 'sauna', 'svømkbh'],
  udinaturen: ['shelter', 'bålplads', 'telt', 'camping', 'udinaturen', 'blå flag', 'natur', 'kajak', 'legeplads', 'outdoor', 'campfire'],
  arter: ['arter', 'svampe', 'kantarel', 'fugle', 'dyr', 'biodiversitet', 'mushrooms', 'wildlife', 'birds', 'gbif', 'svampeatlas'],
  havne: ['havn', 'havne', 'marina', 'sejlads', 'gæstehavn', 'dybde', 'harbour', 'sailing', 'havneguide', 'båd'],
  broer: ['bro', 'broer', 'storebælt', 'øresund', 'færge', 'færger', 'bridge', 'ferry', 'molslinjen', 'bornholm', 'trafik'],
  findsmiley: ['smiley', 'findsmiley', 'restaurant', 'café', 'hygiejne', 'fødevarestyrelsen', 'kontrolrapport', 'food safety'],
  domme: ['dom', 'domme', 'domsdatabasen', 'højesteret', 'landsret', 'byret', 'retspraksis', 'court', 'ruling', 'judgment'],
  statstidende: ['statstidende', 'konkurs', 'proklama', 'tvangsopløsning', 'kundgørelse', 'gazette', 'bankruptcy', 'probate'],
  energi: ['nettarif', 'netselskab', 'radius', 'cerius', 'n1', 'fjernvarme', 'varme', 'hofor', 'grid tariff', 'district heating'],
  medicin: ['medicin', 'piller', 'lægemiddel', 'bivirkninger', 'dosering', 'paracetamol', 'panodil', 'ibuprofen', 'medicine', 'drug'],
  bibliotek: ['bibliotek', 'bog', 'bøger', 'lydbog', 'ebog', 'ereolen', 'library', 'book', 'audiobook', 'lån'],
  udbud: ['udbud', 'offentlige udbud', 'tender', 'procurement', 'ted', 'ordregiver', 'licitation'],
  auktioner: ['auktion', 'bruun rasmussen', 'design', 'kunst', 'antikviteter', 'wegner', 'auction', 'lot', 'vurdering'],
  affald: ['affald', 'sortering', 'genbrug', 'genbrugsplads', 'pizzabakke', 'plast', 'pap', 'restaffald', 'waste', 'recycling'],
  bank: ['bank', 'konto', 'saldo', 'balance', 'transaktion', 'forbrug', 'spending', 'abonnement', 'psd2'],
  aula: ['aula', 'skole', 'daginstitution', 'barn', 'ugeplan', 'lektier', 'besked', 'syg', 'hentetid', 'school'],
  holdsport: ['holdsport', 'sport', 'træning', 'kamp', 'hold', 'tilmeld', 'rsvp', 'team'],
  nemlig: ['nemlig', 'kurv', 'basket', 'dagligvarer', 'groceries', 'økologisk'],
  theta: ['theta', 'fællesskab', 'forening', 'community', 'groups', 'gruppe', 'event', 'begivenhed', 'rsvp', 'opslag', 'dm'],
  oase: ['oase', 'rum', 'space', 'krypteret', 'encrypted', 'afstemning', 'poll', 'opgave', 'task', 'chat', 'besked', 'gruppe'],
  tradera: ['tradera', 'sverige', 'sweden', 'svensk', 'auktion', 'brugt', 'secondhand', 'sek', 'vintage', 'retro', 'solgt'],
  facebook: ['facebook', 'fb', 'marketplace', 'brugt', 'secondhand', 'annonce', 'listing', 'messenger', 'indbakke', 'inbox', 'sælg'],
  dk: ['status', 'services', 'overview', 'config'],
});

export function inferModuleFromToolName(name: string): string {
  if (Object.prototype.hasOwnProperty.call(PUBLIC_TOOL_TO_MODULE, name)) {
    return PUBLIC_TOOL_TO_MODULE[name]!;
  }
  if (name === 'dk_status' || name === 'dk_modules') return 'dk';
  const prefix = name.split('_')[0] ?? 'dk';
  if (prefix === 'fb') return 'facebook';
  if (
    prefix === 'dba' ||
    prefix === 'bank' ||
    prefix === 'aula' ||
    prefix === 'holdsport' ||
    prefix === 'nemlig' ||
    prefix === 'theta' ||
    prefix === 'oase' ||
    prefix === 'tradera' ||
    prefix === 'facebook'
  ) {
    return prefix;
  }
  return prefix;
}

export async function introspectServerTools(server: McpServer): Promise<CompactToolEntry[]> {
  const client = new Client({ name: 'dk-mcp-compact-introspect', version: VERSION });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    const { tools } = await client.listTools();
    return tools.map((t) => ({
      name: t.name,
      module: inferModuleFromToolName(t.name),
      title: t.title,
      description: t.description ?? '',
      inputSchema: t.inputSchema as Record<string, unknown> | undefined,
      readOnly: t.annotations?.readOnlyHint,
    }));
  } finally {
    await client.close().catch(() => undefined);
    await server.close().catch(() => undefined);
  }
}

function getCachedCatalog(key: string): CompactToolEntry[] | undefined {
  return catalogCache.get(key);
}

function setCachedCatalog(key: string, entries: CompactToolEntry[]): void {
  if (catalogCache.has(key)) {
    catalogCache.delete(key);
  } else if (catalogCache.size >= MAX_CATALOG_CACHE) {
    const oldest = catalogCache.keys().next().value;
    if (oldest !== undefined) catalogCache.delete(oldest);
  }
  catalogCache.set(key, entries);
}

export function clearCompactCatalogCache(): void {
  catalogCache.clear();
}

function normalizeQuery(text: string): string {
  return text
    .toLowerCase()
    .replace(/æ/g, 'ae')
    .replace(/ø/g, 'oe')
    .replace(/å/g, 'aa')
    .replace(/[^a-z0-9_]+/g, ' ')
    .trim();
}

export function searchCompactCatalog(
  entries: readonly CompactToolEntry[],
  opts: { query?: string; module?: string; limit?: number } = {},
): CompactToolEntry[] {
  const modFilter = opts.module?.trim().toLowerCase();
  const pool = modFilter ? entries.filter((e) => e.module === modFilter) : [...entries];
  const limit = Math.max(1, Math.min(20, opts.limit ?? 6));

  const qRaw = (opts.query ?? '').trim();
  if (!qRaw) return pool.slice(0, limit);

  const rawParts = qRaw.toLowerCase().split(/\s+/).filter(Boolean);
  const tokenPairs: Array<{ tok: string; rawTok: string }> = [];
  for (const rawPart of rawParts) {
    const subTokens = normalizeQuery(rawPart).split(/\s+/).filter(Boolean);
    for (const tok of subTokens) {
      tokenPairs.push({ tok, rawTok: rawPart });
    }
  }
  if (!tokenPairs.length) return pool.slice(0, limit);

  const scored = pool
    .map((entry) => {
      const nameLow = entry.name.toLowerCase();
      const modLow = entry.module.toLowerCase();
      const hay = normalizeQuery(`${entry.name} ${entry.module} ${entry.title ?? ''} ${entry.description}`);
      const kws = ((Object.hasOwn(MODULE_KEYWORDS, entry.module) ? MODULE_KEYWORDS[entry.module] : undefined) ?? []).map((k) =>
        normalizeQuery(k),
      );
      let score = 0;
      for (const { tok, rawTok } of tokenPairs) {
        if (nameLow === rawTok || nameLow === tok) score += 20;
        else if (nameLow.includes(tok) || nameLow.includes(rawTok)) score += 10;
        if (modLow === tok || modLow === rawTok) score += 12;
        if (kws.some((k) => k === tok || k.includes(tok) || (tok.length >= 3 && tok.includes(k) && k.length >= 3))) {
          score += 7;
        }
        if (hay.includes(tok)) score += 4;
      }
      return { entry, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.entry.name.localeCompare(b.entry.name));

  return scored.slice(0, limit).map((x) => x.entry);
}

function formatSchemaParams(inputSchema?: Record<string, unknown>): string {
  if (!inputSchema || typeof inputSchema !== 'object') return '  (no parameters)';
  const props = inputSchema.properties as
    | Record<string, { type?: string; enum?: unknown[]; description?: string; default?: unknown }>
    | undefined;
  const required = new Set(Array.isArray(inputSchema.required) ? (inputSchema.required as string[]) : []);
  if (!props || Object.keys(props).length === 0) return '  (no parameters)';
  return Object.entries(props)
    .map(([key, spec]) => {
      const req = required.has(key) ? '*' : '';
      const enumPart = Array.isArray(spec?.enum) ? ` [${spec.enum.map(String).join('|')}]` : '';
      const typePart = spec?.type ? `: ${spec.type}` : '';
      const defPart = spec?.default !== undefined ? ` (default ${JSON.stringify(spec.default)})` : '';
      const desc = spec?.description ? ` — ${spec.description.replace(/\s+/g, ' ').trim()}` : '';
      return `  - ${key}${req}${typePart}${enumPart}${defPart}${desc}`;
    })
    .join('\n');
}

function formatModuleOverview(entries: readonly CompactToolEntry[]): string {
  const byMod = new Map<string, string[]>();
  for (const e of entries) {
    const list = byMod.get(e.module) ?? [];
    list.push(e.name);
    byMod.set(e.module, list);
  }
  const lines: string[] = [
    `DK-MCP compact catalog (${entries.length} tools across ${byMod.size} modules):`,
    'Call dk_find_tool with query or module to see parameter schemas, then invoke with dk_call.',
    '',
  ];
  for (const [mod, names] of byMod) {
    lines.push(`- ${mod}: ${names.join(', ')}`);
  }
  return lines.join('\n');
}

function formatToolMatches(matches: readonly CompactToolEntry[]): string {
  const blocks = matches.map((m) => {
    const desc = m.description.replace(/\s+/g, ' ').trim();
    const ro = m.readOnly === false ? ' [write]' : '';
    return `### ${m.name} (${m.module})${ro}\n${desc}\nParameters (* = required):\n${formatSchemaParams(m.inputSchema)}`;
  });
  return blocks.join('\n\n');
}

export function createCompactServer(opts: CompactServerOptions): McpServer {
  const server = new McpServer(opts.serverInfo, {
    instructions: [
      opts.instructions,
      'Compact router mode is active to keep AI context lightweight: use `dk_find_tool` to look up tools and their parameter schemas, then call them via `dk_call`.',
    ].join('\n'),
  });

  opts.registerPrompts?.(server);

  let localCatalog: CompactToolEntry[] | undefined;
  let localBridge: { client: Client; underlying: McpServer } | undefined;
  let localBridgePromise: Promise<{ client: Client; underlying: McpServer }> | undefined;

  async function loadCatalog(): Promise<CompactToolEntry[]> {
    if (opts.catalogCacheKey) {
      const hit = getCachedCatalog(opts.catalogCacheKey);
      if (hit) return hit;
    } else if (localCatalog) {
      return localCatalog;
    }
    const entries = await introspectServerTools(opts.buildFullServer());
    if (opts.catalogCacheKey) {
      setCachedCatalog(opts.catalogCacheKey, entries);
    } else {
      localCatalog = entries;
    }
    return entries;
  }

  async function getLocalBridge(): Promise<{ client: Client; underlying: McpServer }> {
    if (localBridge) return localBridge;
    if (!localBridgePromise) {
      localBridgePromise = (async () => {
        const underlying = opts.buildFullServer();
        const client = new Client({ name: 'dk-mcp-compact-bridge', version: VERSION });
        const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
        await underlying.connect(serverTransport);
        await client.connect(clientTransport);
        localBridge = { client, underlying };
        return localBridge;
      })().catch((err) => {
        localBridgePromise = undefined;
        throw err;
      });
    }
    return localBridgePromise;
  }

  const origClose = server.close.bind(server);
  server.close = async () => {
    if (localBridge) {
      const b = localBridge;
      localBridge = undefined;
      localBridgePromise = undefined;
      await b.client.close().catch(() => undefined);
      await b.underlying.close().catch(() => undefined);
    }
    return origClose();
  };

  server.registerTool(
    'dk_find_tool',
    {
      title: 'Find DK-MCP tools and parameter schemas',
      description:
        'Discover available Danish tools in DK-MCP without loading every schema upfront. Omit query/module for a compact module index, or pass a Danish/English keyword (e.g. "elpriser", "bolig", "bil", "priser", "tilbud", "cvr", "vejr") to get matching tool names and parameter schemas for dk_call.',
      inputSchema: {
        query: z.string().optional().describe('Keyword(s) in Danish or English (omit to list all modules & tool names)'),
        module: z.string().optional().describe('Optional exact module name (e.g. "elpriser", "bolig", "priser", "dba", "cvr")'),
        limit: z.number().int().min(1).max(20).default(6).describe('Max matching tools with schemas to return (default 6)'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ query, module, limit }) => {
      try {
        const entries = await loadCatalog();
        if (!query?.trim() && !module?.trim()) {
          return ok(formatModuleOverview(entries));
        }
        const matches = searchCompactCatalog(entries, { query, module, limit });
        if (!matches.length) {
          return ok(
            `No DK-MCP tools matched "${[module, query].filter(Boolean).join(' ')}".\n\n${formatModuleOverview(entries)}`,
          );
        }
        return ok(formatToolMatches(matches));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'dk_call',
    {
      title: 'Invoke a DK-MCP tool by name',
      description:
        'Call any tool discovered via dk_find_tool by exact tool name and arguments object. Enforces the server allowlist (public-only on HTTP, write flags locally).',
      inputSchema: {
        tool: z.string().min(1).max(80).describe('Exact tool name from dk_find_tool (e.g. "elpriser_today", "bolig_search")'),
        arguments: z.record(z.string(), z.unknown()).optional().describe('JSON arguments object matching the tool schema'),
      },
      annotations: { readOnlyHint: opts.readOnly ?? false, openWorldHint: true },
    },
    async ({ tool, arguments: toolArgs }) => {
      try {
        const target = tool.trim();
        if (target === 'dk_find_tool' || target === 'dk_call') {
          return fail(new Error(`Recursive call to "${target}" is not allowed.`));
        }
        const entries = await loadCatalog();
        if (!entries.some((e) => e.name === target)) {
          return fail(
            new Error(
              `Tool "${target}" is not enabled on this endpoint. Call dk_find_tool to list available tools.`,
            ),
          );
        }

        opts.onToolCall?.(target);

        if (opts.stateless) {
          const underlying = opts.buildFullServer();
          const client = new Client({ name: 'dk-mcp-compact-call', version: VERSION });
          const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
          await underlying.connect(serverTransport);
          await client.connect(clientTransport);
          try {
            const res = await client.callTool({ name: target, arguments: toolArgs ?? {} });
            const content = Array.isArray(res.content)
              ? (res.content as { type: 'text'; text: string }[])
              : [{ type: 'text' as const, text: '' }];
            return { content, ...(res.isError ? { isError: true } : {}) };
          } finally {
            await client.close().catch(() => undefined);
            await underlying.close().catch(() => undefined);
          }
        }

        const { client } = await getLocalBridge();
        const res = await client.callTool({ name: target, arguments: toolArgs ?? {} });
        const content = Array.isArray(res.content)
          ? (res.content as { type: 'text'; text: string }[])
          : [{ type: 'text' as const, text: '' }];
        return { content, ...(res.isError ? { isError: true } : {}) };
      } catch (e) {
        return fail(e);
      }
    },
  );

  return server;
}
