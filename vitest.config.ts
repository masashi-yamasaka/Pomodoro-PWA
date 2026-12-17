import { defineConfig } from 'vitest/config';

// 振る舞いテスト（scripts/behavior.test.tsx）用。
// タイマー本体（React コンポーネント）の状態遷移を jsdom 上で検証する。
// Vite 8（Astro 7 同梱）では TS/JSX の変換が oxc（rolldown）になり、
// esbuild.jsx オプションが型から消えたため指定しない（自動 JSX は既定で動作）。
export default defineConfig({
  test: {
    environment: 'jsdom',
    include: ['scripts/*.test.tsx'],
  },
});