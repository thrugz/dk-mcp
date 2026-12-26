/**
 * Passive REST & AES-256-GCM encryption client for Oase (oase.app).
 *
 * Adapted from oase-app/oase-mcp (MIT License, Copyright Our Oase ApS) with:
 *   - Encrypted local vault persistence (~/.config/dk-mcp/oase.enc) + cross-process refresh lock
 *   - Strict HTTPS validation on API, KMS, and media URLs + bounded timeouts
 *   - Bounded in-memory caches and path-segment validation
 */

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { DEFAULT_UPSTREAM_TIMEOUT_MS, readBufferBounded, setBoundedCache } from '../../core/http-guard.js';
import {
  AttachmentError,
  AttachmentInput,
  LoadedAttachment,
  MAX_ATTACHMENTS,
  MAX_UPLOAD_BYTES,
  OASE_ENCRYPTED_MIME,
  encryptContainer,
  loadAttachment,
  sniffMimeFromBytes,
} from './attachments.js';
import {
  JoinedOase,
  OaseVaultConfig,
  loadOaseLocalEnv,
  loadOaseVault,
  saveOaseVault,
  withOaseAuthLock,
} from './store.js';

export interface CipherBundle {
  oaseId: string;
  alg: 'AES-GCM';
  kid: string;
  ivBase64: string;
  cipherBase64: string;
}

const TRANSLOADIT_SERVICE = 'https://api2-eu-west-1.transloadit.com';
const TUS_CHUNK_BYTES = 5 * 1024 * 1024;
const MAX_MEDIA_BYTES = 64 * 1024 * 1024;
const MEDIA_TIMEOUT_MS = 30_000;
const MAX_MEDIA_REDIRECTS = 5;
const MAX_CACHE_ENTRIES = 200;

const OASE_MEDIA_HOST_RE =
  /^(?:(?:[a-z0-9-]+\.)*oase\.app|(?:[a-z0-9-]+\.)*transloadit\.com|(?:[a-z0-9-]+\.)*giphy\.com|(?:[a-z0-9-]+\.)*s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com)$/i;
const TRANSLOADIT_HOST_RE = /^(?:[a-z0-9-]+\.)*transloadit\.com$/i;

interface EncryptedBlobMetadata {
  version?: number;
  alg?: string;
  kid: string;
  oaseId: string;
  ivBase64: string;
}

function parseEncryptedContainer(
  data: Buffer,
): { metadata: EncryptedBlobMetadata; cipherWithTag: Buffer } | null {
  if (data.length < 4 + 2 + 16) return null;
  const metadataLength = data.readUInt32LE(0);
  if (metadataLength < 2 || 4 + metadataLength + 16 > data.length) return null;
  try {
    const metadata = JSON.parse(data.subarray(4, 4 + metadataLength).toString('utf8')) as EncryptedBlobMetadata;
    if (metadata.alg !== 'AES-GCM' || !metadata.kid || !metadata.ivBase64) return null;
    return { metadata, cipherWithTag: data.subarray(4 + metadataLength) };
  } catch {
    return null;
  }
}

function asString(v: unknown): string | undefined {
  return typeof v === 'string' && v ? v : undefined;
}

function stripOaseSuffix(name: string): string {
  return name.replace(/\.oase_enc$/, '');
}

function assertHttpsUrl(rawUrl: string, label: string, allowHttpForMock = false): string {
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    throw new OaseError(`Invalid ${label} URL.`);
  }
  if (u.protocol !== 'https:' && !(allowHttpForMock && u.protocol === 'http:')) {
    throw new OaseError(`Refusing non-HTTPS ${label} URL.`);
  }
  if (u.username || u.password) {
    throw new OaseError(`Refusing ${label} URL with embedded credentials.`);
  }
  if (!allowHttpForMock && u.port && u.port !== '443') {
    throw new OaseError(`Refusing ${label} URL on non-standard port.`);
  }
  return u.href;
}

function validatePathSeg(val: string, label: string): string {
  const s = val.trim();
  if (!s || !/^[a-zA-Z0-9._-]{1,128}$/.test(s) || s === '.' || s === '..') {
    throw new OaseError(`Invalid Oase ${label}: "${val}"`);
  }
  return encodeURIComponent(s);
}

function findFirstUrl(value: unknown): string | undefined {
  if (typeof value === 'string') return /^https:\/\//i.test(value) ? value : undefined;
  if (Array.isArray(value)) {
    for (const v of value) {
      const url = findFirstUrl(v);
      if (url) return url;
    }
    return undefined;
  }
  if (value && typeof value === 'object') {
    const original = (value as { images?: { original?: { url?: unknown } } }).images?.original?.url;
    if (typeof original === 'string' && /^https:\/\//i.test(original)) return original;
    for (const v of Object.values(value)) {
      const url = findFirstUrl(v);
      if (url) return url;
    }
  }
  return undefined;
}

interface KeyProof {
  jwt: string;
  key_url: string;
}

interface RawKey {
  kid: string;
  base64: string;
}

interface JoinPreview {
  oase?: {
    uuid?: string;
    is_member?: boolean;
    realm_oase_id?: string | null;
    join_url_enabled?: boolean;
    name_cipher_bundle?: CipherBundle;
  };
}

export class OaseError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly body?: unknown,
  ) {
    super(message);
    this.name = 'OaseError';
  }
}

function jwtExpMs(jwt: string): number | null {
  try {
    const payload = jwt.split('.')[1];
    if (!payload) return null;
    const json = Buffer.from(payload, 'base64url').toString('utf8');
    const { exp } = JSON.parse(json) as { exp?: number };
    return typeof exp === 'number' ? exp * 1000 : null;
  } catch {
    return null;
  }
}

export interface MediaAttachment {
  index: number;
  id?: string;
  kind?: string;
  mime?: string;
  name?: string;
  encrypted: boolean;
}

export interface FetchedMedia {
  data: Buffer;
  mime?: string;
  name?: string;
  encrypted: boolean;
}

export interface OasePost {
  id: string;
  version: string;
  from: string;
  mine: boolean;
  title?: string;
  text?: string;
  at?: string;
  deleted: boolean;
  media: MediaAttachment[];
}

