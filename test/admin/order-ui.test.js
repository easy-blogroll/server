'use strict';

import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { after, afterEach, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { transformWithOxc } from 'vite';

const { window } = new JSDOM('<div id="test"></div>', { url: 'https://owner.test/admin', pretendToBeVisual: true });
const { document } = window;
const select = selector => document.querySelector(selector);
const click = selector => act(async () => { select(selector).click(); });
const press = (id, key) => act(async () => {
  select('#move-site-' + id + ' button').dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true }));
});
const order = () => [...document.querySelectorAll('tbody tr')].map(row => Number(row.id.slice(5)));
let root;
let Portal;
let createRoot;
let hooks;

before(async () => {
  const directory = new URL('../../admin/src/', import.meta.url);
  const sources = new Map();
  for (const name of await readdir(directory, { recursive: true })) {
    if (!name.endsWith('.jsx')) continue;
    const url = new URL(name, directory);
    const { code } = await transformWithOxc(await readFile(url, 'utf8'), fileURLToPath(url));
    sources.set(url.href, code);
  }
  hooks = registerHooks({ load(url, context, next) {
    return sources.has(url) ? { format: 'module', source: sources.get(url), shortCircuit: true } : next(url, context);
  } });
  Object.assign(globalThis, { window, document, localStorage: window.localStorage, IS_REACT_ACT_ENVIRONMENT: true });
  for (const key of ['Element', 'HTMLElement', 'HTMLIFrameElement', 'DOMRect', 'MutationObserver', 'SVGElement', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) {
    globalThis[key] = window[key];
  }
  window.matchMedia = () => Object.assign(new window.EventTarget(), { matches: false });
  window.HTMLElement.prototype.scrollIntoView = () => {};
  ({ createRoot } = await import('react-dom/client'));
  ({ Portal } = await import('../../admin/src/components/layout/portal.jsx'));
});

afterEach(async () => { await act(() => root.unmount()); });
after(() => { hooks.deregister(); window.close(); });

async function open(t, save) {
  const calls = [];
  let revision = 0;
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    if (path.endsWith('/notifications/status')) return Response.json({ enabled: false });
    if (path.endsWith('/webhooks')) return Response.json([{ id: 1 }]);
    if (path.endsWith('/order')) {
      calls.push({ path, method: options.method, ...JSON.parse(options.body) });
      return save(calls.length);
    }
    const items = [1, 2, 3, 4].map(id => ({ id, siteName: 'Blog ' + id, siteUrl: 'https://example.com', isApproved: true }));
    return Response.json({ items, sitesRevision: ++revision, total: 14 });
  });
  root = createRoot(select('#test'));
  await act(() => root.render(React.createElement(Portal)));
  assert.equal(select('.site-order'), null);
  await click('#status-approved');
  assert.equal(select('#move-site-1 button').draggable, true);
  return calls;
}

test('moving a selection keeps page order, blocks concurrent saves and offers deployment', async t => {
  const pending = Promise.withResolvers();
  const calls = await open(t, count => count === 1 ? pending.promise :
    Response.json({ changedCount: 2, sitesRevision: 8, approvedListChanged: false }));
  await click('#next-page');
  await click('#select-site-4');
  await click('#select-site-1');
  await press(4, 'ArrowUp');
  assert.deepEqual(order(), [1, 4, 2, 3]);
  assert.equal(select('#status-all').disabled, true);
  await press(4, 'ArrowDown');
  assert.deepEqual(calls, [{
    path: '/api/admin/v1/sites/order', method: 'PATCH', page: 2, limit: 10, sitesRevision: 3, orderedIds: [1, 4, 2, 3],
  }]);
  await act(() => pending.resolve(Response.json({ changedCount: 3, sitesRevision: 7, approvedListChanged: true })));
  assert.ok(select('#confirm-deploy'));
  assert.match(select('#moderation-result').textContent, /3 links/);
  assert.equal(document.activeElement, select('#move-site-4 button'));
  await press(1, 'ArrowUp');
  assert.equal(calls.length, 1);
  await click('#dismiss-deploy');
  await press(2, 'ArrowDown');
  assert.equal(calls[1].sitesRevision, 7);
  assert.deepEqual(order(), [1, 4, 3, 2]);
  assert.equal(select('#select-site-4').checked, true);
  assert.equal(select('#confirm-deploy'), null);
  await click('#status-pending');
  assert.equal(select('.site-order'), null);
});

test('rejected order rolls back, conflict and timeout reload before another save', async t => {
  const calls = await open(t, count => {
    if (count === 3) throw new DOMException('Timeout', 'TimeoutError');
    const conflict = count === 2;
    return Response.json({ error: { code: conflict ? 'ORDER_CONFLICT' : 'DATABASE_UNAVAILABLE' } }, { status: conflict ? 409 : 503 });
  });
  await press(2, 'ArrowUp');
  assert.deepEqual(order(), [1, 2, 3, 4]);
  assert.ok(select('#moderation-result[role=alert]'));
  await press(1, 'ArrowDown');
  assert.match(select('#moderation-result').textContent, /list changed/);
  await press(1, 'ArrowDown');
  assert.match(select('#moderation-result').textContent, /confirm the save/);
  await press(1, 'ArrowDown');
  assert.deepEqual(calls.map(call => call.sitesRevision), [2, 2, 3, 4]);
  assert.equal(select('#confirm-deploy'), null);
});

test('handle menu is labelled and search results do not offer reordering', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const calls = await open(t, () => Response.json({ changedCount: 2, sitesRevision: 3, approvedListChanged: true }));
  await click('#move-site-1 button');
  const menu = select('#move-site-1 [role=menu]');
  assert.equal(document.getElementById(menu.getAttribute('aria-labelledby')), select('#move-site-1 button'));
  await click('#move-site-1 [data-event-key=down]');
  assert.deepEqual(calls[0].orderedIds, [2, 1, 3, 4]);
  const input = select('#site-query');
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, 'Blog');
  await act(() => input.dispatchEvent(new window.Event('input', { bubbles: true })));
  await act(async () => { t.mock.timers.tick(500); });
  assert.ok(select('#site-1'));
  assert.equal(select('.site-order'), null);
});

test('dragging selected rows shows an insertion edge and saves the group in page order', async t => {
  const calls = await open(t, () => Response.json({ changedCount: 3, sitesRevision: 3, approvedListChanged: true }));
  await click('#select-site-3');
  await click('#select-site-1');
  const target = select('#site-4');
  target.getBoundingClientRect = () => ({ top: 40, height: 20 });
  const dataTransfer = { setData() {}, setDragImage() {}, types: [] };
  const drag = (element, type, clientY) => {
    const event = new window.MouseEvent(type, { bubbles: true, cancelable: true, clientY });
    element.dispatchEvent(Object.assign(event, { dataTransfer }));
  };
  await act(async () => {
    drag(select('#move-site-3 button'), 'dragstart', 20);
    drag(target, 'dragover', 58);
    await new Promise(resolve => window.requestAnimationFrame(resolve));
  });
  assert.equal(target.dataset.insert, 'after');
  await act(async () => { drag(target, 'drop', 58); });
  assert.equal(target.dataset.insert, undefined);
  assert.deepEqual(calls[0].orderedIds, [2, 4, 1, 3]);
});
