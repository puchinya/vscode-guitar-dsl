<!-- GENERATED FILE. DO NOT EDIT. Source: docs/help/help-manifest.json + docs/help/{locale} + package metadata. Regenerate with: npm run generate:help -->

# GuitarDSL Help

## About GuitarDSL

**GuitarDSL** is a plain-text language for guitar scores such as strumming charts, lead sheets and guitar tablature. You write chords, strum patterns (down/up strokes), melody, lyrics and explicit string/fret positions as text. The **GuitarDSL Previewer** extension then renders them as a score with standard notation, a TAB staff, rhythm, pick-direction marks, chord names and chord diagrams.

- File extensions: `.guitardsl` and `.gdsl` (UTF-8 text)
- Requirements: VS Code 1.109 or later
- One line = one element: a header, a section heading, a measure line, a melody line, and so on
- `#` starts a comment

## Getting Started

The easiest way to start is the **GuitarDSL** icon in the Activity Bar, which opens the GuitarDSL sidebar. Under **Get Started**, choose **New from Template** or **Open Sample** to open an editable untitled score, then continue with step 3 below.

To create a file yourself:

1. Create a file named, for example, `song.guitardsl`.
2. Type a small score:

   ```guitardsl
   title: My First Song
   key: G
   bpm: 96

   [Verse]
   | G | 4.d 4.d 8.d 8.u 4.d |
   | C D | 8.d 8.u 4.d 8.d 8.u 4.d "hello world" |
   ```

3. Open the preview. Click the **Open Preview to the Side** icon in the editor title bar, or run **GuitarDSL: Open Preview to the Side** from the Command Palette. The preview updates as you type.
4. Save a PDF. Click **📄 Save PDF** in the preview toolbar, or run **GuitarDSL: Export PDF / Print**.

## Where Problems Are Shown

Errors and warnings in your score appear as squiggles in the editor and in the **Problems** panel. An error means a line is ignored. A warning means the score still renders but may not match what you meant, such as a measure with the wrong number of beats. See **Troubleshooting** below.

## Opening This Help Again

- Command Palette: **GuitarDSL: Open Help**
- The GuitarDSL sidebar: **Get Started** → **Open Help**
- The **?** Help button in the score preview toolbar

Help opens next to your editor and never changes your score. It is bundled with the extension and works offline. Help, commands and messages appear in Japanese when VS Code's display language is Japanese, and in English otherwise.

## Features

**GuitarDSL: Open Tutorial** opens the shared tutorial in Learning Center. Starting an exercise creates a new untitled document. Check evaluates the selected bound document. Progress is saved locally and reset never deletes scores.

### GuitarDSL Sidebar

Click the **GuitarDSL** icon in the Activity Bar to open the **Start Here** view. It works before you open any GuitarDSL file. The top target row follows only the active GuitarDSL editor; it does not switch to another open file.

- **Create**: **New from Template** (Basic Chord Song, Melody Example or Lead Sheet Example) and **Open Sample** (five bundled samples). Templates and samples open as editable untitled documents, so no original file changes.
- **Open / Import**: open a `.guitardsl` or `.gdsl` file, import a Guitar Pro 7/8 file, or transcribe a local WAV experimentally.
- **Edit Assist**: open the active score in Preview or open the shared Inspector. The Inspector can also show its empty state when no GuitarDSL file is active.
- **Export**: export the active score as PDF or Guitar Pro 7.
- **Help**: open this bundled GuitarDSL Help.

Preview and export actions use the active editor when you click them. If the active editor is not a GuitarDSL file, the extension shows a warning and does not switch to another open file. The Command Palette commands **GuitarDSL: New from Template** and **GuitarDSL: Open Sample** do the same as the Create actions.

The Command Palette commands **GuitarDSL: New from Template** and **GuitarDSL: Open Sample** do the same.

### GuitarDSL Inspector

The Inspector is a shared place for document-aware assistance. Use **GuitarDSL: Open Inspector** from the Command Palette. It follows only the active GuitarDSL document and shows an empty state when none is active. Typing, cursor movement, and ordinary document switches do not reveal it. The top tabs are **Properties**, **Patterns**, **Transform**, **Progression**, and **Analysis**; a new Inspector opens on **Properties**. Properties edits the score's existing header values while preserving the DSL source, body events, comments, and line endings. Each committed change is one undoable edit. Reset removes that header so the DSL default applies. Capo changes open the existing sounding-preserving Transform workflow. Patterns shows existing `let` fragments and keeps their current edit, reference, apply, and cancel operations; it does not create a separate cross-file library. Transform and Progression keep their existing workflows. Progression is available only while a valid candidate session exists; switching tabs does not create one. If you cancel a confirmation to discard unapplied pattern or transform changes, the current tab and draft remain. When an audition is active, a tab switch waits until Stop is acknowledged. Analysis is read-only and uses the committed score, not temporary Preview settings. It shows notation and performance counts, chord frequency, section ranges, and existing playability guidance. Progression auditions play from the Inspector; regular playback and Practice stay in Preview. If you move the view, VS Code keeps it in that location.

**GuitarDSL: Show Variables** opens the active document's let-variable list in the Inspector's **Patterns** tab. These fragments remain distinct from chord-diagram definitions. Review each definition's usage and source references, then jump to a reference. Create, duplicate, rename, edit, or remove an unused definition in a draft and choose **Apply Changes** to make one undoable edit. Rename updates all references; a used definition cannot be deleted. When editing a score element that uses a variable, choose between editing the definition for all references and safely expanding only that source location.

### Editor Support

- Syntax highlighting for headers, sections, chords, rhythm tokens, lyrics, melody (`mel:` / `lyr:`), chord definitions, score events and `let` fragments.
- Comment toggling with `#`, and bracket and quote pairing.
- **Outline**: metadata, sections, a chord summary for each measure line, and score events appear in the Outline view and **Go to Symbol in File**.
- **Diagnostics**: errors and warnings appear as you type (see **Troubleshooting**).
- **Code Actions**: transpose selected chord names or notes by sounding pitch, toggle enharmonic spelling, double or halve durations, normalize pitch names, and extract or inline rhythm `let` fragments. An unused chord definition offers a Quick Fix, and a repeated-pattern Hint can extract one occurrence. Select complete editable tokens; comments and formatting outside the selection are preserved.

### GuitarDSL Web app

On first launch, **Welcome** is an auxiliary tab before score tabs. It describes writing chord progressions, strumming, lyrics, melody, and TAB as text and viewing them as a score. Its unboxed left column offers **Create New Score**, **Connect and Use Google Drive**, and **Start Tutorial**, followed by the local-first storage note. The **Links** list on the right contains **Help**, **Terms of Service**, **Licenses (MIT/OSS)**, **Privacy Policy**, and **Source code (GitHub)** in that order. Help opens the existing Help flow; legal pages use the current UI language. On a narrow editor pane, Links stacks after Start and Storage. Scores and drafts stay on this device unless you choose Drive. Its checkbox suppresses Welcome on future startups after the setting is saved. Welcome does not import files or open Drive Picker. After connecting Drive, the app checks unfinished import or duplicate results and does not repeat an unconfirmed copy. When offline it reports that Drive is unavailable while local scores remain available.

The header has **File**, **Edit**, **View**, and **Help** menus. Help contains Welcome, Tutorial, Product introduction, Help, Source code, Licenses, Privacy, Terms, and About. Product introduction opens a separate site with examples of the three score types; app version details remain in About. Choosing Tutorial in Help or Welcome opens the same right-side pane. On a narrow screen, the pane opens as a temporary drawer. If an About or Help dialog is open over it, Escape closes the dialog first and restores focus to its invoker; a second Escape closes the drawer and restores focus to the Tutorial button. Drawer state is not saved, reload does not reopen it, and dismissing it does not change the saved desktop Inspector setting. Switch between the outer **Inspector** and **Tutorial** tabs; existing Inspector tabs remain available when you switch back. Tutorial has ten steps for chord-only and melody versions of 紅葉, and progress is saved in this browser. Only Finish on step 6 completes lesson A, and only Finish on step 10 completes lesson B. Make B by duplicating A or creating a new file and copying its source; keep A unchanged. Examples can be copied, but the tutorial never creates or changes a score for you. The **About GuitarDSL** dialog shows the app version, MIT license, source code, and support contact.

