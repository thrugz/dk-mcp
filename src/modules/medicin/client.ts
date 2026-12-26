/**
 * Danish medicine & pharmacy information via Min.Medicin.dk (Dansk Lægemiddel Information A/S).
 * Uses the public JSON search endpoint (`/Webservices/Search/JSONSearchResult.aspx?param=...`)
 * and structured preparation pages (`/Medicin/Praeparater/<id>`) with strict host allowlisting.
 * Zero API key, zero login, zero PII.
 */

import { assertHttpsAllowedHost, fetchWithRedirectGuard, setBoundedCache, withTimeoutInit } from '../../core/http-guard.js';

const MEDICIN_ORIGIN = 'https://min.medicin.dk';
const MEDICIN_HOST_RE = /^min\.medicin\.dk$/i;
const UA = 'dk-mcp/0.2 (+https://dkmcp.dk)';
const CACHE_TTL_MS = 30 * 60_000;

export interface MedicinHit {
  id: string;
  title: string;
  kind?: string;
  path: string;
  url: string;
}

export interface MedicinDetail {
  id: string;
  title: string;
  activeSubstance?: string;
  pregnancy?: string;
  breastfeeding?: string;
  alcohol?: string;
  doping?: string;
  bloodDonor?: string;
  usesSummary?: string;
  url: string;
  medicinpriserUrl: string;
}

function decodeMedicinTitle(raw: string): { title: string; kind?: string } {
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    // Some legacy ASP.NET responses use ISO-8859-1 %E6/%F8/%E5 sequences
    decoded = raw
      .replace(/%E6/gi, 'æ')
      .replace(/%F8/gi, 'ø')
      .replace(/%E5/gi, 'å')
      .replace(/%C6/gi, 'Æ')
      .replace(/%D8/gi, 'Ø')
      .replace(/%C5/gi, 'Å')
      .replace(/%20/g, ' ')
      .replace(/%2F/gi, '/')
      .replace(/%22/gi, '"')
      .replace(/%2B/gi, '+')
      .replace(/%3A/gi, ':')
      .replace(/%26/gi, '&')
      .replace(/%3C/gi, '<')
      .replace(/%3E/gi, '>')
      .replace(/%3D/gi, '=')
      .replace(/%27/gi, "'")
      .replace(/%28/gi, '(')
      .replace(/%29/gi, ')')
      .replace(/%2C/gi, ',');
  }
  const kindMatch = decoded.match(/ui-sugg-added-text[^>]*>\s*\(([^)]+)\)/i);
  const clean = decoded
    .replace(/<span[^>]*ui-sugg-added-text[^>]*>[\s\S]*?<\/span>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return { title: clean || raw, kind: kindMatch?.[1]?.trim() };
}

function safeFromCodePoint(cp: number, fallback: string): string {
  return Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : fallback;
}

