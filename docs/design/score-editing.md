<!-- agent-doc-type: design -->
<!-- agent-doc-schema: 2 -->

# 楽譜編集設計 (Score Editing)

- Status: Draft
- Owning Issue: [Issue #118](https://github.com/puchinya/vscode-guitar-dsl/issues/118)
- Related Issue: [Issue #145](https://github.com/puchinya/vscode-guitar-dsl/issues/145)
- Related Issue: [Issue #87](https://github.com/puchinya/vscode-guitar-dsl/issues/87)
- Related Issue: [Issue #135](https://github.com/puchinya/vscode-guitar-dsl/issues/135)
- Related Issue: [Issue #158](https://github.com/puchinya/vscode-guitar-dsl/issues/158)
- Related Issue: [Issue #203](https://github.com/puchinya/vscode-guitar-dsl/issues/203)
- Related Issue: [Issue #208](https://github.com/puchinya/vscode-guitar-dsl/issues/208)
- Related Issue: [Issue #212](https://github.com/puchinya/vscode-guitar-dsl/issues/212)
- Related specification: [Extension specification](../specs/extension.md), [GuitarDSL syntax specification](../specs/guitardsl-syntax.md)
- System context: [Architecture](architecture.md)

## Context and goals

楽譜内容を編集・変換するコードダイアグラムエディター、スコア設定、カポ・弾きやすさ、初心者モード、移調、ストロークパターン適用の内部責務とデータ所有を記録する。外部動作の正本は拡張機能仕様であり、本書は新しい編集動作を定義しない。

## Requirements traceability

| 仕様上の要件 | 対象 |
|---|---|
| コード図の編集・保存、楽譜設定コマンドと Inspector セッション | 拡張機能仕様 §3.3、§3.9、§4A、§4B、§4D |
| プレビュー中のカポと初心者モード | 拡張機能仕様 §4.4–§4.5 |
| 移調、カポ、弾きやすさ、表示・保存境界 | 拡張機能仕様 §4B.2–§4B.5、言語構文仕様 §14 |
| ストロークパターンの適用 | 拡張機能仕様 §3.10、§8.7 |
| Code Actions によるソース保持編集 | Issue #87、拡張機能仕様 §5B |
| コード進行候補の span 編集と再検証 | Issue #129、拡張機能仕様 §3.17、§4.8 |
| Inspector の17ヘッダー編集、分析投影、5タブ共通UI | Issue #212、拡張機能仕様 §4D、言語構文仕様 §4、§16、§17 |

## Architecture

- **コードダイアグラム**: `src/chordEditorModel.ts` は VS Code 非依存で編集状態、DSL 行生成・再解析検証、保存計画を扱う。`src/chordEditor.ts` はシングルトンの Panel と対象文書・行を管理し、`media/chordEditor.js` は Webview の表示と編集状態操作を担う。検証・描画・自動判定・保存は拡張機能ホスト側にある。
- 保存前には対象 URI の文書を再取得し、編集対象行がまだ `chord` 行であることを確認してから WorkspaceEdit を適用する。Webview からの状態は `sanitizeState` を通し、保存後に再解析する。
- **カポ / 弾きやすさ**: `src/capo.ts` はコード検出・定義・voicing 解決・Compiler を使う VS Code 非依存の変換モジュールである。`src/previewCapo.ts` と `src/scoreSettingsEditor.ts` はプレビュー一時変更と設定 UI を接続する。
- **初心者モード**: `src/beginnerMode.ts` の変換と `src/previewBeginner.ts` の一時プレビュー状態を使う。仕様上 DSL の新しい構文・設定・コマンドは追加しない。
- **実音移調**: `src/transpose.ts` が変換を担い、設定エディターが操作を公開する。
- **伴奏**: プリセットの唯一のカタログは `src/strummingPatterns.ts`、音楽ロジックは `src/accompaniment.ts`、ソース上の適用箇所特定は `src/strummingCodeLens.ts` が所有する。

### Shared editor presentation (Issue #203)

The Web and VS Code hosts mount the same `packages/ui/` Vue SFC for the Chord Editor and shared Inspector sections. The component receives a discriminated session snapshot and emits typed commands; it owns only selection and draft presentation state. The Web Controller or Extension Host remains the single owner of document identity, revision, session generation, source edits, and persistence. An unrelated snapshot must patch the existing component tree without losing valid focus, scroll, input, or draft state. A changed target or revision invalidates the relevant draft under the existing contract. Apply remains one host-revalidated source edit and one undo step.

Issue #208 also restores Preview and Practice Guide state in the same shared Vue boundary. Guide controls report only presentation preferences; they do not write the DSL or alter the source revision. Inspector settings/progression sessions and Chord Editor draft/save ownership stay in their existing Host controllers. Compatibility verification must exercise those production surfaces in Web and VS Code so Preview preference restoration cannot bypass their identity, draft, focus, or one-undo boundaries.

### エディターとの保存境界

Chord editor は `ChordEditorPanel` を一つ持ち、開いた文書 URI と編集対象行を記録する。`chordEditorModel.ts` の `createEditorSession()`、`buildChordLine()`、`planChordSave()` が VS Code 非依存でモデル・行の検証・保存計画を行う。Webview の `ready` / `change` / `presets` / `save` / `close` メッセージと、ホストからの `load` / `preview` / `status` 応答を使う。Preview SVG、候補判定、保存の権限はホストにあり、Webview は表示と状態操作を行う。

### 変換の不変条件

- `inferCapo()` は tuning、書かれたコード名、出現回数、現行の押さえ方からカポ候補 0–12 を評価する。推奨値を返すだけで適用はしない。同点なら小さいカポを選ぶ。GuitarDSL アダプターの `inferCapoForDsl()` は各候補の実変換まで検証し、変換不能な候補を UI に提示しない。
- `planCapoTransform()` は AST を全体再シリアライズせず、コード token の名前部分を置き換えて再解析する。チューニングとコード配置を保ち、ラベル付きコード、移調不能なコード名、定義衝突、変換後 parse error を失敗にし、未使用となるコード定義は削除せず警告する。
- `planBeginnerTransform()` は現在の原文から決定的に計画を作る。押さえやすさ評価には実際に描画される共有 voicing resolver の形だけを使い、renderer の見た目用 fallback を演奏可能性とみなさない。変換後は再解析し、コード位置と選択したカポ・barre 方針の制約を確認する。
- `resolvePreviewEffectiveDsl()` は初心者モードを有効にした場合その結果を優先し、そうでなければ preview capo の結果を使う。Preview と Preview PDF / PDF export は同じ解決関数を通す。
- `planSoundingTranspose()` は冒頭 `key` / `original_key`、`@key`、コード名 token、音高 token のソース範囲だけを更新し、コメント・空白・改行・歌詞・長さ・奏法を AST から書き戻さない。必要な場合は移調後の capo 方針を適用し、最後に再解析して一貫性を確かめる。
- 伴奏分析・適用は VS Code / Gemini / 採譜に依存しない。プリセット選択は単一カタログと meter / feel 制約で行い、明示パターンまたは検証済みの一小節リズム計画のみをソースの rhythm spans に適用する。
- コード進行 planner は `ParsedScore` と parser-owned chord/source spans を使い、元 DSL 全体を再シリアライズしない。置換は対象小節の chord-name 部分だけを splice し、候補ソースを通常 parser に通して parse error と対象外 semantics を検査する。append は安全な本文末 insertion span を使う。
- Apply 確認を待つ間に候補、対象設定、セッションが変わった場合は proposal revision と session identity の再確認で操作を無効にし、`WorkspaceEdit` を作成しても apply 前に再検証する。古い確認応答は文書に書き込まない。

## Data flow and ownership

| 操作 | 主な流れ | 書き込み境界 |
|---|---|---|
| コード図 | Webview state → sanitize / model validation → chord preview → save plan | 対象 `chord` 行の確認後、ホストが文書へ反映 |
| 設定変換 | document text → parse / transform / re-parse → editor result or preview model | 永続変換とプレビュー専用 override の区別は仕様のコマンド・節に従う |
| Issue #135 Inspector 設定 | ホストの Capo / Beginner / Transpose モデル → read-only Inspector 投影 → 検証済み Apply または Preview 比較 | ScoreSettingsInspectorController は session/revision を所有し、既存 transform API と Preview controllers を再利用する |
| 伴奏適用 | parse → section / measure analysis → validated pattern → source-span transform | `MeasureData.rhythmSource` の範囲に限定。コード、歌詞、`%` 展開を編集しない |

VS Code 文書が原文を所有し、純粋な変換モジュールは変換結果と診断を返す。UI は状態とユーザー操作を運び、変換ルールを複製しない。

カポ・初心者モード・移調の各 transform は最新の文書テキストを入力に計画し、適用 API も URI から最新文書を開いて計画を再確認する。表示用 preview override は同じ原文から解決し、文書へ書き戻す操作と混同しない。

## Failure handling

コード図の無効状態、重複定義、変更済み対象行は保存拒否または UI エラーとして扱う。カポ変換は入力解析エラー、不正なカポ値、ラベル付きコード、移調不能名、定義衝突、変換後検証エラーを区別し、使われなくなる定義があれば警告する。伴奏は meter / feel / pattern の検証結果を使い、暗黙の別プリセットへ切り替えない。正確なコードと表示文言は規範仕様に従う。

## Alternatives considered

既存設計は純粋な変換モジュールと VS Code / Webview adapter の分離を記録するが、他方式の比較根拠は十分に記録されていない。本書では代替方式を採用・棄却した理由を補わない。

## Verification strategy

既存検証として chord editor model / definitions / resolver、`capo`、beginner mode、transpose、strumming pattern / accompaniment のユニットテストを参照する。Issue #87 では下記の純粋な planner / span edit ユニットテストと editor host E2E を追加し、Schema 2 validator と差分検査も行う。

## Issue #87 implementation design

### Ownership and planning

`src/codeActions.ts` は VS Code API に依存せず、`ParsedScore`、パーサーが所有する token / duration source spans、および元テキストから候補と編集計画を返す。音高とコード名は既存の `PitchTokenSpan` / `ChordTokenSpan`、セル・拍・duration は parser-owned spans を使う。duration span が現状の構造に無い場合はコンパイラーの parse 結果へ追加し、Code Action 側で DSL を再走査して境界を推測しない。

各編集は期待する元テキスト、置換文字列、対象範囲を含む plan として表す。transpose と capo の既存右から左への span-splice 検査を共通の source edit helper に移し、行区切り、コメント、空白、Unicode を含む範囲外の文字列を保持する。既存 transform の出力と失敗条件は変えずに helper を共有する。

抽出・inline・移調・異名同音・長さ変更・正規化・未使用コード定義削除は、それぞれ parser の構造とソース範囲から計画する。適用前後で parse し、該当操作の意味保存条件を検査する。反復候補 Hint は同じ authored rhythm の token 情報を使い、Quick Fix は選択された一つの定義行だけを削除する。

### Validation and failure behavior

- 変換は確定後の最新 URI / version の文書を読み直し、選択範囲がまだ対象 token 境界と一致することを確認してから計画を再作成する。
- 変換後に parse error、音楽的意味の不一致、暗黙の octave / beat / rhythm 継承の変更、コード定義衝突、範囲不一致のいずれかがあれば plan 全体を拒否する。
- Apply 時は URI 単位で reentrancy を防ぎ、検証済みの全差分を単一 WorkspaceEdit と単一 `applyEdit` にまとめる。キャンセル・stale plan・適用失敗では部分編集を残さない。
- 抽出名の衝突、重複・曖昧な定義参照、未対応 duration、TAB / implicit / repeat 由来の境界は該当アクションを提示しない。失敗理由は呼び出し元がローカライズできる識別子で返す。

### Alternatives considered

AST 全体の再シリアライズはコメント、改行、ユーザー書式を壊すため採用しない。選択テキストを独立パーサーで解析する方法は既存の compiler span と継承規則から外れるため採用しない。アクションごとに独自の文字列 splice を実装する方法は衝突・部分編集の検査が不統一になるため、既存変換と共有する検証済み helper に集約する。

### Verification strategy

純粋な planner と span splice にユニットテストを追加し、LF / CRLF、コメント、範囲外空白、無効・古い選択、parse / semantic validation failure、コード衝突、最小 / 最大 duration を確認する。E2E では multi-span 変換の単一 Undo、untitled URI、stale document の拒否を確認する。Issue #87 の contract に列挙された project hooks、Help / AI checks、Schema 2 validation を実行し、実行できない GUI / packaging target は NOT RUN と記録する。

## Issue #129 implementation design

`src/progressionSourceEdits.ts` is pure. It accepts source text, its `ParsedScore`, an explicit target, and a generated candidate. Replacement plans are limited to contiguous simple measures and each edit updates only a parser-owned chord-name span. Safe body-end append uses an exact insertion point and creates chord-only measures without rewriting existing text.

`%`, multiple chord changes, explicit chord duration, custom `@voicing`, affected TAB, source diagnostics, key boundaries, ambiguous target harmony, and unresolved spans reject the whole plan. A key-change event strictly inside the replacement range rejects the plan even if it repeats the current key; starting the range at that event is allowed. After splicing, the planner reparses and verifies that melody pitch/duration, rhythm, lyrics, and measure context outside the target remain unchanged. The host repeats this plan against the latest URI/version and applies it in one WorkspaceEdit; stale, canceled, reentrant, failed, or non-equivalent plans produce no writes.

The editor CodeLens and Decoration adapter consumes the same validated plan. Replacement annotations use only the plan's parser-owned source spans; append shows the planned chord sequence after the safe body-end position. Inspector candidate selection clears or updates Decorations only. Candidate selection never calls the source-edit apply path, so document text, version and undo history remain unchanged until the separately confirmed Apply command.

For a chord cell, an explicit key change at the target position (including a pending `@key` before an empty cell) takes precedence over previous-measure context. Previous measure context is the fallback only when the target is a true append position with no measure or pending key change at that index. The completion provider and editor command use this same target-first rule after `@key`.

## Issue #135 implementation design

### Settings ownership and model projection

The former ScoreSettingsEditorPanel is removed as an editing surface. ScoreSettingsInspectorController owns one SettingsSession for the target URI, source version/text, session generation, revision, active section, the three existing section models, and the Preview snapshot. The Inspector controller only projects the current host model; its Webview sends section and candidate IDs and never constructs DSL, transformation plans, or target-document state.

CapoSection, BeginnerSection, and TransposeSection remain the source of candidate ranking, mapping, warnings, and section state. The new controller extracts typed setters/getters and calls the existing pure transformation planners. It does not change capo, beginner-mode, transpose, tuning, or instrument algorithms. Existing command IDs and apply APIs remain compatible; optional expected version/source guards are used only by the Inspector path.

### Apply and Preview flow

Candidate changes and section navigation do not write source text. Capo and Beginner selections project temporary overrides through the existing Preview controllers only when the target document is already displayed by Preview. A session snapshots only that URI's overrides. Cancel and section switching restore the snapshot unless an independent Preview action has superseded it; that external action invalidates the settings session and remains authoritative.

Issue #145 places separate, directly operable Capo, colored Playability, and Beginner controls in a dedicated 44 px row immediately below the 48 px playback row at every supported Preview width. At 840 CSS px and above, barre policy, automatic/fixed capo selection, and Inspector detail links are also visible; narrower widths keep those supplemental controls in accessible overflow. Practice adds a 42 px row only while enabled. The score-settings row has no visible “Temporary Score Settings” text. Playability uses the host-computed score and level with green `#2e7d32` for veryEasy/easy, ochre `#8d6e00` for moderate, red `#b71c1c` for hard/veryHard, and neutral for unavailable; text accompanies color. It reuses host-owned models and controllers; a typed message must match the current Preview URI, document version, render generation, action schema, and supported candidate before it changes state. Unsupported or malformed messages are rejected before any Inspector invalidation, Preview controller call, or consumption of a pending focus-restoration hint. An accepted action calls the same `externalPreviewChanged(uri)` boundary so it supersedes an Inspector draft. Inspector remains the detailed comparison and the only DSL Apply/Cancel surface.

Transpose displays its plan without applying a temporary Preview transform. Apply recomputes against the latest target text, confirms the host's current choice, revalidates URI/version/source/generation/revision, and submits one WorkspaceEdit. A stale confirmation, duplicate Apply, invalid plan, or rejected edit produces no source change. A successful edit is one undo step. After Apply, existing Preview overrides are recalculated from the new source text.

### Session switching and failure handling

Settings and progression sessions are mutually exclusive. User-directed document, settings, and progression actions share an explicit-intent generation, so a pending Settings request is superseded as soon as a newer action begins. After every asynchronous document resolution, audio Stop acknowledgement, or Preview restore, the request rechecks that generation, its captured progression session identity, and the audio lease state before continuing. Leaving settings discards its draft before progression starts. Leaving progression waits for the existing ProgressionAudioLeaseCoordinator stop acknowledgement while the Preview lock remains held before settings becomes active. Document edits, URI changes, close, View disposal, and extension shutdown invalidate the session; stale Webview messages and late confirmations are no-ops. Cleanup is scoped to the session URI so it cannot restore or render into another document's Preview.

### Verification strategy

Issue #135 tests S135-02 through S135-10 cover the reused section models, source preservation, stale/reentrant Apply, Preview snapshot precedence, and one-Undo behavior. S135-11 and S135-12 cover progression lease handoff, View replay, document switching, and relocation. S135-13 and S135-14 verify that a new progression intent supersedes pending Settings resolution and survives a delayed Stop acknowledgement; S135-07 verifies invalid candidate/section messages are no-ops while valid changes update the selection. Run the configured unit/E2E and final hooks, plus Issue-scoped Schema 2 validation and Help synchronization; GUI states not observed in the Extension Development Host remain NOT RUN.

## Issue #153 implementation design

Rhythm-token source edits preserve every retained modifier's meaning: `.m` remains a mute, `.s1`–`.s6` retain the selected physical string, and authored `.b` keeps its spelling while generated canonical accompaniment patterns use `.g`. Only the selected rhythm span is rewritten; unrelated source text remains untouched.

Guitar Pro / GPIF export preflights every new rhythm technique before producing output. If the target interchange format cannot represent mute, percussive brush, or single-string attacks without losing meaning, export returns an explicit unsupported result and leaves the destination untouched. It never substitutes a full chord attack.

### Verification strategy

Unit coverage checks authored `.b` survives source-preserving edits, canonical generated patterns keep `.g`, and unsupported interchange export fails before writing. E2E coverage checks one Undo step for a GUI edit that includes a technique token.

## Issue #158 implementation design

The TextDocument remains the only persistent score model. The parser owns every visual-to-source binding, let definition summary, and direct reference span; rendering projects those bindings onto Preview-only interaction targets. It does not infer source identity from SVG coordinates or serialize a separate score AST back to DSL.

The playback-row edit toggle and existing command enter the same Host-owned state transition. A successful transition to ON reveals the one Inspector for the Preview-held TextDocument and selects the variables context. Upper Inspector tabs are intents only: the Inspector controller validates its current generation and document identity, then routes to the existing document, variables, ScoreSettingsInspectorController, or active ProgressionAssistant owner. The Webview does not own multiple contexts or create a progression session. Context changes with variable/settings drafts require an explicit discard decision; progression changes wait for the existing Stop ACK and lease release while preserving its candidates.

Pure planners accept a captured source snapshot, a parser-owned target, an operation, and validated payload. They use source-offset splices, reparse the candidate, and compare the untouched semantic projection before returning edits. Unsupported context, ambiguous repeat/arrangement occurrence, unsafe local expansion, invalid melody inheritance, broken lyric alignment, and TAB constraints return a typed failure without text changes.

The Host controller owns Preview and variable editing sessions separately from their drafts. Each session binds URI, document version, render generation, session generation, revision, stable target key, and expected bytes. Apply re-resolves the current document and parser output, awaits existing playback/lease stop acknowledgements when needed, rechecks the complete identity, and applies one WorkspaceEdit. Preview rebuild metadata captures score scroll position and the selected stable source key, and can restore it only when the same URI/version and a matching source binding survive. Stale messages, cancellation, duplicate Apply, disposal, or apply rejection leave no edit.

Variable rename updates the matching definition name and parser-owned references in one plan. Definition changes apply to the fragment and all valid usages. Local detach is limited to a unique authored reference token and requires full-score semantic equivalence after expansion. Used definitions cannot be deleted; duplicate, cyclic, or invalid definitions remain navigable but read-only.

### Verification strategy

Unit tests cover parser-owned definitions and visual bindings, direct/indirect reference counts, name validation, global rename, definition editing, safe local detach, line-ending and comment preservation, semantic postconditions, and zero-edit failure results. Host tests cover URI/version/generation/revision guards, non-reentrancy, audio acknowledgement failures, cancellation, disposal, and Inspector tab transitions including draft rollback and retained progression candidates. Webview E2E covers keyboard and pointer editing, one Undo per gesture, repeat/arrangement read-only behavior, scroll restoration, fixed-dock overlap across the required widths and short heights, shared edit-mode toggles, and variable draft/apply/cancel.

## Issue #212 Inspector properties, patterns, and analysis design

### Ownership and projections

`packages/core/src/scoreProperties.ts` owns the canonical property key set, header value projection, and pure set/reset planning. It receives the exact source and its already parsed `ParsedScore`; it returns a typed failure or a source-offset edit plan plus candidate source. It does not own document identity, persistence, or VS Code/Web APIs. The parser retains existing `headerLines` span meaning for all current consumers. Any trimmed effective-value range is additional metadata, not a change to existing spans.

`packages/core/src/scoreAnalysis.ts` computes one read-only model from the parsed score and source revision. It reuses `buildPlaybackTimeline`, existing playability/capo APIs, resolved measure/chord events, and existing section data. It does not implement a second parser, infer missing sections, or include Preview-only capo/Beginner overrides. Hosts cache the projection by source revision and do not recalculate it on playback frames.

`PropertiesPanel.vue` and `AnalysisPanel.vue` are leaf views mounted by the existing `Inspector.vue` root. The typed Inspector snapshot adds the properties model, analysis model, and `analysis` tab while preserving the existing internal tab IDs and commands. The shared UI emits only `properties.commit` requests (`set` with a string `value`, or `reset`) and `properties.openCapo`; the checkbox serializes its state as `true` or `false`. Selecting Unspecified for Pickup emits `reset`, so an empty `pickup:` header is never written. It never constructs DSL edits. `VariableEditor.vue` adds a display label and classification from parser-owned usage context without changing `let` parsing, reference resolution, draft ownership, or operations.

The VS Code Extension Host projects the active `TextDocument` into the snapshot and revalidates URI, version, session/generation, selected context, and expected source immediately before applying the Core plan as one `WorkspaceEdit`. The Web Controller performs the equivalent check against the captured tab identity and revision and submits the candidate through the existing one-undo source-edit path. Both hosts feed the normal source-change route so Preview, Inspector, diagnostics, and persistence observe the same revision. Neither host writes a separate property store.

### Source-preserving header edit plan

The canonical property mapping follows syntax specification §4. Existing key aliases are compared case-insensitively by canonical header. `text_size` is accepted as the already specified alias, and the header recognizer permits the whitespace before `:` that the syntax contract allows. Existing `headerLines` value spans remain unchanged; the planner separately locates effective values and preserves leading/trailing spacing and inline comments. Existing headers are changed only within the trimmed value span. Missing headers are inserted after the last legal header, or at the document head after a BOM; local LF/CRLF style is used. Reset removes an uncommented header or retains an indented comment-only line. All bytes outside the selected header's value or the exact insertion/reset range are preserved.

Before returning success, the planner reparses the candidate and verifies the intended header value or absence. It rejects duplicate aliases, a target header in the body, invalid value syntax, unrepresentable text, stale spans, and any source splice whose expected bytes do not match. Equal explicit values, equal reset values, and reset of an unspecified property are no-ops. A default value is not inserted merely because it is displayed. Capo set/reset is refused here and routed through the existing sounding-preserving capo transformation.

The parser and existing validators remain authoritative for key, time signature, pickup, tuning, feel, layout, rhythm, and style values. The planner accepts only a UI value that can be represented exactly by the existing DSL. It does not tighten parser acceptance for files edited outside the UI; an authored empty Pickup value remains invalid. `title`, `artist`, and `memo` accept explicit empty text; reset remains a separate action. The Host applies at most one edit per committed control action, so VS Code and CodeMirror each record a single Undo step.

### Analysis semantics and session boundaries

Recorded measure count is `ParsedScore.measures.length`; recorded chord-kind count reuses `usedChords`. Performance measure count uses only a valid expanded `playOrder`; elapsed duration comes from the existing tempo timeline and excludes practice speed, count-in, and loops. Invalid play order suppresses both performance fields; unresolved tempo suppresses duration alone. Recorded chord frequency visits each resolved notation measure once, expands `%` with the shared measure expansion helper, counts resolved chord events by `chordKey`, sorts descending and breaks ties by first occurrence. Section ranges use explicit section starts and 1-based notation measure numbers. No section names or range are inferred for unnamed material.

Playability and recommended capo reuse the existing score and capo functions. Unavailable computations project as a reasoned empty result, never zero or a stale previous document's value. Analysis has no edit, playback, storage, or audio-lease owner. It does not change the source or Undo history when selected.

Property drafts bind to the document identity, source revision, field, and expected source. A changed document, revision, generation, session, disposal, or late action invalidates the draft before dispatch. Unrelated snapshots preserve the current draft, focus, scroll, and expanded categories. IME composition blocks Enter/blur commit until composition ends; a pending input is committed at most once. A stale or malformed message, ambiguous source target, edit rejection, or parse failure yields no partial write.

The shared Inspector root treats `empty` as a complete surface state: it unmounts every document, variable, settings, progression, and analysis panel and presents the Host's status and description visibly. A different URI or Inspector session generation synchronously clears projected models and property drafts; the keyed variable editor also resets its local form and IME state. The Host's revision-bound draft reset generation covers same-URI edits. Unrelated snapshots for the same identity keep valid focus, scroll, selection, and draft state.

Pattern form input before Apply is local UI state, distinct from the Host-owned applied-operation draft revision. The VS Code Host tracks that form state by document URI, version, session generation, and monotonic message revision; an old message cannot clear a newer dirty state or mark a new session dirty. Leaving Variables or Transform with a dirty draft asks before discarding it; cancellation keeps its tab and values. An approved transition changes tabs only after the Host accepts it. Direct Variables Cancel, Transform Apply/Close, and Progression dismissal return to Document; an accepted explicit Analysis transition remains selected, and same-document revision updates preserve Analysis. Web transitions also wait for progression Stop acknowledgement and audio-lease release before changing tabs. The transition captures the latest intent, document URI/revision/session, and source tab, then validates them after every asynchronous wait; a failed Stop or newer tab/document intent blocks the stale transition. Entering Progression explicitly continues to request its current suggestion. Recommended capo links from Properties or Analysis select the Capo subsection in both Hosts without editing source.

### Verification strategy

Core unit tests cover all 17 properties, defaults and aliases, explicit and absent headers, case and spacing, BOM, LF/CRLF and mixed line endings, Unicode, inline and comment-only headers, `text_size`, reset and insertion after the last legal header, duplicate/body-header rejection, invalid text, no-op semantics, exact unchanged-source bytes, and property edits that leave body events untouched. Analysis tests cover arrangement/repeats, mid-score tempo, chord frequencies, empty and invalid scores, and explicit section ranges.

Host tests cover one edit/one Undo, Preview title refresh without filename rename, Undo/Redo projection, IME, stale identity/revision, external edits, document A-to-B, close/disposal, failed apply, focused-draft retention, VS Code local Pattern-form discard confirmation, session-end tab selection, same-document Analysis retention, Pickup reset/no-op, settings/pattern discard, progression Stop ACK, and audio lease release. Web and VS Code E2E cover the shared snapshot and equivalent analysis values. Visual evidence compares the actual shared Inspector to the approved Issue #212 SVGs at the contracted widths, locales, and themes; the SVG files themselves are not implementation evidence.
