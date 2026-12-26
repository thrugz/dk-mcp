/**
 * Official Danish court rulings client for Domsdatabasen (Domstolsstyrelsen).
 * Queries `https://domsdatabasen.dk/webapi/api/Case/...` (Supreme Court, High Courts,
 * Maritime & Commercial Court, and the 24 Danish District Courts).
 * Zero API key, zero login, zero PII. Polite 15-minute bounded cache.
 */

import { setBoundedCache, withTimeoutInit } from '../../core/http-guard.js';

const DOMS_API = 'https://domsdatabasen.dk/webapi/api/Case';
const UA = 'dk-mcp/0.2 (+https://dkmcp.dk)';
const CACHE_TTL_MS = 15 * 60_000;

export interface CourtDocumentSummary {
  id: string;
  title?: string;
  type?: string;
  ecli?: string;
  verdictDate?: string;
}

export interface CourtCaseSummary {
  id: string;
  caseNumber?: string;
  court?: string;
  instance?: string;
  profession?: string;
  caseType?: string;
  subjects: string[];
  headline: string;
  verdictDate?: string;
  ecli?: string;
  documents: CourtDocumentSummary[];
  url: string;
}

export interface CourtCaseDetail extends CourtCaseSummary {
  verdictStatus?: string;
  caseworkerCaseNumber?: string;
  participants: string[];
}

interface RawDomsDoc {
  id?: string | number;
  displayTitle?: string;
  documentType?: { displayText?: string };
  ecli?: string | null;
  verdictDateTime?: string | null;
}

interface RawDomsCase {
  id?: string | number;
  courtCaseNumber?: string;
  caseworkerCaseNumber?: string;
  officeName?: string;
  officeAbbreviation?: string;
  instance?: { displayText?: string };
  profession?: { displayText?: string };
  caseType?: { displayText?: string };
  verdictStatus?: { displayText?: string };
  caseSubjects?: { displayText?: string }[];
  headline?: string;
  documents?: RawDomsDoc[];
  participants?: { role?: { displayText?: string }; name?: string }[];
}

/** Strict Domsdatabasen case ID regex (numeric, alphanumeric, or UUID; rejects path traversal and special chars). */
export const DOMME_CASE_ID_RE = /^[0-9a-zA-Z][0-9a-zA-Z_-]{0,63}$/;

function mapCase(c: RawDomsCase): CourtCaseSummary {
  const rawDocs = Array.isArray(c.documents)
    ? c.documents.filter((d): d is RawDomsDoc => Boolean(d) && typeof d === 'object' && !Array.isArray(d))
    : [];
  const docs: CourtDocumentSummary[] = rawDocs.map((d) => ({
    id: String(d.id ?? ''),
    title: d.displayTitle,
    type: d.documentType?.displayText,
    ecli: d.ecli ?? undefined,
    verdictDate: typeof d.verdictDateTime === 'string' ? d.verdictDateTime.slice(0, 10) : undefined,
  }));
  const primaryDoc = docs.find((d) => d.verdictDate || d.ecli) ?? docs[0];
  const id = String(c.id ?? '');
  const rawSubjects = Array.isArray(c.caseSubjects) ? c.caseSubjects : [];
  return {
    id,
    caseNumber: c.courtCaseNumber || c.caseworkerCaseNumber,
    court: c.officeName || c.officeAbbreviation,
    instance: c.instance?.displayText,
    profession: c.profession?.displayText,
    caseType: c.caseType?.displayText,
    subjects: rawSubjects
      .map((s) => (s && typeof s === 'object' ? s.displayText : undefined))
      .filter((x): x is string => typeof x === 'string' && Boolean(x)),
    headline: typeof c.headline === 'string' && c.headline.trim() ? c.headline.trim() : 'Dansk retsafgørelse',
    verdictDate: primaryDoc?.verdictDate,
    ecli: primaryDoc?.ecli,
    documents: docs,
    url: `https://domsdatabasen.dk/#/sag/${encodeURIComponent(id)}`,
  };
}

