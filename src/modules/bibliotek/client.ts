/**
 * Bibliotek.dk & eReolen Danish national library catalog client via DBC OpenSearch API.
 * Searches all Danish public libraries (books, e-books/eReolen, audiobooks, films/Filmstriben,
 * board games, sheet music) with zero API key, zero login, zero PII.
 */

import { setBoundedCache, withTimeoutInit } from '../../core/http-guard.js';

const OPENSEARCH_URL = 'https://opensearch.addi.dk/b3.5_5.2/';
const UA = 'dk-mcp/0.2 (+https://dkmcp.dk)';
const CACHE_TTL_MS = 15 * 60_000;

export interface LibraryMaterial {
  pid: string;
  title: string;
  creators: string[];
  type?: string;
  year?: string;
  publisher?: string;
  subjects: string[];
  description?: string;
  url: string;
}

interface DbcVal {
  $?: string;
  '@'?: string;
  '@type'?: { $?: string };
}

interface DbcRecord {
  identifier?: DbcVal[];
  title?: DbcVal[];
  creator?: DbcVal[];
  contributor?: DbcVal[];
  type?: DbcVal[];
  date?: DbcVal[];
  publisher?: DbcVal[];
  subject?: DbcVal[];
  description?: DbcVal[];
}

function firstVal(arr?: DbcVal[]): string | undefined {
  if (!Array.isArray(arr)) return undefined;
  return arr.find((x) => typeof x?.$ === 'string' && x.$.trim())?.$?.trim();
}

function allVals(arr?: DbcVal[], max = 4): string[] {
  if (!Array.isArray(arr)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const x of arr) {
    const v = x?.$?.trim();
    if (!v || seen.has(v.toLowerCase())) continue;
    seen.add(v.toLowerCase());
    out.push(v);
    if (out.length >= max) break;
  }
  return out;
}

export function buildCqlQuery(query: string, materialType?: string): string {
  const tokens = query
    .replace(/["'()=/*?\\]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 8);
  if (!tokens.length) return '';
  const base = tokens.map((t) => `"${t}"`).join(' and ');
  if (!materialType || materialType === 'all') return base;
  const typeMap: Record<string, string> = {
    bog: 'term.type="bog"',
    ebog: 'term.type="ebog"',
    lydbog: 'term.type="lydbog"',
    film: 'term.type="film"',
    spil: 'term.type="spil"',
    musik: 'term.type="musik"',
  };
  const clause = Object.hasOwn(typeMap, materialType) ? typeMap[materialType] : undefined;
  return clause ? `(${base}) and ${clause}` : base;
}

export class BibliotekClient {
  private cache = new Map<string, { at: number; value: { hitCount: number; items: LibraryMaterial[] } }>();

  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  async search(opts: {
    query: string;
    materialType?: 'all' | 'bog' | 'ebog' | 'lydbog' | 'film' | 'spil' | 'musik';
    limit?: number;
  }): Promise<{ hitCount: number; items: LibraryMaterial[] }> {
    const cql = buildCqlQuery(opts.query, opts.materialType);
    if (!cql) return { hitCount: 0, items: [] };
    const limit = Math.min(Math.max(opts.limit ?? 8, 1), 20);
    const key = `${cql}:${limit}`;
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;

    const params = new URLSearchParams({
      action: 'search',
      query: cql,
      agency: '100200',
      profile: 'test',
      start: '1',
      stepValue: String(limit),
      outputType: 'json',
    });

    const res = await this.fetchImpl(
      `${OPENSEARCH_URL}?${params.toString()}`,
      withTimeoutInit({ headers: { 'user-agent': UA, accept: 'application/json' } }),
    );
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`DBC OpenSearch / Bibliotek.dk answered HTTP ${res.status}`);
    }
    const raw = (await res.json()) as {
      searchResponse?: {
        error?: { $?: string };
        result?: {
          hitCount?: { $?: string };
          searchResult?: { collection?: { object?: { record?: DbcRecord }[] } }[];
        };
      };
    } | null;
    const body = raw && typeof raw === 'object' ? raw : {};

    if (body.searchResponse?.error?.$) {
      throw new Error(`Bibliotek.dk search error: ${body.searchResponse.error.$}`);
    }

    const hitCount = Number.parseInt(body.searchResponse?.result?.hitCount?.$ ?? '0', 10) || 0;
    const items: LibraryMaterial[] = [];
    const results = Array.isArray(body.searchResponse?.result?.searchResult)
      ? body.searchResponse.result.searchResult
      : [];

    for (const sr of results) {
      const rec = sr?.collection?.object?.[0]?.record;
      if (!rec || typeof rec !== 'object') continue;
      const acId =
        (Array.isArray(rec.identifier) ? rec.identifier.find((i) => i?.['@'] === 'ac')?.$ : undefined) ??
        firstVal(rec.identifier) ??
        '';
      // PID format in DBC OpenSearch is "<faust>|<agency>", bibliotek.dk uses "work-of:<agency>-basis:<faust>"
      const parts = acId.split('|');
      const title = firstVal(rec.title) ?? 'Ukendt titel';
      const searchUrl =
        parts.length === 2 && parts[0] && parts[1]
          ? `https://bibliotek.dk/materiale/${encodeURIComponent(title.toLowerCase().replace(/[^a-z0-9]+/g, '-'))}/work-of%3A${encodeURIComponent(parts[1])}-basis%3A${encodeURIComponent(parts[0])}`
          : `https://bibliotek.dk/find?q.all=${encodeURIComponent(title)}`;
      const creators = allVals(rec.creator, 3);
      items.push({
        pid: acId,
        title,
        creators: creators.length ? creators : allVals(rec.contributor, 2),
        type: firstVal(rec.type),
        year: firstVal(rec.date),
        publisher: firstVal(rec.publisher),
        subjects: allVals(rec.subject, 4),
        description: firstVal(rec.description)?.slice(0, 220),
        url: searchUrl,
      });
    }

    const out = { hitCount, items };
    setBoundedCache(this.cache, key, { at: Date.now(), value: out }, 128);
    return out;
  }
}
