// 小さな便利関数たち

// replaceChildren に null / false が混ざっても「null」という文字が出ないようにする
const _replaceChildren = Element.prototype.replaceChildren;
Element.prototype.replaceChildren = function (...kids) {
  return _replaceChildren.apply(this, kids.flat().filter((k) => k != null && k !== false));
};

/** DOM要素をつくる。文字は必ず textNode になるので安全(XSS対策) */
export function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k.startsWith('data-') || k.startsWith('aria-') || k === 'role') e.setAttribute(k, v === true ? '' : v);
    else if (k in e) { try { e[k] = v; } catch { e.setAttribute(k, v); } }
    else e.setAttribute(k, v === true ? '' : v);
  }
  const add = (kid) => {
    if (kid == null || kid === false) return;
    if (Array.isArray(kid)) kid.forEach(add);
    else e.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  };
  kids.forEach(add);
  return e;
}

export const GENRES = ['アクション', 'シューティング', 'パズル', 'レース', 'RPG・冒険', 'アーケード', 'カード・ボード', 'クリッカー', 'その他'];
export const DEVICES = [
  { id: 'ipad', label: 'iPad' },
  { id: 'phone', label: 'スマホ' },
  { id: 'pc', label: 'PC' },
];
export const AVATARS = ['🎮', '👾', '🐱', '🐶', '🦊', '🐼', '🐸', '🦁', '🐙', '🦄', '🚀', '⚡', '🔥', '🌈', '🍕', '🍩', '⚽', '🎸', '🤖', '👻'];

export const LIMITS = { title: 50, description: 1000, controls: 200, comment: 300, displayName: 20, bio: 200, sourceChars: 2000000 };

// ---------- ユーザー名 ----------
// 好きな名前で登録できる(日本語・英語・記号OK、1〜20文字)。
// 「大文字/小文字」「全角/半角」「前後や連続した空白」の違いは、同じ名前として扱う。
export const NAME_MAX = 20;
export function normName(s) {
  return String(s || '').normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
}
/** 画面に出す名前(大文字小文字は入力のまま。全角英数字などは半角にそろえる) */
export function cleanDisplay(s) {
  return String(s || '').normalize('NFKC').replace(/\s+/g, ' ').trim();
}
/** 問題があれば、直し方つきのメッセージを返す。なければ '' */
export function nameProblem(raw) {
  const n = normName(raw);
  if (!n) return 'ユーザー名を入れてください';
  // eslint-disable-next-line no-control-regex
  if ([...n].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)) return 'ユーザー名に使えない文字が入っています';
  if ([...n].length > NAME_MAX) return 'ユーザー名は' + NAME_MAX + '文字までです(いまは' + [...n].length + '文字)';
  return '';
}
/** 昔からある形(半角英数字と _ で3〜16文字)か */
export const isLegacyName = (n) => /^[a-z0-9_]{3,16}$/.test(n);
export function validUsername(u) { return !nameProblem(u); }
export async function sha256hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function fmtDate(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

export function chunkString(s, n) {
  const out = [];
  for (let i = 0; i < s.length; i += n) out.push(s.slice(i, i + n));
  return out;
}

export function toast(msg, kind = '') {
  const box = document.getElementById('toasts');
  const t = h('div', { class: 'toast ' + kind }, msg);
  while (box.children.length >= 2) box.firstChild.remove();
  box.append(t);
  setTimeout(() => t.classList.add('out'), 3200);
  setTimeout(() => t.remove(), 3700);
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = h('textarea', { value: text, style: { position: 'fixed', opacity: '0' } });
    document.body.append(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { /* ignore */ }
    ta.remove();
    return ok;
  }
}

export function fileToText(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('ファイルを読めませんでした'));
    r.readAsText(file);
  });
}

function drawCover(ctx, img, iw, ih, W, H) {
  const s = Math.max(W / iw, H / ih);
  const dw = iw * s, dh = ih * s;
  ctx.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
}

export const THUMB_W = 720;
export const THUMB_H = 405;