Its supported targets are desktop Chromium and Safari on macOS; Safari on iPhone and iPad is outside this target.

The standalone GuitarDSL Web app opens in a browser and works with local scores before you connect Google Drive. Explorer shows the **On this device** and **Library** trees together; each can be collapsed independently. The library has a folder row and a connection row beneath it with the Google Drive icon, name, and current state. Use **Not connected** or **Reconnect** there to connect; the state row stays visible when the library tree is collapsed. Only the active document row is highlighted. Choose the **New score** file icon in the **EXPLORER** heading to create a score. Enter only the base filename; `.guitardsl` is added automatically. Canceling filename entry creates no file. Its options menu offers Import, Close Explorer, and Reset Explorer Width (220px). The header has **File**, **Edit**, and **View** menus. The Google Drive control shows its connection state; open its menu to see the signed-in account and disconnect, or to connect/reconnect. The rightmost gear opens language and theme settings. Help opens in a separate browser window and offers a direct link if popups are blocked. When connected, the Drive tree shows the selected folder and files this app can access. The CodeMirror source editor provides line numbers, active-line highlighting, matching brackets, indentation, wrapping, local completions, search and replace, go to line, undo and redo. Each tab keeps its editor history, selection, and scroll position when you switch documents. If the browser is waiting for clipboard access and you switch documents or change the selection, Cut or Paste cancels without changing a score. Untouched CRLF and CR line endings are preserved. Completion is local and deterministic. When browser storage is available, drafts are kept in the browser. Stay on the page until the status says **Local draft saved**. If you try to leave while a draft or Drive app-state change is still saving, pending, or unconfirmed, the browser asks you to confirm; if storage is blocked, export your source to keep a copy. The score Preview, Inspector, playback, and PDF download use the shared GuitarDSL score engine. In Japanese UI, the Inspector pane heading reads インスペクタ. Notices appear in action-free snackbars and disappear automatically after 4 seconds for information, 7 seconds for warnings, or 8 seconds for errors. With no score tab open, the tab row and editor workspace below it show only the theme background; the source editor and score preview are hidden. Opening a score restores the selected workspace view. The Welcome tab is a separate view from the active score: closing the selected score returns to Welcome if it is still open, while closing Welcome reveals the current score or the empty workspace. Closing an unselected score keeps the selected view. The active score closes to the tab on its left, or the first remaining score if there is no left neighbor. Returning from Welcome to an unchanged score keeps its Preview edit draft, scroll position, and playback transport; closing the score stops its Preview playback.

Use the **Source**, **Split**, and **Score** view buttons to choose the workspace display. Drag a splitter to resize its panes; double-click it to restore its default size. Problems appears below the workspace and lists the same compiler errors and warnings as the editor gutter, with severity icons and aligned Severity, File, Line:Col, and Message columns. Select a row to switch to Source and jump to the reported range. Use the × in the Problems heading to close it; the Problems control at the bottom of the left Activity Bar reopens it at its saved height. The Inspector's **Options** menu closes the pane or resets its width to 300px. Its initial tab is **Properties**. Use the left Activity Bar to show or hide Explorer and Problems, and the right Tool Window Bar to show or hide Inspector. The layout is restored the next time you open the app. Save and PDF export wait for completed edits; finish an active IME composition before using either action.

**Help** opens this guide. **Settings** lets you choose the language and theme or reset the workspace layout. A local file's context menu opens it, renames its filename while preserving the original extension, duplicates it, downloads its source, downloads it as PDF, moves it into the connected Google Drive library, or deletes it after confirmation. A Drive score's menu opens it, renames it while preserving the extension, duplicates it, moves it to a library folder, downloads its source or PDF, or moves it to Drive trash. A folder menu expands it, creates a score or subfolder, renames it, or imports files into it. The root, folder, and score menus offer **Open in Google Drive**. A tab menu offers opening that tab, closing the other tabs, and exporting its source. Right-click a Preview notation element to go to its bound source position or export a PDF; source navigation is disabled when the element has no current source binding. Right-click an Explorer root or file, tab, Problems row, Preview, or source line-number gutter to open its available actions. Right-clicking inside the source text keeps the browser's native editing menu. Use **Shift+F10** or the Context Menu key to open a menu from a focused item.

In the Web Inspector's **Progression** tab, choose **Suggest next chords** and use **Audition** to hear a candidate. An audition pauses Preview playback and Practice; Preview playback controls become available again when the audition stops or finishes.

To use Drive, choose **Connect to Google Drive** and authorize the app. If My Drive already contains a top-level `GuitarDSL` folder, the app reuses that same folder as its library. If it does not, the app asks before creating one. On a normal connection, **Later** creates no folder and saves that choice so the app will not ask to create one on the next connection. The library displays real subfolders and `.guitardsl` / `.gdsl` scores as a tree, loading a folder when you expand it. It shows only items this app can access. Choose **Import from Google Drive** to copy existing files into a library folder; the source files are unchanged. Import accepts these extensions only when Drive reports `text/plain` or `application/octet-stream`; mismatched file types are rejected. You cannot edit a Picker source directly or change the save destination through Picker. After connecting, the app also checks the result of any unfinished import or duplicate and never repeats a copy whose result is uncertain. Folder and open/recent Drive file IDs sync as app state in Google's hidden app-data area. Score source, local drafts, and this device's layout stay in browser storage. An unsynchronized Drive app-state change stays marked pending across reloads. Before reconciling it, the app reads the remote state. If Drive still matches the confirmed baseline and the current desired state was never possibly sent, syncing can continue. If that same desired state may already have been sent, the pending change is kept and online events, reload, and update preparation do not resend it. Choose **Keep this device’s settings** to authorize one retry, or reload the remote settings. If Drive matches the current desired state or an older write that may have been sent, the app confirms it without another PATCH and can continue with a newer pending change. If neither value matches, or an older pending record has no confirmed baseline, choose which settings to use or leave them pending; the app does not overwrite an unknown remote state automatically. A transient sync problem stays pending without a notice for every retry; one warning appears if the same cause remains unresolved for 30 seconds. If the selected remote state has no library and no open Drive tabs, the app restores it with the library unset. An unasked setup prompt appears after restoration; **Later** leaves the remote settings unchanged. If remote settings refer to a folder or Drive tab that cannot be verified, the app keeps the pending settings and reports an error. To learn more about the remaining cross-device write race, see the in-app Drive help.

Google authorization must grant both requested Drive permissions. If either permission is declined, the app stays disconnected and asks you to authorize again. If app settings cannot sync, you can confirm a disconnect; pending settings for that account and local drafts stay in browser storage and are checked the next time you connect.

If you choose remote settings during an update check, the app cancels that update and restores the selected Drive folder and tabs first. Choose **Update** again after a successful restore. If restoration fails, pending settings and local drafts are kept and the error is reported.

Save Drive changes explicitly; a normal save updates the same Drive file. If stable remote content differs from both the last confirmed version and the content you are submitting, the app stops and lets you reload, save your draft as a new Drive file, or cancel. If Drive already has your submitted content, the app verifies it without another PATCH. If Drive still has the last confirmed content, a metadata-only change is adopted and saving continues. If metadata changes while the source is being read, the app sends no write and keeps the draft. If another device saves at nearly the same time after this check, its changes may be overwritten. When Drive cannot confirm a save, the local draft is kept and the app does not retry automatically. If a save returns 401, choose **Reconnect Drive**, review the remote file after reconnecting, and retry only if needed. A 403 is shown as an access-permission problem and does not start an automatic reconnect loop. **Move to Drive** keeps the local original until the uploaded file has been read back and verified. If another tab changes the local document during a move, both versions are kept for you to review.

