// 対戦: 友達の端末と「直接」つなぐ(WebRTC)
//
// ・Firebase(連絡所)は、最初に「つなぐための手紙」をやりとりするときだけ使います
// ・ゲームの動きのデータは、端末どうしで直接やりとりします(サーバーを通らない)
// ・STUN(無料の公開サーバー)で自分の住所を調べます。学校や会社の回線など、一部の回線では
//   つながらないことがあります(その場合は「つながらなかった」と表示します)
import { api } from './api.js';

const ICE = { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }] };
const MAX_BYTES = 16000;
const CONNECT_TIMEOUT = 20000;

export const newPid = (uid) => uid + ':' + Math.random().toString(36).slice(2, 8);

function waitIce(pc, ms = 2500) {
  return new Promise((resolve) => {
    if (pc.iceGatheringState === 'complete') return resolve();
    const done = () => { pc.removeEventListener('icegatheringstatechange', on); clearTimeout(t); resolve(); };
    const on = () => { if (pc.iceGatheringState === 'complete') done(); };
    const t = setTimeout(done, ms);
    pc.addEventListener('icegatheringstatechange', on);
  });
}

export class Room {
  constructor({ code, gameId, me, isHost, max }) {
    this.code = code; this.gameId = gameId; this.me = me; this.isHost = isHost; this.max = max || 4;
    this.members = []; // 部屋にいる人(Firebase上の名簿)
    this.links = new Map(); // pid -> { pc, rel, fast, state }
    this.status = 'lobby';
    this.roster = []; // ゲーム開始時に確定する参加者(pidの順番)
    this.rosterNames = {};
    this._ev = {}; this._unsubs = []; this._seen = new Set(); this._closed = false;
  }

  on(type, fn) {
    (this._ev[type] = this._ev[type] || new Set()).add(fn);
    if (type === 'message' && this._backlog && this._backlog.length) { const b = this._backlog; this._backlog = []; b.forEach((m) => { try { fn(m); } catch (e) { console.error(e); } }); }
    return () => this._ev[type].delete(fn);
  }
  _emit(type, arg) {
    const fns = this._ev[type];
    if (type === 'message' && (!fns || !fns.size)) { (this._backlog = this._backlog || []).push(arg); return; } // まだ聞く人がいないデータはためておく
    (fns || []).forEach((fn) => { try { fn(arg); } catch (e) { console.error(e); } });
  }

  open() {
    // 手紙の受け取りを先に始める(相手が先に送ってきても取りこぼさない)
    this._unsubs.push(api.roomWatchSignals(this.code, this.me.pid, (list) => this._onSignals(list)));
    this._unsubs.push(api.roomWatchPeers(this.code, (list) => this._onPeers(list)));
    this._unsubs.push(api.roomWatch(this.code, (room) => this._onRoom(room)));
  }

  // ---- 名簿・部屋の状態 ----
  _onRoom(room) {
    if (this._closed) return;
    if (!room) { this.status = 'closed'; this._emit('status', 'closed'); return; }
    if (room.status === 'playing' && this.status !== 'playing') {
      this.status = 'playing';
      this.roster = room.roster || [];
      this.rosterNames = {};
      this.members.forEach((m) => { this.rosterNames[m.pid] = m.name; });
      this._emit('status', 'playing');
      this._emit('members');
    }
  }
  _onPeers(list) {
    if (this._closed) return;
    this.members = list;
    const pids = new Set(list.map((m) => m.pid));
    // 名簿から消えた人とのつながりを閉じる
    for (const [pid, l] of this.links) if (!pids.has(pid)) { this._closeLink(l); this.links.delete(pid); }
    // pid の小さいほうが「呼びかける側」(両方が同時に呼びかけて混乱するのを防ぐ)
    for (const m of list) {
      if (m.pid === this.me.pid || this.links.has(m.pid)) continue;
      if (this.me.pid < m.pid) this._connect(m.pid).catch((e) => this._linkFailed(m.pid, e));
    }
    this._emit('members');
  }

