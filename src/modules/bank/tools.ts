/**
 * Read-only MCP tools for personal banking via Enable Banking (PSD2).
 * Zero payment tools. Zero stored transactions. Local-only.
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { copenhagenYmd, formatDkk } from '../../core/format.js';
import { fail, ok } from '../../core/result.js';
import { normalizeTransaction, summarizeSpending } from './analytics.js';
import { EnableBankingClient, maskIban } from './client.js';
import { BankAccountRef, BankSessionRecord, loadBankVault, saveBankVault } from './store.js';

function daysUntil(iso: string | undefined): string {
  if (!iso) return '?';
  const diff = Math.ceil((Date.parse(iso) - Date.now()) / 86_400_000);
  if (!Number.isFinite(diff)) return iso;
  return diff >= 0 ? `${diff} days left` : 'expired';
}

function allAccounts(sessions: BankSessionRecord[]): { session: BankSessionRecord; account: BankAccountRef }[] {
  const out: { session: BankSessionRecord; account: BankAccountRef }[] = [];
  for (const s of sessions) {
    for (const a of s.accounts) out.push({ session: s, account: a });
  }
  return out;
}

function resolveAccount(sessions: BankSessionRecord[], query?: string): { session: BankSessionRecord; account: BankAccountRef } {
  const list = allAccounts(sessions);
  if (!list.length) {
    throw new Error('No bank accounts connected yet. Run `dk-mcp ui` to connect your Danish bank via Enable Banking.');
  }
  if (!query) return list[0]!;
  const q = query.trim().toLowerCase();
  const hit = list.find(
    ({ session, account }) =>
      account.uid.toLowerCase() === q ||
      (account.iban ?? '').toLowerCase().includes(q) ||
      (account.name ?? '').toLowerCase().includes(q) ||
      session.bankName.toLowerCase().includes(q),
  );
  if (!hit) {
    throw new Error(
      `Account "${query}" not found. Connected: ${list.map(({ session, account }) => `${session.bankName} ${account.name ?? ''} [${account.uid}]`).join(', ')}`,
    );
  }
  return hit;
}

function ymdDaysAgo(days: number): string {
  return copenhagenYmd(new Date(Date.now() - days * 86_400_000));
}

function formatMoney(amount: number, currency = 'DKK'): string {
  if (!Number.isFinite(amount)) return `? ${currency}`;
  return currency === 'DKK' ? formatDkk(amount) : `${amount.toFixed(2)} ${currency}`;
}

export interface RegisterBankToolsOptions {
  env?: NodeJS.ProcessEnv;
  clientFactory?: () => Promise<EnableBankingClient | undefined>;
}

export function registerBankTools(server: McpServer, opts: RegisterBankToolsOptions = {}): void {
  const getClient = () => (opts.clientFactory ? opts.clientFactory() : EnableBankingClient.fromVaultOrEnv(opts.env));

  server.registerTool(
    'bank_accounts',
    {
      title: 'Connected bank accounts, PSD2 status & management',
      description:
        'Manage local read-only Enable Banking (PSD2) connections. action="accounts" (default) lists connected banks, consent expiry, and accounts with masked IBANs; "list_banks" lists supported banks by country (default DK); "disconnect" revokes a bank session (previews first, requires confirm=true). Zero payment tools; zero stored transactions.',
      inputSchema: {
        action: z
          .enum(['accounts', 'status', 'list_banks', 'disconnect'])
          .default('accounts')
          .describe('Action: "accounts" (default, includes status + masked IBANs), "status", "list_banks", or "disconnect"'),
        country: z.string().length(2).default('DK').describe('For list_banks: 2-letter ISO country code (default "DK")'),
        search: z.string().optional().describe('For list_banks: optional bank name filter'),
        bankName: z.string().optional().describe('For disconnect: connected bank name or session ID to revoke'),
        confirm: z.boolean().optional().describe('For disconnect: pass true after user approval'),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    },
    async ({ action, country, search, bankName, confirm }) => {
      try {
        if (action === 'list_banks') {
          const client = await getClient();
          if (!client) return ok('Enable Banking is not configured yet. Run `dk-mcp ui` to add your free personal Enable Banking app.');
          let banks = await client.listBanks(country);
          if (search) {
            const q = search.trim().toLowerCase();
            banks = banks.filter((b) => b.name.toLowerCase().includes(q));
          }
          if (!banks.length) return ok(`No banks found for ${country.toUpperCase()}${search ? ` matching "${search}"` : ''}.`);
          return ok(
            [
              `Supported banks in ${country.toUpperCase()} (${banks.length}):`,
              ...banks.slice(0, 40).map((b) => `- ${b.name}${b.bic ? ` (${b.bic})` : ''}`),
            ].join('\n'),
          );
        }

        if (action === 'disconnect') {
          const query = bankName?.trim();
          if (!query) return fail(new Error('Provide bankName to disconnect.'));
          const vault = await loadBankVault(opts.env);
          const q = query.toLowerCase();
          const exactMatches = vault.sessions.filter(
            (s) => s.bankName.toLowerCase() === q || s.sessionId.toLowerCase() === q,
          );
          let matches = exactMatches;
          if (matches.length === 0) {
            matches = vault.sessions.filter((s) => s.bankName.toLowerCase().includes(q));
          }
          if (matches.length === 0) return ok(`No connected bank matching "${bankName}".`);
          if (matches.length > 1) {
            const options = matches.map((s) => `${s.bankName} [session ${s.sessionId}]`).join(', ');
            return fail(
              new Error(
                `Ambiguous bankName "${bankName}" matched multiple connected sessions: ${options}. Specify the exact bank name or session ID.`,
              ),
            );
          }
          const target = matches[0]!;
          const idx = vault.sessions.indexOf(target);
          if (!confirm) {
            return ok(
              `PREVIEW: Revoke and remove ${target.bankName} (session ${target.sessionId.slice(0, 8)}…, ${target.accounts.length} account(s)). Pass confirm=true after user approval.`,
            );
          }
          const client = await getClient();
          let remoteNote = '';
          if (client) {
            try {
              await client.deleteSession(target.sessionId);
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              remoteNote = ` Warning: remote session revocation with Enable Banking failed (${msg}); the local session was still removed, so revoke access directly in your bank if needed.`;
            }
          }
          vault.sessions.splice(idx, 1);
          await saveBankVault(vault, opts.env);
          return ok(`Disconnected ${target.bankName} and removed its session locally.${remoteNote}`);
        }

        const vault = await loadBankVault(opts.env);
        const client = await getClient();
        if (!client && !vault.sessions.length) {
          return ok(
            [
              'Bank module: not configured yet.',
              'Run `dk-mcp ui` to open the local Skarnlabs setup page and connect your free personal Enable Banking app (read-only PSD2).',
            ].join('\n'),
          );
        }
        if (!vault.sessions.length) {
          return ok(
            [
              `Enable Banking app: configured (${client!.appId.slice(0, 8)}…).`,
              'Connected banks: none yet. Run `dk-mcp ui` to authorize your Danish bank via MitID.',
            ].join('\n'),
          );
        }
        const lines = [
          `Enable Banking (read-only PSD2${client ? `, app ${client.appId.slice(0, 8)}…` : ''}) — zero stored transactions.`,
          '',
          'Connected banks:',
          ...vault.sessions.map(
            (s) =>
              `- ${s.bankName} (${s.country}) | ${s.accounts.length} account(s) | consent: ${daysUntil(s.validUntil)} | session ${s.sessionId.slice(0, 8)}…`,
          ),
        ];
        if (action !== 'status') {
          const list = allAccounts(vault.sessions);
          lines.push(
            '',
            `Accounts (${list.length}):`,
            ...list.map(
              ({ session, account }) =>
                `- [${account.uid}] ${session.bankName} — ${account.name || 'Account'} ${maskIban(account.iban)} (${account.currency ?? 'DKK'})`,
            ),
          );
        }
        return ok(lines.join('\n'));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'bank_balances',
    {
      title: 'Check live bank balances',
      description: 'Fetch live balances from your connected bank account(s). Never cached to disk.',
      inputSchema: {
        account: z.string().optional().describe('Optional account uid, name, bank name, or IBAN fragment; omit for all accounts'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ account }) => {
      try {
        const client = await getClient();
        if (!client) return ok('Enable Banking is not configured yet. Run `dk-mcp ui`.');
        const vault = await loadBankVault(opts.env);
        const targets = account ? [resolveAccount(vault.sessions, account)] : allAccounts(vault.sessions);
        if (!targets.length) return ok('No bank accounts connected yet. Run `dk-mcp ui`.');

        const lines: string[] = [];
        let okCount = 0;
        let firstError: unknown;
        for (const { session, account: acc } of targets) {
          try {
            const bals = await client.balances(acc.uid);
            okCount++;
            const summary = bals
              .map((b) => {
                const amt = Number(b.balance_amount?.amount ?? NaN);
                const cur = b.balance_amount?.currency ?? acc.currency ?? 'DKK';
                const formatted = formatMoney(amt, cur);
                return `${b.balance_type ?? 'balance'}: ${formatted}`;
              })
              .join(' | ');
            lines.push(`- ${session.bankName} — ${acc.name || 'Account'} ${maskIban(acc.iban)}: ${summary || '(no balances returned)'}`);
          } catch (err) {
            if (firstError === undefined) firstError = err;
            const msg = err instanceof Error ? err.message : String(err);
            lines.push(`- ${session.bankName} — ${acc.name || 'Account'} ${maskIban(acc.iban)}: [ERROR] ${msg}`);
          }
        }
        if (okCount === 0 && targets.length === 1 && firstError !== undefined) {
          return fail(firstError);
        }
        return ok(['Live bank balances:', ...lines].join('\n'));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'bank_transactions',
    {
      title: 'Read live bank transactions',
      description: 'Fetch recent transactions for a connected bank account (default last 30 days) with optional search filter. Never stored on disk.',
      inputSchema: {
        account: z.string().optional().describe('Account uid, name, or bank name (defaults to first connected account)'),
        days: z.number().int().min(1).max(365).default(30).describe('Days back to fetch (default 30)'),
        dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('Explicit YYYY-MM-DD start date'),
        dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('Explicit YYYY-MM-DD end date'),
        query: z.string().optional().describe('Filter transactions matching merchant or text'),
        limit: z.number().int().min(1).max(200).default(40),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ account, days, dateFrom, dateTo, query, limit }) => {
      try {
        const client = await getClient();
        if (!client) return ok('Enable Banking is not configured yet. Run `dk-mcp ui`.');
        const vault = await loadBankVault(opts.env);
        const target = resolveAccount(vault.sessions, account);
        const from = dateFrom ?? ymdDaysAgo(days);
        const { transactions: raw, truncated, pagesFetched } = await client.transactionsWithMeta(target.account.uid, {
          dateFrom: from,
          dateTo,
        });
        let list = raw.map(normalizeTransaction);
        if (query) {
          const q = query.trim().toLowerCase();
          list = list.filter((t) => `${t.merchant} ${t.note} ${t.category}`.toLowerCase().includes(q));
        }
        const truncNote = truncated
          ? `\nWarning: results were truncated after ${pagesFetched} pages (more transactions exist). Narrow the date range with dateFrom/dateTo for complete results.`
          : '';
        if (!list.length) {
          return ok(`No transactions found for ${target.session.bankName} since ${from}${query ? ` matching "${query}"` : ''}.${truncNote}`);
        }
        const shown = list.slice(0, limit);
        const lines = shown.map(
          (t) =>
            `- ${t.date} | ${t.amount < 0 ? '-' : '+'}${formatMoney(Math.abs(t.amount), t.currency || target.account.currency || 'DKK')} | ${t.merchant} [${t.category}]${t.note && t.note !== t.merchant ? ` — ${t.note.slice(0, 70)}` : ''}`,
        );
        return ok(
          [
            `${target.session.bankName} — ${target.account.name || 'Account'} ${maskIban(target.account.iban)} (${shown.length} of ${list.length} transactions since ${from}):`,
            ...lines,
            ...(truncated ? [truncNote.trim()] : []),
          ].join('\n'),
        );
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'bank_spending_summary',
    {
      title: 'Danish spending breakdown & recurring subscriptions',
      description:
        'Analyze live bank transactions into Danish spending categories (Dagligvarer, Transport, Bolig & El, Abonnementer, Restaurant, MobilePay), top merchants, and suspected recurring subscriptions. Runs 100% in memory.',
      inputSchema: {
        account: z.string().optional().describe('Account uid, name, or bank name (defaults to first connected account)'),
        days: z.number().int().min(7).max(365).default(60).describe('Days to analyze (default 60; 60-90 is best for spotting subscriptions)'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ account, days }) => {
      try {
        const client = await getClient();
        if (!client) return ok('Enable Banking is not configured yet. Run `dk-mcp ui`.');
        const vault = await loadBankVault(opts.env);
        const target = resolveAccount(vault.sessions, account);
        const from = ymdDaysAgo(days);
        const { transactions: raw, truncated, pagesFetched } = await client.transactionsWithMeta(target.account.uid, {
          dateFrom: from,
        });
        if (!raw.length) return ok(`No transactions found since ${from}.`);
        const s = summarizeSpending(raw);
        const cur = s.currency || target.account.currency || 'DKK';
        const lines = [
          `Spending summary for ${target.session.bankName} — ${target.account.name || 'Account'} (last ${days} days, ${raw.length} transactions):`,
          `Outflow: -${formatMoney(s.totalOutflow, cur)} | Inflow: +${formatMoney(s.totalInflow, cur)} | Net: ${s.net >= 0 ? '+' : '-'}${formatMoney(Math.abs(s.net), cur)}`,
        ];
        if (s.currencyWarning) {
          lines.push(`Warning: ${s.currencyWarning}`);
          lines.push('Totals by currency:');
          for (const cCode of s.currencies) {
            const ct = s.byCurrency[cCode]!;
            lines.push(
              `- ${cCode}: outflow -${formatMoney(ct.totalOutflow, cCode)} | inflow +${formatMoney(ct.totalInflow, cCode)} | net ${ct.net >= 0 ? '+' : '-'}${formatMoney(Math.abs(ct.net), cCode)} (${ct.count} tx)`,
            );
          }
        }
        lines.push(
          '',
          'By category:',
          ...s.byCategory.map((c) => `- ${c.category}: ${formatMoney(c.total, cur)} (${c.count} tx)`),
          '',
          'Top merchants:',
          ...s.topMerchants.slice(0, 8).map((m) => `- ${m.merchant}: ${formatMoney(m.total, cur)} (${m.count}x)`),
        );
        if (s.recurring.length) {
          lines.push(
            '',
            'Suspected recurring subscriptions:',
            ...s.recurring.slice(0, 10).map((r) => `- ${r.merchant}: ~${formatMoney(r.avgAmount, r.currency)}/mo (seen in ${r.months} months)`),
          );
        }
        if (truncated) {
          lines.push(
            '',
            `Warning: transaction history was truncated after ${pagesFetched} pages; totals may be incomplete. Try a shorter window.`,
          );
        }
        return ok(lines.join('\n'));
      } catch (e) {
        return fail(e);
      }
    },
  );
}
