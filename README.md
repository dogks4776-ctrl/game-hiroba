# ゲーム広場(友達がゲームを投稿できるサイト)

友達がゲームを投稿して、みんなで遊べるサイトです。
ログインなしで遊べて、ユーザー名とパスワードでログインすると、投稿・いいね・コメントができます。

## できること
- ゲーム一覧(サムネイル、検索、ジャンル・端末で絞り込み、新着順/人気順)
- 投稿は3通り: **HTMLを貼り付け** / **.htmlファイルを選ぶ** / **URLで登録**
- ユーザー名+パスワードでの登録・ログイン、プロフィール(アイコン・自己紹介)
- いいね、コメント、通報、管理者による非表示・削除
- ゲームは隔離した枠で実行(サイトやログイン情報に触れない)
- 一時停止、全画面、サムネ自動撮影、ハイスコアランキング、改良版・派生版の投稿
- 投稿ガイド(Claudeに「投稿用に整えて」と頼む文章つき)

## 0. まず試す(設定なし)
ファイルは「ES モジュール」を使うので、ダブルクリックではなく簡易サーバーで開きます。

```
cd public
python3 -m http.server 8000
```

ブラウザで http://localhost:8000 を開く。**デモモード**で動きます(データはそのブラウザの中だけ)。
最初に登録した人が管理者になります。

## 1. 公開用のサイトに置く(無料)
このリポジトリを GitHub に置き、Cloudflare とつなぎます。`main` ブランチが更新されるたびに、自動でサイトが更新されます。
- 公開されるのは `public/` フォルダの中身だけです(`wrangler.jsonc` で指定)
- ビルド作業は不要です(普通のHTML/JSだけ)
- `tools/` や `firestore.rules` は公開されません

## 2. Firebase を用意する(無料)
1. https://console.firebase.google.com で「プロジェクトを追加」(Googleアナリティクスはオフでよい)
2. **Authentication** → 「始める」→ ログイン方法で **「メール / パスワード」** を有効にする
   - 「メールリンク」はオフのままでよい
   - ※ サイトではメールアドレスを使わず、ユーザー名を内部のログインIDに変換して使います(メールは送られません)。半角英数字(3〜16文字)の名前は `名前@gamehub-user.example`、日本語などそれ以外の名前は、名前から作った `h…@gamehub-user.example` というIDになります
3. **Firestore Database** → 「データベースを作成」→ 本番モードで、場所は `asia-northeast1`(東京)
4. 「ルール」タブを開き、`firestore.rules` の中身を全部貼り付けて「公開」
5. ⚙ プロジェクトの設定 → 「マイアプリ」→ ウェブアプリ(`</>`)を追加 → 表示された設定の値を `public/config.js` の `firebaseConfig` に貼り付け
6. Authentication → 「設定」→ 「承認済みドメイン」に、公開したサイトのドメイン(例: `xxx.pages.dev`)を追加
7. 変更を GitHub に保存(コミット)すると、自動で公開されます

> Storage(ファイル置き場)は使いません。ゲームのHTMLは Firestore に分割して保存するので、カード登録は不要です。

### 無料枠の目安(Spark プラン)
- 読み取り 1日5万回 / 書き込み 1日2万回 / 保存 1GiB
- ゲームを開くたびに数回読み取ります。友達数十人ならまず超えません。
- 超えたときは、その日は一時的に使えなくなります(勝手に課金はされません)。

## 3. 管理者になる
1. サイトで自分のアカウントを登録する
2. Firebase コンソール → Authentication → 「ユーザー」で自分のユーザー(`…@gamehub-user.example`。日本語の名前の人は `h` で始まるID)の **ユーザーUID** をコピー。迷ったら、Firestore の `users` で、自分の名前(username)が入っているドキュメントのIDが、そのままUIDです
3. Firestore Database → 「コレクションを開始」→ コレクションID `admins` → ドキュメントID に **さっきのUID** → フィールドは何でもよい(例: `ok` = `true`)→ 保存
4. サイトを開き直す → ヘッダーに「管理」が出ます(通報の確認、ゲーム・コメントの削除や非表示)

## 4. パスワードを忘れた友達のとき
`tools/reset-password.js` に手順が書いてあります。

```
node reset-password.js taro newpass123
```

