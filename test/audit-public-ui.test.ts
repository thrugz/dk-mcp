import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ALL_SERVICES, DEFAULT_SERVICES } from '../src/core/config.js';
import { pickSeasonalFlows } from '../src/ui/flow-seasons.js';
import { renderLandingPage } from '../src/ui/landing.js';
import { createLocalSetupApp } from '../src/ui/local-setup.js';
import { AdresserClient, DAR_UUID_RE } from '../src/modules/adresser/client.js';
import { sortDanishWaste } from '../src/modules/affald/client.js';
import { registerAffaldTools } from '../src/modules/affald/tools.js';
import { resolveDanishSpeciesName } from '../src/modules/arter/client.js';
import { AuktionerClient } from '../src/modules/auktioner/client.js';
import { BibliotekClient, buildCqlQuery } from '../src/modules/bibliotek/client.js';
import { BoligClient, normalizeAddressTypes, parseRentalMarketStats } from '../src/modules/bolig/client.js';
import { BroerClient, parseStorebaeltHtml } from '../src/modules/broer/client.js';
import { CvrClient } from '../src/modules/cvr/client.js';
import { DommeClient, DOMME_CASE_ID_RE } from '../src/modules/domme/client.js';
import { DrNewsClient } from '../src/modules/dr/client.js';
import { DstClient, expandDstQueryGroups } from '../src/modules/dst/client.js';
import { registerDstTools } from '../src/modules/dst/tools.js';
import { ElpriserClient, findCheapestWindow } from '../src/modules/elpriser/client.js';
import { EnergiClient, resolveDsoName } from '../src/modules/energi/client.js';
import {
  decodeSmileyXmlEntities,
  FindSmileyClient,
  parseSmileyRow,
  parseSmileyXmlStream,
} from '../src/modules/findsmiley/client.js';
import { FolketingetClient } from '../src/modules/folketinget/client.js';
import { assertPublicGgListingUrl, GulogGratisClient } from '../src/modules/guloggratis/client.js';
import { registerHavTools } from '../src/modules/hav/tools.js';
import { HavneClient } from '../src/modules/havne/client.js';
import { KalenderClient } from '../src/modules/kalender/tools.js';
import { extractLoveXmlTitle, LoveClient, normalizeLoveSection } from '../src/modules/love/client.js';
import { registerLoveTools } from '../src/modules/love/tools.js';
import { MedicinClient } from '../src/modules/medicin/client.js';
import { MobilPriserClient, parseCallMePdp, parseDkkAmount } from '../src/modules/priser/mobil.js';
import { PriserClient } from '../src/modules/priser/client.js';
import { registerPriserTools } from '../src/modules/priser/tools.js';
import { RemaClient } from '../src/modules/rema/tools.js';
import { StatstidendeClient } from '../src/modules/statstidende/client.js';
import { decodeNuxtData, normalizeFeature, SvoemmehalClient } from '../src/modules/svoemmehal/client.js';
import { resolveDkCity, TilbudClient } from '../src/modules/tilbud/client.js';
import { sanitizeTraderaUrl } from '../src/modules/tradera/client.js';
import { UdbudClient } from '../src/modules/udbud/client.js';
import { resolveTypes, UdinaturenClient } from '../src/modules/udinaturen/client.js';
import { ValutaClient } from '../src/modules/valuta/tools.js';
import { VejrClient } from '../src/modules/vejr/client.js';

// ---------------------------------------------------------------------------
// 1. Web UI & i18n regression tests (M12, M13, M14)
// ---------------------------------------------------------------------------