export interface MessageReaction {
  by: string;
  mine: boolean;
  emoji?: string;
  name?: string;
}

export interface ChatMessage {
  id: string;
  version: string;
  from: string;
  mine: boolean;
  text?: string;
  bodyType?: string;
  at?: string;
  type: string;
  deleted: boolean;
  chatId: string;
  reactedByMe: boolean;
  reactions: MessageReaction[];
  fromName?: string;
  media: MediaAttachment[];
}

export interface OaseClientDeps {
  fetchImpl?: typeof fetch;
  env?: NodeJS.ProcessEnv;
  loadVault?: () => Promise<OaseVaultConfig>;
  saveVault?: (cfg: OaseVaultConfig) => Promise<void>;
  withLock?: <T>(fn: () => Promise<T>) => Promise<T>;
}

export class OaseClient {
  private accessToken: string | null = null;
  private accessTokenExpMs = 0;
  private keyCache = new Map<string, RawKey>();
  private participantCache = new Map<string, string>();
  private nameCache = new Map<string, Map<string, string>>();
  private threadRoots = new Map<string, string>();
  private rawMediaByMessage = new Map<string, Array<Record<string, unknown>>>();

  private readonly fetchImpl: typeof fetch;
  private readonly env: NodeJS.ProcessEnv;
  private readonly loadVaultFn: () => Promise<OaseVaultConfig>;
  private readonly saveVaultFn: (cfg: OaseVaultConfig) => Promise<void>;
  private readonly withLockFn: <T>(fn: () => Promise<T>) => Promise<T>;
  private readonly allowHttpForMock: boolean;

  constructor(
    private config: OaseVaultConfig,
    deps: OaseClientDeps = {},
  ) {
    this.env = deps.env ?? process.env;
    this.fetchImpl = deps.fetchImpl ?? fetch;
    this.allowHttpForMock = Boolean(deps.fetchImpl);
    this.loadVaultFn = deps.loadVault ?? (() => loadOaseVault(this.env));
    this.saveVaultFn = deps.saveVault ?? ((c) => saveOaseVault(c, this.env));
    this.withLockFn = deps.withLock ?? ((fn) => withOaseAuthLock(fn, this.env));
    assertHttpsUrl(this.config.apiRoot, 'Oase API', this.allowHttpForMock);
    assertHttpsUrl(this.config.kmsRoot, 'Oase KMS', this.allowHttpForMock);
    if (this.config.accessToken) {
      const exp = jwtExpMs(this.config.accessToken);
      if (exp && Date.now() < exp - 60_000) {
        this.accessToken = this.config.accessToken;
        this.accessTokenExpMs = exp;
      }
    }
  }

  private async persist(): Promise<void> {
    await this.saveVaultFn(this.config);
  }

  private async raw(
    url: string,
    init: RequestInit & { bearer?: string; timeoutMs?: number } = {},
  ): Promise<Response> {
    const { bearer, headers, timeoutMs, ...rest } = init;
    const checkedUrl = assertHttpsUrl(url, 'Oase', this.allowHttpForMock);
    const h = new Headers(headers);
    h.set('accept', 'application/json');
    if (bearer) h.set('authorization', `Bearer ${bearer}`);
    return this.fetchImpl(checkedUrl, {
      ...rest,
      headers: h,
      signal: rest.signal ?? AbortSignal.timeout(timeoutMs ?? DEFAULT_UPSTREAM_TIMEOUT_MS),
    });
  }

