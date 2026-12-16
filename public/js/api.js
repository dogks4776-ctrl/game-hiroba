// 画面側はこの api だけを使います。
// Firebase の設定が入っていれば本番(Firebase)、入っていなければデモ(ブラウザ内保存)になります。
// さらに「Claude作」の公式ゲーム(featured/ フォルダ)を一覧に混ぜます。これらは Firebase には入っていません。
import { firebaseConfig } from '../config.js';
import { defaultThumb } from './util.js';

export const isDemo = !firebaseConfig || !firebaseConfig.apiKey || firebaseConfig.apiKey.startsWith('YOUR_');

const mod = isDemo ? await import('./backend-local.js') : await import('./backend-firebase.js');
const base = mod.default;

// ---- 公式(Claude作)ゲーム ----
let featuredCache = null;
async function featuredList() {
  if (featuredCache) return featuredCache;
  try {
    const res = await fetch('featured/index.json', { cache: 'no-cache' });
    const arr = res.ok ? await res.json() : [];
    featuredCache = arr.map((f, i) => ({
      id: f.id, title: f.title, description: f.description || '', controls: f.controls || '', type: 'html', url: '',
      genre: f.genre || '', devices: f.devices || [], scoreMode: 'none', multi: f.multi || null,
      authorUid: 'featured', authorName: 'Claude', authorAvatar: '🤖', likeCount: 0, playCount: 0,
      createdAt: f.createdAt || 0, hidden: false, featured: true, file: f.file,
      thumb: f.thumb || defaultThumb(f.title, i + 3), parentId: '', parentTitle: '',
    }));
  } catch { featuredCache = []; }
  return featuredCache;
}
const isF = (x) => typeof (x && x.id !== undefined ? x.id : x) === 'string' && String(x && x.id !== undefined ? x.id : x).startsWith('f-');
const noWrite = () => { throw new Error('Claude作のゲームでは、まだこの操作はできません'); };

export const api = new Proxy(base, {
  get(target, prop) {
    const orig = target[prop];
    if (typeof orig !== 'function') return orig;
    const call = (...a) => orig.apply(target, a);
    switch (prop) {
      case 'listGames': return async (...a) => [...(await featuredList()), ...(await call(...a))];
      case 'getGame': return async (id) => (isF(id) ? (await featuredList()).find((g) => g.id === id) || null : call(id));
      case 'getSource': return async (g) => {
        if (!isF(g)) return call(g);
        const res = await fetch('featured/' + g.file, { cache: 'no-cache' });
        if (!res.ok) throw new Error('ゲームを読み込めませんでした');
        return res.text();
      };
      case 'addPlay': case 'listDerived': case 'listComments': case 'topScores':
        return async (id, ...a) => (isF(id) ? [] : call(id, ...a));
      case 'hasLiked': return async (id) => (isF(id) ? false : call(id));
      case 'myBestScore': return async (id, ...a) => (isF(id) ? null : call(id, ...a));
      case 'reactions': return async (id) => (isF(id) ? { counts: {}, mine: null } : call(id));
      case 'toggleLike': case 'setReaction': case 'addComment': case 'submitScore': case 'report':
        return async (a0, ...a) => {
          const id = a0 && typeof a0 === 'object' ? a0.gameId : a0;
          if (isF(id)) noWrite();
          return call(a0, ...a);
        };
      default: return orig.bind(target);
    }
  },
});
