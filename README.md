# White Loop

Astro + React + Web Audio API で作った、ホワイトノイズ対応のポモドーロタイマーです。
本番: https://pom.yumsk.jp（Cloudflare Workers `pomodoro`）

## 実装済み機能

- モードタブ（集中／短い休憩／長い休憩）
- ホワイトノイズ時間（分）指定
- 無音時間（分）指定
- 長い休憩時間（分）指定（既定 15 分）
- 長い休憩の間隔（ラウンド）指定（既定 4 ラウンドごと）
- 繰り返し回数指定
- 開始 / 一時停止 / リセット
- 音量調整（スライダーに数値表示）
- localStorage による設定保存
- スマホ/PC レスポンシブ対応
- Cloudflare Workers デプロイ構成

## リデザイン（2026-12-17、夜明けテーマ）

デザイン仕様は `/srv/muse/white-loop/DESIGN.md`（元ネタモック: `/srv/muse/white-loop/index.html`）に従う。

- コンセプト: 「夜明けに、静かに集中が始まる」。夜空・回路のモチーフはホームページ（yumsk.jp）と揃える。
- **ライトモードが既定**。パレットは homepage の Recipe 082 冬の風物（背景 新雪 `#F7FAFC`、主アクセント 酉の市 `#AE2B2D`、夜明け `#C2410C`、副アクセント 冬至 `#525457`、本文 `#1C2222`）。
- ダークは Recipe 068 満月の夜（背景 `#002B40`、主アクセント `#F4F2DB`、夜明け `#F2A65A`）で、ヘッダーの「ライト／ダーク」ボタンで切り替え（`localStorage` に保存、`<html data-theme>` で制御）。
- フォント: **Google Fonts 経由**で Noto Sans JP（本文・見出し）と Noto Sans Mono（タイマー数字・ラベル・数値）を読み込む。元のサイトも Google Fonts（M PLUS 1 + Space Mono）を使っていたため、読み込み方式は従来どおりで変更なし。セルフホストは未実施（本人の確認事項）。
- レイアウト: コンテンツ最大幅 680px・1 カラム。余白は 4px 基準。区切りは罫線ではなく余白とサーフェスの階調差。
- モードタブ: 集中＝ホワイトノイズ時間の長さ、短い休憩＝無音時間の長さ、長い休憩＝設定した長い休憩時間（既定 15 分）。実行中はタブの操作を不可にし、現在のモードを現在地として表示。自動進行では、完了した集中ラウンド数が間隔の倍数のときに長い休憩へ遷移する（最終ラウンドが倍数のときは長い休憩を取ってから終了）。実行中の状態表示は短い休憩中／長い休憩中で区別する。
- 手動の休憩モード（短い・長い）を開始した場合、ホワイトノイズは流れず、終了時はラウンドを進めずに待機へ戻る（自動のラウンド進行には影響しない）。
- タイマー数字は Noto Sans Mono・`clamp(64px, 12vw, 120px)`・ウェイト 700・行間 1.1。等幅 + `font-variant-numeric: tabular-nums` で秒の変わり目に揺れない。
- 進捗は 1px の回路線 + ノード。夜明けグラデーションのオーバーレイは集中の進行に合わせて徐々に明るくなる（休憩時は 25% に抑制）。
- モーション: 数字はフェードしない（等幅 + tabular-nums で秒の変わり目に揺れない）、ボタン押下 `scale(0.97)` 80ms、プログレスバーは `width 1s linear` で等速に伸びる。`prefers-reduced-motion` ではグラデーション変化と遷移を無効化。音声の自動再生はしない。
- キーボード: スペースキーで開始／一時停止（入力欄にフォーカスがあるときはブラウザ標準に委ねる）。

## 開発

Node は `engines` 通り ^22.23.4 / ^24.22.0 / ^26.12.0 が必要（astro 7.5.2 の要件）。

```bash
npm install
npm run dev
```

ブラウザテストには Chromium が必要（`npx playwright install chromium`）。

## ビルド

```bash
npm run build
```

## テスト

```bash
npm test
```

