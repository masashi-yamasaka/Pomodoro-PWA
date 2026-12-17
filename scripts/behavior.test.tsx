/**
 * タイマー本体の振る舞いテスト（vitest + jsdom + Testing Library）。
 * 実行: node_modules/.bin/vitest run（scripts/test.mjs から呼び出される）
 *
 * 検証する振る舞い:
 * - 初期表示（25:00、Round 1 / 4、待機中）
 * - モードタブで 05:00 / 15:00 に切り替わること
 * - 開始 → ラウンド進行（集中 → 休憩 → 次ラウンド）→ 最終ラウンドで完了
 * - 一時停止／再開／リセット
 * - 手動休憩（長い休憩）はホワイトノイズを流さず、ラウンドを進めずに待機へ戻る
 * - 長い休憩時間・間隔の入力と、自動進行での長い休憩への遷移（短い休憩との区別を含む）
 * - 設定の localStorage 保存（デバウンス後）
 * - スペースキーでの開始／一時停止
 * - data-hydrated はサーバー描画に無く、マウント後に付く
 * - フッターは説明 1 行のみ
 * - 秒の変わり目でも時刻要素を再マウントしない
 * - 進行率と夜明けの不透明度は整数秒に同期し、250ms だけでは更新しない
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import PomodoroTimer from '../src/components/PomodoroTimer';
import * as whiteNoise from '../src/lib/whiteNoise';

vi.mock('../src/lib/gtm', () => ({
  pushDataLayerEvent: vi.fn(),
}));

vi.mock('../src/lib/whiteNoise', () => ({
  startWhiteNoise: vi.fn(),
  stopWhiteNoise: vi.fn(),
  setWhiteNoiseVolume: vi.fn(),
}));

function getTimeText(): string {
  const el = document.querySelector('.time-value');
  return el?.textContent ?? '';
}

function getRoundText(): string {
  const el = document.querySelector('.round');
  return el?.textContent ?? '';
}

function getPrimaryButtonText(): string {
  return screen.getByRole('button', { name: /開始|一時停止|再開/ }).textContent ?? '';
}

function getProgressWidthPercent(): number {
  const el = document.querySelector('.progress i') as HTMLElement | null;
  return parseFloat(el?.style.width ?? '');
}

function getDawnOpacity(): number {
  const el = document.querySelector('.dawn-sky') as HTMLElement | null;
  return parseFloat(el?.style.opacity ?? '');
}

function clickMode(label: string): void {
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${label}$`) }));
}

/** 秒数を進める（インターバルは 250ms 間隔）。 */
function advance(seconds: number): void {
  act(() => {
    vi.advanceTimersByTime(seconds * 1000);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  window.localStorage.clear();
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('初期表示', () => {
  it('25:00 から始まり、Round 1 / 4、待機中と表示する', () => {
    render(<PomodoroTimer />);
    expect(getTimeText()).toBe('25:00');
    expect(getRoundText()).toContain('Round 1 / 4');
    expect(document.body.textContent).toContain('待機中');
    expect(getPrimaryButtonText()).toBe('開始');
  });

  it('フッターは説明を 1 行だけ出す', () => {
    render(<PomodoroTimer />);
    expect(document.body.textContent).toContain('ホワイトノイズを用いたポモドーロタイマーです。');
    expect(document.body.textContent).not.toContain('夜から夜明けへ');
  });

  it('data-hydrated はサーバー描画には無く、マウント後の effect で付く', () => {
    const html = renderToString(<PomodoroTimer />);
    expect(html).not.toContain('data-hydrated');

    render(<PomodoroTimer />);
    expect(document.querySelector('.wrap')?.getAttribute('data-hydrated')).toBe('true');
  });
});

describe('モードタブ', () => {
  it('短い休憩で 05:00、長い休憩で 15:00 に切り替わる', () => {
    render(<PomodoroTimer />);
    expect(getTimeText()).toBe('25:00');

    clickMode('短い休憩');
    expect(getTimeText()).toBe('05:00');

    clickMode('長い休憩');
    expect(getTimeText()).toBe('15:00');

    clickMode('集中');
    expect(getTimeText()).toBe('25:00');
  });

  it('実行中はモードタブが操作できない', () => {
    render(<PomodoroTimer />);
    fireEvent.click(screen.getByRole('button', { name: '開始' }));

    expect((screen.getByRole('button', { name: '短い休憩' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('集中セッションの進行', () => {
  beforeEach(() => {
    // ラウンド進行を短く検証するため、1分/1分/2ラウンドに設定する。
    window.localStorage.setItem(
      'white-loop-settings-v1',
      JSON.stringify({ noiseMinutes: 1, silentMinutes: 1, totalRounds: 2, volume: 0.08 }),
    );
  });

  it('集中が終了すると休憩に入り、休憩終了で次ラウンドの集中に進む', () => {
    render(<PomodoroTimer />);
    expect(getTimeText()).toBe('01:00');

    fireEvent.click(screen.getByRole('button', { name: '開始' }));
    expect(whiteNoise.startWhiteNoise).toHaveBeenCalledTimes(1);
    expect(getPrimaryButtonText()).toBe('一時停止');
    expect(document.body.textContent).toContain('集中中');

    // 集中 1 分が終了 → 休憩開始
    advance(60);
    expect(getRoundText()).toContain('Round 1 / 2');
    expect(document.body.textContent).toContain('休憩中');

    // 休憩 1 分が終了 → ラウンド 2 の集中開始
    advance(60);
    expect(getRoundText()).toContain('Round 2 / 2');
    expect(document.body.textContent).toContain('集中中');

    // 最終ラウンドの集中が終了 → 待機へ戻る（休憩はスキップ）
    advance(60);
    expect(getTimeText()).toBe('01:00');
    expect(getRoundText()).toContain('Round 1 / 2');
    expect(document.body.textContent).toContain('待機中');
  });

  it('一時停止中は残りが減らず、再開すると進む', () => {
    render(<PomodoroTimer />);
    fireEvent.click(screen.getByRole('button', { name: '開始' }));
    advance(10);

    fireEvent.click(screen.getByRole('button', { name: '一時停止' }));
    expect(document.body.textContent).toContain('一時停止中');
    expect(getPrimaryButtonText()).toBe('再開');
    expect(whiteNoise.stopWhiteNoise).toHaveBeenCalled();

    const frozen = getTimeText();
    advance(30);
    expect(getTimeText()).toBe(frozen);

    fireEvent.click(screen.getByRole('button', { name: '再開' }));
    advance(60);
    expect(document.body.textContent).toContain('休憩中');
  });

  it('秒の変わり目でも時刻の要素を再マウントしない', () => {
    render(<PomodoroTimer />);
    const el = document.querySelector('.time-value');
    fireEvent.click(screen.getByRole('button', { name: '開始' }));
    advance(2);
    expect(getTimeText()).toBe('00:58');
    expect(document.querySelector('.time-value')).toBe(el);
  });

  it('進行率と夜明けの不透明度は整数秒に同期し、250ms だけでは更新しない', () => {
    render(<PomodoroTimer />);
    fireEvent.click(screen.getByRole('button', { name: '開始' }));

    expect(getTimeText()).toBe('01:00');
    expect(getProgressWidthPercent()).toBe(0);
    expect(getDawnOpacity()).toBe(0);

    advance(0.25);
    expect(getTimeText()).toBe('01:00');
    expect(getProgressWidthPercent()).toBe(0);
    expect(getDawnOpacity()).toBe(0);

    advance(0.75);
    expect(getTimeText()).toBe('00:59');
    const ratio = (60 - 59) / 60;
    expect(getProgressWidthPercent()).toBeCloseTo(ratio * 100, 5);
    expect(getDawnOpacity()).toBeCloseTo(ratio, 5);
  });

  it('リセットで待機状態に戻り、ホワイトノイズを止める', () => {
    render(<PomodoroTimer />);
    fireEvent.click(screen.getByRole('button', { name: '開始' }));
    advance(10);

    fireEvent.click(screen.getByRole('button', { name: 'リセット' }));
    expect(getTimeText()).toBe('01:00');
    expect(getRoundText()).toContain('Round 1 / 2');
    expect(getPrimaryButtonText()).toBe('開始');
    expect(whiteNoise.stopWhiteNoise).toHaveBeenCalled();
  });
});

describe('手動の休憩モード', () => {
  it('長い休憩を開始してもホワイトノイズを流さず、終了時にラウンドを進めずに待機へ戻る', () => {
    render(<PomodoroTimer />);
    clickMode('長い休憩');
    expect(getTimeText()).toBe('15:00');

    fireEvent.click(screen.getByRole('button', { name: '開始' }));
    expect(whiteNoise.startWhiteNoise).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('休憩中');

    advance(15 * 60);
    expect(getTimeText()).toBe('15:00');
    expect(getRoundText()).toContain('Round 1 / 4');
    expect(document.body.textContent).toContain('待機中');
    expect(whiteNoise.startWhiteNoise).not.toHaveBeenCalled();
  });
});

describe('長い休憩の設定と自動遷移', () => {
  it('長い休憩時間の入力を変えると、長い休憩タブの表示が追従する', () => {
    render(<PomodoroTimer />);
    const input = screen.getByLabelText('長い休憩時間（分）') as HTMLInputElement;
    expect(input.value).toBe('15');

    fireEvent.change(input, { target: { value: '20' } });
    clickMode('長い休憩');
    expect(getTimeText()).toBe('20:00');

    fireEvent.change(input, { target: { value: '15' } });
    expect(getTimeText()).toBe('15:00');
  });

  it('間隔 1・2 ラウンドでは集中のたびに長い休憩に入り、最終ラウンドの長い休憩後に完了する', () => {
    // 短い休憩 1 分・長い休憩 2 分と長さを変え、長い休憩の秒数が設定どおりか検証する。
    window.localStorage.setItem(
      'white-loop-settings-v1',
      JSON.stringify({ noiseMinutes: 1, silentMinutes: 1, totalRounds: 2, volume: 0.08, longBreakMinutes: 2, longBreakInterval: 1 }),
    );
    render(<PomodoroTimer />);
    fireEvent.click(screen.getByRole('button', { name: '開始' }));

    // ラウンド 1 の集中が終了 → 長い休憩（1 % 1 === 0）、2 分から始まる
    advance(60);
    expect(getRoundText()).toContain('Round 1 / 2');
    expect(document.body.textContent).toContain('長い休憩中');
    expect(getTimeText()).toBe('02:00');

    // 60 秒経ってもまだ長い休憩中（短い休憩の 1 分では終わらない）
    advance(60);
    expect(document.body.textContent).toContain('長い休憩中');
    expect(getTimeText()).toBe('01:00');

    // 長い休憩が終了 → ラウンド 2 の集中に進む
    advance(60);
    expect(getRoundText()).toContain('Round 2 / 2');
    expect(document.body.textContent).toContain('集中中');
    expect(whiteNoise.startWhiteNoise).toHaveBeenCalledTimes(2);

    // ラウンド 2 の集中が終了 → 長い休憩（最終ラウンド）→ 終了
    advance(60);
    expect(document.body.textContent).toContain('長い休憩中');
    expect(getTimeText()).toBe('02:00');
    advance(120);
    expect(getRoundText()).toContain('Round 1 / 2');
    expect(document.body.textContent).toContain('待機中');
  });

  it('間隔 2・3 ラウンドでは短い休憩と長い休憩が区別され、最終ラウンドは休憩なしで完了する', () => {
    // 短い休憩 1 分・長い休憩 2 分と長さを変え、長い休憩の秒数が設定どおりか検証する。
    window.localStorage.setItem(
      'white-loop-settings-v1',
      JSON.stringify({ noiseMinutes: 1, silentMinutes: 1, totalRounds: 3, volume: 0.08, longBreakMinutes: 2, longBreakInterval: 2 }),
    );
    render(<PomodoroTimer />);
    fireEvent.click(screen.getByRole('button', { name: '開始' }));

    // ラウンド 1 の集中が終了 → 短い休憩（1 % 2 !== 0）、1 分
    advance(60);
    expect(document.body.textContent).toContain('短い休憩中');
    expect(document.body.textContent).not.toContain('長い休憩中');
    expect(getTimeText()).toBe('01:00');

    // 短い休憩が終了 → ラウンド 2 の集中
    advance(60);
    expect(getRoundText()).toContain('Round 2 / 3');
    expect(document.body.textContent).toContain('集中中');

    // ラウンド 2 の集中が終了 → 長い休憩（2 % 2 === 0）、2 分から始まる
    advance(60);
    expect(document.body.textContent).toContain('長い休憩中');
    expect(getTimeText()).toBe('02:00');

    // 60 秒経ってもまだ長い休憩中
    advance(60);
    expect(document.body.textContent).toContain('長い休憩中');
    expect(getTimeText()).toBe('01:00');

    // 長い休憩が終了 → ラウンド 3 の集中
    advance(60);
    expect(getRoundText()).toContain('Round 3 / 3');

    // ラウンド 3 の集中が終了 → 休憩なしで完了（3 % 2 !== 0 かつ最終ラウンド）
    advance(60);
    expect(getRoundText()).toContain('Round 1 / 3');
    expect(document.body.textContent).toContain('待機中');
  });

  it('長い休憩時間と間隔の変更は localStorage へ保存される', () => {
    render(<PomodoroTimer />);
    const minutesInput = screen.getByLabelText('長い休憩時間（分）') as HTMLInputElement;
    const intervalInput = screen.getByLabelText('長い休憩の間隔（ラウンド）') as HTMLInputElement;
    expect(minutesInput.value).toBe('15');
    expect(intervalInput.value).toBe('4');

    fireEvent.change(minutesInput, { target: { value: '20' } });
    fireEvent.change(intervalInput, { target: { value: '2' } });
    act(() => {
      vi.advanceTimersByTime(400);
    });

    const saved = JSON.parse(window.localStorage.getItem('white-loop-settings-v1') ?? '{}');
    expect(saved.longBreakMinutes).toBe(20);
    expect(saved.longBreakInterval).toBe(2);
  });

  it('間隔の小数値は整数に丸めて表示する', () => {
    window.localStorage.setItem(
      'white-loop-settings-v1',
      JSON.stringify({ noiseMinutes: 25, silentMinutes: 5, totalRounds: 4, volume: 0.08, longBreakMinutes: 15, longBreakInterval: 2.5 }),
    );
    render(<PomodoroTimer />);
    expect((screen.getByLabelText('長い休憩の間隔（ラウンド）') as HTMLInputElement).value).toBe('3');
  });

  it('間隔の欠落・範囲外は既定値・下限に正規化される', () => {
    window.localStorage.setItem(
      'white-loop-settings-v1',
      JSON.stringify({ noiseMinutes: 25, silentMinutes: 5, totalRounds: 4, volume: 0.08, longBreakMinutes: 15 }),
    );
    render(<PomodoroTimer />);
    expect((screen.getByLabelText('長い休憩の間隔（ラウンド）') as HTMLInputElement).value).toBe('4');
    cleanup();

    window.localStorage.setItem(
      'white-loop-settings-v1',
      JSON.stringify({ noiseMinutes: 25, silentMinutes: 5, totalRounds: 4, volume: 0.08, longBreakMinutes: 15, longBreakInterval: 0 }),
    );
    render(<PomodoroTimer />);
    expect((screen.getByLabelText('長い休憩の間隔（ラウンド）') as HTMLInputElement).value).toBe('1');
  });

  it('実行中は長い休憩の入力が操作できない', () => {
    render(<PomodoroTimer />);
    fireEvent.click(screen.getByRole('button', { name: '開始' }));

    expect((screen.getByLabelText('長い休憩時間（分）') as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByLabelText('長い休憩の間隔（ラウンド）') as HTMLInputElement).disabled).toBe(true);
  });
});

describe('設定の永続化', () => {
  it('ホワイトノイズ時間を変更するとデバウンス後に localStorage へ保存される', () => {
    render(<PomodoroTimer />);
    const input = screen.getByLabelText('ホワイトノイズ時間（分）') as HTMLInputElement;

    fireEvent.change(input, { target: { value: '30' } });
    expect(window.localStorage.getItem('white-loop-settings-v1')).toBeNull();

    act(() => {
      vi.advanceTimersByTime(400);
    });

    const saved = JSON.parse(window.localStorage.getItem('white-loop-settings-v1') ?? '{}');
    expect(saved.noiseMinutes).toBe(30);
    // 待機中は設定変更が残り時間に追従する
    expect(getTimeText()).toBe('30:00');
  });
});

describe('キーボード操作', () => {
  it('スペースキーで開始／一時停止できる', () => {
    render(<PomodoroTimer />);

    fireEvent.keyDown(window, { code: 'Space', key: ' ' });
    expect(getPrimaryButtonText()).toBe('一時停止');

    fireEvent.keyDown(window, { code: 'Space', key: ' ' });
    expect(getPrimaryButtonText()).toBe('再開');
  });
});