import { describe, it, expect } from 'vitest';
import { hashToken, newToken } from '$lib/server/auth';

describe('auth.utilities', () => {
  describe('hashToken', () => {
    it('returns a deterministic 64-char hex digest', () => {
      const t1 = hashToken('abc-123');
      const t2 = hashToken('abc-123');
      expect(t1).toBe(t2);
      expect(t1).toMatch(/^[0-9a-f]{64}$/);
    });

    it('avalanche: diferente token → diferente hash', () => {
      expect(hashToken('token-a')).not.toBe(hashToken('token-b'));
    });
  });

  describe('newToken', () => {
    it('returns a hex string of 2*n bytes by default', () => {
      const t = newToken(32);
      expect(t).toMatch(/^[0-9a-f]{64}$/);
    });

    it('each call yields a different token', () => {
      const a = newToken();
      const b = newToken();
      expect(a).not.toBe(b);
    });
  });
});
