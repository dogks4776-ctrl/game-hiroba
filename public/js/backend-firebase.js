// 本番モード: Firebase (Authentication + Firestore) を使うバックエンド
//
// ・ログインは「ユーザー名 + パスワード」。Firebase はメール形式のIDしか受け付けないので、
//   内部では「ユーザー名@gamehub-user.example」というIDに変換して使っています
//   (友達には見えません。メールは送られません)
// ・ゲームのHTMLは Firestore に分割して保存します(Storage は使わない = カード登録不要)
import { firebaseConfig } from '../config.js';
import { normName, cleanDisplay, nameProblem, isLegacyName, sha256hex, NAME_MAX } from './util.js';

const V = '10.14.1';
const base = `https://www.gstatic.com/firebasejs/${V}/`;
const [appM, authM, fsM] = await Promise.all([
  import(base + 'firebase-app.js'),
  import(base + 'firebase-auth.js'),
  import(base + 'firebase-firestore.js'),
]);
const {
  getAuth, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut: fbSignOut,
  onAuthStateChanged, updatePassword, reauthenticateWithCredential, EmailAuthProvider,
} = authM;
const {
  getFirestore, collection, doc, getDoc, getDocs, setDoc, addDoc, updateDoc, deleteDoc,
  query, where, orderBy, limit, writeBatch, runTransaction, increment, onSnapshot, arrayUnion, arrayRemove,
} = fsM;

const app = appM.initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

const EMAIL_DOMAIN = 'gamehub-user.example';
const toEmail = (u) => `${u}@${EMAIL_DOMAIN}`;
// 内部のログインIDを作る。半角英数字の名前は昔のまま、それ以外(日本語など)は名前から作った英数字のIDにする
async function emailsFor(raw) {
  const n = normName(raw);
  const hashed = toEmail('h' + (await sha256hex('gamehub:' + n)).slice(0, 48));
  return isLegacyName(n) ? [toEmail(n), hashed] : [hashed];
}
let pendingProfile = null; // 登録した直後に作るプロフィール(入力された名前)
const CHUNK = 200000; // 1回に保存する文字数(Firestoreは1件1MBまで)
const pad = (n) => String(n).padStart(3, '0');
const now = () => Date.now();

function fail(e) {
  const code = (e && e.code) || '';
  const map = {
    'auth/email-already-in-use': 'そのユーザー名はすでに使われています',
    'auth/invalid-credential': 'ユーザー名かパスワードが違います',
    'auth/user-not-found': 'ユーザー名かパスワードが違います',
    'auth/wrong-password': 'ユーザー名かパスワードが違います',
    'auth/invalid-email': 'ユーザー名が正しくありません',
    'auth/weak-password': 'パスワードは6文字以上にしてください',
    'auth/too-many-requests': '失敗が続いたので、少し待ってからやり直してください',
    'auth/network-request-failed': '通信エラーです。ネットワークを確認してください',
    'auth/requires-recent-login': '今のパスワードが違います',
    'permission-denied': 'この操作は許可されていません(ログインしているか確認してください)',
    'unavailable': '通信エラーです。少し待ってからやり直してください',
  };
  const err = new Error(map[code] || (e && e.message) || 'エラーが起きました');
  err.code = code;
  throw err;
}
const wrap = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { fail(e); } };

// ---- ユーザー ----
let current = null;
const profilePromises = {};

function ensureProfile(fbUser) {
  const uid = fbUser.uid;
  if (!profilePromises[uid]) {
    profilePromises[uid] = (async () => {
      const ref = doc(db, 'users', uid);
      let snap = await getDoc(ref);
      if (!snap.exists()) {
        const username = (pendingProfile && pendingProfile.email === fbUser.email ? pendingProfile.username : (fbUser.email || '').split('@')[0]);
        const displayName = (pendingProfile && pendingProfile.email === fbUser.email ? pendingProfile.displayName : username);
        await setDoc(ref, { username, displayName, bio: '', avatar: '🎮', createdAt: now() });
        snap = await getDoc(ref);
      }
      let isAdmin = false;
      try { isAdmin = (await getDoc(doc(db, 'admins', uid))).exists(); } catch { /* 管理者でなければ読めない */ }
      return { uid, ...snap.data(), isAdmin };
    })();
    profilePromises[uid].catch(() => { delete profilePromises[uid]; });
  }
  return profilePromises[uid];
}

