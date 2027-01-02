'use strict';

import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import { after, afterEach, before, beforeEach, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { transformWithOxc } from 'vite';
import { createAdminI18n, detectLanguage, languages } from '../../admin/src/i18n/locale.js';
import en from '../../admin/src/i18n/locales/en.json' with { type: 'json' };
import zhHans from '../../admin/src/i18n/locales/zh-hans.json' with { type: 'json' };
import zhHant from '../../admin/src/i18n/locales/zh-hant.json' with { type: 'json' };

const catalogs = { en, 'zh-hans': zhHans, 'zh-hant': zhHant };
const messages = language => catalogs[language];
const dom = new JSDOM('<div id="test"></div>', { url: 'https://owner.test/admin', pretendToBeVisual: true });
const { window } = dom;
const { document } = window;
const select = selector => document.querySelector(selector);
const settings = '/api/admin/v1/settings';
const notifications = settings + '/notifications';
const session = '/api/admin/v1/session';
const totp = '/api/admin/v1/totp';
const passkeys = '/api/admin/v1/passkeys';
const webhooks = '/api/admin/v1/webhooks';
const siteImport = '/api/admin/v1/sites/import';
const settingsResponses = {
  [notifications]: [200, { enabled: false, channel: null, params: {}, locale: null }],
  [notifications + '/status']: [200, { enabled: false }],
  [session]: [204],
  [totp]: [200, { totpEnabled: false }],
  [passkeys]: [200, []],
  [webhooks]: [200, []],
};
let createRoot;
let Portal;
let root;
let hooks;
let navigated;
const calls = [];

before(async () => {
  // Use the same JSX transformer as the production build, retaining individual modules for coverage.
  const directory = fileURLToPath(new URL('../../admin/src/', import.meta.url));
  const sources = new Map();
  for (const name of await readdir(directory, { recursive: true })) {
    if (!name.endsWith('.jsx')) continue;
    const path = join(directory, name);
    const url = pathToFileURL(path);
    const result = await transformWithOxc(await readFile(path, 'utf8'), path);
    sources.set(url.href, result.code);
  }
  hooks = registerHooks({ load(url, context, next) {
    return sources.has(url) ? { format: 'module', source: sources.get(url), shortCircuit: true } : next(url, context);
  } });

  const location = {
    get pathname() { return window.location.pathname; },
    get hash() { return window.location.hash; },
    assign(url) { navigated = url; },
    replace(url) { navigated = url; },
  };
  // jsdom implements the DOM used by React but delegates page navigation to the test.
  globalThis.window = new Proxy(window, { get(target, key, proxy) {
    if (key === 'window') return proxy;
    if (key === 'location') return location;
    if (['addEventListener', 'removeEventListener', 'dispatchEvent'].includes(key)) return target[key].bind(target);
    return target[key];
  } });
  Object.assign(globalThis, { document, localStorage: window.localStorage, FormData: window.FormData, IS_REACT_ACT_ENVIRONMENT: true });
  globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: window.navigator });
  for (const key of ['Element', 'HTMLElement', 'MutationObserver', 'SVGElement', 'getComputedStyle']) globalThis[key] = window[key];
  window.matchMedia = () => Object.assign(new window.EventTarget(), { matches: false });
  window.scrollTo = () => {};
  window.HTMLElement.prototype.scrollIntoView = () => {};
  ({ createRoot } = await import('react-dom/client'));
  ({ Portal } = await import('../../admin/src/components/layout/portal.jsx'));
});

beforeEach(() => {
  window.localStorage.clear();
  Object.defineProperty(navigator, 'languages', { configurable: true, value: ['en-US'] });
  root = createRoot(select('#test'));
  navigated = null;
  calls.length = 0;
});

afterEach(async () => { await act(() => root.unmount()); });
after(() => { hooks.deregister(); window.close(); });

function mockApi(t, handle) {
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    const body = options.body && JSON.parse(options.body);
    assert.equal(options.credentials, 'same-origin');
    if (body) assert.equal(options.headers['Content-Type'], 'application/json');
    calls.push({ path, method: options.method, body });
    const result = await handle(path, options.method, body);
    if (result instanceof Response) return result;
    const [status, response] = result;
    return status === 204 ? new Response(null, { status }) : Response.json(response, { status });
  });
}

const reject = code => [400, { error: { code } }];

function assertSettingsToast(key, language = 'en', role = 'status') {
  const toasts = document.querySelectorAll(`#settings-toasts .rs-message[role="${role}"]`);
  assert.ok([...toasts].some(toast => toast.textContent === messages(language)[key]), key);
}

async function open(path) {
  window.history.replaceState(null, '', path);
  await act(() => root.render(React.createElement(Portal)));
}

async function change(id, value) {
  await click('#' + id);
  await click('#' + id + '-opt-' + value);
}

async function submit(selector, values) {
  const form = select(selector);
  for (const [name, value] of Object.entries(values)) form.elements.namedItem(name).value = value;
  assert.equal(form.reportValidity(), true);
  await act(() => form.requestSubmit());
}

async function click(selector) {
  await act(async () => { select(selector).click(); });
}

const themeSwitch = '.preferences [role=switch]';
const languageOption = key => `[role=menuitem][data-event-key="${key}"]`;

async function chooseLanguage(key) {
  await click('#language');
  await click(languageOption(key));
  assert.notEqual(select('#language').getAttribute('aria-expanded'), 'true');
}

async function assertPreferences(language, dark) {
  const toggle = select(themeSwitch);
  assert.equal(toggle.checked, dark);
  assert.equal(toggle.getAttribute('aria-checked'), String(dark));
  assert.equal(document.getElementById(toggle.getAttribute('aria-labelledby')).textContent, messages(language).darkMode);
  const icon = dark ? '[data-prefix=fas][data-icon=moon]' : '[data-prefix=far][data-icon=sun]';
  assert.ok(select('.preferences ' + icon));
  assert.equal(select('#language').getAttribute('aria-label'), messages(language).language);
  assert.equal(select('#language').getAttribute('data-appearance'), 'subtle');
  assert.ok(select('#language [data-prefix=fas][data-icon=language]'));
  assert.equal(select('#language').textContent, '');
  await click('#language');
  for (const [key, name] of Object.entries(languages)) {
    const option = select(languageOption(key));
    assert.equal(option.textContent, name);
    assert.equal(option.getAttribute('aria-current'), key === language ? 'true' : null);
    const check = option.querySelector('[data-prefix=fas][data-icon=check]');
    assert.equal(window.getComputedStyle(check).visibility, key === language ? 'visible' : 'hidden');
  }
  await click('#language');
}

async function keydown(element, key) {
  await act(() => element.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })));
}

test('language menu supports keyboard navigation, selection and Escape with focus restored', async () => {
  await open('/admin/login');
  const button = select('#language');
  button.focus();
  await keydown(button, 'ArrowDown');
  assert.equal(button.getAttribute('aria-expanded'), 'true');
  const menu = select('.preferences [role=menu]');
  await new Promise(resolve => globalThis.requestAnimationFrame(resolve));
  assert.equal(document.activeElement, menu);
  await keydown(menu, 'ArrowDown');
  assert.equal(menu.getAttribute('aria-activedescendant'), select(languageOption('zh-hans')).id);
  await keydown(menu, 'Enter');
  assert.equal(select('html').lang, 'zh-hans');
  assert.notEqual(button.getAttribute('aria-expanded'), 'true');
  assert.equal(document.activeElement, button);
  await keydown(button, 'Enter');
  assert.equal(button.getAttribute('aria-expanded'), 'true');
  await keydown(select('.preferences [role=menu]'), 'Escape');
  assert.notEqual(button.getAttribute('aria-expanded'), 'true');
  assert.equal(document.activeElement, button);
});

test('language negotiation follows browser preference order and explicit script', () => {
  for (const [tags, expected] of [
    [['ja', 'zh-Hant-CN'], 'zh-hant'], [['zh-Hans-HK'], 'zh-hans'], [['zh-MO'], 'zh-hant'],
    [['zh-SG'], 'zh-hans'], [['ja', 'en-CA', 'zh'], 'en'], [['fr'], 'en'], [[], 'en'],
  ]) assert.equal(detectLanguage(tags), expected);
  for (const language of Object.keys(languages)) {
    assert.ok(Object.values(messages(language)).every(Boolean));
  }
});

test('translations format moderation counts and insert user-provided names literally', async () => {
  const i18n = createAdminI18n();
  for (const [language, expected] of [
    ['en', ['No links needed approval.', 'Approved 1 link.', 'Approved 2 links.']],
    ['zh-hans', ['没有需要批准的链接。', '已批准 1 条链接', '已批准 2 条链接']],
    ['zh-hant', ['沒有需要核准的連結。', '已核准 1 筆連結', '已核准 2 筆連結']],
  ]) {
    await i18n.changeLanguage(language);
    assert.deepEqual([0, 1, 2].map(count => i18n.t('approveResult', { count })), expected);
    assert.ok(i18n.t('selectSite', { name: 'A & B {{count}}' }).includes('A & B {{count}}'));
  }
});

test('sign-in follows the system appearance until the owner selects a theme', async t => {
  const media = Object.assign(new window.EventTarget(), { matches: true });
  t.mock.method(window, 'matchMedia', () => media);
  await open('/admin/login');
  assert.equal(select('html').dataset.theme, 'dark');
  media.matches = false;
  await act(() => media.dispatchEvent(new window.Event('change')));
  assert.equal(select('html').dataset.theme, 'light');
  await click(themeSwitch);
  await act(() => media.dispatchEvent(new window.Event('change')));
  assert.equal(select('html').dataset.theme, 'dark');
  await chooseLanguage('zh-hant');
  await assertPreferences('zh-hant', true);
});

test('sign-in headings and browser titles show the brand once in each language', async () => {
  await open('/admin/login');
  for (const [language, expected] of [
    ['en', 'Sign in to Easy Blogroll'], ['zh-hans', '登录 Easy Blogroll'], ['zh-hant', '登入 Easy Blogroll'],
  ]) {
    await chooseLanguage(language);
    assert.equal(select('.brand').textContent, 'Easy Blogroll');
    assert.equal(select('h1').textContent, expected);
    assert.equal(document.title, expected);
  }
});

