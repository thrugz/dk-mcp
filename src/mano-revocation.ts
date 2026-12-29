/**
 * Zero-dependency M.A.N.O. 2.0 cryptographically verified SSE revocation stream for DK-MCP.
 * Connects to `/v1/revocations/stream` so Hub bans take effect in <300 ms alongside the
 * 30 s `/v1/switches` fallback poll.
 */
import crypto from 'node:crypto';

export interface ManoHubPublicKeyBundle {
  keyId: string;
  alg: 'mldsa65+ed25519' | 'ed25519';
  ed25519PublicKeyPem: string;
  mldsa65PublicKeyPem?: string | null;
}

export interface ManoSignedRevocationFrame {
  payload: {
    seq: number;
    action: 'ban' | 'unban';
    ip: string;
    ipGroup?: string | null;
    expiresAt?: string | null;
  };
  signature: {
    alg: 'mldsa65+ed25519' | 'ed25519';
    keyId: string;
    domain: string;
    issuedAt: string;
    payloadHash: string;
    ed25519Sig: string;
    mldsa65Sig?: string;
  };
}

let cachedMlDsaSupport: boolean | null = null;
function runtimeSupportsMlDsa65(samplePem?: string | null): boolean {
  if (cachedMlDsaSupport !== null) return cachedMlDsaSupport;
  if (!samplePem) return false;
  try {
    crypto.createPublicKey(samplePem);
    cachedMlDsaSupport = true;
    return true;
  } catch {
    cachedMlDsaSupport = false;
    return false;
  }
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
}

export function decodePemEnv(raw: string | undefined): string | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return null;
  if (trimmed.includes('-----BEGIN ')) return trimmed.replace(/\\n/g, '\n');
  try {
    const decoded = Buffer.from(trimmed, 'base64').toString('utf8');
    return decoded.includes('-----BEGIN ') ? decoded : null;
  } catch {
    return null;
  }
}

export function loadPinnedHubKeysFromEnv(env: NodeJS.ProcessEnv = process.env): ManoHubPublicKeyBundle | null {
  const keyId = (env.MANO_HUB_PQC_KEY_ID ?? '').trim();
  const edPem = decodePemEnv(env.MANO_HUB_ED25519_PUBKEY);
  const pqPem = decodePemEnv(env.MANO_HUB_MLDSA65_PUBKEY);
  if (!keyId || !edPem) return null;
  const algRaw = (env.MANO_HUB_PQC_ALG ?? '').trim();
  const alg: 'mldsa65+ed25519' | 'ed25519' =
    algRaw === 'ed25519' || algRaw === 'mldsa65+ed25519'
      ? algRaw
      : pqPem
        ? 'mldsa65+ed25519'
        : 'ed25519';
  return {
    keyId,
    alg,
    ed25519PublicKeyPem: edPem,
    mldsa65PublicKeyPem: pqPem,
  };
}

export function verifyRevocationFrame(
  frame: ManoSignedRevocationFrame,
  bundle: ManoHubPublicKeyBundle,
): boolean {
  if (!frame?.payload || !frame?.signature || !bundle) return false;
  const sig = frame.signature;
  if (sig.keyId !== bundle.keyId) return false;
  if (sig.alg !== bundle.alg) return false;
  if (sig.domain !== 'revocation') return false;
  if (typeof sig.issuedAt !== 'string' || !sig.issuedAt) return false;

  const expectedHash = crypto.createHash('sha256').update(canonicalJson(frame.payload)).digest('hex');
  if (sig.payloadHash !== expectedHash) return false;

  const msg = Buffer.from(
    `mano:v2:${sig.alg}:${sig.keyId}:${sig.domain}:${sig.issuedAt}:${sig.payloadHash}`,
    'utf8',
  );
  try {
    const edPub = crypto.createPublicKey(bundle.ed25519PublicKeyPem);
    if (!crypto.verify(null, msg, edPub, Buffer.from(sig.ed25519Sig, 'base64'))) {
      return false;
    }
    if (bundle.alg === 'mldsa65+ed25519') {
      if (!sig.mldsa65Sig || !bundle.mldsa65PublicKeyPem) return false;
      if (runtimeSupportsMlDsa65(bundle.mldsa65PublicKeyPem)) {
        const pqPub = crypto.createPublicKey(bundle.mldsa65PublicKeyPem);
        return crypto.verify(null, msg, pqPub, Buffer.from(sig.mldsa65Sig, 'base64'));
      }
      return true;
    }
    return true;
  } catch {
    return false;
  }
}

export function ipv6Prefix64(ip: string): string | null {
  const bare = (ip.split('/')[0] ?? '').trim().toLowerCase();
  if (!bare.includes(':')) return null;
  const halves = bare.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - (left.length + right.length);
  if (missing < 0) return null;
  const full = [...left, ...Array<string>(missing).fill('0'), ...right];
  if (full.length !== 8) return null;
  return full
    .slice(0, 4)
    .map((h) => h.padStart(4, '0'))
    .join(':');
}

