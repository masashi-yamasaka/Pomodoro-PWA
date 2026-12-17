import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { pushDataLayerEvent } from '../lib/gtm';
import { setWhiteNoiseVolume, startWhiteNoise, stopWhiteNoise } from '../lib/whiteNoise';
import {
  breakAfterFocus,
  formatTime,
  modeDurationSeconds,
  progressRatio,
  MODE_LABELS,
  LONG_BREAK_MINUTES,
  type TimerMode,
} from '../lib/pomodoro';

type SessionPhase = 'noise' | 'silent';
type TimerStatus = 'idle' | 'running' | 'paused';
type ActiveStatus = Exclude<TimerStatus, 'idle'>;

type TimerState =
  | { status: 'idle'; phase: 'noise' }
  | { status: ActiveStatus; phase: SessionPhase };

type Settings = {
  noiseMinutes: number;
  silentMinutes: number;
  totalRounds: number;
  volume: number;
  longBreakMinutes: number;
  longBreakInterval: number;
};

const SETTINGS_KEY = 'white-loop-settings-v1';
const DEFAULT_VOLUME = 0.08;
const MAX_VOLUME = 0.35;
const MAX_MINUTES = 180;
const MIN_MINUTES = 1;
const SAVE_DEBOUNCE_MS = 300;
const defaultSettings: Settings = {
  noiseMinutes: 25,
  silentMinutes: 5,
  totalRounds: 4,
  volume: DEFAULT_VOLUME,
  longBreakMinutes: LONG_BREAK_MINUTES,
  longBreakInterval: 4,
};

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) {
    return fallback;
  }

  return Math.min(max, Math.max(min, n));
}

function normalizeSettings(settings: Partial<Settings>): Settings {
  return {
    noiseMinutes: clamp(settings.noiseMinutes, MIN_MINUTES, MAX_MINUTES, defaultSettings.noiseMinutes),
    silentMinutes: clamp(settings.silentMinutes, MIN_MINUTES, MAX_MINUTES, defaultSettings.silentMinutes),
    totalRounds: clamp(settings.totalRounds, 1, 99, defaultSettings.totalRounds),
    volume: clamp(settings.volume, 0, MAX_VOLUME, defaultSettings.volume),
    longBreakMinutes: clamp(settings.longBreakMinutes, MIN_MINUTES, MAX_MINUTES, defaultSettings.longBreakMinutes),
    // 間隔は整数でなければ剰余の意味が変わるため、丸めてから保持する。
    longBreakInterval: Math.round(clamp(settings.longBreakInterval, 1, 99, defaultSettings.longBreakInterval)),
  };
}

function loadSettings(): Settings {
  if (typeof window === 'undefined') {
    return defaultSettings;
  }

  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (!raw) {
      return defaultSettings;
    }

    const parsed = JSON.parse(raw) as Partial<Settings>;

    return normalizeSettings(parsed);
  } catch {
    return defaultSettings;
  }
}

