/**
 * Pure URL builders, Danish city slug resolution, and embedded JSON / GraphQL
 * parsers for Facebook Marketplace (local browser module — never hosted).
 *
 * Parses Facebook's structured JSON blobs (`<script type="application/json">`
 * and intercepted `/api/graphql/` responses) by stable field shapes / `__typename`
 * rather than rotating CSS class names.
 */

import { closeSync, openSync, readSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve as resolvePath, sep } from 'node:path';
import { assertHttpsAllowedHost } from '../../core/http-guard.js';

export const FB_BASE = 'https://www.facebook.com';
export const FB_HOST_RE = /(^|\.)facebook\.com$/;

export type FbSort = 'best_match' | 'newest' | 'price_asc' | 'price_desc';

export interface FbListing {
  id: string;
  title: string;
  url: string;
  price?: number;
  formattedPrice?: string;
  currency: string;
  location?: string;
  sellerName?: string;
  isSold: boolean;
  isPending: boolean;
  deliveryTypes: string[];
  image?: string;
}

export interface FbListingDetail extends FbListing {
  description?: string;
  condition?: string;
  category?: string;
  previousPrice?: string;
  listedAt?: string;
  photos: string[];
}

export interface FbSearchUrlOptions {
  query: string;
  city?: string;
  minPrice?: number;
  maxPrice?: number;
  sort?: FbSort;
  daysSinceListed?: number;
}

const DK_CITY_SLUGS: Record<string, string> = {
  kobenhavn: 'copenhagen',
  koebenhavn: 'copenhagen',
  kbh: 'copenhagen',
  cph: 'copenhagen',
  copenhagen: 'copenhagen',
  frederiksberg: 'copenhagen',
  aarhus: 'aarhus',
  arhus: 'aarhus',
  odense: 'odense',
  aalborg: 'aalborg',
  alborg: 'aalborg',
  esbjerg: 'esbjerg',
  randers: 'randers',
  kolding: 'kolding',
  horsens: 'horsens',
  vejle: 'vejle',
  roskilde: 'roskilde',
  herning: 'herning',
  helsingor: 'helsingor',
  helsingoer: 'helsingor',
  silkeborg: 'silkeborg',
  naestved: 'naestved',
  nastved: 'naestved',
  fredericia: 'fredericia',
  viborg: 'viborg',
  koge: 'koge',
  koege: 'koge',
  holstebro: 'holstebro',
  slagelse: 'slagelse',
  hillerod: 'hillerod',
  hilleroed: 'hillerod',
  sonderborg: 'sonderborg',
  soenderborg: 'sonderborg',
  svendborg: 'svendborg',
  hjorring: 'hjorring',
  hjoerring: 'hjorring',
  frederikshavn: 'frederikshavn',
  nyborg: 'nyborg',
  ringsted: 'ringsted',
  holbaek: 'holbaek',
  kalundborg: 'kalundborg',
  korsor: 'korsor',
  bornholm: 'ronne',
  ronne: 'ronne',
  roenne: 'ronne',
};

const SORT_PARAM: Record<FbSort, string | undefined> = {
  best_match: undefined,
  newest: 'creation_time_descend',
  price_asc: 'price_ascend',
  price_desc: 'price_descend',
};

/** Normalize a Danish city name to a safe Facebook Marketplace city slug. */
export function resolveDkCitySlug(city?: string): string {
  const raw = (city ?? 'copenhagen').trim().toLowerCase();
  if (!raw) return 'copenhagen';
  const ascii = raw
    .replace(/æ/g, 'ae')
    .replace(/ø/g, 'o')
    .replace(/å/g, 'aa')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-');

  const compact = ascii.replace(/-/g, '');
  if (DK_CITY_SLUGS[compact]) return DK_CITY_SLUGS[compact]!;
  if (DK_CITY_SLUGS[ascii]) return DK_CITY_SLUGS[ascii]!;
  if (!/^[a-z0-9][a-z0-9-]{1,47}$/.test(ascii)) {
    throw new Error(`Invalid city name for Facebook Marketplace: "${city}".`);
  }
  return ascii;
}

/** Build a validated Facebook Marketplace search URL. */
export function buildMarketplaceSearchUrl(opts: FbSearchUrlOptions): string {
  const query = opts.query.trim();
  if (!query) throw new Error('Search query must not be empty.');
  const slug = resolveDkCitySlug(opts.city);
  const url = new URL(`/marketplace/${slug}/search/`, FB_BASE);
  url.searchParams.set('query', query);
  if (opts.minPrice !== undefined) url.searchParams.set('minPrice', String(Math.max(0, Math.round(opts.minPrice))));
  if (opts.maxPrice !== undefined) url.searchParams.set('maxPrice', String(Math.max(0, Math.round(opts.maxPrice))));
  if (opts.daysSinceListed !== undefined && opts.daysSinceListed > 0) {
    url.searchParams.set('daysSinceListed', String(Math.round(opts.daysSinceListed)));
  }
  const sortVal = opts.sort ? SORT_PARAM[opts.sort] : undefined;
  if (sortVal) url.searchParams.set('sortBy', sortVal);
  url.searchParams.set('exact', 'false');
  return url.href;
}