### Developer Log

The Web app collects English diagnostic logs from startup, including while the Developer Log view is hidden. In a public build, **Show Developer Log** is off by default; in a development build it is on. Change the preference in **Settings**. It controls whether the tab and Activity Bar button are shown, not whether logs are collected. Open **Developer Log** beside **Problems** in the Activity Bar, then switch between the two views in the bottom panel.

Filter by level, category, or session, or search the log text. Scrolling into older history pauses automatic following; return to the bottom to follow new rows. Copy selected rows or export a `.log` file. Export includes all retained rows, even those hidden by filters. **Clear** deletes retained logs across this browser's open tabs. The browser keeps the newest 10,000 rows for this app origin. Logs and the display preference stay in this browser profile, are not synced to Google Drive, and are not sent to an external service. The logger omits credentials and score content. Drive app-state recovery logs share a correlation ID from the request through notification, any local/remote conflict choice, restoration, and recovery. They show safe comparison flags, retry and notification decisions without recording state contents. If browser storage is unavailable, the app remains usable and the Developer Log view reports the persistence problem; uncommitted rows may be lost.

### Using the app offline and applying updates

Open the app online once so it can save its static files. After that, you can start the installed GuitarDSL app offline, create/edit/restore scores stored on this device, view Preview, and export PDFs. Try PDF export after the first online visit so its Japanese fonts are available offline. Google Drive listing, sign-in, Picker, and remote saves are unavailable offline. Pending Drive changes stay as local drafts and are never shown as saved to Drive.

When an update is ready, a non-blocking notice offers **Update** and **Later**, and you can keep editing until you choose. **Later** keeps the current app running. After you choose **Update**, workspace input and Drive commands pause while accepted operations, local drafts, and Drive/app-state work finish. If Drive saving does not complete, the local draft is kept and the result is reported. If a safety check fails, the update stays waiting and you can continue editing and saving. Once the checks pass, playback stops and the app reloads. A page restored with the browser's Back or Forward button checks its saved drafts before editing resumes. If the stored version changed or cannot be checked, the app keeps the editor and stored copies and asks you to review them before saving. Playback does not restart automatically. CodeMirror undo history may not survive an update reload.

You can update with a score open, including while viewing Source or Welcome. If Preview cannot confirm that audio has stopped, the update stays waiting. You can retry after the workspace becomes available again.

### Score Preview

**GuitarDSL: Open Preview to the Side** shows the rendered score next to the editor. The preview follows your edits and the active GuitarDSL editor. Its 48 px playback row keeps Play, Pause, Stop, seek, and elapsed/total time visible. A dedicated 44 px Score settings row sits directly below it at every width, with directly operable Capo, colored Playability, and Beginner controls. At 840 CSS px and wider it also shows barre policy, capo selection mode, and Inspector links; below that width, use **More** for those supplemental controls. When playback is unavailable, the controls remain visible with a reason.

Choose **Normal | Edit | Practice** in the playback row to switch Preview modes. Below 600 CSS px, a native menu names the selected mode; at 600 px and wider, three segments appear. **Normal** shows the score through the settings row. **Edit** adds a fixed dock for the selected source element and opens the existing Inspector for the Preview document on **Variables**. **Practice** shows its controls and fixed four-measure guide. The edit dock and Practice row/guide are never shown together. The Practice command switches the same mode, and returning to Practice does not start playback. When leaving Edit with an unapplied form draft, Preview asks before discarding it; cancel keeps Edit and the draft.

In Edit mode, select a score element to show controls for its chord, note, rhythm, TAB, or lyric. You can change chord names; insert or delete chord, melody-note, rhythm, and TAB tokens; edit note groups and inline notes; add or remove notes inside TAB chords; and edit lyrics. Each action updates the GuitarDSL source in one undoable edit. Preview restores the score scroll position and selected source element after a rebuild when the source binding is still valid. When a source location is ambiguous or unsafe to change, Preview explains why and offers navigation to the editor. While a non-identity temporary Capo or Beginner transformation is active, Preview will not switch to Edit and existing Inspector drafts and temporary settings stay unchanged.

- **Practice** shows its 42 px row below Score settings only while enabled; the fixed bottom Compact guide follows score time and keeps four equal-width measure cards visible without horizontal scrolling. At 480 CSS px and narrower, the next chord and square diagram appear above the cards; wider panels place them to the right. Each card shows melody, the selected lyric verse, techniques, chord names, and diagrams. Lyrics stay on one line per measure and use one songwide size based on the shortest melody note. The guide highlights the current lyric syllable and written rhythm slot during playback. Melody and chord diagrams can be toggled separately. The automatic 4/8/16 grid is songwide; a manual grid changes guide marks only. Empty melody or lyric lanes collapse only when that event type is absent from the whole song. The two measure banks crossfade according to the receiving tempo and playback speed; seeking and other direct page changes update immediately.
- **Playback settings** opens a disclosure for **Count-in** and **Metronome**, both off by default.
- **View & Export** opens a disclosure for *Single Page*, *Spread*, *Web*, paper size (A4, A3, A5, B4, B5, Letter), orientation (*Portrait* or *Landscape*), and **📄 Save PDF**. Web mode is one continuous page with manual page breaks shown as a dotted line.
- **? Help** opens this guide. Disclosure panels can be opened by click or keyboard; press Escape to close and return to the trigger.
- Playback uses a physical-modeling acoustic guitar synthesizer for both melody and chord accompaniment. Count-in plays one full measure before playback, including when the score starts with a pickup.

### Chord Progression Suggestions and Audition

**GuitarDSL: Suggest Chord Progression** opens the common Inspector from CodeLens in the active GuitarDSL editor. It starts with four bars and prefers safe replacement; if that is unavailable, it starts with safe append at the end of the score. Choose 4, 8, or 16 bars and replacement or append in the Inspector. Unavailable choices are disabled. Up to five deterministic candidates show the chord sequence, score, and tonal rationale and can be selected by click or keyboard. Candidates come from a fixed catalog and the current key, capo, and melody. Scores are heuristics for comparing candidates. Completions in chord cells can still suggest the next chord.

- You can replace only the chord names in the target range or append chord-only measures at the end of the score. Rhythm, melody, lyrics, comments, and whitespace are preserved. An empty chord cell uses the immediately preceding `@key` for its target key. A range can start after a key change, but any `@key` event inside the replacement range is rejected, even when it repeats the same key. Ranges that cross keys or contain ambiguous harmony are also unavailable. Targets that cannot be resolved safely are unavailable, including repeated measures, multiple chords, explicit chord durations, custom voicings, TAB, and source errors.
- Selecting a candidate only adds source-preserving Decorations in the editor and updates Preview B when that Preview is already open. The A Original / B Candidate Preview is read-only. It does not change the source, document version, or undo history and does not start playback. Use the Inspector's **Play**, **Stop**, **A Original**, **B Candidate**, audition mode, speed, **Apply**, and **Close** controls. Choose a single chord, the full progression, the progression with melody, or the full song. Eight- and sixteen-bar proposals repeat a four-bar pattern two and four times. **Play** starts the selected range directly in the Inspector. If Preview is already playing, that playback stops first; Preview regular playback and Practice can be used again when the audition stops or finishes. Speed ranges from 50% to 150% and remains selected across A/B and candidate switches. Switching candidates, sides, or speed stops current audition audio. Preview retains its regular playback, Practice, and PDF controls.
- Choose **Apply candidate** and confirm to write the candidate in one undoable edit. If the document changes before apply, the edit is cancelled.

### Practice Mode

Turn on **Practice** in the Preview toolbar to show the Practice row below it. Practice changes playback only; it does not edit the GuitarDSL source or its written tempo. Turn it off to remove the row and its keyboard stops.

