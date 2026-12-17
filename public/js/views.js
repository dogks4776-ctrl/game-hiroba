// すべての画面(一覧・ゲーム・投稿・ログイン・プロフィール・管理・ガイド)
import { api, isDemo } from './api.js';
import * as config from '../config.js';

// 対戦機能のオン/オフ(config.js の features.multiplayer。書いてなければオン)
const MULTI_ON = !(config.features && config.features.multiplayer === false);
import { state, go, loginUrl } from './state.js';
import { createPlayer } from './sandbox.js';
import { hostRoom, joinRoom } from './room.js';
import {
  h, GENRES, DEVICES, AVATARS, LIMITS, nameProblem, fmtDate, toast, copyText, fileToText,
  imageFileToThumb, normalizeThumb, defaultThumb,
} from './util.js';

// ---------- 共通パーツ ----------
const deviceLabel = (id) => (DEVICES.find((d) => d.id === id) || {}).label || id;
const thumbCache = new Map();
function safeThumb(g) {
  if (typeof g.thumb === 'string' && (g.thumb.startsWith('data:image/') || (g.featured && g.thumb.startsWith('featured/thumbs/')))) return g.thumb;
  if (!thumbCache.has(g.title)) thumbCache.set(g.title, defaultThumb(g.title));
  return thumbCache.get(g.title);
}
const avatar = (emoji, cls = '') => h('span', { class: 'avatar ' + cls }, emoji || '🎮');
const loginPrompt = (msg) => {
  toast(msg || 'ログインが必要です');
  go(loginUrl());
};

function modal({ title, body, buttons }) {
  const overlay = h('div', { class: 'modal-overlay' });
  const close = () => overlay.remove();
  const box = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' },
    h('h3', {}, title), body,
    h('div', { class: 'row end' }, buttons.map((b) => h('button', {
      class: 'btn ' + (b.kind || ''), type: 'button', onClick: () => b.onClick ? b.onClick(close) : close(),
    }, b.label))));
  overlay.append(box);
  overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
  document.body.append(overlay);
  return close;
}

function reportDialog(onSubmit) {
  const sel = h('select', {}, ['不適切な内容', '危険・あやしい(個人情報を聞かれる等)', '著作権・パクリ', 'その他'].map((x) => h('option', { value: x }, x)));
  const detail = h('textarea', { rows: 3, maxLength: 200, placeholder: 'くわしく(なくてもOK)' });
  modal({
    title: '通報する',
    body: h('div', { class: 'stack' }, h('p', { class: 'muted' }, '管理者が確認します。'), sel, detail),
    buttons: [
      { label: 'やめる' },
      { label: '通報する', kind: 'danger', onClick: async (close) => {
        try { await onSubmit(sel.value + (detail.value.trim() ? ': ' + detail.value.trim() : '')); toast('通報しました。ありがとう!'); close(); }
        catch (e) { toast(e.message, 'err'); }
      } },
    ],
  });
}

function gameCard(g, { showHidden = false } = {}) {
  return h('a', { class: 'card', href: '#/game/' + g.id },
    h('div', { class: 'thumb' },
      h('img', { src: safeThumb(g), alt: '', loading: 'lazy' }),
      g.hidden && showHidden ? h('span', { class: 'badge warn corner' }, '非表示中') : null),
    h('div', { class: 'card-body' },
      h('h3', { class: 'card-title' }, g.title),
      h('div', { class: 'card-meta' },
        h('span', { class: 'by' }, avatar(g.authorAvatar, 'sm'), g.authorName),
        h('span', { class: 'likes' }, '▶ ' + (g.playCount || 0) + '  ♥ ' + (g.likeCount || 0))),
      h('div', { class: 'badges' },
        g.featured ? h('span', { class: 'badge claude' }, '🤖 Claude作') : null,
        g.multi && MULTI_ON ? h('span', { class: 'badge multi' }, '👥 対戦') : null,
        g.genre ? h('span', { class: 'badge genre' }, g.genre) : null,
        (g.devices || []).map((d) => h('span', { class: 'badge' }, deviceLabel(d))))));
}

// ---------- 共有(URLコピー / QRコード) ----------
let qrLoading = null;
function loadQr() {
  if (window.qrcode) return Promise.resolve(window.qrcode);
  if (!qrLoading) {
    qrLoading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'js/vendor/qrcode.js';
      s.onload = () => (window.qrcode ? resolve(window.qrcode) : reject(new Error('QR')));
      s.onerror = () => { qrLoading = null; reject(new Error('QR')); };
      document.head.append(s);
    });
  }
  return qrLoading;
}
function shareDialog(g, roomCode) {
  const url = location.origin + location.pathname + '#/game/' + g.id + (roomCode ? '?room=' + roomCode : '');
  const qrBox = h('div', { class: 'qr-box' }, h('span', { class: 'muted' }, 'QRコードを作っています…'));
  loadQr().then((qrcode) => {
    const qr = qrcode(0, 'M'); qr.addData(url); qr.make();
    qrBox.replaceChildren(h('img', { class: 'qr', alt: 'QRコード', src: qr.createDataURL(8, 4) }));
  }).catch(() => qrBox.replaceChildren(h('span', { class: 'muted' }, 'QRコードは作れませんでした(URLのコピーは使えます)')));
  const input = h('input', { type: 'text', readonly: true, value: url, onClick: (e) => e.target.select() });
  modal({
    title: roomCode ? '🔗 友達を部屋にさそう' : '🔗 このゲームを友達に教える',
    body: h('div', { class: 'stack' }, h('p', { class: 'muted' }, roomCode ? '合言葉は ' + roomCode + ' です。このURLを開くと、合言葉が入った状態で始まります。' : '「' + g.title + '」のURLです。QRコードを友達のカメラで読み取ってもOK。'), input, qrBox),
    buttons: [
      { label: 'とじる' },
      ...(navigator.share ? [{ label: '📤 送る', onClick: () => { navigator.share({ title: g.title, url }).catch(() => {}); } }] : []),
      { label: '📋 URLをコピー', kind: 'primary', onClick: async () => { toast((await copyText(url)) ? 'コピーしました' : 'コピーできませんでした', 'ok'); } },
    ],
  });
}

