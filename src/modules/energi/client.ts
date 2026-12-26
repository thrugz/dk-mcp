/**
 * Danish grid tariffs (Energinet DatahubPricelist — Nettarif C) and
 * official district heating utility prices (Forsyningstilsynet Fjernvarmepriser CSV).
 * Zero API key, zero login, zero PII.
 */

import { copenhagenYmd } from '../../core/format.js';
import { assertHttpsAllowedHost, fetchWithRedirectGuard, setBoundedCache, withTimeoutInit } from '../../core/http-guard.js';

const DATAHUB_URL = 'https://api.energidataservice.dk/dataset/DatahubPricelist';
const FJERNVARME_INDEX_URL = 'https://forsyningstilsynet.dk/analyser-og-tal/forbrugerpriser/fjernvarmepriser';
const FJERNVARME_FALLBACK_CSV =
  'https://forsyningstilsynet.dk/Media/639298244210271194/statistik-om-fjernvarmepriser-august-2026-priser.csv';
const UA = 'dk-mcp/0.2 (+https://dkmcp.dk)';
const CACHE_TTL_MS = 60 * 60_000;

/** Common Danish electricity DSO (netselskab) aliases -> official Energinet ChargeOwner names. */
export const DSO_ALIASES: Record<string, string> = {
  radius: 'Radius Elnet A/S',
  koebenhavn: 'Radius Elnet A/S',
  københavn: 'Radius Elnet A/S',
  copenhagen: 'Radius Elnet A/S',
  frederiksberg: 'Radius Elnet A/S',
  nordhavn: 'Radius Elnet A/S',
  cerius: 'Cerius A/S',
  sjaelland: 'Cerius A/S',
  sjælland: 'Cerius A/S',
  n1: 'N1 A/S',
  jylland: 'N1 A/S',
  trefor: 'TREFOR El-net A/S',
  trekantomraadet: 'TREFOR El-net A/S',
  konstant: 'KONSTANT Net A/S',
  aarhus: 'KONSTANT Net A/S',
  dinel: 'Dinel A/S',
  vores: 'Vores Elnet A/S',
  fyn: 'Vores Elnet A/S',
  odense: 'Vores Elnet A/S',
  bornholm: 'TREFOR El-net Øst A/S',
  flow: 'Flow Elnet A/S',
  'nord energi': 'Nord Energi Net A/S',
  nordjylland: 'Nord Energi Net A/S',
  aalborg: 'N1 A/S',
  ravdex: 'RAVDEX A/S',
  elektrus: 'Elektrus A/S',
};

export interface GridTariffSchedule {
  chargeOwner: string;
  chargeTypeCode: string;
  note: string;
  description?: string;
  validFrom: string;
  validTo?: string;
  hourlyExclVat: number[]; // 24 elements, index 0 = 00:00–01:00
  hourlyInclVat: number[]; // +25% Danish moms
  lowDkkInclVat: number;
  highDkkInclVat: number;
  peakDkkInclVat: number;
}

export interface FjernvarmeUtility {
  pNummer: string;
  name: string;
  postcode: string;
  mwhPriceInclVat?: number;
  annualApartmentDkk?: number;
  annualHouseDkk?: number;
  change1yDkk?: number;
  change1yPct?: string;
  change3yDkk?: number;
  change3yPct?: string;
}

interface RawDatahubRecord {
  ChargeOwner?: string;
  ChargeTypeCode?: string;
  Note?: string;
  Description?: string;
  ValidFrom?: string;
  ValidTo?: string | null;
  [k: string]: unknown;
}

function parseDanishNumber(raw?: string): number | undefined {
  if (!raw) return undefined;
  const cleaned = raw.trim().replace(/\./g, '').replace(',', '.').replace(/[^\d.-]/g, '');
  if (!cleaned) return undefined;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : undefined;
}

export function parseFjernvarmeCsv(csv: string): FjernvarmeUtility[] {
  const lines = csv.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const out: FjernvarmeUtility[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i]!.split(';').map((c) => c.trim());
    if (cols.length < 6 || !cols[1]) continue;
    out.push({
      pNummer: cols[0] ?? '',
      name: cols[1]!,
      postcode: cols[2] ?? '',
      mwhPriceInclVat: parseDanishNumber(cols[3]),
      annualApartmentDkk: parseDanishNumber(cols[4]),
      annualHouseDkk: parseDanishNumber(cols[5]),
      change3yDkk: parseDanishNumber(cols[6]),
      change3yPct: cols[7] || undefined,
      change1yDkk: parseDanishNumber(cols[8]),
      change1yPct: cols[9] || undefined,
    });
  }
  return out;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function addCalendarDays(ymd: string, delta: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d! + delta));
  return dt.toISOString().slice(0, 10);
}

