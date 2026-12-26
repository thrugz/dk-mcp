/**
 * Statstidende (Civilstyrelsen / Ministry of Justice) official Danish gazette client.
 * Fetches the live latest publication overview (bankruptcies/konkursboer, compulsory
 * auctions/tvangsauktioner, probate proklama, company notices) and official sections
 * directly from `https://www.statstidende.dk/api/...`.
 * Zero API key, zero login, zero PII.
 */

import { setBoundedCache, withTimeoutInit } from '../../core/http-guard.js';

const STATSTIDENDE_BASE = 'https://www.statstidende.dk';
const UA = 'dk-mcp/0.2 (+https://dkmcp.dk)';
const CACHE_TTL_MS = 15 * 60_000;

export interface StatstidendeMessageType {
  id: number;
  name: string;
  publicKey?: string;
}

export interface StatstidendeSection {
  id: number;
  name: string;
  messageTypes: StatstidendeMessageType[];
}

export interface StatstidendeEdition {
  date: string;
  number: number;
  fileId?: string;
  totalNotices: number;
  sections: { sectionId: number; sectionName: string; count: number; searchUrl: string }[];
  topMessageTypes: { name: string; count: number; sectionName?: string }[];
  editionUrl: string;
}

interface RawSection {
  id?: number;
  name?: string;
  messageTypes?: { id?: number; name?: string; publicKey?: string; isDisabled?: boolean }[];
}

interface RawLatestPublication {
  date?: string;
  number?: number;
  fileId?: string;
  sectionCounts?: Record<string, number | string>;
  topMessageTypeCounts?: { name?: string; count?: number; sectionId?: number }[];
}

export class StatstidendeClient {
  private cache = new Map<string, { at: number; value: unknown }>();

  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  private async fetchJson<T>(path: string): Promise<T> {
    const hit = this.cache.get(path);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value as T;

    const res = await this.fetchImpl(
      `${STATSTIDENDE_BASE}${path}`,
      withTimeoutInit({ headers: { 'user-agent': UA, accept: 'application/json' } }),
    );
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`Statstidende answered HTTP ${res.status}`);
    }
    const data: unknown = await res.json();
    if (data !== null && typeof data === 'object') {
      setBoundedCache(this.cache, path, { at: Date.now(), value: data }, 32);
    }
    return data as T;
  }

  async getSections(): Promise<StatstidendeSection[]> {
    const raw = await this.fetchJson<unknown>('/api/section');
    return (Array.isArray(raw) ? raw : [])
      .filter(
        (s): s is RawSection =>
          Boolean(s) && typeof s === 'object' && !Array.isArray(s) && typeof (s as RawSection).id === 'number' && typeof (s as RawSection).name === 'string',
      )
      .map((s) => ({
        id: s.id!,
        name: s.name!,
        messageTypes: (Array.isArray(s.messageTypes) ? s.messageTypes : [])
          .filter(
            (m): m is { id: number; name: string; publicKey?: string; isDisabled?: boolean } =>
              Boolean(m) &&
              typeof m === 'object' &&
              !Array.isArray(m) &&
              !m.isDisabled &&
              typeof m.id === 'number' &&
              typeof m.name === 'string',
          )
          .map((m) => ({ id: m.id, name: m.name, publicKey: m.publicKey })),
      }));
  }

  async getLatestEdition(): Promise<StatstidendeEdition> {
    const [pubRaw, sections] = await Promise.all([
      this.fetchJson<unknown>('/api/Publication/GetLatestPublication'),
      this.getSections(),
    ]);

    const pub =
      pubRaw && typeof pubRaw === 'object' && !Array.isArray(pubRaw)
        ? (pubRaw as RawLatestPublication)
        : {};
    const nameById = new Map(sections.map((s) => [s.id, s.name]));
    const date = (typeof pub.date === 'string' ? pub.date.slice(0, 10) : '') || 'ukendt dato';
    const sectionRows: StatstidendeEdition['sections'] = [];
    let totalNotices = 0;

    const sectionCounts =
      pub.sectionCounts && typeof pub.sectionCounts === 'object' && !Array.isArray(pub.sectionCounts)
        ? pub.sectionCounts
        : {};
    for (const [k, v] of Object.entries(sectionCounts)) {
      if (k === '$id') continue;
      const sectionId = Number(k);
      const count = typeof v === 'number' ? v : Number(v);
      if (!Number.isFinite(sectionId) || !Number.isFinite(count)) continue;
      totalNotices += count;
      sectionRows.push({
        sectionId,
        sectionName: nameById.get(sectionId) ?? `Sektion ${sectionId}`,
        count,
        searchUrl: `${STATSTIDENDE_BASE}/messages?s=${sectionId}`,
      });
    }
    sectionRows.sort((a, b) => b.count - a.count);

    const rawTop = Array.isArray(pub.topMessageTypeCounts) ? pub.topMessageTypeCounts : [];
    const topMessageTypes = rawTop
      .filter(
        (m): m is { name: string; count: number; sectionId?: number } =>
          Boolean(m) &&
          typeof m === 'object' &&
          !Array.isArray(m) &&
          typeof m.name === 'string' &&
          Boolean(m.name) &&
          typeof m.count === 'number' &&
          Number.isFinite(m.count),
      )
      .slice(0, 10)
      .map((m) => ({
        name: m.name,
        count: m.count,
        sectionName: typeof m.sectionId === 'number' ? nameById.get(m.sectionId) : undefined,
      }));

    return {
      date,
      number: typeof pub.number === 'number' && Number.isFinite(pub.number) ? pub.number : 0,
      fileId: typeof pub.fileId === 'string' ? pub.fileId : undefined,
      totalNotices,
      sections: sectionRows,
      topMessageTypes,
      editionUrl: `${STATSTIDENDE_BASE}/messages`,
    };
  }
}
