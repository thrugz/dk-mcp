/**
 * Unified Danish retail & electronics price comparison client (zero login, zero API key).
 *
 * Covers four live Danish public sources in parallel:
 *   - Prisjagt.dk  (`https://prisjagt.dk/_internal/bff` GraphQL — indexes 100+ Danish shops
 *                   including Proshop, Komplett, Elgiganten, Power, CompuMail, Føniks, CDON)
 *   - Komplett.dk  (`https://www.komplett.dk/api/ucp/mcp` — official first-party UCP catalog API)
 *   - Elgiganten.dk (`https://www.elgiganten.dk/api/algolia/signed-api-key` + Algolia `commerce_b2c_OCDKELG`)
 *   - Power.dk     (`https://www.power.dk/api/v2/productlists` & `/api/v2/products`)
 *
 * All outbound calls use bounded timeouts, polite in-memory caching (5 min), and strict input validation.
 */

import { setBoundedCache } from '../../core/http-guard.js';

export const PRISER_SOURCES = ['prisjagt', 'komplett', 'elgiganten', 'power'] as const;
export type PriserSource = (typeof PRISER_SOURCES)[number];

export const PRISER_SOURCE_LABELS: Readonly<Record<PriserSource, string>> = Object.freeze({
  prisjagt: 'Prisjagt.dk',
  komplett: 'Komplett.dk',
  elgiganten: 'Elgiganten.dk',
  power: 'Power.dk',
});

const UA = 'dk-mcp/0.2 (+https://dkmcp.dk)';
const TIMEOUT_MS = 10_000;
const CACHE_TTL_MS = 5 * 60_000;
const CACHE_MAX = 120;

const PRISJAGT_BFF = 'https://prisjagt.dk/_internal/bff';
const PRISJAGT_ORIGIN = 'https://prisjagt.dk';
const KOMPLETT_UCP_MCP = 'https://www.komplett.dk/api/ucp/mcp';
const KOMPLETT_PROFILE = 'https://dkmcp.dk/.well-known/ucp';
const ELGIGANTEN_ORIGIN = 'https://www.elgiganten.dk';
const ELGIGANTEN_KEY_URL = `${ELGIGANTEN_ORIGIN}/api/algolia/signed-api-key`;
const ELGIGANTEN_ALGOLIA_APP_ID = 'Z0FL7R8UBH';
const ELGIGANTEN_ALGOLIA_INDEX = 'commerce_b2c_OCDKELG';
const ELGIGANTEN_ALGOLIA_URL = `https://${ELGIGANTEN_ALGOLIA_APP_ID}-dsn.algolia.net/1/indexes/*/queries`;
const POWER_ORIGIN = 'https://www.power.dk';

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,40}$/;

export interface PriserItem {
  source: PriserSource;
  id: string;
  title: string;
  brand?: string;
  priceDkk?: number;
  beforePriceDkk?: number;
  clubPriceDkk?: number;
  inStock?: boolean;
  stockText?: string;
  url: string;
  summary?: string;
  gtin?: string;
  modelNumber?: string;
  rating?: { average: number; count: number };
}

export interface PriserOffer {
  store: string;
  offerTitle?: string;
  priceExclShippingDkk?: number;
  priceInclShippingDkk?: number;
  inStock?: boolean;
  stockStatus?: string;
  url?: string;
}

export interface PriserOffersResult {
  id: string;
  title: string;
  brand?: string;
  category?: string;
  lowestPriceDkk?: number;
  url: string;
  offers: PriserOffer[];
}

export interface PriserProductDetail extends PriserItem {
  category?: string;
  description?: string;
  highlights?: string[];
  storeStockCount?: number;
  clickAndCollectCount?: number;
  offers?: PriserOffer[];
}

export interface PriserSearchResult {
  query: string;
  items: PriserItem[];
  sourceErrors: Partial<Record<PriserSource, string>>;
}

export interface PriserSearchOptions {
  sources?: readonly PriserSource[];
  minPrice?: number;
  maxPrice?: number;
  inStockOnly?: boolean;
  limitPerSource?: number;
}

