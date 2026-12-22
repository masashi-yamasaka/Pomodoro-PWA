#!/usr/bin/env node
/**
 * White Loop の SEO 検証。
 *
 * 実行: node scripts/test-seo.mjs
 * 前提: ビルド済み成果物があること（npm test では test.mjs がビルドする）。
 *       単独実行で成果物が無い場合はビルドを先に実行するよう案内して失敗する。
 *
 * 検査内容:
 * 1. 配信用ディレクトリの解決（test.mjs の resolveOutDir と同じ候補順）
 * 2. ビルド後 HTML の title / description / OGP / Twitter カード / canonical / JSON-LD
 * 3. 配信用成果物の robots.txt / sitemap.xml / og-image.png
 * 4. URL 整合性チェック（scripts/check-seo-urls.mjs）
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkSeoUrls, resolveIndexHtml, resolveOutDir } from './check-seo-urls.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));

const TITLE = 'White Loop | ホワイトノイズ対応ポモドーロタイマー';
const DESCRIPTION =
  'ホワイトノイズと無音を組み合わせて集中する、シンプルなポモドーロタイマー。集中・短い休憩・長い休憩の時間や繰り返し回数を自由に設定できます。';

let failures = 0;
let checks = 0;

function check(name, fn) {
  checks += 1;
  try {
    const detail = fn();
    console.log(`ok   ${name}${detail ? ` (${detail})` : ''}`);
    return true;
  } catch (error) {
    failures += 1;
    console.log(`FAIL ${name}: ${error.message}`);
    return false;
  }
}

function extractAll(html, pattern) {
  return [...html.matchAll(pattern)].map((m) => m[1]);
}

function parseAttrs(tag) {
  const attrs = {};
  for (const match of tag.matchAll(/([^\s=/>]+)\s*=\s*["']([^"']*)["']/g)) {
    attrs[match[1].toLowerCase()] = match[2];
  }
  return attrs;
}

function extractCanonicals(html) {
  const values = [];
  for (const match of html.matchAll(/<link\b[^>]*>/gi)) {
    const attrs = parseAttrs(match[0]);
    if (attrs.rel === 'canonical') {
      values.push(attrs.href ?? '');
    }
  }
  return values;
}

function extractMetaAll(html, attr, key) {
  const values = [];
  for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = parseAttrs(match[0]);
    if (attrs[attr] === key) {
      values.push(attrs.content ?? '');
    }
  }
  return values;
}

function pngSize(buf) {
  if (buf.length < 24 || buf.subarray(0, 8).toString('binary') !== '\x89PNG\r\n\x1a\n') {
    throw new Error('PNG ではない');
  }
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function robotsAllowsAll(text) {
  if (!/^User-agent:\s*\*$/m.test(text)) {
    throw new Error('User-agent: * が無い');
  }
  const blocks = text.split(/(?=^User-agent:)/m);
  const star = blocks.find((block) => /^User-agent:\s*\*$/m.test(block));
  if (!star) {
    throw new Error('User-agent: * ブロックを読めない');
  }
  if (/^Disallow:\s*\S+/m.test(star)) {
    throw new Error('User-agent: * に Disallow がある');
  }
}

function parseTagAttrs(attrText) {
  const attrs = {};
  for (const match of attrText.matchAll(/([^\s=/>]+)\s*=\s*["']([^"']*)["']/g)) {
    attrs[match[1]] = match[2];
  }
  return attrs;
}

function assertWellFormedSitemap(xml) {
  const sitemapNs = 'http://www.sitemaps.org/schemas/sitemap/0.9';
  let text = xml.replace(/^\uFEFF/, '').trim();
  text = text.replace(/^<\?xml\b[^?]*\?>\s*/i, '');

  const tokens = [];
  const tagRe = /<\/?([A-Za-z_][\w.-]*)\b([^>]*)>/g;
  let lastIndex = 0;
  let match;
  while ((match = tagRe.exec(text))) {
    const between = text.slice(lastIndex, match.index);
    if (between.trim()) {
      tokens.push({ type: 'text', value: between.trim() });
    }
    const raw = match[0];
    if (raw.endsWith('/>')) {
      throw new Error('自己終了タグは許可しない');
    }
    tokens.push({
      type: raw.startsWith('</') ? 'close' : 'open',
      name: match[1],
      attrs: match[2] || '',
    });
    lastIndex = match.index + raw.length;
  }
  if (text.slice(lastIndex).trim()) {
    throw new Error('sitemap の末尾に余分な内容がある');
  }

  const expectToken = (index, type, name) => {
    const token = tokens[index];
    if (!token || token.type !== type || token.name !== name) {
      throw new Error(`sitemap の構造が不正: ${name} の${type === 'open' ? '開始' : '終了'}タグが必要`);
    }
    return token;
  };

  if (tokens.length !== 7) {
    throw new Error(`sitemap の要素構成が不正（token ${tokens.length}）`);
  }

  const urlsetOpen = expectToken(0, 'open', 'urlset');
  const urlsetAttrs = parseTagAttrs(urlsetOpen.attrs);
  if (urlsetAttrs.xmlns !== sitemapNs) {
    throw new Error(`urlset の名前空間が不正: ${urlsetAttrs.xmlns ?? '(なし)'}`);
  }
  expectToken(1, 'open', 'url');
  expectToken(2, 'open', 'loc');
  const locText = tokens[3];
  if (!locText || locText.type !== 'text' || !locText.value) {
    throw new Error('loc の値が無い');
  }
  expectToken(4, 'close', 'loc');
  expectToken(5, 'close', 'url');
  expectToken(6, 'close', 'urlset');

  const urlOpens = tokens.filter((token) => token.type === 'open' && token.name === 'url').length;
  const locOpens = tokens.filter((token) => token.type === 'open' && token.name === 'loc').length;
  if (urlOpens !== 1 || locOpens !== 1) {
    throw new Error(`url と loc は各 1 件であること（url=${urlOpens}, loc=${locOpens}）`);
  }

  return locText.value;
}