/** 画像ファイルを 720x405 のJPEGに縮小して dataURL にする */
export function imageFileToThumb(file, W = THUMB_W, H = THUMB_H) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = W; c.height = H;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
      drawCover(ctx, img, img.naturalWidth, img.naturalHeight, W, H);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.8));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('画像を読めませんでした')); };
    img.src = url;
  });
}

/** dataURLの画像を 720x405 に整える(ゲーム画面から取った画像用) */
export function normalizeThumb(dataUrl, W = THUMB_W, H = THUMB_H) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = W; c.height = H;
      const ctx = c.getContext('2d');
      drawCover(ctx, img, img.naturalWidth, img.naturalHeight, W, H);
      resolve(c.toDataURL('image/jpeg', 0.8));
    };
    img.onerror = () => reject(new Error('画像を読めませんでした'));
    img.src = dataUrl;
  });
}

/**
 * サムネイルが無いときに使う、タイトルから作るカラフルな画像。
 * seed を変えると、色も模様もちがうデザインになる(「別のデザイン」ボタン用)
 */
export const THUMB_STYLES = 6;
export function defaultThumb(title, seed = 0) {
  const W = THUMB_W, H = THUMB_H;
  const text = title || 'G';
  let hash = 0;
  for (const ch of text) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  // 同じ(タイトル, seed)なら毎回同じ絵になる乱数
  let st = (hash ^ Math.imul(seed + 1, 2654435761)) >>> 0;
  const rnd = () => { st = (Math.imul(st, 1664525) + 1013904223) >>> 0; return st / 4294967296; };

  const hue = (hash + seed * 67) % 360;
  const style = (hash + seed) % THUMB_STYLES;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, `hsl(${hue},70%,48%)`);
  g.addColorStop(1, `hsl(${(hue + 55 + (seed % 3) * 20) % 360},75%,24%)`);
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = 'rgba(255,255,255,.10)';
  ctx.strokeStyle = 'rgba(255,255,255,.14)';
  ctx.lineWidth = 6;
  if (style === 0) { // 丸
    for (let i = 0; i < 8; i++) { ctx.beginPath(); ctx.arc(rnd() * W, rnd() * H, 30 + rnd() * 90, 0, 7); ctx.fill(); }
  } else if (style === 1) { // ななめのしま
    for (let x = -H; x < W + H; x += 70) { ctx.beginPath(); ctx.moveTo(x, H); ctx.lineTo(x + 34, H); ctx.lineTo(x + 34 + H, 0); ctx.lineTo(x + H, 0); ctx.fill(); }
  } else if (style === 2) { // 三角
    for (let i = 0; i < 9; i++) {
      const x = rnd() * W, y = rnd() * H, r = 40 + rnd() * 80, a = rnd() * 6.28;
      ctx.beginPath();
      for (let k = 0; k < 3; k++) ctx.lineTo(x + Math.cos(a + k * 2.094) * r, y + Math.sin(a + k * 2.094) * r);
      ctx.closePath(); ctx.fill();
    }
  } else if (style === 3) { // ドット
    for (let y = 20; y < H; y += 44) for (let x = ((y / 44) % 2) * 22 + 10; x < W; x += 44) { ctx.beginPath(); ctx.arc(x, y, 7, 0, 7); ctx.fill(); }
  } else if (style === 4) { // なみ
    for (let k = 0; k < 6; k++) {
      const phase = k + rnd() * 2; // 線ごとに1回だけ決める(ギザギザにならないように)
      ctx.beginPath();
      for (let x = 0; x <= W; x += 10) { const y = H * (0.15 + k * 0.15) + Math.sin(x / 55 + phase) * 18; x ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
      ctx.stroke();
    }
  } else { // ひし形のもよう
    for (let i = 0; i < 10; i++) {
      const x = rnd() * W, y = rnd() * H, r = 30 + rnd() * 60;
      ctx.beginPath(); ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath(); ctx.fill();
    }
  }

  ctx.fillStyle = '#fff';
  ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 18; ctx.shadowOffsetY = 6;
  ctx.font = `bold ${Math.round(H * 0.5)}px sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText([...text][0].toUpperCase(), W / 2, H / 2 + 8);
  return c.toDataURL('image/jpeg', 0.8);
}
