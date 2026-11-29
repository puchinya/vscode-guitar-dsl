# Cloudflare 設定・運用手順

対象: `guitardsl.app` ゾーン。Web アプリと紹介サイトの配信・セキュリティ設定。Issue [#189](https://github.com/puchinya/vscode-guitar-dsl/issues/189) の Cloudflare 側作業を含む。

設定の正本は Cloudflare の実設定とリポジトリの Wrangler / GitHub Actions 設定。ここでは管理者が再構築・確認する手順を記載する。アプリ仕様は [Web app spec](../specs/web-app.md)、配信構成は [Web app design](../design/web-app.md) を参照。

## 1. 配信構成と管理責任

| ホスト | Worker / 配信先 | 設定ファイル | 配信トリガー |
| --- | --- | --- | --- |
| guitardsl.app | guitardsl (production) | `wrangler.jsonc` | main の履歴に含まれるタグ |
| dev.guitardsl.app | guitardsl の named Preview `dev` | 同上 | main push |
| www.guitardsl.app | guitardsl-marketing | `wrangler-marketing.jsonc` | main の履歴に含まれるタグ |
| wwwdev.guitardsl.app | guitardsl-marketing-dev | `wrangler-marketing-dev.jsonc` | main push |

- 自動配信の唯一の owner は [cloudflare-workers.yml](../../.github/workflows/cloudflare-workers.yml)。Workers Builds / Git 自動配信や Pages を追加しない。PR は build / test のみで publish しない。
- アプリは `web/dist` の SPA fallback、紹介サイトは `marketing/dist` の静的配信 (未知の path は 404)。dev アプリ用の別 Worker は作らない。紹介サイトは独立 Worker であり Preview alias ではない。
- 管理者が zone-level Response Header Transform Rules を管理する。アプリ配信ではこのルールを作成・更新しない。GitHub Actions の token にルール編集権限を追加する必要はない。

## 2. ゾーン・TLS・ドメインの初期設定

1. Cloudflare Dashboard で `guitardsl.app` を選択。ゾーンが Active であること、ネームサーバーの委任が済んでいることを確認。
2. SSL/TLS > Overview の encryption mode を **Full**、SSL/TLS > Edge Certificates の **Always Use HTTPS** を On にする。既存のリリース検証が Full を明示的に要求するため、別のモードへの移行は設計・検証変更とセットで実施する。証明書が active であることも確認。
3. Workers & Pages > `guitardsl` > Settings > Domains & Routes で custom domain `guitardsl.app` を有効化し、Previews も有効化する (`enabled: true`, `previews_enabled: true`)。Wrangler の routes/previews は既存設定を維持する。
4. Cloudflare が管理する apex / wildcard の proxied DNS・証明書を確認。named Preview `dev` は wildcard routing を利用する。競合する明示的な dev DNS / custom domain があれば、未使用と確認してから解消する。手動で別 Worker へ割り当てない。
5. 紹介サイトは上表の Wrangler config で各環境を配信すると custom domain が設定される。環境に合う Worker を確認する。未配信の production を設定確認のためだけに deploy しない。
6. 既存の Email Routing 用 MX/TXT や無関係な DNS、既存デプロイを削除しない。不要な Pages を削除する場合も別途影響確認を行う。

## 3. GitHub Actions の必要設定

GitHub Settings > Secrets and variables > Actions に `CLOUDFLARE_API_TOKEN` と `CLOUDFLARE_ACCOUNT_ID` を設定。token は対象 account / zone に限定し、Workers Scripts Edit (Workers Edit)、Workers Routes Write (custom domains)、Zone Read、Zone Settings Read (release readback) を付与。設定管理用 token は別に発行し、Response Header Transform Rules の read/write 権限を用途に応じて付与する。値はリポジトリ・Issue・ログに記載しない。

GitHub Environments の `development` / `production` に、必要に応じて公開ビルド変数 `VITE_GOOGLE_CLIENT_ID`、`VITE_GOOGLE_API_KEY`、`VITE_GOOGLE_APP_ID` を設定する。Google OAuth の許可 origin と API key の referrer は対応する app origin に限定。OAuth client secret を Vite に渡さない。タグ作成・production environment はリリース管理者に制限する。

CI は Node 22、Wrangler 4.160.0 を使用する。配信と検証のコマンドは workflow を正本とし、通常は CI から実行する。開発は `preview --config wrangler.jsonc --name dev`、本番は `deploy --config wrangler.jsonc`、紹介サイトは各 marketing config の `deploy`。開発 Preview で production version を更新しない。アプリと紹介サイトの配信は非原子的で、片方だけ成功した場合は workflow 失敗として調査する。

## 4. Response Header Transform Rules (#189)

### 4.1 既存ルールの確認

Zone Dashboard > Rules > Overview / Transform Rules > Modify Response Header (UI 名称が異なる場合は Response Header Transform Rules を選択) を開く。

- Zone ID: `9a6a563861cd31d2a452d5cb8135bc9a`
- Ruleset: `GuitarDSL response security headers`
- Ruleset ID: `b6746aaa49e048fba285a77b2a91afc4`
- kind: `zone`; phase: `http_response_headers_transform`

2026-11-29 の API readback で version 1、以下の2ルールがともに enabled と確認済み。既存環境では再作成不要。設定値に差があれば原因と他ルールの競合を確認してから既存ルールを修正する。

### 4.2 公開フォント CORS

- Description: Allow sandboxed score preview to fetch public font assets
- ref: `guitardsl_font_cors`
- Rule ID: `dbd7ca071c5142228c57ab7282c6b23b`
- Custom filter expression:

```text
(http.host in {"guitardsl.app" "dev.guitardsl.app"} and starts_with(http.request.uri.path, "/assets/") and (ends_with(http.request.uri.path, ".ttf") or ends_with(http.request.uri.path, ".woff") or ends_with(http.request.uri.path, ".woff2") or ends_with(http.request.uri.path, ".otf")))
```

- Action: rewrite / Set static; Header: `Access-Control-Allow-Origin`; Value: `*`; Enabled: true.

`sandbox="allow-scripts"` の srcdoc は opaque origin (CORS 上の Origin: null)。公開フォントだけを許可する。credentials 許可は追加しない。紹介サイト、その他の asset、API 等へ範囲を拡張しない。

### 4.3 フレーミング防止 CSP

- Description: Prevent GuitarDSL main documents from being embedded by other sites
- ref: `guitardsl_frame_ancestors`
- Rule ID: `a21d5832cca74b26950c50fa3d111c4d`
- Custom filter expression:

```text
(http.host in {"guitardsl.app" "dev.guitardsl.app"})
```

- Action: rewrite / Set static; Header: `Content-Security-Policy`; Value: `frame-ancestors 'none'`; Enabled: true.

現在の式は app host の全 path に適用される。HTML meta CSP のその他 directive は維持する。既存の別の HTTP CSP を上書きする競合が判明した場合は作業を止め設計レビューへ戻す。iframe の sandbox を緩めない。`_headers`、Worker script、別 Worker での重複設定をしない。

### 4.4 新規環境での復元

上記2ルールが存在しない新規環境の場合に限り Dashboard から custom filter expression と Set static を指定して保存・有効化する。API で作る場合は zone の phase entrypoint を先に GET し、既存 ruleset があるなら ruleset の POST /rules で不足ルールのみ追加する。phase entrypoint が存在しない場合のみ新規 zone ruleset を作成する。API の rule ref は上記固定値、ID は Cloudflare が採番するため新環境の readback を記録する。既存 ruleset 全体の PUT による無関係なルール消失を避ける。保存後必ず GET で enabled / expression / action_parameters / version を確認する。

公式資料: [Response Header Transform Rules](https://developers.cloudflare.com/rules/transform/response-header-modification/)、[Rulesets API](https://developers.cloudflare.com/ruleset-engine/rulesets-api/)、[Workers custom domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)。

## 5. 検証手順

### 5.1 管理プレーン readback

読み取り用 token を安全な環境変数から渡す。shell tracing を有効化しない。次の結果を確認し、機密を除いた結果のみ記録する。

```sh
ZONE_ID=9a6a563861cd31d2a452d5cb8135bc9a
API=https://api.cloudflare.com/client/v4
cf_get() {
  curl --fail-with-body -sS -H "Authorization: Bearer ${CLOUDFLARE_READ_TOKEN:?}" "$API/$1"
}
cf_get "zones/$ZONE_ID/settings/always_use_https" | jq '.result.value'
cf_get "zones/$ZONE_ID/settings/ssl" | jq '.result.value'
cf_get "zones/$ZONE_ID/rulesets/phases/http_response_headers_transform/entrypoint" \
  | jq '.result | {id, version, phase, rules: [.rules[] | {id, ref, enabled, expression, action, action_parameters}]}'
cf_get "accounts/${CLOUDFLARE_ACCOUNT_ID:?}/workers/domains" \
  | jq '.result[] | select(.zone_name == "guitardsl.app") | {hostname, service, enabled, previews_enabled}'
```

期待: HTTPS on / SSL full、上記2ルールの enabled=true と完全一致する式・ヘッダー、配信済み環境の domain mapping。

### 5.2 公開 HTTP / ブラウザ (管理プレーン確認とは別)

```sh
for host in guitardsl.app dev.guitardsl.app; do
  curl -fsS -D - -o /dev/null "https://$host/"
  curl -sS -D - -o /dev/null "http://$host/"
done
# 各 host の DevTools Network から実在する hashed font path を取得して設定する。
HOST=dev.guitardsl.app
FONT_PATH=/assets/REPLACE_WITH_DEPLOYED_FONT.ttf
curl -fsS -D - -o /tmp/guitardsl-font-check.ttf \
  -H 'Origin: null' "https://$HOST$FONT_PATH"
# 対象外 path の CORS を比較
curl -fsS -D - -o /dev/null -H 'Origin: null' "https://$HOST/"
```

- 実在する Regular/Bold font の GET を両 app host で実施。200、font の実体 (HTML SPA fallback ではない)、ACAO: *、credentials 許可なしを確認する。トップページは HTTP CSP に frame-ancestors 'none' を含み、対象外 path / marketing host に当該ルールによる CORS が増えていないことを確認。
- Chrome DevTools で Service Worker / cache の影響を区別して preview を開き、sandbox 内から font fetch 成功と `document.fonts` / computed font family を確認。外部 origin の iframe への app 埋め込みが拒否されることを確認。
- Console の meta CSP / unload / history の検証は #189 のコード・ブラウザ対応の一部。管理設定だけで完了扱いにしない。
- 配信後は workflow の `scripts/release-readback.mjs` で development / all の該当 host 群を確認する。HTTP→HTTPS 同一 host redirect、TLS、200、環境ごとの紹介サイトリンク、marketing 404 を確認。Preview 更新前後の production deployment version も比較する。production tag の作成は別途リリース判断とする。

## 6. 変更・ロールバック

変更前に ruleset の JSON / version、設定値、影響 host と現在の deployment version を保存する。対象 rule の PATCH または Dashboard で最小変更し、無関係な ruleset や DNS に触れない。失敗時は変更した rule の以前の expression / action_parameters / enabled を復元し GET・HTTP・browser で再確認する。一時的な無効化は CORS 障害再発または CSP 防御喪失を伴うため恒久的な解決ではない。既存 HTTP CSP との競合時は無条件の上書き・追加を禁止。配信の巻戻しと zone rule の巻戻しは独立した操作である。

## 7. 現況の記録 (2026-11-29)

| 項目 | API readback / 状態 |
| --- | --- |
| Zone | active |
| Always Use HTTPS / SSL | on / full |
| app apex | guitardsl、enabled=true、previews_enabled=true |
| dev app | proxied wildcard AAAA あり。2026-11-29 の HTTPS GET は 200、HTTP GET は同一 host の HTTPS へ 301 |
| dev marketing | wwwdev.guitardsl.app → guitardsl-marketing-dev、enabled=true |
| prod marketing | www.guitardsl.app の明示 custom domain / DNS record は今回の API 一覧に存在しない。既存の production 配信手順で設定・検証する |
| Response Header Transform | version 1、両 rule enabled、式・action 完全一致。変更不要 |
| app host の CSP / 対象外 CORS | dev / prod の HTML GET は `Content-Security-Policy: frame-ancestors 'none'`、HTML に ACAO なし。dev の非フォント JS も `Origin: null` で ACAO なし |
| dev font CORS | 実在する Regular / Bold の font/ttf GET はともに 200、`Access-Control-Allow-Origin: *`、credentials header なし。Playwright Chromium で両 FontFace が loaded、CORS failed request なし |
| prod app の font acceptance | production root は HTTP/2 200 / `text/html` だが body 0 bytes。現在の dev hashed font URL は prod で 404 のため、prod font acceptance は未達。404 の ACAO は実 font の合格と数えない |
| 外部 framing | macOS arm64 / Playwright Chromium 158.0.8127.18 が dev app の外部 iframe 表示を `frame-ancestors 'none'` で拒否。現状の dev 配信 HTML は無効な meta `frame-ancestors` 警告も出す (この PR は未配信) |
| HTTP・browser evidence | [Issue #189 live check](../status/evidence/issue-189/live-check.md)。スクリーンショットと詳細を記録。 |

Cloudflare への書き込み・Worker deploy・タグ作成・DNS 変更は今回実施していない。production app の空 body とフォント 404 は配信 owner が別途調査する必要があり、PR 内で代替 deploy は行わない。