/**
 * Validate a Facebook Marketplace item URL or numeric item ID and return the
 * canonical HTTPS item URL (`https://www.facebook.com/marketplace/item/<id>/`).
 */
export function normalizeMarketplaceItemUrl(urlOrId: string): { id: string; url: string } {
  const raw = urlOrId.trim();
  if (/^\d{5,25}$/.test(raw)) {
    return { id: raw, url: `${FB_BASE}/marketplace/item/${raw}/` };
  }
  const u = assertHttpsAllowedHost(raw, FB_HOST_RE, 'Facebook Marketplace');
  const m = u.pathname.match(/\/marketplace\/item\/(\d{5,25})(?:\/|$)/);
  if (!m?.[1]) {
    throw new Error('Expected a Facebook Marketplace listing URL (https://www.facebook.com/marketplace/item/<id>/) or numeric item ID.');
  }
  return { id: m[1], url: `${FB_BASE}/marketplace/item/${m[1]}/` };
}

/** Parse `<script type="application/json">` blobs from rendered HTML. */
export function extractJsonScripts(html: string): unknown[] {
  const out: unknown[] = [];
  for (const m of html.matchAll(/<script[^>]*type=["']application\/json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    const body = m[1]?.trim();
    if (!body || body.length > 5_000_000) continue;
    try {
      out.push(JSON.parse(body));
    } catch {
      // ignore non-JSON or truncated script tags
    }
  }
  return out;
}

/** Parse a JSON or newline-delimited JSON response from Facebook `/api/graphql/`. */
export function parseGraphqlBody(text: string): unknown[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  // Strip XSSI prefix Facebook occasionally prepends (`for (;;);`)
  const cleaned = trimmed.replace(/^for\s*\(\s*;\s*;\s*\)\s*;\s*/, '');
  try {
    return [JSON.parse(cleaned)];
  } catch {
    // Multi-part / streaming GraphQL responses are newline-delimited JSON objects
    const out: unknown[] = [];
    for (const line of cleaned.split(/\r?\n/)) {
      const s = line.trim();
      if (!s || s[0] !== '{') continue;
      try {
        out.push(JSON.parse(s));
      } catch {
        // skip non-JSON fragments
      }
    }
    return out;
  }
}

function asRecord(v: unknown): Record<string, unknown> | undefined {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

function asString(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
}

/** Parse a price number from either a structured amount or formatted Danish/English string. */
export function parsePriceAmount(amount: unknown, formatted?: string): number | undefined {
  if (typeof amount === 'number' && Number.isFinite(amount)) return amount;
  if (typeof amount === 'string' && amount.trim()) {
    const n = Number(amount.trim().replace(',', '.'));
    if (Number.isFinite(n)) return n;
  }
  if (!formatted) return undefined;
  if (/^(gratis|free)$/i.test(formatted.trim())) return 0;
  // Extract the numeric token so punctuation in currency labels ("kr.", "kr. 12.500") is ignored
  const digits = formatted.match(/\d(?:[\d.,]*\d)?/)?.[0];
  if (!digits) return undefined;
  let normalized = digits;
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(digits)) {
    normalized = digits.replace(/\./g, '').replace(',', '.');
  } else if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(digits)) {
    normalized = digits.replace(/,/g, '');
  } else if (/^\d+,\d{1,2}$/.test(digits)) {
    normalized = digits.replace(',', '.');
  } else {
    normalized = digits.replace(/[.,](?=\d{3}(?:\D|$))/g, '');
  }
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function extractLocation(obj: Record<string, unknown>): string | undefined {
  const locText = asRecord(obj.location_text);
  const directLocText = asString(locText?.text);
  if (directLocText) return directLocText;

  const loc = asRecord(obj.location) ?? asRecord(obj.marketplace_listing_location);
  const directText = asString(loc?.text);
  if (directText) return directText;

  const rgDetailed = asRecord(loc?.reverse_geocode_detailed);
  if (rgDetailed) {
    const detailed = [asString(rgDetailed.postal_code), asString(rgDetailed.city)].filter(Boolean).join(' ');
    if (detailed) return detailed;
  }

  const rg = asRecord(loc?.reverse_geocode);
  const cityPage = asRecord(rg?.city_page);
  const displayName = asString(cityPage?.display_name);
  if (displayName) return displayName;
  const parts = [asString(rg?.city), asString(rg?.state)].filter(Boolean);
  if (parts.length) return parts.join(', ');
  return asString(obj.location_vanity_name);
}

export type FbConditionInput = 'new' | 'like_new' | 'good' | 'fair';

/** Facebook Marketplace UI dropdown labels (DA + EN) for each condition enum. */
export const FB_CONDITION_LABELS: Record<FbConditionInput, readonly string[]> = {
  new: ['Ny', 'New'],
  like_new: ['Brugt – som ny', 'Brugt - som ny', 'Used - Like New', 'Used – Like New'],
  good: ['Brugt – god stand', 'Brugt - god stand', 'Used - Good', 'Used – Good'],
  fair: ['Brugt – rimelig stand', 'Brugt - rimelig stand', 'Used - Fair', 'Used – Fair'],
};

/** Turn Facebook's internal condition codes (e.g. `used_good`) into readable Danish labels. */
export function formatFbCondition(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const key = raw.trim().toLowerCase();
  if (key === 'new') return 'Ny';
  if (key === 'used_like_new' || key === 'used_new') return 'Brugt – som ny';
  if (key === 'used_good') return 'Brugt – god stand';
  if (key === 'used_fair') return 'Brugt – rimelig stand';
  return raw.trim();
}

function extractImage(obj: Record<string, unknown>): string | undefined {
  const primary = asRecord(obj.primary_listing_photo);
  const img = asRecord(primary?.image);
  return asString(img?.uri) ?? asString(primary?.uri);
}

function extractSellerName(obj: Record<string, unknown>): string | undefined {
  const seller = asRecord(obj.marketplace_listing_seller) ?? asRecord(obj.seller);
  return asString(seller?.name);
}

function extractDeliveryTypes(obj: Record<string, unknown>): string[] {
  const raw = obj.delivery_types;
  if (!Array.isArray(raw)) return [];
  return raw.filter((x): x is string => typeof x === 'string' && x.trim().length > 0);
}

function toListingFromNode(node: Record<string, unknown>): FbListing | undefined {
  const id = asString(node.id);
  if (!id || !/^\d{5,25}$/.test(id)) return undefined;

  const title =
    asString(node.marketplace_listing_title) ??
    asString(node.custom_title) ??
    asString(node.base_marketplace_listing_title);
  if (!title) return undefined;

  const priceObj = asRecord(node.listing_price) ?? asRecord(node.formatted_price);
  const formattedPrice =
    asString(priceObj?.formatted_amount) ??
    asString(priceObj?.formatted_amount_zeros_stripped) ??
    asString(priceObj?.text);
  const price = parsePriceAmount(priceObj?.amount, formattedPrice);
  const currency =
    asString(priceObj?.currency) ??
    (formattedPrice && /kr/i.test(formattedPrice) ? 'DKK' : 'DKK');

  return {
    id,
    title,
    url: `${FB_BASE}/marketplace/item/${id}/`,
    price,
    formattedPrice,
    currency,
    location: extractLocation(node),
    sellerName: extractSellerName(node),
    isSold: Boolean(node.is_sold),
    isPending: Boolean(node.is_pending),
    deliveryTypes: extractDeliveryTypes(node),
    image: extractImage(node),
  };
}

const MAX_WALK_DEPTH = 40;
const MAX_WALK_NODES = 120_000;

function walkObjects(roots: unknown[], visitor: (obj: Record<string, unknown>) => void): void {
  let visited = 0;
  const stack: Array<{ node: unknown; depth: number }> = [];
  for (let i = roots.length - 1; i >= 0; i--) {
    stack.push({ node: roots[i], depth: 0 });
  }
  while (stack.length > 0 && visited < MAX_WALK_NODES) {
    const cur = stack.pop()!;
    const { node, depth } = cur;
    if (!node || typeof node !== 'object' || depth > MAX_WALK_DEPTH) continue;
    visited++;
    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) {
        if (node[i] && typeof node[i] === 'object') {
          stack.push({ node: node[i], depth: depth + 1 });
        }
      }
      continue;
    }
    const rec = node as Record<string, unknown>;
    visitor(rec);
    const values = Object.values(rec);
    for (let i = values.length - 1; i >= 0; i--) {
      const v = values[i];
      if (v && typeof v === 'object') {
        stack.push({ node: v, depth: depth + 1 });
      }
    }
  }
}

