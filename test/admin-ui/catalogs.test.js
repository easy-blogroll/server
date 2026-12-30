import assert from 'node:assert/strict';
import test from 'node:test';
import { createAdminI18n, languages } from '../../admin/src/i18n/locale.js';

const i18n = createAdminI18n();

function placeholders(text) {
  return Array.from(text.matchAll(/{{\s*([^{}]+?)\s*}}/g), match => match[1]).sort();
}

function normalizedCatalog(language) {
  const catalog = i18n.getResourceBundle(language, 'translation');
  const categories = new Intl.PluralRules(language).resolvedOptions().pluralCategories;
  const result = {};
  for (const [key, text] of Object.entries(catalog)) {
    const label = language + ': ' + key;
    assert.equal(typeof text, 'string', label);
    assert.ok(text.trim(), label);
    // English singulars may spell out 1. Chinese can use a single unsuffixed message.
    if (key.endsWith('_one')) {
      assert.ok(categories.includes('one'), label);
      const other = catalog[key.replace(/_one$/, '_other')];
      assert.ok(other, label);
      const withoutCount = value => placeholders(value).filter(name => name !== 'count');
      assert.deepEqual(withoutCount(text), withoutCount(other), label);
      continue;
    }
    if (key.endsWith('_other') && categories.includes('one')) {
      assert.ok(Object.hasOwn(catalog, key.replace(/_other$/, '_one')), label);
    }
    const base = key.replace(/_other$/, '');
    assert.ok(!Object.hasOwn(result, base), label);
    result[base] = placeholders(text);
  }
  return result;
}

test('all admin languages provide matching messages and interpolation variables', () => {
  const reference = normalizedCatalog('en');
  for (const language of Object.keys(languages)) {
    assert.deepEqual(normalizedCatalog(language), reference, language);
  }
});

test('Webhook results confirm requests sent, without promising a completed deployment', () => {
  const expected = {
    en: 'Requests sent successfully: 3. Failed: 0.',
    'zh-hans': '已发送 3 个请求，0 个失败。',
    'zh-hant': '已傳送 3 個請求，0 個失敗。',
  };
  for (const [lng, text] of Object.entries(expected)) {
    assert.equal(i18n.t('deliveryCount', { lng, sent: 3, failed: 0 }), text);
  }
});
