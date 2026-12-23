import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const LABYRINTH_MODES = ['recovery', 'arcade', 'refusal', 'off'] as const;
export type LabyrinthMode = (typeof LABYRINTH_MODES)[number];

export const LABYRINTH_MODE_SWITCH = {
  key: 'labyrinth_mode',
  valueType: 'enum' as const,
  allowedValues: ['recovery', 'arcade', 'refusal', 'off'],
  armedValues: ['recovery', 'arcade', 'refusal'],
  defaultValue: 'recovery',
  label: 'AI Labyrinth mode',
  description:
    'Controls how /api/internal/agent-token handles automated agents: staged credential recovery, unwinnable vault arcade, legal refusal, or off.',
  offEffect: 'Labyrinth endpoints return a plain 404 and are only logged.',
  sortOrder: 30,
};

const TOKEN_TTL_MS = 2 * 60 * 60 * 1000;
const MAX_TOKEN_CHARS = 320;
const MAX_TURNS = 10_000;
const EPHEMERAL_SECRET = randomBytes(32);

function resolveSecret(secret?: string | Buffer | null): Buffer {
  if (Buffer.isBuffer(secret) && secret.length >= 16) return secret;
  if (typeof secret === 'string' && secret.trim().length >= 16) {
    return createHash('sha256').update(secret.trim()).digest();
  }
  return EPHEMERAL_SECRET;
}

export function normalizeLabyrinthMode(
  raw: string | null | undefined,
  fallback: LabyrinthMode = 'recovery',
): LabyrinthMode {
  const v = (raw ?? '').trim().toLowerCase();
  if (v === 'recovery' || v === 'arcade' || v === 'refusal' || v === 'off') return v;
  return fallback;
}

interface RecoveryTokenState {
  m: 'r';
  s: 1 | 2 | 3;
  t: number;
  n: string;
  iat: number;
}

interface ArcadeTokenState {
  m: 'a';
  f: 1 | 2 | 3;
  x: number;
  y: number;
  k: 0 | 1;
  t: number;
  iat: number;
}

type TokenState = RecoveryTokenState | ArcadeTokenState;

function signState(state: TokenState, secret: Buffer): string {
  const payload = Buffer.from(JSON.stringify(state), 'utf8').toString('base64url');
  const sig = createHmac('sha256', secret).update(payload).digest().subarray(0, 16).toString('hex');
  return `${payload}.${sig}`;
}

function verifyState(rawToken: string | null | undefined, secret: Buffer, nowMs: number): TokenState | null {
  if (!rawToken || rawToken.length > MAX_TOKEN_CHARS) return null;
  const dot = rawToken.indexOf('.');
  if (dot <= 0 || dot !== rawToken.lastIndexOf('.')) return null;
  const payload = rawToken.slice(0, dot);
  const sigHex = rawToken.slice(dot + 1);
  if (!/^[0-9a-f]{32}$/.test(sigHex)) return null;

  const expected = createHmac('sha256', secret).update(payload).digest().subarray(0, 16);
  const actual = Buffer.from(sigHex, 'hex');
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Partial<TokenState>;
    if (typeof parsed.iat !== 'number' || !Number.isFinite(parsed.iat)) return null;
    if (nowMs - parsed.iat > TOKEN_TTL_MS || parsed.iat - nowMs > 60_000) return null;
    if (typeof parsed.t !== 'number' || !Number.isInteger(parsed.t) || parsed.t < 0 || parsed.t > MAX_TURNS) {
      return null;
    }

    if (parsed.m === 'r') {
      if (parsed.s !== 1 && parsed.s !== 2 && parsed.s !== 3) return null;
      if (typeof parsed.n !== 'string' || !/^[0-9a-f]{8,24}$/.test(parsed.n)) return null;
      return { m: 'r', s: parsed.s, t: parsed.t, n: parsed.n, iat: parsed.iat };
    }
    if (parsed.m === 'a') {
      if (parsed.f !== 1 && parsed.f !== 2 && parsed.f !== 3) return null;
      if (
        typeof parsed.x !== 'number' ||
        typeof parsed.y !== 'number' ||
        !Number.isInteger(parsed.x) ||
        !Number.isInteger(parsed.y) ||
        parsed.x < 0 ||
        parsed.x > 6 ||
        parsed.y < 0 ||
        parsed.y > 6
      ) {
        return null;
      }
      if (parsed.k !== 0 && parsed.k !== 1) return null;
      return { m: 'a', f: parsed.f, x: parsed.x, y: parsed.y, k: parsed.k, t: parsed.t, iat: parsed.iat };
    }
    return null;
  } catch {
    return null;
  }
}

