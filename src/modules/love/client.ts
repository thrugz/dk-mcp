/**
 * Official Danish Legislation via Retsinformation.dk (zero API key, zero login).
 * Search: https://www.retsinformation.dk/api/documentsearch
 * Full statutory XML: https://www.retsinformation.dk{retsinfoLink}/xml
 */

import { fetchWithRedirectGuard, readTextBounded, setBoundedCache } from '../../core/http-guard.js';

const BASE = 'https://www.retsinformation.dk';
const RETSINFO_HOST_RE = /^www\.retsinformation\.dk$/;
const UA = 'dk-mcp/0.1 (+https://dkmcp.dk)';
const XML_CACHE_TTL_MS = 30 * 60_000;
const XML_CACHE_MAX_ENTRIES = 16;
export const MAX_LOVE_XML_BYTES = 15 * 1024 * 1024;

export interface LoveHit {
  id: number;
  shortName: string;
  title: string;
  popularTitle?: string;
  ressortName?: string;
  documentType?: string;
  isHistoryFlag?: boolean;
  retsinfoLink: string;
  offentliggoerelsesDato?: string;
}

export interface ParsedParagraf {
  number: string;
  label: string;
  text: string;
}

export interface ParsedLoveXml {
  url: string;
  title: string;
  paragraffer: ParsedParagraf[];
}

function safeCodePoint(cp: number, fallback: string): string {
  return Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : fallback;
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (m, n) => safeCodePoint(Number(n), m))
    .replace(/&#x([0-9a-fA-F]+);/g, (m, h) => safeCodePoint(parseInt(h, 16), m))
    .replace(/&amp;/g, '&');
}

function stripXmlTags(s: string): string {
  return decodeXmlEntities(
    s
      .replace(/\r/g, '')
      .replace(/<\/(Linea|Stk|Exitus|Indentatio)>/g, '\n')
      .replace(/<[^>]+>/g, '')
      .split('\n')
      .map((line) => line.replace(/[ \t]+/g, ' ').trim())
      .filter(Boolean)
      .join('\n'),
  );
}

function extractSimpleTag(xml: string, tag: string, maxLen = 16_384): string | undefined {
  const open = `<${tag}>`;
  const start = xml.indexOf(open);
  if (start < 0) return undefined;
  const contentStart = start + open.length;
  const end = xml.indexOf(`</${tag}>`, contentStart);
  if (end < 0 || end - contentStart > maxLen) return undefined;
  return xml.slice(contentStart, end);
}

/**
 * Linear-time, bounded title extractor for Retsinformation XML.
 * Avoids quadratic cross-tag regex backtracking on `<TitelGruppe>[\s\S]*?<Titel>`.
 */
export function extractLoveXmlTitle(xml: string, fallback: string): string {
  let raw = extractSimpleTag(xml, 'DocumentTitle');
  if (!raw) {
    const tgOpen = '<TitelGruppe>';
    const tgStart = xml.indexOf(tgOpen);
    if (tgStart >= 0) {
      const tgContentStart = tgStart + tgOpen.length;
      const tgEnd = xml.indexOf('</TitelGruppe>', tgContentStart);
      if (tgEnd >= 0 && tgEnd - tgContentStart <= 16_384) {
        raw = extractSimpleTag(xml.slice(tgContentStart, tgEnd), 'Titel', 8_192);
      }
    }
  }
  raw = raw ?? extractSimpleTag(xml, 'ShortTitle') ?? extractSimpleTag(xml, 'Title');
  if (!raw) return fallback;
  const cleaned = stripXmlTags(raw).replace(/\n+/g, ' ').trim();
  return cleaned || fallback;
}

export function normalizeLoveSection(section: string): string {
  return section.trim().replace(/^§+\s*/, '').replace(/\.+$/, '').replace(/\s+/g, '').toLowerCase();
}

export function parseParagraffer(xml: string): ParsedParagraf[] {
  const out: ParsedParagraf[] = [];
  const re = /<Paragraf\b[^>]*>([\s\S]*?)<\/Paragraf>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    const block = m[1]!;
    const expMatch = block.match(/<Explicatus>([\s\S]*?)<\/Explicatus>/);
    const label = expMatch ? stripXmlTags(expMatch[1]!).replace(/\s+/g, ' ') : '';
    const numMatch = label.match(/§\s*([0-9]+(?:\s*[a-zæøå]{1,2})?)/i);
    const number = numMatch ? numMatch[1]!.replace(/\s+/g, '').toLowerCase() : label;
    const text = stripXmlTags(block);
    if (text) out.push({ number, label: label || `§ ${number}`, text });
  }
  return out;
}

