#!/usr/bin/env node
/**
 * White Loop リデザイン（redesign-dawn）の動作テスト。
 *
 * 実行: node scripts/test.mjs
 *
 * 検査内容:
 * 1. `npm run build`（Astro ビルド）が成功すること
 * 2. ビルド後の HTML に必要な要素があること
 *    （モードタブ・タイマー初期表示 25:00・開始／リセット・各設定・フォント読み込み）
 * 3. タイマーの純粋ロジック（src/lib/pomodoro.ts）の入出力
 *    （formatTime、モード別秒数 25:00/05:00/15:00、進行率）
 * 4. TypeScript の型チェック（npx typescript tsc --noEmit）
 */

import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));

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

function assertContains(haystack, needle, context) {
  if (!haystack.includes(needle)) {
    throw new Error(`${context} に "${needle}" が存在しない`);
  }
}

// 1. ビルド
console.log('--- build ---');
const build = spawnSync('npm', ['run', 'build'], { cwd: root, encoding: 'utf8' });
const buildOk = check('npm run build が成功する', () => {
  if (build.status !== 0) {
    throw new Error(`ビルド失敗 (exit ${build.status})\n${(build.stdout || '') + (build.stderr || '')}`);
  }
  return 'exit 0';
});

// dist 内の HTML を収集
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

