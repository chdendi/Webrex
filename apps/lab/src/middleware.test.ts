import { beforeEach, describe, expect, it, vi } from 'vitest';
import app from './index.js';
import {
  getInMemorySessionCount,
  MAX_SESSIONS,
  normalizeSessionId,
  resetInMemorySessions,
  resolveAllowedOrigin,
  SESSION_TTL_MS,
} from './middleware.js';

function createMockKV() {
  const store = new Map<string, string>();
  const kv = {
    async get(key: string, type?: string) {
      const value = store.get(key);
      if (value === undefined) return null;
      return type === 'json' ? JSON.parse(value) : value;
    },
    async put(key: string, value: string) {
      store.set(key, value);
    },
  } as unknown as KVNamespace;
  return { kv, store };
}

describe('normalizeSessionId', () => {
  it('accepts safe alphanumeric session ids and rejects malformed or oversized values', () => {
    expect(normalizeSessionId('user_123-abc')).toBe('user_123-abc');
    expect(normalizeSessionId('  session-1  ')).toBe('session-1');
    expect(normalizeSessionId(undefined)).toBe('default');
    expect(normalizeSessionId('')).toBe('default');
    expect(normalizeSessionId('a'.repeat(65))).toBe('default');
    expect(normalizeSessionId('../evil')).toBe('default');
    expect(normalizeSessionId('bad session with spaces')).toBe('default');
  });
});

describe('resolveAllowedOrigin', () => {
  const workerUrl = 'https://webrex-lab.workers.dev/api/cors/allowed';

  it('allows loopback, default prod, configured, and same-origin requests', () => {
    expect(resolveAllowedOrigin('http://localhost:4321', workerUrl)).toBe('http://localhost:4321');
    expect(resolveAllowedOrigin('http://127.0.0.1:8787', workerUrl)).toBe('http://127.0.0.1:8787');
    expect(resolveAllowedOrigin('https://webrex-lab.vercel.app', workerUrl)).toBe('https://webrex-lab.vercel.app');
    expect(resolveAllowedOrigin('https://webrex-lab.workers.dev', workerUrl)).toBe('https://webrex-lab.workers.dev');
    expect(
      resolveAllowedOrigin(
        'https://preview.webrex.dev',
        workerUrl,
        'https://webrex-lab.vercel.app, https://preview.webrex.dev',
      ),
    ).toBe('https://preview.webrex.dev');
  });

  it('rejects empty, wildcard, spoofed, and untrusted origins', () => {
    expect(resolveAllowedOrigin('', workerUrl)).toBeNull();
    expect(resolveAllowedOrigin('null', workerUrl)).toBeNull();
    expect(resolveAllowedOrigin('https://evil.example', workerUrl)).toBeNull();
    expect(resolveAllowedOrigin('https://webrex-lab.vercel.app.evil.example', workerUrl)).toBeNull();
    expect(resolveAllowedOrigin('http://localhost.evil.example', workerUrl)).toBeNull();
    expect(resolveAllowedOrigin('https://evil.example', workerUrl, '*')).toBeNull();
  });
});