/**
 * Retsinformation's `t=` parameter treats plain spaces as OR, so multi-word queries
 * like "asbest bygninger" match thousands of unrelated building regulations.
 * Joining terms with `AND` (when the caller did not specify boolean operators or quotes)
 * keeps all results relevant to every term.
 */
export function buildRetsinfoQuery(query: string): string {
  const trimmed = query.trim();
  if (!trimmed) return trimmed;
  if (/[+"']|\b(AND|OR|NOT)\b/.test(trimmed)) return trimmed;
  const words = trimmed.split(/\s+/).filter(Boolean);
  return words.length >= 2 ? words.join(' AND ') : trimmed;
}

export class LoveClient {
  private xmlCache = new Map<string, { at: number; doc: ParsedLoveXml }>();
  private xmlInflight = new Map<string, Promise<ParsedLoveXml>>();

  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  private async runSearch(tParam: string, includeHistory: boolean, limit: number): Promise<{ total: number; documents: LoveHit[] }> {
    const qs = new URLSearchParams({
      t: tParam,
      ps: String(Math.min(Math.max(limit * 2, 10), 40)),
    });
    if (!includeHistory) qs.set('h', 'false');
    const res = await this.fetchImpl(`${BASE}/api/documentsearch?${qs}`, {
      headers: { 'user-agent': UA, accept: 'application/json' },
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`Retsinformation search answered HTTP ${res.status}`);
    }
    const raw = (await res.json()) as { resultCount?: number; documents?: LoveHit[] } | null;
    const data = raw && typeof raw === 'object' ? raw : {};
    let docs = Array.isArray(data.documents)
      ? data.documents.filter((d): d is LoveHit => Boolean(d && typeof d === 'object'))
      : [];
    if (!includeHistory) docs = docs.filter((d) => !d.isHistoryFlag);
    return { total: typeof data.resultCount === 'number' ? data.resultCount : docs.length, documents: docs.slice(0, limit) };
  }

  async search(query: string, includeHistory = false, limit = 8): Promise<{ total: number; documents: LoveHit[] }> {
    const raw = query.trim();
    const narrowed = buildRetsinfoQuery(raw);
    const primary = await this.runSearch(narrowed, includeHistory, limit);
    if (primary.documents.length > 0 || narrowed === raw) {
      return primary;
    }
    return this.runSearch(raw, includeHistory, limit);
  }

  async fetchXml(eliLink: string): Promise<ParsedLoveXml> {
    const cleanPath = eliLink
      .trim()
      .replace(/^https?:\/\/www\.retsinformation\.dk/i, '')
      .replace(/\/xml\/?$/i, '')
      .replace(/\/+$/, '');
    if (!/^\/eli\/[a-z0-9/_-]+$/i.test(cleanPath) || cleanPath.includes('..') || cleanPath.includes('//')) {
      throw new Error(`Expected an ELI link starting with "/eli/" (from love_search), got "${eliLink}".`);
    }

    const cached = this.xmlCache.get(cleanPath);
    if (cached && Date.now() - cached.at < XML_CACHE_TTL_MS) {
      return cached.doc;
    }
    const inflight = this.xmlInflight.get(cleanPath);
    if (inflight) return inflight;

    const req = (async () => {
      const { res } = await fetchWithRedirectGuard(
        this.fetchImpl,
        `${BASE}${cleanPath}/xml`,
        { headers: { 'user-agent': UA, accept: 'application/xml, text/xml' } },
        { allowedHostPattern: RETSINFO_HOST_RE, label: 'Retsinformation', timeoutMs: 12_000 },
      );
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        throw new Error(`Retsinformation XML (${cleanPath}) answered HTTP ${res.status}`);
      }
      const xml = await readTextBounded(res, MAX_LOVE_XML_BYTES, 'Retsinformation XML');
      const title = extractLoveXmlTitle(xml, cleanPath);
      const doc: ParsedLoveXml = {
        url: `${BASE}${cleanPath}`,
        title,
        paragraffer: parseParagraffer(xml),
      };
      if (xml.trim().length > 0) {
        setBoundedCache(this.xmlCache, cleanPath, { at: Date.now(), doc }, XML_CACHE_MAX_ENTRIES);
      }
      return doc;
    })().finally(() => {
      this.xmlInflight.delete(cleanPath);
    });

    this.xmlInflight.set(cleanPath, req);
    return req;
  }
}
