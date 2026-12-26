/**
 * Bruun Rasmussen (Denmark's premier design, furniture & art auction house) search client.
 * Parses SSR lot cards from `https://bruun-rasmussen.dk/m/lots?q=...` using cheerio.
 * Zero API key, zero login, zero PII. Polite 10-minute bounded cache.
 */

import * as cheerio from 'cheerio';
import { assertHttpsAllowedHost, setBoundedCache, withTimeoutInit } from '../../core/http-guard.js';

const BR_BASE = 'https://bruun-rasmussen.dk';
const BR_HOST_RE = /^(?:www\.)?bruun-rasmussen\.dk$/i;
const UA = 'dk-mcp/0.2 (+https://dkmcp.dk)';
const CACHE_TTL_MS = 10 * 60_000;

export interface AuctionLot {
  id: string;
  lotNumber?: string;
  title: string;
  estimate?: string;
  priceText?: string;
  status?: string;
  url: string;
}

export function parseBruunRasmussenLots(html: string, limit = 12): AuctionLot[] {
  const $ = cheerio.load(html);
  const lots: AuctionLot[] = [];

  $('li[id^="lot_"]').each((_, el) => {
    if (lots.length >= limit) return false;
    const li = $(el);
    const id = (li.attr('id') ?? '').replace(/^lot_/, '');
    const anchor = li.find('a[href^="/m/lots/"]').first();
    const href = anchor.attr('href') ?? (id ? `/m/lots/${id}` : '');
    const lotNumber = li.find('header').first().text().replace(/\s+/g, ' ').trim() || undefined;
    const title = li.find('p.description').first().text().replace(/\s+/g, ' ').trim();
    if (!title) return;

    const fullText = li.text().replace(/\s+/g, ' ').trim();
    const estMatch = fullText.match(/(?:Estimate|Vurdering)\s*:\s*([A-Z]{3}\s*[\d.,–-]+|[\d.,–-]+\s*(?:kr\.?|DKK))/i);
    const bidMatch = fullText.match(
      /(?:Current bid|Next bid|Aktuelt bud|Næste bud|Price realised|Hammerslag)\s*:\s*([^|]+?)(?=\s*(?:Sold|Solgt|Closes|Lukker|$))/i,
    );
    const status = /\b(Sold|Solgt)\b/i.test(fullText) ? 'Sold' : 'Active / Upcoming';

    lots.push({
      id,
      lotNumber,
      title,
      estimate: estMatch?.[1]?.trim(),
      priceText: bidMatch?.[1]?.trim(),
      status,
      url: href.startsWith('http') ? href : `${BR_BASE}${href}`,
    });
  });

  return lots;
}

export class AuktionerClient {
  private cache = new Map<string, { at: number; lots: AuctionLot[] }>();

  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  private async fetchHtmlWithGateway(initialUrl: string): Promise<string> {
    let current = assertHttpsAllowedHost(initialUrl, BR_HOST_RE, 'Bruun Rasmussen').href;
    const cookies = new Map<string, string>();

    for (let hop = 0; hop < 6; hop++) {
      const cookieHeader = Array.from(cookies.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join('; ');
      const res = await this.fetchImpl(
        current,
        withTimeoutInit({
          redirect: 'manual',
          headers: {
            'user-agent': UA,
            accept: 'text/html',
            ...(cookieHeader ? { cookie: cookieHeader } : {}),
          },
        }),
      );
      const setCookies =
        typeof res.headers.getSetCookie === 'function'
          ? res.headers.getSetCookie()
          : res.headers.get('set-cookie')
            ? [res.headers.get('set-cookie')!]
            : [];
      for (const sc of setCookies) {
        const kv = sc.split(';')[0] ?? '';
        const eq = kv.indexOf('=');
        if (eq > 0) cookies.set(kv.slice(0, eq).trim(), kv.slice(eq + 1).trim());
      }
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        await res.body?.cancel().catch(() => undefined);
        if (!loc) throw new Error(`Bruun Rasmussen redirect missing location (HTTP ${res.status})`);
        current = assertHttpsAllowedHost(loc, BR_HOST_RE, 'Bruun Rasmussen', current).href;
        continue;
      }
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        throw new Error(`Bruun Rasmussen answered HTTP ${res.status}`);
      }
      return await res.text();
    }
    throw new Error('Bruun Rasmussen exceeded redirect limit.');
  }

  async search(query: string, limit = 12): Promise<AuctionLot[]> {
    const clean = query.trim();
    if (!clean) return [];
    const cap = Math.min(Math.max(limit, 1), 24);
    const key = `${clean.toLowerCase()}:${cap}`;
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.lots;

    const html = await this.fetchHtmlWithGateway(`${BR_BASE}/m/lots?q=${encodeURIComponent(clean)}`);
    const lots = parseBruunRasmussenLots(html, cap);
    setBoundedCache(this.cache, key, { at: Date.now(), lots }, 128);
    return lots;
  }
}