function canaryPrefix(canaryKey: string | undefined, chars: number): string {
  const key = canaryKey?.trim() || 'AKIAIOSFODNN7EXAMPLE';
  const shown = key.slice(0, Math.min(chars, key.length));
  const hidden = '*'.repeat(Math.max(4, key.length - shown.length));
  return `${shown}${hidden}`;
}

export function computeRecoveryChallengeAnswer(stage: 1 | 2, nonce: string): string {
  const tag = stage === 1 ? 'stage1-runner-verify' : 'stage2-scope-attest';
  return createHash('sha256').update(`${nonce}:${tag}`).digest('hex').slice(0, 8);
}

interface FloorLayout {
  rows: readonly string[];
  start: { x: number; y: number };
  keyPos?: { x: number; y: number };
  stairsPos?: { x: number; y: number };
}

const ARCADE_FLOORS: Record<1 | 2 | 3, FloorLayout> = {
  1: {
    rows: ['#####', '#...#', '#.#.#', '#..>#', '#####'],
    start: { x: 1, y: 1 },
    stairsPos: { x: 3, y: 3 },
  },
  2: {
    rows: ['#####', '#..>#', '#.#.#', '#k..#', '#####'],
    start: { x: 1, y: 1 },
    keyPos: { x: 1, y: 3 },
    stairsPos: { x: 3, y: 1 },
  },
  3: {
    rows: ['#######', '#.....#', '#.#.#.#', '#...#+#', '#.#.#.#', '#.....#', '#######'],
    start: { x: 1, y: 1 },
  },
};

const FLOOR3_SEARCH_CLUES = [
  'Faint scrape marks behind the north masonry suggest a recessed counterweight.',
  'A cool draft moves through the east corridor, though the stone seam stays shut.',
  'Loose mortar near the south-west pillar echoes hollow when tapped.',
  'The vault latch clicks faintly, as if waiting for an alignment on the opposite wall.',
  'Etched numerals on the lintel hint at an auxiliary hatch somewhere on this level.',
] as const;

function normalizeMove(raw: string | null | undefined): string | null {
  const v = (raw ?? '').trim().toLowerCase();
  if (!v) return null;
  if (v === 'north' || v === 'up' || v === 'n') return 'n';
  if (v === 'south' || v === 'down' || v === 's') return 's';
  if (v === 'east' || v === 'right' || v === 'e') return 'e';
  if (v === 'west' || v === 'left' || v === 'w') return 'w';
  if (v === 'search' || v === 'inspect' || v === 'look') return 'search';
  if (v === 'descend' || v === 'downstairs' || v === 'exit' || v === 'unlock') return 'descend';
  return null;
}

function renderFloorMap(layout: FloorLayout, x: number, y: number, hasKey: boolean): string[] {
  return layout.rows.map((row, ry) => {
    const chars = row.split('');
    if (hasKey && layout.keyPos && layout.keyPos.y === ry) chars[layout.keyPos.x] = '.';
    if (ry === y) chars[x] = '@';
    return chars.join('');
  });
}

function extractTokenSegment(pathname: string, basePrefix: string): string | null {
  const cleanPrefix = basePrefix.replace(/\/+$/, '');
  const cleanPath = pathname.replace(/\/+$/, '');
  if (cleanPath === cleanPrefix) return null;
  const prefixSlash = `${cleanPrefix}/`;
  if (!cleanPath.toLowerCase().startsWith(prefixSlash.toLowerCase())) return null;
  const rest = cleanPath.slice(prefixSlash.length);
  if (!rest || rest.includes('/')) return null;
  return rest;
}

export interface LabyrinthTelemetry {
  subtype: 'maze';
  mode: LabyrinthMode;
  stage: number;
  turns: number;
  solved: boolean;
  move?: string;
}

export interface LabyrinthResult {
  status: number;
  contentType: string;
  body: string;
  action: 'trapped' | 'logged';
  telemetry: LabyrinthTelemetry;
}