console.log('--- seo ---');

const outDir = resolveOutDir();
const resolved = check('配信用ディレクトリを解決できる', () => {
  if (!outDir) {
    throw new Error('npm run build を先に実行してください');
  }
  return outDir.replace(root + '/', '');
});

if (!resolved) {
  console.log('');
  console.log(`結果: ${checks - failures}/${checks} 件成功、${failures} 件失敗`);
  process.exit(1);
}

const indexHtmlPath = resolveIndexHtml();
const html = readFileSync(indexHtmlPath, 'utf8');
const configText = readFileSync(join(root, 'astro.config.mjs'), 'utf8');
const siteMatch = configText.match(/site:\s*["']([^"']+)["']/);
const site = siteMatch ? siteMatch[1].replace(/\/$/, '') : '';
const rootUrl = `${site}/`;
const imageUrl = `${site}/og-image.png`;
const sitemapAbs = `${site}/sitemap.xml`;

check('title が確定文言で 1 件だけある', () => {
  const titles = extractAll(html, /<title>([^<]*)<\/title>/gi);
  if (titles.length !== 1) {
    throw new Error(`title が ${titles.length} 件`);
  }
  if (titles[0] !== TITLE) {
    throw new Error(`実際=${titles[0]}`);
  }
});

check('description / og:description / twitter:description が確定文言', () => {
  const description = extractMetaAll(html, 'name', 'description');
  const og = extractMetaAll(html, 'property', 'og:description');
  const twitter = extractMetaAll(html, 'name', 'twitter:description');
  if (description.length !== 1 || description[0] !== DESCRIPTION) {
    throw new Error(`description 実際=${description[0] ?? '(なし)'}`);
  }
  if (og.length !== 1 || og[0] !== DESCRIPTION) {
    throw new Error(`og:description 実際=${og[0] ?? '(なし)'}`);
  }
  if (twitter.length !== 1 || twitter[0] !== DESCRIPTION) {
    throw new Error(`twitter:description 実際=${twitter[0] ?? '(なし)'}`);
  }
});

check('canonical が site のルート URL で 1 件だけある', () => {
  const canonicals = extractCanonicals(html);
  if (canonicals.length !== 1) {
    throw new Error(`canonical が ${canonicals.length} 件`);
  }
  if (canonicals[0] !== rootUrl) {
    throw new Error(`実際=${canonicals[0]} 期待=${rootUrl}`);
  }
});

check('OGP の title / type / locale / url / image が期待値', () => {
  const ogTitle = extractMetaAll(html, 'property', 'og:title');
  const ogType = extractMetaAll(html, 'property', 'og:type');
  const ogLocale = extractMetaAll(html, 'property', 'og:locale');
  const ogUrl = extractMetaAll(html, 'property', 'og:url');
  const ogImage = extractMetaAll(html, 'property', 'og:image');
  if (ogTitle[0] !== TITLE) throw new Error(`og:title 実際=${ogTitle[0] ?? '(なし)'}`);
  if (ogType[0] !== 'website') throw new Error(`og:type 実際=${ogType[0] ?? '(なし)'}`);
  if (ogLocale[0] !== 'ja_JP') throw new Error(`og:locale 実際=${ogLocale[0] ?? '(なし)'}`);
  if (ogUrl[0] !== rootUrl) throw new Error(`og:url 実際=${ogUrl[0] ?? '(なし)'}`);
  if (ogImage[0] !== imageUrl) throw new Error(`og:image 実際=${ogImage[0] ?? '(なし)'}`);
});

