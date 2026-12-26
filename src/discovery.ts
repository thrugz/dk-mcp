/**
 * Web-agent discovery generators for DK-MCP (https://dkmcp.dk).
 *
 * Implements 2026 agent-ready web standards with zero external dependencies and full in-memory caching:
 *   - Agent Skills Discovery (`/.well-known/agent-skills/index.json` + `/skills/<name>/SKILL.md` with SHA-256 digests)
 *   - RFC 9727 API Catalog (`/.well-known/api-catalog` as `application/linkset+json`)
 *   - RFC 8288 `Link` discovery headers & `Content-Signal` permissions
 *   - Markdown for Agents (`Accept: text/markdown` on `/`, `/index.md`, `/llms.txt`, `/llms-full.txt`)
 *   - Crawler hygiene (`/robots.txt`, `/sitemap.xml`)
 */

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PublicToolSummary } from './health-check.js';

export const DEFAULT_PUBLIC_ORIGIN = 'https://dkmcp.dk';
export const DEFAULT_PUBLIC_MCP_URL = `${DEFAULT_PUBLIC_ORIGIN}/mcp`;
export const CONTENT_SIGNAL_HEADER = 'search=yes, ai-input=yes, ai-train=yes';

const SKILL_SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;

export interface HostedSkill {
  name: string;
  description: string;
  raw: Buffer;
  digest: string;
}

function parseFrontmatter(markdown: string): { name?: string; description?: string } {
  const m = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return {};
  const lines = m[1]!.split(/\r?\n/);
  const out: Record<string, string> = {};
  let currentKey: string | null = null;
  for (const line of lines) {
    const kv = line.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
    if (kv) {
      currentKey = kv[1]!;
      const rawVal = kv[2]!.trim();
      if (/^[>|][+-]?$/.test(rawVal)) {
        out[currentKey] = '';
      } else {
        out[currentKey] = rawVal.replace(/^["']|["']$/g, '');
      }
    } else if (currentKey && /^\s+/.test(line)) {
      const piece = line.trim();
      if (piece) out[currentKey] = out[currentKey] ? `${out[currentKey]} ${piece}` : piece;
    }
  }
  return { name: out.name, description: out.description };
}

function defaultSkillsDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(here, '..', 'skills'),
    resolve(here, '..', '..', 'skills'),
    resolve(process.cwd(), 'skills'),
  ];
  for (const dir of candidates) {
    if (existsSync(dir)) return dir;
  }
  return candidates[0]!;
}

let cachedDefaultSkills: HostedSkill[] | undefined;

/**
 * Load and SHA-256 hash all `skills/<slug>/SKILL.md` files once into memory.
 * Only strictly allowlisted lowercase slugs are loaded; never reads arbitrary paths.
 */
export function loadHostedSkills(skillsDir?: string): HostedSkill[] {
  if (!skillsDir && cachedDefaultSkills) return cachedDefaultSkills;
  const root = skillsDir ?? defaultSkillsDir();
  const list: HostedSkill[] = [];
  if (existsSync(root)) {
    const entries = readdirSync(root, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (!entry.isDirectory() || !SKILL_SLUG_RE.test(entry.name)) continue;
      const skillFile = join(root, entry.name, 'SKILL.md');
      if (!existsSync(skillFile)) continue;
      const raw = readFileSync(skillFile);
      const text = raw.toString('utf8');
      const fm = parseFrontmatter(text);
      const digest = `sha256:${createHash('sha256').update(raw).digest('hex')}`;
      list.push({
        name: fm.name && SKILL_SLUG_RE.test(fm.name) ? fm.name : entry.name,
        description: (fm.description || `DK-MCP Agent Skill: ${entry.name}`).slice(0, 1024),
        raw,
        digest,
      });
    }
  }
  if (!skillsDir) cachedDefaultSkills = list;
  return list;
}

export function findHostedSkill(slug: string, skills: HostedSkill[]): HostedSkill | undefined {
  if (!SKILL_SLUG_RE.test(slug)) return undefined;
  return skills.find((s) => s.name === slug);
}

/**
 * Parse HTTP `Accept` header and return true when the caller explicitly requests `text/markdown`
 * with priority greater than or equal to `text/html`.
 */