Practice also opens a fixed Compact guide at the bottom of the Preview. It shows melody, lyrics, vector stroke marks, chord names, and square chord diagrams in performed order, with four measure cards visible together and no horizontal scrolling. At 480 CSS px and narrower, the next-chord area sits above the cards; wider panels place it to the right. Attacks and duration marks stay in one row, while palm-mute labels sit below their arrows. Lyrics use one common font size based on the shortest melody note in the song, and dense cells show the leading text that fits while retaining the full lyric in event data, title, and accessible name. Melody and chord diagrams can be toggled separately. Use **Previous** and **Next** to browse pages without seeking; page order follows repeats and arrangements. The guide crossfades measure banks at the effective tempo and speed, while seeking and loop wrap update immediately. **Auto** scans note values across the song and chooses a shared quarter-, eighth-, or sixteenth-note grid. Manual grid and visibility choices apply only to this Preview and do not change the DSL, sound, or playback position.

- **Speed** ranges from 25% to 200% in 5% steps. The selected speed is remembered by the Preview.
- During playback, the playhead aligns with the score's note and rhythm positions and moves with score time between them.
- **Loop** can repeat the current measure, the contiguous performed measures belonging to the current section, or an A/B range. A section label applies to its written measure and following written measures up to the next section label. Choose **Section** on any measure in a named section. Repetitions that are contiguous in playback order share one range; a same-name section after another section remains separate. **A** records the current playback position and clears B; **B** must be later than A. **Clear** removes the loop and both points. Loop ranges include A and stop before B.
- With **Count-in** enabled, starting Practice playback from a non-zero position plays one measure of count-in using that performed measure's meter and tempo. Count-in follows Practice speed and does not repeat on each loop.
- **Follow** keeps the active measure in view by scrolling the Preview. Scrolling or navigating manually in the Preview turns Follow off. It does not move the source editor's selection or cursor.
- The Command Palette also offers **GuitarDSL: Play / Pause Preview Playback**, **Stop Preview Playback**, **Toggle Practice Mode**, **Set Practice Loop Start (A)**, **Set Practice Loop End (B)**, **Clear Practice Loop**, **Practice Slower** and **Practice Faster**. You can assign your own keybindings to these commands.

At 600 px wide, the transport, Practice, both disclosure buttons, and Help remain visible. On narrow panels the action labels give way to icons with accessible names. In still narrower panels the supplemental action buttons can scroll horizontally; the transport stays in the toolbar.

Measures wrap onto rows automatically (4 per row by default, set with `measures_per_row`). Pages break automatically when a row does not fit, and at every manual `pagebreak` / `---` line. Page 1 shows the full header with chord diagrams. Later pages show a compact running header.

Rows with `tab:` or `tab[1]:` show a conventional six-string TAB staff below any melody and melody lyrics, with a stacked `T` / `A` / `B` clef, broken string lines behind centered fret numbers, and rhythm marks above the staff whose beat anchors align with the fret-number centers. TAB carries its own rhythm, so an implicit slash-rhythm staff is omitted; explicitly authored rhythm is shown when `show_rhythm: true`. TAB and PDF use the same page SVG rendering path.

Treat mel: as vocal and TAB plus visible rhythm as guitar staves. A group with vocal uses an outer bracket; TAB with rhythm and no vocal uses a guitar brace. In a three-staff system the bracket spans all staves while the brace joins only TAB and rhythm. Lyrics attached to TAB do not create a vocal staff. Barlines connect only the gaps, and a hidden implicit rhythm staff under TAB is not counted.

### PDF Export

**📄 Save PDF**, or **GuitarDSL: Export PDF / Print**, writes a vector PDF of exactly what the preview shows, using the selected paper size and orientation. No browser is needed, and fonts are bundled, so output does not depend on your installed fonts. Printing is done from the saved PDF.

### Importing and Exporting Guitar Pro Files

Use **GuitarDSL: Import Guitar Pro 7/8** in the Command Palette to open a supported `.gp` file as a new untitled GuitarDSL document. If more than one guitar track is supported, choose the track to import. The source file is not changed.

After choosing a track, select **Faithful import** (the default) or **Optimize for chord strumming**. Faithful import keeps the existing conversion and preserves TAB and pitches. Optimization converts a whole eligible score to chord symbols and exact-duration rhythm slashes while keeping rests and measure structure. It omits repeated generated chord names when the harmony stays the same, preserves source-authored chord labels, and leaves empty or chord-only measures without adding rhythm attacks.

Import supports GP7/GP8 `.gp` files with one selected six-string guitar track, one staff, and the supported voice. Unsupported musical meaning in the selected track stops the import. Other tracks, audio, sound settings, and display layout can be omitted only under the command's reported loss policy.

If optimization is unavailable, or its output cannot be serialized or validated after parsing, the command explains why and lets you switch explicitly to faithful import or cancel. The fallback reuses the already imported score. Before creating the document, it shows one summary of omitted TAB pitches, voicings, and fingering, inferred chords, and display or supported lyric changes. A document is created only when the selected GuitarDSL output validates successfully.

Section titles and double barlines are preserved. A separate Section display letter is reported as a loss. Free-time bars, master-bar fermatas, and multiple score views with conflicting notation flags stop the import instead of being guessed.

**GuitarDSL: Export Guitar Pro 7** saves the current GuitarDSL document as a GP7 `.gp` file. An untitled document created by import can be exported before saving it. Run the command from the Command Palette or the Explorer context menu; there is no export button in the editor's top-right toolbar. Before saving, the extension checks the supported scope and reports information that would be lost. It does not overwrite an existing file. GP8 8.1.5 native checks opened, displayed, re-saved, and re-imported the self-authored contract fixtures with matching score meaning. Native GP7-app compatibility has not been tested; automated GP7-format import/export checks are included.

### Chord Diagrams and the Chord Diagram Editor

Every chord used in the score is drawn as a fretboard diagram in the header. The shape comes from a `chord` definition in the file if one exists, otherwise from the built-in library. A slash chord without its own library shape, such as `F/A`, is drawn with the shape of its upper chord (`F`); `G/B` and `D/F#` have their own shapes. With a non-Standard tuning, only preset shapes that sound as the requested chord are shown. Frets are relative to the capo, and capo playability and Beginner Mode use the same tuning and shape. Chord-name suggestions in the diagram editor also use the score's tuning. You can keep several voicings of the same chord with labels, such as `C@barre`.

**GuitarDSL: Edit Chord Diagram** opens a visual editor. Start it from:

- the **Edit Diagram** CodeLens above a `chord` line,
- a click on a diagram in the preview, or
- the Command Palette.

In the editor, pick a preset, click frets, open and mute strings, and set finger numbers, barres and the start fret. It suggests chord names from the sounding notes. Saving inserts or replaces the `chord` line as an undoable edit.

### Capo and Playability

Open the Preview's native Capo list to compare each position's score and localized level; ★ marks the recommended option. Options start with the number only, since the adjacent label already says Capo. While the list is closed, the selected field shows only the number so it does not overlap nearby controls. Unsupported positions stay visible but disabled, and a missing score or level is shown as **Not available** in the open list.

Use the Preview's always-visible **Score settings** row to select a capo, see the current Playability score and level, and toggle Beginner mode directly. The score is shown with text and color: green for Very easy/Easy, ochre for Moderate, and red for Hard/Very hard; unavailable is neutral and is never shown as zero. At 840 CSS px and wider, barre policy, automatic/fixed capo selection, and Inspector links also appear in the row. When Beginner substitutions or a capo warning are present, use the details button in that row to read them; at narrower widths, open **More** for the same information. For a full comparison, open the shared Inspector with **GuitarDSL: Edit Score Settings** or **GuitarDSL: Edit Capo / Playability**. Using the current tuning, the chords are rewritten so they sound the same. `tuning`, `key` and melody remain unchanged. The Inspector shows every capo candidate and marks the easiest position as *★ Recommended*. **Apply to DSL** in the Inspector writes the change to the file in one undoable edit. For a score with TAB, capo changes that would rewrite the source are reported as unsupported until a TAB-aware transform is available.

