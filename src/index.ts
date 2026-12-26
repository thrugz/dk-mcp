#!/usr/bin/env node
/** Unified DK-MCP entry point: stdio MCP server by default, or CLI subcommands. */

import { ALL_SERVICES, parseEnabledServices, PUBLIC_BUNDLES, PUBLIC_SERVICES, resolvePublicBundle, ServiceName } from './core/config.js';
import { runStdio } from './server.js';

const HELP = `dk-mcp: One MCP server for everyday life in Denmark (40 modules + experimental local FB Marketplace)

  dk-mcp                            run the local MCP server on stdio
  dk-mcp ui [--port 4317]           open the local Skarnlabs setup & bank connection UI (127.0.0.1)
  dk-mcp setup [--services a,b]     configure Claude Desktop from CLI
               [--bundle everyday|shopping|home|nature|legal|civic]
               [--compact] [--write] [--npx]
  dk-mcp login <dba|aula|theta|oase|facebook>
                                    log in locally (DBA, Aula MitID, Theta, Oase, or FB Full mode profile)
  dk-mcp logout <dba|aula|bank|theta|oase|facebook>
                                    delete saved encrypted session/tokens or local FB profile
  dk-mcp tradera-test <query> [--limit 10]
                                    test Tradera REST API v4 search directly (needs TRADERA_APP_ID & TRADERA_APP_KEY)
  dk-mcp fb-test <query> [--city copenhagen] [--logged-out] [--headful]
                                    test local Facebook Marketplace lookup search directly
  dk-mcp fb-my-ads [--status all|active|sold] [--headful]
                                    test listing your own Facebook Marketplace ads (Full mode)
  dk-mcp fb-draft --title "..." --price 500 [--condition good] [--category "..."]
                  [--description "..."] [--photo path.jpg]
                                    test visible-browser assisted ad draft handoff (never auto-publishes)
  dk-mcp fb-inbox [--unread] [--headful]
                                    test listing your Facebook Marketplace buyer/seller inbox (Full mode)
  dk-mcp fb-thread <threadIdOrUrl> [--headful]
                                    test reading messages in one Marketplace thread (Full mode)
  dk-mcp fb-mark-sold <idOrUrl> [--available] [--confirm] [--headful]
                                    preview (or with --confirm, toggle) sold/available on your ad
  dk-mcp status                     show local login & configuration status for all services
  dk-mcp update [--check]           update local DK-MCP install from GitHub and rebuild
  dk-mcp check-live [--modules a,b] run live smoke checks across all 34 public Danish modules
                    [--url URL] [--json] [--timeout MS]
  dk-mcp serve-http [--port N]      run the public read-only Streamable HTTP server (zero PII)
`;

function flagValue(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

export function parseCliPort(raw: string): number {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(`Invalid --port "${raw}". Expected an integer between 1 and 65535.`);
  }
  const n = Number(trimmed);
  if (!Number.isInteger(n) || n < 1 || n > 65535) {
    throw new Error(`Invalid --port "${raw}". Expected an integer between 1 and 65535.`);
  }
  return n;
}