test('navigation, headings and browser titles match in all three languages', async t => {
  mockDeployment(t);
  await open('/admin');
  for (const [language, sites, settingsTitle] of [
    ['en', 'Manage links', 'Settings'], ['zh-hans', '友链管理', '设置'], ['zh-hant', '友情連結管理', '設定'],
  ]) {
    await chooseLanguage(language);
    for (const [href, expected] of [['/admin/settings', settingsTitle], ['/admin', sites]]) {
      await click('nav a[href="' + href + '"]');
      const current = select('nav a[data-active="true"]');
      assert.equal(current.closest('nav').getAttribute('data-appearance'), 'subtle');
      assert.equal(current.getAttribute('aria-current'), 'page');
      assert.equal(current.getAttribute('href'), href);
      assert.equal(current.textContent, expected);
      assert.equal(document.querySelectorAll('nav a[aria-current]').length, 1);
      const logout = select('.topbar .preferences > #logout');
      assert.equal(logout.getAttribute('data-appearance'), 'subtle');
      assert.equal(logout.textContent, messages(language).logout);
      assert.equal(select('main #logout'), null);
      await assertPreferences(language, false);
      assert.equal(select('h1').textContent, expected);
      assert.equal(select('.brand').textContent, 'Easy Blogroll');
      assert.equal(document.title, expected + ' · Easy Blogroll');
    }
  }
});

test('login and security starts with the authenticator and has no password row', async t => {
  mockDeployment(t);
  await open('/admin/settings');
  assert.ok(select('article > #authenticator:first-child'));
  assert.ok(select('#authenticator + #passkeys'));
  assert.ok(calls.every(call => call.method === 'GET'));
});

test('settings reveal, copy, hide and reset the build secret only on request', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const path = settings + '/build-secret';
  const resetResponse = Promise.withResolvers();
  let resetAttempts = 0;
  let current = 'old-secret';
  let copied;
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true, value: { writeText: async value => { copied = value; } },
  });
  t.after(() => { delete navigator.clipboard; });
  mockApi(t, (url, method, body) => {
    if (url === path + '/reset') {
      assert.equal(method, 'POST');
      assert.deepEqual(body, {});
      if (!resetAttempts++) return resetResponse.promise;
      current = 'replacement-secret';
    }
    if (url.startsWith(path)) return [200, { secret: current }];
    return settingsResponses[url];
  });
  await open('/admin/settings');
  const field = select('#build-secret');
  assert.equal(field.type, 'password');
  assert.equal(field.value, '');
  assert.equal(field.placeholder, '••••••••');
  assert.equal(field.readOnly, true);
  const reveal = field.nextElementSibling;
  assert.equal(reveal.id, 'show-secret');
  assert.equal(reveal.dataset.appearance, 'subtle');
  assert.equal(reveal.getAttribute('aria-controls'), field.id);
  assert.equal(reveal.getAttribute('aria-label'), messages('en').show);
  assert.ok(!calls.some(call => call.path === path));
  assert.equal(select('#copy-secret').disabled, false);
  await click('#copy-secret');
  assert.equal(calls.at(-1).path, path);
  assert.equal(copied, current);
  assert.equal(field.type, 'password');
  assert.equal(field.value, '');
  assert.equal(select('#build-secret-settings [role=status]'), null);
  assert.equal(select('#settings-toasts .rs-toast-container-bottom-end .rs-message[role=status]').textContent, messages('en').copied);
  await click('#show-secret');
  assert.equal(field.type, 'text');
  assert.equal(reveal.getAttribute('aria-label'), messages('en').hide);
  assert.equal(field.value, current);
  await click('#copy-secret');
  assert.equal(copied, current);
  await click('#show-secret');
  assert.equal(field.type, 'password');
  assert.equal(field.value, '');
  assert.equal(select('#reset-secret').dataset.appearance, 'default');
  await click('#reset-secret');
  const dialog = select('[role=alertdialog]');
  assert.equal(document.getElementById(dialog.getAttribute('aria-labelledby')).textContent, messages('en').resetBuildSecret);
  assert.equal(document.getElementById(dialog.getAttribute('aria-describedby')).textContent, messages('en').resetWarning);
  await click('#cancel-reset');
  assert.equal(select('[role=alertdialog]'), null);
  assert.ok(!calls.some(call => call.path.endsWith('/reset')));
  await click('#reset-secret');
  await click('#confirm-reset');
  assert.equal(select('#confirm-reset').dataset.loading, 'true');
  assert.equal(select('#cancel-reset').disabled, true);
  await act(async () => { resetResponse.reject(new Error('offline')); });
  assert.equal(select('[role=alertdialog] [role=alert]').textContent, messages('en').requestError);
  assert.equal(select('#confirm-reset').disabled, false);
  await click('#confirm-reset');
  assert.equal(select('[role=alertdialog]'), null);
  assert.equal(field.type, 'password');
  assert.equal(field.value, '');
  await click('#show-secret');
  assert.equal(field.type, 'text');
  assert.equal(field.value, 'replacement-secret');
  assert.equal(select('#build-secret-settings [role=status]'), null);
  assert.equal([...document.querySelectorAll('#settings-toasts .rs-toast-container-bottom-end .rs-message[role=status]')]
    .at(-1).textContent, messages('en').secretReset);
  await click('#copy-secret');
  assert.equal(copied, 'replacement-secret');
  navigator.clipboard.writeText = async () => { throw new Error('Clipboard permission denied'); };
  await click('#copy-secret');
  assert.equal(select('#build-secret-settings [role=alert]').textContent, messages('en').copyManually);
  assert.equal(field.value, current);
  await click('#show-secret');
  await click('#copy-secret');
  assert.equal(select('#build-secret-settings [role=alert]').textContent, messages('en').showAndCopyManually);
  assert.equal(field.type, 'password');
  assert.equal(field.value, '');
});

test('copying a hidden build secret starts the clipboard write before the request completes', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const path = settings + '/build-secret';
  const pending = Promise.withResolvers();
  let copied;
  let writes = 0;
  let response = pending.promise;
  Object.defineProperty(globalThis, 'ClipboardItem', {
    configurable: true, value: class {
      constructor(data) { this.data = data; }
    },
  });
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true, value: { async write([item]) {
      writes++;
      copied = await (await item.data['text/plain']).text();
    } },
  });
  t.after(() => {
    delete globalThis.ClipboardItem;
    delete navigator.clipboard;
  });
  mockApi(t, url => url === path ? response : settingsResponses[url]);

  await open('/admin/settings');
  await click('#copy-secret');
  assert.equal(writes, 1);
  assert.equal(copied, undefined);
  assert.equal(select('#copy-secret').disabled, true);
  await act(async () => { pending.resolve([200, { secret: 'hidden-secret' }]); });
  assert.equal(copied, 'hidden-secret');
  assert.equal(select('#build-secret').type, 'password');
  assert.equal(select('#build-secret').value, '');

  response = reject('INVALID_FORMAT');
  await click('#copy-secret');
  assert.equal(select('#build-secret-settings [role=alert]').textContent, messages('en').INVALID_FORMAT);
  assert.equal(select('#build-secret').value, '');
});

test('login resubmits the autofilled password with exactly one factor and opens the replacement code', async t => {
  mockApi(t, (path, method, body) => {
    if (body.recoveryCode) return [200, { recoveryCodeRotated: true }];
    return reject(body.totpCode ? 'INVALID_CREDENTIALS' : 'SECOND_FACTOR_REQUIRED');
  });
  await open('/admin/login');
  assert.equal(select('#username'), null);
  assert.equal(select('#password').autocomplete, 'current-password');
  const credentials = { password: ' password with spaces ' };
  await submit('#login-form', credentials);
  await submit('#login-form', { totpCode: '012345' });
  assert.equal(select('[role=alert]').textContent, messages('en').INVALID_CREDENTIALS);
  await click('.factor-actions button:last-child');
  assert.equal(select('[role=alert]'), null);
  assert.equal(document.activeElement.id, 'recoveryCode');
  await submit('#login-form', { recoveryCode: 'Backup' });
  assert.deepEqual(calls.at(-1).body, { ...credentials, method: 'password', recoveryCode: 'Backup' });
  assert.equal(navigated, '/admin/settings#replacement-code');
});

for (const first of ['authenticator', 'passkeys']) {
  test('settings render ' + first + ' while the other request is still loading', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const status = Promise.withResolvers();
    const keys = Promise.withResolvers();
    mockApi(t, path => {
      if (path === totp) return status.promise;
      if (path === passkeys) return keys.promise;
      return settingsResponses[path];
    });
    const finishStatus = () => status.resolve([200, { totpEnabled: false }]);
    const finishPasskeys = () => keys.resolve([200, [{ id: 1, name: 'Laptop' }]]);
    await open('/admin/settings');
    const placeholders = () => document.querySelectorAll('main .rs-placeholder-paragraph');
    assert.equal(placeholders().length, 2);
    assert.ok([...placeholders()].every(placeholder => placeholder.parentElement.textContent === messages('en').loading));
    assert.ok(select('#show-secret'));
    assert.equal(select('#add-webhook').disabled, false);
    await act(first === 'authenticator' ? finishStatus : finishPasskeys);
    assert.equal(placeholders().length, 1);
    assert.equal(select('#add-passkey').disabled, first !== 'passkeys');
    await act(first === 'authenticator' ? finishPasskeys : finishStatus);
    assert.equal(placeholders().length, 0);
    assert.ok(select('#setup-totp'));
    assert.match(select('.passkeys').textContent, /Laptop/);
    assert.ok(calls.every(call => call.path !== settings));
  });
}

test('retrying a failed Passkey list preserves the recovery code shown after login', async t => {
  let attempts = 0;
  mockApi(t, path => {
    if (path === passkeys && !attempts++) throw new Error('offline');
    if (path === totp) return [200, { totpEnabled: true }];
    if (path === totp + '/recovery-code') return [200, { recoveryCode: 'replacement' }];
    return settingsResponses[path];
  });
  await open('/admin/settings#replacement-code');
  assert.equal(select('#recovery-code').value, 'replacement');
  assert.equal(select('#recovery-code').type, 'password');
  assert.equal(select('[role=alert]').textContent, messages('en').requestError);
  const retry = [...document.querySelectorAll('main button')].find(button => button.textContent === messages('en').retry);
  await act(() => retry.click());
  assert.deepEqual(calls.at(-1), { path: passkeys, method: 'GET', body: undefined });
  assert.equal(calls.filter(call => call.path === totp).length, 1);
  assert.equal(calls.filter(call => call.path === totp + '/recovery-code').length, 1);
  assert.ok(select('#add-passkey'));
  assert.equal(select('#recovery-code').value, 'replacement');
  assert.equal(select('#recovery-rotated').textContent, messages('en').rotated);
  assert.equal(select('#recovery-hint').textContent, messages('en').recoveryHint);
});