/** Extract numeric Prisjagt product ID from either a bare integer/string or a prisjagt.dk URL. */
export function parsePrisjagtProductId(raw: string | number): number {
  if (typeof raw === 'number') {
    if (Number.isInteger(raw) && raw > 0) return raw;
    throw new Error('Prisjagt product ID must be a positive integer.');
  }
  const s = raw.trim();
  if (/^\d{1,12}$/.test(s)) {
    const n = Number.parseInt(s, 10);
    if (n > 0) return n;
  }
  const m = s.match(/[?&]p=(\d{1,12})\b/) || s.match(/\/p(\d{1,12})(?:[/?#]|$)/);
  if (m) {
    const n = Number.parseInt(m[1]!, 10);
    if (n > 0) return n;
  }
  throw new Error(`Could not parse Prisjagt product ID from "${raw}". Pass an ID from priser_search (e.g. 14604268) or a prisjagt.dk product URL.`);
}

/** Parse a UCP MCP JSON-RPC response that may arrive as SSE (`event: message\ndata: ...`) or plain JSON. */
export function parseUcpMcpPayload(rawText: string): Record<string, unknown> {
  const trimmed = rawText.trim();
  let envelope: unknown;
  if (trimmed.startsWith('{')) {
    envelope = JSON.parse(trimmed);
  } else {
    const dataLine = trimmed
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => /^data:\s*\{/.test(l));
    if (!dataLine) throw new Error('Komplett UCP returned an unreadable response.');
    envelope = JSON.parse(dataLine.replace(/^data:\s*/, ''));
  }
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
    throw new Error('Komplett UCP returned an invalid response.');
  }
  const obj = envelope as {
    error?: { message?: string };
    result?: { isError?: boolean; content?: { type?: string; text?: string }[] };
  };
  if (obj.error?.message) throw new Error(`Komplett UCP error: ${obj.error.message}`);
  const content = Array.isArray(obj.result?.content) ? obj.result.content : [];
  const text = content.find((c) => c && typeof c === 'object' && c.type === 'text' && typeof c.text === 'string')?.text;
  if (!text) throw new Error('Komplett UCP returned empty content.');
  if (obj.result?.isError) throw new Error(`Komplett UCP tool error: ${text.slice(0, 200)}`);
  const parsed = JSON.parse(text) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Komplett UCP returned an invalid JSON payload.');
  }
  return parsed as Record<string, unknown>;
}

/** Decode `validUntil=<unix_seconds>` from Elgiganten's base64 Algolia signed key, if present. */
export function parseAlgoliaKeyExpiryMs(apiKey: string): number | undefined {
  try {
    const decoded = Buffer.from(apiKey, 'base64').toString('utf8');
    const m = decoded.match(/validUntil=(\d{9,12})/);
    if (!m) return undefined;
    const sec = Number.parseInt(m[1]!, 10);
    return Number.isFinite(sec) ? sec * 1000 : undefined;
  } catch {
    return undefined;
  }
}

/** Strip simple HTML tags and collapse whitespace for safe plain-text display. */
export function stripHtml(raw: string | undefined, maxLen = 700): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|h[1-6]|li|div)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => {
      const code = Number.parseInt(h, 16);
      return Number.isFinite(code) && code >= 32 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, n: string) => {
      const code = Number.parseInt(n, 10);
      return Number.isFinite(code) && code >= 32 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&amp;/gi, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!cleaned) return undefined;
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1).trimEnd()}…` : cleaned;
}

function cleanKomplettUrl(raw: string | undefined, id: string): string {
  if (!raw) return `https://www.komplett.dk/product/${encodeURIComponent(id)}`;
  try {
    const u = new URL(raw);
    if (!/(^|\.)komplett\.dk$/i.test(u.hostname)) return `https://www.komplett.dk/product/${encodeURIComponent(id)}`;
    u.searchParams.delete('utm_source');
    u.searchParams.delete('utm_medium');
    u.searchParams.delete('utm_campaign');
    return u.href;
  } catch {
    return `https://www.komplett.dk/product/${encodeURIComponent(id)}`;
  }
}

function normalizePrisjagtUrl(pathName: string | undefined, id: string | number): string {
  if (pathName && pathName.startsWith('/')) return `${PRISJAGT_ORIGIN}${pathName}`;
  return `${PRISJAGT_ORIGIN}/product.php?p=${id}`;
}

function normalizePowerUrl(rawPath: string | undefined, id: string | number): string {
  if (!rawPath) return `${POWER_ORIGIN}/p-${id}/`;
  if (rawPath.startsWith('/')) return `${POWER_ORIGIN}${rawPath}`;
  try {
    const u = new URL(rawPath);
    if (u.origin === POWER_ORIGIN) return u.href;
  } catch {
    // fall through
  }
  return `${POWER_ORIGIN}/p-${id}/`;
}

function normalizeStockFromPrisjagt(status: string | undefined, statusText?: string): { inStock?: boolean; label?: string } {
  const s = (status ?? '').toLowerCase();
  if (s === 'in_stock') return { inStock: true, label: statusText?.trim() || 'På lager' };
  if (s === 'out_of_stock' || s === 'unavailable') return { inStock: false, label: statusText?.trim() || 'Ikke på lager' };
  if (s === 'incoming' || s === 'preorder') return { inStock: false, label: statusText?.trim() || 'Bestillingsvare' };
  return { inStock: undefined, label: statusText?.trim() || undefined };
}

function finitePositive(n: unknown): number | undefined {
  if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) return undefined;
  return n;
}

function oereToDkk(amount: unknown): number | undefined {
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) return undefined;
  return Math.round(amount) / 100;
}

interface CacheEntry<T> {
  at: number;
  value: T;
}

