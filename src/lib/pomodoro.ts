// タイマーの純粋ロジック（UI 非依存）。テスト（scripts/test.mjs）から直接利用する。

export type TimerMode = 'focus' | 'short' | 'long';

export type ModeSettings = {
  noiseMinutes: number;
  silentMinutes: number;
  totalRounds: number;
  volume: number;
  longBreakMinutes: number;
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

/** モードに対応する秒数を返す。集中=ホワイトノイズ時間、短い休憩=無音時間、長い休憩=15分。 */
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

/** タイマーの残り秒から進行率（0〜1）を求める。合計秒数が 0 のときは 0 を返す。 */
export function progressRatio(totalSeconds: number, remainingSeconds: number): number {
  if (totalSeconds <= 0) {
    return 0;
  }
  return Math.min(1, Math.max(0, (totalSeconds - remainingSeconds) / totalSeconds));
}