test('authenticator status and the replacement recovery code can be retried independently', async t => {
  const recoveryPath = totp + '/recovery-code';
  const replacement = Promise.withResolvers();
  let statusAttempts = 0;
  let recoveryAttempts = 0;
  mockApi(t, path => {
    if (path === totp) {
      if (!statusAttempts++) throw new Error('offline');
      return [200, { totpEnabled: true }];
    }
    if (path === recoveryPath) return recoveryAttempts++ ? [200, { recoveryCode: 'replacement' }] : replacement.promise;
    return settingsResponses[path];
  });
  await open('/admin/settings#replacement-code');
  assert.equal(select('#authenticator [role=alert]').textContent, messages('en').requestError);
  assert.equal(recoveryAttempts, 0);
  assert.equal(select('#add-passkey').disabled, false);
  assert.equal(select('#add-webhook').disabled, false);

  await click('#authenticator button');
  assert.deepEqual(calls.slice(-2).map(call => call.path), [totp, recoveryPath]);
  const field = select('#recovery-code');
  const toggle = select('#toggle-recovery-code');
  assert.equal(field.type, 'password');
  assert.equal(toggle.disabled, true);
  assert.equal(toggle.dataset.loading, 'true');
  assert.equal(select('#recovery-hint').textContent, messages('en').recoveryHint);
  assert.equal(select('#begin-disable-totp').disabled, false);
  await act(() => replacement.reject(new Error('offline')));
  assert.equal(select('#replacement-code [role=alert]').textContent, messages('en').requestError);
  assert.equal(toggle.dataset.loading, 'false');
  await click('#replacement-code [role=alert] + button, #replacement-code .rs-message + button');
  assert.deepEqual(calls.at(-1), { path: recoveryPath, method: 'GET', body: undefined });
  assert.equal(statusAttempts, 2);
  assert.equal(select('#recovery-code'), field);
  assert.equal(toggle.disabled, false);
  assert.equal(select('#recovery-code').value, 'replacement');
  assert.equal(select('#recovery-rotated').textContent, messages('en').rotated);
});

test('settings enroll an authenticator and require the current password for replacement and removal', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const rejectedCode = Promise.withResolvers();
  const enrollment = [
    'otpauth://totp/Easy%20Blogroll:Owner?secret=JBSWY3DPEHPK3PXP&issuer=Easy%20Blogroll',
    'otpauth://totp/Easy%20Blogroll:Owner?secret=GEZDGNBVGY3TQOJQ&issuer=Easy%20Blogroll',
  ];
  let setup = 0;
  mockApi(t, (path, method, body) => {
    if (method === 'GET') return settingsResponses[path];
    if (path === totp + '/setup' && method === 'POST') return [200, { flowId: 'flow-' + setup, otpauthUri: enrollment[setup++] }];
    if (path === totp + '/confirm' && method === 'POST') return [200, { recoveryCode: 'first' }];
    if (path === totp + '/recovery-code' && method === 'POST') return [200, { recoveryCode: 'second' }];
    if (path === totp + '/disable' && method === 'POST') return body.currentPassword === 'wrong' ? rejectedCode.promise : [204];
    assert.fail('Unexpected request ' + method + ' ' + path);
  });
  await open('/admin/settings');
  await click('#setup-totp');
  const qrCode = '#confirm-totp svg[role=img]';
  const codePath = () => select(qrCode + ' path[fill="#000000"]').getAttribute('d');
  assert.equal(select(qrCode + ' title').textContent, messages('en').setupQrCode);
  assert.equal(select('#totp-secret').textContent, 'JBSWY3DPEHPK3PXP');
  assert.ok(select(qrCode).compareDocumentPosition(select('#totp-secret')) & window.Node.DOCUMENT_POSITION_FOLLOWING);
  const firstCode = codePath();
  await click('#confirm-totp button[type=button]');
  assert.equal(select(qrCode), null);
  await click('#setup-totp');
  assert.equal(select('#totp-secret').textContent, 'GEZDGNBVGY3TQOJQ');
  assert.notEqual(codePath(), firstCode);
  await submit('#confirm-totp', { totpCode: '000001' });
  assert.deepEqual(calls.at(-1).body, { flowId: 'flow-1', totpCode: '000001' });
  assert.equal(select(qrCode), null);
  assert.equal(select('#authenticator .rs-tag').dataset.color, 'green');
  assert.equal(select('#recovery-code').value, 'first');
  assertSettingsToast('twoStepEnabled');
  await click('#replace-recovery-code');
  await submit('#disable-totp', { currentPassword: 'current' });
  assert.deepEqual(calls.at(-1), { path: totp + '/recovery-code', method: 'POST', body: { currentPassword: 'current' } });
  assert.equal(select('#recovery-code').type, 'password');
  assert.equal(select('#recovery-code').value, 'second');
  assertSettingsToast('recoveryReplaced');
  await click('#begin-disable-totp');
  const dialog = select('[role=dialog]');
  assert.equal(dialog.querySelector('form').id, 'disable-totp');
  assert.equal(document.getElementById(dialog.getAttribute('aria-labelledby')).textContent, messages('en').disable);
  assert.equal(select('#disable-totp').checkValidity(), false);
  await submit('#disable-totp', { currentPassword: 'wrong' });
  assert.equal(dialog.querySelector('[type=submit]').dataset.loading, 'true');
  assert.equal(dialog.querySelector('[type=button]').disabled, true);
  await act(async () => { rejectedCode.resolve(reject('INVALID_CREDENTIALS')); });
  assert.equal(select('#recovery-code').value, 'second');
  assert.equal(dialog.querySelector('[role=alert]').textContent, messages('en').INVALID_CREDENTIALS);
  await submit('#disable-totp', { currentPassword: 'current' });
  assert.equal(select('[role=dialog]'), null);
  assertSettingsToast('twoStepDisabled');
  assert.equal(select('#recovery-code'), null);
  assert.equal(select('#recovery-hint'), null);
  assert.equal(select('#authenticator .rs-tag').dataset.color, undefined);
  assert.ok(select('#setup-totp'));
});

test('registration prevents double clicks and recovers after dismissal, timeout and network errors', async t => {
  const prompt = Promise.withResolvers();
  globalThis.PublicKeyCredential = class {};
  t.after(() => { delete globalThis.PublicKeyCredential; delete navigator.credentials; });
  Object.defineProperty(navigator, 'credentials', { configurable: true, value: {
    create: () => prompt.promise,
  } });
  let attempts = 0;
  mockApi(t, (path, method) => {
    if (method === 'GET') return settingsResponses[path];
    if (++attempts === 3) throw new Error('offline');
    return [200, { flowId: 'flow', publicKey: { challenge: 'AQ', user: { id: 'AQ' }, timeout: attempts === 1 ? 300000 : 0 } }];
  });
  await open('/admin/settings');
  const add = select('#add-passkey');
  await click('#add-passkey');
  assert.equal(add.disabled, true);
  assert.equal(add.dataset.loading, 'true');
  await act(() => add.click());
  assert.equal(attempts, 1);
  await act(() => { prompt.reject(new DOMException('Dismissed', 'NotAllowedError')); });
  assert.equal(select('#passkeys [role=alert]'), null);
  assert.equal(add.disabled, false);
  assert.equal(add.dataset.loading, 'false');
  for (let retry = 0; retry < 2; retry++) {
    await click('#add-passkey');
    assert.ok(select('#passkeys [role=alert]'));
    assert.equal(add.disabled, false);
    assert.equal(add.dataset.loading, 'false');
  }
  assert.equal(attempts, 3);
  assert.equal(select('.passkeys .device'), null);
});

test('Passkey creation sends the selected language and the serialized credential and lists the generated name', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const bytes = Uint8Array.of(1).buffer;
  const credential = {
    id: 'AQ', rawId: bytes, type: 'public-key', getClientExtensionResults: () => ({}),
    response: { clientDataJSON: bytes, authenticatorData: bytes, signature: bytes, attestationObject: bytes },
  };
  globalThis.PublicKeyCredential = class {};
  t.after(() => { delete globalThis.PublicKeyCredential; });
  Object.defineProperty(navigator, 'credentials', { configurable: true, value: {
    create: async options => { assert.equal(options.publicKey.user.id.byteLength, 1); return credential; },
    get: async options => { assert.equal(options.publicKey.challenge.byteLength, 1); return credential; },
  } });
  mockApi(t, (path, method) => {
    if (method === 'GET') return settingsResponses[path];
    if (path === passkeys + '/options' || path === '/api/v1/login/passkey/options') {
      return [200, { flowId: 'key-flow', publicKey: { challenge: 'AQ', user: { id: 'AQ' } } }];
    }
    if (path === passkeys && method === 'POST') return [201, { id: 1, name: 'Safari', registeredAt: '2026-01-10T22:32:00Z' }];
    if (path.endsWith('/login')) return [200, { username: 'owner' }];
    return [204];
  });
  await open('/admin/settings');
  await chooseLanguage('zh-hant');
  assert.equal(select('#add-passkey').parentElement.querySelector('input'), null);
  await click('#add-passkey');
  assert.equal(select('[role=dialog]'), null);
  const { credential: registered, ...registration } = calls.at(-1).body;
  assert.equal(registered.response.attestationObject, 'AQ');
  assert.deepEqual(registration, { locale: 'zh-hant', flowId: 'key-flow' });
  assert.equal(select('.passkeys .settings-item-name').textContent, 'Safari');
  assertSettingsToast('passkeyAdded', 'zh-hant');
  await click('[aria-label="移除 Safari"]');
  assert.ok(!calls.some(call => call.method === 'DELETE'));
  await click('#confirm-remove-passkey');
  assert.deepEqual(calls.at(-1), { path: passkeys + '/1', method: 'DELETE', body: undefined });
  assert.equal(select('.passkeys .device'), null);
  assertSettingsToast('passkeyRemoved', 'zh-hant');
  assert.equal(document.activeElement, select('#add-passkey'));
  await click('#add-passkey');
  assert.equal(Object.hasOwn(calls.at(-1).body, 'name'), false);
  assert.equal(select('.device time').dateTime, '2026-01-10T22:32:00Z');
  assert.match(select('.device time').textContent, /2026/);
  await click('[aria-label="移除 Safari"]');
  const deletes = calls.filter(call => call.method === 'DELETE').length;
  await click('[role=alertdialog] .rs-modal-footer button:first-child');
  assert.equal(calls.filter(call => call.method === 'DELETE').length, deletes);
  await click('#logout');
  assert.deepEqual(calls.at(-1), { path: '/api/v1/logout', method: 'POST', body: undefined });
  assert.equal(navigated, '/admin/login');
  await open('/admin/login');
  await click('#passkey-login');
  const { credential: asserted, ...authentication } = calls.at(-1).body;
  assert.deepEqual(authentication, { method: 'passkey', flowId: 'key-flow' });
  assert.equal(asserted.response.signature, 'AQ');
  assert.equal(navigated, '/admin');
});

