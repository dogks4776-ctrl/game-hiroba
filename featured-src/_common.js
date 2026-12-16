/* ゲーム広場 共通部品 (ビルド時に各ゲームへ埋め込まれます) */
(function () {
  var cv = document.createElement('canvas'); document.body.appendChild(cv);
  var ctx = window.ctx = cv.getContext('2d');
  var G = window.G = { cv: cv, ctx: ctx, W: 0, H: 0, state: 'title', score: 0, best: 0, t: 0, keys: {}, ptr: { x: 0, y: 0, down: false }, ui: [], def: null, overT: 0, shake: 0 };
  var dpr = 1;
  function resize() { dpr = Math.min(2, devicePixelRatio || 1); G.W = innerWidth; G.H = innerHeight; cv.width = G.W * dpr; cv.height = G.H * dpr; cv.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;display:block;touch-action:none'; if (G.def && G.def.resize) G.def.resize(); }
  var st = document.createElement('style'); st.textContent = 'html,body{margin:0;height:100%;overflow:hidden;background:#14102a;touch-action:none;-webkit-user-select:none;user-select:none;font-family:system-ui,-apple-system,"Hiragino Sans",sans-serif}'; document.head.appendChild(st);
  addEventListener('resize', resize);
  // ---- 便利関数 ----
  G.rand = function (a, b) { return a + Math.random() * (b - a); };
  G.int = function (a, b) { return Math.floor(G.rand(a, b + 1)); };
  G.pick = function (a) { return a[Math.floor(Math.random() * a.length)]; };
  G.shuffle = function (a) { a = a.slice(); for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t; } return a; };
  G.dist = function (a, b, c, d) { return Math.hypot(a - c, b - d); };
  G.clamp = function (v, a, b) { return Math.max(a, Math.min(b, v)); };
  G.text = function (t, x, y, size, color, align, weight) { ctx.font = (weight || 800) + ' ' + size + 'px system-ui,-apple-system,"Hiragino Sans",sans-serif'; ctx.textAlign = align || 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = color || '#fff'; ctx.fillText(t, x, y); };
  G.rect = function (x, y, w, h, c, r) { ctx.fillStyle = c; if (r) { ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h); ctx.fill(); } else ctx.fillRect(x, y, w, h); };
  G.circle = function (x, y, r, c) { ctx.fillStyle = c; ctx.beginPath(); ctx.arc(x, y, Math.max(0, r), 0, 6.2832); ctx.fill(); };
  G.bg = function (a, b) { var g = ctx.createLinearGradient(0, 0, 0, G.H); g.addColorStop(0, a); g.addColorStop(1, b); ctx.fillStyle = g; ctx.fillRect(0, 0, G.W, G.H); };
  G.beep = function (f, d, type) { try { var A = G._ac || (G._ac = new (window.AudioContext || window.webkitAudioContext)()); var o = A.createOscillator(), g = A.createGain(); o.type = type || 'sine'; o.frequency.value = f; g.gain.value = .06; o.connect(g); g.connect(A.destination); o.start(); g.gain.exponentialRampToValueAtTime(.0001, A.currentTime + (d || .12)); o.stop(A.currentTime + (d || .12)); } catch (e) { } };
  G.button = function (label, x, y, w, h, fn, color) { G.ui.push({ x: x, y: y, w: w, h: h, fn: fn }); G.rect(x, y, w, h, color || '#ff6a8d', 14); G.text(label, x + w / 2, y + h / 2, Math.min(22, h * .45), '#fff'); };
  G.submit = function (s) { try { window.GameHub && GameHub.submitScore && GameHub.submitScore(s); } catch (e) { } };
  // ---- 入力 ----
  function pos(e) { return [e.clientX, e.clientY]; }
  cv.addEventListener('pointerdown', function (e) {
    e.preventDefault(); var p = pos(e); G.ptr = { x: p[0], y: p[1], down: true };
    for (var i = 0; i < G.ui.length; i++) { var b = G.ui[i]; if (p[0] >= b.x && p[0] <= b.x + b.w && p[1] >= b.y && p[1] <= b.y + b.h) { b.fn(); return; } }
    if (G.state === 'title') { G.startGame(); return; }
    if (G.state === 'over') { if (G.overT > .7) G.startGame(); return; }
    if (G.def && G.def.down) G.def.down(p[0], p[1], e);
  });
  cv.addEventListener('pointermove', function (e) { var p = pos(e); G.ptr.x = p[0]; G.ptr.y = p[1]; if (G.state === 'play' && G.def && G.def.move) G.def.move(p[0], p[1], e); });
  var up = function (e) { var p = pos(e); G.ptr.down = false; if (G.state === 'play' && G.def && G.def.up) G.def.up(p[0], p[1], e); };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  addEventListener('keydown', function (e) { G.keys[e.code] = true; if (G.def && G.def.key && G.state === 'play') G.def.key(e.code); else if ((e.code === 'Space' || e.code === 'Enter') && (G.state === 'title' || (G.state === 'over' && G.overT > .7))) G.startGame(); });
  addEventListener('keyup', function (e) { G.keys[e.code] = false; });
  // スワイプ判定: G.swipe(fn(dir)) dir=l/r/u/d
  G.swipe = function (fn) { var sx, sy; G._sd = function (x, y) { sx = x; sy = y; }; G._su = function (x, y) { if (sx == null) return; var dx = x - sx, dy = y - sy; if (Math.hypot(dx, dy) > 28) fn(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'r' : 'l') : (dy > 0 ? 'd' : 'u')); sx = null; }; };
  // ---- ゲーム本体の流れ(タイトル→プレイ→おわり) ----
  G.startGame = function () { G.score = 0; G.t = 0; G.state = 'play'; G.shake = 0; if (G.def.reset) G.def.reset(); };
  G.over = function (msg) { if (G.state !== 'play') return; G.state = 'over'; G.overT = 0; G.msg = msg || 'おわり'; if (G.score > G.best) { G.best = G.score; G.newBest = true; } else G.newBest = false; G.submit(G.score); };
  G.run = function (def) {
    G.def = def; resize();
    if (def.init) def.init();
    var last = performance.now();
    (function loop(t) {
      var dt = Math.min(.05, (t - last) / 1000); last = t; G.ui = [];
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (G.state === 'title') {
        G.bg(def.bg ? def.bg[0] : '#2a1f66', def.bg ? def.bg[1] : '#14102a');
        if (def.preview) def.preview(dt);
        var s = Math.min(G.W / 12, 46); G.text(def.title, G.W / 2, G.H * .26, s, '#fff');
        G.text(def.sub || '', G.W / 2, G.H * .26 + s * .95, Math.min(G.W / 22, 17), '#d6d9ff', 'center', 500);
        if (def.how) G.text(def.how, G.W / 2, G.H * .26 + s * 1.7, Math.min(G.W / 24, 15), '#ffd23f', 'center', 600);
        G.text('タップではじめる', G.W / 2, G.H * .66, 22, '#ff7aa8');
      } else {
        G.t += dt;
        ctx.save();
        if (G.shake > 0) { G.shake = Math.max(0, G.shake - dt * 30); ctx.translate(G.rand(-G.shake, G.shake), G.rand(-G.shake, G.shake)); }
        if (G.state === 'play' && def.update) def.update(dt);
        def.draw(dt);
        ctx.restore();
        if (!def.noScore) { G.text(def.scoreText ? def.scoreText() : String(Math.floor(G.score)), G.W / 2, 44, 40, '#fff'); G.text('ベスト ' + Math.floor(G.best), G.W / 2, 74, 14, '#b9bdf0', 'center', 600); }
        if (G.state === 'over') {
          G.overT += dt; ctx.fillStyle = 'rgba(8,6,24,.65)'; ctx.fillRect(0, 0, G.W, G.H);
          G.text(G.msg, G.W / 2, G.H * .34, 40, '#fff');
          G.text('スコア ' + Math.floor(G.score), G.W / 2, G.H * .34 + 52, 28, '#ffd23f');
          G.text(G.newBest ? '🎉 ベスト更新!' : 'ベスト ' + Math.floor(G.best), G.W / 2, G.H * .34 + 88, 17, '#cfd2ff', 'center', 600);
          if (G.overT > .7) G.text('タップでもう一回', G.W / 2, G.H * .66, 22, '#ff7aa8');
        }
      }
      requestAnimationFrame(loop);
    })(last);
  };
  // ---- オンライン(部屋)の部品 ----
  var COLORS = ['#ff5d6c', '#4aa8ff', '#4fd37a', '#ffd23f', '#c06bff', '#ff9a3d', '#3fe0d0', '#f78fd1'];
  var N = G.net = { R: window.GameHub && GameHub.room, players: [], me: null, isHost: false, hostId: '', ready: false, colors: COLORS };
  N.name = function (id) { var p = N.players.filter(function (q) { return q.id === id; })[0]; return p ? p.name : '?'; };
  N.color = function (id) { var p = N.players.filter(function (q) { return q.id === id; })[0]; return COLORS[(p ? p.index : 0) % 8]; };
  N.live = function () { return N.players.filter(function (p) { return p.connected; }); };
  N.send = function (d) { N.R && N.R.send(d); };
  N.toHost = function (d, onLocal) { if (N.isHost) onLocal && onLocal(N.me.id, d); else N.R.send(d, N.hostId); };
  // handlers: {ready(info), msg(from,d), players(list)}。 ready 後にゲームを G.run で開始してください。
  N.start = function (h) {
    if (!N.R) { document.body.innerHTML = '<p style="color:#fff;padding:20px;font-family:sans-serif">このゲームは対戦用です。サイトのゲームページから「部屋」に入って遊んでね。</p>'; return; }
    N.R.onReady(function (info) {
      N.players = info.players; N.me = info.me; N.isHost = !!info.isHost; var hh = N.players.filter(function (p) { return p.isHost; })[0]; N.hostId = hh ? hh.id : (info.hostId || N.me.id); N.ready = true; N.solo = !!info.solo;
      h.ready && h.ready(info);
    });
    N.R.onPlayers(function (l) { N.players = l; h.players && h.players(l); });
    N.R.onMessage(function (f, d) { if (d) h.msg && h.msg(f, d); });
  };
  // 中央のメッセージ+ボタンを描く(ロビー用)
  G.panel = function (lines, btn) {
    var w = Math.min(G.W - 30, 440), x = (G.W - w) / 2, y = G.H * .16;
    G.rect(x, y, w, G.H * .62, 'rgba(30,24,80,.92)', 18);
    lines.forEach(function (l, i) { G.text(l[0], G.W / 2, y + 40 + i * 34, l[1] || 18, l[2] || '#e4e6ff', 'center', l[3] || 700); });
    if (btn) G.button(btn[0], G.W / 2 - 110, y + G.H * .62 - 70, 220, 52, btn[1]);
  };
})();
