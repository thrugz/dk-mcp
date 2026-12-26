/**
 * Public read-only client for GulogGratis.dk (Danish classifieds marketplace).
 * Reads standard Schema.org JSON-LD (ItemList / Product) from public pages with
 * a polite 1.5 s minimum gap and 5-minute cache. Personal, low-volume use only.
 */

import { assertHttpsAllowedHost, fetchWithRedirectGuard, readTextBounded, setBoundedCache } from '../../core/http-guard.js';

const BASE = 'https://www.guloggratis.dk';
const GG_HOST_RE = /^(?:www\.)?guloggratis\.dk$/;
const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
export const MAX_GG_HTML_BYTES = 2 * 1024 * 1024;
const MAX_GG_CACHE_ENTRIES = 50;
const MAX_GG_RATE_WAIT_MS = 10_000;

export interface GgListing {
  name: string;
  url: string;
  price?: number;
  currency: string;
  condition?: string;
  image?: string;
}

export interface GgListingDetail extends GgListing {
  description?: string;
  location?: string;
}

function extractJsonLd(html: string): unknown[] {
  const out: unknown[] = [];
  for (const m of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const parsed = JSON.parse(m[1]!) as unknown;
      if (Array.isArray(parsed)) {
        for (const el of parsed) {
          if (el !== null && typeof el === 'object') out.push(el);
        }
      } else if (parsed !== null && typeof parsed === 'object') {
        out.push(parsed);
      }
    } catch {
      // ignore malformed ld+json block
    }
  }
  return out;
}

function friendlyCondition(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  if (/NewCondition/i.test(raw)) return 'Ny';
  if (/UsedCondition/i.test(raw)) return 'Brugt';
  if (/RefurbishedCondition/i.test(raw)) return 'Istandsat';
  return raw;
}

