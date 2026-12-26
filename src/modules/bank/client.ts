/**
 * Read-only Enable Banking PSD2 client (https://api.enablebanking.com).
 *
 * Security & privacy guarantees:
 * - Zero payment endpoints: strictly Account Information (AIS) read-only.
 * - RS256 JWT signed locally per request using Node's built-in `node:crypto`.
 * - Transactions are fetched on demand in memory and never persisted to disk.
 */

import { createSign, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { withTimeoutInit } from '../../core/http-guard.js';
import { BankAccountRef, BankSessionRecord, loadBankVault } from './store.js';

const BASE = 'https://api.enablebanking.com';

export class BankError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'BankError';
  }
}

export interface Aspsp {
  name: string;
  country: string;
  bic?: string;
  logo?: string;
  maximum_consent_validity?: number;
  psu_types?: string[];
}

export interface Balance {
  name?: string;
  balance_amount?: { amount?: string; currency?: string };
  balance_type?: string;
  reference_date?: string;
}

export interface Transaction {
  entry_reference?: string;
  transaction_id?: string;
  booking_date?: string;
  value_date?: string;
  transaction_date?: string;
  credit_debit_indicator?: 'CRDT' | 'DBIT' | string;
  status?: string;
  transaction_amount?: { amount?: string; currency?: string };
  creditor?: { name?: string };
  debtor?: { name?: string };
  remittance_information?: string[];
  merchant_category_code?: string;
  note?: string;
}

