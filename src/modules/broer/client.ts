/**
 * Live Danish bridge & crossing status (Storebæltsbroen & Øresundsbron)
 * plus quick directory of major Danish island ferry operators (Ø-færger).
 * Zero API key, zero login, zero PII. 3-minute polite cache.
 */

import { withTimeoutInit } from '../../core/http-guard.js';

const STOREBAELT_URL = 'https://storebaelt.dk/trafik-vejr/';
const ORESUND_URL = 'https://www.oresundsbron.com/da/trafikinformation';
const UA = 'dk-mcp/0.2 (+https://dkmcp.dk)';
const CACHE_TTL_MS = 3 * 60_000;

export interface BridgeStatus {
  name: string;
  status: string;
  details?: string;
  url: string;
  ok: boolean;
}

export interface IslandFerryRoute {
  route: string;
  operator: string;
  region: string;
  url: string;
}

export const DANISH_FERRY_ROUTES: readonly IslandFerryRoute[] = [
  { route: 'Aarhus – Odden / Ebeltoft – Odden', operator: 'Molslinjen', region: 'Jylland ↔ Sjælland', url: 'https://www.molslinjen.dk/' },
  { route: 'Rønne – Ystad / Køge (Bornholm)', operator: 'Bornholmslinjen', region: 'Bornholm', url: 'https://www.bornholmslinjen.dk/' },
  { route: 'Kalundborg – Ballen / Hou – Sælvig (Samsø)', operator: 'Samsølinjen / Samsø Rederi', region: 'Samsø', url: 'https://www.tilsamsoe.dk/' },
  { route: 'Svendborg – Ærøskøbing / Fynshav – Søby (Ærø)', operator: 'Ærøfærgerne', region: 'Ærø', url: 'https://www.aeroe-ferry.dk/' },
  { route: 'Esbjerg – Nordby (Fanø)', operator: 'Fanølinjen', region: 'Fanø', url: 'https://www.fanoelinjen.dk/' },
  { route: 'Frederikshavn – Vesterø (Læsø)', operator: 'Læsøfærgen', region: 'Læsø', url: 'https://www.laesoe-line.dk/' },
  { route: 'Spodsbjerg – Tårs (Langeland – Lolland)', operator: 'Langelandslinjen', region: 'Langeland ↔ Lolland', url: 'https://www.langelandslinjen.dk/' },
  { route: 'Bøjden – Fynshav (Fyn – Als)', operator: 'Alslinjen', region: 'Fyn ↔ Als', url: 'https://www.alslinjen.dk/' },
  { route: 'Helsingør – Helsingborg', operator: 'Øresundslinjen', region: 'Nordsjælland ↔ Sverige', url: 'https://www.oresundslinjen.dk/' },
];

function safeFromCodePoint(cp: number, fallback: string): string {
  return Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : fallback;
}

