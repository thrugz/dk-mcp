/**
 * Danish waste sorting (Miljøstyrelsen's official 10 national waste fractions / piktogramsystemet)
 * + live lookup of nearby Danish recycling centers (Genbrugspladser) via OpenStreetMap Nominatim.
 * Zero API key, zero login, zero PII.
 */

import { setBoundedCache, withTimeoutInit } from '../../core/http-guard.js';

const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';
const UA = 'dk-mcp/0.2 (+https://dkmcp.dk)';
const CACHE_TTL_MS = 60 * 60_000;

export interface WasteRule {
  fraction: string;
  englishName: string;
  rule: string;
  examples: string[];
  caveat?: string;
  keywords: string[];
}

export const DANISH_WASTE_RULES: readonly WasteRule[] = [
  {
    fraction: 'Mad- og drikkekartoner',
    englishName: 'Food & beverage cartons',
    rule: 'Skal tømmes/skrabes (ikke nødvendigt at vaske i varmt vand) og lægges i Mad- og drikkekartoner (ofte delt spand med Plast).',
    examples: ['Mælkekarton', 'Juicekarton', 'Yoghurtkarton', 'Hakkede tomater i karton', 'Havredrik-karton'],
    caveat: 'Låg af plast kan blive siddende på kartonen i de fleste danske kommuner.',
    keywords: ['mælkekarton', 'maelk', 'milk carton', 'juicekarton', 'yoghurtkarton', 'drikkekarton', 'madkarton', 'tetrapak', 'karton', 'havredrik'],
  },
  {
    fraction: 'Restaffald',
    englishName: 'Residual waste',
    rule: 'Snavset emballage, sammensatte materialer der ikke kan skilles ad, hygiejneaffald og visse chipsrør/pizzabakker skal i Restaffald.',
    examples: ['Snavset pizzabakke (fedt/ost)', 'Pringles-rør / chipsrør (blandet pap+metal+plast)', 'Bleer', 'Støvsugerpose', 'Chipsposer (flerlagsfolie)', 'Kattegrus', 'Skodder', 'Bagepapir', 'Køkkenrulle', 'Flamingo (små mængder)'],
    caveat: 'Pringles-rør har pap, alufolie og metalbund der ikke kan skilles ad → Restaffald i stort set alle danske kommuner (plastlåget kan dog i Plast). Snavset pizzabakke med fedt = Restaffald; helt ren pizzabakke = Pap.',
    keywords: ['pringles', 'chipsrør', 'chips', 'pizzabakke', 'pizza', 'ble', 'bleer', 'støvsuger', 'kattegrus', 'bagepapir', 'køkkenrulle', 'serviet', 'flamingo', 'isopor', 'skod', 'tandbørste', 'kaffekapsel', 'kaffefilter', 'restaffald'],
  },
  {
    fraction: 'Madaffald',
    englishName: 'Food / organic waste',
    rule: 'Alt råt og tilberedt madaffald (uden emballage) skal i den grønne biopose til Madaffald (bliver til biogas og gødning).',
    examples: ['Grøntsagsskræller', 'Kaffegrums + kaffefilter (papir)', 'Teposer (uden metalclips)', 'Æggeskaller', 'Kød- og fiskerester', 'Brødrester', 'Afskårne blomster'],
    caveat: 'Jord og potteplanter med jord hører IKKE i madaffald (skal i haveaffald eller restaffald).',
    keywords: ['madaffald', 'madrester', 'kaffegrums', 'æggeskal', 'aeggeskal', 'skræl', 'banan', 'æble', 'aeble', 'frugt', 'brød', 'kød', 'fisk', 'tepose', 'blomster', 'grøntsag', 'organisk'],
  },
  {
    fraction: 'Papir',
    englishName: 'Paper',
    rule: 'Rent og tørt papir uden plastbelægning eller madrester skal i Papir.',
    examples: ['Aviser', 'Reklamer', 'Magasiner', 'Kontorpapir', 'Kuverter (også med rude)', 'Bøger (uden hårdt bind)', 'Kvitteringer (ikke termopapir i enkelte kommuner)'],
    caveat: 'Vådt/snavset papir, gavepapir (ofte plast/glimmer) og køkkenrulle skal i Restaffald.',
    keywords: ['papir', 'avis', 'reklame', 'magasin', 'kuvert', 'kontorpapir', 'gavepapir', 'kvittering', 'bog', 'blade'],
  },
  {
    fraction: 'Pap',
    englishName: 'Cardboard',
    rule: 'Rent og tørt pap (foldet fladt) skal i Pap.',
    examples: ['Papkasser fra pakker', 'Bølgepap', 'Æggebakker (pap)', 'Toilet- og køkkenrullerør', 'Cornflakesæske', 'Ren pizzabakke uden fedt'],
    caveat: 'Fedtede pizzabakker skal i Restaffald, da fedt ødelægger papirfibrene i genanvendelsen.',
    keywords: ['pap', 'papkasse', 'bølgepap', 'æggebakke', 'aeggebakke', 'toiletrulle', 'cornflakes', 'skotøjsæske', 'cardboard'],
  },
  {
    fraction: 'Plast',
    englishName: 'Plastic',
    rule: 'Tømt/skrabet hård og blød plastemballage (flasker, bakker, poser, folie) skal i Plast.',
    examples: ['Shampoo- og sæbeflasker', 'Kødbakker af plast', 'Plastposer og bobleplast', 'Låg fra mælkekarton/Pringles', 'Urtepotter i plast', 'Plastlegetøj uden elektronik'],
    caveat: 'Plast med faremærker (fx kemikalieflasker) skal i Farligt affald. PVC-plast (fx regntøj, gummistøvler, badebolde) skal på Genbrugspladsen.',
    keywords: ['plast', 'plastik', 'plastic', 'pose', 'bobleplast', 'shampoo', 'kødbakke', 'flaske', 'låg', 'folie', 'urtepotte', 'pvc', 'legetøj'],
  },
  {
    fraction: 'Metal',
    englishName: 'Metal',
    rule: 'Tømte metaldåser, låg, folie og mindre metalgenstande skal i Metal.',
    examples: ['Konservesdåser', 'Øl- og sodavandsdåser uden pant', 'Stanniol / sølvpapir (rent)', 'Fyrfadslysholdere (alu)', 'Metallåg fra glas', 'Gryder, pander & bestik (uden elektronik)', 'Søm og skruer'],
    caveat: 'Sprayflasker/dåser under tryk (fx hårlak, deodorant) skal i Farligt affald!',
    keywords: ['metal', 'dåse', 'daase', 'konserves', 'stanniol', 'sølvpapir', 'fyrfadslys', 'stegepande', 'pande', 'gryde', 'bestik', 'alu', 'aluminium', 'skruer', 'søm', 'låg'],
  },
  {
    fraction: 'Glas',
    englishName: 'Glass',
    rule: 'Tømte glasflasker og konservesglas (gerne uden låg, som lægges i Metal/Plast) skal i Glas.',
    examples: ['Vinflasker', 'Syltetøjsglas', 'Rødbedeglas', 'Ølflasker uden pant', 'Drikkeglas (i nogle kommuner — tjek lokalt)'],
    caveat: 'Porcelæn, keramik, ildfaste fade (Pyrex), spejle og vinduesglas må IKKE i Glas (andet smeltepunkt) → Restaffald (små mængder) eller Genbrugsplads!',
    keywords: ['glas', 'vinflaske', 'syltetøjsglas', 'flaske', 'porcelæn', 'keramik', 'pyrex', 'ildfast', 'spejl', 'vinduesglas', 'drikkeglas', 'krystal'],
  },
  {
    fraction: 'Farligt affald',
    englishName: 'Hazardous waste',
    rule: 'Afleveres i den røde miljøkasse/miljøboks (hvor ordningen findes) eller direkte på Genbrugspladsen — ALDRIG i restaffald.',
    examples: ['Batterier (alle typer)', 'Elpærer / LED-pærer / lysstofrør', 'Sprayflasker (deodorant, hårlak, maling)', 'Maling, lak, terpentin & neglelak', 'Medicinrester (afleveres på apoteket)', 'Kemikalier med faremærke'],
    caveat: 'Batterier og småt elektronik må i mange kommuner også lægges i en klar pose oven på låget af skraldespanden.',
    keywords: ['batteri', 'batterier', 'pære', 'paere', 'led', 'elsparepære', 'lysstofrør', 'spray', 'deodorant', 'maling', 'neglelak', 'kemikalie', 'farligt', 'medicin', 'olie', 'sprit', 'terpentin'],
  },
  {
    fraction: 'Tekstilaffald',
    englishName: 'Textiles (worn-out)',
    rule: 'Ødelagt, hullet eller plettet tøj og tekstiler (tørt, i lukket pose) skal i Tekstilaffald. Genbrugeligt tøj gives til genbrugsbutik/tøjcontainer.',
    examples: ['Hullede strømper og underbukser', 'Slidte håndklæder og sengetøj', 'Plettede T-shirts', 'Gardiner og duge'],
    caveat: 'Vådt, muggent eller olie-/malingsplettet tøj skal i Restaffald. Sko og bælter hører typisk ikke i tekstilaffald (genbrug eller restaffald).',
    keywords: ['tøj', 'toej', 'tekstil', 'strømper', 'sokker', 'håndklæde', 'sengetøj', 'dyne', 'pude', 'sko', 'gardiner', 'klude', 'textile'],
  },
  {
    fraction: 'Elektronikaffald (WEEE) & Genbrugsplads',
    englishName: 'Electronics & bulky items',
    rule: 'Alt med ledning, stik eller batteri skal afleveres som Elektronikaffald (genbrugsplads, miljøstation eller elektronikbutik).',
    examples: ['Kabler og opladere', 'Gamle telefoner & computere', 'Elkedel, brødrister, hårtørrer', 'Lys-kæder', 'Elektronisk legetøj'],
    caveat: 'Større møbler, byggeaffald, haveaffald og imprægneret træ skal på Genbrugspladsen eller bestilles som storskrald.',
    keywords: ['elektronik', 'kabel', 'kabler', 'ledning', 'oplader', 'telefon', 'computer', 'elkedel', 'brødrister', 'lyskæde', 'storskrald', 'møbel', 'træ', 'haveaffald', 'weee'],
  },
];

