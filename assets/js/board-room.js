(function () {
  'use strict';

  var MAXP = 12, HOST_GRACE = 15000, TICK = 100, PACE = 110, CHUNK = 60000, DIGEST = 12000;
  var R = null, busy = false, lastG = null;

  function $(s) { return document.querySelector(s); }
  function ar() { return document.documentElement.lang === 'ar'; }
  function T(en, a) { return ar() ? a : en; }
  function toast(m) { if (window.NXTOAST) window.NXTOAST(m); }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function rid() { return Math.random().toString(36).slice(2, 9); }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function sb() { return window.NXAuth && window.NXAuth.sb; }
  function engine() { return window.NXGN && window.NXGN.board(); }
  function signedIn() { var A = window.NXAuth; return !!(A && A.sb && A.session && A.session.user); }
  function me() {
    var A = window.NXAuth || {}, u = A.session && A.session.user;
    var nm = (A.profile && A.profile.name) || ($('#uname') && $('#uname').textContent) || 'Student';
    return { uid: u ? u.id : '', name: String(nm).slice(0, 24) };
  }

  function newer(a, b) { return !b || a[0] > b[0] || (a[0] === b[0] && a[1] > b[1]); }
  function order(a, b) { return a._o - b._o || (a._i < b._i ? -1 : a._i > b._i ? 1 : 0); }
  function props(p) { var c = {}; Object.keys(p).forEach(function (k) { if (k !== 'bg') c[k] = p[k]; }); return JSON.stringify(c); }
  function copy(o) { return JSON.parse(JSON.stringify(o)); }
  function emptyReg() { return { pages: new Map(), dead: new Map(), clock: 1 }; }
  function stamp() { return [++R.reg.clock, R.key]; }

  function scan() {
    var g = engine();
    if (!g) return [];
    var d = g.net.doc(), reg = R.reg, ops = [], seenP = new Set();
    d.P.forEach(function (p, i) {
      if (!p._i || seenP.has(p._i)) {
        var prev = i ? d.P[i - 1]._o : null, next = null;
        for (var n = i + 1; n < d.P.length; n++) if (d.P[n]._o !== undefined && d.P[n]._i !== p._i) { next = d.P[n]._o; break; }
        p._i = rid();
        p._o = prev === null ? (next === null ? 0 : next - 1) : (next === null ? prev + 1 : (prev + next) / 2);
      }
      seenP.add(p._i);
      var e = reg.pages.get(p._i), sig = props(p);
      if (!e) { e = { v: null, sig: '', bg: undefined, ref: p, items: new Map() }; reg.pages.set(p._i, e); }
      e.ref = p;
      if (e.sig !== sig || e.bg !== p.bg) {
        e.sig = sig; e.bg = p.bg; e.v = stamp();
        reg.dead.delete(p._i);
        ops.push({ t: 'p', p: copy(p), v: e.v });
      }
      var list = d.items[i], owner = new Map(), seen = new Set();
      list.forEach(function (it) { if (it._o > reg.clock) reg.clock = it._o; var x = it._i && e.items.get(it._i); if (x && x.ref === it) owner.set(it._i, it); });
      list.forEach(function (it) {
        if (!it._i || seen.has(it._i) || (owner.has(it._i) && owner.get(it._i) !== it)) { it._i = rid(); it._o = ++reg.clock; }
        seen.add(it._i);
        var x = e.items.get(it._i);
        if (x && x.ref === it) return;
        var v = stamp();
        e.items.set(it._i, { ref: it, v: v });
        reg.dead.delete(p._i + '/' + it._i);
        ops.push({ t: 'i', p: p._i, it: it, v: v });
      });
      e.items.forEach(function (x, id) {
        if (seen.has(id)) return;
        var v = stamp();
        e.items.delete(id);
        reg.dead.set(p._i + '/' + id, v);
        ops.push({ t: 'x', p: p._i, id: id, v: v });
      });
    });
    reg.pages.forEach(function (e, pid) {
      if (seenP.has(pid)) return;
      var v = stamp();
      reg.pages.delete(pid);
      reg.dead.set(pid, v);
      ops.push({ t: 'px', p: pid, v: v });
    });
    return ops;
  }

  function apply(ops) {
    var g = engine();
    if (!g || !ops.length) return;
    var reg = R.reg, dirty = new Map(), structure = false, repaint = false;
    ops.forEach(function (o) {
      reg.clock = Math.max(reg.clock, o.v[0]);
      if (o.t === 'p') {
        var pid = o.p._i, e = reg.pages.get(pid);
        if (!newer(o.v, e ? e.v : reg.dead.get(pid))) return;
        if (!e) {
          e = { ref: copy(o.p), items: new Map() };
          reg.pages.set(pid, e); reg.dead.delete(pid); structure = true;
        } else {
          if (e.ref._o !== o.p._o) structure = true;
          if (e.ref.w !== o.p.w || e.ref.h !== o.p.h) structure = true;
          Object.keys(e.ref).forEach(function (k) { if (!(k in o.p)) delete e.ref[k]; });
          Object.assign(e.ref, copy(o.p)); repaint = true;
        }
        e.v = o.v; e.sig = props(e.ref); e.bg = e.ref.bg;
      } else if (o.t === 'px') {
        var x = reg.pages.get(o.p);
        if (x && (!newer(o.v, x.v) || reg.pages.size < 2)) return;
        if (x) { reg.pages.delete(o.p); structure = true; }
        reg.dead.set(o.p, o.v);
      } else {
        var page = reg.pages.get(o.p);
        if (!page) return;
        var id = o.t === 'i' ? o.it._i : o.id, key = o.p + '/' + id, cur = page.items.get(id);
        if (!newer(o.v, cur ? cur.v : reg.dead.get(key))) return;
        if (o.t === 'i') { page.items.set(id, { ref: o.it, v: o.v }); reg.dead.delete(key); }
        else { page.items.delete(id); reg.dead.set(key, o.v); }
        if (!dirty.has(o.p)) dirty.set(o.p, new Map());
        dirty.get(o.p).set(id, o.t === 'i' ? o.it : null);
      }
    });
    function merge(list, changes) {
      var out = list.filter(function (it) { return !changes.has(it._i); });
      changes.forEach(function (it) { if (it) out.push(it); });
      return out.sort(order);
    }
    dirty.forEach(function (changes, pid) {
      g.net.history(pid, function (a) { return merge(a, changes); });
      g.net.drop(pid, new Set(changes.keys()));
    });
    var d = g.net.doc();
    var lists = new Map();
    d.P.forEach(function (p, i) { lists.set(p._i, d.items[i]); });
    dirty.forEach(function (changes, pid) { lists.set(pid, merge(lists.get(pid) || [], changes)); });
    if (structure) {
      var pages = Array.from(reg.pages.values(), function (e) { return e.ref; }).sort(order);
      g.net.pages(pages, pages.map(function (p) { return lists.get(p._i) || []; }));
    } else {
      dirty.forEach(function (changes, pid) {
        var i = d.P.findIndex(function (p) { return p._i === pid; });
        if (i < 0) return;
        d.items[i] = lists.get(pid);
        g.net.redraw(pid);
      });
      if (repaint) g.net.repaint();
    }
    if (R.role === 'host') g.flush();
  }

  function fullState() {
    var ops = [];
    R.reg.pages.forEach(function (e) {
      ops.push({ t: 'p', p: e.ref, v: e.v });
      Array.from(e.items.values()).sort(function (a, b) { return order(a.ref, b.ref); }).forEach(function (x) {
        ops.push({ t: 'i', p: e.ref._i, it: x.ref, v: x.v });
      });
    });
    return { k: 'state', ops: ops, dead: Array.from(R.reg.dead), clock: R.reg.clock };
  }

  function load(state) {
    var g = engine();
    if (!g) return false;
    var reg = emptyReg(), lists = new Map();
    reg.clock = state.clock;
    reg.dead = new Map(state.dead);
    state.ops.forEach(function (o) {
      if (o.t === 'p') {
        var p = copy(o.p);
        reg.pages.set(p._i, { ref: p, v: o.v, sig: props(p), bg: p.bg, items: new Map() });
        lists.set(p._i, []);
      } else {
        reg.pages.get(o.p).items.set(o.it._i, { ref: o.it, v: o.v });
        lists.get(o.p).push(o.it);
      }
    });
    R.reg = reg;
    var pages = Array.from(reg.pages.values(), function (e) { return e.ref; }).sort(order);
    g.net.reset();
    g.net.pages(pages, pages.map(function (p) { return lists.get(p._i); }));
    g.net.reset();
    return true;
  }

  function resync(state) {
    var theirs = new Map(), gone = new Map(state.dead);
    state.ops.forEach(function (o) { theirs.set(o.t === 'p' ? o.p._i : o.p + '/' + o.it._i, o.v); });
    var removals = state.dead.map(function (d) {
      var k = d[0].split('/');
      return k.length > 1 ? { t: 'x', p: k[0], id: k[1], v: d[1] } : { t: 'px', p: k[0], v: d[1] };
    });
    apply(state.ops.concat(removals));
    var back = fullState().ops.filter(function (o) {
      var k = o.t === 'p' ? o.p._i : o.p + '/' + o.it._i;
      return newer(o.v, theirs.get(k) || gone.get(k));
    });
    R.reg.dead.forEach(function (v, key) {
      if (!theirs.has(key)) return;
      var k = key.split('/');
      back.push(k.length > 1 ? { t: 'x', p: k[0], id: k[1], v: v } : { t: 'px', p: k[0], v: v });
    });
    if (back.length) send({ k: 'ops', ops: back });
  }

  function digest() {
    var sum = 0, n = 0;
    function add(s) {
      var h = 0;
      for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
      sum = (sum + h) | 0; n++;
    }
    R.reg.pages.forEach(function (e, pid) {
      add(pid + e.v);
      e.items.forEach(function (x, id) { add(pid + id + x.v); });
    });
    return n + ':' + sum;
  }

  function send(msg) {
    if (!R) return;
    msg.from = R.key;
    var s = JSON.stringify(msg);
    if (s.length <= CHUNK) { R.out.push(msg); return; }
    var id = rid(), n = Math.ceil(s.length / CHUNK);
    for (var i = 0; i < n; i++) R.out.push({ k: 'c', from: R.key, id: id, i: i, n: n, to: msg.to, d: s.slice(i * CHUNK, (i + 1) * CHUNK) });
  }
  function pump() {
    if (!R || !R.out.length) return;
    try { R.ch.send({ type: 'broadcast', event: 'm', payload: R.out.shift() }); } catch (e) {}
  }

  function sendLive() {
    var g = engine();
    if (!g || R.out.length) return;
    var m = g.net.mine(), it = m.it, msg = null;
    if (it && m.pid) {
      if (R.liveRef !== it) { R.liveRef = it; R.liveId = rid(); R.liveN = 0; R.liveSig = ''; }
      var head = Object.assign({}, it);
      delete head.p;
      var pts = it.p ? it.p.slice(R.liveN) : null, sig = JSON.stringify(head) + (it.p ? it.p.length : '');
      if (sig !== R.liveSig) {
        R.liveSig = sig;
        msg = { k: 'live', pid: m.pid, id: R.liveId, head: head, at: R.liveN, pts: pts };
        if (it.p) R.liveN = it.p.length;
      }
    }
    if (m.las && m.pid) {
      var ls = JSON.stringify(m.las);
      if (ls !== R.lasSig) { R.lasSig = ls; msg = msg || { k: 'live', pid: m.pid }; msg.las = m.las; msg.lc = m.lc; }
    }
    var active = !!(it || m.las);
    if (!active && R.wasLive) msg = { k: 'live', off: 1 };
    R.wasLive = active;
    if (msg) { msg.name = R.name; send(msg); }
  }
  function onLive(m) {
    var g = engine();
    if (!g) return;
    var peers = g.net.peers, q = peers[m.from], old = q && q.pid;
    if (m.off) { delete peers[m.from]; if (old) g.net.paint(old); return; }
    q = peers[m.from] = q || {};
    q.pid = m.pid; q.name = m.name; q.at = Date.now();
    if (m.head) {
      if (q.id !== m.id) { q.id = m.id; q.pts = []; }
      if (m.pts) {
        if (q.pts.length >= m.at) { q.pts.length = m.at; Array.prototype.push.apply(q.pts, m.pts); }
        q.it = q.pts.length ? Object.assign({}, m.head, { p: q.pts }) : null;
      } else q.it = m.head;
    } else q.it = null;
    q.las = m.las || null; q.lc = m.lc || q.lc;
    if (old && old !== q.pid) g.net.paint(old);
    g.net.paint(q.pid);
  }
  function clearPeer(from) {
    var g = engine();
    if (!g) return;
    var q = g.net.peers[from];
    if (q) { delete g.net.peers[from]; g.net.paint(q.pid); }
  }

  function receive(m) {
    if (!R || (m.to && m.to !== R.key)) return;
    if (m.k === 'c') {
      var b = R.parts[m.id] || (R.parts[m.id] = { got: 0, d: [] });
      R.heard = Date.now();
      if (b.d[m.i] === undefined) { b.d[m.i] = m.d; b.got++; }
      if (b.got < m.n) return;
      delete R.parts[m.id];
      try { receive(JSON.parse(b.d.join(''))); } catch (e) {}
      return;
    }
    if (m.k === 'end') { if (R.role === 'guest') leave('ended'); return; }
    if (m.k === 'hello') { if (R.role === 'host') R.hello.add(m.from); return; }
    if (m.k === 'live') { onLive(m); return; }
    if (m.k === 'digest') {
      if (R.role !== 'guest' || !R.got) return;
      R.miss = m.d === digest() ? 0 : R.miss + 1;
      if (R.miss >= 2) { R.miss = 0; send({ k: 'hello' }); }
      return;
    }
    if (m.k === 'ops') { clearPeer(m.from); R.in.push(m); return; }
    if (m.k === 'state' && R.role === 'guest') R.in.push(m);
  }

  function tick() {
    if (!R) return;
    var g = engine();
    if (!g) return;
    if (R.g !== g) {
      R.g = g;
      if (R.role === 'guest') { if (R.got) load(copy(fullState())); }
      else scan();
      inject();
    }
    if (R.role === 'guest' && !R.got) {
      var s = R.in.findIndex(function (m) { return m.k === 'state'; });
      if (s < 0) {
        if (Date.now() - R.heard > 4000) { R.heard = Date.now(); send({ k: 'hello' }); }
        return;
      }
      if (!load(R.in[s])) return;
      R.got = true; R.in.splice(s, 1); ui();
    }
    var ops = scan();
    if (ops.length) send({ k: 'ops', ops: ops });
    while (R.in.length && !g.net.dragging()) {
      var m = R.in[0];
      var structural = m.ops.some(function (o) {
        if (o.t === 'px') return true;
        if (o.t !== 'p') return false;
        var e = R.reg.pages.get(o.p._i);
        return !e || e.ref.w !== o.p.w || e.ref.h !== o.p.h || e.ref._o !== o.p._o;
      });
      if (structural && g.net.busy()) break;
      R.in.shift();
      if (m.k === 'state') resync(m); else apply(m.ops);
    }
    if (R.hello.size && !R.out.length) {
      R.hello.forEach(function (to) { var st = fullState(); st.to = to; send(st); });
      R.hello.clear();
    }
    sendLive();
    var peers = g.net.peers, now = Date.now();
    Object.keys(peers).forEach(function (k) { if (now - peers[k].at > 4000) clearPeer(k); });
  }

  function members(ch) {
    var st = {}, out = [];
    try { st = ch.presenceState() || {}; } catch (e) {}
    Object.keys(st).forEach(function (k) {
      var m = (st[k] && st[k][0]) || {};
      out.push({ key: k, role: m.role, name: m.name || '?', t: m.t || 0 });
    });
    return out.sort(function (a, b) { return a.t - b.t || (a.key < b.key ? -1 : 1); });
  }
  function hostsOf(ch) { return members(ch).filter(function (m) { return m.role === 'host'; }); }
  function newChannel(code, key) {
    var ch = sb().channel('nx-board-' + code, { config: { broadcast: { self: false }, presence: { key: key } } });
    ch.on('broadcast', { event: 'm' }, function (e) { if (R && R.ch === ch) receive(e.payload || {}); });
    ch.on('presence', { event: 'sync' }, function () { if (R && R.ch === ch) onPresence(); });
    return ch;
  }
  function subscribe(ch) {
    return new Promise(function (ok, no) {
      var done = false;
      ch.subscribe(function (st) {
        if (done) {
          if (st === 'SUBSCRIBED' && R && R.ch === ch) ch.track({ role: R.role, name: R.name, t: R.t });
          return;
        }
        if (st === 'SUBSCRIBED') { done = true; ok(); }
        else if (st === 'CHANNEL_ERROR' || st === 'TIMED_OUT' || st === 'CLOSED') { done = true; no(new Error(st)); }
      });
      setTimeout(function () { if (!done) { done = true; no(new Error('timeout')); } }, 8000);
    });
  }

  function start(role, code, ch, key, name, t) {
    R = { role: role, code: code, ch: ch, key: key, name: name, t: t, reg: emptyReg(), out: [], in: [], parts: {}, hello: new Set(), mem: [], got: role === 'host', miss: 0, heard: Date.now(), g: null, timers: [] };
    R.timers.push(setInterval(tick, TICK), setInterval(pump, PACE));
    if (role === 'host') R.timers.push(setInterval(function () { if (R && !R.out.length) send({ k: 'digest', d: digest() }); }, DIGEST));
  }

  async function create() {
    if (busy || R || !engine()) return;
    if (!signedIn()) return toast(T('Sign in to start a shared session', 'سجّل الدخول لإنشاء جلسة مشتركة'));
    busy = true; ui();
    var p = me();
    try {
      for (var i = 0; i < 14; i++) {
        var code = String(100 + Math.floor(Math.random() * 900));
        var key = p.uid + '.' + rid();
        var ch = newChannel(code, key);
        try { await subscribe(ch); } catch (e) { sb().removeChannel(ch); throw e; }
        await sleep(650);
        if (hostsOf(ch).length) { sb().removeChannel(ch); continue; }
        var t = Date.now();
        await ch.track({ role: 'host', name: p.name, t: t });
        await sleep(450);
        var hs = hostsOf(ch);
        if (hs.length > 1 && hs[0].key !== key) { sb().removeChannel(ch); continue; }
        start('host', code, ch, key, p.name, t);
        tick();
        onPresence();
        toast(T('Session ' + code + ' is live', 'الجلسة ' + code + ' جاهزة'));
        busy = false; ui();
        return;
      }
      toast(T('Could not find a free code, try again', 'تعذّر إيجاد رقم متاح، حاول مجدداً'));
    } catch (e) {
      toast(T('Could not start the session. Check your connection.', 'تعذّر إنشاء الجلسة. تحقق من الاتصال.'));
    }
    busy = false; ui();
  }

  async function join(code) {
    if (busy || R || !engine()) return;
    code = String(code || '').trim();
    if (!/^\d{3}$/.test(code)) return toast(T('Enter the 3-digit session number', 'أدخل رقم الجلسة المكوّن من ثلاثة أرقام'));
    if (!signedIn()) return toast(T('Sign in to join a shared session', 'سجّل الدخول للانضمام إلى جلسة مشتركة'));
    busy = true; ui();
    var p = me(), key = p.uid + '.' + rid(), t = Date.now(), ch = newChannel(code, key), fail = '';
    try {
      await subscribe(ch);
      await ch.track({ role: 'guest', name: p.name, t: t });
      var found = false;
      for (var i = 0; i < 12 && !found; i++) { await sleep(150); found = hostsOf(ch).length > 0; }
      if (!found) fail = T('No session with that number', 'لا توجد جلسة بهذا الرقم');
      else if (members(ch).findIndex(function (m) { return m.key === key; }) >= MAXP) fail = T('This session is full', 'الجلسة ممتلئة');
    } catch (e) {
      fail = T('Could not join. Check your connection.', 'تعذّر الانضمام. تحقق من الاتصال.');
    }
    if (fail) {
      try { sb().removeChannel(ch); } catch (e) {}
      busy = false; ui();
      return toast(fail);
    }
    window.NXGN.shareStart();
    start('guest', code, ch, key, p.name, t);
    send({ k: 'hello' });
    onPresence();
    busy = false; ui();
  }

  function leave(why) {
    if (!R) return;
    var r = R, g = engine();
    R = null;
    r.timers.forEach(clearInterval);
    if (r.hostGone) clearTimeout(r.hostGone);
    try { if (r.role === 'host') r.ch.send({ type: 'broadcast', event: 'm', payload: { k: 'end', from: r.key } }); } catch (e) {}
    setTimeout(function () { try { sb().removeChannel(r.ch); } catch (e) {} }, 250);
    if (g) Object.keys(g.net.peers).forEach(clearPeer);
    if (r.role === 'guest') window.NXGN.shareEnd();
    if (why === 'ended') toast(T('The session has ended', 'انتهت الجلسة'));
    ui();
  }

  function onPresence() {
    if (!R) return;
    R.mem = members(R.ch);
    if (R.role === 'guest') {
      var hosted = R.mem.some(function (m) { return m.role === 'host'; });
      if (!hosted && !R.hostGone) R.hostGone = setTimeout(function () { if (R && !R.mem.some(function (m) { return m.role === 'host'; })) leave('ended'); }, HOST_GRACE);
      else if (hosted && R.hostGone) { clearTimeout(R.hostGone); R.hostGone = 0; }
    }
    ui();
  }

  var ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8.5" r="3.2"/><path d="M3.2 19c.4-3.3 2.8-5.2 5.8-5.2s5.4 1.9 5.8 5.2"/><circle cx="17" cy="9.5" r="2.4"/><path d="M16.6 14c2.6.1 4.3 1.6 4.7 4.2"/></svg>';
  var XICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';

  function inject() {
    var host = $('#gnBoardHost'), top = host && host.querySelector('.gn-top');
    if (!top) return;
    if (!top.querySelector('.gn-room')) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'gn-room'; b.innerHTML = ICON;
      b.onclick = function (e) { e.stopPropagation(); var p = $('#gnRoomPanel'); if (p) { p.hidden = !p.hidden; ui(); } };
      top.insertBefore(b, top.children[1] || null);
    }
    if (!$('#gnRoomPanel')) {
      var chip = document.createElement('button');
      chip.type = 'button'; chip.id = 'gnRoomChip'; chip.className = 'fxr-chip'; chip.hidden = true;
      chip.onclick = function () { var p = $('#gnRoomPanel'); p.hidden = !p.hidden; ui(); };
      var p = document.createElement('div');
      p.id = 'gnRoomPanel'; p.className = 'fxr-panel'; p.hidden = true; p.setAttribute('role', 'dialog');
      p.addEventListener('click', onPanelClick);
      p.addEventListener('keydown', function (e) { e.stopPropagation(); if (e.key === 'Enter' && e.target.id === 'gnrCode') join(e.target.value); });
      p.addEventListener('input', function (e) { if (e.target.id === 'gnrCode') e.target.value = e.target.value.replace(/\D/g, '').slice(0, 3); });
      host.appendChild(chip);
      host.appendChild(p);
    }
    ui();
  }
  function onPanelClick(e) {
    var a = e.target.closest('[data-a]');
    if (!a) return;
    var act = a.dataset.a;
    if (act === 'close') $('#gnRoomPanel').hidden = true;
    else if (act === 'create') create();
    else if (act === 'join') join(($('#gnrCode') || {}).value);
    else if (act === 'leave') leave();
    else if (act === 'copy' && R) {
      try { navigator.clipboard.writeText(R.code); toast(T('Code copied', 'تم نسخ الرقم')); } catch (x) {}
    }
  }
  function ui() {
    var p = $('#gnRoomPanel'), chip = $('#gnRoomChip'), btn = $('#gnBoardHost .gn-room');
    if (!p || !chip) return;
    var guest = !!R && R.role === 'guest';
    if (btn) {
      btn.classList.toggle('live', !!R);
      btn.setAttribute('aria-label', T('Shared session', 'جلسة مشتركة'));
      btn.title = T('Shared session', 'جلسة مشتركة');
    }
    chip.hidden = !R;
    if (R) chip.innerHTML = '<i></i>' + R.code + ' · ' + Math.max(1, R.mem.length) + (R.got ? '' : ' · ' + T('Loading…', 'جارٍ التحميل…'));
    var h = '<div class="fxr-h"><b>' + ICON + T('Shared board', 'سبورة مشتركة') + '</b><button type="button" class="fxr-x" data-a="close" aria-label="' + T('Close', 'إغلاق') + '">' + XICON + '</button></div>';
    if (!R) {
      h += '<button type="button" class="fxr-main" data-a="create"' + (busy ? ' disabled' : '') + '>' + (busy ? T('Please wait…', 'لحظة…') : T('Create a new session', 'إنشاء جلسة جديدة')) + '</button>' +
        '<div class="fxr-or"><span>' + T('or', 'أو') + '</span></div>' +
        '<div class="fxr-join"><input id="gnrCode" inputmode="numeric" maxlength="3" autocomplete="off" placeholder="000" aria-label="' + T('Session number', 'رقم الجلسة') + '"><button type="button" data-a="join"' + (busy ? ' disabled' : '') + '>' + T('Join', 'انضمام') + '</button></div>' +
        '<p class="fxr-hint">' + T('Everyone draws on the same board, live. When you join, your own board is kept and comes back after you leave.', 'الجميع يرسم على نفس السبورة مباشرة. عند انضمامك تُحفظ سبورتك وتعود إليك بعد المغادرة.') + '</p>';
    } else {
      h += '<div class="fxr-code"><span dir="ltr">' + R.code + '</span><button type="button" data-a="copy" aria-label="' + T('Copy', 'نسخ') + '"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2.5"/><path d="M16 8V6.5A2.5 2.5 0 0 0 13.5 4h-7A2.5 2.5 0 0 0 4 6.5v7A2.5 2.5 0 0 0 6.5 16H8"/></svg></button></div>' +
        '<div class="fxr-mem">' + R.mem.map(function (m) {
          return '<div><i></i><span>' + esc(m.name) + '</span>' + (m.role === 'host' ? '<em>' + T('Host', 'المنشئ') + '</em>' : '') + '</div>';
        }).join('') + '</div>' +
        '<p class="fxr-hint">' + (guest ? T('Download the board as PDF before leaving if you want a copy.', 'حمّل السبورة PDF قبل المغادرة إن أردت نسخة.') : T('Share this number. The board stays with you after the session.', 'شارك هذا الرقم. تبقى السبورة محفوظة عندك بعد الجلسة.')) + '</p>' +
        '<button type="button" class="fxr-leave" data-a="leave">' + (guest ? T('Leave session', 'مغادرة الجلسة') : T('End session', 'إنهاء الجلسة')) + '</button>';
    }
    var keep = $('#gnrCode') ? $('#gnrCode').value : '';
    p.innerHTML = h;
    if (!R && keep && $('#gnrCode')) $('#gnrCode').value = keep;
  }

  setInterval(function () {
    var g = engine();
    if (g && (g !== lastG || !$('#gnBoardHost .gn-room'))) { lastG = g; inject(); }
  }, 400);
  window.addEventListener('nexa:lang', function () { setTimeout(ui, 0); });
  window.addEventListener('pagehide', function () { leave(); });
})();
