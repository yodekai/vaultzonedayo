// client/game.js — VaultZone v6
'use strict';
const C = SHARED;
let socket = null;
let myId = null, myName = '—', isGuest = true, myEmail = null;
let snapshot = {players:[], bullets:[], vehicles:[], vault:{hp:2500,maxHP:2500,ownerSquadId:null}};
let _prevSnap = null, _curSnap = null;
const INTERP_DELAY_MS = 100; // render slightly behind for smoothness
// Client-side prediction state for local player
let _localPX = null, _localPY = null;

function _interpolatedSnapshot() {
  if (!_curSnap || !_prevSnap) return snapshot;
  const renderT = performance.now() - INTERP_DELAY_MS;
  const dt = _curSnap._t - _prevSnap._t || 1;
  let alpha = (renderT - _prevSnap._t) / dt;
  if (alpha < 0) alpha = 0;
  if (alpha > 1) alpha = 1;
  const out = {
    bullets: _curSnap.bullets || [],
    vehicles: [],
    vault: _curSnap.vault,
    players: [],
  };
  // Players interp position + angle
  const prevById = new Map(_prevSnap.players.map(p => [p.id, p]));
  for (const cp of _curSnap.players) {
    const pp = prevById.get(cp.id);
    if (!pp) { out.players.push(cp); continue; }
    // Local player: direct from latest snapshot (v1 behavior — snappy, no interp lag)
    if (cp.id === myId) {
      _localPX = cp.x; _localPY = cp.y;
      out.players.push({...cp});
      continue;
    }
    const ip = {...cp};
    ip.x = pp.x + (cp.x - pp.x) * alpha;
    ip.y = pp.y + (cp.y - pp.y) * alpha;
    // Angle: handle wrap
    let da = cp.angle - pp.angle;
    while (da > Math.PI) da -= Math.PI*2;
    while (da < -Math.PI) da += Math.PI*2;
    ip.angle = pp.angle + da * alpha;
    out.players.push(ip);
  }
  // Vehicles interp
  const prevV = new Map((_prevSnap.vehicles || []).map(v => [v.id, v]));
  for (const cv of (_curSnap.vehicles || [])) {
    const pv = prevV.get(cv.id);
    if (!pv) { out.vehicles.push(cv); continue; }
    let da = (cv.angle||0) - (pv.angle||0);
    while (da > Math.PI) da -= Math.PI*2;
    while (da < -Math.PI) da += Math.PI*2;
    out.vehicles.push({...cv, x: pv.x + (cv.x - pv.x) * alpha, y: pv.y + (cv.y - pv.y) * alpha, angle: (pv.angle||0) + da * alpha});
  }
  return out;
}
let roomInfo = {total:0, max:30, matches:{}, seats:[], online:[], leaderboard:[]};
let effects = []; let floats = []; let swings = [];
let chatLog = []; let dmThreads = {}; let dmActiveTid = null;

// ─── Sound (Web Audio, procedurally synthesized) ──────────────
let _audioCtx = null, _audioMuted = false, _audioReady = false;
let _prevHp = null, _prevAmmo = null, _prevCoins = null, _prevAlive = null;
function _initAudio() {
  if (_audioCtx) return;
  try {
    _audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    _audioReady = true;
    // Resume on first interaction (browser autoplay policy)
    const resume = () => _audioCtx.state === 'suspended' && _audioCtx.resume();
    document.addEventListener('click', resume, {once:false, capture:true});
    document.addEventListener('touchstart', resume, {once:false, capture:true});
  } catch (e) { _audioReady = false; }
  _audioMuted = localStorage.getItem('vz_muted') === '1';
}
function _setMuted(b) { _audioMuted = b; localStorage.setItem('vz_muted', b ? '1' : '0'); }
window._setMuted = _setMuted;
function _sfx(opts) {
  if (!_audioReady || _audioMuted || _audioCtx.state !== 'running') return;
  const now = _audioCtx.currentTime;
  const osc = _audioCtx.createOscillator();
  const gain = _audioCtx.createGain();
  osc.type = opts.type || 'sine';
  osc.connect(gain); gain.connect(_audioCtx.destination);
  osc.frequency.setValueAtTime(opts.f1, now);
  if (opts.f2) osc.frequency.exponentialRampToValueAtTime(Math.max(1, opts.f2), now + opts.dur);
  gain.gain.setValueAtTime(opts.vol || 0.10, now);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + opts.dur);
  osc.start(now); osc.stop(now + opts.dur + 0.01);
}
function _sfxNoise(dur, vol) {
  if (!_audioReady || _audioMuted || _audioCtx.state !== 'running') return;
  const now = _audioCtx.currentTime;
  const bufSize = Math.floor(_audioCtx.sampleRate * dur);
  const buf = _audioCtx.createBuffer(1, bufSize, _audioCtx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < bufSize; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / bufSize);
  const src = _audioCtx.createBufferSource(); src.buffer = buf;
  const gain = _audioCtx.createGain();
  gain.gain.setValueAtTime(vol || 0.12, now);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
  src.connect(gain); gain.connect(_audioCtx.destination);
  src.start(now);
}
function _playShot()   { _sfxNoise(0.06, 0.08); _sfx({type:'sawtooth', f1:340, f2:90,  dur:0.07, vol:0.07}); }
function _playMelee()  { _sfx({type:'triangle', f1:800, f2:200, dur:0.10, vol:0.10}); }
function _playHit()    { _sfx({type:'square', f1:140, f2:60, dur:0.12, vol:0.13}); }
function _playReload() { _sfx({type:'triangle', f1:600, f2:300, dur:0.08, vol:0.06}); setTimeout(()=>_sfx({type:'triangle', f1:300, f2:600, dur:0.06, vol:0.06}), 90); }
function _playDeath()  { _sfx({type:'sawtooth', f1:300, f2:60,  dur:0.45, vol:0.14}); }
function _playCoin()   { _sfx({type:'sine', f1:880, f2:1320, dur:0.06, vol:0.09}); setTimeout(()=>_sfx({type:'sine', f1:1320, f2:1760, dur:0.05, vol:0.07}), 50); }
function _playQueue()  { _sfx({type:'sine', f1:660, f2:990, dur:0.10, vol:0.08}); }
_initAudio();
let cam = {x:0, y:0, tx:0, ty:0, scale:1.0, tScale:1.0, focus:false};
let _focusRoom = null; // current spar room when camera is locked to a spar (for clip)
let _sparFreeZoom = false; // toggle: false = locked spar-fit view, true = free follow+zoom
// Pinch zoom state (mobile)
let userZoom = 1.0, targetUserZoom = 1.0;
let _pinchActive = false, _pinchStartDist = 0, _pinchStartZoom = 1.0;
const KEY = {}; let mouse = {x:0, y:0, down:false};
let inp = {dx:0, dy:0, angle:0, shoot:false, reload:false, dash:false, weapon:null, jetpackToggle:false};
let lastInputT = 0;
let myShopTab = 'hats';
let lastNpcType = null;
let mySquadCache = null;
let _ownedCache = [];

const canvas = document.getElementById('gc');
const ctx = canvas.getContext('2d');
ctx.imageSmoothingEnabled = false; // crisp pixel art + slight perf gain
function resize() {
  const wrap = document.getElementById('canvas-wrap');
  canvas.width = wrap.clientWidth; canvas.height = wrap.clientHeight;
}
window.addEventListener('resize', resize);

// ─── Login screen ───────────────────────────────────────────
const swatchesData = {body:C.BODY_COLORS, accent:C.ACCENT_COLORS, head:C.HEAD_COLORS, hair:C.HAIR_COLORS};
let suSel = {body:C.BODY_COLORS[0], accent:C.ACCENT_COLORS[0], head:C.HEAD_COLORS[0], hair:C.HAIR_COLORS[0]};

function _buildSwatches() {
  for (const k of ['body','accent','head','hair']) {
    const el = document.getElementById('su-sw-'+k); if (!el) continue;
    el.innerHTML = '';
    for (const c of swatchesData[k]) {
      const s = document.createElement('div');
      s.className = 'swatch' + (c === suSel[k] ? ' sel' : '');
      s.style.background = c;
      s.onclick = () => { suSel[k] = c; _buildSwatches(); _drawPreview(); };
      el.appendChild(s);
    }
  }
}
function _drawPreview() {
  const pc = document.getElementById('preview-canvas'); if (!pc) return;
  const c = pc.getContext('2d');
  c.clearRect(0,0,90,110);
  c.save(); c.translate(45,60);
  c.fillStyle = suSel.body;   c.fillRect(-10,0,20,28);
  c.fillStyle = suSel.accent; c.fillRect(-10,8,20,3);
  c.fillStyle = suSel.head;   c.beginPath(); c.arc(0,-8,10,0,Math.PI*2); c.fill();
  c.fillStyle = suSel.hair;   c.fillRect(-10,-18,20,5);
  c.restore();
}
_buildSwatches(); _drawPreview();

function loginTab(t) {
  document.querySelectorAll('.tab').forEach(el => el.classList.toggle('active', el.dataset.tab === t));
  document.querySelectorAll('.tab-content').forEach(el => el.classList.toggle('active', el.id === 'tab-'+t));
}
window.loginTab = loginTab;

function _connectSocket() {
  if (socket) return socket;
  socket = io({transports:['websocket','polling']});
  _wireSocket();
  return socket;
}

function doLogin() {
  const email = document.getElementById('login-email').value.trim();
  const err = document.getElementById('login-err'); err.textContent = '';
  if (!email) { err.textContent = 'Enter your email.'; return; }
  _connectSocket();
  socket.emit('login', {email});
}
function doSignup() {
  const email = document.getElementById('signup-email').value.trim();
  const name  = document.getElementById('signup-name').value.trim();
  const err = document.getElementById('signup-err'); err.textContent = '';
  if (!email || !name) { err.textContent = 'Email and callsign required.'; return; }
  _connectSocket();
  socket.emit('signup', {email, name});
}
function doGuest() {
  const name = (document.getElementById('guest-name').value.trim()) || ('Guest_'+Math.floor(Math.random()*9999));
  myName = name; myEmail = null; isGuest = true;
  _connectSocket();
  socket.emit('join', {email:null, name});
}
window.doLogin = doLogin; window.doSignup = doSignup; window.doGuest = doGuest;
function quickGuest() {
  const name = 'Guest_' + Math.floor(1000 + Math.random() * 9000);
  myName = name; myEmail = null; isGuest = true;
  _connectSocket();
  socket.emit('join', {email:null, name});
}
window.quickGuest = quickGuest;

window.addEventListener('load', () => {
  const saved = localStorage.getItem('vz_email');
  if (saved) document.getElementById('login-email').value = saved;
});

// ─── Socket wiring ─────────────────────────────────────────
function _wireSocket() {
  _wireSocketChessAndRace();
  socket.on('loginResult', ({ok, account, msg}) => {
    if (!ok) {
      const tab = document.querySelector('.tab.active')?.dataset.tab;
      const id = tab === 'signup' ? 'signup-err' : 'login-err';
      document.getElementById(id).textContent = msg;
      return;
    }
    myEmail = account.email; myName = account.name; isGuest = false;
    localStorage.setItem('vz_email', myEmail);
    _ownedCache = account.owned || [];
    socket.emit('join', {email:myEmail});
  });
  socket.on('joined', ({id, name, chatLog:cl, isGuest:g}) => {
    myId = id; myName = name; isGuest = g;
    document.getElementById('screen-login').classList.remove('active');
    document.getElementById('game-screen').classList.add('active');
    document.getElementById('tb-myname').textContent = name + (g ? ' (guest)' : '');
    resize();
    chatLog = cl || [];
    _renderChat();
    if (!isGuest) socket.emit('squadList');
  });
  socket.on('roomFull', () => alert('Server full — try again later.'));
  socket.on('roomInfo', d => { roomInfo = d; document.getElementById('tb-players').textContent = `${d.total} online`; _updateMatchHud(); _updatePkEventHud(d.pkEvent); });
  socket.on('snapshot', s => {
    // Buffer previous + new for interpolation
    _prevSnap = _curSnap;
    _curSnap = {...s, _t: performance.now()};
    if (!_prevSnap) _prevSnap = _curSnap;
    snapshot = s; // raw current still available for stat/HUD code
    _updateHudFromSnap();
  });
  socket.on('matchState', d => _onMatchState(d));
  socket.on('matchResult', d => _onMatchResult(d));
  socket.on('chatMsg', m => {
    chatLog.push(m); if (chatLog.length>80) chatLog.shift();
    _renderChat(); _miniChat(m);
    const dock = document.getElementById('m-chat-dock');
    if (dock && !dock.classList.contains('show')) {
      const b = document.getElementById('m-chat-badge');
      if (b && m.name !== (snapshot.players.find(p=>p.id===myId)?.name)) {
        b.style.display = 'block'; b.style.color = '#e03a30';
      }
    }
  });
  socket.on('dm', _onDM);
  socket.on('hit', _onHit);
  socket.on('swing', _onSwing);
  socket.on('pkKill', _onPkKill);
  socket.on('playerJoined', ({name}) => _elog(`${name} joined`));
  socket.on('playerLeft', ({name}) => _elog(`${name} left`));
  socket.on('vaultBreach', d => _pkFeed(`💥 ${d.newOwnerName || 'no one'} claims the VAULT (${d.killerName})`, true));
  socket.on('shopResult', d => _onShopResult(d));
  socket.on('queueBlocked', d => _pkFeed(`⚠ ${d?.msg || 'cannot queue right now'}`, false));
  socket.on('pkFeed', d => _pkFeed(d.text, d.big));
  socket.on('pkEvent', d => {
    if (d.state === 'start') _pkFeed(`⚔ PK ARENA EVENT — top squad wins ${d.prize}⌬ each!`, true);
    else if (d.state === 'end' && d.winnerSquad) _pkFeed(`🏆 ${d.winnerSquad} took the PK Arena (${d.kills} kills)`, true);
  });
  socket.on('equipped', d => _renderShop());
  socket.on('squadResult', d => _onSquadResult(d));
  socket.on('squadList', d => _onSquadList(d));
  socket.on('jobResult', d => _onJobResult(d));
  socket.on('tradeResult', d => _onTradeResult(d));
  socket.on('teleported', d => { _elog(`✦ teleported to ${d.zone}`); });
}

// ─── Match HUD ─────────────────────────────────────────────
function _updatePkEventHud(ev) {
  let el = document.getElementById('pk-event-hud');
  if (!el) {
    el = document.createElement('div');
    el.id = 'pk-event-hud';
    el.style.cssText = 'position:fixed;top:44px;left:50%;transform:translateX(-50%);z-index:55;font:bold 10px "Courier New";letter-spacing:.1em;padding:4px 12px;border-radius:4px;pointer-events:none;display:none;text-align:center';
    document.body.appendChild(el);
  }
  if (!ev || !ev.active) { el.style.display = 'none'; return; }
  const left = Math.max(0, Math.floor((ev.endsAt - Date.now()) / 1000));
  const mm = Math.floor(left / 60), ss = String(left % 60).padStart(2, '0');
  el.textContent = `⚔ PK ARENA LIVE · ${mm}:${ss} · top squad wins`;
  el.style.background = 'rgba(40,8,10,0.92)';
  el.style.border = '1px solid #e03a30';
  el.style.color = '#ff6a60';
  el.style.display = 'block';
}
function _updateMatchHud() {
  const mh = document.getElementById('match-hud');
  const me = snapshot.players.find(p => p.id === myId);
  // Spar view toggle — visible whenever you're in a spar (fighter or spectator)
  const svt = document.getElementById('spar-view-toggle');
  if (svt) {
    const inSpar = !!(me && ((me.role === 'fighter' && me.matchKey) || (me.seatKind === 'spec' && me.spectatingSpar)));
    svt.style.display = inSpar ? 'block' : 'none';
    if (!inSpar && _sparFreeZoom) _sparFreeZoom = false; // reset when leaving spar
  }
  if (!me || !me.matchKey) { mh.style.display = 'none'; return; }
  const m = roomInfo.matches[me.matchKey]; if (!m || m.state !== 'fighting') { mh.style.display = 'none'; return; }
  mh.style.display = 'flex';
  document.getElementById('match-title').textContent = C.SPAR_ROOMS[me.matchKey].label;
  const fs = m.fighters;
  if (me.matchKey === 'twos') {
    const a1 = snapshot.players.find(p => p.id === fs[0]?.id), a2 = snapshot.players.find(p => p.id === fs[1]?.id);
    const b1 = snapshot.players.find(p => p.id === fs[2]?.id), b2 = snapshot.players.find(p => p.id === fs[3]?.id);
    const ahp = ((a1?.hp||0) + (a2?.hp||0)), bhp = ((b1?.hp||0) + (b2?.hp||0));
    const amx = ((a1?.maxHP||1) + (a2?.maxHP||1)), bmx = ((b1?.maxHP||1) + (b2?.maxHP||1));
    document.getElementById('mh-na').textContent = `${fs[0]?.name||'?'}+${fs[1]?.name||'?'}`;
    document.getElementById('mh-nb').textContent = `${fs[2]?.name||'?'}+${fs[3]?.name||'?'}`;
    document.getElementById('mh-fa').style.width = (ahp/amx*100)+'%';
    document.getElementById('mh-fb').style.width = (bhp/bmx*100)+'%';
  } else {
    const a = snapshot.players.find(p => p.id === fs[0]?.id), b = snapshot.players.find(p => p.id === fs[1]?.id);
    document.getElementById('mh-na').textContent = a?.name || '?';
    document.getElementById('mh-nb').textContent = b?.name || '?';
    document.getElementById('mh-fa').style.width = ((a?.hp||0)/(a?.maxHP||1)*100)+'%';
    document.getElementById('mh-fb').style.width = ((b?.hp||0)/(b?.maxHP||1)*100)+'%';
  }
  const t = document.getElementById('mh-timer');
  t.textContent = m.matchTimer + 's';
  t.classList.toggle('danger', m.matchTimer < 15);
}

function _onMatchState(d) {
  const me = snapshot.players.find(p => p.id === myId);
  if (!me || me.matchKey !== d.sparKey) return;
  if (d.state === 'countdown' && d.val) {
    _showCountdown(d.val);
  } else if (d.state === 'fighting') {
    _showCountdown('FIGHT', true);
  }
}
function _showCountdown(val, isGo) {
  let el = document.getElementById('spar-countdown');
  if (!el) {
    el = document.createElement('div');
    el.id = 'spar-countdown';
    el.style.cssText = 'position:fixed;top:42%;left:50%;transform:translate(-50%,-50%);z-index:120;font:bold 88px Courier New;color:#e8e8e8;text-shadow:0 0 24px rgba(224,58,48,0.7),0 0 4px #000;pointer-events:none;letter-spacing:.05em';
    document.body.appendChild(el);
  }
  el.textContent = val;
  el.style.color = isGo ? '#80ffa0' : '#e8e8e8';
  el.style.opacity = '1';
  el.style.transform = 'translate(-50%,-50%) scale(1.25)';
  // pop animation
  requestAnimationFrame(() => {
    el.style.transition = 'transform 0.18s ease-out, opacity 0.5s';
    el.style.transform = 'translate(-50%,-50%) scale(1)';
  });
  clearTimeout(el._t);
  el._t = setTimeout(() => { el.style.transition = 'opacity 0.4s'; el.style.opacity = '0'; }, isGo ? 600 : 850);
}
function _onMatchResult(d) {
  const me = snapshot.players.find(p => p.id === myId);
  if (!me || me.matchKey !== d.sparKey) return;
  const rb = document.getElementById('result-box');
  rb.style.display = 'flex';
  const iWon = d.winners?.includes(myId);
  document.getElementById('rb-winner').textContent = iWon ? '★ VICTORY ★' : 'DEFEAT';
  document.getElementById('rb-winner').style.color = iWon ? '#80ffa0' : '#e08060';
  document.getElementById('rb-reward').textContent = iWon ? '+500 ⌬' : '';
  setTimeout(() => { rb.style.display = 'none'; }, 3500);
}

// ─── HUD updates from snapshot ─────────────────────────────
function _updateHudFromSnap() {
  // Mini-map render (every snapshot)
  _renderMiniMap();
  const me = snapshot.players.find(p => p.id === myId); if (!me) return;
  const coinEl = document.getElementById('tb-coins');
  // Only write to DOM when value changed (avoid forced reflow every frame)
  if (coinEl._lastCoins !== me.coins) {
    coinEl.textContent = me.coins;
    coinEl._lastCoins = me.coins;
  }
  // Sound triggers (detect state transitions)
  if (_prevAmmo !== null && me.ammo < _prevAmmo) {
    const w = C.WEAPONS[me.weapon];
    if (w && w.type === 'melee') _playMelee(); else _playShot();
  }
  if (_prevHp !== null && me.hp < _prevHp && me.alive) _playHit();
  if (_prevAlive === true && !me.alive) _playDeath();
  if (_prevCoins !== null && me.coins > _prevCoins) _playCoin();
  _prevAmmo = me.ammo; _prevHp = me.hp; _prevCoins = me.coins; _prevAlive = me.alive;
  const sq = document.getElementById('tb-squad');
  if (me.squadName) { sq.style.display = ''; sq.textContent = '◆ ' + me.squadName; } else sq.style.display = 'none';
  // Local safe-zone detection for HUD label
  const C_ = C;
  const isInSafe = (() => {
    const sz = C_.LOBBY.SAFE_ZONE;
    if (sz && me.x >= sz.x && me.x <= sz.x + sz.w && me.y >= sz.y && me.y <= sz.y + sz.h) return true;
    if (C_.TRADE_ROOM?.SAFE && me.x >= C_.TRADE_ROOM.x && me.x <= C_.TRADE_ROOM.x + C_.TRADE_ROOM.w
        && me.y >= C_.TRADE_ROOM.y && me.y <= C_.TRADE_ROOM.y + C_.TRADE_ROOM.h) return true;
    if (C_.UPPER_LOUNGE?.SAFE && me.x >= C_.UPPER_LOUNGE.x && me.x <= C_.UPPER_LOUNGE.x + C_.UPPER_LOUNGE.w
        && me.y >= C_.UPPER_LOUNGE.y && me.y <= C_.UPPER_LOUNGE.y + C_.UPPER_LOUNGE.h) return true;
    return false;
  })();
  const zlabels = {lobby:isInSafe?'◇ SAFE ZONE':'⚠ KILLZONE', spar:'SPAR', pk:'PK ZONE', vault:'VAULT ZONE', upper:'★ SKY LOUNGE', trade:'■ TRADE ROOM'};
  const zoneEl = document.getElementById('tb-zone');
  const _zoneKey = me.zone || 'lobby';
  zoneEl.textContent = me.raceMode ? '〰 RACING' : (zlabels[_zoneKey] || String(_zoneKey).toUpperCase());
  zoneEl.style.color = (_zoneKey === 'lobby' && !isInSafe && !me.matchKey) ? '#e08060' : (isInSafe ? '#80c0a0' : '');

  // Jetpack fuel HUD
  const jpEl = document.getElementById('jetpack-fuel');
  const jpFill = document.getElementById('jp-fill');
  if (jpEl && jpFill) {
    const f = (me.jetpackFuel ?? 1.0);
    // Show only when fuel < 100% or when active (i.e., when meaningful)
    if (f < 0.999 || me.jetpackOn) {
      jpEl.style.display = 'flex';
      jpFill.style.width = (f * 100) + '%';
      jpFill.classList.toggle('low', f < 0.4 && !me.jetpackOn);
      jpFill.classList.toggle('empty', f < 0.05);
    } else jpEl.style.display = 'none';
  }
  const vh = document.getElementById('vault-hud');
  if (me.zone === 'vault') {
    vh.style.display = 'flex';
    document.getElementById('vault-fill').style.width = (snapshot.vault.hp / snapshot.vault.maxHP * 100) + '%';
    let ownerName = 'neutral';
    if (snapshot.vault.ownerSquadId) {
      ownerName = (mySquadCache?.id === snapshot.vault.ownerSquadId) ? ('your squad ['+mySquadCache.name+']') : 'contested';
    }
    document.getElementById('vault-owner').textContent = ownerName;
  } else vh.style.display = 'none';

  const fh = document.getElementById('fighter-hud');
  if (me.role === 'fighter' || me.zone === 'pk' || me.zone === 'vault') {
    fh.style.display = 'flex';
    document.getElementById('fh-hpfill').style.width = (me.hp / me.maxHP * 100) + '%';
    document.getElementById('fh-hpnum').textContent = Math.ceil(me.hp);
    const wd = C.WEAPONS[me.weapon];
    document.getElementById('fh-weapon').textContent = wd?.name || '—';
    document.getElementById('fh-ammo').textContent = wd?.magazine ? `${me.ammo}/${wd.magazine}` : 'melee';
    document.getElementById('fh-streak').textContent = '✦ ' + me.streak;
    document.getElementById('fh-streak').style.display = me.streak ? 'inline' : 'none';
  } else fh.style.display = 'none';

  _updateWeaponSel(me);
  _checkZonePrompt(me);
  _checkNpcProximity(me);
  _updateMatchHud();
  _refreshProfileIfMine(me);
  _updateJobUI(me);
}

// ─── Weapon selector ───────────────────────────────────────
// Weapons hidden from quick-access menus (still equippable via keyboard 1-9)
const HIDDEN_WEAPONS = new Set([]);

function _updateWeaponSel(me) {
  const ws = document.getElementById('weapon-selector');
  if (ws.dataset.weapon === me.weapon) return;
  ws.dataset.weapon = me.weapon;
  ws.innerHTML = '';
  // Toggle button at top — collapsed shows only current weapon name
  const curName = (C.WEAPONS[me.weapon] && C.WEAPONS[me.weapon].name) || 'Weapons';
  const toggle = document.createElement('div');
  toggle.id = 'ws-toggle';
  const isCollapsed = ws.classList.contains('collapsed') || !ws.dataset.expanded;
  toggle.innerHTML = `<span>🔫 ${curName}</span><span style="opacity:0.6">${isCollapsed ? '▲' : '▼'}</span>`;
  toggle.onclick = () => {
    ws.classList.toggle('collapsed');
    ws.dataset.expanded = ws.classList.contains('collapsed') ? '' : '1';
    ws.dataset.weapon = ''; // force re-render to flip arrow
    _updateWeaponSel(me);
  };
  ws.appendChild(toggle);
  C.WEAPON_ORDER.forEach((id, i) => {
    if (HIDDEN_WEAPONS.has(id)) return;
    const w = C.WEAPONS[id];
    const b = document.createElement('div');
    b.className = 'ws-btn' + (me.weapon === id ? ' active' : '');
    b.innerHTML = `<span class="key">${i+1}</span>${w.name}`;
    b.onclick = () => { inp.weapon = id; };
    ws.appendChild(b);
  });
  // Owned special guns (Spar Shop) — appended after the base roster
  (C.SHOP_GUNS || []).forEach(id => {
    if (!_ownedCache.includes('gun_' + id)) return;
    const w = C.WEAPONS[id]; if (!w) return;
    const b = document.createElement('div');
    b.className = 'ws-btn' + (me.weapon === id ? ' active' : '');
    b.innerHTML = `<span class="key">★</span>${w.name}`;
    b.onclick = () => { inp.weapon = id; };
    ws.appendChild(b);
  });
  // Collapsed by default until user expands once
  if (!ws.dataset.expanded) ws.classList.add('collapsed');
}

// ─── Zone & NPC prompts ────────────────────────────────────
function _checkZonePrompt(me) {
  // In spar fight, hide non-essentials (dash/jet/menu) — keep weapon, grab, dpads
  const inSparFight = me.role === 'fighter' && !!me.matchKey;
  const hide = (id, h) => { const e = document.getElementById(id); if (e) e.style.display = h ? 'none' : ''; };
  hide('m-jet',  inSparFight);
  hide('m-menu', inSparFight);
  hide('m-chat', inSparFight);
  hide('m-grab', inSparFight);
  const zp = document.getElementById('zone-prompt');
  // Near water race queue?
  if (C.WATER_RACE && !me.matchKey && !me.raceMode) {
    const qm = C.WATER_RACE.queueMarker;
    if (Math.hypot(me.x - qm.x, me.y - qm.y) < 50) {
      zp.style.display = 'flex';
      const r = raceState || {state:'idle', queueIds:[], racerIds:[]};
      const inQ = r.queueIds.includes(myId);
      document.getElementById('zp-label').textContent = '〰 WATER RACE';
      document.getElementById('zp-sub').textContent = `${r.racerIds.length} racing · ${r.queueIds.length} queued · win ${C.WATER_RACE.prize}⌬`;
      const btn = document.getElementById('zp-btn');
      btn.textContent = inQ ? 'LEAVE QUEUE (F)' : 'JOIN RACE (F)';
      btn.classList.toggle('inq', !!inQ);
      btn.dataset.race = '1'; btn.dataset.inq = inQ ? '1' : '';
      delete btn.dataset.spar;
      const botBtn = document.getElementById('zp-bot-btn');
      if (botBtn) botBtn.style.display = 'none';
      return;
    }
  }
  let nearSpar = null;
  for (const k in C.SPAR_ROOMS) {
    const r = C.SPAR_ROOMS[k];
    const qm = r.queueMarker; if (!qm) continue;
    if (Math.hypot(me.x - qm.x, me.y - qm.y) < 60) { nearSpar = k; break; }
  }
  if (nearSpar && me.zone === 'lobby' && !me.matchKey) {
    const room = C.SPAR_ROOMS[nearSpar];
    zp.style.display = 'flex';
    const m = roomInfo.matches[nearSpar];
    const inQ = m?.queue.some(q => q.id === myId);
    document.getElementById('zp-label').textContent = (room.showdown ? '⚡ ' : '') + room.name.toUpperCase() + (room.showdown ? ' · 2000⌬' : ' SPAR');
    if (room.showdown) {
      document.getElementById('zp-sub').textContent = `${m?.fighters.length||0} fighting · ${m?.queue.length||0} queued · last alive wins`;
    } else {
      document.getElementById('zp-sub').textContent = `${m?.fighters.length||0} fighting · ${m?.queue.length||0} in queue`;
    }
    const btn = document.getElementById('zp-btn');
    const mounted = !!me.vehicleId;
    if (mounted) {
      document.getElementById('zp-sub').textContent = 'get off your vehicle to queue';
    }
    btn.textContent = mounted ? 'DISMOUNT FIRST' : (inQ ? 'LEAVE QUEUE (F)' : 'QUEUE UP (F)');
    btn.classList.toggle('inq', !!inQ);
    btn.dataset.spar = mounted ? '' : nearSpar; btn.dataset.inq = inQ ? '1' : '';
    const botBtn = document.getElementById('zp-bot-btn');
    const multi = (nearSpar === 'twos' || room.showdown);
    botBtn.textContent = (multi ? 'VS BOTS (G)' : 'VS BOT (G)');
    botBtn.style.display = (mounted || m?.state !== 'idle' || inQ) ? 'none' : '';
    botBtn.dataset.spar = nearSpar;
  } else zp.style.display = 'none';
}
function toggleQueue() {
  const btn = document.getElementById('zp-btn');
  if (btn.dataset.race) {
    if (btn.dataset.inq) socket.emit('leaveRaceQueue');
    else socket.emit('joinRaceQueue');
    return;
  }
  const k = btn.dataset.spar; if (!k) return;
  if (btn.dataset.inq) socket.emit('leaveQueue', {sparKey:k});
  else socket.emit('joinQueue', {sparKey:k});
}
window.toggleQueue = toggleQueue;
function vsBot() {
  const k = document.getElementById('zp-bot-btn').dataset.spar; if (!k) return;
  socket.emit('joinQueueBot', {sparKey:k, difficulty:'medium'});
}
window.vsBot = vsBot;
function doUnstick() {
  if (socket) socket.emit('unstickMe');
}
window.doUnstick = doUnstick;

function _checkNpcProximity(me) {
  const np = document.getElementById('npc-prompt');
  if (me.zone === 'trade') {
    // Any of the trade NPCs in the room
    const trs = C.TRADE_ROOM?.TRADE_NPCS || [];
    for (const t of trs) {
      if (Math.hypot(me.x - t.x, me.y - t.y) < 44) {
        np.style.display = 'flex';
        document.getElementById('npc-label').textContent = 'TRADE TABLE';
        document.getElementById('npc-sub').textContent = 'press F to open';
        const action = () => openTrade();
        document.getElementById('npc-btn').onclick = action;
        lastNpcType = {action};
        return;
      }
    }
    np.style.display = 'none'; lastNpcType = null; return;
  }
  if (me.zone !== 'lobby' && me.zone !== 'upper') { np.style.display = 'none'; lastNpcType = null; return; }
  const npcs = [
    {pos:C.LOBBY.GUIDE_NPC,   label:'GUIDE',         action:() => toggleGuide()},
    {pos:C.LOBBY.TOUR_NPC,    label:'TOUR',          action:() => _openTour()},
    {pos:C.LOBBY.SHOP_NPC,    label:'SHOP',          action:() => toggleShop()},
    {pos:C.LOBBY.SQUAD_NPC,   label:'SQUAD',         action:() => toggleSquad()},
    {pos:C.LOBBY.JOB_NPC,     label:'BARTENDER JOB', action:() => startJob()},
    {pos:C.LOBBY.PROFILE_NPC, label:'YOUR PROFILE',  action:() => openProfile(myId)},
  ];
  // Spar Shop building entrance (top-right, beside the Grand spar)
  if (C.SPAR_SHOP) {
    const d = C.SPAR_SHOP.door;
    npcs.push({ pos:{x:d.x + d.w/2, y:C.SPAR_SHOP.y + C.SPAR_SHOP.h - 2}, label:'▣ SPAR SHOP', action:() => toggleShop(), proxR:54 });
  }
  // Chess table proximity
  if (C.LOBBY.CHESS_TABLE) {
    const ct = C.LOBBY.CHESS_TABLE;
    npcs.push({ pos:{x:ct.x + ct.w/2, y:ct.y + ct.h/2}, label:'♛ CHESS BOARD', action:() => toggleChess(), proxR:64 });
  }
  if (C.LOBBY.CHESS_TABLE_SPAWN) {
    const ct = C.LOBBY.CHESS_TABLE_SPAWN;
    npcs.push({ pos:{x:ct.x + ct.w/2, y:ct.y + ct.h/2}, label:'♛ CHESS BOARD', action:() => toggleChess(), proxR:64 });
  }
  let near = null;
  for (const n of npcs) {
    const r = n.proxR || 50;
    if (n.pos && Math.hypot(me.x - n.pos.x, me.y - n.pos.y) < r) { near = n; break; }
  }
  if (near) {
    np.style.display = 'flex';
    document.getElementById('npc-label').textContent = near.label;
    document.getElementById('npc-sub').textContent = 'press F to interact';
    document.getElementById('npc-btn').onclick = near.action;
    lastNpcType = near;
  } else { np.style.display = 'none'; lastNpcType = null; }
}
function tryInteractNPC() {
  if (lastNpcType) lastNpcType.action();
  else if (document.getElementById('zone-prompt').style.display === 'flex') toggleQueue();
}
window.tryInteractNPC = tryInteractNPC;