test('Passkey rename validates the name, keeps failed changes editable, and updates only the saved row', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const write = Promise.withResolvers();
  let attempts = 0;
  mockApi(t, (path, method) => {
    if (path === passkeys) return [200, [{ id: 7, name: 'Laptop' }, { id: 8, name: 'Phone' }]];
    if (path === passkeys + '/7' && method === 'PATCH') return attempts++ ? [200, { id: 7, name: 'Work laptop' }] : write.promise;
    return settingsResponses[path];
  });
  await open('/admin/settings');
  const rename = '[aria-label="Rename Laptop"]';
  const remove = '[aria-label="Remove Laptop"]';
  assert.equal(select(rename).nextElementSibling, select(remove));
  assert.equal(select(rename).dataset.color, undefined);
  assert.equal(select(remove).dataset.color, 'red');

  const form = '#rename-passkey-form';
  const input = '#passkey-name';
  await click(rename);
  const dialog = select('[role=dialog]');
  assert.equal(document.getElementById(dialog.getAttribute('aria-labelledby')).textContent, messages('en').renamePasskey);
  assert.equal(select(input).labels[0].textContent, messages('en').passkeyName);
  assert.equal(select(input).value, 'Laptop');
  select(input).value = 'Unsaved name';
  await click(form + ' [type=button]');
  assert.equal(select(form), null);
  assert.equal(select('.passkeys .settings-item-name').textContent, 'Laptop');

  await click(rename);
  assert.equal(select(input).value, 'Laptop');
  select(input).value = '   ';
  await click(form + ' [type=submit]');
  assert.equal(attempts, 0);
  assert.equal(select(form + ' [role=alert]').textContent, 'Passkey name. This field is required.');
  await submit(form, { name: '  Work laptop  ' });
  const expected = { path: passkeys + '/7', method: 'PATCH', body: { name: 'Work laptop' } };
  assert.deepEqual(calls.at(-1), expected);
  assert.equal(select(form + ' [type=submit]').disabled, true);
  assert.equal(select('.passkeys .settings-item-name').textContent, 'Laptop');
  await act(async () => { write.reject(new Error('offline')); });
  assert.equal(select(form + ' [role=alert]').textContent, messages('en').requestError);
  assert.equal(select(input).value, '  Work laptop  ');

  await click(form + ' [type=submit]');
  assert.deepEqual(calls.at(-1), expected);
  assert.equal(select(form), null);
  const names = [...document.querySelectorAll('.passkeys .settings-item-name')].map(item => item.textContent);
  assert.deepEqual(names, ['Work laptop', 'Phone']);
  assertSettingsToast('passkeyRenamed');
  await chooseLanguage('zh-hans');
  await click('[aria-label="移除 Work laptop"]');
  assert.equal(select('[role=alertdialog] p').textContent, '移除通行密钥「Work laptop」？');
});

for (const method of ['PATCH', 'DELETE']) {
  for (const resource of [passkeys, webhooks]) {
    test(`${method} on a missing ${resource} record closes the dialog and reloads only that section`, async t => {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      const isKey = resource === passkeys;
      let missing = false;
      mockApi(t, (path, verb) => {
        if (path === resource) return [200, missing ? [] : [{ id: 7, name: 'Laptop', hostname: 'example.test' }]];
        if (path === resource + '/7' && verb === method) {
          missing = true;
          return [404, { error: { code: 'NOT_FOUND' } }];
        }
        return settingsResponses[path];
      });
      await open('/admin/settings');
      const start = calls.length;
      if (method === 'PATCH') {
        await click(isKey ? '[aria-label="Rename Laptop"]' : '#edit-webhook-7');
        await submit(isKey ? '#rename-passkey-form' : '#webhook-form', { name: 'Work laptop' });
      } else {
        await click(isKey ? '[aria-label="Remove Laptop"]' : '#remove-webhook-7');
        await click(isKey ? '#confirm-remove-passkey' : '#confirm-remove-webhook');
      }
      assert.deepEqual(calls.slice(start).map(call => [call.method, call.path]), [[method, resource + '/7'], ['GET', resource]]);
      assert.equal(select('[role=dialog], [role=alertdialog]'), null);
      assert.equal(select(isKey ? '.passkeys .device' : '#edit-webhook-7'), null);
      assertSettingsToast(isKey ? 'passkeyMissing' : 'webhookMissing', 'en', 'alert');
    });
  }
}

test('a revoked session returns to login and an unavailable passkey leaves password sign-in usable', async t => {
  mockApi(t, path => path.includes('/admin/')
    ? [401, { error: { code: 'UNAUTHENTICATED' } }]
    : [200, { flowId: 'flow', publicKey: { challenge: 'AQ' } }]);
  await open('/admin/settings');
  assert.equal(navigated, '/admin/login');
  await open('/admin/login');
  await click('#passkey-login');
  assert.equal(select('[role=alert]').textContent, messages('en').passkeyError);
  assert.equal(select('#login-form button[type=submit]').disabled, false);
});

test('existing TOTP enrollment reveals its recovery code only when requested', async t => {
  const currentCode = Promise.withResolvers();
  mockApi(t, path => {
    if (path === totp) return [200, { totpEnabled: true }];
    if (path === totp + '/recovery-code') return currentCode.promise;
    return settingsResponses[path];
  });
  await open('/admin/settings');
  assert.equal(select('#recovery-hint').textContent, messages('en').recoveryHint);
  assert.equal(select('#recovery-code').type, 'password');
  assert.equal(select('#recovery-code').value, '');
  assert.equal(select('#recovery-code').readOnly, true);
  assert.equal(select('#recovery-code').nextElementSibling.id, 'toggle-recovery-code');
  assert.ok(!calls.some(call => call.path === totp + '/recovery-code'));
  const field = select('#recovery-code');
  const toggle = select('#toggle-recovery-code');
  assert.equal(toggle.dataset.appearance, 'subtle');
  assert.equal(toggle.getAttribute('aria-controls'), field.id);
  toggle.focus();
  await click('#toggle-recovery-code');
  assert.deepEqual(calls.at(-1), { path: totp + '/recovery-code', method: 'GET', body: undefined });
  assert.equal(select('#recovery-code'), field);
  assert.equal(field.type, 'password');
  assert.equal(toggle.disabled, true);
  assert.equal(toggle.dataset.loading, 'true');
  await act(() => currentCode.resolve([200, { recoveryCode: 'current-code' }]));
  assert.equal(toggle.disabled, false);
  assert.equal(toggle.dataset.loading, 'false');
  assert.equal(select('#recovery-code').value, 'current-code');
  assert.equal(select('#recovery-code').type, 'text');
  assert.equal(select('#toggle-recovery-code').getAttribute('aria-label'), messages('en').hideCode);
  assert.equal(document.activeElement.id, 'toggle-recovery-code');
  const requests = calls.length;
  await click('#toggle-recovery-code');
  assert.equal(select('#recovery-code').type, 'password');
  assert.equal(select('#recovery-hint').textContent, messages('en').recoveryHint);
  assert.equal(select('#toggle-recovery-code').getAttribute('aria-label'), messages('en').viewCode);
  await click('#toggle-recovery-code');
  assert.equal(select('#recovery-code').type, 'text');
  assert.equal(calls.length, requests);
  await click('#begin-disable-totp');
  await click('#disable-totp button[type=button]');
  assert.equal(calls.length, requests);
  assert.equal(select('#disable-totp'), null);
  assert.equal(select('#recovery-code').value, 'current-code');
});

test('passkey configuration errors explain the hostname requirement in each selected language', async t => {
  mockApi(t, () => [503, { error: { code: 'PASSKEY_UNAVAILABLE' } }]);
  await open('/admin/login');
  await click('#passkey-login');
  for (const language of Object.keys(languages)) {
    await chooseLanguage(language);
    const message = select('[role=alert]').textContent;
    assert.match(message, /localhost/);
    assert.equal(message, messages(language).PASSKEY_UNAVAILABLE);
  }
});

const sampleSites = [3, 2, 1].map(id => ({
  id, siteName: 'Site ' + id, siteDescription: 'Notes', siteUrl: 'https://site.example/' + id,
  faviconUrl: 'https://site.example/favicon.ico', isApproved: id === 2,
  status: id === 2 ? 'approved' : 'pending', deletedAt: null,
}));

function pagedSites() {
  return [sampleSites[0], ...Array.from({ length: 19 }, (_, index) => ({
    ...sampleSites[0], id: index + 4, siteName: 'Extra ' + index,
  })), sampleSites[1]];
}

async function search(value) {
  const input = select('#site-query');
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value);
  await act(() => input.dispatchEvent(new window.Event('input', { bubbles: true })));
}

const siteRequests = () => calls.filter(({ path }) => path.startsWith('/api/admin/v1/sites?'));
const tick = (t, ms) => act(async () => { t.mock.timers.tick(ms); });

function assertListLoading(language = 'en') {
  assert.ok(select('.rs-placeholder-grid'));
  assert.equal(select('.moderation [role=status]').textContent, messages(language).loading);
  assert.equal(select('.moderation tbody .site-row'), null);
  assert.equal(select('#sites-empty'), null);
  assert.equal(select('#sites-error'), null);
}

