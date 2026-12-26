/**
 * Automated live health & smoke verification for all 34 public Danish modules.
 *
 * Used by:
 *   - `dk-mcp check-live` / `npm run test:live` (CLI & scheduled weekly CI)
 *   - Cached background probe served at `GET /status.json` on dkmcp.dk
 *   - Dynamic public tool list discovery so `GET /` stays in sync with `createPublicServer()`
 */

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createPublicServer } from './server.js';
import { VERSION } from './version.js';

export type SourceTier = 'official' | 'commercial';

export interface TierSummary {
  total: number;
  ok: number;
  failed: number;
}

export interface PublicProbeSpec {
  /** Module id matching landing.ts data-module attributes. */
  module: string;
  /** Human-readable Danish service name. */
  label: string;
  /** Reliability tier: official open/public API vs commercial/third-party site. */
  tier: SourceTier;
  /** Registered MCP tool name to invoke. */
  tool: string;
  /** Read-only, polite arguments for the smoke call. */
  args: Record<string, unknown>;
  /** Optional per-probe timeout override in ms (e.g. for large open-data XML feeds). */
  timeoutMs?: number;
  /**
   * Optional custom validator on returned text & isError flag.
   * Defaults to: !isError && text.trim().length > 20.
   */
  validate?: (text: string, isError: boolean) => { ok: boolean; note?: string };
}

export interface ModuleCheckResult {
  module: string;
  label: string;
  tier: SourceTier;
  tool: string;
  ok: boolean;
  latencyMs: number;
  note?: string;
  error?: string;
}

export interface LiveCheckReport {
  status: 'ok' | 'degraded';
  version: string;
  checkedAt: string;
  durationMs: number;
  summary: {
    total: number;
    ok: number;
    failed: number;
  };
  tiers: Record<SourceTier, TierSummary>;
  modules: Record<string, ModuleCheckResult>;
}

export interface StatusSnapshot {
  status: 'ok' | 'degraded' | 'pending';
  version: string;
  checkedAt: string | null;
  nextCheckAt: string | null;
  intervalHours: number;
  summary: {
    total: number;
    ok: number;
    failed: number;
  };
  tiers: Record<SourceTier, TierSummary>;
  modules: Record<string, ModuleCheckResult>;
}

