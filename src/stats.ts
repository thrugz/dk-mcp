/**
 * Strictly zero-tracking public statistics + live "Denmark right now" pulse.
 *
 * Privacy invariants (enforced by design):
 *   - Only increments plain integers for allowlisted public tool names and /install.sh fetches.
 *   - Never inspects or stores tool arguments, search queries, IP addresses, user agents,
 *     cookies, sessions, or per-request timestamps.
 *   - Personal local modules (Bank, Aula, Holdsport, Nemlig, DBA seller) run strictly over
 *     local stdio and never touch this server.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { copenhagenYmd, currentCopenhagenHourDk, formatCopenhagenDateTime } from './core/format.js';
import { BoligClient } from './modules/bolig/client.js';
import { Http as DbaHttp } from './modules/dba/http.js';
import { filterComparable, priceStats } from './modules/dba/price.js';
import { search as searchDba } from './modules/dba/search.js';
import { ElpriserClient, findCheapestWindow } from './modules/elpriser/client.js';
import { KalenderClient, isoWeekNumber } from './modules/kalender/tools.js';
import { TilbudClient } from './modules/tilbud/client.js';
import { ValutaClient } from './modules/valuta/tools.js';

export type PublicModuleId =
  | 'dba'
  | 'theta'
  | 'elpriser'
  | 'cvr'
  | 'adresser'
  | 'vejr'
  | 'dr'
  | 'folketinget'
  | 'dst'
  | 'valuta'
  | 'kalender'
  | 'rema'
  | 'guloggratis'
  | 'hav'
  | 'luft'
  | 'bolig'
  | 'bil'
  | 'tilbud'
  | 'love'
  | 'svoemmehal'
  | 'priser'
  | 'udinaturen'
  | 'arter'
  | 'havne'
  | 'broer'
  | 'findsmiley'
  | 'domme'
  | 'statstidende'
  | 'energi'
  | 'medicin'
  | 'bibliotek'
  | 'udbud'
  | 'auktioner'
  | 'affald';

/** Explicit allowlist mapping all 66 public tools to their 34 modules. Arbitrary names are ignored. */
export const PUBLIC_TOOL_TO_MODULE: Readonly<Record<string, PublicModuleId>> = Object.freeze({
  dba_search: 'dba',
  dba_get_listing: 'dba',
  dba_filters: 'dba',
  dba_price_check: 'dba',
  theta_search: 'theta',
  theta_groups: 'theta',
  theta_get_post: 'theta',
  theta_events: 'theta',
  elpriser_today: 'elpriser',
  elpriser_cheapest: 'elpriser',
  elpriser_greenest: 'elpriser',
  cvr_lookup: 'cvr',
  cvr_search: 'cvr',
  dk_address_search: 'adresser',
  dk_address_details: 'adresser',
  dk_weather: 'vejr',
  dk_news: 'dr',
  ft_search_cases: 'folketinget',
  ft_search_politicians: 'folketinget',
  dst_search_tables: 'dst',
  dst_table_info: 'dst',
  dst_query_data: 'dst',
  dk_currency_convert: 'valuta',
  dk_holidays: 'kalender',
  rema_search: 'rema',
  gg_search: 'guloggratis',
  gg_get_listing: 'guloggratis',
  dk_sea_temp: 'hav',
  dk_pollen_aqi: 'luft',
  bolig_search: 'bolig',
  bolig_bbr: 'bolig',
  bolig_rentals: 'bolig',
  bolig_mortgage_rates: 'bolig',
  bil_lookup: 'bil',
  tilbud_search: 'tilbud',
  tilbud_catalogs: 'tilbud',
  love_search: 'love',
  love_read: 'love',
  svoemmehal_search: 'svoemmehal',
  svoemmehal_info: 'svoemmehal',
  priser_search: 'priser',
  priser_offers: 'priser',
  priser_product: 'priser',
  priser_mobil: 'priser',
  udinaturen_search: 'udinaturen',
  udinaturen_nearby: 'udinaturen',
  arter_observations: 'arter',
  arter_species: 'arter',
  havne_search: 'havne',
  havne_info: 'havne',
  broer_status: 'broer',
  smiley_search: 'findsmiley',
  smiley_lookup: 'findsmiley',
  domme_search: 'domme',
  domme_get: 'domme',
  statstidende_latest: 'statstidende',
  statstidende_sections: 'statstidende',
  nettarif_lookup: 'energi',
  fjernvarme_priser: 'energi',
  medicin_search: 'medicin',
  medicin_info: 'medicin',
  bibliotek_search: 'bibliotek',
  udbud_search: 'udbud',
  auktion_search: 'auktioner',
  affald_sort: 'affald',
  genbrugsplads_search: 'affald',
});