### Beginner Mode

Turn Beginner mode on directly from the Preview's **Score settings** row to start with barre chords forbidden and the recommended capo selected automatically. At 840 CSS px and wider, change the barre policy and choose an automatic or fixed capo in the row; at narrower widths, open **More**. The Capo / Playability detail link opens the Inspector's matching section; the Beginner detail link opens **Beginner Mode**. Use that section for a full comparison of capo positions and simpler chords, for example `F → Fmaj7` or `G7 → G`. The key and melody's sounding pitches do not change. The Preview and PDF use the same temporary effective score; turning Beginner mode off restores the source score. **Apply to DSL** is available in the Inspector and writes the change in one undoable edit. Beginner transforms are unsupported for scores with TAB until they can preserve explicit string/fret positions.

### Score Settings

**GuitarDSL: Edit Score Settings** opens the shared Inspector for the whole song with three sections:

- **Capo / Playability**: every capo position with its score, the recommendation, and the chord mapping.
- **Beginner Mode**: the settings and chord substitutions described above.
- **Transpose**: transposes the whole song by −11 to +11 semitones or to a target key. This changes the sounding key, melody and chords. The capo can stay the same, follow the recommendation, or be set to a value you choose.

Selecting a Capo or Beginner candidate temporarily compares it in an already-open Preview for the same document. The Preview's own Temporary Score Settings also change these transient selections; those independent actions take priority over an open Inspector draft. These actions do not open Preview or edit the DSL. If you open Preview yourself while Score Settings is still open, the current draft appears there; closing Score Settings restores the Preview state from just before it opened unless an independent Preview action replaced it. Transpose does not change Preview before Apply. **Apply to DSL** asks for confirmation, then applies the selected result as one undoable edit. **GuitarDSL: Edit Capo / Playability** opens the same Inspector at the capo section. For a score with TAB, source-changing capo and transpose operations are reported as unsupported; the transform does not partially rewrite the document.

### Change Accompaniment Pattern

**GuitarDSL: Change Accompaniment Pattern (Strumming / Arpeggio)** replaces the rhythm of the measures with one of 58 strumming and arpeggio patterns. Start it from:

- the **Change Pattern [section]** CodeLens above a section heading, or
- the Command Palette, where you first choose the whole score or one section.

You choose in two steps. First pick a category that fits the meter: 8-beat, 16-beat, Shuffle, Arpeggio and so on for 4/4, or 3/4 Waltz, 6/8, 12/8 and so on for other meters. Then pick a pattern. Patterns are grouped by style: Pop / J-POP, Rock / Punk / Metal, Funk and others. When the current rhythm is already a catalog pattern, **Close to the current pattern** appears first.

- Only the rhythm changes. Chords, lyrics, melody, comments and `%` stay as they are, and so do pickup measures.
- A score with mixed meters cannot take one pattern for the whole score. Choose a section instead.
- Measures are left alone when a change would alter the meaning of a `%`, or when they contain inline notes.
- The change is a single undoable edit.

### Local Audio Transcription (Experimental)

**GuitarDSL: Transcribe Local Audio (Experimental)** analyzes a WAV file on your computer, with no network and no API key. It estimates key, BPM, chords and strum positions, then opens the result as a new unsaved document. Down and up strokes are guessed from their position in the beat, and the output is 4/4 only. Treat the result as a rough draft. Details of the analysis are written to the **GuitarDSL Audio MIR** output channel. This feature is **experimental** and works only in desktop VS Code on local files.

### AI Integration (VS Code Agent / Chat)

On VS Code 1.109 or later, you can work with GuitarDSL from VS Code's built-in Agent / Chat. This is optional. Everything else works the same without AI. The extension itself never calls an AI model. The model and chat you use come from your VS Code setup.

- **Language knowledge:** the `guitardsl-language` Skill lets the Agent read only the parts of the GuitarDSL language specification it needs. When you edit `.guitardsl` / `.gdsl` files, instructions apply automatically: do not invent syntax, and validate after editing. They also apply when you ask for a new song before any GuitarDSL file exists.
- **Creating a new song:** when you ask for a new song, the Agent does not reuse an existing GuitarDSL file as the output. It creates a new GuitarDSL document and validates, analyzes and adds accompaniment to that document only. For GuitarDSL notation it uses the language specification and accompaniment guide bundled with the extension. It does not infer notation from existing scores or samples; it reads a specific existing GuitarDSL file or sample only if you explicitly name it as a reference or template. When you ask the Agent for a complete new song, it first writes the musical structure (sections, chords, melody, lyrics) without strumming. It validates that draft, analyzes it with `#guitardslAccompaniment`, and adds the accompaniment for all sections at once with `#guitardslApplyAccompaniment`. Then it validates the result. In ordinary new-song creation the Agent decides only the rough strength and playing style of each section; the extension chooses the actual accompaniment patterns. The Agent does not write the down / up strokes itself. If the accompaniment tools cannot run, the draft stays as it is and the Agent tells you the accompaniment is not done. You can still write rhythm notation by hand as usual.
- **Tools:** reference them in a prompt with `#`.
  - `#guitardslValidate` checks the score for errors and does not change the file.
  - `#guitardslPlayability` analyzes playability at each capo position and does not change the file.
  - `#guitardslApplyCapo` changes the capo.
  - `#guitardslApplyBeginner` applies Beginner Mode.
  - `#guitardslTranspose` transposes the sounding music.
  - `#guitardslAccompaniment` analyzes the sections, meters, current accompaniment and available patterns. It does not change the file.
  - `#guitardslApplyAccompaniment` adds accompaniment section by section. Use it for requests like "keep the verse quiet and give the chorus a strong 8-beat" or "push the chorus a little". The model decides the style. The extension gets the down / up strokes, beat counts and chord changes right. It can also shape section transitions and the ending of the song around where the vocal ends.
- **Tools that change the file** ask you to confirm the file and the operation first. They use the same calculation as **Apply to DSL** in the preview and write one undoable edit. If a change cannot be applied, the file is left unchanged. Changes to the same file run one at a time.
- Tools that change the file edit only the file the Agent names (by path or URI). Nothing other than the file shown in the confirmation is changed, and switching to another file after confirming does not change the target. Unsaved untitled files can be targeted too.
- Without a file, the validation and analysis tools choose the target the same way as commands: the active editor, then visible editors, then the last used or any open GuitarDSL file.

### Score Events and Advanced Notation

You can change key, tempo, time signature, feel and ottava in the middle of a song, and add dynamics, rehearsal marks and text. Techniques such as hammer-ons, slides, bends, grace notes, slurs, palm mutes and let ring are also drawn. These are **notation only**: the extension draws them on the score. It does not play audio.

## GuitarDSL Language

GuitarDSL is line-based. Blank lines are ignored. Comment text from `#` to the end of the line is ignored where the current syntax recognizes a comment marker, either on a whole line or at the end of a line. A document usually has a **header** (song information) followed by the **score** (section headings and measure lines).

### Headers

Headers are written as `key: value`. Header names are case-insensitive.

In metadata values, the first `#` starts a comment when it is the first character of the value or follows a space or tab. The separator whitespace is excluded from the value, while a `#` attached directly to text remains part of it (`key: F# # note` has value `F#`; `title: Song#1` stays `Song#1`; `title: Song #1` has value `Song`).

```guitardsl
title: Wind Compass
artist: GuitarDSL Original
tuning: DADGAD
capo: 2
key: D
bpm: 104
time: 4/4
```