const backend = {
  mode: 'firebase',

  onAuthChange(cb) {
    return onAuthStateChanged(auth, async (fbUser) => {
      if (!fbUser) { current = null; cb(null); return; }
      try { current = await ensureProfile(fbUser); } catch { current = null; }
      cb(current);
    });
  },
  currentUser: () => current,

  signUp: wrap(async (username, password) => {
    const problem = nameProblem(username);
    if (problem) throw new Error(problem);
    if (password.length < 6) throw new Error('パスワードは6文字以上にしてください');
    const n = normName(username);
    const emails = await emailsFor(username);
    const mail = emails[0]; // 半角英数字の名前なら昔の形、それ以外は新しい形
    pendingProfile = { email: mail, username: n, displayName: cleanDisplay(username).slice(0, NAME_MAX) };
    const cred = await createUserWithEmailAndPassword(auth, mail, password);
    current = await ensureProfile(cred.user);
    return current;
  }),
  signIn: wrap(async (username, password) => {
    const problem = nameProblem(username);
    if (problem) throw new Error(problem);
    let cred = null;
    let lastErr = null;
    for (const email of await emailsFor(username)) {
      try { cred = await signInWithEmailAndPassword(auth, email, password); break; } catch (e) {
        lastErr = e;
        if (!['auth/invalid-credential', 'auth/user-not-found', 'auth/invalid-email'].includes(e && e.code)) throw e;
      }
    }
    if (!cred) throw lastErr;
    current = await ensureProfile(cred.user);
    return current;
  }),
  signOut: wrap(async () => { await fbSignOut(auth); current = null; }),
  changePassword: wrap(async (oldPw, newPw) => {
    if (newPw.length < 6) throw new Error('新しいパスワードは6文字以上にしてください');
    const u = auth.currentUser;
    await reauthenticateWithCredential(u, EmailAuthProvider.credential(u.email, oldPw));
    await updatePassword(u, newPw);
  }),

  getProfile: wrap(async (uid) => {
    const s = await getDoc(doc(db, 'users', uid));
    return s.exists() ? { uid, ...s.data() } : null;
  }),
  updateProfile: wrap(async ({ displayName, bio, avatar }) => {
    const uid = auth.currentUser.uid;
    await updateDoc(doc(db, 'users', uid), { displayName, bio, avatar });
    // 投稿済みゲームに表示している名前も更新
    const gs = await getDocs(query(collection(db, 'games'), where('authorUid', '==', uid), limit(50)));
    const b = writeBatch(db);
    gs.forEach((d) => b.update(d.ref, { authorName: displayName, authorAvatar: avatar }));
    await b.commit();
    current = { ...current, displayName, bio, avatar };
  }),

  // ---- ゲーム ----
  listGames: wrap(async () => {
    const s = await getDocs(query(collection(db, 'games'), orderBy('createdAt', 'desc'), limit(100)));
    return s.docs.map((d) => ({ id: d.id, ...d.data() }));
  }),
  listUserGames: wrap(async (uid) => {
    const s = await getDocs(query(collection(db, 'games'), where('authorUid', '==', uid), limit(100)));
    return s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => b.createdAt - a.createdAt);
  }),
  listDerived: wrap(async (id) => {
    const s = await getDocs(query(collection(db, 'games'), where('parentId', '==', id), limit(20)));
    return s.docs.map((d) => ({ id: d.id, ...d.data() }));
  }),
  getGame: wrap(async (id) => {
    const s = await getDoc(doc(db, 'games', id));
    return s.exists() ? { id, ...s.data() } : null;
  }),
  getSource: wrap(async (game) => {
    const s = await getDocs(query(collection(db, 'games', game.id, 'chunks'), orderBy('n')));
    return s.docs.map((d) => d.data().data).join('');
  }),

  createGame: wrap(async (meta, source) => {
    const u = auth.currentUser;
    if (!u || !current) throw new Error('ログインが必要です');
    const ref = doc(collection(db, 'games'));
    const chunks = meta.type === 'html' ? splitChunks(source) : [];
    const b = writeBatch(db);
    b.set(ref, {
      ...meta, likeCount: 0, hidden: false, authorUid: u.uid, authorName: current.displayName, authorAvatar: current.avatar,
      chunkCount: chunks.length, createdAt: now(), updatedAt: now(),
    });
    chunks.forEach((c, i) => b.set(doc(db, 'games', ref.id, 'chunks', pad(i)), { n: i, data: c }));
    await b.commit();
    return ref.id;
  }),
  updateGame: wrap(async (id, meta, source) => {
    const ref = doc(db, 'games', id);
    const old = await getDoc(ref);
    if (!old.exists()) throw new Error('ゲームが見つかりません');
    const oldCount = old.data().chunkCount || 0;
    const b = writeBatch(db);
    let newCount = oldCount;
    if (meta.type !== 'html') newCount = 0;
    if (meta.type === 'html' && source != null) {
      const chunks = splitChunks(source);
      newCount = chunks.length;
      chunks.forEach((c, i) => b.set(doc(db, 'games', id, 'chunks', pad(i)), { n: i, data: c }));
    }
    for (let i = newCount; i < oldCount; i++) b.delete(doc(db, 'games', id, 'chunks', pad(i)));
    b.update(ref, { ...meta, chunkCount: newCount, updatedAt: now() });
    await b.commit();
  }),
  deleteGame: wrap(async (id) => {
    for (const sub of ['chunks', 'comments', 'likes', 'scores', 'reactions']) {
      const s = await getDocs(collection(db, 'games', id, sub));
      for (let i = 0; i < s.docs.length; i += 400) {
        const b = writeBatch(db);
        s.docs.slice(i, i + 400).forEach((d) => b.delete(d.ref));
        await b.commit();
      }
    }
    await deleteDoc(doc(db, 'games', id));
  }),
  // ---- スタンプ(リアクション) ----
  reactions: wrap(async (id) => {
    const s = await getDocs(query(collection(db, 'games', id, 'reactions'), limit(500)));
    const counts = {};
    let mine = null;
    s.docs.forEach((d) => {
      const t = d.data().type;
      counts[t] = (counts[t] || 0) + 1;
      if (auth.currentUser && d.id === auth.currentUser.uid) mine = t;
    });
    return { counts, mine };
  }),
  setReaction: wrap(async (id, type) => {
    const uid = auth.currentUser && auth.currentUser.uid;
    if (!uid) throw new Error('ログインが必要です');
    const ref = doc(db, 'games', id, 'reactions', uid);
    if (type) await setDoc(ref, { uid, type, at: now() }); else await deleteDoc(ref);
  }),
  listUsers: wrap(async () => {
    const s = await getDocs(query(collection(db, 'users'), limit(300)));
    return s.docs.map((d) => ({ uid: d.id, ...d.data() })).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }),

  // ---- 対戦の部屋(つなぐための「連絡所」。ゲームの動きそのものは通りません) ----
  roomCreate: wrap(async (gameId, maxPlayers, pid, name) => {
    const uid = auth.currentUser && auth.currentUser.uid;
    if (!uid) throw new Error('ログインが必要です');
    const CH = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    for (let t = 0; t < 8; t++) {
      const code = Array.from({ length: 4 }, () => CH[Math.floor(Math.random() * CH.length)]).join('');
      const ref = doc(db, 'rooms', code);
      if ((await getDoc(ref)).exists()) continue;
      await setDoc(ref, { gameId, hostUid: uid, hostPid: pid, max: maxPlayers, status: 'lobby', roster: [], createdAt: now() });
      await setDoc(doc(db, 'rooms', code, 'peers', pid), { pid, uid, name, joinedAt: now() });
      return code;
    }
    throw new Error('部屋を作れませんでした。もう一度試してください');
  }),
  roomGet: wrap(async (code) => {
    const d = await getDoc(doc(db, 'rooms', code));
    return d.exists() ? d.data() : null;
  }),
  roomJoin: wrap(async (code, pid, name) => {
    const uid = auth.currentUser && auth.currentUser.uid;
    if (!uid) throw new Error('ログインが必要です');
    const d = await getDoc(doc(db, 'rooms', code));
    if (!d.exists() || now() - d.data().createdAt > 6 * 3600 * 1000) throw new Error('その合言葉の部屋は見つかりません');
    const r = d.data();
    if (r.status !== 'lobby') throw new Error('その部屋はもう始まっています');
    const peers = await getDocs(collection(db, 'rooms', code, 'peers'));
    if (peers.size >= r.max) throw new Error('その部屋はいっぱいです');
    await setDoc(doc(db, 'rooms', code, 'peers', pid), { pid, uid, name, joinedAt: now() });
    return r;
  }),
  roomWatch(code, cb) {
    return onSnapshot(doc(db, 'rooms', code), (d) => cb(d.exists() ? d.data() : null), () => cb(null));
  },
  roomWatchPeers(code, cb) {
    return onSnapshot(collection(db, 'rooms', code, 'peers'), (s) => cb(s.docs.map((d) => d.data()).sort((a, b) => a.joinedAt - b.joinedAt || (a.pid < b.pid ? -1 : 1))), () => {});
  },
  roomWatchSignals(code, pid, cb) {
    const uid = auth.currentUser && auth.currentUser.uid;
    const q = query(collection(db, 'rooms', code, 'signals'), where('toUid', '==', uid), where('to', '==', pid));
    return onSnapshot(q, (s) => cb(s.docs.map((d) => ({ id: d.id, ...d.data() }))), () => {});
  },
  roomSignal: wrap(async (code, sig) => {
    const uid = auth.currentUser && auth.currentUser.uid;
    await addDoc(collection(db, 'rooms', code, 'signals'), { ...sig, toUid: sig.to.split(':')[0], fromUid: uid, at: now() });
  }),
  roomAck(code, id) { return deleteDoc(doc(db, 'rooms', code, 'signals', id)).catch(() => {}); },
  roomSetStatus: wrap(async (code, status, roster) => { await updateDoc(doc(db, 'rooms', code), { status, roster: roster || [] }); }),
  async roomLeave(code, pid, isHost) {
    try {
      if (isHost) {
        const peers = await getDocs(collection(db, 'rooms', code, 'peers'));
        await Promise.all(peers.docs.map((d) => deleteDoc(d.ref).catch(() => {})));
        await deleteDoc(doc(db, 'rooms', code));
      } else {
        await deleteDoc(doc(db, 'rooms', code, 'peers', pid));
      }
    } catch { /* ignore */ }
  },

  // 遊ばれた回数(ログインしていなくても +1 できる)
  addPlay: wrap(async (id) => { await updateDoc(doc(db, 'games', id), { playCount: increment(1) }); }),
  setHidden: wrap(async (id, hidden) => { await updateDoc(doc(db, 'games', id), { hidden: !!hidden }); }),

  // ---- いいね ----
  hasLiked: wrap(async (id) => {
    if (!auth.currentUser) return false;
    return (await getDoc(doc(db, 'games', id, 'likes', auth.currentUser.uid))).exists();
  }),
  toggleLike: wrap(async (id) => {
    const uid = auth.currentUser && auth.currentUser.uid;
    if (!uid) throw new Error('ログインが必要です');
    const gRef = doc(db, 'games', id);
    const lRef = doc(db, 'games', id, 'likes', uid);
    return runTransaction(db, async (tx) => {
      const [g, l] = await Promise.all([tx.get(gRef), tx.get(lRef)]);
      if (!g.exists()) throw new Error('ゲームが見つかりません');
      const cnt = g.data().likeCount || 0;
      if (l.exists()) {
        tx.delete(lRef); tx.update(gRef, { likeCount: Math.max(0, cnt - 1) });
        return { liked: false, count: Math.max(0, cnt - 1) };
      }
      tx.set(lRef, { at: now() }); tx.update(gRef, { likeCount: cnt + 1 });
      return { liked: true, count: cnt + 1 };
    });
  }),

  // ---- コメント ----
  listComments: wrap(async (id) => {
    const s = await getDocs(query(collection(db, 'games', id, 'comments'), orderBy('createdAt'), limit(200)));
    return s.docs.map((d) => ({ id: d.id, ...d.data() }));
  }),
  addComment: wrap(async (id, text) => {
    if (!current) throw new Error('ログインが必要です');
    const c = { uid: current.uid, name: current.displayName, avatar: current.avatar, text, createdAt: now() };
    const r = await addDoc(collection(db, 'games', id, 'comments'), c);
    return { id: r.id, ...c };
  }),
  deleteComment: wrap(async (gameId, cid) => { await deleteDoc(doc(db, 'games', gameId, 'comments', cid)); }),

  // ---- ひろば(つぶやき) ----
  listPosts: wrap(async () => {
    const s = await getDocs(query(collection(db, 'posts'), orderBy('createdAt', 'desc'), limit(300)));
    return s.docs.map((d) => ({ id: d.id, ...d.data() }));
  }),
  addPost: wrap(async ({ text = '', image = '', kind = 'post', gameId = '', gameTitle = '', parentId = '' }) => {
    if (!current) throw new Error('ログインが必要です');
    const p = { uid: current.uid, name: current.displayName, avatar: current.avatar, text: String(text).slice(0, 300), image, kind, gameId, gameTitle, parentId, pinned: false, likedBy: [], createdAt: now() };
    const r = await addDoc(collection(db, 'posts'), p);
    return { id: r.id, ...p };
  }),
  deletePost: wrap(async (id) => { await deleteDoc(doc(db, 'posts', id)); }),
  togglePostLike: wrap(async (id, liked) => {
    if (!current) throw new Error('ログインが必要です');
    await updateDoc(doc(db, 'posts', id), { likedBy: liked ? arrayRemove(current.uid) : arrayUnion(current.uid) });
  }),
  setPostPinned: wrap(async (id, pinned) => { await updateDoc(doc(db, 'posts', id), { pinned: !!pinned }); }),

  // ---- 通報 ----
  report: wrap(async ({ gameId, gameTitle, commentId = '', commentText = '', reason }) => {
    if (!current) throw new Error('ログインが必要です');
    await addDoc(collection(db, 'reports'), {
      gameId, gameTitle, commentId, commentText, reason, reporterUid: current.uid, reporterName: current.displayName, createdAt: now(),
    });
  }),
  listReports: wrap(async () => {
    const s = await getDocs(query(collection(db, 'reports'), orderBy('createdAt', 'desc'), limit(100)));
    return s.docs.map((d) => ({ id: d.id, ...d.data() }));
  }),
  resolveReport: wrap(async (id) => { await deleteDoc(doc(db, 'reports', id)); }),

  // ---- ハイスコア ----
  submitScore: wrap(async (gameId, score, mode) => {
    if (!current) throw new Error('ログインが必要です');
    const ref = doc(db, 'games', gameId, 'scores', current.uid);
    const old = await getDoc(ref);
    const better = !old.exists() || (mode === 'low' ? score < old.data().score : score > old.data().score);
    if (better) await setDoc(ref, { uid: current.uid, name: current.displayName, avatar: current.avatar, score, at: now() });
    return better;
  }),
  topScores: wrap(async (gameId, mode) => {
    const s = await getDocs(query(collection(db, 'games', gameId, 'scores'), orderBy('score', mode === 'low' ? 'asc' : 'desc'), limit(10)));
    return s.docs.map((d) => d.data());
  }),
  myBestScore: wrap(async (gameId) => {
    if (!auth.currentUser) return null;
    const s = await getDoc(doc(db, 'games', gameId, 'scores', auth.currentUser.uid));
    return s.exists() ? s.data().score : null;
  }),
};

function splitChunks(src) {
  const out = [];
  for (let i = 0; i < src.length; i += CHUNK) out.push(src.slice(i, i + CHUNK));
  return out.length ? out : [''];
}

export default backend;
