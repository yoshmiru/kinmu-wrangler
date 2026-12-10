# 勤務表アプリ (Work Log & Billing Management)

Cloudflare Workers、D1 Database、Hono を使用した、中小企業やフリーランス向けの勤務時間管理および請求管理アプリケーションです。

## 🚀 特徴

- **勤務時間の記録**: 日付、開始/終了時間、休憩時間、作業内容を簡単に記録できます。
- **請求の自動計算**: 取引先ごとに設定された締め日（例：月末、毎月20日など）に基づき、請求期間内の総勤務時間と請求金額を自動集計します。
- **動的UI**: HTMX を使用することで、ページ遷移を伴わずにスムーズなユーザー体験を提供します。
- **高速なバックエンド**: Cloudflare Workers を活用したエッジでの実行により、低遅延なレスポンスを実現します。

## 🛠 技術スタック

- **Framework**: [Hono](https://hono.dev/)
- **Runtime**: [Cloudflare Workers](https://workers.dev/)
- **Database**: [Cloudflare D1](https://developers.cloudflare.com/d1/) (SQL Database)
- **Frontend**: [HTML / Bulma CSS](https://bulma.io/)
- **Dynamic UI**: [HTMX](https://htmx.org/)
- **Testing**: [Vitest](https://vitest.dev/)
- **Tooling**: [Wrangler](https://developers.cloudflare.com/workers/wrangler/)

## 🏗 構成図

```
Client (Browser) 
  │
  ▼
Cloudflare Workers (Hono) 
  │
  ├─> D1 Database (Data Persistence)
  └─> Cloudflare Network (Caching / Assets)
```

## getting started

### セットアップ

1. リポジトリをクローンします。
   ```bash
   git clone <repository-url>
   cd kinmu-app
   ```

2. 依存関係をインストールします。
   ```bash
   npm install
   ```

3. ローカル開発環境を起動します。
   ```bash
   npm run dev
   ```
   起動後、`http://localhost:8787` でアクセス可能です。

### デプロイ

Cloudflare にデプロイするには、以下のコマンドを実行します。
```bash
npm run deploy
```

## 📄 開発者向けメモ

- **環境変数**: `wrangler.jsonc` で定義されたバインディング（`KINMU_DB` など）を使用します。
- **データベース**: 初回起動時に `wrangler d1 execute` を使用してスキーマを適用する必要があります。
- **テスト**: `npm run test` で Vitest を実行します。
