/**
 * Official Tradera REST API v4 client (https://api.tradera.com/v4/).
 *
 * Authentication (App-level read-only, free via Tradera Developer Program at https://api.tradera.com/):
 *   - TRADERA_APP_ID   (integer application ID -> HTTP header X-App-Id)
 *   - TRADERA_APP_KEY  (GUID application key   -> HTTP header X-App-Key)
 *
 * Strictly read-only discovery, listing details, categories, and completed sold-item pricing.
 * Complies with Tradera Developer Terms: zero automated bidding, zero auction sniping.
 */

import { assertHttpsAllowedHost, setBoundedCache } from '../../core/http-guard.js';

const TRADERA_API_BASE = 'https://api.tradera.com/v4';
const TRADERA_WEB_BASE = 'https://www.tradera.com';
const TRADERA_HOST_RE = /(^|\.)tradera\.com$/i;
const TRADERA_IMAGE_HOST_RE = /(^|\.)tradera\.(?:com|net)$/i;

const SEARCH_CACHE_TTL_MS = 3 * 60_000;
const ITEM_CACHE_TTL_MS = 5 * 60_000;
const SOLD_CACHE_TTL_MS = 15 * 60_000;
const CATEGORIES_CACHE_TTL_MS = 24 * 60 * 60_000;

export type TraderaSortOrder =
  | 'relevance'
  | 'price_asc'
  | 'price_desc'
  | 'end_date_asc'
  | 'end_date_desc'
  | 'bids_desc'
  | 'bids_asc';

export type TraderaItemTypeFilter = 'all' | 'auction' | 'buy_now';
export type TraderaConditionFilter = 'all' | 'only_second_hand' | 'only_new';

const SORT_TO_API: Record<TraderaSortOrder, string> = {
  relevance: 'Relevance',
  price_asc: 'PriceAscending',
  price_desc: 'PriceDescending',
  end_date_asc: 'EndDateAscending',
  end_date_desc: 'EndDateDescending',
  bids_desc: 'BidsDescending',
  bids_asc: 'BidsAscending',
};

const ITEM_TYPE_TO_API: Record<Exclude<TraderaItemTypeFilter, 'all'>, string> = {
  auction: 'Auction',
  buy_now: 'PureBuyItNow',
};

const CONDITION_TO_API: Record<Exclude<TraderaConditionFilter, 'all'>, string> = {
  only_second_hand: 'OnlySecondHand',
  only_new: 'OnlyNew',
};

export interface TraderaSearchOptions {
  query: string;
  categoryId?: number;
  minPriceSek?: number;
  maxPriceSek?: number;
  itemType?: TraderaItemTypeFilter;
  condition?: TraderaConditionFilter;
  sort?: TraderaSortOrder;
  page?: number;
  limit?: number;
}

export interface TraderaSearchItem {
  id: number;
  title: string;
  url: string;
  itemType?: string;
  maxBidSek?: number;
  buyItNowSek?: number;
  nextBidSek?: number;
  bidCount?: number;
  endDate?: string;
  sellerAlias?: string;
  sellerRating?: number;
  thumbnailUrl?: string;
  hasBids?: boolean;
  isEnded?: boolean;
}

export interface TraderaSearchResult {
  totalItems: number;
  totalPages: number;
  items: TraderaSearchItem[];
  cached: boolean;
}

export interface TraderaItemDetail {
  id: number;
  title: string;
  url: string;
  description?: string;
  categoryId?: number;
  itemType?: string;
  maxBidSek?: number;
  openingBidSek?: number;
  buyItNowSek?: number;
  reservePriceSek?: number;
  reserveMet?: boolean;
  bidCount?: number;
  startDate?: string;
  endDate?: string;
  sellerId?: number;
  sellerAlias?: string;
  sellerRating?: number;
  sellerCity?: string;
  condition?: string;
  shippingOptions: Array<{ name: string; costSek?: number }>;
  imageUrls: string[];
  cached: boolean;
}

