import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createVerify, generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js';
import {
  ALL_SERVICES,
  DEFAULT_SERVICES,
  isPersonalServiceConfigured,
  isWriteEnabled,
  parseEnabledServices,
  parseHoldsportWriteSetting,
  parsePublicSelection,
  parseServerMode,
  PUBLIC_BUNDLES,
  PUBLIC_SERVICES,
} from '../src/core/config.js';
import { safeJsonForScript, sha256CspHash } from '../src/core/http-guard.js';
import { prefersJson, prefersMarkdown } from '../src/discovery.js';
import { createPublicHttpApp, extractClientIp, RateLimiter, runPublicHttp } from '../src/http-server.js';
import { listPublicPromptNames, listPublicToolNames, PUBLIC_PROBES, StatusMonitor } from '../src/health-check.js';
import { createPublicServer, createServer } from '../src/server.js';
import { compareSemver } from '../src/update.js';
import { utm32nToWgs84 } from '../src/modules/adresser/client.js';
import { summarizeSpending } from '../src/modules/bank/analytics.js';
import { maskIban, signEnableBankingJwt } from '../src/modules/bank/client.js';
import { normalizePlate } from '../src/modules/bil/client.js';
import {
  BoligClient,
  estimateMortgageMonthly,
  normalizeAddressTypes,
  parseRentalMarketStats,
  slugifyDkCity,
} from '../src/modules/bolig/client.js';
import { renderCompany } from '../src/modules/cvr/client.js';
import { Http as DbaHttp } from '../src/modules/dba/http.js';
import { DstClient } from '../src/modules/dst/client.js';
import { aggregateHourly, ElpriserClient, findCheapestWindow, nextHourLabel } from '../src/modules/elpriser/client.js';
import { FacebookMarketplaceClient } from '../src/modules/facebook/browser.js';
import {
  buildMarketplaceSearchUrl,
  detectAccessBlock,
  detectMessengerPinPrompt,
  extractJsonScripts,
  extractMarketplaceListingDetail,
  extractMarketplaceListings,
  extractMarketplaceThreads,
  extractMySellingListings,
  extractThreadMessages,
  formatFbCondition,
  normalizeMarketplaceItemUrl,
  normalizeMessengerThreadUrl,
  parseGraphqlBody,
  parsePriceAmount,
  resolveDkCitySlug,
  validateLocalPhotoPaths,
} from '../src/modules/facebook/parser.js';
import { registerFacebookTools } from '../src/modules/facebook/tools.js';
import { FolketingetClient } from '../src/modules/folketinget/client.js';
import { GulogGratisClient, parseGgListingHtml, parseGgSearchHtml } from '../src/modules/guloggratis/client.js';
import { registerHavTools } from '../src/modules/hav/tools.js';
import { matchByNameOrId, normalizeText } from '../src/modules/holdsport/client.js';
import { isoWeekNumber, KalenderClient, registerKalenderTools } from '../src/modules/kalender/tools.js';
import { buildRetsinfoQuery, LoveClient, parseParagraffer } from '../src/modules/love/client.js';
import { registerLuftTools } from '../src/modules/luft/tools.js';
import { NemligClient } from '../src/modules/nemlig/client.js';
import { TilbudClient } from '../src/modules/tilbud/client.js';
import {
  computePriceStats,
  normalizeTraderaTimestamp,
  parseTraderaItemId,
  stripTraderaHtml,
  TraderaApiError,
  TraderaClient,
} from '../src/modules/tradera/client.js';
import { registerTraderaTools } from '../src/modules/tradera/tools.js';
import {
  parseAlgoliaKeyExpiryMs,
  parsePrisjagtProductId,
  parseUcpMcpPayload,
  PriserClient,
  stripHtml,
} from '../src/modules/priser/client.js';
import {
  extractStorageLabel,
  MobilPriserClient,
  parseCallMeCatalog,
  parseCallMePdp,
  parseCbbCatalog,
  parseDkkAmount,
  parseNorlysCatalog,
  parseNorlysPdp,
  parseOisterCatalog,
  parseTelenorCatalog,
  parseTelenorPdp,
  parseTelmoreCatalog,
  parseTreCatalog,
  parseYouSeeCatalog,
  resolveOperatorUrl,
  scoreDeviceMatch,
} from '../src/modules/priser/mobil.js';
import { registerPriserTools } from '../src/modules/priser/tools.js';
import { decodeNuxtData, parseSvoemKbhHours } from '../src/modules/svoemmehal/client.js';
import { registerValutaTools, ValutaClient } from '../src/modules/valuta/tools.js';
import { VejrClient } from '../src/modules/vejr/client.js';
import { AffaldClient, sortDanishWaste } from '../src/modules/affald/client.js';
import { ArterClient, resolveDanishSpeciesName } from '../src/modules/arter/client.js';
import { AuktionerClient, parseBruunRasmussenLots } from '../src/modules/auktioner/client.js';
import { BibliotekClient, buildCqlQuery } from '../src/modules/bibliotek/client.js';
import { BroerClient, parseOresundHtml, parseStorebaeltHtml } from '../src/modules/broer/client.js';
import { DommeClient } from '../src/modules/domme/client.js';
import { EnergiClient, parseFjernvarmeCsv, resolveDsoName } from '../src/modules/energi/client.js';
import { FindSmileyClient, parseSmileyXmlText } from '../src/modules/findsmiley/client.js';
import { HavneClient, parseHavneguideHtml } from '../src/modules/havne/client.js';
import { MedicinClient, parseMedicinDetailHtml } from '../src/modules/medicin/client.js';
import { StatstidendeClient } from '../src/modules/statstidende/client.js';
import { UdbudClient } from '../src/modules/udbud/client.js';
import { UdinaturenClient } from '../src/modules/udinaturen/client.js';
import { buildServerEntry, mergeDesktopConfig } from '../src/setup.js';
import { DenmarkPulseService, PUBLIC_TOOL_TO_MODULE, PublicStatsStore } from '../src/stats.js';
import { getCopenhagenMmDd, isDateInSeasonWindow, pickSeasonalFlows, WORKFLOW_SEASONS } from '../src/ui/flow-seasons.js';
import { renderLandingHtml } from '../src/ui/landing.js';
import { createLocalSetupApp } from '../src/ui/local-setup.js';

test('config parses enabled services and write flags', () => {
  const all = parseEnabledServices(undefined);
  assert.equal(all.size, 40);
  const sub = parseEnabledServices(
    'dba, bank, elpriser, cvr, dr, rema, bolig, bil, tilbud, love, svoemmehal, priser, udinaturen, findsmiley, affald',
  );
  assert.deepEqual(Array.from(sub), [
    'dba',
    'bank',
    'elpriser',
    'cvr',
    'dr',
    'rema',
    'bolig',
    'bil',
    'tilbud',
    'love',
    'svoemmehal',
    'priser',
    'udinaturen',
    'findsmiley',
    'affald',
  ]);
  assert.equal(isWriteEnabled('dba', { DK_ENABLE_WRITE: '1' }), true);
  assert.equal(isWriteEnabled('bank', { DK_ENABLE_WRITE: '1' }), false); // bank is strictly read-only
  assert.equal(isWriteEnabled('elpriser', { DK_ENABLE_WRITE: '1' }), false);
  assert.equal(isWriteEnabled('bolig', { DK_ENABLE_WRITE: '1' }), false);
  assert.equal(isWriteEnabled('bil', { DK_ENABLE_WRITE: '1' }), false);
  assert.equal(isWriteEnabled('tilbud', { DK_ENABLE_WRITE: '1' }), false);
  assert.equal(isWriteEnabled('love', { DK_ENABLE_WRITE: '1' }), false);
  assert.equal(isWriteEnabled('svoemmehal', { DK_ENABLE_WRITE: '1' }), false);
  assert.equal(isWriteEnabled('priser', { DK_ENABLE_WRITE: '1' }), false);
  assert.equal(isWriteEnabled('udinaturen', { DK_ENABLE_WRITE: '1' }), false);
  assert.equal(isWriteEnabled('findsmiley', { DK_ENABLE_WRITE: '1' }), false);
  assert.equal(isWriteEnabled('domme', { DK_ENABLE_WRITE: '1' }), false);
  assert.equal(isWriteEnabled('affald', { DK_ENABLE_WRITE: '1' }), false);
  assert.equal(isWriteEnabled('dr', { DK_ENABLE_WRITE: '1' }), false);
  assert.equal(isWriteEnabled('nemlig', { NEMLIG_ENABLE_WRITE: '1' }), true);
  assert.equal(isWriteEnabled('dba', {}), false);
});

test('bolig, bil, love, and svoemmehal helpers normalize inputs and parse XML/Nuxt/SvømKBH HTML', () => {
  assert.equal(normalizeAddressTypes('ejerlejlighed, rækkehus, hus, byggegrund'), 'condo,terraced house,villa,full year plot,holiday plot');
  assert.equal(slugifyDkCity('København'), 'koebenhavn');
  assert.equal(normalizePlate('ab 12 345'), 'AB12345');
  assert.throws(() => normalizePlate('!'), /valid Danish license plate/i);
  const paras = parseParagraffer(
    '<Paragraf><Explicatus>§ 1.</Explicatus><Stk><Exitus><Linea><Char>Loven gælder for leje.</Char></Linea></Exitus></Stk></Paragraf>',
  );
  assert.equal(paras.length, 1);
  assert.equal(paras[0]!.number, '1');
  assert.match(paras[0]!.text, /Loven gælder for leje\./);

  const decoded = decodeNuxtData([['ShallowReactive', 1], { name: 2 }, 'Valby Vandkulturhus']) as { name: string };
  assert.equal(decoded.name, 'Valby Vandkulturhus');
  const kbh = parseSvoemKbhHours(
    '<details><summary>Valby Vandkulturhus</summary><div class="kk-contact-opening-hours__label">Mandag</div><div class="kk-contact-opening-hours__value"><p>14:00 - 20:30</p></div></details>',
  );
  assert.deepEqual(kbh.get('valby vandkulturhus'), [{ day: 'Mandag', hours: '14:00 - 20:30' }]);
});

test('Enable Banking RS256 JWT signs and verifies with RSA keypair and masks IBAN', () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const jwt = signEnableBankingJwt('app-1234', privateKey, 1700000000);
  const [h, p, s] = jwt.split('.');
  assert.ok(h && p && s);
  const header = JSON.parse(Buffer.from(h, 'base64url').toString('utf8'));
  const payload = JSON.parse(Buffer.from(p, 'base64url').toString('utf8'));
  assert.equal(header.alg, 'RS256');
  assert.equal(header.kid, 'app-1234');
  assert.equal(payload.iss, 'enablebanking.com');
  assert.equal(payload.aud, 'api.enablebanking.com');
  assert.equal(payload.exp, 1700003600);

  const verifier = createVerify('RSA-SHA256');
  verifier.update(`${h}.${p}`);
  verifier.end();
  assert.equal(verifier.verify(publicKey, Buffer.from(s, 'base64url')), true);
  assert.equal(maskIban('DK5000400440116243'), 'DK50 •••• 6243');
});

test('bank spending analytics categorizes Danish merchants and detects recurring subscriptions', () => {
  const summary = summarizeSpending([
    { booking_date: '2026-10-05', credit_debit_indicator: 'DBIT', transaction_amount: { amount: '109.00', currency: 'DKK' }, creditor: { name: 'Spotify AB' } },
    { booking_date: '2026-11-05', credit_debit_indicator: 'DBIT', transaction_amount: { amount: '109.00', currency: 'DKK' }, creditor: { name: 'Spotify AB' } },
    { booking_date: '2026-11-10', credit_debit_indicator: 'DBIT', transaction_amount: { amount: '425.50', currency: 'DKK' }, creditor: { name: 'Rema 1000 Aarhus' } },
    { booking_date: '2026-11-12', credit_debit_indicator: 'DBIT', transaction_amount: { amount: '180.00', currency: 'DKK' }, creditor: { name: 'DSB Rejsekort' } },
    { booking_date: '2026-11-01', credit_debit_indicator: 'CRDT', transaction_amount: { amount: '25000.00', currency: 'DKK' }, debtor: { name: 'Løn' } },
  ]);
  assert.equal(summary.totalOutflow, 823.5);
  assert.equal(summary.totalInflow, 25000);
  assert.equal(summary.byCategory[0]!.category, 'Dagligvarer');
  assert.equal(summary.recurring.length, 1);
  assert.equal(summary.recurring[0]!.merchant, 'Spotify AB');
  assert.equal(summary.recurring[0]!.avgAmount, 109);
});

test('utm32nToWgs84 accurately converts Copenhagen Rentemestervej 8 EPSG:25832 coordinates', () => {
  const { lat, lon } = utm32nToWgs84(722125.86, 6178892.29);
  assert.ok(Math.abs(lat - 55.70482) < 0.0005, `lat=${lat}`);
  assert.ok(Math.abs(lon - 12.535472) < 0.0005, `lon=${lon}`);
});

test('elpriser aggregates 15-min DayAheadPrices to hourly DKK/kWh and finds cheapest window', () => {
  const hourly = aggregateHourly('DK2', [
    { TimeDK: '2026-12-11T20:00:00', TimeUTC: '2026-12-11T19:00:00', DayAheadPriceDKK: 1000 },
    { TimeDK: '2026-12-11T20:15:00', TimeUTC: '2026-12-11T19:15:00', DayAheadPriceDKK: 1200 },
    { TimeDK: '2026-12-11T21:00:00', TimeUTC: '2026-12-11T20:00:00', DayAheadPriceDKK: 300 },
    { TimeDK: '2026-12-11T22:00:00', TimeUTC: '2026-12-11T21:00:00', DayAheadPriceDKK: 200 },
    { TimeDK: '2026-12-11T23:00:00', TimeUTC: '2026-12-11T22:00:00', DayAheadPriceDKK: 900 },
  ]);
  assert.equal(hourly.length, 4);
  assert.equal(hourly[0]!.dkkPerKwh, 1.1);
  const best = findCheapestWindow(hourly, 2, '2026-12-11T20:00:00');
  assert.ok(best);
  assert.equal(best.startHourDk, '2026-12-11T21:00:00');
  assert.equal(best.avgDkkPerKwh, 0.25);
});

test('holdsport Danish text normalization and team matching', () => {
  assert.equal(normalizeText('U12 Århus'), 'u12 aarhus');
  assert.equal(normalizeText('Søren'), 'soeren');
  const teams = [
    { id: 10, name: 'U12 Århus Fodbold' },
    { id: 20, name: 'Senior Håndbold' },
  ];
  assert.equal(matchByNameOrId(teams, 'u12 aarhus', (t) => t.name, 'team').id, 10);
  assert.equal(matchByNameOrId(teams, 20, (t) => t.name, 'team').name, 'Senior Håndbold');
});

test('cvr renderCompany includes reklamebeskyttelse and owners', () => {
  const out = renderCompany({
    vat: 24256790,
    name: 'NOVO NORDISK A/S',
    address: 'Novo Alle 1',
    zipcode: 2880,
    city: 'Bagsværd',
    status: 'NORMAL',
    protected: true,
    employees: 27131,
    ejere: [{ name: 'Novo Holdings A/S', ownership_range: '25-33.33%' }],
  });
  assert.match(out, /NOVO NORDISK A\/S \(CVR 24256790\)/);
  assert.match(out, /Reklamebeskyttelse\): YES/);
  assert.match(out, /Novo Holdings A\/S/);
});

test('nemlig client performs 3-step login, searches, and detects organic products', async () => {
  const fetchImpl = (async (url: string) => {
    if (url.endsWith('/webapi/AntiForgery')) return new Response(JSON.stringify({ Value: 'xsrf1' }), { status: 200 });
    if (url.endsWith('/webapi/Token')) return new Response(JSON.stringify({ access_token: 'tok1' }), { status: 200 });
    if (url.endsWith('/webapi/login')) return new Response(JSON.stringify({ IsLoggedIn: true }), { status: 200 });
    if (url.endsWith('/webapi/v2/AppSettings/Website')) {
      return new Response(JSON.stringify({ CombinedProductsAndSitecoreTimestamp: 'ts1' }), { status: 200 });
    }
    if (url.endsWith('/?GetAsJson=1')) {
      return new Response(JSON.stringify({ Settings: { TimeslotUtc: '2026121208-60', DeliveryZoneId: '1' } }), { status: 200 });
    }
    if (url.includes('/searchgateway/api/search')) {
      return new Response(
        JSON.stringify({
          Products: { Products: [{ Id: 42, Name: 'Øko Letmælk', Price: 14.95, UnitPrice: '14,95 kr/L', Labels: [{ Name: 'Økologisk' }] }] },
        }),
        { status: 200 },
      );
    }
    return new Response('{}', { status: 404 });
  }) as unknown as typeof fetch;

  const client = new NemligClient('test@example.dk', 'secret', fetchImpl);
  const hits = await client.search('mælk', 5);
  assert.equal(hits.length, 1);
  assert.equal(hits[0]!.id, 42);
  assert.equal(hits[0]!.organic, true);
});

test('setup merges dk entry without removing other MCP servers', () => {
  const merged = JSON.parse(
    mergeDesktopConfig(
      JSON.stringify({ mcpServers: { existing: { command: 'x', args: [] } } }),
      buildServerEntry({ services: ['dba', 'elpriser'], writeEnabled: true, useNpx: true }),
    ),
  );
  assert.ok(merged.mcpServers.existing);
  assert.deepEqual(merged.mcpServers.dk, {
    command: 'npx',
    args: ['-y', 'dk-mcp'],
    env: { DK_SERVICES: 'dba,elpriser', DK_ENABLE_WRITE: '1' },
  });
});