describe('lab middleware & verification integration', () => {
  beforeEach(() => {
    resetInMemorySessions();
    vi.restoreAllMocks();
  });

  it('omits ACAO when Origin header is absent and rejects untrusted origins', async () => {
    const noOrigin = await app.request('https://webrex-lab.workers.dev/api/cors/allowed');
    expect(noOrigin.status).toBe(200);
    expect(noOrigin.headers.get('access-control-allow-origin')).toBeNull();

    const evilOrigin = await app.request('https://webrex-lab.workers.dev/api/cors/allowed', {
      headers: { Origin: 'https://evil.example' },
    });
    expect(evilOrigin.status).toBe(200);
    expect(evilOrigin.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('reflects validated production origin on /api/cors/allowed and keeps /api/cors/blocked blocked', async () => {
    const allowed = await app.request('https://webrex-lab.workers.dev/api/cors/allowed', {
      headers: { Origin: 'https://webrex-lab.vercel.app' },
    });
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get('access-control-allow-origin')).toBe('https://webrex-lab.vercel.app');
    expect(allowed.headers.get('vary')).toContain('Origin');

    const blocked = await app.request('https://webrex-lab.workers.dev/api/cors/blocked', {
      headers: { Origin: 'https://webrex-lab.vercel.app' },
    });
    expect(blocked.status).toBe(200);
    expect(blocked.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('permits X-Webrex-Session in CORS preflight for allowed origins', async () => {
    const preflight = await app.request('https://webrex-lab.workers.dev/lessons/l4-7/check', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://webrex-lab.vercel.app',
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'x-webrex-session',
      },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe('https://webrex-lab.vercel.app');
    expect(preflight.headers.get('access-control-allow-headers')).toContain('X-Webrex-Session');
  });

  it('ignores untracked paths and enforces MAX_SESSIONS bound + TTL expiration', async () => {
    await app.request('https://webrex-lab.workers.dev/random-untracked-path', {
      headers: { 'x-webrex-session': 'attacker-1' },
    });
    expect(getInMemorySessionCount()).toBe(0);

    for (let i = 0; i < MAX_SESSIONS + 25; i += 1) {
      await app.request('https://webrex-lab.workers.dev/api/cors/blocked', {
        headers: { 'x-webrex-session': `sess-${i}` },
      });
    }
    expect(getInMemorySessionCount()).toBe(MAX_SESSIONS);

    const start = 1_700_000_000_000;
    vi.spyOn(Date, 'now').mockReturnValue(start);
    resetInMemorySessions();

    await app.request('https://webrex-lab.workers.dev/api/cors/blocked', {
      headers: { 'x-webrex-session': 'expiring' },
    });
    await app.request('https://webrex-lab.workers.dev/api/cors/allowed', {
      headers: { 'x-webrex-session': 'expiring' },
    });

    const active = await app.request('https://webrex-lab.workers.dev/lessons/l4-7/check', {
      headers: { 'x-webrex-session': 'expiring' },
    });
    expect(((await active.json()) as { ok: boolean }).ok).toBe(true);

    vi.spyOn(Date, 'now').mockReturnValue(start + SESSION_TTL_MS + 1);
    const expired = await app.request('https://webrex-lab.workers.dev/lessons/l4-7/check', {
      headers: { 'x-webrex-session': 'expiring' },
    });
    expect(((await expired.json()) as { ok: boolean }).ok).toBe(false);
  });

  it('persists session visits in WEBREX_SESSIONS KV across isolate resets', async () => {
    const { kv, store } = createMockKV();
    const env = { WEBREX_SESSIONS: kv, ALLOWED_ORIGINS: 'https://webrex-lab.vercel.app' };

    await app.request(
      'https://webrex-lab.workers.dev/api/cache/long.json',
      { headers: { 'x-webrex-session': 'kv-user' } },
      env,
    );
    resetInMemorySessions();
    await app.request(
      'https://webrex-lab.workers.dev/api/cache/long.json',
      { headers: { 'x-webrex-session': 'kv-user' } },
      env,
    );
    resetInMemorySessions();

    const check = await app.request(
      'https://webrex-lab.workers.dev/lessons/l4-8/check',
      { headers: { 'x-webrex-session': 'kv-user' } },
      env,
    );
    expect(((await check.json()) as { ok: boolean }).ok).toBe(true);
    expect(store.has('session:kv-user')).toBe(true);
  });

  it('rejects arbitrary payloads on /lessons/l12-spa/track and accepts allowlisted SPA routes', async () => {
    const bad = await app.request('https://webrex-lab.workers.dev/lessons/l12-spa/track', {
      method: 'POST',
      headers: { 'x-webrex-session': 'spa-user' },
      body: 'x'.repeat(5000),
    });
    expect(bad.status).toBe(400);

    const goodHome = await app.request('https://webrex-lab.workers.dev/lessons/l12-spa/track', {
      method: 'POST',
      headers: { 'x-webrex-session': 'spa-user' },
      body: '/lessons/l12-spa',
    });
    expect(goodHome.status).toBe(200);

    const goodAbout = await app.request('https://webrex-lab.workers.dev/lessons/l12-spa/track', {
      method: 'POST',
      headers: { 'x-webrex-session': 'spa-user' },
      body: '/lessons/l12-spa/about',
    });
    expect(goodAbout.status).toBe(200);

    const check = await app.request('https://webrex-lab.workers.dev/lessons/l12-spa/check', {
      headers: { 'x-webrex-session': 'spa-user' },
    });
    expect(((await check.json()) as { ok: boolean }).ok).toBe(true);
  });
});