test('landing UI: escapes version in EN & DA footerLeftHtml, removes duplicate renderWorkflowGrid, and guards clipboard', () => {
  const xssVersion = '0.2.0<img src=x onerror=alert(1)>';
  for (const lang of ['en', 'da'] as const) {
    const { html } = renderLandingPage({
      lang,
      mcpUrl: 'https://dkmcp.dk/mcp',
      version: xssVersion,
    });
    assert.ok(!html.includes('<img src=x onerror=alert(1)>'), `raw HTML leaked in ${lang} landing page`);
    assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'), `escaped version missing in ${lang} landing page`);
  }

  const { html } = renderLandingPage({ lang: 'en', mcpUrl: 'https://dkmcp.dk/mcp', version: '0.2.0' });
  const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? '';
  assert.ok(script.length > 0, 'missing landing inline script');
  new Function(script);

  const applyLangBody = script.match(/function applyLang\(next\) \{([\s\S]*?)\n    \}/)?.[1] ?? '';
  const gridCalls = applyLangBody.match(/renderWorkflowGrid\(\)/g) ?? [];
  assert.equal(gridCalls.length, 1, `expected 1 renderWorkflowGrid() call in applyLang, found ${gridCalls.length}`);

  assert.match(script, /navigator\.clipboard\.writeText\(text\)\.then\([\s\S]*?\)\.catch\(/);
});

test('landing UI: inline script executes with ?lang=da-DK without TDZ ReferenceError', () => {
  const { html } = renderLandingPage({ lang: 'en', mcpUrl: 'https://dkmcp.dk/mcp', version: '0.2.0' });
  const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? '';
  assert.ok(script.length > 0);

  const makeEl = (): Record<string, unknown> => {
    const attrs = new Map<string, string>();
    const classes = new Set<string>();
    const el: Record<string, unknown> = {
      style: {},
      textContent: '',
      innerHTML: '',
      hidden: false,
      value: '',
      checked: false,
      children: [],
      offsetWidth: 100,
      offsetLeft: 0,
      clientWidth: 300,
      scrollLeft: 0,
      classList: {
        add: (c: string) => classes.add(c),
        remove: (c: string) => classes.delete(c),
        toggle: (c: string, force?: boolean) =>
          force === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : force ? classes.add(c) : classes.delete(c),
        contains: (c: string) => classes.has(c),
      },
      getAttribute: (k: string) => attrs.get(k) ?? null,
      setAttribute: (k: string, v: string) => attrs.set(k, String(v)),
      removeAttribute: (k: string) => attrs.delete(k),
      appendChild: (child: unknown) => {
        (el.children as unknown[]).push(child);
        return child;
      },
      addEventListener: () => {},
      querySelector: () => null,
      querySelectorAll: () => [],
      closest: () => null,
      contains: () => false,
      matches: () => false,
      scrollTo: () => {},
    };
    return el;
  };

  const els = new Map<string, Record<string, unknown>>();
  const getEl = (id: string) => {
    if (!els.has(id)) els.set(id, makeEl());
    return els.get(id)!;
  };

  const fakeDoc = {
    documentElement: { lang: 'en' },
    title: '',
    hidden: true,
    activeElement: null,
    getElementById: (id: string) => getEl(id),
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => makeEl(),
    createDocumentFragment: () => makeEl(),
    createTextNode: (t: string) => ({ textContent: t }),
    addEventListener: () => {},
  };
  const fakeWindow = {
    matchMedia: () => ({ matches: true }),
    addEventListener: () => {},
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    requestAnimationFrame: () => 0,
    location: { search: '?lang=da-DK', origin: 'https://dkmcp.dk', pathname: '/' },
  };
  const fakeLocalStorage = { getItem: () => null, setItem: () => {} };
  const fakeNavigator = {
    languages: ['en-US'],
    language: 'en-US',
    clipboard: { writeText: () => Promise.reject(new Error('denied')) },
  };

  const runner = new Function(
    'window',
    'document',
    'location',
    'localStorage',
    'navigator',
    'fetch',
    'setTimeout',
    'clearTimeout',
    'setInterval',
    'clearInterval',
    'requestAnimationFrame',
    'Element',
    script,
  );
  assert.doesNotThrow(() => {
    runner(
      fakeWindow,
      fakeDoc,
      fakeWindow.location,
      fakeLocalStorage,
      fakeNavigator,
      () => Promise.resolve({ ok: false, json: async () => ({}), text: async () => '' }),
      () => 0,
      () => {},
      () => 0,
      () => {},
      () => 0,
      class {},
    );
  });
  assert.equal(fakeDoc.documentElement.lang, 'da');
});

test('flow-seasons: covers Leap Day (Feb 29) and falls back when no window matches', () => {
  const allKeys = ['home_energy_audit', 'winter_swim_check', 'sale_deal_check', 'home_check'];
  const leapDay = new Date(Date.UTC(2024, 1, 29, 12, 0, 0));
  const leapPicks = pickSeasonalFlows(allKeys, leapDay, 3);
  const leapKeys = leapPicks.map((p) => p.key);
  assert.ok(leapKeys.includes('home_energy_audit'));
  assert.ok(leapKeys.includes('winter_swim_check'));

  const offSeasonDate = new Date(Date.UTC(2026, 3, 10, 12, 0, 0));
  const fallbackSale = pickSeasonalFlows(['sale_deal_check', 'custom_unscheduled'], offSeasonDate, 3);
  assert.equal(fallbackSale.length, 1);
  assert.equal(fallbackSale[0]?.key, 'sale_deal_check');

  const fallbackFirst = pickSeasonalFlows(['custom_only'], offSeasonDate, 3);
  assert.equal(fallbackFirst.length, 1);
  assert.equal(fallbackFirst[0]?.key, 'custom_only');
  assert.ok(fallbackFirst[0]?.window.tagEn && fallbackFirst[0]?.window.tagDa);

  assert.deepEqual(pickSeasonalFlows([], offSeasonDate, 3), []);
});

test('local-setup UI: dynamic EN/DA counts, strict /api/setup/desktop validation, bank vault error preservation, and prototype-safe routes', async () => {
  const server = createLocalSetupApp(0);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;
  try {
    const enHtml = await (await fetch(`${base}/?lang=en-US`)).text();
    assert.match(enHtml, new RegExp(`all ${ALL_SERVICES.length} DK-MCP modules`));
    assert.match(enHtml, new RegExp(`All ${DEFAULT_SERVICES.length} \\(Compact · 2 tools\\)`));
    assert.match(enHtml, new RegExp(`id="localBudgetStats">${DEFAULT_SERVICES.length} modules`));
    assert.ok(!enHtml.includes('all 39 DK-MCP modules'));

    const daHtml = await (await fetch(`${base}/?lang=da-DK`)).text();
    assert.match(daHtml, new RegExp(`alle ${ALL_SERVICES.length} DK-MCP-moduler`));
    assert.match(daHtml, new RegExp(`Alle ${DEFAULT_SERVICES.length} \\(Kompakt · 2 værktøjer\\)`));
    assert.ok(!daHtml.includes('alle 39 DK-MCP-moduler'));

    const script = enHtml.match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? '';
    new Function(script);
    assert.match(script, /grid\.removeAttribute\('data-i18n'\)/);
    assert.match(script, /q\.startsWith\('da-'\)/);
    assert.match(script, /q\.startsWith\('en-'\)/);
    const csrfToken = script.match(/const CSRF_TOKEN = "([0-9a-f]+)"/)?.[1];
    assert.ok(csrfToken, 'missing CSRF_TOKEN in local setup script');

    const protoRes = await fetch(`${base}/toString`);
    assert.equal(protoRes.status, 404);

    const badSvcRes = await fetch(`${base}/api/setup/desktop`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-dk-csrf-token': csrfToken,
      },
      body: JSON.stringify({ services: ['elpriser', 'nonexistent_module'] }),
    });
    assert.equal(badSvcRes.status, 400);
    const badSvcJson = (await badSvcRes.json()) as { ok: boolean; error: string };
    assert.equal(badSvcJson.ok, false);
    assert.match(badSvcJson.error, /nonexistent_module/);

    const nonArrRes = await fetch(`${base}/api/setup/desktop`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-dk-csrf-token': csrfToken,
      },
      body: JSON.stringify({ services: 'elpriser' }),
    });
    assert.equal(nonArrRes.status, 400);

    const tmpDir = mkdtempSync(join(tmpdir(), 'dk-mcp-bank-corrupt-'));
    const prevDir = process.env.DK_MCP_DIR;
    const prevKey = process.env.DK_BANK_KEY;
    const prevFetch = globalThis.fetch;
    try {
      process.env.DK_MCP_DIR = tmpDir;
      process.env.DK_BANK_KEY = 'a'.repeat(64);
      writeFileSync(join(tmpDir, 'bank.enc'), Buffer.from('corrupt-vault-bytes'));

      const { privateKey } = generateKeyPairSync('rsa', {
        modulusLength: 2048,
        privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
        publicKeyEncoding: { type: 'spki', format: 'pem' },
      });

      globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (urlStr.startsWith('https://api.enablebanking.com/')) {
          return new Response(JSON.stringify({ aspsps: [{ name: 'Danske Bank', country: 'DK' }] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return prevFetch(input, init);
      }) as typeof fetch;

      const bankRes = await prevFetch(`${base}/api/bank/config`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-dk-csrf-token': csrfToken,
        },
        body: JSON.stringify({ appId: 'test-app-id', privateKeyPem: privateKey }),
      });
      assert.equal(bankRes.status, 400);
      const bankJson = (await bankRes.json()) as { ok: boolean; error: string };
      assert.equal(bankJson.ok, false);
      assert.match(bankJson.error, /corrupt|authenticate|decrypt/i);
    } finally {
      globalThis.fetch = prevFetch;
      if (prevDir === undefined) delete process.env.DK_MCP_DIR;
      else process.env.DK_MCP_DIR = prevDir;
      if (prevKey === undefined) delete process.env.DK_BANK_KEY;
      else process.env.DK_BANK_KEY = prevKey;
      rmSync(tmpDir, { recursive: true, force: true });
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

// ---------------------------------------------------------------------------
// 2. [H1] Prototype-safe lookups across all 11 public lookup tables
// ---------------------------------------------------------------------------

test('H1: plain-object lookup tables reject/ignore prototype keys across all public modules', async () => {
  // dst: DST_SYNONYMS
  const dstGroups = expandDstQueryGroups('constructor toString valueOf');
  assert.ok(dstGroups.groups.every((g) => g.every((term) => typeof term === 'string')));

  // bolig: TYPE_ALIASES & RENTAL_TYPE_PATH
  assert.equal(normalizeAddressTypes('constructor'), 'constructor');
  let rentalUrl = '';
  const bolig = new BoligClient(
    (async (u: string | URL) => {
      rentalUrl = String(u);
      return new Response('<html></html>', { status: 200 });
    }) as unknown as typeof fetch,
  );
  await bolig.searchRentals({ city: '2100', type: 'toString' });
  assert.match(rentalUrl, /\/lejeboliger\/2100$/);

  // udinaturen: FACILITY_TYPE_ALIASES
  assert.deepEqual(resolveTypes('constructor'), ['constructor']);

  // vejr: DK_CITIES
  const vejr = new VejrClient(
    (async () => new Response(JSON.stringify({ items: [] }), { status: 200 })) as unknown as typeof fetch,
  );
  await assert.rejects(() => vejr.resolvePlace('constructor'), /Could not resolve Danish location/);
  await assert.rejects(() => vejr.resolvePlace('__proto__'), /Could not resolve Danish location/);

  // tilbud: DK_CITIES
  const tilbudLoc = resolveDkCity('constructor');
  assert.equal(typeof tilbudLoc.lat, 'number');
  assert.equal(tilbudLoc.label, 'København');

  // svoemmehal: FEATURE_ALIASES
  assert.equal(normalizeFeature('constructor'), 'constructor');

  // arter: DANISH_SPECIES_MAP
  assert.equal(resolveDanishSpeciesName('toString'), 'toString');

  // energi: DSO_ALIASES
  assert.equal(resolveDsoName('constructor'), 'constructor');

  // bibliotek: typeMap
  assert.equal(buildCqlQuery('Bog', 'constructor'), '"Bog"');

  // dr: DR_SECTIONS
  const dr = new DrNewsClient((async () => new Response('', { status: 200 })) as unknown as typeof fetch);
  await assert.rejects(() => dr.headlines('constructor' as never), /Unknown DR.*section/i);

  // hav: DK_BATHING_SPOTS
  const mcp = new McpServer({ name: 'test', version: '0.0.1' });
  let resolvedFallback = '';
  const stubVejr = {
    resolvePlace: async (p: string) => {
      resolvedFallback = p;
      throw new Error('not found');
    },
  } as unknown as VejrClient;
  registerHavTools(mcp, stubVejr, (async () => new Response('{}', { status: 200 })) as unknown as typeof fetch);
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await mcp.connect(st);
  const client = new Client({ name: 'test', version: '0.0.1' });
  await client.connect(ct);
  try {
    const res = await client.callTool({ name: 'dk_sea_temp', arguments: { spot: 'constructor' } });
    assert.equal(resolvedFallback, 'constructor');
    assert.equal(res.isError, true);
  } finally {
    await client.close();
    await mcp.close();
  }
});

// ---------------------------------------------------------------------------
// 3. [H13 + H14] Public DoS, memory & CPU caps
// ---------------------------------------------------------------------------

test('H13/H14: DST streams CSV lines with early cancel, dedups table fetches, and caps variable/value arrays', async () => {
  let cancelled = false;
  let pulled = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulled++;
      if (pulled === 1) {
        controller.enqueue(new TextEncoder().encode('TID;INDHOLD\n2020;100\n2021;110\n2022;120\n2023;130\n'));
      } else {
        controller.enqueue(new TextEncoder().encode(`202${pulled};999\n`.repeat(200)));
      }
    },
    cancel() {
      cancelled = true;
    },
  });

  const dst = new DstClient(
    (async () => new Response(stream, { status: 200, headers: { 'content-type': 'text/csv' } })) as unknown as typeof fetch,
  );
  const res = await dst.queryData('FOLK1A', [{ code: 'Tid', values: ['*'] }], 2);
  assert.equal(cancelled, true, 'expected stream body to be cancelled after maxRows + 1 lines');
  assert.equal(res.header.length, 2);
  assert.equal(res.rows.length, 2);
  assert.equal(res.truncated, true);

  // Single-flight dedup on listTables
  let fetches = 0;
  const dstDedup = new DstClient(
    (async () => {
      fetches++;
      await new Promise((r) => setTimeout(r, 15));
      return new Response(JSON.stringify([{ id: 'FOLK1A', text: 'Folketal' }]), { status: 200 });
    }) as unknown as typeof fetch,
  );
  const [a, b] = await Promise.all([dstDedup.listTables(), dstDedup.listTables()]);
  assert.equal(fetches, 1);
  assert.equal(a.length, 1);
  assert.equal(b.length, 1);

  // Tool schema caps variables (.max(15)) and values (.max(200))
  const mcp = new McpServer({ name: 'test', version: '0.0.1' });
  registerDstTools(mcp, dstDedup);
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await mcp.connect(st);
  const client = new Client({ name: 'test', version: '0.0.1' });
  await client.connect(ct);
  try {
    const tooManyVars = Array.from({ length: 16 }, (_, i) => ({ code: `V${i}`, values: ['*'] }));
    const r1 = await client.callTool({ name: 'dst_data', arguments: { table_id: 'FOLK1A', variables: tooManyVars } });
    assert.equal(r1.isError, true);
    const tooManyVals = [{ code: 'TID', values: Array.from({ length: 201 }, (_, i) => String(i)) }];
    const r2 = await client.callTool({ name: 'dst_data', arguments: { table_id: 'FOLK1A', variables: tooManyVals } });
    assert.equal(r2.isError, true);
  } finally {
    await client.close();
    await mcp.close();
  }
});

