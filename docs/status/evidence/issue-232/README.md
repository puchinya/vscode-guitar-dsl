# Issue #232 描画証拠

既存の `vscode-*` と `web-*` は VS Code と Chromium の Preview から取得した画像。

レビュー対応の画像は共有 SVG レンダラーの出力を `rsvg-convert` で PNG に変換したもの。

- [大サイズの TAB 歌詞](review-tab-large.png) は下弦フレット、後続リズム、強弱記号との間隔を示す。
- [歌詞の連結境界](review-tab-boundary.png) は中央の引用符歌詞を音節の連結が横切らないことを示す。

入力はそれぞれ次のとおり。

```guitardsl
title: TAB lyric spacing
lyric_size: 48
show_rhythm: true
@dynamic: mf
| C 4.d 4.d 4.d 4.d |
tab: | 1f0/2 6f12/2 "TEST" |
```

```guitardsl
title: TAB lyric boundaries
| C | G | Am |
tab: | 2f5/1 |
lyr: sun-
tab: | 2f7/1 "between" |
tab: | 2f8/1 |
lyr: _
```

各入力を `parseGuitarDsl` と `renderContinuousSvg` に渡し、得られた SVG を PNG に変換する。
