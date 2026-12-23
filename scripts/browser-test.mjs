#!/usr/bin/env node
/**
 * White Loop（redesign-dawn）のブラウザテスト（Playwright + Chromium）。
 *
 * 実行: npm run test:browser（または npm test の後半）
 * 前提: npm run build 済み（成果物 .cloudflare/output/v1/workers/default/assets/）。
 *       Chromium は npx playwright install chromium で導入済みであること。
 *
 * 検証内容（ビルド済み成果物を astro preview で配信し、実ブラウザで操作する）:
 *   - ライト既定の夜明けテーマで初期表示される（25:00、Round 1 / 4、待機中）
 *   テーマ切替（ライト／ダーク）と localStorage での復元
 *   - モードタブで集中 25:00 ／ 短い休憩 05:00 ／ 長い休憩 15:00 に切り替わる
 *   - 実行中はモードタブが操作不可になる
 *   - 開始 → 集中中 → 一時停止 → 再開 → リセットの状態遷移
 *   - スペースキーでの開始／一時停止（入力欄・ボタン外にフォーカスがあるとき）
 *   - 待機中にホワイトノイズ時間を変えると表示時間が追従する
 *   - フッターは説明 1 行のみ。時刻は tabular-nums で、フェードアニメーションが無い
 *   - ヘッダーに「Dawn — 夜明け」の表示が無い。ヘッダーが詰まっている
 *     （デスクトップ 1280px とモバイル 390px でモードタブの上端を測る）
 *   - 1920×1080 と 1440×900 と 1366×768 ではページ全体がスクロールなしで収まる
 *     （scrollHeight <= innerHeight）。3 ビューポートとモバイル 390×844 では
 *     操作ボタンの下端がビューポート内にある。設定グリッドの列数も各ビューポートで検査する
 *   - 時刻は 64px 未満にしない。1920×1080 では 120px のまま
 *   - 1366×768 では「長い休憩の間隔（ラウンド）」が 1 行のまま
 *   - モバイル 390px では設定グリッドが 1 列のまま
 *   - 秒の変わり目で .time-value が再マウントされない
 *   - 表示秒・プログレス幅・夜明けの不透明度が同じ整数秒の進行率である
 *   - プログレスバーは width 1s linear。実行中は 1 秒以内に幅が複数回変化する
 *   - prefers-reduced-motion ではプログレスの transition を無効にする
 *   - ページエラーが出ないこと
 *   - 操作前（初回表示とリロード後）にタイマー island のハイドレーション完了を待つこと
 *   - コンポーネント JS を遅延させても、待ちの後にモード切替できること
 *
 * 環境 notes（home-server）:
 *   Chromium の共有ライブラリ（libatk 等）が無い場合がある。sudo 不要できるよう、
 *   ~/pw-libs/usr/lib/x86_64-linux-gnu に deb を展開してある場合、このスクリプトが
 *   自動で LD_LIBRARY_PATH に追加する。恒常対応は
 *   sudo apt-get install -y libasound2t64 libatk1.0-0t64 libatk-bridge2.0-0t64
 *     libatspi2.0-0t64 libgbm1 libxcomposite1 libxdamage1 libxfixes3 libxrandr2
 *     libxkbcommon0 libxi6 libxrender1
 */

import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 4399;

// Chromium の共有ライブラリを ~/pw-libs に deb 展開済みなら LD_LIBRARY_PATH に追加する。
const pwLibs = path.join(homedir(), 'pw-libs', 'usr', 'lib', 'x86_64-linux-gnu');
if (process.platform === 'linux' && existsSync(pwLibs)) {
  process.env.LD_LIBRARY_PATH = pwLibs
    + (process.env.LD_LIBRARY_PATH ? ':' + process.env.LD_LIBRARY_PATH : '');
}

let passed = 0;
let failed = 0;
function check(name, ok, detail = '') {
  if (ok) {
    passed += 1;
    console.log(`ok   ${name}`);
  } else {
    failed += 1;
    console.log(`FAIL ${name}${detail ? `: ${detail}` : ''}`);
  }
}