// ─── Camera ────────────────────────────────────────────────
function _updateCamera(me) {
  let focusX, focusY, targetScale;
  // Determine focus + scale
  const sparKey = (me.role === 'fighter' && me.matchKey) ? me.matchKey
                : (me.seatKind === 'spec' && me.spectatingSpar) ? me.spectatingSpar
                : null;
  if (sparKey && C.SPAR_ROOMS[sparKey] && !_sparFreeZoom) {
    const r = C.SPAR_ROOMS[sparKey];
    _focusRoom = r;
    const minScale = isMobile ? 0.5 : 1.0;
    const padding = 0.92;
    const scaleX = (canvas.width * padding) / r.w;
    const scaleY = (canvas.height * padding) / r.h;
    // Fit the WHOLE spar in view and lock the camera to its center — the spar is a set
    // place; you move within a fixed frame. No scrolling outside, stable culling, less lag.
    targetScale = Math.max(minScale, Math.min(Math.min(scaleX, scaleY), 2.6));
    focusX = r.x + r.w/2;
    focusY = r.y + r.h/2;
    cam.focus = true;
  } else {
    // Free view: follow the player with user pinch-zoom (works in spar too when toggled on)
    focusX = (_localPX !== null) ? _localPX : me.x;
    focusY = (_localPY !== null) ? _localPY : me.y;
    targetScale = 1.0 * userZoom;
    targetScale = Math.max(0.32, Math.min(targetScale, 2.6));
    cam.focus = false;
    _focusRoom = null;
  }
  // Target camera top-left so the focus point is centered
  const vw = canvas.width / targetScale;
  const vh = canvas.height / targetScale;
  cam.tx = focusX - vw / 2;
  cam.ty = focusY - vh / 2;
  cam.tScale = targetScale;
  // Smooth user zoom interp
  userZoom += (targetUserZoom - userZoom) * 0.22;
  // Smooth interp
  const lerp = cam.focus ? 0.10 : 0.18;
  cam.scale += (cam.tScale - cam.scale) * lerp;
  cam.x += (cam.tx - cam.x) * lerp;
  cam.y += (cam.ty - cam.y) * lerp;
  // Clamp camera so we don't show outside world
  const vw2 = canvas.width / cam.scale, vh2 = canvas.height / cam.scale;
  cam.x = Math.max(0, Math.min(Math.max(0, C.WORLD.W - vw2), cam.x));
  cam.y = Math.max(0, Math.min(Math.max(0, C.WORLD.H - vh2), cam.y));
}
function worldToScreen(x, y) { return {x:x - cam.x, y:y - cam.y}; }
// Shade a hex color lighter (amt>0) or darker (amt<0), amt in -1..1. Cached per color+amt.
const _shadeCache = {};
function _shade(hex, amt) {
  const key = hex + '|' + amt;
  if (_shadeCache[key]) return _shadeCache[key];
  let h = hex.replace('#','');
  if (h.length === 3) h = h[0]+h[0]+h[1]+h[1]+h[2]+h[2];
  let r = parseInt(h.slice(0,2),16), g = parseInt(h.slice(2,4),16), b = parseInt(h.slice(4,6),16);
  if (amt >= 0) { r += (255-r)*amt; g += (255-g)*amt; b += (255-b)*amt; }
  else { r *= (1+amt); g *= (1+amt); b *= (1+amt); }
  const out = `rgb(${Math.round(r)},${Math.round(g)},${Math.round(b)})`;
  _shadeCache[key] = out;
  return out;
}
// ─── GLOBAL LIGHTING MODEL ────────────────────────────────────
// One light source, top-left. Everything shadows to the bottom-right consistently.
// This is what makes the scene read as "lit" instead of "drawn".
const LIGHT = { dx: 0.55, dy: 0.78 }; // direction shadows fall (toward bottom-right)
// Spill colored light onto the floor beneath an emitter (radial glow pool).
function _lightSpill(sx, sy, radius, color, intensity) {
  const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, radius);
  const a = Math.round((intensity != null ? intensity : 0.3) * 255).toString(16).padStart(2,'0');
  g.addColorStop(0, color + a);
  g.addColorStop(1, color + '00');
  ctx.fillStyle = g;
  ctx.fillRect(sx - radius, sy - radius, radius * 2, radius * 2);
}
// Viewport culling — true if world point/rect intersects camera view (with padding for sprite extent)
function _visible(wx, wy, pad) {
  pad = pad || 40;
  const viewW = canvas.width / cam.scale, viewH = canvas.height / cam.scale;
  return wx + pad >= cam.x && wx - pad <= cam.x + viewW && wy + pad >= cam.y && wy - pad <= cam.y + viewH;
}
function _visibleRect(wx, wy, ww, wh, pad) {
  pad = pad || 20;
  const viewW = canvas.width / cam.scale, viewH = canvas.height / cam.scale;
  return wx + ww + pad >= cam.x && wx - pad <= cam.x + viewW && wy + wh + pad >= cam.y && wy - pad <= cam.y + viewH;
}
function screenToWorld(x, y) { return {x:x / cam.scale + cam.x, y:y / cam.scale + cam.y}; }

// ─── Drawing helpers ───────────────────────────────────────

// ─── Tile pattern cache (per-zone) ────────────────────────
const TILE = 28;
const _patternCache = {};
function _makeTilePattern(baseHex, lineHex, accentHex, speckHex, seed=1) {
  const oc = document.createElement('canvas');
  oc.width = TILE; oc.height = TILE;
  const c = oc.getContext('2d');
  c.fillStyle = baseHex; c.fillRect(0,0,TILE,TILE);
  // grid lines
  c.fillStyle = lineHex;
  c.fillRect(0,0,TILE,1);
  c.fillRect(0,0,1,TILE);
  // inner highlight (top-left lighter)
  c.fillStyle = accentHex;
  c.fillRect(1,1,2,1); c.fillRect(1,1,1,2);
  // bottom-right shadow speck
  c.fillStyle = speckHex;
  c.fillRect(TILE-3, TILE-3, 2, 2);
  // pseudo-random polish (deterministic per pattern)
  const s = seed * 9301 + 49297;
  const px = (s % 13) + 6;
  const py = ((s >> 3) % 13) + 6;
  c.fillStyle = accentHex;
  c.fillRect(px, py, 1, 1);
  return ctx.createPattern(oc, 'repeat');
}
function _getPattern(zoneKey) {
  if (_patternCache[zoneKey]) return _patternCache[zoneKey];
  let p;
  switch(zoneKey) {
    case 'lobby':   p = _makeTilePattern('#1a1a1a','#0a0a0a','#2a2a2a','#050505', 1); break;
    case 'spar':    p = _makeTilePattern('#161618','#080808','#2c2c30','#040404', 2); break;
    case 'pk':      p = _makeTilePattern('#1a0a0c','#080404','#3a1a1c','#040202', 3); break;
    case 'vault':   p = _makeTilePattern('#1c1c1c','#0a0a0a','#383838','#060606', 4); break;
    case 'upper':   p = _makeTilePattern('#1e1c1c','#0c0a0a','#2e2828','#0a0808', 5); break;
    case 'arena':   p = _makeTilePattern('#181818','#080808','#3a3a3a','#040404', 6); break;
    case 'trade':   p = _makeTilePattern('#1a0808','#080202','#3a0a0c','#040000', 7); break;
    default:        p = _makeTilePattern('#1a1a1a','#0a0a0a','#2a2a2a','#050505', 99);
  }
  _patternCache[zoneKey] = p;
  return p;
}

function _drawFloor(rect, zoneKey) {
  const a = worldToScreen(rect.x, rect.y);
  ctx.save();
  // align pattern to world coords so it doesn't slide under camera
  ctx.translate(a.x - (rect.x % TILE), a.y - (rect.y % TILE));
  ctx.fillStyle = _getPattern(zoneKey);
  ctx.fillRect(rect.x % TILE, rect.y % TILE, rect.w, rect.h);
  ctx.restore();
  // soft inner vignette (depth)
  const grd = ctx.createLinearGradient(a.x, a.y, a.x, a.y + rect.h);
  grd.addColorStop(0, 'rgba(0,0,0,0.35)');
  grd.addColorStop(0.15, 'rgba(0,0,0,0)');
  grd.addColorStop(0.85, 'rgba(0,0,0,0)');
  grd.addColorStop(1, 'rgba(0,0,0,0.35)');
  ctx.fillStyle = grd;
  ctx.fillRect(a.x, a.y, rect.w, rect.h);
}

function _drawWalls(walls) {
  // shadow pass
  ctx.fillStyle = 'rgba(0,0,0,0.7)';
  for (const w of walls) {
    const a = worldToScreen(w.x, w.y);
    ctx.fillRect(a.x + 3, a.y + 5, w.w, w.h);
  }
  // body pass (solid; gradient replaced with cheap 3-layer fill — visually identical, ~3x faster)
  for (const w of walls) {
    const a = worldToScreen(w.x, w.y);
    ctx.fillStyle = '#181818';
    ctx.fillRect(a.x, a.y, w.w, w.h);
    ctx.fillStyle = '#2a2a2a';
    ctx.fillRect(a.x, a.y, w.w, Math.max(2, w.h * 0.25));
    ctx.fillStyle = '#080808';
    ctx.fillRect(a.x, a.y + w.h - Math.max(2, w.h * 0.2), w.w, Math.max(2, w.h * 0.2));
    // brutalist top edge — sharp highlight
    ctx.fillStyle = '#4a4a4a';
    ctx.fillRect(a.x, a.y, w.w, 1);
    // bottom dark edge
    ctx.fillStyle = '#000';
    ctx.fillRect(a.x, a.y + w.h - 1, w.w, 1);
    // occasional red rust streak (deterministic per wall)
    if ((w.x + w.y) % 137 === 0 && w.w > 30) {
      ctx.fillStyle = 'rgba(160,40,40,0.4)';
      ctx.fillRect(a.x + (w.w/3 | 0), a.y, 1, w.h);
    }
  }
}

function _drawNeon(n) {
  const a = worldToScreen(n.x, n.y);
  ctx.save();
  // glow pool on floor beneath
  const pool = ctx.createRadialGradient(a.x, a.y + 10, 0, a.x, a.y + 10, 60);
  pool.addColorStop(0, n.color + '40');
  pool.addColorStop(1, n.color + '00');
  ctx.fillStyle = pool;
  ctx.fillRect(a.x - 70, a.y - 10, 140, 80);
  // text
  ctx.font = `bold ${n.size||12}px Courier New`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.shadowColor = n.color; ctx.shadowBlur = 18;
  ctx.fillStyle = n.color;
  ctx.fillText(n.text, a.x, a.y);
  // sharper inner
  ctx.shadowBlur = 4;
  ctx.fillStyle = '#fff';
  ctx.globalAlpha = 0.6;
  ctx.fillText(n.text, a.x, a.y);
  ctx.restore();
}

function _drawWindows(arr) {
  for (const w of arr) {
    const a = worldToScreen(w.x, w.y);
    // frame
    ctx.fillStyle = '#0a0e14'; ctx.fillRect(a.x-3, a.y-3, w.w+6, w.h+6);
    // glass with night-sky gradient
    const grd = ctx.createLinearGradient(0, a.y, 0, a.y+w.h);
    grd.addColorStop(0, '#1a2848'); grd.addColorStop(0.5, '#2a3a5a'); grd.addColorStop(1, '#4a5a78');
    ctx.fillStyle = grd; ctx.fillRect(a.x, a.y, w.w, w.h);
    // sparkle
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.fillRect(a.x + 5, a.y + 2, 2, 1);
    ctx.fillRect(a.x + w.w - 14, a.y + 6, 1, 1);
    // light spill on floor below
    const spill = ctx.createLinearGradient(0, a.y + w.h, 0, a.y + w.h + 24);
    spill.addColorStop(0, 'rgba(120,150,200,0.18)');
    spill.addColorStop(1, 'rgba(120,150,200,0)');
    ctx.fillStyle = spill;
    ctx.fillRect(a.x - 4, a.y + w.h, w.w + 8, 24);
  }
}

function _drawNoSmokingSign(s) {
  const a = worldToScreen(s.x, s.y);
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.beginPath(); ctx.arc(a.x+1, a.y+2, 10, 0, Math.PI*2); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(a.x, a.y, 9, 0, Math.PI*2); ctx.fill();
  ctx.strokeStyle = '#e02020'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(a.x, a.y, 8, 0, Math.PI*2); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(a.x-6, a.y-6); ctx.lineTo(a.x+6, a.y+6); ctx.stroke();
  ctx.fillStyle = '#000'; ctx.fillRect(a.x-4, a.y-1, 8, 2);
  ctx.restore();
}

// Cached walls for client rendering — mirrors server Worldgen
let WALLS_CACHE = null;
function _getWalls() {
  if (WALLS_CACHE) return WALLS_CACHE;
  const walls = [];
  const T = 12, P = C.PERIMETER;
  walls.push({x:P.x, y:P.y, w:P.w, h:T});
  walls.push({x:P.x, y:P.y+P.h-T, w:P.w, h:T});
  walls.push({x:P.x, y:P.y, w:T, h:P.h});
  walls.push({x:P.x+P.w-T, y:P.y, w:T, h:P.h});

  function addRoom(r, openings) {
    const sides = [
      {x:r.x, y:r.y, w:r.w, h:T, axis:'h'},
      {x:r.x, y:r.y+r.h-T, w:r.w, h:T, axis:'h'},
      {x:r.x, y:r.y, w:T, h:r.h, axis:'v'},
      {x:r.x+r.w-T, y:r.y, w:T, h:r.h, axis:'v'},
    ];
    for (const s of sides) {
      let segs = [{x:s.x, y:s.y, w:s.w, h:s.h, axis:s.axis}];
      for (const o of openings) {
        const next = [];
        for (const seg of segs) {
          const overlap = !(o.x+o.w<seg.x || o.x>seg.x+seg.w || o.y+o.h<seg.y || o.y>seg.y+seg.h);
          if (!overlap) { next.push(seg); continue; }
          if (seg.axis==='h') {
            const lft = {x:seg.x, y:seg.y, w:Math.max(0, o.x-seg.x), h:seg.h, axis:'h'};
            const rgt = {x:o.x+o.w, y:seg.y, w:Math.max(0,(seg.x+seg.w)-(o.x+o.w)), h:seg.h, axis:'h'};
            if (lft.w > 4) next.push(lft); if (rgt.w > 4) next.push(rgt);
          } else {
            const top = {x:seg.x, y:seg.y, w:seg.w, h:Math.max(0, o.y-seg.y), axis:'v'};
            const bot = {x:seg.x, y:o.y+o.h, w:seg.w, h:Math.max(0,(seg.y+seg.h)-(o.y+o.h)), axis:'v'};
            if (top.h > 4) next.push(top); if (bot.h > 4) next.push(bot);
          }
        }
        segs = next;
      }
      for (const seg of segs) walls.push({x:seg.x, y:seg.y, w:seg.w, h:seg.h});
    }
  }
  for (const k in C.SPAR_ROOMS) {
    addRoom(C.SPAR_ROOMS[k], []);
    if (C.SPAR_ROOMS[k].obstacles) for (const o of C.SPAR_ROOMS[k].obstacles) walls.push({...o});
  }
  addRoom(C.PK, [C.PK.entry, C.PK.entry2, C.PK.vaultEntry]);
  for (const c of C.PK.covers) walls.push({...c});
  addRoom(C.VAULT_ZONE, [C.VAULT_ZONE.entry]);
  for (const c of C.VAULT_ZONE.covers) walls.push({...c});
  addRoom(C.UPPER_LOUNGE, [C.UPPER_LOUNGE.ESCALATOR_OPENING]);
  const bc = C.LOBBY.BAR_COUNTER; walls.push({x:bc.x, y:bc.y, w:bc.w, h:6});
  for (const t of C.LOBBY.TABLES) walls.push({x:t.x, y:t.y, w:t.w, h:t.h});
  if (C.LOBBY.TRADE_TABLES) for (const t of C.LOBBY.TRADE_TABLES) walls.push({x:t.x, y:t.y, w:t.w, h:t.h});
  for (const t of C.UPPER_LOUNGE.TABLES) walls.push({x:t.x, y:t.y, w:t.w, h:t.h});
  const ub = C.UPPER_LOUNGE.BAR; walls.push({x:ub.x, y:ub.y, w:ub.w, h:6});
  if (C.TRADE_ROOM) {
    addRoom(C.TRADE_ROOM, [C.TRADE_ROOM.entry]);
    for (const t of C.TRADE_ROOM.TABLES || []) walls.push({x:t.x, y:t.y, w:t.w, h:t.h});
  }
  if (C.SPAR_SHOP) {
    const s = C.SPAR_SHOP;
    addRoom(s, [{x:s.door.x, y:s.y + s.h - 16, w:s.door.w, h:20}]);
  }
  WALLS_CACHE = walls; return walls;
}

