/**
 * Official Statistics Denmark (Danmarks Statistik) StatBank API (api.statbank.dk/v1).
 * Free, open, zero API key.
 */

import { setBoundedCache } from '../../core/http-guard.js';

const BASE = 'https://api.statbank.dk/v1';
const MAX_CSV_BYTES = 5 * 1024 * 1024;
const MAX_ERROR_BYTES = 8 * 1024;

export interface DstTable {
  id: string;
  text: string;
  unit?: string;
  updated?: string;
  firstPeriod?: string;
  latestPeriod?: string;
  variables?: string[];
}

export interface DstTableInfo {
  id: string;
  text: string;
  description?: string;
  unit?: string;
  updated?: string;
  variables?: { id: string; text: string; values?: { id: string; text: string }[] }[];
}

const DST_SYNONYMS: Record<string, string[]> = {
  boligpriser: ['ejendomssalg', 'prisindeks', 'ejendom', 'bolig', 'ej5', 'ej55', 'ej56'],
  boligpris: ['ejendomssalg', 'prisindeks', 'ejendom', 'bolig', 'ej5', 'ej55', 'ej56'],
  ejendomspriser: ['ejendomssalg', 'prisindeks', 'ejendom', 'ej5', 'ej55', 'ej56'],
  ejerlejlighed: ['ejendomssalg', 'ejerlejligheder', 'prisindeks', 'bolig', 'ej5', 'ej56'],
  ejerlejligheder: ['ejendomssalg', 'ejerlejlighed', 'prisindeks', 'bolig', 'ej5', 'ej56'],
  lejlighed: ['ejendomssalg', 'ejerlejligheder', 'bolig', 'ej5', 'ej56'],
  lejligheder: ['ejendomssalg', 'ejerlejligheder', 'bolig', 'ej5', 'ej56'],
  parcelhus: ['enfamiliehuse', 'ejendomssalg', 'prisindeks', 'ej5'],
  huspriser: ['ejendomssalg', 'prisindeks', 'enfamiliehuse', 'ej5', 'ej55'],
  'house': ['ejendomssalg', 'prisindeks', 'bolig', 'enfamiliehuse', 'ej5'],
  'housing': ['ejendomssalg', 'prisindeks', 'bolig', 'ej5', 'ej55', 'ej56'],
  'property': ['ejendomssalg', 'prisindeks', 'ejendom', 'ej5', 'ej55'],
  'real': ['ejendomssalg', 'ejendom'],
  'prices': ['prisindeks', 'priser', 'pris'],
  'price': ['prisindeks', 'priser', 'pris'],
  'prices.': ['prisindeks', 'priser'],
  inflation: ['forbrugerprisindeks', 'prisindeks', 'pris111', 'pris113', 'pris114'],
  cpi: ['forbrugerprisindeks', 'pris111'],
  forbrugerpriser: ['forbrugerprisindeks', 'pris111'],
  husleje: ['husleje', 'huslejeindeks', 'bolig', 'pris111', 'bol'],
  rent: ['husleje', 'lejebolig', 'bolig'],
  befolkning: ['folketal', 'befolkning', 'folk1a', 'indbyggere'],
  population: ['folketal', 'befolkning', 'folk1a'],
  indbyggertal: ['folketal', 'befolkning', 'folk1a'],
  arbejdsløshed: ['ledighed', 'arbejdsløshed', 'arbejdsløse', 'aku', 'aus07'],
  ledighed: ['arbejdsløshed', 'ledige', 'aus07', 'aku'],
  unemployment: ['ledighed', 'arbejdsløshed', 'aus07', 'aku'],
  løn: ['lønindeks', 'fortjeneste', 'lønninger', 'indkomst', 'ilon'],
  wages: ['lønindeks', 'fortjeneste', 'løn', 'indkomst'],
  salary: ['lønindeks', 'fortjeneste', 'løn', 'indkomst'],
  indkomst: ['indkomst', 'disponibel', 'løn', 'indkp'],
  income: ['indkomst', 'løn', 'indkp'],
  bnp: ['bruttonationalprodukt', 'nationalregnskab', 'nkn1', 'nan1'],
  gdp: ['bruttonationalprodukt', 'nationalregnskab', 'nkn1', 'nan1'],
  rente: ['rente', 'renter', 'obligationsrente', 'realkredit', 'dnrnuri', 'dnruuri'],
  renter: ['rente', 'obligationsrente', 'realkredit', 'dnrnuri', 'dnruuri'],
  mortgage: ['realkredit', 'realkreditinstitutter', 'ejendom', 'dnrnuri'],
  realkredit: ['realkreditinstitutter', 'realkreditobligationer', 'dnrnuri', 'dnruuri'],
  kriminalitet: ['anmeldte', 'forbrydelser', 'straf', 'straf11'],
  crime: ['anmeldte', 'forbrydelser', 'straf11'],
  biler: ['bilbestand', 'personbiler', 'køretøjer', 'bil5', 'bil54'],
  elbil: ['personbiler', 'drivmiddel', 'bil54', 'bil5'],
  elbiler: ['personbiler', 'drivmiddel', 'bil54', 'bil5'],
  energi: ['energiforbrug', 'elektricitet', 'ene2ha'],
  klima: ['drivhusgasser', 'co2', 'emission', 'mru1'],
};

