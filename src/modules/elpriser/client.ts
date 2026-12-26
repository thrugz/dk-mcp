/**
 * Public Danish electricity spot prices via Energinet's official Energi Data Service API.
 * Uses the live `DayAheadPrices` dataset (which replaced `Elspotprices` in Oct 2025)
 * and aggregates 15-minute intervals into clean hourly DKK/kWh averages.
 * No API key, no login, zero PII — safe for both local use and hosted read-only mode.
 */

import { copenhagenYmd, currentCopenhagenHourDk } from '../../core/format.js';
import { setBoundedCache, withTimeoutInit } from '../../core/http-guard.js';

const ENDPOINT = 'https://api.energidataservice.dk/dataset/DayAheadPrices';
const CO2_ENDPOINT = 'https://api.energidataservice.dk/dataset/CO2EmisProg';
const CACHE_TTL_MS = 15 * 60_000;

export type PriceArea = 'DK1' | 'DK2';

export interface HourlyPrice {
  hourDk: string; // e.g. "2026-12-11T14:00:00"
  hourUtc: string;
  priceArea: PriceArea;
  dkkPerKwh: number;
  eurPerMwh?: number;
}

export interface HourlyCo2 {
  hourDk: string;
  gCo2: number;
}

interface ApiRecord {
  TimeUTC?: string;
  TimeDK?: string;
  PriceArea?: string;
  DayAheadPriceDKK?: number | null;
  DayAheadPriceEUR?: number | null;
}

interface CacheEntry {
  at: number;
  records: HourlyPrice[];
}

function addCalendarDays(ymd: string, delta: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + delta)).toISOString().slice(0, 10);
}

/** Aggregate 15-minute DayAheadPrices slots into hourly DKK/kWh averages. */
export function aggregateHourly(area: PriceArea, raw: ApiRecord[]): HourlyPrice[] {
  const buckets = new Map<string, { hourDk: string; hourUtc: string; sumDkk: number; sumEur: number; eurCount: number; count: number }>();
  for (const r of raw) {
    if (!r.TimeDK || typeof r.DayAheadPriceDKK !== 'number') continue;
    const hourDk = `${r.TimeDK.slice(0, 13)}:00:00`;
    const hourUtc = r.TimeUTC ? `${r.TimeUTC.slice(0, 13)}:00:00` : '';
    const bucketKey = hourUtc ? `${hourUtc}|${hourDk}` : hourDk;
    const b = buckets.get(bucketKey) ?? { hourDk, hourUtc, sumDkk: 0, sumEur: 0, eurCount: 0, count: 0 };
    b.sumDkk += r.DayAheadPriceDKK;
    if (typeof r.DayAheadPriceEUR === 'number') {
      b.sumEur += r.DayAheadPriceEUR;
      b.eurCount += 1;
    }
    b.count += 1;
    buckets.set(bucketKey, b);
  }
  return Array.from(buckets.values())
    .sort((a, b) => (a.hourUtc && b.hourUtc ? a.hourUtc.localeCompare(b.hourUtc) : a.hourDk.localeCompare(b.hourDk)))
    .map((b) => ({
      hourDk: b.hourDk,
      hourUtc: b.hourUtc,
      priceArea: area,
      dkkPerKwh: Math.round((b.sumDkk / b.count / 1000) * 1000) / 1000,
      eurPerMwh: b.eurCount ? Math.round((b.sumEur / b.eurCount) * 100) / 100 : undefined,
    }));
}

export class ElpriserClient {
  private cache = new Map<string, CacheEntry>();
  private co2Cache = new Map<string, { at: number; records: HourlyCo2[] }>();

  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  async fetchPrices(area: PriceArea, startDate: string, endDate: string): Promise<HourlyPrice[]> {
    const key = `${area}:${startDate}:${endDate}`;
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.records;

    const filter = JSON.stringify({ PriceArea: [area] });
    // 48 hours * 4 slots/hour = 192 slots max (+4 on fall-back DST)
    const url = `${ENDPOINT}?start=${encodeURIComponent(startDate)}&end=${encodeURIComponent(endDate)}&filter=${encodeURIComponent(filter)}&sort=TimeDK%20ASC&limit=250`;
    const res = await this.fetchImpl(url, withTimeoutInit({ headers: { accept: 'application/json' } }));
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`Energi Data Service answered HTTP ${res.status}`);
    }
    const body = (await res.json()) as { records?: unknown } | null;
    const rawRecords = Array.isArray(body?.records) ? (body.records as ApiRecord[]) : [];
    const records = aggregateHourly(area, rawRecords);
    if (records.length > 0) {
      setBoundedCache(this.cache, key, { at: Date.now(), records }, 64);
    }
    return records;
  }

  async todayAndTomorrow(area: PriceArea, now: Date = new Date()): Promise<HourlyPrice[]> {
    const start = copenhagenYmd(now);
    const end = addCalendarDays(start, 2);
    return this.fetchPrices(area, start, end);
  }

  async co2Prognosis(area: PriceArea, now: Date = new Date()): Promise<HourlyCo2[]> {
    const startHour = currentCopenhagenHourDk(now);
    const key = `${area}:${startHour}`;
    const hit = this.co2Cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.records;

    const filter = encodeURIComponent(JSON.stringify({ PriceArea: [area] }));
    const startParam = startHour.slice(0, 16);
    const url = `${CO2_ENDPOINT}?start=${encodeURIComponent(startParam)}&filter=${filter}&sort=Minutes5DK%20ASC&limit=144`;
    const res = await this.fetchImpl(url, withTimeoutInit({ headers: { accept: 'application/json' } }));
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`Energinet CO2EmisProg answered HTTP ${res.status}`);
    }
    const data = (await res.json()) as { records?: unknown } | null;
    const rawRecords = Array.isArray(data?.records)
      ? (data.records as { Minutes5DK?: string; Minutes5UTC?: string; CO2Emission?: number }[])
      : [];
    const buckets = new Map<string, { hourDk: string; hourUtc: string; sum: number; count: number }>();
    for (const r of rawRecords) {
      if (!r || typeof r !== 'object' || !r.Minutes5DK || typeof r.CO2Emission !== 'number' || !Number.isFinite(r.CO2Emission)) continue;
      const hourDk = `${r.Minutes5DK.slice(0, 13)}:00:00`;
      const hourUtc = r.Minutes5UTC ? `${r.Minutes5UTC.slice(0, 13)}:00:00` : '';
      const bucketKey = hourUtc ? `${hourUtc}|${hourDk}` : hourDk;
      const b = buckets.get(bucketKey) ?? { hourDk, hourUtc, sum: 0, count: 0 };
      b.sum += r.CO2Emission;
      b.count += 1;
      buckets.set(bucketKey, b);
    }
    const hourly = Array.from(buckets.values())
      .sort((a, b) => (a.hourUtc && b.hourUtc ? a.hourUtc.localeCompare(b.hourUtc) : a.hourDk.localeCompare(b.hourDk)))
      .map((b) => ({ hourDk: b.hourDk, gCo2: Math.round(b.sum / b.count) }));
    if (hourly.length > 0) {
      setBoundedCache(this.co2Cache, key, { at: Date.now(), records: hourly }, 32);
    }
    return hourly;
  }
}

