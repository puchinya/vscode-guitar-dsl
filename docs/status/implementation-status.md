# 実装進捗ステータス (Implementation Status)

本書は、Visual Studio Code 拡張機能 **GuitarDSL Previewer** (`vscode-guitar-dsl`) の現在の機能実装状況、検証状態、および今後の拡張予定を管理するドキュメントである。

- **現在のバージョン**: `0.1.0`
- **最終更新日**: 2026-12-13
- **全体ステータス**: Issue #129（PR #131）、#132（PR #157）、#133（PR #138）、#134（PR #139）、#135（PR #140）、#136（PR #141）、#137（PR #152）、#144（PR #146）、#145（PR #149）、#153（PR #154）、#155（PR #156）、#158（PR #159）は `main` へマージ済みで、各Issueはclosed。PR #143 と Issue #142 もマージ済み。PR #163 / Issue #162 はcanonical Contract v28に基づく修正・全体テストを完了し、最新PRレビューを再確認中。Issue #164 の実装は[PR #165](https://github.com/puchinya/vscode-guitar-dsl/pull/165)でreview中。Issue #168 / PR #199 は追加レビュー指摘の修正を行い、最新HEADの必須CIを再実行する段階。Issue #196 / [PR #200](https://github.com/puchinya/vscode-guitar-dsl/pull/200) はレビュー指摘を反映した追加修正を含め、maintainerレビュー待ち。Issue #203 / [PR #207](https://github.com/puchinya/vscode-guitar-dsl/pull/207) は `main` へマージ済みで、Issue #203はclosed。[Issue #208 / PR #209](https://github.com/puchinya/vscode-guitar-dsl/pull/209) はreview #7453631370 のPreview/Guideとreview #7455885100 のInspector ACK/audio E2E指摘に対応し、capture-enabled音声E2E 6/6、current-HEAD self-review、Required Checksを通過。PRはreview中で、mergeは行わない。Issue #210 / [PR #211](https://github.com/puchinya/vscode-guitar-dsl/pull/211) はreview #7591968143 のP1/P2に加え、再レビュー #7623195118/#7637304094 の安定GET retry境界P2を修正。ローカル最終hookはPASSし、GitHub CIとself-reviewの最新状態はPR本文に記録する。Draftを維持し、mergeしない。[Issue #212 / PR #213](https://github.com/puchinya/vscode-guitar-dsl/pull/213) は非Draftでreview中。review #7663198642 の追加指摘と再レビュー #7664513492 を反映し、現HEADの自己レビューとRequired Checksを更新する。mergeしない。

## Issue #218 教材5コース・20レッスン