export interface PersistedCounters {
  since: string;
  totalToolCalls: number;
  installScriptFetches: number;
  byTool: Record<string, number>;
}

export interface ModuleShare {
  module: PublicModuleId;
  calls: number;
  sharePct: number;
}

export interface StatsCountersSnapshot {
  totalToolCalls: number;
  installScriptFetches: number;
  topModules: ModuleShare[];
  byModule: Partial<Record<PublicModuleId, number>>;
  byTool: Record<string, number>;
}

export interface DenmarkPulseSnapshot {
  updatedAt: string;
  copenhagenTime: string;
  week: number;
  nextHoliday?: {
    name: string;
    englishName: string;
    date: string;
    daysUntil: number;
  };
  elpriser?: {
    dk1?: number;
    dk2?: number;
    co2Dk2?: number;
    cheapest2h?: {
      startHourDk: string;
      endHourDk: string;
      avgDkkPerKwh: number;
      slots: { hourDk: string; dkkPerKwh: number }[];
    };
  };
  weather?: {
    city: string;
    tempC: number;
    windMs?: number;
  };
  seaTemp?: {
    spot: string;
    celsius: number;
    waveHeightM?: number;
  };
  mortgage?: {
    fixed30CouponPct: number;
    fixed30OfferPrice?: number;
    fKortPct?: number;
  };
  coffeeDeal?: {
    store: string;
    heading: string;
    priceDkk: number;
    offerCount: number;
  };
  dbaBike?: {
    query: string;
    medianDkk: number;
    count: number;
    total: number;
  };
  eurDkk?: number;
}

export interface PublicStatsResponse {
  privacy: string;
  since: string;
  startedAt: string;
  uptimeSeconds: number;
  persisted: boolean;
  counters: StatsCountersSnapshot;
  pulse?: DenmarkPulseSnapshot;
}

export interface PublicStatsOptions {
  statsFile?: string | null;
  startedAt?: Date;
  flushDelayMs?: number;
}

function defaultStatsFile(): string | null {
  if (process.env.DK_STATS_FILE !== undefined) {
    const trimmed = process.env.DK_STATS_FILE.trim();
    return trimmed || null;
  }
  // Automatically persist if a Coolify/Docker volume is mounted at /data
  if (existsSync('/data')) return '/data/dk-mcp-stats.json';
  return null;
}

function isSafeNonNegInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && Number.isSafeInteger(v);
}

export class PublicStatsStore {
  private readonly filePath: string | null;
  private readonly startedAt: Date;
  private readonly flushDelayMs: number;
  private since: string;
  private totalToolCalls = 0;
  private installScriptFetches = 0;
  private byTool = new Map<string, number>();
  private persisted = false;
  private flushTimer: NodeJS.Timeout | null = null;

  constructor(opts: PublicStatsOptions = {}) {
    this.startedAt = opts.startedAt ?? new Date();
    this.since = this.startedAt.toISOString();
    this.flushDelayMs = opts.flushDelayMs ?? 3000;
    this.filePath = opts.statsFile === undefined ? defaultStatsFile() : opts.statsFile;
    this.loadFromDisk();
  }

