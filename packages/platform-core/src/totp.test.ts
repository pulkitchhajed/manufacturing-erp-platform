import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTotpUri, generateTotpCode, generateTotpSecret, verifyTotpCode } from './totp.ts';

test('RFC 6238 TOTP generates secret, otpauth URI, verifies current/skew codes, and rejects wrong code', () => {
  const secret = generateTotpSecret();
  assert.ok(secret.length >= 32);
  assert.match(buildTotpUri(secret, 'admin@erphq.in'), /^otpauth:\/\/totp\//);

  const now = 1_766_200_000_000;
  const code = generateTotpCode(secret, now);
  assert.match(code, /^\d{6}$/);
  assert.equal(verifyTotpCode(secret, code, now), true);
  assert.equal(verifyTotpCode(secret, code, now + 29_000), true); // +1 skew window
  assert.equal(verifyTotpCode(secret, code, now + 120_000), false); // expired
  assert.equal(verifyTotpCode(secret, '000000', now), code === '000000');
});
