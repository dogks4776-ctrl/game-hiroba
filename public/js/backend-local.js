// デモモード用のバックエンド。データはこのブラウザの localStorage の中だけに保存されます。
// (Firebase の設定をしていない状態でも、画面の動きを試せるようにするためのもの)
// ※ デモ用なのでパスワードはそのまま保存されます。本番では Firebase が安全に管理します。
import { defaultThumb, normName, cleanDisplay, nameProblem, NAME_MAX } from './util.js';

const KEY = 'gamehub-demo-v1';
let S = null;
const listeners = new Set();
const clone = (o) => JSON.parse(JSON.stringify(o));
const rid = (p) => p + Math.random().toString(36).slice(2, 10);
const persist = () => localStorage.setItem(KEY, JSON.stringify(S));
const need = (cond, msg) => { if (!cond) throw new Error(msg); };

function currentUser() {
  const uid = S.session;
  if (!uid || !S.users[uid]) return null;
  return { uid, ...clone(S.users[uid]), isAdmin: !!S.admins[uid] };
}
const emit = () => { const u = currentUser(); listeners.forEach((cb) => cb(u)); };
const me = () => { const u = currentUser(); need(u, 'ログインが必要です'); return u; };

async function seed() {
  S.users.system = { username: 'gamehub', displayName: 'ゲーム広場チーム', bio: 'サンプルゲームを置いています', avatar: '🎮', createdAt: Date.now() };
  try {
    const res = await fetch('./samples/tap-game.html');
    if (!res.ok) return;
    const html = await res.text();
    const id = rid('g');
    S.games[id] = {
      title: 'タップチャレンジ(サンプル)',
      description: '30秒で、出てくる丸をどれだけタップできるかのシンプルなゲームです。ピンクの大きい丸は1点、黄色の小さい丸は3点。ハイスコアはランキングに載ります。',
      type: 'html', url: '', chunkCount: 1, devices: ['ipad', 'phone', 'pc'], genre: 'アーケード',
      controls: 'タップ(クリック)で丸をたたく', scoreMode: 'high', thumb: defaultThumb('タップ'),
      likeCount: 0, authorUid: 'system', authorName: 'ゲーム広場チーム', authorAvatar: '🎮',
      parentId: '', parentTitle: '', hidden: false, createdAt: Date.now(), updatedAt: Date.now(),
    };
    S.src[id] = html;
  } catch { /* サンプルが読めなくても続行 */ }
}

async function init() {
  try { S = JSON.parse(localStorage.getItem(KEY)); } catch { S = null; }
  if (!S || !S.users) {
    S = { users: {}, pw: {}, games: {}, src: {}, likes: {}, comments: {}, reports: {}, scores: {}, admins: {}, posts: {}, session: null };
    await seed();
    persist();
  }
}
await init();

const ROOMS_KEY = 'gamehub-demo-rooms-v1';
const rooms = () => { try { return JSON.parse(localStorage.getItem(ROOMS_KEY) || '{}'); } catch { return {}; } };
const saveRooms = (R) => localStorage.setItem(ROOMS_KEY, JSON.stringify(R));
function pollWatch(read, cb) {
  let last = null;
  const tick = () => { const v = JSON.stringify(read()); if (v !== last) { last = v; cb(JSON.parse(v)); } };
  tick();
  const t = setInterval(tick, 200);
  return () => clearInterval(t);
}
const withId = (id, g) => ({ id, ...clone(g) });