  private loadFromDisk(): void {
    if (!this.filePath) return;
    try {
      if (!existsSync(this.filePath)) {
        // Test writability lazily on first flush; mark persisted once write succeeds.
        return;
      }
      const raw = JSON.parse(readFileSync(this.filePath, 'utf8')) as Partial<PersistedCounters>;
      if (typeof raw.since === 'string' && !Number.isNaN(Date.parse(raw.since))) {
        this.since = raw.since;
      }
      if (isSafeNonNegInt(raw.installScriptFetches)) {
        this.installScriptFetches = raw.installScriptFetches;
      }
      let sum = 0;
      if (raw.byTool && typeof raw.byTool === 'object') {
        for (const [tool, count] of Object.entries(raw.byTool)) {
          if (Object.prototype.hasOwnProperty.call(PUBLIC_TOOL_TO_MODULE, tool) && isSafeNonNegInt(count) && count > 0) {
            this.byTool.set(tool, count);
            sum += count;
          }
        }
      }
      this.totalToolCalls = isSafeNonNegInt(raw.totalToolCalls) ? Math.max(raw.totalToolCalls, sum) : sum;
      this.persisted = true;
    } catch {
      // Corrupt or unreadable stats file must never break the public server.
    }
  }

  private scheduleFlush(): void {
    if (!this.filePath) return;
    if (this.flushDelayMs <= 0) {
      this.flushNow();
      return;
    }
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      this.flushNow();
    }, this.flushDelayMs);
    this.flushTimer.unref?.();
  }

  flushNow(): void {
    if (!this.filePath) return;
    try {
      mkdirSync(dirname(this.filePath), { recursive: true });
      const payload: PersistedCounters = {
        since: this.since,
        totalToolCalls: this.totalToolCalls,
        installScriptFetches: this.installScriptFetches,
        byTool: Object.fromEntries(this.byTool.entries()),
      };
      const tmp = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
      writeFileSync(tmp, JSON.stringify(payload, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
      renameSync(tmp, this.filePath);
      this.persisted = true;
    } catch {
      // Read-only filesystem or permission error: degrade silently to in-memory counters.
      this.persisted = false;
    }
  }

  /** Record a single anonymous tool tick if `toolName` is in the public allowlist. */
  recordToolCall(toolName: string): boolean {
    if (!Object.prototype.hasOwnProperty.call(PUBLIC_TOOL_TO_MODULE, toolName)) return false;
    this.totalToolCalls += 1;
    this.byTool.set(toolName, (this.byTool.get(toolName) ?? 0) + 1);
    this.scheduleFlush();
    return true;
  }

  /** Record a single anonymous fetch of GET /install.sh. */
  recordInstallFetch(): void {
    this.installScriptFetches += 1;
    this.scheduleFlush();
  }

  /** Extract allowlisted tool call names from a parsed JSON-RPC message or batch (never touches arguments). */
  recordFromJsonRpcBody(body: unknown): number {
    const items = Array.isArray(body) ? body.slice(0, 100) : [body];
    let recorded = 0;
    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      const msg = item as { method?: unknown; params?: unknown };
      if (msg.method !== 'tools/call') continue;
      if (!msg.params || typeof msg.params !== 'object') continue;
      const name = (msg.params as { name?: unknown }).name;
      if (typeof name === 'string' && this.recordToolCall(name)) {
        recorded += 1;
      }
    }
    return recorded;
  }

  snapshot(now: Date = new Date()): Omit<PublicStatsResponse, 'pulse'> {
    const byModule: Partial<Record<PublicModuleId, number>> = {};
    const byTool: Record<string, number> = {};
    for (const [tool, count] of this.byTool.entries()) {
      byTool[tool] = count;
      const mod = PUBLIC_TOOL_TO_MODULE[tool];
      if (mod) byModule[mod] = (byModule[mod] ?? 0) + count;
    }

    const total = this.totalToolCalls;
    const topModules: ModuleShare[] = (Object.entries(byModule) as [PublicModuleId, number][])
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 5)
      .map(([module, calls]) => ({
        module,
        calls,
        sharePct: total > 0 ? Math.round((calls / total) * 100) : 0,
      }));

    return {
      privacy:
        'Anonymous aggregate integers only. Zero IPs, zero queries, zero cookies, zero user tracking. Personal local modules never touch this server.',
      since: this.since,
      startedAt: this.startedAt.toISOString(),
      uptimeSeconds: Math.max(0, Math.floor((now.getTime() - this.startedAt.getTime()) / 1000)),
      persisted: this.persisted,
      counters: {
        totalToolCalls: total,
        installScriptFetches: this.installScriptFetches,
        topModules,
        byModule,
        byTool,
      },
    };
  }
}