// ビルド成果物のディレクトリを解決する。
// Astro 7 + @astrojs/cloudflare 15（@cloudflare/vite-plugin 経由）では成果物が
// .cloudflare/output/v1/workers/default/assets/（Build Output API 形式）に出る。
// 旧構成（Astro 6 の dist/client など）もフォールバックで許容する。
function resolveOutDir() {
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

const outDir = buildOk ? resolveOutDir() : null;
check('ビルド成果物に index.html がある', () => {
  if (!outDir) {
    throw new Error('index.html が見つからない（.cloudflare/output/... および dist/）');
  }
  return outDir.replace(root + '/', '');
});

const htmlFiles = outDir ? findHtmlFiles(outDir) : [];

const indexHtmlPath = htmlFiles.find((f) => f.endsWith('index.html'));
const indexHtml = indexHtmlPath ? readFileSync(indexHtmlPath, 'utf8') : '';

// 2. ビルド済み HTML の内容検査（ビルド失敗時は古い生成物で誤検査しないためスキップ）
if (!buildOk) {
  console.log('--- built html（ビルド失敗のためスキップ） ---');
} else {
console.log('--- built html ---');
check('タイトル「White Loop」がある', () => {
  assertContains(indexHtml, 'White Loop', 'index.html');
});
check('モードタブ（集中／短い休憩／長い休憩）がある', () => {
  assertContains(indexHtml, '集中', 'index.html');
  assertContains(indexHtml, '短い休憩', 'index.html');
  assertContains(indexHtml, '長い休憩', 'index.html');
});
check('タイマー初期表示 25:00 がある', () => {
  assertContains(indexHtml, '25:00', 'index.html');
});
check('開始／リセットボタンがある', () => {
  assertContains(indexHtml, '開始', 'index.html');
  assertContains(indexHtml, 'リセット', 'index.html');
});
check('ホワイトノイズ時間・無音時間・繰り返し回数・音量の入力がある', () => {
  assertContains(indexHtml, 'ホワイトノイズ時間', 'index.html');
  assertContains(indexHtml, '無音時間', 'index.html');
  assertContains(indexHtml, '繰り返し回数', 'index.html');
  assertContains(indexHtml, '音量', 'index.html');
  for (const id of ['noise-minutes', 'silent-minutes', 'total-rounds', 'volume']) {
    assertContains(indexHtml, `id="${id}"`, 'index.html');
  }
});
check('長い休憩時間・間隔の入力がある（既定 15 分・4 ラウンド）', () => {
  assertContains(indexHtml, '長い休憩時間（分）', 'index.html');
  assertContains(indexHtml, '長い休憩の間隔（ラウンド）', 'index.html');
  for (const id of ['long-break-minutes', 'long-break-interval']) {
    assertContains(indexHtml, `id="${id}"`, 'index.html');
  }
  for (const [id, expected] of [['long-break-minutes', '15'], ['long-break-interval', '4']]) {
    const match = indexHtml.match(new RegExp(`id="${id}"[^>]*value="([\\d.]+)"`))
      || indexHtml.match(new RegExp(`value="([\\d.]+)"[^>]*id="${id}"`));
    if (!match) {
      throw new Error(`${id} の value が見つからない`);
    }
    if (match[1] !== expected) {
      throw new Error(`${id} の既定値が ${expected} でない: ${match[1]}`);
    }
  }
});
check('音量スライダーの既定値が 0.08 である', () => {
  const match = indexHtml.match(/id="volume"[^>]*value="([\d.]+)"/) || indexHtml.match(/value="([\d.]+)"[^>]*id="volume"/);
  if (!match) {
    throw new Error('音量 input の value が見つからない');
  }
  if (Number(match[1]) !== 0.08) {
    throw new Error(`音量の既定値が 0.08 でない: ${match[1]}`);
  }
  return match[1];
});
check('Noto Sans JP / Noto Sans Mono を読み込んでいる', () => {
  assertContains(indexHtml, 'Noto+Sans+JP', 'index.html');
  assertContains(indexHtml, 'Noto+Sans+Mono', 'index.html');
});
check('進捗の回路線と装飾レイヤーが aria-hidden である', () => {
  assertContains(indexHtml, 'class="progress" aria-hidden="true"', 'index.html');
  assertContains(indexHtml, 'class="stars" aria-hidden="true"', 'index.html');
});
check('待機中の状態文言がある', () => {
  assertContains(indexHtml, '待機中', 'index.html');
  assertContains(indexHtml, 'Round 1 / 4', 'index.html');
});
check('フッターは説明 1 行のみ（夜明けの説明行は無い）', () => {
  assertContains(indexHtml, 'ホワイトノイズを用いたポモドーロタイマーです。', 'index.html');
  if (indexHtml.includes('夜から夜明けへ')) {
    throw new Error('削除したフッター文言が index.html に残っている');
  }
});
check('「Dawn — 夜明け」の表示がない', () => {
  if (indexHtml.includes('Dawn — 夜明け')) {
    throw new Error('削除した Dawn タグが index.html に残っている');
  }
});
}

// 3. 純粋ロジックのテスト（Node の type stripping で .ts を直接読み込む）
console.log('--- logic ---');
const pomodoro = await import(join(root, 'src/lib/pomodoro.ts'));

check('formatTime: 25分 → "25:00"、5分 → "05:00"、15分 → "15:00"', () => {
  const cases = [
    [25 * 60, '25:00'],
    [5 * 60, '05:00'],
    [15 * 60, '15:00'],
    [0, '00:00'],
    [59, '00:59'],
    [3599, '59:59'],
  ];
  for (const [input, expected] of cases) {
    const actual = pomodoro.formatTime(input);
    if (actual !== expected) {
      throw new Error(`formatTime(${input}) = ${actual}（期待値 ${expected}）`);
    }
  }
});

check('modeDurationSeconds: 既定設定で集中 1500 秒・短い休憩 300 秒・長い休憩 900 秒', () => {
  const settings = {
    noiseMinutes: 25,
    silentMinutes: 5,
    totalRounds: 4,
    volume: 0.08,
    longBreakMinutes: pomodoro.LONG_BREAK_MINUTES,
    longBreakInterval: 4,
  };
  const cases = [
    ['focus', 25 * 60],
    ['short', 5 * 60],
    ['long', 15 * 60],
  ];
  for (const [mode, expected] of cases) {
    const actual = pomodoro.modeDurationSeconds(mode, settings);
    if (actual !== expected) {
      throw new Error(`modeDurationSeconds(${mode}) = ${actual}（期待値 ${expected}）`);
    }
  }
});

check('modeDurationSeconds: 長い休憩は設定した時間を使う（20 分 → 1200 秒）', () => {
  const settings = {
    noiseMinutes: 25,
    silentMinutes: 5,
    totalRounds: 4,
    volume: 0.08,
    longBreakMinutes: 20,
    longBreakInterval: 4,
  };
  const actual = pomodoro.modeDurationSeconds('long', settings);
  if (actual !== 20 * 60) {
    throw new Error(`modeDurationSeconds(long) = ${actual}（期待値 ${20 * 60}）`);
  }
});

check('breakAfterFocus: 間隔の倍数で長い休憩、最終ラウンドで終了、それ以外は短い休憩', () => {
  const cases = [
    // [完了ラウンド, 総ラウンド, 間隔, 期待値]
    [1, 4, 4, 'short'],
    [2, 4, 4, 'short'],
    [3, 4, 4, 'short'],
    [4, 4, 4, 'long'],
    [4, 8, 4, 'long'],
    [8, 8, 4, 'long'],
    [5, 8, 4, 'short'],
    [1, 2, 4, 'short'],
    [2, 2, 4, 'complete'],
    [2, 4, 2, 'long'],
    [1, 4, 1, 'long'],
    [1, 1, 4, 'complete'],
    // 一時停止中に総ラウンド数を減らした場合: 倍数でも終了を優先する
    [4, 3, 4, 'complete'],
    [5, 3, 4, 'complete'],
  ];
  for (const [round, total, interval, expected] of cases) {
    const actual = pomodoro.breakAfterFocus(round, total, interval);
    if (actual !== expected) {
      throw new Error(`breakAfterFocus(${round}, ${total}, ${interval}) = ${actual}（期待値 ${expected}）`);
    }
  }
});

check('LONG_BREAK_MINUTES は 15', () => {
  if (pomodoro.LONG_BREAK_MINUTES !== 15) {
    throw new Error(`LONG_BREAK_MINUTES = ${pomodoro.LONG_BREAK_MINUTES}`);
  }
});

check('progressRatio: 端点と中間、合計 0 の保護', () => {
  const cases = [
    [1500, 1500, 0],
    [1500, 0, 1],
    [1500, 750, 0.5],
    [0, 0, 0],
  ];
  for (const [total, remaining, expected] of cases) {
    const actual = pomodoro.progressRatio(total, remaining);
    if (!Number.isFinite(actual) || Math.abs(actual - expected) > 1e-9) {
      throw new Error(`progressRatio(${total}, ${remaining}) = ${actual}（期待値 ${expected}）`);
    }
  }
});

check('MODE_LABELS: 集中／短い休憩／長い休憩', () => {
  const labels = pomodoro.MODE_LABELS;
  if (labels.focus !== '集中' || labels.short !== '短い休憩' || labels.long !== '長い休憩') {
    throw new Error(`MODE_LABELS = ${JSON.stringify(labels)}`);
  }
});

// 4. 型チェック
console.log('--- typecheck ---');
check('tsc --noEmit が成功する', () => {
  const tsc = spawnSync(join(root, 'node_modules/.bin/tsc'), ['--noEmit', '-p', 'tsconfig.json'], {
    cwd: root,
    encoding: 'utf8',
    timeout: 300000,
  });
  if (tsc.status !== 0) {
    throw new Error(`型チェック失敗 (exit ${tsc.status})\n${(tsc.stdout || '') + (tsc.stderr || '')}`);
  }
  return 'exit 0';
});

// 5. 振る舞いテスト（vitest + jsdom）
console.log('--- behavior (vitest) ---');
const vitest = spawnSync(join(root, 'node_modules/.bin/vitest'), ['run'], {
  cwd: root,
  encoding: 'utf8',
  timeout: 300000,
});
check('vitest の振る舞いテストがすべて成功する', () => {
  if (vitest.status !== 0) {
    throw new Error(`振る舞いテスト失敗 (exit ${vitest.status})\n${(vitest.stdout || '') + (vitest.stderr || '')}`);
  }
  const summary = (vitest.stdout || '').match(/Tests\s+\d+ passed.*/);
  return summary ? summary[0].trim() : undefined;
});

// 結果
console.log('');
console.log(`結果: ${checks - failures}/${checks} 件成功、${failures} 件失敗`);
process.exit(failures > 0 ? 1 : 0);