function stopPreview() {
  // Astro 7 の astro preview はデーモンとして常驻する。kill では止まらないため
  // 公式の stop コマンドで止める（起動前と終了後の両方で呼ぶ）。
  const r = spawnSync(process.execPath, [path.join(root, 'node_modules/astro/bin/astro.mjs'), 'preview', 'stop'], {
    cwd: root,
    encoding: 'utf8',
  });
  if (r.status !== 0) {
    console.log(`NOTE  astro preview stop が失敗 (exit=${r.status}): ${(r.stderr || '').trim()}`);
  }
}

function startPreview() {
  return new Promise((resolve, reject) => {
    stopPreview();
    const child = spawn('npm', ['run', 'preview', '--', '--host', '127.0.0.1', '--port', String(PORT)], {
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let buf = '';
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error(`preview timeout\n${buf}`));
    }, 30000);
    const onData = (chunk) => {
      buf += chunk.toString();
      const ready = buf.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (ready) {
        clearTimeout(timer);
        resolve({ child, base: ready[0] });
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`preview exited ${code}\n${buf}`));
    });
  });
}

const timeText = (page) => page.locator('.time-value').innerText();
const statusLabel = (page) => page.locator('.timer-label b').innerText();

// サーバー描画 HTML には無い印。useEffect で付くので、イベントハンドラ装着より後。
const HYDRATED = '.wrap[data-hydrated="true"]';

async function waitForIslandHydration(page) {
  await page.waitForSelector(HYDRATED, { state: 'attached', timeout: 15000 });
}

// component-url の応答を止めたまま DOMContentLoaded まで進める。
// 印がまだ無いことを確認してから解放し、待ちの後にクリックする。
async function checkDelayedHydration(context, base, pageErrors) {
  const html = await (await fetch(base + '/')).text();
  check('サーバー HTML に data-hydrated が無い', !html.includes('data-hydrated'));
  const componentPath = html.match(/component-url="([^"]+)"/)?.[1] ?? '';
  check('island の component-url を読める', componentPath.startsWith('/'), componentPath || '(空)');
  if (!componentPath.startsWith('/')) return;

  const slow = await context.newPage();
  slow.on('pageerror', (err) => pageErrors.push(err.message));
  let releaseHold = () => {};
  const hold = new Promise((resolve) => {
    releaseHold = resolve;
  });
  let released = false;
  const releaseOnce = () => {
    if (released) return;
    released = true;
    releaseHold();
  };
  const safety = setTimeout(releaseOnce, 20000);
  try {
    await slow.route(`**${componentPath}`, async (route) => {
      await hold;
      await route.continue();
    });
    const gotoPromise = slow.goto(base + '/', { waitUntil: 'domcontentloaded' });
    const dcl = await Promise.race([
      gotoPromise.then(() => 'ready'),
      new Promise((resolve) => setTimeout(() => resolve('blocked'), 4000)),
    ]);
    if (dcl !== 'ready') {
      releaseOnce();
      await gotoPromise;
      check(
        'コンポーネント JS を止めても DOMContentLoaded が先に来る',
        false,
        'DOMContentLoaded が component-url の応答を待っていた',
      );
      return;
    }
    check(
      'コンポーネント JS 到達前は data-hydrated が無い',
      (await slow.locator(HYDRATED).count()) === 0,
    );
    releaseOnce();
    await waitForIslandHydration(slow);
    await slow.locator('nav.modes button.mode', { hasText: '短い休憩' }).click();
    await slow.waitForFunction(
      (t) => document.querySelector('.time-value')?.textContent === t,
      '05:00',
      { timeout: 5000 },
    );
    check(
      'ハイドレーション待ちの後は遅延下でもモード切替できる',
      (await slow.locator('.time-value').innerText()) === '05:00',
      await slow.locator('.time-value').innerText(),
    );
  } finally {
    clearTimeout(safety);
    releaseOnce();
    await slow.close();
  }
}