function tokenizeQuery(query: string): string[] {
  return query
    .trim()
    .toLowerCase()
    .split(/[\s,;/]+/)
    .map((t) => t.replace(/^[^\p{L}\p{N}_-]+|[^\p{L}\p{N}_-]+$/gu, ''))
    .filter((t) => t.length >= 2);
}

export function expandDstQueryGroups(query: string): { raw: string; groups: string[][] } {
  const raw = query.trim().toLowerCase();
  const tokens = tokenizeQuery(raw);
  const groups: string[][] = [];
  for (const tok of tokens) {
    const terms = new Set<string>([tok]);
    const direct = Object.hasOwn(DST_SYNONYMS, tok) ? DST_SYNONYMS[tok] : undefined;
    if (direct) {
      for (const s of direct) terms.add(s);
    }
    // Simple Danish plural/definite suffix stemmer for common endings
    if (tok.length >= 5) {
      const stem = tok.replace(/(erne|ene|er|et|en|s)$/, '');
      if (stem.length >= 4 && stem !== tok) {
        terms.add(stem);
        const stemSyns = Object.hasOwn(DST_SYNONYMS, stem) ? DST_SYNONYMS[stem] : undefined;
        if (stemSyns) {
          for (const s of stemSyns) terms.add(s);
        }
      }
    }
    groups.push(Array.from(terms));
  }
  return { raw, groups };
}

export function scoreDstTable(table: DstTable, query: string): number {
  const { raw, groups } = expandDstQueryGroups(query);
  if (!raw) return 0;
  const idLow = table.id.toLowerCase();
  const textLow = table.text.toLowerCase();
  const varsLow = (table.variables ?? []).join(' ').toLowerCase();
  const hay = `${idLow} ${textLow} ${varsLow}`;

  if (idLow === raw) return 1000;
  let score = 0;
  if (idLow.startsWith(raw)) score += 120;
  if (textLow.includes(raw)) score += 90;
  else if (hay.includes(raw)) score += 45;

  let matchedGroups = 0;
  for (const alts of groups) {
    let bestGroupScore = 0;
    for (let i = 0; i < alts.length; i++) {
      const term = alts[i]!;
      const isOriginal = i === 0;
      const boost = isOriginal ? 1 : 0.7;
      if (idLow === term) {
        bestGroupScore = Math.max(bestGroupScore, 110 * boost);
      } else if (textLow.includes(term)) {
        bestGroupScore = Math.max(bestGroupScore, 40 * boost);
      } else if (varsLow.includes(term)) {
        bestGroupScore = Math.max(bestGroupScore, 18 * boost);
      } else if (idLow.includes(term)) {
        bestGroupScore = Math.max(bestGroupScore, 24 * boost);
      }
    }
    if (bestGroupScore > 0) {
      matchedGroups++;
      score += bestGroupScore;
    }
  }

  if (groups.length > 0 && matchedGroups === 0 && score === 0) return 0;
  // Strong preference for matching all query concepts
  if (groups.length > 1 && matchedGroups === groups.length) score += 35;
  // Slightly prefer actively updated tables (with recent latestPeriod)
  const latestYear = Number((table.latestPeriod ?? '').slice(0, 4));
  if (Number.isFinite(latestYear) && latestYear >= 2024) score += 6;
  return score;
}

const RELATIVE_LAST_N_RE = /^\(?-(\d+)\)?\*?$/;

async function readSmallErrorText(res: Response, maxBytes = MAX_ERROR_BYTES): Promise<string> {
  if (!res.body) {
    return (await res.text()).slice(0, maxBytes);
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      const take = Math.min(value.byteLength, maxBytes - total);
      chunks.push(take === value.byteLength ? value : value.subarray(0, take));
      total += take;
      if (total >= maxBytes) {
        await reader.cancel().catch(() => undefined);
        break;
      }
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // already released
    }
  }
  return Buffer.concat(chunks, total).toString('utf8');
}

