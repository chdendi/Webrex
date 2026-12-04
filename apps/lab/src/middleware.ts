import type { Context, Next } from 'hono';
import { cors } from 'hono/cors';

export interface LabBindings {
  ALLOWED_ORIGINS?: string;
  WEBREX_SESSIONS?: KVNamespace;
}

export type LabEnv = {
  Bindings: LabBindings;
};

export interface SessionState {
  paths: Set<string>;
  counts: Map<string, number>;
}

interface StoredSession {
  paths: string[];
  counts: Record<string, number>;
  expiresAt: number;
}

export const MAX_SESSIONS = 512;
export const SESSION_TTL_MS = 30 * 60 * 1000;
const SESSION_TTL_SECONDS = Math.floor(SESSION_TTL_MS / 1000);

const SESSION_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const LOOPBACK_ORIGIN_RE = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const DEFAULT_ALLOWED_ORIGINS = new Set<string>(['https://webrex-lab.vercel.app']);

/**
 * Allowlist of lab verification paths tracked per session.
 * Limiting tracking to known lesson endpoints prevents arbitrary-path memory
 * exhaustion and avoids unnecessary KV writes on static/demo requests.
 */
export const TRACKED_PATHS = new Set<string>([
  '/api/cors/blocked',
  '/api/cors/allowed',
  '/api/cache/long.json',
  '/lessons/l10-csp',
  '/lessons/l10-xss/verify',
  '/lessons/l12-spa',
  '/lessons/l12-spa/about',
]);

// Bounded per-isolate fallback used in local dev/tests or when WEBREX_SESSIONS
// KV is not bound. Entries expire after SESSION_TTL_MS and evict oldest first.
const memorySessions = new Map<string, StoredSession>();

export function resetInMemorySessions(): void {
  memorySessions.clear();
}

export function getInMemorySessionCount(): number {
  return memorySessions.size;
}

export function normalizeSessionId(raw: string | undefined): string {
  const trimmed = raw?.trim();
  if (!trimmed || !SESSION_ID_RE.test(trimmed)) return 'default';
  return trimmed;
}

function parseConfiguredOrigins(configured: string | undefined): Set<string> {
  const allowed = new Set<string>();
  if (!configured) return allowed;

  for (const part of configured.split(',')) {
    const candidate = part.trim();
    if (!candidate || candidate === '*') continue;
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        allowed.add(parsed.origin);
      }
    } catch {
      // Ignore malformed origin entries.
    }
  }
  return allowed;
}

export function resolveAllowedOrigin(origin: string, requestUrl: string, configuredOrigins?: string): string | null {
  if (!origin) return null;

  let normalizedOrigin: string;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.origin !== origin) return null;
    normalizedOrigin = parsed.origin;
  } catch {
    return null;
  }

  try {
    if (normalizedOrigin === new URL(requestUrl).origin) {
      return normalizedOrigin;
    }
  } catch {
    // Ignore invalid request URL.
  }

  if (LOOPBACK_ORIGIN_RE.test(normalizedOrigin)) {
    return normalizedOrigin;
  }

  if (DEFAULT_ALLOWED_ORIGINS.has(normalizedOrigin)) {
    return normalizedOrigin;
  }

  if (parseConfiguredOrigins(configuredOrigins).has(normalizedOrigin)) {
    return normalizedOrigin;
  }

  return null;
}

function pruneMemorySessions(now: number): void {
  for (const [key, entry] of memorySessions) {
    if (entry.expiresAt <= now) {
      memorySessions.delete(key);
    }
  }

  while (memorySessions.size >= MAX_SESSIONS) {
    const oldestKey = memorySessions.keys().next().value;
    if (oldestKey === undefined) break;
    memorySessions.delete(oldestKey);
  }
}

function toSessionState(stored: StoredSession | null): SessionState {
  if (!stored) {
    return { paths: new Set<string>(), counts: new Map<string, number>() };
  }
  return {
    paths: new Set(stored.paths),
    counts: new Map(Object.entries(stored.counts)),
  };
}

async function readStoredSession(
  kv: KVNamespace | undefined,
  sessionId: string,
  now: number,
): Promise<StoredSession | null> {
  if (kv) {
    try {
      const raw = await kv.get<StoredSession>(`session:${sessionId}`, 'json');
      if (raw && raw.expiresAt > now) {
        return raw;
      }
      return null;
    } catch {
      // Fall through to bounded in-memory fallback on transient KV failures.
    }
  }

  const existing = memorySessions.get(sessionId);
  if (!existing) return null;
  if (existing.expiresAt <= now) {
    memorySessions.delete(sessionId);
    return null;
  }
  return existing;
}

async function writeStoredSession(
  kv: KVNamespace | undefined,
  sessionId: string,
  record: StoredSession,
  now: number,
): Promise<void> {
  if (kv) {
    try {
      await kv.put(`session:${sessionId}`, JSON.stringify(record), {
        expirationTtl: SESSION_TTL_SECONDS,
      });
      return;
    } catch {
      // Fall through to bounded in-memory fallback on transient KV failures.
    }
  }

  if (memorySessions.has(sessionId)) {
    memorySessions.delete(sessionId);
  } else {
    pruneMemorySessions(now);
  }
  memorySessions.set(sessionId, record);
}

export async function recordSessionVisit(c: Context<LabEnv>, path: string, now: number = Date.now()): Promise<void> {
  if (!TRACKED_PATHS.has(path)) return;

  const sessionId = normalizeSessionId(c.req.header('x-webrex-session'));
  const kv = c.env?.WEBREX_SESSIONS;
  const existing = await readStoredSession(kv, sessionId, now);

  const paths = new Set(existing?.paths ?? []);
  paths.add(path);
  const counts: Record<string, number> = { ...(existing?.counts ?? {}) };
  counts[path] = (counts[path] ?? 0) + 1;

  const updated: StoredSession = {
    paths: [...paths],
    counts,
    expiresAt: now + SESSION_TTL_MS,
  };

  await writeStoredSession(kv, sessionId, updated, now);
}

export async function getSessionState(c: Context<LabEnv>, now: number = Date.now()): Promise<SessionState> {
  const sessionId = normalizeSessionId(c.req.header('x-webrex-session'));
  const stored = await readStoredSession(c.env?.WEBREX_SESSIONS, sessionId, now);
  return toSessionState(stored);
}

export async function sessionTracker(c: Context<LabEnv>, next: Next) {
  await recordSessionVisit(c, c.req.path);
  return next();
}

export async function corsMiddleware(c: Context<LabEnv>, next: Next) {
  if (c.req.path === '/api/cors/blocked') return next();
  return cors({
    origin: (origin, ctx) => resolveAllowedOrigin(origin, ctx.req.url, (ctx as Context<LabEnv>).env?.ALLOWED_ORIGINS),
    allowMethods: ['GET', 'POST', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'X-Webrex-Session'],
    credentials: false,
  })(c, next);
}