| Header | Meaning |
|---|---|
| `title`, `artist` | Shown at the top of page 1 |
| `capo` | Capo fret (0–12 for capo tools). Chord names are the **shapes you play**. |
| `tuning` | Guitar tuning: `Standard`, `Drop D`, `DADGAD`, `Open G`, `Open D`, or six space-separated pitches from the 6th string to the 1st (for example, `D2 A2 D3 G3 A3 D4`). Defaults to `Standard`. |
| `key` (`original_key`) | The **sounding** key. It sets the melody key signature. |
| `bpm` (`tempo`) | Tempo shown in the header |
| `time`, `feel`, `pickup` | Starting time signature, feel (`straight` / `swing` / `shuffle`) and pickup length |
| `measures_per_row` | Measures per row, 1–8 (default 4) |
| `show_rhythm` | `false` hides the rhythm staff where there is a melody; TAB keeps its own rhythm |
| `chord_size`, `lyric_size`, `title_size`, `section_size`, `font_size` | Text sizes |

### Section Arrangement and Per-Occurrence Lyrics

Put one `arrangement { ... }` block after the headers and before the score body to list existing section headings in performed order. You do not rewrite or copy the measures.

```guitardsl
arrangement {
  Intro
  Verse
  Chorus x2
  Verse(lyr=2)
}

[Intro]
| C |
[Verse]
| Am | F |
mel: | a4/1 | g4/1 |
lyr: dawn light
lyr: rain night
[Chorus]
| G |
```

Names must exactly match their headings, including case and spaces. Reference a heading with spaces as `[Verse A]`. `x2` performs the section twice. When `lyr=` is omitted, each occurrence of the same section selects the next verse. `Verse(lyr=2)` selects verse 2 for that occurrence only; the written `lyr:` lines and score display stay as written. An arrangement cannot be combined with explicit repeats, voltas, or navigation marks such as D.C. and D.S.

### Sections, Measures and Barlines

A line like `[Intro]` or `[Chorus]` labels the next measure. A line containing `|` is a measure line. You can put the chord and rhythm in one cell, or in a chord cell followed by a rhythm cell. A line never continues on the next line:

```guitardsl
[Intro]
| C 4.d 4.d 4.d 4.d | G 4.d 4.d 4.d 4.d |
| Am | 4.d 4.d 4.d 4.d |
```

Use `N.C.` to mark a measure with no chord. `| N.C. |` creates no implicit rhythm or note/lyric slot. Add explicit rhythm or notes in the same cell when needed, for example `| N.C. 4.d 4.d 4.d 4.d |`.

Barlines and navigation marks:

- `|` normal barline, `|:` and `:|` repeats, `||` double barline, `|]` final barline. A `:|` with no unmatched `|:` uses an implicit repeat starting at the nearest preceding section heading or the start of the score. Its notation warning is checked separately from play-order resolution.
- `[1.]`, `[2.]` and other volta labels select repeat passes. Lists and ranges are supported, for example `[1,3-4.]`. Put the label on the first measure of an ending segment; following unbracketed measures stay in that ending through its `:|` and are skipped on passes that do not match. A next labeled ending directly after the closing repeat end shares the same repeat. An unbracketed measure between closed endings, a new repeat start, or a section heading ends that sharing; a page break does not.
- Page breaks affect display only; they do not change play-order resolution or volta sharing. The `repeatEndWithoutStart` warning is checked separately; whether it is suppressed also depends on page boundaries.
- `Segno`, `Coda`, `to Coda`, `D.S.`, `D.C.` and `Fine` mark play-order jumps or endings. A score may have at most one `D.C.` or `D.S.`, and a used jump must have a unique destination.
- `%` repeats the previous measure. If you leave out the chord, the previous chord is kept.

These marks resolve the order of written measures without changing their display order. GuitarDSL does not play audio.

### Chords

Chord names follow the pattern root + quality + optional bass, for example `C`, `Am7`, `Fmaj7`, `Gsus4`, `Cadd9`, `D/F#`.

- Several chords in one chord cell share the measure evenly: `| C G | ... |`.
- Give a length in beats with `:`, or as a note value with `/`: `C:3 G:1`, `C/2+8 G/4.`, `G/B/2`.
- Inline chords change at their position in the rhythm: `| C 4.d 4.d G 4.d 4.d |`.

#### Chord Definitions

Use `chord` lines to define diagram shapes. Frets are listed from the 6th string to the 1st: `x` = muted, `0` = open at the capo, and a number = frets relative to the capo. For example, with `capo: 2`, `0` means the physical 2nd fret. Fretted notes can reach physical fret 24, including the capo. Add `@label` to keep several voicings. Invalid definition rows are ignored and do not block a later valid row with the same key. If multiple valid definitions use the same key, the first is used.

```guitardsl
chord C       = x32010
chord C@barre = x35553 fingers:-13331 barre:3
chord C@high  = x,x,10,9,8,8 fingers:--4312

[Intro]
| C@barre:2 C@high:2 | 4.d 4.d 4.d 4.d |
```

Options: `base:<fret>`, `fingers:<6 characters>` (`-`, `1`–`4`, `T`), `barre:<fret>` or `barre:<fret>:<string>-<string>`.

### Rhythm and Strokes

A rhythm token is a note value plus optional `.`-separated modifiers:

| Token | Meaning |
|---|---|
| `1` `2` `4` `8` `16` (also `w` `h` `q`) | Whole, half, quarter, eighth, sixteenth |
| `8t` `4t` `16t` | Triplets |
| `8{5:4}` | General tuplet (5 in the time of 4) |
| `4+8` | Added lengths, drawn tied (use this for dotted values) |
| `r4`, `r8`, … | Rests |

Modifiers: `d` down stroke, `u` up stroke, `a` accent, `g` / `ghost` ghost brush, `b` brush alias, `t` tie, `arp` arpeggio, `m` mute, `s1`–`s6` pick one physical string, `pm` palm mute, `lr` let ring, `stacc`, `ten`, `fermata`, `vib`, `breath`. For example, `16.d.a` is an accented sixteenth down stroke.

`.b` plays a short non-harmonic brush sound. `.m` stops active accompaniment voices and cannot be combined with another modifier; a rest does not mute. Use only one `.sN`, optionally with `.a`. A muted string or unresolved chord form is an error and never falls back to another string or a full chord. Unknown modifiers are errors too.

```guitardsl
| C | 8.d.b 8.u.b 8.m r8 8.s5 8.s3.a r4 |
```

The practice guide chooses one subdivision for the whole song: sixteenth notes anywhere make every measure use sixteenths; otherwise songs that need eighth notes use eighths throughout. TAB note values count only in measures without explicit rhythm.

In the technique row, `〜` marks later slots held by a note value or a valid rhythm tie; a tie continuation does not attack again. `.m` is shown as `・`, and rests remain value-specific rests such as `r8`. Mutes and rests do not create continuation marks, and brushes or staccato do not imply sustain. A directionless attack uses a neutral mark. These are guide symbols, not new tokens or automatic empty strokes.

Use `.t` or `.tie` on a slash token to sustain into the immediately following slash token when their times touch. A score tie must keep the same chord name and voicing label from the source attack through the continuation duration; a chord change anywhere in that held span invalidates the tie. A `4+8.t` tie is drawn from the compound token's last head, while chord validation starts at the token's first attack. Rhythm-only templates may tie two chordless slash tokens structurally; a score tie with chord information missing on only one side is invalid. The continuation cannot be a rest, ghost, pitched note, down stroke, up stroke, accent, or arpeggio. Ties may cross an adjacent barline; they cannot cross a `let` fragment boundary or `%` repeat. Playback holds one attack for the whole tie and uses each measure's tempo to calculate its duration. If a Practice loop starts on a continuation, playback attacks at the loop start.

```guitardsl
| C | 8.d 16.d 16.u 8.d 8.u 4.d.a r4 |
| G | 8t.d 8t.u 8t.d 4.d 4+8.d 8.u |
```

A measure with no rhythm gets a default pattern. The beats in a measure must add up to its time signature, or you get a warning.

### Lyrics

Put `"..."` inside a measure to write lyrics under it. TAB uses the same syntax. Each measure accepts one lyric without consuming beats. Legacy `l:` and `~"..."` lyric forms are unsupported.

```guitardsl
| C | 8.d 8.u 4.d 8.d 8.u 4.d "walking in the morning light" |
```