export async function readCsvLinesBounded(
  res: Response,
  maxLines: number,
  maxBytes = MAX_CSV_BYTES,
): Promise<{ lines: string[]; truncated: boolean }> {
  if (!res.body) {
    const raw = await res.text();
    const rawBuf = Buffer.from(raw, 'utf8');
    let text = raw;
    let truncatedByBytes = false;
    if (rawBuf.byteLength > maxBytes) {
      text = rawBuf.subarray(0, maxBytes).toString('utf8');
      const lastNl = text.lastIndexOf('\n');
      text = lastNl >= 0 ? text.slice(0, lastNl) : '';
      truncatedByBytes = true;
    }
    const allLines = text
      .replace(/^\uFEFF/, '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const truncated = truncatedByBytes || allLines.length > maxLines;
    return { lines: allLines.slice(0, maxLines), truncated };
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  const lines: string[] = [];
  let buf = '';
  let totalBytes = 0;
  let isFirstLine = true;
  let truncated = false;

  const pushLine = (rawLine: string): void => {
    const cleaned = (isFirstLine ? rawLine.replace(/^\uFEFF/, '') : rawLine).trim();
    if (cleaned) {
      isFirstLine = false;
      lines.push(cleaned);
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      let hitByteCap = false;
      if (value && value.byteLength > 0) {
        const remaining = maxBytes - totalBytes;
        if (value.byteLength > remaining) {
          if (remaining > 0) {
            buf += decoder.decode(value.subarray(0, remaining), { stream: false });
          }
          totalBytes = maxBytes + 1;
          hitByteCap = true;
        } else {
          totalBytes += value.byteLength;
          buf += decoder.decode(value, { stream: !done });
        }
      } else if (done) {
        buf += decoder.decode();
      }

      let nlIdx: number;
      while ((nlIdx = buf.indexOf('\n')) >= 0) {
        const rawLine = buf.slice(0, nlIdx);
        buf = buf.slice(nlIdx + 1);
        pushLine(rawLine);
        if (lines.length >= maxLines) {
          if (!done || buf.trim().length > 0) truncated = true;
          await reader.cancel().catch(() => undefined);
          return { lines, truncated };
        }
      }

      if (hitByteCap) {
        truncated = true;
        await reader.cancel().catch(() => undefined);
        return { lines, truncated };
      }

      if (done) {
        if (buf.length > 0 && lines.length < maxLines) {
          pushLine(buf);
        }
        break;
      }
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // already released
    }
  }

  return { lines, truncated };
}

export class DstClient {
  private tablesCache?: { at: number; tables: DstTable[] };
  private tablesInflight?: Promise<DstTable[]>;
  private tableInfoCache = new Map<string, { at: number; info: DstTableInfo }>();
  private tableInfoInflight = new Map<string, Promise<DstTableInfo>>();

  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  async listTables(): Promise<DstTable[]> {
    if (this.tablesCache && Date.now() - this.tablesCache.at < 30 * 60_000) return this.tablesCache.tables;
    if (this.tablesInflight) return this.tablesInflight;

    this.tablesInflight = (async () => {
      const res = await this.fetchImpl(`${BASE}/tables?lang=da&format=JSON`, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(12_000),
      });
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        throw new Error(`StatBank answered HTTP ${res.status}`);
      }
      const parsed = (await res.json()) as unknown;
      if (!Array.isArray(parsed)) {
        throw new Error('StatBank tables returned an invalid payload.');
      }
      const tables = parsed.filter(
        (t): t is DstTable => Boolean(t && typeof t === 'object' && typeof (t as DstTable).id === 'string'),
      );
      if (tables.length > 0) {
        this.tablesCache = { at: Date.now(), tables };
      }
      return tables;
    })().finally(() => {
      this.tablesInflight = undefined;
    });

    return this.tablesInflight;
  }

  async searchTables(query: string, limit = 12): Promise<DstTable[]> {
    const all = await this.listTables();
    const ranked: { table: DstTable; score: number }[] = [];
    for (const table of all) {
      const score = scoreDstTable(table, query);
      if (score > 0) ranked.push({ table, score });
    }
    ranked.sort((a, b) => b.score - a.score || (b.table.latestPeriod ?? '').localeCompare(a.table.latestPeriod ?? ''));
    return ranked.slice(0, limit).map((r) => r.table);
  }

  async tableInfo(tableId: string): Promise<DstTableInfo> {
    const id = tableId.trim().toUpperCase();
    if (!/^[A-Z0-9_]+$/.test(id)) throw new Error(`Invalid StatBank table id "${tableId}".`);
    const cached = this.tableInfoCache.get(id);
    if (cached && Date.now() - cached.at < 30 * 60_000) return cached.info;
    const inflight = this.tableInfoInflight.get(id);
    if (inflight) return inflight;

    const req = (async () => {
      const res = await this.fetchImpl(`${BASE}/tableinfo/${encodeURIComponent(id)}?lang=da&format=JSON`, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(12_000),
      });
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        throw new Error(`StatBank tableinfo(${id}) answered HTTP ${res.status}`);
      }
      const parsed = (await res.json()) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error(`StatBank tableinfo(${id}) returned an invalid payload.`);
      }
      const info = parsed as DstTableInfo;
      if (typeof info.id === 'string' && info.id.length > 0 && Array.isArray(info.variables) && info.variables.length > 0) {
        setBoundedCache(this.tableInfoCache, id, { at: Date.now(), info }, 100);
      }
      return info;
    })().finally(() => {
      this.tableInfoInflight.delete(id);
    });

    this.tableInfoInflight.set(id, req);
    return req;
  }

  /**
   * Resolve client-side convenience selectors (such as "(-4)" or "-4" for the last 4 periods)
   * into concrete StatBank value IDs using tableInfo, since StatBank's POST /v1/data rejects
   * "(-N)" with HTTP 400 EXTRACT-EMPTY.
   */
  async resolveVariables(
    tableId: string,
    variables: { code: string; values: string[] }[],
  ): Promise<{ code: string; values: string[] }[]> {
    const needsInfo = variables.some((v) => v.values.some((val) => RELATIVE_LAST_N_RE.test(val.trim())));
    if (!needsInfo) return variables;

    const info = await this.tableInfo(tableId);
    const varsByLower = new Map((info.variables ?? []).map((v) => [v.id.toLowerCase(), v]));

    return variables.map((v) => {
      const meta = varsByLower.get(v.code.trim().toLowerCase());
      const resolvedValues: string[] = [];
      for (const rawVal of v.values) {
        const trimmed = rawVal.trim();
        const m = RELATIVE_LAST_N_RE.exec(trimmed);
        if (m && meta?.values?.length) {
          const n = Math.min(Math.max(Number(m[1]), 1), meta.values.length);
          for (const item of meta.values.slice(-n)) {
            if (!resolvedValues.includes(item.id)) resolvedValues.push(item.id);
          }
        } else {
          resolvedValues.push(trimmed);
        }
      }
      return {
        code: meta?.id ?? v.code,
        values: resolvedValues,
      };
    });
  }

  async queryData(
    tableId: string,
    variables: { code: string; values: string[] }[],
    maxRows = 40,
  ): Promise<{ header: string[]; rows: string[][]; totalRows: number; truncated?: boolean }> {
    const id = tableId.trim().toUpperCase();
    if (!/^[A-Z0-9_]+$/.test(id)) throw new Error(`Invalid StatBank table id "${tableId}".`);
    const rowCap = Math.min(Math.max(Math.trunc(maxRows), 1), 150);
    const resolvedVariables = await this.resolveVariables(id, variables);
    const res = await this.fetchImpl(`${BASE}/data`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'text/csv, text/plain' },
      signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({
        table: id,
        format: 'CSV',
        lang: 'da',
        variables: resolvedVariables,
      }),
    });
    if (!res.ok) {
      const text = await readSmallErrorText(res);
      let detail = text.trim().slice(0, 300);
      try {
        const parsed = JSON.parse(text) as { message?: string; errorTypeCode?: string } | null;
        if (parsed && typeof parsed === 'object' && typeof parsed.message === 'string') {
          detail = parsed.message;
        }
      } catch {
        // plain text error
      }
      throw new Error(`StatBank data(${id}) HTTP ${res.status}: ${detail}`);
    }
    const { lines, truncated } = await readCsvLinesBounded(res, rowCap + 1, MAX_CSV_BYTES);
    if (!lines.length) return { header: [], rows: [], totalRows: 0, truncated };
    const header = lines[0]!.split(';');
    const rows = lines.slice(1, rowCap + 1).map((l) => l.split(';'));
    return {
      header,
      rows,
      totalRows: rows.length,
      ...(truncated ? { truncated: true } : {}),
    };
  }
}