test('H13/H14: FindSmiley caps XML stream/row bytes, precomputes normName/locKey, rejects empty filters, and decodes entities safely', async () => {
  // Entity decoding: &amp; must be unescaped LAST; &apos; and numeric entities supported
  assert.equal(decodeSmileyXmlEntities('&amp;lt;script&amp;gt;'), '&lt;script&gt;');
  assert.equal(decodeSmileyXmlEntities('Joe&apos;s Caf&#233; &#xF8;l'), "Joe's Café øl");

  // Precomputed normName & locKey on parsed row
  const row = parseSmileyRow(
    '<Row><ID_nummer>123</ID_nummer><Virksomhed>Sørensens Café</Virksomhed><Postnummer>2100</Postnummer><By>København Ø</By><Seneste_kontrol>1</Seneste_kontrol></Row>',
  );
  assert.ok(row);
  assert.equal(row.normName, 'soerensens caf');
  assert.equal(row.locKey, '2100 koebenhavn oe');

  // Empty normalized filters rejected BEFORE fetch
  let fetchCalled = false;
  const fsClient = new FindSmileyClient(
    (async () => {
      fetchCalled = true;
      return new Response('', { status: 200 });
    }) as unknown as typeof fetch,
  );
  await assert.rejects(() => fsClient.search({ cvr: '---' }), /filter/i);
  await assert.rejects(() => fsClient.search({ query: '   ' }), /filter/i);
  assert.equal(fetchCalled, false);

  // Stream byte cap cancels stream
  let streamCancelled = false;
  const bigStream = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(new Uint8Array(1024));
    },
    cancel() {
      streamCancelled = true;
    },
  });
  await assert.rejects(
    () => parseSmileyXmlStream(bigStream, { maxBytes: 2048, maxRowBytes: 512 }),
    /limit|exceed/i,
  );
  assert.equal(streamCancelled, true);

  // Oversized single <Row> cap cancels stream
  let rowCancelled = false;
  const bigRowStream = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(new TextEncoder().encode('<Row>' + 'A'.repeat(2000)));
    },
    cancel() {
      rowCancelled = true;
    },
  });
  await assert.rejects(
    () => parseSmileyXmlStream(bigRowStream, { maxBytes: 100_000, maxRowBytes: 256 }),
    /row|limit|exceed/i,
  );
  assert.equal(rowCancelled, true);
});