async function run() {
  if (!existsSync(path.join(root, '.cloudflare/output/v1/workers/default/assets/index.html'))) {
    throw new Error('ビルド成果物がありません。先に npm run build を実行してください');
  }
  const started = await startPreview();
  const preview = started.child;
  const BASE = started.base;
  const pageErrors = [];
  let browser;
  try {
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    page.on('pageerror', (err) => pageErrors.push(err.message));

    console.log('--- ハイドレーション遅延下でも待ちの後に操作できる ---');
    // 先に行う。後からだと component JS がキャッシュされ、遅延が効かないことがある。
    await checkDelayedHydration(context, BASE, pageErrors);

    console.log('--- 初期表示（ライト既定の夜明けテーマ） ---');
    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
    // クリックより前。遅い環境では DOMContentLoaded の時点で island が未ハイドレーションのことがある。
    await waitForIslandHydration(page);
    check('初回表示でハイドレーション完了を待った', (await page.locator(HYDRATED).count()) === 1);
    check('タイトル「White Loop」がある', (await page.locator('h1').innerText()).includes('White Loop'));
    check('ライトが既定（data-theme が null か light）',
      ['null', 'light'].includes(await page.evaluate(() => String(document.documentElement.getAttribute('data-theme')))));
    check('ライトの本文背景が明色である', await page.evaluate(() => {
      const c = getComputedStyle(document.body);
      const m = c.backgroundColor.match(/rgba?\((\d+), (\d+), (\d+)/);
      if (!m) return false;
      const [r, g, b] = [Number(m[1]), Number(m[2]), Number(m[3])];
      return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.5;
    }));
    check('タイマー初期表示 25:00', (await timeText(page)) === '25:00', await timeText(page));
    check('フッターは説明 1 行のみ', await page.evaluate(() => {
      const text = document.querySelector('.site-footer')?.textContent ?? '';
      return text.includes('ホワイトノイズを用いたポモドーロタイマーです。')
        && !text.includes('夜から夜明けへ');
    }));
    check('「Dawn — 夜明け」の表示がない', await page.evaluate(() => (
      !document.body.innerText.includes('Dawn — 夜明け')
      && document.querySelector('.tag') === null
    )));
    check('ヘッダーが詰まっている（デスクトップ）', await page.evaluate(() => {
      const modes = document.querySelector('nav.modes');
      if (!modes) return false;
      // 変更前はモードタブの上端が 172px。詰めた後は 112px 前後（Web フォントの読み込みで前後する）。
      return modes.getBoundingClientRect().top < 130;
    }));
    check('時刻は tabular-nums', await page.evaluate(() => (
      getComputedStyle(document.querySelector('.time')).fontVariantNumeric.includes('tabular-nums')
    )));
    check('.time-value にフェードアニメーションが無い', await page.evaluate(() => (
      getComputedStyle(document.querySelector('.time-value')).animationName === 'none'
    )));
    check('待機中・Round 1 / 4 がある',
      (await statusLabel(page)) === '待機中'
      && (await page.locator('.round').innerText()).includes('Round 1 / 4'));
    check('モードタブ 3 つ（集中／短い休憩／長い休憩）',
      await page.locator('nav.modes button.mode').count() === 3
      && JSON.stringify(await page.locator('nav.modes button.mode').allInnerTexts())
        === JSON.stringify(['集中', '短い休憩', '長い休憩']));
    check('集中タブが初期選択（aria-pressed）',
      await page.locator('nav.modes button.mode').first().getAttribute('aria-pressed') === 'true');
    check('設定入力（音量 0.08 既定）がある',
      await page.locator('#volume').inputValue() === '0.08');

    console.log('--- モードタブの切り替え ---');
    // クリック直後の読み取りは React の再描画より先になることがあるため、
    // 期待する表示時間が現れるまで待ってから検査する。
    const expectTime = async (expected) => {
      await page.waitForFunction(
        (t) => document.querySelector('.time-value')?.textContent === t,
        expected,
        { timeout: 5000 },
      ).catch(() => {});
      check(`モードタブで ${expected} に切り替わる`, (await timeText(page)) === expected, await timeText(page));
    };
    await page.locator('nav.modes button.mode', { hasText: '短い休憩' }).click();
    await expectTime('05:00');
    await page.locator('nav.modes button.mode', { hasText: '長い休憩' }).click();
    await expectTime('15:00');
    await page.locator('nav.modes button.mode', { hasText: '集中' }).first().click();
    await expectTime('25:00');

    console.log('--- 開始／一時停止／再開／リセット ---');
    await page.locator('button.btn-primary').click();
    await page.waitForFunction(
      () => document.querySelector('.timer-label b')?.textContent === '集中中',
      undefined,
      { timeout: 5000 },
    );
    check('開始すると「集中中」になる', (await statusLabel(page)) === '集中中');
    check('開始ボタンが「一時停止」に変わる',
      (await page.locator('button.btn-primary').innerText()) === '一時停止');
    check('実行中はモードタブが操作不可（3 個あり全部 disabled）',
      await page.locator('nav.modes button.mode').count() === 3
      && await page.locator('nav.modes button.mode:enabled').count() === 0);
    await page.waitForFunction(
      (initial) => {
        const t = document.querySelector('.time-value')?.textContent ?? '';
        return /^\d{2}:\d{2}$/.test(t) && t !== initial;
      },
      '25:00',
      { timeout: 5000 },
    );
    check('タイマーが進む（25:00 から mm:ss で変化します）', true);
    await page.locator('button.btn-primary').click();
    check('一時停止すると「一時停止中」になる', (await statusLabel(page)) === '一時停止中');
    await page.locator('button.btn-primary').click();
    await page.waitForFunction(
      () => document.querySelector('.timer-label b')?.textContent === '集中中',
      undefined,
      { timeout: 5000 },
    );
    check('再開すると「集中中」に戻る', true);
    await page.locator('button.btn-secondary').click();
    check('リセットで待機中・25:00 に戻る',
      (await statusLabel(page)) === '待機中' && (await timeText(page)) === '25:00');
    check('リセット（待機状態）でモードタブが再び操作可能',
      await page.locator('nav.modes button.mode:enabled').count() === 3);

    console.log('--- スペースキーでの開始／一時停止 ---');
    await page.locator('h1').click(); // フォカスを非相互作用要素に（本体に）移す
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press('Space');
    await page.waitForFunction(
      () => document.querySelector('.timer-label b')?.textContent === '集中中',
      undefined,
      { timeout: 5000 },
    );
    check('スペースキーで開始できる', true);
    await page.keyboard.press('Space');
    await page.waitForFunction(
      () => document.querySelector('.timer-label b')?.textContent === '一時停止中',
      undefined,
      { timeout: 5000 },
    );
    check('スペースキーで一時停止できる', true);
    await page.locator('button.btn-secondary').click();
    await page.waitForFunction(
      () => document.querySelector('.timer-label b')?.textContent === '待機中'
        && !document.querySelector('#noise-minutes')?.disabled,
      undefined,
      { timeout: 5000 },
    );

    console.log('--- 待機中の設定変更が表示に追従する ---');
    await page.locator('#noise-minutes').fill('30');
    await page.locator('#noise-minutes').blur();
    await page.waitForFunction(
      () => document.querySelector('.time-value')?.textContent === '30:00',
      undefined,
      { timeout: 5000 },
    ).catch(() => {});
    check('ホワイトノイズ時間を 30 にすると集中の表示が 30:00 になる',
      (await timeText(page)) === '30:00', await timeText(page));
    await page.locator('#noise-minutes').fill('25');
    await page.locator('#noise-minutes').blur();
    await page.waitForFunction(
      () => document.querySelector('.time-value')?.textContent === '25:00',
      undefined,
      { timeout: 5000 },
    ).catch(() => {});
    check('25 に戻すと 25:00 になる', (await timeText(page)) === '25:00', await timeText(page));

    console.log('--- 長い休憩の設定 ---');
    check('長い休憩時間・間隔の入力がある（既定 15 分・4 ラウンド）',
      (await page.locator('#long-break-minutes').inputValue()) === '15'
      && (await page.locator('#long-break-interval').inputValue()) === '4');
    await page.locator('#long-break-minutes').fill('20');
    await page.locator('#long-break-minutes').blur();
    await page.locator('nav.modes button.mode', { hasText: '長い休憩' }).click();
    await expectTime('20:00');
    await page.locator('#long-break-minutes').fill('15');
    await page.locator('#long-break-minutes').blur();
    await expectTime('15:00');
    await page.locator('nav.modes button.mode', { hasText: '集中' }).first().click();
    await expectTime('25:00');
    await page.locator('button.btn-primary').click();
    await page.waitForFunction(
      () => document.querySelector('.timer-label b')?.textContent === '集中中',
      undefined,
      { timeout: 5000 },
    );
    check('実行中は長い休憩の入力が操作不可',
      await page.locator('#long-break-minutes').isDisabled()
      && await page.locator('#long-break-interval').isDisabled());
    await page.locator('button.btn-secondary').click();
    check('リセットで長い休憩の入力が再び操作可能',
      await page.locator('#long-break-minutes').isEnabled()
      && await page.locator('#long-break-interval').isEnabled());

    console.log('--- ちらつき防止とプログレスの連続移動 ---');
    await page.locator('#noise-minutes').fill('1');
    await page.locator('#noise-minutes').blur();
    await page.waitForFunction(
      () => document.querySelector('.time-value')?.textContent === '01:00',
      undefined,
      { timeout: 5000 },
    );
    await page.evaluate(() => {
      window.__timeNode = document.querySelector('.time-value');
    });
    await page.locator('button.btn-primary').click();
    await page.waitForFunction(
      () => document.querySelector('.time-value')?.textContent === '00:59',
      undefined,
      { timeout: 5000 },
    );
    check(
      '秒の変わり目で .time-value が再マウントされない',
      await page.evaluate(() => document.querySelector('.time-value') === window.__timeNode),
    );
    check('表示秒・プログレス・夜明けが同じ整数秒の進行率', await page.evaluate(() => {
      const text = document.querySelector('.time-value')?.textContent ?? '';
      const width = parseFloat(document.querySelector('.progress i')?.style.width ?? '');
      const opacity = parseFloat(document.querySelector('.dawn-sky')?.style.opacity ?? '');
      const expected = (60 - 59) / 60;
      return text === '00:59'
        && Number.isFinite(width)
        && Number.isFinite(opacity)
        && Math.abs(width / 100 - expected) < 1e-6
        && Math.abs(opacity - expected) < 1e-6;
    }));
    const barMotion = await page.evaluate(() => {
      const bar = getComputedStyle(document.querySelector('.progress i'));
      return {
        property: bar.transitionProperty,
        duration: bar.transitionDuration,
        timing: bar.transitionTimingFunction,
      };
    });
    check(
      'プログレスバーの transition は width 1s linear',
      barMotion.property === 'width'
        && (barMotion.duration === '1s' || barMotion.duration === '1.0s')
        && barMotion.timing === 'linear',
      JSON.stringify(barMotion),
    );
    const widths = await page.evaluate(async () => {
      const el = document.querySelector('.progress i');
      const samples = [];
      for (let i = 0; i < 4; i += 1) {
        samples.push(el.getBoundingClientRect().width);
        await new Promise((resolve) => setTimeout(resolve, 180));
      }
      return samples;
    });
    const widthSpan = Math.max(...widths) - Math.min(...widths);
    const widthIncreases = widths.filter((w, i) => i > 0 && w > widths[i - 1] + 0.3).length;
    check(
      '実行中は .progress i の幅が 1 秒以内に複数回変化する',
      widthSpan > 1 && widthIncreases >= 2,
      JSON.stringify(widths),
    );
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const reducedDuration = await page.evaluate(
      () => getComputedStyle(document.querySelector('.progress i')).transitionDuration,
    );
    check(
      'prefers-reduced-motion ではプログレスの transition を無効にする',
      reducedDuration === '0s',
      reducedDuration,
    );
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.locator('button.btn-secondary').click();
    await page.waitForFunction(
      () => !document.querySelector('#noise-minutes')?.disabled
        && document.querySelector('.timer-label b')?.textContent === '待機中',
      undefined,
      { timeout: 5000 },
    );
    await page.locator('#noise-minutes').fill('25');
    await page.locator('#noise-minutes').blur();
    await page.waitForFunction(
      () => {
        if (document.querySelector('.time-value')?.textContent !== '25:00') return false;
        // 保存は 300ms デバウンス。リロード前に 25 分が残っていないと、
        // サーバー HTML（25:00）とクライアント初期状態が食い違う。
        const raw = localStorage.getItem('white-loop-settings-v1');
        if (!raw) return false;
        try {
          return JSON.parse(raw).noiseMinutes === 25;
        } catch {
          return false;
        }
      },
      undefined,
      { timeout: 5000 },
    );

    console.log('--- テーマ切替と永続化 ---');
    // ハイドレーション完了前のクリックは無視され得るため、期待値の到達を待ってから検査する。
    const waitForTheme = (dark) => page.waitForFunction(
      (d) => {
        const t = document.documentElement.getAttribute('data-theme');
        return d ? t === 'dark' : t !== 'dark';
      },
      dark,
      { timeout: 5000 },
    ).catch(() => {});
    await page.locator('button.theme-toggle').click();
    await waitForTheme(true);
    check('トグルでダークになる',
      (await page.evaluate(() => document.documentElement.getAttribute('data-theme'))) === 'dark');
    check('localStorage にテーマが保存される',
      (await page.evaluate(() => localStorage.getItem('white-loop-theme'))) === 'dark');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForIslandHydration(page);
    check('リロード後にハイドレーション完了を待った', (await page.locator(HYDRATED).count()) === 1);
    check('リロード後もダークが復元される',
      (await page.evaluate(() => document.documentElement.getAttribute('data-theme'))) === 'dark');
    await page.locator('button.theme-toggle').click();
    await waitForTheme(false);
    check('再度トグルでライトに戻る',
      (await page.evaluate(() => document.documentElement.getAttribute('data-theme'))) !== 'dark');

    console.log('--- ヘッダーの高さ（モバイル 390px） ---');
    const mobileContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const mobilePage = await mobileContext.newPage();
    mobilePage.on('pageerror', (err) => pageErrors.push(err.message));
    await mobilePage.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
    await waitForIslandHydration(mobilePage);
    check('モバイルでも「Dawn — 夜明け」の表示がない', await mobilePage.evaluate(() => (
      !document.body.innerText.includes('Dawn — 夜明け')
    )));
    check('ヘッダーが詰まっている（モバイル）', await mobilePage.evaluate(() => {
      const modes = document.querySelector('nav.modes');
      if (!modes) return false;
      // 変更前はモードタブの上端が 140px。詰めた後は 92px 前後。
      return modes.getBoundingClientRect().top < 115;
    }));
    await mobileContext.close();

    console.log('--- 1 画面への収まり ---');
    // 中身がビューポートより短いとき scrollHeight は body の min-height: 100vh で
    // innerHeight と一致する。はみ出すと scrollHeight の方が大きくなる。
    const fitViewports = [
      { width: 1920, height: 1080, wholePage: true, minTime: 120, expectedColumns: 2 },
      { width: 1440, height: 900, wholePage: true, minTime: 64, expectedColumns: 3 },
      { width: 1366, height: 768, wholePage: true, minTime: 64, expectedColumns: 3, labelOneLine: true },
      { width: 390, height: 844, wholePage: false, minTime: 64, expectedColumns: 1 },
    ];
    const fitContext = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    const fitPage = await fitContext.newPage();
    fitPage.on('pageerror', (err) => pageErrors.push(err.message));
    try {
      for (const vp of fitViewports) {
        await fitPage.setViewportSize({ width: vp.width, height: vp.height });
        // 連続して開くと component JS の応答が一度遅れることがある。1 回だけ読み直す。
        let hydrated = false;
        let hydrationError;
        for (let attempt = 0; attempt < 2 && !hydrated; attempt += 1) {
          try {
            await fitPage.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
            await waitForIslandHydration(fitPage);
            hydrated = true;
          } catch (err) {
            hydrationError = err;
          }
        }
        if (!hydrated) throw hydrationError;
        await fitPage.evaluate(() => document.fonts.ready);
        const fit = await fitPage.evaluate(() => {
        const actions = document.querySelector('.actions')?.getBoundingClientRect();
        // 操作ボタン 2 個がそれぞれ表示され、ビューポート内に収まっていること。
        // 容器の矩形だけでは、display: none の容器が top=0・bottom=0 の
        // 0 サイズ矩形を返して素通りしてしまうため、ボタン単位で判定する。
        const buttons = [...document.querySelectorAll('.actions button')];
        const actionsVisible = buttons.length === 2 && buttons.every((button) => {
          const rect = button.getBoundingClientRect();
          const style = getComputedStyle(button);
          return (
            style.visibility === 'visible'
            && rect.width > 0
            && rect.height > 0
            && rect.top >= 0
            && rect.bottom <= window.innerHeight
            && rect.left >= 0
            && rect.right <= window.innerWidth
          );
        });
        const time = document.querySelector('.time');
        const label = document.querySelector('label[for="long-break-interval"]');
        // 折り返しの有無は、ラベルの高さを 1 行の高さで割って数える。
        // getClientRects() は描画フラグメントを数えるため、1 行でも
        // フォント次第で複数になることがある。
        let labelLines = 0;
        if (label) {
          const lineHeight = parseFloat(getComputedStyle(label).lineHeight);
          labelLines = Math.round(label.getBoundingClientRect().height / lineHeight);
        }
        const columns = getComputedStyle(document.querySelector('.grid'))
          .gridTemplateColumns.split(' ')
          .filter(Boolean).length;
          return {
            scrollHeight: document.documentElement.scrollHeight,
            innerHeight: window.innerHeight,
            actionsTop: actions ? actions.top : null,
            actionsBottom: actions ? actions.bottom : null,
            actionsVisible,
            timeFont: time ? parseFloat(getComputedStyle(time).fontSize) : 0,
            labelLines,
            columns,
          };
        });
        const name = `${vp.width}×${vp.height}`;
        if (vp.wholePage) {
          check(
            `${name} でページ全体がスクロールなしに収まる`,
            fit.scrollHeight <= fit.innerHeight,
            `scrollHeight=${fit.scrollHeight} innerHeight=${fit.innerHeight}`,
          );
        }
        check(
          `${name} で操作ボタンがスクロールなしで見える`,
          fit.actionsVisible === true,
          `actions ${fit.actionsTop}–${fit.actionsBottom} viewport ${fit.innerHeight} buttonsVisible=${fit.actionsVisible}`,
        );
        check(
          `${name} の時刻は ${vp.minTime}px 以上`,
          fit.timeFont >= vp.minTime,
          `${fit.timeFont}px`,
        );
        if (vp.labelOneLine) {
          check(
            `${name} で「長い休憩の間隔（ラウンド）」が折り返さない`,
            fit.labelLines === 1,
            `lines=${fit.labelLines}`,
          );
        }
        check(
          `${name} では設定グリッドが ${vp.expectedColumns} 列`,
          fit.columns === vp.expectedColumns,
          `columns=${fit.columns}`,
        );
      }
    } finally {
      await fitContext.close();
    }

    check('ページエラーがない', pageErrors.length === 0, pageErrors.join(' | '));

    await context.close();
  } finally {
    if (browser) await browser.close();
    preview.kill('SIGTERM');
    stopPreview();
  }
}

try {
  await run();
} catch (err) {
  failed += 1;
  console.log(`FAIL ブラウザテストの実行: ${err && err.stack ? err.stack : err}`);
}
console.log('');
console.log(`ブラウザテスト: ${passed} 件成功、${failed} 件失敗`);
process.exit(failed > 0 ? 1 : 0);
