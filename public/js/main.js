// ルーター(URLの # 以降で画面を切り替える)とヘッダー
import { api, isDemo } from './api.js';
import { siteName } from '../config.js';
import { state, go, loginUrl } from './state.js';
import { h, toast } from './util.js';
import * as V from './views.js';

const app = document.getElementById('app');
const header = document.getElementById('header');
const footer = document.getElementById('footer');
let cleanup = null;
let authReady = false;
let renderToken = 0;

function drawHeader() {
  const me = state.me;
  header.replaceChildren(
    h('a', { class: 'brand', href: '#/' }, h('span', { class: 'logo' }, '🎮'), siteName),
    h('nav', {},
      h('a', { href: '#/feed' }, 'ひろば'),
      h('a', { href: '#/guide' }, 'ガイド'),
      h('a', { class: 'btn primary small', href: '#/post' }, '＋ 投稿'),
      me && me.isAdmin ? h('a', { href: '#/admin' }, '管理') : null,
      me
        ? h('a', { class: 'me', href: '#/user/' + me.uid, title: me.displayName }, h('span', { class: 'avatar sm' }, me.avatar), h('span', { class: 'me-name' }, me.displayName))
        : h('a', { class: 'btn small', href: loginUrl('#/') }, 'ログイン'),
      me ? h('a', { href: '#/settings', 'aria-label': '設定' }, '⚙') : null));
  const banner = document.getElementById('demo-banner');
  banner.hidden = !isDemo;
  if (isDemo) banner.textContent = '🧪 デモモード: データはこのブラウザの中だけに保存されます。公開するには README の手順で Firebase を設定してください。';
  const themeBtn = h('button', { class: 'link', type: 'button', onClick: () => {
    const now = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
    document.documentElement.dataset.theme = now;
    try { localStorage.setItem('gh_theme', now); } catch { /* ignore */ }
    drawHeader();
  } }, document.documentElement.dataset.theme === 'light' ? '🌙 暗い見た目にする' : '☀️ 明るい見た目にする');
  footer.replaceChildren(siteName + ' ・ みんなでつくるゲームのひろば ・ ', h('a', { href: '#/guide' }, '投稿ガイド'), ' ・ ', h('a', { href: '#/welcome' }, 'このサイトについて'), ' ・ ', themeBtn);
}

function parse() {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, qs] = raw.split('?');
  return { parts: path.split('/').filter(Boolean), params: new URLSearchParams(qs || '') };
}

async function route() {
  if (!authReady) return;
  const token = ++renderToken;
  const { parts, params } = parse();
  if (cleanup) { try { cleanup(); } catch { /* ignore */ } cleanup = null; }
  window.scrollTo(0, 0);

  const needLogin = (p) => {
    if (!state.me) { go(loginUrl(location.hash)); return true; }
    return false;
  };

  let view;
  try {
    const [a, b] = parts;
    if (!a) {
      let seen = true;
      try { seen = !!localStorage.getItem('gh_seen'); } catch { /* ignore */ }
      view = (!state.me && !seen) ? await V.viewWelcome() : await V.viewHome();
    }
    else if (a === 'welcome') view = await V.viewWelcome();
    else if (a === 'feed') view = await V.viewFeed();
    else if (a === 'game' && b) view = await V.viewGame(b);
    else if (a === 'post') { if (needLogin()) return; view = await V.viewEditor({ parentId: params.get('parent') }); }
    else if (a === 'edit' && b) { if (needLogin()) return; view = await V.viewEditor({ id: b }); }
    else if (a === 'login') view = await V.viewLogin(params);
    else if (a === 'user' && b) view = await V.viewUser(b);
    else if (a === 'settings') { if (needLogin()) return; view = await V.viewSettings(); }
    else if (a === 'admin') { if (needLogin()) return; view = await V.viewAdmin(); }
    else if (a === 'guide') view = await V.viewGuide();
    else view = { el: h('div', { class: 'page' }, h('div', { class: 'empty' }, h('p', {}, 'ページが見つかりません'), h('a', { class: 'btn', href: '#/' }, 'ホームへ'))) };
  } catch (e) {
    console.error(e);
    view = { el: h('div', { class: 'page' }, h('div', { class: 'empty' }, h('p', {}, '読み込みに失敗しました: ' + e.message), h('button', { class: 'btn', onClick: () => route() }, 'もういちど'))) };
  }
  if (token !== renderToken) { if (view.cleanup) view.cleanup(); return; } // 古い描画は捨てる
  cleanup = view.cleanup || null;
  document.title = (view.title ? view.title + ' | ' : '') + siteName;
  app.replaceChildren(view.el);
}

addEventListener('hashchange', route);
api.onAuthChange((u) => {
  const first = !authReady;
  const changedUser = (state.me && state.me.uid) !== (u && u.uid);
  state.me = u;
  authReady = true;
  drawHeader();
  if (first || changedUser) route();
});
setTimeout(() => { if (!authReady) app.replaceChildren(h('p', { class: 'loading' }, '接続に時間がかかっています…ネットワークや config.js の設定を確認してください')); }, 8000);
window.addEventListener('unhandledrejection', (e) => { console.error(e.reason); });