function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (m, hex) => safeFromCodePoint(Number.parseInt(hex, 16), m))
    .replace(/&#(\d+);/g, (m, dec) => safeFromCodePoint(Number.parseInt(dec, 10), m))
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseStorebaeltHtml(html: string): BridgeStatus {
  const sanitized = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ');

  const statusMatch =
    sanitized.match(/Broen er[^<]{0,200}/i) ??
    sanitized.match(/storebæltsbroen er[^<]{0,200}/i) ??
    sanitized.match(/--bridge-(open|closed|warning)-bg[\s\S]{0,400}<span[^>]*>([^<]{4,160})<\/span>/i);

  let status = 'Status ikke fundet på forsiden — tjek storebaelt.dk';
  if (statusMatch) {
    const raw = statusMatch[2] ?? statusMatch[0];
    status = decodeHtmlEntities(raw.replace(/<[^>]+>/g, ' ').replace(/:\s*$/, ''));
  }

  // Only inspect explicit bridge status banner (avoid matching unrelated navbar visually-hidden spans or FAQ text)
  const bannerMatch = sanitized.match(/--bridge-(open|closed|warning)-bg[\s\S]{0,600}/i);
  const bannerText = bannerMatch
    ? decodeHtmlEntities(bannerMatch[0].replace(/<[^>]+>/g, ' '))
    : '';
  const detailMatch = bannerMatch?.[0].match(/visually-hidden">([^<]+)<\/span><span[^>]*>([^<]+)<\/span>/i);
  if (detailMatch) {
    const primary = decodeHtmlEntities(detailMatch[2]!);
    if (primary.length >= 6) status = primary;
  }

  const isWarningOrClosed = Boolean(bannerMatch && /--bridge-(closed|warning)-bg/i.test(bannerMatch[0]));
  const statusMentionsWind = /vindfølsomme køretøjer|kraftig vind|lukket for vind|blæst|advarsel/i.test(
    `${status} ${isWarningOrClosed ? bannerText : ''}`,
  );
  const windNote =
    statusMentionsWind && !/åben for al trafik/i.test(status)
      ? 'Vindvarsel aktivt — tjek begrænsninger for vindfølsomme køretøjer på storebaelt.dk.'
      : undefined;

  return {
    name: 'Storebæltsbroen',
    status,
    details: windNote,
    url: STOREBAELT_URL,
    ok: true,
  };
}

export function parseOresundHtml(html: string): BridgeStatus {
  const clean = decodeHtmlEntities(
    html
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  );
  const statusMatch =
    clean.match(/Øresundsbron er\s+(?:åben|lukket|begrænset)[^.]{0,120}/i) ??
    clean.match(/Broen er\s+(?:åben|lukket|begrænset)[^.]{0,120}/i) ??
    clean.match(/Status på broen\s+([^.]{10,160})/i);

  const status = statusMatch ? (statusMatch[1] ?? statusMatch[0]).trim() : 'Trafikinformation tilgængelig på oresundsbron.com';
  const alertMatch = clean.match(
    /(?<![a-zæøå])(?:vejarbejde|vindvarsel|kraftig vind|ulykke|forsinkelse på|broen er lukket|spærret)[^.]{6,160}/i,
  );

  return {
    name: 'Øresundsbron',
    status,
    details: alertMatch ? alertMatch[0].trim() : undefined,
    url: ORESUND_URL,
    ok: true,
  };
}

export class BroerClient {
  private storebaeltCache?: { at: number; status: BridgeStatus };
  private oresundCache?: { at: number; status: BridgeStatus };

  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  private async fetchBridge(
    url: string,
    name: string,
    parse: (html: string) => BridgeStatus,
  ): Promise<BridgeStatus> {
    try {
      const res = await this.fetchImpl(url, withTimeoutInit({ headers: { 'user-agent': UA, accept: 'text/html' } }));
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        return { name, status: 'Kunne ikke hente live status lige nu', url, ok: false };
      }
      const html = await res.text();
      if (!html.trim()) {
        return { name, status: 'Kunne ikke hente live status lige nu', url, ok: false };
      }
      return parse(html);
    } catch {
      return { name, status: 'Kunne ikke hente live status lige nu', url, ok: false };
    }
  }

  async getBridgeStatus(): Promise<BridgeStatus[]> {
    const now = Date.now();
    const cachedSb = this.storebaeltCache && now - this.storebaeltCache.at < CACHE_TTL_MS ? this.storebaeltCache.status : undefined;
    const cachedOb = this.oresundCache && now - this.oresundCache.at < CACHE_TTL_MS ? this.oresundCache.status : undefined;

    const [sb, ob] = await Promise.all([
      cachedSb
        ? Promise.resolve(cachedSb)
        : this.fetchBridge(STOREBAELT_URL, 'Storebæltsbroen', parseStorebaeltHtml).then((s) => {
            if (s.ok) this.storebaeltCache = { at: Date.now(), status: s };
            return s;
          }),
      cachedOb
        ? Promise.resolve(cachedOb)
        : this.fetchBridge(ORESUND_URL, 'Øresundsbron', parseOresundHtml).then((s) => {
            if (s.ok) this.oresundCache = { at: Date.now(), status: s };
            return s;
          }),
    ]);

    return [sb, ob];
  }

  filterFerries(query?: string): IslandFerryRoute[] {
    if (!query?.trim()) return [...DANISH_FERRY_ROUTES];
    const q = query.trim().toLowerCase();
    return DANISH_FERRY_ROUTES.filter(
      (f) => f.route.toLowerCase().includes(q) || f.operator.toLowerCase().includes(q) || f.region.toLowerCase().includes(q),
    );
  }
}