test('local setup UI serves Skarnlabs dashboard and status JSON on loopback', async () => {
  const server = createLocalSetupApp(4317);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  try {
    const html = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(html.status, 200);
    assert.equal(html.headers.get('vary'), 'Accept-Language');
    const enText = await html.text();
    assert.match(enText, /Skarnlabs · DK-MCP Local Setup/);
    assert.match(enText, new RegExp(`all ${ALL_SERVICES.length} DK-MCP modules`));
    assert.match(enText, /03 \/ Pick Modules &amp; Connect Your AI Client/);
    assert.match(enText, /Copy MCP JSON/);
    assert.match(enText, /#EAFF00/);
    assert.match(enText, /Schibsted Grotesk/);
    assert.match(enText, /class="mark__logo"/);
    const localScript = enText.match(/<script>([\s\S]*?)<\/script>/)?.[1];
    assert.ok(localScript, 'missing inline script in local setup UI');
    new Function(localScript);

    const daHtml = await fetch(`http://127.0.0.1:${port}/`, { headers: { 'accept-language': 'da-DK,da;q=0.9,en;q=0.8' } });
    assert.equal(daHtml.status, 200);
    const localDaText = await daHtml.text();
    assert.match(localDaText, /Styr dine danske AI-værktøjer\./);
    assert.match(localDaText, new RegExp(`alle ${ALL_SERVICES.length} DK-MCP-moduler`));
    assert.match(localDaText, /03 \/ Vælg moduler &amp; forbind din AI-klient/);
    assert.match(localDaText, /Kopiér MCP JSON/);

    const st = await fetch(`http://127.0.0.1:${port}/api/status?lang=en`);
    assert.equal(st.status, 200);
    const data = (await st.json()) as { services: { name: string; detail: string }[] };
    assert.equal(data.services.length, ALL_SERVICES.length);
    assert.deepEqual(
      data.services.map((s) => s.name),
      [...ALL_SERVICES],
    );
    assert.match(data.services.find((s) => s.name === 'svoemmehal')!.detail, /Public · 104\+ swimming pools/);
    assert.match(data.services.find((s) => s.name === 'priser')!.detail, /Public · Prisjagt \(incl\. Proshop\)/);
    assert.match(data.services.find((s) => s.name === 'udinaturen')!.detail, /Public · Shelters, campfires/);
    assert.match(data.services.find((s) => s.name === 'findsmiley')!.detail, /Public · Danish Food Safety Smiley/);
    assert.match(data.services.find((s) => s.name === 'theta')!.detail, /dk-mcp login theta|Encrypted session saved/);
    assert.match(data.services.find((s) => s.name === 'oase')!.detail, /dk-mcp login oase|Promise session saved/);
    assert.match(data.services.find((s) => s.name === 'tradera')!.detail, /TRADERA_APP_ID|REST API v4 configured/);
    assert.match(data.services.find((s) => s.name === 'facebook')!.detail, /Experimental · (Lookup|Full mode) ready/);

    const stDa = await fetch(`http://127.0.0.1:${port}/api/status?lang=da`);
    assert.equal(stDa.status, 200);
    const dataDa = (await stDa.json()) as { services: { name: string; detail: string }[] };
    assert.equal(dataDa.services.length, ALL_SERVICES.length);
    assert.match(dataDa.services.find((s) => s.name === 'svoemmehal')!.detail, /Offentlig · 104\+ svømmehaller/);
    assert.match(dataDa.services.find((s) => s.name === 'priser')!.detail, /Offentlig · Prisjagt \(inkl\. Proshop\)/);
    assert.match(dataDa.services.find((s) => s.name === 'udinaturen')!.detail, /Offentlig · Shelters, bålpladser/);
    assert.match(dataDa.services.find((s) => s.name === 'findsmiley')!.detail, /Offentlig · Fødevarestyrelsen/);
    assert.match(dataDa.services.find((s) => s.name === 'theta')!.detail, /Offentlig klar|Krypteret session gemt/);
    assert.match(dataDa.services.find((s) => s.name === 'oase')!.detail, /Kør `dk-mcp login oase`|Promise-session gemt/);
    assert.match(dataDa.services.find((s) => s.name === 'tradera')!.detail, /TRADERA_APP_ID|REST API v4 konfigureret/);
    assert.match(dataDa.services.find((s) => s.name === 'facebook')!.detail, /Eksperimentel · (Opslag|Fuld tilstand) klar/);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('public HTTP server exposes all 66 zero-PII Danish tools and blocks personal tools', async () => {
  const rl = new RateLimiter(1, 1000);
  assert.equal(rl.allow('1.1.1.1', 100), true);
  assert.equal(rl.allow('1.1.1.1', 200), false);

  const mockElpriser = new ElpriserClient((async () => new Response(JSON.stringify({ records: [] }), { status: 200 })) as unknown as typeof fetch);
  const server = createPublicHttpApp({ rateLimitPerMin: 30, statsFile: null, pulse: false, elpriser: mockElpriser });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;
  try {
    const health = await fetch(`${base}/health`);
    assert.equal(health.status, 200);

    const html = await fetch(`${base}/`, { headers: { accept: 'text/html' } });
    assert.equal(html.status, 200);
    assert.equal(html.headers.get('vary'), 'Accept, Accept-Language');
    assert.match(html.headers.get('link') ?? '', /rel="api-catalog"/);
    assert.match(html.headers.get('link') ?? '', /rel="describedby"/);
    assert.equal(html.headers.get('x-content-type-options'), 'nosniff');
    const htmlText = await html.text();
    assert.match(htmlText, /Everyday Denmark, connected/);
    assert.match(htmlText, /<meta name="application-name" content="DK-MCP" \/>/);
    assert.match(htmlText, /<meta property="og:site_name" content="DK-MCP" \/>/);
    assert.match(htmlText, /<link rel="canonical" href="https:\/\/dkmcp\.dk\/" \/>/);
    assert.match(htmlText, /hreflang="da" href="https:\/\/dkmcp\.dk\/\?lang=da"/);
    assert.match(htmlText, /hreflang="en" href="https:\/\/dkmcp\.dk\/\?lang=en"/);
    assert.match(htmlText, /document\.modelContext/);
    const ldJsonMatch = htmlText.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    assert.ok(ldJsonMatch, 'missing Schema.org JSON-LD block');
    const ldJson = JSON.parse(ldJsonMatch[1]!) as { '@graph': { '@type': string; url?: string }[] };
    assert.ok(ldJson['@graph'].some((n) => n['@type'] === 'SoftwareApplication' && n.url === 'https://dkmcp.dk/'));
    assert.ok(ldJson['@graph'].some((n) => n['@type'] === 'WebAPI' && n.url === 'https://dkmcp.dk/mcp'));
    assert.match(htmlText, /Public MCP counter/);
    assert.match(htmlText, /Continuously verified/);
    assert.match(htmlText, /\/status\.json/);
    assert.match(htmlText, /\/stats/);
    assert.match(htmlText, /data-mod-dot="bolig"/);
    assert.match(htmlText, /data-mod-dot="svoemmehal"/);
    assert.match(htmlText, /data-mod-dot="priser"/);
    assert.match(htmlText, /data-mod-dot="udinaturen"/);
    assert.match(htmlText, /data-mod-dot="findsmiley"/);
    assert.match(htmlText, /data-mod-dot="domme"/);
    assert.match(htmlText, /data-mod-dot="affald"/);
    assert.match(htmlText, /href="#workflows"/);
    assert.match(htmlText, /Ready-made Danish flows/);
    assert.match(htmlText, /id="flowFilters"/);
    assert.match(htmlText, /data-flow-filter="shop"/);
    assert.match(htmlText, /Home buyer check \(Boligtjek\)/);
    assert.match(htmlText, /Smart buy check \(Købstjek\)/);
    assert.match(htmlText, /True home energy audit \(Energitjek\)/);
    assert.match(htmlText, /Moving to a new address \(Flyttetjek\)/);
    assert.match(htmlText, /Shelter &amp; nature trip \(Sheltertur\)|Shelter & nature trip \(Sheltertur\)/);
    assert.match(htmlText, /Tenant &amp; deposit check|Tenant & deposit check/);
    assert.match(htmlText, /data-bundle-preset="everyday"/);
    assert.match(htmlText, /Everyday/);
    assert.match(htmlText, /Show all 34 modules/);
    assert.match(htmlText, /EU-hosted · GDPR/);
    assert.match(htmlText, /Made in Europe/);
    assert.match(htmlText, /class="eu-seal-svg"/);
    assert.match(htmlText, /class="eu-flag-dot"/);
    assert.match(htmlText, /Boligsiden, Byggegrunde &amp; Leje|Boligsiden, Byggegrunde & Leje/);
    assert.match(htmlText, /https:\/\/skarnlabs\.dk\/\?utm_source=dk-mcp&amp;utm_medium=referral&amp;utm_campaign=mcp_landing&amp;utm_content=studio_cta/);
    assert.doesNotMatch(htmlText, /utm_content=header/);
    assert.match(htmlText, /class="dk-brand__title">DK-MCP<\/span>/);
    assert.match(htmlText, /class="dk-brand__flag"/);
    assert.match(htmlText, /https:\/\/skarnlabs\.dk\/\?utm_source=dk-mcp&amp;utm_medium=referral&amp;utm_campaign=mcp_landing&amp;utm_content=footer/);
    assert.match(htmlText, /dkmcp\.dk\/mcp/);
    for (const id of ['chatgpt', 'claude', 'gemini', 'codex', 'cursor', 'vscode', 'windsurf', 'generic']) {
      assert.match(htmlText, new RegExp(`data-client-tab="${id}"`), `missing client tab ${id}`);
      assert.match(htmlText, new RegExp(`data-client-pill="${id}"`), `missing client pill ${id}`);
    }
    assert.match(htmlText, /gemini mcp add --transport http dk/);
    assert.match(htmlText, /codex mcp add dk --url/);
    assert.match(htmlText, /claude mcp add --transport http dk/);
    assert.match(htmlText, /Any MCP/);
    assert.match(htmlText, /#EAFF00/);
    assert.match(htmlText, /Schibsted Grotesk/);
    assert.match(htmlText, /class="mark__logo"/);
    const landingScript = htmlText.match(/<script>([\s\S]*?)<\/script>/)?.[1];
    assert.ok(landingScript, 'missing inline script in landing page');
    new Function(landingScript);

    const faviconRes = await fetch(`${base}/favicon.svg`);
    assert.equal(faviconRes.status, 200);
    assert.match(faviconRes.headers.get('content-type') ?? '', /image\/svg\+xml/);
    assert.match(await faviconRes.text(), /#C8102E/);

    const icoRes = await fetch(`${base}/favicon.ico`);
    assert.equal(icoRes.status, 200);
    assert.equal(icoRes.headers.get('content-type'), 'image/x-icon');
    const icoBuf = Buffer.from(await icoRes.arrayBuffer());
    assert.equal(icoBuf.readUInt16LE(0), 0);
    assert.equal(icoBuf.readUInt16LE(2), 1);
    assert.equal(icoBuf.readUInt16LE(4), 3);

    const headIco = await fetch(`${base}/favicon.ico`, { method: 'HEAD' });
    assert.equal(headIco.status, 200);
    assert.equal(headIco.headers.get('content-type'), 'image/x-icon');

    const pngRes = await fetch(`${base}/apple-touch-icon.png`);
    assert.equal(pngRes.status, 200);
    assert.equal(pngRes.headers.get('content-type'), 'image/png');
    const pngBuf = Buffer.from(await pngRes.arrayBuffer());
    assert.deepEqual(Array.from(pngBuf.subarray(0, 8)), [137, 80, 78, 71, 13, 10, 26, 10]);

    const iconPngRes = await fetch(`${base}/icon.png`);
    assert.equal(iconPngRes.status, 200);
    assert.equal(iconPngRes.headers.get('content-type'), 'image/png');

    assert.match(htmlText, /property="og:image" content="https:\/\/dkmcp\.dk\/og-image\.png"/);
    assert.match(htmlText, /property="og:image:type" content="image\/png"/);
    assert.match(htmlText, /property="og:locale" content="en_GB"/);
    assert.match(htmlText, /name="twitter:card" content="summary_large_image"/);
    assert.match(htmlText, /name="twitter:image:alt"/);
    assert.match(htmlText, /name="robots" content="index, follow, max-image-preview:large/);
    assert.match(htmlText, /rel="manifest" href="\/site\.webmanifest"/);
    assert.ok(ldJson['@graph'].some((n) => n['@type'] === 'Organization'));
    assert.ok(ldJson['@graph'].some((n) => n['@type'] === 'WebSite'));
    assert.ok(ldJson['@graph'].some((n) => n['@type'] === 'FAQPage'));

    // Verify exact share network order: Theta & Danish/open networks first, Bluesky & LinkedIn last
    const shareOrder = ['theta', 'meningspunktet', 'feddit', 'mastodon', 'bluesky', 'linkedin'];
    const shareIndices = shareOrder.map((net) => htmlText.indexOf(`data-share="${net}"`));
    for (let i = 0; i < shareOrder.length; i++) {
      assert.ok(shareIndices[i]! > 0, `missing share link for ${shareOrder[i]}`);
      if (i > 0) {
        assert.ok(
          shareIndices[i]! > shareIndices[i - 1]!,
          `expected ${shareOrder[i]} after ${shareOrder[i - 1]}`,
        );
      }
    }
    assert.match(htmlText, /Share DK-MCP/);
    assert.match(htmlText, /data-i18n="shareSub">Zero tracking pixels\.</);
    assert.doesNotMatch(htmlText, /Danish &(?:amp;)? open networks first/i);
    assert.match(htmlText, /Copy link/);
    assert.match(htmlText, /<div class="quiet-nod" id="quietNod" hidden>/);
    assert.match(htmlText, /Fair play/);
    assert.match(htmlText, /Your blocker hid the share buttons, and we respect that\./);
    assert.match(htmlText, /id="quietCopyBtn"/);
    assert.match(htmlText, /function syncBlockedShareFallback\(\)/);

    for (const ogPath of ['/og-image.png', '/og-image-da.png']) {
      const ogRes = await fetch(`${base}${ogPath}`);
      assert.equal(ogRes.status, 200, ogPath);
      assert.equal(ogRes.headers.get('content-type'), 'image/png');
      assert.equal(ogRes.headers.get('cross-origin-resource-policy'), 'cross-origin');
      const ogBuf = Buffer.from(await ogRes.arrayBuffer());
      assert.deepEqual(Array.from(ogBuf.subarray(0, 8)), [137, 80, 78, 71, 13, 10, 26, 10]);
      assert.equal(ogBuf.readUInt32BE(16), 1200);
      assert.equal(ogBuf.readUInt32BE(20), 630);
      const headOg = await fetch(`${base}${ogPath}`, { method: 'HEAD' });
      assert.equal(headOg.status, 200);
      assert.equal(headOg.headers.get('content-type'), 'image/png');
    }

    const manifestRes = await fetch(`${base}/site.webmanifest`);
    assert.equal(manifestRes.status, 200);
    assert.match(manifestRes.headers.get('content-type') ?? '', /application\/manifest\+json/);
    const manifestJson = (await manifestRes.json()) as { short_name: string; icons: { src: string }[] };
    assert.equal(manifestJson.short_name, 'DK-MCP');
    assert.ok(manifestJson.icons.some((i) => i.src === '/favicon-512.png'));
    const icon512Res = await fetch(`${base}/favicon-512.png`);
    assert.equal(icon512Res.status, 200);
    assert.equal(icon512Res.headers.get('content-type'), 'image/png');

    // Social unfurlers (Bluesky Cardyb, LinkedInBot, Slack, curl) sending Accept: */* must receive HTML with OG tags
    const unfurlRes = await fetch(`${base}/?lang=da`, { headers: { accept: '*/*' } });
    assert.equal(unfurlRes.status, 200);
    assert.match(unfurlRes.headers.get('content-type') ?? '', /text\/html/);
    const unfurlHtml = await unfurlRes.text();
    assert.match(unfurlHtml, /<link rel="canonical" href="https:\/\/dkmcp\.dk\/\?lang=da" \/>/);
    assert.match(unfurlHtml, /property="og:url" content="https:\/\/dkmcp\.dk\/\?lang=da"/);
    assert.match(unfurlHtml, /property="og:locale" content="da_DK"/);
    assert.match(unfurlHtml, /property="og:image" content="https:\/\/dkmcp\.dk\/og-image-da\.png"/);
    assert.match(unfurlHtml, /https:\/\/feddit\.dk\/create_post\?url=https%3A%2F%2Fdkmcp\.dk%2F%3Flang%3Dda/);
    assert.match(unfurlHtml, /https:\/\/www\.linkedin\.com\/sharing\/share-offsite\/\?url=https%3A%2F%2Fdkmcp\.dk%2F%3Flang%3Dda/);

    const daHtml = await fetch(`${base}/`, {
      headers: { accept: 'text/html', 'accept-language': 'da,en;q=0.8' },
    });
    assert.equal(daHtml.status, 200);
    const daText = await daHtml.text();
    assert.match(daText, /Hverdagens Danmark, forbundet/);
    assert.match(daText, /data-i18n="shareSub">Ingen tracking-pixels\.</);
    assert.doesNotMatch(daText, /Danske og åbne netværk først/i);
    assert.match(daText, /Færdige danske flows/);
    assert.match(daText, /data-i18n="flowCatAll">Alle</);
    assert.match(daText, /Bolig &amp; energi|Bolig & energi/);
    assert.match(daText, /Boligtjek før køb/);
    assert.match(daText, /Købstjek \(ny vs\. brugt vs\. lån\)/);
    assert.match(daText, /Fuldt bolig- &amp; energitjek|Fuldt bolig- & energitjek/);
    assert.match(daText, /Flyttetjek til ny adresse/);
    assert.match(daText, /Børneuge &amp; pakkeliste|Børneuge & pakkeliste/);
    assert.match(daText, /Shelter- &amp; naturtur|Shelter- & naturtur/);
    assert.match(daText, /Restaurant- &amp; smileytjek|Restaurant- & smileytjek/);
    assert.match(daText, /Lejer- &amp; depositumstjek|Lejer- & depositumstjek/);
    assert.match(daText, /<meta property="og:site_name" content="DK-MCP" \/>/);
    assert.match(daText, /property="og:image" content="https:\/\/dkmcp\.dk\/og-image-da\.png"/);
    assert.match(daText, /Del DK-MCP/);
    assert.match(daText, /Del med en dansk gruppe eller kollega/);
    assert.match(daText, /Kopiér link/);
    assert.match(daText, /<div class="quiet-nod" id="quietNod" hidden>/);
    assert.match(daText, /God stil/);
    assert.match(daText, /Din blocker skjulte deleknapperne, og den slags respekterer vi\./);
    assert.match(daText, /Offentlig MCP-tæller/);
    assert.match(daText, /Løbende verificeret/);
    assert.match(daText, /EU-hostet · GDPR/);
    assert.match(daText, /Bygget i Europa/);
    assert.match(daText, /data-bundle-preset="everyday"[^>]*>Hverdag</);
    assert.match(daText, /Vis alle 34 moduler/);
    assert.match(daText, /Nøglering &amp; privatliv|Nøglering & privatliv/);
    assert.match(daText, /Privatliv, GDPR & driftssikkerhed/);
    assert.match(daText, /Nummerplade \(Motorregister\)/);
    assert.match(daText, /Danske Love \(Retsinformation\)/);
    assert.match(daText, /Svømmehaller/);
    assert.match(daText, /Danske Priser/);
    assert.match(daText, /Udinaturen &amp; shelters|Udinaturen & shelters/);
    assert.match(daText, /Affald &amp; genbrug|Affald & genbrug/);
    assert.match(daText, /Opsætningsguides:/);
    assert.match(daText, /Anden MCP/);

    const discoveryRes = await fetch(`${base}/`, { headers: { accept: 'application/json' } });
    assert.equal(discoveryRes.status, 200);
    const discovery = (await discoveryRes.json()) as {
      title: string;
      serverCardEndpoint: string;
      compactEndpoint: string;
      bundles: string[];
      tools: string[];
      prompts: string[];
      statusEndpoint: string;
      statsEndpoint: string;
    };
    assert.equal(discovery.title, 'DK-MCP');
    assert.equal(discovery.serverCardEndpoint, '/mcp/server-card');
    assert.equal(discovery.statusEndpoint, '/status.json');
    assert.equal(discovery.statsEndpoint, '/stats');
    assert.equal(discovery.tools.length, 66);
    assert.equal(discovery.compactEndpoint, '/mcp/compact');
    assert.deepEqual(discovery.bundles, Object.keys(PUBLIC_BUNDLES));
    assert.equal(discovery.prompts.length, 30);
    for (const expectedPrompt of [
      'home_check',
      'used_car_check',
      'tenant_rights_check',
      'shelter_trip',
      'restaurant_check',
      'sail_harbour_plan',
      'tender_radar',
      'everyday_dk_helper',
      'smart_buy_check',
      'design_auction_hunt',
      'home_energy_audit',
      'moving_home_dk',
      'court_and_gazette_check',
      'political_fact_brief',
      'road_and_island_trip',
      'foraging_and_wildlife',
      'sale_deal_check',
      'phone_deal_check',
      'ev_buyer_check',
      'summerhouse_check',
      'local_community_pulse',
      'winter_swim_check',
      'sell_item',
    ]) {
      assert.ok(discovery.prompts.includes(expectedPrompt), `missing public prompt ${expectedPrompt}`);
    }
    for (const localOnly of [
      'family_dinner_shop',
      'budget_audit',
      'kids_week_prep',
      'declutter_and_sell',
      'crosslist_and_sync',
      'nordic_vintage_hunt',
      'community_and_group_digest',
    ]) {
      assert.ok(!discovery.prompts.includes(localOnly), `public discovery must not include local prompt ${localOnly}`);
    }

    for (const cardPath of ['/mcp/server-card', '/.well-known/mcp/server-card.json', '/.well-known/mcp.json']) {
      const cardRes = await fetch(`${base}${cardPath}`);
      assert.equal(cardRes.status, 200, cardPath);
      const card = (await cardRes.json()) as {
        name: string;
        title: string;
        description: string;
        remotes: { type: string; url: string }[];
      };
      assert.equal(card.title, 'DK-MCP');
      assert.match(card.name, /^[a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+$/);
      assert.ok(card.description.length <= 100);
      assert.equal(card.remotes[0]?.type, 'streamable-http');
      assert.equal(card.remotes[0]?.url, 'https://dkmcp.dk/mcp');
    }

    const catalogRes = await fetch(`${base}/.well-known/ai-catalog.json`);
    assert.equal(catalogRes.status, 200);
    const catalog = (await catalogRes.json()) as {
      host: { name: string };
      entries: { displayName: string; type: string }[];
    };
    assert.equal(catalog.host.name, 'DK-MCP');
    assert.equal(catalog.entries[0]?.displayName, 'DK-MCP');
    assert.equal(catalog.entries[0]?.type, 'application/mcp-server-card+json');

    const statusRes = await fetch(`${base}/status.json`);
    assert.equal(statusRes.status, 200);
    const statusJson = (await statusRes.json()) as {
      status: string;
      summary: { total: number };
      tiers: { official: { total: number }; commercial: { total: number } };
    };
    assert.equal(statusJson.status, 'pending');
    assert.equal(statusJson.summary.total, 34);
    assert.equal(statusJson.tiers.official.total, 24);
    assert.equal(statusJson.tiers.commercial.total, 10);

    assert.match(htmlText, /Open-Meteo\.com \(CC BY 4\.0\)/);
    assert.match(daText, /Open-Meteo\.com \(CC BY 4\.0\)/);
    assert.doesNotMatch(htmlText, /fonts\.googleapis\.com|fonts\.gstatic\.com/);

    for (const fontPath of [
      '/fonts/schibsted-grotesk-latin.woff2',
      '/fonts/schibsted-grotesk-latin-ext.woff2',
      '/fonts/jetbrains-mono-latin.woff2',
      '/fonts/jetbrains-mono-latin-ext.woff2',
    ]) {
      const fRes = await fetch(`${base}${fontPath}`);
      assert.equal(fRes.status, 200, fontPath);
      assert.equal(fRes.headers.get('content-type'), 'font/woff2');
      assert.match(fRes.headers.get('cache-control') ?? '', /immutable/);
      const fBuf = Buffer.from(await fRes.arrayBuffer());
      assert.equal(fBuf.subarray(0, 4).toString('ascii'), 'wOF2', `invalid WOFF2 header for ${fontPath}`);
    }

    const installRes = await fetch(`${base}/install.sh`);
    assert.equal(installRes.status, 200);
    const installScript = await installRes.text();
    assert.match(installScript, /thrugz\/dk-mcp\.git/);
    assert.match(installScript, /ln -sf "\$BIN_TARGET"/);

    const initRes = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 0,
        method: 'initialize',
        params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1.0' } },
      }),
    });
    assert.equal(initRes.status, 200);
    const initBody = await initRes.text();
    assert.match(initBody, /"name":"dk-mcp"/);
    assert.match(initBody, /"title":"DK-MCP"/);
    assert.match(initBody, /"websiteUrl":"https:\/\/dkmcp\.dk"/);
    assert.match(initBody, /"src":"https:\/\/dkmcp\.dk\/favicon\.svg"/);

    const listRes = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    assert.equal(listRes.status, 200);
    const body = await listRes.text();
    for (const expected of discovery.tools) {
      assert.match(body, new RegExp(expected), `missing public tool ${expected}`);
    }
    assert.match(body, /bolig_rentals/);
    assert.doesNotMatch(body, /bolig_rental_details/);
    assert.match(body, /bolig_mortgage_rates/);
    assert.match(body, /svoemmehal_search/);
    assert.match(body, /svoemmehal_info/);
    assert.match(body, /priser_search/);
    assert.match(body, /priser_offers/);
    assert.match(body, /priser_product/);
    assert.doesNotMatch(body, /bank_|aula_|holdsport_|nemlig_|dba_my_ads|dba_messages|dba_publish_ad|dba_login/);

    const promptsRes = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 11, method: 'prompts/list', params: {} }),
    });
    assert.equal(promptsRes.status, 200);
    const promptsBody = await promptsRes.text();
    for (const expected of discovery.prompts) {
      assert.match(promptsBody, new RegExp(`"${expected}"`), `missing public prompt ${expected}`);
    }
    assert.doesNotMatch(promptsBody, /family_dinner_shop|budget_audit|kids_week_prep|declutter_and_sell|crosslist_and_sync|nordic_vintage_hunt|community_and_group_digest/);

    // Verify background hydration header is NOT counted, while /install.sh IS counted
    const bgRes = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-dk-mcp-bg': '1' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'elpriser_today', arguments: {} } }),
    });
    await bgRes.text();

    const statsRes = await fetch(`${base}/stats`);
    assert.equal(statsRes.status, 200);
    assert.equal(statsRes.headers.get('cache-control'), 'no-store');
    const statsJson = (await statsRes.json()) as {
      counters: { totalToolCalls: number; installScriptFetches: number };
    };
    assert.equal(statsJson.counters.installScriptFetches, 1);
    assert.equal(statsJson.counters.totalToolCalls, 0);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('health probes cover all 34 public modules with valid registered tools and StatusMonitor caches snapshots', async () => {
  const publicTools = new Set(await listPublicToolNames());
  assert.equal(publicTools.size, 66);
  const publicPrompts = await listPublicPromptNames();
  assert.equal(publicPrompts.length, 30);
  assert.equal(PUBLIC_PROBES.length, 34);
  assert.equal(PUBLIC_PROBES.filter((p) => p.tier === 'official').length, 24);
  assert.equal(PUBLIC_PROBES.filter((p) => p.tier === 'commercial').length, 10);
  assert.deepEqual(Object.keys(PUBLIC_TOOL_TO_MODULE).sort(), Array.from(publicTools).sort());
  const seenModules = new Set<string>();
  for (const p of PUBLIC_PROBES) {
    assert.ok(!seenModules.has(p.module), `duplicate probe module ${p.module}`);
    seenModules.add(p.module);
    assert.ok(publicTools.has(p.tool), `probe tool ${p.tool} is not registered on createPublicServer()`);
  }

  let calls = 0;
  const monitor = new StatusMonitor({
    intervalMs: 60_000,
    runProbe: async () => {
      calls++;
      return {
        status: 'ok',
        version: '0.2.0',
        checkedAt: '2026-12-12T01:00:00.000Z',
        durationMs: 120,
        summary: { total: 34, ok: 34, failed: 0 },
        tiers: {
          official: { total: 24, ok: 24, failed: 0 },
          commercial: { total: 10, ok: 10, failed: 0 },
        },
        modules: {
          elpriser: { module: 'elpriser', label: 'Elpriser', tier: 'official', tool: 'elpriser_today', ok: true, latencyMs: 42 },
        },
      };
    },
  });
  assert.equal(monitor.getSnapshot().status, 'pending');
  assert.equal(monitor.getSnapshot().tiers.official.total, 24);
  assert.equal(monitor.getSnapshot().tiers.commercial.total, 10);
  await Promise.all([monitor.refreshNow(), monitor.refreshNow()]);
  assert.equal(calls, 1, 'concurrent refreshNow calls should be deduplicated');
  const snap = monitor.getSnapshot();
  assert.equal(snap.status, 'ok');
  assert.equal(snap.summary.ok, 34);
  assert.equal(snap.tiers.official.ok, 24);
  assert.equal(snap.tiers.commercial.ok, 10);
  assert.equal(snap.modules.elpriser?.tier, 'official');
  assert.equal(snap.modules.elpriser?.latencyMs, 42);
});

test('PublicStatsStore only counts allowlisted public tool integers and persists safely', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dk-mcp-stats-'));
  const file = join(dir, 'stats.json');
  try {
    const store = new PublicStatsStore({ statsFile: file, flushDelayMs: 0 });
    store.recordFromJsonRpcBody({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'elpriser_cheapest', arguments: { secretQuery: 'must-never-be-stored' } },
    });
    store.recordFromJsonRpcBody([
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'svoemmehal_search', arguments: { city: 'København' } } },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'bank_balances', arguments: {} } },
      { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'elpriser_today', arguments: {} } },
      { jsonrpc: '2.0', id: 5, method: 'tools/list', params: {} },
    ]);
    store.recordInstallFetch();

    const snap = store.snapshot();
    assert.equal(snap.persisted, true);
    assert.equal(snap.counters.totalToolCalls, 3);
    assert.equal(snap.counters.installScriptFetches, 1);
    assert.equal(snap.counters.byTool.bank_balances, undefined);
    assert.equal(snap.counters.byModule.elpriser, 2);
    assert.equal(snap.counters.byModule.svoemmehal, 1);
    assert.deepEqual(snap.counters.topModules[0], { module: 'elpriser', calls: 2, sharePct: 67 });

    const diskText = readFileSync(file, 'utf8');
    assert.doesNotMatch(diskText, /must-never-be-stored|København|bank_balances/);

    const reloaded = new PublicStatsStore({ statsFile: file, flushDelayMs: 0 });
    assert.equal(reloaded.snapshot().counters.totalToolCalls, 3);
    assert.equal(reloaded.snapshot().counters.installScriptFetches, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('DenmarkPulseService aggregates live Danish facts with caching and graceful fallback', async () => {
  let calls = 0;
  const mockFetch = (async (url: string) => {
    calls += 1;
    if (url.includes('DayAheadPrices') && url.includes('DK2')) {
      return new Response(
        JSON.stringify({ records: [{ TimeDK: '2026-12-12T10:00:00', TimeUTC: '2026-12-12T09:00:00', DayAheadPriceDKK: 780 }] }),
        { status: 200 },
      );
    }
    if (url.includes('CO2EmisProg')) {
      return new Response(JSON.stringify({ records: [{ CO2Emission: 84.4 }] }), { status: 200 });
    }
    if (url.includes('marine-api.open-meteo.com')) {
      return new Response(JSON.stringify({ current: { sea_surface_temperature: 5.36 } }), { status: 200 });
    }
    if (url.includes('date.nager.at')) {
      return new Response(
        JSON.stringify([{ date: '2026-12-25', localName: 'Juledag', name: 'Christmas Day' }]),
        { status: 200 },
      );
    }
    if (url.includes('frankfurter.dev')) {
      return new Response(JSON.stringify({ date: '2026-12-11', rates: { DKK: 7.4582 } }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  }) as unknown as typeof fetch;

  const pulse = new DenmarkPulseService({ fetchImpl: mockFetch, ttlMs: 60_000 });
  const now = new Date('2026-12-12T09:15:00Z');
  const first = await pulse.get(now);
  assert.equal(first.elpriser?.dk2, 0.78);
  assert.equal(first.elpriser?.co2Dk2, 84);
  assert.equal(first.seaTemp?.celsius, 5.4);
  assert.equal(first.nextHoliday?.name, 'Juledag');
  assert.equal(first.nextHoliday?.daysUntil, 13);
  assert.equal(first.eurDkk, 7.4582);

  const countAfterFirst = calls;
  const second = await pulse.get(new Date('2026-12-12T09:15:30Z'));
  assert.equal(calls, countAfterFirst, 'pulse result should be served from cache');
  assert.equal(second.eurDkk, 7.4582);
});

test('compareSemver orders versions accurately', () => {
  assert.equal(compareSemver('0.1.0', '0.1.0'), 0);
  assert.ok(compareSemver('0.2.0', '0.1.9') > 0);
  assert.ok(compareSemver('1.0.0', '0.9.9') > 0);
  assert.ok(compareSemver('0.1.0', '0.1.1') < 0);
});

test('landing page renders server-side live carousel snapshot for crawlers and link previews in EN and DA', async () => {
  const mockFetch = (async (url: string) => {
    if (url.includes('DayAheadPrices') && url.includes('DK2')) {
      return new Response(
        JSON.stringify({
          records: [
            { TimeDK: '2026-12-12T10:00:00', TimeUTC: '2026-12-12T09:00:00', DayAheadPriceDKK: 900 },
            { TimeDK: '2026-12-12T11:00:00', TimeUTC: '2026-12-12T10:00:00', DayAheadPriceDKK: 600 },
            { TimeDK: '2026-12-12T12:00:00', TimeUTC: '2026-12-12T11:00:00', DayAheadPriceDKK: 700 },
          ],
        }),
        { status: 200 },
      );
    }
    if (url.includes('CO2EmisProg')) {
      return new Response(JSON.stringify({ records: [{ CO2Emission: 72 }] }), { status: 200 });
    }
    if (url.includes('marine-api.open-meteo.com')) {
      return new Response(JSON.stringify({ current: { sea_surface_temperature: 5.4, wave_height: 0.3 } }), { status: 200 });
    }
    if (url.includes('api.open-meteo.com/v1/forecast')) {
      return new Response(JSON.stringify({ current: { temperature_2m: 4.2, wind_speed_10m: 5.1 } }), { status: 200 });
    }
    if (url.includes('date.nager.at')) {
      return new Response(JSON.stringify([{ date: '2026-12-25', localName: 'Juledag', name: 'Christmas Day' }]), { status: 200 });
    }
    if (url.includes('frankfurter.dev')) {
      return new Response(JSON.stringify({ date: '2026-12-12', rates: { DKK: 7.458 } }), { status: 200 });
    }
    if (url.includes('get-bond-products-and-prices') && url.includes('FIXED_RATE_COUPON_BOND')) {
      return new Response(
        JSON.stringify({
          bondProductsAndPrices: [
            {
              isinCode: 'DK0009552994',
              interestRateInformation: { interestRate: { percentage: 4 } },
              characteristics: { loanTenorPeriod: 'P30Y', loanTypeDisplayName: '4% 2059 med afdrag' },
              disbursementPriceInformation: { offerPrice: { value: 96.48 }, spotPrice: { value: 96.19 }, yieldToMaturity: { percentage: 4.39 } },
            },
          ],
        }),
        { status: 200 },
      );
    }
    if (url.includes('get-bond-products-and-prices') && url.includes('FLOATING_RATE_COUPON_BOND')) {
      return new Response(
        JSON.stringify({
          bondProductsAndPrices: [
            {
              isinCode: 'DK0009555823',
              interestRateInformation: { interestRate: { percentage: 2.51 } },
              characteristics: { loanTenorPeriod: 'P30Y', loanTypeDisplayName: 'F-kort' },
              disbursementPriceInformation: { offerPrice: { value: 99.9 } },
            },
          ],
        }),
        { status: 200 },
      );
    }
    if (url.includes('get-loan-products-and-prices')) {
      return new Response(JSON.stringify({ loanProductsAndPrices: [] }), { status: 200 });
    }
    if (url.includes('api.etilbudsavis.dk/v2/offers/search')) {
      return new Response(
        JSON.stringify([
          { id: '1', heading: 'Merrild kaffe', pricing: { price: 35 }, dealer: { name: 'SuperBrugsen' } },
          { id: '2', heading: 'Lavazza Oro', pricing: { price: 44 }, dealer: { name: 'REMA 1000' } },
        ]),
        { status: 200 },
      );
    }
    if (url.includes('dba.dk')) {
      return new Response(
        JSON.stringify({
          metadata: { result_size: { match_count: 98 }, paging: { current: 1, last: 2 } },
          docs: [
            { id: '1', heading: 'Christianiacykel', price: { amount: 4000 } },
            { id: '2', heading: 'Christianiacykel med el', price: { amount: 4300 } },
            { id: '3', heading: 'Christianiacykel til salg', price: { amount: 5000 } },
          ],
        }),
        { status: 200 },
      );
    }
    return new Response('{}', { status: 404 });
  }) as unknown as typeof fetch;

  const pulse = new DenmarkPulseService({ fetchImpl: mockFetch, ttlMs: 60_000 });
  const server = createPublicHttpApp({ rateLimitPerMin: 30, statsFile: null, pulse });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  try {
    const enRes = await fetch(`http://127.0.0.1:${port}/`, { headers: { accept: 'text/html' } });
    assert.equal(enRes.status, 200);
    const enHtml = await enRes.text();
    assert.match(enHtml, /class="horizon-carousel"/);
    assert.match(enHtml, /id="hzDealsVal">35 kr\.</);
    assert.match(enHtml, /id="hzMortgageVal">4,00%</);
    assert.match(enHtml, /id="hzPowerVal">0,65 kr\/kWh</);
    assert.match(enHtml, /id="hzDbaVal">4\.300 kr\.</);
    assert.match(enHtml, /id="hzLoveVal">§ 59</);
    assert.match(enHtml, /Cheapest 2-hour window in DK2/);
    assert.match(enHtml, /property="og:description" content="Power DK2: 0,65 kr\/kWh[^"]*30y Mortgage: 4,00%[^"]*Coffee deal: 35 kr\. \(SuperBrugsen\)/);
    assert.doesNotMatch(enHtml, /id="demoOut"[^>]*>Fetching…/);
    const enScript = enHtml.match(/<script>([\s\S]*?)<\/script>/)?.[1];
    assert.ok(enScript);
    new Function(enScript);

    const daRes = await fetch(`http://127.0.0.1:${port}/`, {
      headers: { accept: 'text/html', 'accept-language': 'da-DK,da;q=0.9' },
    });
    const daHtml = await daRes.text();
    assert.match(daHtml, /id="hzMortgageSub">Kurs 96,48 · F-kort 2,51%</);
    assert.match(daHtml, /id="hzDealsSub">SuperBrugsen · kaffe</);
    assert.match(daHtml, /id="hzDbaSub">Christianiacykel · 3 stk\.</);
    assert.match(daHtml, /Billigste 2-timers vindue i DK2/);
    assert.match(daHtml, /property="og:description" content="Strøm DK2: 0,65 kr\/kWh[^"]*Realkredit 30 år: 4,00%/);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('TilbudClient caches weekly offer and catalog queries politely', async () => {
  let fetches = 0;
  const mockFetch = (async () => {
    fetches++;
    return new Response(
      JSON.stringify([{ id: '1', heading: 'Merrild kaffe', pricing: { price: 35 }, dealer: { name: 'SuperBrugsen' } }]),
      { status: 200 },
    );
  }) as unknown as typeof fetch;

  const client = new TilbudClient(mockFetch, 60_000);
  const first = await client.searchOffers({ query: 'kaffe', city: 'København', limit: 6 });
  const second = await client.searchOffers({ query: 'kaffe', city: 'København', limit: 6 });
  assert.equal(fetches, 1, 'identical tilbud_search query should hit cache');
  assert.equal(first.offers.length, 1);
  assert.equal(second.offers[0]?.dealer?.name, 'SuperBrugsen');
});

test('DstClient expands Danish/English synonyms and resolves (-N) relative periods before querying StatBank', async () => {
  let postedBody: { table?: string; variables?: { code: string; values: string[] }[] } | undefined;
  const mockFetch = (async (url: string, init?: RequestInit) => {
    if (url.includes('/v1/tables')) {
      return new Response(
        JSON.stringify([
          { id: 'EJ5', text: 'Prisindeks for ejendomssalg', latestPeriod: '2026K2', variables: ['EJENDOMSKATE', 'TAL', 'Tid'] },
          { id: 'PRIS111', text: 'Forbrugerprisindeks', latestPeriod: '2026M11', variables: ['VAREGR', 'ENHED', 'Tid'] },
          { id: 'FOLK1A', text: 'Folketal den 1. i kvartalet', latestPeriod: '2026K4', variables: ['OMRÅDE', 'Tid'] },
        ]),
        { status: 200 },
      );
    }
    if (url.includes('/v1/tableinfo/EJ5')) {
      return new Response(
        JSON.stringify({
          id: 'EJ5',
          text: 'Prisindeks for ejendomssalg',
          variables: [
            { id: 'EJENDOMSKATE', text: 'Ejendomskategori', values: [{ id: '0111', text: 'Enfamiliehuse' }] },
            {
              id: 'Tid',
              text: 'Tid',
              values: [
                { id: '2025K1', text: '2025K1' },
                { id: '2025K2', text: '2025K2' },
                { id: '2025K3', text: '2025K3' },
                { id: '2025K4', text: '2025K4' },
                { id: '2026K1', text: '2026K1' },
                { id: '2026K2', text: '2026K2' },
              ],
            },
          ],
        }),
        { status: 200 },
      );
    }
    if (url.includes('/v1/data')) {
      postedBody = JSON.parse(String(init?.body ?? '{}'));
      return new Response('EJENDOMSKATE;TID;INDHOLD\nEnfamiliehuse;2026K2;142,1\n', { status: 200 });
    }
    return new Response('{}', { status: 404 });
  }) as unknown as typeof fetch;

  const dst = new DstClient(mockFetch);
  const boligHits = await dst.searchTables('boligpriser');
  assert.equal(boligHits[0]?.id, 'EJ5');
  const enHits = await dst.searchTables('house prices');
  assert.equal(enHits[0]?.id, 'EJ5');
  const inflHits = await dst.searchTables('inflation');
  assert.equal(inflHits[0]?.id, 'PRIS111');

  const res = await dst.queryData('EJ5', [
    { code: 'EJENDOMSKATE', values: ['0111'] },
    { code: 'tid', values: ['(-4)'] },
  ]);
  assert.equal(res.rows.length, 1);
  assert.deepEqual(postedBody?.variables?.[1], {
    code: 'Tid',
    values: ['2025K3', '2025K4', '2026K1', '2026K2'],
  });
});

test('LoveClient joins multi-word queries with AND and falls back cleanly on zero hits', async () => {
  assert.equal(buildRetsinfoQuery('asbest bygninger'), 'asbest AND bygninger');
  assert.equal(buildRetsinfoQuery('lejeloven'), 'lejeloven');
  assert.equal(buildRetsinfoQuery('asbest OR bly'), 'asbest OR bly');

  const seenUrls: string[] = [];
  const mockFetch = (async (url: string) => {
    seenUrls.push(url);
    const t = new URL(url).searchParams.get('t');
    if (t === 'meget AND sjældent') {
      return new Response(JSON.stringify({ resultCount: 0, documents: [] }), { status: 200 });
    }
    return new Response(
      JSON.stringify({
        resultCount: 1,
        documents: [{ id: 1, shortName: 'BEK nr 1', title: 'Test', retsinfoLink: '/eli/lta/2026/1', isHistoryFlag: false }],
      }),
      { status: 200 },
    );
  }) as unknown as typeof fetch;

  const love = new LoveClient(mockFetch);
  const hit = await love.search('meget sjældent', false, 5);
  assert.equal(hit.documents.length, 1);
  assert.equal(seenUrls.length, 2);
  assert.equal(new URL(seenUrls[0]!).searchParams.get('t'), 'meget AND sjældent');
  assert.equal(new URL(seenUrls[1]!).searchParams.get('t'), 'meget sjældent');
});

test('BoligClient parses postcode rental medians and fetches live mortgage rates with monthly payment estimator', async () => {
  const rentalHtml = `<html><head>
    <script type="application/ld+json">{"@type":"Place","name":"Østerbro","subjectOf":{"@type":"Dataset","dateModified":"2026-12-12","variableMeasured":[
      {"name":"Available listings","value":156},
      {"name":"Median rent, apartment","value":17950},
      {"name":"Median size, apartment","value":85},
      {"name":"Median monthly rent per square meter","value":219},
      {"name":"Change in rent per square meter, past year","value":-0.5},
      {"name":"Median days from listing to rented","value":11},
      {"name":"Demand index, contacts per listing (country = 100)","value":307}
    ]}}</script>
    <script type="application/ld+json">{"@type":"CollectionPage","description":"156 ledige på Østerbro","mainEntity":{"numberOfItems":156,"itemListElement":[{"name":"3-vær. Østerbro","url":"https://www.lejebolig.dk/lejebolig/1/test"}]}}</script>
  </head></html>`;

  let mortgageCalls = 0;
  const mockFetch = (async (url: string) => {
    if (url.includes('lejebolig.dk/lejeboliger/2100')) {
      return new Response(rentalHtml, { status: 200 });
    }
    if (url.includes('get-bond-products-and-prices') && url.includes('FIXED_RATE_COUPON_BOND')) {
      mortgageCalls++;
      return new Response(
        JSON.stringify({
          bondProductsAndPrices: [
            {
              isinCode: 'DK0009552994',
              interestRateInformation: { interestRate: { percentage: 4 } },
              characteristics: { loanTenorPeriod: 'P30Y', loanTypeDisplayName: '4% 2059 med afdrag', maturityDate: '2059-10-01' },
              disbursementPriceInformation: {
                offerPrice: { value: 96.48 },
                spotPrice: { value: 96.19 },
                yieldToMaturity: { percentage: 4.39 },
              },
            },
          ],
        }),
        { status: 200 },
      );
    }
    if (url.includes('get-bond-products-and-prices') && url.includes('FLOATING_RATE_COUPON_BOND')) {
      mortgageCalls++;
      return new Response(
        JSON.stringify({
          bondProductsAndPrices: [
            {
              isinCode: 'DK0009555823',
              interestRateInformation: { interestRate: { percentage: 2.51 } },
              characteristics: { loanTenorPeriod: 'P30Y', loanTypeDisplayName: 'Aktuel rente 2,51%, refinansiering 01-01-2030' },
              disbursementPriceInformation: { offerPrice: { value: 99.9 }, yieldToMaturity: { percentage: 2.63 } },
            },
          ],
        }),
        { status: 200 },
      );
    }
    if (url.includes('get-loan-products-and-prices')) {
      mortgageCalls++;
      return new Response(
        JSON.stringify({
          loanProductsAndPrices: [
            { loanTenorPeriod: 'P30Y', loanTypeDisplayName: 'F3 med afdrag', cashInterestRate: { percentage: 3.2 } },
            { loanTenorPeriod: 'P30Y', loanTypeDisplayName: 'F5 med afdrag', cashInterestRate: { percentage: 3.32 } },
          ],
        }),
        { status: 200 },
      );
    }
    return new Response('{}', { status: 404 });
  }) as unknown as typeof fetch;

  const parsedStats = parseRentalMarketStats([
    { '@type': 'Place', name: 'Østerbro', subjectOf: { variableMeasured: [{ name: 'Median monthly rent per square meter', value: 219 }] } },
  ]);
  assert.equal(parsedStats?.medianRentPerSqmDkk, 219);

  const bolig = new BoligClient(mockFetch);
  const rentals = await bolig.searchRentals({ zipCode: '2100', limit: 5 });
  assert.equal(rentals.city, 'Østerbro');
  assert.equal(rentals.zipCode, '2100');
  assert.equal(rentals.marketStats?.medianRentApartmentDkk, 17950);
  assert.equal(rentals.marketStats?.medianRentPerSqmDkk, 219);
  assert.equal(rentals.marketStats?.demandIndex, 307);

  const rates1 = await bolig.getMortgageRates();
  assert.equal(rates1.fixed[0]?.couponPct, 4);
  assert.equal(rates1.fixed[0]?.offerPrice, 96.48);
  assert.equal(rates1.floating[0]?.couponPct, 2.51);
  assert.equal(rates1.adjustable.length, 2);
  const callsAfterFirst = mortgageCalls;
  await bolig.getMortgageRates();
  assert.equal(mortgageCalls, callsAfterFirst, 'mortgage rates should be served from 15-min cache');

  const est = estimateMortgageMonthly({
    label: 'Fast 4%',
    loanAmountDkk: 3_200_000,
    nominalRatePct: 4,
    offerPrice: 96.48,
    tenorYears: 30,
    monthlyExpenseDkk: 3500,
  });
  assert.ok(est.principalDkk > 3_300_000, 'kurs < 100 increases bond principal');
  assert.ok(est.grossMonthlyDkk > est.netMonthlyDkk, 'tax deduction reduces net monthly payment');
  assert.equal(est.totalWithExpenseNetDkk, est.netMonthlyDkk + 3500);
});

test('all 38 portable SKILL.md files exist with valid YAML frontmatter', () => {
  const slugs = [
    'boligtjek',
    'biltjek',
    'virksomhedstjek',
    'lejertjek',
    'indkoebstjek',
    'elplan',
    'weekend-dk',
    'brugtfund',
    'morgenbrief',
    'lovtjek',
    'sheltertur',
    'restauranttjek',
    'sejltur',
    'udbudstjek',
    'hverdagstjek',
    'koebstjek',
    'auktionsjagt',
    'energitjek',
    'flyttetjek',
    'kredittjek',
    'politikbrief',
    'koeretur',
    'naturjagt',
    'udsalgstjek',
    'mobiltjek',
    'elbilstjek',
    'sommerhustjek',
    'lokaltjek',
    'vinterbadning',
    'nordisk-fund',
    'gruppebrief',
    'madplan-indkoeb',
    'oekonomitjek',
    'boerneuge',
    'ryd-op-saelg',
    'saelg-paa-tvaers',
    'dk-ugeplan',
    'dk-tjek',
  ];
  for (const slug of slugs) {
    const skillPath = join(process.cwd(), 'skills', slug, 'SKILL.md');
    assert.ok(existsSync(skillPath), `missing skill file ${skillPath}`);
    const content = readFileSync(skillPath, 'utf8');
    assert.match(content, /^---\n[\s\S]*?\bname:\s*\S+[\s\S]*?\bdescription:\s*.+[\s\S]*?\n---/, `invalid frontmatter in ${slug}`);
    assert.doesNotMatch(content, /\brealkredit_rates\b|\brealkredit_monthly_cost\b|\bnemlig_add_to_basket\b/, `stale tool name in ${slug}`);
  }
});

test('web agent discovery endpoints, Markdown negotiation, Agent Skills SHA-256 digests, and server.json stay spec-valid', async () => {
  assert.equal(prefersMarkdown('text/markdown'), true);
  assert.equal(prefersMarkdown('text/markdown, text/html;q=0.9'), true);
  assert.equal(prefersMarkdown('text/markdown, text/html'), true);
  assert.equal(prefersMarkdown('text/html, application/xhtml+xml, */*;q=0.8'), false);
  assert.equal(prefersMarkdown('application/json'), false);
  assert.equal(prefersJson('application/json'), true);
  assert.equal(prefersJson('application/json, text/html;q=0.5'), true);
  assert.equal(prefersJson('text/html, application/xhtml+xml, */*;q=0.8'), false);
  assert.equal(prefersJson('*/*'), false);
  assert.equal(prefersJson(undefined), false);

  const server = createPublicHttpApp({ rateLimitPerMin: 60, statsFile: null, pulse: false });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;
  try {
    // robots.txt & sitemap.xml
    const robotsRes = await fetch(`${base}/robots.txt`);
    assert.equal(robotsRes.status, 200);
    assert.match(robotsRes.headers.get('content-signal') ?? '', /ai-input=yes/);
    const robots = await robotsRes.text();
    assert.match(robots, /User-agent: \*/);
    assert.match(robots, /Allow: \//);
    assert.match(robots, /Content-Signal: search=yes, ai-input=yes, ai-train=yes/);
    assert.match(robots, /Sitemap: https:\/\/dkmcp\.dk\/sitemap\.xml/);

    const sitemapRes = await fetch(`${base}/sitemap.xml`);
    assert.equal(sitemapRes.status, 200);
    assert.match(sitemapRes.headers.get('content-type') ?? '', /application\/xml/);
    const sitemap = await sitemapRes.text();
    assert.match(sitemap, /xmlns:xhtml="http:\/\/www\.w3\.org\/1999\/xhtml"/);
    assert.match(sitemap, /<xhtml:link rel="alternate" hreflang="da" href="https:\/\/dkmcp\.dk\/\?lang=da" \/>/);
    assert.match(sitemap, /<loc>https:\/\/dkmcp\.dk\/<\/loc>/);
    assert.match(sitemap, /<loc>https:\/\/dkmcp\.dk\/llms\.txt<\/loc>/);
    assert.match(sitemap, /<loc>https:\/\/dkmcp\.dk\/\.well-known\/agent-skills\/dk-tjek\/SKILL\.md<\/loc>/);
    assert.match(sitemap, /<loc>https:\/\/dkmcp\.dk\/\.well-known\/agent-skills\/sheltertur\/SKILL\.md<\/loc>/);
    assert.match(sitemap, /<loc>https:\/\/dkmcp\.dk\/\.well-known\/agent-skills\/koebstjek\/SKILL\.md<\/loc>/);

    // AI Catalog & ARD alias
    for (const path of ['/.well-known/ai-catalog.json', '/.well-known/ard.json']) {
      const catRes = await fetch(`${base}${path}`);
      assert.equal(catRes.status, 200);
      const cat = (await catRes.json()) as { host: { name: string }; entries: { type: string; url: string }[] };
      assert.equal(cat.host.name, 'DK-MCP');
      assert.ok(cat.entries.some((e) => e.url === 'https://dkmcp.dk/mcp/server-card'));
      assert.ok(cat.entries.some((e) => e.url === 'https://dkmcp.dk/.well-known/agent-skills/index.json'));
      assert.ok(cat.entries.some((e) => e.url === 'https://dkmcp.dk/.well-known/api-catalog'));
    }

    // RFC 9727 API Catalog
    const apiCatRes = await fetch(`${base}/.well-known/api-catalog`);
    assert.equal(apiCatRes.status, 200);
    assert.match(apiCatRes.headers.get('content-type') ?? '', /application\/linkset\+json/);
    const apiCat = (await apiCatRes.json()) as { linkset: { anchor: string }[] };
    assert.ok(apiCat.linkset.some((l) => l.anchor === 'https://dkmcp.dk/mcp'));

    // Agent Skills Discovery Index + byte-exact SHA-256 verification + traversal block
    const skillsIdxRes = await fetch(`${base}/.well-known/agent-skills/index.json`);
    assert.equal(skillsIdxRes.status, 200);
    const skillsIdx = (await skillsIdxRes.json()) as {
      skills: { name: string; type: string; url: string; digest: string; description: string }[];
    };
    assert.equal(skillsIdx.skills.length, 38, 'should publish all 38 bundled skills');
    for (const s of skillsIdx.skills) {
      assert.equal(s.type, 'skill-md');
      assert.match(s.url, /^https:\/\/dkmcp\.dk\/\.well-known\/agent-skills\/[a-z0-9-]+\/SKILL\.md$/);
      const skillPath = new URL(s.url).pathname;
      const skillRes = await fetch(`${base}${skillPath}`);
      assert.equal(skillRes.status, 200);
      const bytes = Buffer.from(await skillRes.arrayBuffer());
      const actualDigest = `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
      assert.equal(actualDigest, s.digest, `SHA-256 digest mismatch for ${s.name}`);
      const aliasSkillRes = await fetch(`${base}/skills/${s.name}/SKILL.md`);
      assert.equal(aliasSkillRes.status, 200);
      assert.deepEqual(Buffer.from(await aliasSkillRes.arrayBuffer()), bytes);
    }
    const badSkillRes = await fetch(`${base}/.well-known/agent-skills/../package.json/SKILL.md`);
    assert.equal(badSkillRes.status, 404);

    // llms.txt, llms-full.txt, /index.md, and Accept: text/markdown content negotiation
    const llmsRes = await fetch(`${base}/llms.txt`);
    assert.equal(llmsRes.status, 200);
    assert.match(llmsRes.headers.get('content-type') ?? '', /text\/markdown/);
    assert.ok(Number(llmsRes.headers.get('x-markdown-tokens')) > 100);
    const llmsText = await llmsRes.text();
    assert.match(llmsText, /https:\/\/dkmcp\.dk\/mcp/);
    assert.match(llmsText, /agent-skills\/index\.json/);

    const llmsFullRes = await fetch(`${base}/llms-full.txt`);
    assert.equal(llmsFullRes.status, 200);
    const llmsFullText = await llmsFullRes.text();
    assert.match(llmsFullText, /All Public Tools \(66 tools/);
    assert.match(llmsFullText, /`elpriser_today`/);
    assert.match(llmsFullText, /`bolig_mortgage_rates`/);
    assert.match(llmsFullText, /`priser_search`/);
    assert.match(llmsFullText, /`udinaturen_nearby`/);
    assert.match(llmsFullText, /`smiley_search`/);
    assert.match(llmsFullText, /`affald_sort`/);

    const mdRootRes = await fetch(`${base}/`, { headers: { accept: 'text/markdown, text/html;q=0.9' } });
    assert.equal(mdRootRes.status, 200);
    assert.match(mdRootRes.headers.get('content-type') ?? '', /text\/markdown/);
    assert.equal(mdRootRes.headers.get('vary'), 'Accept, Accept-Language');
    assert.match(mdRootRes.headers.get('link') ?? '', /rel="api-catalog"/);
    assert.ok(Number(mdRootRes.headers.get('x-markdown-tokens')) > 100);
    assert.match(await mdRootRes.text(), /^---\ntitle: DK-MCP/);

    const indexMdRes = await fetch(`${base}/index.md`);
    assert.equal(indexMdRes.status, 200);
    assert.match(indexMdRes.headers.get('content-type') ?? '', /text\/markdown/);

    // HEAD requests work cleanly and HEAD /install.sh does not inflate install counters
    const headRoot = await fetch(`${base}/`, { method: 'HEAD', headers: { accept: 'text/markdown' } });
    assert.equal(headRoot.status, 200);
    assert.equal(await headRoot.text(), '');
    const headCard = await fetch(`${base}/mcp/server-card`, { method: 'HEAD' });
    assert.equal(headCard.status, 200);
    const headInstall = await fetch(`${base}/install.sh`, { method: 'HEAD' });
    assert.equal(headInstall.status, 200);
    const statsAfterHead = (await (await fetch(`${base}/stats`)).json()) as {
      counters: { installScriptFetches: number };
    };
    assert.equal(statsAfterHead.counters.installScriptFetches, 0);

    // Root server.json & package.json stay aligned for Official MCP Registry publishing
    const serverJson = JSON.parse(readFileSync(join(process.cwd(), 'server.json'), 'utf8')) as {
      name: string;
      title: string;
      description: string;
      version: string;
      websiteUrl: string;
      remotes: { type: string; url: string }[];
    };
    const pkgJson = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as {
      version: string;
      mcpName: string;
      homepage: string;
    };
    assert.equal(serverJson.name, pkgJson.mcpName);
    assert.equal(serverJson.title, 'DK-MCP');
    assert.equal(serverJson.version, pkgJson.version);
    assert.equal(serverJson.websiteUrl, 'https://dkmcp.dk');
    assert.equal(pkgJson.homepage, 'https://dkmcp.dk');
    assert.equal(serverJson.remotes[0]?.url, 'https://dkmcp.dk/mcp');
    assert.ok(serverJson.description.length <= 100, `server.json description must be <= 100 chars (got ${serverJson.description.length})`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('public HTTP server enforces security headers, SHA-256 CSP, HEAD, proxy-safe rate limits, batch/content-type guards, and shared client caching', async () => {
  // Proxy-safe client IP extraction ignores spoofed leftmost X-Forwarded-For entries
  const fakeReq = (remoteAddress: string, xff?: string) =>
    ({
      socket: { remoteAddress },
      headers: xff ? { 'x-forwarded-for': xff } : {},
    }) as unknown as import('node:http').IncomingMessage;
  assert.equal(extractClientIp(fakeReq('172.18.0.2', '9.9.9.9, 203.0.113.42')), '203.0.113.42');
  assert.equal(extractClientIp(fakeReq('198.51.100.7', '9.9.9.9, 203.0.113.42')), '198.51.100.7');
  assert.equal(extractClientIp(fakeReq('127.0.0.1', '9.9.9.9, 203.0.113.42'), 0), '127.0.0.1');

  // Bounded RateLimiter evicts old keys and charges batch cost
  const rl = new RateLimiter(3, 60_000, 2);
  assert.equal(rl.check('1.1.1.1', 1000, 2).allowed, true);
  assert.equal(rl.check('1.1.1.1', 1001, 2).allowed, false);
  assert.equal(rl.check('2.2.2.2', 1002, 1).allowed, true);
  assert.equal(rl.check('3.3.3.3', 1003, 1).allowed, true); // triggers eviction of 1.1.1.1

  let elpriserFetches = 0;
  const mockElpriser = new ElpriserClient((async () => {
    elpriserFetches++;
    return new Response(
      JSON.stringify({
        records: [{ TimeDK: '2026-12-12T10:00:00', TimeUTC: '2026-12-12T09:00:00', DayAheadPriceDKK: 750 }],
      }),
      { status: 200 },
    );
  }) as unknown as typeof fetch);

  const server = createPublicHttpApp({
    rateLimitPerMin: 2,
    statsFile: null,
    pulse: false,
    elpriser: mockElpriser,
    allowedHosts: ['127.0.0.1', 'localhost'],
    allowedOrigins: ['https://dkmcp.dk'],
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;
  try {
    // HTML landing page has strict SHA-256 CSP, security headers, HSTS over forwarded HTTPS, and zero inline onclick handlers
    const htmlRes = await fetch(`${base}/`, {
      headers: { accept: 'text/html', 'x-forwarded-proto': 'https' },
    });
    assert.equal(htmlRes.status, 200);
    assert.equal(htmlRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(htmlRes.headers.get('x-frame-options'), 'DENY');
    assert.equal(htmlRes.headers.get('cross-origin-opener-policy'), 'same-origin');
    assert.match(htmlRes.headers.get('strict-transport-security') ?? '', /max-age=31536000/);
    const htmlText = await htmlRes.text();
    assert.doesNotMatch(htmlText, /\sonclick="/i, 'landing HTML must not contain inline onclick attributes');
    const scriptBody = htmlText.match(/<script>([\s\S]*?)<\/script>/)?.[1];
    assert.ok(scriptBody, 'expected inline script');
    const expectedHash = sha256CspHash(scriptBody);
    const csp = htmlRes.headers.get('content-security-policy') ?? '';
    assert.ok(csp.includes(`script-src ${expectedHash}`), `CSP script-src hash mismatch: ${csp}`);
    assert.doesNotMatch(csp, /script-src[^;]*unsafe-inline/);
    assert.doesNotMatch(csp, /fonts\.googleapis\.com|fonts\.gstatic\.com/);

    // HEAD requests work for monitoring & link checkers without incrementing install fetches
    const headHealth = await fetch(`${base}/health`, { method: 'HEAD' });
    assert.equal(headHealth.status, 200);
    assert.equal(await headHealth.text(), '');
    const headInstall = await fetch(`${base}/install.sh`, { method: 'HEAD' });
    assert.equal(headInstall.status, 200);
    const statsAfterHead = (await (await fetch(`${base}/stats?pulse=0`)).json()) as { counters: { installScriptFetches: number } };
    assert.equal(statsAfterHead.counters.installScriptFetches, 0);

    // Non-JSON Content-Type rejected with 415 (blocks cross-site text/plain simple POSTs)
    const textPost = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'text/plain', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    assert.equal(textPost.status, 415);

    // Disallowed Origin rejected with 403
    const badOrigin = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        origin: 'https://evil.example',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    assert.equal(badOrigin.status, 403);

    // Oversized JSON-RPC batch (>10) rejected with 400
    const giantBatch = Array.from({ length: 11 }, (_, i) => ({
      jsonrpc: '2.0',
      id: i + 1,
      method: 'tools/list',
      params: {},
    }));
    const batchRes = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify(giantBatch),
    });
    assert.equal(batchRes.status, 400);

    // Two valid tool calls reuse the shared ElpriserClient cache, and spoofed leftmost XFF cannot bypass the 2/min rate limit
    const call1 = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'x-forwarded-for': '1.1.1.1, 203.0.113.99',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'elpriser_today', arguments: { area: 'DK2' } } }),
    });
    assert.equal(call1.status, 200);
    assert.equal(call1.headers.get('ratelimit-limit'), '2');
    assert.equal(call1.headers.get('ratelimit-remaining'), '1');
    await call1.text();

    const call2 = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'x-forwarded-for': '2.2.2.2, 203.0.113.99',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'elpriser_today', arguments: { area: 'DK2' } } }),
    });
    assert.equal(call2.status, 200);
    await call2.text();
    assert.equal(elpriserFetches, 1, 'shared ElpriserClient should serve second HTTP request from cache');

    const call3 = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'x-forwarded-for': '3.3.3.3, 203.0.113.99',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/list', params: {} }),
    });
    assert.equal(call3.status, 429, 'spoofed leftmost X-Forwarded-For must not bypass rate limiter');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('local setup UI blocks DNS rebinding, CSRF, OAuth state bypass, and reflected XSS', async () => {
  const server = createLocalSetupApp(0);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;
  try {
    // HTML has strict SHA-256 CSP and zero inline onclick handlers
    const uiRes = await fetch(`${base}/`);
    assert.equal(uiRes.status, 200);
    assert.equal(uiRes.headers.get('x-frame-options'), 'DENY');
    const html = await uiRes.text();
    assert.doesNotMatch(html, /\sonclick="/i);
    const scriptBody = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
    assert.ok(scriptBody);
    const csp = uiRes.headers.get('content-security-policy') ?? '';
    assert.ok(csp.includes(`script-src ${sha256CspHash(scriptBody)}`));

    // Missing CSRF token on POST is rejected with 403
    const noCsrf = await fetch(`${base}/api/setup/desktop`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ services: ['elpriser'], writeEnabled: true }),
    });
    assert.equal(noCsrf.status, 403);

    // Cross-site text/plain simple POST is rejected with 415
    const simplePost = await fetch(`${base}/api/setup/desktop`, {
      method: 'POST',
      headers: { 'content-type': 'text/plain', origin: 'https://evil.example' },
      body: JSON.stringify({ services: ['elpriser'], writeEnabled: true }),
    });
    assert.equal(simplePost.status, 415);

    // Forged OAuth callback state is rejected with 400 (cannot inject unauthorized bank session)
    const forgedState = await fetch(`${base}/callback/enablebanking?code=fake&state=not-issued-here`);
    assert.equal(forgedState.status, 400);
    assert.match(await forgedState.text(), /Invalid or expired bank authorization state/);

    // Reflected XSS payload in OAuth error parameter is HTML-escaped
    const xssRes = await fetch(`${base}/callback/enablebanking?error=${encodeURIComponent('<script>alert(1)</script>')}`);
    assert.equal(xssRes.status, 400);
    const xssHtml = await xssRes.text();
    assert.doesNotMatch(xssHtml, /<script>alert\(1\)<\/script>/);
    assert.match(xssHtml, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);

    // DNS rebinding with non-loopback Host header is rejected with 403
    const rebindRes = await new Promise<{ statusCode: number }>((resolve, reject) => {
      import('node:http').then(({ request }) => {
        const req = request(
          { hostname: '127.0.0.1', port, path: '/api/status', method: 'GET', headers: { Host: `attacker.example:${port}` } },
          (res) => {
            res.resume();
            resolve({ statusCode: res.statusCode ?? 0 });
          },
        );
        req.on('error', reject);
        req.end();
      });
    });
    assert.equal(rebindRes.statusCode, 403);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('upstream clients block SSRF host confusion, path traversal, cross-host redirects, and script breakouts', async () => {
  // safeJsonForScript neutralizes </script> and <!--
  const encoded = safeJsonForScript({ msg: '</script><!-- x' });
  assert.doesNotMatch(encoded, /<\/script>|<!--/);
  assert.deepEqual(JSON.parse(encoded), { msg: '</script><!-- x' });

  const redirectToMetadata = (async () =>
    new Response(null, { status: 302, headers: { location: 'https://169.254.169.254/latest/meta-data' } })) as unknown as typeof fetch;

  const bolig = new BoligClient(redirectToMetadata);
  await assert.rejects(() => bolig.getRentalDetail('https://www.lejebolig.dk@evil.example/lejebolig/1'), /Expected a Lejebolig\.dk/);
  await assert.rejects(() => bolig.getRentalDetail('https://www.lejebolig.dk/lejebolig/../../admin'), /Expected a Lejebolig\.dk/);
  await assert.rejects(() => bolig.getRentalDetail('https://www.lejebolig.dk/lejebolig/1/test'), /Refusing to fetch non-Lejebolig\.dk host/);

  const love = new LoveClient(redirectToMetadata);
  await assert.rejects(() => love.fetchXml('/eli/../../etc/passwd'), /Expected an ELI link/);
  await assert.rejects(() => love.fetchXml('/eli/lta/2026/1'), /Refusing to fetch non-Retsinformation host/);

  const gg = new GulogGratisClient(redirectToMetadata);
  await assert.rejects(() => gg.getListing('https://www.guloggratis.dk/annonce/123'), /Refusing to fetch non-GulogGratis host/);

  const dba = new DbaHttp({ fetchImpl: redirectToMetadata, minGapMs: 0 });
  await assert.rejects(() => dba.getText('https://user:pass@www.dba.dk/recommerce/forsale/item/1'), /Refusing to fetch a non-DBA address/);
  await assert.rejects(() => dba.getText('https://www.dba.dk/recommerce/forsale/item/1'), /Refusing to fetch a non-DBA address/);
});

async function callSingleTool(
  register: (server: McpServer) => void,
  name: string,
  args: Record<string, unknown> = {},
): Promise<string> {
  const server = new McpServer({ name: 'test-dk', version: '0.0.0' });
  register(server);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: 'test-client', version: '0.0.0' });
  await client.connect(clientTransport);
  try {
    const res = await client.callTool({ name, arguments: args });
    const content = (res.content ?? []) as { type: string; text?: string }[];
    return content.map((c) => c.text ?? '').join('\n');
  } finally {
    await client.close();
    await server.close();
  }
}

test('FolketingetClient searches bills and politicians with OData quote escaping', async () => {
  const urls: string[] = [];
  const mockFetch = (async (input: string | URL) => {
    const url = String(input);
    urls.push(url);
    if (url.includes('/Sag?')) {
      return new Response(
        JSON.stringify({ value: [{ id: 1, nummer: 'L 42', titel: 'Forslag til klimalov', opdateringsdato: '2026-10-01' }] }),
        { status: 200 },
      );
    }
    if (url.includes('/Akt%C3%B8r?')) {
      return new Response(JSON.stringify({ value: [{ id: 7, navn: 'Mette Frederiksen' }] }), { status: 200 });
    }
    return new Response('err', { status: 500 });
  }) as unknown as typeof fetch;

  const ft = new FolketingetClient(mockFetch);
  const cases = await ft.searchCases("borger's klima", 5);
  assert.equal(cases.length, 1);
  assert.equal(cases[0]?.nummer, 'L 42');
  assert.match(urls[0]!, /borger''s%20klima/);

  const actors = await ft.searchPoliticians('Mette', 3);
  assert.equal(actors.length, 1);
  assert.equal(actors[0]?.navn, 'Mette Frederiksen');
});

test('GulogGratisClient parses JSON-LD listings, filters price, caches, and blocks non-GG hosts', async () => {
  const searchHtml = `<html><head><script type="application/ld+json">${JSON.stringify({
    '@type': 'ItemList',
    itemListElement: [
      {
        item: {
          name: ' Christiania ladcykel ',
          url: 'https://www.guloggratis.dk/annonce/123',
          itemCondition: 'https://schema.org/UsedCondition',
          offers: { price: '8500', priceCurrency: 'DKK' },
        },
      },
      {
        item: {
          name: 'Billig cykel',
          url: 'https://www.guloggratis.dk/annonce/456',
          itemCondition: 'https://schema.org/NewCondition',
          offers: { price: 1200, priceCurrency: 'DKK' },
        },
      },
    ],
  })}</script></head></html>`;

  const detailHtml = `<html><head><script type="application/ld+json">${JSON.stringify({
    '@type': 'Product',
    name: 'Christiania ladcykel',
    url: 'https://www.guloggratis.dk/annonce/123',
    description: 'Velholdt med elmotor',
    itemCondition: 'https://schema.org/UsedCondition',
    offers: {
      price: 8500,
      priceCurrency: 'DKK',
      availableAtOrFrom: { address: { postalCode: '2100', addressLocality: 'København Ø' } },
    },
  })}</script></head></html>`;

  const parsed = parseGgSearchHtml(searchHtml);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0]?.condition, 'Brugt');
  assert.equal(parsed[1]?.condition, 'Ny');

  const detail = parseGgListingHtml(detailHtml, 'https://www.guloggratis.dk/annonce/123');
  assert.equal(detail.location, '2100 København Ø');
  assert.equal(detail.description, 'Velholdt med elmotor');

  let fetchCalls = 0;
  const mockFetch = (async (input: string | URL) => {
    fetchCalls++;
    const u = String(input);
    if (u.includes('/kategori/q-')) return new Response(searchHtml, { status: 200 });
    return new Response(detailHtml, { status: 200 });
  }) as unknown as typeof fetch;

  const gg = new GulogGratisClient(mockFetch);
  const filtered = await gg.search('ladcykel', { minPrice: 2000, maxPrice: 10000 });
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0]?.price, 8500);
  await gg.search('ladcykel'); // served from cache
  assert.equal(fetchCalls, 1);

  await assert.rejects(() => gg.getListing('https://evil.example.com/annonce/1'), /Refusing to fetch non-GulogGratis host/);
});

test('KalenderClient and dk_holidays compute ISO weeks and cache Danish holidays', async () => {
  assert.deepEqual(isoWeekNumber(new Date(Date.UTC(2026, 0, 1))), { year: 2026, week: 1 });
  assert.deepEqual(isoWeekNumber(new Date(Date.UTC(2026, 11, 24))), { year: 2026, week: 52 });

  let calls = 0;
  const mockFetch = (async () => {
    calls++;
    return new Response(
      JSON.stringify([
        { date: '2026-01-01', localName: 'Nytårsdag', name: "New Year's Day" },
        { date: '2026-12-25', localName: 'Juledag', name: 'Christmas Day' },
      ]),
      { status: 200 },
    );
  }) as unknown as typeof fetch;

  const client = new KalenderClient(mockFetch);
  const text = await callSingleTool((s) => registerKalenderTools(s, client), 'dk_holidays', { year: 2026 });
  assert.match(text, /Danish public holidays 2026/);
  assert.match(text, /Juledag/);
  await client.holidays(2026);
  assert.equal(calls, 1, 'holidays should be cached per year');
});

test('ValutaClient and dk_currency_convert convert currencies and cache ECB rates', async () => {
  let calls = 0;
  const mockFetch = (async () => {
    calls++;
    return new Response(JSON.stringify({ date: '2026-12-11', base: 'EUR', rates: { DKK: 7.458 } }), { status: 200 });
  }) as unknown as typeof fetch;

  const client = new ValutaClient(mockFetch);
  const converted = await callSingleTool((s) => registerValutaTools(s, client), 'dk_currency_convert', {
    amount: 100,
    from: 'eur',
    to: 'dkk',
  });
  assert.match(converted, /745,80 DKK/);
  assert.match(converted, /1 EUR = 7\.4580 DKK/);

  const same = await callSingleTool((s) => registerValutaTools(s, client), 'dk_currency_convert', {
    amount: 50,
    from: 'DKK',
    to: 'DKK',
  });
  assert.equal(same, '50 DKK = 50 DKK');

  await client.rates('EUR', ['DKK']);
  assert.equal(calls, 1, 'rates should be cached for 30 minutes');
});

test('hav module reports sea temperature for known Danish spots and handles inland fallback', async () => {
  const mockVejr = {
    resolvePlace: async () => ({ name: 'Silkeborg', lat: 56.17, lon: 9.55 }),
  } as unknown as VejrClient;

  const coastalFetch = (async () =>
    new Response(
      JSON.stringify({
        current: { time: '2026-12-12T09:00', sea_surface_temperature: 5.4, wave_height: 0.3, wave_period: 3.1 },
      }),
      { status: 200 },
    )) as unknown as typeof fetch;

  const coastal = await callSingleTool((s) => registerHavTools(s, mockVejr, coastalFetch), 'dk_sea_temp', {
    spot: 'Amager Strand',
  });
  assert.match(coastal, /Amager Strandpark/);
  assert.match(coastal, /5\.4°C/);
  assert.match(coastal, /0\.3 m/);

  const inlandFetch = (async () =>
    new Response(JSON.stringify({ current: { sea_surface_temperature: null, wave_height: null } }), {
      status: 200,
    })) as unknown as typeof fetch;
  const inland = await callSingleTool((s) => registerHavTools(s, mockVejr, inlandFetch), 'dk_sea_temp', {
    spot: 'Silkeborg',
  });
  assert.match(inland, /No marine data right at Silkeborg/);
});

test('luft module reports pollen, EAQI rating, and Danish daylight duration', async () => {
  const mockVejr = {
    resolvePlace: async () => ({ name: 'Aarhus', lat: 56.16, lon: 10.2 }),
  } as unknown as VejrClient;

  const mockFetch = (async (input: string | URL) => {
    const u = String(input);
    if (u.includes('air-quality')) {
      return new Response(
        JSON.stringify({
          current: {
            time: '2026-12-12T09:00',
            european_aqi: 18,
            pm2_5: 4.2,
            birch_pollen: 0,
            grass_pollen: 2,
            alder_pollen: 0,
            mugwort_pollen: 0,
          },
        }),
        { status: 200 },
      );
    }
    return new Response(
      JSON.stringify({
        daily: {
          time: ['2026-12-12'],
          sunrise: ['2026-12-12T08:36'],
          sunset: ['2026-12-12T15:43'],
          daylight_duration: [25620],
          uv_index_max: [0.4],
        },
      }),
      { status: 200 },
    );
  }) as unknown as typeof fetch;

  const text = await callSingleTool((s) => registerLuftTools(s, mockVejr, mockFetch), 'dk_pollen_aqi', {
    place: 'Aarhus',
  });
  assert.match(text, /Aarhus/);
  assert.match(text, /18 \(God\)/);
  assert.match(text, /Græs 2/);
  assert.match(text, /Solopgang 08:36 · Solnedgang 15:43 \(7t 7m\)/);
});

test('aula module registers read-only tools by default and gates write tools behind AULA_ENABLE_WRITE', async () => {
  async function listToolNames(env: NodeJS.ProcessEnv): Promise<string[]> {
    const server = createServer({ services: new Set(['aula']), env });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: 'test-client', version: '0.0.0' });
    await client.connect(clientTransport);
    try {
      const { tools } = await client.listTools();
      return tools.map((t) => t.name);
    } finally {
      await client.close();
      await server.close();
    }
  }

  const readOnlyTools = await listToolNames({});
  assert.ok(readOnlyTools.includes('aula_today'), 'expected aula_today in read-only mode');
  assert.ok(readOnlyTools.includes('aula_invitations'), 'expected aula_invitations in read-only mode');
  assert.ok(!readOnlyTools.includes('aula_report_sick'), 'write tool must not register when write is off');
  assert.ok(!readOnlyTools.includes('aula_answer_invitation'), 'write tool must not register when write is off');

  const writeTools = await listToolNames({ AULA_ENABLE_WRITE: '1' });
  assert.ok(writeTools.includes('aula_report_sick'), 'expected aula_report_sick when AULA_ENABLE_WRITE=1');
  assert.ok(writeTools.includes('aula_answer_invitation'), 'expected aula_answer_invitation when AULA_ENABLE_WRITE=1');

  const selectiveTools = await listToolNames({ AULA_ENABLE_WRITE: 'aula_answer_invitation' });
  assert.ok(selectiveTools.includes('aula_answer_invitation'));
  assert.ok(!selectiveTools.includes('aula_report_sick'));
});

test('runPublicHttp binds dual-stack by default so both IPv4 127.0.0.1 and IPv6 [::1] healthchecks pass', async () => {
  const server = await runPublicHttp({
    port: 0,
    statsFile: null,
    pulse: false,
    enableStatusProbe: false,
    log: () => undefined,
  });
  try {
    const addr = server.address() as AddressInfo;
    const v4 = await fetch(`http://127.0.0.1:${addr.port}/health`);
    assert.equal(v4.status, 200);
    if (addr.family === 'IPv6') {
      const v6 = await fetch(`http://[::1]:${addr.port}/health`);
      assert.equal(v6.status, 200);
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('priser helpers parse Prisjagt IDs, UCP SSE/JSON payloads, Algolia key expiry, and HTML', () => {
  assert.equal(parsePrisjagtProductId(14604268), 14604268);
  assert.equal(parsePrisjagtProductId('14604268'), 14604268);
  assert.equal(parsePrisjagtProductId('https://prisjagt.dk/product.php?p=14604268'), 14604268);
  assert.equal(parsePrisjagtProductId('https://www.prisjagt.dk/p14604268'), 14604268);
  assert.throws(() => parsePrisjagtProductId('not-an-id'), /Could not parse Prisjagt product ID/);

  const sse =
    'event: message\ndata: {"jsonrpc":"2.0","id":1,"result":{"content":[{"type":"text","text":"{\\"products\\":[{\\"id\\":\\"1345611\\"}]}"}]}}\n\n';
  const parsedSse = parseUcpMcpPayload(sse) as { products: { id: string }[] };
  assert.equal(parsedSse.products[0]?.id, '1345611');

  const rawKey = Buffer.from('abc123restrictIndices=commerce_*&validUntil=1800000000').toString('base64');
  assert.equal(parseAlgoliaKeyExpiryMs(rawKey), 1800000000 * 1000);
  assert.equal(parseAlgoliaKeyExpiryMs('not-a-valid-until'), undefined);

  assert.equal(stripHtml('<h2>Laptop</h2><p>RTX 5060 &amp; Ryzen 7</p>'), 'Laptop\nRTX 5060 & Ryzen 7');
});

test('PriserClient searches all 4 Danish sources, handles partial failures, retries expired Algolia keys, and fetches offers & product details', async () => {
  let algoliaKeyCalls = 0;
  let algoliaQueryCalls = 0;
  const keyBase64 = Buffer.from('deadbeefrestrictIndices=commerce_*&validUntil=1999999999').toString('base64');

  const mockFetch = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === 'https://prisjagt.dk/_internal/bff') {
      const body = JSON.parse(String(init?.body ?? '{}')) as { query: string; variables?: Record<string, unknown> };
      if (body.query.includes('newSearch')) {
        return new Response(
          JSON.stringify({
            data: {
              newSearch: {
                results: {
                  products: {
                    nodes: [
                      {
                        __typename: 'Product',
                        productId: 14604268,
                        name: 'Lenovo Legion 5 RTX 5060',
                        pathName: '/product.php?p=14604268',
                        priceSummary: { regular: 11499 },
                      },
                    ],
                  },
                },
              },
            },
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          data: {
            product: {
              id: 14604268,
              name: 'Lenovo Legion 5 RTX 5060',
              pathName: '/product.php?p=14604268',
              brand: { name: 'Lenovo' },
              category: { name: 'Bærbar computer' },
              priceSummary: { regular: 11499 },
              prices: {
                nodes: [
                  {
                    name: 'Lenovo Legion 5',
                    price: { inclShipping: 11990, exclShipping: 11990 },
                    store: { id: 1, name: 'Proshop' },
                    externalUri: 'https://prisjagt.dk/go-to-shop/1/offer/99',
                    stock: { status: 'in_stock', statusText: '' },
                  },
                  {
                    name: 'Lenovo Legion 5',
                    price: { inclShipping: null, exclShipping: 11499 },
                    store: { id: 2, name: 'Elgiganten' },
                    externalUri: '',
                    stock: { status: 'in_stock', statusText: '' },
                  },
                ],
              },
            },
          },
        }),
        { status: 200 },
      );
    }

    if (url === 'https://www.komplett.dk/api/ucp/mcp') {
      const req = JSON.parse(String(init?.body ?? '{}')) as { params?: { name?: string } };
      const tool = req.params?.name;
      const inner =
        tool === 'get_product'
          ? {
              product: {
                id: '1345611',
                title: 'GIGABYTE AERO X16 16" QHD 165Hz',
                url: 'https://www.komplett.dk/product/1345611?utm_source=ucp',
                price_range: { min: { amount: 1279000, currency: 'DKK' } },
                list_price_range: { min: { amount: 1949000, currency: 'DKK' } },
                description: { plain: 'GeForce RTX 5060, Ryzen AI 7', html: '<p>GeForce RTX 5060, 16 GB RAM</p>' },
                categories: [{ value: 'Gaming > Gaming laptop', taxonomy: 'merchant' }],
                variants: [
                  {
                    id: '1345611',
                    barcodes: [{ type: 'GTIN', value: '4719331764487' }],
                    availability: { available: true, status: 'in_stock' },
                  },
                ],
              },
            }
          : {
              products: [
                {
                  id: '1345611',
                  title: 'GIGABYTE AERO X16 16" QHD 165Hz',
                  url: 'https://www.komplett.dk/product/1345611?utm_source=ucp',
                  price_range: { min: { amount: 1279000, currency: 'DKK' } },
                  list_price_range: { min: { amount: 1949000, currency: 'DKK' } },
                  description: { plain: 'GeForce RTX 5060, Ryzen AI 7' },
                  variants: [
                    {
                      id: '1345611',
                      barcodes: [{ type: 'GTIN', value: '4719331764487' }],
                      availability: { available: true, status: 'in_stock' },
                    },
                  ],
                },
              ],
            };
      return new Response(
        `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify(inner) }] } })}\n\n`,
        { status: 200, headers: { 'content-type': 'text/event-stream' } },
      );
    }

    if (url === 'https://www.elgiganten.dk/api/algolia/signed-api-key') {
      algoliaKeyCalls++;
      return new Response(JSON.stringify({ apiKey: keyBase64 }), { status: 200 });
    }

    if (url.includes('algolia.net')) {
      algoliaQueryCalls++;
      if (algoliaQueryCalls === 1) {
        return new Response(JSON.stringify({ message: 'expired' }), { status: 403 });
      }
      return new Response(
        JSON.stringify({
          results: [
            {
              hits: [
                {
                  objectID: '1130199',
                  title: 'Asus TUF F16 RTX 5060',
                  brand: 'Asus',
                  price: { amount: 12999, currency: 'DKK' },
                  discountAmount: 2000,
                  isBuyableOnline: true,
                  storesWithStock: ['101', '102'],
                  shortDescription: 'RTX 5060 · 16 GB RAM · 512 GB SSD',
                  manufacturerArticleNumber: 'FX608JMI',
                  GTIN: '4711387000001',
                  urlB2C: 'https://www.elgiganten.dk/product/1130199/1130199',
                },
              ],
            },
          ],
        }),
        { status: 200 },
      );
    }

    if (url.startsWith('https://www.power.dk/api/v2/productlists')) {
      return new Response(
        JSON.stringify({
          products: [
            {
              productId: 4125280,
              title: 'Lenovo LOQ Essential RTX 5060',
              manufacturerName: 'Lenovo',
              categoryName: 'Bærbar gaming PC',
              price: 10999,
              stockCount: 5,
              clickNCollectStoreCount: 3,
              storesStockCount: 4,
              canAddToCart: true,
              salesArguments: 'RTX 5060 8 GB\n16 GB RAM',
              shortDescription: '144 Hz IPS',
              productManufactorIdentity: '83SC001AMX',
              url: '/p-4125280/',
              productReview: { overallAverageRating: 4.5, overallTotalReviewCount: 12 },
            },
          ],
        }),
        { status: 200 },
      );
    }

    if (url === 'https://www.power.dk/api/v2/products?ids=4125280') {
      return new Response(
        JSON.stringify([
          {
            productId: 4125280,
            title: 'Lenovo LOQ Essential RTX 5060',
            manufacturerName: 'Lenovo',
            categoryName: 'Bærbar gaming PC',
            price: 10999,
            stockCount: 5,
            clickNCollectStoreCount: 3,
            storesStockCount: 4,
            canAddToCart: true,
            salesArguments: 'RTX 5060 8 GB\n16 GB RAM',
            url: '/p-4125280/',
          },
        ]),
        { status: 200 },
      );
    }

    throw new Error(`Unexpected fetch URL: ${url}`);
  }) as unknown as typeof fetch;

  const client = new PriserClient(mockFetch);
  const searchOut = await callSingleTool((s) => registerPriserTools(s, client), 'priser_search', {
    query: 'rtx 5060 laptop',
    sort: 'price_asc',
  });
  assert.equal(algoliaKeyCalls, 2, 'should refresh Algolia key once on 403');
  assert.match(searchOut, /\[power:4125280\] Lenovo LOQ Essential RTX 5060/);
  assert.match(searchOut, /\[prisjagt:14604268\] Lenovo Legion 5 RTX 5060/);
  assert.match(searchOut, /\[komplett:1345611\] GIGABYTE AERO X16/);
  assert.match(searchOut, /\[elgiganten:1130199\] Asus TUF F16 RTX 5060/);
  assert.match(searchOut, /10\.999,00 kr\./);
  assert.match(searchOut, /12\.790,00 kr\./);
  assert.match(searchOut, /før 19\.490,00 kr\./);
  assert.doesNotMatch(searchOut, /utm_source=ucp/);

  const offersOut = await callSingleTool((s) => registerPriserTools(s, client), 'priser_offers', {
    productId: 'https://prisjagt.dk/product.php?p=14604268',
  });
  assert.match(offersOut, /Elgiganten.*11\.499,00 kr\./);
  assert.match(offersOut, /Proshop.*11\.990,00 kr\./);
  assert.ok(offersOut.indexOf('Elgiganten') < offersOut.indexOf('Proshop'), 'offers should be sorted cheapest first');

  const prodOut = await callSingleTool((s) => registerPriserTools(s, client), 'priser_product', {
    source: 'komplett',
    id: '1345611',
  });
  assert.match(prodOut, /GIGABYTE AERO X16/);
  assert.match(prodOut, /4719331764487/);
  assert.match(prodOut, /På lager/);

  // Reject unsafe IDs (prevents Algolia filter injection)
  await assert.rejects(() => client.getElgigantenProduct('1130199" OR "1"="1'), /Invalid Elgiganten\.dk product ID/);
  await assert.rejects(() => client.getPowerProduct('4125280&foo=bar'), /Invalid Power\.dk product ID/);

  // Partial failure resilience: one failing source must not block the remaining sources
  const flakyFetch = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('power.dk')) return new Response('down', { status: 503 });
    return mockFetch(input, init);
  }) as unknown as typeof fetch;
  const flakyClient = new PriserClient(flakyFetch);
  const partial = await flakyClient.search('rtx 5060', { sources: ['prisjagt', 'power'] });
  assert.equal(partial.items.length, 1);
  assert.equal(partial.items[0]?.source, 'prisjagt');
  assert.match(partial.sourceErrors.power ?? '', /503/);
});

test('UdinaturenClient and ArterClient query GeoFA & GBIF with Danish shortcuts and geocoding', async () => {
  const mockVejr = {
    resolvePlace: async () => ({ name: 'Silkeborg', lat: 56.17, lon: 9.55 }),
  } as unknown as VejrClient;

  const geofaFetch = (async () =>
    new Response(
      JSON.stringify({
        features: [
          {
            properties: {
              navn: 'Himmelbjerget Shelter',
              facil_ty: 'Shelter',
              beskrivels: 'Flot shelter ved søen med bålplads',
              link: 'https://udinaturen.dk/shelter/1',
              lat: 56.105,
              lon: 9.685,
              dist_km: 10.2,
            },
          },
        ],
      }),
      { status: 200 },
    )) as unknown as typeof fetch;

  const udi = new UdinaturenClient(geofaFetch, mockVejr);
  const nearby = await udi.nearby({ place: 'Silkeborg', type: 'shelter', radiusKm: 15, limit: 5 });
  assert.equal(nearby.centerLabel, 'Silkeborg');
  assert.equal(nearby.spots.length, 1);
  assert.equal(nearby.spots[0]?.name, 'Himmelbjerget Shelter');

  assert.equal(resolveDanishSpeciesName('kantarel'), 'Cantharellus cibarius');
  assert.equal(resolveDanishSpeciesName('havørn'), 'Haliaeetus albicilla');

  const gbifFetch = (async (input: string | URL) => {
    const u = String(input);
    if (u.includes('/species/match')) {
      return new Response(JSON.stringify({ usageKey: 5249504, scientificName: 'Cantharellus cibarius' }), { status: 200 });
    }
    if (u.includes('/occurrence/search')) {
      return new Response(
        JSON.stringify({
          count: 1,
          results: [
            {
              key: 999,
              species: 'Cantharellus cibarius',
              vernacularName: 'Almindelig kantarel',
              eventDate: '2026-09-12',
              locality: 'Gribskov',
              decimalLatitude: 55.98,
              decimalLongitude: 12.31,
              recordedBy: 'Test Finder',
            },
          ],
        }),
        { status: 200 },
      );
    }
    return new Response(JSON.stringify({ results: [{ key: 5249504, scientificName: 'Cantharellus cibarius', rank: 'SPECIES' }] }), {
      status: 200,
    });
  }) as unknown as typeof fetch;

  const arter = new ArterClient(gbifFetch, mockVejr);
  const obs = await arter.searchObservations({ species: 'kantarel', source: 'svampe', limit: 5 });
  assert.equal(obs.total, 1);
  assert.equal(obs.items[0]?.locality, 'Gribskov');
  const sp = await arter.lookupSpecies('kantarel');
  assert.equal(sp[0]?.scientificName, 'Cantharellus cibarius');
});

test('HavneClient, BroerClient, and FindSmileyClient parse live catalog HTML and FVST XML', async () => {
  const havneHtml = `<html><script type="application/json" data-drupal-selector="drupal-settings-json">${JSON.stringify({
    havneguide: {
      filters: {
        data: {
          regioner: [{ id: 1, name: 'Det Sydfynske Øhav' }],
          faciliteter: [{ id: 10, name: 'El' }, { id: 11, name: 'Diesel' }],
        },
      },
      harbors: {
        data: [
          {
            id: 42,
            name: 'Svendborg Havn',
            category: 'Lystbådehavn',
            region_id: 1,
            depth: 3.2,
            lat: 55.059,
            lng: 10.615,
            facility_type_ids: [10, 11],
            url: '/havn/svendborg',
          },
        ],
      },
    },
  })}</script></html>`;

  const parsedHarbours = parseHavneguideHtml(havneHtml);
  assert.equal(parsedHarbours.length, 1);
  assert.equal(parsedHarbours[0]?.region, 'Det Sydfynske Øhav');
  assert.deepEqual(parsedHarbours[0]?.facilities, ['El', 'Diesel']);

  const havne = new HavneClient((async () => new Response(havneHtml, { status: 200 })) as unknown as typeof fetch);
  const foundHarbour = await havne.findOne('Svendborg');
  assert.equal(foundHarbour?.depthM, 3.2);

  const sb = parseStorebaeltHtml('<h1>Trafik og vejr</h1><p>Broen er åben for normal trafik. Vind 7 m/s fra vest.</p>');
  assert.match(sb.status, /åben|normal|open/i);
  const os = parseOresundHtml('<h1>Trafikinformation</h1><p>Øresundsbron er åben. Normal trafik.</p>');
  assert.match(os.status, /åben|normal|open/i);

  const broer = new BroerClient(
    (async (input: string | URL) =>
      String(input).includes('storebaelt')
        ? new Response('<p>Broen er åben for normal trafik</p>', { status: 200 })
        : new Response('<p>Øresundsbron er åben</p>', { status: 200 })) as unknown as typeof fetch,
  );
  const statuses = await broer.getBridgeStatus();
  assert.equal(statuses.length, 2);
  assert.ok(broer.filterFerries('samsø').length >= 1);

  const smileyXml = `<?xml version="1.0" encoding="utf-8"?><document><Row>
    <ID_nummer>123456</ID_nummer>
    <CVR_nummer>24256790</CVR_nummer>
    <Virksomhed>Café Test København</Virksomhed>
    <Adresse>Bredgade 1</Adresse>
    <Postnummer>1260</Postnummer>
    <By>København K</By>
    <Smileybranche>Restauranter</Smileybranche>
    <Elite_Smiley>1</Elite_Smiley>
    <Seneste_kontrol>1</Seneste_kontrol>
    <Seneste_kontrol_dato>10-11-2026 00:00:00</Seneste_kontrol_dato>
  </Row></document>`;

  const recs = parseSmileyXmlText(smileyXml);
  assert.equal(recs.length, 1);
  assert.equal(recs[0]?.elite, true);
  assert.equal(recs[0]?.latestSmiley, 1);

  const smiley = new FindSmileyClient((async () => new Response(smileyXml, { status: 200 })) as unknown as typeof fetch);
  const lookup = await smiley.lookup('24256790');
  assert.equal(lookup.items.length, 1);
  assert.equal(lookup.items[0]?.name, 'Café Test København');
});

test('DommeClient, StatstidendeClient, EnergiClient, MedicinClient, BibliotekClient, UdbudClient, AuktionerClient, and AffaldClient work cleanly and enforce SSRF guards', async () => {
  // DommeClient
  const domme = new DommeClient(
    (async (input: string | URL) => {
      const u = String(input);
      if (u.includes('/Case/search')) {
        return new Response(
          JSON.stringify({
            totalCount: 1,
            items: [{ id: 'c1', courtCaseNumber: 'BS-123/2026', headline: 'Depositum ved fraflytning', officeName: 'Østre Landsret' }],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({ id: 'c1', courtCaseNumber: 'BS-123/2026', headline: 'Depositum ved fraflytning', officeName: 'Østre Landsret' }),
        { status: 200 },
      );
    }) as unknown as typeof fetch,
  );
  const domRes = await domme.search('depositum', 5);
  assert.equal(domRes.totalCount, 1);
  assert.equal((await domme.getCase('c1'))?.caseNumber, 'BS-123/2026');

  // StatstidendeClient
  const stats = new StatstidendeClient(
    (async (input: string | URL) => {
      const u = String(input);
      if (u.includes('/api/section')) {
        return new Response(JSON.stringify([{ id: 1, name: 'Konkursboer', messageTypes: [{ id: 10, name: 'Dekret' }] }]), { status: 200 });
      }
      return new Response(
        JSON.stringify({ date: '2026-12-12T00:00:00', number: 240, sectionCounts: { '1': 18 }, topMessageTypeCounts: [{ name: 'Dekret', count: 18, sectionId: 1 }] }),
        { status: 200 },
      );
    }) as unknown as typeof fetch,
  );
  const edition = await stats.getLatestEdition();
  assert.equal(edition.totalNotices, 18);
  assert.equal(edition.sections[0]?.sectionName, 'Konkursboer');

  // EnergiClient
  assert.equal(resolveDsoName('radius'), 'Radius Elnet A/S');
  const csvRows = parseFjernvarmeCsv(
    'P_NR;Selskab;Postnr;MWh;Lejlighed;Hus;Aendr3;Pct3;Aendr1;Pct1\n100;HOFOR Fjernvarme;2300;720,50;11.500;16.200;100;1%;50;0,5%\n',
  );
  assert.equal(csvRows.length, 1);
  assert.equal(csvRows[0]?.name, 'HOFOR Fjernvarme');
  assert.equal(csvRows[0]?.annualHouseDkk, 16200);

  const energi = new EnergiClient(
    (async (input: string | URL) => {
      const u = String(input);
      if (u.includes('forsyningstilsynet.dk/analyser')) {
        return new Response('<a href="/media/fjernvarme.csv">CSV</a>', { status: 200 });
      }
      return new Response('P_NR;Selskab;Postnr;MWh;Lejlighed;Hus\n100;HOFOR Fjernvarme;2300;720;11500;16200\n', { status: 200 });
    }) as unknown as typeof fetch,
  );
  const fj = await energi.searchFjernvarme({ query: 'HOFOR' });
  assert.equal(fj.items.length, 1);

  // MedicinClient
  const medDetail = parseMedicinDetailHtml(
    '100',
    '<h1>Panodil®</h1><p>bruges mod svage smerter og feber i kroppen. Virksomme stoffer: Paracetamol. Graviditet: Kan anvendes.</p>',
  );
  assert.equal(medDetail.title, 'Panodil®');
  assert.match(medDetail.pregnancy ?? '', /Kan anvendes/);
  const med = new MedicinClient(
    (async (input: string | URL) => {
      const u = String(input);
      if (u.includes('JSONSearchResult')) {
        return new Response(JSON.stringify({ results: [{ title: 'Panodil (Præparat)', url: '/Medicin/Praeparater/100' }] }), { status: 200 });
      }
      return new Response('<h1>Panodil</h1><p>Graviditet: Kan anvendes.</p>', { status: 200 });
    }) as unknown as typeof fetch,
  );
  assert.equal((await med.search('panodil'))[0]?.id, '100');
  assert.equal((await med.getPreparation('100'))?.title, 'Panodil');

  // BibliotekClient
  assert.equal(buildCqlQuery('Tove Ditlevsen', 'lydbog'), '("Tove" and "Ditlevsen") and term.type="lydbog"');
  const bib = new BibliotekClient(
    (async () =>
      new Response(
        JSON.stringify({
          searchResponse: {
            result: {
              hitCount: { $: '1' },
              searchResult: [
                {
                  collection: {
                    object: [
                      {
                        record: {
                          identifier: [{ '@': 'ac', $: '51234567|870970' }],
                          title: [{ $: 'Barndommens gade' }],
                          creator: [{ $: 'Tove Ditlevsen' }],
                          type: [{ $: 'Bog' }],
                          date: [{ $: '1943' }],
                        },
                      },
                    ],
                  },
                },
              ],
            },
          },
        }),
        { status: 200 },
      )) as unknown as typeof fetch,
  );
  const bibRes = await bib.search({ query: 'Tove Ditlevsen' });
  assert.equal(bibRes.hitCount, 1);
  assert.equal(bibRes.items[0]?.title, 'Barndommens gade');

  // UdbudClient
  const udbud = new UdbudClient(
    (async () =>
      new Response(
        JSON.stringify({
          totalNoticeCount: 1,
          notices: [
            {
              'publication-number': '12345-2026',
              'notice-title': { dan: 'Cloud-platform til Københavns Kommune' },
              'buyer-name': { dan: 'Københavns Kommune' },
              'publication-date': '2026-12-01',
              'deadline-receipt-tender-date-lot': ['2027-01-15'],
            },
          ],
        }),
        { status: 200 },
      )) as unknown as typeof fetch,
  );
  const tenders = await udbud.search({ query: 'cloud' });
  assert.equal(tenders.total, 1);
  assert.equal(tenders.items[0]?.buyer, 'Københavns Kommune');

  // AuktionerClient: CAS gateway cookie hop + SSRF host block
  const lotHtml = `<ul><li id="lot_98765"><header>Lot 101</header><a href="/m/lots/98765"><p class="description">Hans J. Wegner Y-stol</p></a><span>Estimate: DKK 4,000–5,000 Current bid: DKK 3,200</span></li></ul>`;
  assert.equal(parseBruunRasmussenLots(lotHtml)[0]?.title, 'Hans J. Wegner Y-stol');

  let hopCount = 0;
  let sawCookie = false;
  const gatewayFetch = (async (_input: string | URL, init?: RequestInit) => {
    hopCount++;
    const hdrs = init?.headers as Record<string, string> | undefined;
    if (hopCount === 1) {
      return new Response(null, {
        status: 302,
        headers: { location: 'https://bruun-rasmussen.dk/m/lots?q=wegner&hop=2', 'set-cookie': '_session_id=anon123; Path=/' },
      });
    }
    if (hdrs?.cookie?.includes('_session_id=anon123')) sawCookie = true;
    return new Response(lotHtml, { status: 200 });
  }) as unknown as typeof fetch;

  const auk = new AuktionerClient(gatewayFetch);
  const lots = await auk.search('wegner');
  assert.equal(lots.length, 1);
  assert.equal(sawCookie, true, 'should forward anonymous gateway cookie on same-host redirect');

  const evilRedirectAuk = new AuktionerClient(
    (async () =>
      new Response(null, { status: 302, headers: { location: 'https://169.254.169.254/latest/meta-data' } })) as unknown as typeof fetch,
  );
  await assert.rejects(() => evilRedirectAuk.search('wegner'), /Refusing to fetch non-Bruun Rasmussen host/);

  // AffaldClient
  const pizzaRules = sortDanishWaste('fedtet pizzabakke');
  assert.equal(pizzaRules[0]?.fraction, 'Restaffald');
  const milkRules = sortDanishWaste('mælkekarton');
  assert.equal(milkRules[0]?.fraction, 'Mad- og drikkekartoner');
  const affald = new AffaldClient(
    (async () =>
      new Response(
        JSON.stringify([{ display_name: 'Amager Genbrugsplads, Vermlandsgade, København', lat: '55.66', lon: '12.61' }]),
        { status: 200 },
      )) as unknown as typeof fetch,
  );
  const centers = await affald.searchRecyclingCenters('Amager');
  assert.equal(centers.length, 1);
  assert.match(centers[0]!.name, /Amager Genbrugsplads/);
});

test('context-polite tool budget: every public module stays <= 4 tools, heavy modules are consolidated, and local auto-skips unconfigured personal accounts', async () => {
  async function listFromServer(server: McpServer) {
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: 'budget-test', version: '0.0.0' });
    await client.connect(clientTransport);
    try {
      const { tools } = await client.listTools();
      return tools;
    } finally {
      await client.close();
      await server.close();
    }
  }

  // 1. Public server tool budget: 66 tools across 34 modules, strictly <= 4 per module
  const pubTools = await listFromServer(createPublicServer());
  assert.equal(pubTools.length, 66);
  const perMod = new Map<string, number>();
  for (const t of pubTools) {
    const mod = PUBLIC_TOOL_TO_MODULE[t.name];
    assert.ok(mod, `public tool ${t.name} missing from PUBLIC_TOOL_TO_MODULE`);
    perMod.set(mod, (perMod.get(mod) ?? 0) + 1);
  }
  for (const [mod, count] of perMod) {
    assert.ok(count <= 4, `public module ${mod} exceeds 4-tool cap (${count})`);
  }

  // 2. Consolidated bank (4 tools) & aula read (10 tools)
  const bankTools = await listFromServer(createServer({ services: new Set(['bank']), env: {} }));
  const bankNames = bankTools.map((t) => t.name).filter((n) => n.startsWith('bank_'));
  assert.deepEqual(bankNames.sort(), ['bank_accounts', 'bank_balances', 'bank_spending_summary', 'bank_transactions']);

  const aulaTools = await listFromServer(createServer({ services: new Set(['aula']), env: {} }));
  const aulaNames = aulaTools.map((t) => t.name).filter((n) => n.startsWith('aula_'));
  assert.equal(aulaNames.length, 10, `expected 10 consolidated aula read tools, got ${aulaNames.length}`);
  assert.ok(!aulaNames.includes('aula_thread'));
  assert.ok(!aulaNames.includes('aula_notifications'));

  // 3. Auto-skip unconfigured personal modules locally
  const cleanHome = mkdtempSync(join(tmpdir(), 'dk-mcp-autoskip-'));
  try {
    const emptyEnv: NodeJS.ProcessEnv = {
      HOME: cleanHome,
      DK_MCP_DIR: join(cleanHome, '.config', 'dk-mcp'),
      DBA_MCP_DIR: join(cleanHome, '.config', 'dba-mcp'),
      AULA_MCP_DIR: join(cleanHome, '.config', 'aula-mcp'),
      DK_NO_UPDATE_CHECK: '1',
    };
    const leanTools = await listFromServer(createServer({ env: emptyEnv }));
    assert.equal(
      leanTools.length,
      68,
      `expected 66 public + dk_status + dk_modules = 68 tools when unconfigured, got ${leanTools.length}`,
    );
    const leanNames = new Set(leanTools.map((t) => t.name));
    assert.ok(leanNames.has('dk_status'));
    assert.ok(leanNames.has('dk_modules'));
    assert.ok(leanNames.has('dba_search'));
    assert.ok(!leanNames.has('bank_accounts'));
    assert.ok(!leanNames.has('aula_today'));
    assert.ok(!leanNames.has('holdsport_overview'));
    assert.ok(!leanNames.has('nemlig_search'));
    assert.ok(!leanNames.has('dba_my_ads'));

    // dk_status clearly mentions auto-skipped modules
    const statusServer = createServer({ env: emptyEnv });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await statusServer.connect(st);
    const sc = new Client({ name: 'status-check', version: '0.0.0' });
    await sc.connect(ct);
    const statusRes = await sc.callTool({ name: 'dk_status', arguments: {} });
    const statusText = (statusRes.content as { text: string }[]).map((x) => x.text).join('\n');
    await sc.close();
    await statusServer.close();
    assert.match(statusText, /auto-skipped/);
    assert.match(statusText, /DK_MODE=compact/);

    // Configuring a personal service automatically loads ONLY that service's tools
    mkdirSync(join(cleanHome, '.config', 'dk-mcp'), { recursive: true });
    writeFileSync(join(cleanHome, '.config', 'dk-mcp', 'bank.enc'), Buffer.from('placeholder'));
    const withBankAndHs = await listFromServer(
      createServer({
        env: { ...emptyEnv, HOLDSPORT_USER: 'u', HOLDSPORT_PASSWORD: 'p' },
      }),
    );
    const withNames = new Set(withBankAndHs.map((t) => t.name));
    assert.ok(withNames.has('bank_accounts'));
    assert.ok(withNames.has('holdsport_overview'));
    assert.ok(!withNames.has('aula_today'));
    assert.ok(!withNames.has('nemlig_search'));

    // DK_INCLUDE_UNCONFIGURED=1 registers all personal modules even without credentials
    const allUnconfigured = await listFromServer(
      createServer({ env: { ...emptyEnv, DK_INCLUDE_UNCONFIGURED: '1' } }),
    );
    const allNames = new Set(allUnconfigured.map((t) => t.name));
    assert.ok(allNames.has('aula_today'));
    assert.ok(allNames.has('nemlig_search'));
    assert.ok(allNames.has('dba_my_ads'));
  } finally {
    rmSync(cleanHome, { recursive: true, force: true });
  }
});

test('public HTTP URL filtering, 6 topic bundles covering all 34 modules, compact 2-tool router, and EN/DA builder UI', async () => {
  assert.equal(parseServerMode('compact'), 'compact');
  assert.equal(parseServerMode('full'), 'full');
  assert.equal(parseServerMode('bogus'), undefined);
  assert.equal(parsePublicSelection({ servicesRaw: 'bank' }).ok, false);
  assert.equal(parsePublicSelection({ bundleRaw: 'nonexistent' }).ok, false);
  const daBundle = parsePublicSelection({ bundleRaw: 'hverdag' });
  assert.equal(daBundle.ok, true);
  if (daBundle.ok) assert.equal(daBundle.bundle, 'everyday');
  const naturBundle = parsePublicSelection({ bundleRaw: 'natur' });
  assert.equal(naturBundle.ok, true);
  if (naturBundle.ok) assert.equal(naturBundle.bundle, 'nature');
  const juraBundle = parsePublicSelection({ bundleRaw: 'jura' });
  assert.equal(juraBundle.ok, true);
  if (juraBundle.ok) assert.equal(juraBundle.bundle, 'legal');

  // Every one of the 34 public modules belongs to at least one curated topic bundle
  const covered = new Set<string>();
  for (const list of Object.values(PUBLIC_BUNDLES)) {
    for (const s of list) covered.add(s);
  }
  for (const svc of PUBLIC_SERVICES) {
    assert.ok(covered.has(svc), `public module ${svc} is not covered by any bundle in PUBLIC_BUNDLES`);
  }

  const stats = new PublicStatsStore({ statsFile: null });
  const app = createPublicHttpApp({
    stats,
    pulse: false,
    enableStatusProbe: false,
    log: () => undefined,
  });
  await new Promise<void>((resolve) => app.listen(0, '127.0.0.1', resolve));
  const { port } = app.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;

  async function mcpPost(path: string, payload: unknown) {
    const res = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify(payload),
    });
    const text = await res.text();
    return { status: res.status, text };
  }

  function extractJsonRpc(sseOrJson: string): Record<string, unknown> {
    const trimmed = sseOrJson.trim();
    if (trimmed.startsWith('{')) return JSON.parse(trimmed) as Record<string, unknown>;
    const dataLine = trimmed
      .split(/\r?\n/)
      .reverse()
      .find((l) => l.startsWith('data: '));
    assert.ok(dataLine, `expected JSON-RPC data line in: ${sseOrJson}`);
    return JSON.parse(dataLine.slice(6)) as Record<string, unknown>;
  }

  try {
    // 1. Topic bundle path routes (/mcp/everyday -> 18 tools, /mcp/nature -> 12 tools, /mcp/legal -> 11 tools)
    const everydayRes = await mcpPost('/mcp/everyday', { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
    assert.equal(everydayRes.status, 200);
    const everydayJson = extractJsonRpc(everydayRes.text) as { result: { tools: { name: string }[] } };
    const everydayNames = everydayJson.result.tools.map((t) => t.name);
    assert.equal(everydayNames.length, 18);
    assert.ok(everydayNames.includes('elpriser_today'));
    assert.ok(everydayNames.includes('dk_weather'));
    assert.ok(everydayNames.includes('smiley_search'));
    assert.ok(everydayNames.includes('affald_sort'));
    assert.ok(everydayNames.includes('theta_groups'));
    assert.ok(!everydayNames.includes('bolig_search'));
    assert.ok(!everydayNames.includes('cvr_lookup'));

    const natureRes = await mcpPost('/mcp/nature', { jsonrpc: '2.0', id: 101, method: 'tools/list', params: {} });
    assert.equal(natureRes.status, 200);
    const natureNames = (extractJsonRpc(natureRes.text) as { result: { tools: { name: string }[] } }).result.tools.map((t) => t.name);
    assert.equal(natureNames.length, 12);
    assert.ok(natureNames.includes('udinaturen_nearby'));
    assert.ok(natureNames.includes('havne_search'));
    assert.ok(!natureNames.includes('cvr_lookup'));

    const legalRes = await mcpPost('/mcp/legal', { jsonrpc: '2.0', id: 102, method: 'tools/list', params: {} });
    assert.equal(legalRes.status, 200);
    const legalNames = (extractJsonRpc(legalRes.text) as { result: { tools: { name: string }[] } }).result.tools.map((t) => t.name);
    assert.equal(legalNames.length, 11);
    assert.ok(legalNames.includes('domme_search'));
    assert.ok(legalNames.includes('udbud_search'));
    assert.ok(!legalNames.includes('dk_weather'));

    // 2. Custom ?services= filter
    const filteredRes = await mcpPost('/mcp?services=elpriser,kalender', {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/list',
      params: {},
    });
    assert.equal(filteredRes.status, 200);
    const filteredJson = extractJsonRpc(filteredRes.text) as { result: { tools: { name: string }[] } };
    assert.deepEqual(
      filteredJson.result.tools.map((t) => t.name).sort(),
      ['dk_holidays', 'elpriser_cheapest', 'elpriser_greenest', 'elpriser_today'],
    );

    // 3. Invalid personal service / invalid bundle / invalid mode rejected with 400
    assert.equal((await mcpPost('/mcp?services=bank', { jsonrpc: '2.0', id: 3, method: 'tools/list', params: {} })).status, 400);
    assert.equal((await mcpPost('/mcp?bundle=nope', { jsonrpc: '2.0', id: 4, method: 'tools/list', params: {} })).status, 400);
    assert.equal((await mcpPost('/mcp?mode=evil', { jsonrpc: '2.0', id: 5, method: 'tools/list', params: {} })).status, 400);

    // 4. Compact 2-tool router (/mcp/compact)
    const compactListRes = await mcpPost('/mcp/compact', { jsonrpc: '2.0', id: 6, method: 'tools/list', params: {} });
    assert.equal(compactListRes.status, 200);
    const compactListJson = extractJsonRpc(compactListRes.text) as {
      result: { tools: { name: string; annotations?: { readOnlyHint?: boolean } }[] };
    };
    assert.deepEqual(
      compactListJson.result.tools.map((t) => t.name).sort(),
      ['dk_call', 'dk_find_tool'],
    );
    // Public HTTP compact dk_call advertises readOnlyHint: true
    const dkCallDef = compactListJson.result.tools.find((t) => t.name === 'dk_call');
    assert.equal(dkCallDef?.annotations?.readOnlyHint, true);

    // dk_find_tool finds dk_holidays by Danish keyword
    const findRes = await mcpPost('/mcp/compact', {
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name: 'dk_find_tool', arguments: { query: 'helligdag' } },
    });
    assert.equal(findRes.status, 200);
    assert.match(findRes.text, /dk_holidays/);

    // dk_call invokes dk_holidays and records anonymous stat once
    const callRes = await mcpPost('/mcp/compact', {
      jsonrpc: '2.0',
      id: 8,
      method: 'tools/call',
      params: { name: 'dk_call', arguments: { tool: 'dk_holidays', arguments: { year: 2026 } } },
    });
    assert.equal(callRes.status, 200);
    assert.match(callRes.text, /Grundlovsdag|2026/);
    assert.equal(stats.snapshot().counters.byTool.dk_holidays, 1);

    // dk_call blocks personal tools, recursion, and out-of-bundle tools
    const blockedPersonal = await mcpPost('/mcp/compact', {
      jsonrpc: '2.0',
      id: 9,
      method: 'tools/call',
      params: { name: 'dk_call', arguments: { tool: 'bank_balances', arguments: {} } },
    });
    assert.match(blockedPersonal.text, /not enabled on this endpoint/);

    const blockedRecurse = await mcpPost('/mcp/compact', {
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: { name: 'dk_call', arguments: { tool: 'dk_call', arguments: {} } },
    });
    assert.match(blockedRecurse.text, /Recursive call/);

    const blockedOutOfBundle = await mcpPost('/mcp/everyday?mode=compact', {
      jsonrpc: '2.0',
      id: 11,
      method: 'tools/call',
      params: { name: 'dk_call', arguments: { tool: 'cvr_lookup', arguments: { cvr: '24256790' } } },
    });
    assert.match(blockedOutOfBundle.text, /not enabled on this endpoint/);

    // 5. Landing page renders single-place Connect Wizard (cost/verdict + hover tips, all 34 modules, starter packs, missing source link, inline guide) with NO bottom picker (#pubCard) and NO floating dock (#urlDock)
    const enHtml = await (await fetch(`${base}/?lang=en`, { headers: { accept: 'text/html' } })).text();
    assert.match(enHtml, /id="connectWizard"/);
    assert.match(enHtml, /data-wiz-edition="full"/);
    assert.match(enHtml, /data-wiz-edition="compact"/);
    assert.match(enHtml, /data-wiz-edition="custom"/);
    assert.match(enHtml, /id="wizFullTip"/);
    assert.match(enHtml, /id="wizCompactTip"/);
    assert.match(enHtml, /id="wizCustomTip"/);
    assert.match(enHtml, /~14\.6K tok/);
    assert.match(enHtml, /~430 tok/);
    assert.match(enHtml, /Lean ✓/);
    assert.match(enHtml, /Heavy/);
    assert.match(enHtml, /id="builderTipPop"/);
    assert.match(enHtml, /id="modeCompactTip"/);
    assert.match(enHtml, /id="modeDirectTip"/);
    assert.match(enHtml, /id="modeCompactCount">2 tools</);
    assert.match(enHtml, /id="modeDirectCount">66 tools</);
    assert.doesNotMatch(enHtml, /id="wizHeavyNudge"/);
    assert.doesNotMatch(enHtml, /Compact \(2t\)/);
    assert.match(enHtml, /id="wizConnectTip"/);
    assert.match(enHtml, /id="wizGuidePanel"/);
    assert.match(enHtml, /Missing a Danish source\?/);
    assert.doesNotMatch(enHtml, /id="urlDock"/);
    assert.doesNotMatch(enHtml, /id="dockPopover"/);
    assert.doesNotMatch(enHtml, /id="dockMoreBtn"/);
    assert.doesNotMatch(enHtml, /id="pubCard"/);
    assert.match(enHtml, /id="proofStrip"/);
    assert.match(enHtml, /href="#stats"[^>]*id="proofJumpLink"[^>]*>Details ↓</);
    assert.match(enHtml, /id="statsHeading"[^>]*data-i18n="statsH2">Live stats</);
    assert.match(enHtml, /0 bytes user data/);
    assert.match(enHtml, /1\. Choose your DK-MCP edition/);
    assert.match(enHtml, /2\. Add personal accounts — 100% local/);
    assert.ok(
      enHtml.indexOf('id="proofStrip"') < enHtml.indexOf('id="connect"') &&
        enHtml.indexOf('id="connect"') < enHtml.indexOf('id="services"') &&
        enHtml.indexOf('id="services"') < enHtml.indexOf('id="stats"') &&
        enHtml.indexOf('id="stats"') < enHtml.indexOf('id="workflows"') &&
        enHtml.indexOf('id="workflows"') < enHtml.indexOf('id="why-mcp"') &&
        enHtml.indexOf('id="why-mcp"') < enHtml.indexOf('id="privacy"'),
      'expected Option 1 flow: #proofStrip -> #connect (Step 1) -> #services (Step 2) -> #stats -> #workflows -> #why-mcp -> #privacy',
    );
    assert.match(enHtml, /data-i18n="whyMcpH2">Why use an MCP\?</);
    assert.match(enHtml, /id="whyMcpStage"/);
    assert.match(enHtml, /id="whyPlugHit"/);
    assert.match(enHtml, /data-why-plug="on"/);
    assert.match(enHtml, /data-why-plug="off"/);
    assert.match(enHtml, /Live facts, not guesses/);
    assert.doesNotMatch(enHtml, /id="heroModeBar"/);
    assert.doesNotMatch(enHtml, /No login, no tracking\. Live in 10 seconds\./);
    assert.match(enHtml, /id="mcpUrl"[^>]*>[^<]*\/mcp\/compact</);
    assert.match(enHtml, /data-bundle-preset="all-compact"[^>]*>All</);
    assert.doesNotMatch(enHtml, /data-i18n="pubSub"/);
    assert.doesNotMatch(enHtml, /Starter packs/);
    assert.match(enHtml, /data-i18n="techBudgetNote"/);
    assert.match(enHtml, /Context-polite by design: public \/mcp exposes 66 tools across 34 modules/);
    assert.match(enHtml, /Danish mobile operators in DKK/);
    assert.match(enHtml, /priser_mobil/);
    assert.match(enHtml, /\/mcp\/nature/);
    assert.match(enHtml, /\/mcp\/legal/);
    // All 34 separate public MCP modules rendered once inside #wizModGrid
    const pubTileMatches = enHtml.match(/data-pub-mod="[a-z0-9]+"/g) ?? [];
    assert.equal(pubTileMatches.length, 34, `expected 34 selectable public tiles inside wizard, got ${pubTileMatches.length}`);

    const daHtml = await (await fetch(`${base}/?lang=da`, { headers: { accept: 'text/html' } })).text();
    assert.match(daHtml, /href="#stats"[^>]*id="proofJumpLink"[^>]*>Detaljer ↓</);
    assert.match(daHtml, /id="statsHeading"[^>]*data-i18n="statsH2">Live statistik</);
    assert.match(daHtml, /0 bytes brugerdata/);
    assert.match(daHtml, /1\. Vælg DK-MCP-udgave/);
    assert.match(daHtml, /2\. Tilføj personlige konti — 100 % lokalt/);
    assert.match(daHtml, /data-i18n="whyMcpH2">Hvorfor bruge en MCP\?</);
    assert.match(daHtml, /Friske tal, ikke gætterier/);
    assert.match(daHtml, /data-i18n="whyToggleOn">Med MCP</);
    assert.match(daHtml, /data-i18n="whyToggleOff">Uden MCP</);
    assert.match(daHtml, /data-i18n="wizFullTitle">Fuld</);
    assert.match(daHtml, /data-i18n="wizCompactTitle">Kompakt</);
    assert.match(daHtml, /data-i18n="wizCustomTitle">Tilpas</);
    assert.match(daHtml, /id="modeCompactCount">2 værktøjer</);
    assert.match(daHtml, /id="modeDirectCount">66 værktøjer</);
    assert.doesNotMatch(daHtml, /Kompakt \(2v\)/);
    assert.doesNotMatch(daHtml, /id="wizHeavyNudge"/);
    assert.match(daHtml, /~14,6K tok/);
    assert.match(daHtml, /Let ✓/);
    assert.match(daHtml, /Tung/);
    assert.match(daHtml, /Mangler en dansk kilde\?/);
    assert.match(daHtml, /data-i18n="wizGuideLabel">Opsætningsguide</);
    assert.doesNotMatch(daHtml, /id="urlDock"/);
    assert.doesNotMatch(daHtml, /id="pubCard"/);
    assert.doesNotMatch(daHtml, /Ingen konto, ingen tracking\. Klar på 10 sekunder\./);
    assert.match(daHtml, /data-bundle-preset="all-compact"[^>]*>Alle</);
    assert.match(daHtml, /data-bundle-preset="home"[^>]*>Bolig</);
    assert.doesNotMatch(daHtml, /Startpakker/);
    assert.doesNotMatch(daHtml, /data-i18n="pubSub"/);
    assert.match(daHtml, /Høflig mod din AI’s kontekst: offentlig \/mcp rummer 66 værktøjer på tværs af 34 moduler/);
    assert.match(daHtml, /danske teleselskaber i DKK/);
    assert.match(daHtml, /DK_MODE=compact/);
  } finally {
    await new Promise<void>((resolve) => app.close(() => resolve()));
  }

  // 6. Local stdio compact mode via DK_MODE=compact + buildServerEntry compact support
  const compactEntry = buildServerEntry({ services: ['kalender', 'elpriser'], writeEnabled: false, mode: 'compact' });
  assert.equal(compactEntry.env?.DK_MODE, 'compact');
  assert.equal(compactEntry.env?.DK_SERVICES, 'kalender,elpriser');

  const localCompact = createServer({ env: { DK_MODE: 'compact', DK_SERVICES: 'kalender' } });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await localCompact.connect(st);
  const lc = new Client({ name: 'local-compact-test', version: '0.0.0' });
  await lc.connect(ct);
  try {
    const { tools } = await lc.listTools();
    assert.deepEqual(
      tools.map((t) => t.name).sort(),
      ['dk_call', 'dk_find_tool'],
    );
    const res = await lc.callTool({ name: 'dk_call', arguments: { tool: 'dk_holidays', arguments: { year: 2026 } } });
    const text = (res.content as { text: string }[]).map((x) => x.text).join('\n');
    assert.match(text, /2026/);
  } finally {
    await lc.close();
    await localCompact.close();
  }
});

test('local setup UI renders presets, live budget meter, and compact toggle in EN & DA', async () => {
  const server = createLocalSetupApp(0);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  try {
    const html = await (await fetch(`http://127.0.0.1:${port}/`)).text();
    assert.match(html, /id="localPresets"/);
    assert.match(html, /id="compactToggle"/);
    assert.match(html, /id="localBudgetStats"/);
    assert.match(html, new RegExp(`All ${DEFAULT_SERVICES.length} \\(Compact · 2 tools\\)`));
    assert.match(html, new RegExp(`Alle ${DEFAULT_SERVICES.length} \\(Kompakt · 2 værktøjer\\)`));
    assert.match(html, /Compact 2-tool router mode/);
    assert.match(html, /Kompakt 2-værktøjs router-tilstand/);
    assert.match(html, /DK_MODE=compact/);
    const daHtml = await (await fetch(`http://127.0.0.1:${port}/`, { headers: { 'accept-language': 'da-DK,da;q=0.9' } })).text();
    assert.match(daHtml, /03 \/ Vælg moduler &amp; forbind din AI-klient/);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('local stdio dk_modules toggles modules live and emits notifications/tools/list_changed', async () => {
  const server = createServer({
    services: new Set(['kalender']),
    env: { DK_NO_UPDATE_CHECK: '1' },
  });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  let listChangedCount = 0;
  const client = new Client({ name: 'live-modules-test', version: '0.0.0' });
  client.setNotificationHandler(ToolListChangedNotificationSchema, async () => {
    listChangedCount += 1;
  });
  await server.connect(st);
  await client.connect(ct);

  try {
    // Initially only dk_status + dk_modules + dk_holidays
    const initial = (await client.listTools()).tools.map((t) => t.name).sort();
    assert.deepEqual(initial, ['dk_holidays', 'dk_modules', 'dk_status']);

    // Enable valuta live -> list_changed fires once and dk_currency_convert appears
    const enableRes = await client.callTool({
      name: 'dk_modules',
      arguments: { action: 'enable', modules: ['valuta'] },
    });
    const enableText = (enableRes.content as { text: string }[]).map((x) => x.text).join('\n');
    assert.match(enableText, /Enabled 1 module\(s\): valuta/);
    assert.match(enableText, /notifications\/tools\/list_changed/);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(listChangedCount, 1);

    const afterEnable = (await client.listTools()).tools.map((t) => t.name).sort();
    assert.deepEqual(afterEnable, ['dk_currency_convert', 'dk_holidays', 'dk_modules', 'dk_status']);

    // Disable kalender -> dk_holidays disappears
    await client.callTool({
      name: 'dk_modules',
      arguments: { action: 'disable', modules: ['kalender'] },
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(listChangedCount, 2);
    const afterDisable = (await client.listTools()).tools.map((t) => t.name).sort();
    assert.deepEqual(afterDisable, ['dk_currency_convert', 'dk_modules', 'dk_status']);

    // Switch to bundle "natur" (Danish alias for nature -> 12 tools + dk_status + dk_modules = 14)
    const onlyRes = await client.callTool({
      name: 'dk_modules',
      arguments: { action: 'only', bundle: 'natur' },
    });
    const onlyText = (onlyRes.content as { text: string }[]).map((x) => x.text).join('\n');
    assert.match(onlyText, /udinaturen/);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(listChangedCount, 3);
    const afterBundle = (await client.listTools()).tools.map((t) => t.name);
    assert.equal(afterBundle.length, 14);
    assert.ok(afterBundle.includes('udinaturen_nearby'));
    assert.ok(!afterBundle.includes('dk_currency_convert'));

    // Enabling a personal module without write flags never registers write tools
    await client.callTool({
      name: 'dk_modules',
      arguments: { action: 'enable', modules: ['holdsport'] },
    });
    const afterPersonal = (await client.listTools()).tools.map((t) => t.name);
    assert.ok(afterPersonal.includes('holdsport_overview'));
    assert.ok(!afterPersonal.includes('holdsport_rsvp'));

    // Unknown module is rejected cleanly
    const bad = await client.callTool({
      name: 'dk_modules',
      arguments: { action: 'enable', modules: ['not_a_real_mod'] },
    });
    assert.equal(bad.isError, true);
  } finally {
    await client.close();
    await server.close();
  }
});

test('all 10 new cross-service tool flows execute cleanly via MCP prompts/get (public + local)', async () => {
  const pubServer = createPublicServer();
  const [pubClientTx, pubServerTx] = InMemoryTransport.createLinkedPair();
  const pubClient = new Client({ name: 'test-pub-flows', version: '1.0.0' });
  await Promise.all([pubServer.connect(pubServerTx), pubClient.connect(pubClientTx)]);
  try {
    const pubPrompts = (await pubClient.listPrompts()).prompts.map((p) => p.name);
    assert.equal(pubPrompts.length, 30);
    const pubCases: [string, Record<string, string>, RegExp][] = [
      ['smart_buy_check', { item: 'Sony WH-1000XM5', foreignPrice: '€289' }, /priser_search.*priser_offers.*dba_price_check.*bibliotek_search.*dk_currency_convert/s],
      ['design_auction_hunt', { query: 'Wegner Y-stol', currency: 'EUR' }, /auktion_search.*dba_price_check.*dk_currency_convert/s],
      ['home_energy_audit', { addressOrCity: '2300 København S', area: 'DK2' }, /bolig_bbr.*elpriser_today.*nettarif_lookup.*fjernvarme_priser/s],
      ['moving_home_dk', { address: 'Rentemestervej 8, 2400 København NV' }, /dk_address_search.*dk_address_details.*bolig_bbr.*genbrugsplads_search/s],
      ['court_and_gazette_check', { subject: '24256790' }, /cvr_lookup.*statstidende_latest.*statstidende_sections.*domme_search.*domme_get/s],
      ['political_fact_brief', { topic: 'boligskat', politician: 'Mette Frederiksen' }, /dk_news.*ft_search_cases.*ft_search_politicians.*dst_search_tables/s],
      ['road_and_island_trip', { destination: 'Samsø', fromArea: 'DK2' }, /broer_status.*dk_holidays.*dk_weather.*elpriser_today.*smiley_search/s],
      ['foraging_and_wildlife', { speciesOrArea: 'kantarel', place: 'Silkeborg' }, /arter_species.*arter_observations.*udinaturen_nearby.*dk_weather/s],
      ['sale_deal_check', { item: 'LG C5 65 OLED', advertisedPrice: '9.999 kr.', store: 'Elgiganten' }, /priser_search.*priser_offers.*priser_mobil.*dba_price_check.*cvr_search/s],
      ['phone_deal_check', { model: 'iPhone Duo 256 GB', currentPhone: 'iPhone 15 Pro 256 GB' }, /priser_mobil.*priser_search.*dba_price_check/s],
      ['ev_buyer_check', { plateOrListing: 'AB12345', cityOrArea: '2300 København S' }, /bil_lookup.*dba_price_check.*elpriser_today.*nettarif_lookup/s],
      ['summerhouse_check', { addressOrArea: 'Tisvildeleje' }, /bolig_bbr.*bolig_search.*bolig_mortgage_rates.*nettarif_lookup.*dk_sea_temp.*love_search/s],
      ['local_community_pulse', { place: 'Aarhus' }, /dk_address_search.*theta_groups.*theta_events.*dk_weather.*svoemmehal_search/s],
      ['winter_swim_check', { spot: 'Amager Strand' }, /dk_sea_temp.*dk_weather.*dk_pollen_aqi.*havne_search.*svoemmehal_search/s],
    ];
    for (const [name, args, pattern] of pubCases) {
      const res = await pubClient.getPrompt({ name, arguments: args });
      const text = res.messages.map((m) => (m.content.type === 'text' ? m.content.text : '')).join('\n');
      assert.match(text, pattern, `unexpected prompt text for ${name}`);
    }
  } finally {
    await pubClient.close();
    await pubServer.close();
  }

  const localServer = createServer({ services: new Set(['kalender']), env: {} });
  const [locClientTx, locServerTx] = InMemoryTransport.createLinkedPair();
  const locClient = new Client({ name: 'test-local-flows', version: '1.0.0' });
  await Promise.all([localServer.connect(locServerTx), locClient.connect(locClientTx)]);
  try {
    const locPrompts = (await locClient.listPrompts()).prompts.map((p) => p.name);
    for (const expected of [
      'family_dinner_shop',
      'budget_audit',
      'kids_week_prep',
      'declutter_and_sell',
      'crosslist_and_sync',
      'nordic_vintage_hunt',
      'community_and_group_digest',
      'smart_buy_check',
      'sale_deal_check',
      'phone_deal_check',
    ]) {
      assert.ok(locPrompts.includes(expected), `missing local prompt ${expected}`);
    }
    const kidsRes = await locClient.getPrompt({ name: 'kids_week_prep', arguments: { place: 'Aarhus' } });
    const kidsText = kidsRes.messages.map((m) => (m.content.type === 'text' ? m.content.text : '')).join('\n');
    assert.match(kidsText, /aula_today.*holdsport_overview.*dk_holidays.*dk_weather.*dk_pollen_aqi/s);

    const sellRes = await locClient.getPrompt({ name: 'declutter_and_sell', arguments: { items: 'iPad Air, defekt brødrister', cityOrZip: '2500 Valby' } });
    const sellText = sellRes.messages.map((m) => (m.content.type === 'text' ? m.content.text : '')).join('\n');
    assert.match(sellText, /priser_search.*dba_price_check.*affald_sort.*genbrugsplads_search.*dba_draft_ad/s);

    const crossRes = await locClient.getPrompt({
      name: 'crosslist_and_sync',
      arguments: { mode: 'sync', item: 'jakke solgt på Vinted' },
    });
    const crossText = crossRes.messages.map((m) => (m.content.type === 'text' ? m.content.text : '')).join('\n');
    assert.match(crossText, /Sælg på tværs.*Vinted.*Facebook Marketplace.*dba_my_ads.*dba_ad_action/s);
    assert.match(crossText, /Focus on Mode B/);

    const nordicRes = await locClient.getPrompt({ name: 'nordic_vintage_hunt', arguments: { query: 'PH 5 lampe' } });
    const nordicText = nordicRes.messages.map((m) => (m.content.type === 'text' ? m.content.text : '')).join('\n');
    assert.match(nordicText, /tradera_sold_prices.*tradera_search.*dba_price_check.*auktion_search/s);

    const groupRes = await locClient.getPrompt({ name: 'community_and_group_digest', arguments: { place: 'Odense' } });
    const groupText = groupRes.messages.map((m) => (m.content.type === 'text' ? m.content.text : '')).join('\n');
    assert.match(groupText, /oase_list.*oase_read_posts.*oase_read_messages.*theta_feed.*dk_holidays.*dk_weather/s);

    const enLanding = renderLandingHtml({ version: '1.0.0', lang: 'en', explicitLang: 'en', now: new Date('2026-12-19T12:00:00Z') });
    assert.match(enLanding, /crosslist_and_sync/);
    assert.match(enLanding, /Cross-list &amp; sync sold items|Cross-list & sync sold items/);
    for (const key of ['sale_deal_check', 'phone_deal_check', 'ev_buyer_check', 'summerhouse_check', 'local_community_pulse', 'winter_swim_check', 'nordic_vintage_hunt', 'community_and_group_digest']) {
      assert.ok(enLanding.includes(key), `missing ${key} in EN landing HTML`);
    }
    const daLanding = renderLandingHtml({ version: '1.0.0', lang: 'da', explicitLang: 'da', now: new Date('2026-12-19T12:00:00Z') });
    assert.match(daLanding, /crosslist_and_sync/);
    assert.match(daLanding, /Sælg på tværs &amp; fjern solgte|Sælg på tværs & fjern solgte/);
    for (const key of ['sale_deal_check', 'phone_deal_check', 'ev_buyer_check', 'summerhouse_check', 'local_community_pulse', 'winter_swim_check', 'nordic_vintage_hunt', 'community_and_group_digest']) {
      assert.ok(daLanding.includes(key), `missing ${key} in DA landing HTML`);
    }
  } finally {
    await locClient.close();
    await localServer.close();
  }
});

test('audit regressions: compact prompts, granular write flags, env aliases, and module fixes', async () => {
  // 1. Compact local server exposes dk_week_overview + DBA prompts (sell_item, triage_messages)
  const compactServer = createServer({
    mode: 'compact',
    services: new Set(['dba', 'kalender']),
    includeUnconfigured: true,
    env: { DBA_ENABLE_WRITE: '1' },
  });
  const [cTx, sTx] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test-compact-prompts', version: '1.0.0' });
  await Promise.all([compactServer.connect(sTx), client.connect(cTx)]);
  try {
    const prompts = (await client.listPrompts()).prompts.map((p) => p.name);
    for (const expected of ['dk_week_overview', 'sell_item', 'triage_messages', 'kids_week_prep', 'crosslist_and_sync', 'smart_buy_check']) {
      assert.ok(prompts.includes(expected), `compact local server missing prompt ${expected}`);
    }
  } finally {
    await client.close();
    await compactServer.close();
  }

  // 2. Granular HOLDSPORT_ENABLE_WRITE=join|decline and AULA_ENABLE_WRITE=all
  assert.deepEqual(parseHoldsportWriteSetting('join'), { writeEnabled: true, allowJoin: true, allowDecline: false });
  assert.deepEqual(parseHoldsportWriteSetting('decline'), { writeEnabled: true, allowJoin: false, allowDecline: true });
  assert.deepEqual(parseHoldsportWriteSetting('1'), { writeEnabled: true, allowJoin: true, allowDecline: true });
  assert.deepEqual(parseHoldsportWriteSetting('false'), { writeEnabled: false, allowJoin: false, allowDecline: false });
  assert.equal(isWriteEnabled('aula', { AULA_ENABLE_WRITE: 'all' }), true);
  assert.equal(isWriteEnabled('holdsport', { HOLDSPORT_ENABLE_WRITE: 'join' }), true);
  assert.equal(isWriteEnabled('dba', { DBA_ENABLE_WRITE: '0', DK_ENABLE_WRITE: '1' }), false);

  const hsJoinServer = createServer({
    services: new Set(['holdsport']),
    includeUnconfigured: true,
    env: { HOLDSPORT_ENABLE_WRITE: 'join' },
  });
  const [hsCTx, hsSTx] = InMemoryTransport.createLinkedPair();
  const hsClient = new Client({ name: 'test-hs-join', version: '1.0.0' });
  await Promise.all([hsJoinServer.connect(hsSTx), hsClient.connect(hsCTx)]);
  try {
    const tools = (await hsClient.listTools()).tools.map((t) => t.name);
    assert.ok(tools.includes('holdsport_join'), 'HOLDSPORT_ENABLE_WRITE=join must register holdsport_join');
    assert.ok(!tools.includes('holdsport_decline'), 'HOLDSPORT_ENABLE_WRITE=join must NOT register holdsport_decline');
  } finally {
    await hsClient.close();
    await hsJoinServer.close();
  }

  const aulaAllServer = createServer({
    services: new Set(['aula']),
    includeUnconfigured: true,
    env: { AULA_ENABLE_WRITE: 'all' },
  });
  const [aCTx, aSTx] = InMemoryTransport.createLinkedPair();
  const aClient = new Client({ name: 'test-aula-all', version: '1.0.0' });
  await Promise.all([aulaAllServer.connect(aSTx), aClient.connect(aCTx)]);
  try {
    const tools = (await aClient.listTools()).tools.map((t) => t.name);
    for (const w of ['aula_report_sick', 'aula_set_pickup', 'aula_mark_read', 'aula_answer_invitation']) {
      assert.ok(tools.includes(w), `AULA_ENABLE_WRITE=all must register ${w}`);
    }
  } finally {
    await aClient.close();
    await aulaAllServer.close();
  }

  // 3. ENABLE_BANKING_* alias parity
  assert.equal(
    isPersonalServiceConfigured('bank', { ENABLE_BANKING_APP_ID: 'app-1', ENABLE_BANKING_PRIVATE_KEY_PATH: '/tmp/key.pem' }),
    true,
  );
  assert.equal(
    isPersonalServiceConfigured('bank', { ENABLEBANKING_APP_ID: 'app-1', ENABLEBANKING_PRIVATE_KEY_PATH: '/tmp/key.pem' }),
    true,
  );

  // 4. Affald word-boundary matching: "kabler" & "æble" must NOT match "ble" (Restaffald)
  const cableRes = sortDanishWaste('kabler');
  assert.ok(cableRes.length > 0 && cableRes[0]!.fraction.startsWith('Elektronikaffald'), `expected Elektronikaffald, got ${cableRes[0]?.fraction}`);
  const appleRes = sortDanishWaste('æble');
  assert.ok(appleRes.length > 0 && appleRes[0]!.fraction.startsWith('Madaffald'), `expected Madaffald, got ${appleRes[0]?.fraction}`);

  // 5. Elpriser nextHourLabel midnight date rollover
  assert.equal(nextHourLabel('2026-12-13T23:00:00'), '2026-12-14T00:00:00');
  assert.equal(nextHourLabel('2026-12-31T23:00:00'), '2027-01-01T00:00:00');

  // 6. Havneguide comma decimal depth & Storebælt FAQ false-positive wind guard & Bibliotek CQL quoting
  const havne = parseHavneguideHtml(
    `<html><script type="application/json" data-drupal-selector="drupal-settings-json">${JSON.stringify({
      havneguide: {
        filters: { data: { regioner: [{ id: 1, name: 'Fyn' }], faciliteter: [] } },
        harbors: {
          data: [{ id: 1, name: 'Test Havn', region_id: 1, depth: '2,5', lat: 55.3, lng: 10.4, facility_type_ids: [], url: '/havn/test-havn' }],
        },
      },
    })}</script></html>`,
  );
  assert.equal(havne[0]?.depthM, 2.5);

  const sb = parseStorebaeltHtml(
    '<html><body><div class="status">Broen er åben · Normal trafik</div><div class="faq">Ved blæst over 15 m/s frarådes kørsel med vindfølsomme køretøjer.</div></body></html>',
  );
  assert.doesNotMatch(sb.status, /vindfølsomme|frarådes/i);

  const cql = buildCqlQuery('rock and roll');
  assert.match(cql, /"and"/);

  // 7. CO2EmisProg uses YYYY-MM-DDTHH:MM (no seconds) and EnergiClient falls back to DT_C_01 when D03 top-200 has only commercial rows
  let co2Url = '';
  const co2Client = new ElpriserClient((async (u: string | URL) => {
    co2Url = String(u);
    return new Response(JSON.stringify({ records: [{ Minutes5DK: '2026-12-13T12:00:00', CO2Emission: 95 }] }), { status: 200 });
  }) as unknown as typeof fetch);
  const co2 = await co2Client.co2Prognosis('DK2', new Date('2026-12-13T11:05:00Z'));
  assert.match(co2Url, /start=2026-12-13T12%3A00(&|$)/);
  assert.equal(co2[0]?.gCo2, 95);

  const energiCalls: string[] = [];
  const energiClient = new EnergiClient((async (u: string | URL) => {
    const s = String(u);
    energiCalls.push(s);
    if (s.includes('Nettarif%20C') && s.includes('Radius')) {
      return new Response(
        JSON.stringify({
          records: [
            {
              ChargeOwner: 'Radius Elnet A/S',
              ChargeType: 'D03',
              ChargeTypeCode: 'DT_C_01',
              Note: 'Nettarif C',
              ValidFrom: '2026-10-01T00:00:00',
              ValidTo: '2027-01-01T00:00:00',
              Price1: 0.1062,
              Price18: 0.9556,
            },
          ],
        }),
        { status: 200 },
      );
    }
    if (s.includes('Note')) {
      return new Response(JSON.stringify({ records: [] }), { status: 200 });
    }
    return new Response(
      JSON.stringify({
        records: [
          {
            ChargeOwner: 'Custom Elnet A/S',
            ChargeType: 'D03',
            ChargeTypeCode: 'C_01',
            Note: 'Privat 0,4 kV',
            ValidFrom: '2026-10-01T00:00:00',
            ValidTo: '2027-04-01T00:00:00',
            Price1: 0.12,
            Price18: 0.85,
          },
        ],
      }),
      { status: 200 },
    );
  }) as unknown as typeof fetch);
  const tariff = await energiClient.lookupNettarif('Nordhavn', new Date('2026-12-13T11:00:00Z'));
  assert.equal(energiCalls.length, 1, 'Radius Nettarif C should resolve in a single DatahubPricelist request');
  assert.equal(tariff?.chargeTypeCode, 'DT_C_01');
  assert.equal(tariff?.note, 'Nettarif C');

  const customTariff = await energiClient.lookupNettarif('Custom Elnet A/S', new Date('2026-12-13T11:00:00Z'));
  assert.equal(energiCalls.length, 3, 'DSO with custom Note should fall back cleanly to unfiltered D03');
  assert.equal(customTariff?.note, 'Privat 0,4 kV');
});

test('audit regressions: local setup UI EN/DA civic preset, empty services guard, localized callback, and landing canonicalOrigin', async () => {
  const setupServer = createLocalSetupApp(0);
  await new Promise<void>((resolve) => setupServer.listen(0, '127.0.0.1', () => resolve()));
  const { port } = setupServer.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;
  try {
    // EN & DA local setup pages both include civic preset and Vary: Accept-Language
    const enRes = await fetch(`${base}/?lang=en`);
    assert.equal(enRes.status, 200);
    assert.match(enRes.headers.get('vary') ?? '', /Accept-Language/i);
    const enHtml = await enRes.text();
    assert.ok(enHtml.includes('data-local-preset="civic"'));
    assert.ok(enHtml.includes('Civic'));

    const daRes = await fetch(`${base}/?lang=da`);
    assert.equal(daRes.status, 200);
    assert.match(daRes.headers.get('vary') ?? '', /Accept-Language/i);
    const daHtml = await daRes.text();
    assert.ok(daHtml.includes('data-local-preset="civic"'));
    assert.ok(daHtml.includes('Samfund'));

    // Localized /callback/enablebanking errors in EN and DA
    const cbEn = await fetch(`${base}/callback/enablebanking?error=access_denied`, {
      headers: { 'accept-language': 'en-US,en;q=0.9' },
    });
    assert.equal(cbEn.status, 400);
    assert.match(cbEn.headers.get('vary') ?? '', /Accept-Language/i);
    const cbEnBody = await cbEn.text();
    assert.match(cbEnBody, /lang="en"/i);
    assert.match(cbEnBody, /Bank authorization was cancelled or failed/i);

    const cbDa = await fetch(`${base}/callback/enablebanking?error=access_denied`, {
      headers: { 'accept-language': 'da-DK,da;q=0.9' },
    });
    assert.equal(cbDa.status, 400);
    assert.match(cbDa.headers.get('vary') ?? '', /Accept-Language/i);
    const cbDaBody = await cbDa.text();
    assert.match(cbDaBody, /lang="da"/i);
    assert.match(cbDaBody, /annulleret|fejlede/i);

    // Reject empty services array on /api/setup/desktop
    const csrfMatch = enHtml.match(/const CSRF_TOKEN = "([a-f0-9]+)"/);
    assert.ok(csrfMatch?.[1]);
    const emptyRes = await fetch(`${base}/api/setup/desktop`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: base,
        'x-dk-csrf-token': csrfMatch[1],
      },
      body: JSON.stringify({ services: [] }),
    });
    assert.equal(emptyRes.status, 400);
  } finally {
    await new Promise<void>((resolve) => setupServer.close(() => resolve()));
  }

  // Landing page uses canonicalOrigin for /install.sh and includes updated tool lists in both EN & DA
  for (const lang of ['en', 'da'] as const) {
    const html = renderLandingHtml({
      mcpUrl: 'https://staging.example.dk/mcp',
      version: '0.2.0',
      lang,
      explicitLang: lang,
    });
    assert.ok(html.includes('curl -fsSL https://staging.example.dk/install.sh | sh'), `missing canonicalOrigin install.sh in ${lang}`);
    assert.ok(html.includes('dba_status') && html.includes('aula_download'), `missing updated modal tools in ${lang}`);
  }
});

test('facebook marketplace config is opt-in, write-gated, and never exposed on public server', async () => {
  const defaults = parseEnabledServices(undefined);
  assert.equal(defaults.has('facebook'), false);

  const viaList = parseEnabledServices('all,facebook');
  assert.equal(viaList.has('facebook'), true);
  assert.equal(viaList.has('dba'), true);

  const viaEnv = parseEnabledServices(undefined, { DK_ENABLE_FACEBOOK: '1' });
  assert.equal(viaEnv.has('facebook'), true);

  assert.equal(isWriteEnabled('facebook', {}), false);
  assert.equal(isWriteEnabled('facebook', { FACEBOOK_ENABLE_WRITE: '1' }), true);
  assert.equal(isWriteEnabled('facebook', { DK_ENABLE_WRITE: '1' }), true);

  // Public server must never register any fb_marketplace_* tool
  const publicTools = await listPublicToolNames();
  assert.ok(publicTools.every((t) => !t.startsWith('fb_marketplace_')));

  async function listFbTools(env: NodeJS.ProcessEnv): Promise<string[]> {
    const server = createServer({ env });
    const [c, s] = InMemoryTransport.createLinkedPair();
    await server.connect(s);
    const client = new Client({ name: 'test-fb-tools', version: '0.0.0' });
    await client.connect(c);
    try {
      const { tools } = await client.listTools();
      return tools
        .filter((t) => t.name.startsWith('fb_marketplace_'))
        .map((t) => t.name)
        .sort();
    } finally {
      await client.close();
      await server.close();
    }
  }

  // Local server without opt-in must not register fb_marketplace_* tools
  assert.deepEqual(await listFbTools({}), []);

  // Local server with DK_ENABLE_FACEBOOK=1 (read-only) registers the 6 read tools only
  assert.deepEqual(await listFbTools({ DK_ENABLE_FACEBOOK: '1' }), [
    'fb_marketplace_get_listing',
    'fb_marketplace_messages',
    'fb_marketplace_my_ads',
    'fb_marketplace_search',
    'fb_marketplace_status',
    'fb_marketplace_thread',
  ]);

  // Enabling FACEBOOK_ENABLE_WRITE=1 adds the 3 preview+confirm write tools
  assert.deepEqual(await listFbTools({ DK_ENABLE_FACEBOOK: '1', FACEBOOK_ENABLE_WRITE: '1' }), [
    'fb_marketplace_draft_ad',
    'fb_marketplace_get_listing',
    'fb_marketplace_mark_sold',
    'fb_marketplace_messages',
    'fb_marketplace_my_ads',
    'fb_marketplace_reply',
    'fb_marketplace_search',
    'fb_marketplace_status',
    'fb_marketplace_thread',
  ]);
});

test('facebook marketplace parser resolves Danish cities, guards URLs, and extracts listings from GraphQL & HTML JSON', () => {
  assert.equal(resolveDkCitySlug('København'), 'copenhagen');
  assert.equal(resolveDkCitySlug('Århus'), 'aarhus');
  assert.equal(resolveDkCitySlug('Helsingør'), 'helsingor');
  assert.equal(resolveDkCitySlug('Næstved'), 'naestved');
  assert.throws(() => resolveDkCitySlug('!'), /Invalid city name/i);

  const searchUrl = buildMarketplaceSearchUrl({
    query: 'ladcykel',
    city: 'København',
    minPrice: 2000,
    maxPrice: 15000,
    sort: 'price_asc',
    daysSinceListed: 7,
  });
  assert.equal(
    searchUrl,
    'https://www.facebook.com/marketplace/copenhagen/search/?query=ladcykel&minPrice=2000&maxPrice=15000&daysSinceListed=7&sortBy=price_ascend&exact=false',
  );

  assert.deepEqual(normalizeMarketplaceItemUrl('123456789012345'), {
    id: '123456789012345',
    url: 'https://www.facebook.com/marketplace/item/123456789012345/',
  });
  assert.deepEqual(
    normalizeMarketplaceItemUrl('https://www.facebook.com/marketplace/item/987654321098765/?ref=search&tracking=xyz'),
    {
      id: '987654321098765',
      url: 'https://www.facebook.com/marketplace/item/987654321098765/',
    },
  );
  assert.throws(() => normalizeMarketplaceItemUrl('https://evil.example/marketplace/item/1234567890/'), /non-Facebook/i);
  assert.throws(() => normalizeMarketplaceItemUrl('http://www.facebook.com/marketplace/item/1234567890/'), /non-HTTPS/i);
  assert.throws(() => normalizeMarketplaceItemUrl('https://www.facebook.com/groups/1234567890/'), /Expected a Facebook Marketplace listing URL/i);

  assert.equal(parsePriceAmount(undefined, 'kr. 12.500'), 12500);
  assert.equal(parsePriceAmount(undefined, '1.250 kr.'), 1250);
  assert.equal(parsePriceAmount(undefined, 'Gratis'), 0);
  assert.equal(formatFbCondition('used_good'), 'Brugt – god stand');
  assert.equal(formatFbCondition('used_like_new'), 'Brugt – som ny');
  assert.equal(formatFbCondition('new'), 'Ny');

  const gqlNdjson =
    'for (;;);{"data":{"marketplace_search":{"feed_units":{"edges":[{"node":{"listing":{"__typename":"GroupCommerceProductItem","id":"111111111111111","marketplace_listing_title":"Christiania ladcykel med el","listing_price":{"amount":"11500","formatted_amount":"kr. 11.500","currency":"DKK"},"location":{"reverse_geocode":{"city_page":{"display_name":"København N"}}},"is_sold":false,"is_pending":false,"delivery_types":["IN_PERSON"],"primary_listing_photo":{"image":{"uri":"https://scontent.example/bike.jpg"}}}}}]}}}}\n' +
    '{"data":{"extra":{"listing":{"id":"222222222222222","marketplace_listing_title":"Solgt cykel","listing_price":{"amount":"3000","formatted_amount":"kr. 3.000","currency":"DKK"},"is_sold":true,"listing_click_count":42}}}}';
  const html = `<html><body><script type="application/json">${JSON.stringify({
    require: [
      {
        listing: {
          id: '111111111111111',
          marketplace_listing_title: 'Christiania ladcykel med el',
          marketplace_listing_seller: { name: 'Anders' },
          redacted_description: { text: 'Velholdt el-ladcykel med kaleche og ekstra batteri.' },
          condition: 'used_like_new',
          strikethrough_price: { formatted_amount: 'kr. 13.000' },
          creation_time: 1765000000,
          listing_photos: [{ image: { uri: 'https://scontent.example/bike2.jpg' } }],
        },
      },
    ],
  })}</script></body></html>`;

  const payloads = [...parseGraphqlBody(gqlNdjson), ...extractJsonScripts(html)];
  const active = extractMarketplaceListings(payloads, { minPrice: 5000, maxPrice: 15000 });
  assert.equal(active.length, 1);
  assert.equal(active[0]!.id, '111111111111111');
  assert.equal(active[0]!.price, 11500);
  assert.equal(active[0]!.location, 'København N');
  assert.equal(active[0]!.sellerName, 'Anders');

  const withSold = extractMarketplaceListings(payloads, { includeSold: true });
  assert.equal(withSold.length, 2);

  const detail = extractMarketplaceListingDetail(payloads, '111111111111111');
  assert.ok(detail);
  assert.equal(detail.condition, 'Brugt – som ny');
  assert.equal(detail.previousPrice, 'kr. 13.000');
  assert.match(detail.description ?? '', /Velholdt el-ladcykel/);
  assert.equal(detail.photos.length, 2);

  const myAll = extractMySellingListings(payloads, { status: 'all' });
  assert.equal(myAll.length, 2);
  const mySold = extractMySellingListings(payloads, { status: 'sold' });
  assert.equal(mySold.length, 1);
  assert.equal(mySold[0]!.id, '222222222222222');
  assert.equal(mySold[0]!.clicks, 42);

  assert.equal(detectAccessBlock('https://www.facebook.com/login/?next=...', ''), 'login_wall');
  assert.equal(detectAccessBlock('https://www.facebook.com/checkpoint/123/', ''), 'checkpoint');
  assert.equal(detectAccessBlock('https://www.facebook.com/marketplace/', '<div>Log ind for at fortsætte</div>'), 'login_wall');
  assert.equal(detectAccessBlock('https://www.facebook.com/marketplace/copenhagen/search/', '<div>Listings</div>'), null);
});

test('FacebookMarketplaceClient handles Lookup mode, Full mode my_ads, and preview+confirm draft/mark_sold', async () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'dk-mcp-fb-test-'));
  const photoPath = join(tmpDir, 'bike.jpg');
  writeFileSync(photoPath, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]));
  let fetchCalls = 0;
  let draftCalls = 0;
  let markSoldCalls = 0;
  try {
    // Photo validation guards
    assert.deepEqual(validateLocalPhotoPaths([photoPath], statSync, resolve, extname), [resolve(photoPath)]);
    assert.throws(() => validateLocalPhotoPaths([join(tmpDir, 'missing.jpg')], statSync, resolve, extname), /not found/i);
    assert.throws(() => validateLocalPhotoPaths([join(tmpDir, 'script.sh')], statSync, resolve, extname), /Unsupported photo format/i);
    assert.throws(
      () => validateLocalPhotoPaths(Array.from({ length: 11 }, () => photoPath), statSync, resolve, extname),
      /at most 10 photos/i,
    );

    const env = { DK_FB_PROFILE_DIR: tmpDir };
    const client = new FacebookMarketplaceClient(env, {
      fetchPage: async (url, { mode }) => {
        fetchCalls++;
        if (url.includes('query=blocked')) {
          return {
            finalUrl: 'https://www.facebook.com/login/?next=marketplace',
            html: '<div>Log ind for at fortsætte</div>',
            graphqlPayloads: [],
            domFallbackListings: [],
            usedMode: mode,
          };
        }
        if (url.includes('/marketplace/you/selling')) {
          return {
            finalUrl: url,
            html: `<script type="application/json">${JSON.stringify({
              listing: {
                id: '777777777777777',
                marketplace_listing_title: 'Min brugte kaffemaskine',
                listing_price: { amount: '800', formatted_amount: '800 kr', currency: 'DKK' },
                is_sold: false,
                listing_click_count: 19,
              },
            })}</script>`,
            graphqlPayloads: [],
            domFallbackListings: [],
            usedMode: mode,
          };
        }
        return {
          finalUrl: url,
          html: `<script type="application/json">${JSON.stringify({
            listing: {
              id: '555555555555555',
              marketplace_listing_title: 'Nihola Family ladcykel',
              listing_price: { amount: '9500', formatted_amount: 'kr. 9.500', currency: 'DKK' },
              location: { reverse_geocode: { city: 'Aarhus' } },
              redacted_description: { text: 'Kører perfekt, ny kæde.' },
            },
          })}</script>`,
          graphqlPayloads: [],
          domFallbackListings: [],
          usedMode: mode,
        };
      },
      draftAd: async (input, validPhotos) => {
        draftCalls++;
        return {
          url: 'https://www.facebook.com/marketplace/create/item',
          filled: ['photos (1)', 'title', 'price', input.condition ? `condition (${input.condition})` : ''].filter(Boolean),
          needsManual: ['category (pick in browser)'],
          photoCount: validPhotos.length,
          windowOpen: true,
        };
      },
      markSold: async (id, url, action) => {
        markSoldCalls++;
        return { id, url, action, buttonClicked: 'Markér som solgt' };
      },
    });

    // Lookup mode works without any login profile
    const first = await callSingleTool(
      (s) => registerFacebookTools(s, client, { writeEnabled: true, env }),
      'fb_marketplace_search',
      { query: 'nihola', city: 'Aarhus' },
    );
    assert.match(first, /Nihola Family ladcykel/);
    assert.match(first, /kr\. 9\.500/);
    assert.match(first, /logged-out/);
    assert.equal(fetchCalls, 1);

    // Second identical search hits 5-minute cache
    const second = await callSingleTool(
      (s) => registerFacebookTools(s, client, { writeEnabled: true, env }),
      'fb_marketplace_search',
      { query: 'nihola', city: 'Aarhus' },
    );
    assert.match(second, /cached/);
    assert.equal(fetchCalls, 1);

    const detailOut = await callSingleTool(
      (s) => registerFacebookTools(s, client, { writeEnabled: true, env }),
      'fb_marketplace_get_listing',
      { urlOrId: '555555555555555' },
    );
    assert.match(detailOut, /Kører perfekt, ny kæde/);

    const blocked = await callSingleTool(
      (s) => registerFacebookTools(s, client, { writeEnabled: true, env }),
      'fb_marketplace_search',
      { query: 'blocked', city: 'København' },
    );
    assert.match(blocked, /login wall/i);
    assert.match(blocked, /dk-mcp login facebook/);

    // Full mode my_ads before login returns clear login hint
    const noProfile = await callSingleTool(
      (s) => registerFacebookTools(s, client, { writeEnabled: true, env }),
      'fb_marketplace_my_ads',
      {},
    );
    assert.match(noProfile, /dk-mcp login facebook/);

    // Simulate saved local profile marker (Full mode)
    writeFileSync(join(tmpDir, 'dk-mcp-profile.json'), JSON.stringify({ v: 1, savedAt: '2026-12-14T12:00:00Z' }));

    const myAds = await callSingleTool(
      (s) => registerFacebookTools(s, client, { writeEnabled: true, env }),
      'fb_marketplace_my_ads',
      { status: 'active' },
    );
    assert.match(myAds, /Min brugte kaffemaskine/);
    assert.match(myAds, /19 clicks/);

    // Draft ad previews without opening browser until confirm=true
    const draftPreview = await callSingleTool(
      (s) => registerFacebookTools(s, client, { writeEnabled: true, env }),
      'fb_marketplace_draft_ad',
      { title: 'Espressomaskine', price: 1200, condition: 'good', photos: [photoPath] },
    );
    assert.match(draftPreview, /PREVIEW, browser NOT opened/);
    assert.equal(draftCalls, 0);

    const draftConfirmed = await callSingleTool(
      (s) => registerFacebookTools(s, client, { writeEnabled: true, env }),
      'fb_marketplace_draft_ad',
      { title: 'Espressomaskine', price: 1200, condition: 'good', photos: [photoPath], confirm: true },
    );
    assert.match(draftConfirmed, /NOT published/);
    assert.match(draftConfirmed, /photos \(1\)/);
    assert.equal(draftCalls, 1);

    // Mark sold previews without clicking until confirm=true
    const soldPreview = await callSingleTool(
      (s) => registerFacebookTools(s, client, { writeEnabled: true, env }),
      'fb_marketplace_mark_sold',
      { urlOrId: '777777777777777', action: 'mark_sold' },
    );
    assert.match(soldPreview, /PREVIEW, nothing changed/);
    assert.equal(markSoldCalls, 0);

    const soldConfirmed = await callSingleTool(
      (s) => registerFacebookTools(s, client, { writeEnabled: true, env }),
      'fb_marketplace_mark_sold',
      { urlOrId: '777777777777777', action: 'mark_sold', confirm: true },
    );
    assert.match(soldConfirmed, /Markér som solgt/);
    assert.equal(markSoldCalls, 1);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Facebook Marketplace inbox parses threads/messages, detects E2EE PIN prompt, and gates reply behind confirm', async () => {
  assert.deepEqual(normalizeMessengerThreadUrl('888888888888888'), {
    threadId: '888888888888888',
    url: 'https://www.facebook.com/messages/t/888888888888888/',
  });
  assert.deepEqual(
    normalizeMessengerThreadUrl('https://www.facebook.com/messages/e2ee/t/999999999999999/?ref=marketplace'),
    {
      threadId: '999999999999999',
      url: 'https://www.facebook.com/messages/e2ee/t/999999999999999/',
    },
  );
  assert.throws(() => normalizeMessengerThreadUrl('https://evil.example/messages/t/888888888888888/'), /non-Facebook/i);
  assert.equal(detectMessengerPinPrompt('<div>Indtast din pinkode for at gendan chathistorik</div>'), true);
  assert.equal(detectMessengerPinPrompt('<div>Marketplace Inbox</div>'), false);

  const inboxPayload = [
    {
      thread_key: { thread_fbid: '888888888888888' },
      name: 'Mads · Lakering',
      unread_count: 1,
      updated_time_precise: '1765700000000',
      marketplace_thread_data: { listing: { marketplace_listing_title: 'Lakering' } },
      last_message: { nodes: [{ snippet: 'Er den stadig tilgængelig?' }] },
    },
    {
      thread_key: { thread_fbid: '888888888888889' },
      name: 'Sofie · Stol',
      folder: 'MARKETPLACE',
      unread_count: 0,
      last_message: { nodes: [{ snippet: 'Tak for handlen!' }] },
    },
    {
      // Personal family/friends chat — MUST be ignored by extractMarketplaceThreads
      thread_key: { thread_fbid: '1131234403659374' },
      name: 'Advent den 28 dec',
      folder: 'INBOX',
      unread_count: 3,
      last_message: { nodes: [{ snippet: 'Husk æbleskiver!' }] },
    },
  ];
  const allThreads = extractMarketplaceThreads(inboxPayload);
  assert.equal(allThreads.length, 2);
  assert.ok(!allThreads.some((t) => t.threadId === '1131234403659374'), 'personal chats must never leak into Marketplace inbox');
  const unreadThreads = extractMarketplaceThreads(inboxPayload, { unreadOnly: true });
  assert.equal(unreadThreads.length, 1);
  assert.equal(unreadThreads[0]!.threadId, '888888888888888');
  assert.equal(unreadThreads[0]!.listingTitle, 'Lakering');

  const msgPayload = [
    {
      message_id: 'm1',
      timestamp_precise: '1765700001000',
      message_sender: { name: 'Mads' },
      message: { text: 'Hej, er den stadig tilgængelig?' },
    },
    {
      message_id: 'm2',
      timestamp_precise: '1765700060000',
      message_sender: { name: 'Bram' },
      message: { text: 'Ja, den kan hentes i morgen!' },
    },
  ];
  const msgs = extractThreadMessages(msgPayload);
  assert.equal(msgs.length, 2);
  assert.equal(msgs[0]!.sender, 'Mads');
  assert.match(msgs[1]!.text, /hentes i morgen/);

  const tmpDir = mkdtempSync(join(tmpdir(), 'dk-mcp-fb-inbox-'));
  let replyCalls = 0;
  try {
    writeFileSync(join(tmpDir, 'dk-mcp-profile.json'), JSON.stringify({ v: 1, savedAt: '2026-12-14T12:00:00Z' }));
    const env = { DK_FB_PROFILE_DIR: tmpDir };
    const client = new FacebookMarketplaceClient(env, {
      fetchPage: async (url, { mode }) => {
        if (url.endsWith('/messages/')) {
          return {
            finalUrl: url,
            html: `<script type="application/json">${JSON.stringify(inboxPayload)}</script>`,
            graphqlPayloads: [],
            domFallbackListings: [],
            usedMode: mode,
          };
        }
        return {
          finalUrl: url,
          html: `<script type="application/json">${JSON.stringify(msgPayload)}</script>`,
          graphqlPayloads: [],
          domFallbackListings: [],
          usedMode: mode,
        };
      },
      replyToThread: async (threadId, url) => {
        replyCalls++;
        return { threadId, url, sent: true };
      },
    });

    const inboxOut = await callSingleTool(
      (s) => registerFacebookTools(s, client, { writeEnabled: true, env }),
      'fb_marketplace_messages',
      { unreadOnly: true },
    );
    assert.match(inboxOut, /Mads · Lakering/);
    assert.match(inboxOut, /UNREAD/);
    assert.match(inboxOut, /Er den stadig tilgængelig/);

    const threadOut = await callSingleTool(
      (s) => registerFacebookTools(s, client, { writeEnabled: true, env }),
      'fb_marketplace_thread',
      { threadIdOrUrl: '888888888888888' },
    );
    assert.match(threadOut, /Hej, er den stadig tilgængelig/);
    assert.match(threadOut, /hentes i morgen/);

    const replyPreview = await callSingleTool(
      (s) => registerFacebookTools(s, client, { writeEnabled: true, env }),
      'fb_marketplace_reply',
      { threadIdOrUrl: '888888888888888', message: 'Den er stadig ledig!' },
    );
    assert.match(replyPreview, /PREVIEW, nothing sent/);
    assert.equal(replyCalls, 0);

    const replyConfirmed = await callSingleTool(
      (s) => registerFacebookTools(s, client, { writeEnabled: true, env }),
      'fb_marketplace_reply',
      { threadIdOrUrl: '888888888888888', message: 'Den er stadig ledig!', confirm: true },
    );
    assert.match(replyConfirmed, /reply sent/i);
    assert.equal(replyCalls, 1);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('tradera module enforces URL/SSRF guards, auto-skips when unconfigured, converts SEK->DKK, and handles all 4 v4 endpoints', async () => {
  // 1. Parsers & SSRF guards
  assert.equal(parseTraderaItemId(567890), 567890);
  assert.equal(parseTraderaItemId('567890'), 567890);
  assert.equal(
    parseTraderaItemId('https://www.tradera.com/item/302424/6543210/royal-copenhagen-vase'),
    6543210,
  );
  assert.equal(parseTraderaItemId('https://www.tradera.com/item/7778889'), 7778889);
  assert.throws(() => parseTraderaItemId('https://evil.example/item/6543210'), /non-Tradera/i);
  assert.throws(() => parseTraderaItemId('http://www.tradera.com/item/6543210'), /HTTPS/i);

  assert.equal(stripTraderaHtml('<p>Fin <b>vas</b><br/>Skick: bra<script>alert(1)</script></p>'), 'Fin vas\nSkick: bra');
  assert.equal(normalizeTraderaTimestamp('2026-12-10T19:30:00+01:00'), '2026-12-10T19:30:00+01:00');
  assert.equal(normalizeTraderaTimestamp('2026-08-25T11:42:56.32'), '2026-08-25 11:42 SE');

  const stats = computePriceStats([500, 1000, 1200, 1500, 2000]);
  assert.deepEqual(stats, { count: 5, minSek: 500, p25Sek: 1000, medianSek: 1200, p75Sek: 1500, maxSek: 2000 });

  // 2. Config isolation: read-only, never public, auto-skipped locally unless TRADERA_APP_ID + TRADERA_APP_KEY set
  assert.equal(isPersonalServiceConfigured('tradera', {}), false);
  assert.equal(isPersonalServiceConfigured('tradera', { TRADERA_APP_ID: '1234', TRADERA_APP_KEY: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' }), true);
  assert.equal(isWriteEnabled('tradera', { DK_ENABLE_WRITE: '1' }), false);

  const pubTools = await listPublicToolNames();
  assert.ok(pubTools.every((t) => !t.startsWith('tradera_')), 'tradera must never register on public server');

  async function listTraderaTools(env: NodeJS.ProcessEnv): Promise<string[]> {
    const server = createServer({ env });
    const [c, s] = InMemoryTransport.createLinkedPair();
    await server.connect(s);
    const client = new Client({ name: 'test-tradera-tools', version: '0.0.0' });
    await client.connect(c);
    try {
      const { tools } = await client.listTools();
      return tools
        .filter((t) => t.name.startsWith('tradera_'))
        .map((t) => t.name)
        .sort();
    } finally {
      await client.close();
      await server.close();
    }
  }

  assert.deepEqual(await listTraderaTools({}), [], 'unconfigured tradera must auto-skip locally');
  assert.deepEqual(
    await listTraderaTools({ TRADERA_APP_ID: '1234', TRADERA_APP_KEY: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' }),
    ['tradera_categories', 'tradera_get_listing', 'tradera_search', 'tradera_sold_prices'],
  );

  // 3. Full mocked REST v4 client + SEK->DKK ValutaClient + header + caching + secret-safe error checks
  const seenHeaders: Array<{ url: string; method: string; appId: string | null; appKey: string | null }> = [];
  let searchHits = 0;
  const mockTraderaFetch = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    seenHeaders.push({
      url,
      method: init?.method ?? 'GET',
      appId: headers.get('x-app-id'),
      appKey: headers.get('x-app-key'),
    });

    if (url.includes('/v4/search/advanced')) {
      searchHits++;
      return new Response(
        JSON.stringify({
          totalNumberOfItems: 2,
          totalNumberOfPages: 1,
          items: [
            {
              id: 6543210,
              shortDescription: 'Royal Copenhagen Musselmalet Vase',
              itemUrl: 'https://www.tradera.com/item/302424/6543210/royal-copenhagen-vase',
              itemType: 'AuctionWithBuyItNow',
              maxBid: 1000,
              maxBidSpecified: true,
              buyItNowPrice: 1500,
              buyItNowPriceSpecified: true,
              totalBids: 4,
              endDate: '2026-12-20T18:00:00+01:00',
              sellerAlias: 'nordic_vintage',
            },
            {
              id: 6543211,
              shortDescription: 'Royal Copenhagen Kop',
              itemType: 'Auction',
              maxBid: 999999,
              maxBidSpecified: false,
              nextBid: 200,
              nextBidSpecified: true,
              endDate: '2026-12-21T12:00:00',
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    if (url.endsWith('/v4/items/6543210')) {
      return new Response(
        JSON.stringify({
          id: 6543210,
          shortDescription: 'Royal Copenhagen Musselmalet Vase',
          longDescription: '<p>Hel og fin <b>1. sortering</b></p>',
          categoryId: 302424,
          itemType: 'AuctionWithBuyItNow',
          maxBid: 1000,
          maxBidSpecified: true,
          buyItNowPrice: 1500,
          buyItNowPriceSpecified: true,
          totalBids: 4,
          endDate: '2026-12-20T18:00:00+01:00',
          seller: { id: 42, alias: 'nordic_vintage', totalRating: 488, city: 'Malmö' },
          attributeValues: { terms: [{ id: 1, name: 'Skick', values: ['Mycket gott skick'] }] },
          shippingOptions: [{ shippingProductName: 'PostNord', cost: 120 }],
          imageLinks: ['https://img.tradera.net/images/1.jpg'],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    if (url.includes('/v4/pricing/sold-items')) {
      return new Response(
        JSON.stringify({
          items: [
            { itemId: 111, title: 'Royal Copenhagen Vase #1', finalPrice: 800, bidCount: 5, endDate: '2026-11-10T12:00:00+01:00' },
            { itemId: 112, title: 'Royal Copenhagen Vase #2', finalPrice: 1000, bidCount: 8, endDate: '2026-11-20T12:00:00+01:00' },
            { itemId: 113, title: 'Royal Copenhagen Vase #3', finalPrice: 1200, bidCount: 11, endDate: '2026-12-01T12:00:00+01:00' },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    if (url.includes('/v4/pricing/suggestion')) {
      return new Response(
        JSON.stringify({ suggestedPrice: 1050, minPrice: 850, maxPrice: 1300 }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    if (url.endsWith('/v4/categories')) {
      return new Response(
        JSON.stringify([
          {
            id: 20,
            name: 'Hem & Hushåll',
            childCategories: [{ id: 302424, name: 'Porslin & Keramik', childCategories: [] }],
          },
        ]),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    return new Response(JSON.stringify({ error: { code: 'NotFound', message: 'No match' } }), { status: 404 });
  }) as unknown as typeof fetch;

  const mockValuta = new ValutaClient(
    (async () =>
      new Response(JSON.stringify({ date: '2026-12-15', base: 'SEK', rates: { DKK: 0.65 } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as unknown as typeof fetch,
  );

  const secretKey = '11111111-2222-3333-4444-555555555555';
  const tradera = new TraderaClient({ appId: 1234, appKey: secretKey, fetchImpl: mockTraderaFetch });

  const searchOut = await callSingleTool(
    (s) => registerTraderaTools(s, tradera, mockValuta),
    'tradera_search',
    { query: 'Royal Copenhagen', maxPriceSek: 2000, itemType: 'buy_now' },
  );
  assert.match(searchOut, /Royal Copenhagen Musselmalet Vase/);
  assert.match(searchOut, /1\.000 SEK \(~650 kr\.\)/);
  assert.match(searchOut, /Buy Now: 1\.500 SEK \(~975 kr\.\)/);
  assert.ok(!searchOut.includes('999.999'), 'maxBidSpecified=false must suppress meaningless maxBid');
  assert.match(searchOut, /From: 200 SEK \(~130 kr\.\)/);
  assert.equal(seenHeaders[0]!.appId, '1234');
  assert.equal(seenHeaders[0]!.appKey, secretKey);

  // Cache hit check on identical search
  await tradera.search({ query: 'Royal Copenhagen', maxPriceSek: 2000, itemType: 'buy_now', limit: 15, page: 1, sort: 'relevance', condition: 'all' });
  assert.equal(searchHits, 1, 'identical Tradera search should hit cache');

  const itemOut = await callSingleTool(
    (s) => registerTraderaTools(s, tradera, mockValuta),
    'tradera_get_listing',
    { idOrUrl: 'https://www.tradera.com/item/302424/6543210/royal-copenhagen-vase' },
  );
  assert.match(itemOut, /# Royal Copenhagen Musselmalet Vase/);
  assert.match(itemOut, /Mycket gott skick/);
  assert.match(itemOut, /PostNord \(120 SEK \(~78 kr\.\)\)/);
  assert.match(itemOut, /Hel og fin 1\. sortering/);

  const soldOut = await callSingleTool(
    (s) => registerTraderaTools(s, tradera, mockValuta),
    'tradera_sold_prices',
    { query: 'Royal Copenhagen', categoryId: 302424, includeSuggestion: true },
  );
  assert.match(soldOut, /Median: 1\.000 SEK \(~650 kr\.\)/);
  assert.match(soldOut, /Tradera official suggestion: 1\.050 SEK/);

  const catOut = await callSingleTool(
    (s) => registerTraderaTools(s, tradera, mockValuta),
    'tradera_categories',
    { query: 'porslin' },
  );
  assert.match(catOut, /\[302424\] Hem & Hushåll > Porslin & Keramik \(leaf\)/);

  // 429 & 401 errors must never leak appKey
  const errClient = new TraderaClient({
    appId: 1234,
    appKey: secretKey,
    fetchImpl: (async () =>
      new Response(JSON.stringify({ error: { code: 'TooManyRequests', message: 'Quota exceeded' } }), {
        status: 429,
      })) as unknown as typeof fetch,
  });
  await assert.rejects(
    () => errClient.getItem(123456),
    (err: unknown) =>
      err instanceof TraderaApiError &&
      err.isRateLimited &&
      !err.message.includes(secretKey),
  );

  // 4. Website (dkmcp.dk) EN + DA local account cards & modals include both Tradera and FB Marketplace
  const enHtml = renderLandingHtml({ version: '0.2.0', lang: 'en', explicitLang: 'en' });
  const daHtml = renderLandingHtml({ version: '0.2.0', lang: 'da', explicitLang: 'da' });
  assert.ok(enHtml.includes('data-service="tradera"') && enHtml.includes('Nordic auctions, Buy Now & sold prices in DKK'));
  assert.ok(enHtml.includes('data-service="facebook"') && enHtml.includes('FB Marketplace (beta)'));
  assert.ok(enHtml.includes('tradera_sold_prices') && enHtml.includes('fb_marketplace_search'));
  assert.ok(daHtml.includes('data-service="tradera"') && daHtml.includes('Nordiske auktioner, Køb Nu & solgte priser i DKK'));
  assert.ok(daHtml.includes('data-service="facebook"') && daHtml.includes('Lokal browsersøgning, annoncekladder'));
});

test('priser_mobil helpers parse DKK, storage, SSRF-safe URLs, and strict model-tier matching', () => {
  assert.equal(parseDkkAmount('16.742 kr.'), 16742);
  assert.equal(parseDkkAmount('17.999,-'), 17999);
  assert.equal(parseDkkAmount('-2.300,-'), -2300);
  assert.equal(parseDkkAmount('199,50 kr./md.'), 199.5);
  assert.equal(parseDkkAmount('ingen pris'), undefined);

  assert.equal(extractStorageLabel('Apple iPhone Duo 256GB Star White'), '256 GB');
  assert.equal(extractStorageLabel('iPhone 18 Pro 1 TB'), '1 TB');
  assert.equal(extractStorageLabel('Google Pixel 11'), undefined);

  // SSRF protection: only same-origin HTTPS links allowed
  assert.equal(resolveOperatorUrl('https://www.callme.dk', '/shop/apple/iphone-duo/'), 'https://www.callme.dk/shop/apple/iphone-duo/');
  assert.equal(resolveOperatorUrl('https://www.callme.dk', 'https://evil.example/shop/apple/'), undefined);
  assert.equal(resolveOperatorUrl('https://www.callme.dk', 'http://www.callme.dk/shop/apple/'), undefined);

  // Strict model-tier matching: never cross-match S26+ / Pro XL / accessories when base model is requested
  assert.ok(scoreDeviceMatch('Samsung Galaxy S26', 'Samsung Galaxy S26 256GB Black') > 0);
  assert.equal(scoreDeviceMatch('Samsung Galaxy S26', 'Samsung Galaxy S26+ 256GB White'), 0);
  assert.equal(scoreDeviceMatch('Samsung Galaxy S26', 'Samsung Galaxy S26 Plus 256GB White'), 0);
  assert.equal(scoreDeviceMatch('Samsung Galaxy S26', 'Samsung Galaxy S26 Ultra 256GB'), 0);
  assert.ok(scoreDeviceMatch('Pixel 11 Pro', 'Google Pixel 11 Pro 256GB') > 0);
  assert.equal(scoreDeviceMatch('Pixel 11 Pro', 'Google Pixel 11 Pro XL 256GB'), 0);
  assert.equal(scoreDeviceMatch('iPhone Duo', 'Apple AirPods 5 med abonnement'), 0);
  assert.ok(
    scoreDeviceMatch('iPhone Duo 256 GB', 'Apple iPhone Duo 256GB Star White') >
      scoreDeviceMatch('iPhone Duo 256 GB', 'Apple iPhone Duo 512GB Star White'),
  );
});

test('priser_mobil parses all 8 Danish operators, compares against standalone retail, and handles partial failures', async () => {
  const callmeCatalog = `<p><a href="/shop/apple/apple-mobiler/apple-iphone-duo/">Apple iPhone Duo</a></p>`;
  const callmeDef = JSON.stringify({
    displayName: 'Apple iPhone Duo 256GB Star White',
    hasBindingPeriod: true,
    inventoryStatus: { name: 'Varen er på lager' },
    price: {
      detailed: {
        details: {
          rows: [
            [{ property: 'Apple iPhone Duo 256GB Star White betal her og nu', value: '16.099 kr.' }],
            [{ property: 'Abonnement (6 x 99 kr.)', value: '594 kr.' }],
            [{ property: 'Oprettelse', value: '0 kr.' }, { property: 'Levering til posthus/pakkeshop', value: '49 kr.' }],
          ],
          total: { property: 'Mindstepris', value: '16.742 kr.' },
        },
      },
    },
    subscriptions: [
      {
        name: 'EU Fri tale + 200 GB - 6 mdr. til 99 kr./md herefter 149 kr./md.',
        bindingPeriod: 6,
        hasBindingPeriod: true,
        price: { originalPrice: { value: 149 }, productBasePrice: { value: 99 }, minimumPrice: { value: 16742 } },
      },
      {
        name: 'EU Fri tale + 500 GB - 6 mdr. til 119 kr./md herefter 169 kr./md.',
        bindingPeriod: 6,
        hasBindingPeriod: true,
        price: { originalPrice: { value: 169 }, productBasePrice: { value: 119 }, minimumPrice: { value: 16862 } },
      },
    ],
  }).replace(/"/g, '&quot;');
  const callmePdp = `<script type="application/ld+json">{"@type":"ProductGroup","brand":{"name":"Apple"},"hasVariant":[{"name":"Apple iPhone Duo 256GB Star White","additionalProperty":{"name":"Storage Capacity","value":"256 GB"},"offers":{"price":"16.099","availability":"https://schema.org/InStock"}}]}</script><div :default-variant="${callmeDef}"></div>`;

  const norlysCatalog = `<p><a href="/shop/apple/apple-mobiler/apple-iphone-duo/">Apple iPhone Duo</a></p>`;
  const norlysPdp = `<script type="application/json" data-vue-query-state>${JSON.stringify({
    queries: [
      {
        state: {
          data: {
            data: {
              offerings: [
                {
                  brand: 'Apple',
                  displayName: 'Apple iPhone Duo',
                  variants: [{ storageCapacity: '256', storageCapacityUnit: 'GB', color: 'Star White', isShowInStock: true }],
                },
              ],
              selectionPrice: {
                priceOverview: {
                  basePrice: { value: 17999 },
                  discountTotal: { value: 2200 },
                  monthlySubscriptionTotal: { value: 199 },
                  minimumPrice: { value: 17083 },
                  subscriptions: [{ name: 'Fri 100', bindingPeriod: 6, monthlyPrice: { value: 199 }, totalPrice: { value: 1194 } }],
                  paymentFees: [{ totalPrice: { value: 90 } }],
                  hardwareFees: [{ name: 'Apple iPhone Duo 256GB Star White betal her og nu', totalPrice: { value: 15799 } }],
                },
              },
            },
          },
        },
      },
    ],
  })}</script>`;

  const telenorCatalog = `<script type="application/ld+json">${JSON.stringify({
    '@type': 'CollectionPage',
    mainEntity: { itemListElement: [{ name: 'Apple iPhone Duo', Url: '/shop/mobil/apple/apple-iphone-duo-256gb-white/' }] },
  })}</script>`;
  const telenorPdp = `
    <script>${JSON.stringify([
      {
        deviceName: 'Apple iPhone Duo',
        identifyCode: 'apple-iphone-duo-256gb-white',
        prices: {
          devicePrice: '17.999,-',
          deviceDiscountFromContract: '-2.300,-',
          devicePriceWithDiscount: '15.699,-',
          totalMinimumPrice: '17.433,-',
          subscriptionMonthlyPrice: '289,-',
          subscriptionCommitmentPeriod: 6,
        },
      },
    ])}</script>
    <script>${JSON.stringify({
      subscriptions: [
        {
          identifyCode: 'apple-iphone-duo-256gb-white',
          atlSubscriptionGroups: [
            {
              groupName: 'Til alle',
              subscriptionVms: [
                { subscriptionNameHeader: '120 GB', subscriptionNameBody: '+ Fri tale', subscriptionPrice: '239,- /md', discountWithSubscription: '2.000,-', signUpFeePrice: '0,-' },
                { subscriptionNameHeader: 'Fri Data', subscriptionNameBody: '+ Fri tale', subscriptionPrice: '289,- /md', discountWithSubscription: '2.300,-', signUpFeePrice: '0,-' },
              ],
            },
            {
              groupName: 'Til børn',
              subscriptionVms: [
                { subscriptionNameHeader: '5 GB', subscriptionNameBody: '+ Fri tale (U13)', subscriptionPrice: '99,- /md', discountWithSubscription: '1.400,-', signUpFeePrice: '0,-' },
              ],
            },
          ],
        },
      ],
    })}</script>`;

  const youseePayload = JSON.stringify({
    products: [
      {
        name: 'iPhone Duo',
        brand: 'Apple',
        url: 'https://yousee.dk/shop/mobiltelefoner/apple/iphone-duo',
        originalOfferingDisplayName: 'iPhone Duo 256GB Star White',
        defaultOfferingOptions: { memory: '256 GB' },
        plan: { id: 'plan-fri', name: 'Fri Data Mobil' },
        pricingMatrix: {
          'plan-fri': {
            null: {
              device: { nrc: { value: 15399, discount: 2600, valueWithoutDiscount: 17999 } },
              plan: { mrc: { value: 299 } },
              oneTimeTotal: { value: 0 },
              minPrice: 17193,
              commitmentPeriod: 6,
            },
          },
          null: { null: { device: { nrc: { value: 17999 } } } },
        },
      },
    ],
  });
  const youseeHtml = `<script>window.portal.initialState.productsList = { x: JSON.parse(${JSON.stringify(youseePayload)}) };</script>`;

  const treHtml = `<script>window.APOLLO_CONSUMER_STATE = ${JSON.stringify({
    'VariantOffering:4_1_2': { price: { sellingPrice: 15699, minimumPrice: 17439, reductionAmount: 2300 } },
    'VariantV4:4_1_2': { name: 'iPhone Duo', size: '256 GB', offering: { __ref: 'VariantOffering:4_1_2' } },
    'LegacyListPageDevice:4_1_2': { name: 'iPhone Duo', brand: 'Apple', slug: 'iphone-duo', variants: [{ __ref: 'VariantV4:4_1_2' }] },
  })};</script>`;

  const cbbHtml = `<script>self.__next_f.push([1,"\\"legalText\\":\\"Min. pris i 6 mdr.: 17.713 kr. inkl. abonnement med Fri Data og oprettelse.\\",\\"mainTitle\\":\\"iPhone Duo\\",\\"buttonText\\":\\"Læs mere\\",\\"teaserText\\":\\"Fra kun 16.339 kr.\\""]);</script><h2><span>iPhone Duo</span></h2><p><span>Fra kun 16.339 kr.</span></p></div><a href="/shop/mobiltelefoner/apple/iphone-duo">Læs mere</a>`;

  const telmoreHtml = `<div class="col-md-6 col-12"><span class="gray--text">Apple</span><strong class="h4">iPhone Duo</strong><span class="tlm-product-list-card__price">15.999</span><span>Mobilrabat: 2.000 kr.</span><a href="/shop/mobiltelefoner/apple/iphone-duo-star-white-256gb">Se mere</a><span>Mindstepris: 17.793 kr.</span></div>`;

  const oisterHtml = `<a href="/kundeshop/mobiler/apple/iphone-duo-256gb/">iPhone Duo</a><script>var p=[{"name":"iPhone Duo 256GB Star White","id":"7578","price":"18000.00","originalPrice":null,"brand":"Apple"}];</script>`;

  // Verify each standalone parser directly
  assert.equal(parseCallMeCatalog(callmeCatalog).length, 1);
  assert.equal(parseCallMePdp(callmePdp, 'https://www.callme.dk/shop/apple/apple-mobiler/apple-iphone-duo/', '256 GB')?.minimumTotalDkk, 16742);
  assert.equal(parseNorlysCatalog(norlysCatalog).length, 1);
  assert.equal(parseNorlysPdp(norlysPdp, 'https://shop.norlys.dk/shop/apple/apple-mobiler/apple-iphone-duo/', '256 GB')?.minimumTotalDkk, 17083);
  assert.equal(parseTelenorCatalog(telenorCatalog).length, 1);
  const tnOffer = parseTelenorPdp(telenorPdp, 'https://www.telenor.dk/shop/mobil/apple/apple-iphone-duo-256gb-white/', '256 GB');
  assert.equal(tnOffer?.minimumTotalDkk, 17433);
  assert.equal(tnOffer?.planName, '120 GB + Fri tale', 'should exclude U13 children plans and prefer lower monthly plan on tie');
  assert.equal(parseYouSeeCatalog(youseeHtml)[0]?.minimumTotalDkk, 17193);
  assert.equal(parseTreCatalog(treHtml)[0]?.minimumTotalDkk, 17439);
  assert.equal(parseCbbCatalog(cbbHtml)[0]?.minimumTotalDkk, 17713);
  assert.equal(parseTelmoreCatalog(telmoreHtml)[0]?.minimumTotalDkk, 17793);
  assert.equal(parseOisterCatalog(oisterHtml)[0]?.url, 'https://www.oister.dk/kundeshop/mobiler/apple/iphone-duo-256gb/');

  // End-to-end priser_mobil MCP tool call across all 8 operators + Prisjagt retail comparison
  const mockMobilFetch = (async (input: string | URL) => {
    const url = String(input);
    if (url === 'https://www.callme.dk/webshop/mobiler/') return new Response(callmeCatalog, { status: 200 });
    if (url.startsWith('https://www.callme.dk/shop/')) return new Response(callmePdp, { status: 200 });
    if (url === 'https://shop.norlys.dk/privat/webshop/mobiler/') return new Response(norlysCatalog, { status: 200 });
    if (url.startsWith('https://shop.norlys.dk/shop/')) return new Response(norlysPdp, { status: 200 });
    if (url === 'https://www.telenor.dk/shop/mobiler/') return new Response(telenorCatalog, { status: 200 });
    if (url.startsWith('https://www.telenor.dk/shop/mobil/')) return new Response(telenorPdp, { status: 200 });
    if (url === 'https://yousee.dk/shop/mobiltelefoner') return new Response(youseeHtml, { status: 200 });
    if (url === 'https://www.3.dk/shop/mobiler/') return new Response(treHtml, { status: 200 });
    if (url === 'https://www.cbb.dk/shop/mobiltelefoner/') return new Response(cbbHtml, { status: 200 });
    if (url === 'https://www.telmore.dk/shop/mobiltelefoner') return new Response(telmoreHtml, { status: 200 });
    if (url === 'https://www.oister.dk/mobiler/') return new Response(oisterHtml, { status: 200 });
    throw new Error(`Unexpected mobil URL: ${url}`);
  }) as unknown as typeof fetch;

  const mockRetailFetch = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === 'https://prisjagt.dk/_internal/bff') {
      const body = JSON.parse(String(init?.body ?? '{}')) as { query?: string };
      if (body.query?.includes('SearchProducts')) {
        return new Response(
          JSON.stringify({
            data: {
              newSearch: {
                results: {
                  products: {
                    nodes: [
                      {
                        __typename: 'Product',
                        productId: 17193119,
                        name: 'Apple iPhone Duo 256GB',
                        pathName: '/product.php?p=17193119',
                        priceSummary: { regular: 17990 },
                      },
                    ],
                  },
                },
              },
            },
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          data: {
            product: {
              id: 17193119,
              name: 'Apple iPhone Duo 256GB',
              pathName: '/product.php?p=17193119',
              priceSummary: { regular: 17990 },
              prices: {
                nodes: [
                  {
                    store: { name: 'Proshop' },
                    price: { exclShipping: 17990, inclShipping: 17990 },
                    stock: { status: 'in_stock', statusText: 'På lager' },
                    externalUri: 'https://www.proshop.dk/iphone-duo',
                  },
                ],
              },
            },
          },
        }),
        { status: 200 },
      );
    }
    throw new Error(`Unexpected retail URL: ${url}`);
  }) as unknown as typeof fetch;

  const retailClient = new PriserClient(mockRetailFetch);
  const mobilClient = new MobilPriserClient(mockMobilFetch);

  const out = await callSingleTool(
    (s) => registerPriserTools(s, retailClient, mobilClient),
    'priser_mobil',
    { query: 'iPhone Duo 256 GB' },
  );
  assert.match(out, /\| Call me \|.*16\.099,00 kr\..*99 kr\.\/md\. \(herefter 149 kr\.\/md\.\).*6 mdr\. \| \*\*16\.742,00 kr\.\*\*/);
  assert.match(out, /\| Norlys \|.*15\.799,00 kr\..*Fri 100.*17\.083,00 kr\./);
  assert.match(out, /\| YouSee \|.*15\.399,00 kr\..*Fri Data Mobil.*17\.193,00 kr\./);
  assert.match(out, /\| Telenor \|.*15\.999,00 kr\..*120 GB \+ Fri tale.*17\.433,00 kr\./);
  assert.match(out, /\| 3 \|.*15\.699,00 kr\..*17\.439,00 kr\./);
  assert.match(out, /\| CBB Mobil \|.*16\.339,00 kr\..*17\.713,00 kr\./);
  assert.match(out, /\| Telmore \|.*15\.999,00 kr\..*17\.793,00 kr\./);
  assert.match(out, /\| OiSTER \|.*18\.000,00 kr\./);
  assert.match(out, /\| Proshop \(uden abn\.\) \|.*17\.990,00 kr\./);
  assert.match(out, /sparer \*\*1\.248,00 kr\.\*\*/);
  assert.ok(out.indexOf('| Call me |') < out.indexOf('| Norlys |') && out.indexOf('| Norlys |') < out.indexOf('| YouSee |'));

  // Partial operator failure resilience
  const flakyMobil = new MobilPriserClient((async (input: string | URL) => {
    const url = String(input);
    if (url.includes('telenor.dk')) return new Response('unavailable', { status: 503 });
    return mockMobilFetch(input);
  }) as unknown as typeof fetch);
  const partialRes = await flakyMobil.search('iPhone Duo 256 GB', { operators: ['callme', 'telenor'] });
  assert.equal(partialRes.offers.length, 1);
  assert.equal(partialRes.offers[0]?.operator, 'callme');
  assert.match(partialRes.operatorErrors.telenor ?? '', /503/);
});

test('hidden seasonal schedule picks timely Danish flows year-round without leaking raw MM-DD dates to UI', () => {
  // Year-wrap helper checks
  assert.equal(isDateInSeasonWindow('12-19', '12-19', '01-25'), true);
  assert.equal(isDateInSeasonWindow('12-31', '12-19', '01-25'), true);
  assert.equal(isDateInSeasonWindow('01-01', '12-19', '01-25'), true);
  assert.equal(isDateInSeasonWindow('01-25', '12-19', '01-25'), true);
  assert.equal(isDateInSeasonWindow('01-26', '12-19', '01-25'), false);
  assert.equal(isDateInSeasonWindow('12-18', '12-19', '01-25'), false);
  assert.equal(isDateInSeasonWindow('03-15', '03-01', '04-15'), true);
  assert.equal(isDateInSeasonWindow('04-16', '03-01', '04-15'), false);

  const allKeys = Object.keys(WORKFLOW_SEASONS);
  assert.equal(getCopenhagenMmDd(new Date('2026-12-19T12:00:00Z')), '12-19');

  const seasonChecks: Array<[string, string, string, string, string]> = [
    ['2026-12-19T12:00:00Z', 'sale_deal_check', 'phone_deal_check', 'Post-Christmas &amp; January sales', 'Jule- &amp; januarudsalg'],
    ['2027-01-10T12:00:00Z', 'sale_deal_check', 'phone_deal_check', 'Post-Christmas &amp; January sales', 'Jule- &amp; januarudsalg'],
    ['2026-02-05T12:00:00Z', 'home_energy_audit', 'winter_swim_check', 'Winter peak tariffs', 'Vinterens spidslast-tariffer'],
    ['2026-03-20T12:00:00Z', 'home_check', 'ev_buyer_check', 'Spring housing market', 'Forårets boligmarked'],
    ['2026-05-10T12:00:00Z', 'summerhouse_check', 'shelter_trip', 'Summerhouse peak season', 'Højsæson for sommerhuse'],
    ['2026-06-22T12:00:00Z', 'sale_deal_check', 'sail_harbour_plan', 'Danish summer sales', 'Sommersalg i Danmark'],
    ['2026-08-01T12:00:00Z', 'tenant_rights_check', 'moving_home_dk', 'Student housing &amp; leases', 'Studiestart &amp; lejebolig'],
    ['2026-09-20T12:00:00Z', 'phone_deal_check', 'foraging_and_wildlife', 'Autumn phone launches', 'Efterårets nye mobiler'],
    ['2026-10-18T12:00:00Z', 'smart_power_plan', 'local_community_pulse', 'Winter grid tariff active', 'Vintertarifferne er startet'],
    ['2026-11-25T12:00:00Z', 'sale_deal_check', 'phone_deal_check', 'Black Week &amp; Christmas gifts', 'Black Week &amp; julegaver'],
  ];

  for (const [iso, expectedTop, expectedSecond, expectedTagEn, expectedTagDa] of seasonChecks) {
    const now = new Date(iso);
    const picks = pickSeasonalFlows(allKeys, now, 3);
    assert.ok(picks.length >= 2, `expected at least 2 seasonal picks for ${iso}`);
    assert.equal(picks[0]?.key, expectedTop, `wrong top seasonal pick for ${iso}`);
    assert.ok(
      picks.slice(1).some((p) => p.key === expectedSecond),
      `expected ${expectedSecond} in secondary picks for ${iso}, got ${picks.map((p) => p.key).join(', ')}`,
    );

    const enHtml = renderLandingHtml({ version: '1.0.0', lang: 'en', explicitLang: 'en', now });
    assert.match(enHtml, /id="flowFeatured"/);
    assert.match(enHtml, new RegExp(`data-workflow="${expectedTop}"`));
    assert.ok(enHtml.includes(expectedTagEn), `missing EN seasonal tag "${expectedTagEn}" for ${iso}`);
    assert.doesNotMatch(enHtml, /"start":\s*"12-19"|"end":\s*"01-25"/, 'raw seasonal MM-DD dates must stay hidden from landing HTML');

    const daHtml = renderLandingHtml({ version: '1.0.0', lang: 'da', explicitLang: 'da', now });
    assert.match(daHtml, /id="flowFeatured"/);
    assert.ok(daHtml.includes(expectedTagDa), `missing DA seasonal tag "${expectedTagDa}" for ${iso}`);
    assert.doesNotMatch(daHtml, /"start":\s*"12-19"|"end":\s*"01-25"/, 'raw seasonal MM-DD dates must stay hidden from Danish landing HTML');
  }

  // Every calendar day of a full leap year resolves at least 1 featured flow
  for (let m = 0; m < 12; m++) {
    for (let d = 1; d <= 28; d++) {
      const picks = pickSeasonalFlows(allKeys, new Date(Date.UTC(2026, m, d, 12, 0, 0)), 3);
      assert.ok(picks.length >= 1, `no seasonal flow matched for 2026-${m + 1}-${d}`);
    }
  }
});