function list(sites, params) {
  const limit = Number(params.get('limit'));
  const start = (Number(params.get('page')) - 1) * limit;
  return [200, { items: sites.slice(start, start + limit), total: sites.length }];
}

function mockModeration(t, handle) {
  mockApi(t, (path, method, body) => {
    if (settingsResponses[path]) return settingsResponses[path];
    return handle(path, method, body);
  });
}

test('the import dialog preserves the source and localizes field, line and column errors', async t => {
  const source = '{% lg %}\nSite | https://example.test | Notes | /favicon.ico\n{% endlg %}';
  let response;
  mockModeration(t, path => path === siteImport ? response : [200, { items: [], total: 0 }]);
  await open('/admin');

  for (const [language, fieldError, columnsError] of [
    ['en', 'Line 2. Site URL. This field is required.', 'Line 3. NexT linkgrid source. Use at most 4 columns.'],
    ['zh-hans', '第 2 行。网站链接。此项为必填项。', '第 3 行。NexT linkgrid 源码。每行最多可填写 4 列。'],
    ['zh-hant', '第 2 行。網站網址。此欄位為必填。', '第 3 行。NexT linkgrid 原始碼。每行最多可填寫 4 欄。'],
  ]) {
    await chooseLanguage(language);
    await click('#open-link-import');
    const dialog = select('[role=dialog]');
    const form = select('#link-import-form');
    const translation = messages(language);
    assert.equal(document.getElementById(dialog.getAttribute('aria-labelledby')).textContent, translation.importLinks);
    assert.equal(select('#open-link-import').nextElementSibling, select('#deploy-now'));
    assert.equal(dialog.querySelector('#link-import-summary'), null);
    assert.equal(dialog.querySelector('#link-import-source-hint'), null);
    assert.equal(form.elements.source.tagName, 'TEXTAREA');
    assert.equal(form.elements.source.required, true);
    assert.equal(form.elements.blogUrl, undefined);
    assert.equal(select('label[for=link-import-source]'), null);
    assert.equal(form.elements.source.getAttribute('aria-label'), translation.importSource);
    assert.equal(form.elements.source.placeholder, '{% linkgrid %}\n...\n{% endlinkgrid %}');
    response = [400, { error: { code: 'REQUIRED', field: 'siteUrl', line: 2, message: 'raw response' } }];
    await submit('#link-import-form', { source });
    assert.deepEqual(calls.at(-1), { path: siteImport, method: 'POST', body: { source } });
    assert.equal(dialog.querySelector('[role=alert]').textContent, fieldError);
    response = [400, { error: { code: 'TOO_MANY_COLUMNS', field: 'source', params: { max: 4 }, line: 3 } }];
    await click('#link-import-form [type=submit]');
    assert.equal(dialog.querySelector('[role=alert]').textContent, columnsError);
    response = [400, { error: { code: 'unknown', field: 'source', line: 3, message: 'raw response' } }];
    await click('#link-import-form [type=submit]');
    assert.equal(dialog.querySelector('[role=alert]').textContent, translation.requestError);
    response = new Response('<p>raw upstream response</p>', { status: 502 });
    await click('#link-import-form [type=submit]');
    assert.equal(dialog.querySelector('[role=alert]').textContent, translation.requestError);
    assert.equal(form.elements.source.value, source);
    assert.equal(form.querySelector('[type=submit]').disabled, false);
    await click('#cancel-link-import');
    assert.equal(select('[role=dialog]'), null);
  }
  assert.equal(siteRequests().length, 1);
  assert.equal(select('#moderation-result'), null);
  assert.equal(select('#deployment-toast'), null);
});

test('importing refreshes the first approved page and offers deployment after success', async t => {
  const pending = Promise.withResolvers();
  const source = '{% linkgrid %}\nSite | https://site.example/2 | Notes | https://site.example/favicon.ico\n{% endlinkgrid %}';
  mockApi(t, (path, method, body) => {
    if (path === siteImport) {
      assert.equal(method, 'POST');
      assert.deepEqual(body, { source });
      return pending.promise;
    }
    if (path === webhooks) return [200, [{ id: 1, name: 'Blog', hostname: 'blog.example' }]];
    const params = new URL(path, 'https://owner.test').searchParams;
    return list(params.get('status') === 'approved' ? [sampleSites[1]] : [], params);
  });
  await open('/admin');
  await click('#status-deleted');
  await click('#open-link-import');
  await submit('#link-import-form', { source });

  assert.equal(select('#link-import-source').disabled, true);
  assert.equal(select('#link-import-form button:not([type=submit])').disabled, true);
  assert.equal(select('#moderation-result'), null);
  assert.equal(select('#deployment-toast'), null);
  assert.equal(siteRequests().length, 2);

  await act(async () => pending.resolve([201, { changedCount: 1, approvedListChanged: true, skipped: [] }]));
  assert.equal(select('[role=dialog]'), null);
  assert.equal(select('#moderation-result').textContent, en.importResult_one);
  assert.equal(siteRequests().at(-1).path, '/api/admin/v1/sites?status=approved&page=1&limit=10');
  assert.match(select('.moderation table').textContent, /Site 2/);
  assert.ok(select('#deployment-toast').textContent.includes(en.confirmDeploy));
  assert.equal(calls.some(({ path }) => path === webhooks + '/deploy'), false);

  await click('#open-link-import');
  assert.equal(select('#link-import-source').value, '');
});

test('skipped imports show a localized two-column result and only mixed imports refresh and offer deployment', async t => {
  const skipped = [
    { siteName: '<b>Duplicate name</b>', siteUrl: 'javascript:alert(1)', siteDescription: 'Hidden description' },
    { siteName: 'Same address', siteUrl: 'javascript:alert(1)', faviconUrl: 'Hidden favicon' },
  ];
  const source = '{% lg %}\nDuplicate name | javascript:alert(1)\n{% endlg %}';
  let changedCount = 0;
  mockApi(t, (path, method, body) => {
    if (path === siteImport) {
      assert.equal(method, 'POST');
      assert.deepEqual(body, { source });
      return [changedCount ? 201 : 200, { changedCount, approvedListChanged: changedCount > 0, skipped }];
    }
    if (path === webhooks) return [200, [{ id: 1, name: 'Blog', hostname: 'blog.example' }]];
    const params = new URL(path, 'https://owner.test').searchParams;
    return list(params.get('status') === 'approved' ? [sampleSites[1]] : [], params);
  });
  await open('/admin');
  await click('#status-deleted');
  const requestsBeforeImport = calls.length;
  await click('#open-link-import');
  await submit('#link-import-form', { source });
  assert.equal(select('#link-import-form'), null);
  assert.equal(calls.length, requestsBeforeImport + 1);
  const result = select('[role=dialog]');
  const table = result.querySelector('table');
  assert.deepEqual([...table.querySelectorAll('tbody tr')].map(row => [...row.cells].map(cell => cell.textContent)),
    skipped.map(site => [site.siteName, site.siteUrl]));
  assert.equal(table.querySelector('a, b, img'), null);
  assert.equal(select('#moderation-result'), null);
  assert.equal(select('#deployment-toast'), null);
  for (const [language, summary] of [
    ['en', 'Imported 0 links. Skipped 2 duplicate links.'],
    ['zh-hans', '已导入 0 条友情链接。 已跳过 2 条重复链接。'],
    ['zh-hant', '已匯入 0 筆友情連結。 已略過 2 筆重複連結。'],
  ]) {
    await chooseLanguage(language);
    const locale = messages(language);
    assert.equal(select('#link-import-result-title').textContent, locale.importResultsTitle);
    assert.equal(select('#link-import-summary').textContent, summary);
    assert.deepEqual([...table.querySelectorAll('th')].map(header => header.textContent),
      [locale.validationSiteName, 'URL']);
    assert.equal(select('#close-link-import-result').textContent, locale.close);
  }
  await click('#close-link-import-result');
  assert.equal(select('[role=dialog]'), null);
  assert.equal(calls.length, requestsBeforeImport + 1);
  assert.equal(select('#deployment-toast'), null);

  changedCount = 1;
  await chooseLanguage('en');
  await click('#open-link-import');
  await submit('#link-import-form', { source });
  assert.equal(select('#link-import-summary').textContent, 'Imported 1 link. Skipped 2 duplicate links.');
  assert.equal(siteRequests().at(-1).path, '/api/admin/v1/sites?status=approved&page=1&limit=10');
  assert.match(select('.moderation table').textContent, /Site 2/);
  assert.equal(select('#moderation-result'), null);
  assert.equal(select('#deployment-toast'), null);
  await click('#close-link-import-result');
  assert.equal(select('[role=dialog]'), null);
  assert.ok(select('#confirm-deploy'));
  assert.equal(calls.some(({ path }) => path === webhooks + '/deploy'), false);
});

test('moderation selection follows the visible page and clears on pagination, filters and search', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  mockModeration(t, path => {
    const params = new URL(path, 'https://owner.test').searchParams;
    const status = params.get('status');
    const sites = pagedSites().filter(site => status === 'all' || site.status === status);
    return list(params.has('q') ? [] : sites, params);
  });
  await open('/admin');
  await click('#select-site-3');
  assert.equal(select('#select-page').indeterminate, true);
  assert.equal(select('#site-limit').textContent.trim(), '10');
  await change('site-limit', '20');
  assert.equal(select('#site-limit').textContent.trim(), '20');
  assert.equal(select('#bulk-delete').disabled, true);
  await click('#select-page');
  assert.equal(select('#select-site-3').checked, true);
  assert.equal(select('#select-site-2'), null);
  await click('#next-page');
  assert.equal(select('#select-site-2').checked, false);
  await click('#select-site-2');
  await click('#previous-page');
  assert.equal(select('#select-page').checked, false);
  await click('#select-page');
  await click('#status-approved');
  assert.equal(select('#select-page').checked, false);
  await click('#select-page');
  await search('  %_  ');
  assertListLoading();
  await tick(t, 500);
  assert.equal(new URL(calls.at(-1).path, 'https://owner.test').searchParams.get('q'), '%_');
  assert.equal(select('#sites-empty').textContent, messages('en').noSites);
  assert.equal(select('#bulk-approve').disabled, true);
  await search('');
  await tick(t, 500);
  assert.equal(select('#select-site-2').checked, false);
});