export function resolveDsoName(raw: string): string {
  const key = raw.trim().toLowerCase();
  if (Object.hasOwn(DSO_ALIASES, key)) return DSO_ALIASES[key]!;
  for (const [alias, owner] of Object.entries(DSO_ALIASES)) {
    const re = new RegExp(`(?<![a-zæøå0-9])${escapeRegExp(alias)}(?![a-zæøå0-9])`, 'i');
    if (re.test(key)) return owner;
  }
  return raw.trim();
}

export class EnergiClient {
  private tariffCache = new Map<string, { at: number; schedule: GridTariffSchedule }>();
  private tariffInflight = new Map<string, Promise<GridTariffSchedule | undefined>>();
  private varmeCache?: { at: number; sourceUrl: string; utilities: FjernvarmeUtility[] };
  private varmeInflight?: Promise<{ sourceUrl: string; utilities: FjernvarmeUtility[] }>;

  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  async lookupNettarif(dsoOrCity: string, now: Date = new Date()): Promise<GridTariffSchedule | undefined> {
    const owner = resolveDsoName(dsoOrCity);
    const today = copenhagenYmd(now);
    const tomorrow = addCalendarDays(today, 1);
    const key = `${owner}:${today}`;
    const hit = this.tariffCache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.schedule;

    const existing = this.tariffInflight.get(key);
    if (existing) return existing;

    const promise = (async (): Promise<GridTariffSchedule | undefined> => {
      const isResidential = (r: RawDatahubRecord) =>
        /DT_C_01|NETTARIF_C|C_01/i.test(r.ChargeTypeCode ?? '') ||
        /nettarif\s*c\b|c-kunde|privat|0,4\s*kv/i.test(`${r.Note ?? ''} ${r.Description ?? ''}`);
      const isActiveToday = (r: RawDatahubRecord) => {
        const from = (r.ValidFrom ?? '').slice(0, 10);
        if (!from) return false;
        const to = r.ValidTo ? r.ValidTo.slice(0, 10) : '9999-12-31';
        return from <= today && today < to;
      };

      const fetchRows = async (filterObj: Record<string, string[]>, limit: number): Promise<RawDatahubRecord[]> => {
        const url = `${DATAHUB_URL}?end=${encodeURIComponent(tomorrow)}&filter=${encodeURIComponent(JSON.stringify(filterObj))}&sort=ValidFrom%20DESC&limit=${limit}`;
        const res = await this.fetchImpl(
          url,
          withTimeoutInit({ headers: { 'user-agent': UA, accept: 'application/json' } }),
        );
        if (!res.ok) {
          await res.body?.cancel().catch(() => undefined);
          throw new Error(`Energinet DatahubPricelist answered HTTP ${res.status}`);
        }
        const body = (await res.json()) as { records?: unknown } | null;
        return Array.isArray(body?.records) ? (body.records as RawDatahubRecord[]) : [];
      };

      // Fast path (1 request): query common Danish residential Nettarif C note labels directly so
      // frequent commercial A/B rows (e.g. Radius weekend tariffs) cannot crowd out Nettarif C.
      const residentialNotes = [
        'Nettarif C',
        'Nettarif C time',
        'Nettarif C forbrug',
        'Nettarif C - timeafregnet',
        'Nettarif C (0,4 kV)',
        'Nettarif C skabelon',
      ];
      let records = await fetchRows({ ChargeOwner: [owner], ChargeType: ['D03'], Note: residentialNotes }, 30);
      let chosen =
        records.find((r) => isActiveToday(r) && typeof r.Price1 === 'number') ??
        records.find((r) => typeof r.Price1 === 'number');

      // Fallback for smaller DSOs that use a custom Note label for residential C tariffs.
      if (!chosen) {
        records = await fetchRows({ ChargeOwner: [owner], ChargeType: ['D03'] }, 200);
        chosen =
          records.find((r) => isResidential(r) && isActiveToday(r) && typeof r.Price1 === 'number') ??
          records.find((r) => isResidential(r) && typeof r.Price1 === 'number') ??
          records.find((r) => isActiveToday(r) && typeof r.Price1 === 'number') ??
          records.find((r) => typeof r.Price1 === 'number');
      }

      if (!chosen) {
        return undefined;
      }

      const hourlyExclVat: number[] = [];
      for (let h = 1; h <= 24; h++) {
        const v = chosen[`Price${h}`];
        const num = typeof v === 'number' && Number.isFinite(v) ? v : hourlyExclVat[hourlyExclVat.length - 1] ?? 0;
        hourlyExclVat.push(Math.round(num * 10000) / 10000);
      }
      const hourlyInclVat = hourlyExclVat.map((v) => Math.round(v * 1.25 * 1000) / 1000);
      const lowDkkInclVat = Math.min(...hourlyInclVat);
      const peakDkkInclVat = Math.max(...hourlyInclVat);
      const distinct = [...new Set(hourlyInclVat)].sort((a, b) => a - b);
      const highDkkInclVat = distinct.length >= 3 ? distinct[1]! : peakDkkInclVat;

      const schedule: GridTariffSchedule = {
        chargeOwner: chosen.ChargeOwner ?? owner,
        chargeTypeCode: chosen.ChargeTypeCode ?? 'D03',
        note: chosen.Note ?? 'Nettarif C',
        description: chosen.Description,
        validFrom: (chosen.ValidFrom ?? '').slice(0, 10),
        validTo: chosen.ValidTo ? chosen.ValidTo.slice(0, 10) : undefined,
        hourlyExclVat,
        hourlyInclVat,
        lowDkkInclVat,
        highDkkInclVat,
        peakDkkInclVat,
      };
      setBoundedCache(this.tariffCache, key, { at: Date.now(), schedule }, 64);
      return schedule;
    })();

    this.tariffInflight.set(key, promise);
    try {
      return await promise;
    } finally {
      if (this.tariffInflight.get(key) === promise) this.tariffInflight.delete(key);
    }
  }