新しいパスワードを友達に伝えて、ログイン後に「設定」から変えてもらいます。
(Firebase コンソール → Authentication → ユーザー → 「パスワードをリセット」はメール用なので、このサイトでは使えません。)

## 対戦機能を止める・消す

オンライン対戦(部屋・合言葉・直接接続)は、あとから外しやすいように、独立した部品にしてあります。

**かんたん: 画面から隠す(いつでも戻せる)**
`public/config.js` の `features = { multiplayer: true }` を `false` にして保存(push)します。
対戦の「部屋」「チェック欄」「ガイドの説明」「バッジ」が画面から消えます。投稿済みのゲームやデータは消えません。`true` に戻せば、また使えます。

**完全に消す**
- 対戦機能を入れたときの変更は、1つのコミット(`428d2ec`)にまとまっています。`git revert 428d2ec` で、まとめて取り消せます。
- 手で消す場合は、次を消します。
  - `public/js/room.js` と `public/samples/versus-tap.html`
  - `public/js/sandbox.js` の「5) 対戦」の部分と、`createPlayer` の対戦まわり
  - `public/js/views.js` の「対戦(部屋)」「MULTI_PROMPT」「multi」の部分
  - `public/js/backend-firebase.js` と `backend-local.js` の `room…` の関数
  - `firestore.rules` の `match /rooms/{code}` の部分(Firebase のルールにも貼り直す)
- Firestore に残った `rooms` コレクションは、Firebase コンソールから、コレクションごと削除できます。

## 5. 安全のしくみ
- **HTMLで投稿されたゲーム**は、`sandbox`(allow-same-origin なし)の iframe で実行します。サイトのデータ・ログイン情報・Cookie には触れません。
- **URLで登録されたゲーム**は、別ドメインのページとして表示します。`https://` のURLだけ登録できます。
- 通報ボタン → 管理画面で確認 → 非表示/削除。
- 書き込みの権限は `firestore.rules` が守っています(他人の投稿は編集できない、等)。

### 知っておいてほしい限界
- 隔離していても、悪意のあるゲームが「画面いっぱいに変な表示を出す」ことまでは防げません。通報→削除で対応します。
- 「リンクを知っていれば誰でも」なので、荒らしが増えたら、登録に合言葉を付けるなどの対策を足せます(相談してください)。

## ファイル構成
```
public/             ← サイトとして公開されるのはここだけ
  index.html          入口
  config.js           サイト名・Firebase設定
  style.css           見た目
  js/main.js          画面の切り替え・ヘッダー
  js/views.js         各画面
  js/sandbox.js       ゲームの隔離実行(一時停止・サムネ・スコア)
  js/api.js           デモ/本番の自動切り替え
  js/backend-local.js デモ用の保存(ブラウザ内)
  js/backend-firebase.js 本番(Firebase)
  samples/tap-game.html サンプルゲーム
wrangler.jsonc      Cloudflare への公開設定
firestore.rules     Firestoreのセキュリティルール(公開されない)
tools/reset-password.js パスワード再発行(管理者用・公開されない)
```

## ゲームからスコアを送る
```js
if (window.GameHub) GameHub.submitScore(score);
```
投稿画面で「ハイスコア」を選ぶとランキングが出ます。

## 「Claude作」の公式ゲームを追加するとき(開発者向け)
- `featured-src/*.src.html` に書き、`node tools/build-featured.js` で `public/featured/*.html` に出力します。`/*@COMMON*/` の行は `featured-src/_common.js`(共通部品)に置き換わります。共通部品を使わないゲームは、`public/featured/` に直接HTMLを置きます。
- `public/featured/index.json` に1件足すと、一覧に出ます(`id` は `f-` で始める)。

## ひろば(つぶやき)としょうかいページ
- `#/feed` がひろば(投稿・返信・いいね・画像・ゲームのカード貼りつけ)、`#/welcome` がしょうかいページです。初めて来たログイン前の人は、トップに来ると先にしょうかいページが出ます。
- Firestore の `posts` コレクションを使います。`firestore.rules` を貼り直す必要があります(新作の自動お知らせ、1位の自動お知らせ、管理者の「お知らせ」「ピン留め」も同じ仕組みです)。
- LINEなどに貼ったときのカードは `public/index.html` の `og:` タグと `public/icons/og.png` です(サイトのトップのみ)。