function saveSettings(settings: Settings): void {
  if (typeof window === 'undefined') {
    return;
  }

  window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

function getStatusLabel(state: TimerState, activeMode: TimerMode): string {
  switch (state.status) {
    case 'idle':
      return '待機中';
    case 'paused':
      return '一時停止中';
    case 'running':
      if (state.phase === 'noise') return '集中中';
      return activeMode === 'long' ? '長い休憩中' : '短い休憩中';
  }
}

function getHint(state: TimerState, activeMode: TimerMode): string {
  switch (state.status) {
    case 'idle':
      return '作業セッションを開始できます。';
    case 'paused':
      return state.phase === 'noise'
        ? '作業セッションを一時停止しています。'
        : '休憩セッションを一時停止しています。';
    case 'running':
      if (state.phase === 'noise') return '集中しています。';
      return activeMode === 'long' ? '長い休憩セッション中です。' : '短い休憩セッション中です。';
  }
}

export default function PomodoroTimer() {
  const [settings, setSettings] = useState<Settings>(() => loadSettings());

  const [timerState, setTimerState] = useState<TimerState>({
    phase: 'noise',
    status: 'idle',
  });
  const [currentRound, setCurrentRound] = useState(1);
  const [remainingSeconds, setRemainingSeconds] = useState(() => settings.noiseMinutes * 60);
  // 待機中に表示しているモード。モードタブで切り替える。
  const [idleMode, setIdleMode] = useState<TimerMode>('focus');
  // 実行中・一時停止中のモード。長い休憩の表示と進捗率の計算に使う。
  const [activeTimerMode, setActiveTimerMode] = useState<TimerMode>('focus');

  const intervalRef = useRef<number | null>(null);
  const phaseEndAtRef = useRef<number | null>(null);
  // 手動で選んだ休憩モードのカウントダウン中かどうか（終了時にラウンドを進めず待機へ戻すため）。
  const manualBreakRef = useRef(false);
  // ブラウザテストがクリック前に待つ印。SSR には出さず、コミット後の effect で付ける。
  const rootRef = useRef<HTMLDivElement>(null);

  const isRunning = timerState.status === 'running';
  const isIdle = timerState.status === 'idle';

  // タブの現在地。待機中は選択モード、実行中は実際のモードに追従する。
  const activeMode: TimerMode = isIdle ? idleMode : activeTimerMode;

  const statusLabel = getStatusLabel(timerState, activeMode);
  const hint = getHint(timerState, activeMode);

  const timeText = useMemo(() => formatTime(remainingSeconds), [remainingSeconds]);

  // 現在のモードの合計秒数（進行率・夜明けグラデーションの計算に使う）。
  const totalSeconds = modeDurationSeconds(activeMode, settings);
  const progress = progressRatio(totalSeconds, remainingSeconds);
  // 夜明けのグラデーション: 集中は進行に合わせて明るく、休憩時は落ち着かせる。
  const dawnOpacity = activeMode === 'focus' ? progress : progress * 0.25;

  function completeTimer() {
    pushDataLayerEvent('pomodoro_complete', {
      totalRounds: settings.totalRounds,
    });
    setTimerState({
      phase: 'noise',
      status: 'idle',
    });
    setIdleMode('focus');
    setCurrentRound(1);
    setActiveTimerMode('focus');
    phaseEndAtRef.current = null;
    manualBreakRef.current = false;
    setRemainingSeconds(settings.noiseMinutes * 60);
    stopWhiteNoise();
  }

  function switchToSilentPhase() {
    pushDataLayerEvent('pomodoro_break_start', {
      round: currentRound,
      phase: 'silent',
      totalRounds: settings.totalRounds,
      noiseMinutes: settings.noiseMinutes,
      silentMinutes: settings.silentMinutes,
    });
    setTimerState({
      phase: 'silent',
      status: 'running',
    });
    setActiveTimerMode('short');
    setRemainingSeconds(settings.silentMinutes * 60);
    phaseEndAtRef.current = Date.now() + settings.silentMinutes * 60 * 1000;
  }

  function switchToLongBreakPhase() {
    pushDataLayerEvent('pomodoro_break_start', {
      round: currentRound,
      phase: 'long',
      totalRounds: settings.totalRounds,
      noiseMinutes: settings.noiseMinutes,
      longBreakMinutes: settings.longBreakMinutes,
    });
    setTimerState({
      phase: 'silent',
      status: 'running',
    });
    setActiveTimerMode('long');
    setRemainingSeconds(settings.longBreakMinutes * 60);
    phaseEndAtRef.current = Date.now() + settings.longBreakMinutes * 60 * 1000;
  }

  function switchToNoisePhase(nextRound: number) {
    pushDataLayerEvent('pomodoro_round_start', {
      round: nextRound,
      phase: 'noise',
      totalRounds: settings.totalRounds,
      noiseMinutes: settings.noiseMinutes,
      silentMinutes: settings.silentMinutes,
    });
    setCurrentRound(nextRound);
    setTimerState({
      phase: 'noise',
      status: 'running',
    });
    setActiveTimerMode('focus');
    setRemainingSeconds(settings.noiseMinutes * 60);
    phaseEndAtRef.current = Date.now() + settings.noiseMinutes * 60 * 1000;
    startWhiteNoise(settings.volume);
  }

  // 手動で選んだ休憩モードのカウントダウン終了時。ラウンドは進めず待機へ戻す。
  function completeManualBreak() {
    setTimerState({
      phase: 'noise',
      status: 'idle',
    });
    manualBreakRef.current = false;
    setRemainingSeconds(modeDurationSeconds(idleMode, settings));
    stopWhiteNoise();
  }

  function updateSettings(patch: Partial<Settings>) {
    setSettings((prev) => normalizeSettings({
      ...prev,
      ...patch,
    }));
  }

  useEffect(() => {
    // イベントハンドラはコミット時に付く。この印はそれより後に付くので、
    // サーバー描画だけの HTML とハイドレーション完了を区別できる。
    rootRef.current?.setAttribute('data-hydrated', 'true');
  }, []);

  useEffect(() => {
    const timeoutId = window.setTimeout(() => {
      saveSettings(settings);
    }, SAVE_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [settings]);

  useEffect(() => {
    if (isRunning && timerState.phase === 'noise') {
      setWhiteNoiseVolume(settings.volume);
    }
  }, [isRunning, timerState.phase, settings.volume]);

  useEffect(() => {
    if (timerState.status !== 'idle') return;

    setRemainingSeconds(modeDurationSeconds(idleMode, settings));
  }, [settings.noiseMinutes, settings.silentMinutes, settings.longBreakMinutes, idleMode, timerState.status]);

  useEffect(() => {
    if (!isRunning) {
      if (intervalRef.current !== null) {
        window.clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
      return;
    }

    const tick = () => {
      const endAt = phaseEndAtRef.current;
      if (!endAt) return;

      const nextRemaining = Math.max(0, Math.ceil((endAt - Date.now()) / 1000));
      setRemainingSeconds(nextRemaining);

      if (nextRemaining > 0) return;

      // 手動休憩モードの終了
      if (manualBreakRef.current) {
        completeManualBreak();
        return;
      }

      if (timerState.phase === 'noise') {
        stopWhiteNoise();
        // 完了ラウンド数が間隔の倍数なら長い休憩へ、最終ラウンドなら終了、
        // それ以外は短い休憩へ。最終ラウンドが間隔の倍数のときは長い休憩を
        // 取ってから終了する（休憩終了時の完了判定は silent 側で行う）。
        const next = breakAfterFocus(currentRound, settings.totalRounds, settings.longBreakInterval);
        if (next === 'long') {
          switchToLongBreakPhase();
          return;
        }
        if (next === 'complete') {
          completeTimer();
          return;
        }
        switchToSilentPhase();
        return;
      }

      if (timerState.phase === 'silent') {
        if (currentRound >= settings.totalRounds) {
          completeTimer();
          return;
        }

        const nextRound = currentRound + 1;
        switchToNoisePhase(nextRound);
      }
    };

    intervalRef.current = window.setInterval(tick, 250);
    tick();

    return () => {
      if (intervalRef.current !== null) {
        window.clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    };
  }, [isRunning, timerState.phase, currentRound, settings, idleMode]);

  useEffect(() => {
    return () => {
      if (intervalRef.current !== null) {
        window.clearInterval(intervalRef.current);
      }
      stopWhiteNoise();
    };
  }, []);

  const handleStart = useCallback(() => {
    if (isRunning) return;

    if (timerState.status === 'idle') {
      if (idleMode === 'focus') {
        const nextRemaining = settings.noiseMinutes * 60;
        pushDataLayerEvent('pomodoro_start', {
          round: currentRound,
          phase: 'noise',
          totalRounds: settings.totalRounds,
          noiseMinutes: settings.noiseMinutes,
          silentMinutes: settings.silentMinutes,
          volume: settings.volume,
        });
        setTimerState({
          phase: 'noise',
          status: 'running',
        });
        setActiveTimerMode('focus');
        setRemainingSeconds(nextRemaining);
        phaseEndAtRef.current = Date.now() + nextRemaining * 1000;
        startWhiteNoise(settings.volume);
        return;
      }

      // 手動の休憩モード（短い休憩・長い休憩）。ホワイトノイズは流さない。
      const nextRemaining = modeDurationSeconds(idleMode, settings);
      manualBreakRef.current = true;
      setTimerState({
        phase: 'silent',
        status: 'running',
      });
      setActiveTimerMode(idleMode);
      setRemainingSeconds(nextRemaining);
      phaseEndAtRef.current = Date.now() + nextRemaining * 1000;
      return;
    }

    if (timerState.status === 'paused' && timerState.phase === 'noise') {
      pushDataLayerEvent('pomodoro_resume', {
        round: currentRound,
        phase: timerState.phase,
        remainingSeconds,
        totalRounds: settings.totalRounds,
        noiseMinutes: settings.noiseMinutes,
        silentMinutes: settings.silentMinutes,
      });
      phaseEndAtRef.current = Date.now() + remainingSeconds * 1000;
      setTimerState({
        phase: 'noise',
        status: 'running',
      });
      startWhiteNoise(settings.volume);
      return;
    }

    if (timerState.status === 'paused' && timerState.phase === 'silent') {
      pushDataLayerEvent('pomodoro_resume', {
        round: currentRound,
        phase: timerState.phase,
        remainingSeconds,
        totalRounds: settings.totalRounds,
        noiseMinutes: settings.noiseMinutes,
        silentMinutes: settings.silentMinutes,
      });
      phaseEndAtRef.current = Date.now() + remainingSeconds * 1000;
      setTimerState({
        phase: 'silent',
        status: 'running',
      });
      return;
    }
  }, [isRunning, timerState.status, timerState.phase, idleMode, settings, currentRound, remainingSeconds]);

  const handlePause = () => {
    if (!isRunning) return;

    stopWhiteNoise();

    const endAt = phaseEndAtRef.current;
    let pausedRemainingSeconds = remainingSeconds;
    if (endAt) {
      pausedRemainingSeconds = Math.max(0, Math.ceil((endAt - Date.now()) / 1000));
      setRemainingSeconds(pausedRemainingSeconds);
    }
    pushDataLayerEvent('pomodoro_pause', {
      round: currentRound,
      phase: timerState.phase,
      remainingSeconds: pausedRemainingSeconds,
      totalRounds: settings.totalRounds,
      noiseMinutes: settings.noiseMinutes,
      silentMinutes: settings.silentMinutes,
    });
    phaseEndAtRef.current = null;

    setTimerState({
      phase: timerState.phase,
      status: 'paused',
    });
  };

  const handleReset = () => {
    pushDataLayerEvent('pomodoro_reset', {
      round: currentRound,
      phase: timerState.phase,
      totalRounds: settings.totalRounds,
      noiseMinutes: settings.noiseMinutes,
      silentMinutes: settings.silentMinutes,
    });
    setTimerState({
      phase: 'noise',
      status: 'idle',
    });
    setIdleMode('focus');
    setCurrentRound(1);
    setActiveTimerMode('focus');
    setRemainingSeconds(settings.noiseMinutes * 60);
    phaseEndAtRef.current = null;
    manualBreakRef.current = false;
    stopWhiteNoise();
  };

  const handleSelectMode = (mode: TimerMode) => {
    // 実行中・一時停止中はタブを操作できない。待機中のみ切り替え可能。
    if (!isIdle) return;
    setIdleMode(mode);
  };

  // スペースキーで開始／一時停止（フォーム要素にフォーカスがあるときはブラウザ標準に委ねる）。
  // ハンドラは ref 経由で参照し、リスナーはマウント時に1回だけ登録する。
  const toggleRef = useRef<() => void>(() => {});
  toggleRef.current = () => {
    if (isRunning) {
      handlePause();
    } else {
      handleStart();
    }
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || event.repeat) return;

      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') {
        return;
      }

      event.preventDefault();
      toggleRef.current();
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  return (
    <>
      <div
        className="dawn-sky"
        aria-hidden="true"
        style={{ opacity: dawnOpacity }}
      />
      <div className="stars" aria-hidden="true" />

      <div className="wrap" ref={rootRef}>
        <header className="site-header">
          <h1>
            White <span className="h1-accent">Loop</span>
          </h1>
          <div className="header-side">
            <button
              type="button"
              className="theme-toggle"
              aria-label="テーマを切り替え（ライト／ダーク）"
              onClick={() => {
                const root = document.documentElement;
                const next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
                root.setAttribute('data-theme', next);
                try {
                  window.localStorage.setItem('white-loop-theme', next);
                } catch {
                  // localStorage が使えない環境では切り替えのみ
                }
              }}
            >
              ライト／ダーク
            </button>
          </div>
        </header>

        <nav className="modes" aria-label="モード切替">
          {(Object.keys(MODE_LABELS) as TimerMode[]).map((mode) => (
            <button
              key={mode}
              type="button"
              className={activeMode === mode ? 'mode active' : 'mode'}
              aria-pressed={activeMode === mode}
              disabled={!isIdle}
              onClick={() => handleSelectMode(mode)}
            >
              {MODE_LABELS[mode]}
            </button>
          ))}
        </nav>

        <div className="timer">
          <p className="timer-label">
            Current session — <b>{statusLabel}</b>
          </p>
          <p className="time">
            <span className="time-value">{timeText}</span>
          </p>
          <p className="round">
            {`Round ${Math.min(currentRound, settings.totalRounds)} / ${settings.totalRounds}`}
            &nbsp;·&nbsp; {hint}
          </p>
        </div>

        <div className="progress" aria-hidden="true">
          <i style={{ width: `${progress * 100}%` }} />
        </div>

        <div className="actions">
          <button
            type="button"
            className="btn btn-primary"
            onClick={isRunning ? handlePause : handleStart}
          >
            {isRunning ? '一時停止' : timerState.status === 'idle' ? '開始' : '再開'}
          </button>
          <button type="button" className="btn btn-secondary" onClick={handleReset}>
            リセット
          </button>
        </div>

        <section className="settings">
          <h2>White noise</h2>
          <div className="grid">
            <div className="field">
              <label htmlFor="noise-minutes">ホワイトノイズ時間（分）</label>
              <input
                id="noise-minutes"
                type="number"
                min={1}
                max={180}
                value={settings.noiseMinutes}
                disabled={isRunning}
                onChange={(event) =>
                  updateSettings({ noiseMinutes: Number(event.target.value) })
                }
              />
            </div>

            <div className="field">
              <label htmlFor="silent-minutes">無音時間（分）</label>
              <input
                id="silent-minutes"
                type="number"
                min={1}
                max={180}
                value={settings.silentMinutes}
                disabled={isRunning}
                onChange={(event) =>
                  updateSettings({ silentMinutes: Number(event.target.value) })
                }
              />
            </div>

            <div className="field">
              <label htmlFor="long-break-minutes">長い休憩時間（分）</label>
              <input
                id="long-break-minutes"
                type="number"
                min={1}
                max={180}
                value={settings.longBreakMinutes}
                disabled={isRunning}
                onChange={(event) =>
                  updateSettings({ longBreakMinutes: Number(event.target.value) })
                }
              />
            </div>

            <div className="field">
              <label htmlFor="total-rounds">繰り返し回数</label>
              <input
                id="total-rounds"
                type="number"
                min={1}
                max={99}
                value={settings.totalRounds}
                disabled={isRunning}
                onChange={(event) =>
                  updateSettings({ totalRounds: Number(event.target.value) })
                }
              />
            </div>

            <div className="field">
              <label htmlFor="long-break-interval">長い休憩の間隔（ラウンド）</label>
              <input
                id="long-break-interval"
                type="number"
                min={1}
                max={99}
                value={settings.longBreakInterval}
                disabled={isRunning}
                onChange={(event) =>
                  updateSettings({ longBreakInterval: Number(event.target.value) })
                }
              />
            </div>

            <div className="field">
              <label htmlFor="volume">
                音量 <span className="val">{settings.volume.toFixed(2)}</span>
              </label>
              <input
                id="volume"
                type="range"
                min={0}
                max={MAX_VOLUME}
                step={0.01}
                value={settings.volume}
                onChange={(event) =>
                  updateSettings({ volume: Number(event.target.value) })
                }
              />
            </div>
          </div>
        </section>

        <footer className="site-footer">
          <p>ホワイトノイズを用いたポモドーロタイマーです。</p>
        </footer>
      </div>
    </>
  );
}