test('H13/H14: Love caches bounded TTL XML, rejects empty normalized section, and parses TitelGruppe linearly', async () => {
  assert.equal(normalizeLoveSection('§'), '');
  assert.equal(normalizeLoveSection('§ 14 a.'), '14a');

  let fetchCalls = 0;
  const love = new LoveClient(
    (async () => {
      fetchCalls++;
      return new Response(
        '<Dokument><TitelGruppe><Titel>Lejeloven</Titel></TitelGruppe><Paragraf><Explicatus>§ 1.</Explicatus><Tekst>Gælder for leje.</Tekst></Paragraf></Dokument>',
        { status: 200 },
      );
    }) as unknown as typeof fetch,
  );

  // Rejects empty normalized section without fetching via love_read tool
  const mcp = new McpServer({ name: 'test', version: '0.0.1' });
  registerLoveTools(mcp, love);
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await mcp.connect(st);
  const client = new Client({ name: 'test', version: '0.0.1' });
  await client.connect(ct);
  try {
    const res = await client.callTool({ name: 'love_read', arguments: { eliLink: '/eli/lta/2022/341', section: '§' } });
    assert.equal(res.isError, true);
    assert.equal(fetchCalls, 0);
  } finally {
    await client.close();
    await mcp.close();
  }

  // Caches XML across repeated calls
  const d1 = await love.fetchXml('/eli/lta/2022/341');
  const d2 = await love.fetchXml('/eli/lta/2022/341');
  assert.equal(fetchCalls, 1);
  assert.equal(d1.title, 'Lejeloven');
  assert.equal(d2.paragraffer.length, 1);

  // Adversarial unclosed <TitelGruppe> completes linearly
  const adversarial = '<TitelGruppe>'.repeat(5000) + 'no close';
  const t0 = Date.now();
  assert.equal(extractLoveXmlTitle(adversarial, 'Fallback'), 'Fallback');
  assert.ok(Date.now() - t0 < 200, 'extractLoveXmlTitle took too long on adversarial input');
});