- 基礎、伴奏、メロディ、TAB、実践の全20レッスンを日英で収録。既存のストローク教材を第4レッスンに拡充し、紅葉A/Bは独立した総合演習として維持した。
- [教材カタログ](../learning/catalog.json) は、全20レッスンの本文・編集練習・ヒント・解答と、[#224 の共有参照ID表](https://github.com/puchinya/vscode-guitar-dsl/issues/224) に確定した19個の既存トピックへのリンクを管理する。練習用の譜面は独立文書として開き、解答ステップの譜面と照らし合わせる。新規曲例と歌詞は本教材用に制作した。
- Web と VS Code の共通チュートリアルに、カタログの所要時間を日英で表示する。7〜14分は原稿の内容と課題の作業量を基にした目安。学習者の読解や試行錯誤を含む所要時間は未計測。
- [検証記録と日英の実画面](evidence/issue-218/README.md) に、教材ゲート、Web での関連参照と作例からの2ページPDF、変更前の VS Code 検証、未検証項目を記録した。

## Issue #223: VS Code E2E の計測と接続

- #162 は実 viewport、Practice Guide の実幅、選択グリッド、4カードの SVG 幅、対応する小節と表示内容の一致を待つ。既存の幾何アサーションと許容値は維持した。#208 は音声時計の進行後に実際の playhead 移動を待って計測する。
- #208 の Preview 評価は実行コンテキスト内で文書 URI を検証する。送信前の切断のみ同一文書を再探索し、送信後は再実行しない。待機中に保留要求がない状態での切断も記録する。
- 模擬 CDP で文書切替、再探索後の切替、要求間の切断を修正前に再現し、修正後は全7件 PASS。遅延レイアウトの制御試験では旧180ms待機で128px / grid 8 / 内容未表示を計測し失敗、新方式は250msで89px / grid 16 / 16記号を確認して成功した。実障害との因果関係は未確定。
- 対象 E2E は 5/5 PASS。全体 E2E 安定性試験は独立5回すべて149 passing / 7 pending、再試行なし。macOS arm64、Node 26.7.0、VS Code 1.151.0。試験時は修正を作業ツリーに保持していたため、記録された Git HEAD は修正前のコミットを指す。
- `npm test` は unit 1,187 PASS 後、#212 の「invalid values stay in the field with an inline error」で失敗し、E2E は148 passing / 7 pending / 1 failing。Web 検証は未到達。修正前 HEAD でも同じ #212 失敗を観測した。ベース `47f4ce2` の同環境全体 E2E は初回 #208 playhead 失敗、追加比較は149 passing / 7 pending。#212 個別とベースの遅延診断は PASS。#212 の実障害が独立した既存不具合か、タイミングに影響を受けた回帰かは未確定。最終ゲートは FAIL のまま記録する。
- `npm run compile`、`npm run vscode:prepublish`、`npx @vscode/vsce ls` は PASS。必須 CI の結果は PR に記録する。製品仕様と閾値は変更していない。

- #212 の Inspector E2E は、入力要素の存在だけで操作していた。文書 URI・版・選択タブ・表示・有効状態・値の一致を待ってから入力するよう変更し、古い投影を拒否する単体回帰を追加。実際の失敗原因は確定していない。
- 同期修正後の `npm test` は PASS（unit 1,188、VS Code 149 passing / 7 pending、Web 446 passed / 4 skipped）。`npm run compile`、`npm run vscode:prepublish`、`npx @vscode/vsce ls` も PASS。独立した VS Code 全体 E2E は再試行なしで5/5 PASS、各149 passing / 7 pending。試験時の HEAD は修正前の `0cf1918` で、修正は作業ツリーに保持していた。必須 CI は PR に記録する。

- 再レビュー対応では、socket.send 前に切断が確定した場合だけ未送信エラーとして同一 URI を再探索する。send 呼び出し後の切断・例外は送信不明として再実行しない。成功した isolated-world 応答直後の切断は旧版で失敗、新版で1回だけ実行。send 例外・送信後切断・文書不一致も回帰検証した。
- #208 の時計差し替えが隔離 world に入り Preview 本体に届かないことを確認。時計操作だけをページの default world で実行し、終了時に元の AudioContext を復元する。旧系列は #208 の playhead 待機とホストフォーカスで2/5失敗。修正後の独立5回はすべて149 passing / 7 pending。再試行なし。
- 最終 `npm test` は PASS（unit 1,191、VS Code 149 passing / 7 pending、Web 446 passed / 4 skipped）。compile、prepublish、vsce ls も PASS。試験時の記録 HEAD は `3f20727` で修正は作業ツリーに保持。必須 CI は PR に記録する。

## Issue #216: Learning Center

- **状態**: 共通 Vue の学習センター、19章の目次、ローカル検索、深いリンク、履歴、例の表示・試聴・コピー・独立文書作成を実装。Web と VS Code はホスト側で履歴と文書を管理する。
- **教材**: #215 の既存 Help・例・サンプルを使用。全構文の詳細な日英解説、正常・誤り例と修正の網羅は別コンテンツ PR 待ち。未提供項目には未収録を表示し、全構文受入は未検証。
- **画面証拠**: [Web](evidence/issue-216/web-learning-rhythm.png)、[Web 楽譜](evidence/issue-216/web-learning-score.png)、[VS Code](evidence/issue-216/vscode-learning-center.png)。
- **レビュー対応**: A01 の音声を既存 Preview / Inspector リースに接続し、A02 の Web 履歴を履歴エントリー単位で復元する。A03 の Web・VS Code 実ホスト検証を追加。音声切替、停止失敗、連続操作、コピー、独立文書、履歴、狭幅・日本語・暗色・キーボードを検証。手動スクリーンリーダー確認と全教材受入は未検証。最終ゲートの結果は PR に記録する。
- **再レビュー対応**: BFCache・更新準備中も現在の Learning リースの停止 ACK を受理する。停止確認に失敗した場合はセンターを保持して再試行できる。履歴途中の Close では切り捨てられた Forward を破棄する。該当ライフサイクルと履歴のブラウザー回帰を追加。
- **Web キーボード**: macOS の Tab 設定に依存せず、センター内の操作を順方向・逆方向に移動できるようにする。

## Issue #212: Inspectorのプロパティ、パターン、変換、コード進行、分析

- **状態**: 承認済みImplementation Contract comment `7648096236`（SHA-256 `1e17c8982830abe106dfb4cfe4f5d461d9bac7f318952b74543937adf93d2948`、15,499 bytes）に基づく。branch `feature/212-inspector-reorganization`、Milestone #1、対象バージョン `0.1.0`。[PR #213](https://github.com/puchinya/vscode-guitar-dsl/pull/213)は非Draft・openで、Issueは`phase:review`。レビュー comment `7663198642` の3指摘を修正し、再レビュー `7664513492` は追加指摘なし。current-HEADの自己レビューと必須CIを更新する。マージは行わない。
- **実装**: 17のDSLヘッダー項目をHost側parse済みsourceと共有Core plannerで表示・検証・最小編集し、source保持、stale identity/version guard、単一Undoを両Hostで実装。欠落ヘッダーは最終合法ヘッダー後へ局所改行で挿入し、コメント境界をparserと共有する。承認SVGの5タブ再構成に沿って共通Vue UIへPatternsとread-only Analysisを追加し、分析値はsourceの記譜小節・有効playOrderから共有Coreで算出する。空のInspectorは全content panelをunmountし、statusと説明を表示する。URI/session切替は古いprojection、draft、IME入力を破棄する。VS CodeのPatternフォームdirty状態はApply revisionと分離し、URI/version/session generation/単調増加state revisionに束縛する。破棄確認のCancelは値とsourceを保ち、承認後のみ遷移する。Session終了はDocumentへ戻し、明示的なAnalysis遷移と同一文書のrevision更新ではAnalysisを維持する。PickupのUnspecifiedはresetとして送り、空の明示値はCoreが拒否する。WebのPattern/Transform遷移は確認後に破棄し、Progression離脱ではStop ACKとlease解放を待って最新intent/documentを再検証する。推奨カポリンクは両HostでCapo sectionを選ぶ。Web/VS Codeとも既存変換・試聴・Preview所有境界を維持。
- **承認GUI原本と画面証拠**: Issue comment `7646695048` のDark/Light SVG原本を [issue-212 evidence](evidence/issue-212/README.md) にSHA-256記録付きで収録。WebとVS Codeの本番UIを260/300/360/480px、英日、Light/Darkで撮影した81枚（matrix 80枚とWebの無文書状態1枚）と各Hostの幾何・画像ハッシュを保存。図の再設計は行っていない。新しい[Web無文書スクリーンショット](evidence/issue-212/web-inspector-empty-300-ja-dark.png)は300 CSS px / 日本語 / Darkで、statusと説明を表示し編集パネルをunmountした状態。
- **レビュー指摘対応・検証（2026-12-13、本修正HEAD）**: Issue #212のVS Code Pattern local-form dirty、Session終了時の選択タブ、Pickup resetの回帰テストを追加し、Practice Mode no-Preview時の既存仕様回帰も修正。`verify-implementation-contract 212` は承認comment `7648096236` のSHA-256一致でPASS。今回の完全な`env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS rtk npm test`ログは`/private/tmp/issue212-review-npm-test-final2.log`、終了コード記録は`/private/tmp/issue212-review-npm-test-final2.exit`で**0**。結果はroot unit **1,168/1,168**、VS Code E2E **147 passing / 7 pending**、Web unit **130/130**、Chromium/WebKit E2E **426/426 passed**。個別focused回帰もVS Code 3/3、Pattern/Session 2/2、Pickup 1/1、Web Chromium/WebKit 2/2 PASS。途中の`verify_final`試行では既存WebKit appDataケースの接続メニュー30秒timeoutと、既存Issue #158のWorkbench復元で一時的に失敗したが、各focused診断は1/1 PASS。診断後の最終`verify_final --diagnostic`は4/4コマンドPASS、skipped targetなし、終了コード0（記録: `/private/tmp/issue212-verify-final-final.log` と `.exit`）。許容値・テスト条件は変更していない。`validate-docs --issue 212` は6ファイルでPASS。`git diff --check` PASS。current-HEAD self-reviewとpush後のGitHub Required Checksを確認する。VoiceOverと物理音声デバイスでの確認はNOT RUN。
- **直前のフル検証記録（2026-12-12）**: `npm run compile`、プロパティ/分析単体テスト（13/13）、`npm run build:web`、`npm run vscode:prepublish`、`npx @vscode/vsce ls`（1,661項目）、`npm run check:help`、`npm run check:ai`、契約検証、Issue scope docs validation はPASS。`verify_quick` hookは2/2でPASS。`npm test`の直前の完全実行は412 passing / 2 screenshot-only skippedだったが、当時の`verify_final`は既存WebKit Google Drive E2E「persists account-scoped pending metadata before the initial appData POST」のメニュー待ち30秒timeoutで失敗。対象テストのみのChromium/WebKit再実行は2/2 PASS。許容値は変えず、当時の失敗結果は保持する。
- **NOT RUN**: macOS VoiceOverの手動検証、物理音声デバイスでの再生確認。PR CIの完了結果は最新レビュー記録とともに追記する。
- **文書オーナー**: `docs/specs/{extension,gui_design,web-app}.md`、`docs/design/{score-editing,web-app}.md`、Help本文/manifest、画面証拠、本文。本機能の公開仕様変更に合わせHelp digestを更新し、`check:help`を通した。

## Issue #215: 共通学習コンテンツ基盤・仕様同期・教材検証

- **状態**: 承認済みImplementation Contract comment `7667751653`（SHA-256 `c3517f058505014743351090c2b80c39956e8034ff4ff84beaa0a8b545061329`、11,073 bytes）に基づく。branch `feature/215-shared-learning-content-foundation`、Milestone #1、対象バージョン `0.1.0`。[PR #221](https://github.com/puchinya/vscode-guitar-dsl/pull/221)は非Draftでopen、Issueは`phase:review`。mergeしない。
- **実装**: `@guitardsl/learning` にsource型、deep-frozen read API、locale fallback、決定的検索、catalog/schema、Help topic IDと日英keywords、lesson、5 curated sample、正常/診断DSL例、決定的generator/checkを追加。Web/VS Code hostの読み取り入口とworkspace/build/lockfileを接続。Help topic markerは生成Helpから除去し、既存Help出力の互換性を維持する。sampleの権利はroot `LICENSE` のMITと著作者 `puchinya` に基づき記録する。
- **初期実装検証（2026-12-13）**: レビュー修正前のHEADでは`npm run check:learning`、`npm run check:help`、`npm run check:ai`、`npm run check:legal`、`npm run compile`、`npm run test:unit`（1,175件）、`npm run build:web`、`npm run vscode:prepublish`、`npx @vscode/vsce ls`（1,662 entries）、`npm test`、PWA offline E2E（3/3）、`validate-docs --issue 215`、`git diff --check` がPASS。`npm test` はroot unit 1,175 passing、VS Code E2E 147 passing / 7 pending、Web suite 426 passing / 2 skippedで終了コード0。5つの教材sampleとlesson fixtureを既存`packages/core` APIでparse/render/sheet/playback検査し、診断fixtureはcode/severity多重集合を照合した。VSIX inventoryに学習コンテンツと`out/extension.js`を確認し、`docs/`とsource packageは含まれないことを確認した。
- **実装上のfield対応**: 承認Contractの `score.measures[measure].rhythm` は現行Core APIの `score.measures[measure].rhythms` に対応する。exerciseは小節配列を読み、方向だけを `isRest/down/up` から判定する。音や奏法フラグは判定に含めない。
- **再レビュー指摘対応・検証（2026-12-15）**: `learningContent.test.ts`の特定stroke演習検査とschema負例はlesson/step/exampleの安定IDで選ぶ。対象演習検査は対象lesson/stepだけを`verifyExercises`へ渡し、全lessonの生成後検証は維持する。temp repoには既存stroke演習の独立lesson fixtureを足して複数の有効演習を追加前に用意し、さらに別starter/solutionとmeasure-count/rhythm-direction checksを持つ教材を先頭へ追加する。全教材数は追加前の演習数+1で検証し、追加したlesson/step IDに演習が存在することと、既存stroke演習を追加教材に依存せず単独判定できることを確認した。教材配列の先頭参照も安定IDまたは入力由来の件数へ置き換えた。HEAD `aefefa424a17c019177054b591ce63ccdd967467` の`npm run compile` PASS、root unit 1,177 passing、Issue #215 focused unit 8/8 PASS。完全な`npm test`は146 E2E passing / 7 pending / 1 failingで終了し、既存Issue #208「Practice Guide preserves live SVG nodes and cancels bank fades on Seek」のplayhead位置assertionは`[4.54375, 4.54375, 4.54375, 4.54375]`。同じmacOS環境でbase `dcec35e637dc8c66e11b4a043d5af733a8836677` を隔離実行した結果もunit 1,168 passing、146 E2E passing / 7 pending / 同じ#208 assertion失敗・同じ値で、#215導入前から再現することを確認。HEADの別実行`npm run test:web`はWeb unit 131 passing、browser E2E 425 passing / 2 skipped / 1 failingで、Issue #212 Inspector undo/redoが`bpm: 120`を期待して`bpm: Infinity`を受け取った。baseの`npm run test:web`はWeb unit 130/130、browser E2E 426 passing / 2 skippedで完走し、同じ#212ケースはChromium/WebKit両方でPASS。したがって#212失敗はbase比較で再現せず原因未特定で、#215との因果関係は確定していない。base testはHEADと同じ依存ツリーを使うため、生成legalページだけ隔離worktree内で再生成してcheckを通した。`git diff --check` PASS。GitHub run `49318183437` attempt 2では`agent-required-check`、`web-spa-chromium`、marketing validationがPASS。必須`web-spa-webkit`と`safari-smoke`は15m01s queued後にstepsなしでcancelされ、1回の再試行も同様だった。source-identicalな記録commit `b3fa54d2e2d474efaf38433ff4e8ba50609af679` のActions run `49348940588` では、`web-spa-chromium` が214 tests中212 PASS / 1 skipped / 1 failedで終了した。失敗は既存Issue #212テストの「bpm=0入力にInvalid value alertが出ない」assertion。同runの`web-spa-webkit`と`safari-smoke`もqueue待ち後cancelされた。これに続くcurrent HEAD `a8e43a9c23554d10cbf1976665108a75a2fd4503` のActions run `49352854050` では`agent-required-check`、`web-spa-chromium`、`web-spa-webkit`、`safari-smoke`がすべてPASSし、marketing validationもPASS。Issue #212のCI failureはこのrunでは再現せず、原因は特定できていない。ローカルfull `npm test` のIssue #208 playhead failureはbaseと同じ値で再現し、#215導入前からの failure として残る。必須CIは解消したが、ローカルfull gateが未通過のためC006はFAILのまま。許容値・test条件・required checkは変更していない。レビューBのMarkdown learn-link URI/validationはreviewer指定どおりIssue #216 scopeとして未変更。
- **注意事項 / NOT RUN**: Viteの既存500 kB超chunk警告とVS Code bundle size警告は出たがbuildは成功。Required Checksとmaintainer reviewはPR #221で追跡する。物理音声デバイス、VoiceOver/NVDA、Windows/Linuxは未検証。
- **文書オーナー**: `docs/design/{vscode-editor-experience,web-app}.md`、`docs/status/implementation-status.md`、`docs/learning/README.md`、Help本文/manifest、`docs/tutorials/`。

## Issue #210: Google Drive appData の同期復旧と通知原因ログ

- **状態**: 承認済み日本語 Implementation Contract comment `7519089648`（SHA-256 `2e45c942ee8f5a00918d7aefcc11641ea971c761370770b72f32c88814f484ee`、7,458 bytes）に基づき実装。branch `feature/210-drive-appdata-sync-recovery`、Milestone #1、対象バージョン `0.1.0`。[PR #211](https://github.com/puchinya/vscode-guitar-dsl/pull/211) はDraft。
- **実装**: Drive上のappData schema v1を維持し、端末内にアカウント分離されたpending schema v2（最新希望状態、確認済みbaseline、最後に送信し得た状態、未同期開始時刻、最後に通知した原因）を保存する。desiredとconfirmed baselineを同期前に永続化し、lastPossiblySentはpreflight/version revalidation成功後のawait済みPATCH/POST直前hookでのみ更新する。hook保存に失敗した場合は要求を送らず、確定的な拒否ではその試行の印だけを以前の印へ戻す。安定GETはmetadata/state/metadata全体で最大3回の共有retry budgetを使い、各attempt番号・累積retry数・http-failure/version-drift理由を同じcorrelation IDで記録する。sequence内部のGETはretryGet=falseで個別retryを禁止し、429/503/timeoutの再試行を共有sequence budgetに限定して最終cause/statusを保持する。曖昧なPATCHが最新desiredと同一で、そのreadbackがconfirmed baselineだった場合は自動再送せず、明示的な端末/Drive選択を求める。readback失敗は元のHTTP/auth/cancel原因と書き込み結果不明を別々に保持する。unknown-outcome所有者はaccount/Drive/generationに束縛し、stale完了が次のアカウントを変更できない。OAuth、file、appData通知は型付きcause/status・判断・相関IDを記録し、再接続後も最後の未解決原因を維持して重複通知を抑える。
- **検証（2026-12-12、review #7637304094 P2修正HEAD）**: `npm run compile`、全体 `npm test`、`npm run vscode:prepublish`、VSIX inventory はproject `verify_final` hookで4/4 PASS（skipped targetなし）。Web unitは130/130、Web typecheck、`build:web`、`git diff --check` もPASS。新しいstable-read回帰は429/503/timeoutそれぞれで各sequence内のGETを1回に限定し、外側の250ms/500ms待機と最終cause/statusを検証。既存503→version drift→success回帰もPASS。native Safari smokeと実Google Drive/OAuthはローカル未実施。PRのGitHub CI/self-reviewはPR本文を参照。PR #211はDraftを維持し、mergeしない。
- **画面証拠**: [Chromiumの同期警告通知](evidence/issue-210/appdata-warning-chromium.png)（通知領域を切り出し）。
- **文書オーナー**: `docs/specs/web-app.md`、`docs/design/web-app.md`、`docs/help/help-manifest.json`、本項。Help本文の変更はなく、spec §5のレビュー済みdigestを更新した。AI生成資産は変更しない。

## Issue #208: Vue移行後のPreview互換性復元

- **状態**: 承認済み日本語 Implementation Contract comment `7385067197`（SHA-256 `8b30e8833b095a6d5a8b2245c1096098b269a562e6a3590cacd8aff75fa84823`、14,103 bytes）に基づく実装を[PR #209](https://github.com/puchinya/vscode-guitar-dsl/pull/209)でreview中。review #7453631370 のPreview/Guide指摘と review #7455885100 のInspector audio ACK経路・capture-gated E2E指摘に対応。HEAD `8a9bb40` のSelf-Review 11/11 PASSとRequired Checks 4/4 PASSを確認した。Issue/PRはopenで、mergeは実施しない。
- **実装**: Vue Previewに旧SVG playback overlayの位置・色・透明度・Follow追従を戻し、音声clockに同期したフレーム更新と停止・Pause・Seek時の状態を統一。Practice Guideの設定・ページ位置を初期化/変更/復元し、再生コマンドのガードと英日状態案内を接続。複数Loop巻き戻り、発音終了時のtail、mute fade、tie再開始、brush/mute/metronome schedulerを単一のplayback controllerで扱う。表示モード、count-in、metronome、Practice speed、Follow、Guide設定だけを保存し、音声transport・Loop範囲・Practice UI modeは保存しない。WebはIndexedDB、VS Codeはextension `globalState` を使い、既存Webview state形状の読み込み互換を残す。
- **検証**: Webの `typecheck` は Browser AudioContext constructor の型修正後にPASS。review #7455885100 対応前の直近 full `npm test` はHelp/AI/legal同期、root unit **1,152/1,152**、VS Code E2E **142 passing / 6 pending**、Web unit **117/117**、Web E2E **379 passing / 1 failing** で終了した。唯一の失敗は既存のWebKit Google Picker遅延応答テストで、30秒以内に `Connect to Google Drive` menuitem が見つからなかった timeout。該当ケースの単独再実行は **1/1 PASS**。今回のreview修正後は `npm run compile`、`npm run test:unit` (**1,152/1,152**)、`npm run vscode:prepublish`、`check:help`、`check:ai`、Issue-scope `validate-docs` (**valid:true、5 files、errorsなし**)、VSIX inventory (**1,661 entries、media/ui/ui.js と media/ui/ui.css を含む**) がPASS。capture-enabled VS Code audio E2E（ED-08、S135-11 3ケース、ED-09、ED-10）は **6/6 PASS**。ED-10はInspector contextを文書切替先へ更新した後も、トップレベル `progressionAudioStopped` ACKが古いleaseを解放することを確認。ED-09はresume待ち停止後に遅延開始が音を出さず、古いleaseの応答が新しいleaseを解放しないことを確認。PM01–04、Issue #155 repeat/volta/lyrics、Issue #162 Guide crossfade、Variables Jump、Chord Editor、Web Clone/Detachを確認。修正後commit `104c5f1` のGitHub CIは `agent-required-check`、Chromium **190/190** とproduction PWA **3/3**、WebKit **190/190**、Safari smokeがすべてPASS。Cloudflare artifact validationもPASS（PR上のdeploy jobsはskip）。`compile:all`、Help/AI/legal checksもPASS。`npx --yes @vscode/vsce ls` は **1,661 entries**、`python3 -m agent_workflow validate-docs --changed origin/main` は **valid:true、7 files**、`git diff --check` はPASS。ED-08実画面を `preview-vscode-inspector-audio-playing.png` に保存。物理audio outputと実OS screen readerは未実施。
- **画面・フレーム証拠**: [Web Chromium比較画像](evidence/issue-208/preview-web-chromium-frame-viewport.png)、[VS Code Webview画像](evidence/issue-208/preview-vscode-webview-playing.png)、[Inspector ED-08再生画像](evidence/issue-208/preview-vscode-inspector-audio-playing.png)、両hostの連続フレーム記録とoverlay geometryを[証拠README](evidence/issue-208/README.md)と[操作別互換性matrix](evidence/issue-208/compatibility-matrix.md)に記載。Web/VS Codeの比較条件は同一DSL・locale・theme・display mode・0.75秒位置・CSS viewportを記録し、SVG属性の一致とraster差分を別々に報告。物理audio outputは未確認。
- **文書オーナー**: `docs/design/preview-rendering-and-export.md`、`docs/design/web-app.md`、`docs/design/score-editing.md`、`docs/design/vscode-editor-experience.md`、本項。公開仕様およびHelp/AI生成資産は変更しない。

## Issue #202: Web Developer Log と Drive 通信ログ

- **状態**: 承認済み日本語 Implementation Contract comment `7254302285`（SHA-256 `0d26426ed3cd3fe79ce014dc262c0be0d226c484da68324d30f8b8b52f2deb79`）に基づき実装し、[PR #206](https://github.com/puchinya/vscode-guitar-dsl/pull/206)でレビュー中。branch `feature/202-google-drive-developer-log`、Milestone #1、対象バージョン `0.1.0`。
- **実装**: 秘匿値を記録しない型付きロガーを追加し、Developer Log をIndexedDBへ非同期・バッチ保存する。保存上限は最新10,000件。Level/category/session/検索フィルター、仮想スクロール、tail-follow、選択行コピー、`.log`エクスポート、Clearを備え、英日表示とLight/Dark themeに対応する。ローカル設定で表示を切り替え、ログを外部送信しない。Google Drive接続・OAuth `/about` 検証・Picker・Drive file/HTTP・`appDataFolder` の読込／更新／同期／競合・retry・復元を相関IDとoperation結果で記録する。Driveのtoken、アカウント情報、file/request ID、path、body、headerは記録しない。世代が変わった遅延応答はstaleとして識別する。
- **レビュー指摘対応・検証**: 既出5件と再レビュー4件に続く2件（同世代metadata/load回復時に未確定キューがwriterを停止する問題、durable Clear境界を読む前に世代hintだけでキューを破棄する問題）を修正。確定metadata再取得時に同世代の未確定行を再割当し、より新しい`changed`通知はstorage refreshのきっかけとしてのみ使い、metadata確定までappendを保留する。Clear境界を取得した後に境界前後の行を選別する。本HEADでWeb unit **119/119**、root unit **1,140/1,140**、Web typecheck、`compile`、`build:web`、Help/AI/legal同期、契約・文書検証、`vscode:prepublish`、`vsce ls` **1,661項目**、`git diff --check` がPASS。Viteの既存500 kB超chunk警告とwasm-packのversion警告は非阻害。ローカルE2Eは指示により未実行。push後のRequired ChecksはPR #206で確認する。実Google OAuth/Drive資格情報、iOS/iPadOS Safari、物理audio outputは未検証。Web runtimeにAudioMIR operation pathはない。
- **画面証拠**: Chromiumで取得した1280×720の英語・Light [画像](evidence/issue-202/developer-log-en-light.png)と日本語・Dark [画像](evidence/issue-202/developer-log-ja-dark.png)。撮影条件は[evidence README](evidence/issue-202/README.md)を参照。
- **文書オーナー**: `docs/specs/web-app.md`、`docs/specs/gui_design.md`、`docs/design/web-app.md`、英日Help、`docs/help/help-manifest.json`、本項。

## Issue #203: Web／VS Code共通UIのVue 3移行と差分レンダリング

- **状態**: 承認済み日本語Implementation Contract comment `7319850658`（SHA-256 `ad3364c44fedd091c31e41b41be70cc05069f98b5104514e70ccea0caf9afc65`、18,096 bytes）に基づき、branch `feature/203-shared-vue-ui` で実装。[PR #207](https://github.com/puchinya/vscode-guitar-dsl/pull/207)作成済み。ローカル必須ゲート通過済み、GitHub Required Checks とレビューを確認中。Issueはopen。
- **実装**: `packages/ui` にPreview、Inspector、Chord Editor、Playback Controls、Practice Guideの共有Vue 3 UIと型付きsnapshot/command境界を追加。Webのsandboxed Preview iframeとVS Code Webviewは一度mountしたVue rootを維持し、通常更新はsnapshotで反映する。楽譜ページは安定keyとSVG内容を比較して変更ページだけ更新し、Inspectorはローカルdraft・入力値・scroll/focusを保つ。VSIXには事前コンパイル済みJS/CSSとVS Code adapterを同梱し、workspace symlinkには依存しない。
- **表示の維持**: UIの見た目・文言・操作を再設計せず、既存のPreview/Inspector表示、コントロール配置、配色、操作手順を維持。特にCapo欄は既存P145の画面証拠と同じ421pxで64px、600pxで92pxとなるよう、操作状態に依存しないCSS breakpointで旧表示幅を保つ。P145 Preview設定・フォーカス回帰テストは2/2 PASS。
- **描画証拠**: [Chromium画面](evidence/issue-203/preview-web-chromium.png) と [フレーム記録](evidence/issue-203/preview-frame-trace.json)。1280×720のPlaywright Chromiumで同一文書を編集中に更新し、同じVue root、`document.open()` 0回、76フレームすべてに楽譜SVGがあることを記録。[証拠README](evidence/issue-203/README.md) に手順と制限を記載。
- **PASSした検証（2026-12-02）**: `npm test`（Help/AI/legal同期、各パッケージbuild、root unit、VS Code E2E 131 passed / 6 pending、Web unit 119/119、Chromium/WebKit E2E 354/354）、`npm run compile`、`npm run build:web`、`npm run vscode:prepublish`、Firefox E2E 176 passed / 1 flaky（再試行でPASS、終了コード0）、production PWA E2E 3/3、Safari smoke最終2回は各7/7 PASS（Safari 26.6.2）、契約検証、文書ゲート8オーナー、`git diff --check`。VSIXは`vsce ls` 1,664ファイル、package 1,666 entriesを検査。隔離プロファイルへインストールし、`sample.guitardsl`を開いてextension host起動、`guitardsl.sidebar`登録、拡張由来の実行エラーなしを確認。Vue Previewのfocused Chromium/WebKit E2E（1/1ずつ）でLight palette、Play/Pause/Stop各30px高、同じPreview幅での12pxアイコンと各glyph、400px幅での30px固定幅・11pxアイコンを確認。1600×900の比較用Chromium画面を旧Issue #174画像と直接比較し、splitter位置を3px補正したボタン領域2,988/2,988pxが完全一致。比較値と実測値を[証跡README](evidence/issue-203/README.md)に記録。VSIXに共有UI JS/CSS、adapter、Help/AI資産を含み、`docs/`・`src/`・`out/tests/`・`packages/`を除外。
- **未検証・再試行記録**: FirefoxのBFCache音声ロックケースは初回実行でPreview同期が失敗したが、Playwright再試行で通過。Safari smokeも最初の2実行ではDrive行クリック後にファイルを開けず終了したため、失敗時にクリック対象属性・クリックイベント・Workspace tabsを記録する診断を追加し、その後の2実行は各7/7 PASS。iOS/iPadOS Safari、実Google OAuth/Drive資格情報、物理audio outputは今回対象外。GitHub Required ChecksはPR作成後に確認する。
- **文書オーナー**: `docs/specs/web-app.md`、`docs/specs/extension.md`、`docs/design/web-app.md`、`docs/design/architecture.md`、`docs/design/preview-rendering-and-export.md`、`docs/design/score-editing.md`、`docs/design/vscode-editor-experience.md`、本項。

## Issue #196: Welcome/楽譜タブ切替・Preview復帰と汎用TabView

- **状態**: Issue #196の実装と追加レビュー修正を[PR #200](https://github.com/puchinya/vscode-guitar-dsl/pull/200)でレビュー中。branchは`feature/196-web-tab-preview`。Implementation Contract comment `7243309596`（22,239 bytes、SHA-256 `02467397cba40b094bdddf914b09a392c9bc044030122b3af57aaa786b48008c`）を検証済み。Milestone #1、対象バージョン `0.1.0`。
- **変更**: Welcome復帰時にPreview生成入力fingerprintを比較し、同じ入力ならiframeの`srcdoc`を再利用してPreview編集draft・スクロール・transportを保持する。opaque-origin iframeのscrollTopはidentity/revision/generationを検証するpostMessage bridgeで保存・復元する。Preview所有文書を閉じるときは停止ACK後にsource/revisionとIMEを再検査し、最新draftの永続化後に削除する。閉鎖開始時のtab key・document identity・accountを各await後に再検証し、Driveタブがローカルコピーへ変換された場合は閉鎖を中止する。Preview所有文書の描画はSource-onlyを含む全viewでクリアし、次文書のPreviewは表示可能になってから更新する。Welcome viewportとview-modeの遅延応答は選択・document・BFCache・update preparation・dispose世代が変わると破棄し、停止後のlayout保存を防ぐ。Reset layoutは通常のview-mode transitionを通す。IMEやdraft変更でskipDraft closeが中止された場合はローカルファイル削除も中止する。
- **検証**: 最新変更で`npm run compile`、`npm run typecheck --workspace web`、`npm run check:help`、`npm run test:web`はPASS。Web unit 87/87、Chromium/WebKit E2E 316/316 PASS。`npm run build:web`、`npm run vscode:prepublish`、`npm run check:ai`、`npm run check:legal`、Implementation Contract検証は前回レビューHEADでPASS。Root unit 1,138/1,138 PASS。root `npm test` は既存Issue #162のVS Code表示E2E「crossfades the previous bank…」で失敗したため、その後続フックは未実行。`npx @vscode/vsce ls` は `npm.flatt.tech` のDNS `ENOTFOUND` で未完了。最新HEADのRequired Checksと自己レビューをPR上で確認する。Viteは既存500 kB超chunk警告を出す。WebKitは実macOS SafariではなくPlaywright WebKit。Credentialed Google OAuth/DriveとローカルSafariDriverは未実施。
- **文書オーナー**: `docs/specs/web-app.md`、`docs/specs/gui_design.md`、`docs/design/web-app.md`、英日Help、`docs/help/help-manifest.json`、本項。

## Issue #168: Web Drive接続・フォルダー操作のアカウント分離

- **状態**: 承認済みImplementation Contract comment `7100822517`（7,529 bytes、SHA-256 `caf2717d9fe62e5fc7b1dba58de4cb3e2c1eb5ab2c33142b077cb23c59fde5e3`）に基づく実装を[PR #199](https://github.com/puchinya/vscode-guitar-dsl/pull/199)で提出。PRは追加レビュー指摘を含めて修正中で、最新 `main` を取り込み済み。最新HEADのRequired Checksを再実行してmaintainerレビューへ戻す。Milestone #1、対象バージョン `0.1.0`。
- **変更**: OAuth token/account候補をDrive `/about` 検証後に一括公開し、`expires_in` の期限をGIS callback時刻に固定する。Drive接続試行・復元の世代と、フォルダー選択時に捕捉したaccount/Drive instance/appData desired stateを照合し、旧アカウントの遅延結果が新アカウントの設定・Explorer・タブへ適用されないようにする。復元起点のタブcloseは捕捉したsession validityを下書き保存後とタブ削除直前に再確認する。appData retry時も捕捉済みDrive sessionから最新 desired stateを再構成する。アカウントごとのタブとIndexedDB下書きは保持する。
- **検証状況**: 最新コードでWeb unit 87/87、遅延Drive restore closeの回帰E2EはPlaywright Chromium 1/1、WebKit 1/1、`npm run build:web`、`npm run compile`、`npm run vscode:prepublish`、`npx @vscode/vsce ls` はPASS。vsce一覧にHelp/AI assetsを含み、`docs/help/` は除外。設定済み `verify_final` は `npm test` で終了コード1となった（前回の単体実行ではIssue #162のE2E 2件がタイムアウト）。最新HEADのGitHub Required Checksはpush後に再実行する。実Google OAuth/Drive、iOS/iPadOS Safari、実PDF保存、物理音声出力は未実施。
- **文書オーナー**: `docs/specs/web-app.md`、`docs/design/web-app.md`、本ステータス。

## Issue #197: 法的文書ページ内部リンクの環境分離

- **原因**: #192 / PR #195 はWebから法的文書への入口を修正したが、`scripts/generate-legal-pages.mjs::renderPage` の言語切替2リンクとフッター関連文書2リンクは依然として本番絶対URLだった。言語別6ページとJavaScript無効時の英語ベース3ページすべてに影響。
- **修正**: 生成元のクリック可能な内部リンクをルート相対に変更し、生成HTML9ページを更新。Home `/` と言語判定によるリダイレクトは変更しない。SEOの `canonical`/`hreflang` は本番絶対URL、文書本文・外部参照・CSPも維持。
- **回帰テスト**: `web/test/e2e/workspace.spec.ts` に全法的文書×英日×デスクトップ/モバイルのヘッダー・フッターリンク、同一origin、production canonical/hreflang、および実クリックとJavaScript無効英語ベースの検証を追加。
- **検証状態**: GitHub連携でコード変更。ローカル依存関係がないためこのチャット内でnpmの実行は未検証。PRのCIで最終確認し、CloudflareデプロイはPRでは実施しない。

## Issue #192: Web法的文書リンクの開発／本番環境分離

- **問題**: Issue #188 / PR #190のWeb HelpメニューとWelcomeのライセンス・プライバシーポリシー・利用規約リンク、および紹介サイトのフッターのリンクが本番の `guitardsl.app` を固定参照し、開発サイトからも本番へ遷移していた。
- **修正**: `WelcomePage.vue::legalHref` と `workspaceRuntime.ts::openHelpMenu` のリンクをアプリ内のルート相対パスに変更。開発・本番・ローカルの各アプリホストで同じ環境内の静的ページを開く。紹介サイトは既存の `__APP_URL__` ビルド置換により `wwwdev` → `dev`、`www` → 本番アプリを参照。日本語／英語、`noopener noreferrer`、公開法的文書の本番canonical設定は変更しない。
- **回帰テスト**: `web/test/e2e/workspace.spec.ts` はWelcomeの日英リンクとHelpの相対URL・実際の解決先origin・新規タブの安全属性を検査し、`scripts/verify-marketing.mjs` は各build targetのフッターリンクが対応するapp URLと完全一致することを検査。
- **検証状況**: 本変更はGitHub連携で実装。実行環境にリポジトリのローカルcheckoutがないため、npmビルド／ブラウザE2E／両環境のmarketingチェックはこの作業セッションでは未実行。PRのCI結果で確認する。Cloudflare実デプロイ・公開4ホストのreadbackも未実施。

## Issue #188: Web ようこそ・チュートリアル・Help・法的文書

- **状態**: `feature/188-web-welcome-tutorial-legal-pages` の [PR #190](https://github.com/puchinya/vscode-guitar-dsl/pull/190) はレビュー中。最新レビュー #6019392636 のP1（TAB視覚受入れゲート）とP2（モバイルEscape優先順）、C006/C007を修正し、Issue ownerの指示でTAB描画も本Issueに含めた。Contract comment 7097507228（SHA-256 `133f3b8375521f5d23dc5f4b8b55f536ef8233aadedf78da5a21f6b7640b6fdf`）に対象・受入条件を固定済み。commit/push済み。GitHub Required Checks 5/5、現HEAD self-review、delivery-checkはPASS。Issue #188とPR #190はreview中。バージョン `0.1.0`。
- **実装**: IndexedDB の `web-welcome-v1` 設定を使う非文書Welcomeタブは、見出し・説明の下にフラットな2列を配置する。左列は枠なしの3アイコン操作と保存案内、右列はHelp、Terms、Licenses、Privacy、Source codeの順のnamed navigationで、狭いエディタ領域では保存案内の下・抑制checkboxの前に縦積みする。法的URLは現在のUI言語を維持し、Helpは既存 `help.open` を呼ぶ。10ステップTutorialはInspectorと切替可能な右Dockペインとして既存の楽譜／Inspectorを保持する。完了はステップ6/10のFinishでのみ保存し、Aを残してBを別ファイルに複製／作成する説明に直した。Clipboard用fixtureは意図した空行と小節群を保持する。モバイル右Dockの表示は一時状態で、Escape/reloadがデスクトップInspector設定を変更しない。Welcome経由のDrive接続も保留中のインポート／複製結果を世代ガード付きで照合する。A/Bレッスンfixtureと比較表は `docs/tutorials/` に置く。Helpメニューは旧8操作にGuitarDSL紹介を加えた9操作。MIT/第三者ライセンスと日英Privacy/Termsの静的9 URLは維持する。
- **検証（2026-11-23）**: 最終root `npm test` はPASS（unit 1,138件、Extension E2E 131件PASS/6 pending、Web unit 84/84、Web E2E 276/276）。`npm run compile`、`npm run build:web`、Help/AI/legal sync（legal 9ページ・74本番依存）、開発/本番 `build:marketing` と `check:marketing`、TABアンカーunit、モバイルEscape E2E（Chromium/WebKit）、`npm run vscode:prepublish`、`npx @vscode/vsce ls`（1,661項目）、`validate-docs --issue 188`（7文書オーナー）、`verify-implementation-contract 188`、`git diff --check`はPASS。Web E2E単独の初回実行で一時失敗を検出したが、再実行276/276 PASS後のroot全体実行もPASS。
- **未確認事項**: 原譜の書誌と公開条件は[広島大学図書館デジタルアーカイブ](https://dc.lib.hiroshima-u.ac.jp/da/en/4102)を参照し、譜面から16小節を比較表へ転記して5半音下への移調を記録した。B版の実音を聴いての原曲照合は実施していないため、**C010のメロディ聴取受入はBLOCKED**とし、聴取済みとは扱わない。レビュー指定に従い、**I006（実Google OAuth/Drive）とI016（デプロイ後の4-host readback）は未確認**。実メール配信、Google審査、iOS/iPadOS Safari、支援技術もNOT RUN。Cloudflareの転送設定確認は配信テストではない。`build:web` では既存の大きな `workspaceRuntime` chunk（約1.13 MB）のVite警告が出るがbuildは成功。
- **画面証拠**: Issue #188 §2.1.1.2 に従って更新した英語desktop/ChromiumのWelcome、日本語mobile/WebKitの上部・リンク一覧スクロール画像、Helpメニュー英日×Light/Dark×1600×900/1280×800の8枚、Tutorial画面を[evidence/issue-188/README.md](evidence/issue-188/README.md)に保存。TAB実アプリ画像を撮り直し、拍の数字中心へリズム記号を揃えた。fixture・PNG・公開WebPのrevision-bound manifestと描画座標検査を開発/本番marketingゲートに追加した。
- **文書オーナー**: docs/specs/extension.md、docs/specs/web-app.md、docs/specs/gui_design.md、docs/design/tab-notation.md、docs/design/web-app.md、docs/tutorials/、docs/legal/、docs/help/、media/help/、docs/status/implementation-status.md、本項の画面証拠。

### Product introduction / CI/CD 追加契約

- **状態**: 元の追加契約（comment 7072685483）に基づく紹介ページとCI/CDは既存PR #190に含まれる。契約追補（comment 7097507228）で追加したTAB描画・revision-bound視覚ゲート・モバイルEscapeを実装し、最新PR指摘を解消した。最新HEADのrequired checks、self-review、delivery-checkはPASS。本番配信と4ホストの実応答確認は未実施。
- **実装**: `marketing/src/` にJavaScript不要の日英静的ページ、`marketing/examples/` にコンパイラー検証済み3譜例、`marketing/public/images/` にアプリ実画面から作成した4画像を追加。TAB rhythm stems/flags/beamsは同拍フレット中心に揃え、`scripts/verify-marketing.mjs` はC fixture・実アプリPNG・公開WebPのSHA-256、rendered SVGのアンカー座標、`dist`内コピーを検証する。About/Help dialogが開いている間はmobile Tutorial drawerのEscapeを抑止せず、モバイルE2Eで2回のEscapeとfocus returnを確認する。環境を明示して`marketing/dist/`を生成する既存ビルダー、`www.guitardsl.app` / `wwwdev.guitardsl.app` 用Worker設定、Helpから別タブで紹介ページを開く操作を維持。既存アプリWorkerと`wrangler.jsonc`は変更せず、実デプロイは行わない。
- **検証（2026-11-22）**: `npm ci`、開発/本番 `npm run build:web`、両targetの `build:marketing` / `check:marketing`、両環境URLを使ったHelp Chromium E2E、`npm run test:web`（unit 81/81、Chromium + WebKit E2E 264/264）、`npm run check:help`、`npm run check:legal`（9ページ、74本番依存）、`npm run check:ai`、`npm run compile`、`npm run vscode:prepublish`、`npx --yes @vscode/vsce ls`（1,661行）、`validate-docs --issue 188`（4文書オーナー）、`verify-implementation-contract 188`、現HEADの30項目self-review、およびPRのrequired checksはPASS。開発/本番成果物は8パスで一致し、2 HTMLの差は環境ホスト値のみ。不正なtargetは出力を変更せず拒否。`npm test` は既存Issue #158 の `E2E-PB05` で `assertTabInventoryRestored` のタブ一覧復元検査が1件失敗し、Web suiteへ進む前に終了した。Web suiteは別途PASS。`delivery-check 188 190` はself-review C006/C007のTAB画面不一致でBLOCKED。
- **レビュー是正の検証（2026-11-23）**: `npm test`（unit 1,138、Extension E2E 131 PASS/6 pending、Web unit 84/84、Web E2E 276/276）、`npm run build:web`、両targetのmarketing build/check、Help/AI/legal sync、TABアンカーunit、モバイルEscape E2E、`npm run vscode:prepublish`、`npx @vscode/vsce ls`（1,661項目）、`validate-docs --issue 188`、Contract readbackはPASS。実デプロイと4-host live readbackは未実施。C010/I006/I016は契約どおり検証済み扱いにしていない。
- **画面証拠**: 4つの元PNGと日英×Chromium/WebKit×desktop/mobileの8ページ画像、訂正後の実アプリTAB画像と視覚受入manifestを[evidence](evidence/issue-188/README.md)に保存。TABの拍位置、数字、stem/flag/beamを一致させ、実アプリPNGとfixture/WebPのhashおよびrendered SVG座標をmarketingゲートで検査する。
- **配信ゲート**: Cloudflareの読み取りでzoneがactive、`Always Use HTTPS=on`、SSL mode `Full` を確認。4ホストのDNS/Worker設定は未配信で、現在のcustom domainはアプリapexのみ。デプロイ、HTTP転送、証明書、および4ホストの本番readbackは未実施。契約に従い配信済みとは主張しない。

## Issue #186: Google Drive の不要な競合ダイアログ

- **状態**: `feature/186-drive-conflict-rebase` で実装中。Milestone #1、対象バージョン `0.1.0`。Drive の metadata 変更と本文競合を分け、stable readで確認できた同一本文はPATCHせず、最終確認済みbaselineのままなら最新metadataへrebaseして保存する。再オープン時はDrive本文を保存済みbaselineとローカルdraftの両方と比較し、第三の本文だけを真の競合として扱う。
- **同期安全性**: appDataのschema v1とpending形式を維持し、account/Drive/workspace-generation-scopedな最新desired sequence、pending先行永続化、同値同期の抑止を追加する。古いPATCHの結果が不明なら次の同期で最新remoteを読み、desiredと異なる場合は選択を求める。Keep local後の再PATCHはその表示済みremote snapshotに対する一回だけで、競合が続けば再度選択を求める。接続中のフォルダー検証は読み込んだDriveセッションを基にして、復元前のローカルタブ一覧でDriveタブ参照を上書きしない。接続中に要求されたappData同期は復元完了後に最新状態から再評価する。
- **Driveセッション**: Drive保存はaccount、API instance、Drive/workspace generation、tab/file IDを保持し、PATCH応答後にセッションが終わっていれば追加readbackやIndexedDB commitを行わない。保存前にcanonical library rootとscoreのparent chainを再確認する。
- **文書同期**: 正本は [`docs/specs/web-app.md`](../specs/web-app.md) と [`docs/design/web-app.md`](../design/web-app.md)。ユーザーHelpは [`docs/help/ja/features.md`](../help/ja/features.md) / [`docs/help/en/features.md`](../help/en/features.md) から生成し、manifestを更新する。
- **レビュー指摘対応の検証（2026-11-21 / `feature/186-drive-conflict-rebase`）**: `npm run compile`、`npm run test:unit`（1,138件）、Web unit（79件）、`npm run build:web`（Web型検査とproduction build）、Chromium E2E（120/120）、WebKit E2E（120/120、2 workers）、Safari smoke（Safari 26.6.2、7/7 checks）、`npm run vscode:prepublish`、`check:help`、`check:ai`、`validate-docs --issue 186`（3 owners）、`git diff --check` はPASS。最後のリクエスト継続ガード変更後もreview対象E2EはChromium/WebKit合計16/16 PASS。VSIX inventoryはWeb専用の修正のためNOT RUN（ローカルに`@vscode/vsce`がなく、`npx`が完了しなかった）。`npm test` は以前のユーザー指示に従いExtension E2Eを再実行しないためNOT RUN。実Google OAuth/DriveとiOS/iPadOS SafariはNOT RUN。GitHub Required Checksは変更をpush後に確認する。
- **最新レビュー指摘 #7060543711（PWA更新中のremote復元）**: 更新準備中にremote設定を選んだら現在の更新試行を中断し、入力ロックを保ったままremote folder/Drive tabsを復元する。すべて復元できた後にだけaccount-keyed pendingを消し、失敗時はpendingとdraftを保持してエラー状態にする。復元成功後は次のUpdateでworkspace freshnessを新規評価する。本番PWA E2Eは別のremote library root/scoreを使い、失敗・再試行成功、pendingのIndexedDB削除、画面上のidle状態、PATCH回数不変、次回Updateでの再読み込みとdraft保持を検証する。
- **最新レビュー修正の検証（2026-11-21 / ローカル作業tree）**: `npm run compile`、root unit（1,138件）、Web unit（79件）、`npm run build:web`（typecheck/build）、Chromium E2E（120/120）、WebKit E2E（120/120）、production PWA E2E（3/3）、`npm run vscode:prepublish`、`npx @vscode/vsce ls`（1,640項目）、`check:help`、`check:ai`、`validate-docs --issue 186`（3 owners）、`git diff --check` はPASS。最終的なロック内Explorer復元変更後もproduction PWA E2E（3/3）と既存remote復元E2E（Chromium/WebKit 1/1ずつ）はPASS。PWA中のローカル設定選択ケースも同じ3件のproduction PWA suiteでPASS。集約`npm test`は以前のユーザー指示によりNOT RUN。実Google OAuth/Drive、iOS/iPadOS Safari、Safari smokeはNOT RUN。専用WebKit production-PWAのローカル試行ではモックDrive account lookupが401となり2件失敗・cold-start 1件成功したため、そのrunner/config変更は採用せず、production PWA gateは設定済みChromium suiteで検証する。
- **3回目レビュー指摘 #7061519264 の修正（2026-11-21）**: remoteのライブラリ未設定状態（`unasked` / `deferred`、Driveタブ参照なし）を復元可能にし、root作成やappData書込みをせずpendingを消去する。`unasked` のセットアップ確認は復元キューとworkspace lockを解放した後に表示し、Laterは選択remote状態を変更しない。欠落・不一致root、rootなしのDriveタブ参照はfail-closedでpendingとdraftを保持する。
- **3回目レビュー修正の検証（2026-11-21 / ローカル作業tree）**: `npm run compile`、`npm run build:web`、`check:help`、`check:ai` PASS。Chromium E2Eではrootless unasked/Later、deferred復元、rootなしDrive参照、root ID不一致の新規4ケースと、既存local優先・ambiguous desired・BFCacheケース5件がPASS。WebKitでも同9ケースPASS。production Chromium PWAのrootless unasked/Laterは1/1 PASSし、pending削除、lock解除、PATCH回数不変、次のUpdate選択を確認。集約`npm test`は以前のユーザー指示によりNOT RUN。Safari smoke、実Google OAuth/Drive、iOS/iPadOS SafariはNOT RUN。

## Issue #181: Web Vue I18n 11.4.22

- **状態**: `feature/181-vue-i18n-11-4-22` で実装。対象バージョンは `0.1.0`。Controller / IndexedDBをlocaleの唯一の所有者に保ち、Vue I18n 11.4.22の静的en/jaメッセージをsnapshotからComposerと`html[lang]`へ一方向投影する。Controller生成メニュー・Help/Inspector DOM・共有packageの翻訳ownerは維持。
- **検証（コード/テストHEAD `66eaae91520e62f989deec073c4c5857e9eaebac`、再検証PR HEAD `3a2cf6b3b1027dae5b4803a1112f02a495f50ebd` / 2026-11-19）**: `npm run test:unit` 1,138/1,138、`npm run test:web` はWeb unit 59/59・Chromium/WebKit E2E 168/168、`npm run compile:all`、`npm run build:web`、Production PWA E2E、Safari smoke、`npm run vscode:prepublish`、`check:help`、`check:ai`、`validate-docs --issue 181`、`git diff --check` がPASS。PR HEAD `3a2cf6b` のGitHub Required Checksも4/4 PASS（agent-required-check、web-spa-chromium、web-spa-webkit、safari-smoke）。`npm test` はscope-clean HEAD `c7c327e493f68f575e5a1f14a3f69c8f85044569` で実行し、unit 1,138件とcompile:allの後にExtension E2EのWorkbench復元で終了コード1。その後unitとcompileは再確認済み。ユーザー指示に従い、VSCode Extension E2Eは再実行していない。後続PR commitはstatus文書だけを変更し、コード/テストはHEAD `66eaae9` と同一。
- **VSIX実測（2026-11-19 / 測定時PR HEAD `1832c5c`）**: `@vscode/vsce` 4.1.1の`vsce ls`で1,640 entriesを確認。`vue-i18n`/`@intlify`/`web/`/`docs/help/`は0件で、curated Help/AI必須ファイルを含み、development pathsは0件。既定npm mirrorのDNS失敗後、共有cacheを変更せず一時cacheと`https://registry.npmjs.org`を指定して実測した。
- **過去HEADでの実測（2026-11-17 / `5b6c0b6808f044ec0b24f113478dc1e74addd6ea`）**: VSIX inventory 1,640 entriesを確認し、`vue-i18n`/`@intlify`/`web/`/`docs/help/`は0件と記録。
- **視覚証拠**: Chromium、1600 × 900 CSS pxの[English UI](evidence/issue-181/vue-i18n-en-1600x900.png)と[日本語UI](evidence/issue-181/vue-i18n-ja-1600x900.png)。両画面でExplorer、Menu、Editor、Inspector、Problems、status barの表示を確認し、[Issue #181のcomment](https://github.com/puchinya/vscode-guitar-dsl/issues/181#issuecomment-6957229813)へ添付済み。
- **配布と未検証**: VSIX inventoryは測定時PR HEAD `1832c5c` で確認済み。実Google OAuth/Drive、物理音声出力、iOS/iPadOS Safari、OSネイティブUndo/RedoとPDFファイル保存はNOT RUN（Safari smokeの契約対象外）。VSCode Extension E2Eはユーザー指示によりスキップ。PR #182はopen。
- **注意事項**: full-tree `npm ci` は17 vulnerabilities（2 low / 3 moderate / 12 high）を報告した一方、今回指定されたproduction Web dependency auditは0件。Viteは既存の500 kB超chunk warningを出し、WebKitサーバー終了時に`Importing a module script failed`を1回出力したが、関連Playwright suiteのexit codeは0。

## Issue #180: Web版Google Driveライブラリ

- **状態**: `feature/180-google-drive-library` で実装。開発中の新仕様として旧保存先・旧IndexedDB設定の移行やファイルのコピーは行わない。接続時にマイドライブ直下の `GuitarDSL` をライブラリとして使い、同じ物理フォルダーIDを保つ。現行appDataのIDは同一の正準ルートだとmetadataで確認できる場合だけ再利用し、新規ルート作成の確認は正準ルートがない場合に限る。
- **表示名（2026-11-21 / PR #185）**: Explorerのライブラリルートは日本語「ライブラリ」、英語「Library」に短縮する。フォルダー・展開・メニューの余白と幅220pxは維持。Google Drive上の実フォルダ名 `GuitarDSL`、ID、OAuth、保存処理、初回設定画面の製品名は変更しない。
- **機能**: Explorerに実フォルダー階層と対応する楽譜を遅延表示。Pickerは選択元を変更せず、選択したライブラリフォルダーへのコピーインポートだけを行う。フォルダー作成・名前変更、楽譜の名前変更・複製・ライブラリ内移動、右クリックとShift+F10のメニュー、Google Driveで開く操作を追加。
- **レビュー指摘対応（2026-11-21）**: Driveにあるファイルの実MIME型が`text/plain`または`application/octet-stream`の場合だけPicker選択とCOPYを許可し、作成されたコピーのMIME型もreadbackで検証する。COPY前に保存するjournalには本文を含めず、UTF-8本文のSHA-256を保存して、成功判定・既知ID・操作markerの復旧時に内容一致を確認する。digestのない旧journalは元ファイルを再読込し、現在の本文とコピーが一致した場合のみ復旧し、それ以外は未解決のまま保持してCOPYを再試行しない。Safari smoke fixtureにも許可MIME型を設定した。Explorerに32pxのライブラリ行と22pxのGoogle Drive状態行を実装し、幅220px/236px、英語/日本語、折りたたみ状態を検証。
- **検証（2026-11-21 / 確認済みコードHEAD `3414f12`）**: `npm run check:help`、`npm run check:ai`、`python3 -m agent_workflow validate-docs --issue 180`、`git diff --check`はPASS。幅220/236px・英日・折りたたみ状態のExplorer配置E2EはChromium 3/3 PASS。GitHub Required Checksは4/4 PASS（`agent-required-check`、`web-spa-chromium`、`web-spa-webkit`、`safari-smoke`）。Chromium job内のproduction PWA E2EもPASS。親HEAD `a138ef1` では保存・改名テストが接続状態の5秒待ちで一度失敗したが、最新HEADのChromium/WebKit全suiteでは再現しなかった。VS Code拡張に影響しないWeb専用変更のため、ユーザー指示に従ってVS Code Extension E2Eは省略。
- **画面証拠**: [ローカルとDriveルートの位置を揃えた接続状態行、日本語ダークテーマ220pxの接続済み状態を含むChromiumスクリーンショット](evidence/issue-180/README.md)。OAuth/Drive APIはモックで、本番Googleアカウントの画面ではない。
- **未検証**: 実Google OAuth/Drive、本番Googleアカウント上のアクセス、iOS/iPadOS SafariはNOT RUN。OAuth/Drive APIはテストでmock。
- **注意事項**: Vite buildは既存の500 kB超chunk warningを出すが成功。wasm-packはこの環境用の事前ビルド済みwasm-bindgenを取得できず、cargo install fallbackで `vscode:prepublish` が成功。実Google OAuth/DriveはNOT RUN。

## Issue #176: Web版Pinia 4表示ストア統合

- **状態**: Issue comment `6918080883` の承認Contract（18,756 bytes、SHA-256 `ce8054df6064f9c90c59de32f329fd7194be89a54ec87bad6bb12347120167d7`）に基づき実装。ソースHEAD `fca2d35ea3169b74815fc36a00c1a5cd0e56fd94` の内容はmainのmerge commit `642c82600efbc8c3d56e65dbbaa863f63333d239` に含まれ、両者のtree hashは一致する。Document impactはWebの外部動作不変、設計とStatusを更新としてIssue本文とContractに記録した。
- **責務境界**: Pinia 4.1.0と`@vue/devtools-api` 8.2.1はWeb workspaceだけに追加。StoreはController snapshotの浅い表示projectionとProblems件数getter、単一subscriptionだけを持ち、source/revision、Drive、保存、音声、PWA、command ownerはControllerに維持。通常終了はdetach後にdisposeし、persisted BFCache遷移ではsubscriptionを維持する。HeaderBar/ProblemsPaneはStoreを直接参照し、他の子は既存snapshot propsを維持。
- **検証（2026-11-16 / macOS arm64）**: `npm ci`、`npm run compile`（`npm test`の`compile:all`と`npm run vscode:prepublish`内）、`npm run typecheck --workspace @guitardsl/web`、`npm run build:web`、`npm run vscode:prepublish`、`check:help`、`check:ai`、`npm run test:unit --workspace @guitardsl/web` 55/55、root unit 1,138/1,138、VS Code/Electron E2E 131 passing / 6 pending、PWA E2E 2/2、Safari smoke PASS（Safari 26.6.2）、`validate-docs --issue 176`、`git diff --check` はPASS。Chromiumは75 PASS / 1 SKIPPED。VSIX inventoryは1,640 entriesで、Pinia/devtools関連パスは0件。
- **ブラウザー未通過**: 独立WebKit全体は74 PASS / 1 SKIPPED / 1 FAIL（非persisted `pagehide` 後のIndexedDB read件数）。最終`npm test`ではWebKit 149 PASS / 2 SKIPPED / 1 FAILとなり、`workspace.spec.ts`のHelp popup待ちが30秒でtimeoutした。初期アプリ準備後に同じBFCache計測を開始する待ちを追加し、focused WebKitは1/1 PASS。ローカルWebKit全体はPASS扱いしない。PR #177 のRequired ChecksはソースHEAD `fca2d35ea3169b74815fc36a00c1a5cd0e56fd94` で4/4 PASS（agent-required-check run `43886244363`、Chromium run `43887859703`、WebKit rerun attempt 2、Safari smoke run `43887859703`）。
- **未検証**: 実Google OAuth/Drive、iOS/iPadOS Safari、Windows/Linux、スクリーンリーダー、物理音声出力はNOT RUN。`npm ci`は全依存ツリーで9件（low 4 / moderate 5）のnpm audit noticeを表示したが、このIssueでは個別監査していない。

## Issue #174: Web版 Vue 3 + PWA

- **状態**: 先行Contract（Issue comment `6892365767`、SHA-256 `24b0363ae66afcf06ce06310255fb1a3be33af90aadfe30c62671c7ce1180164`）を、review `5910749867` 対応Contract（Issue comment `6894566988`、SHA-256 `d4c9ef31348a5059cecb5d8bec5d91ba50b37b081bcd8609912c9863735dc851`）でsupersedeした。2026-11-15の統合review `PRR_kwDOUmfIls8AAAABYFfVCg` による6件を含む最新Contract（Issue comment `6896529429`、SHA-256 `662da6204fb1979b8405e7769ae9b78ee533dbe49460e7271bf3e82f7989f0de`）を公開し、Issue #174 は `phase:review`。A/P1、A/P2 2件に加え、Drive list ordering、DSL derived-state cache、update notice accessibilityを本Issueの修正範囲とした。6件の指摘はPR #175で修正・検証済み。最新review `5911843819` のA/P2は、BFCache復帰前にIndexedDBの実保存基準を再読込し、退避前の世代に属する書込結果を無視しつつ競合を検出する修正と回帰テストを追加した。Drive一覧は同一セッション内で最新要求を優先し、ファイルopenはaccountとdrive generationを検証する。永続プロファイルのcold offline起動を検証し、score/line-offsetの派生cacheを再利用・破棄する。更新案内は非modalのpolite live regionとする。VS Code拡張・共有パッケージ・既存配布triggerは変更対象外。
- **PWA**: `npm run build:web` はPASS。Workbox `generateSW` は同一originの静的資産20件、合計 **12,287.40 KiB** をprecacheする。Regular/Bold日本語PDFフォントと遅延アプリchunkを含む。外部API応答や文書をruntime cacheしない。本番PWA E2EはRequired Checkに含まれる。
- **画面証拠**: [Chromium実画面・DOM寸法](evidence/issue-174/README.md)。1600×900のワークスペースと390×844の狭幅状態、接続時のDriveアクセス範囲・競合注意書きを撮影し目視確認。狭幅でdocument scrollWidthは390px、source/score paneがともに存在する。
- **検証**: 作業treeで `npm run compile`、`npm run vscode:prepublish`、`npm run build:web`（`vue-tsc`込み）、Web unit 51/51、`npm run test:web` 142 passed / 2 skipped、production PWA E2E 2/2、Safari smoke 7/7、`npx @vscode/vsce ls` 1,640件、`check:help`、`check:ai`、`validate-docs --issue 174`、`git diff --check` はPASS。BFCacheの遅延clipboard復帰、Drive openの古いaccount/generation拒否、Drive listの古い成功応答・401拒否、persistent-profile cold offlineを追加検証。ブラウザー履歴back/forwardのBFCache復元は環境依存で2件SKIPPED（PASSには含めない）。PR #175のCIではheader-menu E2Eが初期文書復元前の空sourceを取得してFAILしたため、既定文書を待つよう修正し、該当Chromiumケースは1/1 PASS。その後のproduction PWA CIはEditメニューのPaste検索がOS/ブラウザー間のaccessible name区切り差で2回FAIL。locatorをPaste prefixで検索するよう変更し、production PWA E2Eはローカルで2/2 PASS。最新PR Required ChecksはPR #175の状態を参照する。ローカル `npm test` はFAIL。既存Issue #158 PB05のWorkbench state restorationでP136 `changed pre-existing tab order or position` が発生し、後片付けで既存7タブのcolumn 2内順序が入れ替わった。VS Code E2Eは130 passed / 6 pending / 1 failedで、`npm test` はWeb suiteに到達しなかった。Web suiteは個別実行で上記の通りPASS。`npm run vscode:prepublish` のWasmビルドは当環境のprebuilt wasm-bindgenがないためCargoへfallbackしたが完了。Safari smoke環境はmacOS arm64 / SafariDriver 26.6.2。Viteはminify後500 kB超chunkを警告する。
- **BFCache下書きCAS再調停（2026-11-16 / review `5911843819`）**: 修正後の `npm run compile`、`npm run build:web` はPASS（20 assets / 12,289.56 KiB）、root unit 1,138/1,138、Web unit 51/51、対象Chromium E2E 2/2（commit済み下書き、古いscheduled write成功/失敗、Clipboard復帰）、`check:help`、`check:ai`、`validate-docs --issue 174`、`git diff --check` はPASS。指示によりroot `npm test` のVS Code/Electron E2Eは今回実行していない。以前の別revisionにおけるP136失敗は上記の通り。
- **BFCache復帰中の再退避（2026-11-16 / review `5913437325`）**: persisted `pagehide` は復帰照合中でも世代を進め、新しいbaselineを取り直す。古い照合結果ではinteraction/audio lockを解除せず、Explorer/Drive処理も始めない。回帰E2EはChromium 2/2、WebKit 2/2 PASS。CIの先行commitではWebKitの新規ケースが接続時の初期Drive一覧を安定待ちせず失敗したため、一覧要求の完了後に測定基準を取るよう修正した。次の`pageshow`後の照合完了でのみ編集とdraft保存が再開し、非persisted exitも保留中resumeを無効化する。`npm run compile`、root unit 1,138/1,138、Web unit 51/51、`npm run build:web`（20 assets / 12,289.57 KiB）、`npm run vscode:prepublish`、Help/AI/doc checksはPASS。環境のDNSエラー（`npm.flatt.tech` / `ENOTFOUND`）により現HEADの`npx @vscode/vsce ls`は未実施。指示によりroot `npm test`のVS Code/Electron E2Eは省略。
- **PWA実行証拠**: 本番ブラウザーでservice workerの導入後にofflineへ切替え、Local文書の編集・Preview・PDF出力を確認（PDF `%PDF-`、ページ数>0）。下書きのIndexedDB保存失敗・IME composition中は更新を拒否し、Drive media PATCH中は更新を保留。appData PATCH中はUpdateを処理中のまま待ち、同期完了後にだけ切替・draft復元した。キャッシュURLは全て同一originで、Google OAuth/Drive等のURLは含まれない。
- **未検証**: 実Google OAuth/Drive、iOS/iPadOS Safari、macOS DockアプリとSafari間のストレージ共有、実機へのPDF保存、物理音声出力、Windows/Linux、スクリーンリーダーはNOT RUN。Safari UI Undo/Redoと実OS PDF保存はこのSafari smokeの受け入れ対象外。

## Issue #172: Web Compact IDE

- **状態**: PR [#173](https://github.com/puchinya/vscode-guitar-dsl/pull/173) の2026-11-15レビュー5点を実装修正し、コードcommit `8e39420` を同PRへpushした。部分OAuth許可の拒否、同期失敗後の確認付き切断、同一タブCloseのPromise共有、SVG寸法/Problems導線の仕様訂正、共有Preview差分の除去を含む。GitHub Required Checksは [run 43691257311](https://github.com/puchinya/vscode-guitar-dsl/actions/runs/43691257311) と [run 43691257351](https://github.com/puchinya/vscode-guitar-dsl/actions/runs/43691257351) で4/4 PASS。Issue #172 は `phase:review`、PRは未マージ。
- **適用範囲**: 承認済み統合契約 Issue comment `6887610090`、23,527 bytes、SHA-256 `cd672d20cac9233dabdf514632db589c0125af310fc370d51eb3ab1e4d1ad943` を照合済み。Google Cloud OAuth同意画面の本番変更と実OAuth/Drive検証は未実施。トークンはメモリ内のみ。
- **画面証拠**: [画面一覧・ブラウザー検証](evidence/issue-172/README.md)。英日×ライト/ダークの1600×900、1280×800、日本語Darkの接続Drive・複数Local文書・実診断を含む参照状態、初回Drive接続、File/Edit/View、Explorer/Inspector/Problemsのメニュー、ヘッダーidle/hover/keyboard focusを取得。DOMRectで領域寸法とProblems列の整列を計測。
- **ブラウザー検証**: Web unit 45/45 PASS、Playwright Chromium 68/68 PASS、Playwright WebKit 68/68 PASS、SafariDriver smoke 7/7 PASS (macOS arm64 / Safari 26.6.2)。部分スコープ、初回appData 403後の切断、PATCH失敗後のA→B→A切替とpending復帰、同一タブCloseとremote restoreの競合を確認した。Safari UI Undo/Redo・OSファイル保存、iOS/iPadOS、実OAuth/Drive、物理音声はNOT RUN。
- **最終ゲート**: `npm run compile`、`npm run build:web`、`npm run vscode:prepublish`、VSIX inventory 1,256項目、`check:help`、`check:ai`、`validate-docs --issue 172`、`git diff --check` はPASS。`npm test` のroot unit 1,138/1,138とVS Code/Electron E2E 131 passing / 6 pendingはPASS。その後の並列Web browser runは134/136で終了し、既存Preview edit E2E 1件とWebKit geometry E2E 1件が失敗した。両ブラウザーを分離したRequired Check相当は各68/68 PASS。Web unit 45/45、Safari smoke 7/7もPASS。Viteは500 kB超chunkを警告。prepublishのwasm-bindgen事前ビルド取得は非対応プラットフォームのためCargo fallbackで成功。

## Issue #166: Web SPA 版 GuitarDSL

- **状態**: PR [#167](https://github.com/puchinya/vscode-guitar-dsl/pull/167) は 2026-11-14 に `main` へマージ済み。Issue #166 はSafari受け入れ条件追加により再オープンされ、PR [#171](https://github.com/puchinya/vscode-guitar-dsl/pull/171) とブランチ `feature/166-safari-browser-e2e` で対応中。既存実装は IndexedDB の競合保全、共有 Inspector／コード図 UI、保存状態、構文ハイライト、設定・コード進行Inspectorの両ホスト差を含む。Issue #166 の Architecture Decision Addendum（comment `6860479905`）に従い、通常保存は既存Drive fileIdへのPATCHに変更する。保存前に検知した競合は書込みを拒否し、同一アカウント／ファイルへのアプリ内保存は直列化する。GET→PATCH間の別端末競合は明示的に許容し、Drive一覧UIとHelpで周知する。再オープン分のレビューとPR完了ゲートは未完了。Milestone `0.1.0` を維持し、VS Code 拡張の TextEditor と既存配布経路を保持する。
- **Safari受け入れ条件**: PRごとにPlaywright Chromium（Linux）、Playwright WebKit（macOS。Safariの代替とは扱わない）、SafariDriverによるApple Safari smokeを実行し、いずれもRequired Checkとする。WebKitでネイティブUndo/Redoを自動確認する。Safari smokeはUndo/RedoとOSファイル保存を実行せず、IndexedDB編集・再読込復元、Preview/Inspector、PDF Blobの`%PDF-`署名・ページ数・download anchor呼出し、音声排他、狭幅/フォーカス、保存失敗後のsource export、mock OAuth/Picker/Driveを確認し、Downloadsを変更しない。通常Safariの手動確認・証跡は受け入れに不要であり、未実施項目はNOT RUNと記録する。実OAuth/Drive、iOS/iPadOS Safari、物理音声出力は対象外。
- **再開分検証（2026-11-14 / macOS arm64）**: `npm run compile`、`npm run build:web`、`npm run vscode:prepublish`、`npx @vscode/vsce ls`、`check:help`、`check:ai`、契約照合、`validate-docs --issue 166`、`git diff --check` はPASS。Web unit 33/33、Playwright Chromium/WebKit 76/76（各38）PASS。`npm test` はroot unit後のVS Code E2Eで1件失敗し、Workbench復元時の既存タブ順序不一致を報告した。同じ対象の限定診断は1/1 PASS。テスト規約に従い全体E2Eを反復していない。ローカルSafariDriver 26.6.2の初回smokeは複数項目が未通過であり、Safari合格とは扱わない。修正後HEADでのSafari smokeと3つのPR Required Checkは後続PR上で確認する。
- **再開分Safari CI（2026-11-14 / PR #171 HEAD `cd4760f6`）**: GitHub Actions run [43558015204](https://github.com/puchinya/vscode-guitar-dsl/actions/runs/43558015204) でChromium 38/38、Playwright WebKit 38/38 PASS。macOS 26.7.2 / Safari 27.2 のSafariDriverセッションとfixture読込は成功したが、System EventsからShift-1送信後のtextarea再読込でSafariDriverが応答せず、5分のstep timeoutでSafari smokeはFAIL。機械可読レポートとartifactは生成されていない。Safari native Undo/Redoは未検証でRequired Check未通過。実OAuth／Drive、iOS/iPadOS Safari、物理音声出力も未実施。
- **再レビュー指摘対応の検証（2026-11-14 / PR #171 HEAD `931ceaa`）**: Web browser run [43562909304](https://github.com/puchinya/vscode-guitar-dsl/actions/runs/43562909304) はChromiumとPlaywright WebKitがPASS、Safari smokeはFAIL。agent-required-check [43562919358](https://github.com/puchinya/vscode-guitar-dsl/actions/runs/43562919358) はPASS。Safari/macOS 27.2 / 26.7.2 のJSON artifactがuploadされ、Vite起動・SafariDriverセッション・全smokeの証跡を保持した。依存なしtextareaでは `Element.sendKeys` の `Key.chord` がtrustedなMeta keydownまで記録し、WebDriver ActionsはtrustedなMeta+Z keydownを記録したが、どちらもtextarea値を `seedx` から戻せず、`historyUndo` / `historyRedo` input eventも発生しなかった。native textarea probeと実textarea Undo/RedoはBLOCKEDで、SafariをPASSとは扱わない。独立チェックはPreview SVG 1件、PDF Blob `application/pdf` 9,565 bytes / `Untitled.pdf`、音声排他、狭幅・フォーカス、保存失敗後source export、mock OAuth／Picker／DriveがPASS。実OAuth／Drive、iOS/iPadOS Safari、物理音声出力はNOT RUN。Safari Required Checkは未通過のためPR #171はマージ保留。
- **最新再レビュー指摘対応の検証（2026-11-14 / PR #171 HEAD `8e58cfa`）**: Web browser run [43563745061](https://github.com/puchinya/vscode-guitar-dsl/actions/runs/43563745061) でChromium 38/38、Playwright WebKit 38/38がPASS。agent-required-check [43563745108](https://github.com/puchinya/vscode-guitar-dsl/actions/runs/43563745108) もPASS。Safari/macOS 26.7.2 / 27.2では依存なしtextareaへのtrusted入力はできたが、`Element.sendKeys` とWebDriver ActionsのMeta+Z後も値が `seedx` のままで、Undo/Redo eventは発生せず、probeと実textareaのUndo/RedoをBLOCKEDとした。Safari smokeはFAILで、JSON report・失敗画面を含むartifactはupload済み。独立したPreview SVG/Inspector、PDF Blob/download invocation、音声排他、狭幅・フォーカス、保存失敗後source export、mock OAuth／Picker／DriveはPASS。実OAuth／Drive、iOS/iPadOS Safari、物理音声出力はNOT RUN。required `safari-smoke` 未通過のためIssue #166はOPEN、PR #171はマージ保留。
- **再レビュー指摘への追加対応（2026-11-14 / PR #171 `b4e6f6f` のローカル検証）**: Undo probeに依存していた復元検証を「local create/edit/trusted input/draft/refresh/restore」と別の「native editor Undo/Redo」に分離し、保存済みsourceと選択タブ一覧の完全一致を確認する。監視は45秒のWebDriver command期限と230秒の固定runner期限を別タイマーにし、短い命令が続いても絶対期限でFAIL reportを確定するunitを追加。CIでは既存Downloadsフォルダー全体を同じHOME内の一意な場所へ名前変更して保持し、一時パスをDownloadsとして使用した後に元へ戻す。symlink/non-directoryは変更せず失敗する。実Safariで保存したPDFの `%PDF-` signatureとpage objectを検証し、ローカル実行はユーザーのDownloadsを変更しない。ローカルSafariDriver 26.6.2では9 checks中7 PASS、probeとアプリUndo/RedoがBLOCKED。trusted入力後も素のtextareaの値は `seedx`、Undo前後ともfocusとselectionは維持され、Meta+Z keydown後に `historyUndo` は出なかった。`Key.NULL` による終了処理でkeyUpを記録した。IndexedDB復元はsource長53と二つのタブ・選択状態まで一致しPASS。Preview/Inspector、PDF Blob生成とローカルdownload要求、音声排他、狭幅/フォーカス、保存失敗後source export、mock OAuth/Picker/DriveもPASS。ローカルでの実ファイル保存はNOT RUN。Web unit 35/35、`build:web`、`check:help`、`check:ai`、契約照合、`validate-docs --issue 166`、構文検査、diff checkはPASS。GitHub Actions run [43567984552](https://github.com/puchinya/vscode-guitar-dsl/actions/runs/43567984552) の `b4e6f6f` ではSafari jobが「Downloads is not empty」安全ガードでPDF試験開始前にFAILしたが、artifact uploadはPASS。Downloads実体を変更せず退避・復元するCI処理へ修正し、次のHEADで実PDF保存とRequired Checksを再確認する。macOS 26.7.2 / Safari 27.2では従前と同様Undo probeがBLOCKEDで、Safari全体はPASSとせず、契約改訂はユーザー承認待ちとする。
- **Safari Downloads隔離の追加安全確認（2026-11-14 / `b4e6f6f` 後の作業ツリー）**: CIのDownloadsが非空でも元の実ファイルをそのまま保持して退避・復元できるよう、共通隔離関数を分離した。非空Downloadsの内容保存、symlinkの拒否、既存backup pathの拒否をunitで追加し、作業ツリーのWeb unit 38/38、`build:web`、`validate-docs --issue 166`、構文検査、`git diff --check` はPASS。CIの実Safari PDF保存とRequired Checksは次のpush後に検証する。
- **契約変更前のSafari再レビュー実証履歴（2026-11-14 / 実装commit `a79d0e1`、status-only follow-up `58d5362`）**: Web browser run [43569893986](https://github.com/puchinya/vscode-guitar-dsl/actions/runs/43569893986) はChromium 38/38、Playwright WebKit 38/38 PASS。`agent-required-check` [43569893965](https://github.com/puchinya/vscode-guitar-dsl/actions/runs/43569893965) もPASS。Safari/macOS 26.7.2 / 27.2 は `/Users/runner/Downloads` renameの `EACCES` 後も全9 checksを実行し、6 PASS / 3 BLOCKEDのFAIL reportをartifactへuploadした。local IndexedDB create/edit/draft/refresh/restore、Preview/Inspector、音声排他、狭幅/フォーカス、保存失敗後source export、mock OAuth/Picker/DriveはPASS。依存なしtextareaと実editorのnative Undo/RedoはBLOCKED。PDF Blob `application/pdf` 9,565 bytesとdownload invocationは確認したが、隔離先を用意できず実ファイル保存はNOT RUN / BLOCKED。ローカルSafariDriver 26.6.2でも同じUndo制約を確認し、`se:downloadsEnabled` の `GET /session/.../se/files` は `UnknownCommand`。Downloadsを変更しないローカルsmokeも6 PASS / 3 BLOCKED。Web unit 38/38、`build:web`、`check:help`、`check:ai`、`validate-docs --issue 166`、承認済みContract照合はPASS。元のSafari受け入れ条件は変更しておらず、Safari Required CheckはFAILのためPRはマージ保留。その後、ユーザー承認で契約を2回改訂した。最新comment `6874783896` は通常Safariの手動証跡を受け入れ条件から外し、Safari UI Undo/Redoと実ファイル保存をNOT RUN扱いにする。
- **契約**: Issue #166 comment `6874783896`、21,376 bytes、SHA-256 `67e5f8c69b069e8a847dac664a5466065293c16c72dc4286076820a1f1f48fe7`（approved、旧comment `6874615967` を supersede）。Google Drive 競合制御方針は Architecture Decision Addendum comment `6860479905` を反映し、Issue本文がOverrideを明示する。
- **実装**: `packages/{core,ui,document,pdf}` を npm workspaces として共有し、`web/` に Vite + Vanilla TypeScript SPA を追加。Web専用のソース表示は native `textarea` を編集・Undo・IME の入力元として保ち、別レイヤーで構文を色分けする。CRLFなど元の改行も編集後に保つ。IndexedDB は編集 revision と分離した保存 token で下書き／commit を transaction 内 compare-and-update し、古いタブの競合内容を保持する。共有 Inspector の変数操作、コード図編集、Capo／Beginner／Transposeの設定モデル・レンダラー、進行候補の source-preserving planner とパネル構造を両ホストから使う。設定の適用はホストがsource/revisionを再検証し、単一Undo操作として行う。タブ別にローカル下書きと Drive 保存状態を表示し、`mel:` / `tab:` / `lyr:` を専用 token に分類する。復元した文書は保存済みsource/revisionと下書きを比較して状態を判定する。Drive の競合再読み込み・別名保存は操作開始時のタブidentity/source/revisionを保持し、非同期応答後に再検証して新しい編集を下書きとして保護する。アカウント別に開いたDriveタブとsessionを保ち、別アカウント接続中はそのタブの保存を無効にする。Drive の `updateFile` は既存fileIdにPATCHし、version / modifiedTime / headRevisionId を事前比較する。アカウントとfileIdごとに保存を直列化し、保存後は読み戻しで確認する。通信結果不明時は一度読み戻して判定し、未確認・401/403/429/5xxではドラフトを残してPATCHを自動再送しない。保存中の編集は保存済み版と別ドラフトとして残す。Drive移動の最後はローカル版のrevision/source/nameと下書きを同じIndexedDB transactionで検証し、Drive側記録とローカル削除を原子的に行う。Preview 編集メッセージはWebホストで検証済みの共有編集操作へ変換し、ソース revision/generation と照合して適用する。`packages/ui` の共有音声リースを VS Code / Web ホストが利用し、Inspectorの自然終了時は再生時間と速度に応じて lease を解放し、Preview再生・練習と排他制御する。テスト時はモジュール境界を保ち、VSIX prepublish 時に拡張コードをバンドルする。
- **画面証拠**: [Web SPA の画面と取得手順](evidence/issue-166/README.md)。macOS arm64 / Chromium、1600 × 1000 CSS px。2026-11-14にDrive保存時の別端末競合リスク表示を再取得し、`drive-save-warning.png` に記録した。既存の構文色分け、進行Inspector、設定、変数・Preview編集の画面と動作もWeb E2Eで確認。
- **検証（2026-11-13）**: approved contract comment `6839476196`（16,832 bytes / SHA-256 `8a8d70cbb2a9b8fcbef47abdacee8840fb7a3f51ba1431db533891347bd41330`）を `verify-implementation-contract 166` で照合し一致。`npm test` PASS: Help/AI sync、root unit 1,138件、VS Code E2E 131 passed / 6 pending、Web unit 26件、Chromium/Firefox E2E 56件。追加した遅延Drive読込／保存中編集、下書き復元、アカウント再接続、試聴自然終了の回帰E2Eは両ブラウザでPASS。`npm run compile`、`npm run build:web`、`npm run vscode:prepublish`、`npm run check:help`、`npm run check:ai`、`validate-docs --issue 166`（仕様・設計・statusの3 owner）、`npx @vscode/vsce ls`、`git diff --check` も PASS。VSIX一覧には拡張bundle、Inspector設定スクリプト、Help/AI assets、5 curated samplesを確認。`vscode:prepublish` は wasm-pack の prebuilt wasm-bindgen を取得できず cargo install にfallbackして成功。GitHub required checksは更新HEADで確認する。
- **追加検証（2026-11-14）**: `npm run build:web` PASS、Web unit 31/31 PASS、Chromium/Firefox Web E2E 62/62 PASS、`npm run check:help` / `check:ai` PASS、`validate-docs --issue 166` PASS（仕様・設計・statusの3 owner）、`verify-implementation-contract 166` は承認済み superseding contract comment `6861516032` と一致。Electron環境変数を外した `npm test`、`npm run compile`、`npm run vscode:prepublish`、`npx @vscode/vsce ls` もPASS。`vscode:prepublish` は wasm-pack のplatform prebuiltを取得できず cargo install fallbackで成功。GitHub required checks、current-HEADセルフレビュー、delivery-checkはpush後に更新する。
- **最新PR指摘対応（2026-11-14）**: Google Pickerで選んだファイルを通常のDriveオープン経路へ統合し、保存済みbaseline・下書き・remote版を比較して既知競合時は保存前に通知する。PATCH 401は認証失効として再接続を明示し、403は権限エラーとして区別する。どちらも下書きを保持しPATCHを自動再送しない。回帰確認は `npm test` PASS（root unit 1,138、VS Code E2E 131 passed / 6 pending、Web unit 32/32、Chromium/Firefox Web E2E 68/68）、`npm run vscode:prepublish` PASS。実アカウントでの通常保存／同時更新は未実施であり、承認済みのGET→PATCH間リスクは継続して開示する。最新HEADでレビュー・CI・delivery gateを更新する。
- **最新レビュー指摘対応（2026-11-14）**: Review `5899861068` の P1 は、Drive オープン開始時に account ID と API instance を固定し、Picker後・Drive応答後・競合ダイアログ後・IndexedDB更新前後・タブ反映前にセッションを再検証して、切替済みの結果を破棄する。`GoogleDriveApi.getFile` はメタデータと本文の両要求で開始時のトークンを固定し、Aの遅延GET中にBへ再接続しても本文要求をBのトークンへ切り替えない。PlaywrightでAの遅延GET後にA→Bへ切替えるケースと、Picker応答をアカウント切替中に保留するケースを追加。P2はタブの永続化済みrevision/sourceと書込み中Mapを比較し、未保存または失敗中のページ離脱でブラウザー標準の確認を出す。`beforeunload`では非同期保存を開始せず、実際の離脱後に `pagehide` で音声資源を解放する。日英Help・仕様・設計を同期した。`npm run build:web` PASS、Web unit 33/33 PASS、Chromium/Firefox Web E2E 76/76 PASS、焦点回帰8/8 PASS、`check:help` / `check:ai` / `validate-docs --issue 166` PASS、`npm run vscode:prepublish` と `npx @vscode/vsce ls` PASS。全体 `npm test` は root unit 1,138 PASS、VS Code E2E 130 PASS / 6 pending / 1 FAIL。唯一の失敗は別Issue #158のPB05後片付けにおけるWorkbench事前タブ順で、同一テストを1回の限定診断で実行した結果は1/1 PASS。`npm test` はWeb段階へ到達しなかったためWeb全体は別実行で確認。prepublishで生成された `wasm/target` 593.9 MiBを削除し、`wasm/` は9.6 MiB。実アカウントの通常保存／同時更新、Safari、Windows/Linux、OS IME、スクリーンリーダーは未検証。修正コードcommit `c9a7ac48` をPRへpushし、同HEADのGitHub Actions `agent-required-check` と `Web SPA browser E2E` はPASS、`delivery-check` はhandoff PASS。PR #167はopen・未merge。
- **実 API 確認（2026-11-14）**: 実Google OAuth/Driveで専用テストファイルを使用。ブラウザーFetchから `files.get` metadata と `alt=media` のどちらからもETagを読めず、`metadataEtagVisible=false`、`mediaEtagVisible=false`、`conditionalWriteSent=false` を確認した。ETag非表示は新しい保存方針の阻害条件ではない。
- **未解決 / 未検証**: GET→PATCH間に別端末が保存した場合の上書きリスクはIssue addendumにより受容済みで、完全な競合排除・損失ゼロは保証しない。実アカウントでの通常保存・読み戻し・同時保存シナリオは未実施（NOT RUN）。Safari、Windows/Linux、VoiceOver/NVDA、OSの実IME操作、物理スピーカー出力も未検証。VS Code/Electron は macOS arm64 / 1.146.0。
- **PR / Completion Report**: PR #167 はmerged。Issue #166 は再オープンされ、PR #171 はopen・未マージ。コードHEAD `f2c9ff9e71ef9820673e29bafb9da8466dd251d0` で `agent-required-check`、`web-spa-chromium`、`web-spa-webkit`、`safari-smoke` はすべてPASS（Actions run `43577878526` / `43577878559`）。同HEADのセルフレビューcomment `6874856888` はfailなし、`delivery-check 166 171` のhandoff gateもPASS。Safari UI Undo/Redo、実OS PDF保存、OSレベル日本語IME、実OAuth/Drive、iOS/iPadOS、物理音声、スクリーンリーダーはNOT RUN。

## Issue #164: YouTube採譜の撤去と練習ガイドのCompact固定

- **状態**: 承認済みImplementation Contractの実装完了。YouTube/Gemini採譜経路、公開キー管理コマンドと設定、基準Music IR枝を撤去し、SidebarからローカルWAV採譜を直接起動する。Practice GuideはCompact表示に固定し、旧 `guideViewMode: 'detailed'` は復元時に無視して次の `setState` に含めない。ローカルAudio MIR、厳格な共通Music IR validator/serializer、Practiceの再生・ページ・grid・表示トグルは維持する。
- **レビュー指摘対応（2026-11-13）**: Compact幾何E2Eを契約指定の320/360/400/421/480/481/600/601/840/1100/1600 CSS pxへ拡張し、4slot・横overflow・隣接カード・次コード欄・カード内の正方形コード図 boundsを検証。削除前のCompact専用歌詞3状態（通常/現在/過去）の4.5:1コントラスト検査を戻した。Gemini SecretStorage削除は注入可能な局所関数に分け、キー有無・同期throw・Promise rejectionと未処理rejectionなしを実行検査する。
- **実装・文書**: Help、仕様、設計、ステータス、パッケージ寄与、ユニット/E2Eを同期済み。旧 `guitardsl.geminiApiKey` はactivation時に一度だけ SecretStorage.delete を試み、値を読まず、同期throwとPromise rejectionを無視する。
- **画面証拠**: [Issue #164のPractice Guide画面一覧](evidence/issue-164/README.md)。VS Code Extension Development Host（macOS arm64 / VS Code 1.146.0）で400/421/600/1100 CSS px × JA/EN × Light/Dark × Melody ON/OFF（32枚）、400px × grid4/8/16 × JA/EN × Light/Dark（12枚）を取得し、全44枚のPNG寸法を検査した。
- **検証**: レビュー修正後 `npm run compile:all`、`npm run test:unit`（1,138 PASS）、サンドボックス外の `npm test`（Help/AI同期PASS、1,138 unit PASS、131 E2E PASS / 6 pending）、対象E2E単独（11幅 × grid4/8/16、1 PASS）、`npm run vscode:prepublish`、`npx @vscode/vsce ls`、`validate-docs --issue 164`（9 owner files）、`verify-implementation-contract 164`（26,561 bytes / SHA-256 `c64987d34b8e49a8fe1a1fc6d54bfb5b94a78cc9216e4a3a2257a82f33146543`）、`git diff --check` はPASS。VSIX一覧に `out/retiredGeminiSecret.js` と保持対象の共有 `out/transcription/model.js` / `serializer.js` を確認し、廃止YouTube/Gemini実装は含まれない。PR self-reviewとrequired CIは更新後HEADでPASS。6件のpendingは既存のcapture/audio依存E2E。Windows/Linux、VoiceOver/NVDAは未検証。
- **Delivery**: [PR #165](https://github.com/puchinya/vscode-guitar-dsl/pull/165) はopen。Issue #164 は `phase:review` へ遷移し、C01–C13の自己レビューをPRへ公開済み。

---

## Issue #162: 練習ガイド4小節SVG表示・複数継続記号・テンポ連動クロスフェード

- **状態**: v26でreference-proportional scalingを適用し、v28で同拍群の視覚中心、イベント順、semantic Fraction anchorを規範化した。実描画boundsのE2E計測で見つかった同拍群境界の重なりに対し、隣接SVGを同率で追加縮小する処理を実装した。対象E2Eとr6画面撮影はPASS。全体 `npm test` は1件FAILで、内容は下記に記録。
- **契約**: Issue comment `6794304855` がcanonical Implementation Contract v28 Delta。**8,703 bytes / SHA-256 `e95e741c0d9fad7d52071ec6b3257c71dbb8be23a32507912d51cd6670b50d66`**。公式workflowでv27をsupersedeし、`verify-implementation-contract 162` で完全一致を確認。
- **仕様 / 設計 / Help**: `docs/specs/gui_design.md` §2.4、`docs/specs/extension.md` §4.6、`docs/design/preview-rendering-and-export.md` をv28へ同期。日英Helpの記述とmanifest digestを更新し、Help/AI同期gateをPASS。
- **画面証拠**: [Issue #162の画像・DOM実測一覧](evidence/issue-162/README.md)。v28 `reference-r6` の400/600px × grid8/grid16 × JA/EN × Light/Dark、16枚とDOM sidecarを実装状態から採取。各画面で同一gridの矢印はreference scaleが同一。代表画像は[JA Light、600px、grid16](evidence/issue-162/practice-guide-compact-wave-issue162-ja-light-600-grid-16-v28-reference-r6.png)。
- **検証**: 最終 `npm test` は **FAIL**（Help/AI syncとunit 1,236 PASS、E2E 134 PASS / 6 pending / 1 FAIL）。失敗はIssue #158 PB05のWorkbench後片付け `P136 changed pre-existing tab order or position`。同PB05を単独診断した結果は1/1 PASS。Issue #162のgeometry E2Eと4 locale/theme × r6撮影はPASS。`npm run compile`、`npm run vscode:prepublish`、`check:help`、`check:ai`、`validate-docs --issue 162`、契約SHA検証、`git diff --check` はPASS。`npx @vscode/vsce ls` はローカル未導入かつnpm registryのDNS解決失敗で **NOT RUN**。PR #163のcurrent-HEAD Self-Review・Required CI・delivery-checkの最新状態はPR記録を参照。Windows/Linux、VoiceOver/NVDAはNOT RUN。
- **異常狭幅検証**: 48px viewportでは表示可能幅に応じてSVG全体を縮小し、`scaleX === scaleY` を確認する。表示の最小幅・高さは設けず、4小節と全event/Fraction/ARIA identityをDOMに維持する。
- **PR / Completion Report**: PR #167 はmerged。Issue #166 は再オープンされ、PR #171 はopen・未マージ。コードHEAD `f2c9ff9e71ef9820673e29bafb9da8466dd251d0` で `agent-required-check`、`web-spa-chromium`、`web-spa-webkit`、`safari-smoke` はすべてPASS（Actions run `43577878526` / `43577878559`）。同HEADのセルフレビューcomment `6874856888` はfailなし、`delivery-check 166 171` のhandoff gateもPASS。Safari UI Undo/Redo、実OS PDF保存、OSレベル日本語IME、実OAuth/Drive、iOS/iPadOS、物理音声、スクリーンリーダーはNOT RUN。

## Issue #160: 歌唱ブラケットとギター譜表ブレース

- **追加変更（独自SVG設計）**: v2-AのBravura輪郭転写はユーザー指示により撤回。v2-Bは独自SVG cubic Bézier先端を上下反転し、幅3.5の独立した可変長縦幹を使う。単独x=6、3段外側x=-23。音楽フォント由来の輪郭・依存は追加しない。不要なOFL資料を削除し、参照SVG・レンダラ・テスト・仕様・Help/AI・影響するSVGハッシュを更新。実装コミット `37c74f42e958ec41f207d59635bc1a0e957ac605` のRequired CI run `40918515140` はcompile/Help/AI/unit 1,225件PASS。画面・PDF証拠は別の記録コミットに追加した。

- **状態**: v2-Bの役割分類・ネスト・小節線・操作不変の条件を保ち、ユーザー承認のv2-CでIssue #158/#137/#93由来の5件のE2E回帰を追加対応した。過去のv2/v2-A画像とSelf-Reviewはv2-Cの適合証拠に流用しない。
- **契約 / Milestone**: Issueのcanonical pointerはImplementation Contract v2-C comment `6510725367`。完全版は **31,834 bytes / SHA-256 `64a1e9eb97e37e6a6fd35183cf56c785e03d53868014c4f2fca9f1ec4a288f73`**。公式workflowで検証済み。v2-C旧comment `6510246201`、v2-B comment `6503430267`、v2 comment `6497102770`、撤回済みv2-A comment `6503071295` は履歴。profile version `0.1.0` を維持。
- **仕様 / 設計 / Help**: syntax §11、extension §4.3/§4.7、Preview描画・PDF設計をv2のパート分類とネストに同期した。英語・日本語Helpとreviewed source digestを更新し、生成Help・AI参照を同期した。
- **実装 / 画面証拠**: `SystemGeometry`・`measureBounds()` と連続Preview／ページPreview／PDFの共通SVG経路を維持。役割付き譜表区間から記号を投影し、コネクタ群は `pointer-events="none"`。v2-Cの実Preview 24枚は同じ明示リズムfixtureで3役・ページ/連続・Light/Dark・1x/2xを採取し、DOMの譜表線/TAB弦線/bracket/brace数を検査した。A4 3件とA5 nested PDFは同じ各fixtureから生成し、全4 PDFは1ページ。画像と再生成手順は[証拠一覧](evidence/issue-160/README.md)に掲載する。
- **検証**: `origin/main` 同環境baselineは123 passing / 6 pending。修正後の対象5 E2Eは5/5 PASS、画面証拠E2Eは1/1 PASS。最終 `npm test` はHelp/AI同期、unit 1,225件、E2E 123件PASS / 6件pending / 0件FAIL。`npm run compile:all`、`npm run vscode:prepublish`、`npx @vscode/vsce ls`（1,607 entries、Help/AI必須ファイルあり、repoのtests/evidence/agent-stateなし）、契約binding/SHA、`validate-docs --issue 160`、`git diff --check` はPASS。Required Check、Self-Review、`delivery-check` の最終状態は[PR #161](https://github.com/puchinya/vscode-guitar-dsl/pull/161)を参照する。
- **PR / Completion Report**: PR #167 はmerged。Issue #166 は再オープンされ、PR #171 はopen・未マージ。コードHEAD `f2c9ff9e71ef9820673e29bafb9da8466dd251d0` で `agent-required-check`、`web-spa-chromium`、`web-spa-webkit`、`safari-smoke` はすべてPASS（Actions run `43577878526` / `43577878559`）。同HEADのセルフレビューcomment `6874856888` はfailなし、`delivery-check 166 171` のhandoff gateもPASS。Safari UI Undo/Redo、実OS PDF保存、OSレベル日本語IME、実OAuth/Drive、iOS/iPadOS、物理音声、スクリーンリーダーはNOT RUN。

## Issue #158: Preview 双方向楽譜編集と変数 Inspector

- **状態**: PR #159の最新UX追補（コメント `6398576705`）に沿ってPreviewを通常/編集/練習の排他3モードへ統合し、過去レビューを反映済み。Practice Guideの421px幾何同期（D1）と狭幅Inspectorタブ（D2）を修正した。Workbench snapshot復元でHost windowが非前景の場合にactive tab復元が失敗し得たため、復元直前にHost前景フォーカスを確保するようE2E helperを修正。Practice切替E2Eもmode・aria-pressed・Practice行が一致するまで待つ。`npm test` はPASS。PR #159 は 2026-10-28 にマージされ、Issue #158 はclosed。
- **契約**: Issue本文の最新 approved contract comment `6398128339` を正本とし、ローカルコピーは **38,687 bytes / SHA-256 `f0396b27751bd79f8dfff646c415fe23846ee635f7fba55d4b77785f6579abcf`** と完全一致することを確認。PR追補 `6398576705` は独立Edit/Practice切替を排他3モードへ置き換える決定で、契約本文/SHAは変更せず、旧追補との優先関係を記録する。
- **Milestone**: profile version 0.1.0 を割当済み。
- **設計**: 承認済みの2枚の提案SVGを追加。Previewの通常/編集/練習モード、600px未満のネイティブselect、モード別の編集ドック/Practice Guide排他を反映した実画面 capture は `docs/status/evidence/issue-158/` に保存し、提案図とは区別する。
- **検証**: D1 focused E2Eは**1件 PASS**。幾何安定条件を81回確認し、全回で連続2 RAF後に収束、body paddingとpanel高の最大差は約0.0004 CSS px。421px実幅、折畳み、表示切替、短いviewport、縦スクロール末尾を確認した。D2の画面証拠E2Eは日本語・英語それぞれ**1件 PASS**し、293/360/480px、ARIA、focus、overflowを検査。設定サブタブと変数タブの日英 × light/dark 8枚を `docs/status/evidence/issue-158/inspector-{settings,variables}-{ja,en}-{light,dark}-narrow.png` に保存した。Host snapshot復元前景化とPractice切替状態同期のfocused E2Eは各**1 PASS**。最新 `npm test` は **PASS**（unit 1,220 PASS、E2E 123 PASS / 6 pending）。`check:help`、`check:ai`、`compile:all`、`vscode:prepublish` もPASS（wasm-bindgenはcargo install fallback）。`validate-docs` valid、契約SHA verified。`vsce ls` は **1,607 entries**、必須項目あり・開発パスなし。4件の古いignored診断ログはVSIX候補から除去した。`git diff --check` PASS。
- **受入状態**: C012はユーザー了承により `NOT RUN — user accepted`（VoiceOver/NVDAとWindows/Linux手動確認）とし、PASSにしない。D1/D2およびHost snapshot復元の修正は最終suiteで通過。C014はconfigured verify_finalの各コマンドと追加検証がPASS、C020は最終 `npm test` PASSにより達成。PR #159 はマージ済み、Issue #158 はclosed。
- **実画面差分**: [提案SVGとの差分理由](https://github.com/puchinya/vscode-guitar-dsl/issues/158#issuecomment-6393926098)、[Preview三モード実画面証拠](https://github.com/puchinya/vscode-guitar-dsl/issues/158#issuecomment-6399665786)、Inspector証拠はPR #159の最新Completion Reportにリンクする。Preview編集状態は英語/日本語 × light/dark × 421/600/840/1100px。Inspector上位タブ・設定サブタブ・変数欄は英語/日本語 × light/darkの8枚を現在の実Workbenchから保存した。
- **PR / Completion Report**: PR #167 はmerged。Issue #166 は再オープンされ、PR #171 はopen・未マージ。コードHEAD `f2c9ff9e71ef9820673e29bafb9da8466dd251d0` で `agent-required-check`、`web-spa-chromium`、`web-spa-webkit`、`safari-smoke` はすべてPASS（Actions run `43577878526` / `43577878559`）。同HEADのセルフレビューcomment `6874856888` はfailなし、`delivery-check 166 171` のhandoff gateもPASS。Safari UI Undo/Redo、実OS PDF保存、OSレベル日本語IME、実OAuth/Drive、iOS/iPadOS、物理音声、スクリーンリーダーはNOT RUN。

## Issue #132: GUI再設計の統合受入れ

- **状態**: [PR #157](https://github.com/puchinya/vscode-guitar-dsl/pull/157) を作成済み。親Issueは下位Issueの実装を再開せず、統合受入れと文書整合を確認してレビュー待ち。[統合受入れ・未検証範囲](evidence/issue-132/acceptance.md)に既存のPR・E2E・画面証拠と今回の結果を集約する。
- **方針の優先順位**: #134の承認済み試聴lease設計が原案の「PreviewのみがWeb Audioを所有」を上書きし、#145がPreviewの一時楽譜設定を復元している。現在の責務は各下位Issueの節と受入れ記録に従う。

---

## Issue #133: Common GuitarDSL Inspector

- **状態**: Issue #133 と PR #138 はマージ済み。
- **実装**: Secondary Sidebar に単一の Webview View を登録。Extension Host がアクティブな GuitarDSL 文書の URI / version を所有し、空状態と文書状態を表示する。編集、再生、進行提案は既存の所有者に残す。
- **検証**: `npm run compile`、単体テスト **1122 / 1122**、VS Code 1.141.0 の E2E **79 / 79**、`check:help`、`check:ai`、`npm run vscode:prepublish`、`npx @vscode/vsce ls`（1,597 項目）が PASS。実 WebviewView E2E では非表示中に plaintext へ切替、GuitarDSL 文書Bの編集後に再表示し、各回の最初の DOM が最新状態を持つことと、イベント追加なしの再 hide/reveal、可視中の編集更新を確認した。Workbench UI E2E ではCDPマウスイベントでInspectorをSecondary SidebarからPrimary Sidebarへドラッグし、Primary Sidebarを隠してから `guitardsl.openInspector` で再表示後もInspectorがPrimary Sidebarに残り、Secondary Sidebarへ戻らないことを確認した。VS Code E2Eは `docs/agents/testing.md` に従いサンドボックス外で実行した。
- **画面証拠**: [狭幅・暗色](evidence/issue-133/inspector-dark-narrow.png)、[広幅・暗色](evidence/issue-133/inspector-dark-wide.png)、[狭幅・明色](evidence/issue-133/inspector-light-narrow.png)、[広幅・明色](evidence/issue-133/inspector-light-wide.png)。

## Issue #134: Progression Assistant in the Common Inspector

- **状態**: Issue #134 と PR #139 はマージ済み。PROG-INS-07 の VoiceOver はユーザーが動作を確認したと報告し、環境版情報を記録した。
- **実装**: コード進行の CodeLens から共通 Inspector を開き、4/8/16 小節・置換/末尾追加・最大5候補を表示する。Inspector の操作はホスト所有セッションで対象 URI/version と候補 ID を再検証し、選択は Decoration と既存 Preview の A/B 表示を更新するだけでソース編集・自動再生をしない。Play の直接クリック内で Inspector が AudioContext を同期的に再開してから Host に要求し、Host は Preview をロックして停止確認を受け取った後に限り正規 timeline payload と排他 lease を渡す。Inspector は chord / bars / melody / song の選択範囲をローカル Web Audio で再生し、Stop・自然終了・文書切替・Preview dispose 時に lease を解放する。Preview は lease 中の再生と Practice 操作を拒否する。A/B切替前は Inspector の再生を止める。部分範囲が演奏順で非連続なら既存再生を停止してローカライズ済み案内を表示し、明示的にsongを選ぶまで全曲再生しない。8/16小節では4小節パターンの反復を表示する。Apply は確認後もセッション・候補 revision・対象文書を再検証して単一 WorkspaceEdit を適用し、1回の Undo で戻せる。
- **検証**: `npm run compile`、`check:help`、`check:ai`、`npm test`（単体 **1,126 件 PASS** / 通常 VS Code E2E **80 件 PASS・3 件 pending**）、`npm run vscode:prepublish`、`npx @vscode/vsce ls`（**1,598 項目**）、`verify-implementation-contract`、`validate-docs`、`verify_final`、`git diff --check` が PASS。CDP 有効 E2E は **83 件 PASS**。ED-09 は信頼されたキーボードで Play → lease grant → 遅延中の Stop を行い、停止 ACK、Preview lease 解除、resume 解決後も Audio node が作られないことを確認する。続けて新しい lease の再生中に旧leaseの遅延startを注入し、現leaseとStop操作が維持されることも確認する。ED-10 は別 GuitarDSL 文書へ切り替え、Inspector が新文書状態に更新された後に旧セッションが無効化されても Stop ACK と Preview の解除が完了することを確認する。ProgressionAudioLeaseCoordinator の単体テストは、旧セッションの停止要求と旧leaseの失敗ACKが新leaseの停止・unlockを起こさないことを確認する。画面証拠は Extension Development Host のタイトルで window target を選び CDP で取得する。ED-03 は Inspector と legacy A/B 切替の両方で Preview render を保留し、render 完了前に stop が呼ばれることも確認する。Inspector のコード候補画面で再生できたことはユーザー報告で確認済み。
- **画面証拠**: E2EがタイトルでExtension Development Hostのwindow targetを選び、CDPで撮影した。英語・暗色：[候補一覧](evidence/issue-134/inspector-en-dark-narrow.png)、[キーボード操作後](evidence/issue-134/inspector-en-dark-narrow-kbd.png)、[再生操作部](evidence/issue-134/inspector-en-dark-narrow-kbd-controls.png)、[Inspector再生中](evidence/issue-134/inspector-en-dark-audio-playing.png)。英語・明色：[候補一覧](evidence/issue-134/inspector-en-light-narrow-focusfix5.png)、[キーボード操作後](evidence/issue-134/inspector-en-light-narrow-focusfix5-kbd.png)、[再生操作部](evidence/issue-134/inspector-en-light-narrow-focusfix5-kbd-controls.png)。日本語・暗色：[候補一覧](evidence/issue-134/inspector-ja-dark-narrow-ja-registered.png)、[キーボード操作後](evidence/issue-134/inspector-ja-dark-narrow-ja-registered-kbd.png)、[再生操作部](evidence/issue-134/inspector-ja-dark-narrow-ja-registered-kbd-controls.png)。日本語・明色：[候補一覧](evidence/issue-134/inspector-ja-light-narrow-ja-registered-light.png)、[キーボード操作後](evidence/issue-134/inspector-ja-light-narrow-ja-registered-light-kbd.png)、[再生操作部](evidence/issue-134/inspector-ja-light-narrow-ja-registered-light-kbd-controls.png)。画像はVS Code rendererで、macOSのネイティブ枠は含まない。
- **VoiceOver確認 (ユーザー報告)**: Inspector の VoiceOver 操作は動作したとの報告を受領。2026-10-14に取得した環境情報は macOS 26.6.2 (25G83)、VS Code 1.141.0 (`2a59476c9bfcb90b3ddc372c36762471b7dfad1c`, arm64)、VoiceOver.app 10 (bundle build 993)、GuitarDSL Previewer 0.1.0、locale `ja_JP` / Apple language `ja-JP`。E2E Extension Development Host は VS Code 1.141.1 で、ユーザーの通常 VS Code とは別の検証プロセス。
- **音声再生確認 (ユーザー報告)**: Inspector のコード候補画面で再生できることをユーザーが確認したと報告。出力機器、音量、OS 情報は取得していない。Chromium の AX tree 確認も、ユーザーによる VoiceOver 報告とは別の証拠として扱う。

## Issue #135: Score Settings in the Common Inspector

- **状態**: PR #140 は 2026-10-16 (JST) に `main` へマージ済み、Issue #135 は closed。承認済み契約 comment 6168286692 に沿う実装は feature/135-settings-inspector にあり、基準は main@428c30f。
- **実装**: Capo / Beginner / Transpose の3節を既存 Inspector View に統合。設定セッションと候補モデル、文書識別、確認後のApplyを Extension Host が所有する。候補比較はDSLを編集せず、既存 Preview override を一時利用する。Applyは対象文書を再検証し、一つの WorkspaceEdit にまとめる。進行音声leaseの停止確認後に設定を開く。旧Score Settings Panelと専用HTML/JSを廃止。#145 / PR #149 によりPreviewの直接操作は一時楽譜設定として復元されたが、詳細比較と永続Apply/CancelはInspectorが所有する。
- **検証**: 今回の `npm test` PASS（Help/AI同期、単体 **1,132件 PASS**、VS Code 1.142.0 E2E **89件 PASS・6件 pending**）。S135-01 非同期解決順、S135-06 Preview 1回描画、S135-07 Apply確認中の再オープン/有効・無効候補/有効・無効な節の検証、S135-12 `openInspector` 後の Preview/PDF 復元に加え、S135-13 は新しい進行コンテキストが設定要求の文書解決を無効化すること、S135-14 はStop ACK待ちに開始した新セッションを古い設定要求が維持することを確認。S135-15 は同じ Document context への明示的 `openInspector` が保留中の Settings 要求を失効させること、S135-16 はホスト検証済み Settings Close 後に先行要求が Settings を再表示しないこと、S135-17 は未知の進行コマンドと範囲外の小節数が保留中 Settings を失効させないことをE2Eで確認。S135-11もVS Code 1.141.2で実Inspector音声を再生中にSettingsを開き、Stop ACK成功・配送失敗・ACK timeoutの3ケースを個別E2EでPASS。配送失敗とACK timeoutではSettingsを閉じたままleaseとPreviewロックを保持し、後続の実Stop ACKで解除することを確認。通常フルスイートの6件pendingは画面/音声E2Eの実行条件に依存する。設定UIのCDP有効E2EはEN/JA × dark/light の4組で各1件PASSし、幅800pxのExtension Development Hostから3節画像を取得。`npm run vscode:prepublish` PASS。`npx @vscode/vsce ls` は **1,598項目**で、新しいInspector rendererを含み旧Panel資産を含まない。`verify-implementation-contract` と `validate-docs --issue 135` PASS。VoiceOver、Windows/Linux、最小VS Code版は未実施。音声停止ACK/古いセッション解放自体は `progressionAudioLease` unit test と ED-09/ED-10 でも確認。
- **画面証拠（Extension Development Host、幅800px）**: EN/dark [Capo](evidence/issue-135/settings-en-dark-narrow-capo.png) · [Beginner](evidence/issue-135/settings-en-dark-narrow-beginner.png) · [Transpose](evidence/issue-135/settings-en-dark-narrow-transpose.png)。EN/light [Capo](evidence/issue-135/settings-en-light-narrow-capo.png) · [Beginner](evidence/issue-135/settings-en-light-narrow-beginner.png) · [Transpose](evidence/issue-135/settings-en-light-narrow-transpose.png)。JA/dark [Capo](evidence/issue-135/settings-ja-dark-narrow-capo.png) · [Beginner](evidence/issue-135/settings-ja-dark-narrow-beginner.png) · [Transpose](evidence/issue-135/settings-ja-dark-narrow-transpose.png)。JA/light [Capo](evidence/issue-135/settings-ja-light-narrow-capo.png) · [Beginner](evidence/issue-135/settings-ja-light-narrow-beginner.png) · [Transpose](evidence/issue-135/settings-ja-light-narrow-transpose.png)。
- **文書オーナー**: docs/specs/extension.md、docs/design/score-editing.md、docs/design/vscode-editor-experience.md、docs/design/architecture.md、docs/design/preview-rendering-and-export.md、本書、EN/JA Help とその digest。

## Issue #136: Simplify the Preview Toolbar

- **状態**: Issue #136 と [PR #141](https://github.com/puchinya/vscode-guitar-dsl/pull/141) は 2026-10-17 に `main` へマージ済み。Issue #136 は closed。
- **実装**: 通常再生 transport を 48 px の1行に集約し、Playback settings と View & Export を非モーダル disclosure にまとめる。Practice ON 時だけ 42 px 行を表示。進行編集UIはInspectorへ移行した。Capo / Beginner のPreview一時楽譜設定は後続の #145 / PR #149 で44 px行として復元され、詳細比較と永続Apply/Cancelは引き続きInspectorが所有する。PreviewとPDFは同じHost解決済みDSLを共有する。紙面・向き変更は既存の `layoutChanged` を保ち、URI・文書 version・Preview generation に結び付いた一度限りのフォーカス復帰を追加。
- **検証**: macOS arm64 / VS Code 1.142.0。`npm test`（Help/AI同期、unit 1,136 passing、VS Code E2E 90 passing / 6 pending）、`npm run vscode:prepublish`、`npx @vscode/vsce ls`（1,599項目）、`validate-docs --issue 136`、`verify-implementation-contract 136`、`git diff --check` は PASS。P136 の実Webview E2Eは通常の `npm test` でも実行し、Preview 幅を実測 600 CSS px に調整した。Practice speed / loop / A / B にフォーカスした状態からコマンドでOFFにし、非表示前に `practice-toggle` へフォーカスが移ること、用紙選択と縦横変更後に各コントロールへ復帰すること、連続する向き変更および文書切替後に古いフォーカス先が復活しないことを検証。600pxと421pxの両方でtransport全件とtoolbarのはみ出しなしを確認し、View & ExportでTab到達、`:focus-visible` outline、Escape後のトリガーへのフォーカス復帰を実Webviewで確認した。JA/EN × Dark/Light の4ケースの実画面 capture も各1 passing。Extension Host 互換メッセージ5種のルーティング回帰テストを追加。VoiceOver / NVDA、Windows / Linux は未実施。
- **画面証拠**: 実Extension Development Host の 600 CSS px Previewを目視確認し、JA/EN × Dark/LightそれぞれPractice OFF/ONの計8枚を保存した：`preview-en-dark-600-practice-{off,on}-view-open-pr141.png`、`preview-en-light-600-practice-{off,on}-view-open-pr141.png`、`preview-ja-dark-600-practice-{off,on}-view-open-pr141.png`、`preview-ja-light-600-practice-{off,on}-view-open-pr141.png`。旧421px captureは履歴証拠として保持。
- **文書オーナー**: docs/specs/extension.md、docs/design/preview-rendering-and-export.md、docs/design/vscode-editor-experience.md、本書、EN/JA Help とその digest、生成済み media/help。

## Issue #137: GuitarDSL Sidebar navigation

- **状態**: [PR #152](https://github.com/puchinya/vscode-guitar-dsl/pull/152) は 2026-10-18 に `main` へマージ済み、Issue #137 はclosed。A-9〜A-13の指摘対応は、承認済みImplementation Contract comment 6251494436（SHA-256 `353e3d5ec70cb8ca5a049476fed51605b24c63625cab7e3a4c23ebcea32063e6`、25,314 bytes）の範囲内で実装・検証した。結果プレビューの画面証拠をIssue #137へ添付済み。YouTube/Geminiとそのパネル証拠は当時の履歴であり、現行版ではIssue #164により削除済みとなる。
- **実装**: Sidebar を target 行＋5分類にし、Current File はアクティブな GuitarDSL 文書だけを表示する。Preview/PDF/GP は実行時に捕捉したアクティブ文書 URI に固定し、URI の解決失敗時に他文書へ fallback しない。ファイル選択と採譜 source Quick Pick は内部 command で追加し、公開 command contribution は変更しない。YouTube 採譜は SecretStorage 保存成功後に Webview のキー状態を同期し、失敗は成功扱いせず再試行可能にする。処理中の所有権と二重Start防止はパネル破棄後も Host に残る。成功結果はパネル内の読み取り専用プレビューとCopy操作で渡し、文書を自動生成しない。パネルを閉じると結果を破棄する。Webview準備後にHostの最新ジョブ状態を取得し、job IDと単調増加revisionで古い通知を無視する。Import/Export Guitar Pro は VS Code 標準 `music` Codicon を使う。
- **検証**: macOS arm64 / VS Code 1.142.0。`npm test`（Help/AI同期、unit **1,167件 PASS**、VS Code E2E **104件 PASS / 6件 pending**）、`npm run compile:all`、`npm run check:help`、`npm run check:ai`、`npm run vscode:prepublish`、`npx @vscode/vsce ls`（1,600項目）、`verify-implementation-contract 137`、`validate-docs --issue 137`、`git diff --check` は PASS。E2EのGemini経路は全てfixtureで置き換え、実Gemini APIを呼び出さない規則を `docs/agents/testing.md` に記録している。A-10は成功したDSLのPanel内プレビュー、コピー、文書未生成を、A-11はready後の状態再取得、古いreleaseの無視、Start復旧をUnit/E2Eで確認した。A-12は成功通知を落とした場合のHost result snapshot再取得、単調revisionによる結果表示と所有job一致をUnit/E2Eで確認した。A-13は実WebviewのCopyクリックからHost clipboard adapterまでの成功、localized失敗、結果保持、古いjob ID拒否を確認した。A-9のSecretStorage読み取り失敗はlocalized unknown/error表示、Start復旧、Gemini実行なし、キー・例外本文・stack非露出をUnit/E2Eで確認した。SidebarのURI固定、Guitar Proアイコン、キー保存、進捗、再試行等の既存G137確認も維持する。VS Code/Electron E2Eは `docs/agents/testing.md` に従いサンドボックス外で実行。
- **A-9追加検証（A-9時点）**: `npm run compile:all` と `npm run test:unit`（1,165 PASS）、サンドボックス外の `npm run test:e2e`（103 PASS / 6 pending）、`npm run check:help`、`npm run check:ai`、`npm run vscode:prepublish` は PASS。初期 `SecretStorage.get` reject は localized unknown 状態とキー再入力導線を、Start reject は localized error、Start復旧、Gemini呼び出しなし、生成文書なし、APIキー・例外本文・stack非露出を unit / 実Webview E2E で確認。
- **画面証拠**: Extension Development Host で取得。Sidebar は 300 CSS px、YouTube Panel は 548 CSS px。
  - [Issue #137 の証拠コメント](https://github.com/puchinya/vscode-guitar-dsl/issues/137#issuecomment-6244861539) に4条件×2画面のキャプチャを掲載。
  - EN・dark: [Sidebar](evidence/issue-137/sidebar-en-dark-300px.png) / [YouTube Panel](evidence/issue-137/youtube-transcription-en-dark-collapsed.png)
  - [Import/Export Guitar Pro の `music` Codicon を表示した Workbench capture](evidence/issue-137/sidebar-guitarpro-icons-en-dark-300px.png)（EN・dark、300 CSS px）。
  - [YouTube採譜結果のPanel内プレビュー（fixture使用）](evidence/issue-137/youtube-transcription-result.png)（EN・dark、548 CSS px、実Gemini API呼出しなし）。[Issue #137 の証拠コメント](https://github.com/puchinya/vscode-guitar-dsl/issues/137#issuecomment-6251833476)。
  - EN・light: [Sidebar](evidence/issue-137/sidebar-en-light-300px.png) / [YouTube Panel](evidence/issue-137/youtube-transcription-en-light-collapsed.png)
  - JA・dark: [Sidebar](evidence/issue-137/sidebar-ja-dark-300px.png) / [YouTube Panel](evidence/issue-137/youtube-transcription-ja-dark-collapsed.png)
  - JA・light: [Sidebar](evidence/issue-137/sidebar-ja-light-300px.png) / [YouTube Panel](evidence/issue-137/youtube-transcription-ja-light-collapsed.png)
- **未実施**: VoiceOver / NVDA の実操作、Windows / Linux。

## Issue #142: ギター・リズム符のタイによるシンコペーション

- **状態**: [PR #143](https://github.com/puchinya/vscode-guitar-dsl/pull/143) は2026-10-17に `main` へマージ済み。Issue #142 はclosed。
- **実装**: `.t` / `.tie` による直後のリズム符へのタイをコンパイラで検証し、隣接小節、連結音価、`let` 境界、`%` 境界、コード押さえ方の一致を扱う。未使用 `let` 定義でもタイの構造と定義境界を検証する。Preview / PDF は段・ページ端でタイ弧を分割し、演奏順に隣接しない再生区間では通常の攻撃音に戻す。Inspector の単一コード試聴は最初の有効アタックを選び、小節・メロディ試聴は開始位置が継続符なら冒頭に一度だけ再アタックを含める。
- **検証**: `npm run check:help`、`npm run check:ai`、sandbox外の `npm test`（1151 unit passing、90 E2E passing、6件 pending）、`npm run compile`、`npm run vscode:prepublish`、`npx @vscode/vsce ls`（1599項目）、`git diff --check` がPASS。workflowの承認済み契約照合もPASS。
- **表示証拠**: [Issue #142のコメント](https://github.com/puchinya/vscode-guitar-dsl/issues/142#issuecomment-6228612671) に、共通 `renderScoreSheets()` SVGから作成したライト/ダーク画像を添付し、タイ弧と連桁を目視確認した：[ライト](evidence/issue-142/preview-light.png)、[ダーク](evidence/issue-142/preview-dark.png)。実Extension Development Hostの画面キャプチャではなく、Preview/PDF共有SVGのラスタライズ結果。
- **サンプル**: [`sample_rhythm_tie_syncopation.guitardsl`](../../samples/sample_rhythm_tie_syncopation.guitardsl)。
- **文書オーナー**: docs/specs/guitardsl-syntax.md、docs/design/language-and-score-processing.md、docs/design/preview-rendering-and-export.md、本書、EN/JA Help とその digest、生成済み media/help、AI syntax reference。

## Issue #144: VS Code E2E active-editor の競合と初回実行の不安定さ

- **状態**: [PR #146](https://github.com/puchinya/vscode-guitar-dsl/pull/146) は 2026-10-17 に `main` へマージ済み、Issue #144 はclosed。
- **実装**: `showAndFocus` は対象URI・列・安定したactive tabをイベントと現在状態で確認し、上限内で一度だけ対象groupを再フォーカスする。失敗時のみ、URIをラベル化した最大128件のfocus traceを出す。Undo直前に対象文書/列とVS Codeウィンドウのfocusを検証する。P136はsidebar/auxiliary bar、theme、tabs、Preview、editor group/widthをsnapshotし、`finally`で復元する。macOSのE2E root hookは必要時に隔離Extension Development Hostを前面化する。安定性runnerは各回を別プロセス/プロファイルで実行し、retryしない。
- **検証**: 修正後の `npm test` はHelp/AI同期、単体テストPASS、VS Code E2E **95件 PASS・6件 pending**。`npm run verify:e2e-stability -- --runs 5` はコミット `0bbc9fbd7ec12a9e9a2d00ce24a592344b6663eb` で **5/5 PASS**（各回95件PASS・6件pending、macOS 25.6 arm64 / VS Code 1.142.0 / Node 26.7.0、新規プロセス・プロファイル、retryなし）。`validate-docs --issue 144`、`verify-implementation-contract 144`、`git diff --check` もPASS。6件はcapture/audio条件が必要な既存pendingで、成功件数に含めていない。現行の `agent-required-check` はE2Eを実行しない。
- **文書オーナー**: [`docs/agents/testing.md`](../agents/testing.md) と本書。

## Issue #145: Previewの一時楽譜設定（カポ・難易度・初心者モード）を復元

- **状態**: [PR #149](https://github.com/puchinya/vscode-guitar-dsl/pull/149) は 2026-10-17 に `main` へマージ済み、Issue #145 はclosed。最新仕様追補とレビューコメント `5557502582` を反映し、ネイティブCapo一覧のOSキーボード選択も追加検証済み。
- **実装**: 48px再生行の直下に44pxの楽譜設定行を常時表示し、「一時楽譜設定」の見出しは表示しない。カポ・弾きやすさ・初心者モードを直接操作できる。カポの選択欄を閉じた時は数字だけを表示し、選択中のドロップダウン項目だけ数字・スコア・難易度・おすすめを表示する。選択欄にも一覧にも「Capo／カポ」を重ねて表示しない。弾きやすさはデザイン案に合わせ、ラベルの右に白字の緑 `#2e7d32`・黄土 `#8d6e00`・赤 `#b71c1c` の丸いスコアバッジを表示し、600 CSS px以下では点区切りを省略しつつスコアと難易度の間隔を保つ。評価不能は中立色で表示する。840 CSS px以上では補助設定とInspectorリンクを同じ行に表示し、置き換え結果またはカポ警告がある場合だけ小さな詳細ボタンを表示する。ボタンは既存パネルを情報専用の非モーダル領域として開き、置き換え・警告を表示する。それ未満では **More** から同じ情報を確認できる。どちらもキーボードで開閉でき、44px行を維持する。情報がないときは詳細ボタンの場所を空けない。練習モードON時だけtop=92px・高さ42pxの行を追加し、本文paddingをOFF=110px / ON=152pxとする。Preview intentはURI/version/generationと候補の対応を確認してから処理し、無効・stale messageはfocus復元hintを破棄しない。Preview設定は既存controllerを使い、DSL編集やUndoを行わず、Inspectorが詳細編集とApply/Cancelを所有する。
- **検証**: macOS arm64 / VS Code 1.142.0。`.agent/project.json` の `npm test` はHelp/AI同期PASS、単体 **1,155件PASS**、VS Code E2E **98件PASS・6件pending**。`npm run vscode:prepublish`、`npx @vscode/vsce ls`（**1,599項目**）、`npm run compile`、`git diff --check` もPASS。実WorkbenchのExtension Development Hostで421/600/840/1100 CSS px × JA/EN × Dark/Lightの16条件を個別に実行してPASSし、行の幾何、直接操作、色、練習行、詳細経路、キーボード/ARIA、旧見出しの非表示、カポ一覧を開いた時だけ詳細表示し閉じると数字表示に戻ることを検査。Preview rerender後はURI/version/generationが一致する画面を待ってから次の操作へ進む。ネイティブCapo受入れE2EもEN/JA × Dark/Lightの4条件で各1回実施してPASS。各回で実測421/600/840/1100 CSS pxのネイティブ一覧を開いて撮影し、Escapeによるキャンセルとフォーカス復元を検査。421pxと1100pxではOSキーボードのArrowDown + Returnで有効候補を選び、Previewが1回更新されること、DSLが変わらないことを確認。無効候補のみの文書では選択とPreview更新が起きないこと、Returnで閉じると選択表示が数字だけに戻ることも確認。合計40枚のスクリーンショットはCoreGraphicsで取得したExtension Development Hostのwindow IDを`screencapture -l`へ渡して撮り、ウィンドウ単位の画像で候補一覧と選択後表示を確認した。[Issue #145のコメント](https://github.com/puchinya/vscode-guitar-dsl/issues/145#issuecomment-6234734413) に、全幅の一覧16枚・ArrowDown状態8枚・選択後8枚の計32枚を添付（撮影40枚のうち重複する一覧8枚は省略）。unsupported候補の拒否・Inspector draft保持とaccepted intentのstale duplicate拒否・focus復元は対象E2E **2件PASS**。6件のpendingとVoiceOver/NVDA、Windows/Linuxは未実施。
- **画面証拠**: 実Preview Webviewから撮影。各セルにEN・暗色 / EN・明色 / JA・暗色 / JA・明色の証拠を記録する。

設計参照: [600px表示](evidence/issue-145/design/vscode-guitardsl-score-settings-600px.svg) / [2行設定表示](evidence/issue-145/design/vscode-guitardsl-score-settings-second-row.svg)。

| Preview幅 | EN・暗色 | EN・明色 | JA・暗色 | JA・明色 |
|---|---|---|---|---|
| 421px | [画像](evidence/issue-145/preview-en-dark-421-score-settings.png) | [画像](evidence/issue-145/preview-en-light-421-score-settings.png) | [画像](evidence/issue-145/preview-ja-dark-421-score-settings.png) | [画像](evidence/issue-145/preview-ja-light-421-score-settings.png) |
| 600px | [画像](evidence/issue-145/preview-en-dark-600-score-settings.png) | [画像](evidence/issue-145/preview-en-light-600-score-settings.png) | [画像](evidence/issue-145/preview-ja-dark-600-score-settings.png) | [画像](evidence/issue-145/preview-ja-light-600-score-settings.png) |
| 840px | [画像](evidence/issue-145/preview-en-dark-840-score-settings.png) | [画像](evidence/issue-145/preview-en-light-840-score-settings.png) | [画像](evidence/issue-145/preview-ja-dark-840-score-settings.png) | [画像](evidence/issue-145/preview-ja-light-840-score-settings.png) |
| 1100px | [画像](evidence/issue-145/preview-en-dark-1100-score-settings.png) | [画像](evidence/issue-145/preview-en-light-1100-score-settings.png) | [画像](evidence/issue-145/preview-ja-dark-1100-score-settings.png) | [画像](evidence/issue-145/preview-ja-light-1100-score-settings.png) |

置き換え `F → Fmaj7` とカポ警告を開いた詳細経路。421/600px は既存の **More**、840/1100px は行内ボタンから開く。

| Preview幅 | EN・暗色 | EN・明色 | JA・暗色 | JA・明色 |
|---|---|---|---|---|
| 421px | [画像](evidence/issue-145/preview-en-dark-421-score-settings-details.png) | [画像](evidence/issue-145/preview-en-light-421-score-settings-details.png) | [画像](evidence/issue-145/preview-ja-dark-421-score-settings-details.png) | [画像](evidence/issue-145/preview-ja-light-421-score-settings-details.png) |
| 600px | [画像](evidence/issue-145/preview-en-dark-600-score-settings-details.png) | [画像](evidence/issue-145/preview-en-light-600-score-settings-details.png) | [画像](evidence/issue-145/preview-ja-dark-600-score-settings-details.png) | [画像](evidence/issue-145/preview-ja-light-600-score-settings-details.png) |
| 840px | [画像](evidence/issue-145/preview-en-dark-840-score-settings-details.png) | [画像](evidence/issue-145/preview-en-light-840-score-settings-details.png) | [画像](evidence/issue-145/preview-ja-dark-840-score-settings-details.png) | [画像](evidence/issue-145/preview-ja-light-840-score-settings-details.png) |
| 1100px | [画像](evidence/issue-145/preview-en-dark-1100-score-settings-details.png) | [画像](evidence/issue-145/preview-en-light-1100-score-settings-details.png) | [画像](evidence/issue-145/preview-ja-dark-1100-score-settings-details.png) | [画像](evidence/issue-145/preview-ja-light-1100-score-settings-details.png) |

- **文書オーナー**: `docs/specs/extension.md` §§4.2, 4.4–4.5, 4B, 4D、`docs/design/preview-rendering-and-export.md`、`score-editing.md`、`vscode-editor-experience.md`、EN/JA Helpとmanifest、生成済み `media/help/`、本書。

## Issue #153: 弾き語り練習ガイドとギター伴奏リズム

- **状態**: [PR #154](https://github.com/puchinya/vscode-guitar-dsl/pull/154) は2026-10-23に `main` へマージ済み。現行表示の変更は Issue #155 を参照。
- **実装**: Issue #153でPractice ON時の詳細タイムライン、コード図、奏法・歌詞・メロディ表示と再生連動を実装した。画面レイアウトとコンパクト表示の契約は後続のIssue #155で更新する。
- **コンパクト奏法記号**: 持続イベントの `〜` は小節内でリズムイベントごとに最大1つだけ表示し、選択グリッドのセル数を反映した詳細表示と区別する。コードチェンジをまたぐイベントも小節内で重複しない。
- **再レビュー修正**: リズム書き戻しは `.m` と `.s1`〜`.s6` の意味を保持し、`%` の継承比較にも含める。詳細・コンパクト表示とも全コード時刻イベントを残す。コンパクト `〜` はリズムイベントごとに1つで、選択グリッドに左右されない。`.m` / `.b` / `.sN` を含む譜面では伴奏有音攻撃に80 msのrelease tailを用意し、`.m` が先行する伴奏声だけを最大8 ms fadeで止め、休符は尾を止めない。これら新技法がない既存譜面のgain envelopeは維持する。Practice LoopではBをexclusive境界とし、gainの無音終端と`source.stop`をB以内にそろえてrelease tailを次周回へ持ち越さない。
- **検証**: macOS arm64 / VS Code 1.143.0。2026-10-23 の `npm test` はHelp/AI同期PASS、単体 **1,184件PASS**、VS Code E2E **106件PASS・6件pending**。`npm run compile`、`npm run compile:all`（画面証拠E2E実行前）、`npm run vscode:prepublish`、`npx @vscode/vsce ls`（**1,601項目**、Audio MIR worker/WASMとNOTICEを含む）、`verify-implementation-contract 153`、`validate-docs --issue 153`、`git diff --check` もPASS。Practice Guide の実Workbench E2EはEN/JA × Dark/Lightの4条件で実行し、詳細表示の421/600/840/1100/1400 CSS px × メロディON/OFF **40ケース**と、コンパクト表示の421/840/1100/1400 CSS px **16ケース**をDOM検査・撮影した。同じ長い歌詞・16分リズム・F/G/Em7/Am/Dm7のfixtureを使い、ガイド色・白背景・細分グリッド非表示・小節境界・再生ヘッド・図の寸法とコード名の中心、レーン順と共通x座標、音高バー、奏法強調、固定列、シーク・速度・再生・一時停止・A/Bループの同期、ソース不変、継続記号の重複なしを確認した。今回のレビュー修正後は同Webviewテストを再実行してEN暗色の詳細／コンパクト **14枚**を撮影し、追加でrelease tail・コード再出現・グリッド切替を含む単体回帰テストを確認した。1400 CSS pxはホストのWorkbench幅上限1382 pxのためPreview iframe幅を1400 pxに設定し、Webview内幅1400 pxを確認して撮影した。既存pending 6件、VoiceOver/NVDA、Windows/Linuxは未実施。
- **Loop境界再検証**: 2026-10-23、`npm test` は単体 **1,185件PASS**、VS Code E2E **106件PASS・6件pending**。T13回帰テストは`.m`のループ内／外、Measure／A-B、Bで音価が終わる境界、50/100/200%速度を組み合わせ、旧周回のgain終端・`source.stop`がB以内であることと、次周回の攻撃が予約されることを確認した。`npm run compile`、`npm run vscode:prepublish`、`vsce ls`（1,601項目）、`validate-docs --issue 153`、`git diff --check`もPASS。
- **画面証拠**: 詳細表示40枚（`-pr154-r4`）とコンパクト表示16枚（`-pr154-r5`）を実Preview Webviewから保存した。コンパクト参照SVGは [practice-guide-compact.svg](../specs/gui_design/practice-guide-compact.svg)。
- **再レビュー画面証拠**: EN暗色の追加14枚（ファイル名 `-review-2`）。代表画像: [詳細840px](evidence/issue-153/practice-guide-en-dark-840-melody-on-pr154-r4-review-2.png) / [コンパクト840px](evidence/issue-153/practice-guide-compact-en-dark-840-pr154-r5-review-2.png)。

| Preview幅 | EN・暗色 | EN・明色 | JA・暗色 | JA・明色 |
|---|---|---|---|---|
| 421px | [ON](evidence/issue-153/practice-guide-en-dark-421-melody-on-pr154-r4.png) / [OFF](evidence/issue-153/practice-guide-en-dark-421-melody-off-pr154-r4.png) | [ON](evidence/issue-153/practice-guide-en-light-421-melody-on-pr154-r4.png) / [OFF](evidence/issue-153/practice-guide-en-light-421-melody-off-pr154-r4.png) | [ON](evidence/issue-153/practice-guide-ja-dark-421-melody-on-pr154-r4.png) / [OFF](evidence/issue-153/practice-guide-ja-dark-421-melody-off-pr154-r4.png) | [ON](evidence/issue-153/practice-guide-ja-light-421-melody-on-pr154-r4.png) / [OFF](evidence/issue-153/practice-guide-ja-light-421-melody-off-pr154-r4.png) |
| 600px | [ON](evidence/issue-153/practice-guide-en-dark-600-melody-on-pr154-r4.png) / [OFF](evidence/issue-153/practice-guide-en-dark-600-melody-off-pr154-r4.png) | [ON](evidence/issue-153/practice-guide-en-light-600-melody-on-pr154-r4.png) / [OFF](evidence/issue-153/practice-guide-en-light-600-melody-off-pr154-r4.png) | [ON](evidence/issue-153/practice-guide-ja-dark-600-melody-on-pr154-r4.png) / [OFF](evidence/issue-153/practice-guide-ja-dark-600-melody-off-pr154-r4.png) | [ON](evidence/issue-153/practice-guide-ja-light-600-melody-on-pr154-r4.png) / [OFF](evidence/issue-153/practice-guide-ja-light-600-melody-off-pr154-r4.png) |
| 840px | [ON](evidence/issue-153/practice-guide-en-dark-840-melody-on-pr154-r4.png) / [OFF](evidence/issue-153/practice-guide-en-dark-840-melody-off-pr154-r4.png) | [ON](evidence/issue-153/practice-guide-en-light-840-melody-on-pr154-r4.png) / [OFF](evidence/issue-153/practice-guide-en-light-840-melody-off-pr154-r4.png) | [ON](evidence/issue-153/practice-guide-ja-dark-840-melody-on-pr154-r4.png) / [OFF](evidence/issue-153/practice-guide-ja-dark-840-melody-off-pr154-r4.png) | [ON](evidence/issue-153/practice-guide-ja-light-840-melody-on-pr154-r4.png) / [OFF](evidence/issue-153/practice-guide-ja-light-840-melody-off-pr154-r4.png) |
| 1100px | [ON](evidence/issue-153/practice-guide-en-dark-1100-melody-on-pr154-r4.png) / [OFF](evidence/issue-153/practice-guide-en-dark-1100-melody-off-pr154-r4.png) | [ON](evidence/issue-153/practice-guide-en-light-1100-melody-on-pr154-r4.png) / [OFF](evidence/issue-153/practice-guide-en-light-1100-melody-off-pr154-r4.png) | [ON](evidence/issue-153/practice-guide-ja-dark-1100-melody-on-pr154-r4.png) / [OFF](evidence/issue-153/practice-guide-ja-dark-1100-melody-off-pr154-r4.png) | [ON](evidence/issue-153/practice-guide-ja-light-1100-melody-on-pr154-r4.png) / [OFF](evidence/issue-153/practice-guide-ja-light-1100-melody-off-pr154-r4.png) |
| 1400px | [ON](evidence/issue-153/practice-guide-en-dark-1400-melody-on-pr154-r4.png) / [OFF](evidence/issue-153/practice-guide-en-dark-1400-melody-off-pr154-r4.png) | [ON](evidence/issue-153/practice-guide-en-light-1400-melody-on-pr154-r4.png) / [OFF](evidence/issue-153/practice-guide-en-light-1400-melody-off-pr154-r4.png) | [ON](evidence/issue-153/practice-guide-ja-dark-1400-melody-on-pr154-r4.png) / [OFF](evidence/issue-153/practice-guide-ja-dark-1400-melody-off-pr154-r4.png) | [ON](evidence/issue-153/practice-guide-ja-light-1400-melody-on-pr154-r4.png) / [OFF](evidence/issue-153/practice-guide-ja-light-1400-melody-off-pr154-r4.png) |

コンパクト表示の実Preview証拠（各画像に4小節を表示）。

| Preview幅 | EN・暗色 | EN・明色 | JA・暗色 | JA・明色 |
|---|---|---|---|---|
| 421px | [画像](evidence/issue-153/practice-guide-compact-en-dark-421-pr154-r5.png) | [画像](evidence/issue-153/practice-guide-compact-en-light-421-pr154-r5.png) | [画像](evidence/issue-153/practice-guide-compact-ja-dark-421-pr154-r5.png) | [画像](evidence/issue-153/practice-guide-compact-ja-light-421-pr154-r5.png) |
| 840px | [画像](evidence/issue-153/practice-guide-compact-en-dark-840-pr154-r5.png) | [画像](evidence/issue-153/practice-guide-compact-en-light-840-pr154-r5.png) | [画像](evidence/issue-153/practice-guide-compact-ja-dark-840-pr154-r5.png) | [画像](evidence/issue-153/practice-guide-compact-ja-light-840-pr154-r5.png) |
| 1100px | [画像](evidence/issue-153/practice-guide-compact-en-dark-1100-pr154-r5.png) | [画像](evidence/issue-153/practice-guide-compact-en-light-1100-pr154-r5.png) | [画像](evidence/issue-153/practice-guide-compact-ja-dark-1100-pr154-r5.png) | [画像](evidence/issue-153/practice-guide-compact-ja-light-1100-pr154-r5.png) |
| 1400px | [画像](evidence/issue-153/practice-guide-compact-en-dark-1400-pr154-r5.png) | [画像](evidence/issue-153/practice-guide-compact-en-light-1400-pr154-r5.png) | [画像](evidence/issue-153/practice-guide-compact-ja-dark-1400-pr154-r5.png) | [画像](evidence/issue-153/practice-guide-compact-ja-light-1400-pr154-r5.png) |

- **文書オーナー**: `docs/specs/guitardsl-syntax.md`、`extension.md`、`gui_design.md`、`docs/design/language-and-score-processing.md`、`preview-rendering-and-export.md`、`score-editing.md`、EN/JA Helpとmanifest、生成済み `media/help/`、AI syntax reference、本書。

## Issue #155: 弾き語り練習ガイドのSVGストローク・正方形コード図・2小節クロスフェード（当時の実装記録）

- **状態**: [Issue #155](https://github.com/puchinya/vscode-guitar-dsl/issues/155) の更新済みImplementation Contract（SHA-256 `81b60f006aa6f1350884bb522d3e7c7b84a94f5d0868662688cf624c2767e0c1`）を承認済み。[PR #156](https://github.com/puchinya/vscode-guitar-dsl/pull/156) は 2026-10-24 に `main` へマージ済み、Issue #155 はclosed。handoff時のself-reviewとdelivery-checkは常にPRの現HEADに対して実行する。
- **表示仕様（PR #156時点）**: コンパクト表示は常に4小節を投影し、適応的に2/1小節へ減らさない。小節幅や譜面密度で収まらない時は横スクロールで4小節へ到達できる。通常幅では4小節を横一列に並べる。前後ボタンで停止中にページを手動で閲覧できる。コード名と144×144 pxの図は小節境界から離し、各コード区間の中央へ配置する。ストローク記号はベクターSVG、二組のバンクを交互に220 msでクロスフェードし、演奏中バンクと次コード欄の位置を維持する。この狭幅・横スクロール・図サイズ・fade期間の記述はIssue #162の新しいコンパクト仕様で置き換えられた。
- **検証**: 最新修正後の `npm test` はHelp/AI同期PASS、単体 **1,192件PASS**、VS Code E2E **112件PASS・6件pending**。コンパクト奏法の高さ共有E2Eは幅280/320/360/400/420/421/600/1400/1600px × Melody ON/OFF × 4/8/16分グリッドの54状態で4小節、レーンと固定ラベルの境界差1px以内、奏法SVGの同一小節内非衝突・レーン内包含を確認した。別のレンダラー単体テストは内部同時イベントから2行割当と67px共通高さを算出し、4小節出力を検証する。公開DSLのTAB声部制約は維持する。メロディバーE2Eは承認幅280/320/360/420/421/600/840/1100/1400pxと1600pxで各小節4音の実DOMRect、Fraction拍位置、音高Y座標、寸法、レーン内包含、Melody ON/OFFを検査する。Help/AI同期、`verify-implementation-contract 155`、`validate-docs --issue 155`、`vscode:prepublish`、VSIX収録1,602項目、`git diff --check`もPASS。pending 6件、VoiceOver/NVDA、Windows/Linuxは未実施。
- **画面証拠**: メロディバーCSS修正後の現行Previewを、幅280/320/360/420/421/600/840/1100/1400px × JA/EN × Light/Dark × Melody ON/OFFの72状態で撮影し、全画像を目視確認した。72枚すべてPNG実幅が指定CSS幅と一致し、音程バー、5レーン、歌詞・奏法・コード図、固定次コード、Melody OFF時の高さ、横スクロール可能な小節内容を確認した。画像は `docs/status/evidence/issue-155/` に `-melody-matrix.png` 付きで保存。代表画像: [JA Light・421px](evidence/issue-155/practice-guide-compact-issue155-ja-light-421-melody-on-melody-matrix.png)、[EN Dark・1400px](evidence/issue-155/practice-guide-compact-issue155-en-dark-1400-melody-on-melody-matrix.png)、[EN Dark・1600pxの4小節参照](evidence/issue-155/practice-guide-reference-4-measures-issue155-en-dark-melody-bars.png)、[110msクロスフェード](evidence/issue-155/practice-guide-crossfade-issue155-en-dark-110ms-melody-bars.png)。従来の72枚は旧HEADの履歴として保持する。
- **文書オーナー**: `docs/specs/gui_design.md` §2.4、`docs/specs/extension.md` §4.6、`docs/design/preview-rendering-and-export.md`、EN/JA Helpとmanifest、生成済み `media/help/`、本書。

## 1. 機能実装状況マトリクス (Feature Implementation Matrix)

### 1.1 言語構文・コンパイラ / 描画機能 (`src/compiler.ts`, `src/render/`)

| 機能区分 | 機能名 / 構文 | ステータス | 備考 |
|---|---|:---:|---|
| **メタデータ** | `title`, `artist`, `capo`, `tuning`, `key`, `bpm` 等のパース | ✅ 完了 | `src/headerValue.ts::splitHeaderValue` が区切り規則に一致する行末コメントをメタデータ値から除外。`tuning:` は5つの標準プリセットまたは明示6音を受け付け、省略・不正値は Standard に回復 |
| | スタイルカスタマイズ（`style_chord_size` 等） | ✅ 完了 | フォントサイズ等のスタイル上書きに対応 |
| | 表示設定（`show_rhythm`, `measures_per_row`） | ✅ 完了 | リードシートモード、1段あたり小節数 1〜8。TAB を含む段では暗黙のリズム譜表を抑制し、明示リズムのみ併記 |
| | 冒頭の拍子・フィール・弱起（`time` / `feel` / `pickup`） | ✅ 完了 | 任意の拍子（1〜32 / 1・2・4・8・16、拍のグループ）、弱起と最終小節の補完 |
| **スコアイベント** | `@key` `@tempo` `@bpm` `@time` `@meter` `@feel` `@dynamic` `@mark` `@text` `@ottava` | ✅ 完了 | `src/scoreEvents.ts`。小節ごとの解決済みコンテキスト。調・拍子の変更は新しい段、打ち消しを含む調号、拍子記号、注記欄（リハーサルマーク・テンポ・フィール・テキスト・オッターヴァ・奏法範囲）と強弱欄。テンポの補間・再生はなし |
| **セクション** | `[Intro]`, `[Aメロ]` 等のセクション見出し | ✅ 完了 | 日本語・英数字・記号をフルサポート |
| **編曲** | `arrangement { ... }` によるセクション演奏順 | ✅ 完了 | `src/arrangement.ts` が既存セクションを演奏順へ lowering。繰り返しごとの歌詞番 metadata、位置付き診断、ナビゲーション記号との排他。書面小節と全番歌詞は不変 |
| **小節線・反復** | 標準小節線 `\|`、複縦線 `\|\|` | ✅ 完了 | |
| | 反復開始 `\|:`、反復終了 `:\属于\|` | ✅ 完了 | 太線・点描画の楽譜標準記号を描画 |
| | 小節反復記号 `%` (1-measure repeat) | ✅ 完了 | 前小節のリズム・小節反復シンボルを描画 |
| **演奏順** | 反復・volta・D.C./D.S. とセクション編曲の決定論的 resolver | ✅ 完了 | `src/playOrder.ts`。`ParsedScore.playOrder` は書かれた小節への出現順と任意の出現別歌詞番を返す。楽譜の表示順は不変で、Preview の Web Audio 再生は出現順を使う |
| **コード** | 基本コードネーム（メジャー、マイナー、7th等） | ✅ 完了 | 標準コードネームのパース・描画 |
| | 分数コード（オンコード: `G/B`, `D/F#` 等） | ✅ 完了 | |
| | 小節内複数コード分割（均等割り・拍数 `C:3 G:1`・音価 `C/2. G/4`） | ✅ 完了 | 拍位置に応じた自動配置。`G/B/2` のような分数コード＋音価も可 |
| | コードダイアグラム自動生成 | ✅ 完了 | スコアの調弦・カポを共有指板モデルに渡して描画。開始フレット、セーハ、指番号、ラベル表示。分数コードの専用形がなければ同じ調弦の上部コード形を使い、未解決なら描画専用 fallback を使う（弾きやすさ・初心者モードの評価から除外） |
| | コード定義 `chord C@label = ...` と `@ラベル` 参照 | ✅ 完了 | 同じコードの押さえ方を複数定義。最終の調弦・カポで物理24フレット内か検証し、無効な行はキーを占有しない。有効定義は先勝ち、後続の有効な重複は警告。五線譜上はラベルを上付きで表示。診断 3 種 |
| | プリセットライブラリ（12 ルート × 15 タイプ） | ✅ 完了 | 手書きの基本形 + CAGED 系の平行移動。Standard の候補・順序はカポ非依存、変則調弦ではカポ0の実音名が一致する形だけを候補にする |
| **リズム記号** | 音価指定（全音符、2分、4分、8分、16分） | ✅ 完了 | スラッシュノートヘッド・符尾・符桁（ビーム）を描画 |
| | ストローク方向（ダウン `v`、アップ `^`） | ✅ 完了 | 門型・V字記号をスラッシュ上部に配置 |
| | アーティキュレーション（アクセント `>`, ゴースト `()`） | ✅ 完了 | |
| | タイ記号 `_` | ✅ 完了 | 音符間を弧線で連結 |
| | 休符指定 `r4`, `r8` 等 | ✅ 完了 | 音楽フォント準拠の休符記号を描画 |
| | 3連符 `8t`、一般の連符 `8{5:4}`、加算 `4+8` | ✅ 完了 | 連符の数字（actual）、完結しない連符は警告、加算はタイで結んだスラッシュ |
| | リズム符タイ `.t` / `.tie` | ✅ 完了 | 隣接小節までの連結を検証し、Preview / PDF で分割描画。再生は1回の攻撃音と小節ごとの BPM を使う |
| | 奏法修飾子 `.pm` `.lr` `.stacc` `.ten` `.fermata` `.vib` `.breath` `.arp` | ✅ 完了 | `P.M.` / `let ring` は範囲にまとめ、段をまたぐと分割 |
| **メロディ** | `mel:` 行（音高・音価・休符・タイ・`%`） | ✅ 完了 | メロディ譜表、加線、付点、連桁、3連、段をまたぐタイ |
| | 調号・臨時記号 | ✅ 完了 | `key:` から調号を算出。臨時記号は小節内で持続し必要時のみ表示 |
| | 音符単位の歌詞 `lyr:` | ✅ 完了 | 日本語は空白の有無によらず1文字1音節、小書きかなのみ直前へ結合（促音・長音・ヵ・ヶは独立）。複数番、`()` `_` `*`、英語ハイフン。編曲時は `lyricVerse` metadata で出現別選択（表示は書面どおり） |
| | 奏法ブロック `{hammer,bend:2,...}`・装飾音符・スラー | ✅ 完了 | ハンマリング・プリング・スライド・グリッサンド・チョーキング・ビブラート・スタッカート・テヌート・フェルマータ・ブレス・パームミュート・レットリング。段をまたぐ接続は分割して描画 |
| | 実音移調 | ✅ 完了 | `src/transpose.ts`。キー・`@key`・コード・メロディ・小節内の音符をソースを保ったまま移調し、カポ（そのまま・推奨・指定）と組み合わせる |
| | 同時複数音 `[c4,e4,g4]/4` | ✅ 完了 | `mel:` と小節内の音符の位置で使える。共有の符幹・連桁、2度のずらし、臨時記号の列、全構成音のタイ。小節内の下向きの同時複数音は連桁に加えず旗で描画 |
| **ギター TAB (#89)** | `tab:` / `tab[1]:` の独立した6弦TAB | ✅ 完了 | 声部1のみ。弦・カポ相対フレット・デッドノート・コード・休符・共有音価継承・小節反復・TAB let 断片・音符/拍効果・ノート単位タイ・同弦接続・TAB 歌詞。通常音の実音は `InstrumentModel.pitchAt()` 由来 |
| | TAB レイアウト・Preview・PDF | ✅ 完了 | 6線、弦ごとのフレット、リズム/基本効果、歌詞。`SystemGeometry` が配置を所有し、PDF は Preview と同じページ SVG を使用 |
| | TAB 対応前のソース変換ガード | ✅ 完了 | カポ変更・移調・初心者モード変換は、TAB を含むソースに対して `tabTransformUnsupported` を返す。声部2〜4は予約済みで未対応 |
| | Guitar Pro 8 高度TAB意味論 | ⏳ 将来 | 32/64分・二重付点・入れ子連符・部分カポ・高度なベンド/スライド/ハーモニクス/装飾・複数声部・表示メタデータ等は未対応。共通TAB階層と音価/調弦権威を拡張して追加する |
| **再利用フラグメント** | `let 名前 = …` と `$名前` 参照 | ✅ 完了 | 前方参照・入れ子、使える位置（小節行 / `mel:`）の推論、継承の独立、定義の音高は移調で1回だけ書き換え。Outline には表示しない |
| **歌詞** | `l:"歌詞テキスト"` による歌詞配置 | ✅ 完了 | 五線譜の下部に等間隔・小節同期で描画 |
| **改ページ** | `pagebreak` 指示子による複数ページ分割 | ✅ 完了 | 指定位置で新ページを開始 |
| | 自動改ページ | ✅ 完了 | ページ高さを超える段を次ページへ送る |
| **ページ描画** | シート単位の単一 SVG（ヘッダー・ダイアグラム・楽譜・フッター） | ✅ 完了 | プレビューと PDF で共通。同梱 Noto Sans JP で描画 |

### 1.2 エディタ統合・拡張機能コア (`src/extension.ts`, `src/symbols.ts`)

| 機能区分 | 機能名 | ステータス | 備考 |
|---|---|:---:|---|
| **Code Actions (Issue #87)** | 音楽構造を理解する抽出・インライン化・移調・異名同音・音価変更・表記正規化・未使用コード削除 | ✅ 完了 | `src/codeActions.ts` / `src/codeActionProvider.ts`。パーサー由来の範囲を使い、Hints を診断として更新。検証後に単一 `WorkspaceEdit` で適用 |
| **コマンド** | `guitardsl.showPreview` (プレビュー表示) | ✅ 完了 | エディタタイトルバー・コンテキストメニュー対応 |
| | `guitardsl.exportPdf` (PDF保存 / 印刷) | ✅ 完了 | コマンドパレットおよびプレビュー内から起動可能 |
| | Issue #93 再生 / Practice Mode コマンド | ✅ 完了 | `guitardsl.playback.togglePlayPause` / `guitardsl.playback.stop`、`guitardsl.practice.toggle` / `setLoopStart` / `setLoopEnd` / `clearLoop` / `slower` / `faster` |
| | `guitardsl.editChordDiagram` (コードダイアグラム編集) | ✅ 完了 | コマンドパレット（クイックピック）、`chord` 行の CodeLens、プレビューのダイアグラムクリック |
| | `guitardsl.editScoreSettings` / `guitardsl.editCapo` (楽譜設定 / カポ・弾きやすさ) | ✅ 完了 | コマンドパレットから共通 Inspector の Capo / Playability を開く。Capo / Beginner / Transpose の設定 UI は Inspector に集約 |
| | `guitardsl.transcribeAudio` (ローカル音源採譜・実験的) | 🧪 実験的 | コマンドパレットとSidebarから直接起動。デスクトップ版のみ。PCM WAV を Worker 上の Rust/WASM で解析し、厳格な共通validator/serializerで DSL 化 |
| | `guitardsl.applyStrummingPattern` (伴奏パターン変更) | ✅ 完了 | コマンドパレット（範囲 → 拍子に合うカテゴリ → 用途グループ区切りのパターン）、セクション見出し行の CodeLens（セクション番号）。正規カタログ 58 件を伴奏エンジンで適用。リズムの範囲だけを 1 回の元に戻せる編集で書き換え |
| | `guitardsl.suggestChordProgression` (コード進行候補) | ✅ 完了 | chord cell の補完と CodeLens から決定論的な候補を提示。単一コード補完は prefix のみを置換し、多小節の置換・末尾追加は共通 Inspector で選択・確認後に適用 |
| | `guitardsl.openHelp` (ヘルプを開く) | ✅ 完了 | コマンドパレット、プレビューツールバーのヘルプボタン、サイドバー。同梱の `media/help/guitardsl-help.{ja,en}.md` を組み込み Markdown プレビューで表示。GuitarDSL ドキュメント不要 |
| | `guitardsl.openInspector` (共通 Inspector を開く, Issue #133) | ✅ 実装済み・PR #138 マージ済み | Secondary Sidebar の単一 Webview View。アクティブな GuitarDSL 文書の URI / version のみを表示し、対象がなければローカライズした空状態。進行の一時試聴はInspector内AudioContext、Extension Hostの排他leaseはPreview停止ACK後に付与する。候補選択はソースを編集せず、確認済みApplyだけが1回のUndo可能な編集になる |
| | `guitardsl.newDocumentFromTemplate` / `guitardsl.openSample` (テンプレートから新規作成 / サンプルを開く) | ✅ 完了 | コマンドパレット、サイドバー。3 つのテンプレート・5 つの同梱サンプルから無題の編集可能なドキュメントを作成 |
| **サイドバー** | アクティビティバーの `guitardslSidebar` / Tree View `guitardsl.sidebar` | ✅ 完了 | アクティブなGuitarDSL文書のTarget行と5分類（Create、Open / Import、Edit Assist、Export、Help）。Current Fileの対象はアクティブ文書のみ。`onView:guitardsl.sidebar` で起動 |
| **設定** | `guitardsl.expandPageBreakRepeats` | ✅ 完了 | 仕様 §3.7 と `package.json` の一致を `check:help` で検査 |
| **ヘルプ同期** | `docs/help/` → `media/help/`（`generate:help` / `check:help`） | ✅ 完了 | 仕様セクションの割り当てとダイジェスト、見出しごとの `help-sources` による本文の所有、コマンド・設定の仕様との一致、NLS、生成物の最新性を `npm test` で検査。コマンド・設定一覧は `package.json` から生成 |
| **ローカル音源採譜 (Audio MIR, 実験的)** | `wasm/crates/audio-mir/`, `src/audioMir/` | 🧪 実験的 | 4/4 のみ。テンプレート分類器によるコード推定（学習モデルは未導入。倍音の差し引き {3,5,6} と 7th ゲートで maj7/7 への偏りを抑制）、拍は学習済みモデル Beat This! small（ONNX を tract で推論、最大 2 Worker で並列。拍が得られなければ従来方式に切り替え）、ダウンビート、8/12/16 グリッドのストローク位置。既知の限界: 約 100 Hz 未満のベースは 8192 点 FFT の分解能を超える／ギター以外のドラム無し音源（ピアノ・ストリングス・パッド）では倍・半分テンポの選択を誤りやすい（#59）／5 分の曲の解析に約 45 秒・ピーク約 1.5 GB（M1）／ファンク・ジャズ等のテンションの多い和音のルート精度が低い／近接音程のうなりやキックの残響が偽アタックになりうる／ダウン・アップは位置からの推定／小節をまたぐサステイン・ゴースト・アルペジオは未対応 |
| **YouTube自動採譜** | 旧 `src/transcription/` ネットワーク経路 | ⛔ 削除（Issue #164） | Gemini SDK・URL処理・生成用パイプラインとUIを削除。履歴は上記Issue #137と旧PR #46の記録に限る |
| **コードダイアグラムエディタ** | Webview（プリセット、指板グリッド、指番号、セーハ、自動判定、保存） | ✅ 完了 | スコアの調弦・カポでプリセット照合と自動判定。Webview 内のクリック操作は自動テストの対象外（パネルが開くことと保存処理を E2E で確認） |
| **カポ推論・弾きやすさ** | `src/capo.ts`（汎用推論 API、弾きやすさ、ソースを保つカポ変換、有効 DSL） | ✅ 完了 | 純粋モジュール（VS Code・採譜に非依存）。候補 0〜12、スコアの調弦で各カポの形を解決。推奨は最高スコア・同点は小さいカポ。ラベル付きコード・定義との衝突は変換不可。採譜への組み込みは未実施 |
| **初心者モード** | `src/beginnerMode.ts`（カポ + 簡単なコードへの置き換え）、`src/previewBeginner.ts`、楽譜設定の `beginner` セクション | ✅ 完了 | スコアの調弦を原曲と変換後の評価に保持。バレーコード許可／使用しない（絶対条件）、置き換えは固定の規則のみ。評価する押さえ方は描画されるもの（`chord` 定義または既定の押さえ方）だけ。既定の押さえ方がセーハの長三和音／短三和音は `forbid` で `maj7` / `m7` へ置き換え、両方セーハ（例 `Bm`）はそのカポで不可 |
| **楽譜設定 (共通 Inspector)** | 共通 Inspector の Webview（カポ / 弾きやすさ・初心者モード・移調） | ✅ 完了 | 旧独立 Settings Panel はなく、設定セッションと候補モデルはホストが所有。候補比較・Cancel はソース不変。確認済み Apply は最新文書を再検証して 1 回の元に戻せる編集。主要な Inspector 操作は Webview E2E で検証 |
| **プレビュー画面** | Preview のカポ / 弾きやすさ一時設定 | ✅ 完了 | 48 px 再生行の直下に 44 px 楽譜設定行を常時表示し、カポを直接選択。ホスト解決済み有効 DSL を Preview と PDF で共有し、ソースは編集しない。詳細候補比較と Apply は共通 Inspector が担当 |
| | Beginner Mode の一時設定 | ✅ 完了 | Preview の 44 px 楽譜設定行から一時切替でき、ソースは編集しない。Preview と PDF は同じホスト解決済み有効 DSL を使い、詳細比較と DSL への Apply は共通 Inspector が担当 |
| | リアルタイム同期（テキスト編集追従） | ✅ 完了 | キーストロークによる変更を即座に再コンパイル |
| | アクティブエディタ追従 | ✅ 完了 | エディタタブ切り替え時にプレビュー対象を自動更新 |
| | 表示モード（1ページ / 見開き / Web） | ✅ 完了 | シート SVG の縦並び・横並び、連続 SVG |
| | 用紙設定（A4/A3/A5/B4/B5/Letter、縦 / 横見開き） | ✅ 完了 | 変更時に拡張機能ホスト側で再レイアウト |
| | Web Audio 再生（Play/Resume・Pause・Stop・シーク） | ✅ 完了 | `ParsedScore.playOrder` の順で再生。再生・一時停止・再開・停止・シークと Preview の再構築で音源を管理 |
| | カウントイン / メトロノーム | ✅ 完了 | 既定 OFF。カウントインは弱起でも最初の拍子を 1 小節再生し、メトロノームは拍子のビームグループに合わせる |
| | Practice Mode（速度・小節 / セクション / A-B ループ・追従） | ✅ 完了 | 速度 25〜200% を 5% 刻みで変更し、演奏順に沿ったループと音符・リズム符の位置に合う再生ヘッドを表示。Section は再生タイムラインで書かれた小節ごとの所属を解決し、複数小節と連続した反復を含める。DSL は変更しない |
| | コード進行アシスタント (共通 Inspector, Issue #134) | ✅ 完了 | 固定カタログと調・前後コード・メロディから最大5候補を順位付けし、CodeLens から共通 Inspector に4/8/16小節の操作と候補一覧を表示。候補 / A-B 選択は Decoration と既に開いている Preview の表示だけを更新し、ソース編集も自動再生もしない。試聴は Inspector 内の一時 AudioContext / scheduler で行い、Extension Host が Preview 停止 ACK 後に排他 lease を付与して同時再生を防ぐ。確認後の Apply は対象文書・候補を再検証して単一 WorkspaceEdit に適用し、1回の Undo で戻せる。Stop、Close、自然終了、文書切替時に試聴と lease を解放する |
| **PDFエクスポート** | ブラウザ不要の PDF 生成（`src/pdf.ts`） | ✅ 完了 | pdfkit + svg-to-pdfkit、同梱フォントのサブセット埋め込み。プレビューのカポ一時変更中は同じ有効 DSL を出力。macOS で確認済み、Windows / Linux は未検証 |
| **診断** | `DiagnosticCollection('guitardsl')` | ✅ 完了 | 調弦の弦数・音名・未知プリセット・重複・本文配置を含む問題を日英メッセージと位置付き診断で表示。メロディ・歌詞・長さ・拍数・表示設定、小節内の解釈できないトークン・`mel:` / `lyr:` の続きの行（エラー）、`\|:` のない `:\|`（警告）も検出 |
| **アウトライン** | `GuitarDslDocumentSymbolProvider` | ✅ 完了 | メタデータ詳細は `splitHeaderValue` で行末コメントを除去。セクション、小節コード要約と階層化 |
| **文法定義** | TextMate Grammar (`guitardsl.tmLanguage.json`) | ✅ 完了 | シンタックスハイライト |
| | Language Configuration | ✅ 完了 | コメント記号、括弧自動閉じ |
| **多言語対応 (i18n)** | ロケール解決・メッセージ辞書 (`src/i18n.ts`) | ✅ 完了 | `vscode.env.language` に基づく日本語/英語切り替え |
| | Webview ツールバー多言語化 (`src/render/previewHtml.ts`) | ✅ 完了 | transport と disclosure のラベル・アクセシブル名・ツールチップをローカライズ。幅 600 px では主要操作を表示し、さらに狭い幅では補助操作をスクロール |
| | コマンド・ダイアログ多言語化 (`package.nls*.json`) | ✅ 完了 | コマンドパレット・保存ダイアログ等の多言語化 |
| **AI 連携** | Skill `guitardsl-language` / 指示 `guitardsl.instructions.md`（`ai/`） | ✅ 完了 | 最小 VS Code 1.109.0。参照資料は `generate:ai` で構文仕様から生成し、`check:ai` で同期を検査。指示は `applyTo` とタスク関連性の `description` の 2 経路で選ばれ、Skill の `description` も新曲作成を含む。新曲作成の手順（構造の下書き → validate → analyze → 1 回の apply → validate、失敗時に手書きへ代用しない）と、対象の同一性（最初に別の新しい文書を作り、開いている既存スコアを出力先に再利用せず、すべての手順をその文書に固定する）を指示・Skill・伴奏ガイド・ツール説明に記載し、`check:ai` が順序と対象の固定を検査。Skill は補助資料（構文仕様・伴奏ガイド）を Markdown の相対リンクで参照し、新曲作成では既存スコアやサンプルを仕様の代わりに使わない（読み込めない場合は報告する）ことを Skill と指示に記載し、`check:ai` がリンクと代替禁止を検査。一般的な新曲作成の伴奏計画は最小限の意図（`subdivision: auto`、ユーザーが求めない任意制約を付けない、スコア全体の分析から 1 回の適用、エンジンが選ぶ、`finale` の余地、切替は例外・エンディング候補は 1＋代替 1 まで、失敗後の 1 回だけの緩和）とし、ガイド・指示・ツール説明に記載して `check:ai` が検査（エンジンは不変）。ユーザー実施の実モデル smoke で R051/R052 PASS。exact apply payload、既存ファイル hash、file-read log、resource-failure path は未検証 |
| | 伴奏エンジンと正規プリセットカタログ（`src/accompaniment.ts`、`src/strummingPatterns.ts`） | ✅ 完了 | 58 件のカタログ（メタデータの機械検査）、intent / preset / grid / dsl、物理的なダウン / アップ、シンコペーション判定、コード区間の提示（D3）、フレーズ末の変化・`arrangementGroup`・`adapt`、弱起の保持、`%`・インライン音高の安全性、セクション切替とエンディング（歌唱タイミング）。小節のリズム範囲（`rhythmSource`）だけを編集。実モデル smoke で候補数による阻害なし・ラスサビの強さを確認（R051/R052、詳細はテスト欄） |
| | 言語モデルツール 7 件（`src/ai/tools.ts`） | ✅ 完了 | validate / playability / カポ / 初心者モード / 移調 / 伴奏の分析 / 伴奏の適用。既存 API のアダプタのみ。変更系は対象を入力の `uri` / `path` で固定（確認メッセージの文書だけを編集。副作用のない `prepareInvocation`）・`documentBusy`・キャンセル。モデルは呼ばない |

---

### 1.3 Canonical Score Interchange IR (Issue #96)

| 機能 | ステータス | 備考 |
|---|:---:|---|
| GuitarDSL と `InterchangeScore` schema v1 の純粋な双方向変換 | ✅ 実装済み | `src/interchange/` は書かれた小節・イベント・正確な拍位置・メロディ・歌詞・独立したTAB・編曲指定を保持し、IR→DSL は再解析後の意味と演奏順を照合する。 |
| 構造化 loss report と IR 検証 | ✅ 実装済み | 4カテゴリの決定的な loss 集約とブロッキング規則、schema/range/reference/technique の検証を提供。具体的なGP/XML/MIDIアダプター、UI、損失を許可するポリシーは含まない。 |
| Guitar Pro 7/8 import/export (Issue #97) | ✅ 実装済み | `src/gp78/` はGPIF版検査、ZIP/XML上限、ID参照、6弦ギターの対応意味論、明示的な選択トラック、型付きloss policyを処理し、GP7互換出力を意味比較する。F01–F10の表現可能fixtureとC-01のSection＋DoubleBar出力はGP8.1.5で表示・再保存・再取込後も意味一致。MasterBarの未知要素は精密なpathでブロックし、既知XPropertiesは明示policyで報告する。F08 advanced-techniqueは契約どおりブロッキング`unsupported`。GP7 native app verificationは `NOT RUN / EXCLUDED`。PR #123指摘A-05/A-06/B-01/C-01を反映し、既存XMLノード上限、TABリンク解決O(P)時間・O(P)補助メモリ、20,000位置回帰を含む契約が承認済み（comment 6095998009）。A-07のビルド変更はIssue #125/PR #126へ分離し、#97から除外。ローカル最終ゲート（compile、npm test 1,058 unit＋57 E2E、Homebrew不使用prepublish、VSIX一覧、docs/help/AI同期）はPASS。current-HEAD self-reviewとPR delivery checkを進行中。 |
| Guitar Pro 7/8 chord-strum optimization (Issue #124) | 🟡 レビュー指摘対応・PR delivery中 | `src/gp78/chordStrum.ts` は全曲適格性、正確な拍長、単一候補コード照合、歌詞制限と決定的上限を検証し、全曲を一括変換する。TAB拍のない空小節・コードのみの小節は元IRを保ち、生成コード名は和声が変わる箇所だけに置く。ソース明示コードの反復は保持する。最適化出力のシリアライズ/再検証失敗では Faithful/Cancel を提示し、Faithful は読み込み済みIR/lossを再利用する。`npm test`（1,070 unit＋58 E2E）、Help/AI同期はPASS。F11の自己作成GP8.1.5最適化previewを再生成・目視確認済み、Issue #124 comment 6099402141へ添付済み。GP7 native app verificationは `NOT RUN / EXCLUDED`。 |

## 2. 検証・テスト状況 (Verification & Testing)

- **追加確認 (2026-10-12, HEAD `4861a4c`)**: GitHub の必須 `agent-required-check` は PASS。ローカルでは `npm run test:unit -- --timeout 10000` が 1,110 件 PASS、Help/AI同期・`npm run vscode:prepublish`・`npx @vscode/vsce ls` (1,594件)・Issue文書/契約検証も PASS。一方、標準 `npm test` は1回目がExtension Hostの `SIGABRT`、2回目は2秒上限のユニットテスト1件がtimeout。単独E2Eは74件PASS/1件FAILで、既存の「optimized serialization and postparse failures offer explicit faithful fallback or cancel」GPインポート検証が失敗した。別の過去実行では75件PASSしているが、今回のローカル再実行は成功扱いにしない。

### 2.1 単体テスト (Unit Tests)
- **フレームワーク**: Mocha + `tsx` (TypeScript直接実行)
- **テストファイル**:
  - `tests/unit/codeActions.test.ts`: CRLF と未変更箇所の保持、範囲検証、抽出・インライン化、移調・異名同音・表記正規化、音価変更、Hints と安全な未使用定義削除
  - `tests/unit/interchange.test.ts`, `tests/unit/interchangeLoss.test.ts`, `tests/unit/interchangeProvenance.test.ts`: 全サンプルの往復、Standard / Drop D・capo・TABとメロディの独立性、編曲・pickup・複合拍子・tuplets、パーサー由来の正確なコード拍位置、4種のloss、無効IRと意味比較の拒否
  - `tests/unit/gp78Archive.test.ts`, `tests/unit/gp78Import.test.ts`, `tests/unit/gp78Export.test.ts`, `tests/unit/gp78Loss.test.ts`: ZIP/XML安全制限、GP8 source fixture、参照ID、調弦/カポ、コードのみ、反復、writer自己往復/決定性、排他的保存、loss policy
  - `tests/unit/instrumentModel.test.ts`: 5 プリセット・明示6音・異名同音、入力と結果の不変性、弦と配列の順序、capo 相対/物理 fret 境界、正引き・逆引きの決定性と不正値
  - `tests/unit/compiler.test.ts`: メタデータパース（調弦の既定・各プリセット・明示値・コメント・重複・本文内・不正値と回復、診断 code/span）、小節・コード・リズム解析、改ページ、モジュール境界（描画 API を公開しないこと）、AI が生成しがちな誤り（続きの行・解釈できないトークン・`|:` のない `:|`）の診断
  - `tests/unit/duration.test.ts`: 共通音価表記・拍数・有理数計算
  - `tests/unit/melody.test.ts`: `mel:` / `lyr:` の解析と割り当て、コードの長さ指定、調号、表示設定、診断
  - `tests/unit/render-melody.test.ts`: メロディ段の高さ、符頭、調号・臨時記号、3連、リードシート、`measures_per_row` と改ページ
  - `tests/unit/tab.test.ts`, `tests/unit/render-tab.test.ts`: TAB ドメイン/Compiler、弦・フレット、効果、タイ、TAB 歌詞、TAB 段レイアウトとSVG描画
  - `tests/unit/tabTransform.test.ts`: TAB を含む文書でのカポ・移調・初心者モード変換ガード
  - `tests/unit/render.test.ts`: シート SVG / 連続 SVG / Webview HTML 生成、用紙設定反映、XML エスケープ、自動改ページ、横向き 2 ページ配置、ツールバー多言語レンダリング、再生データの安全な埋め込み、nonce CSP、再生 UI が SVG / PDF に含まれないこと
  - `tests/unit/playbackTimeline.test.ts`: Fraction 拍タイムライン、BPM / tempo primo / feel、pickup / 連符、repeat / volta / navigation、`%` 小節と `mel:` 行の反復、音符・休符・コード攻撃、境界切り詰め、拍子クリック、位置変換、入力エラー
  - `tests/unit/playbackSynth.test.ts`: C4 = MIDI 60、コード + capo の実音不変、メロディの capo 非適用、非対応コードの無音
  - `tests/unit/pdf.test.ts`: PDF 生成（ページ数、フォント埋め込み、書き出し、フォント欠落時の失敗）
  - `tests/unit/i18n.test.ts`: ロケール解決関数（`resolveLocale`）、メッセージ辞書整合性、新しい調弦診断を含む診断メッセージ（日英）
  - `tests/unit/symbols.test.ts`: 小節要約フォーマッタ（`formatMeasureSummary`）の各種パターン
  - `tests/unit/chordVoicingResolver.test.ts`: 共有リゾルバの優先順位（ラベル付き定義・ラベルなし定義・専用分数コード形・同じ調弦の上部コード fallback・不明）と変則調弦の厳密なコード名照合
  - `tests/unit/chord.test.ts`: `chord` 定義の解析・整形、最終カポでの妥当性と first-valid duplicate 解決、`@ラベル` 参照と診断、ダイアグラムの解決と描画、コード名の自動判定、Standard プリセットのカポ非依存性、Drop D/Open G の音高照合と標準形排除、明示定義/描画専用 fallback、調弦・カポ対応エディタ
  - `tests/unit/capo.test.ts`: 汎用推論（0〜12 の候補、出現回数の重み、同点時の小さいカポ、不正カポの拒否）、調弦を保つ候補評価、移調と `NOTE_NAMES` の綴り、弾きやすさの計算式と段階の境界、ソース変換（カポ差分、ヘッダー挿入、カポ 0、既存 `tuning:` と `capo:` の行末コメント保持、CRLF・調弦・コメント・メロディ・歌詞・繰り返しのバイト保持、長さ指定の保持、ラベル付きコード・定義衝突の拒否、再解析）、有効 DSL のドリフトなし、DSL 上の候補（適用できないカポを変更不可にし推奨しない）、カポバーの描画、コードトークンとヘッダーのソース位置（歌詞が前にある同名コード）
  - `tests/unit/audioMirEvaluator.test.ts`: 評価スクリプトの Harte 表記の語彙縮約、時間加重の各一致率、GuitarSet JAMS（演奏側コード・テンポ）の読み取り、テンポ Acc1/Acc2
  - `tests/unit/audioMir.test.ts`: `AudioMirResultV1` の実行時検証（版・tick・スロット重複・非有限値・コード名/キー名）、アダプタ（1 セクション、コード/リズム 8・12・16 グリッドの各小節ちょうど 4 拍、先頭休符・`r1`・3 連、方向の決定的割り当て、strict 検証をそのまま通過、再パースでエラー 0）、Worker プロトコル（1 回だけ確定・遅延メッセージ無視）、推論プール（並列数の上限、完了順に依存しない集約、キャンセルで全 Worker 終了、推論 Worker の失敗・不正メッセージ）、`tempo.tracker` の検証、コントローラ（多重起動防止、キャンセル、失敗後の再実行、非 file URI、失敗時にドキュメントを作らない、dispose）
  - `tests/unit/beginnerMode.test.ts`: バレーコードの絶対条件（`F → Fmaj7`、全カポでセーハなし）、Standard と Open G での調弦を保つ評価・解なし、カポ 0〜12 の決定的な推奨、通常のカポ推論が変わらないこと、置き換え規則の範囲（ルート・長短の性質を変えない、sus/dim/aug を変えない）、分数コードのベース省略とペナルティ、定義との衝突・保持・未使用警告、ラベル付きコード、ソースのバイト保持（CRLF・調弦・コメント・長さ・メロディ・歌詞）、再解析、積み重ならないこと、カポバーの描画と JA/EN 文言
  - `tests/unit/transcription.test.ts`: strict shared Music IR validation (meter, BPM, key, capo, chords, rhythm, melody and lyrics), deterministic DSL serialization, round-trip diagnostics, invalid IR rejection and retained local-Audio-MIR coverage; YouTube/panel/Gemini adapter cases were removed by Issue #164
  - `tests/unit/scoreEvents.test.ts`: 拍子の解析・既定のグループ・小節の長さ・連桁のまとまり（`3/8` と `3/8(1+1+1)` も拍のグループどおり）、イベント値の正規化、コンテキストの持続と `tempo primo`、イベントの順序・孤立イベント・不正イベントからの回復、拍子ごとの長さ検証、弱起と補完、`%` の拍子境界、フィールで拍数が変わらないこと
  - `tests/unit/transpose.test.ts`: 実音移調（固定カポ・指定カポ・推奨カポ・コードなし）、転調を含む楽譜、オクターブ境界と範囲外、ソースのバイト保持（CRLF・コメント・空白・歌詞・奏法）、ラベル付きコード・定義衝突、オッターヴァとの関係
  - `tests/unit/render-advanced.test.ts`: 構造的な段区切り、全段で揃う第1小節線、転調（打ち消し・臨時記号のリセット・リズムのみの段の `Key:`）、拍子記号、注記欄と改ページ、注記欄を五線に近づける配置（コード名の上の空きへの重ね、強弱記号を一番下の五線・歌詞・低い音のすぐ下に置く）、メロディのある段の見出し（コード名・セクション名等）を五線へ下げる量と、描画された SVG で測ったメロディ譜表のインクとの間隔（記号の種類ごと、複合音価、段をまたぐ H/P・スラー、各サンプル）、同じ小節前の複数強弱記号が重ならないこと、XML エスケープ、オッターヴァ、奏法記号（高音でもベンドの矢印が上向き、装飾音は休符を飛ばして次の音符の左）、連符、従来の楽譜の描画が変わらないこと（リズムのみのサンプルは `origin/main@62fec74`、メロディのあるサンプルは Issue #70 で目視確認した描画とのハッシュ一致）
  - `tests/unit/grammar.test.ts`: `tuning:` を含むヘッダー・スコアイベント・連符・奏法の TextMate 規則、`let` 宣言・`$name` 参照・同時複数音（`[Intro]` はセクションのまま）
  - `tests/unit/letFragments.test.ts`: `let` の前方参照・入れ子・複製・使える位置の推論・重複・未定義・循環・`%` の禁止・継承の独立・行末コメント・コードセルとのまとめ・定義の境界、同時複数音の解析・検証・奏法・連符と複合音価・歌詞・装飾音・接続とタイの拒否、定義の音高のソース位置、サンプル
  - `tests/unit/render-noteGroups.test.ts`: 同時複数音の符頭・共有の符幹・2度のずらし・臨時記号の列・加線・タイ・奏法の位置、レイアウトのインク（見出しの持ち上げ・歌詞・強弱・注記欄）、`let` を使った楽譜と展開済みの楽譜の描画の一致、小節内の下向きの同時複数音（連桁に加えない）と臨時記号の規則
  - `tests/unit/helpSync.test.ts`: ヘルプ同期（仕様セクションの抽出・割り当て・ダイジェスト、追加・削除・英字付き番号、見出しの `help-sources` による本文の所有（削除された機能の孤児の本文の検出）、壊れた manifest の診断、コマンド・設定と仕様の一致、NLS、決定論的な生成と生成物の最新性、`let`・同時複数音の網羅、再生・Web プレーヤーの見出しがないこと）
  - `tests/unit/help.test.ts`: ヘルプの例の構文検証、ツールバーのヘルプボタン（ローカライズ・`openHelp` の送信・楽譜 SVG に含まれない）、ロケール別のファイル選択、ヘルプを開けないときのエラー表示
  - `tests/unit/sidebar.test.ts`: サイドバーのセクション順・展開状態・項目とコマンド、Current File（案内のみ／アクティブな URI を渡す 6 項目）、`refresh()`、`package.json` の貢献とアイコン
  - `tests/unit/aiAssets.test.ts`: AI 連携の manifest（最小 VS Code、7 ツール・参照名・起動イベント・入力スキーマ・スクリプト）、`check:ai`（参照資料の 1 バイト変更・Skill 名・貢献パス・ツールのずれ・除外識別子・伴奏ツールの参照・伴奏コードの除外 import）、Skill・伴奏ガイド・指示の内容、新曲作成の発見用メタデータと validate → analyze → apply → validate の順序（説明の削除・意味の除去・節の削除・順序の入れ替え・手順の欠落・ツール説明からの削除で失敗すること）、新曲の対象の同一性（別の新しい文書・既存文書を再利用しない・同じ対象への固定・Skill の現在のファイル向けの解決の限定・3 ツールの説明のいずれを消しても失敗すること）、Skill の補助資料リンク（コードスパンへの戻し・`./` なし・誤ったリンク先で失敗）と代替禁止の文言、最小限の意図の方針（ガイド・指示・分析 / 適用ツールの説明の各文言）、`.vscodeignore` が `ai/**` を同梱すること
  - `tests/unit/strummingPatterns.test.ts`: 正規カタログ 58 件（ID・宣言順・契約の表とメタデータの一致・重複なし・分類例）、全パターンの構文と拍数、自己検査（誤ったメタデータの検出を含む）、8 分 / 16 分 / 3 連 / 複合拍子の往復、オールダウンは `authored` だけ、シンコペーションの判定、アルペジオ記法の解析と描画
  - `tests/unit/accompaniment.test.ts`: セクション番号、入力検証、`intent` の必須条件・重み・同点・`preferredPresetId`・難易度・選択理由、コード区間の提示（D3。ゴースト・レゲエ）、`grid`（最も粗い往復・加算音価・拍子ごとのスロット）、`dsl`（`physical` / `literal`・拍数・小節線をまたぐタイ）、ソースを保つ編集（1 行複数小節・リズム省略・CRLF・`%`・インライン音高・拍子とフィールの混在・弱起）、フレーズ末の変化・`arrangementGroup`・`adapt`、分析の結果
  - `tests/unit/accompanimentArrangement.test.ts`: セクション切替の文脈（`exact` / `measureOnly` / `none`、複数番の歌詞、タイ）、候補の順序と不採用理由、歌唱中・コード区間・タイミング不明での拒否、エンディング（`hold` / `finalHit` / `fillToHold` / `breakThenHit` / `rolledFinal`・フェルマータ）、優先順位、`@tempo` を挿入しないこと
  - `tests/unit/aiTools.test.ts`: ツール入力の実行時検証（範囲・`explicit` の `capo`・絶対パス）、変更ガード、変更系の対象指定（`uri` / 絶対 `path` のちょうど 1 つ）、日英の確認文言、モデル呼び出し・変換処理を持たないこと
  - `tests/unit/documentResolver.test.ts`: 移動したドキュメント解決の順序（明示 URI、アクティブ、表示中、最後のドキュメント、開いているドキュメント、なし）
  - `tests/unit/onboarding.test.ts`: テンプレート・サンプルのクイックピックと無題ドキュメントの作成、キャンセル、失敗時のエラー、テンプレートの構文検証とサンプルからの抜粋、`.vscodeignore` による 5 サンプルの同梱
  - `tests/unit/progressionSuggestions.test.ts`, `tests/unit/progressionSourceEdits.test.ts`, `tests/unit/progressionAudition.test.ts`: 固定メジャー / マイナーカタログ、調・メロディ・カポを使った順位付け、同値 `@key` 境界と曖昧な和声の拒否、ソース範囲保持、A/B の譜面表示と音声切替、明示操作までの無再生、反復時の全曲試聴制限
  - `tests/unit/inspectorController.test.ts`, `tests/unit/inspectorManifest.test.ts`: アクティブ文書の URI / version、空状態、明示表示、冪等性、generation による古い更新の拒否、manifest の単一 Secondary Sidebar View。Inspector の描画・アクセシビリティ・設定/変数/進行 UI は共有 Vue Surface の `tests/e2e/extension.test.ts` と `web/test/e2e/workspace.spec.ts` で検証
  - `tests/e2e/extension.test.ts`: 遅延したS1のPreview初期化完了後も、同じURI/versionの新しいS2の候補表示・セッションを保持し、古い要求の再描画・自動再生を抑止
- **テスト実行結果**: **1122 / 1122 件 PASS** (0 failures、2026-10-12)

### 2.2 E2Eテスト (Integration / E2E Tests)
- **フレームワーク**: `@vscode/test-electron`
- **テストファイル**: `tests/e2e/extension.test.ts`
- **検証項目**:
  - 拡張機能のアクティベーション確認
  - `guitardsl.showPreview`, `guitardsl.exportPdf`, `guitardsl.importGuitarPro`, `guitardsl.exportGuitarPro`, `guitardsl.editChordDiagram`, `guitardsl.editScoreSettings`, `guitardsl.editCapo`, `guitardsl.transcribeAudio`, `guitardsl.applyStrummingPattern`, `guitardsl.suggestChordProgression`, `guitardsl.openHelp`, `guitardsl.openInspector`, `guitardsl.newDocumentFromTemplate`, `guitardsl.openSample` コマンドの登録確認。YouTube/Geminiコマンドが未登録であることはIssue #164のE2Eで確認する
  - サイドバー: ビュー `guitardsl.sidebar` にフォーカスできること
  - Issue #133 Inspector: 単一の Secondary Sidebar Webview View、コマンドによる明示表示、再実行の冪等性、GuitarDSL 以外がアクティブな場合の空状態、編集も他の開いているファイルへのフォールバックも起きないこと
  - Issue #134 progression Inspector: CodeLens 起点の既定4小節・末尾追加、4/8/16小節と置換/追加の再計算、候補選択と Preview A/B、未確認候補/連続適用/`applyEdit=false` のソース不変、Apply 後の1回 Undo、古い Inspector message の拒否、選択時に再生しないこと
  - ヘルプ: GuitarDSL ドキュメントなしで `guitardsl.openHelp` が完了し、テキストドキュメントを変更しないこと
  - ドキュメントシンボル
  - 音楽対応 Code Actions (Issue #87): 無題 URI の選択から抽出し、定義挿入と参照置換を 1 回の元に戻すで復元
  - メロディ行の診断の発行と修正時のクリア
  - 調弦 (Issue #84): 不正 pitch の診断範囲が入力 token と一致し、修正時に消えること。Drop D + capo の Preview/PDF が同じ有効 DSL で描画され、調弦・key・melody を保持すること
  - `chord` 行の CodeLens、コマンドでエディタパネルが開くこと、エディタの保存（挿入・置換・重複・不正）
  - Issue #129: chord cell の補完が最大5件かつコード prefix だけを置換し、`F#` / `C#` と `F#` 後の空白位置を有効セルとして扱い、実コメントでは候補を出さないこと。候補プレビューでは元文書が不変で、A/B切替時は選択側の DSL から譜面と音声を再描画し、同じ文書へ戻ったとき assistant Preview を保つ。対象調変更直後の空セルでは対象調を使う。未変更同一文書のS1→S2で遅延したS1のdismiss/A-B/速度メッセージはS2の候補・側・速度・active stateを変えず、遅延したS1のPreview初期化完了後もS2のHTMLを上書きせず自動再生しない。確認キャンセル・古い候補・連続適用・`applyEdit=false` は原文を書き換えず、有効候補は一括適用後 Undo 1 回で原文に戻ること
  - カポ: `guitardsl.editCapo` / `guitardsl.editScoreSettings` の登録、エディタを開いても文書が変わらないこと、適用が最新テキストから再計算されること、1 回の元に戻すで戻ること、プレビューの一時変更（文書不変・ドリフトなし・編集への追従・変換不可での解除）、プレビュー入力と PDF 入力の完全一致、`guitardsl.exportPdf` が一時変更を反映すること、一時変更なしでは `doc.getText()` そのもの、切り替え・プレビューを閉じたときの解除
  - 移調（Issue #68）: 最新テキストからの再計算、移調 + カポ指定の 1 回の編集と 1 回の元に戻す、失敗時は不変、楽譜設定のカポ・初心者モード・移調の 3 セクション、適用後のプレビュー・PDF の再解決（初心者モード有効時を含む）、スコアイベントのアウトライン、高度な記譜のサンプルの PDF 出力
  - 初心者モード: ON で `forbid`・自動・カポ一時変更の解除、プレビュー入力と PDF 入力の一致、OFF でソース表示（カポ一時変更は戻さない）、ON/OFF の繰り返しでドリフトなし、固定カポ・バレーコード変更で自動へ、編集への追従と解なしでの解除（古い PDF なし）、切り替え・ドキュメントを閉じる・プレビューを閉じるでの解除、適用（最新テキスト・1 回の編集・1 回の元に戻す・失敗時は不変）、楽譜設定 `beginner` セクションのモデルと適用
  - 伴奏（Issue #101）: `vscode.lm.invokeTool` による伴奏の分析（構造・ファミリー別）、複数セクションの適用が 1 回の編集と 1 回の元に戻す・事後検証、失敗時は不変（1 計画の失敗で全体を拒否）、入力が示す文書だけを編集、`documentBusy`・キャンセル、手動クイックピック（拍子のカテゴリ・用途グループの区切り・58 件の一覧を出さない）、同名セクションの CodeLens が自分のセクションだけを対象にし、古い識別情報では何も変更しないこと
  - 新曲作成（Issue #104）: 伴奏のリズムを書かない構造の下書き（2 セクション、コード・メロディ・歌詞）が検証を通り、分析がセクションを返し、複数セクションの適用が 1 回の編集で伴奏を生成し、最後の検証がエラー 0 件で、1 回の元に戻すで下書きに戻ること（対象が確立済みの状態から始めるツールの動作確認で、Agent の対象選択は検証しない）。既存スコアをアクティブに開いたまま、別の新しい文書を `path` で検証・分析・適用・検証すると、新しい文書だけが編集され、既存スコアはバイト単位で変わらないこと
  - 実モデル smoke（ユーザー実施、2026-09-27）: PR #105 head `362cda23c27d66dbd26a09ae5f67ee5c6965f67a` の build で Skill resources が解決され、別の新規文書で伴奏適用まで完了。候補数で停止せず、サビ1/2に変化がありラスサビが最も強かったため R051/R052 PASS（[Issue evidence](https://github.com/puchinya/vscode-guitar-dsl/issues/104#issuecomment-5856512394)）。VS Code version/model は未記録。apply 入力 JSON は未記録で R041/R042/R046/R047 は未検証、R043 の引数も未記録、R048 は strict PASS としない。R030 は既存ファイルの hash 未取得、R039 はファイル読取ログなし、R040 は failure path 未実行。
  - AI 連携（Issue #80）: モデルなしでの起動と 7 ツールの登録、`vscode.lm.invokeTool` による検証（1 始まりの位置）と弾きやすさ（`inferCapoForDsl` と一致）、読み取り専用ツールと確認作成で文書が変わらないこと、カポ・初心者モード・移調のアダプタ（既存の適用結果と一致・1 回の編集・事後検証・失敗時は不変）、`documentBusy` とガードの解放（成功・失敗・例外）、キャンセル、最新ソースからの再計算、入力が示す文書だけを編集すること（確認後にアクティブなエディタが変わっても対象は変わらない。対象なし・両方指定は `invalidInput`。未知の無題 URI で文書を作らない）、確認メッセージが入力だけから作られること、読み取り専用ツールの `document.uri` を `vscode.lm.invokeTool` 経由で変更系ツールに渡して無題ドキュメントを編集できること
- **テスト実行結果**: **77 / 77 件 PASS**（2026-10-12、VS Code 1.141.0 darwin-arm64 のテストビルド。最小バージョン 1.109.0 と Windows/Linux では未実行）

### 2.2A Audio MIR (Rust/WASM)
- **Issue #54 v2 検証 (2026-10-11, macOS arm64)**:
  - T01–T07 focused tests: **12 / 12 PASS**。T06 の合成クリックは BPM 120.318563、score 0.992497784、最強の独立候補は 137.8125 BPM / score 0.6045682128、confidence 0.390861902。近接候補 119.655285 BPM は near-1× 等価として除外され、BPM 許容差と ±50 ms のクリック整列も PASS。
  - `cargo test --manifest-path wasm/Cargo.toml classic_tracker`: **1 / 1 PASS**。#52 の履歴 JSON は現在値から `tempo.tracker`、現在値と期待値から `tempo.confidence` のみを除外して厳密比較した。履歴 fixture は変更していない。
  - Rust/WASM gates: `cargo fmt --check`、全 Rust tests **78 / 78 PASS**、`cargo clippy --all-targets -- -D warnings`、`cd wasm && cargo check --target wasm32-unknown-unknown`（SIMD 設定適用）が PASS。
  - Audio MIR build と smoke: `npm run build:audio-mir` PASS、`npm run test:audio-mir-wasm` **7 / 7 PASS**。
  - Extension gates: `npm run compile`、Help / AI sync、`npm test` が PASS。Unit **1083 件**、E2E **65 件**。PATH に rustup を指定した `npm run vscode:prepublish` も PASS。
  - `npx @vscode/vsce ls`: **1590 項目**。生成 NodeJS WASM core と両 worker を含み、Rust source と Audio MIR fixture は含まない。
  - 合成 pulse set（seed 2、60 曲）評価: Classic Acc1 **66.7%**、Acc2 **93.3%**、median absolute error **0.11 BPM**、beat F **0.706**。同じ 60 曲を baseline `7069acccc212d61ce3e6a344ecfc21c2413a44a0` でも評価し、曲別 Classic / Neural BPM **60 / 60 一致**、aggregate metrics も同一で tempo selection regression なし。
  - `validate-docs --issue 54` と configured `verify_final` hook（4 command groups）、`git diff --check` が PASS。
  - GuitarSet は一般的なローカル保管先に見つからず **NOT RUN / unavailable**。Issue #54 の契約ポインターは 2026-10-12 に正規形へ修正し、`verify-implementation-contract` でコメント ID `6108533964` と SHA-256 を照合済み。self-review と delivery gate を継続。
- **Issue #54 基準コミット `7069acccc212d61ce3e6a344ecfc21c2413a44a0` の Rust 単体テスト (`cargo test --manifest-path wasm/Cargo.toml`)**: **72 / 72 件 PASS**。次を含む:
  - Beat This!（#56）: log-mel が torchaudio と一致（22,050 Hz。44.1/48 kHz は soxr 基準で通過帯域 ≤ 0.02）、ロジットが PyTorch と一致（≤ 1e-3、リサンプル経路 ≤ 0.02 で拍は同一）、upstream と同じチャンク化・集約・ピーク検出、段階的 API と `analyze_wav` の JSON 一致（複数チャンク含む）、ドラム無しストローク 90/150 BPM、`Classic` が #52 の出力と一致、拍が得られない場合の `Classic` への切り替え
  - 倍音の多い明るい音色で、D/Dmaj7・F#/F#maj7・A/Amaj7 について「#50 は誤認し、新設定は正しい」ことと、本物の 7th（A7 含む）を保持することをペアごとに確認
  - `BASELINE` が #50 のクロマ計算と厳密に一致すること。生成した合成音のみを使用し、次の項目を確認している。
  - WAV 形式の受理と拒否
  - STFT、HPSS、クロマ
  - 全コード品質の判別（D/Dmaj7、F#/F#sus4、C#m/C#7、C/Cm、Am/Am7）
  - 1 スロットのフリッカー抑制と、2 スロット以上の変化の保持
  - テンポ 120 / 186（半分テンポに落ちない）/ 72（倍テンポに上がらない）
  - ダウンビートと 8/12/16 グリッド
  - エンドツーエンド（`| Dmaj7 | C#m7 | F#sus4 F#m |`）と決定性
- **`cargo fmt --check` / `cargo clippy -D warnings` / `cargo check --target wasm32-unknown-unknown`**: いずれもエラー 0 件
- **WASM スモークテスト (`npm run test:audio-mir-wasm`)**: **7 / 7 件 PASS**。Node ターゲットの WASM を実際に読み込み、TypeScript 側の検証とアダプタでエラーが 0 件になること、段階的 API が `analyze_wav` と同じ JSON を返すこと、および各エラーコードを確認している。14.7 秒の音源の単一インスタンス解析は約 5〜8 秒（モデルの読み込み約 2.5 秒を含む、macOS arm64）。
- **5 分の音源の所要時間（`scripts/benchmark-audio-mir-job.mjs`、推論 2 Worker、Apple M1）**: 約 45 秒、ピーク RSS 約 1.5 GB（計測時は他の負荷あり）。
- **検証済みの環境**: macOS (arm64) のみ。Windows / Linux / リモート / Web は未検証。
- **コード精度の評価（#52）**: データはローカル専用でコミットしない。手順は testing.md §5。報告用データでの #50 ベースライン比は次のとおり。
  - GuitarSet 伴奏（演奏者 03〜05、90 曲）: ルート 48.2% → 51.0%、完全一致 30.4% → 41.3%
  - GM 合成マルチ楽器セット（36 曲、半数はベース・ドラム無し）: ルート 85.0% → 86.6%、完全一致 74.2% → 83.9%。楽器別ではルートの低下が最大 0.4 ポイント（エレピ）、完全一致は全楽器で改善
- **テンポ・拍の評価（#56、`examples/eval_beats`、#52 比）**:
  - pulse セット（学習外・ドラム無し・毎拍発音、60 曲）のギター: Acc1 90%、Acc2 100%、誤差中央値 0.18 BPM、ビート F 0.971。全 6 楽器: Acc1 66.7%（#52 と同じ）、Acc2 93.3 → 96.7%、ビート F 0.706 → 0.730
  - 既存の合成セット: バンドあり Acc1 97.2 → 100%。バンド無し Acc2 86.1 → 97.2%、ビート F 0.44 → 0.58
  - GuitarSet 伴奏（演奏者 03〜05、Beat This! の学習データに含まれるため参考値）: Acc1 23.3 → 85.6%、ビート F 0.46 → 0.92
  - コードの一致率（#52 比）: 合成セットのルート 85.2 → 88.1%、完全一致 82.6 → 85.2%。GuitarSet のルート 51.0 → 51.6%、完全一致 41.3 → 41.7%。バンド無しのコード変化 F1 は 79.8 → 71.4% に低下（#61）

### 2.2B Web Audio 再生 (Issue #90)
- **手動 GUI smoke**: macOS arm64 / VS Code 1.139.1 Extension Development Host で Play・Pause・Resume・Stop・シーク、Count-in 後の進行、Resume で Count-in が再実行されないこと、再生中の Metronome 切替、ソース編集後に停止して再構築後は先頭になることを確認。Windows / Linux は未検証。

### 2.2C Practice Mode (Issue #93)
- **自動検証**: `npm test` で unit 981 件、E2E 56 件 PASS。Help 同期、AI 資産同期を含む。`npm run compile` と `npm run vscode:prepublish` も PASS。
- **手動 GUI smoke**: macOS arm64 / VS Code 1.141.0 の日本語 Extension Development Host で、Practice OFF/ON、再生中の 75% 速度、小節ループ、譜面ハイライトと再生位置追従を確認。Pause後にSingle PageからWebへ切り替え、再生位置と停止状態を保ったままハイライトと再生位置表示が即時に移動することも確認。Preview 幅約 365 CSS px で操作列を横スクロールした画面証拠は Issue #93 時点の UI であり、Issue #136 の disclosure 配置を検証するものではない。Windows / Linux は未検証。
- **画面証拠**: [Practice OFF の再生](evidence/issue-93/practice-off-playing.png)、[速度 75% と小節ループ](evidence/issue-93/practice-loop-playing.png)、[狭幅でスクロールした操作列](evidence/issue-93/narrow-scroll.png)、[Pause後のSingle→Web切替](evidence/issue-93/pause-single-web.png)。

### 2.3 静的解析・型チェック
- **TypeScriptコンパイル (`npm run compile`)**: エラー 0 件 (strict mode 準拠)
- **Issue #87 最終検証 (2026-10-11, macOS arm64)**: `verify_final` PASS。`npm run compile`、`npm test`（unit 1080 件 + E2E 60 件、Help/AI 同期を含む）、`npm run vscode:prepublish`、`npx @vscode/vsce ls` はすべて終了コード 0。E2E は VS Code 1.141.0。Windows / Linux は未検証。
- **Issue #96 検証 (2026-10-08, macOS arm64)**: `npm ci`、`npm run compile`、`npm run test:unit` (999 件)、`env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS npm test` (999 unit + 56 E2E)、`npm run check:help`、`npm run check:ai`、`PATH="$HOME/.cargo/bin:$PATH" npm run vscode:prepublish`、`npx @vscode/vsce ls`、`git diff --check` は PASS。通常権限での Electron 起動は `SIGABRT` で Mocha 前に終了し、sandbox 外の再実行で E2E は PASS。Windows / Linux は未検証。

---

## 3. サンプルスコア整備状況 (Samples)

`samples/` ディレクトリ配下に動作確認用・デモ用の各種スコアを完備:
- `sample.guitardsl`: 1小節2コード、小節反復、拍数指定のコードチェンジ、改ページ
- `sample_8beat.guitardsl`: 8ビートストロークと小節反復
- `sample_16beat.guitardsl`: 16ビートストロークとアクセント・シンコペーション
- `sample_melody.guitardsl`: メロディ行・音符単位の歌詞（2番まで）・従来の小節歌詞との混在・3連・音価指定
- `sample_leadsheet.guitardsl`: 調号（D メジャー）・メロディの3連・リードシートモード・1段2小節
- `sample_notes.guitardsl`: 音符・リズム記号の一覧（全音符〜16分音符、付点、加算、3連、全種類の休符、タイ、臨時記号、加線、アクセント・ゴースト、`%`、コードの長さ `:` / `/`）
- `sample_voicings.guitardsl`: コード定義と `@ラベル` 参照（開始フレット、セーハ、指番号、2 桁フレット、プリセットからの既定の押さえ方）
- `sample_voicing_song.guitardsl`: 押さえ方を使い分けるサンプル曲（Aメロはローポジション、サビはハイポジション。メロディ・歌詞付き）
- `sample_variables.guitardsl`: `let` フラグメント（リズムの再利用、`mel:` での音符のみのフラグメント、リズムと音符の混在、入れ子の参照）と同時複数音
- `sample_advanced_notation.guitardsl`: スコアイベントと高度な記譜（弱起、テンポ変更・rit./accel./a tempo/tempo primo、転調、拍子の変更 6/8・7/8、swing/shuffle、リハーサルマーク、テキスト、強弱、8va、5連符、装飾音符、ハンマリング・プリング・スライド・チョーキング・ビブラート、スタッカート・テヌート・フェルマータ・ブレス、パームミュート・レットリング、アルペジアート、スラー）
- `sample_rhythm_tie_syncopation.guitardsl`: 4/4・120 BPM の小節またぎシンコペーション、ストローク方向、1回の攻撃音と2小節目の再アタック位置
- `sample_akaneiro_platform.guitardsl`: オリジナルJ-POP曲。分数コードのカスタムフォーム、再利用リズム、16分音符とシンコペーション、メロディ・歌詞を収録
- `sample_gozen0jino_page.guitardsl`: 128小節のオリジナル曲。F・Fm・Bm7のバレーコード、タイ付きストローク、シンコペーションを収録

---

## 4. 今後の拡張ロードマップ (Roadmap / Future Work)

- [ ] **プレビューからエディタへの逆引きジャンプ (Source Mapping)**: プレビュー上の小節をクリックした際に、エディタ側の該当行へカーソルを同期移動する機能。
- [ ] **変則チューニング・7 弦のコードダイアグラム**: `chord` 定義と自動判定は 6 弦の標準チューニングのみ対応。
- [ ] **Audio MIRでの高度な記譜の推定**: ローカルAudio MIRは転調・テンポ変化・拍子・奏法・強弱を推定しない（従来の範囲の DSL を出力する）。
- [ ] **Guitar Pro 8 TAB 意味論の拡張**: 声部2〜4、長い音価、複雑な連符、部分カポ、追加奏法を既存の共有モデル階層へ追加する。


### Issue #189 — Web Preview CSP / CORS / history (2026-11-29)

- **管理設定**: zone active、Always Use HTTPS on、SSL Full、app apex Previews 有効。公開 font CORS と frame-ancestors の既存2ルール (version 1) は API readback で契約と一致し、変更不要。
- **実装**: Web app meta CSP から `frame-ancestors` だけを除去。Preview iframe の `sandbox="allow-scripts"` を保持し、固定 `srcdoc` bootstrap と parent/source/channel 検証済みメッセージで文書を入れ替える。置換前に `pagehide` を dispatch して音声を破棄し、iframe の session-history navigation を増やさない。Preview のdesired/acknowledged identityを分離し、Ready timeoutは1回の再要求と1回のbootstrap復旧に制限。復旧後も応答がなければ失敗を明示し、最新desired状態を保持する。Web Previewの音声操作はidentity/revision付きLease ACK後に有効化し、既存 `ProgressionAudioLeaseCoordinator` を所有者として維持する。nonce/CSP、`sandbox="allow-scripts"`、その他の保護境界は維持する。詳細は [Web app design](../design/web-app.md) と PR diff。
- **dev live acceptance**: HTTPS root 200 + `Content-Security-Policy: frame-ancestors 'none'`; HTTP は same-host HTTPS へ 301。実 font 2件は `Origin: null` で 200 / `Access-Control-Allow-Origin: *` / credentials header なし。Playwright Chromium 158 (macOS arm64) で両 FontFace loaded、外部 framing refused、CORS failed 0。非フォント root/JS に ACAO なし。
- **prod live acceptance blocker**: HTTPS root は 200 / `text/html` だが response body が 0 bytes。追加の読み取りでは production `/favicon.ico` と `/manifest.webmanifest` も 404 / 0 bytes。`www.guitardsl.app` は 404 (`x-preview-user-error: true`)、`wwwdev.guitardsl.app` は 200。production Workerの配信version/asset manifest調査を [Issue #205](https://github.com/puchinya/vscode-guitar-dsl/issues/205) に分離し、release owner `puchinya` に割当済み。production font/browser acceptance は未達。Cloudflare 変更・Worker deploy は行っていない。状態と画像は [live evidence](evidence/issue-189/live-check.md)。
- **local verification (macOS arm64 / Node 26.7.0)**: `npm run compile`、`npm run build:web`、`npm run vscode:prepublish`、`npx @vscode/vsce ls`、Help/AI/legal checks、`validate-docs --issue 189` は PASS。新規Lease順序/Ready回復E2Eは Chromium/WebKit 4/4 PASS。`npm run test:web` は unit PASS、Playwright 324/326。残る2件は Issue #178 snackbar timing と、Preview編集後の一時statusをWebKit並列実行で取り逃すケースで、後者は単独1/1 PASS。`npm test` は Extension E2E 130 passing / 6 pending / 1 failure (Issue #162 crossfade coordinates) で終了し、同テストの単独診断は1/1 PASS。完全なローカルsuiteはこれらの時間依存失敗により未完了だが、新規/既存の Issue #189 browser regressions は両engineでPASS。全コマンドと結果は [live evidence](evidence/issue-189/live-check.md)。
- **history**: 実測で従来 `srcdoc` の各再描画が iframe history entry を増やし、1回の Back では前の `about:srcdoc` に戻って top-level URL が残った。固定 bootstrap による document replacement 後は Back が直前の外部 page、Forward が app に戻り、編集済み DSL を保持する。navigation type は `back_forward`、beforeunload dialog 0、`Session History Item Has Been Marked Skippable` warning 0。警告単独ではなく確認済みの履歴回帰を最小修正した。
- **Cloudflare 手順書**: [設定・運用手順](../agents/cloudflare.md) は PR #201 の既存 owner を更新。重複文書・ルール作成はしていない。本番紹介サイトの明示 custom domain は今回の API 一覧に存在せず、既存の production release 手順に従う。

## Issue #217: Interactive tutorials

- 共通カタログから演習付きレッスンと紅葉 A/B の全10ステップを表示する。旧コピー断片5種と完成譜を教材として保持する。
- Web / VS Code は共通の採点、進捗 reducer、文書 binding、Tutorial UI を使用する。演習は明示的に作成した現行文書のみを判定し、保存成功後に進捗を公開する。
- v1 の Web 進捗を v2 に移行し、VS Code は globalState に v2 を保存する。文書 binding、ヒント、解答開示、音声は再起動時に復元しない。
- 音声は各ホストで単一の lease を共有する。画面移動は停止確認を待ち、失敗時は画面を維持する。
- 画面証拠は [Issue #217 evidence](evidence/issue-217/README.md) に記録する。実機の音声出力、スクリーンリーダー、Windows / Linux の手動確認は未実施。

## Issue #228: GuitarPhys WASM acoustic guitar playback

- `puchinya/guitar-phys` v0.0.1 の `guitar-phys.wasm`（SHA-256 固定、0 host imports、`soraoto.plugin.v1` ABI 1.0）を `media/ui/guitar-phys.wasm` に同梱し、Web ビルド（`web/dist/guitar-phys.wasm` + PWA precache）および VSIX の双方へ配信する。
- Preview / Practice、Inspector コード進行試聴、学習センター再生のすべてで、コード伴奏（`Steel Dreadnought`）とメロディ（`Steel Fingerstyle`）の 2 系統物理モデリングギター音源を共有する。メトロノームとカウントインのクリック音は分離維持する。
- Web Preview の opaque-origin iframe は `connect-src 'none'` / `worker-src 'none'` を保ち、親ウィンドウから `postMessage` で WASM バイト列を受け取る。Web 版での実機ブラウザ音声出力はユーザー確認済み。

## Issue #230: PWA 更新時の Preview 音声停止

- 文書の描画・lease ACK に依存していた更新停止確認を、固定 Preview surface の更新専用 ACK に分離した。空の surface、非表示、描画の無効化中にも停止を要求する。
- 更新中は共有 controller が再生意図を取り消して音声を停止・閉鎖する。epoch・更新世代・lock ID が一致した成功 ACK と保存条件を確認した場合のみ更新を許可する。失敗時は gate を解除し、通常 lease の再確認を要求する。
- 基準版 `f106cd30` の本番ビルドを別ディレクトリで起動し、Source 表示を保存して再起動後に別の楽譜を作成すると、更新が `Preview playback could not be stopped. Stop it before updating.` で拒否されることを Chromium で再現した。旧処理は文書 identity と attempt を必要とする lease ACK を更新停止の根拠にしていた。
- 検証は `npm ci`、compile、unit 1,225 件、Web build/typecheck/unit、Help/AI/Learning/文書検査、VSIX prepublish/list が成功。Production PWA 12 件、Chromium/WebKit 468 件成功、6 件スキップ。Safari 26.6.2 スモークは再実行で成功した。
- `npm test` の VS Code 全 E2E は 150 件成功、7 件 pending、Issue #217 の Chord Editor Webview 評価で 1 件失敗。該当テストの単独診断は成功した。全体テスト成功は未確認。
- 実機のインストール済み Chrome / Safari / iOS PWA とスピーカー出力は未確認。旧配布版からの最初の更新には旧版の更新処理が使われるため、旧版の問題は新版から遡及修正できない。
- PR #231 のレビュー A1–A4 に対応。更新中の描画監視を停止し、取消時に最新の保留描画を新しい試行で再送する。既存の描画失敗は保持する。更新準備の所有権を試行ごとに管理し、BFCache と破棄時に無効化する。新 surface 候補の通知時点で旧停止証明を失効させ、現 surface の challenge と停止 ACK を要求する。
- 本番 PWA E2E 15 件成功。Source 表示を保存して再起動後に楽譜を作成する経路、停止 ACK を期限まで破棄した後の無編集復旧と再試行、BFCache 中断と旧 ACK、復元後の下書き・controller・自動再生の有無を検証した。Chromium / WebKit の競合 E2E 8 件成功。各不一致 ACK の runtime 到達、新 surface の停止 ACK、遅延処理と破棄、復帰処理中の再 pagehide を検証した。

## Issue #232: 引用符付き小節歌詞

- 通常小節と TAB 小節に共通の引用符構文を実装した。旧 `l:` と `~"..."` は位置付きエラーとする。共通スキャナーが UTF-16 範囲と復号値を所有する。
- TAB 歌詞を声部小節に保持し、音節との競合時は警告して音節を優先する。反復は歌詞を複製しない。Preview と PDF は同じ SVG を使う。
- Interchange の TAB 歌詞を往復可能にし、GP 出力とコードストラム変換では表現不能な歌詞を拒否する。配布例と教材を移行し、Help、AI、学習カタログを同期した。#218 の ID と #224 の参照 ID を維持した。
- macOS arm64、VS Code 1.151.1、Playwright Chromium/WebKit で検証。単体 1,232 件、Web 単体 134 件、Web 型検査、Help/AI/Learning、文法 JSON、prepublish、VSIX 一覧、Safari 26.6.2 スモークが成功した。
- `npm test` は VS Code E2E 149 件成功、7 件 pending、既存 #212 の2件と #217 の1件が失敗した。失敗3件の個別診断は成功した。全体実行を成功とは扱わない。
- Web E2E の独立実行は473件成功、6件スキップ、WebKit の Drive 接続1件がタイムアウトした。該当テストの個別診断は成功した。
- VS Code と Chromium の4例の描画証拠を [issue-232](evidence/issue-232/vscode-mixed.png) に保存した。VS Code の900px撮影はホスト画面の切れで失敗し、通常幅で取得した画像を採用した。Windows/Linux と実機音声出力は未実施。

- 紹介ページの CI で英日 HTML 内の旧歌詞構文が検出されたため、表示例を移行済み fixture と同期した。開発・本番の marketing build/check は Chromium/WebKit を含め PASS。混在譜面の生成 PDF を画像化し、歌詞の中央配置と間隔を目視確認した。
- 必須ゲート対応で VS Code E2E を独立した3プロファイルに分け、Inspector と Preview の操作完了待ちを追加した。WebKit の Drive 操作も初期 Preview の準備完了後に実行する。先行する失敗は上記の記録に残す。
- 最終 `npm test` は PASS。VS Code E2E 152件成功、7件 pending、Web E2E 474件成功、6件スキップ。単体 1,232件と Web 単体 134件も成功。 `npm run compile`、`npm run vscode:prepublish`、`npx @vscode/vsce ls`、`validate-docs --issue 232` は PASS。

### PR #233 独立レビュー対応

- 引用符外の小節線とコメントを共通スキャナーで判定し、終止線と反復フラグを修正した。進行アシスタントと補完は物理セルを論理小節に対応づける。
- TAB の表示歌詞サイズに応じて上下の余白を確保し、引用符歌詞で音節の連結を止める。TextMate と Web の引用符範囲を回帰確認した。
- `npm test` は PASS。単体 1,237件、VS Code E2E 153件成功 / 7 pending、Web E2E 474件成功 / 6スキップ。実 VS Code 進行アシスタント、TextMate tokenizer、Web tokenizer の対象回帰も成功。
- compile、vscode:prepublish、VSIX 一覧、validate-docs は PASS。描画画像は [Issue #232 evidence](evidence/issue-232/README.md) に記録。

### PR #233 再レビュー対応

- 論理小節ごとの物理セル範囲を保持し、歌詞のみのセルと後続セルを正しく選択する。TextMate の反復境界と末尾の単独バックスラッシュの範囲を修正した。
- 音節のみの TAB は従来の行高と下端余白を使用する。表示される小節歌詞の余白は維持する。物理セル、実 VS Code 選択、複数節のサイズ 8/48、実 TextMate tokenizer の回帰を追加した。
- 単体 1,239件、Web E2E 474件成功 / 6スキップ、prepublish、VSIX 一覧、validate-docs は PASS。Web 単体 134件も成功した。
- `npm test` の全体実行は VS Code のフォーカス、Inspector 操作、Undo の既存テストで失敗した。最終実行は VS Code 152件成功 / 7 pending / 2失敗で、失敗ケースの個別診断は成功。Web は別実行で検証した。全体ゲートは PASS としない。

## Issue #234: guitar-phys 0.1.3

- `guitar-phys.wasm` を公式 0.1.3 に更新。600291 bytes、SHA-256 `ddba5b9f3c8d611235089a9544aaad2ac9ed39ec5b29c0ca727091594a8130f0` を固定する。ABI 1.0 とホスト import 0 を実 WASM で確認する。
- Preview / Practice / Inspector / 学習試聴は既存の 2 系統レンダラーと停止・排他制御を維持する。Help の仕様 digest と生成済み学習資産を同期した。
- 0.1.3 の物理音の立ち上がりを振幅閾値で測るテストでは、2 番目の attack の許容差を 3 ms とした。1024 サンプルのチャンクずれは引き続き検出する。
- `npm run compile`、単体テスト 1239 件、Help/AI/Legal/Learning 検査、Web ビルド、VSIX prepublish/list、文書検証は成功。VSIX と Web の WASM SHA-256 は一致した。VS Code E2E は 154 件成功・7 件 pending、Web unit は 135 件成功。
- `npm test` は Web E2E で 473 件成功・6 件スキップ・Chromium の Preview 編集ステータス確認 1 件失敗。該当ケースの単独診断は成功した。全体ゲートの成功は未確認。学習生成テストは実測約 5 秒のため、そのテストだけタイムアウトを 15 秒に設定した。物理スピーカー出力は未確認。
