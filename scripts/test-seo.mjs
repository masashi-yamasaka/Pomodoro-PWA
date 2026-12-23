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

function asciiLower(text) {
  return text.replace(/[A-Z]/g, (ch) => ch.toLowerCase());
}

function findHtmlTags(html, tagName) {
  const tags = [];
  const lower = asciiLower(html);
  const open = `<${asciiLower(tagName)}`;
  let index = 0;
  while (index < html.length) {
    const start = lower.indexOf(open, index);
    if (start === -1) break;
    const boundary = html[start + open.length];
    if (boundary && !/[\s/>]/.test(boundary)) {
      index = start + 1;
      continue;
    }
    let cursor = start + open.length;
    let quote = null;
    let end = -1;
    while (cursor < html.length) {
      const ch = html[cursor];
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        end = cursor;
        break;
      }
      cursor += 1;
    }
    if (end === -1) break;
    tags.push(html.slice(start, end + 1));
    index = end + 1;
  }
  return tags;
}

function parseAttrs(tag) {
  const attrs = {};
  let cursor = 1;
  while (cursor < tag.length && !/[\s/>]/.test(tag[cursor])) cursor += 1;
  while (cursor < tag.length) {
    while (cursor < tag.length && /\s/.test(tag[cursor])) cursor += 1;
    if (cursor >= tag.length || tag[cursor] === '>' || tag[cursor] === '/') break;
    const nameStart = cursor;
    while (cursor < tag.length && !/[\s=/>]/.test(tag[cursor])) cursor += 1;
    const name = tag.slice(nameStart, cursor).toLowerCase();
    while (cursor < tag.length && /\s/.test(tag[cursor])) cursor += 1;
    if (tag[cursor] !== '=') {
      attrs[name] = '';
      continue;
    }
    cursor += 1;
    while (cursor < tag.length && /\s/.test(tag[cursor])) cursor += 1;
    const quote = tag[cursor];
    if (quote !== '"' && quote !== "'") {
      const valueStart = cursor;
      while (cursor < tag.length && !/[\s>]/.test(tag[cursor])) cursor += 1;
      attrs[name] = tag.slice(valueStart, cursor);
      continue;
    }
    cursor += 1;
    const valueStart = cursor;
    while (cursor < tag.length && tag[cursor] !== quote) cursor += 1;
    attrs[name] = tag.slice(valueStart, cursor);
    if (tag[cursor] === quote) cursor += 1;
  }
  return attrs;
}

function extractCanonicals(html) {
  const values = [];
  for (const tag of findHtmlTags(html, 'link')) {
    const attrs = parseAttrs(tag);
    const relTokens = (attrs.rel ?? '')
      .split(/[ \t\n\r\f]+/)
      .filter(Boolean)
      .map((token) => token.toLowerCase());
    if (relTokens.includes('canonical')) {
      values.push(attrs.href ?? '');
    }
  }
  return values;
}

function extractMetaAll(html, attr, key) {
  const values = [];
  const keyNorm = key.toLowerCase();
  for (const tag of findHtmlTags(html, 'meta')) {
    const attrs = parseAttrs(tag);
    if ((attrs[attr] ?? '').toLowerCase() === keyNorm) {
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

function assertWellFormedSitemap(xml) {
  const sitemapNs = 'http://www.sitemaps.org/schemas/sitemap/0.9';
  const xmlWs = '[ \\t\\n\\r]';
  let text = xml.startsWith('\uFEFF') ? xml.slice(1) : xml;

  if (text.startsWith('<?xml')) {
    const declMatch = text.match(/^<\?xml[\s\S]*?\?>/);
    if (!declMatch) {
      throw new Error('XML 宣言が不正');
    }
    const decl = declMatch[0];
    const declRe = new RegExp(
      `^<\\?xml${xmlWs}+version=(["'])1\\.0\\1(?:${xmlWs}+encoding=(["'])UTF-8\\2)?${xmlWs}*\\?>$`,
    );
    if (!declRe.test(decl)) {
      throw new Error(`XML 宣言が不正: ${decl}`);
    }
    text = text.slice(decl.length);
  } else if (text.startsWith('<?')) {
    throw new Error('XML 宣言が不正');
  }

  if (/\/[ \t\n\r]*>/.test(text)) {
    throw new Error('自己終了タグは許可しない');
  }

  const bodyRe = new RegExp(
    `^${xmlWs}*<urlset${xmlWs}+xmlns=(["'])`
      + sitemapNs.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      + `\\1${xmlWs}*>`
      + `${xmlWs}*<url${xmlWs}*>`
      + `${xmlWs}*<loc${xmlWs}*>([^<]+)</loc${xmlWs}*>`
      + `${xmlWs}*</url${xmlWs}*>`
      + `${xmlWs}*</urlset${xmlWs}*>`
      + `${xmlWs}*$`,
  );
  const match = text.match(bodyRe);
  if (!match) {
    throw new Error('sitemap の固定形式が不正');
  }
  const loc = match[2];
  if (!loc) {
    throw new Error('loc の値が無い');
  }
  return loc;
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
  const blocks = [];
  for (const tag of findHtmlTags(html, 'script')) {
    const attrs = parseAttrs(tag);
    if ((attrs.type ?? '').toLowerCase() !== 'application/ld+json') continue;
    const start = html.indexOf(tag);
    const openEnd = start + tag.length;
    const close = asciiLower(html).indexOf('</script>', openEnd);
    if (close === -1) {
      throw new Error('JSON-LD の終了タグが無い');
    }
    blocks.push(html.slice(openEnd, close));
  }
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
