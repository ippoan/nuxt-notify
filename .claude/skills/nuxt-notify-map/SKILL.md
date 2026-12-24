---
name: nuxt-notify-map
generated-from: nuxt-notify:498d98203156348e234f9d28f9cf1665469c4cb4
paths: [app/, server/, workers/]
description: ippoan/nuxt-notify (文書配信・メール受信・墨消し通知 PWA、Nuxt 4 + Cloudflare Workers) の構造ナビゲーション。frontend pages / 3 つの補助 Worker (email-receiver / realtime-bus DO / schedule-alarm DO) / 墨消し WebSocket 通知の配置と prod/staging 構成・gotcha を 1 枚にまとめる。トリガー:「nuxt-notify」「notify.ippoan.org」「メール受信」「email-receiver」「realtime-bus」「RedactBus」「schedule-alarm」「ScheduleAlarmDO」「通知予約 発火」「墨消し」「redaction」「LINE WORKS 配信」「公文書配信」「v/[token]」等。
---

# nuxt-notify-map — ippoan/nuxt-notify 構造ナビゲーション

文書配信・メール受信・墨消し通知ツール。Nuxt 4 (`cloudflare_module`) frontend +
**3 つの補助 Worker** (workers/)。frontend は backend rust-alc-api を叩き、墨消し完了は
realtime-bus Worker の WebSocket で push される。schedule-alarm は rust-alc-api の
trouble 通知予約の発火基盤 (DO Alarm)。

> 細部は repo 側が正。ここは索引。`generated-from` が現在の tree-sha とズレたら
> session-start-skill-coverage hook が再生成を促す。

## 区画

