/**
 * Live Danish news from DR Nyheder official RSS feeds (no API key, zero PII).
 */

import * as cheerio from 'cheerio';

export const DR_SECTIONS = {
  allenyheder: 'https://www.dr.dk/nyheder/service/feeds/allenyheder',
  indland: 'https://www.dr.dk/nyheder/service/feeds/indland',
  udland: 'https://www.dr.dk/nyheder/service/feeds/udland',
  penge: 'https://www.dr.dk/nyheder/service/feeds/penge',
  politik: 'https://www.dr.dk/nyheder/service/feeds/politik',
  sporten: 'https://www.dr.dk/nyheder/service/feeds/sporten',
  viden: 'https://www.dr.dk/nyheder/service/feeds/viden',
  kultur: 'https://www.dr.dk/nyheder/service/feeds/kultur',
} as const;

export type DrSection = keyof typeof DR_SECTIONS;

export interface NewsItem {
  title: string;
  link: string;
  pubDate: string;
  summary: string;
}

export class DrNewsClient {
  private cache = new Map<string, { at: number; items: NewsItem[] }>();

  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  async headlines(section: DrSection = 'allenyheder', limit = 10): Promise<NewsItem[]> {
    if (!Object.hasOwn(DR_SECTIONS, section)) {
      throw new Error(`Unknown DR Nyheder section: "${String(section)}".`);
    }
    const url = DR_SECTIONS[section];
    const hit = this.cache.get(section);
    if (hit && Date.now() - hit.at < 5 * 60_000) return hit.items.slice(0, limit);

    const res = await this.fetchImpl(url, {
      headers: { accept: 'application/rss+xml, application/xml, text/xml' },
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`DR RSS answered HTTP ${res.status}`);
    }
    const xml = await res.text();
    const $ = cheerio.load(xml, { xmlMode: true });
    const items: NewsItem[] = [];
    $('item').each((_, el) => {
      const node = $(el);
      const title = node.find('title').first().text().replace(/\s+/g, ' ').trim();
      const link = node.find('link').first().text().trim();
      const pubDate = node.find('pubDate').first().text().trim();
      const summary = node.find('description').first().text().replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
      if (title) items.push({ title, link, pubDate, summary });
    });
    this.cache.set(section, { at: Date.now(), items });
    return items.slice(0, limit);
  }
}
