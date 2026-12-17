# PR 本文案（gh 未認証のため手動作成用）

## 概要

White Loop（ホワイトノイズ集中ポモドーロタイマー）のデザインを、夜明けテーマの新デザインに書き換えます。仕様は /srv/muse/white-loop/DESIGN.md と動作モックに準拠。

あわせて **Astro 6.3.1 → 7.5.2 へのアップグレードと Cloudflare 構成の移行**（wrangler → cf 1.1.0）を行います。

- Astro 7 + @astrojs/cloudflare 15（@cloudflare/vite-plugin 経由）ではビルド成果物が `dist/` から `.cloudflare/output/v1/workers/default/assets/`（Build Output API 形式）に出ます。テストスクリプトは新出力先に対応済み
- `cf migrate` が生成した `cloudflare.config.ts`（旧 wrangler.jsonc と等価: Worker 名 pomodoro、compatibilityDate 2026-05-12、global_fetch_strictly_public、observability、ASSETS バインディング）に置き換え、wrangler（wrangler.jsonc・依存）を削除。デプロイは `cf deploy`
- Vite 8 対応: overrides（vite ^7）削除、vitest.config.ts の esbuild.jsx 削除（oxc 既定）

- ライトモード既定（Recipe 082 冬の風物）。ダーク（Recipe 068 満月の夜）はヘッダーのトグルで選択可
- フォント: Noto Sans JP（本文）／Noto Sans Mono（タイマー数字・数値）。Google Fonts 経由（従来方式維持）
- モードタブ「集中／短い休憩／長い休憩」（25分／5分／15分）。長い休憩は 15 分固定
- タイマー数字は等幅・tabular-nums、変化時のみ 140ms フェード
- 進捗は 1px 回路線＋ノード。集中の進行に合わせて夜明けグラデーションが明るくなる
- prefers-reduced-motion 対応。スペースキーで開始／一時停止
- 既存機能（開始／一時停止／リセット、ラウンド進行、設定の localStorage 保存、ホワイトノイズ再生）は維持

## テスト

`npm test`（単体 `node scripts/test.mjs` → 18/18 成功 + Playwright ブラウザテスト `node scripts/browser-test.mjs` → 28/28 成功、クリーン状態から検証）。
テストの正当性は意図的な破壊（formatTime のゼロ埋め削除 → 単体 3 FAIL 検出、モードタブの disabled 削除 → ブラウザ 1 FAIL 検出）で失敗を確認して復元済み。詳細: TEST-RESULTS.txt

## Codex レビュー

`codex exec -s read-only` で実施。指摘 8 件（高0/中4/低4）のうち 7 件を修正。残 1 件（一時停止中の設定変更で残り時間が再計算されない点）は既存挙動維持の方針により未修正。詳細と対応表: REVIEW.md

## 試したこと・メリット・デメリット

- 長い休憩の時間源: 15 分固定（モック準拠・UI 最小） vs 設定化。固定を優先し、設定化は本人確認事項とした
- 手動休憩の終了時: ラウンドを進めず待機へ戻る（自動ラウンド進行を壊さない最小変更）。集中の一部として進めたい場合は要相談
- フォント: Google Fonts 維持（変更なし・安全） vs セルフホスト（速度・オフラインに有利だが依存増）。確認事項とした

## 未実施（意図的）

- main へのマージ、PR のマージ、デプロイ（`cf deploy`）は行っていない
