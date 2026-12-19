<!-- agent-doc-type: design -->
<!-- agent-doc-schema: 2 -->

# VS Code エディター体験設計 (VS Code Editor Experience)

- Status: Draft
- Owning Issue: [Issue #118](https://github.com/puchinya/vscode-guitar-dsl/issues/118)
- Related Issue: [Issue #133](https://github.com/puchinya/vscode-guitar-dsl/issues/133)
- Related Issue: [Issue #134](https://github.com/puchinya/vscode-guitar-dsl/issues/134)
- Related Issue: [Issue #87](https://github.com/puchinya/vscode-guitar-dsl/issues/87)
- Related Issue: [Issue #135](https://github.com/puchinya/vscode-guitar-dsl/issues/135)
- Related Issue: [Issue #136](https://github.com/puchinya/vscode-guitar-dsl/issues/136)
- Related Issue: [Issue #137](https://github.com/puchinya/vscode-guitar-dsl/issues/137)
- Related Issue: [Issue #145](https://github.com/puchinya/vscode-guitar-dsl/issues/145)
- Related Issue: [Issue #158](https://github.com/puchinya/vscode-guitar-dsl/issues/158)
- Related Issue: [Issue #164](https://github.com/puchinya/vscode-guitar-dsl/issues/164)
- Related Issue: [Issue #203](https://github.com/puchinya/vscode-guitar-dsl/issues/203)
- Related Issue: [Issue #208](https://github.com/puchinya/vscode-guitar-dsl/issues/208)
- Related Issue: [Issue #215](https://github.com/puchinya/vscode-guitar-dsl/issues/215)
- Related specification: [Extension specification](../specs/extension.md), [GuitarDSL syntax specification](../specs/guitardsl-syntax.md)
- System context: [Architecture](architecture.md)

## Context and goals

VS Code 上で GuitarDSL を識別・編集・診断・プレビューするホスト統合を記録する。言語ルールやユーザー向けのコマンド契約は各仕様が所有し、本書は extension manifest / providers / UI / Help の内部境界を説明する。

## Requirements traceability

| 仕様上の要件 | 対象 |
|---|---|
| 言語ID、拡張子、language configuration、TextMate grammar | 拡張機能仕様 §2 |
| コマンドと設定 | 拡張機能仕様 §3 |
| Issue #137 のナビゲーション導線、Sidebar、Outline、診断 | Issue #137、拡張機能仕様 §4C、§5、§5A |
| 共通 Inspector の登録、表示、文書・進行・設定コンテキスト | Issue #133–#135、拡張機能仕様 §3.9、§3.25、§4B、§4D |
| Preview の一時楽譜設定と Inspector への導線 | Issue #145、拡張機能仕様 §4.2、§4.4、§4.5、§4D |
| ロケール、Help と仕様同期 | 拡張機能仕様 §6–§7 |
| 共通学習カタログ、安定 ID、仕様 digest の同期 | Issue #215、[GuitarDSL syntax specification](../specs/guitardsl-syntax.md) |
| Code Actions、editor Hint、Quick Fix の登録と文書編集境界 | Issue #87、拡張機能仕様 §5A–§5B、§6.3 |
| コード進行補完と assistant コマンド | Issue #129、拡張機能仕様 §3.17、§4.8 |
| public language rules and examples | 言語構文仕様 §1–§18 |

## Architecture

- `package.json` が VS Code の言語・コマンド・設定・表示の貢献を宣言し、`language-configuration.json` と `syntaxes/guitardsl.tmLanguage.json` が編集補助と TextMate grammar を提供する。
- `src/extension.ts` はコマンド登録、文書イベント購読、Document resolver、Preview Panel 等を束ねる。Compiler 診断は `DiagnosticCollection` に反映される。Outline は `src/symbols.ts` の `DocumentSymbolProvider` が提供する。
- サイドバーと初回利用導線は `src/sidebar.ts` / `src/onboarding.ts`、Help のローカル表示は `src/help.ts` と生成済み `media/help/` が担う。Help は仕様・package metadata 由来の生成物であり、仕様の正本ではない。
- 共通学習コンテンツは `docs/help/`、`docs/tutorials/`、curated `samples/` の著者資産から生成する `@guitardsl/learning` が読み取り専用で提供する。VS Code は Web と同じビルド済み catalog を bundle し、ロケール解決・検索・Help topic ID の参照だけを行う。文書、進捗、保存、表示 UI はこの package に移さない。
- 共通 Inspector は `src/inspector/inspectorController.ts` が URI/version 付きの現在コンテキストと明示表示を管理し、`src/inspector/inspectorView.ts` が単一の `WebviewViewProvider` を登録する。View の静的 shell はローカルに同梱した Vue client を nonce 付き CSP で起動し、`packages/ui/` の共通 Inspector SFC を一度 mount する。空状態・文書・variables・settings・progression は discriminated snapshot として送る。progression / settings の状態と編集権限は各ホスト controller が所有し、Inspector controller は最新 snapshot を投影する。
- ローカライズは `src/i18n.ts` と VS Code の `package.nls*.json` / Webview locale message を通じて拡張機能ホストと UI に提供する。

### Preview score settings (Issue #145)

`src/render/previewHtml.ts` renders a fixed 44 px score-settings row immediately below the 48 px playback row. Capo, colored Playability, and Beginner remain directly operable at 421 / 600 / 840 / 1100 CSS px; from 840 px the row also shows barre policy, automatic/fixed capo, and Inspector detail links. Narrower widths expose those supplemental actions through accessible overflow. Practice contributes a separate 42 px row only while enabled. The visible text “Temporary Score Settings” is never rendered. Host-computed capo and Beginner models remain the sole source of state, and Playability color is paired with the numeric score and localized level. Typed actions include the rendered URI/version/generation. `src/extension.ts` checks identity, value shape, and candidate support before using the existing Preview controllers; an unsupported or malformed action returns before invalidating an Inspector draft, mutating a Preview override, or discarding pending focus restoration. Accepted Preview changes invalidate any competing Inspector settings draft. The Inspector remains the detailed settings and source-Apply surface. JA/EN labels belong to `src/i18n.ts`; user-facing help remains derived from the extension specification and is synchronized through `docs/help/help-manifest.json`.

### Navigation と初回利用

`GuitarDslSidebarProvider` は TreeDataProvider で、項目を section / command / hint として返す。command 項目は既存の command ID と引数に委譲する。Current File はアクティブな GuitarDSL TextEditor だけを指し、他の開いた文書へ暗黙に切り替えない。Editor / document open / close イベントで更新し、polling は行わない。

テンプレートは小さな `STARTER_TEMPLATES` から、新しいサンプルは extension 配下の `samples/` から読み、成功してから無題 GuitarDSL TextDocument を開く。失敗時は文書を作らず、各コマンドが捕捉してローカライズ済みメッセージを一度表示する。VSIX へ同梱するサンプルは curated list と `.vscodeignore` の allowlist が一致する。

### Common Inspector

`guitardslInspector` Secondary Sidebar container は `guitardsl.inspector` Webview View を 1 つだけ持つ。明示的な `guitardsl.openInspector` は現在アクティブな GuitarDSL TextEditor だけを使い、該当文書がなければ空状態を表示する。通常の編集・選択移動・文書切替・extension activation は View を表示しない。ホスト Controller は `{kind:'empty'} | {kind:'document'; uri; version} | {kind:'variables'; uri; version; sessionGeneration; revision; ...} | {kind:'progression'; uri; version; sessionGeneration; ...} | {kind:'settings'; uri; version; sessionGeneration; revision; activeSection; model}` の現在 snapshot を一つ所有し、切替・close 時に古い URI/version/session を無効化する。進行 CodeLens と楽譜設定コマンドはそれぞれの明示操作で Inspector を表示する。設定コマンドは §3.9 の解決済み URI を View reveal 前に渡す。非表示中は DOM 更新メッセージを送らず最新 snapshot を保持する。各 live Webview mount は surface epoch を払い出し、host challenge 付き Ready と attempt ID 付き snapshot/applied acknowledgement を照合する。View が新しい content lifetime で解決された場合だけ新しい Vue root を mount し、同じ lifetime の reveal/context update では HTML を再代入しない。Unrelated update は focus、input、scroll、selection と有効な draft を保ち、document/version/session 変更は従来の失効規則を適用する。`retainContextWhenHidden` は有効化せず、非表示・破棄からの再生成は新しい epoch と最新 snapshot で処理する。ユーザーが移動した View をコードから移動し直さない。

Inspector はソースや Undo を所有しない。進行候補と設定の一時選択および Apply 操作を表示するが、適用時の再検証と単一 WorkspaceEdit は Extension Host が行う。通常再生と Practice は Preview Panel が所有し、コード進行の明示試聴は Inspector 内の一時 AudioContext / scheduler が行う。Extension Host は Preview の停止確認と排他 lease を調停し、同時再生を防ぐ。設定表示は host-owned models と操作 ID を使い、Webview が DSL や変換計画を生成しない。ローカルに build 済みの Vue bundle を nonce 付き strict CSP で読み込み、CDN・runtime compiler・`eval` は使わない。Webview は VS Code theme token、1 列 responsive layout、ARIA 状態表示を使い、外部 resource を読み込まない。

### Help とローカライズ

Help の編集元は `docs/help/{ja,en}/`、拡張機能に同梱する生成物は `media/help/` である。`openGuitarDslHelp()` はロケールを解決し、同梱 Markdown を存在確認したうえで VS Code 組み込みの `markdown.showPreviewToSide` を開く。Help 専用 Webview / CSP / script bridge は持たず、ネットワーク URL へ fallback しない。生成 manifest は各 Help page が参照する仕様 section とレビュー済み digest を結び付ける。

Issue #215 は既存 Help Markdown と配布結果を維持し、`help-manifest.json` に日英共通の安定 topic ID と検索語を追加する。`docs/tutorials/` のローカライズ本文、catalog JSON、完全な GuitarDSL example source は別々の著者資産として管理し、generator は検証後に同じ catalog package を VS Code と Web に出力する。spec section digest は Help manifest と共有し、仕様変更時は参照する topic・lesson・example のレビューを要求する。VS Code は既存 Help renderer を維持し、この Issue では Tutorial UI や進捗機能を所有しない。

ロケールは extension host と Webview の message bundle で共有する。パッケージ contribution、host message、Preview toolbar、Chord editor、Score settings、採譜 UI、Help、Sidebar / onboarding の翻訳面は仕様 §6 が所有する。

## Data flow and ownership

1. VS Code は manifest と grammar / language configuration を読み込み、GuitarDSL 文書の編集体験を提供する。
2. 文書変更は Extension Core に届き、必要な機能が Compiler / symbol provider を呼ぶ。診断と Outline は VS Code の各 provider surface に返る。
3. コマンドは対象 TextDocument を解決し、プレビュー・設定エディター・採譜・Help 等の担当機能へ委譲する。
4. Help ページ本文は `docs/help/` が所有し、`media/help/` は生成する。仕様との対応・レビュー済み digest は `docs/help/help-manifest.json` が記録する。
5. Inspector の active-document snapshot と表示制御は Inspector Controller が所有し、Webview View はその snapshot を表示するだけである。document switch/close は stale context を消去し、view reveal は明示コマンドだけが行う。
6. 学習本文・catalog JSON・DSL source は著者資産に置き、生成された `packages/learning/src/generated/catalog.ts` を Web と共通の immutable catalog として bundle する。extension host は同 package を読み取るが、教材本文や学習進捗を保存しない。

## Failure handling

無効な入力は Diagnostics の仕様に従う。コマンドに対象文書がない場合や機能固有操作が失敗する場合の通知は、そのコマンド仕様と担当機能に委譲する。Help の生成・同期不整合は製品 UI の代替動作にせず、開発時 gate で検出する。

Help ファイルの欠落・preview 起動例外は `openGuitarDslHelp()` 境界で捕捉し、ローカライズ済みエラーを一度表示する。サンプル読込失敗では新規文書を開かない。sidebar view の読み込みは editor panel の機能 module を eager import しない。

Catalog の stale spec digest、欠落した日英 topic ID、無効な参照、壊れた link、または core parser/render の期待に合わない example は生成・check gate を失敗させる。旧 Help Markdown の生成結果は従来の内容を保ち、同期失敗を空の教材や runtime network fallback に置き換えない。

Inspector View の再解決・再表示時は controller の現在 snapshot を使い、既に閉じた文書の URI/version を復活させない。非表示中の切替・編集は最新 snapshot と generation に反映し、可視化後に HTML 初期状態と `ready` handshake で同期する。provider disposal で Webview への参照とイベント subscription を解放する。

## Alternatives considered

現行設計は VS Code manifest contribution と provider API を使うが、別エディター統合方式やサイドバー / onboarding の比較記録は見つからない。本書は選定理由を推測しない。Help / localization の成果物を正本にする構成も採用しない。

Issue #215 は教材本文を Vue/i18n source に埋め込まず、構文 parser を複製せず、実行時取得にも依存しない。決定的生成済み package を共有して、オフライン時も同じデータを利用する。

## Verification strategy

言語 contributions とコマンド宣言は extension manifest 検査、Outline / diagnostics / sidebar / onboarding / Help / localization はそれぞれの既存ユニット検証を参照する。Help は `npm run check:help`、学習資産は `npm run check:learning` と core API を使う教材 unit tests、Schema 2 文書は `python -m agent_workflow validate-docs` で検証する。VSIX inventory で生成 catalog の bundle を確認し、Help Markdown の互換性も同期 gate で確認する。

## Issue #215 implementation design

`packages/learning` is a pure workspace package generated from authored Markdown, catalog JSON, Help section metadata, and complete GuitarDSL files. It exposes a frozen catalog snapshot, locale resolution, and deterministic search. Parsing, diagnostics, rendering, score sheets, and playback validation remain owned by `packages/core`; the learning package calls no host API and owns no document, UI, progress, storage, or audio state.

The extension bundles the same generated catalog consumed by the Web workspace. Its version follows the repository package graph, all assets are local for offline use, and the VSIX excludes authored `docs/` files while retaining existing generated Markdown Help and AI assets. Web service-worker precache policy and size limit remain unchanged.

## Issue #87 implementation design

`src/extension.ts` は Code Action provider を GuitarDSL selector に登録し、内部 apply command と診断 Hint を extension host に接続する。純粋な planner は [score editing design](score-editing.md) に従い、VS Code provider は document、selection、cancellation token、URI/version の境界を所有する。新しい public package command は追加しない。

Code Action provider は `CodeActionContext.only` を尊重し、キャンセル済み要求には結果を返さない。未使用コード定義 Hint の Quick Fix と、反復 fragment 候補 Hint は parser error のある文書では抑止する。診断を既存の `guitardsl` collection に統合し、文書変更時に再計算、close 時に消去する。既存診断の severity や code は変えない。

選択系 action は元の URI、version、range、対象 token 境界を内部 command に渡す。実行時に最新文書を取得して再計画・再検証し、URI 単位で同時実行を抑止する。全編集を一つの `WorkspaceEdit` に集め、一度の `workspace.applyEdit` で適用するため Undo は操作全体を戻す。キャンセル、stale range、re-parse 不一致、衝突、applyEdit rejection の場合に編集を残さない。

新しい Code Action / Quick Pick / Hint 文言は `src/i18n.ts` の英語・日本語辞書で解決する。Quick Fix をユーザーが実行できるよう Code Action title と diagnostic message を両ロケールで用意し、文書変更・close で Hint state を同期する。

E2E は extension host 上で一回の Undo による完全復元、untitled document URI、複数範囲編集と stale document rejection を確認する。VSIX listing は新しいローカライズ資産と既存 manifest allowlist の同梱を確認する。

## Issue #129 implementation design

`src/progressionCompletionProvider.ts` is a thin VS Code `CompletionItemProvider` over the pure suggestion core. It resolves only parser-owned chord-cell prefixes in `.guitardsl` / `.gdsl`, honors cancellation, and returns a replacement range that covers only that prefix. It never edits or auditions a document.

`src/progressionAssistant.ts` registers a `CodeLensProvider` for parser-owned chord measures and `guitardsl.suggestChordProgression` against the exact document URI/version and target measure. Issue #134 moves the 4/8/16-bar operation controls and candidate list into the common Inspector. The first model uses four bars and chooses safe replacement when possible, otherwise safe append. Single-chord IntelliSense remains unchanged.

The controller owns one ephemeral session and exposes commands that open the Inspector, Play, Stop, switch A/B, Apply and Close. Inspector actions carry the host-issued session generation, bound URI/version, and selected candidate ID; stale messages are ignored. Candidate rows are ordinary buttons in a semantic list, so Tab, Enter and Space use native Webview keyboard behavior. The host recomputes candidates after operation changes and accepts no DSL from the Webview. `TextEditorDecorationType` annotates parser-owned source spans with proposed chords; append uses an insertion marker. Decorations never edit text. A/B and candidate changes update only the editor annotation and session side; if the same document's Preview is already showing this session, its displayed side is synchronized without opening Preview or taking focus. Play uses the Inspector's transient AudioContext and scheduler after the Extension Host receives Preview's stop acknowledgement and grants the exclusive lease. The Inspector keeps single-chord, bars, melody and full-song audition mode in the host session; 8/16-bar proposals display the v1 repeat limitation. Preview remains the ordinary playback and Practice owner. Apply reacquires the document by URI/version and replans; source changes and document switches invalidate the session and clear decorations.

## Issue #135 implementation design

The existing Inspector controller remains the single View and ready/replay owner. Its settings context carries the target URI, document version, session generation, revision, active section, and one host-built section model. The settings controller owns the three model instances and validates every message against that current identity. Settings and progression cannot coexist in the same View; switching contexts invalidates the previous session before publishing a new snapshot.

The existing editScoreSettings and editCapo command IDs resolve their target before revealing the Inspector and start at the Capo section. They do not create a WebviewPanel. The chord diagram command remains bound to ChordEditorPanel; any optional detailed-edit action delegates to that existing command with the same target URI.

Settings controls are single-column native buttons and inputs that preserve selection and focus after host refresh. The Webview sends section IDs and bounded values only. Apply requires host confirmation and freshness checks; Cancel, navigation, and candidate comparison never edit source. Settings UI uses the established i18n dictionaries, VS Code theme tokens, ARIA labels/status, and existing relocated View position.

The transition to progression must request lease stop and wait for its acknowledgement while Preview remains locked. The transition back to settings first discards and restores its draft, then closes the progression session and its decorations. Stale messages, text version changes, close, disposal, or a newer explicit command cannot restore a prior session.

## Issue #136 implementation design

The singleton Preview retains a 48 px playback row for ordinary transport, Practice toggle, two settings disclosures, and Help. View, paper, orientation, and PDF are grouped in View & Export; Count-in and Metronome are grouped in Playback settings. These remain native buttons and form controls with localized names and ARIA state. The disclosures are nonmodal hidden groups, permit one open panel at a time, close on Escape/outside pointer/focus, and preserve focus unless Escape returns it to the trigger. Closed controls are absent from the keyboard and accessibility order.

Issue #145 adds a 44 px Score Settings row immediately below playback. Capo, colored Playability, and Beginner remain directly operable at 421 / 600 / 840 / 1100 CSS px; supplemental barre/capo-selection actions and Inspector detail links are visible from 840 px and use accessible overflow below that width. The row has no visible “Temporary Score Settings” text. Practice adds a 42 px row at `top: 92px` only while enabled. Its established speed, loop, A/B, Follow, and status behavior remains Preview-owned. An unavailable transport remains visible and disabled with a localized reason in a wrapping status line before the score. Narrow widths reduce labels and spacing or scroll supplemental actions without moving transport into overflow.

Paper and orientation retain the existing host `layoutChanged` and render path. The Webview includes its current URI, document version, and Preview render generation in layout requests. The host allowlists the target focus ID and binds it to that identity; a pending restore is consumed only by an accepted valid settings update and corresponding HTML render. Invalid or stale messages leave it intact; source updates, document switches, newer user actions, and panel disposal make it stale. The rebuilt page focuses the changed control once. Mode changes, disclosure state, and PDF save do not rebuild HTML or touch the playback source time. Inspector retains detailed Capo/Beginner comparisons and the only source Apply surface; Preview/PDF continue to use the same host-resolved effective DSL.

Issue #136 verification checks rendered DOM/CSS, keyboard and pointer disclosure behavior, 600 px layouts, layout rebuild focus, unchanged playback/Practice behavior, Inspector effective DSL and PDF equivalence, lease ownership, CSP/SVG isolation, and real Extension Development Host screenshots. Screen-reader testing is reported separately from automated accessibility-tree checks.

### Preview playback compatibility (Issue #208)

Registered Preview playback commands continue to target the live singleton Preview and carry their action through `previewCapo.ts` to the shared `Preview.vue` handler. Toggle Play/Pause and Stop work in Normal and Practice; A/B, Clear, and speed actions require Practice and report localized status when rejected. A missing Preview warns without opening or revealing a panel. The existing command-to-action E2E remains the host transport check; controller timing and visual overlay checks exercise the shared production UI.

The shared surface port restores only the legacy display and Guide preferences through `vscode.getState()/setState()`. It accepts the earlier flat stored object and the new `previewPreferences` field during migration; Practice mode, transport, seek, loop points, and AudioContext are transient. The extension remains the persistence owner, while Preview remains the playback/audio owner.

## Sidebar navigation and local WAV transcription (Issues #137, #164)

The Sidebar remains one TreeDataProvider with an active-target row and five ordered groups: Create, Open / Import, Edit Assist, Export, and Help. It owns labels, stable IDs, icons, and expansion defaults; it does not edit documents or cache a target URI.

Sidebar navigation opens GuitarDSL files through the ordinary TextEditor, routes Preview / PDF / Guitar Pro through the active-document resolver, and starts local WAV transcription directly through the existing transcription command. The WAV row does not open a source Quick Pick or register a second navigation command. Canceling its file picker starts no Worker and creates no document. Successful analysis continues through the existing Audio MIR controller and shared Music IR validation / serializer before creating a new unsaved GuitarDSL document.

The extension activation path keeps the Audio MIR controller lazy-loaded and disposes its Worker through the existing command owner. It makes one best-effort deletion of the legacy SecretStorage entry guitardsl.geminiApiKey without reading the value. A rejected delete is swallowed and cannot block activation, WAV transcription, or Preview. User settings are not edited, and there is no new credential input or storage path.

Localized Sidebar labels, file-picker errors, and active-document warnings remain in the Japanese and English dictionaries. Help describes the remaining local WAV flow and is regenerated from the current specification and package manifest. Preview / export wrappers still resolve the active editor at invocation; a stale TreeItem cannot redirect an action, and no-active-document commands do not fall back to another open document.

#### Narrow Inspector tabs (Issue #158 review)

The existing top-level tablist switches to a four-column equal-width grid at 360 CSS px and below. Only the visual labels shorten; button IDs, Host controller, selected state, roving tabindex, and full `aria-label` / `title` remain. Above 360 CSS px, the full labels return. At 293 CSS px, all four buttons and their focus ring fit without horizontal scrolling.

### Verification strategy

Unit coverage exercises the five groups, their localized labels and stable IDs, a commandless target row, active-file identity, empty-state document-independent actions, and wrapper behavior for cancellation, unsupported files, active-document changes, and dispatch. Existing sidebar and command contribution tests protect the public command surface. Transcription coverage checks disclosure visibility and tab order, key field clearing and non-disclosure, unchanged option values/message shape, Start eligibility, duplicate-start suppression, and retry after errors. Fixture-backed Webview E2E also drops the success notification to verify result recovery from a newer state snapshot, then drives the actual Copy button through Host clipboard handling for success and failure. SVG XML validity, rendered dimensions, help synchronization, VSIX contents, and the configured final verification hooks are checked before delivery.

### Verification strategy

Issue #135 E2E coverage verifies both legacy commands, Preview editCapo routing, URI selection before reveal, one View across repeated operations, settings/progression replacement, ready/replay after relocation, keyboard focus retention, and absence of a duplicate settings WebviewPanel. Visual evidence is captured from the actual Extension Development Host; automated accessibility-tree results and manual VoiceOver evidence are reported separately.

## Issue #158 implementation design

Preview editing extends the existing singleton Panel. The extension captures the active panel URI, current TextDocument version, and render generation when it renders; Preview messages carry that identity and an operation intent, never offsets or replacement source. The Host verifies the captured document is still the panel target, retrieves fresh parser bindings, plans a source-preserving edit, checks post-parse semantics, stops existing audio owners when required, and applies one WorkspaceEdit.

The common Inspector gains a variables context alongside empty, document, settings, and progression. The controller owns a URI/version/session-generation/revision snapshot and a draft distinct from source text. Apply validates the current document and candidate again; Cancel and all context changes discard drafts. Existing Settings and Progression dispatch remain isolated and retain their current context ownership and audio lease.

Issue #158 adds one top-level Inspector tablist for document, variables, score settings, and progression. Tabs dispatch an identity-bearing intent into the existing owner; `InspectorContext` remains exclusive. A variables/settings draft prompts before it is discarded, and a progression tab is enabled only for a current session. Leaving active audition first waits for the current Stop acknowledgement and lease release; switching back reuses the same candidates without autoplay. Preview edit-mode entry resolves these same gates before revealing the Inspector for the Preview-held TextDocument. A panel rerender does not reveal the view or reset its chosen tab.

The existing 48 px playback row owns an exclusive Normal / Edit / Practice selector. It uses a native labeled select below 600 px and a segmented control at and above 600 px; legacy Edit and Practice commands route through the same Host transition. Normal shows only the playback and settings rows, Edit adds the fixed bottom editing dock, and Practice shows its existing controls and guide. The dock and Practice row/guide never coexist. Same-URI HTML rebuilds preserve the transient mode, while document changes and Preview disposal reset it to Normal. After a rebuild the score scroll position and selected source binding are restored only for the current URI/version/generation. PDF rendering and Web Audio ownership stay in their existing paths. If temporary Capo or Beginner rendering changes the source projection, the Host rejects entry into Edit before changing Preview, settings, or Inspector state.

### Failure handling and boundaries

No editor switch, Preview reveal, alternate document fallback, or source write is caused by selection alone. Invalid or stale URI/version/generation/revision, missing source bindings, ambiguous occurrences, unsafe local detach, parse/semantic failure, rejected edits, cancellation, and failed audio Stop acknowledgement do not write text. A canceled draft-discard confirmation or failed progression Stop keeps the previous Inspector context and Preview edit mode. A read-only target remains keyboard-navigable to the source editor with a localized reason. Inspector and Preview disposal releases session state without changing existing progression playback ownership.

### Verification strategy

Tests exercise current-document identity, Preview and Inspector context replacement, one-Undo edits, stale and duplicate messages, no-op selection, shared command/Webview toggles, draft discard cancellation, progression Stop/lease behavior, and separation from the existing Settings and Progression flows. Real Extension Development Host captures cover Japanese/English, light/dark, Preview widths 421 / 600 / 840 / 1100 CSS px and short heights, Inspector variable states, visible focus, scroll preservation, and comparison with the approved proposal SVGs. Manual screen-reader and non-macOS results are recorded separately.

## Learning Center (Issue #216)

A VS Code webview hosts the shared Vue Learning Center. The extension owns panel lifetime, recent topic persistence and creation of untitled documents. Messages are restricted to known catalog IDs and actions. The webview uses bundled assets and the existing shared score and playback APIs. The Markdown Help command remains available.

Learning playback uses the host's existing Preview/Inspector audio lease. The center has one playback controller, and the host grants starts only after Preview confirms silence. Switching examples, hiding or disposing the panel, and leaving a topic stop the current transport. Failed or stale requests cannot release a lease without a stop acknowledgement or panel disposal.

## Tutorial host (Issue #217)

The existing Learning Center singleton hosts the shared tutorial view. The extension owns global-state persistence, native untitled documents, document identity/version binding and serialized action validation. The webview receives snapshots and sends IDs and revisions. The existing learning audio host owns playback leases. Closing or hiding the view releases audio.