async function main(args: string[]): Promise<number> {
  const cmd = args[0] ?? 'serve';
  const rest = args.slice(1);

  switch (cmd) {
    case 'serve':
      await runStdio();
      return -1;

    case 'ui': {
      const { runLocalUi } = await import('./ui/local-setup.js');
      const hasPort = rest.includes('--port');
      const portArg = flagValue(rest, '--port');
      let port = 4317;
      if (hasPort) {
        if (!portArg) {
          process.stderr.write('Invalid --port: missing port number (expected 1..65535).\n');
          return 2;
        }
        try {
          port = parseCliPort(portArg);
        } catch (e) {
          process.stderr.write(`${(e as Error).message}\n`);
          return 2;
        }
      }
      await runLocalUi(port);
      return -1;
    }

    case 'serve-http': {
      const { runPublicHttp } = await import('./http-server.js');
      const hasPort = rest.includes('--port');
      const portArg = flagValue(rest, '--port');
      const hostArg = flagValue(rest, '--host');
      let port: number | undefined;
      if (hasPort) {
        if (!portArg) {
          process.stderr.write('Invalid --port: missing port number (expected 1..65535).\n');
          return 2;
        }
        try {
          port = parseCliPort(portArg);
        } catch (e) {
          process.stderr.write(`${(e as Error).message}\n`);
          return 2;
        }
      }
      await runPublicHttp({
        ...(port !== undefined ? { port } : {}),
        ...(hostArg ? { host: hostArg } : {}),
      });
      return -1;
    }

    case 'setup': {
      const { runSetup } = await import('./setup.js');
      const svcArg = flagValue(rest, '--services');
      const bundleArg = flagValue(rest, '--bundle');
      let services: ServiceName[];
      if (bundleArg) {
        const resolved = resolvePublicBundle(bundleArg);
        if (!resolved) {
          process.stderr.write(`Unknown bundle "${bundleArg}". Valid: ${Object.keys(PUBLIC_BUNDLES).join(', ')}, all.\n`);
          return 2;
        }
        const picked = new Set<ServiceName>(
          resolved === 'all' ? parseEnabledServices('all', process.env) : PUBLIC_BUNDLES[resolved],
        );
        if (svcArg) {
          for (const s of parseEnabledServices(svcArg, process.env)) picked.add(s);
        }
        services = Array.from(picked);
      } else {
        services = Array.from(parseEnabledServices(svcArg, process.env));
      }
      await runSetup({
        services,
        writeEnabled: rest.includes('--write'),
        mode: rest.includes('--compact') ? 'compact' : 'full',
        useNpx: rest.includes('--npx'),
      });
      return 0;
    }

    case 'update': {
      const { runUpdate } = await import('./update.js');
      const res = await runUpdate({ checkOnly: rest.includes('--check') });
      return rest.includes('--check') && res.updateAvailable ? 1 : 0;
    }

    case 'check-live': {
      const { checkRemoteMcpEndpoint, formatLiveReportText, runLiveChecks } = await import('./health-check.js');
      const modulesArg = flagValue(rest, '--modules');
      const remoteUrl = flagValue(rest, '--url');
      const timeoutArg = flagValue(rest, '--timeout');
      const asJson = rest.includes('--json');
      const report = await runLiveChecks({
        onlyModules: modulesArg ? modulesArg.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
        timeoutMs: timeoutArg ? Number(timeoutArg) : undefined,
      });
      const remote = remoteUrl ? await checkRemoteMcpEndpoint(remoteUrl, fetch, timeoutArg ? Number(timeoutArg) : undefined) : undefined;
      if (asJson) {
        process.stdout.write(`${JSON.stringify(remote ? { ...report, remote } : report, null, 2)}\n`);
      } else {
        process.stdout.write(`${formatLiveReportText(report)}\n`);
        if (remote) {
          const mark = remote.ok ? 'PASS' : 'FAIL';
          process.stdout.write(
            `\nRemote endpoint [${mark}] ${remote.url} — ${remote.toolCount} tools (${remote.latencyMs}ms)${remote.error ? ` — ${remote.error}` : ''}\n`,
          );
        }
      }
      const ok = report.summary.failed === 0 && (!remote || remote.ok);
      return ok ? 0 : 1;
    }

    case 'tradera-test': {
      const query = rest.find((a, i) => !a.startsWith('--') && rest[i - 1] !== '--limit' && rest[i - 1] !== '--category');
      if (!query) {
        process.stderr.write('Usage: dk-mcp tradera-test <query> [--limit 10] [--category ID]\n');
        return 2;
      }
      const { TraderaClient } = await import('./modules/tradera/client.js');
      const limitArg = flagValue(rest, '--limit');
      const catArg = flagValue(rest, '--category');
      const client = new TraderaClient();
      const res = await client.search({
        query,
        categoryId: catArg ? Number(catArg) : undefined,
        limit: limitArg ? Number(limitArg) : 10,
      });
      process.stdout.write(`Tradera.com "${query}" -> ${res.items.length} of ${res.totalItems} listing(s)\n\n`);
      for (const item of res.items) {
        const price =
          item.buyItNowSek !== undefined
            ? `Buy Now ${item.buyItNowSek} SEK`
            : item.maxBidSek !== undefined
              ? `Bid ${item.maxBidSek} SEK`
              : '?';
        process.stdout.write(`- ${item.title} | ${price}${item.endDate ? ` | Ends ${item.endDate}` : ''}\n  ${item.url}\n`);
      }
      return 0;
    }

    case 'fb-test': {
      const query = rest.find((a, i) => !a.startsWith('--') && rest[i - 1] !== '--city' && rest[i - 1] !== '--limit');
      if (!query) {
        process.stderr.write('Usage: dk-mcp fb-test <query> [--city copenhagen] [--limit 10] [--logged-out] [--profile] [--headful]\n');
        return 2;
      }
      const { FacebookMarketplaceClient } = await import('./modules/facebook/browser.js');
      const city = flagValue(rest, '--city') ?? 'copenhagen';
      const limitArg = flagValue(rest, '--limit');
      const mode = rest.includes('--logged-out') ? 'logged_out' : rest.includes('--profile') ? 'profile' : 'auto';
      const headful = rest.includes('--headful');
      const client = new FacebookMarketplaceClient();
      try {
        const res = await client.search({
          query,
          city,
          limit: limitArg ? Number(limitArg) : 10,
          mode,
          headful,
        });
        process.stdout.write(
          `Facebook Marketplace [${res.usedMode}] "${query}" (${city}) -> ${res.items.length} listing(s)\nURL: ${res.searchUrl}\n\n`,
        );
        for (const item of res.items) {
          const price = item.formattedPrice ?? (item.price !== undefined ? `${item.price} ${item.currency}` : '?');
          process.stdout.write(`- ${item.title} | ${price}${item.location ? ` | ${item.location}` : ''}\n  ${item.url}\n`);
        }
        return 0;
      } finally {
        await client.close();
      }
    }

    case 'fb-my-ads': {
      const { FacebookMarketplaceClient } = await import('./modules/facebook/browser.js');
      const statusRaw = (flagValue(rest, '--status') ?? 'all').toLowerCase();
      const status = (['all', 'active', 'sold', 'pending', 'draft'].includes(statusRaw) ? statusRaw : 'all') as
        | 'all'
        | 'active'
        | 'sold'
        | 'pending'
        | 'draft';
      const limitArg = flagValue(rest, '--limit');
      const headful = rest.includes('--headful');
      const client = new FacebookMarketplaceClient();
      try {
        const res = await client.getMyAds({ status, limit: limitArg ? Number(limitArg) : 25, headful });
        process.stdout.write(`Your Facebook Marketplace ads (filter: ${status}) -> ${res.items.length} listing(s)\n\n`);
        for (const ad of res.items) {
          const price = ad.formattedPrice ?? (ad.price !== undefined ? `${ad.price} ${ad.currency}` : '?');
          process.stdout.write(
            `- ${ad.title} | ${price} | ${ad.status.toUpperCase()}${ad.clicks !== undefined ? ` | ${ad.clicks} clicks` : ''}\n  ID: ${ad.id} · ${ad.url}\n`,
          );
        }
        return 0;
      } finally {
        await client.close();
      }
    }

    case 'fb-draft': {
      const title = flagValue(rest, '--title');
      const priceArg = flagValue(rest, '--price');
      if (!title || priceArg === undefined) {
        process.stderr.write(
          'Usage: dk-mcp fb-draft --title "..." --price 500 [--condition new|like_new|good|fair] [--category "..."] [--description "..."] [--location "..."] [--photo path.jpg]\n',
        );
        return 2;
      }
      const price = Number(priceArg);
      const conditionRaw = flagValue(rest, '--condition')?.toLowerCase();
      const condition =
        conditionRaw && ['new', 'like_new', 'good', 'fair'].includes(conditionRaw)
          ? (conditionRaw as 'new' | 'like_new' | 'good' | 'fair')
          : undefined;
      const category = flagValue(rest, '--category');
      const description = flagValue(rest, '--description');
      const location = flagValue(rest, '--location');
      const photos: string[] = [];
      for (let i = 0; i < rest.length; i++) {
        if (rest[i] === '--photo' && rest[i + 1]) photos.push(rest[i + 1]!);
      }
      const { FacebookMarketplaceClient } = await import('./modules/facebook/browser.js');
      const client = new FacebookMarketplaceClient();
      process.stderr.write('Opening visible Facebook Marketplace Create Item window (will NOT click Publish)...\n');
      const res = await client.draftAd(
        { title, price, condition, category, description, location, photos },
        { waitForClose: true },
      );
      process.stdout.write(
        [
          `Draft session closed (${res.url})`,
          `  Pre-filled: ${res.filled.length ? res.filled.join(', ') : 'none'}`,
          res.needsManual.length ? `  Manual:     ${res.needsManual.join(', ')}` : undefined,
        ]
          .filter(Boolean)
          .join('\n') + '\n',
      );
      return 0;
    }

    case 'fb-inbox': {
      const { FacebookMarketplaceClient } = await import('./modules/facebook/browser.js');
      const unreadOnly = rest.includes('--unread');
      const headful = rest.includes('--headful');
      const limitArg = flagValue(rest, '--limit');
      const client = new FacebookMarketplaceClient();
      try {
        const res = await client.getInbox({
          unreadOnly,
          limit: limitArg ? Number(limitArg) : 20,
          headful,
        });
        process.stdout.write(
          `Facebook Marketplace inbox -> ${res.threads.length} thread(s)${res.pinPromptDetected ? ' (Messenger PIN prompt detected)' : ''}\n\n`,
        );
        for (const t of res.threads) {
          process.stdout.write(
            `- ${t.title}${t.unread ? ' [UNREAD]' : ''}${t.timeLabel ? ` | ${t.timeLabel}` : ''}${t.snippet ? `\n  "${t.snippet}"` : ''}\n  Thread ID: ${t.threadId} · ${t.url}\n`,
          );
        }
        return 0;
      } finally {
        await client.close();
      }
    }

    case 'fb-thread': {
      const threadArg = rest.find((a, i) => !a.startsWith('--') && rest[i - 1] !== '--limit');
      if (!threadArg) {
        process.stderr.write('Usage: dk-mcp fb-thread <threadIdOrUrl> [--limit 25] [--headful]\n');
        return 2;
      }
      const { FacebookMarketplaceClient } = await import('./modules/facebook/browser.js');
      const limitArg = flagValue(rest, '--limit');
      const headful = rest.includes('--headful');
      const client = new FacebookMarketplaceClient();
      try {
        const res = await client.getThread(threadArg, {
          limit: limitArg ? Number(limitArg) : 25,
          headful,
        });
        process.stdout.write(
          `Facebook Marketplace thread ${res.threadId} -> ${res.messages.length} message(s)${res.pinPromptDetected ? ' (Messenger PIN prompt detected)' : ''}\nURL: ${res.url}\n\n`,
        );
        for (const m of res.messages) {
          const prefix = [m.sentAt ? m.sentAt.slice(0, 16).replace('T', ' ') : undefined, m.sender]
            .filter(Boolean)
            .join(' · ');
          process.stdout.write(`- ${prefix ? `[${prefix}] ` : ''}${m.text}\n`);
        }
        return 0;
      } finally {
        await client.close();
      }
    }

    case 'fb-mark-sold': {
      const targetArg = rest.find((a) => !a.startsWith('--'));
      if (!targetArg) {
        process.stderr.write('Usage: dk-mcp fb-mark-sold <idOrUrl> [--available] [--confirm] [--headful]\n');
        return 2;
      }
      const { normalizeMarketplaceItemUrl } = await import('./modules/facebook/parser.js');
      const { id, url } = normalizeMarketplaceItemUrl(targetArg);
      const action = rest.includes('--available') ? 'mark_available' : 'mark_sold';
      const confirm = rest.includes('--confirm');
      const headful = rest.includes('--headful');
      if (!confirm) {
        process.stdout.write(
          `PREVIEW (nothing changed): would ${action === 'mark_sold' ? 'mark as SOLD' : 'mark as AVAILABLE'} listing ${id}\nURL: ${url}\nRe-run with --confirm to execute.\n`,
        );
        return 0;
      }
      const { FacebookMarketplaceClient } = await import('./modules/facebook/browser.js');
      const client = new FacebookMarketplaceClient();
      try {
        const res = await client.markSold(id, action, { headful });
        process.stdout.write(`Done: clicked "${res.buttonClicked}" (${res.action}) on listing ${res.id}\nURL: ${res.url}\n`);
        return 0;
      } finally {
        await client.close();
      }
    }

    case 'login': {
      const target = rest[0]?.toLowerCase();
      if (target === 'dba') {
        const { login } = await import('./modules/dba/login.js');
        await login();
        return 0;
      }
      if (target === 'aula') {
        const { runCli } = await import('./modules/aula/cli.js');
        return await runCli(['login', ...rest.slice(1)]);
      }
      if (target === 'theta') {
        const { loginTheta } = await import('./modules/theta/login.js');
        await loginTheta(rest.slice(1));
        return 0;
      }
      if (target === 'oase') {
        const { loginOase } = await import('./modules/oase/promise-login.js');
        await loginOase();
        return 0;
      }
      if (target === 'facebook') {
        const { loginFacebook } = await import('./modules/facebook/browser.js');
        await loginFacebook();
        return 0;
      }
      if (target === 'bank') {
        process.stderr.write('Run `dk-mcp ui` to connect your Danish bank via Enable Banking in your local browser.\n');
        return 0;
      }
      process.stderr.write(
        'Specify which service to log in to: `dk-mcp login dba`, `dk-mcp login aula`, `dk-mcp login theta`, `dk-mcp login oase`, `dk-mcp login facebook`, or `dk-mcp ui` for Bank.\n',
      );
      return 2;
    }

    case 'logout': {
      const target = rest[0]?.toLowerCase();
      if (target === 'dba') {
        const { deleteSession } = await import('./modules/dba/store/session.js');
        await deleteSession();
        process.stderr.write('Deleted the saved DBA session.\n');
        return 0;
      }
      if (target === 'aula') {
        const { runCli } = await import('./modules/aula/cli.js');
        return await runCli(['logout']);
      }
      if (target === 'bank') {
        const { deleteBankVault } = await import('./modules/bank/store.js');
        await deleteBankVault();
        process.stderr.write('Deleted the saved encrypted bank vault.\n');
        return 0;
      }
      if (target === 'theta') {
        const { logoutTheta } = await import('./modules/theta/login.js');
        await logoutTheta();
        return 0;
      }
      if (target === 'oase') {
        const { logoutOase } = await import('./modules/oase/promise-login.js');
        await logoutOase();
        return 0;
      }
      if (target === 'facebook') {
        const { deleteFbProfile } = await import('./modules/facebook/browser.js');
        await deleteFbProfile();
        process.stderr.write('Deleted the saved local Facebook Marketplace browser profile.\n');
        return 0;
      }
      process.stderr.write('Specify which service to log out of: `dk-mcp logout dba|aula|bank|theta|oase|facebook`.\n');
      return 2;
    }

    case 'status': {
      const { loadSession } = await import('./modules/dba/store/session.js');
      const { loadRecord } = await import('./modules/aula/store/tokens.js');
      const { loadBankVault } = await import('./modules/bank/store.js');
      const { loadThetaSession } = await import('./modules/theta/store.js');
      const { loadOaseVault } = await import('./modules/oase/store.js');
      const { getFbProfileInfo } = await import('./modules/facebook/browser.js');
      const { isTraderaConfigured } = await import('./modules/tradera/client.js');
      const enabled = parseEnabledServices(process.env.DK_SERVICES, process.env);
      const dba = await loadSession().catch(() => undefined);
      const aula = await loadRecord().catch(() => undefined);
      const bank = await loadBankVault().catch(() => ({ v: 1 as const, sessions: [] }));
      const theta = await loadThetaSession().catch(() => undefined);
      const oase = await loadOaseVault().catch(() => undefined);
      const fb = await getFbProfileInfo().catch(() => undefined);
      const traderaOk = isTraderaConfigured(process.env);
      const hs = Boolean((process.env.HOLDSPORT_USER || process.env.HOLDSPORT_USERNAME) && process.env.HOLDSPORT_PASSWORD);
      const nem = Boolean((process.env.NEMLIG_USERNAME || process.env.NEMLIG_USER) && process.env.NEMLIG_PASSWORD);
      const oaseJoined = oase ? Object.keys(oase.oases).length : 0;
      const lines = [
        `Enabled services: ${ALL_SERVICES.filter((s) => enabled.has(s)).join(', ')}`,
        `  dba:       ${dba ? 'session saved (encrypted)' : 'not logged in (`dk-mcp login dba`)'}`,
        `  theta:     ${theta ? `session saved (${theta.userName || theta.email || 'encrypted'})` : 'public ready; not logged in locally (`dk-mcp login theta`)'}`,
        `  oase:      ${oase?.refreshToken ? `Promise session saved (${oaseJoined} oase${oaseJoined === 1 ? '' : 's'})` : 'not logged in (`dk-mcp login oase`)'}`,
        `  tradera:   ${traderaOk ? `REST API v4 configured (App ID ${process.env.TRADERA_APP_ID})` : 'not configured (free key at https://api.tradera.com/ -> TRADERA_APP_ID / TRADERA_APP_KEY)'}`,
        `  bank:      ${bank.sessions.length ? `connected (${bank.sessions.map((s) => s.bankName).join(', ')})` : 'not connected (`dk-mcp ui`)'}`,
        `  aula:      ${aula ? 'MitID tokens saved (encrypted)' : 'not logged in (`dk-mcp login aula`)'}`,
        `  holdsport: ${hs ? 'env configured' : 'not configured (HOLDSPORT_USER / HOLDSPORT_PASSWORD)'}`,
        `  nemlig:    ${nem ? 'env configured' : 'not configured (NEMLIG_USERNAME / NEMLIG_PASSWORD)'}`,
        `  facebook:  ${enabled.has('facebook') ? 'enabled (experimental)' : 'disabled (opt-in: DK_ENABLE_FACEBOOK=1)'} · ${fb ? 'local browser profile saved' : 'logged-out mode (`dk-mcp fb-test ladcykel`)'}`,
        `  public:    ${PUBLIC_SERVICES.length} Danish public modules ready (run \`dk-mcp check-live\` to verify live upstream sources)`,
      ];
      process.stderr.write(`${lines.join('\n')}\n`);
      return 0;
    }

    case 'help':
    case '--help':
    case '-h':
      process.stdout.write(HELP);
      return 0;

    default:
      process.stderr.write(`Unknown command "${cmd}".\n${HELP}`);
      return 2;
  }
}

main(process.argv.slice(2)).then(
  (code) => {
    if (code >= 0) process.exit(code);
  },
  (e) => {
    process.stderr.write(`dk-mcp: ${(e as Error).message}\n`);
    process.exit(1);
  },
);