| 区画 | 主要ファイル | 役割 |
|---|---|---|
| **pages** | `app/pages/index.vue`, `recipients.vue`, `settings.vue`, `lineworks-groups.vue`, `test-distribute.vue` | 文書一覧 / 宛先 / 設定 / LINE WORKS グループ / 配信テスト |
| **pages (詳細)** | `documents/[id].vue`, `emails/{index,[id]}.vue`, `v/[token].vue` | 文書詳細 / メール一覧・詳細 / トークン公開ビュー |
| **components** | `DistributeModal.vue`, `FolderWatcher.vue`, `UploadButton.vue` | 配信モーダル / フォルダ監視 / アップロード |
| **composables** | `useApi.ts`, `useFilePicker.ts`, `useFolderWatcher.ts`, `useRedactionWatch.ts` | API / ファイル選択 / フォルダ監視 / 墨消し WS 購読 |
| **utils** | `app/utils/{folderWatchDb,preview-fetch}.ts` | フォルダ監視 IndexedDB / プレビュー取得 |
| **server route** | `server/api/proxy/[...path].ts` | 認証付き REST proxy。`@ippoan/auth-client/server` の `createAuthWorkerProxyHandler` で auth-worker `/alc-proxy/*` に service binding thin-forward (#434 step 3 方式 B)。introspect / ACL / OIDC mint / X-Tenant-ID + X-User-* 注入は auth-worker 側に集約。consumer は X-Alc-Proxy-Secret (=INTERNAL_SHARED_SECRET) + browser JWT のみ。AUTH_WORKER service binding + INTERNAL_SHARED_SECRET 必須 |
| **Worker: email-receiver** | `workers/email-receiver/src/index.ts` | Cloudflare Email Routing 受信 → host で prod/staging 振り分け → alc-notify-worker の `POST /api/notify/ingest` に Service Binding で POST (PostalMime で parse) |
| **Worker: realtime-bus** | `workers/realtime-bus/src/{index,redact-bus,jwt}.ts` | 墨消し完了の DO fan-out。`POST /broadcast` (backend push) / `GET /subscribe` (browser WS)。`RedactBus` DO は hibernation 対応 |
| **Worker: schedule-alarm** | `workers/schedule-alarm/src/{index,alarm-do,logic}.ts` | trouble 通知予約の発火基盤 (Refs ippoan/rust-alc-api#550)。`PUT/DELETE /alarms/{uuid}` (X-Internal-Shared-Secret = 既存 INTERNAL_SHARED_SECRET 再利用、専用 secret なし) → `ScheduleAlarmDO` (1 予約=1 DO=1 alarm)。公開ホストは無く、alc-trouble-worker が Service Binding `SCHEDULE_ALARM` で呼ぶ。alarm() は auth-worker service binding `/alc-internal-proxy` 経由で rust-alc-api internal fire を叩く (2xx/404=done、他は backoff retry 上限 5) |

## entrypoint

- nuxt.config: `nitro.preset = cloudflare_module`、`@nuxtjs/tailwindcss`、`@ippoan/auth-client` を vite optimizeDeps exclude、`allowedHosts: ['.trycloudflare.com']`。
- wrangler.jsonc (frontend): prod (`nuxt-notify`, notify.ippoan.org) / `[env.staging]`。vars: `NUXT_PUBLIC_{API_BASE,AUTH_WORKER_URL,REALTIME_BUS_URL}` (realtime は `wss://realtime.notify(-staging).ippoan.org`)。
- email-receiver: Email Routing trigger。Service Binding `NOTIFY` (alc-notify) / `NOTIFY_STAGING` (alc-notify-staging)、`PROD_HOST`/`STAGING_HOST`。`pickRoute(host, env)` で 1 Worker が prod/staging 両方を振り分け。共有の秘密 (`X-Worker-Secret`・`NOTIFY_WORKER_SECRET`) は無い — 信頼は binding だけ (W8c-2、Refs ippoan/rust-alc-api#680)。
- realtime-bus: env `REDACT_BUS` (DO namespace), `JWT_SECRET`, `NOTIFY_REDACT_BROADCAST_SECRET`。

## gotcha

- **3 つの独立 deploy 単位**。frontend (`tag-release.yml`) / email-receiver (`email-worker-deploy.yml`) / realtime-bus (`realtime-bus-deploy.yml`) は別々の wrangler/CI。1 つ直して全部出る訳ではない。
- **frontend は runtime secret を持たない** が、ci-workflows の secret-verify gate を pass させるため wrangler.jsonc に `"secrets": {"required": []}` を**明示 declare** (Refs ippoan/ci-workflows#50)。空でも消さない。
- **email-receiver は 1 Worker で prod/staging 両受け**。host (notify.ippoan.org / notify-staging…) で `pickRoute` が binding を選ぶ。`MAX_TOTAL_BYTES=25MB` / `MAX_ATTACHMENTS=20`。
- **realtime-bus は no-op 許容**。frontend の `realtimeBusUrl` 未設定なら `useRedactionWatch` は no-op (既存 polling が UI 更新を担う)。WS subprotocol は `"bearer,<jwt>"`、broadcast は `X-Broadcast-Secret` で検証。
- **認証付き JSON API は `/api/proxy/*` 経由** (#434 step 2)。`useApi().apiFetch` /
  preview / download は相対 `/api/proxy/...` を叩き、proxy が introspect で tenant を
  注入する。client は Bearer token だけ載せ X-Tenant-ID は手動付与しない。
- **公開 viewer `v/[token]` は proxy を通さない**。認証不要で同一オリジンの
  `server/api/notify/v/` (KV `NOTIFY_VIEW_KV` + R2) だけを叩く (`/api/notify/v/{token}` / `/file`)。
  rust への fallback は無い (rust の閲覧の口は W8a で消す。Refs ippoan/rust-alc-api#680)。
  proxy に通すと introspect 401 になるので壊さない。
- **multipart upload (`useApi().uploadFetch`) は proxy 非経由** で `apiBase` 直叩きのまま。
  `createIdentityProxyHandler` は body を JSON.stringify するため multipart を壊す
  (carins は base64 JSON で送る別契約)。multipart の proxy 化は要追加検討。
- **OAuth redirect (`/api/auth/line/redirect`、app.vue / settings.vue)** も `apiBase` 直叩き。
  introspect 前の redirect 経路なので proxy 化しない。
- README.md は Nuxt boilerplate。

## CCoW / CI から見た立ち位置

- consumer 側。`@ippoan/auth-client` で JWT。backend rust-alc-api が email ingest / 墨消し broadcast の相手。
- テスト: `coverage_100.toml` + `vitest.config.ts` (frontend) と各 worker 配下の `vitest.config.ts`。`docker-compose.test.yml` あり。

## 関連 skill

- `auth-worker-map` — JWT 発行元 (`@ippoan/auth-client` / realtime-bus の JWT 検証元)
- `nuxt-vitest` `worker-vitest` — frontend composable / 2 worker のテスト
- `wrangler-logs` — 各 Worker の過去ログ/メトリクス
- `cross-repo-symbol-index` `ippoan-infra-map` — 横断 symbol / 基盤地図
