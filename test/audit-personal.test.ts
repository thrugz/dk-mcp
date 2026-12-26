/**
 * Regression tests for Personal Account Modules security & reliability audit fixes:
 *   - Oase: H3 (SSRF/redirect/stream cap), H4 (private 0700 media dir + atomic write),
 *           H5 (PromiseLogin CSRF/Origin/Host/stop cleanup), H6 (KMS origin pin, oaseId mismatch,
 *           GCM tag length, tusUpload host validation), H9 (attachment preview + dynamic blocked dirs),
 *           M22 (auth lock owner nonce, getClient rejection reset, ensureLoggedIn adoptPersistedTokens)
 *   - Facebook: H7 (realpathSync, magic bytes, 25 MB cap, sensitive dir exclusions),
 *               M19 (markSold ancestor listing-ID boundary), M20 (context/draft lifecycle),
 *               M21 (E2EE URL preservation, Marketplace thread verification, reply preview title/listing)
 *   - Bank & Theta & Oase stores: M23 (wx key creation, 0700 dir chmod, env isolation, ENABLE_BANKING_*)
 *   - Theta & Bank: M24+Low (Theta non-JSON/data validation, RSVP joinGroup preview, safe permalinks,
 *                            promptSecret Ctrl+D/EOF/ANSI, Bank disconnect ambiguity + remote error,
 *                            per-account balance errors, truncation warning, Danish Unicode regexes,
 *                            mixed-currency spending breakdown)
 */

import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { statSync } from 'node:fs';
import { chmod, lstat, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { classifyDanishMerchant, summarizeSpending } from '../src/modules/bank/analytics.js';
import { EnableBankingClient } from '../src/modules/bank/client.js';
import { loadBankVault, saveBankVault } from '../src/modules/bank/store.js';
import { registerBankTools } from '../src/modules/bank/tools.js';
import { FacebookMarketplaceClient } from '../src/modules/facebook/browser.js';
import {
  hasForeignMarketplaceItemLink,
  isMarketplaceThreadContext,
  matchesImageMagicBytes,
  validateLocalPhotoPaths,
} from '../src/modules/facebook/parser.js';
import { registerFacebookTools } from '../src/modules/facebook/tools.js';
import { encryptContainer, loadAttachment } from '../src/modules/oase/attachments.js';
import { OaseClient, OaseError } from '../src/modules/oase/client.js';
import { PromiseLogin } from '../src/modules/oase/promise-login.js';
import {
  DEFAULT_OASE_CONFIG,
  loadOaseVault,
  saveOaseVault,
  withOaseAuthLock,
} from '../src/modules/oase/store.js';
import { registerOaseTools } from '../src/modules/oase/tools.js';
import { ThetaApiError, ThetaClient } from '../src/modules/theta/client.js';
import { applySecretInput, promptSecret } from '../src/modules/theta/login.js';
import { loadThetaSession, saveThetaSession } from '../src/modules/theta/store.js';
import { registerThetaPersonalTools, safeThetaPermalink } from '../src/modules/theta/tools.js';

function jsonRes(body: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...extraHeaders },
  });
}

function fakeJwt(expSecondsFromNow: number): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({ exp: Math.floor(Date.now() / 1000) + expSecondsFromNow }),
  ).toString('base64url');
  return `${header}.${payload}.sig`;
}