export const PUBLIC_PROBES: readonly PublicProbeSpec[] = [
  {
    module: 'dba',
    label: 'DBA.dk',
    tier: 'commercial',
    tool: 'dba_search',
    args: { query: 'cykel', limit: 2 },
  },
  {
    module: 'theta',
    label: 'Theta (app.theta.dk)',
    tier: 'official',
    tool: 'theta_groups',
    args: { limit: 2 },
  },
  {
    module: 'guloggratis',
    label: 'GulogGratis.dk',
    tier: 'commercial',
    tool: 'gg_search',
    args: { query: 'cykel', limit: 2 },
  },
  {
    module: 'bolig',
    label: 'Boligsiden & BBR',
    tier: 'commercial',
    tool: 'bolig_search',
    args: { zipCodes: '2100', limit: 2 },
  },
  {
    module: 'bil',
    label: 'Motorregister (DMR)',
    tier: 'official',
    tool: 'bil_lookup',
    args: { plate: 'AB12345' },
    validate: (text, isError) => {
      if (!isError && text.trim().length > 20) return { ok: true };
      // A clean upstream 404 or daily public quota message proves the DMR endpoint still responds with expected schema.
      if (/No Danish vehicle found|No vehicle record returned/i.test(text)) {
        return { ok: true, note: 'upstream reachable (plate not registered)' };
      }
      if (/Daily public lookup limit reached/i.test(text)) {
        return { ok: true, note: 'upstream reachable (daily quota reached)' };
      }
      return { ok: false, note: text.slice(0, 160) };
    },
  },
  {
    module: 'tilbud',
    label: 'Tilbudsaviser',
    tier: 'commercial',
    tool: 'tilbud_catalogs',
    args: { city: 'København', limit: 3 },
  },
  {
    module: 'love',
    label: 'Retsinformation',
    tier: 'official',
    tool: 'love_search',
    args: { query: 'lejeloven', limit: 2 },
  },
  {
    module: 'elpriser',
    label: 'Elpriser & CO2',
    tier: 'official',
    tool: 'elpriser_today',
    args: { area: 'DK2' },
  },
  {
    module: 'rema',
    label: 'REMA 1000',
    tier: 'commercial',
    tool: 'rema_search',
    args: { query: 'mælk', limit: 2 },
  },
  {
    module: 'cvr',
    label: 'CVR-register',
    tier: 'official',
    tool: 'cvr_lookup',
    args: { cvr: '24256790' },
  },
  {
    module: 'adresser',
    label: 'Adressevælger',
    tier: 'official',
    tool: 'dk_address_search',
    args: { query: 'Rentemestervej 8, 2400', limit: 2 },
  },
  {
    module: 'vejr',
    label: 'DMI Vejr',
    tier: 'official',
    tool: 'dk_weather',
    args: { place: 'København', days: 1 },
  },
  {
    module: 'hav',
    label: 'Hav & Vinterbadning',
    tier: 'official',
    tool: 'dk_sea_temp',
    args: { spot: 'Amager Strand' },
  },
  {
    module: 'luft',
    label: 'Luft & Pollen',
    tier: 'official',
    tool: 'dk_pollen_aqi',
    args: { place: 'København' },
  },
  {
    module: 'dr',
    label: 'DR Nyheder',
    tier: 'official',
    tool: 'dk_news',
    args: { section: 'allenyheder', limit: 3 },
  },
  {
    module: 'folketinget',
    label: 'Folketinget',
    tier: 'official',
    tool: 'ft_search_cases',
    args: { limit: 2 },
  },
  {
    module: 'dst',
    label: 'Danmarks Statistik',
    tier: 'official',
    tool: 'dst_search_tables',
    args: { query: 'befolkning', limit: 2 },
  },
  {
    module: 'kalender',
    label: 'Helligdage',
    tier: 'official',
    tool: 'dk_holidays',
    args: {},
  },
  {
    module: 'valuta',
    label: 'Valuta (ECB)',
    tier: 'official',
    tool: 'dk_currency_convert',
    args: { amount: 100, from: 'EUR', to: 'DKK' },
  },
  {
    module: 'svoemmehal',
    label: 'Svømmehaller',
    tier: 'commercial',
    tool: 'svoemmehal_search',
    args: { query: 'København', limit: 2 },
  },
  {
    module: 'priser',
    label: 'Danske Priser',
    tier: 'commercial',
    tool: 'priser_search',
    args: { query: 'airpods', limitPerSource: 2 },
  },
  {
    module: 'udinaturen',
    label: 'Udinaturen (Shelters)',
    tier: 'official',
    tool: 'udinaturen_search',
    args: { type: 'shelter', limit: 2 },
  },
  {
    module: 'arter',
    label: 'Arter.dk & Svampeatlas',
    tier: 'official',
    tool: 'arter_observations',
    args: { species: 'kantarel', limit: 2 },
  },
  {
    module: 'havne',
    label: 'Havneguide',
    tier: 'commercial',
    tool: 'havne_search',
    args: { query: 'Skagen', limit: 2 },
  },
  {
    module: 'broer',
    label: 'Broer & Færger',
    tier: 'official',
    tool: 'broer_status',
    args: {},
  },
  {
    module: 'findsmiley',
    label: 'FindSmiley (FVST)',
    tier: 'official',
    tool: 'smiley_search',
    args: { query: 'Lagkagehuset', limit: 2 },
    timeoutMs: 35_000,
  },
  {
    module: 'domme',
    label: 'Domsdatabasen',
    tier: 'official',
    tool: 'domme_search',
    args: { query: 'lejeloven', limit: 2 },
    timeoutMs: 22_000,
  },
  {
    module: 'statstidende',
    label: 'Statstidende',
    tier: 'official',
    tool: 'statstidende_latest',
    args: {},
  },
  {
    module: 'energi',
    label: 'Nettariffer & Fjernvarme',
    tier: 'official',
    tool: 'nettarif_lookup',
    args: { dsoOrCity: 'Radius' },
  },
  {
    module: 'medicin',
    label: 'Min.Medicin.dk',
    tier: 'commercial',
    tool: 'medicin_search',
    args: { query: 'Panodil', limit: 2 },
  },
  {
    module: 'bibliotek',
    label: 'Bibliotek.dk & eReolen',
    tier: 'official',
    tool: 'bibliotek_search',
    args: { query: 'Harry Potter', limit: 2 },
  },
  {
    module: 'udbud',
    label: 'Offentlige Udbud (TED)',
    tier: 'official',
    tool: 'udbud_search',
    args: { limit: 2 },
  },
  {
    module: 'auktioner',
    label: 'Bruun Rasmussen',
    tier: 'commercial',
    tool: 'auktion_search',
    args: { query: 'Wegner', limit: 2 },
  },
  {
    module: 'affald',
    label: 'Affald & Genbrugspladser',
    tier: 'official',
    tool: 'affald_sort',
    args: { item: 'mælkekarton' },
  },
];