test('H13/H14: GulogGratis guards rate limit before advancing slot, tightens host/path validation, and fixes /// slug', async () => {
  // Tight host & path validation
  assert.throws(() => assertPublicGgListingUrl('https://evil.guloggratis.dk/annonce/1'), /host/i);
  assert.throws(() => assertPublicGgListingUrl('https://www.guloggratis.dk/api/secret'), /path|public/i);
  assert.throws(() => assertPublicGgListingUrl('https://www.guloggratis.dk/admin/panel'), /path|public/i);
  assert.throws(() => assertPublicGgListingUrl('https://www.guloggratis.dk/annonce/%2e%2e/admin'), /path|traversal/i);
  assert.equal(
    assertPublicGgListingUrl('https://www.guloggratis.dk/annonce/123-cykel').href,
    'https://www.guloggratis.dk/annonce/123-cykel',
  );

  // "///" slug produces empty slug error instead of malformed path
  const gg = new GulogGratisClient((async () => new Response('<html></html>', { status: 200 })) as unknown as typeof fetch);
  await assert.rejects(() => gg.search('///'), /empty/i);

  // Rate limit rejects when scheduled - now > 10_000 WITHOUT advancing nextSlotAt
  const ggRate = new GulogGratisClient((async () => new Response('<html></html>', { status: 200 })) as unknown as typeof fetch);
  const internal = ggRate as unknown as { nextSlotAt: number };
  const initialSlot = Date.now() + 20_000;
  internal.nextSlotAt = initialSlot;
  await assert.rejects(() => ggRate.getListing('https://www.guloggratis.dk/annonce/99'), /rate limit/i);
  assert.equal(internal.nextSlotAt, initialSlot, 'nextSlotAt must not advance on rejected rate-limited request');
});

test('H14: Affald enforces min/max item length and caps tokens cleanly', async () => {
  assert.deepEqual(sortDanishWaste('a'), []);
  assert.ok(sortDanishWaste('mælkekarton').length > 0);

  const mcp = new McpServer({ name: 'test', version: '0.0.1' });
  registerAffaldTools(mcp);
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await mcp.connect(st);
  const client = new Client({ name: 'test', version: '0.0.1' });
  await client.connect(ct);
  try {
    const tooShort = await client.callTool({ name: 'affald_sort', arguments: { item: ' a ' } });
    assert.equal(tooShort.isError, true);
    const tooLong = await client.callTool({ name: 'affald_sort', arguments: { item: 'x'.repeat(201) } });
    assert.equal(tooLong.isError, true);
  } finally {
    await client.close();
    await mcp.close();
  }
});

// ---------------------------------------------------------------------------
// 4. [M25–M30 + Low] Security, pricing/math, cache poisoning, and guards
// ---------------------------------------------------------------------------

test('M25: CVR rejects path traversal in searchByName, allows literal %, and validates array responses', async () => {
  const seenUrls: string[] = [];
  const cvr = new CvrClient(
    (async (u: string | URL) => {
      seenUrls.push(String(u));
      return new Response(JSON.stringify({ notAnArray: true }), { status: 200 });
    }) as unknown as typeof fetch,
  );
  await assert.rejects(() => cvr.searchByName('..'), /invalid path/i);
  await assert.rejects(() => cvr.searchByName('.'), /invalid path/i);
  await assert.rejects(() => cvr.searchByName('%2e%2e'), /invalid path/i);
  await assert.rejects(() => cvr.searchByName('foo/bar'), /invalid path/i);

  // Legitimate company name with '%' works and non-array JSON returns []
  const hits = await cvr.searchByName('100% Sol');
  assert.deepEqual(hits, []);
  assert.equal(seenUrls.length, 1);
  assert.match(seenUrls[0]!, /\/api\/v1\/search\/fuzzy\/100%25%20Sol$/);
});