// ---------- 貼り付けたHTMLの整理とチェック ----------
// Claudeの回答からコピーすると ```html ... ``` がついてくることがあるので外す
function stripFences(text) {
  const m = text.match(/```[a-zA-Z]*\s*\n([\s\S]*?)\n?```/);
  return m ? m[1] : text;
}
function checkHtml(src, scoreMode, multiOn) {
  const out = [];
  if (!src.trim()) return out;
  if (/```/.test(src)) out.push({ kind: 'warn', text: '「```」という記号が入っています。投稿するときに自動で取り除きます。' });
  const body = stripFences(src);
  if (!/<html[\s>]|<!doctype/i.test(body) && !/<script|<canvas|<body|<div/i.test(body)) out.push({ kind: 'err', text: 'HTMLのコードに見えません。ゲームのコード全体を貼れていますか?' });
  if (!/<meta[^>]+viewport/i.test(body)) out.push({ kind: 'warn', text: 'スマホ向けの設定(viewport)がありません。画面が小さく表示されるかもしれません。' });
  const local = [];
  for (const m of body.matchAll(/<(?:script|img|audio|video|source|link)\b[^>]*?\b(?:src|href)\s*=\s*["']([^"']+)["']/gi)) {
    const u = m[1];
    if (/^(https?:|data:|blob:|#|\/\/|javascript:|mailto:)/i.test(u)) continue;
    if (/^<link/i.test(m[0]) && !/rel\s*=\s*["']?stylesheet/i.test(m[0])) continue;
    local.push(u);
  }
  if (local.length) out.push({ kind: 'err', text: '別ファイルを読み込んでいます(' + local.slice(0, 3).join(', ') + ')。このサイトでは表示されません。Claudeに「1つのHTMLファイルにまとめて」と頼んでね。' });
  if (/\b(?:src|href)\s*=\s*["']http:\/\//i.test(body)) out.push({ kind: 'warn', text: 'http:// から始まる読み込みがあります。https:// でないと表示されないことがあります。' });
  if (scoreMode && scoreMode !== 'none' && !/GameHub/.test(body)) out.push({ kind: 'warn', text: 'ハイスコアを選んでいますが、コードに GameHub.submitScore がありません。点数は記録されません。' });
  const usesRoom = /GameHub\.room/.test(body);
  if (MULTI_ON && usesRoom && !multiOn) out.push({ kind: 'warn', text: 'コードに GameHub.room(対戦)が入っています。下の「👥 対戦ゲーム」にチェックを入れてね。' });
  if (MULTI_ON && multiOn && !usesRoom) out.push({ kind: 'warn', text: '「対戦ゲーム」にチェックがありますが、コードに GameHub.room がありません。対戦のゲームではないなら、チェックを外してね。' });
  if (!out.length) out.push({ kind: 'ok', text: '✓ 問題は見つかりませんでした(「プレビューで試す」で動くか確認してね)' });
  return out;
}

const empty = (text, ...extra) => h('div', { class: 'empty' }, h('p', {}, text), ...extra);

// ---------- はじめての人向けの案内 ----------
function welcome() {
  let hidden = false;
  try { hidden = localStorage.getItem('gh_welcome_off') === '1'; } catch { /* ignore */ }
  if (hidden) return null;
  const box = h('section', { class: 'panel welcome' },
    h('h3', {}, '🎮 ゲームの投稿は3ステップ'),
    h('ol', { class: 'steps' },
      h('li', {}, h('b', {}, '登録する'), ' ユーザー名とパスワードだけ。メールは不要です。'),
      h('li', {}, h('b', {}, 'Claudeにゲームを作ってもらう'), ' ', h('a', { href: '#/guide' }, 'ガイド'), ' の文章をコピーして貼ると、このサイト向けに作ってくれます。'),
      h('li', {}, h('b', {}, '貼り付けて投稿'), ' できたコードを「＋投稿」の画面に貼るだけ!')),
    h('div', { class: 'row wrap' },
      h('a', { class: 'btn primary', href: state.me ? '#/post' : '#/login?tab=signup&next=' + encodeURIComponent('#/post') }, state.me ? '＋ ゲームを投稿する' : '登録してはじめる'),
      h('a', { class: 'btn', href: '#/guide' }, '📘 ガイドを見る'),
      h('button', { class: 'btn ghost', type: 'button', onClick: () => { try { localStorage.setItem('gh_welcome_off', '1'); } catch { /* ignore */ } box.remove(); } }, '閉じる')));
  return box;
}

// ---------- ホーム(ゲーム一覧) ----------
export async function viewHome() {
  const all = await api.listGames();
  const isAdmin = !!(state.me && state.me.isAdmin);
  const games = isAdmin ? all : all.filter((g) => !g.hidden);

  let q = '', genre = '', sort = 'new', onlyFav = false;
  const devs = new Set();
  const grid = h('div', { class: 'grid' });
  const shelf = h('section', { class: 'shelf' });
  const count = h('span', { class: 'muted' });

  const render = () => {
    let list = games.filter((g) => {
      if (q) {
        const hay = (g.title + ' ' + (g.description || '') + ' ' + g.authorName).toLowerCase();
        if (!hay.includes(q.toLowerCase())) return false;
      }
      if (onlyFav && !favSet().has(g.id)) return false;
      if (genre && g.genre !== genre) return false;
      for (const d of devs) if (!(g.devices || []).includes(d)) return false;
      return true;
    });
    list = list.slice().sort((a, b) => (sort === 'pop' ? (b.likeCount || 0) - (a.likeCount || 0) || b.createdAt - a.createdAt
      : sort === 'play' ? (b.playCount || 0) - (a.playCount || 0) || b.createdAt - a.createdAt : b.createdAt - a.createdAt));
    grid.replaceChildren(...list.map((g) => gameCard(g, { showHidden: true })));
    count.textContent = list.length + '本のゲーム';
    // 条件をしぼっていないときだけ「人気」の棚を出す
    const popular = games.filter((g) => (g.likeCount || 0) + (g.playCount || 0) > 0)
      .sort((a, b) => ((b.likeCount || 0) * 3 + (b.playCount || 0)) - ((a.likeCount || 0) * 3 + (a.playCount || 0))).slice(0, 4);
    const filtering = q || genre || devs.size || onlyFav;
    shelf.replaceChildren(...(!filtering && games.length >= 5 && popular.length >= 2
      ? [h('h2', { class: 'shelf-title' }, '🔥 人気のゲーム'), h('div', { class: 'grid' }, popular.map((g) => gameCard(g))), h('h2', { class: 'shelf-title' }, '🆕 みんなのゲーム')]
      : []));
    if (!list.length) {
      grid.replaceChildren(empty(games.length ? (onlyFav ? 'お気に入りはまだありません。ゲームの ☆ を押すと、ここに集まります' : '条件に合うゲームがありません') : 'まだゲームがありません。最初の1本を投稿してみよう!',
        h('a', { class: 'btn primary', href: '#/post' }, 'ゲームを投稿する')));
    }
  };

  const search = h('input', { type: 'search', placeholder: 'ゲームを探す…', onInput: (e) => { q = e.target.value.trim(); render(); } });
  const genreSel = h('select', { onChange: (e) => { genre = e.target.value; render(); } },
    h('option', { value: '' }, 'ジャンル: すべて'), GENRES.map((x) => h('option', { value: x }, x)));
  const sortSel = h('select', { onChange: (e) => { sort = e.target.value; render(); } },
    h('option', { value: 'new' }, '新着順'), h('option', { value: 'pop' }, '人気順(いいね)'), h('option', { value: 'play' }, '遊ばれた順'));
  const favChip = h('button', { type: 'button', class: 'chip', 'aria-pressed': 'false', onClick: () => {
    onlyFav = !onlyFav; favChip.classList.toggle('on', onlyFav); favChip.setAttribute('aria-pressed', onlyFav); render();
  } }, '⭐ お気に入り');
  const chips = [favChip, ...DEVICES.map((d) => {
    const b = h('button', { type: 'button', class: 'chip', 'aria-pressed': 'false', onClick: () => {
      if (devs.has(d.id)) devs.delete(d.id); else devs.add(d.id);
      b.classList.toggle('on', devs.has(d.id)); b.setAttribute('aria-pressed', devs.has(d.id));
      render();
    } }, d.label + 'で遊べる');
    return b;
  })];

  const el = h('div', { class: 'page' },
    h('section', { class: 'hero' },
      h('div', {},
        h('h1', {}, 'みんなのゲームで遊ぼう'),
        h('p', {}, '友達がつくったゲームが集まる場所。遊ぶだけならログインはいりません。')),
      h('a', { class: 'btn primary big', href: '#/post' }, '＋ ゲームを投稿する')),
    welcome(),
    h('div', { class: 'filters' }, search, h('div', { class: 'chips' }, chips), genreSel, sortSel),
    shelf, count, grid);
  render();
  return { el, title: '' };
}

// ---------- お気に入り(この端末だけに保存) ----------
function favSet() { try { return new Set(JSON.parse(localStorage.getItem('gh_favs') || '[]')); } catch { return new Set(); } }
function favSave(set) { try { localStorage.setItem('gh_favs', JSON.stringify([...set])); } catch {} }

// ---------- 遊ばれた回数(同じ画面では1回だけ数える) ----------
function countPlay(id) {
  try {
    if (sessionStorage.getItem('gh_played_' + id)) return;
    sessionStorage.setItem('gh_played_' + id, '1');
  } catch { /* ignore */ }
  api.addPlay(id).catch(() => {});
}

// ---------- ゲーム詳細 ----------
export async function viewGame(id) {
  const g = await api.getGame(id);
  const me = state.me;
  const canSee = g && (!g.hidden || (me && (me.isAdmin || me.uid === g.authorUid)));
  if (!canSee) return { el: h('div', { class: 'page' }, empty('ゲームが見つかりませんでした', h('a', { class: 'btn', href: '#/' }, 'ホームへ'))) };

  const isOwner = !!(me && me.uid === g.authorUid);
  const isAdmin = !!(me && me.isAdmin);
  let player = null;

  // --- プレイヤー ---
  const stage = h('div', { class: 'stage' });
  const bar = h('div', { class: 'player-bar' });
  const playBtn = h('button', { class: 'play-overlay', type: 'button', 'aria-label': 'あそぶ' },
    h('img', { src: safeThumb(g), alt: '' }), h('span', { class: 'play-circle' }, '▶'), h('span', { class: 'play-text' }, 'あそぶ'));
  stage.append(playBtn);

  const scoreMode = g.scoreMode || 'none';
  const ranking = h('div', { class: 'panel' });
  let curTop = [];
  const renderRanking = async () => {
    if (scoreMode === 'none') return;
    const [top, mine] = await Promise.all([api.topScores(g.id, scoreMode), api.myBestScore(g.id)]);
    curTop = top;
    ranking.replaceChildren(
      h('h3', {}, '🏆 ランキング ', h('small', { class: 'muted' }, scoreMode === 'low' ? '(小さいほど上位)' : '(大きいほど上位)')),
      top.length
        ? h('ol', { class: 'rank' }, top.map((s, i) => h('li', { class: state.me && s.uid === state.me.uid ? 'me' : '' },
          h('span', { class: 'rk' }, i + 1), avatar(s.avatar, 'sm'), h('span', { class: 'nm' }, s.name), h('span', { class: 'sc' }, String(s.score)))))
        : h('p', { class: 'muted' }, 'まだ記録がありません。いちばん乗りを目指そう!'),
      mine != null ? h('p', { class: 'muted' }, 'あなたのベスト: ' + mine + (top.some((s) => state.me && s.uid === state.me.uid) ? '(ランクイン中!)' : '(あと少しで10位以内を目指そう)')) : null);
  };

  let warned = false;
  const onScore = async (score) => {
    if (scoreMode === 'none') return;
    if (!state.me) {
      if (!warned) { warned = true; toast('ログインするとスコアがランキングに載るよ'); }
      return;
    }
    try {
      const prev = curTop[0];
      const better = await api.submitScore(g.id, score, scoreMode);
      if (better) {
        toast(`ハイスコア更新! ${score}`, 'ok'); renderRanking();
        const beats = !prev || (scoreMode === 'low' ? score < prev.score : score > prev.score);
        if (beats && (!prev || prev.uid !== state.me.uid) && score > 0) {
          api.addPost({ kind: 'score', text: `「${g.title}」で1位になったよ! スコア ${score}`, gameId: g.id, gameTitle: g.title }).catch(() => {});
        }
      }
    } catch (e) { toast(e.message, 'err'); }
  };

  const start = async (liveRoom = null, solo = false) => {
    playBtn.disabled = true;
    playBtn.classList.add('busy');
    try {
      let src = '';
      if (g.type === 'html') src = await api.getSource(g);
      else if (!/^https:\/\//i.test(g.url || '')) throw new Error('このゲームのURLは安全ではないので開けません');
      player = createPlayer(g, src, { onScore, room: liveRoom, solo, soloName: state.me ? (state.me.displayName || state.me.username) : 'あなた' });
      if (!liveRoom || liveRoom.isHost) countPlay(g.id);
      stage.replaceChildren(player.el);
      let paused = false;
      const pauseBtn = h('button', { class: 'btn', type: 'button', onClick: () => {
        paused = !paused; if (paused) player.pause(); else player.resume();
        pauseBtn.textContent = paused ? '▶ さいかい' : '⏸ 一時停止';
      } }, '⏸ 一時停止');
      bar.replaceChildren(
        player.supportsPause && !liveRoom ? pauseBtn : null,
        h('button', { class: 'btn', type: 'button', onClick: () => player.toggleFullscreen() }, '⛶ 全画面'),
        solo && multi ? h('button', { class: 'btn', type: 'button', onClick: () => { if (player) { player.destroy(); player = null; } bar.replaceChildren(); showEntry(); } }, '🚪 対戦メニューにもどる') : null,
        liveRoom
          ? h('button', { class: 'btn', type: 'button', onClick: async () => { if (!confirm('部屋を出ますか?(ほかの人のゲームも終わります)')) return; if (player) { player.destroy(); player = null; } bar.replaceChildren(); await leaveRoom(); showEntry(); } }, '🚪 部屋を出る')
          : h('button', { class: 'btn', type: 'button', onClick: () => { paused = false; pauseBtn.textContent = '⏸ 一時停止'; player.reload(); } }, '↻ はじめから'),
        g.type === 'url' ? h('a', { class: 'btn', href: g.url, target: '_blank', rel: 'noopener noreferrer' }, '↗ 別のタブで開く') : null);
    } catch (e) {
      playBtn.disabled = false; playBtn.classList.remove('busy');
      toast(e.message, 'err');
    }
  };
  playBtn.addEventListener('click', () => start());

  // --- 対戦(部屋): 部屋をつくる / 合言葉で入る → ロビー → スタート ---
  const multi = MULTI_ON && g.multi && g.type === 'html' ? { min: Math.max(2, Math.min(8, Number(g.multi.min) || 2)), max: Math.min(8, Math.max(2, Number(g.multi.max) || 2)) } : null;
  let room = null;
  let roomOffs = [];
  const leaveRoom = async () => {
    roomOffs.forEach((off) => off()); roomOffs = [];
    if (room) { const r = room; room = null; try { await r.leave(); } catch { /* ignore */ } }
  };
  const roomName = () => state.me.displayName || state.me.username || 'ゲスト';
  const watchRoom = () => {
    roomOffs.push(room.on('status', (s) => {
      if (s === 'playing') { if (!player) { stage.classList.remove('lobby-mode'); start(room); } }
      else if (s === 'closed') {
        if (player) { player.destroy(); player = null; }
        bar.replaceChildren();
        leaveRoom().then(() => { toast('部屋が終わりました'); showEntry(); });
      }
    }));
    roomOffs.push(room.on('linkfail', ({ pid, wasOpen }) => {
      const n = ((room && room.members.find((m) => m.pid === pid)) || {}).name || '友達';
      toast(wasOpen ? n + 'さんとの接続が切れました' : n + 'さんとつながりませんでした。全員が同じ Wi-Fi に入っているか確認してね', 'err');
    }));
  };
  function showLobby() {
    stage.classList.add('lobby-mode');
    const list = h('div', { class: 'members' });
    const hint = h('p', { class: 'muted center' });
    const startBtn = h('button', { class: 'btn primary big', type: 'button', onClick: async () => {
      startBtn.disabled = true;
      try { await room.start(); } catch (e) { toast(e.message, 'err'); paint(); }
    } }, '▶ スタート');
    const paint = () => {
      if (!room) return;
      list.replaceChildren(...room.members.map((m, i) => {
        const st = room.stateOf(m.pid);
        return h('div', { class: 'row member' },
          h('b', {}, m.name + (m.pid === room.me.pid ? '(あなた)' : '')), i === 0 ? h('span', { class: 'badge' }, 'ホスト') : null,
          h('span', { class: 'spacer' }),
          h('span', { class: 'conn ' + st }, st === 'open' ? '✓ つながった' : st === 'closed' ? '× つながらなかった' : '… つないでいます'));
      }));
      const n = room.members.length;
      const bad = room.members.some((m) => room.stateOf(m.pid) === 'closed');
      const ok = room.isHost && n >= multi.min && n <= multi.max && room.allConnected();
      startBtn.hidden = !room.isHost;
      startBtn.disabled = !ok;
      hint.textContent = bad ? 'つながらなかった人がいます。全員が同じ Wi-Fi に入っているか確認して、いったん部屋を出て作り直してね'
        : !room.isHost ? 'ホストがスタートするのを待っています…'
        : n < multi.min ? '友達が入るのを待っています…(合言葉を教えてね)'
        : ok ? '全員つながりました! スタートできます' : 'つないでいます…(数秒かかります)';
    };
    roomOffs.push(room.on('members', paint));
    paint();
    stage.replaceChildren(h('div', { class: 'lobby' },
      h('p', { class: 'muted center' }, '合言葉(友達にこれを教えてね)'),
      h('div', { class: 'room-code' }, room.code),
      h('div', { class: 'row wrap center' }, h('button', { class: 'btn', type: 'button', onClick: () => shareDialog(g, room.code) }, '🔗 URL・QRでさそう')),
      list, hint,
      h('p', { class: 'field-note center' }, '💡 全員が同じ Wi-Fi に入っていると、いちばんつながりやすいです。別々の回線やテザリング(インターネット共有)では、つながらないことがあります。'),
      h('div', { class: 'row wrap center' }, startBtn,
        h('button', { class: 'btn ghost', type: 'button', onClick: async () => { await leaveRoom(); showEntry(); } }, '部屋を出る'))));
  }
  const soloBtn = () => h('button', { class: 'btn big', type: 'button', onClick: () => { stage.classList.remove('lobby-mode'); start(null, true); } }, '🎮 ひとりで遊ぶ');
  function showEntry() {
    stage.classList.add('lobby-mode');
    if (!state.me) {
      stage.replaceChildren(h('div', { class: 'lobby' },
        h('h3', { class: 'center' }, '👥 みんなで対戦できるゲーム'),
        h('p', { class: 'muted center' }, '友達と対戦するには、ログインが必要です。ひとりで遊ぶだけなら、ログインはいりません。'),
        h('div', { class: 'row center wrap' }, h('a', { class: 'btn primary big', href: loginUrl(location.hash) }, 'ログイン・登録'), soloBtn())));
      return;
    }
    const prefill = (new URLSearchParams((location.hash.split('?')[1] || ''))).get('room') || '';
    const codeInput = h('input', { type: 'text', class: 'code-input', maxLength: 4, placeholder: 'ABCD', autocapitalize: 'characters', autocomplete: 'off', value: prefill.toUpperCase().slice(0, 4) });
    const makeBtn = h('button', { class: 'btn primary big', type: 'button' }, '🏠 部屋をつくる');
    const joinBtn = h('button', { class: 'btn big', type: 'button' }, '🔑 入る');
    const guard = (btn, fn) => async () => {
      btn.disabled = true;
      try { await fn(); } catch (e) { toast(e.message, 'err'); if (room) await leaveRoom(); }
      btn.disabled = false;
    };
    makeBtn.addEventListener('click', guard(makeBtn, async () => {
      room = await hostRoom({ game: g, uid: state.me.uid, name: roomName(), max: multi.max });
      watchRoom(); showLobby();
    }));
    joinBtn.addEventListener('click', guard(joinBtn, async () => {
      room = await joinRoom({ code: codeInput.value, game: g, uid: state.me.uid, name: roomName() });
      watchRoom(); showLobby();
    }));
    stage.replaceChildren(h('div', { class: 'lobby' },
      h('h3', { class: 'center' }, '👥 みんなで対戦 (' + (multi.min === multi.max ? multi.max + '人' : multi.min + '〜' + multi.max + '人') + ')'),
      h('p', { class: 'muted center' }, '1人が「部屋をつくる」→ 友達は合言葉を入れて「入る」→ 全員つながったらスタート!'),
      h('p', { class: 'field-note center' }, '💡 いっしょに遊ぶ全員が、同じ Wi-Fi に入っていると、つながりやすいです。'),
      h('div', { class: 'row center' }, makeBtn),
      h('div', { class: 'row center wrap' }, codeInput, joinBtn),
      h('p', { class: 'muted center' }, 'ひとりで遊びたいときは、こちら ↓'),
      h('div', { class: 'row center' }, soloBtn())));
  }
  if (multi) showEntry();

  // --- いいね ---
  let likeCount = g.likeCount || 0, liked = false;
  const likeBtn = h('button', { class: 'btn like', type: 'button' });
  const paintLike = () => { likeBtn.textContent = (liked ? '♥ ' : '♡ ') + likeCount; likeBtn.classList.toggle('on', liked); };
  paintLike();
  api.hasLiked(g.id).then((v) => { liked = v; paintLike(); }).catch(() => {});
  likeBtn.addEventListener('click', async () => {
    if (!state.me) return loginPrompt('いいねするにはログインしてね');
    likeBtn.disabled = true;
    try { const r = await api.toggleLike(g.id); liked = r.liked; likeCount = r.count; paintLike(); }
    catch (e) { toast(e.message, 'err'); }
    likeBtn.disabled = false;
  });

  // --- スタンプ ---
  const STAMPS = [['fun', '😆', 'おもしろい'], ['hard', '😵', 'むずい'], ['cute', '🥰', 'かわいい'], ['wow', '🤩', 'すごい']];
  let rx = { counts: {}, mine: null };
  const stampBox = h('div', { class: 'row wrap stamps' });
  const paintStamps = () => {
    stampBox.replaceChildren(...STAMPS.map(([key, emoji, label]) => h('button', {
      class: 'btn stamp' + (rx.mine === key ? ' on' : ''), type: 'button', title: label,
      onClick: async () => {
        if (!state.me) return loginPrompt('スタンプを押すにはログインしてね');
        const next = rx.mine === key ? null : key;
        try {
          await api.setReaction(g.id, next);
          if (rx.mine) rx.counts[rx.mine] = Math.max(0, (rx.counts[rx.mine] || 1) - 1);
          if (next) rx.counts[next] = (rx.counts[next] || 0) + 1;
          rx.mine = next; paintStamps();
        } catch (e) { toast(e.message, 'err'); }
      },
    }, emoji + ' ' + label + ' ' + (rx.counts[key] || 0))));
  };
  paintStamps();
  api.reactions(g.id).then((r) => { rx = r; paintStamps(); }).catch(() => {});

  // --- 操作ボタン類 ---
  const ownerBtns = g.featured ? [] : [
    isOwner || isAdmin ? h('a', { class: 'btn small', href: '#/edit/' + g.id }, '✏️ 編集・コード差し替え') : null,
    isAdmin ? h('button', { class: 'btn small', type: 'button', onClick: async () => {
      try { await api.setHidden(g.id, !g.hidden); toast(g.hidden ? '表示にしました' : '非表示にしました'); location.reload(); } catch (e) { toast(e.message, 'err'); }
    } }, g.hidden ? '👁 表示にする' : '🙈 非表示にする') : null,
    isOwner || isAdmin ? h('button', { class: 'btn small danger', type: 'button', onClick: async () => {
      if (!confirm('このゲームを削除します。元に戻せません。よろしいですか?')) return;
      try { await api.deleteGame(g.id); toast('削除しました'); go('#/'); } catch (e) { toast(e.message, 'err'); }
    } }, '🗑 削除') : null,
  ].filter(Boolean);
  const favBtn = h('button', { class: 'btn', type: 'button', onClick: () => {
    const f = favSet(); if (f.has(g.id)) f.delete(g.id); else f.add(g.id);
    favSave(f); paintFav(); toast(f.has(g.id) ? 'お気に入りに入れました(この端末だけ)' : 'お気に入りから外しました');
  } });
  const paintFav = () => { favBtn.textContent = favSet().has(g.id) ? '⭐ お気に入り済み' : '☆ お気に入り'; };
  paintFav();
  const actions = h('div', { class: 'actions' },
    h('div', { class: 'row wrap' },
      likeBtn, favBtn,
      h('button', { class: 'btn', type: 'button', onClick: () => shareDialog(g) }, '🔗 共有'),
      h('a', { class: 'btn', href: '#/post?parent=' + g.id }, '🔧 改良版を投稿')),
    h('div', { class: 'row wrap actions-sub' },
      ...ownerBtns,
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn small ghost', type: 'button', onClick: () => {
        if (!state.me) return loginPrompt('通報するにはログインしてね');
        reportDialog((reason) => api.report({ gameId: g.id, gameTitle: g.title, reason }));
      } }, '🚩 通報')));

  // --- コメント ---
  const commentList = h('div', { class: 'comments' });
  const loadComments = async () => {
    const list = await api.listComments(g.id);
    commentList.replaceChildren(...(list.length ? list.map((c) => {
      const canDel = state.me && (state.me.uid === c.uid || state.me.isAdmin || state.me.uid === g.authorUid);
      return h('div', { class: 'comment' },
        avatar(c.avatar),
        h('div', { class: 'cbody' },
          h('div', { class: 'chead' }, h('b', {}, c.name), h('span', { class: 'muted' }, ' ' + fmtDate(c.createdAt))),
          h('p', {}, ...(c.text.match(/^(@\S+)( [\s\S]*)?$/) ? [h('b', { class: 'mention' }, RegExp.$1), RegExp.$2 || ''] : [c.text])),
          h('div', { class: 'row small' },
            state.me ? h('button', { class: 'link', type: 'button', onClick: () => {
              ta.value = '@' + c.name + ' ' + ta.value.replace(/^@\S+ /, '');
              ta.focus(); ta.scrollIntoView({ block: 'center', behavior: 'smooth' });
            } }, '↩ 返信') : null,
            canDel ? h('button', { class: 'link', type: 'button', onClick: async () => {
              if (!confirm('このコメントを削除しますか?')) return;
              try { await api.deleteComment(g.id, c.id); loadComments(); } catch (e) { toast(e.message, 'err'); }
            } }, '削除') : null,
            state.me && state.me.uid !== c.uid ? h('button', { class: 'link', type: 'button', onClick: () => reportDialog((reason) =>
              api.report({ gameId: g.id, gameTitle: g.title, commentId: c.id, commentText: c.text.slice(0, 100), reason })) }, '通報') : null)));
    }) : [h('p', { class: 'muted' }, 'まだコメントがありません。感想を書いてみよう!')]));
  };
  const ta = h('textarea', { rows: 2, maxLength: LIMITS.comment, placeholder: '感想やアドバイスを書こう(' + LIMITS.comment + '文字まで)' });
  const sendBtn = h('button', { class: 'btn primary', type: 'button', onClick: async () => {
    const text = ta.value.trim();
    if (!text) return;
    sendBtn.disabled = true;
    try { await api.addComment(g.id, text); ta.value = ''; await loadComments(); } catch (e) { toast(e.message, 'err'); }
    sendBtn.disabled = false;
  } }, 'コメントする');
  const commentForm = state.me
    ? h('div', { class: 'stack' }, ta, h('div', { class: 'row end' }, sendBtn))
    : h('p', { class: 'muted' }, h('a', { href: loginUrl('#/game/' + g.id) }, 'ログイン'), 'するとコメントできます');

  // --- 親/派生 ---
  const related = h('div');
  if (g.parentId) {
    related.append(h('p', { class: 'muted' }, '🔧 このゲームは ', h('a', { href: '#/game/' + g.parentId }, g.parentTitle || '元のゲーム'), ' の改良版です'));
  }
  api.listDerived(g.id).then((list) => {
    const vis = list.filter((x) => !x.hidden);
    if (vis.length) related.append(h('div', { class: 'panel' }, h('h3', {}, '🔧 このゲームの改良版・派生版'), h('div', { class: 'grid small' }, vis.map((x) => gameCard(x)))));
  }).catch(() => {});

  const el = h('div', { class: 'page game-page' },
    h('div', { class: 'player-col' }, stage, bar),
    h('div', { class: 'info-col' },
      h('h1', {}, g.title),
      g.hidden ? h('p', { class: 'badge warn' }, '非表示中(あなたと管理者だけに見えています)') : null,
      h('a', { class: 'author', href: '#/user/' + g.authorUid }, avatar(g.authorAvatar), h('span', {}, g.authorName), h('span', { class: 'muted' }, ' ・ ' + fmtDate(g.createdAt))),
      h('div', { class: 'badges' },
        g.multi && MULTI_ON ? h('span', { class: 'badge multi' }, '👥 対戦 ' + (g.multi.max || 2) + '人まで') : null,
        g.genre ? h('span', { class: 'badge genre' }, g.genre) : null,
        (g.devices || []).map((d) => h('span', { class: 'badge' }, deviceLabel(d) + 'OK'))),
      stampBox,
      h('p', { class: 'muted' }, '▶ ' + (g.playCount || 0) + '回 あそばれた ・ ♥ ' + (g.likeCount || 0)),
      g.description ? h('p', { class: 'desc' }, g.description) : null,
      g.controls ? h('div', { class: 'panel' }, h('h3', {}, '🕹 あそびかた'), h('p', {}, g.controls)) : null,
      related,
      actions),
    scoreMode !== 'none' ? ranking : null,
    h('section', { class: 'panel comments-panel' }, h('h3', {}, '💬 コメント'), commentList, commentForm));

  loadComments().catch(() => {});
  renderRanking().catch(() => {});
  return { el, title: g.title, cleanup: () => { if (player) player.destroy(); leaveRoom(); } };
}

// ---------- 投稿 / 編集 ----------
export async function viewEditor({ id = null, parentId = null }) {
  let game = null, parent = null;
  if (id) {
    game = await api.getGame(id);
    if (!game) return { el: h('div', { class: 'page' }, empty('ゲームが見つかりません')) };
    if (!(state.me.uid === game.authorUid || state.me.isAdmin)) return { el: h('div', { class: 'page' }, empty('編集できるのは投稿した人だけです')) };
  } else if (parentId) {
    parent = await api.getGame(parentId);
  }
  const editing = !!game;

  const f = {
    mode: game ? game.type : 'html',
    thumb: game ? game.thumb || '' : '', // 空 = おまかせ画像(自動)
    seed: 0, // おまかせ画像のデザイン番号(「別のデザイン」で増える)
    devices: new Set(game ? game.devices || [] : ['ipad', 'phone', 'pc']),
  };
  let previewPlayer = null;

  // 入力欄
  const title = h('input', { type: 'text', maxLength: LIMITS.title, value: game ? game.title : parent ? parent.title + '(改良版)' : '', placeholder: 'ゲームの名前' });
  const desc = h('textarea', { rows: 4, maxLength: LIMITS.description, placeholder: 'どんなゲーム? 見どころや作った工夫を書こう' }, game ? game.description : '');
  const controls = h('input', { type: 'text', maxLength: LIMITS.controls, value: game ? game.controls || '' : '', placeholder: '例: 画面をタップでジャンプ / PCは矢印キーで移動' });
  const genre = h('select', {}, h('option', { value: '' }, '選ばない'), GENRES.map((x) => h('option', { value: x, selected: game && game.genre === x }, x)));
  const scoreSel = h('select', {},
    h('option', { value: 'none' }, 'ランキングなし'),
    h('option', { value: 'high', selected: game && game.scoreMode === 'high' }, '点数が高いほど上位'),
    h('option', { value: 'low', selected: game && game.scoreMode === 'low' }, '数字が小さいほど上位(タイムなど)'));
  const code = h('textarea', { class: 'code', rows: 12, spellcheck: false, placeholder: 'ここにゲームのHTMLを貼り付け(<!doctype html> から </html> まで)' });
  const urlInput = h('input', { type: 'url', value: game && game.type === 'url' ? game.url : '', placeholder: 'https://example.com/my-game/' });
  const codeInfo = h('span', { class: 'muted' });
  const multiChk = h('input', { type: 'checkbox', checked: !!(game && game.multi) });
  const multiMax = h('select', {}, [2, 3, 4, 6].map((n) => h('option', { value: String(n), selected: game && game.multi ? Number(game.multi.max) === n : n === 2 }, n + '人まで')));
  let multiTouched = false;
  multiChk.addEventListener('change', () => { multiTouched = true; paintChecks(); });
  const checkBox = h('div', { class: 'checks' });
  const paintChecks = () => {
    const list = code.disabled ? [] : checkHtml(code.value, scoreSel.value, multiChk.checked);
    checkBox.replaceChildren(...list.map((c) => h('p', { class: 'check-' + c.kind }, (c.kind === 'err' ? '⛔ ' : c.kind === 'warn' ? '⚠️ ' : '') + c.text)));
  };
  let checkTimer = null;
  const updInfo = () => {
    if (!multiTouched && !code.disabled && /GameHub\.room/.test(code.value)) multiChk.checked = true; // 対戦のコードなら自動でチェック
    codeInfo.textContent = code.value.length.toLocaleString() + ' / ' + LIMITS.sourceChars.toLocaleString() + ' 文字';
    clearTimeout(checkTimer); checkTimer = setTimeout(paintChecks, 300);
  };
  code.addEventListener('input', updInfo);
  scoreSel.addEventListener('change', paintChecks);
  updInfo();

  const fileInput = h('input', { type: 'file', accept: '.html,.htm,text/html', hidden: true, onChange: async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      code.value = stripFences(await fileToText(file)); updInfo();
      if (!title.value) title.value = file.name.replace(/\.html?$/i, '');
      toast('ファイルを読み込みました');
    } catch (err) { toast(err.message, 'err'); }
    e.target.value = '';
  } });

  let originalSource = '';
  if (editing && game.type === 'html') {
    code.value = '読み込み中…'; code.disabled = true;
    api.getSource(game).then((s) => { originalSource = s; code.value = s; code.disabled = false; updInfo(); paintChecks(); }).catch(() => { code.value = ''; code.disabled = false; toast('ゲームのコードを読み込めませんでした', 'err'); });
  }

  // モード切り替え
  const htmlBox = h('div', { class: 'stack' },
    h('div', { class: 'row wrap' },
      h('button', { class: 'btn', type: 'button', onClick: () => fileInput.click() }, '📁 HTMLファイルを選ぶ'),
      h('span', { class: 'muted' }, 'または下に貼り付け')),
    editing && game.type === 'html' ? h('div', { class: 'panel' },
      h('p', { class: 'muted' }, '🛟 差し替えると、いまのコードは元に戻せません。心配なときは先に保存しておこう。'),
      h('button', { class: 'btn small', type: 'button', onClick: () => {
        if (!originalSource) return toast('まだ読み込み中です', 'err');
        const a = h('a', { href: URL.createObjectURL(new Blob([originalSource], { type: 'text/html' })), download: (game.title || 'game').replace(/[^\w\u3040-\u9fff-]+/g, '_') + '-backup.html' });
        document.body.append(a); a.click(); a.remove(); toast('いまのコードを保存しました', 'ok');
      } }, '💾 いまのコードを保存(バックアップ)')) : null,
    editing ? h('p', { class: 'muted' }, 'ゲームのコードを差し替えるには、下のコードを全部消して新しいコードを貼る(またはファイルを選ぶ)→「更新する」を押します。') : null,
    fileInput, code, codeInfo, checkBox);
  const urlBox = h('div', { class: 'stack' },
    urlInput,
    h('p', { class: 'muted' }, 'https:// から始まるURLだけ登録できます。ゲームのページが「ほかのサイトの中に表示すること」を禁止していると、表示されず別タブで開く形になります。'));
  const tabHtml = h('button', { class: 'tab', type: 'button', onClick: () => setMode('html') }, '📄 コードを貼る/ファイルを選ぶ');
  const tabUrl = h('button', { class: 'tab', type: 'button', onClick: () => setMode('url') }, '🔗 URLで登録');
  const modeBody = h('div');
  const setMode = (m) => {
    f.mode = m;
    tabHtml.classList.toggle('on', m === 'html'); tabUrl.classList.toggle('on', m === 'url');
    modeBody.replaceChildren(m === 'html' ? htmlBox : urlBox);
    stopPreview();
    previewBtnRow.hidden = false;
  };

  // プレビュー + サムネ撮影
  const previewBox = h('div', { class: 'preview-box' });
  const previewBtnRow = h('div', { class: 'row wrap' });
  const thumbImg = h('img', { class: 'thumb-preview', alt: 'サムネイル' });
  const thumbState = h('p', { class: 'muted' });
  const resetBtn = h('button', { class: 'btn ghost', type: 'button', onClick: () => { f.thumb = ''; paintThumb(); } }, '↩ おまかせ画像にもどす');
  const shuffleBtn = h('button', { class: 'btn', type: 'button', onClick: () => { f.thumb = ''; f.seed += 1; paintThumb(); } }, '🎲 別のデザイン');
  function paintThumb() {
    thumbImg.src = f.thumb || defaultThumb(title.value.trim() || 'G', f.seed);
    resetBtn.disabled = !f.thumb; // いまがおまかせ画像なら、押しても変わらないので押せなくする
    thumbState.textContent = f.thumb
      ? '選んだ画像を使います。'
      : 'おまかせ画像です(ゲーム名から自動で作ります)。「別のデザイン」で作りなおせます。';
  }
  const stopPreview = () => { if (previewPlayer) { previewPlayer.destroy(); previewPlayer = null; } previewBox.replaceChildren(); };

  const startPreview = () => {
    stopPreview();
    try {
      if (f.mode === 'html') {
        if (!code.value.trim()) throw new Error('先にゲームのHTMLを入れてね');
        previewPlayer = createPlayer({ type: 'html' }, stripFences(code.value), { onSnap: async (data) => {
          clearTimeout(snapTimer);
          if (!data) { toast('この画面は自動で撮れませんでした。画像をアップロードしてね', 'err'); return; }
          f.thumb = await normalizeThumb(data); paintThumb(); toast('サムネイルにしました', 'ok');
        } });
      } else {
        const u = urlInput.value.trim();
        if (!/^https:\/\//i.test(u)) throw new Error('https:// から始まるURLを入れてね');
        previewPlayer = createPlayer({ type: 'url', url: u }, '', {});
      }
      previewBox.replaceChildren(previewPlayer.el);
      previewBox.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    } catch (e) { toast(e.message, 'err'); }
  };
  let snapTimer = null;
  const snapBtn = h('button', { class: 'btn', type: 'button', onClick: () => {
    if (!previewPlayer || !previewPlayer.supportsSnap) { toast('先に「プレビューで試す」を押して、ゲームを好きな場面にしてね'); return; }
    previewPlayer.resume();
    previewPlayer.snap();
    clearTimeout(snapTimer);
    snapTimer = setTimeout(() => toast('自動では撮れませんでした。画像をアップロードしてね', 'err'), 2500);
  } }, '📸 いまの画面をサムネイルにする');
  previewBtnRow.append(
    h('button', { class: 'btn', type: 'button', onClick: startPreview }, '▶ プレビューで試す'),
    h('button', { class: 'btn', type: 'button', onClick: stopPreview }, '■ とめる'));

  const thumbFile = h('input', { type: 'file', accept: 'image/*', hidden: true, onChange: async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try { f.thumb = await imageFileToThumb(file); paintThumb(); } catch (err) { toast(err.message, 'err'); }
    e.target.value = '';
  } });
  title.addEventListener('input', () => { if (!f.thumb) paintThumb(); });

  // 対応端末
  const devBoxes = DEVICES.map((d) => h('label', { class: 'check' },
    h('input', { type: 'checkbox', checked: f.devices.has(d.id), onChange: (e) => { if (e.target.checked) f.devices.add(d.id); else f.devices.delete(d.id); } }), d.label));

  // 送信
  const submit = h('button', { class: 'btn primary big', type: 'submit' }, editing ? '更新する' : '投稿する');
  const form = h('form', { class: 'stack form', onSubmit: async (e) => {
    e.preventDefault();
    const t = title.value.trim();
    if (!t) return toast('ゲームの名前を入れてね', 'err');
    const meta = {
      title: t, description: desc.value.trim(), type: f.mode, url: '', devices: [...f.devices], genre: genre.value,
      controls: controls.value.trim(), scoreMode: scoreSel.value,
      multi: MULTI_ON ? (f.mode === 'html' && multiChk.checked ? { min: 2, max: Number(multiMax.value) } : null) : (game && game.multi) || null,
      thumb: f.thumb || defaultThumb(t, f.seed),
      parentId: game ? game.parentId || '' : parent ? parent.id : '',
      parentTitle: game ? game.parentTitle || '' : parent ? parent.title : '',
    };
    let source = null;
    if (f.mode === 'html') {
      source = stripFences(code.value);
      if (!source.trim()) return toast('ゲームのHTMLを入れてね', 'err');
      if (source.length > LIMITS.sourceChars) return toast('ゲームが大きすぎます(200万文字まで)', 'err');
    } else {
      const u = urlInput.value.trim();
      if (!/^https:\/\//i.test(u)) return toast('URLは https:// から始まる必要があります', 'err');
      meta.url = u;
    }
    submit.disabled = true; submit.textContent = '保存中…';
    try {
      if (editing) { await api.updateGame(game.id, meta, source); toast('更新しました', 'ok'); go('#/game/' + game.id); }
      else {
        const nid = await api.createGame(meta, source); toast('投稿しました!', 'ok');
        api.addPost({ kind: 'game', text: '新しいゲームを投稿したよ!', gameId: nid, gameTitle: meta.title }).catch(() => {});
        go('#/game/' + nid);
      }
    } catch (err) {
      toast(err.message, 'err');
      submit.disabled = false; submit.textContent = editing ? '更新する' : '投稿する';
    }
  } },
    parent ? h('p', { class: 'badge' }, '🔧 「' + parent.title + '」の改良版として投稿します') : null,
    h('section', { class: 'panel stack' },
      h('h3', {}, '① ゲームを入れる'),
      h('div', { class: 'tabs' }, tabHtml, tabUrl), modeBody,
      h('div', { class: 'stack' }, previewBtnRow, previewBox)),
    h('section', { class: 'panel stack' },
      h('h3', {}, '② ゲームの紹介'),
      h('label', {}, '名前', title),
      h('label', {}, '説明', desc),
      h('label', {}, 'あそびかた(操作方法)', controls),
      h('div', { class: 'two' }, h('label', {}, 'ジャンル', genre), h('label', {}, 'ハイスコア', scoreSel)),
      MULTI_ON ? h('label', { class: 'row wrap multi-row' }, multiChk, h('span', {}, '👥 対戦ゲーム(友達と同時に遊ぶ)'), multiMax,
        h('span', { class: 'muted' }, 'コードに GameHub.room を使うゲーム用(HTMLの貼り付けのみ)')) : null,
      h('div', {}, h('div', { class: 'lbl' }, 'どの端末で遊べる?'), h('div', { class: 'row wrap' }, devBoxes))),
    h('section', { class: 'panel stack' },
      h('h3', {}, '③ サムネイル(一覧に出る画像)'),
      thumbImg,
      thumbState,
      h('div', { class: 'row wrap' },
        h('button', { class: 'btn', type: 'button', onClick: () => thumbFile.click() }, '🖼 画像を選ぶ'),
        snapBtn, shuffleBtn, resetBtn),
      thumbFile),
    h('div', { class: 'row end' }, submit));

  setMode(f.mode);
  paintThumb();

  const el = h('div', { class: 'page narrow' }, h('h1', {}, editing ? 'ゲームを編集' : 'ゲームを投稿'), form,
    editing ? h('div', { class: 'panel danger-zone' }, h('button', { class: 'btn danger', type: 'button', onClick: async () => {
      if (!confirm('このゲームを削除します。元に戻せません。よろしいですか?')) return;
      try { await api.deleteGame(game.id); toast('削除しました'); go('#/'); } catch (e) { toast(e.message, 'err'); }
    } }, '🗑 このゲームを削除')) : null);
  return { el, title: editing ? '編集' : '投稿', cleanup: stopPreview };
}

// ---------- ログイン / 新規登録 ----------
export async function viewLogin(params) {
  const next = params.get('next') || '#/';
  let mode = params.get('tab') === 'signup' ? 'signup' : 'login';
  const user = h('input', { type: 'text', autocomplete: 'username', autocapitalize: 'none', autocorrect: 'off', spellcheck: false, maxLength: 40, placeholder: 'なまえ(日本語もOK)' });
  const pw = h('input', { type: 'password', autocomplete: 'current-password', placeholder: 'パスワード(6文字以上)' });
  const pw2 = h('input', { type: 'password', autocomplete: 'new-password', placeholder: 'パスワードをもう一度' });
  const pw2Label = h('label', {}, 'パスワード(確認)', pw2);
  const hint = h('p', { class: 'muted' });
  const nameNote = h('p', { class: 'field-note' });
  const errBox = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const showErr = (t) => { errBox.textContent = t || ''; errBox.hidden = !t; };
  const submit = h('button', { class: 'btn primary big', type: 'submit' });
  const tabL = h('button', { class: 'tab', type: 'button', onClick: () => set('login') }, 'ログイン');
  const tabS = h('button', { class: 'tab', type: 'button', onClick: () => set('signup') }, '新規登録');
  const set = (m) => {
    mode = m;
    tabL.classList.toggle('on', m === 'login'); tabS.classList.toggle('on', m === 'signup');
    pw2Label.hidden = m === 'login';
    showErr('');
    nameNote.textContent = m === 'login' ? '登録したときの名前を入れてね。' : '好きな名前で登録できます(日本語・英語・記号OK、20文字まで)。大文字と小文字、全角と半角は同じ名前として扱います。';
    pw.autocomplete = m === 'login' ? 'current-password' : 'new-password';
    submit.textContent = m === 'login' ? 'ログイン' : '登録してはじめる';
    hint.textContent = m === 'login'
      ? 'パスワードを忘れたときは、サイトの管理者に連絡してね(新しいパスワードを作ってもらえます)。'
      : 'メールアドレスは不要です。ユーザー名とパスワードを忘れないようにメモしておこう。ユーザー名はあとから変えられません(表示する名前は、あとで設定から変えられます)。';
  };
  const form = h('form', { class: 'stack form', onSubmit: async (e) => {
    e.preventDefault();
    const u = user.value;
    showErr('');
    const np = nameProblem(u);
    if (np) { showErr(np); user.focus(); return; }
    if (mode === 'signup' && pw.value.length < 6) { showErr('パスワードは6文字以上にしてください(いまは' + pw.value.length + '文字)'); pw.focus(); return; }
    if (mode === 'signup' && pw.value !== pw2.value) { showErr('確認用のパスワードが、1つ目と合っていません'); pw2.focus(); return; }
    submit.disabled = true;
    try {
      if (mode === 'login') await api.signIn(u, pw.value); else await api.signUp(u, pw.value);
      toast(mode === 'login' ? 'おかえりなさい!' : 'ようこそ!', 'ok');
      go(next.startsWith('#') ? next : '#/');
    } catch (err) { showErr(err.message); submit.disabled = false; }
  } }, h('div', { class: 'tabs' }, tabL, tabS), h('label', {}, 'ユーザー名', user), nameNote, h('label', {}, 'パスワード', pw), pw2Label, errBox, submit, hint);
  set(mode);
  return { el: h('div', { class: 'page narrow' }, h('h1', {}, 'ログイン'), h('div', { class: 'panel' }, form),
    isDemo ? h('p', { class: 'muted' }, 'デモモード: 最初に登録した人が管理者になります。') : null), title: 'ログイン' };
}

// ---------- プロフィール ----------
export async function viewUser(uid) {
  const [p, games] = await Promise.all([api.getProfile(uid), api.listUserGames(uid)]);
  if (!p) return { el: h('div', { class: 'page' }, empty('ユーザーが見つかりません')) };
  const mine = state.me && state.me.uid === uid;
  const vis = games.filter((g) => !g.hidden || mine || (state.me && state.me.isAdmin));
  const likes = vis.reduce((n, g) => n + (g.likeCount || 0), 0);
  const plays = vis.reduce((n, g) => n + (g.playCount || 0), 0);
  return { title: p.displayName, el: h('div', { class: 'page' },
    h('section', { class: 'profile' },
      avatar(p.avatar, 'xl'),
      h('div', {},
        h('h1', {}, p.displayName),
        h('p', { class: 'muted' }, '@' + p.username + ' ・ 投稿 ' + vis.length + '本 ・ あそばれた ▶' + plays + '回 ・ もらったいいね ♥' + likes),
        p.bio ? h('p', {}, p.bio) : null,
        mine ? h('a', { class: 'btn', href: '#/settings' }, 'プロフィールを編集') : null)),
    h('div', { class: 'grid' }, vis.length ? vis.map((g) => gameCard(g, { showHidden: true })) : [empty('まだ投稿がありません')])) };
}

// ---------- 設定 ----------
export async function viewSettings() {
  const me = state.me;
  let av = me.avatar;
  const name = h('input', { type: 'text', maxLength: LIMITS.displayName, value: me.displayName });
  const bio = h('textarea', { rows: 3, maxLength: LIMITS.bio, placeholder: 'ひとこと自己紹介' }, me.bio || '');
  const big = avatar(av, 'xl');
  const picks = AVATARS.map((a) => h('button', { type: 'button', class: 'avatar-pick' + (a === av ? ' on' : ''), onClick: (e) => {
    av = a; big.textContent = a;
    picks.forEach((b) => b.classList.remove('on')); e.currentTarget.classList.add('on');
  } }, a));
  const profileForm = h('form', { class: 'stack form', onSubmit: async (e) => {
    e.preventDefault();
    const dn = name.value.trim();
    if (!dn) return toast('表示名を入れてね', 'err');
    try { await api.updateProfile({ displayName: dn, bio: bio.value.trim(), avatar: av }); toast('保存しました', 'ok'); } catch (err) { toast(err.message, 'err'); }
  } },
    h('div', { class: 'row' }, big, h('div', { class: 'avatars' }, picks)),
    h('label', {}, '表示名(ほかの人に見える名前)', name),
    h('label', {}, '自己紹介', bio),
    h('p', { class: 'muted' }, 'ログイン用のユーザー名: @' + me.username),
    h('div', { class: 'row end' }, h('button', { class: 'btn primary', type: 'submit' }, '保存')));

  const oldPw = h('input', { type: 'password', autocomplete: 'current-password', placeholder: '今のパスワード' });
  const newPw = h('input', { type: 'password', autocomplete: 'new-password', placeholder: '新しいパスワード(6文字以上)' });
  const pwForm = h('form', { class: 'stack form', onSubmit: async (e) => {
    e.preventDefault();
    try { await api.changePassword(oldPw.value, newPw.value); toast('パスワードを変えました', 'ok'); oldPw.value = ''; newPw.value = ''; } catch (err) { toast(err.message, 'err'); }
  } }, oldPw, newPw, h('div', { class: 'row end' }, h('button', { class: 'btn', type: 'submit' }, 'パスワードを変える')));

  return { title: '設定', el: h('div', { class: 'page narrow' }, h('h1', {}, '設定'),
    h('section', { class: 'panel' }, h('h3', {}, 'プロフィール'), profileForm),
    h('section', { class: 'panel' }, h('h3', {}, 'パスワード'), pwForm),
    h('div', { class: 'row' },
      h('a', { class: 'btn', href: '#/user/' + me.uid }, '自分のページを見る'),
      h('button', { class: 'btn ghost', type: 'button', onClick: async () => { await api.signOut(); toast('ログアウトしました'); go('#/'); } }, 'ログアウト'))) };
}

// ---------- 管理 ----------
export async function viewAdmin() {
  if (!state.me.isAdmin) {
    return { title: '管理', el: h('div', { class: 'page narrow' }, h('h1', {}, '管理'),
      h('div', { class: 'panel' }, h('p', {}, 'このページは管理者だけが使えます。'),
        h('p', { class: 'muted' }, '管理者になるには、README の「管理者になる」の手順で、Firebase の管理画面から自分のIDを登録します。'))) };
  }
  const [reports, games, users] = await Promise.all([api.listReports(), api.listGames().then((l) => l.filter((x) => !x.featured)), api.listUsers().catch(() => [])]);
  const byId = new Map(games.map((g) => [g.id, g]));
  const reportsBox = h('div', { class: 'stack' });
  const gamesBox = h('div', { class: 'stack' });

  const renderReports = () => {
    reportsBox.replaceChildren(...(reports.length ? reports.map((r) => {
      const g = byId.get(r.gameId);
      const done = async () => { await api.resolveReport(r.id); reports.splice(reports.indexOf(r), 1); renderReports(); };
      return h('div', { class: 'panel report' },
        h('div', {}, h('b', {}, r.commentId ? 'コメントの通報' : 'ゲームの通報'), ' ',
          g ? h('a', { href: '#/game/' + g.id }, r.gameTitle || g.title) : h('span', { class: 'muted' }, (r.gameTitle || '') + '(削除済み)')),
        r.commentText ? h('blockquote', {}, r.commentText) : null,
        h('p', {}, '理由: ' + r.reason), h('p', { class: 'muted' }, r.reporterName + ' ・ ' + fmtDate(r.createdAt)),
        h('div', { class: 'row wrap' },
          g ? h('button', { class: 'btn', type: 'button', onClick: async () => { try { await api.setHidden(g.id, !g.hidden); g.hidden = !g.hidden; toast(g.hidden ? '非表示にしました' : '表示にしました'); renderGames(); } catch (e) { toast(e.message, 'err'); } } }, g && g.hidden ? '表示にする' : 'ゲームを非表示') : null,
          g ? h('button', { class: 'btn danger', type: 'button', onClick: async () => {
            if (!confirm('このゲームを削除しますか?')) return;
            try { await api.deleteGame(g.id); byId.delete(g.id); await done(); renderGames(); toast('削除しました'); } catch (e) { toast(e.message, 'err'); }
          } }, 'ゲームを削除') : null,
          r.commentId && g ? h('button', { class: 'btn danger', type: 'button', onClick: async () => { try { await api.deleteComment(g.id, r.commentId); await done(); toast('コメントを削除しました'); } catch (e) { toast(e.message, 'err'); } } }, 'コメントを削除') : null,
          h('button', { class: 'btn ghost', type: 'button', onClick: () => done().catch((e) => toast(e.message, 'err')) }, '問題なし(閉じる)')));
    }) : [h('p', { class: 'muted' }, '通報はありません 🎉')]));
  };
  const renderGames = () => {
    const list = [...byId.values()];
    gamesBox.replaceChildren(...list.map((g) => h('div', { class: 'row admin-row' },
      h('img', { class: 'mini', src: safeThumb(g), alt: '' }),
      h('a', { href: '#/game/' + g.id }, g.title), h('span', { class: 'muted' }, g.authorName),
      g.hidden ? h('span', { class: 'badge warn' }, '非表示') : null,
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn small', type: 'button', onClick: async () => { try { await api.setHidden(g.id, !g.hidden); g.hidden = !g.hidden; renderGames(); } catch (e) { toast(e.message, 'err'); } } }, g.hidden ? '表示' : '非表示'),
      h('button', { class: 'btn small danger', type: 'button', onClick: async () => {
        if (!confirm(`「${g.title}」を削除しますか?`)) return;
        try { await api.deleteGame(g.id); byId.delete(g.id); renderGames(); toast('削除しました'); } catch (e) { toast(e.message, 'err'); }
      } }, '削除'))));
  };
  renderReports(); renderGames();
  return { title: '管理', el: h('div', { class: 'page' }, h('h1', {}, '管理'),
    h('section', {}, h('h2', {}, '🚩 通報 (' + reports.length + ')'), reportsBox),
    h('section', {}, h('h2', {}, 'すべてのゲーム'), gamesBox),
    h('section', {}, h('h2', {}, '👥 ユーザー (' + users.length + '人)'),
      h('p', { class: 'muted' }, 'パスワードを忘れた友達がいたら、ここで「ユーザー名」を確認して、README の手順で再発行します。'),
      h('div', { class: 'stack' }, users.map((u) => h('div', { class: 'row admin-row' },
        avatar(u.avatar, 'sm'), h('b', {}, u.displayName), h('span', { class: 'muted' }, '@' + u.username),
        h('span', { class: 'spacer' }), h('span', { class: 'muted' }, fmtDate(u.createdAt)),
        h('a', { class: 'btn small', href: '#/user/' + u.uid }, 'ページ')))))) };
}

// ---------- 投稿ガイド ----------
const CLAUDE_PROMPT = `このゲームを、ゲーム投稿サイトに載せられる形に整えてください。

条件:
1. HTMLファイル1つで完結させる(CSSとJavaScriptも同じファイルの中に書く。外部の画像・音声ファイルは使わず、絵は canvas・絵文字・SVG で、音は WebAudio で作る)
2. <head> に <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no"> を入れる
3. iPad・スマホのタッチ操作(タップ・スワイプ・ドラッグ)と、PCのキーボード/マウス操作の両方で遊べる。タッチで画面がスクロールしたり拡大したりしないよう touch-action: none を指定する
4. 画面サイズに合わせて自動で大きさが変わる(window.innerWidth / innerHeight を使い、リサイズにも対応する)
5. アニメーションのループは requestAnimationFrame を使う
6. ゲームオーバーやクリアのときに、点数を GameHub.submitScore(点数) で送る(GameHub が無い環境でも動くよう if (window.GameHub) で囲む)
7. localStorage や alert は使わない(使うなら try/catch で囲む)。ゲームのデータは保存されない前提で作る
8. 最初の画面に「タップでスタート」などの開始ボタンを置き、遊び方を1〜2行で表示する
9. 外部ライブラリが必要なら、https://cdnjs.cloudflare.com の決まったバージョンのURLから読み込む

整えたHTML全体を、説明を付けずに1つのコードブロックで出力してください。`;

const MULTI_PROMPT = `このゲームを、ゲーム投稿サイトの「オンライン対戦」に対応させてください。
同じ部屋に入った友達(2〜4人)の端末どうしで、同時に遊べるようにします。

使える API(HTMLの中でそのまま使える。外部ライブラリは不要):
- GameHub.room.onReady(function(info){ ... })
    部屋の準備ができたら呼ばれる。info.players = [{id, name, index, isHost, connected}, ...](参加者全員、index は 0 から)、info.me = 自分、info.isHost = 自分が部屋のホストか
- GameHub.room.send(データ)  … 自分以外の全員に送る(確実に届く。開始の合図・結果など)
- GameHub.room.sendFast(データ) … 全員に送る(速い代わりに、たまに欠ける。位置など毎フレーム送る情報向け)
- どちらも第2引数に相手の id を渡すと、その人だけに送れる
- GameHub.room.onMessage(function(from, データ){ ... })  … 受け取る(from は送った人の id)
- GameHub.room.onPlayers(function(players){ ... })  … 誰かが抜けたとき(connected が false になる)などに呼ばれる

作り方のルール:
1. 送るデータは、数値・文字列・配列・オブジェクト(JSONにできるもの)。1回のデータは小さく(数百バイトまで)
2. 開始の合図は info.isHost の人(ホスト)だけが send して、全員が同じタイミングで始まるようにする
3. 動きの情報は、1秒に10〜20回くらいまでにして、自分の画面では待たずに先に動かす(相手の動きは受け取った値に向かってなめらかに補間する)
4. 勝ち負けは、各自が自分の結果を send して、全員分がそろったら表示する
5. 誰かが切断したとき(connected: false)も、ゲームが固まらないようにする
6. 「ひとりで遊ぶ」でも同じ onReady が呼ばれます。そのとき info.solo が true で、players は自分1人だけ(自分がホスト)。1人でも遊べるように作る(人数がそろうまで待ち続けない。相手がいなければ、スコアアタックやCPU相手にする)
   GameHub が無い(undefined)場所で開かれたときは、「このゲームは対戦用です。サイトのゲームページから遊んでね」と表示する
7. これまでの条件(1つのHTMLで完結、タッチ操作対応、viewport設定など)もすべて守る

整えたHTML全体を、説明を付けずに1つのコードブロックで出力してください。`;

export async function viewGuide() {
  const copyMulti = h('button', { class: 'btn primary', type: 'button', onClick: async () => { toast((await copyText(MULTI_PROMPT)) ? 'コピーしました' : 'コピーできませんでした', 'ok'); } }, '📋 対戦用の文章をコピー');
  const copySample = h('button', { class: 'btn', type: 'button', onClick: async () => {
    try {
      const t = await (await fetch('samples/versus-tap.html')).text();
      toast((await copyText(t)) ? 'サンプルのコードをコピーしました' : 'コピーできませんでした', 'ok');
    } catch { toast('サンプルを読み込めませんでした', 'err'); }
  } }, '📋 対戦サンプルのコードをコピー');
  const copyBtn = h('button', { class: 'btn primary', type: 'button', onClick: async () => { toast((await copyText(CLAUDE_PROMPT)) ? 'コピーしました' : 'コピーできませんでした', 'ok'); } }, '📋 コピーする');
  const snippet = `// ゲームオーバーのときに呼ぶだけ
if (window.GameHub) GameHub.submitScore(score);`;
  return { title: '投稿ガイド', el: h('div', { class: 'page narrow' },
    h('h1', {}, '📘 投稿ガイド'),
    h('section', { class: 'panel stack' }, h('h3', {}, '1. 投稿のしかた(3通り)'),
      h('ul', {},
        h('li', {}, h('b', {}, 'コードを貼る: '), 'ゲームのHTMLをそのまま貼り付ける。Claudeが作ったゲームはこれがいちばん簡単!'),
        h('li', {}, h('b', {}, 'ファイルを選ぶ: '), '.html ファイルを選ぶと中身が入ります。'),
        h('li', {}, h('b', {}, 'URLで登録: '), 'すでにどこかで公開しているゲームのURL(https://〜)を入れます。')),
      h('a', { class: 'btn primary', href: '#/post' }, 'ゲームを投稿する')),
    h('section', { class: 'panel stack' }, h('h3', {}, '2. Claudeに「投稿用に整えて」と頼む文章'),
      h('p', { class: 'muted' }, 'ゲームを作ったClaudeとの会話に、下の文章をそのまま貼り付けると、このサイトで遊べる形にしてくれます。'),
      h('pre', { class: 'codeblock' }, CLAUDE_PROMPT), copyBtn),
    h('section', { class: 'panel stack' }, h('h3', {}, '3. ランキングにのせたいとき'),
      h('p', {}, '投稿画面で「ハイスコア」を選んで、ゲームの中から点数を送ります。'),
      h('pre', { class: 'codeblock' }, snippet),
      h('p', { class: 'muted' }, 'ログインして遊んでいる人のベストスコアだけが記録されます。')),
    MULTI_ON ? h('section', { class: 'panel stack' }, h('h3', {}, '4. 友達と対戦できるゲームを作りたいとき 👥'),
      h('p', {}, '同じ部屋に入った友達と、別々の端末で同時に遊べるゲームを作れます。ゲームの動きは、端末どうしが直接やりとりします。'),
      h('p', { class: 'muted' }, '遊ぶ流れ: ゲームのページで「部屋をつくる」→ 友達が合言葉(またはQR)で入る → 全員つながったらスタート。'),
      h('p', { class: 'muted' }, '作るとき: 下の文章を、ゲームを作った Claude に貼ると、対戦に対応した形にしてくれます。投稿の画面で「👥 対戦ゲーム」にチェックを入れて投稿します(コードに GameHub.room があれば自動でチェックが入ります)。'),
      h('pre', { class: 'codeblock' }, MULTI_PROMPT), h('div', { class: 'row wrap' }, copyMulti, copySample),
      h('p', { class: 'muted' }, 'ログインした人だけが対戦に参加できます。全員が同じ Wi-Fi に入っていると、いちばんつながりやすいです。別々の回線やテザリングでは、つながらないことがあります。')) : null,
    h('section', { class: 'panel stack' }, h('h3', {}, '5. 知っておくといいこと'),
      h('ul', {},
        h('li', {}, 'ゲームはサイトから隔離された小さな枠の中で動きます。そのため、ほかのサイトへの書き込みやログイン情報の読み取りはできません。'),
        h('li', {}, 'ゲームのデータ保存(localStorage)は、遊ぶたびにリセットされます。'),
        h('li', {}, '「一時停止」ボタンは、ほとんどのゲームで効きます(効かないゲームもあります)。'),
        h('li', {}, 'サイズの目安は200万文字まで。画像は canvas で描くか、小さくして埋め込むと軽くなります。'),
        h('li', {}, '困ったゲームや書き込みを見つけたら、「通報」ボタンで管理者に知らせてください。')))) };
}


// ======================================================================
// ひろば(つぶやき・返信・自動お知らせ)
// ======================================================================
function ago(ms) {
  const d = Math.max(0, Date.now() - ms), m = Math.floor(d / 60000);
  if (m < 1) return 'たった今';
  if (m < 60) return m + '分前';
  if (m < 1440) return Math.floor(m / 60) + '時間前';
  if (m < 10080) return Math.floor(m / 1440) + '日前';
  return fmtDate(ms);
}
// 画像を小さくして文字(data URL)にする。Storage を使わないので、小さめにします
async function compressImage(file, maxW = 720) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, maxW / bmp.width);
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  let q = 0.8, out = c.toDataURL('image/jpeg', q);
  while (out.length > 150000 && q > 0.3) { q -= 0.1; out = c.toDataURL('image/jpeg', q); }
  if (out.length > 190000) throw new Error('画像が大きすぎます。別の画像にしてね');
  return out;
}
const KIND_LABEL = { news: '📢 お知らせ', game: '🎮 新作', score: '👑 1位' };

// 文中の #ハッシュタグ を押せるようにする(押すと、そのタグで検索)
function richText(text, onTag) {
  return (text || '').split(/(#[^\s#]{1,30})/).map((part) =>
    /^#[^\s#]/.test(part) && onTag ? h('a', { class: 'xtag', href: 'javascript:void(0)', onClick: (e) => { e.preventDefault(); onTag(part); } }, part) : part);
}
function postCard(p, ctx) {
  const { replies, gmap, readonly, refresh, onTag } = ctx;
  const me = state.me, isAdmin = !!(me && me.isAdmin);
  const mine = me && p.uid === me.uid;
  const liked = !!(me && (p.likedBy || []).includes(me.uid));
  const g = p.gameId ? gmap[p.gameId] : null;
  let open = false;
  const replyBox = h('div', { class: 'replies hide' });
  const repliesEl = () => {
    replyBox.replaceChildren(
      ...replies.map((r) => h('div', { class: 'reply' },
        h('a', { href: '#/user/' + r.uid }, avatar(r.avatar, 'sm')),
        h('div', { class: 'rbody' },
          h('div', { class: 'rhead' }, h('a', { class: 'xname', href: '#/user/' + r.uid }, r.name), h('span', { class: 'muted' }, ' ・ ' + ago(r.createdAt)),
            me && (r.uid === me.uid || isAdmin) ? h('button', { class: 'link', type: 'button', onClick: async () => {
              if (!confirm('この返信を消しますか?')) return;
              try { await api.deletePost(r.id); refresh(); } catch (e) { toast(e.message, 'err'); }
            } }, '消す') : null),
          h('p', {}, r.text)))),
      me ? (() => {
        const inp = h('input', { type: 'text', maxlength: 200, placeholder: '返信をポスト' });
        const send = async () => {
          const t = inp.value.trim(); if (!t) return;
          try { await api.addPost({ text: t, parentId: p.id }); inp.value = ''; refresh(); } catch (e) { toast(e.message, 'err'); }
        };
        inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) send(); });
        return h('div', { class: 'row reply-form' }, inp, h('button', { class: 'btn small primary', type: 'button', onClick: send }, '返信'));
      })() : h('p', { class: 'muted' }, 'ログインすると返信できます'));
  };
  repliesEl();
  const likeBtn = h('button', { class: 'xbtn like' + (liked ? ' on' : ''), type: 'button', 'aria-label': 'いいね', onClick: async () => {
    if (!me) return loginPrompt('いいねするにはログインしてね');
    try { await api.togglePostLike(p.id, liked); refresh(); } catch (e) { toast(e.message, 'err'); }
  } }, h('span', { class: 'ico' }, liked ? '♥' : '♡'), String((p.likedBy || []).length || ''));
  const menu = h('div', { class: 'xmenu hide' },
    isAdmin && !p.parentId ? h('button', { type: 'button', onClick: async () => { try { await api.setPostPinned(p.id, !p.pinned); refresh(); } catch (e) { toast(e.message, 'err'); } } }, p.pinned ? '📌 ピン留めを外す' : '📌 ピン留めする') : null,
    mine || isAdmin ? h('button', { type: 'button', class: 'danger', onClick: async () => {
      if (!confirm('この投稿を消しますか?')) return;
      try { await api.deletePost(p.id); refresh(); } catch (e) { toast(e.message, 'err'); }
    } }, '🗑 削除する') : null);
  const canMenu = !readonly && (mine || isAdmin);
  return h('article', { class: 'xp' + (p.pinned ? ' pinned' : '') + (p.kind === 'news' ? ' news' : '') },
    h('a', { class: 'xav', href: '#/user/' + p.uid }, avatar(p.avatar)),
    h('div', { class: 'xbody' },
      p.pinned ? h('div', { class: 'xpin' }, '📌 ピン留めされた投稿') : null,
      h('div', { class: 'xhead' },
        h('a', { class: 'xname', href: '#/user/' + p.uid }, p.name),
        h('span', { class: 'muted' }, ' ・ ' + ago(p.createdAt)),
        KIND_LABEL[p.kind] ? h('span', { class: 'xkind' }, KIND_LABEL[p.kind]) : null,
        h('span', { class: 'spacer' }),
        canMenu ? h('span', { class: 'xmore' }, h('button', { class: 'xbtn', type: 'button', 'aria-label': 'メニュー', onClick: () => menu.classList.toggle('hide') }, '⋯'), menu) : null),
      p.text ? h('p', { class: 'xtext' }, ...richText(p.text, onTag)) : null,
      p.image && /^data:image\//.test(p.image) ? h('img', { class: 'ximg', src: p.image, alt: '', loading: 'lazy' }) : null,
      p.gameId ? h('a', { class: 'xgame', href: '#/game/' + p.gameId },
        g ? h('img', { src: safeThumb(g), alt: '' }) : h('div', { class: 'ph' }),
        h('div', { class: 'xg-over' }, h('b', {}, (g && g.title) || p.gameTitle || 'ゲーム'), h('small', {}, g ? (g.authorName || '') + (g.multi ? ' ・ 👥 対戦' : '') : '見つかりません')),
        h('span', { class: 'xg-play' }, '▶ あそぶ')) : null,
      readonly ? null : h('div', { class: 'xact' },
        h('button', { class: 'xbtn', type: 'button', 'aria-label': '返信', onClick: () => { open = !open; replyBox.classList.toggle('hide', !open); } }, h('span', { class: 'ico' }, '💬'), String(replies.length || '')),
        likeBtn),
      readonly ? null : replyBox));
}

async function loadFeed() {
  const [posts, games] = await Promise.all([api.listPosts(), api.listGames()]);
  const gmap = {}; games.forEach((g) => { gmap[g.id] = g; });
  const top = posts.filter((p) => !p.parentId);
  const byParent = {};
  posts.filter((p) => p.parentId).sort((a, b) => a.createdAt - b.createdAt).forEach((r) => { (byParent[r.parentId] = byParent[r.parentId] || []).push(r); });
  top.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || b.createdAt - a.createdAt);
  return { top, byParent, gmap, games };
}

