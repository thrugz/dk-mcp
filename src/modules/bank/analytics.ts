/**
 * Pure in-memory Danish spending categorization and recurring subscription detection.
 * Runs live on fetched transactions — nothing is ever written to disk.
 */

import { Transaction } from './client.js';

export interface NormalizedTx {
  date: string;
  merchant: string;
  amount: number; // negative = outflow (debit), positive = inflow (credit)
  currency: string;
  category: string;
  note: string;
}

const CATEGORY_RULES: { category: string; pattern: RegExp }[] = [
  {
    category: 'Dagligvarer',
    pattern:
      /(?<![\p{L}\p{N}])(netto|rema\s*1000|f[øo]tex|bilka|nemlig|meny|superbrugsen|dagli[' ]?brugsen|kvickly|coop\s*365|365discount|lidl|irma|spar|min\s*k[øo]bmand|l[øo]vbjerg|abc\s*lavpris)(?![\p{L}\p{N}])/iu,
  },
  {
    category: 'Transport & Brændstof',
    pattern:
      /(?<![\p{L}\p{N}])(rejsekort|dsb|movia|metro|midttrafik|sydtrafik|nordjyllands\s*trafik|circle\s*k|ok\s*plus|ok\s*benzin|q8|shell|ingo|uno-?x|clever|e\.on|tesla\s*supercharger|easypark|parkpark|apcoa|brobizz|storeb[æa]lt|[øo]resund(?:sbro(?:n|en))?)(?![\p{L}\p{N}])/iu,
  },
  {
    category: 'Bolig, El & Forsyning',
    pattern:
      /(?<![\p{L}\p{N}])([øo]rsted|norlys|andel\s*energi|ewii|verdo|hofor|forsyning|husleje|ejendom|totalkredit|realkredit|nykredit\s*realkredit|nordea\s*kredit|jyske\s*realkredit|tryg|topdanmark|alm\.\s*brand|codan|gf\s*forsikring|l[æa]rerstandens|alka)(?![\p{L}\p{N}])/iu,
  },
  {
    category: 'Abonnementer & Tele',
    pattern:
      /(?<![\p{L}\p{N}])(spotify|netflix|apple\.com|icloud|youtube|disney|max\.com|hbo|viaplay|tv\s*2\s*play|dr\s*tv|yousee|tdc|telia|telenor|3\s*mobil|oister|cbb|telmore|eesy|lebara|openai|anthropic|claude|chatgpt|github|microsoft|adobe|dropbox|saxo|mofibo|podimo|politiken|berlingske|zetland)(?![\p{L}\p{N}])/iu,
  },
  {
    category: 'Restaurant & Takeaway',
    pattern:
      /(?<![\p{L}\p{N}])(wolt|just\s*eat|foodora|espresso\s*house|joe\s*&\s*the\s*juice|lagkagehuset|emmerys|bager|cafe|caf[ée]|restaurant|pizza|sushi|burger|mcdonald|max\s*burger|sunset\s*boulevard|starbucks|7-eleven)(?![\p{L}\p{N}])/iu,
  },
  {
    category: 'Børn, Skole & Fritid',
    pattern:
      /(?<![\p{L}\p{N}])(holdsport|aula|institution|dagtilbud|sfo|fritid|sv[øo]mmehal|fitness|puregym|sats|loop\s*fitness|fodbold|h[åa]ndbold|biograf|nordisk\s*film|tivoli|legoland|zoo)(?![\p{L}\p{N}])/iu,
  },
  {
    category: 'MobilePay & Overførsler',
    pattern: /(?<![\p{L}\p{N}])(mobilepay|overf[øo]rsel|straksoverf[øo]rsel)(?![\p{L}\p{N}])/iu,
  },
];

export function classifyDanishMerchant(text: string): string {
  for (const rule of CATEGORY_RULES) {
    if (rule.pattern.test(text)) return rule.category;
  }
  return 'Andet';
}

export function normalizeTransaction(tx: Transaction): NormalizedTx {
  const rawAmt = Number(tx.transaction_amount?.amount ?? 0);
  const abs = Math.abs(Number.isFinite(rawAmt) ? rawAmt : 0);
  const isDebit = tx.credit_debit_indicator === 'DBIT' || rawAmt < 0;
  const amount = isDebit ? -abs : abs;
  const note = (tx.remittance_information ?? []).join(' ').replace(/\s+/g, ' ').trim() || tx.note || '';
  const merchant =
    (isDebit ? tx.creditor?.name : tx.debtor?.name)?.trim() ||
    note.split(/\s{2,}|,/)[0]?.trim() ||
    'Ukendt';
  const combined = `${merchant} ${note}`;
  return {
    date: tx.booking_date || tx.transaction_date || tx.value_date || '?',
    merchant,
    amount,
    currency: (tx.transaction_amount?.currency || 'DKK').toUpperCase(),
    category: classifyDanishMerchant(combined),
    note,
  };
}

export interface RecurringCandidate {
  merchant: string;
  months: number;
  avgAmount: number;
  currency: string;
}

export interface CurrencyTotals {
  totalOutflow: number;
  totalInflow: number;
  net: number;
  count: number;
}

export interface SpendingSummary {
  totalOutflow: number;
  totalInflow: number;
  net: number;
  currency: string;
  currencies: string[];
  mixedCurrencies: boolean;
  byCurrency: Record<string, CurrencyTotals>;
  currencyWarning?: string;
  byCategory: { category: string; total: number; count: number }[];
  topMerchants: { merchant: string; total: number; count: number }[];
  recurring: RecurringCandidate[];
}

export function summarizeSpending(raw: Transaction[]): SpendingSummary {
  const list = raw.map(normalizeTransaction);
  const byCurrencyRaw = new Map<string, CurrencyTotals>();
  for (const tx of list) {
    const entry = byCurrencyRaw.get(tx.currency) ?? { totalOutflow: 0, totalInflow: 0, net: 0, count: 0 };
    if (tx.amount < 0) entry.totalOutflow += Math.abs(tx.amount);
    else entry.totalInflow += tx.amount;
    entry.count += 1;
    byCurrencyRaw.set(tx.currency, entry);
  }

  const currencies = Array.from(byCurrencyRaw.keys()).sort();
  const mixedCurrencies = currencies.length > 1;
  const currency = byCurrencyRaw.has('DKK') ? 'DKK' : (list[0]?.currency ?? 'DKK');

  const byCurrency: Record<string, CurrencyTotals> = {};
  for (const [cur, totals] of byCurrencyRaw.entries()) {
    byCurrency[cur] = {
      totalOutflow: Math.round(totals.totalOutflow * 100) / 100,
      totalInflow: Math.round(totals.totalInflow * 100) / 100,
      net: Math.round((totals.totalInflow - totals.totalOutflow) * 100) / 100,
      count: totals.count,
    };
  }

  let totalOutflow = 0;
  let totalInflow = 0;
  const catMap = new Map<string, { total: number; count: number }>();
  const merchMap = new Map<string, { total: number; count: number }>();
  const recurringMap = new Map<
    string,
    { merchant: string; currency: string; total: number; count: number; months: Set<string>; amounts: number[] }
  >();
  const canonicalName = new Map<string, string>();

  for (const tx of list) {
    const k = tx.merchant.toLowerCase();
    if (!canonicalName.has(k)) canonicalName.set(k, tx.merchant);

    if (tx.amount < 0) {
      const spent = Math.abs(tx.amount);
      const rKey = `${k}\0${tx.currency}`;
      const r = recurringMap.get(rKey) ?? {
        merchant: canonicalName.get(k) ?? tx.merchant,
        currency: tx.currency,
        total: 0,
        count: 0,
        months: new Set<string>(),
        amounts: [],
      };
      r.total += spent;
      r.count += 1;
      if (/^\d{4}-\d\d/.test(tx.date)) r.months.add(tx.date.slice(0, 7));
      r.amounts.push(spent);
      recurringMap.set(rKey, r);
    }

    // Never mix different currencies into a single numeric sum
    if (mixedCurrencies && tx.currency !== currency) continue;

    if (tx.amount < 0) {
      const spent = Math.abs(tx.amount);
      totalOutflow += spent;
      const c = catMap.get(tx.category) ?? { total: 0, count: 0 };
      c.total += spent;
      c.count += 1;
      catMap.set(tx.category, c);

      const m = merchMap.get(k) ?? { total: 0, count: 0 };
      m.total += spent;
      m.count += 1;
      merchMap.set(k, m);
    } else {
      totalInflow += tx.amount;
    }
  }

  const byCategory = Array.from(catMap.entries())
    .map(([category, v]) => ({ category, total: Math.round(v.total * 100) / 100, count: v.count }))
    .sort((a, b) => b.total - a.total);

  const topMerchants = Array.from(merchMap.entries())
    .map(([k, v]) => ({ merchant: canonicalName.get(k) ?? k, total: Math.round(v.total * 100) / 100, count: v.count }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 10);

  const recurring: RecurringCandidate[] = [];
  for (const r of recurringMap.values()) {
    if (r.months.size < 2) continue;
    const avg = r.total / r.count;
    const similar = r.amounts.every((a) => Math.abs(a - avg) / Math.max(avg, 1) <= 0.15);
    if (similar) {
      recurring.push({
        merchant: r.merchant,
        months: r.months.size,
        avgAmount: Math.round(avg * 100) / 100,
        currency: r.currency,
      });
    }
  }
  recurring.sort((a, b) => b.avgAmount - a.avgAmount);

  const currencyWarning = mixedCurrencies
    ? `Mixed currencies detected (${currencies.join(', ')}). Primary breakdown reflects ${currency} only; see per-currency totals for all currencies.`
    : undefined;

  return {
    totalOutflow: Math.round(totalOutflow * 100) / 100,
    totalInflow: Math.round(totalInflow * 100) / 100,
    net: Math.round((totalInflow - totalOutflow) * 100) / 100,
    currency,
    currencies: currencies.length ? currencies : [currency],
    mixedCurrencies,
    byCurrency,
    currencyWarning,
    byCategory,
    topMerchants,
    recurring,
  };
}