export interface TraderaSoldItem {
  id?: number;
  title: string;
  url?: string;
  finalPriceSek: number;
  bidCount?: number;
  itemType?: string;
  condition?: string;
  endDate?: string;
  imageUrl?: string;
}

export interface TraderaPriceStats {
  count: number;
  minSek: number;
  p25Sek: number;
  medianSek: number;
  p75Sek: number;
  maxSek: number;
}

export interface TraderaSoldPricesResult {
  items: TraderaSoldItem[];
  stats?: TraderaPriceStats;
  suggestion?: {
    medianSek?: number;
    minSek?: number;
    maxSek?: number;
    sampleSize?: number;
  };
  nextCursor?: string;
  soldFrom: string;
  cached: boolean;
}

export interface TraderaCategoryNode {
  id: number;
  name: string;
  path: string;
  isLeaf: boolean;
}

export class TraderaApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
  ) {
    super(message);
    this.name = 'TraderaApiError';
  }

  get isRateLimited(): boolean {
    return this.status === 429;
  }
}

/** Validate a Tradera listing ID or `https://www.tradera.com/item/...` URL and return the numeric item ID. */
export function parseTraderaItemId(idOrUrl: string | number): number {
  if (typeof idOrUrl === 'number') {
    if (!Number.isInteger(idOrUrl) || idOrUrl <= 0) {
      throw new Error(`Invalid Tradera item ID: ${idOrUrl}`);
    }
    return idOrUrl;
  }
  const raw = idOrUrl.trim();
  if (/^\d{4,15}$/.test(raw)) {
    return Number(raw);
  }
  const u = assertHttpsAllowedHost(raw, TRADERA_HOST_RE, 'Tradera');
  // Matches /item/<catId>/<itemId>/slug, /item/<itemId>/slug, or /item/<itemId>
  const m =
    u.pathname.match(/\/item\/\d+\/(\d{4,15})(?:\/|$)/i) ??
    u.pathname.match(/\/item\/(\d{4,15})(?:\/|$)/i) ??
    u.pathname.match(/\/(\d{6,15})(?:\/|$)/);
  if (!m?.[1]) {
    throw new Error(
      'Expected a numeric Tradera item ID (e.g. "567890") or a https://www.tradera.com/item/... URL.',
    );
  }
  return Number(m[1]);
}

/** Validate an untrusted Tradera listing URL via strict HTTPS + allowlisted host check. */
export function sanitizeTraderaUrl(rawUrl: string | undefined, fallback?: string): string | undefined {
  if (rawUrl) {
    try {
      return assertHttpsAllowedHost(rawUrl, TRADERA_HOST_RE, 'Tradera').href;
    } catch {
      // fall through to safe fallback
    }
  }
  return fallback;
}

function sanitizeTraderaImageUrl(rawUrl: string | undefined): string | undefined {
  if (!rawUrl) return undefined;
  try {
    return assertHttpsAllowedHost(rawUrl, TRADERA_IMAGE_HOST_RE, 'Tradera image').href;
  } catch {
    return undefined;
  }
}

/**
 * Strip HTML tags/entities from Tradera item descriptions into clean, safe plain text.
 * Output must still be treated strictly as untrusted seller data.
 */
export function stripTraderaHtml(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const text = raw
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
  return text || undefined;
}

/**
 * Normalize Tradera timestamps. Some v4 responses omit timezone offsets and return
 * Swedish local wall time (`Europe/Stockholm`); we preserve ISO strings and annotate
 * offset-less timestamps cleanly so callers never misinterpret them as UTC.
 */
export function normalizeTraderaTimestamp(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const s = raw.trim();
  if (!s) return undefined;
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(s)) return s;
  const m = s.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2})?/);
  if (m) return `${m[1]} ${m[2]} SE`;
  return s;
}