// 通知: 自分のポストへの返信・いいね、@名前 でのよびかけ(新しいルールは不要。見たところを端末に覚えておく)
function computeNotifs(me, data) {
  if (!me) return { items: [], unread: 0 };
  const all = [...data.top, ...Object.values(data.byParent).flat()];
  const mine = new Map(all.filter((p) => p.uid === me.uid).map((p) => [p.id, p]));
  const nm = me.displayName || me.username || '';
  let seenAt = 0, seenLikes = {};
  try { seenAt = Number(localStorage.getItem('gh_nseen_' + me.uid)) || 0; seenLikes = JSON.parse(localStorage.getItem('gh_nlikes_' + me.uid) || '{}'); } catch { /* ignore */ }
  const items = [];
  for (const p of all) {
    if (p.uid === me.uid) continue;
    const isReply = p.parentId && mine.has(p.parentId);
    const isMention = nm && (p.text || '').includes('@' + nm);
    if (isReply || isMention) items.push({ type: isReply ? 'reply' : 'mention', p, at: p.createdAt, unread: p.createdAt > seenAt });
  }
  for (const [id, p] of mine) {
    const n = (p.likedBy || []).filter((u) => u !== me.uid).length;
    if (n > 0) items.push({ type: 'like', p, n, at: p.createdAt, unread: n > (seenLikes[id] || 0) });
  }
  items.sort((a, b) => (b.unread - a.unread) || b.at - a.at);
  return { items, unread: items.filter((i) => i.unread).length, mine };
}
function markNotifsSeen(me, nf) {
  try {
    localStorage.setItem('gh_nseen_' + me.uid, String(Date.now()));
    const likes = {}; for (const [id, p] of nf.mine) likes[id] = (p.likedBy || []).filter((u) => u !== me.uid).length;
    localStorage.setItem('gh_nlikes_' + me.uid, JSON.stringify(likes));
  } catch { /* ignore */ }
}