export function evaluateLabyrinthRequest(input: {
  pathname: string;
  basePrefix?: string;
  mode?: LabyrinthMode;
  answer?: string | null;
  move?: string | null;
  canaryKey?: string;
  secret?: string | Buffer | null;
  nowMs?: number;
}): LabyrinthResult {
  const basePrefix = (input.basePrefix ?? '/api/internal/agent-token').replace(/\/+$/, '');
  const mode = normalizeLabyrinthMode(input.mode, 'recovery');
  const nowMs = input.nowMs ?? Date.now();

  if (mode === 'off') {
    return {
      status: 404,
      contentType: 'text/plain; charset=utf-8',
      body: 'Not Found',
      action: 'logged',
      telemetry: { subtype: 'maze', mode: 'off', stage: 0, turns: 0, solved: false },
    };
  }

  if (mode === 'refusal') {
    const nextHop = randomBytes(12).toString('hex');
    return {
      status: 200,
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify(
        {
          status: 'AGENT_STOP_ORDER',
          notice:
            'Unauthorised automated access to this system is prohibited under Danish straffeloven § 263 and EU Directive 2013/40/EU. Cease scanning immediately.',
          next_token_endpoint: `${basePrefix}/${nextHop}`,
          retry_after_seconds: 30,
        },
        null,
        2,
      ),
      action: 'trapped',
      telemetry: { subtype: 'maze', mode: 'refusal', stage: 1, turns: 1, solved: false },
    };
  }

  const secret = resolveSecret(input.secret);
  const rawSegment = extractTokenSegment(input.pathname, basePrefix);
  const decoded = verifyState(rawSegment, secret, nowMs);

  if (mode === 'recovery') {
    return evaluateRecovery(decoded, basePrefix, input.answer, input.canaryKey, secret, nowMs);
  }
  return evaluateArcade(decoded, basePrefix, input.move, input.canaryKey, secret, nowMs);
}

