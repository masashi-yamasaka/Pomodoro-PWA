#!/usr/bin/env node
/**
 * SEO 用 URL の整合性チェック。
 *
 * 実行: node scripts/check-seo-urls.mjs
 * 前提: ビルド済み成果物があること（npm test では test.mjs がビルドする）。
 *
 * astro.config.mjs の site、public/robots.txt の Sitemap、public/sitemap.xml の loc、
 * 配信用 index.html の canonical / og:url / og:image / twitter:image を照合する。
 */

import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));

function findHtmlFiles(dir, acc = []) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return acc;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      findHtmlFiles(full, acc);
    } else if (entry.name.endsWith('.html')) {
      acc.push(full);
    }
  }
  return acc;
}

export function resolveOutDir() {
  const candidates = [
    join(root, '.cloudflare', 'output', 'v1', 'workers', 'default', 'assets'),
    join(root, 'dist'),
  ];
  for (const dir of candidates) {
    if (findHtmlFiles(dir).some((f) => f.endsWith('index.html'))) {
      return dir;
    }
  }
  return null;
}

function extractAttr(html, tagPattern) {
  const tag = html.match(tagPattern);
  return tag ? tag[1] : null;
}

function extractCanonical(html) {
  return (
    extractAttr(html, /<link\b[^>]*\brel=["']canonical["'][^>]*\bhref=["']([^"']+)["'][^>]*>/i) ||
    extractAttr(html, /<link\b[^>]*\bhref=["']([^"']+)["'][^>]*\brel=["']canonical["'][^>]*>/i)
  );
}

function extractMeta(html, attr, key) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return (
    extractAttr(
      html,
      new RegExp(`<meta\\b[^>]*\\b${attr}=["']${escaped}["'][^>]*\\bcontent=["']([^"']+)["'][^>]*>`, 'i'),
    ) ||
    extractAttr(
      html,
      new RegExp(`<meta\\b[^>]*\\bcontent=["']([^"']+)["'][^>]*\\b${attr}=["']${escaped}["'][^>]*>`, 'i'),
    )
  );
}

export function checkSeoUrls({ silent = false } = {}) {
  const mismatches = [];

  const outDir = resolveOutDir();
  if (!outDir) {
    const message = '配信用ディレクトリを解決できない（.cloudflare/output/v1/workers/default/assets/ および dist/）';
    if (!silent) {
      console.log(`FAIL URL 整合性: ${message}`);
    }
    return { ok: false, outDir: null, mismatches: [message] };
  }

  const configText = readFileSync(join(root, 'astro.config.mjs'), 'utf8');
  const siteMatch = configText.match(/site:\s*["']([^"']+)["']/);
  if (!siteMatch) {
    const message = 'astro.config.mjs から site を抽出できない';
    if (!silent) {
      console.log(`FAIL URL 整合性: ${message}`);
    }
    return { ok: false, outDir, mismatches: [message] };
  }

  const site = siteMatch[1].replace(/\/$/, '');
  const rootUrl = `${site}/`;
  const sitemapUrl = `${site}/sitemap.xml`;
  const imageUrl = `${site}/og-image.png`;

  const robotsText = readFileSync(join(root, 'public', 'robots.txt'), 'utf8');
  const robotsSitemap = (robotsText.match(/^Sitemap:\s*(\S+)/m) || [])[1] || null;

  const sitemapText = readFileSync(join(root, 'public', 'sitemap.xml'), 'utf8');
  const sitemapLocs = [...sitemapText.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);

  const htmlPath = findHtmlFiles(outDir).find((f) => f.endsWith('index.html'));
  const html = htmlPath ? readFileSync(htmlPath, 'utf8') : '';
  const canonical = extractCanonical(html);
  const ogUrl = extractMeta(html, 'property', 'og:url');
  const ogImage = extractMeta(html, 'property', 'og:image');
  const twitterImage = extractMeta(html, 'name', 'twitter:image');

  const expectEqual = (name, actual, expected) => {
    if (actual !== expected) {
      mismatches.push(`${name}: 実際=${actual ?? '(なし)'} 期待=${expected}`);
    }
  };

  expectEqual('canonical', canonical, rootUrl);
  expectEqual('og:url', ogUrl, rootUrl);
  expectEqual('sitemap loc', sitemapLocs[0] ?? null, rootUrl);
  if (sitemapLocs.length !== 1) {
    mismatches.push(`sitemap loc 件数: 実際=${sitemapLocs.length} 期待=1`);
  }
  expectEqual('robots.txt Sitemap', robotsSitemap, sitemapUrl);
  expectEqual('og:image', ogImage, imageUrl);
  expectEqual('twitter:image', twitterImage, imageUrl);

  if (!silent) {
    if (mismatches.length === 0) {
      console.log(`ok   URL 整合性 (${outDir.replace(root + '/', '')})`);
    } else {
      for (const mismatch of mismatches) {
        console.log(`FAIL URL 整合性: ${mismatch}`);
      }
    }
  }

  return { ok: mismatches.length === 0, outDir, mismatches };
}

function isMainModule() {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMainModule()) {
  if (!existsSync(join(root, 'astro.config.mjs'))) {
    console.log('FAIL URL 整合性: astro.config.mjs が見つからない');
    process.exit(1);
  }
  const result = checkSeoUrls();
  process.exit(result.ok ? 0 : 1);
}
