/**
 * Official Danish Parliament Open Data API (oda.ft.dk — OData, free, zero API key).
 */

const BASE = 'https://oda.ft.dk/api';

export interface FtCase {
  id: number;
  titel: string;
  titelkort?: string;
  nummer?: string;
  resume?: string;
  opdateringsdato?: string;
}

export interface FtActor {
  id: number;
  navn: string;
  fornavn?: string;
  efternavn?: string;
  biografi?: string;
}

export class FolketingetClient {
  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  async searchCases(query?: string, limit = 10): Promise<FtCase[]> {
    const top = Math.min(Math.max(limit, 1), 25);
    const params = [`$top=${top}`, `$orderby=opdateringsdato%20desc`];
    if (query?.trim()) {
      const safe = query.trim().replace(/'/g, "''");
      params.push(`$filter=${encodeURIComponent(`substringof('${safe}',titel)`)}`);
    }
    const res = await this.fetchImpl(`${BASE}/Sag?${params.join('&')}`, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`Folketinget ODA answered HTTP ${res.status}`);
    }
    const raw: unknown = await res.json();
    const value =
      raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as { value?: unknown }).value : undefined;
    return Array.isArray(value)
      ? value.filter((item): item is FtCase => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
      : [];
  }

  async searchPoliticians(name: string, limit = 10): Promise<FtActor[]> {
    const safe = name.trim().replace(/'/g, "''");
    const top = Math.min(Math.max(limit, 1), 25);
    const filter = encodeURIComponent(`substringof('${safe}',navn)`);
    const res = await this.fetchImpl(`${BASE}/Akt%C3%B8r?$top=${top}&$filter=${filter}`, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`Folketinget ODA answered HTTP ${res.status}`);
    }
    const raw: unknown = await res.json();
    const value =
      raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as { value?: unknown }).value : undefined;
    return Array.isArray(value)
      ? value.filter((item): item is FtActor => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
      : [];
  }
}