export function prefersMarkdown(acceptHeader: string | undefined): boolean {
  if (!acceptHeader) return false;
  let mdQ = -1;
  let htmlQ = -1;
  let mdPos = Number.POSITIVE_INFINITY;
  let htmlPos = Number.POSITIVE_INFINITY;
  const parts = acceptHeader.split(',');
  for (let i = 0; i < parts.length; i++) {
    const raw = parts[i]!.trim();
    if (!raw) continue;
    const [mediaRaw, ...params] = raw.split(';').map((p) => p.trim().toLowerCase());
    let q = 1;
    for (const p of params) {
      if (p.startsWith('q=')) {
        const parsed = Number.parseFloat(p.slice(2));
        if (Number.isFinite(parsed)) q = parsed;
      }
    }
    if (q <= 0) continue;
    if (mediaRaw === 'text/markdown' || mediaRaw === 'text/x-markdown') {
      if (q > mdQ) {
        mdQ = q;
        mdPos = i;
      }
    } else if (mediaRaw === 'text/html') {
      if (q > htmlQ) {
        htmlQ = q;
        htmlPos = i;
      }
    }
  }
  if (mdQ < 0) return false;
  if (htmlQ < 0) return true;
  return mdQ > htmlQ || (mdQ === htmlQ && mdPos < htmlPos);
}

/**
 * Parse HTTP `Accept` header and return true when the caller explicitly requests `application/json`
 * with priority greater than `text/html` (so crawlers and social unfurlers sending `Accept: *\/*`
 * or omitting `Accept` receive HTML with Open Graph metadata instead of JSON).
 */
export function prefersJson(acceptHeader: string | undefined): boolean {
  if (!acceptHeader) return false;
  let jsonQ = -1;
  let htmlQ = -1;
  let jsonPos = Number.POSITIVE_INFINITY;
  let htmlPos = Number.POSITIVE_INFINITY;
  const parts = acceptHeader.split(',');
  for (let i = 0; i < parts.length; i++) {
    const raw = parts[i]!.trim();
    if (!raw) continue;
    const [mediaRaw, ...params] = raw.split(';').map((p) => p.trim().toLowerCase());
    let q = 1;
    for (const p of params) {
      if (p.startsWith('q=')) {
        const parsed = Number.parseFloat(p.slice(2));
        if (Number.isFinite(parsed)) q = parsed;
      }
    }
    if (q <= 0) continue;
    if (mediaRaw === 'application/json') {
      if (q > jsonQ) {
        jsonQ = q;
        jsonPos = i;
      }
    } else if (mediaRaw === 'text/html') {
      if (q > htmlQ) {
        htmlQ = q;
        htmlPos = i;
      }
    }
  }
  if (jsonQ < 0) return false;
  if (htmlQ < 0) return true;
  return jsonQ > htmlQ || (jsonQ === htmlQ && jsonPos < htmlPos);
}

export function estimateMarkdownTokens(markdown: string): number {
  return Math.max(1, Math.ceil(Buffer.byteLength(markdown, 'utf8') / 4));
}

export function buildDiscoveryLinkHeader(origin: string): string {
  return [
    `<${origin}/.well-known/api-catalog>; rel="api-catalog"`,
    `<${origin}/llms.txt>; rel="describedby"; type="text/markdown"`,
    `<${origin}/index.md>; rel="alternate"; type="text/markdown"`,
    `<${origin}/.well-known/mcp/server-card.json>; rel="service-desc"; type="application/json"`,
    `<${origin}/.well-known/agent-skills/index.json>; rel="https://agentskills.io/rel/index"; type="application/json"`,
  ].join(', ');
}

/** Agent Skills Discovery Index (`/.well-known/agent-skills/index.json`). */
export function buildAgentSkillsIndex(origin: string, skills: HostedSkill[]): Record<string, unknown> {
  return {
    $schema: 'https://schemas.agentskills.io/discovery/0.2.0/schema.json',
    skills: skills.map((s) => ({
      name: s.name,
      type: 'skill-md',
      description: s.description,
      url: `${origin}/.well-known/agent-skills/${s.name}/SKILL.md`,
      digest: s.digest,
    })),
  };
}

