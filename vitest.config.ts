import { defineConfig } from 'vitest/config';

// 振る舞いテスト（scripts/behavior.test.tsx）用。
// タイマー本体（React コンポーネント）の状態遷移を jsdom 上で検証する。
export default defineConfig({
  esbuild: {
    jsx: 'automatic',
  },
  test: {
    environment: 'jsdom',
    include: ['scripts/*.test.tsx'],
  },
});