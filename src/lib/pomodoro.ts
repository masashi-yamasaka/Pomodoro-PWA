// タイマーの純粋ロジック（UI 非依存）。テスト（scripts/test.mjs）から直接利用する。

export type TimerMode = 'focus' | 'short' | 'long';

export type ModeSettings = {
  noiseMinutes: number;
  silentMinutes: number;
  totalRounds: number;
  volume: number;
  longBreakMinutes: number;
  longBreakInterval: number;
};

export const LONG_BREAK_MINUTES = 15;

export const MODE_LABELS: Record<TimerMode, string> = {
  focus: '集中',
  short: '短い休憩',
  long: '長い休憩',
};

export function formatTime(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

/** モードに対応する秒数を返す。集中=ホワイトノイズ時間、短い休憩=無音時間、長い休憩=設定した長い休憩時間。 */
export function modeDurationSeconds(mode: TimerMode, settings: ModeSettings): number {
  switch (mode) {
    case 'focus':
      return settings.noiseMinutes * 60;
    case 'short':
      return settings.silentMinutes * 60;
    case 'long':
      return settings.longBreakMinutes * 60;
  }
}

/**
 * 集中ラウンド完了後の遷移を決める。完了ラウンド数が間隔の倍数なら長い休憩、
 * 最終ラウンドなら終了、それ以外は短い休憩。最終ラウンドが間隔の倍数のときは
 * 長い休憩を取ってから終了する（Issue #11 の仕様例に合わせる）。
 * 完了ラウンド数が総ラウンド数を上回っている場合（一時停止中に繰り返し回数を
 * 減らした場合）は、倍数判定より先に終了を返す。
 */
export function breakAfterFocus(
  completedRound: number,
  totalRounds: number,
  longBreakInterval: number,
): 'short' | 'long' | 'complete' {
  if (completedRound > totalRounds) {
    return 'complete';
  }
  if (completedRound % Math.max(1, longBreakInterval) === 0) {
    return 'long';
  }
  if (completedRound >= totalRounds) {
    return 'complete';
  }
  return 'short';
}

/** タイマーの残り秒から進行率（0〜1）を求める。合計秒数が 0 のときは 0 を返す。 */
export function progressRatio(totalSeconds: number, remainingSeconds: number): number {
  if (totalSeconds <= 0) {
    return 0;
  }
  return Math.min(1, Math.max(0, (totalSeconds - remainingSeconds) / totalSeconds));
}