test('search waits for the last edit and uses the latest status and first page', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  mockModeration(t, path => list(pagedSites(), new URL(path, 'https://owner.test').searchParams));
  await open('/admin');
  await change('site-limit', '20');
  await click('#next-page');
  await click('#select-page');
  const before = siteRequests().length;
  await search(' S');
  assertListLoading();
  assert.equal(select('#site-query').disabled, false);
  assert.equal(select('#status-pending').disabled, false);
  await tick(t, 400);
  await search(' Site ');
  await tick(t, 400);
  await click('#status-approved');
  await tick(t, 99);
  assertListLoading();
  assert.equal(siteRequests().length, before);
  await tick(t, 1);
  assert.equal(siteRequests().length, before + 1);
  assert.deepEqual(Object.fromEntries(new URL(siteRequests().at(-1).path, 'https://owner.test').searchParams), {
    status: 'approved', q: 'Site', page: '1', limit: '20',
  });
  assert.equal(select('#select-page').checked, false);
  assert.equal(select('.rs-placeholder-grid'), null);
  await search('');
  assertListLoading();
  await tick(t, 499);
  assert.equal(siteRequests().length, before + 1);
  await tick(t, 1);
  assert.equal(siteRequests().length, before + 2);
  assert.equal(new URL(siteRequests().at(-1).path, 'https://owner.test').searchParams.has('q'), false);
});

test('search waits for input method confirmation and cancels its timer on navigation', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  mockModeration(t, path => list(pagedSites(), new URL(path, 'https://owner.test').searchParams));
  await open('/admin');
  await search('w');
  await tick(t, 400);
  const compose = (type, data) => act(() => select('#site-query').dispatchEvent(
    new window.CompositionEvent(type, { bubbles: true, data }),
  ));
  await compose('compositionstart', '');
  await search('wang');
  await tick(t, 1000);
  assertListLoading();
  assert.equal(siteRequests().length, 1);
  await search('网站');
  await compose('compositionend', '网站');
  await tick(t, 499);
  assert.equal(siteRequests().length, 1);
  await tick(t, 1);
  assert.equal(siteRequests().length, 2);
  assert.equal(new URL(siteRequests().at(-1).path, 'https://owner.test').searchParams.get('q'), '网站');

  await search('离开');
  await click('a[href="/admin/settings"]');
  await tick(t, 500);
  assert.equal(select('#site-query'), null);
  assert.equal(siteRequests().length, 2);
});

test('single and bulk moderation use the documented payloads, preserve failed selections and report actual changes', async t => {
  const mutations = [];
  let missing = false;
  mockModeration(t, (path, method, body) => {
    if (method === 'GET') {
      const params = new URL(path, 'https://owner.test').searchParams;
      const items = params.get('status') === 'deleted'
        ? sampleSites.map(site => ({ ...site, status: 'deleted', deletedAt: '2026-01-01T01:00:00Z' }))
        : sampleSites;
      return list(items, params);
    }
    mutations.push({ path, method, body });
    return missing ? [404, { error: { code: 'NOT_FOUND' } }]
      : [200, { changedCount: path.includes('?ids=') ? 2 : 0, approvedListChanged: false }];
  });
  await open('/admin');
  assert.equal(select('#approve-site-2'), null);
  await click('#select-site-2');
  assert.equal(select('#bulk-approve').disabled, true);
  assert.equal(select('#bulk-delete').disabled, false);
  await click('#approve-site-1');
  assert.equal(select('#moderation-result').textContent, en.approveResult_zero);
  await click('#select-page');
  await click('#bulk-approve');
  assert.equal(select('#select-page').checked, false);
  await click('#delete-site-1');
  await click('#cancel-site-action');
  assert.equal(mutations.length, 2);
  await click('#delete-site-1');
  await click('#confirm-site-action');
  assert.equal(select('#moderation-result').textContent, en.deleteResult_zero);
  await click('#select-site-1');
  await click('#select-site-3');
  await click('#bulk-delete');
  await click('#confirm-site-action');
  assert.equal(select('#moderation-result').textContent, 'Deleted 2 links.');
  await click('#status-deleted');
  assert.match(select('#site-2').textContent, /Approved/);
  assert.match(select('#site-1').textContent, /Pending review/);
  assert.equal(select('#site-2 time').dateTime, '2026-01-01T01:00:00Z');
  assert.equal(select('#delete-site-2'), null);
  await click('#restore-site-1');
  assert.equal(select('#moderation-result').textContent, en.restoreResult_zero);
  await click('#select-page');
  missing = true;
  await click('#bulk-restore');
  assert.equal(select('#select-page').checked, true);
  assert.ok(select('#moderation-result').textContent.includes(messages('en').siteNotFound));
  await click('#refresh-sites');
  assert.equal(select('#select-page').checked, false);
  assert.deepEqual(mutations, [
    { path: '/api/admin/v1/site/approve/1', method: 'PATCH', body: undefined },
    { path: '/api/admin/v1/site/approve', method: 'POST', body: { ids: [3, 1] } },
    { path: '/api/admin/v1/site/1', method: 'DELETE', body: undefined },
    { path: '/api/admin/v1/site?ids=1&ids=3', method: 'DELETE', body: undefined },
    { path: '/api/admin/v1/site/restore/1', method: 'PATCH', body: undefined },
    { path: '/api/admin/v1/site/restore', method: 'PATCH', body: { ids: [3, 2, 1] } },
  ]);
});

test('failed lists offer a localized retry and removing the last row on a page returns to the last available page', async t => {
  let sites = pagedSites();
  let failed = true;
  mockModeration(t, (path, method) => {
    if (failed) {
      failed = false;
      return [500, { error: { code: 'INTERNAL_ERROR' } }];
    }
    if (method === 'DELETE') { sites = sites.slice(0, 20); return [200, { changedCount: 1, approvedListChanged: true }]; }
    return list(sites, new URL(path, 'https://owner.test').searchParams);
  });
  await open('/admin');
  await chooseLanguage('zh-hant');
  assert.equal(select('#sites-error p').textContent, messages('zh-hant').listFailed);
  assert.equal(select('#sites-empty'), null);
  await click('#sites-error button');
  await change('site-limit', '20');
  await click('#next-page');
  await click('#delete-site-2');
  await click('#confirm-site-action');
  assert.ok(select('#select-site-3'));
  assert.equal(select('#previous-page').disabled, true);
  assert.match(select('#moderation-result').textContent, /1/);
});

test('slow search results cannot replace newer matches or their selection', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const slow = Promise.withResolvers();
  const superseded = Promise.withResolvers();
  mockModeration(t, path => {
    const params = new URL(path, 'https://owner.test').searchParams;
    if (params.get('q') === 'Site') return slow.promise;
    if (params.get('q') === 'Site 1') return superseded.promise;
    return list(params.has('q') ? sampleSites.filter(site => site.siteName === params.get('q')) : sampleSites, params);
  });
  await open('/admin');
  await search('Site');
  await tick(t, 500);
  await search('Site 3');
  assertListLoading();
  await tick(t, 500);
  await click('#select-page');
  await act(async () => slow.resolve([200, { items: sampleSites, total: 21 }]));
  assert.equal(select('#select-site-3').checked, true);
  assert.equal(select('#select-site-1'), null);
  await search('Site 1');
  await tick(t, 500);
  await search('Site 2');
  await act(async () => superseded.resolve([500, { error: { code: 'INTERNAL_ERROR' } }]));
  assertListLoading();
  await tick(t, 500);
  assert.ok(select('#site-2'));
});

test('list uses the same placeholder for initial load, retry and pagination', async t => {
  const initial = Promise.withResolvers();
  const retry = Promise.withResolvers();
  const nextPage = Promise.withResolvers();
  mockModeration(t, path => {
    const params = new URL(path, 'https://owner.test').searchParams;
    if (params.get('page') === '2') return nextPage.promise;
    if (params.get('limit') === '20') return list(pagedSites(), params);
    return siteRequests().length === 1 ? initial.promise : retry.promise;
  });
  await open('/admin');
  assertListLoading();
  await act(async () => initial.resolve([500, { error: { code: 'INTERNAL_ERROR' } }]));
  assert.ok(select('#sites-error'));
  assert.equal(select('.rs-placeholder-grid'), null);
  for (const [language, all, deleted] of [
    ['en', 'All', 'Deleted'], ['zh-hans', '全部', '已删除'], ['zh-hant', '全部', '已刪除'],
  ]) {
    await chooseLanguage(language);
    assert.equal(select('#status-all').textContent, all);
    assert.equal(select('#status-deleted').textContent, deleted);
  }
  await click('#sites-error button');
  assertListLoading('zh-hant');
  await act(async () => retry.resolve([200, { items: [], total: 0 }]));
  assert.ok(select('#sites-empty'));
  assert.equal(select('.rs-placeholder-grid'), null);
  await change('site-limit', '20');
  await click('#next-page');
  assertListLoading('zh-hant');
  await act(async () => nextPage.resolve([200, { items: [sampleSites[1]], total: 21 }]));
  assert.ok(select('#site-2'));
  assert.equal(select('.rs-placeholder-grid'), null);
});


test('details respect approval, filtered counts and permanent deletion require explicit confirmation', async t => {
  const mutations = [];
  mockModeration(t, (path, method, body) => {
    if (method === 'POST') {
      mutations.push({ path, body });
      return [200, { changedCount: body.ids.length, approvedListChanged: false }];
    }
    const deleted = path.includes('status=deleted');
    const items = sampleSites.map(site => ({ ...site, createdAt: '2026-12-15T11:00:00Z',
      deletedAt: deleted ? '2026-12-16T11:00:00Z' : null }));
    return [200, { items, total: 3, counts: { all: 3, approved: 1, pending: 2, deleted: 3 } }];
  });
  await open('/admin');
  assert.equal(select('#status-approved small').textContent, '1');
  assert.equal(select('#site-1 time').dateTime, '2026-12-15T11:00:00Z');
  await click('#site-2 .site-summary');
  assert.match(select('[role=dialog]').textContent, /Notes/);
  assert.equal(select('[role=dialog] .rs-modal-footer'), null);
  await click('[role=dialog] .rs-btn-close');
  await click('#status-deleted');
  await click('#purge-site-1');
  await click('#cancel-site-action');
  assert.equal(mutations.length, 0);
  await click('#select-page');
  await click('#bulk-purge');
  await click('#confirm-site-action');
  assert.deepEqual(mutations, [{ path: '/api/admin/v1/site/purge', body: { ids: [3, 2, 1] } }]);
  assert.match(select('#moderation-result').textContent, /Permanently deleted 3 links/);
  assert.equal(select('#deployment-toast'), null);
});