  private async json<T>(res: Response, context: string): Promise<T> {
    const text = await res.text();
    let body: unknown = text;
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        /* keep text */
      }
    }
    if (!res.ok) {
      throw new OaseError(
        `${context} failed (${res.status})${
          typeof body === 'object' ? `: ${JSON.stringify(body)}` : text ? `: ${text}` : ''
        }`,
        res.status,
        body,
      );
    }
    return body as T;
  }

  private api(path: string): string {
    return `${this.config.apiRoot.replace(/\/$/, '')}/${path.replace(/^\//, '')}`;
  }

  get apiRoot(): string {
    return this.config.apiRoot;
  }

  // ---- Auth ----

  private async exchange(idToken: string): Promise<{
    person_id: string;
    access_token: string;
    refresh_token: string;
  }> {
    return this.json(
      await this.raw(this.api('oauth2/token'), { method: 'POST', bearer: idToken }),
      'oauth2/token',
    );
  }

  private applyIdentity(token: { person_id: string; access_token: string; refresh_token: string }): void {
    this.config.personId = token.person_id;
    this.config.refreshToken = token.refresh_token;
    this.config.accessToken = token.access_token;
    this.accessToken = token.access_token;
    this.accessTokenExpMs = jwtExpMs(token.access_token) ?? Date.now() + 60_000;
  }

  get isLoggedIn(): boolean {
    return Boolean(this.config.refreshToken);
  }

  private async ensureLoggedIn(): Promise<void> {
    if (!this.config.refreshToken) {
      await this.adoptPersistedTokens();
    }
    if (!this.config.refreshToken) {
      throw new OaseError('Not logged in to Oase. Run `dk-mcp login oase` in your terminal to sign in with Promise.');
    }
  }

  async loginWithPromise(idToken: string): Promise<string> {
    const previousPerson = this.config.personId;
    const token = await this.exchange(idToken.trim());
    this.applyIdentity(token);
    if (token.person_id !== previousPerson) {
      this.config.oases = {};
      this.config.defaultOaseId = undefined;
    }
    await this.persist();
    return token.person_id;
  }

  private hasFreshAccessToken(): boolean {
    return Boolean(this.accessToken && Date.now() < this.accessTokenExpMs - 60_000);
  }

  private async adoptPersistedTokens(): Promise<void> {
    try {
      const disk = await this.loadVaultFn();
      if (disk.refreshToken && disk.refreshToken !== this.config.refreshToken) {
        this.config.refreshToken = disk.refreshToken;
      }
      if (disk.personId) this.config.personId = disk.personId;
      if (disk.accessToken) {
        const exp = jwtExpMs(disk.accessToken);
        if (exp && Date.now() < exp - 60_000) {
          this.accessToken = disk.accessToken;
          this.accessTokenExpMs = exp;
        }
      }
    } catch {
      /* keep current in-memory state */
    }
  }

  async getAccessToken(): Promise<string> {
    await this.ensureLoggedIn();
    if (this.hasFreshAccessToken()) return this.accessToken!;

    await this.adoptPersistedTokens();
    if (this.hasFreshAccessToken()) return this.accessToken!;

    return this.withLockFn(async () => {
      await this.adoptPersistedTokens();
      if (this.hasFreshAccessToken()) return this.accessToken!;

      let token: { access_token: string; refresh_token?: string };
      try {
        token = await this.json<{ access_token: string; refresh_token?: string }>(
          await this.raw(this.api('oauth2/refresh'), {
            method: 'POST',
            bearer: this.config.refreshToken,
          }),
          'oauth2/refresh',
        );
      } catch (e) {
        if (e instanceof OaseError && e.status === 401) {
          throw new OaseError(
            'The Oase session was revoked (refresh token no longer valid). Run `dk-mcp login oase` to sign in again.',
            e.status,
            e.body,
          );
        }
        throw e;
      }
      this.accessToken = token.access_token;
      this.accessTokenExpMs = jwtExpMs(token.access_token) ?? Date.now() + 60_000;
      this.config.accessToken = token.access_token;
      if (token.refresh_token) this.config.refreshToken = token.refresh_token;
      await this.persist();
      return this.accessToken;
    });
  }

  private async authed<T>(method: string, path: string, body?: unknown): Promise<T> {
    const bearer = await this.getAccessToken();
    const init: RequestInit & { bearer: string } = { method, bearer };
    if (body !== undefined) {
      init.body = JSON.stringify(body);
      init.headers = { 'content-type': 'application/json' };
    }
    return this.json<T>(await this.raw(this.api(path), init), `${method} ${path}`);
  }

  // ---- Invite links & joining ----

  static parseInvite(input: string): { oaseId: string; phrase: string } {
    const trimmed = input.trim();
    const m = trimmed.match(/oase\/([^/\s?#]+)\/join\/([^/\s?#]+)/i);
    if (m) return { oaseId: m[1]!, phrase: m[2]! };
    const parts = trimmed.split(/[\s/]+/).filter(Boolean);
    if (parts.length === 2) return { oaseId: parts[0]!, phrase: parts[1]! };
    throw new OaseError(
      `Could not parse invite link. Expected https://oase.app/oase/<oase_id>/join/<phrase>, got: ${input}`,
    );
  }

  async joinPreview(oaseId: string, phrase: string): Promise<JoinPreview> {
    return this.authed<JoinPreview>(
      'GET',
      `v1/iam/oases/${validatePathSeg(oaseId, 'oaseId')}/join/${validatePathSeg(phrase, 'phrase')}`,
    );
  }

  async join(inviteLink: string, displayName?: string): Promise<JoinedOase> {
    const { oaseId, phrase } = OaseClient.parseInvite(inviteLink);
    await this.ensureLoggedIn();
    const safeOaseId = validatePathSeg(oaseId, 'oaseId');
    const safePhrase = validatePathSeg(phrase, 'phrase');

    const preview = await this.joinPreview(oaseId, phrase).catch(() => undefined);
    if (preview?.oase?.join_url_enabled === false) {
      throw new OaseError("This oase's join URL is currently disabled by an admin.");
    }

    await this.authed('PUT', `v1/iam/oases/${safeOaseId}/join/${safePhrase}`, {});

    const record: JoinedOase = { id: oaseId, joinedAt: new Date().toISOString() };
    this.config.oases[oaseId] = record;
    this.config.defaultOaseId = oaseId;
    await this.persist();

    const profileOaseId = preview?.oase?.realm_oase_id || oaseId;
    const name = displayName || this.config.displayName;
    try {
      await this.waitForParticipation(profileOaseId);
      if (preview?.oase?.name_cipher_bundle) {
        const decryptedName = await this.decryptBundleSafe(oaseId, preview.oase.name_cipher_bundle);
        if (decryptedName) {
          record.name = decryptedName;
          await this.persist();
        }
      }
      await this.setDisplayName(profileOaseId, name);
    } catch {
      /* display name is best-effort after join */
    }
    return record;
  }

  // ---- Encryption & KMS ----

  private async keyProof(oaseId: string, kid = 'current'): Promise<KeyProof> {
    return this.authed<KeyProof>(
      'GET',
      `v1/oases/${validatePathSeg(oaseId, 'oaseId')}/security/key_requests/${validatePathSeg(kid, 'kid')}`,
    );
  }

  private async waitForParticipation(oaseId: string, timeoutMs = 10_000): Promise<void> {
    const start = Date.now();
    let delay = 300;
    for (;;) {
      try {
        await this.keyProof(oaseId, 'current');
        return;
      } catch (e) {
        const status = e instanceof OaseError ? e.status : undefined;
        const transient = status === 403 || status === 404;
        if (!transient || Date.now() - start > timeoutMs) throw e;
        await new Promise((r) => setTimeout(r, delay));
        delay = Math.min(delay * 1.5, 2000);
      }
    }
  }

  private assertTransloaditUrl(rawUrl: string, serviceOrigin: string, label: string): URL {
    const checked = assertHttpsUrl(rawUrl, label, this.allowHttpForMock);
    const u = new URL(checked);
    const allowedByHost = TRANSLOADIT_HOST_RE.test(u.hostname);
    const allowedByMockService = this.allowHttpForMock && u.origin === serviceOrigin;
    if (!allowedByHost && !allowedByMockService) {
      throw new OaseError(`Refusing ${label} on unexpected host: ${u.hostname}`);
    }
    return u;
  }

  private async fetchRawKey(oaseId: string, kid = 'current'): Promise<RawKey> {
    const cacheKey = `${oaseId}:${kid}`;
    const cached = this.keyCache.get(cacheKey);
    if (cached) return cached;
    const proof = await this.keyProof(oaseId, kid);
    const expectedOrigin = new URL(assertHttpsUrl(this.config.kmsRoot, 'Oase KMS', this.allowHttpForMock)).origin;
    const keyUrl = new URL(assertHttpsUrl(proof.key_url, 'Oase KMS key', this.allowHttpForMock));
    if (keyUrl.origin !== expectedOrigin) {
      throw new OaseError(`Refusing KMS key_url on unexpected origin: ${keyUrl.origin}`);
    }
    const res = await this.raw(keyUrl.href, { bearer: proof.jwt, redirect: 'manual' });
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel().catch(() => undefined);
      throw new OaseError(`Refusing redirect from KMS key endpoint (${res.status}).`, res.status);
    }
    const key = await this.json<RawKey>(res, 'KMS get key');
    setBoundedCache(this.keyCache, cacheKey, key, MAX_CACHE_ENTRIES);
    setBoundedCache(this.keyCache, `${oaseId}:${key.kid}`, key, MAX_CACHE_ENTRIES);
    return key;
  }

  async encrypt(oaseId: string, clearText: string): Promise<CipherBundle> {
    const key = await this.fetchRawKey(oaseId, 'current');
    const keyBuf = Buffer.from(key.base64, 'base64');
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', keyBuf, iv);
    const enc = Buffer.concat([cipher.update(clearText, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return {
      oaseId,
      alg: 'AES-GCM',
      kid: key.kid,
      ivBase64: iv.toString('base64'),
      cipherBase64: Buffer.concat([enc, tag]).toString('base64'),
    };
  }

  async decrypt(bundle: CipherBundle): Promise<string> {
    const key = await this.fetchRawKey(bundle.oaseId, bundle.kid || 'current');
    const keyBuf = Buffer.from(key.base64, 'base64');
    const iv = Buffer.from(bundle.ivBase64, 'base64');
    const combined = Buffer.from(bundle.cipherBase64, 'base64');
    if (combined.length < 16) throw new OaseError('Invalid cipher bundle (too short).');
    const tag = combined.subarray(combined.length - 16);
    const data = combined.subarray(0, combined.length - 16);
    const decipher = createDecipheriv('aes-256-gcm', keyBuf, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  }

  // ---- Attachments upload (optional, requires OASE_TRANSLOADIT_KEY + OASE_TRANSLOADIT_TEMPLATE) ----

  async uploadAttachments(oaseId: string, inputs: AttachmentInput[]): Promise<Array<Record<string, unknown>>> {
    if (inputs.length === 0) return [];
    if (inputs.length > MAX_ATTACHMENTS) {
      throw new AttachmentError(`Too many attachments (${inputs.length}; limit ${MAX_ATTACHMENTS}).`);
    }
    const loaded: LoadedAttachment[] = [];
    for (const input of inputs) loaded.push(await loadAttachment(input, MAX_UPLOAD_BYTES, this.env));
    const items: Array<Record<string, unknown>> = [];
    for (const file of loaded) items.push(await this.uploadOne(oaseId, file));
    return items;
  }

  private async uploadOne(oaseId: string, file: LoadedAttachment): Promise<Record<string, unknown>> {
    const key = await this.fetchRawKey(oaseId, 'current');
    const container = encryptContainer(file.data, Buffer.from(key.base64, 'base64'), oaseId, key.kid);
    const anon = randomBytes(9).toString('hex');
    const uploadName = `${oaseId}.${anon}.oase`;
    const { assemblyId, uploadURL } = await this.tusUpload(container, uploadName);
    const originalFile: Record<string, unknown> = {
      size: file.data.length,
      name_cipher_bundle: await this.encrypt(oaseId, file.name),
      mime_cipher_bundle: await this.encrypt(oaseId, file.mime),
    };
    if (file.width) originalFile.width = file.width;
    if (file.height) originalFile.height = file.height;
    return {
      provider: 'transloadit',
      id: assemblyId,
      file: { uploadURL },
      mime: OASE_ENCRYPTED_MIME,
      originalFile,
    };
  }

  private async tusUpload(body: Buffer, filename: string): Promise<{ assemblyId: string; uploadURL: string }> {
    const rawService = (this.env.OASE_TRANSLOADIT_SERVICE || TRANSLOADIT_SERVICE).replace(/\/$/, '');
    const serviceUrl = new URL(assertHttpsUrl(rawService, 'Transloadit service', this.allowHttpForMock));
    if (!TRANSLOADIT_HOST_RE.test(serviceUrl.hostname) && !this.allowHttpForMock) {
      throw new OaseError(`Refusing Transloadit service on unexpected host: ${serviceUrl.hostname}`);
    }
    const local = await loadOaseLocalEnv(this.env);
    const key = this.env.OASE_TRANSLOADIT_KEY || local.OASE_TRANSLOADIT_KEY;
    const template = this.env.OASE_TRANSLOADIT_TEMPLATE || local.OASE_TRANSLOADIT_TEMPLATE;
    if (!key || !template) {
      throw new AttachmentError(
        'Sending attachments needs OASE_TRANSLOADIT_KEY and OASE_TRANSLOADIT_TEMPLATE in env or ~/.config/dk-mcp/oase.env.',
      );
    }
    const form = new FormData();
    form.set('params', JSON.stringify({ auth: { key }, template_id: template }));
    form.set('tus_num_expected_upload_files', '1');
    const asmRes = await this.raw(`${rawService}/assemblies`, {
      method: 'POST',
      body: form,
      timeoutMs: MEDIA_TIMEOUT_MS,
      redirect: 'manual',
    });
    if (asmRes.status >= 300 && asmRes.status < 400) {
      await asmRes.body?.cancel().catch(() => undefined);
      throw new OaseError(`Refusing redirect from Transloadit assembly endpoint (${asmRes.status}).`, asmRes.status);
    }
    const asm = await this.json<{ assembly_id: string; assembly_ssl_url: string; tus_url: string }>(
      asmRes,
      'Transloadit create assembly',
    );
    if (!asm.tus_url || !asm.assembly_ssl_url) {
      throw new OaseError('Transloadit returned no tus_url for the assembly.');
    }
    const tusUrl = this.assertTransloaditUrl(asm.tus_url, serviceUrl.origin, 'Transloadit tus_url');
    const b64 = (v: string) => Buffer.from(v, 'utf8').toString('base64');
    const create = await this.raw(tusUrl.href, {
      method: 'POST',
      timeoutMs: MEDIA_TIMEOUT_MS,
      redirect: 'manual',
      headers: {
        'tus-resumable': '1.0.0',
        'upload-length': String(body.length),
        'upload-metadata': [
          `assembly_url ${b64(asm.assembly_ssl_url)}`,
          `fieldname ${b64('file')}`,
          `filename ${b64(filename)}`,
          `name ${b64(filename)}`,
          `type ${b64(OASE_ENCRYPTED_MIME)}`,
          `filetype ${b64(OASE_ENCRYPTED_MIME)}`,
        ].join(','),
      },
    });
    if (create.status >= 300 && create.status < 400) {
      await create.body?.cancel().catch(() => undefined);
      throw new OaseError(`Refusing redirect from Transloadit tus create (${create.status}).`, create.status);
    }
    if (!create.ok) throw new OaseError(`Upload create failed (${create.status}).`, create.status);
    const location = create.headers.get('location');
    if (!location) throw new OaseError('Upload create returned no Location.');
    const uploadUrlObj = this.assertTransloaditUrl(
      new URL(location, tusUrl.href).toString(),
      serviceUrl.origin,
      'Transloadit upload Location',
    );
    const uploadURL = uploadUrlObj.href;
    let offset = 0;
    while (offset < body.length) {
      const chunk = body.subarray(offset, offset + TUS_CHUNK_BYTES);
      const res = await this.raw(uploadURL, {
        method: 'PATCH',
        timeoutMs: MEDIA_TIMEOUT_MS,
        redirect: 'manual',
        headers: {
          'tus-resumable': '1.0.0',
          'content-type': 'application/offset+octet-stream',
          'upload-offset': String(offset),
        },
        body: new Uint8Array(chunk),
      });
      if (res.status >= 300 && res.status < 400) {
        await res.body?.cancel().catch(() => undefined);
        throw new OaseError(`Refusing redirect from Transloadit upload chunk (${res.status}).`, res.status);
      }
      if (!res.ok) throw new OaseError(`Upload failed (${res.status}).`, res.status);
      const next = Number(res.headers.get('upload-offset'));
      offset = Number.isFinite(next) && next > offset ? next : offset + chunk.length;
    }
    return { assemblyId: asm.assembly_id, uploadURL };
  }

  // ---- Profile & messaging ----

  async setDisplayName(oaseId: string, name: string): Promise<void> {
    const nameCipherBundle = await this.encrypt(oaseId, name);
    await this.authed('PUT', `v1/oases/${validatePathSeg(oaseId, 'oaseId')}/feel/me`, {
      name_cipher_bundle: nameCipherBundle,
    });
    this.config.displayName = name;
    await this.persist();
  }

  async resolveThreadRoot(oaseId: string, messageId: string): Promise<string> {
    const cached = this.threadRoots.get(messageId);
    if (cached) return cached;
    try {
      await this.chatEvolve(oaseId, '');
    } catch {
      /* fallback to messageId */
    }
    const root = this.threadRoots.get(messageId) ?? messageId;
    setBoundedCache(this.threadRoots, messageId, root, MAX_CACHE_ENTRIES);
    return root;
  }

  async sendMessage(
    oaseId: string,
    message: string,
    threadMessageId?: string,
    attachments: AttachmentInput[] = [],
  ): Promise<string> {
    const media = await this.uploadAttachments(oaseId, attachments);
    let rootId = threadMessageId;
    if (rootId) rootId = await this.resolveThreadRoot(oaseId, rootId);
    const bundle = await this.encrypt(oaseId, message);
    const chatId = rootId ? `${oaseId}/m/${rootId}` : oaseId;
    const res = await this.authed<{ id: string }>(
      'POST',
      `v1/oases/${validatePathSeg(oaseId, 'oaseId')}/messaging/messages`,
      { chat_id: chatId, body_cipher_bundle: bundle, body_type: 'markdown', media },
    );
    return res.id;
  }

  async react(oaseId: string, messageId: string, reaction: string): Promise<void> {
    const bundle = await this.encrypt(oaseId, reaction);
    await this.authed(
      'POST',
      `v1/oases/${validatePathSeg(oaseId, 'oaseId')}/messaging/messages/${validatePathSeg(messageId, 'messageId')}/reactions`,
      { reaction_cipher_bundle: bundle },
    );
  }

  async updateMessage(oaseId: string, messageId: string, newText: string): Promise<string> {
    const { messages } = await this.chatEvolve(oaseId, '');
    const msg = messages.find((m) => m.id === messageId);
    if (!msg) {
      throw new OaseError(`Message ${messageId} isn't in the recent chat history, so it can't be edited.`);
    }
    const bundle = await this.encrypt(oaseId, newText);
    const media = this.rawMediaByMessage.get(messageId) ?? [];
    await this.authed(
      'PUT',
      `v1/oases/${validatePathSeg(oaseId, 'oaseId')}/messaging/messages/${validatePathSeg(messageId, 'messageId')}`,
      { oase_id: oaseId, chat_id: msg.chatId, body_cipher_bundle: bundle, media },
    );
    return messageId;
  }

  async deleteMessage(oaseId: string, messageId: string): Promise<void> {
    await this.authed(
      'DELETE',
      `v1/oases/${validatePathSeg(oaseId, 'oaseId')}/messaging/messages/${validatePathSeg(messageId, 'messageId')}`,
    );
  }

  // ---- Feed posts ("opslag") ----

  async sendPost(
    oaseId: string,
    body: string,
    title = '',
    attachments: AttachmentInput[] = [],
  ): Promise<string> {
    const media = await this.uploadAttachments(oaseId, attachments);
    const [titleBundle, bodyBundle] = await Promise.all([
      this.encrypt(oaseId, title.trim()),
      this.encrypt(oaseId, body.trim()),
    ]);
    const res = await this.authed<{ id: string }>(
      'POST',
      `v1/oases/${validatePathSeg(oaseId, 'oaseId')}/messaging/posts`,
      {
        chat_id: oaseId,
        body_cipher_bundle: bodyBundle,
        body_type: 'markdown',
        media,
        type: 'post',
        title_cipher_bundle: titleBundle,
      },
    );
    return res.id;
  }

  async readRecentPosts(oaseId: string, limit = 10): Promise<OasePost[]> {
    const res = await this.authed<{ collection?: Array<Record<string, unknown>> }>(
      'GET',
      `v1/oases/${validatePathSeg(oaseId, 'oaseId')}/messaging/projections/posts/evolve?chat_id=${encodeURIComponent(oaseId)}&from_version=`,
    );
    const me = await this.getMyParticipantId(oaseId);
    const posts: OasePost[] = [];
    for (const m of res.collection || []) {
      if (String(m.type ?? '') !== 'post') continue;
      const deleted = m.deleted_by_participant_id != null;
      const id = String(m.id ?? '');
      if (!id || deleted) continue;
      setBoundedCache(this.threadRoots, id, id, MAX_CACHE_ENTRIES);
      const rawAttachments = ([] as Array<Record<string, unknown>>).concat(
        Array.isArray(m.media) ? (m.media as Array<Record<string, unknown>>) : [],
        Array.isArray(m.files) ? (m.files as Array<Record<string, unknown>>) : [],
      );
      let media: MediaAttachment[] = [];
      if (rawAttachments.length) {
        setBoundedCache(this.rawMediaByMessage, id, rawAttachments, MAX_CACHE_ENTRIES);
        media = await Promise.all(rawAttachments.map((item, i) => this.describeMediaItem(oaseId, item, i)));
      }
      const from = String(m.participant_id ?? '');
      posts.push({
        id,
        version: String(m.version ?? ''),
        from,
        mine: from === me,
        title: await this.decryptBundleSafe(oaseId, m.post_title_cipher_bundle),
        text: await this.decryptBundleSafe(oaseId, m.body_cipher_bundle),
        at: m.created_at ? String(m.created_at) : undefined,
        deleted,
        media,
      });
    }
    posts.sort((a, b) => (a.version < b.version ? -1 : a.version > b.version ? 1 : 0));
    return posts.slice(-limit);
  }

  async updatePost(oaseId: string, postId: string, body: string, title?: string): Promise<string> {
    const posts = await this.readRecentPosts(oaseId, 100);
    const existing = posts.find((p) => p.id === postId);
    if (!existing) {
      throw new OaseError(`Post ${postId} isn't in the recent feed, so it can't be edited.`);
    }
    const newTitle = title !== undefined ? title : existing.title ?? '';
    const [titleBundle, bodyBundle] = await Promise.all([
      this.encrypt(oaseId, newTitle.trim()),
      this.encrypt(oaseId, body.trim()),
    ]);
    const media = this.rawMediaByMessage.get(postId) ?? [];
    await this.authed(
      'PUT',
      `v1/oases/${validatePathSeg(oaseId, 'oaseId')}/messaging/posts/${validatePathSeg(postId, 'postId')}`,
      {
        oase_id: oaseId,
        chat_id: oaseId,
        body_cipher_bundle: bodyBundle,
        body_type: 'markdown',
        media,
        type: 'post',
        title_cipher_bundle: titleBundle,
      },
    );
    return postId;
  }

  async deletePost(oaseId: string, postId: string): Promise<void> {
    await this.authed(
      'DELETE',
      `v1/oases/${validatePathSeg(oaseId, 'oaseId')}/messaging/posts/${validatePathSeg(postId, 'postId')}`,
    );
  }

  // ---- Reading chat & participant names ----

  async getMyParticipantId(oaseId: string): Promise<string> {
    const cached = this.participantCache.get(oaseId);
    if (cached) return cached;
    const me = await this.authed<{ id?: string; uuid?: string }>(
      'GET',
      `v1/oases/${validatePathSeg(oaseId, 'oaseId')}/feel/me`,
    );
    const pid = me.id || me.uuid;
    if (!pid) throw new OaseError('Could not resolve my participant_id.');
    setBoundedCache(this.participantCache, oaseId, pid, MAX_CACHE_ENTRIES);
    return pid;
  }

  async resolveNames(oaseId: string, ids: Iterable<string>): Promise<Map<string, string>> {
    const wanted = [...new Set([...ids].filter(Boolean))];
    const out = new Map<string, string>();
    if (!wanted.length) return out;
    try {
      let cache = this.nameCache.get(oaseId);
      if (!cache || wanted.some((id) => !cache!.has(id))) {
        cache = await this.refreshRoster(oaseId, cache);
        setBoundedCache(this.nameCache, oaseId, cache, 50);
      }
      for (const id of wanted) {
        const n = cache.get(id);
        if (n) out.set(id, n);
      }
    } catch {
      /* participant names are optional */
    }
    return out;
  }

  private async refreshRoster(oaseId: string, prev: Map<string, string> = new Map()): Promise<Map<string, string>> {
    const res = await this.authed<{ collection?: Array<Record<string, unknown>> }>(
      'GET',
      `v1/oases/${validatePathSeg(oaseId, 'oaseId')}/participants/projections/list/evolve?from_version=`,
    );
    const next = new Map(prev);
    for (const p of res.collection ?? []) {
      const id = String(p.participant_id ?? p.id ?? '');
      if (!id) continue;
      if (p.deleted_at) {
        next.delete(id);
        continue;
      }
      const name =
        (await this.decryptBundleSafe(oaseId, p.participant_name_cipher_bundle)) ??
        asString(p.participant_name);
      if (name?.trim()) next.set(id, name.trim());
    }
    return next;
  }

  async chatEvolve(
    oaseId: string,
    fromVersion: string,
    chatId: string = oaseId,
  ): Promise<{ toVersion: string; messages: ChatMessage[] }> {
    const res = await this.authed<{ to_version?: string; collection?: Array<Record<string, unknown>> }>(
      'GET',
      `v1/oases/${validatePathSeg(oaseId, 'oaseId')}/messaging/projections/chat/evolve?chat_id=${encodeURIComponent(chatId)}&from_version=${encodeURIComponent(fromVersion)}`,
    );
    const me = await this.getMyParticipantId(oaseId);
    const decoded: ChatMessage[] = [];
    for (const m of res.collection || []) {
      const type = String(m.type ?? '');
      const from = String(m.participant_id ?? '');
      const deleted = m.deleted_by_participant_id != null;
      const bundle = m.body_cipher_bundle as CipherBundle | undefined;
      let text: string | undefined;
      if (type === 'message' && bundle && !deleted) {
        if (!bundle.oaseId || bundle.oaseId === oaseId) {
          try {
            text = await this.decrypt({ ...bundle, oaseId });
          } catch {
            /* leave undefined */
          }
        }
      }
      const id = String(m.id ?? '');
      const msgChatId = String(m.chat_id ?? '');
      if (id) {
        setBoundedCache(this.threadRoots, id, msgChatId.match(/\/m\/([^/]+)/)?.[1] ?? id, MAX_CACHE_ENTRIES);
      }
      const rawAttachments = ([] as Array<Record<string, unknown>>).concat(
        Array.isArray(m.media) ? (m.media as Array<Record<string, unknown>>) : [],
        Array.isArray(m.files) ? (m.files as Array<Record<string, unknown>>) : [],
      );
      let media: MediaAttachment[] = [];
      if (id && rawAttachments.length && !deleted) {
        setBoundedCache(this.rawMediaByMessage, id, rawAttachments, MAX_CACHE_ENTRIES);
        media = await Promise.all(rawAttachments.map((item, i) => this.describeMediaItem(oaseId, item, i)));
      }
      const reactions = Array.isArray(m.reactions) ? (m.reactions as Array<Record<string, unknown>>) : [];
      const decodedReactions: MessageReaction[] = [];
      for (const r of reactions) {
        const by = String(r.participant_id ?? '');
        let emoji: string | undefined;
        if (r.reaction != null) {
          emoji = String(r.reaction);
        } else if (r.reaction_cipher_bundle && typeof r.reaction_cipher_bundle === 'object') {
          const rb = r.reaction_cipher_bundle as CipherBundle;
          if (!rb.oaseId || rb.oaseId === oaseId) {
            try {
              emoji = await this.decrypt({ ...rb, oaseId });
            } catch {
              /* skip undecryptable */
            }
          }
        }
        decodedReactions.push({ by, mine: by === me, emoji });
      }
      decoded.push({
        id,
        version: String(m.version ?? ''),
        from,
        mine: from === me,
        text,
        bodyType: m.body_type ? String(m.body_type) : undefined,
        at: m.created_at ? String(m.created_at) : undefined,
        type,
        deleted,
        chatId: msgChatId,
        reactedByMe: reactions.some((r) => String(r.participant_id ?? '') === me),
        reactions: decodedReactions,
        media,
      });
    }
    const names = await this.resolveNames(oaseId, [
      ...decoded.map((m) => m.from),
      ...decoded.flatMap((m) => m.reactions.map((r) => r.by)),
    ]);
    if (names.size) {
      for (const m of decoded) {
        const fromName = names.get(m.from);
        if (fromName) m.fromName = fromName;
        for (const r of m.reactions) {
          const n = names.get(r.by);
          if (n) r.name = n;
        }
      }
    }
    decoded.sort((a, b) => (a.version < b.version ? -1 : a.version > b.version ? 1 : 0));
    return { toVersion: res.to_version ?? fromVersion, messages: decoded };
  }

  async readRecentMessages(oaseId: string, limit = 20): Promise<{ messages: ChatMessage[] }> {
    const { messages: all } = await this.chatEvolve(oaseId, '');
    const textual = all.filter((m) => m.type === 'message' && !m.deleted);
    return { messages: textual.slice(-limit) };
  }

  // ---- Media decryption ----

  private async decryptBundleSafe(oaseId: string, bundle: unknown): Promise<string | undefined> {
    if (!bundle || typeof bundle !== 'object') return undefined;
    try {
      const b = bundle as CipherBundle;
      if (b.oaseId && b.oaseId !== oaseId) return undefined;
      const text = await this.decrypt({ ...b, oaseId });
      return text || undefined;
    } catch {
      return undefined;
    }
  }

  private async describeMediaItem(
    oaseId: string,
    item: Record<string, unknown>,
    index: number,
  ): Promise<MediaAttachment> {
    const outerMime = asString(item.mime);
    const encrypted = outerMime === OASE_ENCRYPTED_MIME;
    const name =
      (await this.decryptBundleSafe(oaseId, item.original_file_name_cipher_bundle)) ??
      asString(item.original_file_name);
    const mime =
      (await this.decryptBundleSafe(oaseId, item.original_file_mime_cipher_bundle)) ??
      asString(item.original_file_mime) ??
      (encrypted ? undefined : outerMime);
    return {
      index,
      id: asString(item.id),
      kind: asString(item.type),
      mime,
      name: name ? stripOaseSuffix(name) : undefined,
      encrypted,
    };
  }

  private assertAllowedMediaUrl(rawUrl: string, base?: string): URL {
    let u: URL;
    try {
      u = base ? new URL(rawUrl, base) : new URL(rawUrl);
    } catch {
      throw new OaseError('Invalid Oase attachment URL.');
    }
    if (u.username || u.password) {
      throw new OaseError('Refusing Oase attachment URL with embedded credentials.');
    }
    const apiOrigin = new URL(this.config.apiRoot).origin;
    const isMockLoopback =
      this.allowHttpForMock && (u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.origin === apiOrigin);
    if (u.protocol !== 'https:' && !(isMockLoopback && u.protocol === 'http:')) {
      throw new OaseError('Refusing non-HTTPS Oase attachment URL.');
    }
    if (!isMockLoopback && u.port && u.port !== '443') {
      throw new OaseError('Refusing Oase attachment URL on non-standard port.');
    }
    if (!OASE_MEDIA_HOST_RE.test(u.hostname) && !isMockLoopback) {
      throw new OaseError(`Refusing to fetch Oase attachment from non-allowlisted host: ${u.hostname}`);
    }
    return u;
  }

  private async downloadMediaItem(oaseId: string, item: Record<string, unknown>): Promise<Buffer> {
    let url = asString(item.url) ?? asString(item.original_url);
    if (!url) {
      const giphy = await this.decryptBundleSafe(oaseId, item.giphy_object_cipher_bundle);
      if (giphy) {
        try {
          url = findFirstUrl(JSON.parse(giphy));
        } catch {
          /* ignore */
        }
      }
    }
    if (!url) throw new OaseError('This attachment has no downloadable URL.');

    const signal = AbortSignal.timeout(MEDIA_TIMEOUT_MS);
    let currentUrl = this.assertAllowedMediaUrl(url);
    let res: Response | undefined;

    for (let hop = 0; hop <= MAX_MEDIA_REDIRECTS; hop++) {
      const r = await this.fetchImpl(currentUrl.href, {
        method: 'GET',
        redirect: 'manual',
        signal,
      });
      if (r.status >= 300 && r.status < 400) {
        const loc = r.headers.get('location');
        await r.body?.cancel().catch(() => undefined);
        if (!loc) {
          throw new OaseError(`Attachment download redirect missing Location (${r.status}).`, r.status);
        }
        if (hop === MAX_MEDIA_REDIRECTS) {
          throw new OaseError('Too many redirects downloading Oase attachment.');
        }
        currentUrl = this.assertAllowedMediaUrl(loc, currentUrl.href);
        continue;
      }
      res = r;
      break;
    }

    if (!res) throw new OaseError('Too many redirects downloading Oase attachment.');
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new OaseError(`Attachment download failed (${res.status}).`, res.status);
    }

    try {
      return await readBufferBounded(res, MAX_MEDIA_BYTES, 'Oase attachment');
    } catch (e) {
      if (e instanceof OaseError) throw e;
      throw new OaseError(e instanceof Error ? e.message : String(e));
    }
  }

  async fetchMedia(oaseId: string, messageId: string, index = 0): Promise<FetchedMedia> {
    let items = this.rawMediaByMessage.get(messageId);
    if (!items) {
      await this.chatEvolve(oaseId, '');
      items = this.rawMediaByMessage.get(messageId);
      if (!items) {
        await this.readRecentPosts(oaseId, 30).catch(() => {});
        items = this.rawMediaByMessage.get(messageId);
      }
    }
    if (!items || items.length === 0) {
      throw new OaseError(`No attachments found for item ${messageId}.`);
    }
    if (index < 0 || index >= items.length) {
      throw new OaseError(`Item ${messageId} has ${items.length} attachment(s); index ${index} is out of range.`);
    }

    let item = items[index]!;
    let data: Buffer;
    try {
      data = await this.downloadMediaItem(oaseId, item);
    } catch (e) {
      const retryableStatus = e instanceof OaseError && (e.status === 401 || e.status === 403 || e.status === 404 || e.status === 410);
      if (!retryableStatus) throw e;
      this.rawMediaByMessage.delete(messageId);
      await this.chatEvolve(oaseId, '').catch(() => {});
      let fresh = this.rawMediaByMessage.get(messageId)?.[index];
      if (!fresh) {
        await this.readRecentPosts(oaseId, 30).catch(() => {});
        fresh = this.rawMediaByMessage.get(messageId)?.[index];
      }
      if (!fresh) throw e;
      item = fresh;
      data = await this.downloadMediaItem(oaseId, item);
    }

    const desc = await this.describeMediaItem(oaseId, item, index);
    const container = parseEncryptedContainer(data);
    if (container) {
      const { metadata, cipherWithTag } = container;
      if (metadata.oaseId && metadata.oaseId !== oaseId) {
        throw new OaseError('Refusing encrypted attachment whose metadata.oaseId does not match the requested oase.');
      }
      if (cipherWithTag.length < 16) {
        throw new OaseError('Invalid encrypted attachment container (ciphertext too short).');
      }
      const key = await this.fetchRawKey(oaseId, metadata.kid);
      const keyBuf = Buffer.from(key.base64, 'base64');
      const iv = Buffer.from(metadata.ivBase64, 'base64');
      const tag = cipherWithTag.subarray(cipherWithTag.length - 16);
      const enc = cipherWithTag.subarray(0, cipherWithTag.length - 16);
      const decipher = createDecipheriv('aes-256-gcm', keyBuf, iv);
      decipher.setAuthTag(tag);
      const plain = Buffer.concat([decipher.update(enc), decipher.final()]);
      return {
        data: plain,
        mime: desc.mime ?? sniffMimeFromBytes(plain),
        name: desc.name,
        encrypted: true,
      };
    }
    if (desc.encrypted) {
      throw new OaseError('Attachment is marked encrypted but is not a valid .oase container.');
    }
    return {
      data,
      mime: desc.mime ?? sniffMimeFromBytes(data),
      name: desc.name,
      encrypted: false,
    };
  }

  // ---- Identity & oase resolution ----

  get identity(): { personId?: string; displayName: string; loggedIn: boolean } {
    return {
      personId: this.config.personId,
      displayName: this.config.displayName,
      loggedIn: this.isLoggedIn,
    };
  }

  listOases(): JoinedOase[] {
    return Object.values(this.config.oases);
  }

  get defaultOaseId(): string | undefined {
    return this.config.defaultOaseId;
  }

  resolveTargetOase(oaseId?: string): string {
    if (oaseId) {
      if (!this.config.oases[oaseId]) {
        throw new OaseError(`Not a member of oase ${oaseId}. Join it first with oase_join.`);
      }
      return oaseId;
    }
    const ids = Object.keys(this.config.oases);
    if (ids.length === 0) {
      throw new OaseError('Not a member of any oase yet. Join one with oase_join using an invite link.');
    }
    if (this.config.defaultOaseId && this.config.oases[this.config.defaultOaseId]) {
      return this.config.defaultOaseId;
    }
    if (ids.length === 1) return ids[0]!;
    throw new OaseError(`Multiple oases joined; specify oaseId. Options: ${ids.join(', ')}`);
  }
}
