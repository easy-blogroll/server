'use strict';

import assert from 'node:assert/strict';
import test from 'node:test';
import { numberedPasskeyName, passkeyName } from '../../core/admin/passkey-name.js';

const zero = '00000000-0000-0000-0000-000000000000';
const firefox = new Headers({ 'user-agent': 'Mozilla/5.0 Firefox/132.0' });

test('recognized authenticators take precedence over the enrolling browser', () => {
  assert.equal(passkeyName('42b4fb4a-2866-43b2-9bf7-6c6669c2e5d3', firefox, 'zh-hans'), 'Google Titan Security Key v2');
  assert.equal(passkeyName('2cd2f727-f6ca-44da-8f48-5c2e5da000a2', firefox), 'Nitrokey 3 AM');
  assert.equal(passkeyName('d8522d9f-575b-4866-88a9-ba99fa02f35b', firefox), 'YubiKey Bio Series - FIDO Edition');
  assert.equal(passkeyName('2fc0579f-8113-47ea-b116-bb5a8db9202a', firefox, 'zh-hans'), 'YubiKey 5 Series with NFC');
  assert.equal(passkeyName('0ea242b4-43c4-4a1b-8b17-dd6d0b6baec6', firefox, 'zh-hant'), 'Keeper 密碼管理員');
  assert.equal(passkeyName('bada5566-a7aa-401f-bd96-45619a55120d', firefox), '1Password');
});

test('unknown authenticators use the browser before the platform and ignore unrecognized hints', () => {
  const identify = headers => passkeyName(zero, new Headers(headers), 'zh-hans');
  assert.equal(identify({ 'user-agent': 'Firefox/132.0', 'sec-ch-ua-platform': '"Windows"' }), 'Firefox');
  assert.equal(identify({ 'sec-ch-ua-platform': '"macOS"' }), 'macOS');
  assert.equal(identify({ 'user-agent': 'Mozilla/5.0 (Linux; Android 12)' }), 'Android');
  assert.equal(identify({ 'sec-ch-ua-platform': '"unknown"', 'user-agent': 'unknown' }), undefined);
  assert.equal(identify({}), undefined);
  assert.throws(() => passkeyName(zero, firefox, 'constructor'), { code: 'INVALID_FORMAT', field: 'locale' });
});

test('unknown passkeys take the first available number in their language', () => {
  assert.equal(numberedPasskeyName([]), 'Passkey 1');
  assert.equal(numberedPasskeyName(['通行密钥 1', '通行密钥 3', 'Passkey 2'], 'zh-hans'), '通行密钥 2');
  assert.equal(numberedPasskeyName(['通行密鑰 1'], 'zh-hant'), '通行密鑰 2');
});

test('browser hints prefer specific known brands and fall back to the browser signature', () => {
  const edge = '"Not_A Brand";v="1", "Chromium";v="128", "Microsoft Edge";v="128"';
  const cases = [
    [edge, 'Firefox/132.0', 'Edge'],
    ['"Custom Name";v="1"', 'Mozilla/5.0 Chrome/123.0 Safari/537.36 Edg/123.0', 'Edge'],
    ['', 'Mozilla/5.0 Version/18.0 Mobile/15E148 Safari/604.1', 'Safari'],
    ['', 'Mozilla/5.0 FxiOS/120.0 Mobile/15E148 Safari/605.1', 'Firefox'],
    ['"Chromium";v="128"', 'Mozilla/5.0 HeadlessChrome/128.0', 'Chromium'],
    ['"Chromium";v="128", "Google Chrome";v="128"', '', 'Chrome'],
    ['"Chromium";v="128"', 'Chrome/128.0 OPR/99.0', 'Opera'],
    ['"Brave";v="128"', '', 'Brave'],
  ];
  for (const [hints, agent, name] of cases) {
    assert.equal(passkeyName(zero, new Headers({ 'sec-ch-ua': hints, 'user-agent': agent })), name);
  }
});
