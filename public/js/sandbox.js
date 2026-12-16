// 投稿されたゲームを「隔離して」動かす部分
//
// ・HTMLで投稿されたゲームは、権限を絞った iframe(sandbox、allow-same-origin なし)で動かす
//   → サイト本体やログイン情報には触れない
// ・ゲームのHTMLに小さな「補助スクリプト」を差し込む
//   (一時停止 / サムネ撮影 / ハイスコア送信 / localStorageの代用)

const SHIM = `(function(){
  var post=function(m){try{parent.postMessage(m,'*')}catch(e){}};
  // 1) localStorage が使えない隔離環境でも、ゲームが落ちないように代用品を用意
  function makeStorage(){var d={};return{getItem:function(k){return Object.prototype.hasOwnProperty.call(d,k)?d[k]:null},setItem:function(k,v){d[k]=String(v)},removeItem:function(k){delete d[k]},clear:function(){d={}},key:function(i){return Object.keys(d)[i]||null},get length(){return Object.keys(d).length}}}
  ['localStorage','sessionStorage'].forEach(function(n){try{void window[n]}catch(e){try{Object.defineProperty(window,n,{value:makeStorage(),configurable:true})}catch(_){}}});
  // 2) 一時停止(requestAnimationFrame と時計を止める)
  var paused=false,pausedAt=0,dAt=0,offset=0,dOff=0,snapReq=false,cancelled={};
  var _raf=window.requestAnimationFrame.bind(window),_caf=window.cancelAnimationFrame.bind(window);
  var _pn=performance.now.bind(performance),_dn=Date.now.bind(Date);
  var vnow=function(){return (paused?pausedAt:_pn())-offset};
  try{performance.now=vnow}catch(e){}
  try{Date.now=function(){return (paused?dAt:_dn())-dOff}}catch(e){}
  window.requestAnimationFrame=function(cb){
    var id=_raf(function w(){
      if(cancelled[id]){delete cancelled[id];return}
      if(paused){_raf(w);return}
      cb(vnow());
      if(snapReq)doSnap();
    });
    return id;
  };
  window.cancelAnimationFrame=function(id){cancelled[id]=true;_caf(id)};
  // 音も止める
  var ACs=[];
  ['AudioContext','webkitAudioContext'].forEach(function(n){
    var O=window[n];if(!O)return;
    var P=function(){var c=new (Function.prototype.bind.apply(O,[null].concat([].slice.call(arguments))))();ACs.push(c);return c};
    P.prototype=O.prototype;try{window[n]=P}catch(e){}
  });
  // 3) サムネ撮影(いちばん大きい canvas を縮小して返す)
  function doSnap(){
    snapReq=false;
    try{
      var cs=document.querySelectorAll('canvas'),best=null,ba=0;
      for(var i=0;i<cs.length;i++){var a=cs[i].width*cs[i].height;if(a>ba){ba=a;best=cs[i]}}
      if(!best){post({type:'gh-snap',data:null});return}
      var o=document.createElement('canvas');o.width=720;o.height=405;
      var x=o.getContext('2d');x.fillStyle='#000';x.fillRect(0,0,720,405);
      var s=Math.max(720/best.width,405/best.height),dw=best.width*s,dh=best.height*s;
      x.drawImage(best,(720-dw)/2,(405-dh)/2,dw,dh);
      post({type:'gh-snap',data:o.toDataURL('image/jpeg',0.8)});
    }catch(e){post({type:'gh-snap',data:null})}
  }
  window.addEventListener('message',function(e){
    var d=e.data;if(!d||typeof d!=='object')return;
    if(d.type==='gh-pause'&&!paused){paused=true;pausedAt=_pn();dAt=_dn();ACs.forEach(function(c){try{c.suspend()}catch(_){}})}
    else if(d.type==='gh-resume'&&paused){offset+=_pn()-pausedAt;dOff+=_dn()-dAt;paused=false;ACs.forEach(function(c){try{c.resume()}catch(_){}})}
    else if(d.type==='gh-snap'){snapReq=true;setTimeout(function(){if(snapReq)doSnap()},400)}
  });
  // 4) ハイスコア送信用:  GameHub.submitScore(点数)
  window.GameHub={submitScore:function(n){n=Number(n);if(isFinite(n))post({type:'gh-score',score:n})}};
  // 5) 対戦:  GameHub.room  (部屋に入って遊んでいるときだけ有効。active が true なら対戦中)
  var rmInfo=null,rmMsg=[],rmPl=[],rmReady=[];
  window.GameHub.room={
    get active(){return !!rmInfo&&!rmInfo.solo},
    get solo(){return !!(rmInfo&&rmInfo.solo)},
    get code(){return rmInfo?rmInfo.code:''},
    get me(){return rmInfo?rmInfo.me:null},
    get players(){return rmInfo?rmInfo.players:[]},
    get isHost(){return !!(rmInfo&&rmInfo.isHost)},
    send:function(d,to){post({type:'gh-room-send',data:d,to:to||null,fast:false})},
    sendFast:function(d,to){post({type:'gh-room-send',data:d,to:to||null,fast:true})},
    onMessage:function(f){if(typeof f==='function')rmMsg.push(f)},
    onPlayers:function(f){if(typeof f!=='function')return;rmPl.push(f);if(rmInfo)try{f(rmInfo.players)}catch(e){console.error(e)}},
    onReady:function(f){if(typeof f!=='function')return;if(rmInfo)try{f(rmInfo)}catch(e){console.error(e)}else rmReady.push(f)}
  };
  window.addEventListener('message',function(e){
    var d=e.data;if(!d||typeof d!=='object')return;
    if(d.type==='gh-room-info'&&d.info){
      var first=!rmInfo;rmInfo=d.info;
      if(first){var r=rmReady;rmReady=[];r.forEach(function(f){try{f(rmInfo)}catch(x){console.error(x)}})}
      rmPl.forEach(function(f){try{f(rmInfo.players)}catch(x){console.error(x)}});
    }else if(d.type==='gh-room-msg'){
      rmMsg.forEach(function(f){try{f(d.from,d.data)}catch(x){console.error(x)}});
    }
  });
  post({type:'gh-room-hello'});
})();`;