### Page Breaks

A line with only `---` or `pagebreak` starts a new page.

### Melody and Note-Level Lyrics

A `mel:` line gives the melody for the measures above it, one cell per measure. Notes are lowercase note name + optional `#`/`b` + octave + length, for example `e4/8`, `f#4/4`, `bb3/2`, `a4/4.`, `r/8` (rest), and `g4/2~` (tied). Within a line, octave and length carry over from the previous note.

A `lyr:` line after `mel:` assigns one syllable per sung note. `_` extends the previous syllable, `*` skips a note, and a trailing `-` joins parts of a word. Add another `lyr:` line for each extra verse.

```guitardsl
key: C
| C | 8.d 8.u 4.d 8.d 8.u 4.d |
| G | % |
mel: | r/8 e4/8 e g a g e d | d4/8 d e d c/4 r/4 |
lyr: | the morn- ing light is shin- ing | on the road a- head |
```

Techniques go in braces after the length: `{hammer}`, `{pull}`, `{slide}`, `{gliss}`, `{bend:1}`, `{vibrato}`, `{staccato}`, `{tenuto}`, `{fermata}`, `{breath}`, `{grace}`, `{slur-start}`, `{slur-end}`, `{pm}`, `{let-ring}`.

### Guitar TAB

Use `tab:` (or `tab[1]:`) to write guitar positions directly. TAB is independent of `mel:`; you can use either staff or both. String 1 is the highest string and string 6 is the lowest. Frets are relative to the capo, so `0` is the capo position. Tuning and capo determine sounding pitches through the score's guitar model.

```guitardsl
tuning: Drop D
capo: 2
| D | G | A | D |
tab: | 6f0/4 6f2 5f0 5f2 | [6f3,5f2,4f0]/4 6x/4 r/2 | 3f5{hammer}/8 3f7 2f5{bend(amount=1)}/2 1f0/4 | 6f0~/2 6f0/2 |
lyr: | low down open up | chord hit | rise then bend now | hold |
```

- A note is `<string>f<fret>` (`2f5`); `6x` is a dead note. A chord such as `[6f3,5f2,4f0]` attacks several strings together. A rest is `r`. Each string may appear at most once in a chord.
- The first beat in each `tab:` line needs a duration such as `/4`, `/8`, `/2`, or `/1`. Later beats inherit the previous beat's duration, including chords and rests. TAB uses the same dotted and tuplet duration syntax as the rest of GuitarDSL.
- Put note effects directly after a TAB note: `{hammer}`, `{pull}`, `{slide}`, `{gliss}`, `{bend(amount=1)}`, `{vibrato}`, `{pm}`, `{let-ring}`. Put beat effects after the duration with `!{...}`, for example `[6f3,5f2]/4!{pm}`. Note effects are `hammer`, `pull`, `slide`, `gliss`, `bend(amount=number)`, `vibrato`, `pm`, and `let-ring`; beat effects are `pm` and `let-ring`.
- Put `~` after an individual note to tie that string to the same fret in the next sounding beat, for example `[6f3~,5f2]/2`. Connections such as hammer and pull target the next TAB beat on the same string.
- `let` fragments can hold TAB sequences and `$name` reuses them. Each fragment has its own duration inheritance; ties and connections started inside it must finish there. In a TAB measure cell, `%` repeats the previous TAB measure. Consecutive `lyr:` lines after TAB add verses; one chord or attacked beat takes one lyric slot, while rests and tie-only beats take none.
- `tab[2]:`, `tab[3]:`, and `tab[4]:` are reserved and unsupported in this release. The current subset does not include advanced Guitar Pro 8 effects. Capo, transpose, and beginner-mode source transforms report TAB as unsupported until TAB-aware transforms are defined; editing `capo:` or `tuning:` in the source remains valid.

When a row contains TAB, it uses a modern six-line profile with equal string lines, a stacked `T` / `A` / `B` clef, and a time signature inside the staff prefix. Ten-point semibold fret marks sit centered on their lines, which are masked behind each number. Rhythm stems and beams sit above TAB; whole notes have no stem, half notes have a short stem, quarters have a normal stem, and shorter values use flags or beams. Standard rests, barlines and repeat signs are shown. Adjacent beat-scope P.M. and let-ring effects use a continuous dashed span. TAB is rendered below melody and its lyrics when present. TAB carries its own rhythm. An implicit slash-rhythm staff is suppressed; an explicitly authored rhythm staff can still be shown with `show_rhythm: true`. PDF uses the same page rendering as Preview.

TAB-only measures without explicit rhythm use their TAB note values for the whole-song practice grid. When explicit rhythm and TAB share a measure, rhythm takes priority so the TAB values are not counted twice.

### Key Signature and Display Options

The `key:` header sets the melody key signature, for example `C`, `G`, `Bb`, `F#m`. Melody is always written at the real pitch. With `show_rhythm: false`, measures that have a melody show only the melody staff.

### Score Events

Lines starting with `@` change something from the **next** measure on, or add a mark to it:

```guitardsl
key: C
bpm: 120
| C | G |
@key: D
@tempo: 132
@dynamic: f
| D | A |
@time: 7/8(2+2+3)
@mark: B
| Em | 8.d 8.u 8.d 8.u 8.d 8.u 8.d |
```

Events: `@key:`, `@tempo:` (a number, `rit.`, `accel.`, `a tempo`, `tempo primo`), `@time:`, `@feel:`, `@dynamic:`, `@mark:`, `@text:` and `@ottava:` (`8va`, `8vb`, `off`). Numeric `@tempo:` values change Preview playback from that measure; `tempo primo` restores the header `bpm:`. `rit.`, `accel.`, `a tempo` and `feel` remain display-only and do not change playback timing. Dynamics and ottava affect notation only.

The practice guide scans every written measure. Explicit rhythm, resolved `%` repeats and used `let` rhythms count; melody, BPM and unused `let` definitions do not make the grid denser. Any sixteenth note selects sixteenths for the whole song; otherwise a song that needs eighths uses eighths throughout, and other songs use quarters.

### Reusable Fragments (`let`)

Name a rhythm or note sequence with `let`, then reuse it with `$name` in a measure cell or `mel:` cell. Definitions can appear anywhere in the file.

```guitardsl
let groove = 8.d 8.u 4.d 8.d 8.u 4.d
let riff = e4/8 g a g
[Verse]
| C | $groove |
| G | $groove |
mel: | $riff $riff | c5/2 r/2 |
```

- The first note of a definition must spell out its octave and length (`let riff = e4/8 g`).
- A reference neither takes nor passes on octave or length from the notes around it.
- `%` cannot be used inside a definition, and definitions cannot refer to themselves in a loop.

Used rhythm fragments contribute their expanded note values to the whole-song practice grid. Unused definitions do not change it.

### Note Groups (Simultaneous Notes)

Write notes that sound together in square brackets with one shared length: `[c4,e4,g4]/4`. Each note needs its own octave. Group-level techniques such as `{staccato}` are allowed. A trailing `~` ties the whole group to the next group with the same pitches; it does not tie just one member. Hammer-ons, slides, bends and slurs are not supported on groups.

```guitardsl
| C | [c4,e4,g4]/4 [c4,eb4,g4]/8 8.u 4.d [c4,e4,g4]/4{staccato} |
| C | G |
mel: | [c4,e4,g4]/2 [d4,f4,a4]/2 | [c4,e4,g4]/4~ [c4,e4,g4]/4 r/2 |
```

### Rendering and Layout

Each row has a treble clef, and the first row shows the time signature. Chord names sit above the staff, stroke marks above the slashes, and lyrics below. A key or time-signature change starts a new row. The complete rules are in the GuitarDSL syntax specification (`docs/specs/guitardsl-syntax.md` in the source repository).

Treat mel: as vocal and TAB plus visible rhythm as guitar staves. A vocal group has an outer bracket; TAB plus rhythm without vocal has a guitar brace. In a three-staff system, the outer bracket spans all staves and the inner brace joins only TAB and rhythm. TAB lyrics do not change a staff's role. Barlines connect only the gaps between staves, and a hidden implicit rhythm staff under TAB does not count.