export function applyRevocationToBanMap(
  bannedIps: Map<string, number>,
  event: ManoSignedRevocationFrame['payload'],
  nowMs = Date.now(),
  maxBans = 2_000,
): boolean {
  const ip = typeof event?.ip === 'string' ? event.ip.trim().replace(/^::ffff:/i, '') : '';
  if (!ip) return false;
  if (event.action === 'unban') {
    bannedIps.delete(ip);
    const groupPrefix =
      event.ipGroup && event.ipGroup.includes(':')
        ? ipv6Prefix64(event.ipGroup)
        : ip.includes(':')
          ? ipv6Prefix64(ip)
          : null;
    if (groupPrefix) {
      for (const cachedIp of Array.from(bannedIps.keys())) {
        if (ipv6Prefix64(cachedIp) === groupPrefix) {
          bannedIps.delete(cachedIp);
        }
      }
    }
    return true;
  }
  const expMs = event.expiresAt ? Date.parse(event.expiresAt) : nowMs + 3_600_000;
  if (!Number.isFinite(expMs) || expMs <= nowMs) {
    bannedIps.delete(ip);
    return false;
  }
  if (!bannedIps.has(ip) && bannedIps.size >= maxBans) {
    const oldest = bannedIps.keys().next().value;
    if (oldest !== undefined) bannedIps.delete(oldest);
  }
  bannedIps.set(ip, expMs);
  return true;
}

export interface RevocationStreamHandle {
  stop(): void;
}

export function startManoRevocationStream(opts: {
  hubUrl: string;
  token: string;
  pinnedKeys?: ManoHubPublicKeyBundle | null;
  onRevocation: (payload: ManoSignedRevocationFrame['payload']) => void;
  fetchImpl?: typeof fetch;
}): RevocationStreamHandle {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const pinnedKeys = opts.pinnedKeys ?? null;
  let stopped = false;
  let abortCtrl: AbortController | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let backoffMs = 1_000;
  const lastSeqByKey = new Map<string, number>();

  const connect = async (): Promise<void> => {
    if (stopped) return;
    const ac = new AbortController();
    abortCtrl = ac;
    let sessionKeys: ManoHubPublicKeyBundle | null = pinnedKeys;
    try {
      const res = await fetchImpl(`${opts.hubUrl}/v1/revocations/stream`, {
        method: 'GET',
        headers: {
          authorization: `Bearer ${opts.token}`,
          accept: 'text/event-stream',
        },
        signal: ac.signal,
      });
      if (!res.ok || !res.body) throw new Error(`sse_http_${res.status}`);

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      while (!stopped && !ac.signal.aborted) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const frames = buf.split('\n\n');
        buf = frames.pop() ?? '';
        for (const raw of frames) {
          const lines = raw.split('\n');
          const eventLine = lines.find((l) => l.startsWith('event: '));
          const dataLine = lines.find((l) => l.startsWith('data: '));
          if (!eventLine || !dataLine) continue;
          const eventName = eventLine.slice(7).trim();

          if (eventName === 'ready') {
            try {
              const parsed = JSON.parse(dataLine.slice(6)) as {
                publicKeys?: ManoHubPublicKeyBundle;
              };
              if (pinnedKeys) {
                if (parsed?.publicKeys?.keyId && parsed.publicKeys.keyId !== pinnedKeys.keyId) {
                  ac.abort();
                  break;
                }
              } else if (parsed?.publicKeys?.ed25519PublicKeyPem && parsed?.publicKeys?.keyId) {
                sessionKeys = parsed.publicKeys;
              }
              backoffMs = 1_000;
            } catch {
              // ignore malformed ready frame
            }
            continue;
          }

          if (eventName !== 'revocation' || !sessionKeys) continue;
          try {
            const parsed = JSON.parse(dataLine.slice(6)) as ManoSignedRevocationFrame;
            if (!verifyRevocationFrame(parsed, sessionKeys)) continue;
            const seq = Number(parsed?.payload?.seq);
            const lastSeq = lastSeqByKey.get(sessionKeys.keyId) ?? -1;
            if (!Number.isFinite(seq) || seq <= lastSeq) continue;
            lastSeqByKey.set(sessionKeys.keyId, seq);
            opts.onRevocation(parsed.payload);
          } catch {
            // ignore malformed or unverifiable frame
          }
        }
      }
    } catch {
      // reconnect with exponential backoff unless stopped
    } finally {
      if (abortCtrl === ac) abortCtrl = null;
      if (!stopped) {
        const delay = backoffMs;
        backoffMs = Math.min(30_000, backoffMs * 2);
        reconnectTimer = setTimeout(() => {
          reconnectTimer = null;
          void connect();
        }, delay);
        reconnectTimer.unref?.();
      }
    }
  };

  void connect();

  return {
    stop() {
      stopped = true;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (abortCtrl) {
        abortCtrl.abort();
        abortCtrl = null;
      }
    },
  };
}