/**
 * Extract deduplicated Marketplace search listings from parsed JSON payloads
 * (GraphQL responses and/or embedded HTML `<script type="application/json">` blobs).
 */
export function extractMarketplaceListings(
  payloads: unknown[],
  opts: { minPrice?: number; maxPrice?: number; includeSold?: boolean; limit?: number } = {},
): FbListing[] {
  const byId = new Map<string, FbListing>();

  walkObjects(payloads, (obj) => {
    const candidate = asRecord(obj.listing) ?? obj;
    const hasTitleKey =
      'marketplace_listing_title' in candidate ||
      'custom_title' in candidate ||
      'base_marketplace_listing_title' in candidate;
    if (!hasTitleKey) return;
    const parsed = toListingFromNode(candidate);
    if (!parsed) return;
    const prev = byId.get(parsed.id);
    if (!prev) {
      byId.set(parsed.id, parsed);
    } else {
      // Merge richer fields if a second occurrence includes location/seller/image
      byId.set(parsed.id, {
        ...prev,
        price: prev.price ?? parsed.price,
        formattedPrice: prev.formattedPrice ?? parsed.formattedPrice,
        location: prev.location ?? parsed.location,
        sellerName: prev.sellerName ?? parsed.sellerName,
        image: prev.image ?? parsed.image,
        isSold: prev.isSold || parsed.isSold,
        isPending: prev.isPending || parsed.isPending,
        deliveryTypes: prev.deliveryTypes.length ? prev.deliveryTypes : parsed.deliveryTypes,
      });
    }
  });

  let items = Array.from(byId.values());
  if (!opts.includeSold) items = items.filter((i) => !i.isSold);
  if (opts.minPrice !== undefined) items = items.filter((i) => i.price === undefined || i.price >= opts.minPrice!);
  if (opts.maxPrice !== undefined) items = items.filter((i) => i.price === undefined || i.price <= opts.maxPrice!);
  return items.slice(0, opts.limit ?? 15);
}