function _drawWorld(walls) {
  // (background cleared by loop before scale transform)

  // Base world floor (covers all walkable areas inside perimeter)
  const P = C.PERIMETER;
  _drawFloor({x:P.x, y:P.y, w:P.w, h:P.h}, 'lobby');

  // Lobby region — overlay slightly warmer tone with carpet accents
  const lobby = C.LOBBY;
  // Performance: skip lobby/megacity decor entirely when in spar fight
  const _meSnap = snapshot.players.find(p => p.id === myId);
  const _inSparFight = !!(_meSnap && _meSnap.matchKey && _meSnap.role === 'fighter');
  _drawFloor({x:lobby.x, y:lobby.y, w:lobby.w, h:lobby.h}, 'lobby');

  // ── MEGACITY SKYLINE (decorative background) ──
  if (lobby.MEGACITY && !_inSparFight && _visibleRect(lobby.x, lobby.y - 140, lobby.w, 160, 60)) {
    const mc = lobby.MEGACITY;
    const tt = Date.now() / 1000;
    // Skyline (drawn UPWARD from y baseline = top edge of lobby; renders OUTSIDE lobby into spar gap)
    if (mc.SKYLINE) {
      // Faux-3D extrusion — buildings rise toward the viewer using oblique projection.
      // Each building: a front face (tall, lit windows), a roof parallelogram (top), and a
      // right-side face (darker, depth). Depth offset scales with height so taller = more lean.
      for (const b of mc.SKYLINE) {
        if (!b._cache) {
          const cols = Math.max(3, Math.floor(b.w / 9));
          const rows = b.windows;
          const lits = [];
          for (let row = 0; row < rows; row++) {
            for (let col = 0; col < cols; col++) {
              const seed = (col * 3 + row * 7 + b.x) % 13;
              if (seed > 6) lits.push({col, row});
            }
          }
          b._cache = { cols, rows, lits, cellW: b.w / cols, cellH: b.h / rows };
        }
        const bc = b._cache;
        // Depth offset — oblique lean up-right. Taller buildings lean more (parallax cue).
        const depth = Math.round(b.h * 0.16);
        // a = top-left of the FRONT face (building base is at b.y, rises to b.y - b.h)
        const front = worldToScreen(b.x, b.y - b.h);
        const baseY = front.y + b.h;

        // ---- 1. Ground shadow (long, toward viewer-left) ----
        ctx.fillStyle = 'rgba(0,0,0,0.45)';
        ctx.beginPath();
        ctx.moveTo(front.x - 3, baseY);
        ctx.lineTo(front.x + b.w - 3, baseY);
        ctx.lineTo(front.x + b.w + depth - 3, baseY + 5);
        ctx.lineTo(front.x + depth - 3, baseY + 5);
        ctx.closePath(); ctx.fill();

        // ---- 2. Right side face (extruded depth — darkest) ----
        ctx.fillStyle = _shade(b.color, -0.45);
        ctx.beginPath();
        ctx.moveTo(front.x + b.w, front.y);               // front top-right
        ctx.lineTo(front.x + b.w + depth, front.y - depth); // back top-right
        ctx.lineTo(front.x + b.w + depth, baseY - depth);   // back bottom-right
        ctx.lineTo(front.x + b.w, baseY);                   // front bottom-right
        ctx.closePath(); ctx.fill();

        // ---- 3. Roof parallelogram (top face — lit by "sky", lightest) ----
        ctx.fillStyle = _shade(b.color, 0.35);
        ctx.beginPath();
        ctx.moveTo(front.x, front.y);                       // front top-left
        ctx.lineTo(front.x + depth, front.y - depth);       // back top-left
        ctx.lineTo(front.x + b.w + depth, front.y - depth); // back top-right
        ctx.lineTo(front.x + b.w, front.y);                 // front top-right
        ctx.closePath(); ctx.fill();
        // roof edge highlight
        ctx.strokeStyle = 'rgba(150,160,190,0.3)'; ctx.lineWidth = 1;
        ctx.stroke();

        // ---- 4. Front face (main, with vertical light falloff) ----
        ctx.fillStyle = b.color;
        ctx.fillRect(front.x, front.y, b.w, b.h);
        // vertical gradient bands (cheap, no createGradient) — lighter top → darker base
        ctx.fillStyle = 'rgba(255,255,255,0.05)';
        ctx.fillRect(front.x, front.y, b.w, b.h * 0.18);
        ctx.fillStyle = 'rgba(0,0,0,0.45)';
        ctx.fillRect(front.x, front.y + b.h * 0.62, b.w, b.h * 0.38);
        // left vertical edge highlight (catches light)
        ctx.fillStyle = 'rgba(150,160,190,0.22)';
        ctx.fillRect(front.x, front.y, 1, b.h);
        // right vertical edge shadow (meets the depth face)
        ctx.fillStyle = 'rgba(0,0,0,0.4)';
        ctx.fillRect(front.x + b.w - 1, front.y, 1, b.h);

        // ---- 5. Lit windows on front face ----
        const flicker = (Math.sin(tt * 1.2 + b.x * 0.01) + 1) / 2;
        ctx.fillStyle = `rgba(255, 205, 110, ${0.32 + flicker * 0.4})`;
        for (let i = 0; i < bc.lits.length; i++) {
          const w = bc.lits[i];
          ctx.fillRect(front.x + w.col * bc.cellW + 1.5, front.y + w.row * bc.cellH + 1.5, bc.cellW - 3, bc.cellH - 3);
        }
        // a few windows on the depth face too (sells the 3D)
        ctx.fillStyle = `rgba(255, 195, 100, ${0.18 + flicker * 0.2})`;
        for (let row = 1; row < bc.rows; row += 2) {
          const wy = front.y + row * bc.cellH - depth * (row / bc.rows);
          ctx.fillRect(front.x + b.w + 2, wy, depth - 3, bc.cellH - 4);
        }

        // ---- 6. Rooftop antenna + blinking aviation light ----
        const cxRoof = front.x + b.w/2 + depth/2;
        const cyRoof = front.y - depth/2;
        ctx.strokeStyle = '#0a0a0a'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(cxRoof, cyRoof); ctx.lineTo(cxRoof, cyRoof - 8); ctx.stroke();
        ctx.fillStyle = `rgba(224, 58, 48, ${0.4 + 0.6 * Math.sin(tt * 4 + b.x)})`;
        ctx.fillRect(cxRoof - 1, cyRoof - 10, 2, 2);

        // ---- 7. GROUND-LEVEL STOREFRONT BASE (anchors the tower to the street) ----
        // A lit ground floor with a recessed entrance — makes the building grow FROM the floor.
        const groundY = front.y + b.h;
        // Storefront facade strip (slightly wider than the tower, darker concrete)
        ctx.fillStyle = '#0c0c10';
        ctx.fillRect(front.x - 2, groundY - 16, b.w + 4, 16);
        // lit storefront windows at street level (warm interior glow)
        const storeGlow = 0.4 + 0.3 * ((Math.sin(tt * 0.8 + b.x * 0.02) + 1) / 2);
        ctx.fillStyle = `rgba(255, 200, 120, ${storeGlow})`;
        const bays = Math.max(2, Math.floor(b.w / 22));
        const bayW = (b.w - 8) / bays;
        for (let s = 0; s < bays; s++) {
          ctx.fillRect(front.x + 4 + s * bayW + 2, groundY - 13, bayW - 6, 9);
        }
        // entrance recess (center, dark)
        ctx.fillStyle = '#050507';
        ctx.fillRect(front.x + b.w/2 - 7, groundY - 16, 14, 16);
        ctx.fillStyle = `rgba(224,58,48,${0.5 + 0.3 * Math.sin(tt*2 + b.x)})`;
        ctx.fillRect(front.x + b.w/2 - 7, groundY - 16, 14, 1); // red lintel light
        // sill ledge catching top-left light
        ctx.fillStyle = 'rgba(150,160,190,0.18)';
        ctx.fillRect(front.x - 2, groundY - 16, b.w + 4, 1);
        // ---- light spill from storefront onto the street floor below ----
        _lightSpill(front.x + b.w/2, groundY + 6, b.w * 0.7, '#ffb060', 0.10 + storeGlow * 0.06);
      }
    }
    // Billboards (cycling text frames)
    if (mc.BILLBOARDS) {
      for (const bb of mc.BILLBOARDS) {
        const ba = worldToScreen(bb.x, bb.y - bb.h);
        // dark frame
        ctx.fillStyle = '#000';
        ctx.fillRect(ba.x - 2, ba.y - 2, bb.w + 4, bb.h + 4);
        // screen
        ctx.fillStyle = 'rgba(10,10,16,0.96)';
        ctx.fillRect(ba.x, ba.y, bb.w, bb.h);
        // pulsing color glow border
        const glow = 0.65 + 0.35 * Math.sin(tt * 1.5 + bb.x);
        ctx.strokeStyle = bb.color;
        ctx.globalAlpha = glow;
        ctx.lineWidth = 2;
        ctx.strokeRect(ba.x + 0.5, ba.y + 0.5, bb.w - 1, bb.h - 1);
        ctx.globalAlpha = 1;
        // animated text frame
        const frameIdx = Math.floor(tt / 2.5) % bb.frames.length;
        const text = bb.frames[frameIdx];
        ctx.fillStyle = bb.color;
        ctx.font = 'bold 11px Courier New'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(text, ba.x + bb.w/2, ba.y + bb.h/2);
        // scan lines
        ctx.fillStyle = `rgba(0,0,0,0.18)`;
        for (let sy = 0; sy < bb.h; sy += 4) {
          ctx.fillRect(ba.x, ba.y + sy, bb.w, 1);
        }
        // support pole
        ctx.fillStyle = '#1a1a1a';
        ctx.fillRect(ba.x + bb.w/2 - 1, ba.y + bb.h, 2, 18);
      }
    }
    // Drones DISABLED for perf (heavy per-frame anim, low gameplay value)
    if (false && mc.DRONES) {
      for (let i = 0; i < mc.DRONES.length; i++) {
        const dr = mc.DRONES[i];
        const dx = (dr.x + tt * dr.speed) % 3040;
        const actualX = dx < 0 ? dx + 3040 : dx;
        const da = worldToScreen(actualX, dr.y - dr.alt + Math.sin(tt * 2 + i) * 4);
        // body
        ctx.fillStyle = '#1a1a1a';
        ctx.fillRect(da.x - 5, da.y - 1, 10, 3);
        // wings/propellers (rotating)
        ctx.fillStyle = '#3a3a3a';
        const w = 1 + Math.abs(Math.sin(tt * 30 + i)) * 3;
        ctx.fillRect(da.x - 7, da.y - 0.5, w, 1);
        ctx.fillRect(da.x + 7 - w, da.y - 0.5, w, 1);
        // red beacon
        ctx.fillStyle = `rgba(224, 58, 48, ${0.6 + 0.4 * Math.sin(tt * 5 + i)})`;
        ctx.fillRect(da.x - 0.5, da.y - 0.5, 1, 1);
        // headlight beam
        ctx.fillStyle = 'rgba(255, 240, 200, 0.12)';
        ctx.beginPath();
        ctx.moveTo(da.x + (dr.speed > 0 ? 4 : -4), da.y);
        ctx.lineTo(da.x + (dr.speed > 0 ? 18 : -18), da.y - 6);
        ctx.lineTo(da.x + (dr.speed > 0 ? 18 : -18), da.y + 6);
        ctx.closePath();
        ctx.fill();
      }
    }
    // Steam vents (animated rising smoke)
    if (mc.VENTS) {
      for (let i = 0; i < mc.VENTS.length; i++) {
        const v = mc.VENTS[i];
        const va = worldToScreen(v.x, v.y);
        // grate
        ctx.fillStyle = '#0a0a0a';
        ctx.fillRect(va.x - 6, va.y - 1, 12, 3);
        ctx.fillStyle = '#1a1a1a';
        ctx.fillRect(va.x - 5, va.y - 1, 10, 1);
        // steam billow (3 puffs)
        for (let p = 0; p < 3; p++) {
          const ph = (tt * 0.5 + p * 0.4 + i * 0.2) % 1;
          const sx = va.x + Math.sin(tt + p) * 4;
          const sy = va.y - ph * 30;
          const r = 4 + ph * 8;
          ctx.fillStyle = `rgba(180, 180, 200, ${(1 - ph) * 0.18})`;
          ctx.beginPath(); ctx.arc(sx, sy, r, 0, Math.PI*2); ctx.fill();
        }
      }
    }
    // Grid lines (subtle horizontal city-grid texture)
    if (mc.GRID_LINES) {
      for (const g of mc.GRID_LINES) {
        const ga = worldToScreen(g.x, g.y);
        ctx.fillStyle = 'rgba(80, 100, 140, 0.12)';
        ctx.fillRect(ga.x, ga.y, g.w, g.h);
      }
    }
  }

  // central runner — single magenta-tinged carpet down center
  const cr = worldToScreen(lobby.x + lobby.w/2 - 360, lobby.y + 280);
  const crW = 720, crH = 700;
  const cgrd = ctx.createLinearGradient(cr.x, cr.y, cr.x, cr.y + crH);
  cgrd.addColorStop(0, '#1c1018'); cgrd.addColorStop(0.5, '#2a1424'); cgrd.addColorStop(1, '#1c1018');
  ctx.fillStyle = cgrd; ctx.fillRect(cr.x, cr.y, crW, crH);
  ctx.strokeStyle = '#5a2848'; ctx.lineWidth = 1; ctx.globalAlpha = 0.5;
  ctx.strokeRect(cr.x + 4, cr.y + 4, crW - 8, crH - 8);
  ctx.globalAlpha = 1;

  // Spar rooms — futuristic arena tiles + center medallion
  for (const k in C.SPAR_ROOMS) {
    const r = C.SPAR_ROOMS[k];
    _drawFloor(r.floor, 'arena');
    // Spar obstacles — brutalist concrete cover blocks
    if (r.obstacles) {
      for (const o of r.obstacles) {
        const oa = worldToScreen(o.x, o.y);
        ctx.fillStyle = 'rgba(0,0,0,0.7)';
        ctx.fillRect(oa.x + 2, oa.y + 4, o.w, o.h);
        const og = ctx.createLinearGradient(0, oa.y, 0, oa.y + o.h);
        og.addColorStop(0, '#2a2a2a'); og.addColorStop(0.5, '#1a1a1a'); og.addColorStop(1, '#080808');
        ctx.fillStyle = og;
        ctx.fillRect(oa.x, oa.y, o.w, o.h);
        ctx.fillStyle = '#3a3a3a';
        ctx.fillRect(oa.x, oa.y, o.w, 1);
        ctx.fillStyle = '#e03a30';
        ctx.fillRect(oa.x + (o.w/2 | 0), oa.y + 1, 1, o.h - 2);
      }
    }
    // Queue marker pad — futuristic neon hex pad just outside the south wall
    if (r.queueMarker) {
      const qm = worldToScreen(r.queueMarker.x, r.queueMarker.y);
      const pulse = 0.65 + 0.35 * Math.sin(Date.now()/300);
      // floor glow pool
      const ppool = ctx.createRadialGradient(qm.x, qm.y, 0, qm.x, qm.y, 38);
      ppool.addColorStop(0, r.neon.color + (Math.floor(pulse*0xa0).toString(16).padStart(2,'0')));
      ppool.addColorStop(1, r.neon.color + '00');
      ctx.fillStyle = ppool;
      ctx.fillRect(qm.x - 40, qm.y - 40, 80, 80);
      // hex pad
      ctx.save();
      ctx.translate(qm.x, qm.y);
      ctx.strokeStyle = r.neon.color; ctx.lineWidth = 2;
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = i * Math.PI/3;
        const px = Math.cos(a) * 18, py = Math.sin(a) * 18;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.closePath(); ctx.stroke();
      // inner symbol
      ctx.fillStyle = r.neon.color;
      ctx.font = 'bold 14px Courier New'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('▲', 0, 0);
      ctx.restore();
    }
    // center arena medallion (concentric rings + faint room name)
    const cx = r.floor.x + r.floor.w/2, cy = r.floor.y + r.floor.h/2;
    const cs = worldToScreen(cx, cy);
    ctx.save();
    const pool = ctx.createRadialGradient(cs.x, cs.y, 0, cs.x, cs.y, 90);
    pool.addColorStop(0, r.neon.color + '20');
    pool.addColorStop(1, r.neon.color + '00');
    ctx.fillStyle = pool;
    ctx.fillRect(cs.x - 90, cs.y - 90, 180, 180);
    ctx.strokeStyle = r.neon.color + '50'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(cs.x, cs.y, 50, 0, Math.PI*2); ctx.stroke();
    ctx.strokeStyle = r.neon.color + '28';
    ctx.beginPath(); ctx.arc(cs.x, cs.y, 72, 0, Math.PI*2); ctx.stroke();
    ctx.fillStyle = r.neon.color + '22';
    ctx.font = 'bold 26px Courier New'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(r.name.toUpperCase(), cs.x, cs.y);
    ctx.restore();
    _drawNeon(r.neon);
    const lbl = worldToScreen(r.x + r.w/2, r.y + 26);
    ctx.fillStyle = '#80a0c0'; ctx.font = '9px Courier New'; ctx.textAlign = 'center';
    ctx.fillText(r.label, lbl.x, lbl.y);

    // ── Sparrers Up Next queue board (futuristic LED panel) ──
    _drawQueueBoard(r, k);
  }

  // ── SAFE ZONE bubble (around spawn) ──
  if (lobby.SAFE_ZONE) {
    const sz = lobby.SAFE_ZONE;
    const tt = Date.now() / 1000;
    const sa = worldToScreen(sz.x, sz.y);
    // soft green tint fill (gentle alert that this is safe)
    ctx.fillStyle = 'rgba(60, 180, 120, 0.06)';
    ctx.fillRect(sa.x, sa.y, sz.w, sz.h);
    // animated dashed border
    ctx.save();
    ctx.strokeStyle = `rgba(120, 220, 160, ${0.45 + 0.15 * Math.sin(tt * 2)})`;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([8, 6]);
    ctx.lineDashOffset = -tt * 12;
    ctx.strokeRect(sa.x + 1, sa.y + 1, sz.w - 2, sz.h - 2);
    ctx.restore();
    // small corner markers
    ctx.fillStyle = 'rgba(120, 220, 160, 0.8)';
    const cm = 6;
    for (const c of [[sa.x, sa.y],[sa.x + sz.w - cm, sa.y],[sa.x, sa.y + sz.h - cm],[sa.x + sz.w - cm, sa.y + sz.h - cm]]) {
      ctx.fillRect(c[0], c[1], cm, 1);
      ctx.fillRect(c[0], c[1], 1, cm);
    }
    // label top center
    const ta = worldToScreen(sz.x + sz.w/2, sz.y + 12);
    ctx.fillStyle = 'rgba(120, 220, 160, 0.9)';
    ctx.font = 'bold 9px Courier New'; ctx.textAlign = 'center';
    ctx.fillText('◇ SAFE ZONE ◇', ta.x, ta.y);
  }

  // ── CENTRAL MONUMENT — tall faux-3D extruded landmark tower (rises behind spawn) ──
  if (lobby.CENTERPIECE) {
    const cp = lobby.CENTERPIECE;
    const tt = Date.now() / 1000;
    // The monument is a single imposing tower. cp.y = base, rises upward (north/off-screen-top).
    const towerW = 64;
    const towerH = 200;          // very tall — the city's centerpiece
    const depth = 28;            // strong oblique lean for dramatic height
    const baseCx = cp.x + cp.w/2;
    const front = worldToScreen(baseCx - towerW/2, cp.y - towerH);
    const baseY = front.y + towerH;

    // 1. Long ground shadow
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.beginPath();
    ctx.moveTo(front.x - 4, baseY);
    ctx.lineTo(front.x + towerW - 4, baseY);
    ctx.lineTo(front.x + towerW + depth + 6, baseY + 8);
    ctx.lineTo(front.x + depth - 2, baseY + 8);
    ctx.closePath(); ctx.fill();

    // 2. Right depth face (darkest)
    ctx.fillStyle = '#0a0a0c';
    ctx.beginPath();
    ctx.moveTo(front.x + towerW, front.y);
    ctx.lineTo(front.x + towerW + depth, front.y - depth);
    ctx.lineTo(front.x + towerW + depth, baseY - depth);
    ctx.lineTo(front.x + towerW, baseY);
    ctx.closePath(); ctx.fill();
    // red neon accent running up the depth-face corner
    const dp = 0.6 + 0.4 * Math.sin(tt * 2);
    ctx.fillStyle = `rgba(224,58,48,${dp * 0.5})`;
    ctx.fillRect(front.x + towerW + depth - 1, front.y - depth, 1.5, towerH);

    // 3. Roof (top face) — angled parallelogram, lighter
    ctx.fillStyle = '#26262e';
    ctx.beginPath();
    ctx.moveTo(front.x, front.y);
    ctx.lineTo(front.x + depth, front.y - depth);
    ctx.lineTo(front.x + towerW + depth, front.y - depth);
    ctx.lineTo(front.x + towerW, front.y);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(224,58,48,0.4)'; ctx.lineWidth = 1; ctx.stroke();

    // 4. Front face — near-black with vertical falloff
    ctx.fillStyle = '#141418';
    ctx.fillRect(front.x, front.y, towerW, towerH);
    ctx.fillStyle = 'rgba(255,255,255,0.04)';
    ctx.fillRect(front.x, front.y, towerW, towerH * 0.2);
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.fillRect(front.x, front.y + towerH * 0.65, towerW, towerH * 0.35);
    // left edge highlight
    ctx.fillStyle = 'rgba(160,170,200,0.2)';
    ctx.fillRect(front.x, front.y, 1, towerH);

    // 5. Central red neon spine + horizontal rib lights (the brand glow)
    const spinePulse = 0.6 + 0.4 * Math.sin(tt * 2);
    ctx.fillStyle = `rgba(224,58,48,${spinePulse})`;
    ctx.shadowColor = '#e03a30'; ctx.shadowBlur = 10;
    ctx.fillRect(front.x + towerW/2 - 1.5, front.y + 8, 3, towerH - 16);
    ctx.shadowBlur = 0;
    // horizontal rib lights climbing the tower
    ctx.fillStyle = `rgba(224,58,48,${spinePulse * 0.5})`;
    for (let r = 0; r < 14; r++) {
      const ry = front.y + 14 + r * (towerH - 28) / 13;
      ctx.fillRect(front.x + 4, ry, towerW - 8, 1);
    }
    // small lit windows flanking the spine
    const wf = (Math.sin(tt * 1.5) + 1) / 2;
    ctx.fillStyle = `rgba(255,200,100,${0.25 + wf * 0.3})`;
    for (let r = 0; r < 13; r++) {
      const ry = front.y + 18 + r * (towerH - 32) / 12;
      ctx.fillRect(front.x + 10, ry, 8, 4);
      ctx.fillRect(front.x + towerW - 18, ry, 8, 4);
    }

    // 6. Crown — antenna mast with beacon + halo
    const crownX = front.x + towerW/2 + depth/2;
    const crownY = front.y - depth;
    ctx.strokeStyle = '#1a1a1a'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(crownX, crownY); ctx.lineTo(crownX, crownY - 22); ctx.stroke();
    const beacon = 0.4 + 0.6 * Math.abs(Math.sin(tt * 2.5));
    ctx.fillStyle = `rgba(224,58,48,${beacon})`;
    ctx.shadowColor = '#e03a30'; ctx.shadowBlur = 14;
    ctx.beginPath(); ctx.arc(crownX, crownY - 24, 3, 0, Math.PI*2); ctx.fill();
    ctx.shadowBlur = 0;
    // beacon halo ring
    ctx.strokeStyle = `rgba(224,58,48,${beacon * 0.4})`; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(crownX, crownY - 24, 8 + beacon * 4, 0, Math.PI*2); ctx.stroke();

    // 7. Base plinth (grounds the tower)
    ctx.fillStyle = '#0a0a0c';
    ctx.fillRect(front.x - 6, baseY - 4, towerW + depth + 10, 8);
    ctx.fillStyle = `rgba(224,58,48,${spinePulse * 0.6})`;
    ctx.fillRect(front.x - 6, baseY - 4, towerW + depth + 10, 1);

    // 8. Light spill onto the plaza floor + wet-floor reflection of the red spine
    _lightSpill(front.x + towerW/2, baseY + 10, 140, '#e03a30', 0.10 + spinePulse * 0.05);
    // vertical reflection streak descending into the "wet" floor below the spine
    const reflG = ctx.createLinearGradient(0, baseY, 0, baseY + 70);
    reflG.addColorStop(0, `rgba(224,58,48,${spinePulse * 0.32})`);
    reflG.addColorStop(1, 'rgba(224,58,48,0)');
    ctx.fillStyle = reflG;
    ctx.fillRect(front.x + towerW/2 - 2, baseY, 4, 70);
  }

  // ── WET-FLOOR REFLECTION pass — major neon emitters streak down into the floor ──
  // (cheap, lobby-only; sells the "polished wet concrete" cyberpunk-brutalist surface)
  if (!_inSparFight && lobby.NEON_SIGNS) {
    const tt = Date.now() / 1000;
    for (const n of lobby.NEON_SIGNS) {
      if (!_visible(n.x, n.y, 60)) continue;
      const a = worldToScreen(n.x, n.y);
      const pulse = 0.5 + 0.3 * Math.sin(tt * 2 + n.x * 0.01);
      const rg = ctx.createLinearGradient(0, a.y + 4, 0, a.y + 44);
      rg.addColorStop(0, `rgba(216,216,216,${pulse * 0.14})`);
      rg.addColorStop(1, 'rgba(216,216,216,0)');
      ctx.fillStyle = rg;
      ctx.fillRect(a.x - 16, a.y + 4, 32, 40);
    }
  }

  // Chess tables (interactive — both lounge + spawn)
  const _drawChessTable = (ct, seats, opts) => {
    const tt2 = Date.now() / 1000;
    const cta = worldToScreen(ct.x, ct.y);
    if (ct.hologram) {
      // Hovering hologram chess — small floating board, no table
      const cx = cta.x + ct.w/2, cy = cta.y + ct.h/2;
      const lift = 2 * Math.sin(tt2 * 1.6);
      // Floor projector base (small puck)
      ctx.fillStyle = '#1a1a1a';
      ctx.beginPath(); ctx.ellipse(cx, cy + ct.h/2 + 4, ct.w * 0.5, 2.5, 0, 0, Math.PI*2); ctx.fill();
      ctx.fillStyle = `rgba(80, 200, 255, ${0.45 + 0.2 * Math.sin(tt2 * 3)})`;
      ctx.fillRect(cx - ct.w * 0.4, cy + ct.h/2 + 3, ct.w * 0.8, 1);
      // Holographic projection cone (subtle)
      const grad = ctx.createLinearGradient(cx, cy + ct.h/2 + 3, cx, cy - ct.h/2 - 2);
      grad.addColorStop(0, 'rgba(80, 200, 255, 0.20)');
      grad.addColorStop(1, 'rgba(80, 200, 255, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(cx - ct.w * 0.4, cy + ct.h/2 + 3);
      ctx.lineTo(cx + ct.w * 0.4, cy + ct.h/2 + 3);
      ctx.lineTo(cx + ct.w * 0.5, cy - ct.h/2);
      ctx.lineTo(cx - ct.w * 0.5, cy - ct.h/2);
      ctx.closePath(); ctx.fill();
      // Floating chess board (8x8 mini)
      const boardSz = ct.w * 0.9;
      const cellSz = boardSz / 8;
      const bx = cx - boardSz/2, by = cy - boardSz/2 + lift;
      ctx.globalAlpha = 0.88;
      for (let r = 0; r < 8; r++) for (let col = 0; col < 8; col++) {
        const dark = (r + col) % 2 === 1;
        ctx.fillStyle = dark ? 'rgba(40, 100, 140, 0.85)' : 'rgba(140, 220, 255, 0.75)';
        ctx.fillRect(bx + col * cellSz, by + r * cellSz, cellSz, cellSz);
      }
      ctx.globalAlpha = 1;
      // Cyan border
      ctx.strokeStyle = `rgba(80, 200, 255, ${0.7 + 0.3 * Math.sin(tt2 * 4)})`;
      ctx.lineWidth = 1;
      ctx.strokeRect(bx, by, boardSz, boardSz);
      // Tiny label below puck
      ctx.fillStyle = '#80c8ff';
      ctx.font = 'bold 7px Courier New';
      ctx.textAlign = 'center';
      ctx.fillText('♛ CHESS', cx, cy + ct.h/2 + 14);
      // seats (small)
      if (seats) for (const s of seats) {
        const sa = worldToScreen(s.x, s.y);
        ctx.fillStyle = '#2a2a2a';
        ctx.beginPath(); ctx.arc(sa.x, sa.y, 4, 0, Math.PI*2); ctx.fill();
      }
      return;
    }
    // Old wood-table style fallback (unused now)
    ctx.fillStyle = `rgba(224, 58, 48, ${0.18 + 0.08 * Math.sin(tt2 * 2)})`;
    ctx.beginPath(); ctx.arc(cta.x + ct.w/2, cta.y + ct.h/2, ct.w * 0.85, 0, Math.PI*2); ctx.fill();
    ctx.fillStyle = '#1a1a1a';
    ctx.fillRect(cta.x, cta.y, ct.w, ct.h);
    if (seats) for (const s of seats) {
      const sa = worldToScreen(s.x, s.y);
      ctx.fillStyle = '#3a3a3a';
      ctx.beginPath(); ctx.arc(sa.x, sa.y, 6, 0, Math.PI*2); ctx.fill();
    }
  };
  if (lobby.CHESS_TABLE) _drawChessTable(lobby.CHESS_TABLE, lobby.CHESS_SEATS, {bigLabel:true, subLabel:'in Sky Lounge'});
  if (lobby.CHESS_TABLE_SPAWN) _drawChessTable(lobby.CHESS_TABLE_SPAWN, lobby.CHESS_SEATS_SPAWN, {bigLabel:true, subLabel:'play here too'});

  // ── Glowing ATMs ──
  if (lobby.ATMS) {
    const tt = Date.now() / 1000;
    for (const atm of lobby.ATMS) {
      const a = worldToScreen(atm.x, atm.y);
      // shadow
      ctx.fillStyle = 'rgba(0,0,0,0.7)'; ctx.fillRect(a.x - 13, a.y - 13, 30, 36);
      // body
      const g = ctx.createLinearGradient(a.x - 15, a.y, a.x + 15, a.y);
      g.addColorStop(0, '#1a1a1a'); g.addColorStop(0.5, '#3a3a3a'); g.addColorStop(1, '#1a1a1a');
      ctx.fillStyle = g; ctx.fillRect(a.x - 15, a.y - 16, 30, 34);
      // screen glow
      const pulse = 0.7 + 0.3 * Math.sin(tt * 2);
      ctx.fillStyle = `rgba(80, 220, 255, ${pulse * 0.5})`;
      ctx.fillRect(a.x - 14, a.y - 15, 28, 14);
      // screen text
      ctx.fillStyle = '#a0e0ff'; ctx.font = 'bold 5px Courier New'; ctx.textAlign = 'center';
      ctx.fillText('ATM', a.x, a.y - 10);
      ctx.fillText('⌬⌬⌬', a.x, a.y - 4);
      // keypad
      ctx.fillStyle = '#0a0a0a'; ctx.fillRect(a.x - 12, a.y, 24, 14);
      ctx.fillStyle = '#3a3a3a';
      for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
        ctx.fillRect(a.x - 11 + c * 8, a.y + 1 + r * 4, 6, 3);
      }
      // led indicator
      ctx.fillStyle = `rgba(120, 220, 60, ${pulse})`;
      ctx.beginPath(); ctx.arc(a.x + 10, a.y - 14, 2, 0, Math.PI*2); ctx.fill();
    }
  }

  // ── Holograms (around spawn) ──
  if (lobby.HOLOGRAMS) {
    const tt = Date.now() / 1000;
    for (let i = 0; i < lobby.HOLOGRAMS.length; i++) {
      const h = lobby.HOLOGRAMS[i];
      const a = worldToScreen(h.x, h.y);
      const float = Math.sin(tt * 1.5 + i) * 3;
      const rot = tt * 0.6 + i * 1.2;
      ctx.save();
      ctx.translate(a.x, a.y + float);
      // Holo base disc (pulsing)
      const basePulse = 0.5 + 0.4 * Math.sin(tt * 3 + i);
      ctx.fillStyle = `rgba(80, 200, 255, ${basePulse * 0.4})`;
      ctx.beginPath(); ctx.ellipse(0, 16, 14, 4, 0, 0, Math.PI*2); ctx.fill();
      ctx.strokeStyle = `rgba(120, 220, 255, ${basePulse})`;
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.ellipse(0, 16, 14, 4, 0, 0, Math.PI*2); ctx.stroke();
      // Holo figure
      ctx.strokeStyle = `rgba(160, 220, 255, ${0.6 + 0.3 * Math.sin(tt * 4)})`;
      ctx.lineWidth = 1.5;
      ctx.rotate(rot);
      if (h.kind === 'fighter') {
        // Boxy combat figure
        ctx.beginPath();
        ctx.moveTo(-6, -10); ctx.lineTo(6, -10); ctx.lineTo(6, 4); ctx.lineTo(-6, 4); ctx.closePath();
        ctx.stroke();
        ctx.beginPath(); ctx.arc(0, -16, 5, 0, Math.PI*2); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(-6, -2); ctx.lineTo(-12, 6); ctx.moveTo(6, -2); ctx.lineTo(12, 6); ctx.stroke();
      } else if (h.kind === 'vault') {
        // Vault box icon
        ctx.beginPath();
        ctx.rect(-8, -10, 16, 16);
        ctx.stroke();
        ctx.beginPath(); ctx.arc(0, -2, 4, 0, Math.PI*2); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, -6); ctx.lineTo(0, 2); ctx.moveTo(-4, -2); ctx.lineTo(4, -2); ctx.stroke();
      } else if (h.kind === 'logo') {
        // VZ logo
        ctx.font = 'bold 16px Courier New'; ctx.textAlign = 'center';
        ctx.fillStyle = `rgba(120, 220, 255, ${0.7 + 0.3 * Math.sin(tt * 4)})`;
        ctx.fillText('VZ', 0, 0);
      }
      // Scan lines
      ctx.strokeStyle = `rgba(120, 220, 255, 0.25)`;
      ctx.lineWidth = 0.5;
      for (let sy = -16; sy < 8; sy += 3) {
        ctx.beginPath(); ctx.moveTo(-12, sy); ctx.lineTo(12, sy); ctx.stroke();
      }
      ctx.restore();
    }
  }

  // ── Chess sign arrow (big, points east toward Sky Lounge) ──
  if (lobby.CHESS_ARROW) {
    const ca = lobby.CHESS_ARROW;
    const tt = Date.now() / 1000;
    const aa = worldToScreen(ca.x, ca.y);
    const pulse = 0.6 + 0.4 * Math.sin(tt * 2);
    // Background
    ctx.fillStyle = 'rgba(20, 20, 28, 0.92)';
    ctx.fillRect(aa.x - 80, aa.y - 14, 160, 28);
    ctx.strokeStyle = `rgba(224, 58, 48, ${pulse})`;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(aa.x - 79.5, aa.y - 13.5, 159, 27);
    ctx.fillStyle = '#e03a30'; ctx.font = 'bold 9px Courier New'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('♛ CHESS LOUNGE →', aa.x, aa.y);
  }

  // ── Glowing floor lamps (warm yellow halo on dark tiles) ──
  // LED guide strips on lobby floor — animated flow toward destination
  if (lobby.PATH_STRIPS) {
    const tt = Date.now() / 1000;
    for (const ps of lobby.PATH_STRIPS) {
      if (!_visibleRect(ps.x, ps.y, ps.w, ps.h, 30)) continue;
      const pa = worldToScreen(ps.x, ps.y);
      // Base strip (dim)
      ctx.fillStyle = ps.color + '40'; // ~25% alpha
      ctx.fillRect(pa.x, pa.y, ps.w, ps.h);
      // Animated flow segment that slides along the strip
      const isV = ps.h > ps.w;
      const len = isV ? ps.h : ps.w;
      const segLen = Math.min(30, len * 0.25);
      const t = (tt * 0.4) % 1;
      const off = t * len;
      ctx.fillStyle = ps.color;
      ctx.shadowColor = ps.color; ctx.shadowBlur = 4;
      if (isV) {
        const sy = Math.min(ps.h - segLen, off);
        ctx.fillRect(pa.x, pa.y + sy, ps.w, segLen);
      } else {
        const sx = Math.min(ps.w - segLen, off);
        ctx.fillRect(pa.x + sx, pa.y, segLen, ps.h);
      }
      ctx.shadowBlur = 0;
      // Label at endpoint
      if (ps.label) {
        ctx.fillStyle = ps.color;
        ctx.font = 'bold 7px Courier New';
        ctx.textAlign = 'center';
        if (isV) {
          ctx.fillText(ps.label, pa.x + ps.w/2, pa.y + (ps.label.includes('↑') ? -4 : ps.h + 10));
        } else {
          ctx.fillText(ps.label, pa.x + (ps.label.includes('◀') ? -4 : ps.w + 4), pa.y + ps.h/2 + 3);
          ctx.textAlign = ps.label.includes('◀') ? 'right' : 'left';
          ctx.fillText(ps.label, pa.x + (ps.label.includes('◀') ? -4 : ps.w + 4), pa.y + ps.h/2 + 3);
        }
        ctx.textAlign = 'center';
      }
    }
  }

  // MONORAIL TRAIN — loops above the skyline (elevated tracks)
  const _mega = lobby.MEGACITY;
  if (_mega && _mega.MONORAIL && !_inSparFight && _visibleRect(80, _mega.MONORAIL.trackY - 20, C.WORLD.W - 160, 50, 60)) {
    const trackY = _mega.MONORAIL.trackY;
    const trackA = worldToScreen(80, trackY);
    // Elevated track rail
    ctx.fillStyle = '#2a2a32';
    ctx.fillRect(trackA.x, trackA.y, C.WORLD.W - 160, 2);
    ctx.fillStyle = '#1a1a22';
    ctx.fillRect(trackA.x, trackA.y + 2, C.WORLD.W - 160, 1);
    // Support pylons every 200px
    ctx.fillStyle = '#1a1a22';
    for (let px = 200; px < C.WORLD.W - 100; px += 200) {
      const pa = worldToScreen(px, trackY);
      ctx.fillRect(pa.x - 1, pa.y + 3, 2, 110);
    }
    // Train sprite — loops across the track
    const trackLen = C.WORLD.W - 160;
    const trainW = 120, trainH = 16;
    const phase = ((Date.now() / 1000) * _mega.MONORAIL.speed) % (trackLen + trainW * 2);
    const trainX = 80 - trainW + phase; // starts off-screen left, exits off-screen right
    const ta = worldToScreen(trainX, trackY - trainH + 1);
    // Train body (3 cars)
    for (let car = 0; car < 3; car++) {
      const cx = ta.x + car * 42;
      // Shadow
      ctx.fillStyle = 'rgba(0,0,0,0.5)';
      ctx.fillRect(cx + 1, ta.y + 1, 38, trainH);
      // Body
      ctx.fillStyle = car === 0 ? '#e03a30' : '#1a1a22';
      ctx.fillRect(cx, ta.y, 38, trainH);
      // Window strip
      ctx.fillStyle = `rgba(255,220,140,${0.6 + 0.4 * Math.sin(Date.now()/300 + car)})`;
      ctx.fillRect(cx + 4, ta.y + 4, 30, 6);
      // Window dividers
      ctx.fillStyle = '#0a0a12';
      for (let wd = 0; wd < 4; wd++) ctx.fillRect(cx + 4 + wd * 7.5, ta.y + 4, 1, 6);
      // Top trim
      ctx.fillStyle = car === 0 ? '#a02820' : '#0a0e16';
      ctx.fillRect(cx, ta.y, 38, 2);
    }
    // Headlights (front car cone)
    ctx.fillStyle = 'rgba(255, 240, 180, 0.35)';
    ctx.beginPath();
    ctx.moveTo(ta.x + 38, ta.y + 4);
    ctx.lineTo(ta.x + 80, ta.y + 1);
    ctx.lineTo(ta.x + 80, ta.y + trainH - 1);
    ctx.lineTo(ta.x + 38, ta.y + trainH - 4);
    ctx.closePath(); ctx.fill();
  }

  // ── Glowing floor lamps (warm yellow halo on dark tiles) ──
  if (lobby.FLOOR_LAMPS) {
    const tt = Date.now() / 1000;
    for (let i = 0; i < lobby.FLOOR_LAMPS.length; i++) {
      const fl = lobby.FLOOR_LAMPS[i];
      if (!_visible(fl.x, fl.y, 50)) continue;
      const a = worldToScreen(fl.x, fl.y);
      const pulse = 0.78 + 0.18 * Math.sin(tt * 1.4 + i);
      // outer halo
      const grad = ctx.createRadialGradient(a.x, a.y, 0, a.x, a.y, 40);
      grad.addColorStop(0, `rgba(255, 200, 80, ${pulse * 0.55})`);
      grad.addColorStop(0.4, `rgba(255, 180, 60, ${pulse * 0.20})`);
      grad.addColorStop(1, 'rgba(255, 160, 40, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(a.x - 40, a.y - 40, 80, 80);
      // lamp tile (square inset in floor)
      ctx.fillStyle = '#000';
      ctx.fillRect(a.x - 7, a.y - 7, 14, 14);
      ctx.fillStyle = `rgba(255, 220, 130, ${pulse})`;
      ctx.fillRect(a.x - 5, a.y - 5, 10, 10);
      // tile edge highlight
      ctx.fillStyle = '#3a3026';
      ctx.fillRect(a.x - 7, a.y - 7, 14, 1);
      ctx.fillRect(a.x - 7, a.y + 6, 14, 1);
    }
  }

  // ── Cyberpunk planters (glowing teal at base) ──
  if (lobby.PLANTERS) {
    const tt = Date.now() / 1000;
    for (let i = 0; i < lobby.PLANTERS.length; i++) {
      const pl = lobby.PLANTERS[i];
      if (!_visible(pl.x, pl.y, 40)) continue;
      const a = worldToScreen(pl.x, pl.y);
      const pulse = 0.6 + 0.3 * Math.sin(tt * 1.8 + i);
      // glow halo
      const grad = ctx.createRadialGradient(a.x, a.y + 8, 0, a.x, a.y + 8, 24);
      grad.addColorStop(0, `rgba(60, 200, 240, ${pulse * 0.45})`);
      grad.addColorStop(1, 'rgba(60, 200, 240, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(a.x - 24, a.y - 16, 48, 48);
      // pot (white-ish)
      ctx.fillStyle = '#0a0a0a';
      ctx.fillRect(a.x - 8, a.y + 4, 16, 10);
      ctx.fillStyle = '#d8d8d8';
      ctx.fillRect(a.x - 7, a.y + 5, 14, 8);
      ctx.fillStyle = `rgba(120, 220, 255, ${pulse})`;
      ctx.fillRect(a.x - 6, a.y + 11, 12, 1);
      // plant fronds (animated sway)
      ctx.strokeStyle = '#3a6a4a';
      ctx.lineWidth = 1.5;
      const sway = Math.sin(tt + i) * 1.5;
      for (let f = 0; f < 5; f++) {
        const ang = -Math.PI/2 + (f - 2) * 0.4 + sway * 0.1;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y + 4);
        ctx.quadraticCurveTo(
          a.x + Math.cos(ang) * 6, a.y + 4 + Math.sin(ang) * 6,
          a.x + Math.cos(ang) * 12 + sway, a.y + 4 + Math.sin(ang) * 12
        );
        ctx.stroke();
      }
    }
  }

  // ── Shop display table (price tags inspired by screenshots) ──
  if (lobby.SHOP_DISPLAY) {
    const sd = lobby.SHOP_DISPLAY;
    if (_visibleRect(sd.x, sd.y, sd.w, sd.h, 30)) {
      const tt = Date.now() / 1000;
      const a = worldToScreen(sd.x, sd.y);
      // table surface
      ctx.fillStyle = 'rgba(0,0,0,0.7)'; ctx.fillRect(a.x + 3, a.y + 4, sd.w, sd.h);
      const tg = ctx.createLinearGradient(0, a.y, 0, a.y + sd.h);
      tg.addColorStop(0, '#2a2030'); tg.addColorStop(1, '#0e0814');
      ctx.fillStyle = tg; ctx.fillRect(a.x, a.y, sd.w, sd.h);
      ctx.fillStyle = '#5a4a6a'; ctx.fillRect(a.x, a.y, sd.w, 2);
      // glowing border
      ctx.strokeStyle = `rgba(224, 58, 48, ${0.6 + 0.2 * Math.sin(tt * 2)})`;
      ctx.lineWidth = 1;
      ctx.strokeRect(a.x + 0.5, a.y + 0.5, sd.w - 1, sd.h - 1);
      // items + price tags
      for (const it of sd.items) {
        const ia = worldToScreen(it.x, it.y);
        // item silhouette (small weapon icon)
        ctx.fillStyle = '#3a3a44';
        ctx.fillRect(ia.x - 10, ia.y - 6, 20, 12);
        ctx.fillStyle = (C.WEAPONS[it.wpn] && C.WEAPONS[it.wpn].color) || '#c0c0c0';
        ctx.fillRect(ia.x - 7, ia.y - 1, 14, 2);
        ctx.fillStyle = '#181a20';
        ctx.fillRect(ia.x - 8, ia.y - 4, 4, 6);
        // price tag below
        ctx.fillStyle = '#e0e0e0';
        ctx.font = 'bold 7px Courier New'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
        ctx.fillText('⌬' + it.price, ia.x, ia.y + 8);
      }
      // small "SHOP" label
      ctx.fillStyle = '#e03a30'; ctx.font = 'bold 8px Courier New'; ctx.textAlign = 'center';
      ctx.fillText('▸ SHOP DISPLAY', a.x + sd.w/2, a.y - 8);
    }
  }

  // Tables with depth
  for (const t of lobby.TABLES) {
    const a = worldToScreen(t.x, t.y);
    ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fillRect(a.x + 2, a.y + 4, t.w, t.h);
    const tg = ctx.createLinearGradient(0, a.y, 0, a.y + t.h);
    tg.addColorStop(0, '#2a2a2a'); tg.addColorStop(1, '#0a0a0a');
    ctx.fillStyle = tg; ctx.fillRect(a.x, a.y, t.w, t.h);
    ctx.fillStyle = '#3a3a3a'; ctx.fillRect(a.x, a.y, t.w, 2);
  }

  _drawWindows(lobby.WINDOWS);
  for (const n of lobby.NEON_SIGNS) _drawNeon(n);
  for (const s of lobby.NO_SMOKING_SIGNS) _drawNoSmokingSign(s);

  // Escalators — chrome rails + animated steps, directional. Network across the map.
  function _drawEscalator(es) {
    const esa = worldToScreen(es.x, es.y);
    const vertical = es.h >= es.w;
    const stepFlow = (Date.now() / 50) % 20;
    // Housing
    ctx.fillStyle = '#1a1e28'; ctx.fillRect(esa.x - 4, esa.y - 4, es.w + 8, es.h + 8);
    if (vertical) {
      // side rails
      ctx.fillStyle = '#5a6478'; ctx.fillRect(esa.x, esa.y, 6, es.h);
      ctx.fillStyle = '#5a6478'; ctx.fillRect(esa.x + es.w - 6, esa.y, 6, es.h);
      // moving steps
      for (let yy = -20; yy < es.h; yy += 20) {
        const fy = ((yy + (es.dir === 'down' ? -stepFlow : stepFlow)) % (es.h + 20) + (es.h + 20)) % (es.h + 20);
        ctx.fillStyle = '#2a3245';
        ctx.fillRect(esa.x + 8, esa.y + fy, es.w - 16, 14);
        ctx.fillStyle = '#5a6478'; ctx.fillRect(esa.x + 8, esa.y + fy, es.w - 16, 1);
        ctx.fillStyle = '#10141c'; ctx.fillRect(esa.x + 8, esa.y + fy + 13, es.w - 16, 1);
      }
    } else {
      // horizontal escalator (travelator)
      ctx.fillStyle = '#5a6478'; ctx.fillRect(esa.x, esa.y, es.w, 6);
      ctx.fillStyle = '#5a6478'; ctx.fillRect(esa.x, esa.y + es.h - 6, es.w, 6);
      for (let xx = -20; xx < es.w; xx += 20) {
        const fx = ((xx + (es.dir === 'left' ? -stepFlow : stepFlow)) % (es.w + 20) + (es.w + 20)) % (es.w + 20);
        ctx.fillStyle = '#2a3245';
        ctx.fillRect(esa.x + fx, esa.y + 8, 14, es.h - 16);
        ctx.fillStyle = '#5a6478'; ctx.fillRect(esa.x + fx, esa.y + 8, 1, es.h - 16);
      }
    }
    // Direction arrow chevrons (animated)
    const chevT = Math.floor((Date.now() / 300) % 3);
    ctx.fillStyle = '#e03a30';
    ctx.font = 'bold 8px Courier New'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.shadowColor = '#e03a30'; ctx.shadowBlur = 5;
    const lx = vertical ? esa.x + es.w/2 : (es.dir === 'left' ? esa.x - 4 : esa.x + es.w + 4);
    const ly = vertical ? (es.dir === 'up' ? esa.y - 8 : esa.y + es.h + 8) : esa.y + es.h/2;
    if (es.label) ctx.fillText(es.label, lx, ly);
    ctx.shadowBlur = 0;
  }
  if (lobby.ESCALATORS) for (const es of lobby.ESCALATORS) _drawEscalator(es);
  else if (lobby.ESCALATOR) _drawEscalator({...lobby.ESCALATOR, dir:'right', label:'→ LOUNGE'});

  // NPCs
  function _drawNpc(pos, label, color) {
    const a = worldToScreen(pos.x, pos.y);
    ctx.save();
    const pulse = 0.7 + 0.3 * Math.sin(Date.now()/400);
    const pool = ctx.createRadialGradient(a.x, a.y + 6, 0, a.x, a.y + 6, 36);
    pool.addColorStop(0, color + '60');
    pool.addColorStop(1, color + '00');
    ctx.fillStyle = pool; ctx.fillRect(a.x - 40, a.y - 20, 80, 60);
    ctx.strokeStyle = color + (Math.floor(pulse * 96).toString(16).padStart(2,'0'));
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(a.x, a.y, 22 * pulse, 0, Math.PI*2); ctx.stroke();
    ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.beginPath(); ctx.ellipse(a.x + 1, a.y + 4, 10, 3, 0, 0, Math.PI*2); ctx.fill();
    ctx.fillStyle = color; ctx.beginPath(); ctx.arc(a.x, a.y, 9, 0, Math.PI*2); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.beginPath(); ctx.arc(a.x - 2, a.y - 2, 3, 0, Math.PI*2); ctx.fill();
    ctx.font = 'bold 7px Courier New'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const tw = ctx.measureText(label).width + 8;
    ctx.fillStyle = 'rgba(10,12,18,0.92)';
    ctx.fillRect(a.x - tw/2, a.y + 14, tw, 11);
    ctx.strokeStyle = color; ctx.lineWidth = 1;
    ctx.strokeRect(a.x - tw/2 + 0.5, a.y + 14.5, tw - 1, 10);
    ctx.fillStyle = color;
    ctx.fillText(label, a.x, a.y + 20);
    ctx.restore();
  }
  _drawNpc(lobby.GUIDE_NPC,   'GUIDE',     '#d8d8d8');
  _drawNpc(lobby.SHOP_NPC,    'SHOP',      '#e03a30');
  _drawNpc(lobby.SQUAD_NPC,   'SQUAD',     '#d8d8d8');
  _drawNpc(lobby.JOB_NPC,     'BARTENDER', '#d8d8d8');
  _drawNpc(lobby.PROFILE_NPC, 'PROFILE',   '#d8d8d8');
  // Ambient decorative NPCs — idle civilians (simple, no label, gentle sway)
  if (lobby.AMBIENT_NPCS) {
    const tt = Date.now() / 1000;
    for (let i = 0; i < lobby.AMBIENT_NPCS.length; i++) {
      const an = lobby.AMBIENT_NPCS[i];
      if (!_visible(an.x, an.y, 30)) continue;
      const sway = Math.sin(tt * 0.8 + i * 1.3) * 1.2; // gentle idle sway
      const a = worldToScreen(an.x, an.y + sway);
      // shadow
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.beginPath(); ctx.ellipse(a.x, a.y + 9, 7, 2.5, 0, 0, Math.PI*2); ctx.fill();
      // body
      ctx.fillStyle = an.color;
      ctx.beginPath(); ctx.arc(a.x, a.y, 6, 0, Math.PI*2); ctx.fill();
      // head
      ctx.fillStyle = _shade(an.color, 0.2);
      ctx.beginPath(); ctx.arc(a.x, a.y - 4, 3, 0, Math.PI*2); ctx.fill();
      // subtle highlight (top-left light)
      ctx.fillStyle = 'rgba(255,255,255,0.25)';
      ctx.beginPath(); ctx.arc(a.x - 2, a.y - 2, 1.5, 0, Math.PI*2); ctx.fill();
    }
  }

  // Tour NPC — friendly greeter for new players
  if (lobby.TOUR_NPC) {
    const t = lobby.TOUR_NPC;
    _drawNpc({x:t.x, y:t.y}, t.name.toUpperCase(), '#80c8ff');
    // animated wave bubble above his head
    const tt = Date.now() / 1000;
    const a = worldToScreen(t.x, t.y - 28);
    const pulse = 0.7 + 0.3 * Math.sin(tt * 2.5);
    ctx.fillStyle = `rgba(128, 200, 255, ${pulse * 0.9})`;
    ctx.font = 'bold 8px Courier New';
    ctx.textAlign = 'center';
    ctx.fillText('NEW HERE?', a.x, a.y);
  }

  // ── BRUTALIST CENTRAL MONOLITH (decentered, minimal) ──
  if (lobby.MONOLITH) {
    const m = lobby.MONOLITH;
    const ma = worldToScreen(m.x, m.y);
    const tt = Date.now() / 1000;
    // shadow
    ctx.fillStyle = 'rgba(0,0,0,0.7)';
    ctx.fillRect(ma.x + 4, ma.y + 8, m.w, m.h);
    // monolith body — vertical brushed concrete slab
    const mg = ctx.createLinearGradient(ma.x, 0, ma.x + m.w, 0);
    mg.addColorStop(0, '#1a1a1a'); mg.addColorStop(0.5, '#2c2c2c'); mg.addColorStop(1, '#0a0a0a');
    ctx.fillStyle = mg;
    ctx.fillRect(ma.x, ma.y, m.w, m.h);
    // brushed vertical lines
    ctx.fillStyle = 'rgba(80,80,80,0.3)';
    for (let i = 4; i < m.w; i += 6) ctx.fillRect(ma.x + i, ma.y, 1, m.h);
    // red etched mark mid-slab
    ctx.fillStyle = '#e03a30';
    ctx.shadowColor = '#e03a30'; ctx.shadowBlur = 6;
    ctx.fillRect(ma.x + m.w/2 - 1, ma.y + 30, 2, m.h - 60);
    ctx.shadowBlur = 0;
    // top notch
    ctx.fillStyle = '#000';
    ctx.fillRect(ma.x + m.w/2 - 8, ma.y - 2, 16, 4);
    // base plinth
    ctx.fillStyle = '#0a0a0a'; ctx.fillRect(ma.x - 6, ma.y + m.h - 4, m.w + 12, 8);
    // ambient red floor wash beneath
    const wash = ctx.createRadialGradient(ma.x + m.w/2, ma.y + m.h + 8, 0, ma.x + m.w/2, ma.y + m.h + 8, 90);
    wash.addColorStop(0, 'rgba(224,58,48,0.18)');
    wash.addColorStop(1, 'rgba(224,58,48,0)');
    ctx.fillStyle = wash;
    ctx.fillRect(ma.x - 80, ma.y + m.h - 30, m.w + 160, 100);

    // Plaza benches
    for (const bn of (lobby.PLAZA_BENCHES || [])) {
      const bna = worldToScreen(bn.x, bn.y);
      ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(bna.x + 2, bna.y + 4, bn.w, bn.h);
      ctx.fillStyle = '#1a1a1a'; ctx.fillRect(bna.x, bna.y, bn.w, bn.h);
      ctx.fillStyle = '#3a3a3a'; ctx.fillRect(bna.x, bna.y, bn.w, 1);
    }
  }

  // Brutalist pillars at the starting plaza (decor only)
  for (const p of (lobby.PILLARS || [])) {
    const pa = worldToScreen(p.x, p.y);
    // shadow
    ctx.fillStyle = 'rgba(0,0,0,0.7)';
    ctx.fillRect(pa.x + 3, pa.y + 5, p.w, p.h);
    // concrete column body
    const pg = ctx.createLinearGradient(pa.x, 0, pa.x + p.w, 0);
    pg.addColorStop(0, '#0a0a0a'); pg.addColorStop(0.5, '#2a2a2a'); pg.addColorStop(1, '#0a0a0a');
    ctx.fillStyle = pg; ctx.fillRect(pa.x, pa.y, p.w, p.h);
    // top cap (steel)
    ctx.fillStyle = '#3a3a3a';
    ctx.fillRect(pa.x - 2, pa.y - 2, p.w + 4, 4);
    // brushed vertical lines
    ctx.fillStyle = 'rgba(70,70,70,0.4)';
    ctx.fillRect(pa.x + p.w/2 - 0.5, pa.y, 1, p.h);
    // red rust streak
    ctx.fillStyle = 'rgba(224,58,48,0.5)';
    ctx.fillRect(pa.x + 4, pa.y + p.h * 0.3, 1, p.h * 0.5);
  }

  // Trade tables (physical surfaces)
  if (lobby.TRADE_TABLES) for (const t of lobby.TRADE_TABLES) {
    const ta = worldToScreen(t.x, t.y);
    ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillRect(ta.x + 2, ta.y + 4, t.w, t.h);
    const tg = ctx.createLinearGradient(0, ta.y, 0, ta.y + t.h);
    tg.addColorStop(0, '#3a1828'); tg.addColorStop(0.5, '#2a1018'); tg.addColorStop(1, '#1a0810');
    ctx.fillStyle = tg; ctx.fillRect(ta.x, ta.y, t.w, t.h);
    ctx.fillStyle = '#ff90c0'; ctx.fillRect(ta.x, ta.y, t.w, 2);
    // glow lines
    ctx.strokeStyle = '#ff90c044'; ctx.lineWidth = 1;
    ctx.strokeRect(ta.x + 6, ta.y + 6, t.w - 12, t.h - 12);
  }

  // Event Hall removed in v6.6 — see Showdown spar instead

  // Trade room — brutalist red-tinted (SAFE)
  if (C.TRADE_ROOM) {
    const tr = C.TRADE_ROOM;
    _drawFloor(tr.floor, 'trade');
    // Safe overlay
    if (tr.SAFE) {
      const tt = Date.now() / 1000;
      const sa = worldToScreen(tr.x, tr.y);
      ctx.fillStyle = 'rgba(60, 180, 120, 0.05)';
      ctx.fillRect(sa.x, sa.y, tr.w, tr.h);
      ctx.save();
      ctx.strokeStyle = `rgba(120, 220, 160, ${0.35 + 0.12 * Math.sin(tt * 2)})`;
      ctx.lineWidth = 1.2;
      ctx.setLineDash([6, 5]); ctx.lineDashOffset = -tt * 10;
      ctx.strokeRect(sa.x + 1, sa.y + 1, tr.w - 2, tr.h - 2);
      ctx.restore();
      const la = worldToScreen(tr.x + tr.w/2, tr.y + 24);
      ctx.fillStyle = 'rgba(120, 220, 160, 0.85)'; ctx.font = 'bold 8px Courier New'; ctx.textAlign = 'center';
      ctx.fillText('◇ SAFE ◇', la.x, la.y);
    }
    _drawNeon(tr.neon);
    // ── Slot machines (decorative) ──
    if (tr.SLOTS) {
      const tt2 = Date.now() / 1000;
      const symbols = ['7','★','◆','♠','♣','⌬','♛','◐'];
      for (let i = 0; i < tr.SLOTS.length; i++) {
        const sm = tr.SLOTS[i];
        const a = worldToScreen(sm.x, sm.y);
        // shadow
        ctx.fillStyle = 'rgba(0,0,0,0.7)'; ctx.fillRect(a.x - 14, a.y - 18, 28, 44);
        // body
        const sg = ctx.createLinearGradient(a.x - 14, 0, a.x + 14, 0);
        sg.addColorStop(0, '#2a1018'); sg.addColorStop(0.5, '#4a1828'); sg.addColorStop(1, '#2a1018');
        ctx.fillStyle = sg; ctx.fillRect(a.x - 14, a.y - 20, 28, 44);
        // top crown (glowing)
        const pulse = 0.65 + 0.35 * Math.sin(tt2 * 2 + i);
        ctx.fillStyle = `rgba(255, 200, 60, ${pulse})`;
        ctx.shadowColor = '#ffc040'; ctx.shadowBlur = 6;
        ctx.fillRect(a.x - 12, a.y - 19, 24, 3);
        ctx.shadowBlur = 0;
        // reel windows (3 of them, spinning)
        for (let r = 0; r < 3; r++) {
          ctx.fillStyle = '#0a0a0a';
          ctx.fillRect(a.x - 11 + r * 8, a.y - 12, 7, 12);
          // symbol (animated index per reel)
          const sym = symbols[Math.floor(tt2 * (1 + r * 0.3) + i + r * 2) % symbols.length];
          ctx.fillStyle = ['#ff6080','#ffd040','#80c0ff'][r];
          ctx.font = 'bold 8px Courier New'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText(sym, a.x - 7.5 + r * 8, a.y - 6);
        }
        // pull lever
        ctx.fillStyle = '#6a6a6a';
        ctx.fillRect(a.x + 13, a.y - 8, 3, 12);
        ctx.fillStyle = '#e03a30';
        ctx.beginPath(); ctx.arc(a.x + 14.5, a.y - 9, 2, 0, Math.PI*2); ctx.fill();
        // coin slot
        ctx.fillStyle = '#1a1a1a'; ctx.fillRect(a.x - 6, a.y + 4, 12, 2);
        // base
        ctx.fillStyle = '#1a0a14'; ctx.fillRect(a.x - 14, a.y + 16, 28, 8);
      }
    }
    // Tables
    for (const t of tr.TABLES) {
      const ta = worldToScreen(t.x, t.y);
      ctx.fillStyle = 'rgba(0,0,0,0.65)'; ctx.fillRect(ta.x + 3, ta.y + 5, t.w, t.h);
      const tg = ctx.createLinearGradient(0, ta.y, 0, ta.y + t.h);
      tg.addColorStop(0, '#2a0a0c'); tg.addColorStop(0.5, '#1a0608'); tg.addColorStop(1, '#0a0204');
      ctx.fillStyle = tg; ctx.fillRect(ta.x, ta.y, t.w, t.h);
      ctx.fillStyle = '#e03a30'; ctx.fillRect(ta.x, ta.y, t.w, 2);
      ctx.strokeStyle = 'rgba(224,58,48,0.4)'; ctx.lineWidth = 1;
      ctx.strokeRect(ta.x + 4, ta.y + 4, t.w - 8, t.h - 8);
    }
    // NPCs at each table
    for (const n of tr.TRADE_NPCS) _drawNpc(n, 'TRADE', '#e03a30');
    // Label above entry on lobby side
    const eL = worldToScreen(tr.x + tr.w/2, tr.y + tr.h + 18);
    ctx.fillStyle = '#e03a30'; ctx.font = 'bold 9px Courier New'; ctx.textAlign = 'center';
    ctx.shadowColor = '#e03a30'; ctx.shadowBlur = 6;
    ctx.fillText('▲ TRADE ROOM ▲', eL.x, eL.y);
    ctx.shadowBlur = 0;
  }

  // ── Water race pool ──
  if (C.WATER_RACE) {
    const wr = C.WATER_RACE;
    const tt = Date.now() / 1000;
    // Pool floor (deep blue/black water)
    const wa = worldToScreen(wr.x, wr.y);
    ctx.fillStyle = '#040608';
    ctx.fillRect(wa.x, wa.y, wr.w, wr.h);
    // Water surface ripples (animated)
    ctx.fillStyle = 'rgba(40,120,200,0.18)';
    for (let i = 0; i < 18; i++) {
      const rx = wa.x + ((i * 47 + tt * 60) % wr.w);
      const ry = wa.y + ((i * 31 + tt * 40) % wr.h);
      ctx.fillRect(rx, ry, 24, 2);
    }
    // Deeper blue tint overlay
    ctx.fillStyle = 'rgba(0,40,90,0.4)';
    ctx.fillRect(wa.x, wa.y, wr.w, wr.h);
    // Lane dividers (vertical for vertical race, horizontal for horizontal)
    ctx.strokeStyle = 'rgba(180,210,240,0.18)'; ctx.lineWidth = 1;
    const vertical = wr.orientation === 'vertical';
    if (vertical) {
      const laneW = wr.w / 4;
      for (let i = 1; i < 4; i++) {
        ctx.beginPath();
        ctx.moveTo(wa.x + i * laneW, wa.y + 30);
        ctx.lineTo(wa.x + i * laneW, wa.y + wr.h - 30);
        ctx.stroke();
      }
    } else {
      const laneH = wr.h / 4;
      for (let i = 1; i < 4; i++) {
        ctx.beginPath();
        ctx.moveTo(wa.x + 30, wa.y + i * laneH);
        ctx.lineTo(wa.x + wr.w - 30, wa.y + i * laneH);
        ctx.stroke();
      }
    }
    // Start + finish lines
    if (vertical) {
      const startA = worldToScreen(wr.x + 10, wr.startY);
      ctx.fillStyle = '#e0e0e0';
      ctx.fillRect(startA.x, startA.y - 2, wr.w - 20, 4);
      ctx.fillStyle = '#e03a30';
      ctx.fillRect(startA.x + 8, startA.y - 2, 8, 4);
      ctx.fillRect(startA.x + 24, startA.y - 2, 8, 4);
      const finA = worldToScreen(wr.x + 10, wr.finishY);
      for (let cx = 0; cx < wr.w - 20; cx += 8) {
        ctx.fillStyle = (cx / 8 % 2 === 0) ? '#fff' : '#000';
        ctx.fillRect(finA.x + cx, finA.y - 3, 8, 6);
      }
    } else {
      const startA = worldToScreen(wr.startX, wr.y + 10);
      ctx.fillStyle = '#e0e0e0';
      ctx.fillRect(startA.x - 2, startA.y, 4, wr.h - 20);
      ctx.fillStyle = '#e03a30';
      ctx.fillRect(startA.x - 2, startA.y + 8, 4, 8);
      ctx.fillRect(startA.x - 2, startA.y + 24, 4, 8);
      const finA = worldToScreen(wr.finishX, wr.y + 10);
      for (let cy = 0; cy < wr.h - 20; cy += 8) {
        ctx.fillStyle = (cy / 8 % 2 === 0) ? '#fff' : '#000';
        ctx.fillRect(finA.x - 3, finA.y + cy, 6, 8);
      }
    }
    // Checkpoint gates (segment markers)
    if (wr.checkpoints) {
      for (const cp of wr.checkpoints) {
        if (vertical && cp.y !== undefined) {
          const ca = worldToScreen(wr.x + 8, cp.y);
          ctx.fillStyle = 'rgba(80, 180, 240, 0.5)';
          ctx.fillRect(ca.x, ca.y - 1, wr.w - 16, 2);
          ctx.fillStyle = '#80c0ff';
          ctx.font = 'bold 7px Courier New';
          ctx.textAlign = 'left';
          ctx.fillText(cp.label, ca.x, ca.y - 4);
        } else if (!vertical && cp.x !== undefined) {
          const ca = worldToScreen(cp.x, wr.y + 8);
          ctx.fillStyle = 'rgba(80, 180, 240, 0.5)';
          ctx.fillRect(ca.x - 1, ca.y, 2, wr.h - 16);
          ctx.fillStyle = '#80c0ff';
          ctx.font = 'bold 7px Courier New';
          ctx.textAlign = 'center';
          ctx.fillText(cp.label, ca.x, ca.y - 4);
        }
      }
    }
    // Obstacles (concrete pillars in the water)
    if (wr.obstacles) for (const o of wr.obstacles) {
      const oa = worldToScreen(o.x, o.y);
      ctx.fillStyle = 'rgba(0,0,0,0.7)';
      ctx.fillRect(oa.x + 2, oa.y + 4, o.w, o.h);
      const og = ctx.createLinearGradient(0, oa.y, 0, oa.y + o.h);
      og.addColorStop(0, '#3a3a3a'); og.addColorStop(1, '#0a0a0a');
      ctx.fillStyle = og;
      ctx.fillRect(oa.x, oa.y, o.w, o.h);
      ctx.fillStyle = '#5a5a5a';
      ctx.fillRect(oa.x, oa.y, o.w, 1);
    }
    // Pool border
    ctx.strokeStyle = '#3a4458'; ctx.lineWidth = 2;
    ctx.strokeRect(wa.x + 1, wa.y + 1, wr.w - 2, wr.h - 2);
    // Sign
    const sa = worldToScreen(wr.x + wr.w/2, wr.y - 14);
    ctx.fillStyle = '#80c0ff'; ctx.font = 'bold 12px Courier New'; ctx.textAlign = 'center';
    ctx.shadowColor = '#80c0ff'; ctx.shadowBlur = 6;
    ctx.fillText('〰 WATER RACE 〰', sa.x, sa.y);
    ctx.shadowBlur = 0;
    // Queue marker pad
    const qm = wr.queueMarker;
    const qma = worldToScreen(qm.x, qm.y);
    const pulse = 0.65 + 0.35 * Math.sin(tt * 3);
    ctx.fillStyle = `rgba(80,180,240,${pulse * 0.6})`;
    ctx.beginPath(); ctx.arc(qma.x, qma.y, 22, 0, Math.PI*2); ctx.fill();
    ctx.strokeStyle = '#80c0ff'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(qma.x, qma.y, 18, 0, Math.PI*2); ctx.stroke();
    ctx.fillStyle = '#80c0ff'; ctx.font = 'bold 12px Courier New'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('〰', qma.x, qma.y);
    ctx.fillStyle = '#a0c0e0'; ctx.font = 'bold 8px Courier New'; ctx.textBaseline = 'top';
    ctx.fillText('RACE QUEUE', qma.x, qma.y + 24);
  }

  // Upper lounge (SAFE)
  _drawFloor({x:C.UPPER_LOUNGE.x, y:C.UPPER_LOUNGE.y, w:C.UPPER_LOUNGE.w, h:C.UPPER_LOUNGE.h}, 'upper');
  if (C.UPPER_LOUNGE.SAFE) {
    const tt = Date.now() / 1000;
    const sa = worldToScreen(C.UPPER_LOUNGE.x, C.UPPER_LOUNGE.y);
    ctx.fillStyle = 'rgba(60, 180, 120, 0.05)';
    ctx.fillRect(sa.x, sa.y, C.UPPER_LOUNGE.w, C.UPPER_LOUNGE.h);
    ctx.save();
    ctx.strokeStyle = `rgba(120, 220, 160, ${0.35 + 0.12 * Math.sin(tt * 2)})`;
    ctx.lineWidth = 1.2;
    ctx.setLineDash([6, 5]); ctx.lineDashOffset = -tt * 10;
    ctx.strokeRect(sa.x + 1, sa.y + 1, C.UPPER_LOUNGE.w - 2, C.UPPER_LOUNGE.h - 2);
    ctx.restore();
  }
  const ub = C.UPPER_LOUNGE.BAR; const uba = worldToScreen(ub.x, ub.y);
  ctx.fillStyle = '#1a1018'; ctx.fillRect(uba.x, uba.y - 24, ub.w, 20);
  ctx.fillStyle = '#3a2418'; ctx.fillRect(uba.x + 2, uba.y - 22, ub.w - 4, 16);
  const ubgrd = ctx.createLinearGradient(0, uba.y, 0, uba.y + ub.h);
  ubgrd.addColorStop(0, '#8a6840'); ubgrd.addColorStop(0.5, '#5a3a20'); ubgrd.addColorStop(1, '#2a1a08');
  ctx.fillStyle = ubgrd; ctx.fillRect(uba.x, uba.y, ub.w, ub.h);
  ctx.fillStyle = '#e0b060'; ctx.fillRect(uba.x, uba.y, ub.w, 2);
  for (const t of C.UPPER_LOUNGE.TABLES) {
    const a = worldToScreen(t.x, t.y);
    ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fillRect(a.x + 2, a.y + 4, t.w, t.h);
    const tg = ctx.createLinearGradient(0, a.y, 0, a.y + t.h);
    tg.addColorStop(0, '#6a4830'); tg.addColorStop(1, '#3a2010');
    ctx.fillStyle = tg; ctx.fillRect(a.x, a.y, t.w, t.h);
    ctx.fillStyle = '#a06a40'; ctx.fillRect(a.x, a.y, t.w, 2);
  }
  // Weapon display racks — futuristic illuminated cases
  for (const w of (C.UPPER_LOUNGE.WEAPON_RACKS || [])) {
    const a = worldToScreen(w.x, w.y);
    // backlit case
    ctx.fillStyle = '#0a0e16'; ctx.fillRect(a.x - 2, a.y - 18, w.w + 4, 32);
    const cg = ctx.createLinearGradient(0, a.y - 16, 0, a.y + 14);
    cg.addColorStop(0, '#1a2840'); cg.addColorStop(1, '#0a1018');
    ctx.fillStyle = cg; ctx.fillRect(a.x, a.y - 16, w.w, 28);
    // gun silhouette
    const wpn = C.WEAPONS[w.wpn];
    if (wpn) {
      ctx.fillStyle = wpn.color;
      ctx.shadowColor = wpn.color; ctx.shadowBlur = 10;
      ctx.fillRect(a.x + 12, a.y - 4, w.w - 24, 3);
      ctx.fillRect(a.x + 16, a.y - 8, 8, 4);
      ctx.shadowBlur = 0;
      // label
      ctx.fillStyle = wpn.color; ctx.font = '6px Courier New'; ctx.textAlign = 'center';
      ctx.fillText(wpn.name.toUpperCase(), a.x + w.w/2, a.y + 8);
    }
    // bottom light bar
    ctx.fillStyle = '#ffd060'; ctx.fillRect(a.x, a.y + 12, w.w, 1);
  }
  _drawWindows(C.UPPER_LOUNGE.WINDOWS);
  for (const n of C.UPPER_LOUNGE.NEON_SIGNS) _drawNeon(n);
  // ── Lounge props (coffee, cigars, lamps near chess) ──
  if (C.UPPER_LOUNGE.LOUNGE_PROPS) {
    const tt = Date.now() / 1000;
    for (const p of C.UPPER_LOUNGE.LOUNGE_PROPS) {
      const a = worldToScreen(p.x, p.y);
      if (p.kind === 'coffee') {
        // Saucer
        ctx.fillStyle = '#1a1a1a';
        ctx.beginPath(); ctx.ellipse(a.x, a.y + 4, 6, 2, 0, 0, Math.PI*2); ctx.fill();
        // Cup
        ctx.fillStyle = '#e8e8e8';
        ctx.fillRect(a.x - 4, a.y - 4, 8, 8);
        // Coffee top (dark brown)
        ctx.fillStyle = '#3a2010';
        ctx.fillRect(a.x - 3, a.y - 4, 6, 2);
        // Handle
        ctx.strokeStyle = '#e8e8e8'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(a.x + 5, a.y, 2, -Math.PI/2, Math.PI/2); ctx.stroke();
        // Steam (animated wavy)
        ctx.strokeStyle = `rgba(200,200,200,${0.35 + 0.2 * Math.sin(tt * 3)})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(a.x - 2, a.y - 5);
        ctx.bezierCurveTo(a.x - 4, a.y - 8, a.x, a.y - 10, a.x - 2, a.y - 14);
        ctx.moveTo(a.x + 2, a.y - 5);
        ctx.bezierCurveTo(a.x + 4, a.y - 8, a.x, a.y - 10, a.x + 2, a.y - 14);
        ctx.stroke();
      } else if (p.kind === 'cigar') {
        // Cigar body
        ctx.fillStyle = '#3a2010';
        ctx.fillRect(a.x - 8, a.y - 1, 14, 3);
        // Wrap band
        ctx.fillStyle = '#a07028';
        ctx.fillRect(a.x - 6, a.y - 1, 3, 3);
        // Ember
        ctx.fillStyle = '#ff6020';
        ctx.fillRect(a.x + 6, a.y, 2, 1);
        // Smoke wisp (animated)
        ctx.strokeStyle = `rgba(180,180,180,${0.3 + 0.15 * Math.sin(tt * 2)})`;
        ctx.beginPath();
        ctx.moveTo(a.x + 7, a.y - 1);
        ctx.bezierCurveTo(a.x + 9, a.y - 5, a.x + 5, a.y - 8, a.x + 8, a.y - 12);
        ctx.stroke();
      } else if (p.kind === 'ashtray') {
        ctx.fillStyle = '#2a2a2a';
        ctx.beginPath(); ctx.ellipse(a.x, a.y, 8, 3, 0, 0, Math.PI*2); ctx.fill();
        ctx.fillStyle = '#0a0a0a';
        ctx.beginPath(); ctx.ellipse(a.x, a.y, 5, 2, 0, 0, Math.PI*2); ctx.fill();
        // Ash specks
        ctx.fillStyle = '#888';
        ctx.fillRect(a.x - 2, a.y, 1, 1);
        ctx.fillRect(a.x + 1, a.y - 1, 1, 1);
      } else if (p.kind === 'newspaper') {
        ctx.fillStyle = '#d8d0c0';
        ctx.fillRect(a.x - 10, a.y - 6, 20, 14);
        ctx.strokeStyle = '#101010'; ctx.lineWidth = 0.5;
        for (let l = 0; l < 5; l++) {
          ctx.beginPath();
          ctx.moveTo(a.x - 8, a.y - 4 + l * 2.5);
          ctx.lineTo(a.x + 8, a.y - 4 + l * 2.5);
          ctx.stroke();
        }
        // Headline
        ctx.fillStyle = '#101010'; ctx.font = 'bold 4px Courier New'; ctx.textAlign = 'center';
        ctx.fillText('VZ TIMES', a.x, a.y - 7);
      } else if (p.kind === 'lamp') {
        // Base
        ctx.fillStyle = '#0a0a0a';
        ctx.fillRect(a.x - 4, a.y + 4, 8, 4);
        // Pole
        ctx.fillStyle = '#3a3a3a';
        ctx.fillRect(a.x - 1, a.y - 10, 2, 14);
        // Shade
        ctx.fillStyle = '#5a4030';
        ctx.beginPath();
        ctx.moveTo(a.x - 8, a.y - 8); ctx.lineTo(a.x + 8, a.y - 8); ctx.lineTo(a.x + 6, a.y - 14); ctx.lineTo(a.x - 6, a.y - 14); ctx.closePath();
        ctx.fill();
        // Bulb glow
        const lp = 0.7 + 0.2 * Math.sin(tt * 3);
        ctx.fillStyle = `rgba(255, 200, 100, ${lp * 0.45})`;
        ctx.beginPath(); ctx.arc(a.x, a.y - 8, 14, 0, Math.PI*2); ctx.fill();
        ctx.fillStyle = `rgba(255, 220, 140, ${lp})`;
        ctx.beginPath(); ctx.arc(a.x, a.y - 8, 2.5, 0, Math.PI*2); ctx.fill();
      }
    }
  }
  // Big chess sign in lounge
  if (C.UPPER_LOUNGE.CHESS_SIGN) {
    const cs = C.UPPER_LOUNGE.CHESS_SIGN;
    const a = worldToScreen(cs.x, cs.y);
    const tt = Date.now() / 1000;
    const pulse = 0.65 + 0.35 * Math.sin(tt * 2);
    ctx.fillStyle = 'rgba(10,10,16,0.92)';
    ctx.fillRect(a.x - 70, a.y - 12, 140, 24);
    ctx.strokeStyle = `rgba(224,58,48,${pulse})`;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(a.x - 69.5, a.y - 11.5, 139, 23);
    ctx.shadowColor = '#e03a30'; ctx.shadowBlur = 8;
    ctx.fillStyle = '#e03a30'; ctx.font = 'bold 11px Courier New'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(cs.text, a.x, a.y);
    ctx.shadowBlur = 0;
  }

  // PK zone — subway underground killzone (skip entirely if off-screen)
  if (_visibleRect(C.PK.x, C.PK.y, C.PK.w, C.PK.h, 80)) {
  _drawFloor(C.PK.floor, 'pk');
  // Subway track strips
  if (C.PK.TRACKS) {
    for (const t of C.PK.TRACKS) {
      const ta = worldToScreen(t.x, t.y);
      // dark concrete trench
      ctx.fillStyle = '#080a10';
      ctx.fillRect(ta.x, ta.y, t.w, t.h);
      // rail beams
      ctx.fillStyle = '#3a4458';
      ctx.fillRect(ta.x, ta.y + 4, t.w, 2);
      ctx.fillRect(ta.x, ta.y + 12, t.w, 2);
      // ties (cross beams)
      ctx.fillStyle = '#1a1e28';
      for (let tx = 0; tx < t.w; tx += 36) {
        ctx.fillRect(ta.x + tx, ta.y + 2, 8, 14);
      }
      // rail highlights
      ctx.fillStyle = '#5a6478';
      ctx.fillRect(ta.x, ta.y + 4, t.w, 1);
      ctx.fillRect(ta.x, ta.y + 12, t.w, 1);
    }
    // BETA SUBWAY TRAIN — runs along the first track, loops L→R
    const track = C.PK.TRACKS[0];
    const trackLen = track.w;
    const trainW = 200, trainH = 22;
    const period = trackLen + trainW * 2 + 600; // +600 = pause off-screen between runs
    const phase = ((Date.now() / 1000) * 90) % period;
    const trainX = track.x - trainW + phase;
    if (trainX < track.x + trackLen + 40) {
      const tya = worldToScreen(trainX, track.y - trainH + 8);
      // 4 cars
      for (let car = 0; car < 4; car++) {
        const cx = tya.x + car * 50;
        ctx.fillStyle = 'rgba(0,0,0,0.5)';
        ctx.fillRect(cx + 2, tya.y + 2, 46, trainH);
        ctx.fillStyle = car === 0 ? '#e03a30' : '#20242e';
        ctx.fillRect(cx, tya.y, 46, trainH);
        // window strip
        ctx.fillStyle = `rgba(255,220,140,${0.55 + 0.35 * Math.sin(Date.now()/280 + car)})`;
        ctx.fillRect(cx + 5, tya.y + 5, 36, 8);
        ctx.fillStyle = '#0a0a12';
        for (let wd = 0; wd < 5; wd++) ctx.fillRect(cx + 5 + wd * 7.4, tya.y + 5, 1, 8);
        // top trim
        ctx.fillStyle = car === 0 ? '#a02820' : '#10141c';
        ctx.fillRect(cx, tya.y, 46, 3);
        // wheels
        ctx.fillStyle = '#000';
        ctx.fillRect(cx + 8, tya.y + trainH, 6, 3);
        ctx.fillRect(cx + 32, tya.y + trainH, 6, 3);
      }
      // headlight glow
      ctx.fillStyle = 'rgba(255,240,180,0.3)';
      ctx.beginPath();
      ctx.moveTo(tya.x + 46, tya.y + 5);
      ctx.lineTo(tya.x + 90, tya.y + 2);
      ctx.lineTo(tya.x + 90, tya.y + trainH - 2);
      ctx.lineTo(tya.x + 46, tya.y + trainH - 5);
      ctx.closePath(); ctx.fill();
    }
  }
  // ── Vault warp portal (upper-left PK)
  if (C.PK.vaultWarp) {
    const w = C.PK.vaultWarp;
    const tt = Date.now() / 1000;
    const pa = worldToScreen(w.x, w.y);
    // Deep dark pit
    ctx.fillStyle = '#000';
    ctx.fillRect(pa.x, pa.y, w.w, w.h);
    // Pulsing red rings
    const cx = pa.x + w.w/2, cy = pa.y + w.h/2;
    for (let r = 0; r < 4; r++) {
      const off = ((tt * 1.4) + r * 0.25) % 1;
      const radius = off * (w.w / 2 - 4);
      ctx.strokeStyle = `rgba(224, 58, 48, ${(1 - off) * 0.8})`;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(cx, cy, radius, 0, Math.PI*2); ctx.stroke();
    }
    // Core
    ctx.fillStyle = `rgba(255, 80, 60, ${0.6 + 0.3 * Math.sin(tt * 4)})`;
    ctx.shadowColor = '#e03a30'; ctx.shadowBlur = 10;
    ctx.beginPath(); ctx.arc(cx, cy, 6, 0, Math.PI*2); ctx.fill();
    ctx.shadowBlur = 0;
    // Border + corner marks
    ctx.strokeStyle = '#e03a30'; ctx.lineWidth = 2;
    ctx.strokeRect(pa.x + 0.5, pa.y + 0.5, w.w - 1, w.h - 1);
    // Label
    const la = worldToScreen(w.x + w.w/2, w.y - 14);
    ctx.fillStyle = '#ff8060'; ctx.font = 'bold 9px Courier New'; ctx.textAlign = 'center';
    ctx.shadowColor = '#e03a30'; ctx.shadowBlur = 5;
    ctx.fillText('⊕ WARP → VAULT', la.x, la.y);
    ctx.shadowBlur = 0;
  }
  // Station signs
  if (C.PK.STATION_SIGNS) {
    for (const s of C.PK.STATION_SIGNS) {
      const sa = worldToScreen(s.x, s.y);
      ctx.fillStyle = 'rgba(10,12,18,0.92)';
      const tw = 180;
      ctx.fillRect(sa.x - tw/2, sa.y - 9, tw, 18);
      ctx.strokeStyle = '#ff2040'; ctx.lineWidth = 1;
      ctx.strokeRect(sa.x - tw/2 + 0.5, sa.y - 8.5, tw - 1, 17);
      ctx.fillStyle = '#ff8090'; ctx.font = 'bold 9px Courier New'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.shadowColor = '#ff2040'; ctx.shadowBlur = 5;
      ctx.fillText(s.text, sa.x, sa.y);
      ctx.shadowBlur = 0;
    }
  }
  for (const c of C.PK.covers) {
    const a = worldToScreen(c.x, c.y);
    ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(a.x + 2, a.y + 4, c.w, c.h);
    const cg = ctx.createLinearGradient(0, a.y, 0, a.y + c.h);
    // Subway-style: concrete columns + steel benches
    if (c.h > c.w * 1.8) {
      // pillar — concrete column
      cg.addColorStop(0, '#605860'); cg.addColorStop(0.5, '#403038'); cg.addColorStop(1, '#1a1218');
    } else if (c.h < 24) {
      // bench
      cg.addColorStop(0, '#3a3a48'); cg.addColorStop(1, '#1a1a24');
    } else {
      cg.addColorStop(0, '#403038'); cg.addColorStop(1, '#1a1218');
    }
    ctx.fillStyle = cg; ctx.fillRect(a.x, a.y, c.w, c.h);
    ctx.fillStyle = '#6a5258'; ctx.fillRect(a.x, a.y, c.w, 1);
  }
  _drawNeon(C.PK.neon);
  } // end PK visibility block

  // Vault zone (skip if off-screen)
  if (_visibleRect(C.VAULT_ZONE.x, C.VAULT_ZONE.y, C.VAULT_ZONE.w, C.VAULT_ZONE.h, 80)) {
  _drawFloor(C.VAULT_ZONE.floor, 'vault');
  for (const c of C.VAULT_ZONE.covers) {
    const a = worldToScreen(c.x, c.y);
    ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillRect(a.x + 2, a.y + 4, c.w, c.h);
    const cg = ctx.createLinearGradient(0, a.y, 0, a.y + c.h);
    cg.addColorStop(0, '#403828'); cg.addColorStop(1, '#1a1408');
    ctx.fillStyle = cg; ctx.fillRect(a.x, a.y, c.w, c.h);
    ctx.fillStyle = '#5a4830'; ctx.fillRect(a.x, a.y, c.w, 1);
  }
  _drawNeon(C.VAULT_ZONE.neon);
  _drawVault();
  } // end vault visibility block

  _drawWalls(walls);
  _drawSparShop();
  _drawGunRange();
  _drawParkingStation();
  _drawSeats();
  _drawLeaderboardStatue();

  // ── ATMOSPHERE: drifting embers (brand-red ambient particles) ──
  // Only in lobby band, only when not in a spar fight (keeps combat clean + cheap).
  if (!_inSparFight && _visibleRect(lobby.x, lobby.y - 200, lobby.w, lobby.h + 400, 100)) {
    _drawEmbers(lobby);
  }
  // (vignette removed — it was drawn in world-space and created a visible moving "vision box")
}

// ── VEHICLE PARKING STATION — organized symmetric rack, right of start ──
function _drawParkingStation() {
  const P = C.LOBBY.PARKING; if (!P) return;
  if (!_visibleRect(P.x - 30, P.y - 40, P.w + 60, P.h + 80, 80)) return;
  const a = worldToScreen(P.x, P.y);
  const tt = Date.now() / 1000;
  // pad
  ctx.fillStyle = '#0d0d11'; ctx.fillRect(a.x, a.y, P.w, P.h);
  ctx.strokeStyle = '#2a2a32'; ctx.lineWidth = 2; ctx.strokeRect(a.x + 1, a.y + 1, P.w - 2, P.h - 2);
  // hazard top edge
  ctx.fillStyle = '#1c1c22'; ctx.fillRect(a.x, a.y, P.w, 5);
  ctx.fillStyle = 'rgba(224,58,48,0.5)'; ctx.fillRect(a.x, a.y + 5, P.w, 1);
  // symmetric bay dividers
  const bays = P.bays || 6;
  const bw = P.w / bays;
  ctx.strokeStyle = 'rgba(120,124,140,0.35)'; ctx.lineWidth = 1.5;
  for (let i = 1; i < bays; i++) {
    const x = a.x + i * bw;
    ctx.beginPath(); ctx.moveTo(x, a.y + 22); ctx.lineTo(x, a.y + P.h - 8); ctx.stroke();
  }
  // bay number ticks
  ctx.fillStyle = 'rgba(150,156,172,0.25)';
  for (let i = 0; i < bays; i++) ctx.fillRect(a.x + i*bw + bw/2 - 5, a.y + P.h - 6, 10, 2);
  // sign — "▣ VEHICLES" centered above
  const sgn = worldToScreen(P.x + P.w/2, P.y - 14);
  const pulse = 0.6 + 0.4*Math.sin(tt*2);
  ctx.fillStyle = 'rgba(8,8,12,0.95)'; ctx.fillRect(sgn.x - 56, sgn.y - 11, 112, 22);
  ctx.strokeStyle = `rgba(224,58,48,${pulse})`; ctx.lineWidth = 1.5; ctx.strokeRect(sgn.x - 55.5, sgn.y - 10.5, 111, 21);
  ctx.fillStyle = '#e8e8ee'; ctx.font = 'bold 11px Courier New'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.shadowColor = '#e03a30'; ctx.shadowBlur = 6; ctx.fillText('▣ VEHICLES', sgn.x, sgn.y); ctx.shadowBlur = 0;
  ctx.fillStyle = '#7a8090'; ctx.font = '7px Courier New';
  ctx.fillText('grab one · press E', sgn.x, sgn.y + 16);
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
}

// ── GUN RANGE — practice firing + hat-preview mannequins, below the Spar Shop ──
function _drawGunRange() {
  const R = C.GUN_RANGE; if (!R) return;
  if (!_visibleRect(R.x - 20, R.y - 40, R.w + 40, R.h + 60, 100)) return;
  const a = worldToScreen(R.x, R.y);
  const tt = Date.now() / 1000;
  // floor
  ctx.fillStyle = '#0c0c10'; ctx.fillRect(a.x, a.y, R.w, R.h);
  ctx.strokeStyle = '#26262e'; ctx.lineWidth = 2; ctx.strokeRect(a.x + 1, a.y + 1, R.w - 2, R.h - 2);
  // firing-line + lane stripes toward the targets (right side)
  ctx.strokeStyle = 'rgba(224,58,48,0.5)'; ctx.lineWidth = 2;
  const flX = worldToScreen(R.x + 90, 0).x;
  ctx.beginPath(); ctx.moveTo(flX, a.y + 10); ctx.lineTo(flX, a.y + R.h - 10); ctx.stroke();
  ctx.strokeStyle = 'rgba(90,94,108,0.25)'; ctx.lineWidth = 1;
  for (const t of (R.targets || [])) {
    const ty = worldToScreen(0, t.y).y;
    ctx.beginPath(); ctx.moveTo(flX, ty); ctx.lineTo(worldToScreen(t.x, 0).x, ty); ctx.stroke();
  }
  // sign
  const sgn = worldToScreen(R.x + R.w/2, R.y - 12);
  const pulse = 0.6 + 0.4*Math.sin(tt*2);
  ctx.fillStyle = 'rgba(8,8,12,0.95)'; ctx.fillRect(sgn.x - 56, sgn.y - 11, 112, 22);
  ctx.strokeStyle = `rgba(224,58,48,${pulse})`; ctx.lineWidth = 1.5; ctx.strokeRect(sgn.x - 55.5, sgn.y - 10.5, 111, 21);
  ctx.fillStyle = '#e8e8ee'; ctx.font = 'bold 10px Courier New'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.shadowColor = '#e03a30'; ctx.shadowBlur = 6; ctx.fillText('▣ GUN RANGE', sgn.x, sgn.y); ctx.shadowBlur = 0;
  // labels
  ctx.fillStyle = '#7a8090'; ctx.font = '7px Courier New';
  ctx.fillText('test fire →', worldToScreen(R.x + 60, R.y + 30).x, worldToScreen(0, R.y + 30).y);
  // hat-preview mannequins (visual only)
  for (const mn of (R.mannequins || [])) {
    _drawMannequin(mn.x, mn.y, mn.gear);
  }
  ctx.fillStyle = '#6a7080'; ctx.font = '7px Courier New'; ctx.textAlign = 'center';
  const lbl = worldToScreen(R.x + 70, R.y + 110);
  ctx.fillText('— HAT PREVIEW —', lbl.x, lbl.y);
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
}

// A small static mannequin wearing a given gear/hat — preview for the shop pieces.
function _drawMannequin(wx, wy, gear) {
  const a = worldToScreen(wx, wy);
  // post + base
  ctx.fillStyle = '#16161c'; ctx.fillRect(a.x - 1.5, a.y, 3, 16);
  ctx.fillStyle = '#0a0a0e'; ctx.beginPath(); ctx.ellipse(a.x, a.y + 17, 7, 2.5, 0, 0, Math.PI*2); ctx.fill();
  // head block
  ctx.fillStyle = '#2a2a30'; ctx.beginPath(); ctx.arc(a.x, a.y - 4, 6, 0, Math.PI*2); ctx.fill();
  ctx.strokeStyle = '#3a3a44'; ctx.lineWidth = 1; ctx.stroke();
  // gear on the head (mini versions)
  ctx.save(); ctx.translate(a.x, a.y - 4);
  if (gear === 'beanie') { ctx.fillStyle='#121216'; ctx.beginPath(); ctx.moveTo(-6,-2); ctx.quadraticCurveTo(0,-11,6,-2); ctx.closePath(); ctx.fill(); ctx.fillStyle='#1c1c22'; ctx.fillRect(-6,-3,12,2.2); }
  else if (gear === 'cap') { ctx.fillStyle='#1a1a20'; ctx.fillRect(-6,-7,12,4); ctx.fillStyle='#101014'; ctx.fillRect(4,-4,5,1.6); }
  else if (gear === 'beret') { ctx.fillStyle='#15151a'; ctx.beginPath(); ctx.ellipse(-1,-6,6.5,3,-0.18,0,Math.PI*2); ctx.fill(); }
  else if (gear === 'bucket') { ctx.fillStyle='#1a1a20'; ctx.fillRect(-5,-8,10,4); ctx.fillStyle='#141418'; ctx.fillRect(-7,-4,14,2); }
  else if (gear === 'brim') { ctx.fillStyle='#101014'; ctx.fillRect(-9,-3,18,1.6); ctx.fillStyle='#1a1a20'; ctx.fillRect(-5,-8,10,5); ctx.fillStyle='#e03a30'; ctx.fillRect(-5,-4,10,0.9); }
  else if (gear === 'visor') { ctx.fillStyle='#0a0a0d'; ctx.fillRect(-6,-1,12,3); ctx.fillStyle='#e03a30'; ctx.fillRect(-5,-0.4,10,1); }
  ctx.restore();
  // label
  ctx.fillStyle = '#5a6070'; ctx.font = '6px Courier New'; ctx.textAlign = 'center';
  ctx.fillText((gear||'').toUpperCase(), a.x, a.y + 26);
  ctx.textAlign = 'left';
}

// ── SPAR SHOP — standalone symmetric brutalist building (top-right, beside Grand spar) ──
function _drawSparShop() {
  const s = C.SPAR_SHOP; if (!s) return;
  if (!_visibleRect(s.x - 20, s.y - 40, s.w + 40, s.h + 80, 80)) return;
  const tt = Date.now() / 1000;
  const a = worldToScreen(s.x, s.y);
  const cx = a.x + s.w / 2;               // facade is mirror-symmetric about cx
  const pulse = 0.6 + 0.4 * Math.sin(tt * 2);

  // 1. Ground shadow
  ctx.fillStyle = 'rgba(0,0,0,0.6)';
  ctx.fillRect(a.x + 5, a.y + 8, s.w, s.h);

  // 2. Main facade — charcoal slab, lit from top-left
  const fg = ctx.createLinearGradient(a.x, 0, a.x + s.w, 0);
  fg.addColorStop(0, '#0e0e12'); fg.addColorStop(0.5, '#24242b'); fg.addColorStop(1, '#0a0a0e');
  ctx.fillStyle = fg;
  ctx.fillRect(a.x, a.y, s.w, s.h);
  // brushed vertical concrete lines
  ctx.fillStyle = 'rgba(70,70,78,0.25)';
  for (let i = 8; i < s.w; i += 10) ctx.fillRect(a.x + i, a.y + 10, 1, s.h - 20);
  // sharp top highlight + dark base
  ctx.fillStyle = '#3a3a44'; ctx.fillRect(a.x, a.y, s.w, 2);
  ctx.fillStyle = '#000';    ctx.fillRect(a.x, a.y + s.h - 2, s.w, 2);

  // 3. Stepped roofline (3 symmetric tiers) — poise
  const tiers = [{w:s.w,      h:0},  {w:s.w*0.62, h:-10}, {w:s.w*0.30, h:-22}];
  for (let i = 1; i < tiers.length; i++) {
    const t = tiers[i];
    ctx.fillStyle = i === 1 ? '#16161c' : '#1c1c24';
    ctx.fillRect(cx - t.w/2, a.y + t.h, t.w, -t.h + 2);
    ctx.fillStyle = '#3a3a44';
    ctx.fillRect(cx - t.w/2, a.y + t.h, t.w, 1.5);
  }
  // crown marker — red beacon at apex
  ctx.fillStyle = `rgba(224,58,48,${pulse})`;
  ctx.shadowColor = '#e03a30'; ctx.shadowBlur = 8;
  ctx.fillRect(cx - 1.5, a.y - 26, 3, 6);
  ctx.shadowBlur = 0;

  // 4. Symmetric flanking window slits (2 each side) with faint interior glow
  const winY = a.y + 60, winH = 120, winW = 16;
  const offs = [54, 92];
  for (const ox of offs) {
    for (const sgn of [-1, 1]) {
      const wx = cx + sgn * ox - winW/2;
      ctx.fillStyle = '#05060a'; ctx.fillRect(wx - 2, winY - 2, winW + 4, winH + 4); // frame
      const wg = ctx.createLinearGradient(0, winY, 0, winY + winH);
      wg.addColorStop(0, `rgba(224,58,48,${0.10 + pulse*0.05})`);
      wg.addColorStop(1, 'rgba(10,12,18,0.95)');
      ctx.fillStyle = wg; ctx.fillRect(wx, winY, winW, winH);
      ctx.fillStyle = 'rgba(150,160,190,0.12)'; ctx.fillRect(wx, winY, 1, winH); // edge catch
    }
  }

  // 5. Recessed central entrance with red lintel glow
  const dA = worldToScreen(s.door.x, s.y + s.h - 70);
  const dW = s.door.w, dH = 70;
  ctx.fillStyle = '#050507'; ctx.fillRect(dA.x - 6, dA.y, dW + 12, dH);  // recess
  ctx.fillStyle = '#0a0a0e'; ctx.fillRect(dA.x, dA.y + 4, dW, dH - 4);   // doorway dark
  // red lintel
  ctx.fillStyle = `rgba(224,58,48,${0.5 + pulse*0.4})`;
  ctx.shadowColor = '#e03a30'; ctx.shadowBlur = 10;
  ctx.fillRect(dA.x - 6, dA.y, dW + 12, 3);
  ctx.shadowBlur = 0;
  // door floor light spill
  _lightSpill(cx, dA.y + dH + 6, 70, '#e03a30', 0.10 + pulse * 0.06);

  // 6. Sign plate — "▣ SPAR SHOP" centered above entrance
  const sgnA = worldToScreen(cx, s.y + s.h - 92);
  ctx.fillStyle = 'rgba(8,8,12,0.95)';
  ctx.fillRect(sgnA.x - 70, sgnA.y - 11, 140, 22);
  ctx.strokeStyle = `rgba(224,58,48,${pulse})`; ctx.lineWidth = 1.5;
  ctx.strokeRect(sgnA.x - 69.5, sgnA.y - 10.5, 139, 21);
  ctx.fillStyle = '#e8e8ee'; ctx.font = 'bold 11px Courier New';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.shadowColor = '#e03a30'; ctx.shadowBlur = 6;
  ctx.fillText('▣ SPAR SHOP', sgnA.x, sgnA.y);
  ctx.shadowBlur = 0;

  // 7. Base plinth
  ctx.fillStyle = '#08080b';
  ctx.fillRect(a.x - 6, a.y + s.h - 4, s.w + 12, 8);
  ctx.fillStyle = `rgba(224,58,48,${pulse*0.5})`;
  ctx.fillRect(a.x - 6, a.y + s.h - 4, s.w + 12, 1);
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
}

// ── LEADERBOARD STATUE — top 3 spar legends on a podium near the spar complex ──
function _drawLeaderboardStatue() {
  const lb = roomInfo.leaderboard;
  const cx = 1560, baseY = 1396; // top-center of lobby, just under the spar complex
  if (!_visibleRect(cx - 130, baseY - 130, 260, 170, 80)) return;
  // plinth slab
  ctx.fillStyle = '#15151a'; ctx.fillRect(cx - 120, baseY, 240, 12);
  ctx.fillStyle = '#0c0c10'; ctx.fillRect(cx - 120, baseY + 12, 240, 5);
  // title
  ctx.fillStyle = '#5a5a64'; ctx.font = 'bold 9px Courier New'; ctx.textAlign = 'center';
  ctx.fillText('◆ SPAR LEGENDS', cx, baseY - 104);
  // podium order: #2 left, #1 center, #3 right
  const slots = [
    {rank:2, dx:-74, h:34, accent:'#c8c8c8'},
    {rank:1, dx:0,   h:52, accent:'#e0b040'},
    {rank:3, dx:62,  h:24, accent:'#b07840'},
  ];
  for (const s of slots) {
    const px = cx + s.dx, top = baseY - s.h;
    // pedestal block
    ctx.fillStyle = '#1c1c22'; ctx.fillRect(px - 22, top, 44, s.h);
    ctx.fillStyle = '#26262c'; ctx.fillRect(px - 22, top, 44, 3);
    ctx.fillStyle = s.accent; ctx.fillRect(px - 22, top, 3, s.h); // accent edge
    ctx.fillStyle = '#0c0c10'; ctx.font = 'bold 8px Courier New';
    ctx.fillText('#' + s.rank, px, baseY - 4);
    const entry = lb && lb[s.rank - 1];
    // stone statue figure (sleek tactical silhouette) standing on the pedestal
    const fy = top - 4;
    const stone = entry ? '#5a5a64' : '#2a2a30';
    ctx.fillStyle = stone;
    // torso
    ctx.beginPath();
    ctx.moveTo(px - 6, fy - 12); ctx.lineTo(px + 6, fy - 12);
    ctx.lineTo(px + 5, fy); ctx.lineTo(px - 5, fy); ctx.closePath(); ctx.fill();
    // head (sharp jaw)
    ctx.beginPath();
    ctx.moveTo(px - 3.5, fy - 22); ctx.lineTo(px + 3.5, fy - 22);
    ctx.lineTo(px + 3, fy - 16); ctx.lineTo(px + 1.2, fy - 12.5);
    ctx.lineTo(px - 1.2, fy - 12.5); ctx.lineTo(px - 3, fy - 16); ctx.closePath(); ctx.fill();
    // accent visor line on the champ
    if (s.rank === 1 && entry) { ctx.fillStyle = s.accent; ctx.fillRect(px - 3, fy - 18, 6, 1.4); }
    // name + wins
    if (entry) {
      ctx.fillStyle = s.accent; ctx.font = 'bold 8px Courier New';
      ctx.fillText(entry.name.slice(0, 10), px, fy - 27);
      ctx.fillStyle = '#7a7a84'; ctx.font = '7px Courier New';
      ctx.fillText(entry.wins + 'W', px, fy - 19);
    } else {
      ctx.fillStyle = '#3a3a42'; ctx.font = '7px Courier New';
      ctx.fillText('—', px, fy - 26);
    }
  }
  ctx.textAlign = 'left';
}

// Ambient ember/dust particles — persistent, drift upward slowly with sway.
let _embers = null;
function _drawEmbers(lobby) {
  if (!_embers) {
    _embers = [];
    for (let i = 0; i < 36; i++) {
      _embers.push({
        x: lobby.x + Math.random() * lobby.w,
        y: lobby.y - 150 + Math.random() * (lobby.h + 300),
        spd: 4 + Math.random() * 10,
        sway: 0.3 + Math.random() * 0.7,
        phase: Math.random() * Math.PI * 2,
        size: Math.random() < 0.2 ? 2 : 1,
        warm: Math.random() < 0.35, // some warm (orange), most red
      });
    }
    _embers._lastT = Date.now();
  }
  const now = Date.now();
  const dt = Math.min((now - _embers._lastT) / 1000, 0.05);
  _embers._lastT = now;
  const tt = now / 1000;
  for (const e of _embers) {
    e.y -= e.spd * dt;                          // drift up
    e.x += Math.sin(tt * e.sway + e.phase) * 0.3; // gentle sway
    // recycle when off the top of the band
    if (e.y < lobby.y - 160) { e.y = lobby.y + lobby.h + 40; e.x = lobby.x + Math.random() * lobby.w; }
    if (!_visible(e.x, e.y, 10)) continue;
    const a = worldToScreen(e.x, e.y);
    const tw = 0.3 + 0.5 * ((Math.sin(tt * 2 + e.phase) + 1) / 2); // twinkle
    ctx.fillStyle = e.warm ? `rgba(255,150,80,${tw * 0.5})` : `rgba(224,58,48,${tw * 0.45})`;
    ctx.fillRect(a.x, a.y, e.size, e.size);
  }
}

// Futuristic "Sparrers Up Next" LED queue board outside each spar
function _drawQueueBoard(r, key) {
  if (!r.queueBoard) return;
  const m = roomInfo.matches?.[key];
  const a = worldToScreen(r.queueBoard.x, r.queueBoard.y);
  const w = 200, h = 64;
  // panel back
  ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(a.x + 3, a.y + 4, w, h);
  const pg = ctx.createLinearGradient(0, a.y, 0, a.y + h);
  pg.addColorStop(0, '#0e1420'); pg.addColorStop(1, '#06080c');
  ctx.fillStyle = pg; ctx.fillRect(a.x, a.y, w, h);
  // glowing border
  ctx.strokeStyle = r.neon.color; ctx.lineWidth = 1;
  ctx.shadowColor = r.neon.color; ctx.shadowBlur = 8;
  ctx.strokeRect(a.x + 0.5, a.y + 0.5, w - 1, h - 1);
  ctx.shadowBlur = 0;
  // title bar
  ctx.fillStyle = r.neon.color + '22'; ctx.fillRect(a.x + 1, a.y + 1, w - 2, 14);
  ctx.fillStyle = r.neon.color;
  ctx.font = 'bold 8px Courier New'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('▸ SPARRERS UP NEXT', a.x + w/2, a.y + 8);
  // content
  ctx.textAlign = 'left'; ctx.font = '8px Courier New';
  if (!m) {
    ctx.fillStyle = '#6a7488';
    ctx.fillText('— idle —', a.x + 8, a.y + 30);
  } else if (m.state === 'fighting') {
    ctx.fillStyle = '#ff6060';
    ctx.fillText('● LIVE', a.x + 8, a.y + 26);
    ctx.fillStyle = '#c0d0e0';
    const names = m.fighters.map(f => f.name).join(' vs ');
    const trunc = names.length > 26 ? names.slice(0, 24) + '…' : names;
    ctx.fillText(trunc, a.x + 8, a.y + 40);
    ctx.fillStyle = '#80a0c0';
    ctx.fillText(`queue: ${m.queue.length}`, a.x + 8, a.y + 54);
  } else {
    ctx.fillStyle = '#80c060';
    ctx.fillText('◯ OPEN', a.x + 8, a.y + 26);
    if (m.queue.length) {
      ctx.fillStyle = '#c0d0e0';
      const next = m.queue.slice(0, 2).map(q => q.name).join(', ');
      ctx.fillText('next: ' + next, a.x + 8, a.y + 40);
    } else {
      ctx.fillStyle = '#6a7488';
      ctx.fillText('queue empty', a.x + 8, a.y + 40);
    }
    if (m.championName) {
      ctx.fillStyle = '#ffe060';
      ctx.fillText('★ ' + m.championName + ' ×' + m.championStreak, a.x + 8, a.y + 54);
    }
  }
  // scanline animation
  const sy = a.y + ((Date.now() / 24) % h);
  ctx.fillStyle = r.neon.color + '14';
  ctx.fillRect(a.x, sy, w, 1);
}

function _drawVault() {
  const v = C.VAULT_ZONE.vault;
  const a = worldToScreen(v.x, v.y);
  const cx = a.x + v.w/2, cy = a.y + v.h/2;
  const hpPct = snapshot.vault.hp / snapshot.vault.maxHP;
  ctx.save();

  // Floor wash — soft red, intensifies as damaged
  const wash = ctx.createRadialGradient(cx, cy, 0, cx, cy, 140);
  const washA = 0.12 + (1 - hpPct) * 0.32;
  wash.addColorStop(0, `rgba(224,58,48,${washA})`);
  wash.addColorStop(1, 'rgba(224,58,48,0)');
  ctx.fillStyle = wash;
  ctx.fillRect(cx - 140, cy - 140, 280, 280);

  // Heavy drop shadow
  ctx.fillStyle = 'rgba(0,0,0,0.75)';
  ctx.fillRect(a.x + 5, a.y + 8, v.w, v.h);

  // ── BRUTALIST CONCRETE BLOCK ──
  const baseG = ctx.createLinearGradient(a.x, 0, a.x + v.w, 0);
  baseG.addColorStop(0, '#1a1a1a'); baseG.addColorStop(0.5, '#2a2a2a'); baseG.addColorStop(1, '#0a0a0a');
  ctx.fillStyle = baseG; ctx.fillRect(a.x, a.y, v.w, v.h);

  // Brushed vertical lines (concrete texture)
  ctx.fillStyle = 'rgba(70,70,70,0.4)';
  for (let i = 4; i < v.w; i += 5) ctx.fillRect(a.x + i, a.y, 1, v.h);

  // Sharp top highlight
  ctx.fillStyle = '#4a4a4a';
  ctx.fillRect(a.x, a.y, v.w, 2);
  // Bottom dark edge
  ctx.fillStyle = '#000';
  ctx.fillRect(a.x, a.y + v.h - 2, v.w, 2);

  // Heavy outer frame (steel)
  ctx.strokeStyle = '#3a3a3a'; ctx.lineWidth = 3;
  ctx.strokeRect(a.x + 1.5, a.y + 1.5, v.w - 3, v.h - 3);

  // ── INNER PANEL with red etched seal ──
  ctx.fillStyle = '#0a0a0a';
  ctx.fillRect(a.x + 12, a.y + 12, v.w - 24, v.h - 24);

  // Red seal — single bold "X" mark, brand consistent
  const sealColor = hpPct > 0.5 ? '#e03a30' : (hpPct > 0.2 ? '#c03030' : '#801818');
  ctx.strokeStyle = sealColor; ctx.lineWidth = 4;
  ctx.shadowColor = sealColor; ctx.shadowBlur = 10 + (1 - hpPct) * 16;
  ctx.beginPath();
  ctx.moveTo(a.x + 22, a.y + 22); ctx.lineTo(a.x + v.w - 22, a.y + v.h - 22);
  ctx.moveTo(a.x + v.w - 22, a.y + 22); ctx.lineTo(a.x + 22, a.y + v.h - 22);
  ctx.stroke();
  ctx.shadowBlur = 0;

  // Bolts at corners — small steel rivets
  ctx.fillStyle = '#0a0a0a';
  for (const [bx, by] of [[a.x+7,a.y+7],[a.x+v.w-7,a.y+7],[a.x+7,a.y+v.h-7],[a.x+v.w-7,a.y+v.h-7]]) {
    ctx.beginPath(); ctx.arc(bx, by, 3, 0, Math.PI*2); ctx.fill();
    ctx.fillStyle = '#5a5a5a';
    ctx.beginPath(); ctx.arc(bx, by, 2, 0, Math.PI*2); ctx.fill();
    ctx.fillStyle = '#0a0a0a';
  }

  // Damage cracks at low HP — sharp red fissures
  if (hpPct < 0.5) {
    ctx.strokeStyle = `rgba(224,58,48,${0.5 + (1 - hpPct) * 0.4 + Math.sin(Date.now()/120)*0.15})`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(a.x + 14, a.y + 18); ctx.lineTo(a.x + 22, a.y + 36); ctx.lineTo(a.x + 18, a.y + 56);
    ctx.moveTo(a.x + v.w - 14, a.y + 28); ctx.lineTo(a.x + v.w - 22, a.y + 48); ctx.lineTo(a.x + v.w - 16, a.y + 72);
    ctx.stroke();
  }

  // HP bar above — black/red brutalist
  const barX = a.x, barY = a.y - 16, barW = v.w, barH = 6;
  ctx.fillStyle = '#000'; ctx.fillRect(barX - 1, barY - 1, barW + 2, barH + 2);
  ctx.fillStyle = '#1a1a1a'; ctx.fillRect(barX, barY, barW, barH);
  ctx.fillStyle = hpPct > 0.4 ? '#e03a30' : '#801818';
  ctx.fillRect(barX + 1, barY + 1, (barW - 2) * hpPct, barH - 2);
  ctx.fillStyle = '#e8e8e8'; ctx.font = 'bold 9px Courier New'; ctx.textAlign = 'center';
  ctx.shadowColor = '#000'; ctx.shadowBlur = 3;
  ctx.fillText(Math.ceil(snapshot.vault.hp) + '/' + snapshot.vault.maxHP, cx, barY - 5);
  ctx.shadowBlur = 0;
  ctx.restore();
}

function _drawSeats() {
  for (const s of (roomInfo.seats || [])) {
    const a = worldToScreen(s.x, s.y);
    if (s.kind === 'spec') {
      // theater chair — shadow + back + seat cushion
      ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fillRect(a.x - 9, a.y - 6, 18, 16);
      const bgrd = ctx.createLinearGradient(0, a.y - 10, 0, a.y + 10);
      bgrd.addColorStop(0, s.occupied ? '#5a4030' : '#2a1820'); bgrd.addColorStop(1, s.occupied ? '#2a1818' : '#100810');
      ctx.fillStyle = bgrd; ctx.fillRect(a.x - 8, a.y - 9, 16, 18);
      ctx.fillStyle = s.occupied ? '#7a5040' : '#3a2828'; ctx.fillRect(a.x - 8, a.y - 9, 16, 3);
      ctx.fillStyle = s.occupied ? '#9a6050' : '#4a3030'; ctx.fillRect(a.x - 7, a.y + 2, 14, 6);
    } else if (s.kind === 'lounge') {
      // lounge sofa chunk
      ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fillRect(a.x - 10, a.y - 6, 20, 18);
      const lg = ctx.createLinearGradient(0, a.y - 10, 0, a.y + 10);
      lg.addColorStop(0, s.occupied ? '#9a7040' : '#6a4828'); lg.addColorStop(1, s.occupied ? '#5a3018' : '#2a1808');
      ctx.fillStyle = lg; ctx.fillRect(a.x - 9, a.y - 9, 18, 20);
      ctx.fillStyle = s.occupied ? '#c08850' : '#806040'; ctx.fillRect(a.x - 9, a.y - 9, 18, 3);
    } else {
      // bar stool — circular cushion
      ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.beginPath(); ctx.arc(a.x + 1, a.y + 2, 7, 0, Math.PI*2); ctx.fill();
      ctx.fillStyle = s.occupied ? '#7a4030' : '#3a2020';
      ctx.beginPath(); ctx.arc(a.x, a.y, 6, 0, Math.PI*2); ctx.fill();
      ctx.fillStyle = s.occupied ? '#a06040' : '#502828';
      ctx.beginPath(); ctx.arc(a.x - 1, a.y - 1, 3, 0, Math.PI*2); ctx.fill();
    }
  }
}

// ─── Players & equipped skins ──────────────────────────────
function _equippedColor(p, slot, fallback) {
  const id = p.equipped?.[slot];
  if (id && C.SHOP_ITEMS[id]) return C.SHOP_ITEMS[id].color;
  return fallback;
}

function _drawPlayer(p) {
  if (!p) return;
  const isBot = p.role === 'pk-bot' || p.role === 'kz-bot' || p.role === 'vault-bot' || p.role === 'range-dummy' || p.botMatch;
  const a = worldToScreen(p.x, p.y);
  // Scale-aware edge cull. Bots cull tight; REAL players keep a big margin so they never
  // vanish "within reason" — they stay drawn well past the visible edge.
  const _vw = canvas.width / cam.scale, _vh = canvas.height / cam.scale;
  const m = isBot ? 60 : 500;
  if (isBot && !_visible(p.x, p.y, 60)) return;
  if (a.x < -m || a.y < -m || a.x > _vw + m || a.y > _vh + m) return;

  // ── DEATH STATE — collapsed body, fading, no weapon/outfit detail ──
  if (!p.alive) {
    ctx.save();
    // dark blood pool / shadow spreading
    ctx.fillStyle = 'rgba(80,8,8,0.35)';
    ctx.beginPath(); ctx.ellipse(a.x, a.y + 8, 16, 6, 0, 0, Math.PI*2); ctx.fill();
    // crumpled body — flattened ellipse on the ground
    ctx.globalAlpha = 0.7;
    ctx.fillStyle = _shade('#26262c', -0.2);
    ctx.beginPath(); ctx.ellipse(a.x, a.y + 6, 11, 5, 0.3, 0, Math.PI*2); ctx.fill();
    // head fallen to the side
    ctx.fillStyle = _shade('#d8b48c', -0.2);
    ctx.beginPath(); ctx.arc(a.x - 9, a.y + 7, 4, 0, Math.PI*2); ctx.fill();
    // X eyes (downed marker)
    ctx.globalAlpha = 0.9;
    ctx.strokeStyle = '#e03a30'; ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(a.x - 11, a.y + 5); ctx.lineTo(a.x - 8, a.y + 8);
    ctx.moveTo(a.x - 8, a.y + 5);  ctx.lineTo(a.x - 11, a.y + 8);
    ctx.stroke();
    ctx.globalAlpha = 1;
    // name tag (dimmed) for real players
    if (!isBot && p.name) {
      ctx.fillStyle = 'rgba(200,120,120,0.6)'; ctx.font = '7px Courier New'; ctx.textAlign = 'center';
      ctx.fillText(p.name, a.x, a.y - 8);
    }
    ctx.restore();
    return;
  }

  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath(); ctx.ellipse(a.x, a.y + 13, 11, 4, 0, 0, Math.PI*2); ctx.fill();

  const bob = p.dancing ? Math.sin(Date.now()/180) * 2 : 0;

  // ── SLEEK TACTICAL AVATAR — fixed minimal look; gear unlocked via spar wins ──
  const _BODY = '#26262c', _PANEL = '#34343d', _EDGE = '#141418', _RED = '#e03a30', _SKIN = '#d8b48c';
  const headY = a.y - 13 + bob;

  // Torso — angular tactical vest, tapered shoulders → waist
  ctx.fillStyle = _BODY;
  ctx.beginPath();
  ctx.moveTo(a.x - 8, a.y - 3 + bob);
  ctx.lineTo(a.x + 8, a.y - 3 + bob);
  ctx.lineTo(a.x + 6, a.y + 11 + bob);
  ctx.lineTo(a.x - 6, a.y + 11 + bob);
  ctx.closePath(); ctx.fill();
  // center seam + red shoulder tab (brand accent)
  ctx.fillStyle = _EDGE; ctx.fillRect(a.x - 0.6, a.y - 3 + bob, 1.2, 14);
  ctx.fillStyle = _RED;  ctx.fillRect(a.x - 5, a.y - 1 + bob, 2.4, 4.5);
  // shoulder plates
  ctx.fillStyle = _PANEL;
  ctx.fillRect(a.x - 8, a.y - 3 + bob, 3, 5);
  ctx.fillRect(a.x + 5, a.y - 3 + bob, 3, 5);

  // ── HEAD — anime-esque: angular crown, sharp jaw to a fine chin ──
  ctx.fillStyle = _SKIN;
  ctx.beginPath();
  ctx.moveTo(a.x - 4.5, headY - 4);
  ctx.lineTo(a.x + 4.5, headY - 4);
  ctx.lineTo(a.x + 4,   headY + 2);
  ctx.lineTo(a.x + 1.6, headY + 6.6);
  ctx.lineTo(a.x - 1.6, headY + 6.6);
  ctx.lineTo(a.x - 4,   headY + 2);
  ctx.closePath(); ctx.fill();
  // jaw shadow for definition
  ctx.fillStyle = 'rgba(0,0,0,0.16)';
  ctx.beginPath();
  ctx.moveTo(a.x - 4, headY + 2); ctx.lineTo(a.x + 4, headY + 2);
  ctx.lineTo(a.x + 1.6, headY + 6.6); ctx.lineTo(a.x - 1.6, headY + 6.6);
  ctx.closePath(); ctx.fill();

  // sharp angular fringe (dark) — only if not fully masked
  if (p.gear !== 'skimask') {
    ctx.fillStyle = '#141418';
    ctx.beginPath();
    ctx.moveTo(a.x - 4.7, headY - 4.6);
    ctx.lineTo(a.x + 4.7, headY - 4.6);
    ctx.lineTo(a.x + 4.2, headY - 0.4);
    ctx.lineTo(a.x + 1.4, headY - 2.6);
    ctx.lineTo(a.x - 0.4, headY - 0.2);
    ctx.lineTo(a.x - 2.6, headY - 2.8);
    ctx.lineTo(a.x - 4.4, headY - 0.4);
    ctx.closePath(); ctx.fill();
  }

  // ── GEAR / HATS ──
  const _drawEyes = () => {
    ctx.fillStyle = '#141418';
    ctx.fillRect(a.x - 2.6, headY - 0.6, 1.5, 1.6);
    ctx.fillRect(a.x + 1.1, headY - 0.6, 1.5, 1.6);
  };
  const g = p.gear;
  if (g === 'visor') {
    _drawEyes();
    ctx.fillStyle = '#0a0a0d'; ctx.fillRect(a.x - 4.2, headY - 0.6, 8.4, 2.5);
    ctx.shadowColor = _RED; ctx.shadowBlur = 4;
    ctx.fillStyle = _RED; ctx.fillRect(a.x - 3.6, headY + 0.1, 7.2, 0.9);
    ctx.shadowBlur = 0;
  } else if (g === 'skimask') {
    ctx.fillStyle = '#1c1c22';
    ctx.beginPath();
    ctx.moveTo(a.x - 4.5, headY - 4); ctx.lineTo(a.x + 4.5, headY - 4);
    ctx.lineTo(a.x + 4, headY + 2); ctx.lineTo(a.x + 1.6, headY + 6.6);
    ctx.lineTo(a.x - 1.6, headY + 6.6); ctx.lineTo(a.x - 4, headY + 2);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#d8d8d8';
    ctx.fillRect(a.x - 3, headY - 0.4, 2.1, 1.3); ctx.fillRect(a.x + 0.9, headY - 0.4, 2.1, 1.3);
  } else if (g === 'bandana') {
    ctx.fillStyle = '#141418';
    ctx.fillRect(a.x - 2.6, headY - 0.8, 1.6, 1.5); ctx.fillRect(a.x + 1, headY - 0.8, 1.6, 1.5);
    ctx.fillStyle = '#1c1c22';
    ctx.beginPath();
    ctx.moveTo(a.x - 4, headY + 1.6); ctx.lineTo(a.x + 4, headY + 1.6);
    ctx.lineTo(a.x + 1.6, headY + 6.6); ctx.lineTo(a.x - 1.6, headY + 6.6);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = _RED; ctx.fillRect(a.x - 4, headY + 2, 8, 0.8);
  } else if (g === 'beanie') {
    _drawEyes();
    // Black textured knit beanie — domed crown + folded brim with rib texture
    ctx.fillStyle = '#121216';
    ctx.beginPath();
    ctx.moveTo(a.x - 4.8, headY - 2.2);
    ctx.quadraticCurveTo(a.x, headY - 8.2, a.x + 4.8, headY - 2.2);
    ctx.closePath(); ctx.fill();
    // knit ribs (texture)
    ctx.strokeStyle = '#26262c'; ctx.lineWidth = 0.5;
    for (let i = -3; i <= 3; i += 1.5) {
      ctx.beginPath(); ctx.moveTo(a.x + i, headY - 2.4);
      ctx.lineTo(a.x + i * 0.7, headY - 6.4); ctx.stroke();
    }
    // folded brim
    ctx.fillStyle = '#1c1c22'; ctx.fillRect(a.x - 5, headY - 3, 10, 1.8);
    ctx.fillStyle = '#2a2a30'; ctx.fillRect(a.x - 5, headY - 3, 10, 0.5);
  } else if (g === 'cap') {
    _drawEyes();
    // Field cap — flat crown + short forward brim (faces aim direction roughly via +x)
    ctx.fillStyle = '#1a1a20'; ctx.fillRect(a.x - 4.6, headY - 5.4, 9.2, 3.2);
    ctx.fillStyle = '#26262c'; ctx.fillRect(a.x - 4.6, headY - 5.4, 9.2, 0.7);
    ctx.fillStyle = '#101014'; ctx.fillRect(a.x + 3.5, headY - 3, 4, 1.3); // brim
  } else if (g === 'beret') {
    _drawEyes();
    // Beret — soft slanted disc + nub
    ctx.fillStyle = '#15151a';
    ctx.beginPath(); ctx.ellipse(a.x - 0.5, headY - 4.4, 5.4, 2.6, -0.18, 0, Math.PI*2); ctx.fill();
    ctx.fillStyle = '#26262c'; ctx.fillRect(a.x + 2.6, headY - 7, 1.2, 1.2); // nub
  } else if (g === 'bucket') {
    _drawEyes();
    // Bucket hat — crown + all-around down brim
    ctx.fillStyle = '#1a1a20'; ctx.fillRect(a.x - 3.8, headY - 6, 7.6, 3.4);
    ctx.fillStyle = '#141418';
    ctx.beginPath();
    ctx.moveTo(a.x - 6, headY - 2.4); ctx.lineTo(a.x + 6, headY - 2.4);
    ctx.lineTo(a.x + 4.4, headY - 0.6); ctx.lineTo(a.x - 4.4, headY - 0.6);
    ctx.closePath(); ctx.fill();
  } else if (g === 'brim') {
    _drawEyes();
    // Wide flat-brim hat
    ctx.fillStyle = '#101014';
    ctx.fillRect(a.x - 7, headY - 2.8, 14, 1.4);          // wide brim
    ctx.fillStyle = '#1a1a20'; ctx.fillRect(a.x - 3.6, headY - 6.4, 7.2, 4); // crown
    ctx.fillStyle = _RED; ctx.fillRect(a.x - 3.6, headY - 3.6, 7.2, 0.7);    // band
  } else {
    _drawEyes();
  }

  // Weapon — drawn distinctively per type (scaled smaller, closer to body for cleaner sprite)
  const wd = C.WEAPONS[p.weapon] || C.WEAPONS.pistol;
  const wColor = _equippedColor(p, 'gunSkin', wd.color);
  ctx.save();
  ctx.translate(a.x, a.y + bob);
  ctx.rotate(p.angle);
  ctx.scale(0.72, 0.78); // shrink weapon overall — closer to body, less obstructive
  if (p.weapon === 'pistol') {
    // compact sidearm
    ctx.fillStyle = '#181a20';
    ctx.fillRect(6, -2, 4, 6);          // grip
    ctx.fillStyle = wColor;
    ctx.fillRect(8, -2, 10, 3);         // slide
    ctx.fillStyle = 'rgba(255,255,255,0.4)';
    ctx.fillRect(8, -2, 10, 0.5);       // highlight
  } else if (p.weapon === 'smg' || p.weapon === 'vector') {
    // stubby SMG with magazine
    ctx.fillStyle = '#1a1c22';
    ctx.fillRect(5, -2, 4, 7);          // grip
    ctx.fillStyle = wColor;
    ctx.fillRect(8, -3, 14, 3);         // body
    ctx.fillStyle = '#202428';
    ctx.fillRect(10, 0, 4, 5);          // magazine
    ctx.fillStyle = 'rgba(255,255,255,0.3)';
    ctx.fillRect(8, -3, 14, 0.5);
  } else if (p.weapon === 'shotgun') {
    // wide twin-barrel
    ctx.fillStyle = '#2a1a14';
    ctx.fillRect(2, -2, 6, 5);          // stock
    ctx.fillStyle = wColor;
    ctx.fillRect(8, -3, 18, 2);         // top barrel
    ctx.fillRect(8, 1, 18, 2);          // bottom barrel
    ctx.fillStyle = '#1a1a1a';
    ctx.fillRect(8, -1, 18, 1);         // gap
  } else if (p.weapon === 'burst') {
    // Burst — tri-barrel rifle, blue accents
    ctx.fillStyle = '#101820';
    ctx.fillRect(2, -3, 5, 6);          // stock
    ctx.fillStyle = '#1a1a22';
    ctx.fillRect(7, -3, 16, 6);         // receiver body
    // three thin barrels
    ctx.fillStyle = wColor;
    ctx.fillRect(7, -3, 20, 1);         // top barrel
    ctx.fillRect(7, -0.5, 20, 1);       // mid barrel
    ctx.fillRect(7, 2, 20, 1);          // bottom barrel
    // glowing muzzles
    ctx.fillStyle = wColor;
    ctx.shadowColor = wColor; ctx.shadowBlur = 3;
    ctx.fillRect(26, -3, 2, 1);
    ctx.fillRect(26, -0.5, 2, 1);
    ctx.fillRect(26, 2, 2, 1);
    ctx.shadowBlur = 0;
    // top sight
    ctx.fillStyle = '#3a3a3a';
    ctx.fillRect(11, -4, 6, 1);
  } else if (p.weapon === 'rifle' || p.weapon === 'phantom') {
    // long precision rifle with scope
    ctx.fillStyle = '#181a20';
    ctx.fillRect(2, -2, 6, 5);
    ctx.fillStyle = wColor;
    ctx.fillRect(8, -1, 22, 2);
    ctx.fillStyle = '#0a0a0a';
    ctx.fillRect(10, -4, 6, 2);
    ctx.fillStyle = '#80c0ff';
    ctx.fillRect(11, -3.5, 4, 0.5);
  } else if (p.weapon === 'ripper') {
    // Ripper — fast-firing rifle with red barrel vents
    ctx.fillStyle = '#181a20';
    ctx.fillRect(2, -2, 6, 5);
    ctx.fillStyle = '#1a1a1a';
    ctx.fillRect(8, -2, 18, 4);
    ctx.fillStyle = wColor;
    ctx.fillRect(8, -1, 18, 2);
    // vented barrel slots
    ctx.fillStyle = '#000';
    ctx.fillRect(12, -1.5, 1, 3);
    ctx.fillRect(15, -1.5, 1, 3);
    ctx.fillRect(18, -1.5, 1, 3);
    ctx.fillRect(21, -1.5, 1, 3);
    // muzzle break
    ctx.fillStyle = wColor;
    ctx.fillRect(26, -2, 4, 4);
  } else if (p.weapon === 'laser2') {
    // Pulse laser — wider emitter, chunkier
    ctx.fillStyle = '#181818';
    ctx.fillRect(2, -3, 6, 6);
    ctx.fillStyle = '#2a2a2a';
    ctx.fillRect(8, -3, 14, 6);
    ctx.fillStyle = '#0a0a0a';
    ctx.fillRect(8, -1, 14, 0.5);
    ctx.fillRect(8, 0.5, 14, 0.5);
    // wide emitter ring
    ctx.fillStyle = wColor;
    ctx.shadowColor = wColor; ctx.shadowBlur = 4;
    ctx.fillRect(22, -2, 3, 4);
    ctx.shadowBlur = 0;
    // top vent
    ctx.fillStyle = '#3a3a3a';
    ctx.fillRect(10, -4, 8, 1);
  } else if (p.weapon === 'blade') {
    // slim blade with hilt
    ctx.fillStyle = '#3a3028';
    ctx.fillRect(2, -2, 6, 4);          // hilt
    ctx.fillStyle = '#5a4830';
    ctx.fillRect(7, -3, 2, 6);          // crossguard
    ctx.fillStyle = wColor;
    ctx.fillRect(9, -1, 22, 2);         // blade
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.fillRect(9, -1, 22, 0.5);       // edge gleam
  } else if (p.weapon === 'katana') {
    // long curved blade
    ctx.fillStyle = '#0a0a0a';
    ctx.fillRect(2, -2, 7, 4);          // wrapped hilt
    ctx.fillStyle = '#e03a30';
    ctx.fillRect(2, -1.5, 7, 0.5);
    ctx.fillRect(2, 1, 7, 0.5);
    ctx.fillStyle = '#2a0810';
    ctx.fillRect(8, -3, 2, 6);          // tsuba
    ctx.fillStyle = wColor;
    ctx.fillRect(10, -1, 26, 2);
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.fillRect(10, -1, 26, 0.5);
  } else if (p.weapon === 'vortex') {
    // Vortex — sleek teal high-RPM AR, vented barrel
    ctx.fillStyle = '#101820';
    ctx.fillRect(2, -2, 5, 5);          // stock
    ctx.fillStyle = '#1a2228';
    ctx.fillRect(7, -3, 16, 6);         // receiver
    ctx.fillStyle = wColor;
    ctx.fillRect(7, -1, 22, 2);         // barrel
    // cooling vents (3)
    ctx.fillStyle = '#000';
    ctx.fillRect(11, -2, 1, 4);
    ctx.fillRect(15, -2, 1, 4);
    ctx.fillRect(19, -2, 1, 4);
    // glowing muzzle tip
    ctx.fillStyle = wColor;
    ctx.fillRect(27, -1, 3, 2);
    // top rail
    ctx.fillStyle = '#3a3a3a';
    ctx.fillRect(10, -4, 10, 1);
  } else if (p.weapon === 'shredder') {
    ctx.fillStyle = '#181a20';
    ctx.fillRect(2, -3, 6, 6);
    ctx.fillStyle = '#1a1a1a';
    ctx.fillRect(8, -3, 16, 6);
    ctx.fillStyle = wColor;
    ctx.fillRect(8, -2, 22, 1);
    ctx.fillRect(8, 1, 22, 1);
    ctx.fillStyle = '#000';
    ctx.fillRect(8, -1, 22, 2);
    ctx.fillStyle = wColor;
    ctx.fillRect(28, -3, 4, 6);
    ctx.fillStyle = '#3a3a3a';
    ctx.fillRect(10, -4, 12, 1);
  } else if (p.weapon === 'stinger') {
    // Stinger — purple precision rifle, sleek + slim
    ctx.fillStyle = '#181020';
    ctx.fillRect(2, -2, 5, 4);          // stock
    ctx.fillStyle = '#1a1a22';
    ctx.fillRect(7, -2, 18, 4);         // body
    ctx.fillStyle = wColor;
    ctx.fillRect(7, -1, 22, 2);         // barrel (purple line)
    ctx.shadowColor = wColor; ctx.shadowBlur = 3;
    ctx.fillRect(25, -0.5, 4, 1);       // glowing muzzle
    ctx.shadowBlur = 0;
    // scope
    ctx.fillStyle = '#0a0a0a';
    ctx.fillRect(10, -4, 5, 2);
    ctx.fillStyle = '#a040e0';
    ctx.fillRect(11, -3.5, 3, 0.5);     // scope lens (purple)
  } else if (p.weapon === 'sniper' || p.weapon === 'sniperx' || p.weapon === 'marksman') {
    // Sniper / Sniper X — long barrel, big scope, teal/cyan accents (wColor differs per variant)
    ctx.fillStyle = '#0a1014';
    ctx.fillRect(0, -2, 6, 4);          // stock (longer)
    ctx.fillStyle = '#1a1e26';
    ctx.fillRect(6, -2, 10, 4);         // receiver
    ctx.fillStyle = wColor;
    ctx.fillRect(14, -0.5, 22, 1);      // very long barrel
    // Big scope
    ctx.fillStyle = '#0a0a0a';
    ctx.fillRect(9, -5, 10, 3);
    ctx.fillStyle = wColor;
    ctx.shadowColor = wColor; ctx.shadowBlur = 3;
    ctx.fillRect(11, -4, 6, 1);          // scope lens
    ctx.shadowBlur = 0;
    // Bipod
    ctx.fillStyle = '#3a3a3a';
    ctx.fillRect(22, 1, 1, 3);
    ctx.fillRect(26, 1, 1, 3);
    // Muzzle break
    ctx.fillStyle = '#2a2a2a';
    ctx.fillRect(34, -2, 4, 4);
  } else if (p.weapon === 'nunchaku') {
    // Nunchaku — twin sticks linked by chain
    ctx.fillStyle = '#5a2818';
    ctx.fillRect(2, -1, 9, 3);          // grip stick
    ctx.fillStyle = '#3a1810';
    ctx.fillRect(2, -1, 9, 0.5);
    // chain links
    ctx.fillStyle = '#9a9a9a';
    for (let i = 0; i < 6; i++) ctx.fillRect(12 + i * 2, -0.5, 1, 1);
    // swung stick
    ctx.fillStyle = '#5a2818';
    ctx.fillRect(24, -1, 9, 3);
    ctx.fillStyle = '#e03a30';
    ctx.fillRect(33, -0.5, 1, 2);       // red tip cap
  } else if (p.weapon === 'mace') {
    // Mace — heavy spiked head on shaft
    ctx.fillStyle = '#1a1a1a';
    ctx.fillRect(2, -1, 6, 3);          // wrapped grip
    ctx.fillStyle = '#9a9a9a';
    ctx.fillRect(8, -0.5, 18, 2);       // shaft
    ctx.fillStyle = '#5a5a5a';
    ctx.fillRect(8, -0.5, 18, 0.5);
    // head (spiked ball)
    ctx.fillStyle = '#7a7a7a';
    ctx.beginPath(); ctx.arc(30, 0.5, 6, 0, Math.PI*2); ctx.fill();
    ctx.fillStyle = '#5a5a5a';
    ctx.beginPath(); ctx.arc(30, 0.5, 6, 0, Math.PI*2); ctx.stroke();
    // spikes
    ctx.fillStyle = '#c0c0c0';
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2;
      const sx = 30 + Math.cos(ang) * 6;
      const sy = 0.5 + Math.sin(ang) * 6;
      ctx.fillRect(sx - 0.5, sy - 0.5, 1.5, 1.5);
    }
  } else if (p.weapon === 'laser') {
    // Laser rifle — slim, red emitter, twin prongs
    ctx.fillStyle = '#181818';
    ctx.fillRect(2, -2, 6, 5);          // grip
    ctx.fillStyle = '#2a2a2a';
    ctx.fillRect(8, -2, 18, 4);         // body
    ctx.fillStyle = '#0a0a0a';
    ctx.fillRect(8, -1, 18, 0.5);
    ctx.fillRect(8, 2, 18, 0.5);
    // emitter prongs
    ctx.fillStyle = '#e03a30';
    ctx.shadowColor = '#e03a30'; ctx.shadowBlur = 6;
    ctx.fillRect(26, -2, 2, 1);
    ctx.fillRect(26, 1, 2, 1);
    ctx.shadowBlur = 0;
  } else if (p.weapon === 'rodgun') {
    // Rod gun — heavy boxy launcher
    ctx.fillStyle = '#1a1a1a';
    ctx.fillRect(0, -3, 6, 7);          // shoulder stock
    ctx.fillStyle = '#3a3a3a';
    ctx.fillRect(6, -4, 16, 8);         // bulky body
    ctx.fillStyle = '#0a0a0a';
    ctx.fillRect(6, -4, 16, 1);
    ctx.fillRect(6, 3, 16, 1);
    // barrel
    ctx.fillStyle = '#5a5a5a';
    ctx.fillRect(22, -2, 8, 4);
    // exposed rod tip
    ctx.fillStyle = '#c8c8c8';
    ctx.fillRect(30, -1, 4, 2);
  } else if (p.weapon === 'flak') {
    // Flak — chunky drum-fed spammer
    ctx.fillStyle = '#1a1a1a'; ctx.fillRect(0, -3, 6, 6);     // stock
    ctx.fillStyle = '#3a3a3a'; ctx.fillRect(5, -4, 13, 8);    // body
    ctx.fillStyle = '#e07040'; ctx.beginPath(); ctx.arc(9, 4, 3.5, 0, Math.PI*2); ctx.fill(); // drum mag
    ctx.fillStyle = '#5a5a5a'; ctx.fillRect(18, -2, 12, 4);   // wide barrel
    ctx.fillStyle = '#888';    ctx.fillRect(28, -2.5, 3, 5);  // muzzle
  } else {
    // generic sidearm fallback (any weapon without a dedicated sprite)
    ctx.fillStyle = '#2a2a2a'; ctx.fillRect(0, -2, 18, 4);
    ctx.fillStyle = '#5a5a5a'; ctx.fillRect(14, -1.5, 8, 3);
  }
  ctx.restore();

  ctx.fillStyle = p.id === myId ? '#ffe060' : '#c0c8d8';
  ctx.font = '8px Courier New'; ctx.textAlign = 'center';
  ctx.fillText(p.name, a.x, a.y - 24);
  if (p.squadName) {
    ctx.fillStyle = '#80c0ff'; ctx.font = '7px Courier New';
    ctx.fillText('◆ ' + p.squadName, a.x, a.y - 32);
  }
  // Bounty indicator — red WANTED badge with amount above wanted players
  if (p.bountyValue > 0) {
    const pulse = 0.7 + 0.3 * Math.sin(Date.now() / 200);
    ctx.fillStyle = `rgba(224, 58, 48, ${pulse})`;
    ctx.font = 'bold 9px Courier New';
    ctx.fillText(`⚠ ⌬${p.bountyValue}`, a.x, a.y - 40);
  }

  const showHP = (Date.now() - p.lastHitTime) < C.HPBAR_VISIBLE_DURATION * 1000 || (p.role === 'fighter');
  if (showHP && p.alive) {
    ctx.fillStyle = '#000'; ctx.fillRect(a.x - 12, a.y + 16, 24, 3);
    ctx.fillStyle = p.hp / p.maxHP > 0.5 ? '#80c060' : (p.hp / p.maxHP > 0.25 ? '#d8a040' : '#d04040');
    ctx.fillRect(a.x - 11, a.y + 17, 22 * (p.hp / p.maxHP), 1);
  }

  if (p.chatBubble) {
    ctx.font = '8px Courier New'; ctx.textAlign = 'center';
    const w = ctx.measureText(p.chatBubble).width + 10;
    ctx.fillStyle = 'rgba(20,24,32,.92)';
    ctx.fillRect(a.x - w/2, a.y - 48, w, 14);
    ctx.fillStyle = '#d0d8e8';
    ctx.fillText(p.chatBubble, a.x, a.y - 38);
  }
  if (!p.alive) {
    ctx.fillStyle = 'rgba(120,20,20,0.4)';
    ctx.beginPath(); ctx.arc(a.x, a.y, 16, 0, Math.PI*2); ctx.fill();
  }
  ctx.restore();
}

function _drawVehicle(v) {
  const a = worldToScreen(v.x, v.y);
  const t = Date.now() / 100;
  // Vehicle angle = its own (movement-direction-based), not rider's aim
  const ang = v.angle || 0;
  const rider = v.riderId ? snapshot.players.find(pp => pp.id === v.riderId) : null;
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.beginPath(); ctx.ellipse(a.x, a.y + 22, 24, 6, 0, 0, Math.PI*2); ctx.fill();

  ctx.translate(a.x, a.y);
  ctx.rotate(ang);

  // ── TWIN SKI RUNNERS ──
  ctx.fillStyle = '#1a1a1a';
  ctx.fillRect(8, -14, 22, 5);
  ctx.fillRect(8, 9, 22, 5);
  ctx.beginPath();
  ctx.moveTo(30, -14); ctx.lineTo(38, -16); ctx.lineTo(38, -9); ctx.lineTo(30, -9); ctx.closePath(); ctx.fill();
  ctx.beginPath();
  ctx.moveTo(30, 9); ctx.lineTo(38, 7); ctx.lineTo(38, 14); ctx.lineTo(30, 14); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#0a0a0a';
  ctx.fillRect(8, -14, 22, 1);
  ctx.fillRect(8, 13, 22, 1);
  ctx.fillStyle = '#3a3a3a';
  ctx.fillRect(10, -12, 18, 1);
  ctx.fillRect(10, 11, 18, 1);

  // ── REAR TRACK ──
  ctx.fillStyle = '#0a0a0a';
  ctx.fillRect(-26, -11, 20, 22);
  const tg = ctx.createLinearGradient(-26, -11, -6, 11);
  tg.addColorStop(0, '#3a3a3a'); tg.addColorStop(1, '#0a0a0a');
  ctx.fillStyle = tg;
  ctx.fillRect(-25, -10, 18, 20);
  ctx.fillStyle = '#1a1a1a';
  const grooveOff = rider ? (t * 0.8) % 4 : 0;
  for (let gx = -24 + grooveOff; gx < -7; gx += 3) ctx.fillRect(gx, -10, 1, 20);
  ctx.fillStyle = '#5a5a5a';
  ctx.fillRect(-25, -2, 18, 1);

  // ── MAIN HULL ──
  const hullG = ctx.createLinearGradient(0, -7, 0, 9);
  hullG.addColorStop(0, '#7a7a7a');
  hullG.addColorStop(0.4, '#4a4a4a');
  hullG.addColorStop(1, '#1a1a1a');
  ctx.fillStyle = hullG;
  ctx.fillRect(-8, -9, 22, 18);
  ctx.fillStyle = '#5a5a5a';
  ctx.fillRect(-8, -9, 22, 1);
  ctx.fillStyle = 'rgba(120,120,120,0.5)';
  ctx.fillRect(-8, -6, 22, 0.5);
  ctx.fillRect(-8, -3, 22, 0.5);
  ctx.fillRect(-8, 0, 22, 0.5);
  ctx.fillRect(-8, 3, 22, 0.5);
  ctx.fillStyle = '#000';
  ctx.fillRect(-8, 8, 22, 1);

  // ── TALL SEAT ──
  ctx.fillStyle = '#000';
  ctx.fillRect(-6, -5, 8, 10);
  ctx.fillStyle = '#1a1a1a';
  ctx.fillRect(-5, -5, 7, 10);
  ctx.fillStyle = '#2a2a2a';
  ctx.fillRect(-5, -5, 7, 1);
  ctx.fillStyle = '#3a3a3a';
  ctx.fillRect(-5, 0, 7, 0.5);

  // ── HANDLEBARS (steel, no red) ──
  ctx.fillStyle = '#0a0a0a';
  ctx.fillRect(8, -10, 2, 4);
  ctx.fillRect(8, 6, 2, 4);
  ctx.fillStyle = rider ? '#5a5a5a' : '#3a3a3a';
  ctx.fillRect(6, -12, 6, 2);
  ctx.fillRect(6, 10, 6, 2);

  // ── DASHBOARD ──
  ctx.fillStyle = '#0a0a0a';
  ctx.fillRect(10, -3, 4, 6);
  ctx.fillStyle = rider ? '#d0d0d0' : '#1a1a1a';
  ctx.fillRect(11, -2, 2, 1);
  ctx.fillRect(11, 1, 2, 1);

  // ── HEADLIGHT (white) ──
  ctx.fillStyle = '#0a0a0a';
  ctx.fillRect(14, -3, 6, 6);
  ctx.fillStyle = rider ? '#e0e0e0' : '#5a5a5a';
  if (rider) { ctx.shadowColor = '#fff'; ctx.shadowBlur = 6; }
  ctx.fillRect(15, -2, 4, 4);
  ctx.shadowBlur = 0;

  // ── EXHAUST PORT ──
  ctx.fillStyle = '#1a1a1a';
  ctx.fillRect(-28, -3, 2, 6);
  if (rider) {
    const trail = Math.random() * 4 + 5;
    ctx.fillStyle = 'rgba(140,140,140,0.4)';
    ctx.beginPath();
    ctx.moveTo(-28, -3);
    ctx.lineTo(-28 - trail, -1);
    ctx.lineTo(-28 - trail, 3);
    ctx.lineTo(-28, 3);
    ctx.closePath(); ctx.fill();
  }

  ctx.restore();

  if (rider) {
    ctx.fillStyle = '#e0e0e0'; ctx.font = 'bold 7px Courier New'; ctx.textAlign = 'center';
    ctx.fillText('▲ ' + rider.name, a.x, a.y - 22);
  } else {
    ctx.fillStyle = '#a0a0a0'; ctx.font = '7px Courier New'; ctx.textAlign = 'center';
    ctx.fillText('press E', a.x, a.y - 22);
  }
}

function _drawBullets() {
  for (const b of snapshot.bullets) {
    if (!_visible(b.x, b.y, 30)) continue;
    const a = worldToScreen(b.x, b.y);
    const w = C.WEAPONS[b.weapon];
    const color = w?.color || '#e0e0e0';
    const style = w?.bulletStyle || 'standard';
    const ang = Math.atan2(b.vy || 0, b.vx || 1);
    ctx.save();
    if (style === 'beam') {
      // Laser — long thin red beam with bright core + glow
      ctx.translate(a.x, a.y);
      ctx.rotate(ang);
      ctx.shadowColor = '#ff4040'; ctx.shadowBlur = 12;
      ctx.fillStyle = '#ff4040'; ctx.fillRect(-14, -1, 28, 2);
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#fff'; ctx.fillRect(-14, -0.5, 28, 1);
    } else if (style === 'rod') {
      // Rod gun — long metal rod
      ctx.translate(a.x, a.y);
      ctx.rotate(ang);
      ctx.fillStyle = '#0a0a0a'; ctx.fillRect(-12, -2, 24, 4); // outline
      const g = ctx.createLinearGradient(0, -2, 0, 2);
      g.addColorStop(0, '#c8c8c8'); g.addColorStop(0.5, '#888'); g.addColorStop(1, '#3a3a3a');
      ctx.fillStyle = g; ctx.fillRect(-11, -1.5, 22, 3);
      ctx.fillStyle = '#e0e0e0'; ctx.fillRect(-11, -1.5, 22, 0.5);
    } else if (style === 'xglow') {
      // Flak — geometric X with gray glow
      ctx.translate(a.x, a.y);
      ctx.rotate(ang + Math.PI/4);
      ctx.shadowColor = '#c8c8d0'; ctx.shadowBlur = 9;
      ctx.strokeStyle = '#cfcfd6'; ctx.lineWidth = 2; ctx.lineCap = 'round';
      const r = 4.2;
      ctx.beginPath();
      ctx.moveTo(-r, 0); ctx.lineTo(r, 0);
      ctx.moveTo(0, -r); ctx.lineTo(0, r);
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(-r, 0); ctx.lineTo(r, 0);
      ctx.moveTo(0, -r); ctx.lineTo(0, r);
      ctx.stroke();
    } else if (style === 'pulse') {
      // Pulse laser — round energy ball with bright core + dual trail
      ctx.translate(a.x, a.y);
      ctx.rotate(ang);
      // outer glow
      ctx.shadowColor = color; ctx.shadowBlur = 10;
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.arc(0, 0, 5, 0, Math.PI*2); ctx.fill();
      ctx.shadowBlur = 0;
      // bright core
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(0, 0, 2, 0, Math.PI*2); ctx.fill();
      // trail
      ctx.fillStyle = `${color}80`;
      ctx.fillRect(-8, -1, 8, 2);
    } else if (style === 'sharp') {
      // Rifle — sharp pointed bullet with trail
      ctx.translate(a.x, a.y);
      ctx.rotate(ang);
      ctx.fillStyle = 'rgba(208,208,208,0.4)';
      ctx.fillRect(-10, -0.5, 6, 1);
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(-4, -1.5); ctx.lineTo(3, 0); ctx.lineTo(-4, 1.5);
      ctx.closePath(); ctx.fill();
    } else if (style === 'tracer') {
      // SMG — small with subtle trail
      ctx.translate(a.x, a.y);
      ctx.rotate(ang);
      ctx.fillStyle = 'rgba(184,184,184,0.35)';
      ctx.fillRect(-6, -0.5, 4, 1);
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.arc(0, 0, 2.5, 0, Math.PI*2); ctx.fill();
    } else if (style === 'pellet') {
      // Shotgun — small dark pellet
      ctx.fillStyle = '#1a1a1a';
      ctx.beginPath(); ctx.arc(a.x, a.y, 3, 0, Math.PI*2); ctx.fill();
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.arc(a.x, a.y, 2, 0, Math.PI*2); ctx.fill();
    } else {
      // standard — pistol round
      ctx.fillStyle = '#1a1a1a';
      ctx.beginPath(); ctx.arc(a.x, a.y, C.BULLET_RADIUS + 0.5, 0, Math.PI*2); ctx.fill();
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.arc(a.x, a.y, C.BULLET_RADIUS - 0.5, 0, Math.PI*2); ctx.fill();
    }
    ctx.restore();
  }
}
function _drawEffects(dt) {
  for (let i = effects.length-1; i >= 0; i--) {
    const e = effects[i]; e.t -= dt;
    if (e.t <= 0) { effects.splice(i,1); continue; }
    const a = worldToScreen(e.x, e.y);
    ctx.globalAlpha = Math.max(0, e.t / e.tMax);
    ctx.fillStyle = e.color || '#ff8040';
    ctx.beginPath(); ctx.arc(a.x, a.y, (e.r || 8) * (1 + (1-e.t/e.tMax)*0.6), 0, Math.PI*2); ctx.fill();
    ctx.globalAlpha = 1;
  }
}
function _drawSwings(dt) {
  for (let i = swings.length-1; i >= 0; i--) {
    const s = swings[i]; s.t -= dt;
    if (s.t <= 0) { swings.splice(i,1); continue; }
    const a = worldToScreen(s.x, s.y);
    ctx.save();
    ctx.globalAlpha = s.t / 0.18;
    ctx.strokeStyle = '#e0e0ff'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(a.x, a.y, s.range, s.angle - 0.9, s.angle + 0.9); ctx.stroke();
    ctx.restore();
  }
}
function _drawFloats(dt) {
  for (let i = floats.length-1; i >= 0; i--) {
    const f = floats[i]; f.t -= dt; f.y -= 30 * dt;
    if (f.t <= 0) { floats.splice(i,1); continue; }
    const a = worldToScreen(f.x, f.y);
    ctx.save();
    ctx.globalAlpha = f.t;
    ctx.fillStyle = f.color || '#fff'; ctx.font = 'bold 11px Courier New'; ctx.textAlign = 'center';
    ctx.fillText(f.text, a.x, a.y);
    ctx.restore();
  }
}
function _drawCursor() {
  if (!mouse.x && !mouse.y) return;
  ctx.strokeStyle = '#ffe06080'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(mouse.x-8, mouse.y); ctx.lineTo(mouse.x+8, mouse.y);
  ctx.moveTo(mouse.x, mouse.y-8); ctx.lineTo(mouse.x, mouse.y+8); ctx.stroke();
}

// ─── Event handlers ────────────────────────────────────────
function _onHit({targetId, damage, bx, by, weapon}) {
  effects.push({x:bx, y:by, t:0.3, tMax:0.3, r:8, color:'#ff8040'});
  floats.push({x:bx, y:by, t:1, text:'-'+damage, color: targetId === myId ? '#ff6060' : '#ffd040'});
}
function _onSwing({x, y, angle, range, ownerId}) {
  swings.push({x, y, angle, range, t:0.18});
}
function _onPkKill({killerName, victimName, victimId, vault}) {
  _pkFeed(`☠ ${killerName} killed ${victimName}`, vault);
  // If the local player is the victim, show a small "got owned" banner at top of screen
  if (victimId === myId || victimName === myName) {
    _showOwnedBanner(killerName);
  }
}
function _showOwnedBanner(killerName) {
  let b = document.getElementById('owned-banner');
  if (!b) {
    b = document.createElement('div');
    b.id = 'owned-banner';
    b.style.cssText = 'position:fixed;top:46px;left:50%;transform:translateX(-50%);z-index:60;font:bold 10px Courier New;letter-spacing:.1em;color:#e03a30;background:rgba(8,10,16,0.88);border:1px solid #e03a30;border-radius:3px;padding:3px 10px;pointer-events:none;text-shadow:0 0 4px rgba(224,58,48,0.5)';
    document.body.appendChild(b);
  }
  b.textContent = `☠ GOT OWNED BY ${killerName.toUpperCase()}`;
  b.style.opacity = '1';
  clearTimeout(b._t);
  b._t = setTimeout(() => { b.style.transition = 'opacity 0.6s'; b.style.opacity = '0'; }, 2600);
}
function _pkFeed(text, vault) {
  const el = document.createElement('div'); el.className = 'pkf' + (vault ? ' vault' : ''); el.textContent = text;
  document.getElementById('pk-feed').appendChild(el);
  setTimeout(() => { el.style.opacity = 0; setTimeout(() => el.remove(), 500); }, 4000);
}
function _elog(text) {
  const el = document.createElement('div'); el.className = 'el'; el.textContent = '· ' + text;
  document.getElementById('elog').appendChild(el);
  setTimeout(() => { el.style.opacity = 0; setTimeout(() => el.remove(), 500); }, 4000);
}
function _miniChat(m) {
  if (m.fromId) return;
  const el = document.createElement('div'); el.className = 'mc';
  el.innerHTML = `<b style="color:${m.accentColor}">${m.name}</b>: ${m.text}`;
  const mc = document.getElementById('mini-chat'); mc.appendChild(el);
  while (mc.children.length > 4) mc.firstChild.remove();
  // DMs persist longer (45s); regular chat clears after 15s
  const isDm = !!(m.pm || m.to);
  const ttl = isDm ? 45000 : 15000;
  setTimeout(() => { el.style.opacity = 0; setTimeout(() => el.remove(), 500); }, ttl);
}

// ─── Chat ─────────────────────────────────────────────────
function _renderChat() {
  const el = document.getElementById('chat-log'); el.innerHTML = '';
  for (const m of chatLog) {
    const d = document.createElement('div'); d.className = 'chat-line';
    d.innerHTML = `<span class="cn" style="color:${m.accentColor||'#aab'}">${m.name}</span>: ${m.text}`;
    el.appendChild(d);
  }
  el.scrollTop = el.scrollHeight;
}
function toggleChat() { document.getElementById('chat-drawer').classList.toggle('open'); }
window.toggleChat = toggleChat;
function _amInSparFight() {
  const me = snapshot.players.find(p => p.id === myId);
  return me && me.role === 'fighter' && me.matchKey;
}
function sendChat() {
  if (_amInSparFight()) { _elog('chat disabled in spar'); return; }
  const i = document.getElementById('chat-inp'); const t = i.value.trim();
  if (t) socket.emit('chat', {text:t});
  i.value = '';
}
function sendQuickChat() {
  if (_amInSparFight()) { _elog('chat disabled in spar'); return; }
  const i = document.getElementById('qc-input'); const t = i.value.trim();
  if (t) socket.emit('chat', {text:t});
  i.value = ''; document.getElementById('quick-chat').style.display = 'none';
}
window.sendChat = sendChat; window.sendQuickChat = sendQuickChat;

document.getElementById('chat-inp').addEventListener('keydown', e => { if (e.key === 'Enter') sendChat(); });
document.getElementById('qc-input').addEventListener('keydown', e => {
  if (e.key === 'Enter') sendQuickChat();
  else if (e.key === 'Escape') document.getElementById('quick-chat').style.display = 'none';
});

// ─── Guide panel ──────────────────────────────────────────
function toggleGuide() {
  const p = document.getElementById('guide-panel');
  p.style.display = p.style.display === 'block' ? 'none' : 'block';
  if (p.style.display === 'block') {
    const el = document.getElementById('guide-lines'); el.innerHTML = '';
    for (const line of C.GUIDE_LINES) {
      const d = document.createElement('div'); d.className = 'gp-line'; d.textContent = '› ' + line;
      el.appendChild(d);
    }
  }
}
window.toggleGuide = toggleGuide;

// ─── Profile ──────────────────────────────────────────────
let profileTargetId = null;
function openProfile(playerId) {
  if (_amInSparFight()) return;
  profileTargetId = playerId;
  const p = snapshot.players.find(x => x.id === playerId); if (!p) return;
  document.getElementById('profile-panel').style.display = 'block';
  _refreshProfile(p);
  document.getElementById('pp-dm-btn').style.display = (playerId !== myId) ? 'block' : 'none';
  document.getElementById('pp-dm-btn').onclick = () => { toggleDM(); _openDmThread(playerId, p.name); };
  const isMe = playerId === myId;
  document.getElementById('pp-bio-edit').style.display = isMe ? 'block' : 'none';
  document.getElementById('pp-customize').style.display = isMe ? 'block' : 'none';
  if (isMe) _buildCustomizeSwatches(p);
}
function _buildCustomizeSwatches(p) {
  const oc = document.getElementById('pp-gear-swatches') || document.getElementById('pp-outfit-swatches');
  if (!oc) return;
  oc.innerHTML = '';
  const wins = p.wins || 0;
  const owned = _ownedCache || [];
  for (const g of C.GEAR_LADDER) {
    // availability: none, win-threshold met, or shop hat owned
    let unlocked = false, lockLabel = '';
    if (g.id === 'none') unlocked = true;
    else if (g.wins !== undefined) { unlocked = wins >= g.wins; lockLabel = g.wins + 'W'; }
    else if (g.shopItem) { unlocked = owned.includes(g.shopItem); lockLabel = 'SHOP'; }
    const isEq = (p.gear || 'none') === g.id;
    const btn = document.createElement('div');
    btn.style.cssText = `padding:4px 8px;background:rgba(14,14,18,.9);border:1.5px solid ${isEq?'#e03a30':unlocked?'#3a3a44':'#1e1e24'};border-radius:3px;font:bold 8px 'Courier New';color:${isEq?'#fff':unlocked?'#c8c8d0':'#4a4a52'};cursor:${unlocked?'pointer':'default'};letter-spacing:.08em`;
    btn.textContent = unlocked ? g.label : `${g.label} · ${lockLabel}`;
    if (unlocked) btn.onclick = (e) => {
      e.preventDefault(); e.stopPropagation();
      socket.emit('updateAppearance', {gear:g.id});
      const meSnap = snapshot.players.find(pp => pp.id === myId);
      if (meSnap) { meSnap.gear = g.id; _buildCustomizeSwatches(meSnap); }
    };
    oc.appendChild(btn);
  }
}
function closeProfile() { document.getElementById('profile-panel').style.display = 'none'; profileTargetId = null; }
window.closeProfile = closeProfile; window.openProfile = openProfile;

function _refreshProfile(p) {
  document.getElementById('pp-name').textContent = p.name;
  document.getElementById('pp-wins').textContent = p.wins;
  document.getElementById('pp-losses').textContent = p.losses;
  document.getElementById('pp-pkkills').textContent = p.pkKills;
  document.getElementById('pp-streak').textContent = p.streak;
  document.getElementById('pp-coins').textContent = p.coins;
  document.getElementById('pp-squad').textContent = p.squadName || '—';
  const m = Math.floor(p.onlineTime / 60), s = p.onlineTime % 60;
  document.getElementById('pp-online').textContent = `${m}m ${s}s`;
  document.getElementById('pp-bio').textContent = p.bio || '— no bio —';
  if (p.id === myId) document.getElementById('pp-bio-edit').value = p.bio || '';
  const c = document.getElementById('pp-canvas').getContext('2d');
  c.clearRect(0,0,48,58); c.save(); c.translate(24,32);
  c.fillStyle = '#26262c'; c.fillRect(-9,0,18,22);
  c.fillStyle = '#e03a30'; c.fillRect(-7,3,4,2);
  c.fillStyle = '#d8b48c';
  c.beginPath(); c.moveTo(-7,-10); c.lineTo(7,-10); c.lineTo(6,-4); c.lineTo(2,1); c.lineTo(-2,1); c.lineTo(-6,-4); c.closePath(); c.fill();
  c.fillStyle = '#141418'; c.fillRect(-8,-13,16,4);
  if (p.gear === 'visor') { c.fillStyle='#e03a30'; c.fillRect(-6,-7,12,1.5); }
  else if (p.gear === 'skimask') { c.fillStyle='#1c1c22'; c.fillRect(-7,-10,14,11); c.fillStyle='#d8d8d8'; c.fillRect(-5,-7,3,2); c.fillRect(2,-7,3,2); }
  else if (p.gear === 'bandana') { c.fillStyle='#1c1c22'; c.fillRect(-6,-5,12,6); c.fillStyle='#e03a30'; c.fillRect(-6,-5,12,1); }
  else if (p.gear === 'beanie') { c.fillStyle='#121216'; c.beginPath(); c.moveTo(-7,-8); c.quadraticCurveTo(0,-17,7,-8); c.closePath(); c.fill(); c.fillStyle='#1c1c22'; c.fillRect(-7,-9,14,2.5); }
  else if (p.gear === 'cap') { c.fillStyle='#1a1a20'; c.fillRect(-7,-13,14,5); c.fillStyle='#101014'; c.fillRect(5,-9,6,2); }
  else if (p.gear === 'beret') { c.fillStyle='#15151a'; c.beginPath(); c.ellipse(-1,-11,8,4,-0.18,0,Math.PI*2); c.fill(); }
  else if (p.gear === 'bucket') { c.fillStyle='#1a1a20'; c.fillRect(-6,-14,12,5); c.fillStyle='#141418'; c.fillRect(-9,-9,18,2.5); }
  else if (p.gear === 'brim') { c.fillStyle='#101014'; c.fillRect(-11,-8,22,2); c.fillStyle='#1a1a20'; c.fillRect(-6,-14,12,6); c.fillStyle='#e03a30'; c.fillRect(-6,-9,12,1); }
  c.restore();
}
function _refreshProfileIfMine(me) {
  if (profileTargetId === myId) {
    _refreshProfile(me);
    _buildCustomizeSwatches(me);
  }
}
document.getElementById('pp-bio-edit').addEventListener('blur', e => {
  socket.emit('updateBio', {bio: e.target.value});
});

// ─── DM ───────────────────────────────────────────────────
function toggleDM() {
  const p = document.getElementById('dm-panel');
  p.style.display = p.style.display === 'flex' ? 'none' : 'flex';
  if (p.style.display === 'flex') {
    document.getElementById('dm-ico').classList.remove('alert');
    document.getElementById('m-dm')?.classList.remove('alert');
    _renderDmTabs();
  }
}
window.toggleDM = toggleDM;
function _openDmThread(otherId, otherName) {
  dmActiveTid = otherId;
  if (!dmThreads[otherId]) dmThreads[otherId] = {name:otherName, msgs:[], unread:false};
  dmThreads[otherId].unread = false;
  _renderDmTabs(); _renderDmThread();
}
function _renderDmTabs() {
  const el = document.getElementById('dm-tabs'); el.innerHTML = '';
  for (const tid in dmThreads) {
    const t = dmThreads[tid];
    const d = document.createElement('div'); d.className = 'dm-tab' + (tid === dmActiveTid ? ' active' : '');
    d.textContent = t.name; if (t.unread) d.innerHTML += '<span class="dmt-dot"></span>';
    d.onclick = () => { dmActiveTid = tid; t.unread = false; _renderDmTabs(); _renderDmThread(); };
    el.appendChild(d);
  }
}
function _renderDmThread() {
  const el = document.getElementById('dm-thread'); el.innerHTML = '';
  if (!dmActiveTid || !dmThreads[dmActiveTid]) { el.innerHTML = '<div class="dm-empty">Click a player to start a conversation.</div>'; return; }
  for (const m of dmThreads[dmActiveTid].msgs) {
    const d = document.createElement('div'); d.className = 'dm-msg ' + (m.fromId === myId ? 'mine' : 'theirs');
    d.textContent = m.text;
    el.appendChild(d);
  }
  el.scrollTop = el.scrollHeight;
}
function _onDM(m) {
  const otherId = m.fromId === myId ? m.toId : m.fromId;
  const otherName = m.fromId === myId ? m.toName : m.fromName;
  if (!dmThreads[otherId]) dmThreads[otherId] = {name:otherName, msgs:[], unread:false};
  dmThreads[otherId].msgs.push(m);
  const panelOpen = document.getElementById('dm-panel').style.display === 'flex';
  if (!panelOpen || dmActiveTid !== otherId) {
    if (m.fromId !== myId) {
      dmThreads[otherId].unread = true;
      document.getElementById('dm-ico').classList.add('alert');
      document.getElementById('m-dm')?.classList.add('alert');
    }
  }
  if (panelOpen) { _renderDmTabs(); if (dmActiveTid === otherId) _renderDmThread(); }
}
function sendDM() {
  if (!dmActiveTid) return;
  const i = document.getElementById('dm-input'); const t = i.value.trim();
  if (t) socket.emit('dm', {targetId:dmActiveTid, text:t});
  i.value = '';
}
window.sendDM = sendDM;
document.getElementById('dm-input').addEventListener('keydown', e => { if (e.key === 'Enter') sendDM(); });

// ─── Shop ─────────────────────────────────────────────────
function toggleShop() {
  const p = document.getElementById('shop-panel');
  p.style.display = p.style.display === 'flex' ? 'none' : 'flex';
  if (p.style.display === 'flex') _renderShop();
}
window.toggleShop = toggleShop;
function setShopTab(tab) {
  myShopTab = tab;
  document.querySelectorAll('.shop-tab').forEach(t => t.classList.toggle('active', t.dataset.tab === tab));
  _renderShop();
}
window.setShopTab = setShopTab;
function _renderShop() {
  const me = snapshot.players.find(p => p.id === myId);
  document.getElementById('shop-coins').textContent = me?.coins || 0;
  const el = document.getElementById('shop-items'); el.innerHTML = '';
  const wantType = myShopTab === 'guns' ? 'gun' : 'hat';
  for (const id in C.SHOP_ITEMS) {
    const it = C.SHOP_ITEMS[id];
    if (it.type !== wantType) continue;
    const have = _ownedCache.includes(id);
    const guest = isGuest;
    const isHat = it.type === 'hat';
    const equipped = isHat ? (me?.gear === it.gear) : (me?.weapon === it.weapon);
    const item = document.createElement('div'); item.className = 'shop-item';
    const icon = isHat ? '🎩' : '🔫';
    const swatch = isHat ? '#1a1a20' : (C.WEAPONS[it.weapon]?.color || '#9a9aa8');
    let label, cls = '';
    if (guest)         { label = 'SIGN UP'; }
    else if (equipped) { label = isHat ? 'UNEQUIP' : 'EQUIPPED'; cls = 'equipped'; }
    else if (have)     { label = 'EQUIP';  cls = 'owned'; }
    else               { label = '⌬ ' + it.price; }
    item.innerHTML = `
      <div class="icon" style="background:${swatch}">${icon}</div>
      <div class="name">${it.name}</div>
      <div class="price">${have ? (isHat ? 'HAT' : C.WEAPONS[it.weapon]?.name || 'GUN') : '⌬' + it.price}</div>
      <button class="${cls}" ${guest ? 'disabled' : ''}>${label}</button>`;
    item.querySelector('button').onclick = () => {
      if (guest) return;
      if (!have) { socket.emit('shopBuy', {itemId:id}); return; }
      if (isHat) {
        // toggle gear equip
        socket.emit('updateAppearance', {gear: equipped ? 'none' : it.gear});
        if (me) { me.gear = equipped ? 'none' : it.gear; }
        setTimeout(_renderShop, 60);
      } else {
        inp.weapon = it.weapon;   // select the owned special gun
        setTimeout(_renderShop, 120);
      }
    };
    el.appendChild(item);
  }
}
function _onShopResult(d) {
  if (d.ok) {
    _ownedCache = d.owned;
    _renderShop();
    _elog(`Purchased ${C.SHOP_ITEMS[d.itemId]?.name || 'item'}!`);
  } else {
    alert(d.msg || 'Purchase failed');
  }
}

// ─── Trade table ──────────────────────────────────────────
function openTrade() {
  if (isGuest) { alert('sign up to use trade tables'); return; }
  const p = document.getElementById('trade-panel');
  if (!p) return;
  // populate recipient dropdown from online players (excluding self & bots)
  const sel = document.getElementById('trade-target');
  sel.innerHTML = '';
  const others = (roomInfo.online || []).filter(o => o.id !== myId);
  if (!others.length) {
    const opt = document.createElement('option');
    opt.value = ''; opt.textContent = '— no other players online —';
    sel.appendChild(opt);
  } else {
    for (const o of others) {
      const opt = document.createElement('option');
      opt.value = o.id; opt.textContent = o.name + (o.squadName ? ' ◆ ' + o.squadName : '');
      sel.appendChild(opt);
    }
  }
  document.getElementById('trade-result').textContent = '';
  p.style.display = 'flex';
}
function closeTrade() {
  const p = document.getElementById('trade-panel');
  if (p) p.style.display = 'none';
}
function doTrade() {
  const targetId = document.getElementById('trade-target').value;
  const amount = parseInt(document.getElementById('trade-amount').value, 10);
  if (!targetId) { document.getElementById('trade-result').textContent = 'pick a recipient'; return; }
  if (!amount || amount < 1) { document.getElementById('trade-result').textContent = 'invalid amount'; return; }
  socket.emit('giftCoins', {targetId, amount});
}
function _onTradeResult(d) {
  const el = document.getElementById('trade-result');
  if (el) {
    el.style.color = d.ok ? '#90c0a0' : '#e08060';
    el.textContent = d.msg || (d.ok ? 'sent' : 'failed');
  }
  _elog((d.ok ? '✓ ' : '✗ ') + (d.msg || ''));
}
window.openTrade = openTrade;
window.closeTrade = closeTrade;
window.doTrade = doTrade;

// ─── Squad ────────────────────────────────────────────────
function toggleSquad() {
  const p = document.getElementById('squad-panel');
  p.style.display = p.style.display === 'flex' ? 'none' : 'flex';
  if (p.style.display === 'flex') {
    if (isGuest) {
      document.getElementById('squad-mine').innerHTML = '<div class="squad-section" style="font-size:9px;color:#8a90a0;text-align:center;padding:18px">Sign up to create or join a squad.</div>';
      document.getElementById('squad-list-wrap').innerHTML = '';
    } else socket.emit('squadList');
  }
}
window.toggleSquad = toggleSquad;
function _onSquadList({all, mySquad}) {
  mySquadCache = mySquad;
  const mine = document.getElementById('squad-mine');
  const list = document.getElementById('squad-list-wrap');
  if (mySquad) {
    const holdH = Math.floor(mySquad.vaultHoldSec / 3600);
    const holdM = Math.floor((mySquad.vaultHoldSec % 3600) / 60);
    mine.innerHTML = `
      <div class="squad-section">
        <div style="font-size:11px;color:#80c0ff;letter-spacing:.1em;margin-bottom:7px">◆ ${mySquad.name}</div>
        <div class="sq-row"><span>Members</span><span class="sq-val">${mySquad.members.length} / ${C.SQUAD.MAX_MEMBERS}</span></div>
        <div class="sq-row"><span>Vault Hold</span><span class="sq-val">${holdH}h ${holdM}m / 300h</span></div>
        <div class="sq-row"><span>Hat Unlocked</span><span class="sq-val">${mySquad.hatUnlocked ? 'YES ✦' : 'no'}</span></div>
        <div style="font-size:8px;color:#7a8090;margin:8px 0 4px">SQUAD ID: <span style="color:#a0c0e0;font-family:monospace">${mySquad.id}</span></div>
        <div class="sq-list">
          ${mySquad.members.map(m => `<div class="sq-member"><span>${m.name}</span><span class="${m.online?'online':'offline'}">${m.online?'● online':'○ offline'}</span></div>`).join('')}
        </div>
        <button style="margin-top:8px;width:100%;background:#2a1818;border:1px solid #6a2424;color:#e08080;font:8px 'Courier New';padding:6px;border-radius:2px;cursor:pointer" onclick="leaveSquad()">LEAVE SQUAD</button>
      </div>`;
    list.innerHTML = '';
  } else {
    mine.innerHTML = `
      <div class="squad-section">
        <div style="font-size:9px;color:#80b0d0;letter-spacing:.1em;margin-bottom:6px">CREATE SQUAD (200 ⌬)</div>
        <div class="sq-form">
          <input id="sq-name-input" type="text" maxlength="16" placeholder="Squad name…">
          <button onclick="createSquad()">CREATE</button>
        </div>
      </div>`;
    list.innerHTML = `
      <div class="squad-section">
        <div style="font-size:9px;color:#80b0d0;letter-spacing:.1em;margin-bottom:8px">ALL SQUADS</div>
        <div class="sq-list">
          ${all.length === 0 ? '<div style="font-size:8px;color:#5a6478;font-style:italic;padding:12px;text-align:center">No squads yet. Be the first.</div>' :
            all.map(s => `<div class="sq-item"><span>${s.name} (${s.memberCount}/10)${s.hatUnlocked?' ✦':''}</span><button onclick="joinSquad('${s.id}')">JOIN</button></div>`).join('')}
        </div>
      </div>`;
  }
}
function createSquad() {
  const i = document.getElementById('sq-name-input'); const n = i.value.trim();
  if (n) socket.emit('squadCreate', {name:n});
}
function joinSquad(id) { socket.emit('squadJoin', {squadId:id}); }
function leaveSquad() { if (confirm('Leave your squad?')) socket.emit('squadLeave'); }
window.createSquad = createSquad; window.joinSquad = joinSquad; window.leaveSquad = leaveSquad;
function _onSquadResult(d) {
  if (d.ok) socket.emit('squadList');
  else alert(d.msg || 'Squad action failed');
}

// ─── Job ──────────────────────────────────────────────────
function startJob() {
  document.getElementById('job-panel').style.display = 'flex';
  socket.emit('jobStart');
}
function closeJob() { document.getElementById('job-panel').style.display = 'none'; }
function endJob() { socket.emit('jobEnd'); closeJob(); }
function jobPour(color) { socket.emit('jobPour', {color}); }
window.startJob = startJob; window.closeJob = closeJob; window.endJob = endJob; window.jobPour = jobPour;
function _onJobResult(d) { if (!d.ok && d.msg) { alert(d.msg); closeJob(); } }
function _updateJobUI(me) {
  if (!me.onJob || !me.jobOrder) {
    const open = document.getElementById('job-panel').style.display === 'flex';
    if (open) closeJob();
    return;
  }
  document.getElementById('job-time').textContent = Math.ceil(me.jobOrder.timeLeft);
  document.getElementById('job-earned').textContent = me.jobOrder.coinsEarned || 0;
  const t = me.jobOrder.target, p = me.jobOrder.progress;
  const parts = [];
  for (const c of ['amber','blue','green','red']) {
    if ((t[c]||0) > 0) parts.push(`${p[c]||0}/${t[c]} ${c}`);
  }
  document.getElementById('job-order').textContent = 'Pour: ' + parts.join(', ');
}

// ─── Emote bar ────────────────────────────────────────────
function _buildEmoteBar() {
  const bar = document.getElementById('emote-bar'); bar.innerHTML = '';
  for (const e of C.EMOTES) {
    const b = document.createElement('div'); b.className = 'em-btn';
    b.textContent = e.text;
    b.onclick = () => { socket.emit('emote', {key:e.key}); bar.style.display = 'none'; };
    bar.appendChild(b);
  }
}
_buildEmoteBar();

// ─── Input ────────────────────────────────────────────────
window.addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
  KEY[e.key.toLowerCase()] = true;
  const k = e.key.toLowerCase();
  if (k === 'q') { e.preventDefault(); document.getElementById('quick-chat').style.display = 'flex'; document.getElementById('qc-input').focus(); }
  else if (k === 'y') { e.preventDefault(); const eb = document.getElementById('emote-bar'); eb.style.display = eb.style.display === 'flex' ? 'none' : 'flex'; }
  else if (k === 'r') inp.reload = true;
  else if (k === ' ') { e.preventDefault(); inp.dash = true; }
  else if (k === 'e') { e.preventDefault(); toggleMount(); }
  else if (k === 'f') { e.preventDefault(); tryInteractNPC(); }
  else if (k === 'j') { e.preventDefault(); inp.jetpackToggle = true; }
  else if ((k >= '1' && k <= '9') || k === '0') {
    const i = k === '0' ? 9 : (parseInt(k) - 1);
    const w = C.WEAPON_ORDER[i]; if (w) inp.weapon = w;
  }
  else if (k === 'escape') {
    document.querySelectorAll('.panel').forEach(p => p.style.display = 'none');
    document.getElementById('chat-drawer').classList.remove('open');
    document.getElementById('emote-bar').style.display = 'none';
  }
});
window.addEventListener('keyup', e => {
  KEY[e.key.toLowerCase()] = false;
  if (e.key.toLowerCase() === 'r') inp.reload = false;
  if (e.key === ' ') inp.dash = false;
});

canvas.addEventListener('mousemove', e => { const r = canvas.getBoundingClientRect(); mouse.x = e.clientX - r.left; mouse.y = e.clientY - r.top; });
canvas.addEventListener('mousedown', e => {
  mouse.down = true;
  if (_amInSparFight()) return;
  const r = canvas.getBoundingClientRect();
  const sx = e.clientX - r.left, sy = e.clientY - r.top;
  const w = screenToWorld(sx, sy);
  for (const p of snapshot.players) {
    if (Math.hypot(w.x - p.x, w.y - p.y) < 16 && p.id !== myId) { openProfile(p.id); return; }
  }
  for (const s of (roomInfo.seats || [])) {
    if (Math.hypot(w.x - s.x, w.y - s.y) < 14 && !s.occupied) { socket.emit('sitDown', {seatId:s.id}); return; }
  }
  for (const v of (snapshot.vehicles || [])) {
    if (Math.hypot(w.x - v.x, w.y - v.y) < 22 && !v.riderId) { socket.emit('mountVehicle', {vehicleId:v.id}); return; }
  }
});
canvas.addEventListener('mouseup', () => { mouse.down = false; });
canvas.addEventListener('contextmenu', e => e.preventDefault());

function toggleMount() {
  const me = snapshot.players.find(p => p.id === myId); if (!me) return;
  if (me.vehicleId) { socket.emit('dismountVehicle'); return; }
  let near = null, nd = 60;
  for (const v of snapshot.vehicles || []) {
    if (v.riderId) continue;
    const d = Math.hypot(v.x - me.x, v.y - me.y); if (d < nd) { nd = d; near = v; }
  }
  if (near) socket.emit('mountVehicle', {vehicleId:near.id});
  if (me.inSeat) socket.emit('standUp');
}
window.toggleMount = toggleMount;

// ─── Mobile UI v2 ─────────────────────────────────────────
const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || (window.matchMedia && window.matchMedia('(pointer:coarse)').matches);
let mDir = {dx:0, dy:0}, mFire = {dx:0, dy:0, on:false};

function bindAnalogStick(dpadId, thumbId, target, isFire) {
  const pad = document.getElementById(dpadId);
  const thumb = document.getElementById(thumbId);
  if (!pad) return;
  const max = 34;     // bigger travel for bigger dpad
  const half = 33;    // (96 - 30) / 2
  let touchId = null;
  const reset = () => {
    target.dx = 0; target.dy = 0;
    if (isFire) target.on = false;
    thumb.style.left = half + 'px'; thumb.style.top = half + 'px';
  };
  const update = (t) => {
    const r = pad.getBoundingClientRect();
    const cx = r.left + r.width/2, cy = r.top + r.height/2;
    let dx = t.clientX - cx, dy = t.clientY - cy;
    const m = Math.hypot(dx, dy);
    if (m > max) { dx = dx * max / m; dy = dy * max / m; }
    if (isFire) {
      // Fire dpad: normalize to unit vector — any direction = full aim strength
      const nm = Math.hypot(dx, dy);
      if (nm < 3) { target.dx = 0; target.dy = 0; target.on = false; }
      else { target.dx = dx / nm; target.dy = dy / nm; target.on = true; }
    } else {
      // Move dpad: analog magnitude preserved (light push = slow walk)
      const nm = Math.hypot(dx, dy);
      target.dx = nm < 4 ? 0 : dx / max;
      target.dy = nm < 4 ? 0 : dy / max;
    }
    thumb.style.left = (half + dx) + 'px';
    thumb.style.top = (half + dy) + 'px';
  };
  pad.addEventListener('touchstart', e => {
    e.preventDefault();
    if (touchId !== null) return;
    const t = e.changedTouches[0]; touchId = t.identifier; update(t);
  }, {passive:false});
  pad.addEventListener('touchmove', e => {
    e.preventDefault();
    for (const t of e.changedTouches) if (t.identifier === touchId) { update(t); break; }
  }, {passive:false});
  const end = e => {
    if (e) e.preventDefault();
    for (const t of (e?.changedTouches || [])) {
      if (t.identifier === touchId) { touchId = null; reset(); return; }
    }
    touchId = null; reset();
  };
  pad.addEventListener('touchend', end, {passive:false});
  pad.addEventListener('touchcancel', end);
}

// Weapon button: tap = reload. Swipe outward = show fan picker (4 hotkey weapons).
const HOTKEY_WEAPONS = ['smg', 'rifle', 'shotgun', 'nunchaku'];
function setupWeaponSquare() {
  const sq = document.getElementById('m-weapon');
  if (!sq) return;
  let fan = document.getElementById('m-wpfan');
  if (!fan) { fan = document.createElement('div'); fan.id = 'm-wpfan'; document.body.appendChild(fan); }
  // Build fan items — ALL visible weapons (filters HIDDEN_WEAPONS) + owned special guns
  fan.innerHTML = '';
  const fanIds = [...C.WEAPON_ORDER, ...((C.SHOP_GUNS || []).filter(id => _ownedCache.includes('gun_' + id)))];
  for (const wId of fanIds) {
    if (HIDDEN_WEAPONS.has(wId)) continue;
    const w = C.WEAPONS[wId]; if (!w) continue;
    const item = document.createElement('div');
    item.className = 'm-wpfan-item';
    item.dataset.weapon = wId;
    const isMelee = w.type === 'melee';
    // Icon — colored bar (horizontal for ranged, vertical thin for melee), varies width by weapon
    const widths = {pistol:14, smg:18, shotgun:22, rifle:24, ripper:22, shredder:22, vortex:22, stinger:24, sniper:28, laser:22, katana:0, nunchaku:0};
    const w_px = widths[wId] !== undefined ? widths[wId] : 18;
    const ico = document.createElement('div');
    ico.className = 'ico' + (isMelee ? ' melee' : '');
    ico.style.background = w.color;
    ico.style.boxShadow = `0 0 4px ${w.color}`;
    if (!isMelee) ico.style.width = w_px + 'px';
    const nm = document.createElement('div');
    nm.className = 'nm';
    nm.textContent = w.name.toUpperCase().slice(0, 4);
    item.appendChild(ico); item.appendChild(nm);
    fan.appendChild(item);
  }
  // Position fan grid below the icon (extending down/left so it fits)
  function positionFan() {
    const r = sq.getBoundingClientRect();
    fan.style.top = (r.bottom + 4) + 'px';
    fan.style.right = (window.innerWidth - r.right) + 'px';
  }
  function markEquipped() {
    const me = snapshot.players.find(p => p.id === myId);
    const cur = me ? me.weapon : 'pistol';
    for (const it of fan.children) it.classList.toggle('equipped', it.dataset.weapon === cur);
  }
  function findItemAt(x, y) {
    for (const it of fan.children) {
      const r = it.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return it;
    }
    return null;
  }
  function clearOver() { for (const it of fan.children) it.classList.remove('over'); }
  function closeFan() { fan.classList.remove('show'); clearOver(); }

  let active = false, picking = false, startX = 0, startY = 0, overItem = null, pointerId = null;
  const SWIPE_THRESHOLD = 18;

  const onDown = (e, x, y, id) => {
    if (active) return;
    e.preventDefault();
    active = true; picking = false; overItem = null; pointerId = id;
    startX = x; startY = y;
    sq.classList.add('active');
  };
  const onMove = (e, x, y, id) => {
    if (!active || id !== pointerId) return;
    e.preventDefault();
    const dx = x - startX, dy = y - startY;
    const dist = Math.hypot(dx, dy);
    if (!picking && dist > SWIPE_THRESHOLD) {
      picking = true;
      positionFan();
      markEquipped();
      fan.classList.add('show');
    }
    if (picking) {
      const hit = findItemAt(x, y);
      if (hit !== overItem) {
        clearOver();
        if (hit) hit.classList.add('over');
        overItem = hit;
      }
    }
  };
  const onUp = (e, id) => {
    if (!active || id !== pointerId) return;
    e.preventDefault();
    if (!picking) {
      // pure tap = reload
      inp.reload = true; setTimeout(() => inp.reload = false, 130);
    } else if (overItem) {
      inp.weapon = overItem.dataset.weapon;
    }
    closeFan();
    sq.classList.remove('active');
    active = false; picking = false; overItem = null; pointerId = null;
  };

  // Touch
  sq.addEventListener('touchstart', e => {
    const t = e.changedTouches[0];
    onDown(e, t.clientX, t.clientY, t.identifier);
  }, {passive:false});
  sq.addEventListener('touchmove', e => {
    for (const t of e.changedTouches) {
      if (t.identifier === pointerId) { onMove(e, t.clientX, t.clientY, t.identifier); break; }
    }
  }, {passive:false});
  const touchEnd = e => {
    for (const t of e.changedTouches) {
      if (t.identifier === pointerId) { onUp(e, t.identifier); break; }
    }
  };
  sq.addEventListener('touchend', touchEnd, {passive:false});
  sq.addEventListener('touchcancel', touchEnd);

  // Mouse (desktop)
  sq.addEventListener('mousedown', e => onDown(e, e.clientX, e.clientY, 'mouse'));
  window.addEventListener('mousemove', e => { if (active && pointerId === 'mouse') onMove(e, e.clientX, e.clientY, 'mouse'); });
  window.addEventListener('mouseup',   e => { if (active && pointerId === 'mouse') onUp(e, 'mouse'); });
}

// Grab/interact button: vehicle if near, else NPC interact
function mobileGrab() {
  const me = snapshot.players.find(p => p.id === myId); if (!me) return;
  // Already on vehicle? dismount.
  if (me.vehicleId) { socket.emit('dismountVehicle'); return; }
  // Near vehicle? mount.
  let near = null, nd = 60;
  for (const v of snapshot.vehicles || []) {
    if (v.riderId) continue;
    const d = Math.hypot(v.x - me.x, v.y - me.y);
    if (d < nd) { nd = d; near = v; }
  }
  if (near) { socket.emit('mountVehicle', {vehicleId:near.id}); return; }
  // Else: interact NPC / queue / use whatever proximity prompt is showing
  tryInteractNPC();
}
function mobileDash() { inp.dash = true; setTimeout(() => inp.dash = false, 120); }
function mobileJetpack() { inp.jetpackToggle = true; }
function cycleWeapon() {
  const me = snapshot.players.find(p => p.id === myId); if (!me) return;
  const i = C.WEAPON_ORDER.indexOf(me.weapon);
  inp.weapon = C.WEAPON_ORDER[(i+1) % C.WEAPON_ORDER.length];
}
window.mobileGrab = mobileGrab; window.mobileDash = mobileDash;
window.mobileJetpack = mobileJetpack; window.cycleWeapon = cycleWeapon;

// Chat dock (top-left)
function toggleChatDock() {
  const d = document.getElementById('m-chat-dock');
  d.classList.toggle('show');
  if (d.classList.contains('show')) {
    document.getElementById('m-menu-pop').classList.remove('show');
    refreshChatDock();
    // Clear unread badge
    const b = document.getElementById('m-chat-badge'); if (b) b.style.display = 'none';
  }
}
function refreshChatDock() {
  const list = document.getElementById('m-chat-list'); if (!list) return;
  const recent = chatLog.slice(-20);
  list.innerHTML = recent.map(m => {
    const isPm = m.pm || m.to;
    return `<div class="ml${isPm?' pm':''}"><span style="color:${m.accentColor||'#aab'}">${m.name}</span>: ${m.text}</div>`;
  }).join('');
  list.scrollTop = list.scrollHeight;
}
function sendDockChat() {
  const inp_ = document.getElementById('m-chat-inp'); const t = inp_.value.trim();
  if (t) socket.emit('chat', {text:t});
  inp_.value = '';
  setTimeout(refreshChatDock, 80);
}
window.toggleChatDock = toggleChatDock;
window.sendDockChat = sendDockChat;

// Menu pop (top-left)
function toggleMenuPop() {
  const m = document.getElementById('m-menu-pop');
  m.classList.toggle('show');
  if (m.classList.contains('show')) document.getElementById('m-chat-dock').classList.remove('show');
}
function closeMenuPop() { document.getElementById('m-menu-pop').classList.remove('show'); }
window.toggleMenuPop = toggleMenuPop; window.closeMenuPop = closeMenuPop;

// Desktop also gets the fan gesture (mouse drag on m-weapon)
if (!isMobile) {
  document.getElementById('m-ui').classList.add('desktop-fan');
  setupWeaponSquare();
}

if (isMobile) {
  document.getElementById('m-ui').classList.add('show');
  bindAnalogStick('m-move', 'm-move-thumb', mDir, false);
  bindAnalogStick('m-fire', 'm-fire-thumb', mFire, true);
  setupWeaponSquare();
  // Pinch-to-zoom on canvas
  // True if a touch point falls over any on-screen control (dpads, corner buttons),
  // OR anywhere in the bottom band where the dpads live. The dpads are large and their
  // active drag radius extends well beyond the element box, so we treat the whole lower
  // corners as no-pinch territory to fully kill accidental zoom while steering.
  const _overControl = (touch) => {
    // Bottom ~42% of the screen in the left and right thirds = dpad zones → never pinch.
    const bandTop = window.innerHeight * 0.58;
    if (touch.clientY >= bandTop) {
      const leftZone = touch.clientX <= window.innerWidth * 0.42;
      const rightZone = touch.clientX >= window.innerWidth * 0.58;
      if (leftZone || rightZone) return true;
    }
    const ids = ['m-move', 'm-fire', 'm-weapon', 'm-grab', 'm-chat', 'm-menu', 'm-dash', 'm-jet'];
    for (const id of ids) {
      const el = document.getElementById(id);
      if (!el || el.style.display === 'none') continue;
      const r = el.getBoundingClientRect();
      const m = 60; // generous margin so the dpad's active drag radius is covered
      if (touch.clientX >= r.left - m && touch.clientX <= r.right + m &&
          touch.clientY >= r.top - m && touch.clientY <= r.bottom + m) return true;
    }
    return false;
  };
  canvas.addEventListener('touchstart', e => {
    if (e.touches.length === 2) {
      // If either finger is on a control (dpad/button), this is dpad use, NOT a pinch.
      if (_overControl(e.touches[0]) || _overControl(e.touches[1])) { _pinchActive = false; return; }
      e.preventDefault();
      _pinchActive = true;
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      _pinchStartDist = Math.hypot(dx, dy);
      _pinchStartZoom = targetUserZoom;
    }
  }, {passive:false});
  canvas.addEventListener('touchmove', e => {
    if (_pinchActive && e.touches.length === 2) {
      // abort if a finger drifted onto a control
      if (_overControl(e.touches[0]) || _overControl(e.touches[1])) { _pinchActive = false; return; }
      e.preventDefault();
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      targetUserZoom = Math.max(0.32, Math.min(2.6, _pinchStartZoom * dist / _pinchStartDist));
    }
  }, {passive:false});
  const _endPinch = e => { if (!e.touches || e.touches.length < 2) _pinchActive = false; };
  canvas.addEventListener('touchend', _endPinch, {passive:true});
  canvas.addEventListener('touchcancel', _endPinch, {passive:true});
  // Bind small squares
  const bindTap = (id, fn) => {
    const el = document.getElementById(id); if (!el) return;
    el.addEventListener('click', e => { e.preventDefault(); fn(); });
  };
  bindTap('m-chat', toggleChatDock);
  bindTap('m-menu', toggleMenuPop);
  bindTap('m-grab', mobileGrab);
  bindTap('m-dash', mobileDash);
  bindTap('m-jet',  mobileJetpack);
  // Menu items
  bindTap('mm-shop',    () => { toggleShop();    closeMenuPop(); });
  bindTap('mm-squad',   () => { toggleSquad();   closeMenuPop(); });
  bindTap('mm-dm',      () => { toggleDM();      closeMenuPop(); });
  bindTap('mm-trade',   () => { openTrade();     closeMenuPop(); });
  bindTap('mm-quests',   () => { _openQuests();   closeMenuPop(); });
  bindTap('mm-weapons', () => { _openWeaponPicker(); closeMenuPop(); });
  bindTap('mm-profile', () => { openProfile(myId); closeMenuPop(); });
  bindTap('mm-guide',   () => { toggleGuide();   closeMenuPop(); });
  bindTap('mm-unstick', () => { doUnstick();     closeMenuPop(); });
  bindTap('mm-mute', () => {
    _setMuted(!_audioMuted);
    document.getElementById('mm-mute').textContent = _audioMuted ? '🔇 SOUND: OFF' : '🔊 SOUND: ON';
    if (!_audioMuted) _playCoin();
  });
  // Init label
  const mmMute = document.getElementById('mm-mute');
  if (mmMute) mmMute.textContent = _audioMuted ? '🔇 SOUND: OFF' : '🔊 SOUND: ON';
  bindTap('mm-sens-up', () => {
    MOUSE_SENSITIVITY = Math.min(2.5, MOUSE_SENSITIVITY + 0.1);
    localStorage.setItem('vz_sens', MOUSE_SENSITIVITY);
    _flashSensToast();
  });
  bindTap('mm-sens-down', () => {
    MOUSE_SENSITIVITY = Math.max(0.4, MOUSE_SENSITIVITY - 0.1);
    localStorage.setItem('vz_sens', MOUSE_SENSITIVITY);
    _flashSensToast();
  });
  // Chat dock send
  const ci = document.getElementById('m-chat-inp');
  if (ci) ci.addEventListener('keydown', e => { if (e.key === 'Enter') sendDockChat(); });
  const cs = document.getElementById('m-chat-send'); if (cs) cs.addEventListener('click', sendDockChat);
  // Spar focus/zoom toggle
  const svtBtn = document.getElementById('spar-view-toggle');
  if (svtBtn) svtBtn.addEventListener('click', e => {
    e.preventDefault(); e.stopPropagation();
    _sparFreeZoom = !_sparFreeZoom;
    svtBtn.textContent = _sparFreeZoom ? '⊞ ZOOM' : '⊡ FOCUS';
    if (!_sparFreeZoom) { userZoom = 1.0; targetUserZoom = 1.0; } // reset zoom when locking back
  });
  // Tap outside dock/menu closes them
  document.addEventListener('click', e => {
    if (!e.target.closest('#m-chat-dock') && !e.target.closest('#m-chat')) {
      document.getElementById('m-chat-dock').classList.remove('show');
    }
    if (!e.target.closest('#m-menu-pop') && !e.target.closest('#m-menu')) {
      document.getElementById('m-menu-pop').classList.remove('show');
    }
  });
  // Refresh chat dock when new messages arrive
  setInterval(() => {
    const d = document.getElementById('m-chat-dock');
    if (d && d.classList.contains('show')) refreshChatDock();
  }, 800);
}
function _openQuests() {
  socket.emit('getQuests');
  let p = document.getElementById('m-quests');
  if (p) { p.remove(); return; }
  p = document.createElement('div');
  p.id = 'm-quests';
  p.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.85);z-index:80;display:flex;align-items:center;justify-content:center;padding:30px';
  const box = document.createElement('div');
  box.style.cssText = 'background:rgba(12,16,24,0.98);border:1px solid #3a4458;border-radius:6px;padding:18px;width:100%;max-width:340px;color:#c0d0e0';
  box.innerHTML = `<div style="font:bold 13px Courier New;color:#e0c050;letter-spacing:.1em;margin-bottom:12px">📋 DAILY QUESTS</div><div id="quests-list" style="font:10px Courier New;color:#a0b4c8">Loading…</div><div onclick="document.getElementById('m-quests').remove()" style="margin-top:14px;cursor:pointer;color:#e03a30;font:bold 10px Courier New;text-align:center;letter-spacing:.1em;padding:6px;border:1px solid #3a4458;border-radius:3px">CLOSE</div>`;
  p.appendChild(box);
  document.body.appendChild(p);
}
window._openQuests = _openQuests;

socket && socket.on && socket.on('questsData', d => {
  const list = document.getElementById('quests-list'); if (!list) return;
  if (!d.quests || !d.quests.length) { list.innerHTML = '<div style="opacity:0.6">Sign in to track daily quests (guests excluded).</div>'; return; }
  list.innerHTML = d.quests.map(q => {
    const pct = Math.min(100, Math.round((q.progress / q.target) * 100));
    const done = q.claimed;
    return `<div style="margin-bottom:14px;padding:10px;border:1px solid ${done?'#80e0c0':'#3a4458'};border-radius:4px;background:rgba(20,28,42,0.6)">
      <div style="display:flex;justify-content:space-between;margin-bottom:6px">
        <span style="color:${done?'#80e0c0':'#c0d0e0'};font-weight:bold">${done?'✓ ':''}${q.name}</span>
        <span style="color:#e0c050">+⌬${q.reward}</span>
      </div>
      <div style="display:flex;justify-content:space-between;font-size:9px;opacity:0.75">
        <span>${q.progress} / ${q.target}</span>
        <span>${pct}%</span>
      </div>
      <div style="height:4px;background:#1a2030;border-radius:2px;margin-top:4px;overflow:hidden"><div style="height:100%;width:${pct}%;background:${done?'#80e0c0':'#e03a30'}"></div></div>
    </div>`;
  }).join('');
});

function _openWeaponPicker() {
  let p = document.getElementById('m-wpopup');
  if (p) { p.remove(); return; }
  p = document.createElement('div');
  p.id = 'm-wpopup';
  p.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.85);z-index:80;display:flex;align-items:center;justify-content:center;padding:30px';
  const grid = document.createElement('div');
  grid.style.cssText = 'display:grid;grid-template-columns:repeat(3,1fr);gap:6px;width:100%;max-width:280px';
  const me = snapshot.players.find(pp => pp.id === myId);
  const cur = me ? me.weapon : 'pistol';
  const menuIds = [...C.WEAPON_ORDER, ...((C.SHOP_GUNS || []).filter(id => _ownedCache.includes('gun_' + id)))];
  for (const wId of menuIds) {
    if (HIDDEN_WEAPONS.has(wId)) continue;
    const w = C.WEAPONS[wId]; if (!w) continue;
    const item = document.createElement('div');
    const isEq = wId === cur;
    const special = w.shop;
    item.style.cssText = `background:${isEq?'rgba(224,58,48,0.4)':'rgba(20,28,42,0.92)'};border:1.5px solid ${isEq?'#e03a30':special?'#6a5a2a':'#3a4458'};border-radius:5px;padding:10px 4px;color:#c0d0e0;font:bold 9px 'Courier New';text-align:center;letter-spacing:.06em;cursor:pointer`;
    item.textContent = (special ? '★ ' : '') + w.name.toUpperCase();
    item.addEventListener('click', () => { inp.weapon = wId; p.remove(); });
    grid.appendChild(item);
  }
  // Close button
  const close = document.createElement('div');
  close.style.cssText = 'position:absolute;top:14px;right:14px;color:#a0b4c8;font:14px Courier New;background:rgba(20,28,42,0.92);border:1px solid #3a4458;border-radius:4px;padding:6px 10px;cursor:pointer';
  close.textContent = '✕';
  close.addEventListener('click', () => p.remove());
  p.appendChild(grid);
  p.appendChild(close);
  document.body.appendChild(p);
}
window._openWeaponPicker = _openWeaponPicker;

function _openTour() {
  if (document.getElementById('tour-overlay')) return;
  const o = document.createElement('div');
  o.id = 'tour-overlay';
  o.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.92);z-index:90;display:flex;align-items:center;justify-content:center;padding:24px';
  o.innerHTML = `<div style="background:rgba(12,16,24,0.98);border:1.5px solid #80c8ff;border-radius:6px;padding:22px;width:100%;max-width:380px;color:#c0d0e0">
    <div style="font:bold 14px Courier New;color:#80c8ff;letter-spacing:.12em;margin-bottom:12px">◆ KADE</div>
    <div style="font:11px Courier New;line-height:1.6;margin-bottom:14px;opacity:0.95">
      Oi! New here? Hop on — I'll show you around. Or read the quick version:<br><br>
      <span style="color:#e03a30">● SPAR</span> — queue at the boards up top. 1v1, 2v2, FFA. Winner gets coins.<br><br>
      <span style="color:#e03a30">● PK ZONE</span> — south corridor. Kills earn ⌬100 each.<br><br>
      <span style="color:#e03a30">● VAULT</span> — deep south. Squad up to crack it.<br><br>
      <span style="color:#e03a30">● CONTROLS</span> — WASD move, click shoot, 1-9 weapons, E interact, Space dance, Q chat.<br><br>
      <span style="color:#e03a30">● MOBILE</span> — d-pads bottom corners, tap weapon to reload, swipe-out for weapon picker.
    </div>
    <div onclick="_startVehicleTour()" style="cursor:pointer;background:#e03a30;color:#fff;font:bold 11px Courier New;text-align:center;padding:9px;border-radius:3px;letter-spacing:.1em;margin-bottom:8px">▶ TAKE THE TOUR (ride along)</div>
    <div onclick="_dismissTour()" style="cursor:pointer;background:#80c8ff;color:#000;font:bold 11px Courier New;text-align:center;padding:8px;border-radius:3px;letter-spacing:.12em">SKIP — LET ME PLAY</div>
  </div>`;
  document.body.appendChild(o);
}
function _dismissTour() {
  const el = document.getElementById('tour-overlay'); if (el) el.remove();
  localStorage.setItem('vz_tour_seen','1');
}
window._openTour = _openTour;
window._dismissTour = _dismissTour;

// ── GUIDED VEHICLE TOUR — camera glides through key zones with Kade narrating ──
let _tourState = null;
function _startVehicleTour() {
  _dismissTour();
  const L = C.LOBBY;
  // Waypoints: name, world target, caption. Camera eases between them.
  _tourState = {
    i: 0,
    started: Date.now(),
    stops: [
      {x: L.SPAWN_AREA.x + L.SPAWN_AREA.w/2, y: L.SPAWN_AREA.y, cap: "This is spawn — your safe home base. Nobody can hit you in the green zone."},
      {x: (C.SPAR_ROOMS.arena ? C.SPAR_ROOMS.arena.x + C.SPAR_ROOMS.arena.w/2 : 1560), y: 320, cap: "Up top: the SPAR arenas. Queue at a board, fight, win coins. Skill only."},
      {x: 1560, y: (C.PK ? C.PK.y + C.PK.h/2 : 2200), cap: "South: the PK ZONE. Open combat — every kill pays ⌬100. Watch your streak, it puts a bounty on you."},
      {x: 1560, y: (C.VAULT_ZONE ? C.VAULT_ZONE.y + 120 : 2600), cap: "Deepest south: the VAULT. Squad up, crack it, get paid. High risk."},
      {x: L.SPAWN_AREA.x + L.SPAWN_AREA.w/2, y: L.SPAWN_AREA.y, cap: "That's the loop. Go win. — Kade"},
    ],
    holdMs: 2600,
    stopStart: Date.now(),
  };
  _renderTourCaption();
}
window._startVehicleTour = _startVehicleTour;

function _renderTourCaption() {
  let cap = document.getElementById('tour-caption');
  if (!cap) {
    cap = document.createElement('div');
    cap.id = 'tour-caption';
    cap.style.cssText = 'position:fixed;left:50%;bottom:80px;transform:translateX(-50%);z-index:91;background:rgba(8,10,16,0.95);border:1px solid #80c8ff;border-radius:5px;padding:12px 18px;max-width:480px;width:90%;color:#c0d0e0;font:12px Courier New;line-height:1.5;text-align:center;box-shadow:0 4px 24px rgba(0,0,0,0.6)';
    document.body.appendChild(cap);
    const skip = document.createElement('div');
    skip.id = 'tour-skip-btn';
    skip.textContent = 'SKIP TOUR ✕';
    skip.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:91;background:rgba(8,10,16,0.95);border:1px solid #3a4458;border-radius:4px;padding:8px 12px;color:#80c8ff;font:bold 10px Courier New;cursor:pointer;letter-spacing:.08em';
    skip.onclick = _endVehicleTour;
    document.body.appendChild(skip);
  }
}
function _endVehicleTour() {
  _tourState = null;
  const cap = document.getElementById('tour-caption'); if (cap) cap.remove();
  const skip = document.getElementById('tour-skip-btn'); if (skip) skip.remove();
  localStorage.setItem('vz_tour_seen','1');
}
window._endVehicleTour = _endVehicleTour;

// Advance the tour camera each frame (called from the main loop)
function _updateTour() {
  if (!_tourState) return false;
  const now = Date.now();
  const stop = _tourState.stops[_tourState.i];
  if (!stop) { _endVehicleTour(); return false; }
  // ease camera toward this stop
  const targetCx = stop.x - (canvas.width / cam.scale) / 2;
  const targetCy = stop.y - (canvas.height / cam.scale) / 2;
  cam.x += (targetCx - cam.x) * 0.06;
  cam.y += (targetCy - cam.y) * 0.06;
  // caption
  const cap = document.getElementById('tour-caption');
  if (cap) cap.innerHTML = `<span style="color:#80c8ff;font-weight:bold">KADE</span> — ${stop.cap}`;
  // advance after hold
  if (now - _tourState.stopStart > _tourState.holdMs) {
    _tourState.i++;
    _tourState.stopStart = now;
    if (_tourState.i >= _tourState.stops.length) { _endVehicleTour(); }
  }
  return true; // tour is controlling the camera
}

// Auto-show tour on first session (skip if seen before)
setTimeout(() => {
  if (!localStorage.getItem('vz_tour_seen') && snapshot.players.find(p => p.id === myId)) {
    _openTour();
  }
}, 3500);

// Mini-map — players as dots on a tiny world overview
let _mmCollapsed = false;
let _mmCtx = null;
function _renderMiniMap() {
  if (!_mmCtx) {
    const cv = document.getElementById('mini-map-canvas');
    if (!cv) return;
    _mmCtx = cv.getContext('2d');
    const header = document.getElementById('mini-map-header');
    header.onclick = () => {
      _mmCollapsed = !_mmCollapsed;
      cv.style.display = _mmCollapsed ? 'none' : 'block';
      document.getElementById('mini-map-toggle').textContent = _mmCollapsed ? '▶' : '▼';
    };
  }
  // Always update count (even when collapsed)
  const playerCount = snapshot.players.filter(p => p.role !== 'pk-bot' && p.role !== 'kz-bot' && p.role !== 'vault-bot' && p.role !== 'range-dummy' && !p.botMatch).length;
  document.getElementById('mini-map-count').textContent = playerCount;
  if (_mmCollapsed) return;
  const c = _mmCtx, w = 140, h = 110;
  c.clearRect(0, 0, w, h);
  // BG
  c.fillStyle = '#0a0e16';
  c.fillRect(0, 0, w, h);
  // World scale
  const sx = w / C.WORLD.W, sy = h / C.WORLD.H;
  // Sketch major zones
  const L = C.LOBBY;
  c.fillStyle = 'rgba(80,140,200,0.18)';
  c.fillRect(L.x * sx, L.y * sy, L.w * sx, L.h * sy);
  // Spar row hint (top)
  c.fillStyle = 'rgba(180,180,180,0.10)';
  for (const k in C.SPAR_ROOMS) {
    const r = C.SPAR_ROOMS[k];
    c.fillRect(r.x * sx, r.y * sy, r.w * sx, r.h * sy);
  }
  // PK
  if (C.PK) { c.fillStyle = 'rgba(224,58,48,0.13)'; c.fillRect(C.PK.x * sx, C.PK.y * sy, C.PK.w * sx, C.PK.h * sy); }
  // Vault
  if (C.VAULT_ZONE) { c.fillStyle = 'rgba(255,200,80,0.15)'; c.fillRect(C.VAULT_ZONE.x * sx, C.VAULT_ZONE.y * sy, C.VAULT_ZONE.w * sx, C.VAULT_ZONE.h * sy); }
  // Players (real ones in white; bots dim)
  for (const p of snapshot.players) {
    if (!p.alive) continue;
    const isMe = p.id === myId;
    const isBot = p.role && (p.role === 'pk-bot' || p.role === 'kz-bot' || p.role === 'vault-bot' || p.role === 'range-dummy' || p.botMatch);
    c.fillStyle = isMe ? '#80e0c0' : (isBot ? 'rgba(180,180,180,0.4)' : '#e03a30');
    const px = p.x * sx, py = p.y * sy;
    c.fillRect(px - 1, py - 1, 3, 3);
    if (isMe) {
      // pulse ring around me
      c.strokeStyle = '#80e0c0'; c.lineWidth = 1;
      c.strokeRect(px - 3, py - 3, 6, 6);
    }
  }
}

function _flashSensToast() {
  let t = document.getElementById('sens-toast');
  if (!t) {
    t = document.createElement('div'); t.id = 'sens-toast';
    t.style.cssText = 'position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);background:rgba(10,14,22,.95);border:1px solid #e03a30;color:#fff;font:11px Courier New;padding:8px 16px;border-radius:4px;z-index:80;pointer-events:none;letter-spacing:.1em';
    document.body.appendChild(t);
  }
  t.textContent = 'SENSITIVITY ' + MOUSE_SENSITIVITY.toFixed(2);
  t.style.opacity = '1';
  clearTimeout(_flashSensToast._h);
  _flashSensToast._h = setTimeout(() => { t.style.opacity = '0'; t.style.transition = 'opacity 0.3s'; }, 800);
}

// ─── Settings panel ───────────────────────────────────────
let MOUSE_SENSITIVITY = parseFloat(localStorage.getItem('vz_sens') || '1.0');
function toggleSettingsPanel() {
  const p = document.getElementById('settings-panel');
  p.style.display = p.style.display === 'block' ? 'none' : 'block';
  if (p.style.display === 'block') {
    const slider = document.getElementById('sens-slider');
    slider.value = MOUSE_SENSITIVITY;
    document.getElementById('sens-val').textContent = MOUSE_SENSITIVITY.toFixed(2);
    slider.oninput = (e) => {
      MOUSE_SENSITIVITY = parseFloat(e.target.value);
      document.getElementById('sens-val').textContent = MOUSE_SENSITIVITY.toFixed(2);
      localStorage.setItem('vz_sens', MOUSE_SENSITIVITY);
    };
  }
}
window.toggleSettingsPanel = toggleSettingsPanel;

// ─── Chess ────────────────────────────────────────────────
let chessState = {board:null, turn:'w', last:null};
let chessSelected = null; // {r, c}
let raceState = {state:'idle', queueIds:[], racerIds:[], finishOrder:[], timeLeft:0};
function _wireSocketChessAndRace() {
  if (!socket) return;
  socket.on('chessState', s => { chessState = s; chessSelected = null; _renderChess(); });
  socket.on('raceState', s => { raceState = s; });
  socket.on('warpFlash', () => {
    // Visual flash + reset local prediction (server has teleported us)
    _localPX = null; _localPY = null;
    const flash = document.createElement('div');
    flash.style.cssText = 'position:fixed;inset:0;background:radial-gradient(circle,rgba(224,58,48,0.6),rgba(0,0,0,0));z-index:90;pointer-events:none;transition:opacity 0.6s';
    document.body.appendChild(flash);
    setTimeout(() => flash.style.opacity = '0', 30);
    setTimeout(() => flash.remove(), 700);
  });
}
function toggleChess() {
  const p = document.getElementById('chess-panel');
  p.style.display = p.style.display === 'block' ? 'none' : 'block';
  if (p.style.display === 'block') _renderChess();
}
window.toggleChess = toggleChess;
function chessReset() { if (confirm('Reset the board?')) socket.emit('chessReset'); }
window.chessReset = chessReset;
const CHESS_GLYPHS = {
  'wK':'♔','wQ':'♕','wR':'♖','wB':'♗','wN':'♘','wP':'♙',
  'bK':'♚','bQ':'♛','bR':'♜','bB':'♝','bN':'♞','bP':'♟',
};
function _renderChess() {
  const canvas = document.getElementById('chess-canvas'); if (!canvas) return;
  const c = canvas.getContext('2d');
  const N = 40; // cell size, 8x40 = 320
  c.clearRect(0, 0, 320, 320);
  if (!chessState.board) return;
  // Squares
  for (let r = 0; r < 8; r++) for (let col = 0; col < 8; col++) {
    const dark = (r + col) % 2 === 1;
    c.fillStyle = dark ? '#1a1a1a' : '#2a2a2a';
    c.fillRect(col * N, r * N, N, N);
  }
  // Last move highlight
  if (chessState.last) {
    const { fromR, fromC, toR, toC } = chessState.last;
    c.fillStyle = 'rgba(224,58,48,0.18)';
    c.fillRect(fromC * N, fromR * N, N, N);
    c.fillRect(toC * N, toR * N, N, N);
  }
  // Selection
  if (chessSelected) {
    c.strokeStyle = '#e03a30'; c.lineWidth = 2;
    c.strokeRect(chessSelected.c * N + 1, chessSelected.r * N + 1, N - 2, N - 2);
  }
  // Pieces
  for (let r = 0; r < 8; r++) for (let col = 0; col < 8; col++) {
    const piece = chessState.board[r][col]; if (!piece) continue;
    const isWhite = piece[0] === 'w';
    c.fillStyle = isWhite ? '#e8e8e8' : '#101010';
    c.strokeStyle = isWhite ? '#000' : '#888';
    c.lineWidth = 1;
    c.font = '30px serif';
    c.textAlign = 'center'; c.textBaseline = 'middle';
    const g = CHESS_GLYPHS[piece] || '?';
    c.fillText(g, col * N + N/2, r * N + N/2 + 2);
  }
  // Turn indicator
  const ti = document.getElementById('chess-turn');
  if (ti) ti.textContent = chessState.turn === 'w' ? 'white' : 'black';
}
{
  const canvas = document.getElementById('chess-canvas');
  if (canvas) {
    canvas.addEventListener('click', e => {
      if (!chessState.board) return;
      const rect = canvas.getBoundingClientRect();
      const x = e.clientX - rect.left, y = e.clientY - rect.top;
      const col = Math.floor(x / 40), r = Math.floor(y / 40);
      if (col < 0 || col > 7 || r < 0 || r > 7) return;
      if (!chessSelected) {
        // Select piece if it matches current turn
        const piece = chessState.board[r][col];
        if (piece && piece[0] === chessState.turn) chessSelected = {r, c:col};
      } else {
        if (r === chessSelected.r && col === chessSelected.c) { chessSelected = null; }
        else {
          socket.emit('chessMove', { fromR:chessSelected.r, fromC:chessSelected.c, toR:r, toC:col });
          chessSelected = null;
        }
      }
      _renderChess();
    });
  }
}

// ─── Send input ──────────────────────────────────────────
function _sendInput() {
  const me = snapshot.players.find(p => p.id === myId);
  if (!me) return;
  let dx = 0, dy = 0;
  if (isMobile) { dx = mDir.dx; dy = mDir.dy; }
  else {
    if (KEY['w'] || KEY['arrowup'])    dy -= 1;
    if (KEY['s'] || KEY['arrowdown'])  dy += 1;
    if (KEY['a'] || KEY['arrowleft'])  dx -= 1;
    if (KEY['d'] || KEY['arrowright']) dx += 1;
  }
  const ml = Math.hypot(dx, dy); if (ml > 1) { dx /= ml; dy /= ml; }
  let angle = 0;
  if (isMobile && (mFire.dx || mFire.dy)) angle = Math.atan2(mFire.dy, mFire.dx);
  else {
    // Apply sensitivity: amplify the cursor's offset from screen center before converting to world
    const cx = canvas.width / 2, cy = canvas.height / 2;
    const sx = cx + (mouse.x - cx) * MOUSE_SENSITIVITY;
    const sy = cy + (mouse.y - cy) * MOUSE_SENSITIVITY;
    const w = screenToWorld(sx, sy);
    angle = Math.atan2(w.y - me.y, w.x - me.x);
  }
  let shoot = mouse.down || (isMobile && (mFire.on || mFire.dx || mFire.dy));
  inp.dx = dx; inp.dy = dy; inp.angle = angle; inp.shoot = shoot;
  const now = Date.now();
  if (now - lastInputT > 16) {
    socket.emit('input', inp);
    lastInputT = now;
    inp.weapon = null;
    inp.jetpackToggle = false;
  }
}

// Client-side prediction — local player moves instantly, reconciles with server
function _updateLocalPrediction(me, dt) {
  if (!me) return;
  if (_localPX === null) { _localPX = me.x; _localPY = me.y; return; }
  // If respawned / teleported (big snap shift), reset
  const errX = me.x - _localPX, errY = me.y - _localPY;
  const err = Math.hypot(errX, errY);
  if (err > 60) { _localPX = me.x; _localPY = me.y; return; }
  // Apply input movement client-side (mirror server logic, simplified)
  if (me.alive && !me.inSeat && !me.dancing && !me.vehicleId && !me.dashing && !me.matchKey) {
    let mvx = inp.dx, mvy = inp.dy;
    const ml = Math.hypot(mvx, mvy);
    if (ml > 1) { mvx /= ml; mvy /= ml; }
    let speed = C.PLAYER.speed;
    if (me.jetpackOn) speed *= C.JETPACK.speedMul;
    if (me.raceMode && C.WATER_RACE?.speedMul) speed *= C.WATER_RACE.speedMul;
    _localPX += mvx * speed * dt;
    _localPY += mvy * speed * dt;
  } else if (me.vehicleId || me.dashing || me.matchKey) {
    // Defer to server pos
    _localPX = me.x; _localPY = me.y; return;
  }
  // Smooth reconciliation toward server
  _localPX += errX * 0.20;
  _localPY += errY * 0.20;
}

// ─── Main loop ───────────────────────────────────────────
let lastT = Date.now();
function loop() {
  const now = Date.now();
  const dt = Math.min((now - lastT) / 1000, 0.05);
  lastT = now;
  const me = snapshot.players.find(p => p.id === myId);

  if (!socket || !socket.connected || !myId || !me) { requestAnimationFrame(loop); return; }

  _sendInput();
  // Guided tour takes over the camera if running; otherwise normal follow-cam
  if (!_updateTour()) _updateCamera(me);

  // Clear background first (unscaled)
  ctx.fillStyle = '#06080d';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Build interpolated draw snapshot
  const drawSnap = _interpolatedSnapshot();
  const walls = _getWalls();

  // Apply world-scale transform — spar zoom-in for fighters/spectators
  ctx.save();
  ctx.scale(cam.scale, cam.scale);

  // In a spar, clip everything to the spar room rect. You only ever see INSIDE the spar —
  // a clean, fixed frame (no surrounding world scrolling by), and less overdraw = less lag.
  if (cam.focus && _focusRoom) {
    const r = _focusRoom;
    const cl = worldToScreen(r.x, r.y);
    ctx.beginPath();
    ctx.rect(cl.x, cl.y, r.w, r.h);
    ctx.clip();
  }

  _drawWorld(walls);
  for (const v of drawSnap.vehicles || []) {
    if (_visible(v.x, v.y, 50)) _drawVehicle(v);
  }
  // Real players are ALWAYS drawn (never lazy-loaded); only offscreen bots are culled.
  const drawList = [];
  for (const p of drawSnap.players) {
    const isBot = p.role === 'pk-bot' || p.role === 'kz-bot' || p.role === 'vault-bot' || p.role === 'range-dummy' || p.botMatch;
    if (isBot && !_visible(p.x, p.y, 60)) continue; // cull offscreen bots only
    drawList.push(p);
  }
  drawList.sort((a,b) => a.y - b.y);
  for (const p of drawList) _drawPlayer(p);
  _drawBullets();
  _drawSwings(dt);
  _drawEffects(dt);
  _drawFloats(dt);

  ctx.restore();

  // Cursor stays in screen space (no scale)
  if (!isMobile) _drawCursor();

  requestAnimationFrame(loop);
}
loop();