/** Compute percentile market stats (min, p25, median, p75, max) over positive SEK prices. */
export function computePriceStats(prices: number[]): TraderaPriceStats | undefined {
  const valid = prices.filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
  if (!valid.length) return undefined;
  const pick = (p: number): number => {
    const idx = (valid.length - 1) * p;
    const lo = Math.floor(idx);
    const hi = Math.ceil(idx);
    if (lo === hi) return Math.round(valid[lo]!);
    return Math.round(valid[lo]! + (valid[hi]! - valid[lo]!) * (idx - lo));
  };
  return {
    count: valid.length,
    minSek: Math.round(valid[0]!),
    p25Sek: pick(0.25),
    medianSek: pick(0.5),
    p75Sek: pick(0.75),
    maxSek: Math.round(valid[valid.length - 1]!),
  };
}

function asRecord(v: unknown): Record<string, unknown> | undefined {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

function asString(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
}

function asNumber(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() && Number.isFinite(Number(v))) return Number(v);
  return undefined;
}

function specifiedNumber(obj: Record<string, unknown>, field: string): number | undefined {
  const spec = obj[`${field}Specified`];
  if (spec === false) return undefined;
  const n = asNumber(obj[field]);
  return n !== undefined && n > 0 ? n : undefined;
}

export function isTraderaConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  const appId = (env.TRADERA_APP_ID ?? '').trim();
  const appKey = (env.TRADERA_APP_KEY ?? '').trim();
  return /^\d+$/.test(appId) && appKey.length >= 8;
}

export interface TraderaClientOptions {
  appId?: string | number;
  appKey?: string;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
}

export class TraderaClient {
  private readonly appId?: string;
  private readonly appKey?: string;
  private readonly fetchImpl: typeof fetch;
  private readonly searchCache = new Map<string, { at: number; value: TraderaSearchResult }>();
  private readonly itemCache = new Map<number, { at: number; value: TraderaItemDetail }>();
  private readonly soldCache = new Map<string, { at: number; value: TraderaSoldPricesResult }>();
  private categoriesCache?: { at: number; value: TraderaCategoryNode[] };