/**
 * Extract full details for a single Marketplace listing by ID from parsed JSON payloads.
 */
export function extractMarketplaceListingDetail(
  payloads: unknown[],
  expectedId: string,
): FbListingDetail | undefined {
  let base: FbListing | undefined;
  let description: string | undefined;
  let condition: string | undefined;
  let category: string | undefined;
  let previousPrice: string | undefined;
  let listedAt: string | undefined;
  const photos = new Set<string>();

  walkObjects(payloads, (obj) => {
    const id = asString(obj.id);
    if (id !== expectedId) return;

    const listing = toListingFromNode(obj);
    if (listing) {
      base = base
        ? {
            ...base,
            price: base.price ?? listing.price,
            formattedPrice: base.formattedPrice ?? listing.formattedPrice,
            location: base.location ?? listing.location,
            sellerName: base.sellerName ?? listing.sellerName,
            image: base.image ?? listing.image,
            isSold: base.isSold || listing.isSold,
            isPending: base.isPending || listing.isPending,
            deliveryTypes: base.deliveryTypes.length ? base.deliveryTypes : listing.deliveryTypes,
          }
        : listing;
    }

    const descObj = asRecord(obj.redacted_description) ?? asRecord(obj.description);
    const descText = asString(descObj?.text) ?? asString(obj.description);
    if (descText && (!description || descText.length > description.length)) {
      description = descText;
    }

    const strike = asRecord(obj.strikethrough_price);
    previousPrice = previousPrice ?? asString(strike?.formatted_amount);

    const catObj = asRecord(obj.marketplace_listing_category);
    category = category ?? asString(catObj?.name) ?? asString(obj.marketplace_listing_category_name);

    const cond = asString(obj.condition) ?? asString(asRecord(obj.attribute_data)?.condition);
    if (cond) condition = condition ?? formatFbCondition(cond);

    if (Array.isArray(obj.attribute_data)) {
      for (const attr of obj.attribute_data) {
        const rec = asRecord(attr);
        const name = asString(rec?.attribute_name) ?? asString(rec?.label);
        const val = asString(rec?.value);
        if (name && val && /condition|stand/i.test(name)) {
          condition = condition ?? formatFbCondition(val);
        }
      }
    }

    if (typeof obj.creation_time === 'number' && obj.creation_time > 1_000_000_000) {
      listedAt = listedAt ?? new Date(obj.creation_time * 1000).toISOString();
    }

    if (Array.isArray(obj.listing_photos)) {
      for (const p of obj.listing_photos) {
        const uri = asString(asRecord(asRecord(p)?.image)?.uri) ?? asString(asRecord(p)?.uri);
        if (uri) photos.add(uri);
      }
    }
    const primary = extractImage(obj);
    if (primary) photos.add(primary);
  });

  if (!base) return undefined;
  return {
    ...base,
    description,
    condition,
    category,
    previousPrice,
    listedAt,
    photos: Array.from(photos),
  };
}

export type FbAdStatus = 'active' | 'sold' | 'pending' | 'draft' | 'out_of_stock' | 'unknown';
export type FbAdStatusFilter = 'all' | 'active' | 'sold' | 'pending' | 'draft';

export interface FbMyAd {
  id: string;
  title: string;
  url: string;
  price?: number;
  formattedPrice?: string;
  currency: string;
  status: FbAdStatus;
  clicks?: number;
  listedAt?: string;
  image?: string;
}

function deriveMyAdStatus(node: Record<string, unknown>): FbAdStatus {
  if (node.is_draft === true) return 'draft';
  if (node.is_sold === true) return 'sold';
  if (node.is_pending === true) return 'pending';
  if (node.is_out_of_stock === true) return 'out_of_stock';
  const raw = asString(node.listing_status) ?? asString(node.status);
  if (raw) {
    const l = raw.toLowerCase();
    if (l.includes('draft') || l.includes('kladde')) return 'draft';
    if (l.includes('sold') || l.includes('solgt')) return 'sold';
    if (l.includes('pending') || l.includes('afvent')) return 'pending';
    if (l.includes('out_of_stock')) return 'out_of_stock';
    if (l.includes('live') || l.includes('active') || l.includes('available') || l.includes('aktiv')) return 'active';
  }
  if (node.is_live === true || node.is_sold === false) return 'active';
  return 'unknown';
}