export async function viewFeed() {
  let data;
  try { data = await loadFeed(); } catch (e) {
    const denied = /許可|permission/i.test(e.message || '');
    return { el: h('div', { class: 'page narrow' }, h('h1', {}, 'ひろば'),
      h('div', { class: 'panel' },
        h('p', {}, denied ? 'ひろばをひらくための設定(Firebaseのルール)が、まだ更新されていません。' : 'ひろばを読み込めませんでした: ' + e.message),
        denied ? h('p', { class: 'muted' }, '管理者が、リポジトリの firestore.rules をFirebaseの「ルール」に貼って公開すると、使えるようになります。') : null,
        h('a', { class: 'btn', href: '#/' }, 'ゲーム一覧にもどる'))), title: 'ひろば' };
  }
  const me = state.me, isAdmin = !!(me && me.isAdmin);
  const list = h('div', { class: 'xlist' });
  let shown = 40, tab = 'new', q = '', pending = null, notifBadge = null;
  const sameIds = (d) => d.top.map((x) => x.id).join() === data.top.map((x) => x.id).join();
  const refresh = async () => { try { data = await loadFeed(); pending = null; pill.classList.add('hide'); draw(); drawSide(); } catch (e) { toast(e.message, 'err'); } };
  const visible = () => {
    let t = data.top.filter((p) => tab !== 'news' || p.kind !== 'post');
    if (q) { const k = q.toLowerCase(); t = t.filter((p) => ((p.text || '') + ' ' + p.name + ' ' + (p.gameTitle || '')).toLowerCase().includes(k)); }
    if (tab === 'pop') t = t.slice().sort((a, b) => (b.likedBy || []).length - (a.likedBy || []).length || b.createdAt - a.createdAt);
    return t;
  };
  const draw = () => {
    if (notifBadge) { const u = computeNotifs(me, data).unread; notifBadge.textContent = u; notifBadge.classList.toggle('hide', !u || tab === 'notif'); }
    if (tab === 'notif') {
      const nf = computeNotifs(me, data);
      const txt = (i) => i.type === 'like' ? '♥ ' + i.n + '人が、あなたのポストにいいねしました' : i.type === 'reply' ? '💬 ' + i.p.name + 'さんが返信しました' : '＠ ' + i.p.name + 'さんがあなたを呼びました';
      list.replaceChildren(...(nf.items.length ? nf.items.map((i) => h('a', { class: 'xnotif' + (i.unread ? ' new' : ''), href: 'javascript:void(0)', onClick: (e) => { e.preventDefault(); const t = i.p.parentId ? (data.top.find((x) => x.id === i.p.parentId) || i.p) : i.p; tab = 'new'; q = (t.text || '').slice(0, 20); tabEls.forEach((b, k) => b.classList.toggle('on', tabs[k][0] === 'new')); shown = 40; draw(); drawSide(); window.scrollTo(0, 0); } },
        h('b', {}, txt(i)), h('small', { class: 'muted' }, (i.p.text || '').slice(0, 60) || '(画像)'), h('small', { class: 'muted' }, ago(i.at)))) : [h('div', { class: 'empty' }, h('p', {}, 'まだ通知はありません。返信やいいねがつくと、ここに出ます'))]));
      markNotifsSeen(me, nf);
      return;
    }
    const vs = visible();
    const els = vs.slice(0, shown).map((p) => postCard(p, { replies: data.byParent[p.id] || [], gmap: data.gmap, readonly: false, refresh, onTag: (t) => { q = t; shown = 40; draw(); drawSide(); window.scrollTo({ top: 0, behavior: 'smooth' }); } }));
    list.replaceChildren(...(els.length ? els : [h('div', { class: 'empty' }, h('p', {}, q ? '見つかりませんでした' : 'まだ投稿がありません。最初のポストを書いてみよう!'))]),
      vs.length > shown ? h('button', { class: 'btn xmorebtn', type: 'button', onClick: () => { shown += 40; draw(); } }, 'もっと見る') : null);
  };
  // 書くところ
  let image = '', attach = null, asNews = false;
  const ta = h('textarea', { rows: 2, maxlength: 200, placeholder: 'いまどうしてる?' });
  const preview = h('div', { class: 'cpreview' });
  const paintPreview = () => preview.replaceChildren(
    image ? h('div', { class: 'chip-x' }, h('img', { src: image, alt: '' }), h('button', { class: 'link', type: 'button', onClick: () => { image = ''; paintPreview(); } }, '✕ 画像をはずす')) : null,
    attach ? h('div', { class: 'chip-x' }, '🎮 ' + attach.title, h('button', { class: 'link', type: 'button', onClick: () => { attach = null; paintPreview(); } }, '✕')) : null);
  const file = h('input', { type: 'file', accept: 'image/*', class: 'hide', onChange: async (e) => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try { image = await compressImage(f); paintPreview(); } catch (err) { toast(err.message || '画像を読めませんでした', 'err'); }
  } });
  const gameSel = h('select', { class: 'hide', onChange: (e) => {
    attach = data.games.find((g) => g.id === e.target.value) || null; gameSel.classList.add('hide'); e.target.value = ''; paintPreview();
  } }, h('option', { value: '' }, 'ゲームをえらぶ…'), ...data.games.filter((g) => !g.hidden).map((g) => h('option', { value: g.id }, g.title)));
  const postBtn = h('button', { class: 'btn primary xpost', type: 'button', onClick: async () => {
    const text = ta.value.trim();
    if (!text && !image && !attach) return toast('なにか書いてね', 'err');
    postBtn.disabled = true;
    try {
      await api.addPost({ text, image, kind: asNews ? 'news' : 'post', gameId: attach ? attach.id : '', gameTitle: attach ? attach.title : '' });
      ta.value = ''; image = ''; attach = null; paintPreview(); toast('ポストしました!', 'ok'); await refresh();
    } catch (e) { toast(e.message, 'err'); } finally { postBtn.disabled = false; }
  } }, 'ポストする');
  const composer = me ? h('div', { class: 'xcomposer' },
    h('span', { class: 'xav' }, avatar(me.avatar)),
    h('div', { class: 'xcbody' }, ta, preview,
      h('div', { class: 'xctools' },
        h('button', { class: 'xbtn', type: 'button', 'aria-label': '画像', onClick: () => file.click() }, '🖼'),
        h('button', { class: 'xbtn', type: 'button', 'aria-label': 'ゲームをはる', onClick: () => gameSel.classList.toggle('hide') }, '🎮'),
        gameSel, file,
        isAdmin ? h('label', { class: 'check-inline' }, h('input', { type: 'checkbox', onChange: (e) => { asNews = e.target.checked; } }), '📢 お知らせ') : null,
        h('span', { class: 'spacer' }), postBtn)))
    : h('div', { class: 'xcomposer login' }, h('p', {}, 'ログインすると、ポストや返信ができます。'), h('a', { class: 'btn primary', href: loginUrl('#/feed') }, 'ログイン・登録'));

  // 上のタブと「新しい投稿」
  const tabs = [['new', 'おすすめ'], ['pop', '人気'], ['news', 'お知らせ']];
  if (me) tabs.push(['notif', '🔔 通知']);
  const tabEls = tabs.map(([k, label]) => h('button', { type: 'button', class: 'xtab' + (k === tab ? ' on' : ''), onClick: () => {
    tab = k; shown = 40; tabEls.forEach((b, i) => b.classList.toggle('on', tabs[i][0] === k)); draw(); window.scrollTo(0, 0);
  } }, h('span', {}, label), k === 'notif' ? (notifBadge = h('i', { class: 'xbadge hide' })) : null));
  const pill = h('button', { class: 'xpill hide', type: 'button', onClick: () => { if (pending) data = pending; pending = null; pill.classList.add('hide'); draw(); drawSide(); window.scrollTo({ top: 0, behavior: 'smooth' }); } }, '↑ 新しい投稿があります');

  // 右がわ
  const side = h('aside', { class: 'xside' });
  const drawSide = () => {
    const gs = data.games.filter((g) => !g.hidden);
    const trend = gs.slice().sort((a, b) => ((b.playCount || 0) + (b.likeCount || 0) * 3) - ((a.playCount || 0) + (a.likeCount || 0) * 3)).slice(0, 5);
    const fresh = gs.slice().sort((a, b) => b.createdAt - a.createdAt).slice(0, 3);
    const tc = {};
    for (const p of [...data.top, ...Object.values(data.byParent).flat()]) for (const t of (p.text || '').match(/#[^\s#]{1,30}/g) || []) tc[t] = (tc[t] || 0) + 1;
    const tags = Object.entries(tc).sort((a, b) => b[1] - a[1]).slice(0, 5);
    side.replaceChildren(
      h('div', { class: 'xsearch' }, h('span', {}, '🔎'), h('input', { type: 'search', placeholder: 'ポストを検索', value: q, onInput: (e) => { q = e.target.value.trim(); shown = 40; draw(); } })),
      ...(tags.length ? [h('div', { class: 'xpanel' }, h('h3', {}, 'ハッシュタグ'),
        ...tags.map(([t, n]) => h('a', { class: 'xtrend', href: 'javascript:void(0)', onClick: (e) => { e.preventDefault(); q = t; shown = 40; draw(); drawSide(); } }, h('b', {}, t), h('small', { class: 'muted' }, n + '件'))))] : []),
      h('div', { class: 'xpanel' }, h('h3', {}, 'いま人気のゲーム'),
        ...trend.map((g) => h('a', { class: 'xtrend', href: '#/game/' + g.id }, h('small', { class: 'muted' }, (g.genre || 'ゲーム') + (g.multi ? ' ・ 対戦' : '')), h('b', {}, g.title), h('small', { class: 'muted' }, '▶ ' + (g.playCount || 0) + '回あそばれた ♥ ' + (g.likeCount || 0))))),
      h('div', { class: 'xpanel' }, h('h3', {}, '新着ゲーム'),
        ...fresh.map((g) => h('a', { class: 'xnew', href: '#/game/' + g.id }, h('img', { src: safeThumb(g), alt: '' }), h('span', {}, h('b', {}, g.title), h('small', { class: 'muted' }, g.authorName))))),
      h('div', { class: 'xlinks muted' }, h('a', { href: '#/welcome' }, 'このサイトについて'), ' ・ ', h('a', { href: '#/guide' }, '投稿ガイド')));
  };
  // 左のメニュー(X のように)
  const nav = h('nav', { class: 'xnav' },
    ...[['🏠', 'ゲーム', '#/'], ['💬', 'ひろば', '#/feed', true], ['➕', 'ゲームを投稿', '#/post'], ['👤', 'プロフィール', me ? '#/user/' + me.uid : loginUrl('#/feed')], ['⚙️', '設定', '#/settings']]
      .map(([ico, label, href, on]) => h('a', { class: on ? 'on' : '', href }, h('span', { class: 'ico' }, ico), h('span', { class: 'lab' }, label))),
    h('button', { class: 'btn primary xcompose', type: 'button', onClick: () => { ta.focus(); window.scrollTo({ top: 0, behavior: 'smooth' }); } }, h('span', { class: 'ico' }, '✎'), h('span', { class: 'lab' }, 'ポストする')));
  draw(); drawSide();
  const timer = setInterval(async () => {
    if (document.hidden || list.contains(document.activeElement) || ta.value) return;
    try {
      const nd = await loadFeed();
      if (nd.top.length === data.top.length && nd.top.map((x) => x.id).join() === data.top.map((x) => x.id).join() && nd.top.map((x) => (x.likedBy || []).length).join() === data.top.map((x) => (x.likedBy || []).length).join()) return;
      const fresh = nd.top.filter((x) => !data.top.some((y) => y.id === x.id) && !x.pinned);
      if (fresh.length && window.scrollY > 200) { pending = nd; pill.textContent = '↑ 新しい投稿が ' + fresh.length + '件 あります'; pill.classList.remove('hide'); }
      else { data = nd; draw(); drawSide(); }
    } catch { /* ignore */ }
  }, 25000);
  const el = h('div', { class: 'xwrap' }, nav,
    h('section', { class: 'xmain' }, h('div', { class: 'xtop' }, h('h1', {}, 'ひろば'), h('div', { class: 'xtabs' }, tabEls), pill), composer, list),
    side);
  return { el, title: 'ひろば', cleanup: () => clearInterval(timer) };
}

// ---------- しょうかいページ(入り口) ----------
export async function viewWelcome() {
  try { localStorage.setItem('gh_seen', '1'); } catch { /* ignore */ }
  const [all, feed] = await Promise.all([api.listGames(), loadFeed().catch(() => null)]);
  const games = all.filter((g) => !g.hidden);
  const newest = games.slice().sort((a, b) => b.createdAt - a.createdAt).slice(0, 6);
  const popular = games.slice().sort((a, b) => ((b.playCount || 0) + (b.likeCount || 0) * 3) - ((a.playCount || 0) + (a.likeCount || 0) * 3)).slice(0, 6);
  const multi = MULTI_ON ? games.filter((g) => g.multi).slice(0, 6) : [];
  const plays = games.reduce((n, g) => n + (g.playCount || 0), 0);
  const sec = (title, sub, items) => items.length ? h('section', { class: 'land-sec' }, h('h2', {}, title), sub ? h('p', { class: 'muted' }, sub) : null, h('div', { class: 'grid' }, items.map((g) => gameCard(g)))) : null;
  const recent = feed ? feed.top.slice(0, 4) : [];
  const el = h('div', { class: 'page land' },
    h('section', { class: 'land-hero' },
      h('div', { class: 'land-copy' },
        h('h1', {}, '友達がつくった', h('br'), 'ゲームが、ぜんぶここに。'),
        h('p', {}, 'スマホ・iPad・パソコンですぐ遊べます。遊ぶだけならログインはいりません。友達と部屋をつくって、オンライン対戦もできます。'),
        h('div', { class: 'row wrap' },
          h('a', { class: 'btn primary big', href: '#/' }, '🎮 ゲームで遊ぶ'),
          state.me ? h('a', { class: 'btn big', href: '#/feed' }, '💬 ひろばを見る') : h('a', { class: 'btn big', href: loginUrl('#/') }, 'ログイン・登録')),
        h('div', { class: 'stats' },
          h('div', {}, h('b', {}, String(games.length)), h('span', {}, 'ゲーム')),
          h('div', {}, h('b', {}, String(games.filter((g) => g.multi).length)), h('span', {}, '対戦ゲーム')),
          h('div', {}, h('b', {}, String(plays)), h('span', {}, '遊ばれた回数')))),
      h('div', { class: 'land-thumbs' }, newest.slice(0, 3).map((g, i) => h('a', { href: '#/game/' + g.id, class: 't' + i }, h('img', { src: safeThumb(g), alt: g.title }))))),
    sec('🆕 新着ゲーム', '', newest),
    sec('🔥 人気のゲーム', '', popular),
    sec('👥 友達と対戦', '部屋をつくって、合言葉で友達を呼ぼう。同じWi-Fiに入ると、つながりやすいです。', multi),
    recent.length ? h('section', { class: 'land-sec' }, h('h2', {}, '💬 ひろばの最近のようす'),
      h('div', { class: 'xlist embedded' }, recent.map((p) => postCard(p, { replies: feed.byParent[p.id] || [], gmap: feed.gmap, readonly: true, refresh: () => {} }))),
      h('a', { class: 'btn', href: '#/feed' }, 'ひろばをもっと見る')) : null,
    h('section', { class: 'land-sec steps' }, h('h2', {}, 'はじめかた'),
      h('div', { class: 'step-row' },
        h('div', {}, h('b', {}, '1. 遊ぶ'), h('p', {}, 'ゲームをえらんで「あそぶ」を押すだけ。')),
        h('div', {}, h('b', {}, '2. 登録する'), h('p', {}, 'ユーザー名とパスワードだけ。メールは使いません。')),
        h('div', {}, h('b', {}, '3. 投稿する'), h('p', {}, 'Claudeなどで作ったゲームを貼りつけて公開できます。')))));
  return { el, title: '' };
}
