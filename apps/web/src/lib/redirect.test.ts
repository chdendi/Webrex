import { describe, expect, it } from 'vitest';
import { sanitizeNextPath } from './redirect';

describe('sanitizeNextPath', () => {
  it('preserves safe relative paths with query and hash', () => {
    expect(sanitizeNextPath('/lessons/l1-1')).toBe('/lessons/l1-1');
    expect(sanitizeNextPath('/lessons/l4-7/verify?from=nav#check')).toBe('/lessons/l4-7/verify?from=nav#check');
    expect(sanitizeNextPath('  /glossary#cors  ')).toBe('/glossary#cors');
  });

  it('falls back when missing or empty', () => {
    expect(sanitizeNextPath(null, '/lessons/l1-1')).toBe('/lessons/l1-1');
    expect(sanitizeNextPath(undefined, '/lessons/l1-1')).toBe('/lessons/l1-1');
    expect(sanitizeNextPath('', '/lessons/l1-1')).toBe('/lessons/l1-1');
    expect(sanitizeNextPath('   ', '/lessons/l1-1')).toBe('/lessons/l1-1');
  });

  it('rejects external origins and protocol-relative URLs', () => {
    expect(sanitizeNextPath('https://evil.example/phish', '/lessons/l1-1')).toBe('/lessons/l1-1');
    expect(sanitizeNextPath('http://evil.example', '/')).toBe('/');
    expect(sanitizeNextPath('//evil.example/phish', '/lessons/l1-1')).toBe('/lessons/l1-1');
    expect(sanitizeNextPath('///evil.example', '/lessons/l1-1')).toBe('/lessons/l1-1');
  });

  it('rejects backslash authority confusion, non-http schemes, and control chars', () => {
    expect(sanitizeNextPath('/\\evil.example', '/')).toBe('/');
    expect(sanitizeNextPath('/\\/evil.example', '/')).toBe('/');
    expect(sanitizeNextPath('javascript:alert(1)', '/')).toBe('/');
    expect(sanitizeNextPath('data:text/html,<script>alert(1)</script>', '/')).toBe('/');
    expect(sanitizeNextPath('/lessons/l1-1\r\nSet-Cookie: evil=1', '/')).toBe('/');
    expect(sanitizeNextPath('/lessons/l1-1\u0000', '/')).toBe('/');
  });

  it('rejects /login self-redirect loops', () => {
    expect(sanitizeNextPath('/login', '/lessons/l1-1')).toBe('/lessons/l1-1');
    expect(sanitizeNextPath('/login?next=/lessons/l1-1', '/lessons/l1-1')).toBe('/lessons/l1-1');
    expect(sanitizeNextPath('/login/callback', '/')).toBe('/');
  });
});