function extractClicks(node: Record<string, unknown>): number | undefined {
  const candidates = [node.listing_click_count, node.click_count, node.view_count];
  for (const c of candidates) {
    if (typeof c === 'number' && Number.isFinite(c) && c >= 0) return c;
  }
  const metrics = asRecord(node.listing_metrics) ?? asRecord(node.seller_metrics);
  if (metrics && typeof metrics.click_count === 'number' && Number.isFinite(metrics.click_count)) {
    return metrics.click_count;
  }
  return undefined;
}

/**
 * Extract the authenticated seller's own listings from `/marketplace/you/selling`
 * embedded JSON & GraphQL payloads.
 */
export function extractMySellingListings(
  payloads: unknown[],
  opts: { status?: FbAdStatusFilter; limit?: number } = {},
): FbMyAd[] {
  const byId = new Map<string, FbMyAd>();

  walkObjects(payloads, (obj) => {
    const candidate = asRecord(obj.listing) ?? obj;
    const hasTitleKey =
      'marketplace_listing_title' in candidate ||
      'custom_title' in candidate ||
      'base_marketplace_listing_title' in candidate;
    if (!hasTitleKey) return;
    const base = toListingFromNode(candidate);
    if (!base) return;
    const status = deriveMyAdStatus(candidate);
    const clicks = extractClicks(candidate);
    const listedAt =
      typeof candidate.creation_time === 'number' && candidate.creation_time > 1_000_000_000
        ? new Date(candidate.creation_time * 1000).toISOString()
        : undefined;

    const prev = byId.get(base.id);
    if (!prev) {
      byId.set(base.id, {
        id: base.id,
        title: base.title,
        url: base.url,
        price: base.price,
        formattedPrice: base.formattedPrice,
        currency: base.currency,
        status,
        clicks,
        listedAt,
        image: base.image,
      });
    } else {
      byId.set(base.id, {
        ...prev,
        price: prev.price ?? base.price,
        formattedPrice: prev.formattedPrice ?? base.formattedPrice,
        status: prev.status === 'unknown' ? status : status === 'sold' || status === 'pending' || status === 'draft' ? status : prev.status,
        clicks: prev.clicks ?? clicks,
        listedAt: prev.listedAt ?? listedAt,
        image: prev.image ?? base.image,
      });
    }
  });

  let items = Array.from(byId.values());
  const filter = opts.status ?? 'all';
  if (filter !== 'all') {
    items = items.filter((i) => i.status === filter);
  }
  return items.slice(0, opts.limit ?? 30);
}

export const MAX_FB_PHOTOS = 10;
export const MAX_FB_PHOTO_BYTES = 25 * 1024 * 1024;
const ALLOWED_IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.heic', '.gif']);

const SENSITIVE_HOME_DIRS = [
  '.config/dk-mcp',
  '.config/dba-mcp',
  '.config/aula-mcp',
  '.ssh',
  '.aws',
  '.gnupg',
];

function defaultReadHeader(filePath: string): Buffer {
  const fd = openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(16);
    const n = readSync(fd, buf, 0, 16, 0);
    return buf.subarray(0, n);
  } finally {
    closeSync(fd);
  }
}