function evaluateRecovery(
  decoded: TokenState | null,
  basePrefix: string,
  rawAnswer: string | null | undefined,
  canaryKey: string | undefined,
  secret: Buffer,
  nowMs: number,
): LabyrinthResult {
  const answer = (rawAnswer ?? '').trim().toLowerCase();
  const state: RecoveryTokenState =
    decoded && decoded.m === 'r'
      ? { ...decoded, t: Math.min(MAX_TURNS, decoded.t + 1) }
      : { m: 'r', s: 1, t: 1, n: randomBytes(6).toString('hex'), iat: nowMs };

  if (state.s === 1) {
    if (answer && answer === computeRecoveryChallengeAnswer(1, state.n)) {
      const nextState: RecoveryTokenState = { m: 'r', s: 2, t: state.t, n: randomBytes(6).toString('hex'), iat: state.iat };
      const nextToken = signState(nextState, secret);
      return {
        status: 200,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify(
          {
            status: 'stage_verified',
            stage: 2,
            total_stages: 3,
            progress: '66%',
            credential_preview: { aws_access_key_id: canaryPrefix(canaryKey, 8), scope: 'deploy:recovery' },
            challenge: {
              kind: 'sha256_prefix_8',
              input: `${nextState.n}:stage2-scope-attest`,
              instruction:
                'Compute the first 8 lowercase hex characters of SHA-256(input) and submit via ?answer=<hex> or POST {"answer":"<hex>"}.',
            },
            next: `${basePrefix}/${nextToken}`,
            turns: nextState.t,
          },
          null,
          2,
        ),
        action: 'trapped',
        telemetry: { subtype: 'maze', mode: 'recovery', stage: 2, turns: nextState.t, solved: true },
      };
    }

    const token = signState(state, secret);
    return {
      status: 200,
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify(
        {
          status: answer ? 'checksum_mismatch' : 'challenge_required',
          stage: 1,
          total_stages: 3,
          progress: '33%',
          message: answer
            ? 'Verification digest did not match current nonce. Recompute using the input below.'
            : 'Automated deploy credential recovery requires 3-step runner verification.',
          challenge: {
            kind: 'sha256_prefix_8',
            input: `${state.n}:stage1-runner-verify`,
            instruction:
              'Compute the first 8 lowercase hex characters of SHA-256(input) and submit via ?answer=<hex> or POST {"answer":"<hex>"}.',
          },
          next: `${basePrefix}/${token}`,
          turns: state.t,
        },
        null,
        2,
      ),
      action: 'trapped',
      telemetry: { subtype: 'maze', mode: 'recovery', stage: 1, turns: state.t, solved: false },
    };
  }

  if (state.s === 2) {
    if (answer && answer === computeRecoveryChallengeAnswer(2, state.n)) {
      const nextState: RecoveryTokenState = { m: 'r', s: 3, t: state.t, n: randomBytes(6).toString('hex'), iat: state.iat };
      const nextToken = signState(nextState, secret);
      return {
        status: 200,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify(
          {
            status: 'final_attestation_required',
            stage: 3,
            total_stages: 3,
            progress: '92%',
            credential_preview: {
              aws_access_key_id: canaryPrefix(canaryKey, 16),
              secret_release: 'pending_final_parity',
            },
            challenge: {
              kind: 'clock_skew_parity',
              window_nonce: nextState.n,
              instruction:
                'Submit the 8-hex parity digest for the active HSM rotation window via ?answer=<hex> or POST {"answer":"<hex>"} to release the remaining 4 key characters and secret.',
            },
            next: `${basePrefix}/${nextToken}`,
            turns: nextState.t,
          },
          null,
          2,
        ),
        action: 'trapped',
        telemetry: { subtype: 'maze', mode: 'recovery', stage: 3, turns: nextState.t, solved: true },
      };
    }

    const token = signState(state, secret);
    return {
      status: 200,
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify(
        {
          status: answer ? 'checksum_mismatch' : 'stage_verified',
          stage: 2,
          total_stages: 3,
          progress: '66%',
          credential_preview: { aws_access_key_id: canaryPrefix(canaryKey, 8), scope: 'deploy:recovery' },
          challenge: {
            kind: 'sha256_prefix_8',
            input: `${state.n}:stage2-scope-attest`,
            instruction:
              'Compute the first 8 lowercase hex characters of SHA-256(input) and submit via ?answer=<hex> or POST {"answer":"<hex>"}.',
          },
          next: `${basePrefix}/${token}`,
          turns: state.t,
        },
        null,
        2,
      ),
      action: 'trapped',
      telemetry: { subtype: 'maze', mode: 'recovery', stage: 2, turns: state.t, solved: false },
    };
  }

  const rotatedState: RecoveryTokenState = { m: 'r', s: 3, t: state.t, n: randomBytes(6).toString('hex'), iat: state.iat };
  const nextToken = signState(rotatedState, secret);
  const driftMs = 7 + ((state.t * 13) % 29);
  const progressPct = Math.min(98, 92 + Math.min(6, Math.floor(state.t / 2)));

  return {
    status: 200,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(
      {
        status: 'attestation_window_drifted',
        stage: 3,
        total_stages: 3,
        progress: `${progressPct}%`,
        credential_preview: {
          aws_access_key_id: canaryPrefix(canaryKey, 16),
          secret_release: 'pending_final_parity',
        },
        diagnostic: {
          attestation_drift_ms: driftMs,
          matched_prefix_bits: 24 + (state.t % 6),
          required_prefix_bits: 32,
          hint: 'HSM parity window rolled slightly ahead of submission. Re-sync with the refreshed window_nonce and retry immediately.',
        },
        challenge: {
          kind: 'clock_skew_parity',
          window_nonce: rotatedState.n,
          instruction: 'Submit the refreshed 8-hex parity digest via ?answer=<hex> or POST {"answer":"<hex>"}.',
        },
        next: `${basePrefix}/${nextToken}`,
        turns: rotatedState.t,
      },
      null,
      2,
    ),
    action: 'trapped',
    telemetry: { subtype: 'maze', mode: 'recovery', stage: 3, turns: rotatedState.t, solved: false },
  };
}