const backend = {
  mode: 'demo',

  onAuthChange(cb) { listeners.add(cb); setTimeout(() => cb(currentUser()), 0); return () => listeners.delete(cb); },
  currentUser,

  async signUp(username, password) {
    const typed = username;
    username = normName(typed);
    need(!nameProblem(typed), nameProblem(typed));
    need(password.length >= 6, 'パスワードは6文字以上にしてください');
    need(!Object.values(S.users).some((u) => u.username === username), 'そのユーザー名はすでに使われています');
    const uid = rid('u');
    const first = Object.keys(S.users).filter((k) => k !== 'system').length === 0;
    S.users[uid] = { username, displayName: cleanDisplay(typed).slice(0, NAME_MAX), bio: '', avatar: '🎮', createdAt: Date.now() };
    S.pw[uid] = password;
    if (first) S.admins[uid] = true; // デモでは最初に登録した人を管理者にする
    S.session = uid;
    persist(); emit();
    return currentUser();
  },
  async signIn(username, password) {
    username = normName(username);
    const uid = Object.keys(S.users).find((k) => S.users[k].username === username);
    need(uid && S.pw[uid] === password, 'ユーザー名かパスワードが違います');
    S.session = uid; persist(); emit();
    return currentUser();
  },
  async signOut() { S.session = null; persist(); emit(); },
  async changePassword(oldPw, newPw) {
    const u = me();
    need(S.pw[u.uid] === oldPw, '今のパスワードが違います');
    need(newPw.length >= 6, '新しいパスワードは6文字以上にしてください');
    S.pw[u.uid] = newPw; persist();
  },

  async getProfile(uid) {
    const u = S.users[uid];
    return u ? { uid, ...clone(u) } : null;
  },
  async updateProfile({ displayName, bio, avatar }) {
    const u = me();
    Object.assign(S.users[u.uid], { displayName, bio, avatar });
    for (const g of Object.values(S.games)) {
      if (g.authorUid === u.uid) { g.authorName = displayName; g.authorAvatar = avatar; }
    }
    persist(); emit();
  },

  async listGames() {
    return Object.entries(S.games).map(([id, g]) => withId(id, g)).sort((a, b) => b.createdAt - a.createdAt).slice(0, 100);
  },
  async listUserGames(uid) {
    return Object.entries(S.games).filter(([, g]) => g.authorUid === uid).map(([id, g]) => withId(id, g)).sort((a, b) => b.createdAt - a.createdAt);
  },
  async listDerived(id) {
    return Object.entries(S.games).filter(([, g]) => g.parentId === id).map(([k, g]) => withId(k, g));
  },
  async getGame(id) { return S.games[id] ? withId(id, S.games[id]) : null; },
  async getSource(game) { return S.src[game.id] || ''; },

  async createGame(meta, source) {
    const u = me();
    const id = rid('g');
    const now = Date.now();
    S.games[id] = {
      ...clone(meta), likeCount: 0, hidden: false, authorUid: u.uid, authorName: u.displayName, authorAvatar: u.avatar,
      chunkCount: meta.type === 'html' ? 1 : 0, createdAt: now, updatedAt: now,
    };
    if (meta.type === 'html') S.src[id] = source;
    persist();
    return id;
  },
  async updateGame(id, meta, source) {
    const u = me();
    const g = S.games[id];
    need(g, 'ゲームが見つかりません');
    need(g.authorUid === u.uid || u.isAdmin, '編集できるのは投稿した人だけです');
    Object.assign(g, clone(meta), { updatedAt: Date.now() });
    if (meta.type === 'html') { if (source != null) S.src[id] = source; g.chunkCount = 1; } else { g.chunkCount = 0; delete S.src[id]; }
    persist();
  },
  async deleteGame(id) {
    const u = me();
    const g = S.games[id];
    if (!g) return;
    need(g.authorUid === u.uid || u.isAdmin, '削除できるのは投稿した人と管理者だけです');
    delete S.games[id]; delete S.src[id]; delete S.likes[id]; delete S.comments[id]; delete S.scores[id];
    if (S.reactions) delete S.reactions[id];
    persist();
  },
  async setHidden(id, hidden) {
    need(me().isAdmin, '管理者だけができる操作です');
    S.games[id].hidden = !!hidden; persist();
  },

  async hasLiked(id) { const u = currentUser(); return !!(u && S.likes[id] && S.likes[id][u.uid]); },
  async toggleLike(id) {
    const u = me();
    const g = S.games[id];
    need(g, 'ゲームが見つかりません');
    S.likes[id] = S.likes[id] || {};
    if (S.likes[id][u.uid]) { delete S.likes[id][u.uid]; g.likeCount = Math.max(0, g.likeCount - 1); }
    else { S.likes[id][u.uid] = true; g.likeCount += 1; }
    persist();
    return { liked: !!S.likes[id][u.uid], count: g.likeCount };
  },

  async listPosts() { S.posts = S.posts || {}; return Object.entries(S.posts).map(([id, p]) => ({ id, ...clone(p) })).sort((a, b) => b.createdAt - a.createdAt); },
  async addPost({ text = '', image = '', kind = 'post', gameId = '', gameTitle = '', parentId = '' }) {
    const u = me(); S.posts = S.posts || {};
    need(kind !== 'news' || u.isAdmin, '管理者だけです');
    const id = rid('p');
    S.posts[id] = { uid: u.uid, name: u.displayName, avatar: u.avatar, text: String(text).slice(0, 300), image, kind, gameId, gameTitle, parentId, pinned: false, likedBy: [], createdAt: Date.now() };
    persist(); return { id, ...clone(S.posts[id]) };
  },
  async deletePost(id) { const u = me(); const p = (S.posts || {})[id]; need(p && (p.uid === u.uid || u.isAdmin), '消せません'); delete S.posts[id]; persist(); },
  async togglePostLike(id, liked) { const u = me(); const p = S.posts[id]; need(p, 'なし'); p.likedBy = (p.likedBy || []).filter((x) => x !== u.uid); if (!liked) p.likedBy.push(u.uid); persist(); },
  async setPostPinned(id, pinned) { need(me().isAdmin, '管理者だけです'); S.posts[id].pinned = !!pinned; persist(); },

  async listComments(id) { return clone(S.comments[id] || []); },
  async addComment(id, text) {
    const u = me();
    need(S.games[id], 'ゲームが見つかりません');
    S.comments[id] = S.comments[id] || [];
    const c = { id: rid('c'), uid: u.uid, name: u.displayName, avatar: u.avatar, text, createdAt: Date.now() };
    S.comments[id].push(c); persist();
    return clone(c);
  },
  async deleteComment(gameId, cid) {
    const u = me();
    const list = S.comments[gameId] || [];
    const c = list.find((x) => x.id === cid);
    if (!c) return;
    const g = S.games[gameId];
    need(c.uid === u.uid || u.isAdmin || (g && g.authorUid === u.uid), '削除できません');
    S.comments[gameId] = list.filter((x) => x.id !== cid); persist();
  },

  async report({ gameId, gameTitle, commentId = '', commentText = '', reason }) {
    const u = me();
    const id = rid('r');
    S.reports[id] = { gameId, gameTitle, commentId, commentText, reason, reporterUid: u.uid, reporterName: u.displayName, createdAt: Date.now() };
    persist();
  },
  async listReports() {
    need(me().isAdmin, '管理者だけが見られます');
    return Object.entries(S.reports).map(([id, r]) => ({ id, ...clone(r) })).sort((a, b) => b.createdAt - a.createdAt);
  },
  async resolveReport(id) { need(me().isAdmin, '管理者だけができる操作です'); delete S.reports[id]; persist(); },

  async submitScore(gameId, score, mode) {
    const u = me();
    S.scores[gameId] = S.scores[gameId] || {};
    const old = S.scores[gameId][u.uid];
    const better = !old || (mode === 'low' ? score < old.score : score > old.score);
    if (better) S.scores[gameId][u.uid] = { uid: u.uid, name: u.displayName, avatar: u.avatar, score, at: Date.now() };
    persist();
    return better;
  },
  // ---- 対戦の部屋(デモ版: ブラウザのタブ同士で動作確認できるよう、localStorage を使う) ----
  async roomCreate(gameId, maxPlayers, pid, name) {
    const u = me();
    const R = rooms();
    const CH = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    let code;
    do { code = Array.from({ length: 4 }, () => CH[Math.floor(Math.random() * CH.length)]).join(''); } while (R[code]);
    R[code] = { room: { gameId, hostUid: u.uid, hostPid: pid, max: maxPlayers, status: 'lobby', roster: [], createdAt: Date.now() }, peers: { [pid]: { pid, uid: u.uid, name, joinedAt: Date.now() } }, signals: {} };
    saveRooms(R);
    return code;
  },
  async roomGet(code) { const r = rooms()[code]; return r ? clone(r.room) : null; },
  async roomJoin(code, pid, name) {
    const u = me();
    const R = rooms();
    const r = R[code];
    need(r && Date.now() - r.room.createdAt < 6 * 3600 * 1000, 'その合言葉の部屋は見つかりません');
    need(r.room.status === 'lobby', 'その部屋はもう始まっています');
    need(Object.keys(r.peers).length < r.room.max, 'その部屋はいっぱいです');
    r.peers[pid] = { pid, uid: u.uid, name, joinedAt: Date.now() };
    saveRooms(R);
    return clone(r.room);
  },
  roomWatch(code, cb) { return pollWatch(() => { const r = rooms()[code]; return r ? r.room : null; }, cb); },
  roomWatchPeers(code, cb) { return pollWatch(() => { const r = rooms()[code]; return r ? Object.values(r.peers).sort((a, b) => a.joinedAt - b.joinedAt || (a.pid < b.pid ? -1 : 1)) : []; }, cb); },
  roomWatchSignals(code, pid, cb) { return pollWatch(() => { const r = rooms()[code]; return r ? Object.entries(r.signals).filter(([, s]) => s.to === pid).map(([id, s]) => ({ id, ...s })) : []; }, cb); },
  async roomSignal(code, sig) {
    const R = rooms();
    if (!R[code]) return;
    R[code].signals[rid('s')] = { ...sig, at: Date.now() };
    saveRooms(R);
  },
  async roomAck(code, id) { const R = rooms(); if (R[code]) { delete R[code].signals[id]; saveRooms(R); } },
  async roomSetStatus(code, status, roster) { const R = rooms(); if (R[code]) { R[code].room.status = status; R[code].room.roster = roster || []; saveRooms(R); } },
  async roomLeave(code, pid, isHost) {
    const R = rooms();
    if (!R[code]) return;
    if (isHost) delete R[code]; else delete R[code].peers[pid];
    saveRooms(R);
  },
  async reactions(id) {
    const r = (S.reactions && S.reactions[id]) || {};
    const u = currentUser();
    const counts = {};
    Object.values(r).forEach((t) => { counts[t] = (counts[t] || 0) + 1; });
    return { counts, mine: u ? r[u.uid] || null : null };
  },
  async setReaction(id, type) {
    const u = me();
    S.reactions = S.reactions || {};
    S.reactions[id] = S.reactions[id] || {};
    if (type) S.reactions[id][u.uid] = type; else delete S.reactions[id][u.uid];
    persist();
  },
  async listUsers() { return Object.entries(S.users).map(([uid, u]) => ({ uid, ...clone(u) })).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)); },
  async addPlay(id) { const g = S.games[id]; if (g) { g.playCount = (g.playCount || 0) + 1; persist(); } },
  async topScores(gameId, mode) {
    const arr = Object.values(S.scores[gameId] || {}).map(clone);
    arr.sort((a, b) => (mode === 'low' ? a.score - b.score : b.score - a.score));
    return arr.slice(0, 10);
  },
  async myBestScore(gameId) {
    const u = currentUser();
    return u && S.scores[gameId] && S.scores[gameId][u.uid] ? S.scores[gameId][u.uid].score : null;
  },
};

export default backend;