export interface CheapestWindow {
  startHourDk: string;
  endHourDk: string;
  hours: number;
  avgDkkPerKwh: number;
  slots: HourlyPrice[];
}

function parseUtcHourMs(hourUtc: string): number {
  if (!hourUtc) return Number.NaN;
  const normalized = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(hourUtc) ? hourUtc : `${hourUtc}Z`;
  return Date.parse(normalized);
}

function isContiguousHour(prev: HourlyPrice, curr: HourlyPrice): boolean {
  const t1 = parseUtcHourMs(prev.hourUtc);
  const t2 = parseUtcHourMs(curr.hourUtc);
  if (Number.isFinite(t1) && Number.isFinite(t2)) {
    return t2 - t1 === 3_600_000;
  }
  return nextHourLabel(prev.hourDk) === curr.hourDk;
}

export function findCheapestWindow(prices: HourlyPrice[], hours: number, fromHourDk?: string): CheapestWindow | undefined {
  const filtered = fromHourDk ? prices.filter((p) => p.hourDk >= fromHourDk) : prices;
  if (filtered.length < hours || hours < 1) return undefined;
  let best: CheapestWindow | undefined;
  let bestRawAvg = Number.POSITIVE_INFINITY;
  for (let i = 0; i <= filtered.length - hours; i++) {
    const slots = filtered.slice(i, i + hours);
    let contiguous = true;
    for (let j = 1; j < slots.length; j++) {
      if (!isContiguousHour(slots[j - 1]!, slots[j]!)) {
        contiguous = false;
        break;
      }
    }
    if (!contiguous) continue;
    const rawAvg = slots.reduce((s, x) => s + x.dkkPerKwh, 0) / hours;
    if (!best || rawAvg < bestRawAvg) {
      const last = slots[slots.length - 1]!;
      bestRawAvg = rawAvg;
      best = {
        startHourDk: slots[0]!.hourDk,
        endHourDk: nextHourLabel(last.hourDk),
        hours,
        avgDkkPerKwh: Math.round(rawAvg * 1000) / 1000,
        slots,
      };
    }
  }
  return best;
}

export function nextHourLabel(hourDk: string): string {
  const m = hourDk.match(/^(\d{4}-\d\d-\d\d)T(\d\d):(\d\d)/);
  if (!m) return hourDk;
  const hRaw = Number(m[2]) + 1;
  const datePart = hRaw >= 24 ? addCalendarDays(m[1]!, 1) : m[1]!;
  const h = hRaw % 24;
  return `${datePart}T${String(h).padStart(2, '0')}:${m[3]}:00`;
}

export function formatHourShort(hourDk: string): string {
  const m = hourDk.match(/^(\d{4})-(\d\d)-(\d\d)T(\d\d:\d\d)/);
  return m ? `${m[3]}/${m[2]} ${m[4]}` : hourDk;
}

export function renderPrices(area: PriceArea, prices: HourlyPrice[]): string {
  if (!prices.length) return `No spot prices returned for ${area}.`;
  const vals = prices.map((p) => p.dkkPerKwh);
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
  const fmt = (n: number) => `${n.toFixed(2).replace('.', ',')} kr/kWh`;
  const lines = [
    `Spot prices for ${area} (${prices.length} hours, pure spot price excl. tariffs/VAT):`,
    `Min: ${fmt(min)} | Avg: ${fmt(avg)} | Max: ${fmt(max)}`,
    '',
    ...prices.map((p) => `- ${formatHourShort(p.hourDk)}: ${fmt(p.dkkPerKwh)}`),
  ];
  return lines.join('\n');
}