  // ---- つなぐ ----
  _makeLink(pid) {
    const pc = new RTCPeerConnection(ICE);
    const link = { pid, pc, rel: null, fast: null, state: 'connecting' };
    this.links.set(pid, link);
    pc.onconnectionstatechange = () => {
      if (['failed', 'closed'].includes(pc.connectionState) && link.state !== 'closed') this._linkFailed(pid, new Error('connection ' + pc.connectionState));
      if (pc.connectionState === 'disconnected') setTimeout(() => { if (pc.connectionState === 'disconnected') this._linkFailed(pid, new Error('disconnected')); }, 4000);
    };
    link.timer = setTimeout(() => { if (link.state === 'connecting') this._linkFailed(pid, new Error('timeout')); }, CONNECT_TIMEOUT);
    return link;
  }
  _attach(link, ch) {
    if (ch.label === 'r') link.rel = ch; else link.fast = ch;
    ch.onopen = () => {
      if (link.rel && link.rel.readyState === 'open' && link.state !== 'open') {
        link.state = 'open'; clearTimeout(link.timer);
        this._emit('members');
      }
    };
    if (ch.readyState === 'open') ch.onopen();
    ch.onmessage = (ev) => {
      if (typeof ev.data !== 'string' || ev.data.length > MAX_BYTES * 2) return;
      try { this._emit('message', { from: link.pid, data: JSON.parse(ev.data).d }); } catch { /* 壊れたデータは無視 */ }
    };
    ch.onclose = () => { if (ch.label === 'r' && link.state === 'open') this._linkFailed(link.pid, new Error('closed')); };
  }
  async _connect(pid) {
    const link = this._makeLink(pid);
    this._attach(link, link.pc.createDataChannel('r'));
    this._attach(link, link.pc.createDataChannel('f', { ordered: false, maxRetransmits: 0 }));
    await link.pc.setLocalDescription(await link.pc.createOffer());
    await waitIce(link.pc);
    await api.roomSignal(this.code, { from: this.me.pid, to: pid, kind: 'offer', data: JSON.stringify(link.pc.localDescription) });
  }
  async _onSignals(list) {
    for (const s of list) {
      if (this._seen.has(s.id)) continue;
      this._seen.add(s.id);
      try { await this._handle(s); } catch (e) { this._linkFailed(s.from, e); }
      api.roomAck(this.code, s.id);
    }
  }
  async _handle(s) {
    if (this._closed) return;
    const desc = JSON.parse(s.data);
    if (s.kind === 'offer') {
      const old = this.links.get(s.from);
      if (old) { this._closeLink(old); this.links.delete(s.from); }
      const link = this._makeLink(s.from);
      link.pc.ondatachannel = (e) => this._attach(link, e.channel);
      await link.pc.setRemoteDescription(desc);
      await link.pc.setLocalDescription(await link.pc.createAnswer());
      await waitIce(link.pc);
      await api.roomSignal(this.code, { from: this.me.pid, to: s.from, kind: 'answer', data: JSON.stringify(link.pc.localDescription) });
    } else if (s.kind === 'answer') {
      const link = this.links.get(s.from);
      if (link && link.pc.signalingState === 'have-local-offer') await link.pc.setRemoteDescription(desc);
    }
  }
  _closeLink(link) {
    link.state = 'closed'; clearTimeout(link.timer);
    try { link.pc.close(); } catch { /* ignore */ }
  }
  _linkFailed(pid, err) {
    const link = this.links.get(pid);
    if (!link || link.state === 'closed' || this._closed) return;
    const wasOpen = link.state === 'open';
    this._closeLink(link);
    console.warn('link failed', pid, err && err.message);
    this._emit('linkfail', { pid, wasOpen });
    this._emit('members');
  }

  // ---- 外から使うもの ----
  /** 部屋のみんなが「つながっている」か */
  allConnected() { return this.members.length >= 2 && this.members.every((m) => m.pid === this.me.pid || (this.links.get(m.pid) || {}).state === 'open'); }
  stateOf(pid) { if (pid === this.me.pid) return 'open'; const l = this.links.get(pid); return l ? l.state : 'connecting'; }

  /** ホストだけ: 全員がつながっていればゲームを始める */
  async start() {
    if (!this.isHost) return;
    if (!this.allConnected()) throw new Error('まだ全員がつながっていません');
    await api.roomSetStatus(this.code, 'playing', this.members.map((m) => m.pid));
  }

  /** ゲームに渡す情報 */
  info() {
    const ids = this.roster.length ? this.roster : this.members.map((m) => m.pid);
    const hostId = ids[0];
    const players = ids.map((id, index) => ({
      id, index, name: this.rosterNames[id] || (this.members.find((m) => m.pid === id) || {}).name || '?',
      isHost: id === hostId, connected: id === this.me.pid || this.stateOf(id) === 'open',
    }));
    const mine = players.find((p) => p.id === this.me.pid) || { id: this.me.pid, index: 0, name: this.me.name, isHost: this.isHost, connected: true };
    return { code: this.code, me: mine, players, hostId, isHost: mine.isHost };
  }

  send(data, to, fast) {
    let msg;
    try { msg = JSON.stringify({ d: data }); } catch { return; }
    if (msg.length > MAX_BYTES) return;
    const targets = to ? [this.links.get(to)] : [...this.links.values()];
    for (const l of targets) {
      if (!l || l.state !== 'open') continue;
      const ch = fast && l.fast && l.fast.readyState === 'open' ? l.fast : l.rel;
      try { if (ch && ch.readyState === 'open') ch.send(msg); } catch { /* ignore */ }
    }
  }

  async leave() {
    if (this._closed) return;
    this._closed = true;
    this._unsubs.forEach((u) => { try { u(); } catch { /* ignore */ } });
    this.links.forEach((l) => this._closeLink(l));
    this.links.clear();
    await api.roomLeave(this.code, this.me.pid, this.isHost);
  }
}

export async function hostRoom({ game, uid, name, max }) {
  const pid = newPid(uid);
  const m = Math.max(2, Math.min(8, max || 4));
  const code = await api.roomCreate(game.id, m, pid, name);
  const room = new Room({ code, gameId: game.id, me: { pid, name }, isHost: true, max: m });
  room.open();
  return room;
}

export async function joinRoom({ code, game, uid, name }) {
  code = String(code || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{4}$/.test(code)) throw new Error('合言葉は4文字です');
  const pid = newPid(uid);
  const r = await api.roomJoin(code, pid, name);
  if (r.gameId !== game.id) { await api.roomLeave(code, pid, false); throw new Error('その合言葉は、別のゲームの部屋です'); }
  const room = new Room({ code, gameId: game.id, me: { pid, name }, isHost: false, max: r.max });
  room.open();
  return room;
}