function stripTags(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&reg;/gi, '®')
    .replace(/&quot;/gi, '"')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&ndash;/gi, '–')
    .replace(/&aelig;/g, 'æ')
    .replace(/&oslash;/g, 'ø')
    .replace(/&aring;/g, 'å')
    .replace(/&AElig;/g, 'Æ')
    .replace(/&Oslash;/g, 'Ø')
    .replace(/&Aring;/g, 'Å')
    .replace(/&#x([0-9a-f]+);/gi, (m, h) => safeFromCodePoint(Number.parseInt(h, 16), m))
    .replace(/&#(\d+);/g, (m, d) => safeFromCodePoint(Number.parseInt(d, 10), m))
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseMedicinDetailHtml(id: string, html: string): MedicinDetail {
  const clean = stripTags(html);
  const titleMatch = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) ?? html.match(/<title>([^<]+)<\/title>/i);
  const title = titleMatch ? stripTags(titleMatch[1]!).replace(/\?\s*-\s*Find information på Medicin\.dk/i, '').trim() : `Præparat ${id}`;

  const grab = (label: string): string | undefined => {
    const re = new RegExp(
      `${label}:\\s*([\\s\\S]{3,240}?)(?=\\s+(?:Se mere|Graviditet:|Amning:|Alkohol:|Doping:|Bloddonor:|Trafik:|Bivirkninger|Dosering)|(?<!\\b(?:f\\.eks|ca|dvs|bl\\.a|el|m\\.m|m\\.v|osv|trimester)|\\d)\\.(?:\\s|$))`,
      'i',
    );
    const m = clean.match(re);
    const val = m?.[1]?.replace(/\s*Se mere\s*$/i, '').trim();
    return val ? (val.endsWith('.') ? val : `${val}.`) : undefined;
  };

  const usesMatch = clean.match(/bruges mod\s+([^]{20,420}?)(?:Virksomme stoffer|Bivirkninger|Dosering|Hvordan virker)/i);
  const activeMatch = clean.match(/Virksomme stoffer?:?\s+([A-ZÆØÅa-zæøå0-9 ,.-]{3,120})/i);

  return {
    id,
    title,
    activeSubstance: activeMatch?.[1]?.trim(),
    pregnancy: grab('Graviditet'),
    breastfeeding: grab('Amning'),
    alcohol: grab('Alkohol'),
    doping: grab('Doping'),
    bloodDonor: grab('Bloddonor'),
    usesSummary: usesMatch?.[1]?.trim().slice(0, 320),
    url: `${MEDICIN_ORIGIN}/Medicin/Praeparater/${id}`,
    medicinpriserUrl: `https://www.medicinpriser.dk/default.aspx?id=10`,
  };
}

export class MedicinClient {
  private cache = new Map<string, { at: number; value: unknown }>();

  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  async search(query: string, limit = 10): Promise<MedicinHit[]> {
    const clean = query.trim();
    if (!clean) return [];
    const key = `s:${clean.toLowerCase()}:${limit}`;
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value as MedicinHit[];

    const url = `${MEDICIN_ORIGIN}/Webservices/Search/JSONSearchResult.aspx?param=${encodeURIComponent(clean)}`;
    const res = await this.fetchImpl(
      url,
      withTimeoutInit({ headers: { 'user-agent': UA, accept: 'application/json' } }),
    );
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`Min.Medicin.dk answered HTTP ${res.status}`);
    }
    const raw: unknown = await res.json();
    const rawResults =
      raw && typeof raw === 'object' && !Array.isArray(raw) && Array.isArray((raw as { results?: unknown }).results)
        ? (raw as { results: unknown[] }).results
        : [];
    const seen = new Set<string>();
    const out: MedicinHit[] = [];

    for (const item of rawResults) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const r = item as { title?: unknown; url?: unknown };
      if (typeof r.title !== 'string' || typeof r.url !== 'string' || !r.title || !r.url) continue;
      const { title, kind } = decodeMedicinTitle(r.title);
      const idMatch = r.url.match(/\/Praeparater\/(\d+)/i);
      const id = idMatch?.[1] ?? r.url;
      const dedupeKey = `${title.toLowerCase()}|${r.url}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      const fullUrl = r.url.startsWith('http') ? r.url : `${MEDICIN_ORIGIN}${r.url.startsWith('/') ? '' : '/'}${r.url}`;
      out.push({ id, title, kind, path: r.url, url: fullUrl });
      if (out.length >= Math.min(Math.max(limit, 1), 20)) break;
    }

    setBoundedCache(this.cache, key, { at: Date.now(), value: out }, 128);
    return out;
  }

  async getPreparation(idOrQuery: string): Promise<MedicinDetail | undefined> {
    let id = /^\d+$/.test(idOrQuery.trim()) ? idOrQuery.trim() : undefined;
    if (!id) {
      const hits = await this.search(idOrQuery, 5);
      const prep = hits.find((h) => /^\d+$/.test(h.id));
      id = prep?.id;
    }
    if (!id) return undefined;

    const key = `d:${id}`;
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value as MedicinDetail;

    const target = assertHttpsAllowedHost(`${MEDICIN_ORIGIN}/Medicin/Praeparater/${id}`, MEDICIN_HOST_RE, 'Min.Medicin.dk');
    const { res } = await fetchWithRedirectGuard(
      this.fetchImpl,
      target.href,
      { headers: { 'user-agent': UA, accept: 'text/html' } },
      { allowedHostPattern: MEDICIN_HOST_RE, label: 'Min.Medicin.dk' },
    );
    if (res.status === 404) {
      await res.body?.cancel().catch(() => undefined);
      return undefined;
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`Min.Medicin.dk answered HTTP ${res.status}`);
    }
    const detail = parseMedicinDetailHtml(id, await res.text());
    setBoundedCache(this.cache, key, { at: Date.now(), value: detail }, 128);
    return detail;
  }
}