test('M26: Bibliotek quotes every CQL token and URI-encodes output work URLs', async () => {
  assert.equal(buildCqlQuery('rock and roll'), '"rock" and "and" and "roll"');
  assert.equal(buildCqlQuery('rock and roll', 'lydbog'), '("rock" and "and" and "roll") and term.type="lydbog"');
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
                          identifier: [{ $: '123/../../evil?x=1|870970/foo' }],
                          title: [{ $: 'Test Book' }],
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
  const { items } = await bib.search({ query: 'Test Book' });
  assert.equal(items.length, 1);
  assert.ok(items[0]!.url!.includes('work-of%3A870970%2Ffoo-basis%3A123%2F..%2F..%2Fevil%3Fx%3D1'));
});

test('M27: Bolig decodes rental pathname against traversal, avoids 0 kr. on null/boolean stats, and lookupBbr throws on 429/5xx', async () => {
  const bolig = new BoligClient(
    (async () => new Response('<html></html>', { status: 200 })) as unknown as typeof fetch,
  );
  await assert.rejects(() => bolig.getRentalDetail('https://www.lejebolig.dk/lejebolig/%2e%2e/secret'), /Lejebolig\.dk listing URL/i);
  await assert.rejects(() => bolig.getRentalDetail('https://www.lejebolig.dk/lejebolig/%5csecret'), /Lejebolig\.dk listing URL/i);

  // parseRentalMarketStats must NOT turn null / "" / boolean into 0 kr.
  const stats = parseRentalMarketStats([
    {
      '@type': 'FAQPage',
      mainEntity: [
        {
          name: 'Hvad er den gennemsnitlige husleje for en lejlighed?',
          acceptedAnswer: { text: null },
        },
        {
          name: 'Hvad er den gennemsnitlige husleje for et værelse?',
          acceptedAnswer: { text: '' },
        },
        {
          name: 'Hvad er den gennemsnitlige kvadratmeterpris?',
          acceptedAnswer: { text: false },
        },
      ],
    },
  ]);
  assert.equal(stats, undefined);

  // lookupBbr continues ONLY on 404 (cancelling body) and throws immediately on 429/500
  let calls = 0;
  let cancelled429 = false;
  const bbr429 = new BoligClient(
    (async () => {
      calls++;
      const body = new ReadableStream({
        cancel() {
          cancelled429 = true;
        },
      });
      return new Response(body, { status: 429 });
    }) as unknown as typeof fetch,
  );
  await assert.rejects(() => bbr429.lookupBbr('0a3f507a-b2e6-32b8-e044-0003ba298018'), /HTTP 429/);
  assert.equal(calls, 1);
  assert.equal(cancelled429, true);
});

test('M28: Elpriser uses unrounded bestRawAvg, requires contiguous slots, and preserves UTC CO2 buckets', async () => {
  const slots = [
    { hourDk: '2026-12-12T10:00:00', hourUtc: '2026-12-12T09:00:00', priceArea: 'DK2' as const, dkkPerKwh: 0.5004 },
    { hourDk: '2026-12-12T11:00:00', hourUtc: '2026-12-12T10:00:00', priceArea: 'DK2' as const, dkkPerKwh: 0.5004 },
    { hourDk: '2026-12-12T12:00:00', hourUtc: '2026-12-12T11:00:00', priceArea: 'DK2' as const, dkkPerKwh: 0.4996 },
    { hourDk: '2026-12-12T13:00:00', hourUtc: '2026-12-12T12:00:00', priceArea: 'DK2' as const, dkkPerKwh: 0.4996 },
  ];
  const best = findCheapestWindow(slots, 2);
  assert.equal(best?.startHourDk, '2026-12-12T12:00:00');
  assert.equal(best?.avgDkkPerKwh, 0.5);

  const gapped = [
    { hourDk: '2026-12-12T10:00:00', hourUtc: '2026-12-12T09:00:00', priceArea: 'DK2' as const, dkkPerKwh: 0.01 },
    { hourDk: '2026-12-12T12:00:00', hourUtc: '2026-12-12T11:00:00', priceArea: 'DK2' as const, dkkPerKwh: 0.01 },
    { hourDk: '2026-12-12T13:00:00', hourUtc: '2026-12-12T12:00:00', priceArea: 'DK2' as const, dkkPerKwh: 0.5 },
  ];
  const bestGapped = findCheapestWindow(gapped, 2);
  assert.equal(bestGapped?.startHourDk, '2026-12-12T12:00:00');

  const el = new ElpriserClient(
    (async () =>
      new Response(
        JSON.stringify({
          records: [
            { Minutes5UTC: '2026-10-25T00:00:00', Minutes5DK: '2026-10-25T02:00:00', CO2Emission: 40 },
            { Minutes5UTC: '2026-10-25T01:00:00', Minutes5DK: '2026-10-25T02:00:00', CO2Emission: 120 },
          ],
        }),
        { status: 200 },
      )) as unknown as typeof fetch,
  );
  const co2 = await el.co2Prognosis('DK2', new Date('2026-10-25T00:00:00Z'));
  assert.equal(co2.length, 2);
  assert.deepEqual(
    co2.map((c) => c.gCo2),
    [40, 120],
  );
});