/** RFC 9727 API Catalog (`/.well-known/api-catalog`, media type `application/linkset+json`). */
export function buildApiCatalog(origin: string, mcpUrl: string): Record<string, unknown> {
  return {
    linkset: [
      {
        anchor: mcpUrl,
        'service-desc': [
          {
            href: `${origin}/mcp/server-card`,
            type: 'application/mcp-server-card+json',
          },
          {
            href: `${origin}/.well-known/mcp/server-card.json`,
            type: 'application/json',
          },
        ],
        'service-doc': [
          {
            href: `${origin}/llms-full.txt`,
            type: 'text/markdown',
          },
          {
            href: `${origin}/`,
            type: 'text/html',
          },
        ],
        status: [
          {
            href: `${origin}/status.json`,
            type: 'application/json',
          },
        ],
      },
      {
        anchor: `${origin}/status.json`,
        'service-doc': [{ href: `${origin}/llms.txt`, type: 'text/markdown' }],
      },
      {
        anchor: `${origin}/stats`,
        'service-doc': [{ href: `${origin}/llms.txt`, type: 'text/markdown' }],
      },
    ],
  };
}

export function buildRobotsTxt(origin: string): string {
  return [
    '# DK-MCP — Public Danish MCP Server (built by Skarnlabs)',
    '# AI agents, search crawlers, and MCP clients are explicitly welcome.',
    '',
    'User-agent: *',
    'Allow: /',
    `Content-Signal: ${CONTENT_SIGNAL_HEADER}`,
    '',
    `Sitemap: ${origin}/sitemap.xml`,
    '',
  ].join('\n');
}

function escapeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function buildSitemapXml(origin: string, skills: HostedSkill[]): string {
  const hreflangAlternates = [
    `    <xhtml:link rel="alternate" hreflang="en" href="${escapeXml(`${origin}/?lang=en`)}" />`,
    `    <xhtml:link rel="alternate" hreflang="da" href="${escapeXml(`${origin}/?lang=da`)}" />`,
    `    <xhtml:link rel="alternate" hreflang="x-default" href="${escapeXml(`${origin}/`)}" />`,
  ].join('\n');
  const localizedPages = [`${origin}/`, `${origin}/?lang=da`, `${origin}/?lang=en`];
  const otherUrls = [
    `${origin}/llms.txt`,
    `${origin}/llms-full.txt`,
    `${origin}/index.md`,
    `${origin}/.well-known/mcp/server-card.json`,
    `${origin}/.well-known/ai-catalog.json`,
    `${origin}/.well-known/agent-skills/index.json`,
    ...skills.map((s) => `${origin}/.well-known/agent-skills/${s.name}/SKILL.md`),
  ];
  const entries = [
    ...localizedPages.map((u) => `  <url>\n    <loc>${escapeXml(u)}</loc>\n${hreflangAlternates}\n  </url>`),
    ...otherUrls.map((u) => `  <url><loc>${escapeXml(u)}</loc></url>`),
  ].join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${entries}\n</urlset>\n`;
}

export function buildLlmsTxt(origin: string, mcpUrl: string, version: string, skills: HostedSkill[]): string {
  const skillLines = skills.map(
    (s) => `- [${s.name}](${origin}/.well-known/agent-skills/${s.name}/SKILL.md): ${s.description}`,
  );
  return [
    '# DK-MCP',
    '',
    `> Free, zero-auth Streamable HTTP MCP server for everyday life in Denmark (34 public modules, 66 tools) at \`${mcpUrl}\`, plus a 100% local mode for personal accounts (Bank PSD2, Aula, Holdsport, Nemlig, Theta personal, Oase, Tradera, DBA selling & opt-in local Facebook Marketplace). Built by Skarnlabs (MIT).`,
    '',
    '## Connect Instantly (No Auth, No API Key)',
    '',
    `- **Streamable HTTP MCP endpoint**: \`${mcpUrl}\` (\`POST\` JSON-RPC 2.0, stateless — 66 tools)`,
    `- **Compact 2-tool router (~430 tokens, recommended default for all 34 modules)**: \`${origin}/mcp/compact\` (or \`${mcpUrl}?mode=compact\` — \`dk_find_tool\` + \`dk_call\`)`,
    `- **Lean topic bundles (11–22 tools each, covering all 34 modules)**: \`${origin}/mcp/everyday\`, \`${origin}/mcp/shopping\`, \`${origin}/mcp/home\`, \`${origin}/mcp/nature\`, \`${origin}/mcp/legal\`, \`${origin}/mcp/civic\`, or pick any subset with \`?services=elpriser,bolig,cvr,theta\``,
    `- **MCP Server Card**: [${origin}/mcp/server-card](${origin}/mcp/server-card) (also at [/.well-known/mcp/server-card.json](${origin}/.well-known/mcp/server-card.json))`,
    `- **AI Catalog**: [${origin}/.well-known/ai-catalog.json](${origin}/.well-known/ai-catalog.json)`,
    `- **API Catalog (RFC 9727)**: [${origin}/.well-known/api-catalog](${origin}/.well-known/api-catalog)`,
    `- **Complete Tool Reference**: [${origin}/llms-full.txt](${origin}/llms-full.txt)`,
    `- **Live Upstream Status**: [${origin}/status.json](${origin}/status.json)`,
    `- **Anonymous Usage Stats & Denmark Pulse**: [${origin}/stats](${origin}/stats)`,
    '',
    '## Public Danish Modules (34 Modules, 66 Tools, Zero PII)',
    '',
    '- **Theta (app.theta.dk)**: Nonprofit Danish civil-society community network — search public groups, posts & events, discover local Danish communities nearby, and read official Theta news (plus local personal feed, DMs, RSVPs & posting)',
    '- **Elpriser, CO2 & Nettariffer**: Energinet hourly spot prices (DK1/DK2), CO2 intensity, 24h residential grid tariffs (`DatahubPricelist`) & Forsyningstilsynet district heating prices (~380 utilities)',
    '- **Boligsiden, BBR, Lejebolig & Realkredit**: Homes & building plots, BBR facts, past sales, postcode rent medians, live Danish mortgage rates & monthly payment calculator',
    '- **DBA.dk, GulogGratis.dk & Bruun Rasmussen**: Second-hand search, fair market price checks & Danish design/art/furniture auctions',
    '- **Danske Priser (Prisjagt, Komplett, Elgiganten & Power)**: Live Danish retail & electronics price comparison across 100+ Danish shops',
    '- **Motorregister (DMR)**: License plate (`nummerplade`) specs, syn/odometer history, trailer weight & debt check',
    '- **Tilbudsaviser & REMA 1000**: Weekly Danish supermarket flyers (Netto, Føtex, Bilka, Lidl, REMA 1000, Meny…) + live REMA prices',
    '- **Retsinformation, Domsdatabasen & Statstidende**: Official Danish laws (`§` from XML), published Danish court rulings & official Danish gazette notices',
    '- **FindSmiley (Fødevarestyrelsen)**: Official food safety Smiley ratings & 4-inspection history for Danish restaurants, cafés, bakeries & supermarkets',
    '- **CVR, Adressevælger & Offentlige Udbud**: Danish company registry, post-DAWA address lookup & active Danish public sector tenders (EU TED / udbud.dk)',
    '- **DMI Weather, Sea Temp, Pollen/AQI & Broer**: Official DMI Harmonie forecasts, winter-bathing sea temp, pollen/UV/daylight & live Storebælt/Øresundsbron bridge status + island ferries',
    '- **Udinaturen (Shelters), Arter.dk & Havneguide**: 1,850+ Danish shelters/campfires/Blue Flag beaches (GeoFA), 1.2M+ Arter.dk & Svampeatlas biodiversity observations & 390+ Danish guest harbours',
    '- **Svømmehaller, Bibliotek.dk, Min.Medicin.dk & Affald**: 104+ swimming pools + live SvømKBH hours, national library/eReolen catalog, Danish medicine reference & Miljøstyrelsen’s 10 waste fractions + Genbrugspladser',
    '- **DR Nyheder, Folketinget, Danmarks Statistik, Kalender & Valuta**: Live Danish news, parliament bills, StatBank tables/data, Danish holidays/ISO weeks & ECB DKK exchange rates',
    '',
    '## Local Personal Mode (100% On-Device)',
    '',
    'For personal accounts (**Bank via Enable Banking PSD2**, **Aula via MitID**, **Holdsport**, **Nemlig.com**, **Theta personal feed/DMs**, **Oase encrypted spaces**, **Tradera REST API v4**, **DBA selling/messages**, and opt-in local **Facebook Marketplace**), credentials and browser profiles stay locally on your device:',
    '',
    '```sh',
    `curl -fsSL ${origin}/install.sh | sh`,
    '```',
    '',
    ...(skillLines.length
      ? [
          '## Agent Skills',
          '',
          `- [Agent Skills Discovery Index](${origin}/.well-known/agent-skills/index.json)`,
          ...skillLines,
          '',
        ]
      : []),
    '## Links',
    '',
    `- [Homepage (EN/DA)](${origin}/)`,
    `- [Markdown Homepage](${origin}/index.md)`,
    '- [GitHub Repository (MIT)](https://github.com/thrugz/dk-mcp)',
    `- [Health Check (v${version})](${origin}/health)`,
    '',
  ].join('\n');
}