`npm run build`、ビルド済み HTML の要素検査、純粋ロジックの単体検査、`tsc --noEmit`、
振る舞いテスト（vitest + jsdom、`scripts/behavior.test.tsx`）を一度に実行する
（`npm run test:unit`）。続いて Playwright + Chromium によるブラウザテスト
（`scripts/browser-test.mjs`、`npm run test:browser`）を実行する。
ブラウザテストは `npm run build` 済みの成果物を `astro preview` で配信して検証する
（`npm test` なら単体テスト内のビルドを再利用）。

環境 notes（home-server）: Chromium の共有ライブラリ（libatk 等）が無いため、
`~/pw-libs/usr/lib/x86_64-linux-gnu` に deb を展開してある場合、
browser-test.mjs が自動で `LD_LIBRARY_PATH` に追加する（sudo 不要）。
恒常対応は `sudo apt-get install -y libasound2t64 libatk1.0-0t64
libatk-bridge2.0-0t64 libatspi2.0-0t64 libgbm1 libxcomposite1 libxdamage1
libxfixes3 libxrandr2 libxkbcommon0 libxi6 libxrender1`。

結果の記録は `TEST-RESULTS.txt`、Codex レビューの記録は `REVIEW.md` を参照。

## ビルド成果物と Cloudflare 構成（Astro 7 以降）

- Astro 7.5.2 + @astrojs/cloudflare 15（@cloudflare/vite-plugin 経由）では、
  ビルド成果物が `dist/` から `.cloudflare/output/v1/workers/default/assets/`
  （Build Output API 形式）に出る。`dist/` は生成されなくなる。
- Worker 設定は `cloudflare.config.ts`（`cf migrate` が旧 `wrangler.jsonc` から
  生成）。`wrangler.jsonc` と wrangler（依存・スクリプト）は削除済み。
  デプロイは `cf deploy` に置き換える。

## デプロイ方法のメモ（本次作業では実施していない）

```bash
npm ci
npx cf login    # 認証（未認証の場合）
npx cf deploy   # ビルド included。cloudflare.config.ts の Worker "pomodoro" にデプロイ
```

マージとデプロイは本人の判断を待つ。

## 本人への確認事項

1. **長い休憩は 15 分固定**。設定欄は置いていない（モック準拠）。設定化するか。→ 設定化した（Issue #11、2026-12-17）。長い休憩時間（既定 15 分）と間隔（既定 4 ラウンドごと）を設定欄から変更できる。間隔を繰り返し回数より大きくすると長い休憩は入らないため、実質的な無効化もできる。
2. **手動の休憩モードの終了時の挙動**: ラウンドを進めず待機へ戻る設計にした。集中セッションの一部としてラウンドを進めたい場合は要相談。
3. **実行中はモードタブと設定入力が無効**（集中実行中は従来どおり、一時停止中も数値設定は変更可能＝従来挙動の維持）。一時停止中の設定変更で残り時間が再計算されない点は既存の挙動そのままで、Codex レビューでも指摘があった（REVIEW.md #2）。変更の要否。
4. **フォントは Google Fonts 読み込み**。オフライン・速度の観点でセルフホストへの変更は不要か。
5. **ダークテーマの追加**（ヘッダーのトグル）は DESIGN.md の「ヘッダーはロゴとテーマ切替のみ」に準拠して実装した。不要なら削除する。
6. **夜空・回路の装飾（星空・星のドット）は控えめ**（不透明度 0.14）。濃淡の調整は実機確認後に判断。
7. タイマーが進むほど明るなるグラデーションの体感は実機未確認（DESIGN.md の未決定事項）。
8. **Cloudflare の追加バインディング**: アダプター（@astrojs/cloudflare 15）が `SESSION`（KV）と `IMAGES` バインディングを生成物に自動追加する（ homepage と同様の指摘、Codex M5）。アプリは不使用のため、初回 `cf deploy` 時に意図しないリソースが作成されないことを確認する。
9. **`.npmrc` の `min-release-age=7`**: 公開 7 日未満のバージョンのインストールを拒否する方針。astro 7.5.2 等は新規公開のため本次は `npm install --min-release-age=0` フラグで回避した（lock に固定済み）。方針を恒常的に緩和するかは本人判断。