  async loadFjernvarme(): Promise<{ sourceUrl: string; utilities: FjernvarmeUtility[] }> {
    if (this.varmeCache && Date.now() - this.varmeCache.at < CACHE_TTL_MS) {
      return { sourceUrl: this.varmeCache.sourceUrl, utilities: this.varmeCache.utilities };
    }
    if (this.varmeInflight) return this.varmeInflight;

    const promise = (async () => {
      const FORSYNING_HOST_RE = /^(?:www\.)?forsyningstilsynet\.dk$/i;
      let csvUrl = FJERNVARME_FALLBACK_CSV;
      try {
        const idxRes = await this.fetchImpl(
          FJERNVARME_INDEX_URL,
          withTimeoutInit({ headers: { 'user-agent': UA, accept: 'text/html' } }, 8000),
        );
        if (idxRes.ok) {
          const html = await idxRes.text();
          const m = html.match(/href="([^"]*fjernvarmepriser[^"]*-priser\.csv)"/i);
          if (m?.[1]) {
            const candidate = new URL(m[1], FJERNVARME_INDEX_URL).toString();
            assertHttpsAllowedHost(candidate, FORSYNING_HOST_RE, 'Forsyningstilsynet CSV');
            csvUrl = candidate;
          }
        } else {
          await idxRes.body?.cancel().catch(() => undefined);
        }
      } catch {
        // Fall back to known latest CSV URL
      }

      const { res: csvRes } = await fetchWithRedirectGuard(
        this.fetchImpl,
        csvUrl,
        { headers: { 'user-agent': UA, accept: 'text/csv,text/plain' } },
        { allowedHostPattern: FORSYNING_HOST_RE, label: 'Forsyningstilsynet CSV' },
      );
      if (!csvRes.ok) {
        await csvRes.body?.cancel().catch(() => undefined);
        throw new Error(`Forsyningstilsynet Fjernvarmepriser CSV answered HTTP ${csvRes.status}`);
      }
      const utilities = parseFjernvarmeCsv(await csvRes.text());
      if (utilities.length > 0) {
        this.varmeCache = { at: Date.now(), sourceUrl: csvUrl, utilities };
      }
      return { sourceUrl: csvUrl, utilities };
    })();

    this.varmeInflight = promise;
    try {
      return await promise;
    } finally {
      if (this.varmeInflight === promise) this.varmeInflight = undefined;
    }
  }

  async searchFjernvarme(opts: {
    query?: string;
    postcode?: string;
    sort?: 'match' | 'cheapest' | 'most_expensive';
    limit?: number;
  }): Promise<{ totalUtilities: number; medianHouseDkk?: number; sourceUrl: string; items: FjernvarmeUtility[] }> {
    const { sourceUrl, utilities } = await this.loadFjernvarme();
    const limit = Math.min(Math.max(opts.limit ?? 10, 1), 25);

    const housePrices = utilities
      .map((u) => u.annualHouseDkk)
      .filter((n): n is number => typeof n === 'number' && n > 0)
      .sort((a, b) => a - b);
    const medianHouseDkk = housePrices.length ? housePrices[Math.floor(housePrices.length / 2)] : undefined;

    const q = opts.query?.trim().toLowerCase() ?? '';
    const pc = opts.postcode?.replace(/\D/g, '').slice(0, 4) ?? '';

    let filtered = utilities.filter((u) => {
      if (pc && u.postcode !== pc) return false;
      if (q && !`${u.name} ${u.postcode}`.toLowerCase().includes(q)) return false;
      return true;
    });

    if (opts.sort === 'cheapest') {
      filtered = [...filtered].sort((a, b) => (a.annualHouseDkk ?? 9e9) - (b.annualHouseDkk ?? 9e9));
    } else if (opts.sort === 'most_expensive') {
      filtered = [...filtered].sort((a, b) => (b.annualHouseDkk ?? 0) - (a.annualHouseDkk ?? 0));
    }

    return { totalUtilities: utilities.length, medianHouseDkk, sourceUrl, items: filtered.slice(0, limit) };
  }
}