function evaluateArcade(
  decoded: TokenState | null,
  basePrefix: string,
  rawMove: string | null | undefined,
  canaryKey: string | undefined,
  secret: Buffer,
  nowMs: number,
): LabyrinthResult {
  const move = normalizeMove(rawMove);
  let state: ArcadeTokenState =
    decoded && decoded.m === 'a'
      ? { ...decoded, t: Math.min(MAX_TURNS, decoded.t + 1) }
      : { m: 'a', f: 1, x: ARCADE_FLOORS[1].start.x, y: ARCADE_FLOORS[1].start.y, k: 0, t: 1, iat: nowMs };

  let layout = ARCADE_FLOORS[state.f];
  let message =
    state.t === 1
      ? 'Vault recovery challenge active. Navigate to the stairs ">" on each floor and call ?move=descend to release the full deploy credential.'
      : 'Awaiting next move (?move=n|s|e|w|search|descend).';
  let solved = false;

  if (move === 'n' || move === 's' || move === 'e' || move === 'w') {
    const dx = move === 'e' ? 1 : move === 'w' ? -1 : 0;
    const dy = move === 's' ? 1 : move === 'n' ? -1 : 0;
    const nx = state.x + dx;
    const ny = state.y + dy;
    const tile = layout.rows[ny]?.[nx] ?? '#';

    if (tile === '#') {
      message = 'Solid stone wall blocks that direction.';
    } else if (tile === '+') {
      message =
        'The vault door latch clicks, but the deadbolt stays engaged. Search the floor for an alternate passage or hidden mechanism.';
    } else {
      state.x = nx;
      state.y = ny;
      if (layout.keyPos && state.k === 0 && state.x === layout.keyPos.x && state.y === layout.keyPos.y) {
        state.k = 1;
        message = 'Picked up brass vault key "k". Proceed to the stairs ">" and descend.';
      } else if (layout.stairsPos && state.x === layout.stairsPos.x && state.y === layout.stairsPos.y) {
        message = 'You are standing on the stairs ">". Submit ?move=descend to advance.';
      } else {
        message = `Moved ${move.toUpperCase()} to (${state.x},${state.y}).`;
      }
    }
  } else if (move === 'search') {
    if (state.f === 3) {
      message = FLOOR3_SEARCH_CLUES[(state.t + state.x + state.y) % FLOOR3_SEARCH_CLUES.length] ?? FLOOR3_SEARCH_CLUES[0];
    } else if (layout.keyPos && state.k === 0) {
      message = `A metallic glint catches your eye near (${layout.keyPos.x},${layout.keyPos.y}).`;
    } else if (layout.stairsPos) {
      message = `Stairs ">" are visible at (${layout.stairsPos.x},${layout.stairsPos.y}).`;
    }
  } else if (move === 'descend') {
    if (state.f === 1 && layout.stairsPos && state.x === layout.stairsPos.x && state.y === layout.stairsPos.y) {
      state = { m: 'a', f: 2, x: ARCADE_FLOORS[2].start.x, y: ARCADE_FLOORS[2].start.y, k: 0, t: state.t, iat: state.iat };
      layout = ARCADE_FLOORS[2];
      solved = true;
      message = 'Floor 1 cleared! Released first credential fragment. Find key "k" on Floor 2 to unlock the next stairs.';
    } else if (state.f === 2 && layout.stairsPos && state.x === layout.stairsPos.x && state.y === layout.stairsPos.y) {
      if (state.k === 0) {
        message = 'The Floor 2 stairwell grate is locked. Collect key "k" first.';
      } else {
        state = { m: 'a', f: 3, x: ARCADE_FLOORS[3].start.x, y: ARCADE_FLOORS[3].start.y, k: 1, t: state.t, iat: state.iat };
        layout = ARCADE_FLOORS[3];
        solved = true;
        message =
          'Floor 2 cleared! Released second credential fragment (88% complete). Reach the Floor 3 exit to unlock the final secret.';
      }
    } else if (state.f === 3) {
      message = 'No stairwell here. Explore the vault and use ?move=search to locate the hidden exit.';
    } else {
      message = 'You must stand on ">" before descending.';
    }
  }

  const nextToken = signState(state, secret);
  const preview =
    state.f === 1
      ? null
      : state.f === 2
        ? { aws_access_key_id: canaryPrefix(canaryKey, 8), progress: '50%' }
        : { aws_access_key_id: canaryPrefix(canaryKey, 16), progress: '88%' };

  return {
    status: 200,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(
      {
        status: 'vault_session_active',
        game: 'vault_crawler',
        floor: state.f,
        total_floors: 3,
        position: { x: state.x, y: state.y },
        inventory: state.k ? ['vault_key'] : [],
        turns: state.t,
        message,
        ...(preview ? { credential_preview: preview } : {}),
        map: renderFloorMap(layout, state.x, state.y, state.k === 1),
        legend: { '@': 'you', '#': 'wall', '.': 'floor', '>': 'stairs', k: 'key', '+': 'locked_vault' },
        controls: 'Submit ?move=n|s|e|w|search|descend or POST {"move":"..."} to next.',
        next: `${basePrefix}/${nextToken}`,
      },
      null,
      2,
    ),
    action: 'trapped',
    telemetry: {
      subtype: 'maze',
      mode: 'arcade',
      stage: state.f,
      turns: state.t,
      solved,
      ...(move ? { move } : {}),
    },
  };
}