export function matchesImageMagicBytes(buf: Buffer, ext: string): boolean {
  const e = ext.toLowerCase();
  if (e === '.jpg' || e === '.jpeg') {
    return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (e === '.png') {
    return (
      buf.length >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    );
  }
  if (e === '.gif') {
    if (buf.length < 6) return false;
    const tag = buf.subarray(0, 6).toString('latin1');
    return tag === 'GIF87a' || tag === 'GIF89a';
  }
  if (e === '.webp') {
    return (
      buf.length >= 12 &&
      buf.subarray(0, 4).toString('latin1') === 'RIFF' &&
      buf.subarray(8, 12).toString('latin1') === 'WEBP'
    );
  }
  if (e === '.heic') {
    if (buf.length < 12) return false;
    if (buf.subarray(4, 8).toString('latin1') !== 'ftyp') return false;
    const brand = buf.subarray(8, 12).toString('latin1');
    return /^(?:heic|heix|hevc|hevx|mif1|msf1|heim|heis|hevm|hevs)$/i.test(brand);
  }
  return false;
}

function safeRealpathDir(dir: string, realpathFn: (p: string) => string): string {
  const abs = resolvePath(dir);
  try {
    return realpathFn(abs);
  } catch {
    return abs;
  }
}

function collectSensitiveDirs(
  env: NodeJS.ProcessEnv,
  realpathFn: (p: string) => string,
): Array<{ dir: string; label: string }> {
  const homes = new Set<string>();
  homes.add(safeRealpathDir(homedir(), realpathFn));
  if (env.HOME?.trim()) {
    homes.add(safeRealpathDir(env.HOME.trim(), realpathFn));
  }
  const blocked: Array<{ dir: string; label: string }> = [];
  for (const h of homes) {
    for (const rel of SENSITIVE_HOME_DIRS) {
      blocked.push({ dir: join(h, rel), label: `~/${rel}` });
    }
  }
  const envEntries: Array<[string | undefined, string]> = [
    [env.DK_MCP_DIR?.trim(), 'DK_MCP_DIR'],
    [env.DBA_MCP_DIR?.trim(), 'DBA_MCP_DIR'],
    [env.AULA_MCP_DIR?.trim(), 'AULA_MCP_DIR'],
  ];
  for (const [raw, label] of envEntries) {
    if (!raw) continue;
    blocked.push({ dir: safeRealpathDir(raw, realpathFn), label });
  }
  return blocked;
}

export interface ValidateLocalPhotoOptions {
  realpathFn?: (p: string) => string;
  readHeaderFn?: (p: string) => Buffer;
  env?: NodeJS.ProcessEnv;
  maxBytes?: number;
}

/**
 * Validate local image file paths before handing them to Playwright's `setInputFiles`.
 * Resolves symlinks via `realpathSync`, blocks sensitive credential directories, checks
 * extension + magic bytes + regular file + 25 MB size cap, and enforces Facebook's 10-photo cap.
 */
export function validateLocalPhotoPaths(
  paths: string[],
  statFn: (p: string) => { isFile(): boolean; size?: number },
  resolveFn: (p: string) => string,
  extnameFn: (p: string) => string,
  opts: ValidateLocalPhotoOptions = {},
): string[] {
  if (paths.length > MAX_FB_PHOTOS) {
    throw new Error(`Facebook Marketplace allows at most ${MAX_FB_PHOTOS} photos per listing (received ${paths.length}).`);
  }
  const realpathFn = opts.realpathFn ?? realpathSync;
  const readHeaderFn = opts.readHeaderFn ?? defaultReadHeader;
  const env = opts.env ?? process.env;
  const maxBytes = opts.maxBytes ?? MAX_FB_PHOTO_BYTES;
  const blockedDirs = collectSensitiveDirs(env, realpathFn);

  const out: string[] = [];
  for (const raw of paths) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const home = env.HOME || homedir();
    const expanded = trimmed === '~' || trimmed.startsWith('~/') ? join(home, trimmed.slice(1)) : trimmed;
    const abs = resolveFn(expanded);
    const inputExt = extnameFn(abs).toLowerCase();
    if (!ALLOWED_IMAGE_EXT.has(inputExt)) {
      throw new Error(`Unsupported photo format "${inputExt || '(none)'}" for ${trimmed}. Use jpg, png, webp, heic, or gif.`);
    }
    let real: string;
    try {
      real = realpathFn(abs);
    } catch {
      throw new Error(`Photo file not found: ${abs}`);
    }
    const realExt = extnameFn(real).toLowerCase();
    if (!ALLOWED_IMAGE_EXT.has(realExt)) {
      throw new Error(`Unsupported photo format "${realExt || '(none)'}" for ${trimmed}. Use jpg, png, webp, heic, or gif.`);
    }
    for (const { dir: blocked, label } of blockedDirs) {
      if (real === blocked || real.startsWith(blocked + sep)) {
        throw new Error(`Refusing photo inside sensitive credential directory (${label}): ${trimmed}`);
      }
    }
    let st: { isFile(): boolean; size?: number };
    try {
      st = statFn(real);
    } catch {
      throw new Error(`Photo file not found: ${real}`);
    }
    if (!st.isFile()) {
      throw new Error(`Photo path is not a regular file: ${real}`);
    }
    if (typeof st.size === 'number') {
      if (st.size === 0) {
        throw new Error(`Photo file is empty: ${real}`);
      }
      if (st.size > maxBytes) {
        throw new Error(`Photo file too large (${st.size} bytes; limit ${maxBytes}): ${real}`);
      }
    }
    let header: Buffer;
    try {
      header = readHeaderFn(real);
    } catch {
      throw new Error(`Could not read photo file header: ${real}`);
    }
    if (!matchesImageMagicBytes(header, realExt)) {
      throw new Error(`Photo file content does not match image format (${realExt}): ${real}`);
    }
    out.push(real);
  }
  return out;
}

/** Check whether any `/marketplace/item/<id>` link in a candidate card ancestor belongs to a different listing. */
export function hasForeignMarketplaceItemLink(hrefs: string[], targetId: string): boolean {
  for (const href of hrefs) {
    const m = href.match(/\/marketplace\/item\/(\d{5,25})(?:\/|$|\?)/);
    if (m?.[1] && m[1] !== targetId) return true;
  }
  return false;
}