export class PriserClient {
  private readonly cache = new Map<string, CacheEntry<unknown>>();
  private elgigantenKey?: { key: string; expiresAt: number };
  private elgigantenKeyPromise?: Promise<string>;

  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  private getCached<T>(key: string): T | undefined {
    const hit = this.cache.get(key);
    if (!hit) return undefined;
    if (Date.now() - hit.at >= CACHE_TTL_MS) {
      this.cache.delete(key);
      return undefined;
    }
    return hit.value as T;
  }

  private setCached<T>(key: string, value: T): T {
    setBoundedCache(this.cache, key, { at: Date.now(), value }, CACHE_MAX);
    return value;
  }

  private async getElgigantenKey(forceRefresh = false): Promise<string> {
    if (!forceRefresh && this.elgigantenKey && Date.now() < this.elgigantenKey.expiresAt) {
      return this.elgigantenKey.key;
    }
    if (!forceRefresh && this.elgigantenKeyPromise) {
      return this.elgigantenKeyPromise;
    }
    const p = (async () => {
      const res = await this.fetchImpl(ELGIGANTEN_KEY_URL, {
        headers: {
          'user-agent': UA,
          accept: 'application/json',
          referer: `${ELGIGANTEN_ORIGIN}/`,
        },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        throw new Error(`Elgiganten signed key answered HTTP ${res.status}`);
      }
      const body = (await res.json()) as { apiKey?: unknown } | null;
      if (!body || typeof body !== 'object' || typeof body.apiKey !== 'string' || !body.apiKey) {
        throw new Error('Elgiganten did not return an Algolia search key.');
      }
      const parsedExp = parseAlgoliaKeyExpiryMs(body.apiKey);
      const expiresAt = parsedExp ? Math.max(Date.now() + 30_000, parsedExp - 60_000) : Date.now() + 10 * 60_000;
      this.elgigantenKey = { key: body.apiKey, expiresAt };
      return body.apiKey;
    })();
    this.elgigantenKeyPromise = p;
    try {
      return await p;
    } finally {
      if (this.elgigantenKeyPromise === p) this.elgigantenKeyPromise = undefined;
    }
  }

  private async queryElgigantenAlgolia(request: Record<string, unknown>): Promise<Record<string, unknown>[]> {
    const run = async (forceRefresh: boolean): Promise<Response> => {
      const apiKey = await this.getElgigantenKey(forceRefresh);
      return this.fetchImpl(ELGIGANTEN_ALGOLIA_URL, {
        method: 'POST',
        headers: {
          'user-agent': UA,
          'content-type': 'application/json',
          accept: 'application/json',
          'x-algolia-application-id': ELGIGANTEN_ALGOLIA_APP_ID,
          'x-algolia-api-key': apiKey,
          referer: `${ELGIGANTEN_ORIGIN}/`,
          origin: ELGIGANTEN_ORIGIN,
        },
        body: JSON.stringify({ requests: [{ indexName: ELGIGANTEN_ALGOLIA_INDEX, ...request }] }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    };

    let res = await run(false);
    if (res.status === 403) {
      await res.body?.cancel().catch(() => undefined);
      this.elgigantenKey = undefined;
      res = await run(true);
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`Elgiganten search answered HTTP ${res.status}`);
    }
    const data = (await res.json()) as { results?: { hits?: unknown }[] } | null;
    const firstHits = Array.isArray(data?.results) ? data.results[0]?.hits : undefined;
    return Array.isArray(firstHits)
      ? firstHits.filter((h): h is Record<string, unknown> => Boolean(h && typeof h === 'object' && !Array.isArray(h)))
      : [];
  }

  private async callPrisjagt<T>(query: string, variables: Record<string, unknown>): Promise<T> {
    const res = await this.fetchImpl(PRISJAGT_BFF, {
      method: 'POST',
      headers: {
        'user-agent': UA,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`Prisjagt.dk answered HTTP ${res.status}`);
    }
    const body = (await res.json()) as { data?: T; errors?: { message?: string }[] } | null;
    if (!body || typeof body !== 'object') {
      throw new Error('Prisjagt.dk returned empty response.');
    }
    if (!body.data && Array.isArray(body.errors) && body.errors.length) {
      throw new Error(`Prisjagt.dk GraphQL error: ${body.errors[0]?.message ?? 'unknown error'}`);
    }
    if (!body.data) throw new Error('Prisjagt.dk returned empty response.');
    return body.data;
  }

  private async callKomplettUcp(toolName: 'search_catalog' | 'get_product', catalogArgs: Record<string, unknown>): Promise<Record<string, unknown>> {
    const res = await this.fetchImpl(KOMPLETT_UCP_MCP, {
      method: 'POST',
      headers: {
        'user-agent': UA,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: toolName,
          arguments: {
            catalog: catalogArgs,
            meta: { ucp: { profile: KOMPLETT_PROFILE } },
          },
        },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`Komplett.dk UCP answered HTTP ${res.status}`);
    }
    return parseUcpMcpPayload(await res.text());
  }

  async searchPrisjagt(query: string, limit = 5): Promise<PriserItem[]> {
    const cacheKey = `pj:search:${query.toLowerCase()}:${limit}`;
    const hit = this.getCached<PriserItem[]>(cacheKey);
    if (hit) return hit;

    const data = await this.callPrisjagt<{
      newSearch?: {
        results?: {
          products?: {
            nodes?: {
              __typename?: string;
              productId?: number;
              name?: string;
              pathName?: string;
              priceSummary?: { regular?: number | null } | null;
            }[];
          };
        };
      };
    }>(
      `query SearchProducts($q: String!) {
        newSearch(query: $q) {
          results {
            products {
              nodes {
                __typename
                ... on Product {
                  productId: id
                  name
                  pathName
                  priceSummary { regular }
                }
              }
            }
          }
        }
      }`,
      { q: query },
    );

    const rawNodes = data.newSearch?.results?.products?.nodes;
    const nodes = Array.isArray(rawNodes) ? rawNodes : [];
    const items: PriserItem[] = [];
    for (const n of nodes) {
      if (!n || typeof n !== 'object' || n.__typename !== 'Product' || !n.productId || !n.name) continue;
      items.push({
        source: 'prisjagt',
        id: String(n.productId),
        title: n.name.trim(),
        priceDkk: finitePositive(n.priceSummary?.regular),
        url: normalizePrisjagtUrl(n.pathName, n.productId),
      });
      if (items.length >= limit) break;
    }
    return this.setCached(cacheKey, items);
  }

  async getPrisjagtOffers(productIdOrUrl: string | number): Promise<PriserOffersResult> {
    const id = parsePrisjagtProductId(productIdOrUrl);
    const cacheKey = `pj:offers:${id}`;
    const hit = this.getCached<PriserOffersResult>(cacheKey);
    if (hit) return hit;

    const data = await this.callPrisjagt<{
      product?: {
        id?: number;
        name?: string;
        pathName?: string;
        brand?: { name?: string | null } | null;
        category?: { name?: string | null } | null;
        priceSummary?: { regular?: number | null } | null;
        prices?: {
          nodes?: {
            name?: string | null;
            price?: { inclShipping?: number | null; exclShipping?: number | null } | null;
            store?: { id?: number | null; name?: string | null } | null;
            externalUri?: string | null;
            stock?: { status?: string | null; statusText?: string | null } | null;
          }[];
        };
      } | null;
    }>(
      `query ProductOffers($id: Int!) {
        product(id: $id) {
          id
          name
          pathName
          brand { name }
          category { name }
          priceSummary { regular }
          prices {
            nodes {
              name
              price { inclShipping exclShipping }
              store { id name }
              externalUri
              stock { status statusText }
            }
          }
        }
      }`,
      { id },
    );

    const prod = data.product;
    if (!prod || !prod.name) {
      throw new Error(`Prisjagt.dk product ${id} was not found.`);
    }

    const offers: PriserOffer[] = [];
    const rawOfferNodes = Array.isArray(prod.prices?.nodes) ? prod.prices.nodes : [];
    for (const o of rawOfferNodes) {
      if (!o || typeof o !== 'object') continue;
      const store = o.store?.name?.trim();
      if (!store) continue;
      const excl = finitePositive(o.price?.exclShipping);
      const incl = finitePositive(o.price?.inclShipping);
      if (excl === undefined && incl === undefined) continue;
      const stock = normalizeStockFromPrisjagt(o.stock?.status ?? undefined, o.stock?.statusText ?? undefined);
      offers.push({
        store,
        offerTitle: o.name?.trim() || undefined,
        priceExclShippingDkk: excl,
        priceInclShippingDkk: incl,
        inStock: stock.inStock,
        stockStatus: stock.label,
        url: o.externalUri && /^https:\/\//.test(o.externalUri) ? o.externalUri : undefined,
      });
    }

    offers.sort((a, b) => {
      const pa = a.priceExclShippingDkk ?? a.priceInclShippingDkk ?? Number.POSITIVE_INFINITY;
      const pb = b.priceExclShippingDkk ?? b.priceInclShippingDkk ?? Number.POSITIVE_INFINITY;
      return pa - pb;
    });

    const result: PriserOffersResult = {
      id: String(prod.id ?? id),
      title: prod.name.trim(),
      brand: prod.brand?.name?.trim() || undefined,
      category: prod.category?.name?.trim() || undefined,
      lowestPriceDkk: finitePositive(prod.priceSummary?.regular) ?? offers[0]?.priceExclShippingDkk ?? offers[0]?.priceInclShippingDkk,
      url: normalizePrisjagtUrl(prod.pathName, prod.id ?? id),
      offers,
    };
    return this.setCached(cacheKey, result);
  }

  async searchKomplett(query: string, opts: { limit?: number; minPrice?: number; maxPrice?: number } = {}): Promise<PriserItem[]> {
    const limit = Math.min(Math.max(opts.limit ?? 5, 1), 15);
    const cacheKey = `km:search:${query.toLowerCase()}:${limit}:${opts.minPrice ?? ''}:${opts.maxPrice ?? ''}`;
    const hit = this.getCached<PriserItem[]>(cacheKey);
    if (hit) return hit;

    const catalogArgs: Record<string, unknown> = {
      query,
      pagination: { limit },
    };
    if (opts.minPrice !== undefined || opts.maxPrice !== undefined) {
      const priceFilter: Record<string, number> = {};
      if (opts.minPrice !== undefined) priceFilter.min = Math.round(opts.minPrice * 100);
      if (opts.maxPrice !== undefined) priceFilter.max = Math.round(opts.maxPrice * 100);
      catalogArgs.filters = { price: priceFilter };
    }

    const payload = await this.callKomplettUcp('search_catalog', catalogArgs);
    const rawProducts = Array.isArray(payload.products) ? (payload.products as Record<string, unknown>[]) : [];
    const items: PriserItem[] = [];
    for (const p of rawProducts) {
      if (!p || typeof p !== 'object') continue;
      const id = String(p.id ?? '').trim();
      const title = typeof p.title === 'string' ? p.title.trim() : '';
      if (!id || !title) continue;
      const priceRange = p.price_range as { min?: { amount?: number } } | undefined;
      const listRange = p.list_price_range as { min?: { amount?: number } } | undefined;
      const variants = Array.isArray(p.variants) ? (p.variants as Record<string, unknown>[]) : [];
      const v0 = variants[0];
      const avail = v0?.availability as { available?: boolean; status?: string } | undefined;
      const barcodes = Array.isArray(v0?.barcodes) ? (v0.barcodes as { type?: string; value?: string }[]) : [];
      const gtin = barcodes.find((b) => b && b.type === 'GTIN' && b.value)?.value;
      const desc = p.description as { plain?: string } | undefined;
      const priceDkk = oereToDkk(priceRange?.min?.amount);
      const listPriceDkk = oereToDkk(listRange?.min?.amount);
      items.push({
        source: 'komplett',
        id,
        title,
        priceDkk,
        beforePriceDkk: listPriceDkk && priceDkk && listPriceDkk > priceDkk ? listPriceDkk : undefined,
        inStock: typeof avail?.available === 'boolean' ? avail.available : undefined,
        stockText: avail?.status === 'in_stock' ? 'På lager' : avail?.status === 'out_of_stock' ? 'Ikke på lager' : avail?.status,
        url: cleanKomplettUrl(typeof p.url === 'string' ? p.url : undefined, id),
        summary: desc?.plain?.trim() || undefined,
        gtin,
      });
      if (items.length >= limit) break;
    }
    return this.setCached(cacheKey, items);
  }

  async getKomplettProduct(rawId: string): Promise<PriserProductDetail> {
    const id = rawId.trim();
    if (!SAFE_ID_RE.test(id)) throw new Error(`Invalid Komplett.dk product ID: "${rawId}".`);
    const cacheKey = `km:prod:${id}`;
    const hit = this.getCached<PriserProductDetail>(cacheKey);
    if (hit) return hit;

    const payload = await this.callKomplettUcp('get_product', { id });
    const p =
      payload.product && typeof payload.product === 'object' && !Array.isArray(payload.product)
        ? (payload.product as Record<string, unknown>)
        : undefined;
    if (!p || typeof p.title !== 'string') throw new Error(`Komplett.dk product "${id}" not found.`);

    const variants = Array.isArray(p.variants) ? (p.variants as Record<string, unknown>[]) : [];
    const v0 = variants[0];
    const priceRange = p.price_range as { min?: { amount?: number } } | undefined;
    const listRange = p.list_price_range as { min?: { amount?: number } } | undefined;
    const priceDkk = oereToDkk((v0?.price as { amount?: number } | undefined)?.amount ?? priceRange?.min?.amount);
    const listPriceDkk = oereToDkk((v0?.list_price as { amount?: number } | undefined)?.amount ?? listRange?.min?.amount);
    const avail = v0?.availability as { available?: boolean; status?: string } | undefined;
    const barcodes = Array.isArray(v0?.barcodes) ? (v0.barcodes as { type?: string; value?: string }[]) : [];
    const gtin = barcodes.find((b) => b && b.type === 'GTIN' && b.value)?.value;
    const desc = p.description as { plain?: string; html?: string } | undefined;
    const categories = Array.isArray(p.categories) ? (p.categories as { value?: string; taxonomy?: string }[]) : [];
    const cat = categories.find((c) => c && c.taxonomy === 'merchant' && c.value?.includes('>'))?.value
      ?? categories.find((c) => c && c.value?.includes('>'))?.value;
    const ratingObj = p.rating as { average?: number; count?: number } | undefined;

    const detail: PriserProductDetail = {
      source: 'komplett',
      id: String(p.id ?? id),
      title: p.title.trim(),
      priceDkk,
      beforePriceDkk: listPriceDkk && priceDkk && listPriceDkk > priceDkk ? listPriceDkk : undefined,
      inStock: typeof avail?.available === 'boolean' ? avail.available : undefined,
      stockText: avail?.status === 'in_stock' ? 'På lager' : avail?.status === 'out_of_stock' ? 'Ikke på lager' : avail?.status,
      url: cleanKomplettUrl(typeof p.url === 'string' ? p.url : undefined, id),
      summary: desc?.plain?.trim() || undefined,
      description: stripHtml(desc?.html, 1000) || desc?.plain?.trim(),
      category: cat,
      gtin,
      rating:
        typeof ratingObj?.average === 'number' && typeof ratingObj?.count === 'number' && ratingObj.count > 0
          ? { average: ratingObj.average, count: ratingObj.count }
          : undefined,
    };
    return this.setCached(cacheKey, detail);
  }

  private mapElgigantenHit(h: Record<string, unknown>): PriserProductDetail | undefined {
    const id = String(h.objectID ?? '').trim();
    const title = typeof h.title === 'string' ? h.title.trim() : '';
    if (!id || !title) return undefined;
    const priceObj = h.price as { amount?: number } | undefined;
    const priceDkk = finitePositive(priceObj?.amount);
    const beforeRaw = finitePositive(h.beforePrice);
    const discountAmount = finitePositive(h.discountAmount);
    const beforePriceDkk =
      beforeRaw && priceDkk && beforeRaw > priceDkk
        ? beforeRaw
        : discountAmount && priceDkk
          ? priceDkk + discountAmount
          : undefined;
    const clubObj = h.customerClubPrice as { amount?: number } | number | undefined;
    const clubPriceDkk = finitePositive(typeof clubObj === 'number' ? clubObj : clubObj?.amount);
    const storesWithStock = Array.isArray(h.storesWithStock) ? h.storesWithStock.length : undefined;
    const buyableOnline = typeof h.isBuyableOnline === 'boolean' ? h.isBuyableOnline : undefined;
    const inStock = buyableOnline === true || (storesWithStock !== undefined && storesWithStock > 0) ? true : buyableOnline;
    const stockParts: string[] = [];
    if (buyableOnline === true) stockParts.push('Online på lager');
    else if (buyableOnline === false) stockParts.push('Ikke online');
    if (storesWithStock && storesWithStock > 0) stockParts.push(`${storesWithStock} varehuse`);
    const taxonomy = Array.isArray(h.productTaxonomy)
      ? (h.productTaxonomy as { name?: string }[]).map((t) => t?.name).filter(Boolean).join(' > ')
      : undefined;
    const gtinRaw = h.GTIN;
    const gtin = Array.isArray(gtinRaw) ? String(gtinRaw[0] ?? '') || undefined : typeof gtinRaw === 'string' ? gtinRaw : undefined;
    const url =
      typeof h.urlB2C === 'string' && h.urlB2C.startsWith(ELGIGANTEN_ORIGIN)
        ? h.urlB2C
        : `${ELGIGANTEN_ORIGIN}/product/${encodeURIComponent(id)}`;
    return {
      source: 'elgiganten',
      id,
      title,
      brand: typeof h.brand === 'string' ? h.brand.trim() : undefined,
      priceDkk,
      beforePriceDkk,
      clubPriceDkk: clubPriceDkk && priceDkk && clubPriceDkk < priceDkk ? clubPriceDkk : undefined,
      inStock,
      stockText: stockParts.length ? stockParts.join(' · ') : undefined,
      storeStockCount: storesWithStock,
      url,
      summary: typeof h.shortDescription === 'string' ? h.shortDescription.trim() || undefined : undefined,
      description: typeof h.shortDescription === 'string' ? h.shortDescription.trim() || undefined : undefined,
      category: taxonomy || undefined,
      modelNumber: typeof h.manufacturerArticleNumber === 'string' ? h.manufacturerArticleNumber.trim() || undefined : undefined,
      gtin,
    };
  }

  async searchElgiganten(query: string, opts: { limit?: number; minPrice?: number; maxPrice?: number } = {}): Promise<PriserItem[]> {
    const limit = Math.min(Math.max(opts.limit ?? 5, 1), 15);
    const cacheKey = `elg:search:${query.toLowerCase()}:${limit}:${opts.minPrice ?? ''}:${opts.maxPrice ?? ''}`;
    const hit = this.getCached<PriserItem[]>(cacheKey);
    if (hit) return hit;

    const numericFilters: string[] = [];
    if (opts.minPrice !== undefined) numericFilters.push(`price.amount>=${Math.floor(opts.minPrice)}`);
    if (opts.maxPrice !== undefined) numericFilters.push(`price.amount<=${Math.ceil(opts.maxPrice)}`);

    const hits = await this.queryElgigantenAlgolia({
      query,
      hitsPerPage: limit,
      ...(numericFilters.length ? { numericFilters } : {}),
      attributesToRetrieve: [
        'objectID',
        'title',
        'brand',
        'price',
        'beforePrice',
        'discountAmount',
        'customerClubPrice',
        'isBuyableOnline',
        'storesWithStock',
        'shortDescription',
        'manufacturerArticleNumber',
        'GTIN',
        'urlB2C',
        'productTaxonomy',
      ],
    });
    const items = hits.map((h) => this.mapElgigantenHit(h)).filter((x): x is PriserProductDetail => Boolean(x));
    return this.setCached(cacheKey, items);
  }

  async getElgigantenProduct(rawId: string): Promise<PriserProductDetail> {
    const id = rawId.trim();
    if (!SAFE_ID_RE.test(id)) throw new Error(`Invalid Elgiganten.dk product ID: "${rawId}".`);
    const cacheKey = `elg:prod:${id}`;
    const hit = this.getCached<PriserProductDetail>(cacheKey);
    if (hit) return hit;

    const hits = await this.queryElgigantenAlgolia({
      query: '',
      filters: `objectID:"${id}"`,
      hitsPerPage: 1,
    });
    const first = hits[0] ? this.mapElgigantenHit(hits[0]) : undefined;
    if (!first) throw new Error(`Elgiganten.dk product "${id}" not found.`);
    return this.setCached(cacheKey, first);
  }

  private mapPowerProduct(p: Record<string, unknown>): PriserProductDetail | undefined {
    const id = String(p.productId ?? '').trim();
    const title = typeof p.title === 'string' ? p.title.trim() : '';
    if (!id || !title) return undefined;
    const priceDkk = finitePositive(p.price);
    const stockCount = typeof p.stockCount === 'number' ? p.stockCount : 0;
    const storesStockCount = typeof p.storesStockCount === 'number' ? p.storesStockCount : 0;
    const cncCount = typeof p.clickNCollectStoreCount === 'number' ? p.clickNCollectStoreCount : 0;
    const canAddToCart = p.canAddToCart === true;
    const inStock = stockCount > 0 || storesStockCount > 0 || cncCount > 0 || canAddToCart;
    const stockParts: string[] = [];
    if (stockCount > 0) stockParts.push(`Online (${stockCount}+)`);
    else if (canAddToCart) stockParts.push('Online på lager');
    else stockParts.push('Ikke på netlager');
    if (cncCount > 0) stockParts.push(`Click & Collect i ${cncCount} butikker`);
    else if (storesStockCount > 0) stockParts.push(`${storesStockCount} butikker`);
    const highlights =
      typeof p.salesArguments === 'string'
        ? p.salesArguments
            .split(/\r?\n/)
            .map((s) => s.trim())
            .filter(Boolean)
        : undefined;
    const rev = p.productReview as { overallAverageRating?: number; overallTotalReviewCount?: number } | undefined;
    const rating =
      typeof rev?.overallAverageRating === 'number' && typeof rev?.overallTotalReviewCount === 'number' && rev.overallTotalReviewCount > 0
        ? { average: Math.round(rev.overallAverageRating * 10) / 10, count: rev.overallTotalReviewCount }
        : undefined;
    return {
      source: 'power',
      id,
      title,
      brand: typeof p.manufacturerName === 'string' ? p.manufacturerName.trim() : undefined,
      category: typeof p.categoryName === 'string' ? p.categoryName.trim() : undefined,
      priceDkk,
      inStock,
      stockText: stockParts.join(' · '),
      storeStockCount: storesStockCount,
      clickAndCollectCount: cncCount,
      url: normalizePowerUrl(typeof p.url === 'string' ? p.url : undefined, id),
      summary: typeof p.shortDescription === 'string' ? p.shortDescription.trim() || undefined : undefined,
      description: typeof p.shortDescription === 'string' ? p.shortDescription.trim() || undefined : undefined,
      highlights: highlights?.length ? highlights : undefined,
      modelNumber: typeof p.productManufactorIdentity === 'string' ? p.productManufactorIdentity.trim() || undefined : undefined,
      rating,
    };
  }

  async searchPower(query: string, opts: { limit?: number } = {}): Promise<PriserItem[]> {
    const limit = Math.min(Math.max(opts.limit ?? 5, 1), 15);
    const cacheKey = `pw:search:${query.toLowerCase()}:${limit}`;
    const hit = this.getCached<PriserItem[]>(cacheKey);
    if (hit) return hit;

    const qs = new URLSearchParams({ q: query, size: String(limit) });
    const res = await this.fetchImpl(`${POWER_ORIGIN}/api/v2/productlists?${qs}`, {
      headers: { 'user-agent': UA, accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`Power.dk answered HTTP ${res.status}`);
    }
    const data = (await res.json()) as { products?: unknown } | null;
    const rawProducts = Array.isArray(data?.products) ? data.products : [];
    const items = rawProducts
      .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object' && !Array.isArray(p)))
      .map((p) => this.mapPowerProduct(p))
      .filter((x): x is PriserProductDetail => Boolean(x))
      .slice(0, limit);
    return this.setCached(cacheKey, items);
  }

  async getPowerProduct(rawId: string): Promise<PriserProductDetail> {
    const id = rawId.trim();
    if (!/^\d{1,12}$/.test(id)) throw new Error(`Invalid Power.dk product ID: "${rawId}".`);
    const cacheKey = `pw:prod:${id}`;
    const hit = this.getCached<PriserProductDetail>(cacheKey);
    if (hit) return hit;

    const res = await this.fetchImpl(`${POWER_ORIGIN}/api/v2/products?ids=${id}`, {
      headers: { 'user-agent': UA, accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`Power.dk answered HTTP ${res.status}`);
    }
    const data = (await res.json()) as unknown;
    const first =
      Array.isArray(data) && data[0] && typeof data[0] === 'object' && !Array.isArray(data[0])
        ? this.mapPowerProduct(data[0] as Record<string, unknown>)
        : undefined;
    if (!first) throw new Error(`Power.dk product "${id}" not found.`);
    return this.setCached(cacheKey, first);
  }

  /** Search across all selected Danish price sources concurrently with graceful partial failures. */
  async search(query: string, opts: PriserSearchOptions = {}): Promise<PriserSearchResult> {
    const q = query.trim();
    if (q.length < 2) throw new Error('Search query must be at least 2 characters.');
    const sources: PriserSource[] = opts.sources?.length
      ? Array.from(new Set(opts.sources))
      : [...PRISER_SOURCES];
    const limitPerSource = Math.min(Math.max(opts.limitPerSource ?? 5, 1), 10);
    // Fetch a small buffer per source when client-side price/stock filtering is requested
    const fetchLimit =
      opts.minPrice !== undefined || opts.maxPrice !== undefined || opts.inStockOnly
        ? Math.min(limitPerSource * 2, 15)
        : limitPerSource;

    const jobs = sources.map(async (source): Promise<{ source: PriserSource; items: PriserItem[] }> => {
      let items: PriserItem[];
      switch (source) {
        case 'prisjagt':
          items = await this.searchPrisjagt(q, fetchLimit);
          break;
        case 'komplett':
          items = await this.searchKomplett(q, { limit: fetchLimit, minPrice: opts.minPrice, maxPrice: opts.maxPrice });
          break;
        case 'elgiganten':
          items = await this.searchElgiganten(q, { limit: fetchLimit, minPrice: opts.minPrice, maxPrice: opts.maxPrice });
          break;
        case 'power':
          items = await this.searchPower(q, { limit: fetchLimit });
          break;
      }
      if (opts.minPrice !== undefined) {
        items = items.filter((i) => i.priceDkk !== undefined && i.priceDkk >= opts.minPrice!);
      }
      if (opts.maxPrice !== undefined) {
        items = items.filter((i) => i.priceDkk !== undefined && i.priceDkk <= opts.maxPrice!);
      }
      if (opts.inStockOnly) {
        // Prisjagt search nodes do not carry per-store stock; keep them unless explicitly false
        items = items.filter((i) => i.inStock !== false);
      }
      return { source, items: items.slice(0, limitPerSource) };
    });

    const settled = await Promise.allSettled(jobs);
    const items: PriserItem[] = [];
    const sourceErrors: Partial<Record<PriserSource, string>> = {};
    for (let i = 0; i < settled.length; i++) {
      const s = sources[i]!;
      const res = settled[i]!;
      if (res.status === 'fulfilled') {
        items.push(...res.value.items);
      } else {
        sourceErrors[s] = res.reason instanceof Error ? res.reason.message : String(res.reason);
      }
    }

    if (items.length === 0 && Object.keys(sourceErrors).length === sources.length) {
      const summary = Object.entries(sourceErrors)
        .map(([src, msg]) => `${src}: ${msg}`)
        .join('; ');
      throw new Error(`All Danish price sources failed (${summary})`);
    }

    return { query: q, items, sourceErrors };
  }

  async getProduct(source: PriserSource, id: string): Promise<PriserProductDetail> {
    switch (source) {
      case 'komplett':
        return this.getKomplettProduct(id);
      case 'elgiganten':
        return this.getElgigantenProduct(id);
      case 'power':
        return this.getPowerProduct(id);
      case 'prisjagt': {
        const res = await this.getPrisjagtOffers(id);
        return {
          source: 'prisjagt',
          id: res.id,
          title: res.title,
          brand: res.brand,
          category: res.category,
          priceDkk: res.lowestPriceDkk,
          url: res.url,
          offers: res.offers,
        };
      }
    }
  }
}