export interface RecyclingCenter {
  name: string;
  displayName: string;
  lat: number;
  lon: number;
  osmUrl: string;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildWholeWordRe(word: string): RegExp {
  return new RegExp(`(?<![a-zæøå0-9])${escapeRe(word)}(?![a-zæøå0-9])`, 'i');
}

const PLAIN_TOKEN_RE = /^[a-zæøå0-9]+$/;

interface CompiledWasteRule {
  rule: WasteRule;
  keywords: { kw: string; re: RegExp }[];
  hay: string;
  hayWords: Set<string>;
}

const COMPILED_WASTE_RULES: readonly CompiledWasteRule[] = DANISH_WASTE_RULES.map((rule) => {
  const hay = `${rule.fraction} ${rule.englishName} ${rule.examples.join(' ')} ${rule.caveat ?? ''}`.toLowerCase();
  const hayWords = new Set(hay.match(/[a-zæøå0-9]+/g) ?? []);
  return {
    rule,
    keywords: rule.keywords.map((kw) => ({ kw, re: buildWholeWordRe(kw) })),
    hay,
    hayWords,
  };
});

export function sortDanishWaste(item: string): WasteRule[] {
  const q = item.trim().slice(0, 200).toLowerCase();
  if (q.length < 2) return [];
  const tokens = q
    .split(/[\s,./+-]+/)
    .filter((t) => t.length >= 2)
    .slice(0, 12);
  const tokenMatchers = tokens.map((t) => ({
    token: t,
    re: PLAIN_TOKEN_RE.test(t) ? undefined : buildWholeWordRe(t),
  }));
  const scored: { rule: WasteRule; score: number }[] = [];

  for (const entry of COMPILED_WASTE_RULES) {
    let score = 0;
    for (const { kw, re } of entry.keywords) {
      if (q === kw) {
        score += 20;
      } else if (re.test(q)) {
        score += 12;
      } else if (kw.length >= 4 && q.includes(kw)) {
        score += 10;
      } else if (tokens.some((t) => (t.length >= 4 && kw.includes(t)) || (kw.length >= 4 && t.includes(kw)))) {
        score += 5;
      }
    }
    for (const { token, re } of tokenMatchers) {
      const wholeMatch = re ? re.test(entry.hay) : entry.hayWords.has(token);
      if (wholeMatch || (token.length >= 4 && entry.hay.includes(token))) score += 2;
    }
    if (score > 0) scored.push({ rule: entry.rule, score });
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((s) => s.rule);
}

export class AffaldClient {
  private cache = new Map<string, { at: number; centers: RecyclingCenter[] }>();

  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  async searchRecyclingCenters(place: string, limit = 8): Promise<RecyclingCenter[]> {
    const clean = place.trim().slice(0, 200);
    if (!clean) return [];
    const cap = Math.min(Math.max(limit, 1), 15);
    const key = `${clean.toLowerCase()}:${cap}`;
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.centers;

    const query = /genbrug/i.test(clean) ? clean : `genbrugsplads ${clean}`;
    const url = `${NOMINATIM_URL}?q=${encodeURIComponent(query)}&countrycodes=dk&format=json&limit=${cap}`;
    const res = await this.fetchImpl(
      url,
      withTimeoutInit({ headers: { 'user-agent': UA, accept: 'application/json' } }),
    );
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`OpenStreetMap Nominatim answered HTTP ${res.status}`);
    }
    const body = (await res.json()) as unknown;

    const rows = Array.isArray(body) ? body : [];
    const centers: RecyclingCenter[] = rows
      .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
      .map((r) => {
        const latNum = Number(r.lat);
        const lonNum = Number(r.lon);
        const lat = Number.isFinite(latNum) ? latNum : 0;
        const lon = Number.isFinite(lonNum) ? lonNum : 0;
        const nameStr = typeof r.name === 'string' ? r.name : '';
        const displayStr = typeof r.display_name === 'string' ? r.display_name : '';
        const osmType = typeof r.osm_type === 'string' ? r.osm_type : '';
        const osmId = typeof r.osm_id === 'number' || typeof r.osm_id === 'string' ? r.osm_id : undefined;
        return {
          name: nameStr || displayStr.split(',')[0] || 'Genbrugsplads',
          displayName: displayStr || nameStr || 'Danmark',
          lat,
          lon,
          osmUrl:
            osmType && osmId !== undefined
              ? `https://www.openstreetmap.org/${encodeURIComponent(osmType)}/${encodeURIComponent(String(osmId))}`
              : `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}`,
        };
      });

    if (centers.length > 0) {
      setBoundedCache(this.cache, key, { at: Date.now(), centers }, 128);
    }
    return centers;
  }
}