async function connectInMemory(server: McpServer): Promise<{ client: Client; close: () => Promise<void> }> {
  const [cT, sT] = InMemoryTransport.createLinkedPair();
  await server.connect(sT);
  const client = new Client({ name: 'audit-test', version: '1.0.0' });
  await client.connect(cT);
  return {
    client,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

const VALID_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
const VALID_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
const VALID_GIF = Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00', 'latin1');
const VALID_WEBP = Buffer.from('RIFF\x20\x00\x00\x00WEBP', 'latin1');
const VALID_HEIC = Buffer.from('\x00\x00\x00\x18ftypheic\x00\x00\x00\x00', 'latin1');

// ---------------------------------------------------------------------------
// [H3] Oase downloadMediaItem: host allowlist, manual redirect guard, streaming cap
// ---------------------------------------------------------------------------

test('[H3] Oase downloadMediaItem enforces host allowlist, blocks SSRF redirects, and cancels oversized streams early', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dk-audit-h3-'));
  const env: NodeJS.ProcessEnv = { ...process.env, DK_MCP_DIR: dir, DK_MCP_NO_KEYCHAIN: '1' };
  const oaseId = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  const cfg = {
    ...DEFAULT_OASE_CONFIG,
    personId: 'p1',
    refreshToken: 'ref-1',
    accessToken: fakeJwt(3600),
    oases: { [oaseId]: { id: oaseId, name: 'Test', joinedAt: '2026-01-01T00:00:00Z' } },
    defaultOaseId: oaseId,
  };

  try {
    let evilHit = false;
    let streamCancelled = false;
    let chunksPulled = 0;

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('/feel/me')) return jsonRes({ id: 'me-1' });
      if (url.includes('/participants/projections/list/evolve')) return jsonRes({ collection: [] });
      if (url.includes('/messaging/projections/chat/evolve')) {
        return jsonRes({
          to_version: '1',
          collection: [
            {
              id: 'm-evil',
              version: '1',
              type: 'message',
              participant_id: 'me-1',
              chat_id: oaseId,
              files: [{ id: 'f1', type: 'file', mime: 'text/plain', url: 'https://169.254.169.254/latest/meta-data', original_file_name: 'a.txt' }],
            },
            {
              id: 'm-redir-evil',
              version: '2',
              type: 'message',
              participant_id: 'me-1',
              chat_id: oaseId,
              files: [{ id: 'f2', type: 'file', mime: 'text/plain', url: 'https://cdn.oase.app/redir-evil', original_file_name: 'b.txt' }],
            },
            {
              id: 'm-redir-s3',
              version: '3',
              type: 'message',
              participant_id: 'me-1',
              chat_id: oaseId,
              files: [{ id: 'f3', type: 'file', mime: 'text/plain', url: 'https://cdn.oase.app/redir-s3', original_file_name: 'c.txt' }],
            },
            {
              id: 'm-huge',
              version: '4',
              type: 'message',
              participant_id: 'me-1',
              chat_id: oaseId,
              files: [{ id: 'f4', type: 'file', mime: 'text/plain', url: 'https://cdn.oase.app/huge-stream', original_file_name: 'd.txt' }],
            },
          ],
        });
      }
      if (url === 'https://evil.example.com/leak' || url.includes('169.254.169.254')) {
        evilHit = true;
        return new Response('secret', { status: 200 });
      }
      if (url === 'https://cdn.oase.app/redir-evil') {
        return new Response(null, { status: 302, headers: { location: 'https://evil.example.com/leak' } });
      }
      if (url === 'https://cdn.oase.app/redir-s3') {
        return new Response(null, {
          status: 302,
          headers: { location: 'https://oase-media.s3.eu-west-1.amazonaws.com/ok.txt' },
        });
      }
      if (url === 'https://oase-media.s3.eu-west-1.amazonaws.com/ok.txt') {
        return new Response('hello s3', { status: 200 });
      }
      if (url === 'https://cdn.oase.app/huge-stream') {
        const chunk = new Uint8Array(8 * 1024 * 1024); // 8 MiB per pull
        const stream = new ReadableStream<Uint8Array>({
          pull(controller) {
            chunksPulled++;
            if (chunksPulled > 20) {
              controller.close();
              return;
            }
            controller.enqueue(chunk);
          },
          cancel() {
            streamCancelled = true;
          },
        });
        return new Response(stream, { status: 200 });
      }
      return jsonRes({});
    };

    const client = new OaseClient(cfg, { fetchImpl: mockFetch, env });

    // 1. Direct non-allowlisted host blocked
    await assert.rejects(() => client.fetchMedia(oaseId, 'm-evil', 0), /non-allowlisted host/i);
    assert.equal(evilHit, false);

    // 2. Redirect to non-allowlisted host blocked
    await assert.rejects(() => client.fetchMedia(oaseId, 'm-redir-evil', 0), /non-allowlisted host/i);
    assert.equal(evilHit, false);

    // 3. Redirect to allowlisted S3 host succeeds
    const okMedia = await client.fetchMedia(oaseId, 'm-redir-s3', 0);
    assert.equal(okMedia.data.toString('utf8'), 'hello s3');

    // 4. Oversized chunked stream (no Content-Length) cancels immediately once > 64 MiB
    await assert.rejects(() => client.fetchMedia(oaseId, 'm-huge', 0), /too large/i);
    assert.equal(streamCancelled, true, 'oversized media stream should be cancelled immediately');
    assert.ok(chunksPulled <= 10, `expected early stop around 9 chunks, got ${chunksPulled}`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// [H4] Oase oase_read_media writes into 0700 oaseConfigDir/media atomically (no /tmp symlink follow)
// ---------------------------------------------------------------------------

test('[H4] oase_read_media writes decrypted attachments under 0700 oaseConfigDir/media using atomic rename', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dk-audit-h4-'));
  const env: NodeJS.ProcessEnv = { ...process.env, DK_MCP_DIR: dir, DK_MCP_NO_KEYCHAIN: '1' };
  const oaseId = '11111111-1111-1111-1111-111111111111';
  const cfg = {
    ...DEFAULT_OASE_CONFIG,
    personId: 'p1',
    refreshToken: 'ref-1',
    accessToken: fakeJwt(3600),
    oases: { [oaseId]: { id: oaseId, name: 'Test', joinedAt: '2026-01-01T00:00:00Z' } },
    defaultOaseId: oaseId,
  };

  try {
    const mediaDir = join(dir, 'media');
    await mkdir(mediaDir, { recursive: true, mode: 0o755 });
    const victim = join(dir, 'victim.txt');
    await writeFile(victim, 'UNTOUCHED');
    const targetLink = join(mediaDir, 'msg1-0-doc.txt');
    await symlink(victim, targetLink);

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('/feel/me')) return jsonRes({ id: 'me-1' });
      if (url.includes('/participants/projections/list/evolve')) return jsonRes({ collection: [] });
      if (url.includes('/messaging/projections/chat/evolve')) {
        return jsonRes({
          to_version: '1',
          collection: [
            {
              id: 'msg1',
              version: '1',
              type: 'message',
              participant_id: 'me-1',
              chat_id: oaseId,
              files: [
                {
                  id: 'f1',
                  type: 'file',
                  mime: 'text/plain',
                  url: 'https://cdn.oase.app/doc.txt',
                  original_file_name: 'doc.txt',
                },
              ],
            },
          ],
        });
      }
      if (url === 'https://cdn.oase.app/doc.txt') return new Response('decrypted-body', { status: 200 });
      return jsonRes({});
    };

    const oaseClient = new OaseClient(cfg, { fetchImpl: mockFetch, env });
    const srv = new McpServer({ name: 'test-h4', version: '1.0.0' });
    registerOaseTools(srv, { writeEnabled: false, env, clientFactory: async () => oaseClient });
    const { client, close } = await connectInMemory(srv);
    try {
      const res = await client.callTool({ name: 'oase_read_media', arguments: { messageId: 'msg1', mediaIndex: 0 } });
      const text = (res.content as Array<{ text: string }>)[0]!.text;
      assert.ok(text.includes(targetLink), `expected saved path inside DK_MCP_DIR/media, got: ${text}`);
      assert.ok(!text.includes('/tmp/dk-mcp-oase/'), 'must not save inside shared /tmp/dk-mcp-oase');

      // Symlink target must remain untouched (atomic rename replaced the symlink itself)
      assert.equal(await readFile(victim, 'utf8'), 'UNTOUCHED');
      const lst = await lstat(targetLink);
      assert.equal(lst.isSymbolicLink(), false);
      assert.equal(lst.mode & 0o777, 0o600);
      assert.equal((await stat(mediaDir)).mode & 0o777, 0o700);
      assert.equal(await readFile(targetLink, 'utf8'), 'decrypted-body');
    } finally {
      await close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// [H5] Oase PromiseLogin: CSRF token, loopback Origin/Host/Sec-Fetch-Site, JSON-only, stop() cleanup
// ---------------------------------------------------------------------------

test('[H5] PromiseLogin enforces CSRF token, loopback Origin/Sec-Fetch-Site, JSON body, and cleans waiters on stop()', async () => {
  const login = new PromiseLogin();
  const loginUrl = await login.start(0);
  const redirectParam = new URL(loginUrl).searchParams.get('redirect_uri')!;
  const baseUrl = new URL(redirectParam).origin; // http://localhost:<port>
  const port = Number(new URL(redirectParam).port);
  const loopbackBase = `http://127.0.0.1:${port}`;

  try {
    const htmlRes = await fetch(`${loopbackBase}/authenticate`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    const tokenMatch = html.match(/captureToken\s*=\s*"([0-9a-f]{64})"/);
    assert.ok(tokenMatch?.[1], 'extractorPage should embed random 64-hex CSRF captureToken');
    const csrfToken = tokenMatch[1];

    // 1. Missing CSRF token -> 403
    const noTok = await fetch(`${loopbackBase}/capture`, {
      method: 'POST',
      headers: {
        origin: loopbackBase,
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ id_token: 'abc' }),
    });
    assert.equal(noTok.status, 403);

    // 2. Cross-origin Origin -> 403
    const badOrigin = await fetch(`${loopbackBase}/capture`, {
      method: 'POST',
      headers: {
        origin: 'https://evil.example',
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/json',
        'x-dk-capture-token': csrfToken,
      },
      body: JSON.stringify({ id_token: 'abc' }),
    });
    assert.equal(badOrigin.status, 403);

    // 3. Cross-site Sec-Fetch-Site -> 403
    const badFetchSite = await fetch(`${loopbackBase}/capture`, {
      method: 'POST',
      headers: {
        origin: loopbackBase,
        'sec-fetch-site': 'cross-site',
        'content-type': 'application/json',
        'x-dk-capture-token': csrfToken,
      },
      body: JSON.stringify({ id_token: 'abc' }),
    });
    assert.equal(badFetchSite.status, 403);

    // 4. Non-JSON Content-Type -> 415
    const badType = await fetch(`${loopbackBase}/capture`, {
      method: 'POST',
      headers: {
        origin: loopbackBase,
        'sec-fetch-site': 'same-origin',
        'content-type': 'text/plain',
        'x-dk-capture-token': csrfToken,
      },
      body: JSON.stringify({ id_token: 'abc' }),
    });
    assert.equal(badType.status, 415);

    // 5. Query param fallback ?id_token= removed -> 400
    const queryFallback = await fetch(`${loopbackBase}/capture?id_token=leaked`, {
      method: 'POST',
      headers: {
        origin: loopbackBase,
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/json',
        'x-dk-capture-token': csrfToken,
      },
      body: JSON.stringify({}),
    });
    assert.equal(queryFallback.status, 400);

    // 6. Valid POST delivers token to waiter
    const waiter = login.waitForToken(30_000);
    const okRes = await fetch(`${loopbackBase}/capture`, {
      method: 'POST',
      headers: {
        origin: baseUrl,
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/json',
        'x-dk-capture-token': csrfToken,
      },
      body: JSON.stringify({ id_token: 'real-promise-jwt' }),
    });
    assert.equal(okRes.status, 200);
    assert.equal(await waiter, 'real-promise-jwt');
  } finally {
    login.stop();
  }

  // 7. stop() rejects pending waitForToken and clears timers
  const login2 = new PromiseLogin();
  await login2.start(0);
  const pending = login2.waitForToken(240_000);
  login2.stop();
  await assert.rejects(() => pending, /stopped/i);
});

// ---------------------------------------------------------------------------
// [H6] Oase KMS origin pinning, oaseId mismatch rejection, and tusUpload host validation
// ---------------------------------------------------------------------------

test('[H6] OaseClient pins KMS key_url origin, rejects foreign oaseId bundles/containers, and validates tusUpload hosts', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dk-audit-h6-'));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DK_MCP_DIR: dir,
    DK_MCP_NO_KEYCHAIN: '1',
    OASE_TRANSLOADIT_KEY: 'k',
    OASE_TRANSLOADIT_TEMPLATE: 't',
  };
  const oaseId = '11111111-2222-3333-4444-555555555555';
  const foreignOaseId = '99999999-8888-7777-6666-555555555555';
  const rawKey = randomBytes(32);

  try {
    const cfg = {
      ...DEFAULT_OASE_CONFIG,
      personId: 'p1',
      refreshToken: 'ref-1',
      accessToken: fakeJwt(3600),
      oases: { [oaseId]: { id: oaseId, name: 'Mine', joinedAt: '2026-01-01T00:00:00Z' } },
      defaultOaseId: oaseId,
    };

    // 1. Untrusted KMS key_url origin rejected
    const badKmsClient = new OaseClient(cfg, {
      env,
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.includes('/security/key_requests/')) {
          return jsonRes({ jwt: 'proof', key_url: 'https://evil.example.com/steal-jwt' });
        }
        return jsonRes({});
      },
    });
    await assert.rejects(() => badKmsClient.encrypt(oaseId, 'hello'), /unexpected origin/i);

    // 2. Foreign bundle.oaseId in chatEvolve & metadata.oaseId in fetchMedia never request foreign KMS key
    const requestedKeyOases: string[] = [];
    const foreignContainer = encryptContainer(Buffer.from('secret'), rawKey, foreignOaseId, 'k1');
    const oaseClient = new OaseClient(cfg, {
      env,
      fetchImpl: async (input) => {
        const url = String(input);
        const keyReq = url.match(/\/v1\/oases\/([^/]+)\/security\/key_requests\//);
        if (keyReq) {
          requestedKeyOases.push(keyReq[1]!);
          return jsonRes({ jwt: 'proof', key_url: `https://kms.oase.app/keys/${keyReq[1]}/k1` });
        }
        if (url.startsWith('https://kms.oase.app/keys/')) {
          return jsonRes({ kid: 'k1', base64: rawKey.toString('base64') });
        }
        if (url.includes('/feel/me')) return jsonRes({ id: 'me-1' });
        if (url.includes('/participants/projections/list/evolve')) return jsonRes({ collection: [] });
        if (url.includes('/messaging/projections/chat/evolve')) {
          return jsonRes({
            to_version: '1',
            collection: [
              {
                id: 'msg-foreign',
                version: '1',
                type: 'message',
                participant_id: 'other',
                chat_id: oaseId,
                body_cipher_bundle: {
                  oaseId: foreignOaseId,
                  alg: 'AES-GCM',
                  kid: 'k1',
                  ivBase64: randomBytes(12).toString('base64'),
                  cipherBase64: randomBytes(32).toString('base64'),
                },
                files: [
                  {
                    id: 'f-foreign',
                    type: 'file',
                    mime: 'application/x.oase-encrypted',
                    url: 'https://cdn.oase.app/foreign.oase',
                  },
                ],
                reactions: [],
              },
            ],
          });
        }
        if (url === 'https://cdn.oase.app/foreign.oase') {
          return new Response(new Uint8Array(foreignContainer), { status: 200 });
        }
        return jsonRes({});
      },
    });

    const { messages } = await oaseClient.readRecentMessages(oaseId, 5);
    assert.equal(messages[0]?.text, undefined, 'foreign oaseId cipher bundle must be ignored');
    assert.ok(!requestedKeyOases.includes(foreignOaseId), 'must never fetch KMS key for foreign oaseId');

    await assert.rejects(() => oaseClient.fetchMedia(oaseId, 'msg-foreign', 0), /does not match the requested oase/i);
    assert.ok(!requestedKeyOases.includes(foreignOaseId), 'fetchMedia must never fetch KMS key for foreign metadata.oaseId');

    // 3. tusUpload rejects attacker tus_url host
    const goodFile = join(dir, 'outside.txt');
    const outsideDir = await mkdtemp(join(tmpdir(), 'dk-audit-h6-file-'));
    try {
      const attPath = join(outsideDir, 'note.txt');
      await writeFile(attPath, 'hello attachment');
      const badTusClient = new OaseClient(cfg, {
        env,
        fetchImpl: async (input) => {
          const url = String(input);
          if (url.includes('/security/key_requests/')) {
            return jsonRes({ jwt: 'proof', key_url: `https://kms.oase.app/keys/${oaseId}/k1` });
          }
          if (url.startsWith('https://kms.oase.app/keys/')) {
            return jsonRes({ kid: 'k1', base64: rawKey.toString('base64') });
          }
          if (url.endsWith('/assemblies')) {
            return jsonRes({
              assembly_id: 'asm-1',
              assembly_ssl_url: 'https://api2-eu-west-1.transloadit.com/assemblies/asm-1',
              tus_url: 'https://evil.example.com/files/',
            });
          }
          return jsonRes({});
        },
      });
      await assert.rejects(
        () => badTusClient.uploadAttachments(oaseId, [{ path: attPath }]),
        /unexpected host: evil\.example\.com/i,
      );
      void goodFile;
    } finally {
      await rm(outsideDir, { recursive: true, force: true });
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// [H9] Oase attachment validation before preview & dynamic credential directory exclusions
// ---------------------------------------------------------------------------

test('[H9] Oase blocks dynamic credential dirs and validates + displays attachment paths/sizes before preview', async () => {
  const credDir = await mkdtemp(join(tmpdir(), 'dk-audit-h9-cred-'));
  const workDir = await mkdtemp(join(tmpdir(), 'dk-audit-h9-work-'));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DK_MCP_DIR: credDir,
    DBA_MCP_DIR: join(credDir, 'dba'),
    AULA_MCP_DIR: join(credDir, 'aula'),
    DK_MCP_NO_KEYCHAIN: '1',
  };
  const oaseId = '11111111-2222-3333-4444-555555555555';

  try {
    const insideDk = join(credDir, 'notes.txt');
    await writeFile(insideDk, 'sensitive-vault-neighbor');
    await mkdir(join(credDir, 'dba'), { recursive: true });
    const insideDba = join(credDir, 'dba', 'cookie.txt');
    await writeFile(insideDba, 'session');

    await assert.rejects(() => loadAttachment({ path: insideDk }, undefined, env), /holds credentials/i);
    await assert.rejects(() => loadAttachment({ path: insideDba }, undefined, env), /holds credentials/i);

    const safeFile = join(workDir, 'photo.png');
    await writeFile(safeFile, VALID_PNG);

    const cfg = {
      ...DEFAULT_OASE_CONFIG,
      personId: 'p1',
      refreshToken: 'ref-1',
      accessToken: fakeJwt(3600),
      oases: { [oaseId]: { id: oaseId, name: 'Familie', joinedAt: '2026-01-01T00:00:00Z' } },
      defaultOaseId: oaseId,
    };
    const oaseClient = new OaseClient(cfg, { env, fetchImpl: async () => jsonRes({}) });
    const srv = new McpServer({ name: 'test-h9', version: '1.0.0' });
    registerOaseTools(srv, { writeEnabled: true, env, clientFactory: async () => oaseClient });
    const { client, close } = await connectInMemory(srv);
    try {
      // Blocked attachment fails BEFORE preview in both oase_send_message and oase_send_post
      const blockedMsg = await client.callTool({
        name: 'oase_send_message',
        arguments: { message: 'Hi', attachments: [{ path: insideDk }] },
      });
      assert.equal(blockedMsg.isError, true);
      assert.match((blockedMsg.content as Array<{ text: string }>)[0]!.text, /holds credentials/i);

      const blockedPost = await client.callTool({
        name: 'oase_send_post',
        arguments: { body: 'Post body', attachments: [{ path: insideDba }] },
      });
      assert.equal(blockedPost.isError, true);
      assert.match((blockedPost.content as Array<{ text: string }>)[0]!.text, /holds credentials/i);

      // Valid attachment displays resolved path + byte size in preview
      const okPreview = await client.callTool({
        name: 'oase_send_message',
        arguments: { message: 'See photo', attachments: [{ path: safeFile }] },
      });
      const previewText = (okPreview.content as Array<{ text: string }>)[0]!.text;
      assert.match(previewText, /PREVIEW:/);
      assert.ok(previewText.includes(safeFile), 'preview must include resolved local file path');
      assert.ok(previewText.includes(`${VALID_PNG.length} bytes`), 'preview must include file byte size');

      const postPreview = await client.callTool({
        name: 'oase_send_post',
        arguments: { body: 'Feed post', title: 'Update', attachments: [{ path: safeFile }] },
      });
      const postText = (postPreview.content as Array<{ text: string }>)[0]!.text;
      assert.match(postText, /PREVIEW:/);
      assert.ok(postText.includes(safeFile));
      assert.ok(postText.includes(`${VALID_PNG.length} bytes`));
    } finally {
      await close();
    }
  } finally {
    await rm(credDir, { recursive: true, force: true });
    await rm(workDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// [H7] Facebook validateLocalPhotoPaths: realpath, magic bytes, 25 MB cap, sensitive dirs
// ---------------------------------------------------------------------------

test('[H7] Facebook validateLocalPhotoPaths enforces realpath, magic bytes, 25MB limit, and sensitive dir exclusions', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dk-audit-h7-'));
  const credDir = await mkdtemp(join(tmpdir(), 'dk-audit-h7-cred-'));
  const env: NodeJS.ProcessEnv = { ...process.env, DK_MCP_DIR: credDir };

  try {
    const jpg = join(dir, 'ok.jpg');
    const png = join(dir, 'ok.png');
    const gif = join(dir, 'ok.gif');
    const webp = join(dir, 'ok.webp');
    const heic = join(dir, 'ok.heic');
    const spoofed = join(dir, 'spoof.jpg');
    const empty = join(dir, 'empty.png');
    const secret = join(dir, 'id_rsa');
    const badSymlink = join(dir, 'innocent.jpg');
    const credImg = join(credDir, 'vault-photo.jpg');
    const credSymlink = join(dir, 'link-to-cred.jpg');

    await writeFile(jpg, VALID_JPEG);
    await writeFile(png, VALID_PNG);
    await writeFile(gif, VALID_GIF);
    await writeFile(webp, VALID_WEBP);
    await writeFile(heic, VALID_HEIC);
    await writeFile(spoofed, '<html>not an image</html>');
    await writeFile(empty, Buffer.alloc(0));
    await writeFile(secret, VALID_JPEG);
    await symlink(secret, badSymlink);
    await writeFile(credImg, VALID_JPEG);
    await symlink(credImg, credSymlink);

    assert.equal(matchesImageMagicBytes(VALID_JPEG, '.jpg'), true);
    assert.equal(matchesImageMagicBytes(VALID_PNG, '.png'), true);
    assert.equal(matchesImageMagicBytes(VALID_GIF, '.gif'), true);
    assert.equal(matchesImageMagicBytes(VALID_WEBP, '.webp'), true);
    assert.equal(matchesImageMagicBytes(VALID_HEIC, '.heic'), true);
    assert.equal(matchesImageMagicBytes(VALID_PNG, '.jpg'), false);

    // Valid images pass
    const valid = validateLocalPhotoPaths([jpg, png, gif, webp, heic], statSync, resolve, extname, { env });
    assert.equal(valid.length, 5);

    // Spoofed magic bytes rejected
    assert.throws(
      () => validateLocalPhotoPaths([spoofed], statSync, resolve, extname, { env }),
      /does not match image format/i,
    );

    // Empty file rejected
    assert.throws(
      () => validateLocalPhotoPaths([empty], statSync, resolve, extname, { env }),
      /empty/i,
    );

    // Oversized file (>25 MB) rejected
    assert.throws(
      () =>
        validateLocalPhotoPaths(
          [jpg],
          () => ({ isFile: () => true, size: 26 * 1024 * 1024 }),
          resolve,
          extname,
          { env },
        ),
      /too large/i,
    );

    // Symlink to non-image extension rejected via realpath
    assert.throws(
      () => validateLocalPhotoPaths([badSymlink], statSync, resolve, extname, { env }),
      /Unsupported photo format/i,
    );

    // File or symlink pointing inside DK_MCP_DIR rejected
    assert.throws(
      () => validateLocalPhotoPaths([credImg], statSync, resolve, extname, { env }),
      /sensitive credential directory/i,
    );
    assert.throws(
      () => validateLocalPhotoPaths([credSymlink], statSync, resolve, extname, { env }),
      /sensitive credential directory/i,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
    await rm(credDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// [M19 + M20 + M21] Facebook markSold ancestor guard, context lifecycle, E2EE & Marketplace thread guard
// ---------------------------------------------------------------------------

test('[M19/M20/M21] Facebook guards foreign listing ancestors, closes activeDraftCtx, preserves E2EE URLs, and blocks non-Marketplace threads', async () => {
  // M19: foreign listing link detection
  assert.equal(
    hasForeignMarketplaceItemLink(
      ['/marketplace/item/111111111/', 'https://www.facebook.com/marketplace/item/111111111/?ref=selling'],
      '111111111',
    ),
    false,
  );
  assert.equal(
    hasForeignMarketplaceItemLink(
      ['/marketplace/item/111111111/', '/marketplace/item/222222222/'],
      '111111111',
    ),
    true,
  );

  // M21: isMarketplaceThreadContext rejects personal INBOX threads and accepts Marketplace context
  assert.equal(
    isMarketplaceThreadContext(
      [{ thread_key: { thread_fbid: '1131234403659374' }, folder: 'INBOX', name: 'Family Chat' }],
      '<div>Personal chat</div>',
      'https://www.facebook.com/messages/t/1131234403659374/',
      '1131234403659374',
    ),
    false,
  );
  assert.equal(
    isMarketplaceThreadContext(
      [{ thread_key: { thread_fbid: '888888888888888' }, marketplace_thread_data: { listing: { marketplace_listing_title: 'Cykel' } } }],
      '<div>Marketplace</div>',
      'https://www.facebook.com/messages/e2ee/t/888888888888888/',
      '888888888888888',
    ),
    true,
  );

  const dir = await mkdtemp(join(tmpdir(), 'dk-audit-fb-m21-'));
  try {
    await writeFile(join(dir, 'dk-mcp-profile.json'), JSON.stringify({ v: 1, savedAt: '2026-12-20T00:00:00Z' }));
    const env = { DK_FB_PROFILE_DIR: dir };
    let receivedReplyUrl = '';

    const client = new FacebookMarketplaceClient(env, {
      fetchPage: async (url, { mode }) => {
        if (url.endsWith('/messages/')) {
          return {
            finalUrl: url,
            html: `<script type="application/json">${JSON.stringify([
              {
                thread_key: { thread_fbid: '999999999999999' },
                name: 'Katrine · Ladcykel',
                unread_count: 1,
                marketplace_thread_data: { listing: { marketplace_listing_title: 'Nihola Ladcykel' } },
                last_message: { nodes: [{ snippet: 'Kan jeg hente i dag?' }] },
              },
            ])}</script>`,
            graphqlPayloads: [],
            domFallbackListings: [],
            usedMode: mode,
          };
        }
        // Personal chat page with no Marketplace context
        if (url.includes('1131234403659374')) {
          return {
            finalUrl: url,
            html: `<script type="application/json">${JSON.stringify([
              { thread_key: { thread_fbid: '1131234403659374' }, folder: 'INBOX', name: 'Family' },
              { message_id: 'p1', message: { text: 'Private family message' } },
            ])}</script>`,
            graphqlPayloads: [],
            domFallbackListings: [],
            usedMode: mode,
          };
        }
        return {
          finalUrl: url,
          html: `<script type="application/json">${JSON.stringify([
            { message_id: 'm1', message: { text: 'Hej!' } },
          ])}</script>`,
          graphqlPayloads: [],
          domFallbackListings: [],
          usedMode: mode,
        };
      },
      replyToThread: async (threadId, url) => {
        receivedReplyUrl = url;
        return { threadId, url, sent: true };
      },
    });

    // M20: close() closes activeDraftCtx too
    let draftClosed = false;
    (client as unknown as { activeDraftCtx?: { close: () => Promise<void> } }).activeDraftCtx = {
      close: async () => {
        draftClosed = true;
      },
    };
    await client.close();
    assert.equal(draftClosed, true, 'close() must close activeDraftCtx');

    // M21: personal thread is blocked in getThread and replyToThread
    await assert.rejects(() => client.getThread('1131234403659374'), /personal Messenger chats are blocked/i);
    await assert.rejects(
      () => client.replyToThread('1131234403659374', 'hello'),
      /personal Messenger chats are blocked/i,
    );

    // Populate Marketplace inbox cache
    await client.getInbox();

    const srv = new McpServer({ name: 'test-fb-m21', version: '1.0.0' });
    registerFacebookTools(srv, client, { writeEnabled: true, env });
    const { client: mcp, close } = await connectInMemory(srv);
    try {
      const e2eeUrl = 'https://www.facebook.com/messages/e2ee/t/999999999999999/';
      const prev = await mcp.callTool({
        name: 'fb_marketplace_reply',
        arguments: { threadIdOrUrl: e2eeUrl, message: 'Ja, kl. 17 passer fint!' },
      });
      const prevText = (prev.content as Array<{ text: string }>)[0]!.text;
      assert.match(prevText, /Katrine · Ladcykel/, 'reply preview should include cached thread title');
      assert.match(prevText, /Nihola Ladcykel/, 'reply preview should include cached listing title');
      assert.match(prevText, /\/messages\/e2ee\/t\/999999999999999\//);

      const sent = await mcp.callTool({
        name: 'fb_marketplace_reply',
        arguments: { threadIdOrUrl: e2eeUrl, message: 'Ja, kl. 17 passer fint!', confirm: true },
      });
      assert.equal(sent.isError, undefined);
      assert.equal(receivedReplyUrl, e2eeUrl, 'replyToThread must receive preserved E2EE URL');
    } finally {
      await close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// [M22] Oase auth lock owner nonce, getClient rejection reset, ensureLoggedIn token adoption
// ---------------------------------------------------------------------------

test('[M22] Oase auth lock respects owner nonce, getClient recovers after rejection, and ensureLoggedIn adopts disk tokens', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dk-audit-m22-'));
  const env: NodeJS.ProcessEnv = { ...process.env, DK_MCP_DIR: dir, DK_MCP_NO_KEYCHAIN: '1' };

  try {
    // 1. withOaseAuthLock does NOT delete lock if another owner replaced the nonce
    const lockDir = join(dir, 'oase-auth.lock');
    const ownerFile = join(lockDir, 'owner');
    await withOaseAuthLock(async () => {
      const originalNonce = (await readFile(ownerFile, 'utf8')).trim();
      assert.ok(originalNonce.length > 0);
      await writeFile(ownerFile, 'different-owner-nonce');
    }, env);
    assert.equal((await readFile(ownerFile, 'utf8')).trim(), 'different-owner-nonce', 'lock owned by another nonce must not be removed');
    await rm(lockDir, { recursive: true, force: true });

    // 2. getClient clears cached promise on rejection so subsequent call succeeds
    let attempts = 0;
    const oaseId = '11111111-2222-3333-4444-555555555555';
    const goodClient = new OaseClient(
      { ...DEFAULT_OASE_CONFIG, personId: 'p1', refreshToken: 'r1', oases: {} },
      { env, fetchImpl: async () => jsonRes({}) },
    );
    const srv = new McpServer({ name: 'test-m22', version: '1.0.0' });
    registerOaseTools(srv, {
      writeEnabled: false,
      env,
      clientFactory: async () => {
        attempts++;
        if (attempts === 1) throw new Error('transient vault error');
        return goodClient;
      },
    });
    const { client: mcp, close } = await connectInMemory(srv);
    try {
      const r1 = await mcp.callTool({ name: 'oase_list', arguments: {} });
      assert.equal(r1.isError, true);
      const r2 = await mcp.callTool({ name: 'oase_list', arguments: {} });
      assert.equal(r2.isError, undefined);
      assert.match((r2.content as Array<{ text: string }>)[0]!.text, /logged in/);
      assert.equal(attempts, 2);
    } finally {
      await close();
    }

    // 3. ensureLoggedIn calls adoptPersistedTokens before throwing when logged out
    const freshAccess = fakeJwt(3600);
    await saveOaseVault(
      {
        ...DEFAULT_OASE_CONFIG,
        personId: 'p-disk',
        refreshToken: 'refresh-from-disk',
        accessToken: freshAccess,
        oases: { [oaseId]: { id: oaseId, joinedAt: '2026-01-01T00:00:00Z' } },
      },
      env,
    );
    const initiallyLoggedOut = new OaseClient({ ...DEFAULT_OASE_CONFIG, oases: {} }, { env, fetchImpl: async () => jsonRes({}) });
    assert.equal(initiallyLoggedOut.isLoggedIn, false);
    const tok = await initiallyLoggedOut.getAccessToken();
    assert.equal(tok, freshAccess);
    assert.equal(initiallyLoggedOut.isLoggedIn, true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// [M23] Bank/Oase/Theta store exclusive wx key creation, 0700 dir chmod, bank env isolation
// ---------------------------------------------------------------------------

test('[M23] Vault stores create keys exclusively on concurrent writes, enforce 0700 dirs, and bank honors env & ENABLE_BANKING_*', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dk-audit-m23-'));
  await chmod(dir, 0o755);
  const env: NodeJS.ProcessEnv = { ...process.env, DK_MCP_DIR: dir, DK_MCP_NO_KEYCHAIN: '1', THETA_TOKEN: '' };

  try {
    // Concurrent first writes share a single key and all vaults decrypt cleanly
    await Promise.all([
      saveBankVault({ v: 1, appId: 'app-a', sessions: [] }, env),
      saveBankVault({ v: 1, appId: 'app-b', sessions: [] }, env),
      saveOaseVault({ ...DEFAULT_OASE_CONFIG, personId: 'p1', oases: {} }, env),
      saveThetaSession({ token: 'theta-tok-1' }, env),
    ]);

    assert.equal((await stat(dir)).mode & 0o777, 0o700, 'config dir must be chmod 0700');
    assert.equal((await stat(join(dir, 'bank.key'))).mode & 0o777, 0o600);
    assert.equal((await stat(join(dir, 'oase.key'))).mode & 0o777, 0o600);
    assert.equal((await stat(join(dir, 'theta.key'))).mode & 0o777, 0o600);

    const bankLoaded = await loadBankVault(env);
    assert.ok(bankLoaded.appId === 'app-a' || bankLoaded.appId === 'app-b');
    assert.equal((await loadOaseVault(env)).personId, 'p1');
    assert.equal((await loadThetaSession(env))?.token, 'theta-tok-1');

    // EnableBankingClient.fromVaultOrEnv supports ENABLE_BANKING_PRIVATE_KEY_PATH, ENABLE_BANKING_PRIVATE_KEY, and loadBankVault(env)
    const { privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    const pemPath = join(dir, 'eb.pem');
    await writeFile(pemPath, privateKey);

    const fromKeyPath = await EnableBankingClient.fromVaultOrEnv({
      ENABLE_BANKING_APP_ID: 'app-path',
      ENABLE_BANKING_PRIVATE_KEY_PATH: pemPath,
    });
    assert.equal(fromKeyPath?.appId, 'app-path');

    const fromKeyInline = await EnableBankingClient.fromVaultOrEnv({
      ENABLE_BANKING_APP_ID: 'app-inline',
      ENABLE_BANKING_PRIVATE_KEY: privateKey,
    });
    assert.equal(fromKeyInline?.appId, 'app-inline');

    await saveBankVault({ v: 1, appId: 'app-vault', privateKeyPem: privateKey, sessions: [] }, env);
    const fromVault = await EnableBankingClient.fromVaultOrEnv(env);
    assert.equal(fromVault?.appId, 'app-vault');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// [M24+Low] Theta client/tools/login + Bank disconnect/balances/transactions/analytics
// ---------------------------------------------------------------------------

test('[M24+Low] Theta validates JSON/data, guards permalinks, previews joinGroup, and handles ANSI/Ctrl+D/EOF in promptSecret', async () => {
  // 1. Non-JSON 200 throws ThetaApiError
  const badJsonClient = new ThetaClient({
    fetchImpl: async () => new Response('<html>login</html>', { status: 200 }),
    publicOnly: true,
  });
  await assert.rejects(() => badJsonClient.search({ q: 'test' }), (err: unknown) => err instanceof ThetaApiError);

  // 2. Missing res.data on single-object methods throws ThetaApiError
  const emptyDataClient = new ThetaClient({
    fetchImpl: async () => jsonRes({}),
    sessionLoader: async () => ({ v: 1, token: 't1', savedAt: Date.now() }),
  });
  await assert.rejects(() => emptyDataClient.group('101'), (err: unknown) => err instanceof ThetaApiError);
  await assert.rejects(() => emptyDataClient.post(10), (err: unknown) => err instanceof ThetaApiError);
  await assert.rejects(() => emptyDataClient.event(20), (err: unknown) => err instanceof ThetaApiError);
  await assert.rejects(() => emptyDataClient.me(), (err: unknown) => err instanceof ThetaApiError);

  // 3. Permalink host guard
  assert.equal(safeThetaPermalink('/opslag/42', '/opslag/fallback'), 'https://app.theta.dk/opslag/42');
  assert.equal(safeThetaPermalink('https://app.theta.dk/opslag/42', '/opslag/fallback'), 'https://app.theta.dk/opslag/42');
  assert.equal(safeThetaPermalink('//evil.example/phish', '/opslag/42'), 'https://app.theta.dk/opslag/42');
  assert.equal(safeThetaPermalink('https://evil.example/phish', '/opslag/42'), 'https://app.theta.dk/opslag/42');
  assert.equal(safeThetaPermalink('javascript:alert(1)'), '');

  // 4. theta_rsvp preview mentions (and join the host group) when joinGroup=true
  const srv = new McpServer({ name: 'test-theta-rsvp', version: '1.0.0' });
  registerThetaPersonalTools(srv, emptyDataClient, { writeEnabled: true });
  const { client: mcp, close } = await connectInMemory(srv);
  try {
    const withJoin = await mcp.callTool({
      name: 'theta_rsvp',
      arguments: { action: 'rsvp', eventId: 55, status: 'going', joinGroup: true },
    });
    assert.match((withJoin.content as Array<{ text: string }>)[0]!.text, /\(and join the host group\)/);

    const withoutJoin = await mcp.callTool({
      name: 'theta_rsvp',
      arguments: { action: 'rsvp', eventId: 55, status: 'going' },
    });
    assert.doesNotMatch((withoutJoin.content as Array<{ text: string }>)[0]!.text, /join the host group/);
  } finally {
    await close();
  }

  // 5. promptSecret / applySecretInput handle ANSI escapes, Ctrl+D (\u0004), and EOF
  const state = { inEscape: false, inCsi: false };
  const s1 = applySecretInput('', 'pa\u001b[Ass\u001b[3~w\u007fword\r', state);
  assert.equal(s1.action, 'submit');
  assert.equal(s1.buf, 'password');
  assert.equal(applySecretInput('ab', '\u0004').action, 'cancel');

  class MockTtyInput extends EventEmitter {
    isTTY = true;
    isRaw = false;
    setRawMode(v: boolean) {
      this.isRaw = v;
    }
    resume() {}
    pause() {}
  }
  const fakeOut = { write: () => true } as unknown as NodeJS.WriteStream;

  const ttyEof = new MockTtyInput();
  const pEof = promptSecret('Pass: ', ttyEof as unknown as NodeJS.ReadStream, fakeOut);
  ttyEof.emit('end');
  await assert.rejects(() => pEof, /EOF|cancelled/i);

  const ttyCtrlD = new MockTtyInput();
  const pCtrlD = promptSecret('Pass: ', ttyCtrlD as unknown as NodeJS.ReadStream, fakeOut);
  ttyCtrlD.emit('data', Buffer.from('abc\u0004'));
  await assert.rejects(() => pCtrlD, /cancelled/i);
});

test('[M24+Low] Bank fixes Danish Unicode categories, mixed currencies, disconnect safety, per-account balance errors, and truncation warnings', async () => {
  // 1. Danish non-ASCII word boundaries
  assert.equal(classifyDanishMerchant('Ørsted A/S'), 'Bolig, El & Forsyning');
  assert.equal(classifyDanishMerchant('Øresundsbron'), 'Transport & Brændstof');
  assert.equal(classifyDanishMerchant('Øresund'), 'Transport & Brændstof');
  assert.equal(classifyDanishMerchant('Café Norden'), 'Restaurant & Takeaway');
  assert.equal(classifyDanishMerchant('Føtex City'), 'Dagligvarer');

  // 2. Mixed currencies in summarizeSpending
  const mixed = summarizeSpending([
    { booking_date: '2026-11-01', credit_debit_indicator: 'DBIT', transaction_amount: { amount: '100.00', currency: 'DKK' }, creditor: { name: 'Netto' } },
    { booking_date: '2026-11-02', credit_debit_indicator: 'DBIT', transaction_amount: { amount: '50.00', currency: 'EUR' }, creditor: { name: 'Café Paris' } },
  ]);
  assert.equal(mixed.mixedCurrencies, true);
  assert.deepEqual(mixed.currencies, ['DKK', 'EUR']);
  assert.equal(mixed.totalOutflow, 100, 'EUR must not be added directly into DKK outflow');
  assert.equal(mixed.byCurrency.EUR?.totalOutflow, 50);
  assert.match(mixed.currencyWarning ?? '', /Mixed currencies/i);

  // 3. Tool-level tests: ambiguous disconnect, remote deleteSession failure reporting, per-account balances, truncation warning
  const dir = await mkdtemp(join(tmpdir(), 'dk-audit-bank-'));
  const env: NodeJS.ProcessEnv = { ...process.env, DK_MCP_DIR: dir, DK_MCP_NO_KEYCHAIN: '1' };
  const { privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  try {
    await saveBankVault(
      {
        v: 1,
        appId: 'app-bank-test',
        privateKeyPem: privateKey,
        sessions: [
          {
            sessionId: 'sess-nordea-1',
            bankName: 'Nordea Privat',
            country: 'DK',
            connectedAt: Date.now(),
            accounts: [{ uid: 'acc-expired', name: 'Lønkonto', currency: 'DKK', iban: 'DK5000400440116243' }],
          },
          {
            sessionId: 'sess-nordea-2',
            bankName: 'Nordea Erhverv',
            country: 'DK',
            connectedAt: Date.now(),
            accounts: [{ uid: 'acc-healthy', name: 'Opsparing', currency: 'DKK', iban: 'DK5000400440999999' }],
          },
        ],
      },
      env,
    );

    const mockClient = new EnableBankingClient('app-bank-test', privateKey, async (input, init) => {
      const url = String(input);
      if (init?.method === 'DELETE' && url.includes('/sessions/sess-nordea-1')) {
        return jsonRes({ message: 'upstream unavailable' }, 503);
      }
      if (url.includes('/accounts/acc-expired/balances')) {
        return jsonRes({ message: 'consent expired' }, 401);
      }
      if (url.includes('/accounts/acc-healthy/balances')) {
        return jsonRes({ balances: [{ balance_type: 'CLBD', balance_amount: { amount: '12345.00', currency: 'DKK' } }] });
      }
      if (url.includes('/accounts/acc-healthy/transactions')) {
        // Always return continuation_key so maxPages=5 hits truncation
        return jsonRes({
          transactions: [
            {
              booking_date: '2026-11-10',
              credit_debit_indicator: 'DBIT',
              transaction_amount: { amount: '100.00', currency: 'DKK' },
              creditor: { name: 'Ørsted' },
            },
            {
              booking_date: '2026-11-11',
              credit_debit_indicator: 'DBIT',
              transaction_amount: { amount: '25.00', currency: 'EUR' },
              creditor: { name: 'Café Berlin' },
            },
          ],
          continuation_key: 'next-page-token',
        });
      }
      return jsonRes({});
    });

    const srv = new McpServer({ name: 'test-bank-m24', version: '1.0.0' });
    registerBankTools(srv, { env, clientFactory: async () => mockClient });
    const { client: mcp, close } = await connectInMemory(srv);
    try {
      // Per-account error handling in bank_balances: expired bank shows [ERROR] while healthy bank still renders balance
      const balRes = await mcp.callTool({ name: 'bank_balances', arguments: {} });
      const balText = (balRes.content as Array<{ text: string }>)[0]!.text;
      assert.equal(balRes.isError, undefined);
      assert.match(balText, /Nordea Privat.*\[ERROR\].*consent expired/i);
      assert.match(balText, /Nordea Erhverv.*12\.345,00 kr\./);

      // Truncation warning in bank_transactions
      const txRes = await mcp.callTool({ name: 'bank_transactions', arguments: { account: 'acc-healthy' } });
      const txText = (txRes.content as Array<{ text: string }>)[0]!.text;
      assert.match(txText, /truncated after 5 pages/i);
      assert.match(txText, /Ørsted \[Bolig, El & Forsyning\]/);

      // Mixed currency + truncation warning in bank_spending_summary
      const sumRes = await mcp.callTool({ name: 'bank_spending_summary', arguments: { account: 'acc-healthy' } });
      const sumText = (sumRes.content as Array<{ text: string }>)[0]!.text;
      assert.match(sumText, /Mixed currencies detected/i);
      assert.match(sumText, /Totals by currency:/);
      assert.match(sumText, /truncated after 5 pages/i);

      // Ambiguous disconnect refused
      const ambig = await mcp.callTool({
        name: 'bank_accounts',
        arguments: { action: 'disconnect', bankName: 'Nordea', confirm: true },
      });
      assert.equal(ambig.isError, true);
      assert.match((ambig.content as Array<{ text: string }>)[0]!.text, /Ambiguous bankName/i);

      // Exact match disconnect succeeds locally and reports remote deleteSession() failure explicitly
      const disc = await mcp.callTool({
        name: 'bank_accounts',
        arguments: { action: 'disconnect', bankName: 'Nordea Privat', confirm: true },
      });
      const discText = (disc.content as Array<{ text: string }>)[0]!.text;
      assert.equal(disc.isError, undefined);
      assert.match(discText, /Disconnected Nordea Privat/);
      assert.match(discText, /Warning: remote session revocation with Enable Banking failed/i);
      const afterVault = await loadBankVault(env);
      assert.equal(afterVault.sessions.length, 1);
      assert.equal(afterVault.sessions[0]?.bankName, 'Nordea Erhverv');
    } finally {
      await close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