function mockDeployment(t, options = {}) {
  let nextId = 3;
  const state = { targets: [], dispatches: [], changed: true, ...options };
  mockApi(t, async (path, method, body) => {
    if (path === webhooks + '/deploy') {
      assert.equal(method, 'POST');
      assert.deepEqual(body, {});
      state.dispatches.push(state.targets.map(item => item.id));
      return state.deliver ? state.deliver() : [200, { results: state.targets.map(target => ({ ...target, ok: true, httpStatus: 202 })) }];
    }
    if (path === webhooks || path.startsWith(webhooks + '/')) {
      if (method === 'GET') return state.readTargets ? state.readTargets() : [200, state.targets];
      const id = Number(path.split('/').at(-1));
      if (method === 'DELETE') {
        if (state.removeTarget) return state.removeTarget();
        state.targets = state.targets.filter(target => target.id !== id);
        return [204];
      }
      const current = state.targets.find(item => item.id === id);
      const target = { id: current?.id || nextId++, name: body.name, hostname: body.url ? new URL(body.url).hostname : current.hostname };
      state.targets = current ? state.targets.map(item => item.id === id ? target : item) : [...state.targets, target];
      return state.writeTarget ? state.writeTarget(target) : [current ? 200 : 201, target];
    }
    if (path.startsWith('/api/admin/v1/sites?')) return [200, { items: sampleSites, total: 3 }];
    if (path.startsWith('/api/admin/v1/site/')) return [200, { changedCount: Number(state.changed), approvedListChanged: state.changed }];
    if (path === '/api/v1/logout') return [204];
    return settingsResponses[path];
  });
  return state;
}

test('failed target loading can be retried independently of the other settings', async t => {
  const state = mockDeployment(t, { readTargets: () => { throw new Error('offline'); } });
  await open('/admin/settings');
  assert.equal(select('#add-webhook').disabled, true);
  assert.ok(select('#webhook-settings [role=alert]'));
  assert.equal(select('#add-passkey').disabled, false);
  state.readTargets = null;
  await click('#webhook-settings button:not(#add-webhook)');
  assert.equal(select('#add-webhook').disabled, false);
  assert.equal(select('#webhook-settings [role=alert]'), null);
});

test('webhook settings preserve URL secrets on rename and disable deployment when the last target is removed', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const state = mockDeployment(t);
  await open('/admin/settings');
  assert.ok(select('#webhook-warning'));
  await click('#add-webhook');
  await submit('#webhook-form', { name: 'Pages', url: 'https://example.test/path?token=private' });
  const savedToasts = '#settings-toasts .rs-toast-container-bottom-end .rs-message[role=status]';
  const savedMessage = messages('en').webhookSaved;
  assert.equal(select(savedToasts).textContent, savedMessage);
  assert.equal(select('#webhook-settings [role=status]'), null);
  assert.equal(select('#webhook-form'), null);
  assert.equal(select('#webhook-warning'), null);
  assert.match(select('.webhook-list').textContent, /example.test/);
  assert.doesNotMatch(select('.webhook-list').textContent, /private/);
  assert.equal(select('#edit-webhook-3').dataset.appearance, 'ghost');
  assert.equal(select('#edit-webhook-3').dataset.color, undefined);
  assert.equal(select('#remove-webhook-3').dataset.appearance, 'ghost');
  assert.equal(select('#remove-webhook-3').dataset.color, 'red');
  await click('#edit-webhook-3');
  assert.equal(select('#webhook-url').value, '');
  await submit('#webhook-form', { name: 'Updated' });
  assert.deepEqual([...document.querySelectorAll(savedToasts)].map(toast => toast.textContent), [savedMessage, savedMessage]);
  const patch = calls.find(call => call.path.endsWith('/webhooks/3') && call.method === 'PATCH');
  assert.deepEqual(patch.body, { name: 'Updated' });
  await click('#edit-webhook-3');
  await submit('#webhook-form', { name: 'Mirror', url: 'https://mirror.test/secret' });
  assert.match(select('.webhook-list').textContent, /mirror.test/);
  const pendingRemove = Promise.withResolvers();
  state.removeTarget = () => pendingRemove.promise;
  await click('#remove-webhook-3');
  const dialog = select('[role=alertdialog]');
  assert.equal(document.getElementById(dialog.getAttribute('aria-labelledby')).textContent, messages('en').removeWebhook);
  assert.match(document.getElementById(dialog.getAttribute('aria-describedby')).textContent, /Mirror.*mirror\.test/);
  assert.ok(!calls.some(call => call.method === 'DELETE'));
  await click('#cancel-remove-webhook');
  assert.equal(select('[role=alertdialog]'), null);
  assert.ok(!calls.some(call => call.method === 'DELETE'));
  await click('#remove-webhook-3');
  await click('#confirm-remove-webhook');
  assert.deepEqual(calls.at(-1), { path: webhooks + '/3', method: 'DELETE', body: undefined });
  assert.equal(select('#confirm-remove-webhook').dataset.loading, 'true');
  assert.equal(select('#cancel-remove-webhook').disabled, true);
  await act(async () => { pendingRemove.reject(new Error('offline')); });
  assert.equal(select('[role=alertdialog] [role=alert]').textContent, messages('en').requestError);
  assert.ok([...document.querySelectorAll(savedToasts)].every(toast => toast.textContent === savedMessage));
  assert.equal(state.targets.length, 1);
  state.removeTarget = null;
  await click('#confirm-remove-webhook');
  assert.equal(select('[role=alertdialog]'), null);
  assert.equal([...document.querySelectorAll(savedToasts)].at(-1).textContent, messages('en').webhookRemoved);
  assert.deepEqual([...document.querySelectorAll('#webhook-settings [role=status]')].map(message => message.id), ['webhook-warning']);
  assert.ok(select('#webhook-warning'));
  assert.deepEqual(state.dispatches, []);
});

const deployTargets = [
  { id: 1, name: 'Pages', hostname: 'pages.test' },
  { id: 2, name: 'Mirror', hostname: 'mirror.test' },
];

test('deployment toast uses localized results and keeps the details needed to retry', async t => {
  const targets = [...deployTargets, { id: 3, name: 'Backup', hostname: 'backup.test' }];
  const state = mockDeployment(t, { targets, deliver: () => [200, { results: [
    { id: 1, name: 'Pages', ok: false, httpStatus: 502, code: 'HTTP_ERROR' },
    { id: 2, name: 'Mirror', ok: false, httpStatus: null, code: 'TIMEOUT' },
    { id: 3, name: 'Backup', ok: false, httpStatus: null, code: 'NETWORK_ERROR' },
  ] }] });
  await open('/admin');
  await click('#deploy-now');
  await click('#confirm-manual-deploy');
  for (const [language, http, timeout, connection] of [
    ['en', 'The service did not accept the trigger (502).', /Timed out.*could not confirm/, /Connection failed/],
    ['zh-hans', '对方服务未接受这次触发（502）。', /超时.*无法确认/, /连接失败/],
    ['zh-hant', '對方服務未接受這次觸發（502）。', /逾時.*無法確認/, /連線失敗/],
  ]) {
    await chooseLanguage(language);
    const [first, second, third] = document.querySelectorAll('#deployment-toast li');
    assert.equal(first.textContent, 'Pages (#1) · ' + http);
    assert.match(second.textContent, timeout);
    assert.match(third.textContent, connection);
    assert.equal(select('#retry-deploy').disabled, false);
  }
  state.deliver = null;
  await click('#retry-deploy');
  assert.equal(select('#deployment-toast h2').textContent, messages('zh-hant').deliveryCount.replace('{{sent}}', '3').replace('{{failed}}', '0'));
  assert.deepEqual(state.dispatches, [[1, 2, 3], [1, 2, 3]]);
});

test('committed publication changes offer deployment, dismissal sends nothing, and retry survives editing targets', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const state = mockDeployment(t, { targets: [] });
  await open('/admin');
  await click('#approve-site-1');
  assert.equal(select('#deployment-toast'), null);
  state.targets = deployTargets;
  state.changed = false;
  await click('#approve-site-1');
  assert.equal(select('#deployment-toast'), null);
  state.changed = true;
  await click('#approve-site-1');
  await click('#dismiss-deploy');
  assert.equal(state.dispatches.length, 0);
  await click('#approve-site-1');
  state.deliver = () => [200, { results: [
    { id: 1, name: 'Pages', ok: true, httpStatus: 200 },
    { id: 2, name: 'Mirror', ok: false, httpStatus: 502, code: 'HTTP_ERROR' },
  ] }];
  await click('#confirm-deploy');
  assert.match(select('#deployment-toast li').textContent, /Mirror.*#2.*502/);
  await click('a[href="/admin/settings"]');
  assert.ok(select('#retry-deploy'));
  await click('#remove-webhook-2');
  await click('#confirm-remove-webhook');
  await click('#add-webhook');
  await submit('#webhook-form', { name: 'New destination', url: 'https://publish.test/' });
  assert.deepEqual([...document.querySelectorAll('#settings-toasts .rs-toast-container-bottom-end .rs-message[role=status]')]
    .map(toast => toast.textContent), [messages('en').webhookRemoved, messages('en').webhookSaved]);
  assert.ok(select('#retry-deploy'));
  state.deliver = null;
  await click('#retry-deploy');
  assert.deepEqual(state.dispatches, [[1, 2], [1, 3]]);
  assert.equal(select('#deployment-toast h2').textContent, 'Requests sent successfully: 2. Failed: 0.');
  await click('#logout');
  assert.equal(select('#deployment-toast'), null);
});

test('the result toast expires independently of the deployment confirmation', async t => {
  mockDeployment(t, { targets: [{ id: 1, name: 'Build' }] });
  await open('/admin');
  let expire;
  const original = window.setTimeout.bind(window);
  t.mock.method(window, 'setTimeout', (fn, ms, ...args) => {
    if (ms !== 5000) return original(fn, ms, ...args);
    expire = fn;
    return 0;
  });
  await click('#approve-site-1');
  assert.equal(select('.toast-stack #moderation-result').textContent, 'Approved 1 link.');
  assert.ok(select('.toast-stack #confirm-deploy'));
  await act(() => expire());
  assert.equal(select('#moderation-result'), null);
  assert.ok(select('#confirm-deploy'));
});

