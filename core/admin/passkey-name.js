'use strict';

import Bowser from 'bowser';
import providerNames from './passkey-provider-names.json' with { type: 'json' };
import { invalidField } from '../http.js';

const labels = {
  en: { tag: 'en-US', generic: 'Passkey' },
  'zh-hans': { tag: 'zh-CN', generic: '通行密钥' },
  'zh-hant': { tag: 'zh-TW', generic: '通行密鑰' },
};

// Specific Chromium browsers also advertise Chromium in hints and Chrome in their UA.
const browsers = [
  { name: 'Edge', hint: 'Microsoft Edge', ua: /\bEdg(?:e|A|iOS)?\/\d/i },
  { name: 'Opera', hint: 'Opera', ua: /\b(?:OPR|OPiOS)\/\d/i },
  { name: 'Samsung Internet', hint: 'Samsung Internet', ua: /\bSamsungBrowser\/\d/i },
  { name: 'Brave', hint: 'Brave' },
  { name: 'Firefox', hint: 'Firefox', ua: /\b(?:Firefox|FxiOS)\/\d/i },
  { name: 'Chrome', hint: 'Google Chrome', ua: /\b(?:Chrome|CriOS)\/\d/i },
  { name: 'Safari', hint: 'Safari', ua: /\bVersion\/\d[^\s]* .*\bSafari\/\d/i },
];

function enrollmentBrowser(headers) {
  const hints = headers.get('sec-ch-ua') ?? '';
  const brands = new Set();
  for (const match of hints.matchAll(/(?:^|,)\s*"([^"]+)"\s*;\s*v="\d+(?:\.\d+)*"\s*(?=,|$)/g)) {
    brands.add(match[1]);
  }
  const hinted = browsers.find(browser => brands.has(browser.hint));
  if (hinted) return hinted.name;

  const agent = headers.get('user-agent') ?? '';
  const identified = browsers.find(browser => browser.ua?.test(agent));
  if (identified) return identified.name;
  if (brands.has('Chromium') || /\b(?:Chromium|HeadlessChrome)\/\d/i.test(agent)) return 'Chromium';
}

function enrollmentSystem(headers) {
  const platform = headers.get('sec-ch-ua-platform');
  const known = ['Android', 'Chrome OS', 'iOS', 'Linux', 'macOS', 'Windows'];
  const hint = known.find(name => platform === '"' + name + '"');
  if (hint) return hint;
  const agent = headers.get('user-agent');
  return agent ? Bowser.getParser(agent).getOSName() : undefined;
}

export function numberedPasskeyName(names, locale = 'en') {
  const used = new Set(names);
  const prefix = labels[locale].generic + ' ';
  let number = 1;
  while (used.has(prefix + number)) number++;
  return prefix + number;
}

export function passkeyName(aaguid, headers, locale = 'en') {
  if (typeof locale !== 'string' || !Object.hasOwn(labels, locale)) throw invalidField('locale', 'INVALID_FORMAT', 'Choose a supported language.');
  const language = labels[locale];
  const provider = providerNames[aaguid];
  if (provider) return provider[language.tag] ?? provider['en-US'];
  return enrollmentBrowser(headers) || enrollmentSystem(headers) || undefined;
}
