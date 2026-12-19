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

## 1 画面への収まり（2026-12-17、Issue #9）

PR #23 の入力 2 件（長い休憩時間・長い休憩の間隔）を含んだ状態で、ページ全体が 16:9 の PC 画面からはみ出していた。Playwright でハイドレーション後に測った変更前は、1920×1080 で scrollHeight 1153（オーバーフロー 73px）、1366×768 で scrollHeight 1153（オーバーフロー 385px）。操作ボタンの下端は 539px で、1366×768 でも起動時に見えていた。はみ出していたのは設定欄（高さ 333px、2 列×3 行）とフッター、および上下の余白である。

余白は 4px 基準のまま、二段で詰めた。1080px 高では見た目の変化を小さくし、それより低い画面だけ追加で詰める。

常時（1080px 高でも当たる。合計 136px）:

- `.wrap` の下 padding を 96px から 48px へ（48px）
- `.site-footer` の margin-top を 96px から 48px へ。`.settings` の margin-bottom 48px と相殺されるため、設定とフッターの間隔は 96px から 48px になる（48px）
- `.modes` の margin-bottom を 48px から 32px へ（16px）
- `.progress` の margin を上 32px・下 48px から上 24px・下 32px へ。上側はタイマーの margin-bottom 16px と相殺され、実効は 32px から 24px（上 8px + 下 16px = 24px）

この結果、1920×1080 の中身（`.wrap`）は 1153px から 1017px になる。ビューポートに対して 63px の余裕がある。時刻は 120px のまま、設定は 2 列のままである。`body` の `min-height: 100vh` により scrollHeight は 1080 になり、オーバーフローは 0px である。

高さ 1080px 未満かつ幅 720px 以上（`@media (min-width: 720px) and (max-height: 1079px)`）:

- 時刻の上限だけ `clamp(64px, 12vw, 120px)` から `clamp(64px, 12vw, 96px)` へ下げる。1366px 幅では 96px。下限 64px は変えない
- 設定グリッドを 3 列、gap を 24px から 16px にする。6 項目は 3 行から 2 行になり、設定ブロックは 333px から 212px になる
- 「長い休憩の間隔（ラウンド）」の描画幅は 182px、列幅は 200px で、1 行のまま入る。コンテンツ最大幅 680px は変えていない
- 上 padding 32→16、下 padding 48→24、ヘッダー下 32→16、モード下 32→16、タイマーラベル下 16→8、ラウンド上 16→8、プログレスの上下を 16、操作ボタン下 64→32、設定見出し下 24→12、設定下とフッター上を 24

1366×768 の中身は 701px で、ビューポートに対して 67px の余裕がある。scrollHeight は 768、オーバーフローは 0px。操作ボタンの下端は 384px。

境界を 800px ではなく 1079px にした。常時の削減だけでは中身が約 1017px になり、1440×900 では約 117px はみ出すためである。1080px ちょうどには当てない。1440×900 は実測で中身 701px、オーバーフロー 0px だった。

採用しなかったもの:

- 入力欄の高さ 44px を下げること。44px のまま収まった
- 時刻を 96px より小さくすること。1366×768 で 67px の余裕があり、それ以上は削っていない
- 1080px 高でも設定を 3 列にすること。73px は余白だけで足り、2 列を維持できる
- 最大幅 680px を広げること。ラベルが 200px の列に収まった

モバイル（幅 560px 以下）は設定 1 列のままである。`.wrap` の padding は従来の `24px 20px 64px`。常時の削減のうちモード・プログレス・フッターの余白だけが当たる。390×844 の scrollHeight は 1340 から 1252（オーバーフロー 496px から 408px）。ページ全体は 1 画面に収めない。操作ボタンの下端は 455px から 415px で、起動時に見える。時刻は 64px のまま。モードタブの上端は 92px のまま。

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
そのあと SEO 検証（`scripts/test-seo.mjs`）と URL 整合性チェック
（`scripts/check-seo-urls.mjs`）を実行する。
ブラウザテストは `npm run build` 済みの成果物を `astro preview` で配信して検証する
（`npm test` なら単体テスト内のビルドを再利用）。
ドメイン変更時は `astro.config.mjs` の `site` と `public/robots.txt`・`public/sitemap.xml` の URL を同時に更新する。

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
10. **1 画面への収まり（Issue #9）**: 1366×768 の時刻は 96px（1080px 高は 120px のまま）。高さ 1080px 未満のデスクトップだけ設定を 3 列にした。メディアクエリの境界は 800px ではなく 1079px（900px 前後も収めるため）。入力欄は 44px のまま。密度や 3 列の並びを戻すかは実機確認後に判断。