function b64url(input: string | Buffer): string {
  return Buffer.from(input).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

/** Build an RS256 JWT matching Enable Banking's specification (kid=appId, iss, aud, iat, exp). */
export function signEnableBankingJwt(appId: string, privateKeyPem: string, nowSec = Math.floor(Date.now() / 1000)): string {
  if (!appId.trim()) throw new BankError('Enable Banking Application ID is missing.');
  if (!privateKeyPem.includes('PRIVATE KEY')) throw new BankError('Enable Banking private key must be a valid PEM private key.');
  const header = b64url(JSON.stringify({ typ: 'JWT', alg: 'RS256', kid: appId.trim() }));
  const payload = b64url(
    JSON.stringify({
      iss: 'enablebanking.com',
      aud: 'api.enablebanking.com',
      iat: nowSec,
      exp: nowSec + 3600,
    }),
  );
  const signingInput = `${header}.${payload}`;
  const signer = createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const sig = signer.sign(privateKeyPem);
  return `${signingInput}.${b64url(sig)}`;
}

export function maskIban(iban: string | undefined): string {
  if (!iban) return '';
  const clean = iban.replace(/\s+/g, '');
  if (clean.length <= 8) return clean;
  return `${clean.slice(0, 4)} •••• ${clean.slice(-4)}`;
}

export class EnableBankingClient {
  constructor(
    readonly appId: string,
    private readonly privateKeyPem: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  static async fromVaultOrEnv(env: NodeJS.ProcessEnv = process.env): Promise<EnableBankingClient | undefined> {
    const envAppId = (env.ENABLEBANKING_APP_ID || env.ENABLE_BANKING_APP_ID)?.trim();
    const envKeyPath = (env.ENABLEBANKING_PRIVATE_KEY_PATH || env.ENABLE_BANKING_PRIVATE_KEY_PATH)?.trim();
    const envKeyPem = (env.ENABLEBANKING_PRIVATE_KEY || env.ENABLE_BANKING_PRIVATE_KEY)?.trim();
    if (envAppId && (envKeyPem || envKeyPath)) {
      const pem = envKeyPem ? envKeyPem.replace(/\\n/g, '\n') : await readFile(envKeyPath!, 'utf8');
      return new EnableBankingClient(envAppId, pem);
    }
    const vault = await loadBankVault(env);
    if (vault.appId && vault.privateKeyPem) {
      return new EnableBankingClient(vault.appId, vault.privateKeyPem);
    }
    return undefined;
  }

  private async req<T>(method: string, path: string, body?: unknown): Promise<T> {
    const jwt = signEnableBankingJwt(this.appId, this.privateKeyPem);
    const headers: Record<string, string> = {
      Accept: 'application/json',
      Authorization: `Bearer ${jwt}`,
    };
    let rawBody: string | undefined;
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      rawBody = JSON.stringify(body);
    }
    const res = await this.fetchImpl(`${BASE}${path}`, withTimeoutInit({ method, headers, body: rawBody }, 20_000));
    const text = await res.text();
    if (!res.ok) {
      let detail = text.slice(0, 200);
      try {
        const j = JSON.parse(text) as { message?: string; error?: string };
        detail = j.message || j.error || detail;
      } catch {
        // keep text snippet
      }
      throw new BankError(`Enable Banking ${method} ${path} failed (${res.status}): ${detail}`, res.status);
    }
    if (!text) return {} as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new BankError(`Enable Banking ${method} ${path} returned non-JSON response`, res.status);
    }
  }

  async listBanks(country = 'DK'): Promise<Aspsp[]> {
    const data = await this.req<{ aspsps?: Aspsp[] }>('GET', `/aspsps?country=${encodeURIComponent(country.toUpperCase())}`);
    return data.aspsps ?? [];
  }

  async startAuth(opts: {
    bankName: string;
    country?: string;
    redirectUrl: string;
    validDays?: number;
    state?: string;
  }): Promise<{ url: string; state: string }> {
    const state = opts.state ?? randomUUID();
    const validUntil = new Date(Date.now() + (opts.validDays ?? 90) * 86_400_000).toISOString();
    const data = await this.req<{ url: string }>('POST', '/auth', {
      access: { valid_until: validUntil },
      aspsp: { name: opts.bankName, country: (opts.country ?? 'DK').toUpperCase() },
      state,
      redirect_url: opts.redirectUrl,
      psu_type: 'personal',
    });
    return { url: data.url, state };
  }

  async createSession(code: string, bankName: string, country = 'DK'): Promise<BankSessionRecord> {
    const data = await this.req<{
      session_id: string;
      access?: { valid_until?: string };
      accounts?: {
        uid: string;
        account_id?: { iban?: string };
        name?: string;
        currency?: string;
        product?: string;
      }[];
    }>('POST', '/sessions', { code });

    const accounts: BankAccountRef[] = (data.accounts ?? []).map((a) => ({
      uid: a.uid,
      iban: a.account_id?.iban,
      name: a.name || a.product,
      currency: a.currency,
      product: a.product,
    }));

    return {
      sessionId: data.session_id,
      bankName,
      country: country.toUpperCase(),
      validUntil: data.access?.valid_until,
      connectedAt: Date.now(),
      accounts,
    };
  }

  async deleteSession(sessionId: string): Promise<void> {
    await this.req('DELETE', `/sessions/${encodeURIComponent(sessionId)}`);
  }

  async balances(accountUid: string): Promise<Balance[]> {
    const data = await this.req<{ balances?: Balance[] }>('GET', `/accounts/${encodeURIComponent(accountUid)}/balances`);
    return data.balances ?? [];
  }

  async transactionsWithMeta(
    accountUid: string,
    opts: { dateFrom?: string; dateTo?: string; maxPages?: number } = {},
  ): Promise<{ transactions: Transaction[]; truncated: boolean; pagesFetched: number }> {
    const all: Transaction[] = [];
    let continuationKey: string | undefined;
    const maxPages = opts.maxPages ?? 5;
    let pagesFetched = 0;
    let truncated = false;

    for (let page = 0; page < maxPages; page++) {
      const qs = new URLSearchParams();
      if (opts.dateFrom) qs.set('date_from', opts.dateFrom);
      if (opts.dateTo) qs.set('date_to', opts.dateTo);
      if (continuationKey) qs.set('continuation_key', continuationKey);
      const q = qs.toString();
      const data = await this.req<{ transactions?: Transaction[]; continuation_key?: string }>(
        'GET',
        `/accounts/${encodeURIComponent(accountUid)}/transactions${q ? `?${q}` : ''}`,
      );
      pagesFetched++;
      all.push(...(data.transactions ?? []));
      if (!data.continuation_key) break;
      continuationKey = data.continuation_key;
      if (page === maxPages - 1) {
        truncated = true;
      }
    }
    return { transactions: all, truncated, pagesFetched };
  }

  async transactions(
    accountUid: string,
    opts: { dateFrom?: string; dateTo?: string; maxPages?: number } = {},
  ): Promise<Transaction[]> {
    const { transactions } = await this.transactionsWithMeta(accountUid, opts);
    return transactions;
  }
}