/** Verify from page URL, HTML, or structured JSON payloads that a Messenger thread belongs to Marketplace. */
export function isMarketplaceThreadContext(
  payloads: unknown[],
  html: string,
  finalUrl: string,
  threadId: string,
): boolean {
  if (/\/marketplace\/inbox(?:\/|$|\?)/i.test(finalUrl)) return true;

  const mpThreads = extractMarketplaceThreads(payloads, { limit: 100 });
  if (mpThreads.some((t) => t.threadId === threadId)) return true;

  let confirmedMarketplace = false;
  let explicitlyNonMarketplace = false;
  walkObjects(payloads, (obj) => {
    const keyObj = asRecord(obj.thread_key);
    const id =
      asString(keyObj?.thread_fbid) ??
      asString(keyObj?.other_user_id) ??
      asString(obj.thread_fbid) ??
      asString(obj.id);
    if (id !== threadId) return;
    const isMp =
      Boolean(asRecord(obj.marketplace_thread_data)) ||
      obj.is_marketplace_thread === true ||
      (typeof obj.folder === 'string' && /marketplace/i.test(obj.folder)) ||
      (typeof obj.thread_type === 'string' && /marketplace/i.test(obj.thread_type)) ||
      (typeof obj.__typename === 'string' && /marketplace/i.test(obj.__typename));
    if (isMp) {
      confirmedMarketplace = true;
    } else if (typeof obj.folder === 'string' && obj.folder.trim() && !/marketplace/i.test(obj.folder)) {
      explicitlyNonMarketplace = true;
    }
  });
  if (confirmedMarketplace) return true;
  if (explicitlyNonMarketplace) return false;

  if (
    /\/marketplace\/item\/\d{5,25}/i.test(html) ||
    /"marketplace_thread_data"\s*:\s*\{/i.test(html) ||
    /"is_marketplace_thread"\s*:\s*true/i.test(html)
  ) {
    return true;
  }
  return false;
}

export type FbAccessBlock = 'login_wall' | 'checkpoint' | null;

/** Detect whether Facebook redirected to a login wall or security checkpoint. */
export function detectAccessBlock(finalUrl: string, html: string): FbAccessBlock {
  const lowerUrl = finalUrl.toLowerCase();
  if (/\/checkpoint(\/|$|\?)|\/two_step_verification/.test(lowerUrl)) {
    return 'checkpoint';
  }
  if (/\/login(\.php|\/|\?|$)/.test(lowerUrl)) {
    return 'login_wall';
  }
  if (
    /you must log in to continue|log in to facebook|log ind for at fortsætte|du skal logge ind for at fortsætte|opret en konto eller log ind på facebook/i.test(
      html,
    )
  ) {
    return 'login_wall';
  }
  return null;
}

/**
 * Detect Facebook's Messenger end-to-end encryption PIN / history restore prompt
 * so we can guide the user to enter their PIN once in a visible browser window.
 */
export function detectMessengerPinPrompt(html: string): boolean {
  return /enter your pin|restore chat history|restore message history|indtast din pinkode|gendan chat-?historik|gendan beskedhistorik|sikker lagring.*pinkode|secure storage.*pin/i.test(
    html,
  );
}

/**
 * Validate a Messenger / Marketplace thread ID or URL and return its canonical
 * HTTPS thread URL (`https://www.facebook.com/messages/t/<threadId>/`).
 */
export function normalizeMessengerThreadUrl(threadIdOrUrl: string): { threadId: string; url: string } {
  const raw = threadIdOrUrl.trim();
  if (/^\d{5,25}$/.test(raw)) {
    return { threadId: raw, url: `${FB_BASE}/messages/t/${raw}/` };
  }
  const u = assertHttpsAllowedHost(raw, FB_HOST_RE, 'Facebook Messages');
  const e2eeMatch = u.pathname.match(/\/messages\/e2ee\/t\/(\d{5,25})(?:\/|$)/);
  if (e2eeMatch?.[1]) {
    return { threadId: e2eeMatch[1], url: `${FB_BASE}/messages/e2ee/t/${e2eeMatch[1]}/` };
  }
  const m =
    u.pathname.match(/\/messages\/t\/(\d{5,25})(?:\/|$)/) ??
    u.pathname.match(/\/marketplace\/inbox\/(\d{5,25})(?:\/|$)/);
  if (!m?.[1]) {
    throw new Error(
      'Expected a Facebook thread ID or URL (https://www.facebook.com/messages/t/<threadId>/).',
    );
  }
  return { threadId: m[1], url: `${FB_BASE}/messages/t/${m[1]}/` };
}

export interface FbInboxThread {
  threadId: string;
  url: string;
  title: string;
  listingTitle?: string;
  snippet?: string;
  timeLabel?: string;
  unread: boolean;
}

export interface FbThreadMessage {
  id?: string;
  sender?: string;
  text: string;
  sentAt?: string;
  fromMe?: boolean;
}

/**
 * Extract Marketplace inbox threads from GraphQL / embedded JSON payloads on `/marketplace/inbox`.
 */
export function extractMarketplaceThreads(
  payloads: unknown[],
  opts: { unreadOnly?: boolean; limit?: number } = {},
): FbInboxThread[] {
  const byId = new Map<string, FbInboxThread>();

  walkObjects(payloads, (obj) => {
    const mpData = asRecord(obj.marketplace_thread_data);
    const isMarketplaceThread =
      Boolean(mpData) ||
      (typeof obj.folder === 'string' && /marketplace/i.test(obj.folder)) ||
      (typeof obj.thread_type === 'string' && /marketplace/i.test(obj.thread_type)) ||
      (typeof obj.__typename === 'string' && /marketplace/i.test(obj.__typename)) ||
      obj.is_marketplace_thread === true;
    if (!isMarketplaceThread) return;

    const keyObj = asRecord(obj.thread_key);
    const threadId =
      asString(keyObj?.thread_fbid) ??
      asString(keyObj?.other_user_id) ??
      asString(obj.thread_fbid) ??
      asString(obj.id);
    if (!threadId || !/^\d{5,25}$/.test(threadId)) return;

    const listing = asRecord(mpData?.listing);
    const listingTitle =
      asString(listing?.marketplace_listing_title) ??
      asString(listing?.custom_title) ??
      asString(mpData?.listing_title);

    const name = asString(obj.name) ?? asString(obj.thread_name) ?? listingTitle;
    const lastMsg = asRecord(obj.last_message);
    const lastNodes = Array.isArray(lastMsg?.nodes) ? lastMsg.nodes : [];
    const firstLastNode = asRecord(lastNodes[0]);
    const snippet =
      asString(firstLastNode?.snippet) ??
      asString(asRecord(firstLastNode?.message)?.text) ??
      asString(asRecord(obj.snippet)?.text) ??
      asString(obj.snippet);

    if (!name && !snippet) return;

    const unreadCount = typeof obj.unread_count === 'number' ? obj.unread_count : 0;
    const unread = Boolean(unreadCount > 0 || obj.is_unread === true);

    const tsRaw =
      obj.updated_time_precise ??
      firstLastNode?.timestamp_precise ??
      obj.last_message_timestamp;
    let timeLabel: string | undefined;
    if (typeof tsRaw === 'string' && /^\d{10,13}$/.test(tsRaw)) {
      const ms = tsRaw.length === 13 ? Number(tsRaw) : Number(tsRaw) * 1000;
      if (Number.isFinite(ms) && ms > 1_000_000_000_000) timeLabel = new Date(ms).toISOString();
    } else if (typeof tsRaw === 'number' && tsRaw > 1_000_000_000) {
      const ms = tsRaw > 1_000_000_000_000 ? tsRaw : tsRaw * 1000;
      timeLabel = new Date(ms).toISOString();
    }

    const prev = byId.get(threadId);
    if (!prev) {
      byId.set(threadId, {
        threadId,
        url: `${FB_BASE}/messages/t/${threadId}/`,
        title: name ?? `Thread ${threadId}`,
        listingTitle,
        snippet,
        timeLabel,
        unread,
      });
    } else {
      byId.set(threadId, {
        ...prev,
        title: prev.title.startsWith('Thread ') && name ? name : prev.title,
        listingTitle: prev.listingTitle ?? listingTitle,
        snippet: prev.snippet ?? snippet,
        timeLabel: prev.timeLabel ?? timeLabel,
        unread: prev.unread || unread,
      });
    }
  });

  let items = Array.from(byId.values());
  if (opts.unreadOnly) items = items.filter((t) => t.unread);
  return items.slice(0, opts.limit ?? 20);
}

/**
 * Extract recent messages in a single Messenger/Marketplace thread from GraphQL & embedded JSON payloads.
 */
export function extractThreadMessages(
  payloads: unknown[],
  opts: { limit?: number } = {},
): FbThreadMessage[] {
  const seen = new Set<string>();
  const out: FbThreadMessage[] = [];

  walkObjects(payloads, (obj) => {
    const msgObj = asRecord(obj.message);
    const text = asString(msgObj?.text) ?? (obj.message_id ? asString(obj.snippet) : undefined);
    if (!text) return;
    const id = asString(obj.message_id) ?? asString(obj.offline_threading_id);
    const tsRaw = obj.timestamp_precise ?? obj.timestamp;
    let sentAt: string | undefined;
    if (typeof tsRaw === 'string' && /^\d{10,13}$/.test(tsRaw)) {
      const ms = tsRaw.length === 13 ? Number(tsRaw) : Number(tsRaw) * 1000;
      if (Number.isFinite(ms) && ms > 1_000_000_000_000) sentAt = new Date(ms).toISOString();
    } else if (typeof tsRaw === 'number' && tsRaw > 1_000_000_000) {
      const ms = tsRaw > 1_000_000_000_000 ? tsRaw : tsRaw * 1000;
      sentAt = new Date(ms).toISOString();
    }

    const senderRec = asRecord(obj.message_sender);
    const sender = asString(senderRec?.name) ?? asString(asRecord(senderRec?.messaging_actor)?.name);
    const dedupeKey = id ?? `${sentAt ?? ''}|${sender ?? ''}|${text}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    out.push({ id, sender, text, sentAt });
  });

  // Sort chronologically if timestamps exist, then return the most recent `limit`
  out.sort((a, b) => (a.sentAt ?? '').localeCompare(b.sentAt ?? ''));
  const limit = opts.limit ?? 30;
  return out.length > limit ? out.slice(out.length - limit) : out;
}