check('Twitter カードが summary_large_image で title / image が期待値', () => {
  const card = extractMetaAll(html, 'name', 'twitter:card');
  const twitterTitle = extractMetaAll(html, 'name', 'twitter:title');
  const twitterImage = extractMetaAll(html, 'name', 'twitter:image');
  if (card[0] !== 'summary_large_image') throw new Error(`twitter:card 実際=${card[0] ?? '(なし)'}`);
  if (twitterTitle[0] !== TITLE) throw new Error(`twitter:title 実際=${twitterTitle[0] ?? '(なし)'}`);
  if (twitterImage[0] !== imageUrl) throw new Error(`twitter:image 実際=${twitterImage[0] ?? '(なし)'}`);
});

check('JSON-LD が WebApplication の期待値', () => {
  const blocks = extractAll(html, /<script\b[^>]*\btype=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
  if (blocks.length !== 1) {
    throw new Error(`JSON-LD が ${blocks.length} 件`);
  }
  let data;
  try {
    data = JSON.parse(blocks[0]);
  } catch (error) {
    throw new Error(`JSON として解析できない: ${error.message}`);
  }
  const expected = {
    '@context': 'https://schema.org',
    '@type': 'WebApplication',
    name: 'White Loop',
    applicationCategory: 'UtilitiesApplication',
    operatingSystem: 'Web',
    description: DESCRIPTION,
  };
  for (const [key, value] of Object.entries(expected)) {
    if (data[key] !== value) {
      throw new Error(`${key} 実際=${JSON.stringify(data[key])} 期待=${JSON.stringify(value)}`);
    }
  }
  if (!data.offers || data.offers['@type'] !== 'Offer') {
    throw new Error(`offers.@type 実際=${JSON.stringify(data.offers?.['@type'])}`);
  }
  if (data.offers.price !== 0) {
    throw new Error(`price 実際=${JSON.stringify(data.offers.price)} （数値の 0 であること）`);
  }
  if (data.offers.priceCurrency !== 'JPY') {
    throw new Error(`priceCurrency 実際=${JSON.stringify(data.offers.priceCurrency)}`);
  }
  if ('author' in data) {
    throw new Error('author が含まれている');
  }
});

check('配信用 robots.txt が全ページ許可で Sitemap を示す', () => {
  const robotsPath = join(outDir, 'robots.txt');
  if (!existsSync(robotsPath)) {
    throw new Error('配信用成果物に robots.txt が無い');
  }
  const text = readFileSync(robotsPath, 'utf8');
  robotsAllowsAll(text);
  const sitemap = (text.match(/^Sitemap:\s*(\S+)/m) || [])[1];
  if (sitemap !== sitemapAbs) {
    throw new Error(`Sitemap 実際=${sitemap ?? '(なし)'} 期待=${sitemapAbs}`);
  }
});

check('配信用 sitemap.xml がルート 1 件', () => {
  const sitemapPath = join(outDir, 'sitemap.xml');
  if (!existsSync(sitemapPath)) {
    throw new Error('配信用成果物に sitemap.xml が無い');
  }
  const xml = readFileSync(sitemapPath, 'utf8');
  const loc = assertWellFormedSitemap(xml);
  if (loc !== rootUrl) {
    throw new Error(`loc 実際=${loc} 期待=${rootUrl}`);
  }
});

check('配信用 og-image.png が 1200×630 でカードから参照される', () => {
  const imagePath = join(outDir, 'og-image.png');
  if (!existsSync(imagePath)) {
    throw new Error('配信用成果物に og-image.png が無い');
  }
  const { width, height } = pngSize(readFileSync(imagePath));
  if (width !== 1200 || height !== 630) {
    throw new Error(`寸法 実際=${width}×${height} 期待=1200×630`);
  }
  const ogImage = extractMetaAll(html, 'property', 'og:image')[0];
  const twitterImage = extractMetaAll(html, 'name', 'twitter:image')[0];
  if (ogImage !== imageUrl || twitterImage !== imageUrl) {
    throw new Error(`参照先 og:image=${ogImage ?? '(なし)'} twitter:image=${twitterImage ?? '(なし)'}`);
  }
});

check('URL 整合性チェックが成功する', () => {
  const result = spawnSync(process.execPath, [join(root, 'scripts', 'check-seo-urls.mjs')], {
    cwd: root,
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    throw new Error((result.stdout || '') + (result.stderr || '') || `exit ${result.status}`);
  }
  const imported = checkSeoUrls({ silent: true });
  if (!imported.ok) {
    throw new Error(imported.mismatches.join('; '));
  }
  return `exit 0`;
});

console.log('');
console.log(`結果: ${checks - failures}/${checks} 件成功、${failures} 件失敗`);
process.exit(failures > 0 ? 1 : 0);
