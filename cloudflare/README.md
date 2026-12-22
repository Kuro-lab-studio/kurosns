# KURO SNS 本番バックエンド

このリポジトリはKURO SNS本番環境のアプリケーション、Cloudflare Worker、データベースマイグレーションを管理します。

## 構成
- Supabase Auth: ユーザー認証とUUID発行
- Supabase `public.profiles`: 表示名、ユーザーネーム、自己紹介、プロフィール画像、ウェブサイト、SNSリンクなどプロフィールの唯一の保存先
- Cloudflare D1: 投稿、コメント、リアクション、DM、グループチャット、コミュニティ、交流データ。各レコードにはSupabase AuthのUUIDだけを保存し、プロフィール情報は複製しない
- Cloudflare Durable Objects: WebSocketによる入力中・presence等のリアルタイムイベント
- Cloudinary: メディアアップロード
- Cloudflare Worker: `kuro-sns-worker.js`（Worker名: `kuro-sns-api`）

## プロフィールとユーザーID
- `auth.users.id` と `public.profiles.id` は同じUUIDです。
- 新規登録時はSupabase Authのプロフィール作成トリガーが `public.profiles` を作成します。
- WorkerはBearer access tokenをSupabase Authで検証し、本人のプロフィールを `public.profiles` から取得・更新します。
- D1の投稿・DM・メンバーなどはSupabase UUIDでユーザーを参照します。プロフィール項目をD1に書き込まないでください。

## データベース
| Binding | D1 |
|---|---|
| DB_POSTS | kuro-sns-posts |
| DB_COMMENTS | kuro-sns-comments |
| DB_LIKES | kuro-sns-likes |
| DB_DM | kuro-sns-dm |
| DB_GROUP | kuro-sns-group-chat |
| DB_COMMUNITY | kuro-sns-community |
| DB_SOCIAL | kuro-sns-social |

マイグレーションSQLは `cloudflare/migrations/` に機能別で保存。D1間のJOIN/トランザクションは使わず、API側でUUIDを介して整合性を保ちます。

## Worker設定
Workerの環境変数・バインディング:
- `ALLOWED_ORIGIN`
- `SUPABASE_URL`
- `SUPABASE_ANON_KEY`
- D1: `DB_POSTS`、`DB_COMMENTS`、`DB_LIKES`、`DB_DM`、`DB_GROUP`、`DB_COMMUNITY`、`DB_SOCIAL`
- Durable Object: `REALTIME` → `RealtimeHub`

service role keyやsecret keyをブラウザに置かないでください。プロフィール更新はログイン中ユーザーのJWTと `public.profiles` のRLSで制御します。

## デプロイ
リポジトリのルートで実行します:

```sh
npx wrangler deploy --config wrangler.toml
```

初期7DBのスキーマはCloudflare側に適用済みです。既存データベースに対して初期SQLを一括で再適用せず、追加マイグレーションを個別に適用してください。

## フロントエンド接続
`kuro-sns-config.js` のAPI接続先は `https://api.kurosns.cc.cd/api` です。Supabase Authの通信もCloudflare Worker経由で行います。

## API
`/api/health` は公開、その他はSupabase access tokenをBearerで受け取り、Supabase Authで検証します。プロフィールはSupabase `public.profiles` から取得し、本人の行だけ更新します。未対応のAPIは404、認証失敗は401です。


## KURO SNS Bot プラットフォーム

- Botデータは DB_SOCIAL の 0015_bot_platform.sql で追加します。
- マイグレーション適用: `npx wrangler d1 migrations apply kuro-sns-social --remote --config wrangler.toml`
- 暗号化には `BOT_WEBHOOK_ENCRYPTION_KEY` を優先利用し、未設定時は既存の `KURO_SNS_NOTIFICATION_SECRET` から用途分離したAES-GCM鍵を導出します。既存Secretを変更・置換する必要はありません。将来専用鍵へ切り替える場合は、Webhook保存済みデータがあるか確認し、暗号化鍵のバージョン移行を行ってください。
- 公開Botの審査は既存のKUROLAB管理権限（Moderator / Admin / Owner）で利用できます。必要な場合は `BOT_REVIEWER_USER_IDS`（Supabase Auth UUID）または `BOT_REVIEWER_HANDLES`（ユーザーネーム）を追加担当者として設定できます。
- Bot APIは `https://api.kurosns.cc.cd/api/bot/v1`。外部サーバーから `Authorization: Bot <token>` で接続します。
- Webhookシークレットは暗号化して保存し、発行時だけ表示します。Webhook受信側は `x-kuro-bot-signature: sha256=<hex>` をHMAC-SHA256で検証してください。
- 初期リリースはコミュニティBotに対応します。DM・グループDM、細かなチャンネル別権限、Webhook再送キューは後続拡張です。
- GitHub連携は `cloudflare/migrations/social/0016_bot_github_integrations.sql` を DB_SOCIAL に適用します。Bot PortalでBotを選び、Botを追加済みでメッセージ送信権限のあるコミュニティチャンネルと `owner/repository` を指定して連携を追加します。
- 各連携に表示されるWebhook URLとSecretを、GitHubの対象リポジトリ → Settings → Webhooks → Add webhook に登録します。Content type は `application/json`、Secret はPortalに一度だけ表示される値を設定し、Portalで選択したイベント（Issues / Pull requests / Pull request reviews / Issue comments）を有効にします。
- 1つのBotに複数リポジトリを登録でき、複数Botが同じリポジトリを個別に受信できます。Webhookは `X-Hub-Signature-256` を検証し、GitHub delivery IDで重複を防止します。通知先は連携ごとに既存コミュニティのチャンネルを指定します。GitHub側のWebhook登録・Secret管理は、そのリポジトリへの管理権限を持つGitHubアカウントで行ってください。