function summarizeParams(inputSchema?: Record<string, unknown>): string {
  if (!inputSchema || typeof inputSchema !== 'object') return 'none';
  const props = inputSchema.properties as Record<string, { type?: string; description?: string }> | undefined;
  const required = new Set(Array.isArray(inputSchema.required) ? (inputSchema.required as string[]) : []);
  if (!props || Object.keys(props).length === 0) return 'none';
  return Object.entries(props)
    .map(([k, v]) => `${k}${required.has(k) ? '*' : ''}${v?.type ? `: ${v.type}` : ''}`)
    .join(', ');
}

export function buildLlmsFullTxt(
  origin: string,
  mcpUrl: string,
  version: string,
  tools: PublicToolSummary[],
  skills: HostedSkill[],
): string {
  const toolLines = tools.map((t) => {
    const desc = t.description.replace(/\s+/g, ' ').trim();
    const params = summarizeParams(t.inputSchema);
    return `- \`${t.name}\` (${params}) — ${desc}`;
  });

  return [
    buildLlmsTxt(origin, mcpUrl, version, skills).trimEnd(),
    '',
    '---',
    '',
    `## All Public Tools (${tools.length} tools, live from server registry)`,
    '',
    'Required parameters are marked with `*`. Times are `Europe/Copenhagen`; prices are `DKK`.',
    '',
    ...toolLines,
    '',
    '---',
    '',
    '## Quick Client Setup',
    '',
    '### Claude Code',
    '```sh',
    `claude mcp add --transport http dk ${mcpUrl}`,
    '```',
    '',
    '### Gemini CLI',
    '```sh',
    `gemini mcp add --transport http dk ${mcpUrl}`,
    '```',
    '',
    '### OpenAI Codex CLI',
    '```sh',
    `codex mcp add dk --url ${mcpUrl}`,
    '```',
    '',
    '### Cursor / VS Code / Windsurf / Any MCP Client',
    '```json',
    JSON.stringify(
      {
        mcpServers: {
          dk: {
            url: mcpUrl,
          },
        },
      },
      null,
      2,
    ),
    '```',
    '',
    '### Direct JSON-RPC Test (Stateless Streamable HTTP)',
    '```sh',
    `curl -sS -X POST ${mcpUrl} \\`,
    '  -H "Content-Type: application/json" \\',
    '  -H "Accept: application/json, text/event-stream" \\',
    '  -d \'{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}\'',
    '```',
    '',
  ].join('\n');
}

export function buildHomepageMarkdown(
  origin: string,
  mcpUrl: string,
  version: string,
  tools: PublicToolSummary[],
  skills: HostedSkill[],
): string {
  const frontmatter = [
    '---',
    'title: DK-MCP — Everyday Denmark, connected (Skarnlabs)',
    `description: Free public read-only MCP server for Denmark (34 modules, ${tools.length} tools) at ${mcpUrl}, plus 100% local personal Danish connectors.`,
    `canonical: ${origin}/`,
    `mcp_endpoint: ${mcpUrl}`,
    `mcp_server_card: ${origin}/mcp/server-card`,
    `agent_skills_index: ${origin}/.well-known/agent-skills/index.json`,
    `version: ${version}`,
    '---',
    '',
  ].join('\n');
  return `${frontmatter}${buildLlmsTxt(origin, mcpUrl, version, skills)}`;
}