export class DommeClient {
  private cache = new Map<string, { at: number; value: unknown }>();

  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  private async fetchJson<T>(url: string, allow404 = false): Promise<T | undefined> {
    let lastErr: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await this.fetchImpl(
          url,
          withTimeoutInit({ headers: { 'user-agent': UA, accept: 'application/json' } }, 9_500),
        );
        if (allow404 && res.status === 404) {
          await res.body?.cancel().catch(() => undefined);
          return undefined;
        }
        if (res.status >= 500 && attempt === 0) {
          await res.body?.cancel().catch(() => undefined);
          lastErr = new Error(`Domsdatabasen answered HTTP ${res.status}`);
          continue;
        }
        if (!res.ok) {
          await res.body?.cancel().catch(() => undefined);
          const err = new Error(`Domsdatabasen answered HTTP ${res.status}`);
          if (res.status < 500) throw err;
          lastErr = err;
          if (attempt === 0) continue;
          throw err;
        }
        return (await res.json()) as T;
      } catch (e) {
        if (e instanceof Error && /^Domsdatabasen answered HTTP 4\d\d/.test(e.message)) throw e;
        lastErr = e;
        if (attempt === 0) continue;
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
  }

  async search(query: string, limit = 8): Promise<{ totalCount: number; cases: CourtCaseSummary[] }> {
    const clean = query.trim();
    if (!clean) return { totalCount: 0, cases: [] };
    const key = `s:${clean.toLowerCase()}:${limit}`;
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value as { totalCount: number; cases: CourtCaseSummary[] };

    const url = `${DOMS_API}/search?query=${encodeURIComponent(clean)}`;
    const rawBody = await this.fetchJson<unknown>(url);
    const body =
      rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody)
        ? (rawBody as { totalCount?: unknown; cases?: unknown })
        : {};
    const rawCases = Array.isArray(body.cases)
      ? body.cases.filter((c): c is RawDomsCase => Boolean(c) && typeof c === 'object' && !Array.isArray(c))
      : [];
    const cases = rawCases.slice(0, Math.min(Math.max(limit, 1), 20)).map(mapCase);
    const totalCount =
      typeof body.totalCount === 'number' && Number.isFinite(body.totalCount) ? body.totalCount : cases.length;
    const out = { totalCount, cases };
    setBoundedCache(this.cache, key, { at: Date.now(), value: out }, 128);
    return out;
  }

  async getCase(id: string): Promise<CourtCaseDetail | undefined> {
    const cleanId = id.trim();
    if (!DOMME_CASE_ID_RE.test(cleanId)) {
      throw new Error(`Invalid Domsdatabasen case ID: "${id}".`);
    }
    const key = `g:${cleanId}`;
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value as CourtCaseDetail;

    const url = `${DOMS_API}/get/${encodeURIComponent(cleanId)}`;
    const rawVal = await this.fetchJson<unknown>(url, true);
    if (!rawVal || typeof rawVal !== 'object' || Array.isArray(rawVal)) return undefined;
    const raw = rawVal as RawDomsCase;
    const base = mapCase({ ...raw, id: raw.id ?? cleanId });
    const rawParticipants = Array.isArray(raw.participants) ? raw.participants : [];
    const detail: CourtCaseDetail = {
      ...base,
      verdictStatus: raw.verdictStatus?.displayText,
      caseworkerCaseNumber: raw.caseworkerCaseNumber,
      participants: rawParticipants
        .filter((p): p is { role?: { displayText?: string }; name?: string } => Boolean(p) && typeof p === 'object')
        .map((p) => [p.role?.displayText, typeof p.name === 'string' ? p.name.replace(/\s+/g, ' ').trim() : undefined].filter(Boolean).join(': '))
        .filter(Boolean)
        .slice(0, 8),
    };
    setBoundedCache(this.cache, key, { at: Date.now(), value: detail }, 128);
    return detail;
  }
}