export function assertPublicGgListingUrl(rawUrl: string): URL {
  const u = assertHttpsAllowedHost(rawUrl, GG_HOST_RE, 'GulogGratis', BASE);
  const rawPath = rawUrl.trim().replace(/^https?:\/\/[^/?#]*/i, '').split(/[?#]/)[0] ?? '';
  let decodedRawPath: string;
  let decodedPath: string;
  try {
    decodedRawPath = decodeURIComponent(rawPath);
    decodedPath = decodeURIComponent(u.pathname);
  } catch {
    throw new Error('Invalid GulogGratis.dk listing URL path encoding.');
  }
  const candidates = [rawPath, decodedRawPath, u.pathname, decodedPath];
  if (
    candidates.some(
      (p) =>
        p.includes('..') ||
        p.includes('\\') ||
        /(?:^|\/)(?:api|admin)(?:\/|$)/i.test(p),
    )
  ) {
    throw new Error('Refusing non-public GulogGratis.dk listing path.');
  }
  return u;
}

export function parseGgSearchHtml(html: string): GgListing[] {
  const blocks = extractJsonLd(html);
  const itemList = blocks.find(
    (b): b is { '@type'?: string; itemListElement?: unknown } =>
      Boolean(b && typeof b === 'object' && (b as Record<string, unknown>)['@type'] === 'ItemList'),
  );
  if (!Array.isArray(itemList?.itemListElement)) return [];
  const out: GgListing[] = [];
  for (const entry of itemList.itemListElement) {
    if (!entry || typeof entry !== 'object') continue;
    const item = (entry as { item?: unknown }).item as Record<string, unknown> | null | undefined;
    if (!item || typeof item !== 'object' || typeof item.name !== 'string' || typeof item.url !== 'string') continue;
    const offersRaw = item.offers;
    const offers =
      offersRaw && typeof offersRaw === 'object'
        ? (offersRaw as { price?: string | number | null; priceCurrency?: string })
        : undefined;
    const rawPrice = offers?.price;
    const numPrice =
      rawPrice !== undefined && rawPrice !== null && String(rawPrice).trim() !== '' ? Number(rawPrice) : undefined;
    out.push({
      name: item.name.trim(),
      url: item.url,
      price: numPrice !== undefined && Number.isFinite(numPrice) ? numPrice : undefined,
      currency: typeof offers?.priceCurrency === 'string' && offers.priceCurrency ? offers.priceCurrency : 'DKK',
      condition: friendlyCondition(typeof item.itemCondition === 'string' ? item.itemCondition : undefined),
      image: typeof item.image === 'string' ? item.image : undefined,
    });
  }
  return out;
}

export function parseGgListingHtml(html: string, fallbackUrl: string): GgListingDetail {
  const blocks = extractJsonLd(html);
  const prod = blocks.find(
    (b): b is Record<string, unknown> =>
      Boolean(b && typeof b === 'object' && (b as Record<string, unknown>)['@type'] === 'Product'),
  );
  if (!prod) throw new Error('Could not find listing details on that GulogGratis page.');
  const offersRaw = prod.offers;
  const offers =
    offersRaw && typeof offersRaw === 'object'
      ? (offersRaw as {
          price?: string | number | null;
          priceCurrency?: string;
          availableAtOrFrom?: { name?: string; address?: { addressLocality?: string; postalCode?: string } };
        })
      : undefined;
  const rawPrice = offers?.price;
  const numPrice =
    rawPrice !== undefined && rawPrice !== null && String(rawPrice).trim() !== '' ? Number(rawPrice) : undefined;
  const addrRaw = offers?.availableAtOrFrom?.address;
  const addr = addrRaw && typeof addrRaw === 'object' ? addrRaw : undefined;
  const location =
    [addr?.postalCode, addr?.addressLocality].filter(Boolean).join(' ') ||
    (typeof offers?.availableAtOrFrom?.name === 'string' ? offers.availableAtOrFrom.name : undefined);
  return {
    name: String(prod.name ?? '(no title)').trim(),
    url: String(prod.url ?? fallbackUrl),
    price: numPrice !== undefined && Number.isFinite(numPrice) ? numPrice : undefined,
    currency: typeof offers?.priceCurrency === 'string' && offers.priceCurrency ? offers.priceCurrency : 'DKK',
    condition: friendlyCondition(typeof prod.itemCondition === 'string' ? prod.itemCondition : undefined),
    image: typeof prod.image === 'string' ? prod.image : Array.isArray(prod.image) ? String(prod.image[0] ?? '') : undefined,
    description: typeof prod.description === 'string' ? prod.description.trim() : undefined,
    location,
  };
}

export class GulogGratisClient {
  private nextSlotAt = 0;
  private cache = new Map<string, { at: number; html: string }>();

  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  private async getHtml(url: string): Promise<string> {
    const u = assertHttpsAllowedHost(url, GG_HOST_RE, 'GulogGratis', BASE);
    const href = u.href;
    const hit = this.cache.get(href);
    if (hit && Date.now() - hit.at < 5 * 60_000) return hit.html;

    const now = Date.now();
    const scheduled = Math.max(now, this.nextSlotAt);
    const wait = scheduled - now;
    if (wait > MAX_GG_RATE_WAIT_MS) {
      throw new Error('GulogGratis.dk rate limit exceeded (too many queued requests); please retry shortly.');
    }
    this.nextSlotAt = scheduled + 1500;
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    const { res } = await fetchWithRedirectGuard(
      this.fetchImpl,
      href,
      {
        headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml', 'accept-language': 'da-DK,da;q=0.9' },
      },
      { allowedHostPattern: GG_HOST_RE, label: 'GulogGratis', base: BASE },
    );
    if (res.status === 404) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error('Listing or search not found on GulogGratis.dk.');
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`GulogGratis.dk answered HTTP ${res.status}`);
    }
    const html = await readTextBounded(res, MAX_GG_HTML_BYTES, 'GulogGratis.dk');
    if (html.length > 0 && Buffer.byteLength(html, 'utf8') <= MAX_GG_HTML_BYTES) {
      setBoundedCache(this.cache, href, { at: Date.now(), html }, MAX_GG_CACHE_ENTRIES);
    }
    return html;
  }

  async search(query: string, opts: { minPrice?: number; maxPrice?: number; limit?: number } = {}): Promise<GgListing[]> {
    const slug = encodeURIComponent(query.trim().toLowerCase().replace(/[/\\]+/g, ' ').trim().replace(/\s+/g, '-'));
    if (!slug) throw new Error('Search query must not be empty.');
    const html = await this.getHtml(`${BASE}/kategori/q-${slug}`);
    let items = parseGgSearchHtml(html);
    if (opts.minPrice !== undefined) items = items.filter((i) => i.price !== undefined && i.price >= opts.minPrice!);
    if (opts.maxPrice !== undefined) items = items.filter((i) => i.price !== undefined && i.price <= opts.maxPrice!);
    return items.slice(0, opts.limit ?? 20);
  }

  async getListing(url: string): Promise<GgListingDetail> {
    const validated = assertPublicGgListingUrl(url);
    const html = await this.getHtml(validated.href);
    return parseGgListingHtml(html, validated.href);
  }
}
