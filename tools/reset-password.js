// パスワードを忘れた友達に、新しいパスワードを発行するツール(管理者用)
//
// 使い方(パソコンで1回だけ準備 → あとは1行):
//   1. Firebase コンソール → ⚙ プロジェクトの設定 → 「サービス アカウント」→
//      「新しい秘密鍵を生成」で JSON ファイルをダウンロードし、この tools フォルダに
//      serviceAccountKey.json という名前で置く(※ ほかの人に絶対渡さない・公開しない)
//   2. このフォルダで:  npm install firebase-admin
//   3. 実行:            node reset-password.js ユーザー名 新しいパスワード
//      例)               node reset-password.js taro newpass123
//
// 友達には新しいパスワードを伝えて、ログイン後に「設定」から好きなパスワードに変えてもらいます。

const admin = require('firebase-admin');
const path = require('path');

const [, , username, newPassword] = process.argv;
if (!username || !newPassword) {
  console.log('使い方: node reset-password.js ユーザー名 新しいパスワード');
  process.exit(1);
}
if (newPassword.length < 6) {
  console.log('パスワードは6文字以上にしてください');
  process.exit(1);
}

admin.initializeApp({ credential: admin.credential.cert(require(path.join(__dirname, 'serviceAccountKey.json'))) });

(async () => {
  try {
    // サイトと同じ決まりで、ユーザー名から内部のログインIDを作る
    const n = username.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
    const hashed = 'h' + require('crypto').createHash('sha256').update('gamehub:' + n).digest('hex').slice(0, 48) + '@gamehub-user.example';
    const emails = /^[a-z0-9_]{3,16}$/.test(n) ? [`${n}@gamehub-user.example`, hashed] : [hashed];
    let user = null;
    for (const email of emails) {
      try { user = await admin.auth().getUserByEmail(email); break; } catch (e) { if (e.code !== 'auth/user-not-found') throw e; }
    }
    if (!user) { const e = new Error('not found'); e.code = 'auth/user-not-found'; throw e; }
    await admin.auth().updateUser(user.uid, { password: newPassword });
    console.log(`✅ ${username} のパスワードを変更しました。`);
  } catch (e) {
    console.log(e.code === 'auth/user-not-found' ? `❌ ユーザー名「${username}」は見つかりませんでした。` : '❌ エラー: ' + e.message);
    process.exit(1);
  }
})();