export interface DenmarkPulseOptions {
  elpriser?: ElpriserClient;
  kalender?: KalenderClient;
  valuta?: ValutaClient;
  bolig?: BoligClient;
  tilbud?: TilbudClient;
  dbaHttp?: DbaHttp;
  fetchImpl?: typeof fetch;
  ttlMs?: number;
  timeoutMs?: number;
}

function daysBetweenYmd(fromYmd: string, toYmd: string): number {
  const a = Date.parse(`${fromYmd}T00:00:00Z`);
  const b = Date.parse(`${toYmd}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.max(0, Math.round((b - a) / 86_400_000));
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    t.unref?.();
    promise.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

const PULSE_EMPTY_RETRY_TTL_MS = 60_000;

export class DenmarkPulseService {
  private readonly elpriser: ElpriserClient;
  private readonly kalender: KalenderClient;
  private readonly valuta: ValutaClient;
  private readonly bolig: BoligClient;
  private readonly tilbud: TilbudClient;
  private readonly dbaHttp: DbaHttp;
  private readonly fetchImpl: typeof fetch;
  private readonly ttlMs: number;
  private readonly timeoutMs: number;
  private cached: { at: number; ttlMs: number; data: DenmarkPulseSnapshot } | null = null;
  private inflight: Promise<DenmarkPulseSnapshot> | null = null;

  constructor(opts: DenmarkPulseOptions = {}) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.elpriser = opts.elpriser ?? new ElpriserClient(this.fetchImpl);
    this.kalender = opts.kalender ?? new KalenderClient(this.fetchImpl);
    this.valuta = opts.valuta ?? new ValutaClient(this.fetchImpl);
    this.bolig = opts.bolig ?? new BoligClient(this.fetchImpl);
    this.tilbud = opts.tilbud ?? new TilbudClient(this.fetchImpl);
    this.dbaHttp =
      opts.dbaHttp ??
      new DbaHttp({
        fetchImpl: this.fetchImpl,
        minGapMs: opts.fetchImpl ? 0 : 1500,
        timeoutMs: opts.timeoutMs ?? 4000,
      });
    this.ttlMs = opts.ttlMs ?? 15 * 60_000;
    this.timeoutMs = opts.timeoutMs ?? 4000;
  }

  async get(now: Date = new Date()): Promise<DenmarkPulseSnapshot> {
    if (this.cached && now.getTime() - this.cached.at < this.cached.ttlMs) {
      return {
        ...this.cached.data,
        copenhagenTime: formatCopenhagenDateTime(now),
        week: isoWeekNumber(now).week,
      };
    }
    if (this.inflight) return this.inflight;
    this.inflight = this.refresh(now).finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  private async fetchJson<T>(url: string): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    timer.unref?.();
    try {
      const res = await this.fetchImpl(url, {
        headers: { accept: 'application/json' },
        signal: controller.signal,
      });
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        throw new Error(`HTTP ${res.status}`);
      }
      return (await res.json()) as T;
    } finally {
      clearTimeout(timer);
    }
  }

  private async refresh(now: Date): Promise<DenmarkPulseSnapshot> {
    const today = copenhagenYmd(now);
    const currentHour = currentCopenhagenHourDk(now);
    const year = Number(today.slice(0, 4)) || now.getUTCFullYear();
    const { week } = isoWeekNumber(now);

    const [dk2Res, co2Res, seaRes, weatherRes, holidayRes, eurRes, mortgageRes, coffeeRes, dbaRes] =
      await Promise.allSettled([
        withTimeout(this.elpriser.todayAndTomorrow('DK2', now), this.timeoutMs),
        withTimeout(
          this.fetchJson<{ records?: { CO2Emission?: number }[] }>(
            `https://api.energidataservice.dk/dataset/CO2EmisProg?start=${encodeURIComponent(currentHour.slice(0, 16))}&filter=${encodeURIComponent(JSON.stringify({ PriceArea: ['DK2'] }))}&sort=Minutes5DK%20ASC&limit=1`,
          ),
          this.timeoutMs,
        ),
        withTimeout(
          this.fetchJson<{ current?: { sea_surface_temperature?: number | null; wave_height?: number | null } }>(
            'https://marine-api.open-meteo.com/v1/marine?latitude=55.656&longitude=12.648&current=sea_surface_temperature,wave_height&timezone=Europe%2FCopenhagen',
          ),
          this.timeoutMs,
        ),
        withTimeout(
          this.fetchJson<{ current?: { temperature_2m?: number | null; wind_speed_10m?: number | null } }>(
            'https://api.open-meteo.com/v1/forecast?latitude=55.6761&longitude=12.5683&models=dmi_seamless&timezone=Europe%2FCopenhagen&wind_speed_unit=ms&current=temperature_2m,wind_speed_10m',
          ),
          this.timeoutMs,
        ),
        withTimeout(
          this.kalender.holidays(year).then(async (list) => {
            const hit = list.find((h) => h.date >= today);
            if (hit) return hit;
            const nextYear = await this.kalender.holidays(year + 1);
            return nextYear[0];
          }),
          this.timeoutMs,
        ),
        withTimeout(this.valuta.rates('EUR', ['DKK']), this.timeoutMs),
        withTimeout(this.bolig.getMortgageRates(), this.timeoutMs),
        withTimeout(this.tilbud.searchOffers({ query: 'kaffe', city: 'København', limit: 6 }), this.timeoutMs),
        withTimeout(searchDba(this.dbaHttp, { query: 'christianiacykel', tradeType: 'for_sale', page: 1 }), this.timeoutMs),
      ]);

    const snapshot: DenmarkPulseSnapshot = {
      updatedAt: now.toISOString(),
      copenhagenTime: formatCopenhagenDateTime(now),
      week,
    };

    const pickHour = (arr: { hourDk: string; dkkPerKwh: number }[]) =>
      arr.find((x) => x.hourDk === currentHour)?.dkkPerKwh ?? arr[0]?.dkkPerKwh;

    const dk2Series = dk2Res.status === 'fulfilled' ? dk2Res.value : [];
    const dk2 = dk2Series.length ? pickHour(dk2Series) : undefined;
    const cheapestWin = dk2Series.length
      ? (findCheapestWindow(dk2Series, 2, currentHour) ?? findCheapestWindow(dk2Series, 2))
      : undefined;
    const co2Raw = co2Res.status === 'fulfilled' ? co2Res.value.records?.[0]?.CO2Emission : undefined;
    const co2Dk2 = typeof co2Raw === 'number' && Number.isFinite(co2Raw) ? Math.round(co2Raw) : undefined;
    if (dk2 !== undefined || co2Dk2 !== undefined || cheapestWin) {
      snapshot.elpriser = {
        ...(dk2 !== undefined ? { dk2: Math.round(dk2 * 100) / 100 } : {}),
        ...(co2Dk2 !== undefined ? { co2Dk2 } : {}),
        ...(cheapestWin
          ? {
              cheapest2h: {
                startHourDk: cheapestWin.startHourDk,
                endHourDk: cheapestWin.endHourDk,
                avgDkkPerKwh: Math.round(cheapestWin.avgDkkPerKwh * 100) / 100,
                slots: cheapestWin.slots.map((s) => ({
                  hourDk: s.hourDk,
                  dkkPerKwh: Math.round(s.dkkPerKwh * 100) / 100,
                })),
              },
            }
          : {}),
      };
    }

    if (weatherRes.status === 'fulfilled') {
      const t = weatherRes.value.current?.temperature_2m;
      const w = weatherRes.value.current?.wind_speed_10m;
      if (typeof t === 'number' && Number.isFinite(t)) {
        snapshot.weather = {
          city: 'København',
          tempC: Math.round(t * 10) / 10,
          ...(typeof w === 'number' && Number.isFinite(w) ? { windMs: Math.round(w * 10) / 10 } : {}),
        };
      }
    }

    if (seaRes.status === 'fulfilled') {
      const c = seaRes.value.current?.sea_surface_temperature;
      const wh = seaRes.value.current?.wave_height;
      if (typeof c === 'number' && Number.isFinite(c)) {
        snapshot.seaTemp = {
          spot: 'Amager Strand',
          celsius: Math.round(c * 10) / 10,
          ...(typeof wh === 'number' && Number.isFinite(wh) ? { waveHeightM: Math.round(wh * 10) / 10 } : {}),
        };
      }
    }

    if (holidayRes.status === 'fulfilled' && holidayRes.value) {
      const h = holidayRes.value;
      snapshot.nextHoliday = {
        name: h.localName,
        englishName: h.name,
        date: h.date,
        daysUntil: daysBetweenYmd(today, h.date),
      };
    }

    if (eurRes.status === 'fulfilled') {
      const r = eurRes.value.rates.DKK;
      if (typeof r === 'number' && Number.isFinite(r)) {
        snapshot.eurDkk = Math.round(r * 10000) / 10000;
      }
    }

    if (mortgageRes.status === 'fulfilled') {
      const m = mortgageRes.value;
      const fixed30 = m.fixed.find((b) => b.tenorYears === 30 && !b.interestOnlyYears) ?? m.fixed[0];
      const fKort = m.floating[0];
      if (fixed30) {
        snapshot.mortgage = {
          fixed30CouponPct: Math.round(fixed30.couponPct * 100) / 100,
          ...(typeof fixed30.offerPrice === 'number' && Number.isFinite(fixed30.offerPrice)
            ? { fixed30OfferPrice: Math.round(fixed30.offerPrice * 100) / 100 }
            : {}),
          ...(fKort && Number.isFinite(fKort.couponPct)
            ? { fKortPct: Math.round(fKort.couponPct * 100) / 100 }
            : {}),
        };
      }
    }

    if (coffeeRes.status === 'fulfilled') {
      const priced = coffeeRes.value.offers
        .filter((o) => typeof o.pricing?.price === 'number' && Number.isFinite(o.pricing.price) && o.pricing.price > 0)
        .sort((a, b) => (a.pricing!.price! - b.pricing!.price!));
      const best = priced[0];
      if (best && typeof best.pricing?.price === 'number') {
        snapshot.coffeeDeal = {
          store: best.dealer?.name ?? 'Tilbud',
          heading: best.heading,
          priceDkk: Math.round(best.pricing.price * 100) / 100,
          offerCount: coffeeRes.value.offers.length,
        };
      }
    }

    if (dbaRes.status === 'fulfilled') {
      const { kept } = filterComparable(dbaRes.value.listings, { dropAccessories: true });
      const stats = priceStats(kept);
      if (stats) {
        snapshot.dbaBike = {
          query: 'christianiacykel',
          medianDkk: stats.median,
          count: stats.count,
          total: dbaRes.value.total,
        };
      }
    }

    const hasAnyPulseData = Boolean(
      snapshot.elpriser ||
        snapshot.weather ||
        snapshot.seaTemp ||
        snapshot.nextHoliday ||
        snapshot.eurDkk !== undefined ||
        snapshot.mortgage ||
        snapshot.coffeeDeal ||
        snapshot.dbaBike,
    );
    const effectiveTtlMs = hasAnyPulseData ? this.ttlMs : Math.min(this.ttlMs, PULSE_EMPTY_RETRY_TTL_MS);
    this.cached = { at: now.getTime(), ttlMs: effectiveTtlMs, data: snapshot };
    return snapshot;
  }
}