test('a moderation change during an older delivery preserves its confirmation and the earlier outcome', async t => {
  const delivery = Promise.withResolvers();
  const state = mockDeployment(t, { targets: deployTargets, deliver: () => delivery.promise });
  await open('/admin');
  await click('#deploy-now');
  await click('#confirm-manual-deploy');
  await click('#approve-site-1');
  await act(async () => delivery.resolve([200, { results: [{ id: 1, name: 'Pages', ok: false, code: 'TIMEOUT', httpStatus: null }] }]));
  assert.ok(select('#retry-deploy'));
  assert.match(select('#deployment-toast').textContent, /Timed out/);
  state.deliver = null;
  await click('#retry-deploy');
  assert.ok(select('#confirm-deploy'));
  assert.equal(select('#deployment-toast [role=status]').textContent, 'Requests sent successfully: 2. Failed: 0.');
  await click('#confirm-deploy');
  assert.equal(state.dispatches.length, 3);
  assert.equal(select('#confirm-deploy'), null);
});

test('manual deployment guides owners to Settings when no targets exist', async t => {
  const state = mockDeployment(t);
  await open('/admin');
  await click('#deploy-now');
  assert.deepEqual(state.dispatches, []);
  assert.match(select('[role=dialog]').textContent, /Webhook/i);
  await click('[role=dialog] a[href="/admin/settings"]');
  assert.ok(select('#add-webhook'));
});

test('returning to a cached settings page rechecks the session', async t => {
  mockApi(t, path => path === session ? [401, { error: { code: 'UNAUTHENTICATED' } }] : settingsResponses[path]);
  await open('/admin/settings');
  assert.equal(navigated, null);
  await act(async () => window.dispatchEvent(new window.PageTransitionEvent('pageshow', { persisted: true })));
  assert.equal(navigated, '/admin/login');
});

test('manual deployment recovers from a target read failure and waits for confirmation', async t => {
  const state = mockDeployment(t, { targets: deployTargets, readTargets: () => { throw new Error('offline'); } });
  await open('/admin');
  await click('#deploy-now');
  assert.equal(select('[role=dialog] .rs-modal-body').textContent, messages('en').webhookLoadFailed);
  state.readTargets = null;
  await click('[role=dialog] .rs-modal-footer button:last-child');
  assert.ok(select('#confirm-manual-deploy'));
  assert.deepEqual(state.dispatches, []);
  await click('#confirm-manual-deploy');
  assert.deepEqual(state.dispatches, [[1, 2]]);
});

async function notificationInput(name, value) {
  const input = select('#notification-' + name);
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value);
  await act(() => input.dispatchEvent(new window.Event('input', { bubbles: true })));
}

const notificationToggle = '#notification-settings [role=switch]';
const notificationSave = '#save-notifications';
const notificationTest = '#test-notifications';

test('notification settings sit between deployment and security and discard drafts on every switch', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const url = 'http://bark:8080/key';
  let saved = { enabled: true, channel: 'bark', params: { url }, locale: 'en' };
  const writes = [];
  mockApi(t, (path, method, body) => {
    if (path === notifications && method === 'PATCH') {
      writes.push(body);
      saved = { ...saved, ...body };
      return [204];
    }
    if (path === notifications) return [200, saved];
    return settingsResponses[path];
  });
  await open('/admin/settings');
  for (const lng of ['zh-hans', 'zh-hant', 'en']) {
    await chooseLanguage(lng);
    const labels = messages(lng);
    assert.deepEqual([...document.querySelectorAll('main h2')].slice(-3).map(h => h.textContent),
      [labels.blogDeployment, labels.notificationSettings, labels.security]);
    assert.equal(select('#notification-url-hint').textContent, labels.notificationHttp);
    assert.equal(document.getElementById(select(notificationToggle).getAttribute('aria-labelledby')).textContent, labels.notifyOnRequest);
  }
  assert.equal(select('#notification-url').value, url);
  assert.equal(select('#notification-url').type, 'text');
  assert.equal(select(notificationSave).disabled, true);
  await notificationInput('url', ' ' + url + ' ');
  assert.equal(select(notificationSave).disabled, true);
  await notificationInput('url', 'invalid');
  assert.equal(select(notificationTest).disabled, true);
  assert.equal(select(notificationSave).disabled, true);
  await change('notification-channel', 'telegram_bot');
  assert.equal(select('#notification-url'), null);
  await notificationInput('botToken', '123:unsaved');
  await notificationInput('chatId', '-123');
  await change('notification-channel', 'telegram_bot');
  assert.equal(select('#notification-botToken').value, '123:unsaved');
  assert.equal(select(notificationTest).disabled, false);
  await change('notification-channel', 'bark');
  assert.equal(select('#notification-url').value, url);
  await change('notification-channel', 'telegram_bot');
  assert.equal(select('#notification-botToken').value, '');
  assert.equal(select('#notification-chatId').value, '');
  await click(notificationToggle);
  assert.equal(select(notificationTest), null);
  assert.equal(select('#notification-channel'), null);
  await click(notificationToggle);
  assert.equal(select('#notification-url').value, url);
  assert.equal(writes.length, 0);
  await click(notificationToggle);
  await click(notificationSave);
  assert.deepEqual(writes, [{ enabled: false }]);
  assert.equal(select(notificationSave), null);
  assertSettingsToast('notificationsSaved');
  await click(notificationToggle);
  assert.equal(select('#notification-url').value, url);
  await chooseLanguage('zh-hans');
  await click(notificationSave);
  assert.deepEqual(writes.at(-1), { enabled: true, channel: 'bark', params: { url }, locale: 'zh-hans' });
  assert.equal(select(notificationSave).disabled, true);
});

test('test notifications use the unsaved form, show provider errors and never gate saving', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pending = Promise.withResolvers();
  const attempts = [];
  let saved = { enabled: false, channel: null, locale: null, params: {} };
  mockApi(t, (path, method, body) => {
    if (path === notifications + '/test') {
      attempts.push(body);
      return attempts.length === 1 ? pending.promise : reject('DINGTALK_KEYWORD');
    }
    if (path === notifications && method === 'PATCH') {
      saved = body;
      return [204];
    }
    if (path === notifications) return [200, saved];
    return settingsResponses[path];
  });
  await open('/admin/settings');
  assert.equal(select(notificationTest), null);
  await click(notificationToggle);
  assert.equal(select(notificationTest).disabled, true);
  await change('notification-channel', 'dingtalk_bot');
  const webhookUrl = 'https://robot.test/service?access_token=example';
  await notificationInput('webhookUrl', webhookUrl);
  assert.equal(select(notificationTest).disabled, false);
  await notificationInput('secret', 'SECexample');
  await click(notificationTest);
  assert.equal(select(notificationTest).disabled, true);
  assert.equal(select(notificationSave).disabled, true);
  const draft = { channel: 'dingtalk_bot', locale: 'en', params: { webhookUrl, secret: 'SECexample' } };
  assert.deepEqual(attempts, [draft]);
  await act(() => pending.resolve([204]));
  assert.equal(saved.enabled, false);
  assertSettingsToast('notificationTestDraft');
  await click(notificationTest);
  assert.equal(select('#notification-settings [role=alert]').textContent, en.DINGTALK_KEYWORD);
  assert.equal(select(notificationSave).disabled, false);
  await click(notificationSave);
  assert.deepEqual(saved, { ...draft, enabled: true });
  assert.equal(select('#notification-secret').value, 'SECexample');
  assert.equal(select('#notification-settings [role=alert]'), null);
});

test('notification warnings use a credential-free summary and recover independently in settings', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let saved = { enabled: true, channel: 'bark', params: { url: 'https://push.test/key' }, locale: 'en', lastErrorCode: 'BARK_DEVICE' };
  let offline = true;
  mockApi(t, path => {
    if (path.startsWith('/api/admin/v1/sites?')) return [200, { items: [], total: 0 }];
    if (path === notifications + '/status') return [200, { enabled: true, lastErrorCode: saved.lastErrorCode }];
    if (path === notifications + '/test') {
      saved = { ...saved, lastErrorCode: null };
      return [204];
    }
    if (path === notifications) {
      if (offline) throw new Error('offline');
      return [200, saved];
    }
    return settingsResponses[path];
  });
  await open('/admin');
  assert.match(select('.notification-warning').textContent, /device key/);
  assert.ok(!calls.some(call => call.path === notifications));
  await click('.notification-warning a');
  assert.ok(select('#notification-settings [role=alert]'));
  assert.ok(select('#setup-totp'));
  offline = false;
  await click('#notification-settings button');
  assert.match(select('#notification-settings [role=alert]').textContent, /device key/);
  await click(notificationTest);
  assertSettingsToast('notificationTestSent');
  assert.equal(select('.notification-warning'), null);
  assert.equal(select('#notification-settings [role=alert]'), null);
  saved = { ...saved, params: {}, issue: 'NOTIFICATION_INVALID' };
  await act(async () => window.dispatchEvent(new window.PageTransitionEvent('pageshow', { persisted: true })));
  assert.equal(select('#notification-settings [role=alert]').textContent, en.NOTIFICATION_INVALID);
  assert.equal(select(notificationTest).disabled, true);
  await notificationInput('url', 'https://fixed.test/new');
  assert.equal(select(notificationSave).disabled, false);
});

test('a superseded notification test cannot discard edits after returning to settings', async t => {
  const pending = Promise.withResolvers();
  mockApi(t, path => {
    if (path === notifications) return [200, {
      enabled: true, channel: 'bark', params: { url: 'https://bark.test/key' }, locale: 'en', lastErrorCode: 'BARK_DEVICE',
    }];
    if (path === notifications + '/test') return pending.promise;
    if (path.startsWith('/api/admin/v1/sites?')) return [200, { items: [], total: 0 }];
    return settingsResponses[path];
  });
  await open('/admin/settings');
  await click(notificationTest);
  await click('nav a[href="/admin"]');
  await click('nav a[href="/admin/settings"]');
  const edit = 'https://bark.test/replacement';
  await notificationInput('url', edit);
  await act(() => pending.resolve([204]));
  assert.equal(select('#notification-url').value, edit);
  assert.equal(select('#settings-toasts [role=status]'), null);
});