  constructor(opts: TraderaClientOptions = {}) {
    const env = opts.env ?? process.env;
    const rawId = opts.appId !== undefined ? String(opts.appId).trim() : (env.TRADERA_APP_ID ?? '').trim();
    const rawKey = opts.appKey !== undefined ? opts.appKey.trim() : (env.TRADERA_APP_KEY ?? '').trim();
    this.appId = rawId || undefined;
    this.appKey = rawKey || undefined;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  isConfigured(): boolean {
    return Boolean(this.appId && /^\d+$/.test(this.appId) && this.appKey && this.appKey.length >= 8);
  }

  private requireCredentials(): { appId: string; appKey: string } {
    if (!this.appId || !/^\d+$/.test(this.appId) || !this.appKey || this.appKey.length < 8) {
      throw new Error(
        'Tradera API credentials not configured. Register a free developer app at https://api.tradera.com/ and set TRADERA_APP_ID (integer) and TRADERA_APP_KEY (GUID) in your local MCP env.',
      );
    }
    return { appId: this.appId, appKey: this.appKey };
  }

  private async requestJson(
    method: 'GET' | 'POST',
    path: string,
    opts: { query?: URLSearchParams; body?: unknown } = {},
  ): Promise<unknown> {
    const { appId, appKey } = this.requireCredentials();
    const qs = opts.query?.toString();
    const url = `${TRADERA_API_BASE}${path}${qs ? `?${qs}` : ''}`;

    const headers: Record<string, string> = {
      accept: 'application/json',
      'x-app-id': appId,
      'x-app-key': appKey,
      'user-agent': 'dk-mcp/tradera-v4 (+https://dkmcp.dk)',
    };
    let body: string | undefined;
    if (method === 'POST') {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(opts.body ?? {});
    }

    const res = await this.fetchImpl(url, {
      method,
      headers,
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });

    const text = await res.text();
    let parsed: unknown;
    try {
      parsed = text ? JSON.parse(text) : undefined;
    } catch {
      parsed = undefined;
    }

    if (!res.ok) {
      const errObj = asRecord(asRecord(parsed)?.error);
      const code = asString(errObj?.code);
      const apiMsg = asString(errObj?.message);
      if (res.status === 401 || res.status === 403) {
        throw new TraderaApiError(
          `Tradera API rejected credentials (HTTP ${res.status}${code ? ` ${code}` : ''}). Check TRADERA_APP_ID and TRADERA_APP_KEY.`,
          res.status,
          code,
        );
      }
      if (res.status === 429) {
        throw new TraderaApiError(
          `Tradera API rate limit reached (HTTP 429${apiMsg ? `: ${apiMsg}` : ''}). Wait briefly and retry.`,
          429,
          code ?? 'TooManyRequests',
        );
      }
      throw new TraderaApiError(
        `Tradera API error (HTTP ${res.status}${code ? ` ${code}` : ''}${apiMsg ? `: ${apiMsg}` : ''})`,
        res.status,
        code,
      );
    }

    return parsed;
  }

  /** Search active Tradera listings via POST /v4/search/advanced (or GET /v4/search for basic queries). */
  async search(opts: TraderaSearchOptions): Promise<TraderaSearchResult> {
    const query = opts.query.trim();
    if (!query) throw new Error('Search query must not be empty.');

    const limit = Math.max(1, Math.min(50, opts.limit ?? 15));
    const page = Math.max(1, Math.min(20, opts.page ?? 1));
    const sort = opts.sort ?? 'relevance';
    const itemType = opts.itemType ?? 'all';
    const condition = opts.condition ?? 'all';

    const cacheKey = JSON.stringify({
      query,
      categoryId: opts.categoryId ?? 0,
      minPriceSek: opts.minPriceSek,
      maxPriceSek: opts.maxPriceSek,
      itemType,
      condition,
      sort,
      page,
      limit,
    });
    const hit = this.searchCache.get(cacheKey);
    if (hit && Date.now() - hit.at < SEARCH_CACHE_TTL_MS) {
      return { ...hit.value, cached: true };
    }

    const useAdvanced =
      opts.minPriceSek !== undefined ||
      opts.maxPriceSek !== undefined ||
      itemType !== 'all' ||
      condition !== 'all' ||
      limit > 25;

    let raw: unknown;
    if (useAdvanced) {
      const payload: Record<string, unknown> = {
        searchWords: query,
        categoryId: opts.categoryId ?? 0,
        pageNumber: page,
        itemsPerPage: Math.min(240, Math.max(limit, 20)),
        orderBy: SORT_TO_API[sort],
        itemStatus: 'Active',
      };
      if (opts.minPriceSek !== undefined) payload.priceMinimum = Math.max(0, Math.round(opts.minPriceSek));
      if (opts.maxPriceSek !== undefined) payload.priceMaximum = Math.max(0, Math.round(opts.maxPriceSek));
      if (itemType !== 'all') payload.itemType = ITEM_TYPE_TO_API[itemType];
      if (condition !== 'all') payload.itemCondition = CONDITION_TO_API[condition];
      raw = await this.requestJson('POST', '/search/advanced', { body: payload });
    } else {
      const qs = new URLSearchParams({
        query,
        categoryId: String(opts.categoryId ?? 0),
        pageNumber: String(page),
        orderBy: SORT_TO_API[sort],
      });
      raw = await this.requestJson('GET', '/search', { query: qs });
    }

    const obj = asRecord(raw) ?? {};
    const rawItems = Array.isArray(obj.items) ? obj.items : [];
    const items: TraderaSearchItem[] = [];
    for (const entry of rawItems) {
      const r = asRecord(entry);
      if (!r) continue;
      const id = asNumber(r.id) ?? asNumber(r.itemId);
      const title = asString(r.shortDescription) ?? asString(r.title);
      if (!id || !title) continue;

      const rawUrl = asString(r.itemUrl);
      const url = sanitizeTraderaUrl(rawUrl, `${TRADERA_WEB_BASE}/item/${id}`)!;

      const maxBidSek = specifiedNumber(r, 'maxBid');
      const buyItNowSek = specifiedNumber(r, 'buyItNowPrice');
      const nextBidSek = specifiedNumber(r, 'nextBid');

      items.push({
        id,
        title,
        url,
        itemType: asString(r.itemType),
        maxBidSek,
        buyItNowSek,
        nextBidSek,
        bidCount: asNumber(r.totalBids) ?? asNumber(r.bidCount),
        endDate: normalizeTraderaTimestamp(r.endDate),
        sellerAlias: asString(r.sellerAlias),
        sellerRating: asNumber(r.sellerDsrAverage),
        thumbnailUrl: sanitizeTraderaImageUrl(asString(r.thumbnailLink)),
        hasBids: typeof r.hasBids === 'boolean' ? r.hasBids : undefined,
        isEnded: typeof r.isEnded === 'boolean' ? r.isEnded : undefined,
      });
      if (items.length >= limit) break;
    }

    const value: TraderaSearchResult = {
      totalItems: asNumber(obj.totalNumberOfItems) ?? items.length,
      totalPages: asNumber(obj.totalNumberOfPages) ?? (items.length ? 1 : 0),
      items,
      cached: false,
    };
    setBoundedCache(this.searchCache, cacheKey, { at: Date.now(), value }, 64);
    return value;
  }

  /** Fetch full details for a single Tradera item via GET /v4/items/{itemId}. */
  async getItem(idOrUrl: string | number): Promise<TraderaItemDetail> {
    const id = parseTraderaItemId(idOrUrl);
    const hit = this.itemCache.get(id);
    if (hit && Date.now() - hit.at < ITEM_CACHE_TTL_MS) {
      return { ...hit.value, cached: true };
    }

    const raw = await this.requestJson('GET', `/items/${id}`);
    const obj = asRecord(raw);
    if (!obj) throw new Error(`Tradera item ${id} returned an empty response.`);

    const seller = asRecord(obj.seller);
    const rawUrl = asString(obj.itemLink) ?? asString(obj.itemUrl);
    const url = sanitizeTraderaUrl(rawUrl, `${TRADERA_WEB_BASE}/item/${id}`)!;

    const imageUrls: string[] = [];
    const rawImages = Array.isArray(obj.imageLinks)
      ? obj.imageLinks
      : Array.isArray(obj.detailedImageLinks)
        ? obj.detailedImageLinks
        : [];
    for (const img of rawImages) {
      const candidate =
        typeof img === 'string'
          ? img
          : asString(asRecord(img)?.url) ?? asString(asRecord(img)?.link);
      const safeImg = sanitizeTraderaImageUrl(candidate);
      if (safeImg) imageUrls.push(safeImg);
      if (imageUrls.length >= 10) break;
    }

    const shippingOptions: Array<{ name: string; costSek?: number }> = [];
    const rawShip = Array.isArray(obj.shippingOptions) ? obj.shippingOptions : [];
    for (const s of rawShip) {
      const sObj = asRecord(s);
      if (!sObj) continue;
      const name =
        asString(sObj.shippingProductName) ??
        asString(sObj.shippingOptionName) ??
        asString(sObj.name) ??
        (sObj.shippingOptionId !== undefined ? `Option #${sObj.shippingOptionId}` : undefined);
      if (!name) continue;
      shippingOptions.push({ name, costSek: asNumber(sObj.cost) });
    }

    // Condition may live in attributeValues.terms or top-level condition field
    let condition = asString(obj.condition);
    if (!condition) {
      const attrs = asRecord(obj.attributeValues);
      const terms = Array.isArray(attrs?.terms) ? attrs.terms : [];
      for (const t of terms) {
        const rec = asRecord(t);
        const name = asString(rec?.name)?.toLowerCase();
        const vals = Array.isArray(rec?.values) ? rec.values : [];
        if (name && /skick|condition/.test(name) && typeof vals[0] === 'string') {
          condition = vals[0];
          break;
        }
      }
    }

    const value: TraderaItemDetail = {
      id: asNumber(obj.id) ?? id,
      title: asString(obj.shortDescription) ?? asString(obj.title) ?? `Tradera item ${id}`,
      url,
      description: stripTraderaHtml(asString(obj.longDescription) ?? asString(obj.description)),
      categoryId: asNumber(obj.categoryId),
      itemType: asString(obj.itemType),
      maxBidSek: specifiedNumber(obj, 'maxBid'),
      openingBidSek: specifiedNumber(obj, 'openingBid'),
      buyItNowSek: specifiedNumber(obj, 'buyItNowPrice'),
      reservePriceSek: specifiedNumber(obj, 'reservePrice'),
      reserveMet: typeof obj.reservePriceReached === 'boolean' ? obj.reservePriceReached : undefined,
      bidCount: asNumber(obj.totalBids),
      startDate: normalizeTraderaTimestamp(obj.startDate),
      endDate: normalizeTraderaTimestamp(obj.endDate),
      sellerId: asNumber(seller?.id),
      sellerAlias: asString(seller?.alias),
      sellerRating: asNumber(seller?.totalRating),
      sellerCity: asString(seller?.city),
      condition,
      shippingOptions,
      imageUrls,
      cached: false,
    };

    setBoundedCache(this.itemCache, id, { at: Date.now(), value }, 128);
    return value;
  }

  /**
   * Query completed sold items via GET /v4/pricing/sold-items and compute real
   * sold-price percentiles (min, p25, median, p75, max) in SEK.
   * Optionally calls GET /v4/pricing/suggestion when a leaf categoryId is provided.
   */
  async getSoldPrices(opts: {
    query?: string;
    categoryId?: number;
    days?: number;
    limit?: number;
    includeSuggestion?: boolean;
  }): Promise<TraderaSoldPricesResult> {
    const query = opts.query?.trim();
    if (!query && !opts.categoryId) {
      throw new Error('Provide a search query (3-100 chars) and/or a Tradera categoryId.');
    }
    if (query && (query.length < 3 || query.length > 100)) {
      throw new Error('Tradera sold-items query must be between 3 and 100 characters.');
    }

    // Tradera limits soldFrom window: max 120 days with query, max 7 days without query
    const maxDays = query ? 120 : 7;
    const days = Math.max(1, Math.min(maxDays, opts.days ?? (query ? 60 : 7)));
    const soldFromDate = new Date(Date.now() - days * 86_400_000);
    const soldFrom = soldFromDate.toISOString().slice(0, 10);
    const limit = Math.max(1, Math.min(50, opts.limit ?? 20));

    const cacheKey = JSON.stringify({
      query: query ?? '',
      categoryId: opts.categoryId ?? 0,
      soldFrom,
      limit,
      includeSuggestion: Boolean(opts.includeSuggestion),
    });
    const hit = this.soldCache.get(cacheKey);
    if (hit && Date.now() - hit.at < SOLD_CACHE_TTL_MS) {
      return { ...hit.value, cached: true };
    }

    const qs = new URLSearchParams({ soldFrom });
    if (query) qs.set('query', query);
    if (opts.categoryId) qs.set('categoryId', String(opts.categoryId));

    const raw = await this.requestJson('GET', '/pricing/sold-items', { query: qs });
    const obj = asRecord(raw) ?? {};
    const rawItems = Array.isArray(obj.items)
      ? obj.items
      : Array.isArray(raw)
        ? raw
        : [];

    const allParsed: TraderaSoldItem[] = [];
    for (const entry of rawItems) {
      const r = asRecord(entry);
      if (!r) continue;
      const title = asString(r.title) ?? asString(r.shortDescription);
      const finalPriceSek = asNumber(r.finalPrice) ?? asNumber(r.price) ?? asNumber(r.soldPrice);
      if (!title || finalPriceSek === undefined || finalPriceSek <= 0) continue;
      const id = asNumber(r.itemId) ?? asNumber(r.id);
      const rawUrl = asString(r.itemUrl) ?? asString(r.url);
      const url = sanitizeTraderaUrl(rawUrl, id ? `${TRADERA_WEB_BASE}/item/${id}` : undefined);
      allParsed.push({
        id,
        title,
        url,
        finalPriceSek,
        bidCount: asNumber(r.bidCount) ?? asNumber(r.numberOfBids) ?? asNumber(r.totalBids),
        itemType: asString(r.itemType),
        condition: asString(r.condition),
        endDate: normalizeTraderaTimestamp(r.endDate ?? r.soldAt),
        imageUrl: sanitizeTraderaImageUrl(asString(r.imageUrl) ?? asString(r.thumbnailUrl)),
      });
    }

    // Compute stats across the full returned page (up to 500 sold comps), show most recent first
    const stats = computePriceStats(allParsed.map((i) => i.finalPriceSek));
    const recentItems = [...allParsed].reverse().slice(0, limit);

    let suggestion: TraderaSoldPricesResult['suggestion'];
    if (opts.includeSuggestion && query && opts.categoryId) {
      try {
        const sQs = new URLSearchParams({ query, categoryId: String(opts.categoryId) });
        const sRaw = asRecord(await this.requestJson('GET', '/pricing/suggestion', { query: sQs }));
        if (sRaw) {
          const medianSek = asNumber(sRaw.suggestedPrice) ?? asNumber(sRaw.medianPrice) ?? asNumber(sRaw.median);
          const minSek = asNumber(sRaw.minPrice) ?? asNumber(sRaw.lowPrice) ?? asNumber(asRecord(sRaw.priceRange)?.min);
          const maxSek = asNumber(sRaw.maxPrice) ?? asNumber(sRaw.highPrice) ?? asNumber(asRecord(sRaw.priceRange)?.max);
          const sampleSize = asNumber(sRaw.sampleSize) ?? asNumber(sRaw.count);
          if (medianSek !== undefined || minSek !== undefined || maxSek !== undefined) {
            suggestion = { medianSek, minSek, maxSek, sampleSize };
          }
        }
      } catch {
        // Non-leaf categories or rate-limit errors on suggestion should not fail sold-items results
      }
    }

    const value: TraderaSoldPricesResult = {
      items: recentItems,
      stats,
      suggestion,
      nextCursor: asString(obj.nextCursor),
      soldFrom,
      cached: false,
    };
    setBoundedCache(this.soldCache, cacheKey, { at: Date.now(), value }, 64);
    return value;
  }

  /** Fetch & flatten the Tradera category tree (cached 24 hours). */
  async getCategories(filterQuery?: string, limit = 40): Promise<{ categories: TraderaCategoryNode[]; cached: boolean }> {
    let nodes: TraderaCategoryNode[];
    let cached = false;

    if (this.categoriesCache && Date.now() - this.categoriesCache.at < CATEGORIES_CACHE_TTL_MS) {
      nodes = this.categoriesCache.value;
      cached = true;
    } else {
      const raw = await this.requestJson('GET', '/categories');
      const rootList = Array.isArray(raw)
        ? raw
        : Array.isArray(asRecord(raw)?.categories)
          ? (asRecord(raw)!.categories as unknown[])
          : [];
      nodes = [];
      const walk = (arr: unknown[], trail: string[], depth: number) => {
        if (depth > 32) return;
        for (const item of arr) {
          const r = asRecord(item);
          if (!r) continue;
          const id = asNumber(r.id);
          const name = asString(r.name);
          if (!id || !name) continue;
          const children = Array.isArray(r.childCategories)
            ? r.childCategories
            : Array.isArray(r.children)
              ? r.children
              : [];
          const nextTrail = [...trail, name];
          nodes.push({
            id,
            name,
            path: nextTrail.join(' > '),
            isLeaf: children.length === 0,
          });
          if (children.length) walk(children, nextTrail, depth + 1);
        }
      };
      walk(rootList, [], 0);
      if (nodes.length > 0) {
        this.categoriesCache = { at: Date.now(), value: nodes };
      }
    }

    const q = filterQuery?.trim().toLowerCase();
    const filtered = q
      ? nodes.filter((c) => c.path.toLowerCase().includes(q) || String(c.id) === q)
      : nodes.filter((c) => !c.path.includes(' > '));

    return { categories: filtered.slice(0, Math.max(1, Math.min(100, limit))), cached };
  }
}