## Troubleshooting

### Squiggles and the Problems Panel

GuitarDSL checks your file as you type.

- **Errors** mean a line or token is ignored, for example an unknown score event or an invalid chord definition.
- **Warnings** mean the score still renders but probably not as intended, for example a measure whose beats do not add up.

Hover over a squiggle or open the **Problems** panel to read the message. Common causes:

| Message is about… | What to check |
|---|---|
| Measure length | The rhythm or notes in the measure must add up to the time signature (4 beats in 4/4). Remember that dotted rhythm tokens are written `4+8`, not `4.`. |
| Uppercase note name | Melody notes are lowercase (`e4/8`). Uppercase letters are chord names. |
| First note of `mel:` | The first note on each `mel:` line, and in each `let` definition, needs both octave and length (`e4/8`). |
| Too many `mel:` cells | There are more melody cells than measures without a melody above them in the same section. |
| Syllable count | The number of `lyr:` syllables does not match the sung notes. Use `_` to extend a syllable and `*` to skip a note. |
| `"..."` together with a melody | A measure with a melody uses `lyr:` lyrics, so `"..."` is not drawn there. |
| Tuning | Write `tuning:` once in the header. Use a known preset or six octave-qualified pitches, separated by spaces, from the 6th string to the 1st (for example, `D2 A2 D3 G3 A3 D4`). |
| Chord definition | Write six fret values from the 6th string to the 1st. Numbers are relative to the capo; fretted notes must stay within 5 frets of the start fret and at or below physical fret 24, including the capo. Invalid rows are ignored and do not reserve a chord name; among valid duplicates, the first is used. |
| Unknown `@label` | `C@x` is used but no `chord C@x = ...` exists. The plain `C` shape is drawn instead. |
| `let` / `$name` | Undefined names, circular references, `%` inside a definition, or a fragment used where it is not allowed (for example, rhythm tokens in `mel:`). |
| Note groups | Each note in `[...]` needs an octave, there are no spaces inside the brackets, and a length is required after `]`. Group ties must continue into the same pitch group; mixed single/group ties are invalid. |
| Unrecognized token | A measure can hold only chords, rhythm tokens, notes, `$name`, `%`, volta brackets, navigation marks and `"..."`. Use `lyr:` for syllables and `"..."` for measure lyrics. Legacy `l:` is unsupported. |
| Continuation line | A `mel:` / `lyr:` line cannot continue on an indented `\| ... \|` line (that line is not read as measures). Put it on one line, or start each line with `mel:` / `lyr:`. |
| `:\|` without `\|:` | Write `\|:` at the start of the passage to repeat. |

### The Preview Looks Wrong or Does Not Change

- The preview draws what it can. Ignored lines (errors) simply do not appear, so fix the problems listed in the Problems panel first.
- The preview follows the active GuitarDSL editor. If you switched files, the preview switches too.
- If you changed the capo or turned on Beginner Mode in the capo bar, the preview shows a modified version of your file. Your file itself does not change until you choose **Apply to DSL**. When an edit makes the change impossible, the preview goes back to your file and shows a warning.

### PDF Export Fails

When the PDF cannot be written, an error message is shown and no partial file is left behind. Check that the target folder is writable and that the file is not open in another program. The PDF always matches the current preview, including a temporary capo or Beginner Mode.

### Capo, Beginner Mode or Transpose Cannot Be Applied

These tools show a reason when a change is not possible. Common reasons:

- The DSL has errors.
- `capo:` is not an integer from 0 to 12.
- A labeled chord such as `C@label` is used.
- A transposed chord name would collide with a `chord` definition.
- A melody note would leave octaves 0–9.

Chord definitions that may become unused are reported but never deleted.

### Local Audio Transcription (Experimental)

- The input must be an uncompressed integer PCM WAV file: 16 or 24 bit, mono or stereo, 44.1 or 48 kHz, up to 128 MiB and 15 minutes long. MP3, AAC, M4A and FLAC are not supported.
- It runs only in desktop VS Code on local files. It does not work in vscode.dev or remote windows.
- Only one analysis can run at a time. Cancel it from the progress notification.
- If no stable beat or no complete measure is found, no document is created. See the **GuitarDSL Audio MIR** output channel for details.
- Results are an experimental draft. Check chords and strokes by ear.

### About Playback

GuitarDSL draws scores. It does not play them. Tempo, dynamics and other score events are shown as notation only.

## Command Reference

Run these from the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`). This list is generated from `package.json`.

| Command | ID |
|---|---|
| GuitarDSL: Open Preview to the Side | `guitardsl.showPreview` |
| GuitarDSL: Open Inspector | `guitardsl.openInspector` |
| GuitarDSL: Toggle Preview Editing | `guitardsl.togglePreviewEditMode` |
| GuitarDSL: Manage let Variables | `guitardsl.showVariables` |
| GuitarDSL: Export PDF / Print | `guitardsl.exportPdf` |
| GuitarDSL: Import Guitar Pro 7/8 | `guitardsl.importGuitarPro` |
| GuitarDSL: Export Guitar Pro 7 | `guitardsl.exportGuitarPro` |
| GuitarDSL: Edit Chord Diagram | `guitardsl.editChordDiagram` |
| GuitarDSL: Edit Score Settings | `guitardsl.editScoreSettings` |
| GuitarDSL: Edit Capo / Playability | `guitardsl.editCapo` |
| GuitarDSL: Transcribe Local Audio (Experimental) | `guitardsl.transcribeAudio` |
| GuitarDSL: Change Accompaniment Pattern (Strumming / Arpeggio) | `guitardsl.applyStrummingPattern` |
| GuitarDSL: Open Help | `guitardsl.openHelp` |
| GuitarDSL: Open Tutorial | `guitardsl.openTutorial` |
| GuitarDSL: Open Learning Center | `guitardsl.openLearningCenter` |
| GuitarDSL: New from Template | `guitardsl.newDocumentFromTemplate` |
| GuitarDSL: Open Sample | `guitardsl.openSample` |
| GuitarDSL: Play / Pause Preview Playback | `guitardsl.playback.togglePlayPause` |
| GuitarDSL: Stop Preview Playback | `guitardsl.playback.stop` |
| GuitarDSL: Toggle Practice Mode | `guitardsl.practice.toggle` |
| GuitarDSL: Set Practice Loop Start (A) | `guitardsl.practice.setLoopStart` |
| GuitarDSL: Set Practice Loop End (B) | `guitardsl.practice.setLoopEnd` |
| GuitarDSL: Clear Practice Loop | `guitardsl.practice.clearLoop` |
| GuitarDSL: Practice Slower | `guitardsl.practice.slower` |
| GuitarDSL: Practice Faster | `guitardsl.practice.faster` |
| GuitarDSL: Suggest Chord Progression | `guitardsl.suggestChordProgression` |
| GuitarDSL: Choose Progression Candidate | `guitardsl.progression.chooseCandidate` |
| GuitarDSL: Play Progression Candidate | `guitardsl.progression.play` |
| GuitarDSL: Stop Progression Audition | `guitardsl.progression.stop` |
| GuitarDSL: Show Original (A) | `guitardsl.progression.showOriginal` |
| GuitarDSL: Show Candidate (B) | `guitardsl.progression.showCandidate` |
| GuitarDSL: Apply Progression Candidate | `guitardsl.progression.apply` |
| GuitarDSL: Close Progression Assistant | `guitardsl.progression.close` |

## Settings Reference

Change these in VS Code Settings (`Ctrl+,` / `Cmd+,`). This list is generated from `package.json`.

| Setting | Type | Default | Description |
|---|---|---|---|
| `guitardsl.expandPageBreakRepeats` | `boolean` | `true` | Automatically expand measure repeat symbols (%) when they appear at the start of a page. |