const CSP = `<meta http-equiv="Content-Security-Policy" content="form-action 'none'; frame-src 'none'; base-uri 'none'">`;

/** ゲームのHTMLに補助スクリプトを差し込む(doctypeより前に置くと表示が崩れるので位置に注意) */
export function injectShim(html) {
  const inject = `${CSP}<script>${SHIM}<\/script>`;
  let m = html.match(/<head[^>]*>/i);
  if (m) return html.slice(0, m.index + m[0].length) + inject + html.slice(m.index + m[0].length);
  m = html.match(/<html[^>]*>/i);
  if (m) return html.slice(0, m.index + m[0].length) + '<head>' + inject + '</head>' + html.slice(m.index + m[0].length);
  m = html.match(/^\s*<!doctype[^>]*>/i);
  if (m) return html.slice(0, m[0].length) + inject + html.slice(m[0].length);
  return inject + html;
}

/**
 * プレイヤーを作る。
 *  game: {type:'html'|'url', url}   source: HTML文字列(type==='html'のとき)
 *  handlers: {onScore(n), onSnap(dataUrl|null)}
 */
export function createPlayer(game, source, handlers = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'player-wrap';
  const frame = document.createElement('iframe');
  frame.className = 'player-frame';
  frame.setAttribute('allow', 'fullscreen; gamepad; accelerometer; gyroscope; autoplay');
  frame.title = 'ゲーム画面';
  let blobUrl = null;

  const isHtml = game.type === 'html';
  if (isHtml) {
    // allow-same-origin を付けない = 「どこの誰でもない」扱いになり、サイトのデータに触れない
    frame.setAttribute('sandbox', 'allow-scripts allow-pointer-lock allow-modals');
    blobUrl = URL.createObjectURL(new Blob([injectShim(source)], { type: 'text/html' }));
    frame.src = blobUrl;
  } else {
    // 外部URLは別ドメインなので、サイト本体とは元から隔離されている
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-pointer-lock allow-popups allow-forms allow-modals');
    frame.setAttribute('referrerpolicy', 'no-referrer');
    frame.src = game.url;
  }
  wrap.append(frame);

  const exitBtn = document.createElement('button');
  exitBtn.className = 'fs-exit';
  exitBtn.textContent = '✕ もどる';
  exitBtn.hidden = true;
  wrap.append(exitBtn);

  const onMessage = (ev) => {
    if (ev.source !== frame.contentWindow) return;
    const d = ev.data;
    if (!d || typeof d !== 'object') return;
    if (d.type === 'gh-score' && typeof d.score === 'number' && isFinite(d.score)) handlers.onScore && handlers.onScore(d.score);
    if (d.type === 'gh-snap') handlers.onSnap && handlers.onSnap(typeof d.data === 'string' ? d.data : null);
    if (handlers.room) {
      if (d.type === 'gh-room-hello') { gameReady = true; pushInfo(); queue.splice(0).forEach(toGame); }
      if (d.type === 'gh-room-send') handlers.room.send(d.data, typeof d.to === 'string' ? d.to : null, !!d.fast);
    } else if (handlers.solo && d.type === 'gh-room-hello') {
      // 「ひとりで遊ぶ」: 部屋なしで、自分1人だけの部屋として扱う(通信はしない)
      const me = { id: 'solo', index: 0, name: handlers.soloName || 'あなた', isHost: true, connected: true };
      toGame({ type: 'gh-room-info', info: { code: '', solo: true, me, players: [me], hostId: 'solo', isHost: true } });
    }
  };
  window.addEventListener('message', onMessage);

  // 対戦: 部屋の情報・相手からのデータをゲームに渡す
  const toGame = (m) => { try { frame.contentWindow.postMessage(m, '*'); } catch { /* ignore */ } };
  const pushInfo = () => { if (handlers.room) toGame({ type: 'gh-room-info', info: handlers.room.info() }); };
  const roomOffs = [];
  let gameReady = false; // ゲームの準備ができる前に届いたデータは、いったんためておく
  const queue = [];
  if (handlers.room) {
    roomOffs.push(handlers.room.on('message', ({ from, data }) => {
      const m = { type: 'gh-room-msg', from, data };
      if (gameReady) toGame(m); else queue.push(m);
    }));
    roomOffs.push(handlers.room.on('members', pushInfo));
  }

  const send = (type) => { try { frame.contentWindow.postMessage({ type }, '*'); } catch { /* ignore */ } };
  let pseudoFs = false;
  const setPseudo = (on) => {
    pseudoFs = on;
    wrap.classList.toggle('pseudo-fs', on);
    exitBtn.hidden = !on;
    document.body.classList.toggle('no-scroll', on);
  };
  exitBtn.addEventListener('click', () => setPseudo(false));
  const onFsChange = () => { if (!document.fullscreenElement) wrap.classList.remove('is-fs'); };
  document.addEventListener('fullscreenchange', onFsChange);

  return {
    el: wrap,
    supportsPause: isHtml,
    supportsSnap: isHtml,
    pause: () => send('gh-pause'),
    resume: () => send('gh-resume'),
    snap: () => send('gh-snap'),
    reload: () => { frame.src = frame.src; },
    toggleFullscreen: async () => {
      if (pseudoFs) { setPseudo(false); return; }
      if (document.fullscreenElement) { await document.exitFullscreen(); return; }
      if (wrap.requestFullscreen) {
        try { await wrap.requestFullscreen(); wrap.classList.add('is-fs'); return; } catch { /* fallthrough */ }
      }
      setPseudo(true); // iPhoneなど本物の全画面が使えない端末では、画面いっぱいに広げる
    },
    destroy: () => {
      window.removeEventListener('message', onMessage);
      roomOffs.forEach((off) => off());
      document.removeEventListener('fullscreenchange', onFsChange);
      if (pseudoFs) setPseudo(false);
      if (document.fullscreenElement === wrap) document.exitFullscreen().catch(() => {});
      if (blobUrl) URL.revokeObjectURL(blobUrl);
      wrap.remove();
    },
  };
}