test('M29: Priser preserves dot-decimals, fixes Call me variantDeviceDelta, removes retail accessory fallback, and guards redirects', async () => {
  assert.equal(parseDkkAmount('199.50'), 199.5);
  assert.equal(parseDkkAmount('16.742 kr.'), 16742);
  assert.equal(parseDkkAmount('49.9'), 49.9);

  const defaultVariantAttr = JSON.stringify({
    displayName: 'iPhone 17 256 GB Sort',
    inventoryStatus: { name: 'På lager' },
    price: {
      detailed: {
        details: {
          rows: [
            [{ property: 'Betal her og nu', value: '549,-' }],
            [{ property: 'Oprettelse', value: '0,-' }],
          ],
          total: { value: '13.899,-' },
        },
      },
    },
  }).replace(/"/g, '&quot;');
  const callmeHtml = `
    <script type="application/ld+json">
      {"@type":"ProductGroup","brand":{"name":"Apple"},"hasVariant":[
        {"name":"iPhone 17 256 GB Sort","offers":{"price":12999,"availability":"https://schema.org/InStock"}},
        {"name":"iPhone 17 512 GB Sort","offers":{"price":14999,"availability":"https://schema.org/InStock"}}
      ]}
    </script>
    <div :default-variant="${defaultVariantAttr}"></div>
  `;
  const sameStorage = parseCallMePdp(callmeHtml, 'https://www.callme.dk/shop/apple/iphone-17/', '256 GB');
  assert.equal(sameStorage?.minimumTotalDkk, 13899);
  const largerStorage = parseCallMePdp(callmeHtml, 'https://www.callme.dk/shop/apple/iphone-17/', '512 GB');
  assert.equal(largerStorage?.minimumTotalDkk, 15899);

  const mobil = new MobilPriserClient(
    (async () =>
      new Response(null, {
        status: 302,
        headers: { location: 'https://evil.example.com/steal' },
      })) as unknown as typeof fetch,
  );
  await assert.rejects(
    () => mobil.search('iPhone 17', { operators: ['callme'] }),
    /Refusing to fetch non-Call me host/i,
  );

  const stubPriser = {
    search: async () => [{ title: 'Apple Silicone Case MagSafe iPhone 17', priceDkk: 399, store: 'Elgiganten', url: 'https://elgiganten.dk/case' }],
  } as unknown as PriserClient;
  const stubMobil = {
    search: async () => ({ query: 'iPhone 17', offers: [], operatorErrors: {}, fetchedAt: new Date().toISOString() }),
  } as unknown as MobilPriserClient;
  const mcp = new McpServer({ name: 'test', version: '0.0.1' });
  registerPriserTools(mcp, stubPriser, stubMobil);
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await mcp.connect(st);
  const client = new Client({ name: 'test', version: '0.0.1' });
  await client.connect(ct);
  try {
    const out = await client.callTool({ name: 'priser_mobil', arguments: { query: 'iPhone 17' } });
    const text = (out.content as { type: string; text: string }[]).map((c) => c.text).join('\n');
    assert.doesNotMatch(text, /Silicone Case/);
  } finally {
    await client.close();
    await mcp.close();
  }
});

test('Cache-poisoning, dedup, cycle/URL guards, strict IDs, body cancel, and null-JSON resilience', async () => {
  // broer: independent caching + strip script/style/comments
  const sbParsed = parseStorebaeltHtml(
    '<html><body><!-- Broen er lukket --><script>var s = "Broen er lukket";</script><style>/* Broen er lukket */</style><div class="status">Broen er åben for al trafik</div></body></html>',
  );
  assert.doesNotMatch(sbParsed.status, /lukket/i);
  assert.match(sbParsed.status, /åben/i);

  let sbCalls = 0;
  let obCalls = 0;
  const broer = new BroerClient(
    (async (u: string | URL) => {
      const s = String(u);
      if (s.includes('storebaelt')) {
        sbCalls++;
        return new Response('<div>Broen er åben for al trafik</div>', { status: 200 });
      }
      obCalls++;
      return obCalls === 1
        ? new Response('err', { status: 503 })
        : new Response('<div>Øresundsbron er åben for al trafik</div>', { status: 200 });
    }) as unknown as typeof fetch,
  );
  const first = await broer.getBridgeStatus();
  assert.equal(first[0]?.ok, true);
  assert.equal(first[1]?.ok, false);
  const second = await broer.getBridgeStatus();
  assert.equal(sbCalls, 1, 'Storebælt success should stay cached');
  assert.equal(obCalls, 2, 'Failed Øresund fetch must NOT be cached');
  assert.equal(second[1]?.ok, true);

  // kalender: rejects non-integer year and does not cache empty payloads
  let kalCalls = 0;
  const kal = new KalenderClient(
    (async () => {
      kalCalls++;
      return kalCalls === 1
        ? new Response('[]', { status: 200 })
        : new Response(JSON.stringify([{ date: '2026-01-01', localName: 'Nytårsdag', name: "New Year's Day" }]), {
            status: 200,
          });
    }) as unknown as typeof fetch,
  );
  await assert.rejects(() => kal.holidays(2026.5), /year/i);
  assert.deepEqual(await kal.holidays(2026), []);
  assert.equal((await kal.holidays(2026)).length, 1);
  assert.equal(kalCalls, 2);

  // svoemmehal: cycle & depth guard in decodeNuxtData + skips caching empty array
  const cyclic: unknown[] = [{ self: 0 }];
  const decodedCyclic = decodeNuxtData(cyclic) as Record<string, unknown>;
  assert.ok(decodedCyclic && typeof decodedCyclic === 'object');
  const deepArr: unknown[] = [];
  for (let i = 0; i < 100; i++) deepArr.push({ next: i + 1 });
  deepArr.push('leaf');
  assert.doesNotThrow(() => decodeNuxtData(deepArr));

  let svCalls = 0;
  const sv = new SvoemmehalClient(
    (async () => {
      svCalls++;
      return new Response('<html><script id="__NUXT_DATA__">[{"pools":[]}]</script></html>', { status: 200 });
    }) as unknown as typeof fetch,
  );
  assert.deepEqual(await sv.listAll(), []);
  const svCallsAfterFirst = svCalls;
  await sv.listAll();
  assert.ok(svCalls > svCallsAfterFirst, 'empty svoemmehal list must not be cached');

  // tilbud: does not cache non-array payload
  let tilCalls = 0;
  const til = new TilbudClient(
    (async () => {
      tilCalls++;
      return new Response(JSON.stringify({ invalid: true }), { status: 200 });
    }) as unknown as typeof fetch,
  );
  assert.deepEqual((await til.listCatalogs({ city: 'København' })).catalogs, []);
  await til.listCatalogs({ city: 'København' });
  assert.equal(tilCalls, 2);

  // tradera: display URL sanitization via assertHttpsAllowedHost
  assert.equal(sanitizeTraderaUrl('javascript:alert(1)'), undefined);
  assert.equal(sanitizeTraderaUrl('https://evil.example.com/item/1'), undefined);
  assert.equal(sanitizeTraderaUrl('https://www.tradera.com/item/123'), 'https://www.tradera.com/item/123');

  // energi & havne: single-flight dedup
  let energiCalls = 0;
  const energi = new EnergiClient(
    (async () => {
      energiCalls++;
      await new Promise((r) => setTimeout(r, 15));
      return new Response(
        JSON.stringify({
          records: [{ ChargeOwner: 'Radius Elnet A/S', ValidFrom: '2026-01-01', Price1: 0.15 }],
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch,
  );
  await Promise.all([energi.lookupNettarif('Radius'), energi.lookupNettarif('Radius')]);
  assert.equal(energiCalls, 1);

  let havneCalls = 0;
  const havne = new HavneClient(
    (async () => {
      havneCalls++;
      await new Promise((r) => setTimeout(r, 15));
      return new Response(
        `<script type="application/json" data-drupal-selector="drupal-settings-json">${JSON.stringify({
          havneguide: {
            harbors: {
              data: [{ id: 1, name: 'Skagen Havn', region_id: 1, lat: 57.72, lng: 10.59, url: '/havn/skagen' }],
            },
            filters: { data: { regioner: [{ id: 1, name: 'Nordjylland' }], faciliteter: [] } },
          },
        })}</script>`,
        { status: 200 },
      );
    }) as unknown as typeof fetch,
  );
  await Promise.all([havne.listAll(), havne.listAll()]);
  assert.equal(havneCalls, 1);

  // adresser: strict UUID regex
  assert.equal(DAR_UUID_RE.test('0a3f507a-b2e6-32b8-e044-0003ba298018'), true);
  assert.equal(DAR_UUID_RE.test('../etc/passwd'), false);
  const adr = new AdresserClient((async () => new Response('{}', { status: 200 })) as unknown as typeof fetch);
  await assert.rejects(() => adr.houseNumber('../etc/passwd'), /UUID|valid/i);

  // domme: strict ID regex & body cancellation on retry
  assert.equal(DOMME_CASE_ID_RE.test('BS-12345_2025'), true);
  assert.equal(DOMME_CASE_ID_RE.test('../secret'), false);
  let dommeCancelled = false;
  const domme = new DommeClient(
    (async () => {
      const body = new ReadableStream({
        cancel() {
          dommeCancelled = true;
        },
      });
      return new Response(body, { status: 400 });
    }) as unknown as typeof fetch,
  );
  await assert.rejects(() => domme.getCase('../secret'), /valid|ID/i);
  await assert.rejects(() => domme.getCase('valid-id-123'), /HTTP 400/);
  assert.equal(dommeCancelled, true);

  // auktioner: cancels unconsumed non-ok body
  let aukCancelled = false;
  const auk = new AuktionerClient(
    (async () => {
      const body = new ReadableStream({
        cancel() {
          aukCancelled = true;
        },
      });
      return new Response(body, { status: 500 });
    }) as unknown as typeof fetch,
  );
  await assert.rejects(() => auk.search('stol'), /HTTP 500/);
  assert.equal(aukCancelled, true);

  // udinaturen: finite & range lat/lon validation
  const udi = new UdinaturenClient((async () => new Response('{}', { status: 200 })) as unknown as typeof fetch);
  await assert.rejects(() => udi.nearby({ lat: Number.NaN, lon: 12.5 }), /coordinate|latitude|finite/i);
  await assert.rejects(() => udi.nearby({ lat: 95, lon: 12.5 }), /coordinate|latitude|range/i);

  // Null / non-array JSON resilience across folketinget, medicin, rema, statstidende, udbud, valuta, vejr
  const nullFetch = (async () => new Response('null', { status: 200 })) as unknown as typeof fetch;
  assert.deepEqual(await new FolketingetClient(nullFetch).searchCases('skat'), []);
  assert.deepEqual(await new MedicinClient(nullFetch).search('panodil'), []);
  assert.deepEqual(await new RemaClient(nullFetch).catalog(), []);
  assert.deepEqual(await new StatstidendeClient(nullFetch).getSections(), []);
  assert.equal((await new UdbudClient(nullFetch).search({ query: 'it' })).items.length, 0);
  assert.deepEqual((await new ValutaClient(nullFetch).rates('DKK')).rates, {});
  assert.deepEqual((await new VejrClient(nullFetch).forecast('København')).daily, []);
});