export interface PublicToolSummary {
  name: string;
  description: string;
  inputSchema?: Record<string, unknown>;
}

let cachedPublicTools: PublicToolSummary[] | undefined;
let cachedPublicPrompts: string[] | undefined;

/** Dynamically query `createPublicServer()` via InMemoryTransport so discovery metadata never drifts. */
export async function listPublicTools(): Promise<PublicToolSummary[]> {
  if (cachedPublicTools) return cachedPublicTools;
  const server = createPublicServer();
  const client = new Client({ name: 'dk-mcp-introspect', version: VERSION });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    const res = await client.listTools();
    cachedPublicTools = res.tools.map((t) => ({
      name: t.name,
      description: t.description ?? '',
      inputSchema: t.inputSchema as Record<string, unknown> | undefined,
    }));
    return cachedPublicTools;
  } finally {
    await client.close().catch(() => undefined);
    await server.close().catch(() => undefined);
  }
}

/** Dynamically list public tool names from `createPublicServer()`. */
export async function listPublicToolNames(): Promise<string[]> {
  return (await listPublicTools()).map((t) => t.name);
}

/** Dynamically query `createPublicServer()` for registered MCP workflow prompts. */
export async function listPublicPromptNames(): Promise<string[]> {
  if (cachedPublicPrompts) return cachedPublicPrompts;
  const server = createPublicServer();
  const client = new Client({ name: 'dk-mcp-introspect', version: VERSION });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    const res = await client.listPrompts();
    cachedPublicPrompts = res.prompts.map((p) => p.name);
    return cachedPublicPrompts;
  } finally {
    await client.close().catch(() => undefined);
    await server.close().catch(() => undefined);
  }
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out after ${timeoutMs}ms (${label})`)), timeoutMs);
    timer.unref?.();
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

function extractText(content: unknown): string {
  if (!Array.isArray(content)) return '';
  return content
    .map((item) => (item && typeof item === 'object' && 'text' in item && typeof item.text === 'string' ? item.text : ''))
    .filter(Boolean)
    .join('\n');
}

export interface RunLiveChecksOptions {
  /** Only probe these module ids (default: all 34 public modules). */
  onlyModules?: string[];
  /** Per-probe timeout in milliseconds (default: 15000). */
  timeoutMs?: number;
  /** Max concurrent upstream calls (default: 4 to stay polite). */
  concurrency?: number;
}

/** Run read-only live probes across public modules through the real MCP tool pipeline. */
export async function runLiveChecks(opts: RunLiveChecksOptions = {}): Promise<LiveCheckReport> {
  const timeoutMs = opts.timeoutMs ?? 15_000;
  const concurrency = Math.max(1, opts.concurrency ?? 4);
  const filter = opts.onlyModules?.length ? new Set(opts.onlyModules.map((m) => m.toLowerCase())) : undefined;
  const probes = filter ? PUBLIC_PROBES.filter((p) => filter.has(p.module)) : PUBLIC_PROBES;

  const startedAt = Date.now();
  const server = createPublicServer();
  const client = new Client({ name: 'dk-mcp-healthcheck', version: VERSION });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);

  const results: ModuleCheckResult[] = new Array(probes.length);
  let cursor = 0;

  async function worker(): Promise<void> {
    while (true) {
      const idx = cursor++;
      const probe = probes[idx];
      if (!probe) return;
      const t0 = Date.now();
      try {
        const res = await withTimeout(
          client.callTool({ name: probe.tool, arguments: probe.args }),
          probe.timeoutMs ?? timeoutMs,
          probe.tool,
        );
        const text = extractText(res.content);
        const isError = Boolean(res.isError);
        const verdict = probe.validate
          ? probe.validate(text, isError)
          : {
              ok: !isError && text.trim().length > 20,
              note: isError ? text.slice(0, 180) : text.trim().length <= 20 ? `Short response: ${text.trim()}` : undefined,
            };
        results[idx] = {
          module: probe.module,
          label: probe.label,
          tier: probe.tier,
          tool: probe.tool,
          ok: verdict.ok,
          latencyMs: Date.now() - t0,
          ...(verdict.ok ? (verdict.note ? { note: verdict.note } : {}) : { error: verdict.note || 'Unexpected response' }),
        };
      } catch (e) {
        results[idx] = {
          module: probe.module,
          label: probe.label,
          tier: probe.tier,
          tool: probe.tool,
          ok: false,
          latencyMs: Date.now() - t0,
          error: (e as Error).message || String(e),
        };
      }
    }
  }

  try {
    await Promise.all(Array.from({ length: Math.min(concurrency, probes.length) }, () => worker()));
  } finally {
    await client.close().catch(() => undefined);
    await server.close().catch(() => undefined);
  }

  const modules: Record<string, ModuleCheckResult> = {};
  const tiers: Record<SourceTier, TierSummary> = {
    official: { total: 0, ok: 0, failed: 0 },
    commercial: { total: 0, ok: 0, failed: 0 },
  };
  let okCount = 0;
  for (const r of results) {
    modules[r.module] = r;
    const bucket = tiers[r.tier];
    bucket.total++;
    if (r.ok) {
      okCount++;
      bucket.ok++;
    } else {
      bucket.failed++;
    }
  }
  const total = results.length;
  const failed = total - okCount;

  return {
    status: failed === 0 ? 'ok' : 'degraded',
    version: VERSION,
    checkedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    summary: { total, ok: okCount, failed },
    tiers,
    modules,
  };
}

export interface RemoteEndpointCheckResult {
  url: string;
  ok: boolean;
  toolCount: number;
  missingTools: string[];
  latencyMs: number;
  error?: string;
}

/** Verify a deployed Streamable HTTP `/mcp` endpoint responds to `tools/list` with all expected tools. */
export async function checkRemoteMcpEndpoint(
  mcpUrl: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 15_000,
): Promise<RemoteEndpointCheckResult> {
  const t0 = Date.now();
  const expected = await listPublicToolNames();
  try {
    const res = await withTimeout(
      fetchImpl(mcpUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
        signal: AbortSignal.timeout(timeoutMs),
      }),
      timeoutMs,
      mcpUrl,
    );
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      return {
        url: mcpUrl,
        ok: false,
        toolCount: 0,
        missingTools: expected,
        latencyMs: Date.now() - t0,
        error: `HTTP ${res.status}`,
      };
    }
    const raw = await res.text();
    const dataLine = raw.split('\n').find((l) => l.startsWith('data: '));
    const parsed = JSON.parse(dataLine ? dataLine.slice(6) : raw) as {
      result?: { tools?: { name: string }[] };
    };
    const names = new Set((parsed.result?.tools ?? []).map((t) => t.name));
    const missing = expected.filter((n) => !names.has(n));
    return {
      url: mcpUrl,
      ok: missing.length === 0 && names.size > 0,
      toolCount: names.size,
      missingTools: missing,
      latencyMs: Date.now() - t0,
      ...(missing.length ? { error: `Missing tools: ${missing.join(', ')}` } : {}),
    };
  } catch (e) {
    const err = e as Error & { cause?: { code?: string; message?: string } };
    const causeDetail = err.cause?.code || err.cause?.message;
    const msg = err.message || String(e);
    return {
      url: mcpUrl,
      ok: false,
      toolCount: 0,
      missingTools: expected,
      latencyMs: Date.now() - t0,
      error: causeDetail ? `${msg} (${causeDetail})` : msg,
    };
  }
}

export interface StatusMonitorOptions {
  /** Refresh cadence in milliseconds (default: 12 hours). */
  intervalMs?: number;
  /** Delay before first background probe after start() (default: 5s). */
  initialDelayMs?: number;
  /** Custom probe runner (injectable for tests). */
  runProbe?: () => Promise<LiveCheckReport>;
  /** Seed initial report (useful in tests). */
  initialReport?: LiveCheckReport;
  log?: (msg: string) => void;
}

function pendingTierTotals(): Record<SourceTier, TierSummary> {
  const tiers: Record<SourceTier, TierSummary> = {
    official: { total: 0, ok: 0, failed: 0 },
    commercial: { total: 0, ok: 0, failed: 0 },
  };
  for (const p of PUBLIC_PROBES) tiers[p.tier].total++;
  return tiers;
}

/**
 * In-process cached background status monitor for `GET /status.json`.
 * Never blocks page loads or hammers upstream APIs on visitor traffic.
 */
export class StatusMonitor {
  private readonly intervalMs: number;
  private readonly initialDelayMs: number;
  private readonly runProbe: () => Promise<LiveCheckReport>;
  private readonly log: (msg: string) => void;
  private latest?: LiveCheckReport;
  private nextCheckAt?: number;
  private inflight?: Promise<LiveCheckReport>;
  private initialTimer?: ReturnType<typeof setTimeout>;
  private intervalTimer?: ReturnType<typeof setInterval>;

  constructor(opts: StatusMonitorOptions = {}) {
    this.intervalMs = opts.intervalMs ?? 12 * 60 * 60 * 1000;
    this.initialDelayMs = opts.initialDelayMs ?? 5_000;
    this.runProbe = opts.runProbe ?? (() => runLiveChecks({ concurrency: 3 }));
    this.log = opts.log ?? (() => undefined);
    this.latest = opts.initialReport;
  }

  getSnapshot(): StatusSnapshot {
    const intervalHours = Math.round((this.intervalMs / 3_600_000) * 10) / 10;
    if (!this.latest) {
      return {
        status: 'pending',
        version: VERSION,
        checkedAt: null,
        nextCheckAt: this.nextCheckAt ? new Date(this.nextCheckAt).toISOString() : null,
        intervalHours,
        summary: { total: PUBLIC_PROBES.length, ok: 0, failed: 0 },
        tiers: pendingTierTotals(),
        modules: {},
      };
    }
    return {
      status: this.latest.status,
      version: this.latest.version,
      checkedAt: this.latest.checkedAt,
      nextCheckAt: this.nextCheckAt ? new Date(this.nextCheckAt).toISOString() : null,
      intervalHours,
      summary: this.latest.summary,
      tiers: this.latest.tiers,
      modules: this.latest.modules,
    };
  }

  refreshNow(): Promise<LiveCheckReport> {
    if (this.inflight) return this.inflight;
    this.inflight = this.runProbe()
      .then((report) => {
        this.latest = report;
        this.nextCheckAt = Date.now() + this.intervalMs;
        this.log(
          `dk-mcp status probe: ${report.summary.ok}/${report.summary.total} public modules ok ` +
            `(official ${report.tiers.official.ok}/${report.tiers.official.total}, ` +
            `commercial ${report.tiers.commercial.ok}/${report.tiers.commercial.total}, ${report.durationMs}ms)`,
        );
        return report;
      })
      .finally(() => {
        this.inflight = undefined;
      });
    return this.inflight;
  }

  start(): void {
    if (this.initialTimer || this.intervalTimer) return;
    this.nextCheckAt = Date.now() + this.initialDelayMs;
    this.initialTimer = setTimeout(() => {
      this.initialTimer = undefined;
      void this.refreshNow().catch((e) => this.log(`dk-mcp status probe failed: ${(e as Error).message}`));
      this.intervalTimer = setInterval(() => {
        void this.refreshNow().catch((e) => this.log(`dk-mcp status probe failed: ${(e as Error).message}`));
      }, this.intervalMs);
      this.intervalTimer.unref?.();
    }, this.initialDelayMs);
    this.initialTimer.unref?.();
  }

  stop(): void {
    if (this.initialTimer) {
      clearTimeout(this.initialTimer);
      this.initialTimer = undefined;
    }
    if (this.intervalTimer) {
      clearInterval(this.intervalTimer);
      this.intervalTimer = undefined;
    }
  }
}

export function formatLiveReportText(report: LiveCheckReport): string {
  const lines: string[] = [
    `DK-MCP live check — ${report.summary.ok}/${report.summary.total} public modules OK ` +
      `(official ${report.tiers.official.ok}/${report.tiers.official.total}, ` +
      `commercial ${report.tiers.commercial.ok}/${report.tiers.commercial.total}, ${report.durationMs}ms, v${report.version})`,
    `Checked at: ${report.checkedAt}`,
    '',
  ];
  for (const probe of PUBLIC_PROBES) {
    const r = report.modules[probe.module];
    if (!r) continue;
    const mark = r.ok ? 'PASS' : 'FAIL';
    const tierTag = r.tier === 'official' ? 'OFF' : 'COM';
    const extra = r.error ? ` — ${r.error}` : r.note ? ` (${r.note})` : '';
    lines.push(`  [${mark}] [${tierTag}] ${r.module.padEnd(12)} ${r.tool.padEnd(22)} ${String(r.latencyMs).padStart(5)}ms${extra}`);
  }
  return lines.join('\n');
}
