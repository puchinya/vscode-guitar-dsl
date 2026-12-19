# Learning content authoring guide

This directory contains the structured source catalog for the shared learning package. The catalog describes stable IDs, localized metadata, references, and relationships. Keep lesson prose in `docs/tutorials/{ja,en}/`, and complete executable GuitarDSL documents in `docs/tutorials/fixtures/` or the existing curated `samples/` directory. The generated runtime package is `packages/learning/`; do not hand-edit its generated catalog.

## Source ownership

- `docs/help/` remains the authored source for built-in Markdown Help. `docs/help/help-manifest.json` owns page order, syntax coverage, reviewed source digests, and each page's stable learning topic IDs and search keywords.
- `docs/learning/catalog.json` owns courses, lessons, steps, examples, samples, and cross references. Array order is display order; it is not an identifier.
- `docs/tutorials/ja/<lesson-id>/<step-id>.md` and `docs/tutorials/en/<lesson-id>/<step-id>.md` own localized step prose. Both files are required for every step.
- Complete DSL examples live in `.guitardsl` files, not inside generated TypeScript or localized UI bundles. Use a short fenced `text` snippet only when it is not a complete parseable document.
- Existing Markdown Help and VSIX assets remain compatible. This package adds structured learning data without moving or duplicating the Help source of truth.

## IDs, locales, and references

Use lowercase stable IDs matching `^[a-z][a-z0-9-]*$`, unique within each entity kind. Do not derive IDs from translated titles or array positions. Japanese and English topic headings must have the same topic IDs, order, parent hierarchy, and spec references. A renamed title or reordered list must not rename an ID.

Each lesson, example, and sample has at least one `specRefs` entry:

```json
{
  "source": "syntax",
  "section": "18",
  "reviewedSourceSha256": "<digest copied from docs/help/help-manifest.json>"
}
```

Use the existing `sources` keys and reviewed digest from `docs/help/help-manifest.json`. Never calculate or refresh a digest without reviewing the changed spec section and all affected Japanese and English content. A changed digest must make the learning check name the affected IDs and locale files for review.

All user-facing strings have both `ja` and `en` values. Omit optional properties when unused; do not use `null`, unknown properties, empty localized values, duplicate references, or unresolved IDs. Lesson minutes and exercise counts are positive integers. A lesson belongs to exactly one course.

## Catalog shape

The schema version is `1`. Unknown versions and fields fail validation. The catalog contains these ordered collections and maps:

```text
Course:  id, title, description, level, lessonIds
Lesson:  id, title, description, objectives, minutes, specRefs, topicIds, steps
Step:    id, title, exampleIds, optional snippetPath, optional exercise
Exercise: starterExampleId, solutionExampleId, hint, explanation, checks
Example: id, title, description, sourcePath, specRefs,
         expectedDiagnostics, render, playback
Sample:  id, title, description, category, level, exampleId,
         topicIds, specRefs, rights
```

Levels are `beginner`, `intermediate`, or `advanced`. Sample categories are `chords`, `accompaniment`, `ballad`, `lead-sheet`, `solo-tab`, `jazz`, `odd-meter`, `advanced`, and `notation-catalog`. Rights require a license and attribution. Do not claim a license that is not supported by the repository's source and provenance; report unresolved rights instead of guessing.

`topicExamples` and `topicLessons` map Help topic IDs to ordered IDs of related examples and lessons. Omit a key when a topic has no relationships; unknown topic IDs and unresolved linked IDs fail validation. Topic body text is derived from its authored Help heading through the next heading; its numeric `level` is the Markdown heading depth, and `parentId` is the nearest preceding shallower topic on that page. The generator removes Help source and learning markers from rendered output. Reserved topic IDs `command-reference` and `settings-reference` are generated from the existing Help renderer and `package.json` metadata.

The five currently packaged sample scores are covered by the repository's root MIT license (`LICENSE`, copyright `puchinya`). Their catalog entries use `license: "MIT"` and `attribution: "puchinya"`; keep this rights record tied to the repository files and verify separately before adding content from another source.

## Examples and exercises

Every source path is repository-relative, normalized, and contained in the checkout after symlink resolution. Absolute paths, `..`, and symlinks escaping the repository fail validation.

Normal examples have no expected diagnostics. Diagnostic examples must match the exact multiset of parser diagnostic code and severity and cannot render or play. Playback examples must also render and have no diagnostics. Content validation uses `packages/core` APIs; do not add a second parser or renderer.

For ungraded help, link the practice starter as a normal example and give the hint and complete solution their own localized steps. A learner can open an independent score from the starter and compare it with the solution. These steps omit the optional `exercise` property.

Exercise checks are a non-empty AND-list. Supported kinds are `measure-count`, `rhythm-directions`, `score-property`, `chord-sequence`, `rhythm-lengths`, `melody-sequence`, `tab-sequence` and `play-order`. The existing rhythm-directions measure index is zero-based. New measure fields are one-based. Fractions contain safe integer `n` and `d` with a positive denominator. The shared evaluator compares parsed Core values and exact ordered arrays, with pitch groups and TAB positions normalized within an event. Both starter and solution must parse without diagnostics. The solution must satisfy every check and the starter must fail at least one. Arbitrary code, expressions and property paths are unsupported.

An optional `snippetPath` points to a `.txt` file under `docs/tutorials/fixtures/`. Snippets are displayed and copied without parsing or playback. Complete scores use normal examples.

Samples must reference an example and include rights metadata. The five existing VSIX-curated samples retain their current files and opening behavior. Unverified attribution or licensing must be raised for review rather than replaced with invented metadata.

## Validation and generation

After changing authored content, run the explicit generators and read-only gates:

```bash
npm run generate:help
npm run generate:learning
npm run check:help
npm run check:learning
npm run check:ai
```

The learning generator validates the complete input graph before writing and must produce deterministic UTF-8/LF output without timestamps or absolute paths. `check:learning` is read-only. Build and unit-test gates also parse, render, and validate all contracted examples through `packages/core`. Do not bypass a stale digest, incomplete translation, invalid sample, or generated-file mismatch by editing the generated package directly.
