(function () {
  'use strict';
  if (window.__nxMulti) return;
  var reader = document.getElementById('nexa-pdf-reader');
  if (!reader) return;

  var tries = 0;
  (function boot() {
    var N = window.NXGN;
    if (N && N.mountPdf && N.closePdf && N.load && N.active) return init();
    if (++tries < 100) setTimeout(boot, 200);
  })();

  function init() {
    window.__nxMulti = 1;

    var NX = window.NXGN;
    var root = document.documentElement;
    var origMount = NX.mountPdf;
    var origClose = NX.closePdf;
    var origActive = NX.active;
    var KEY_POS = 'nexa.pdf.pos.v1';
    var KEY_G = 'nx.pf.geom';

    var files = [];
    var loading = {};
    var active = null;
    var second = null;
    var focus = 'a';
    var pendingSplit = false;
    var wsOpen = false;
    var zTop = 0;
    var fakeOn = false;
    var fakePage = 1;

    function isAr() { return root.lang === 'ar'; }
    function L(en, ar) { return isAr() ? ar : en; }
    function theme() { return root.dataset.theme === 'dark' ? 'dark' : 'light'; }
    function readJSON(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }
    function writeJSON(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
    function byId(id) { id = String(id); for (var i = 0; i < files.length; i++) if (files[i].id === id) return files[i]; return null; }
    function tabFiles() { return files.filter(function (f) { return f.mode === 'tab'; }); }
    function valid(f) { return !!f && files.indexOf(f) >= 0 && f.mode === 'tab'; }
    function slotFile() { return focus === 'b' && second ? second : active; }
    function svg(p) {
      return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + '</svg>';
    }
    var IC = {
      back: '<path d="M15 5l-7 7 7 7"/>',
      plus: '<path d="M12 5v14M5 12h14"/>',
      mini: '<rect x="3" y="5" width="18" height="14" rx="2"/><rect x="12" y="11" width="7" height="6" rx="1"/>',
      split: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/>',
      expand: '<path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7"/>',
      x: '<path d="M6 6l12 12M18 6L6 18"/>',
      doc: '<path d="M7 3h8l4 4v14H7z"/><path d="M15 3v4h4M10 12h6M10 16h6"/>'
    };

    /* ---------- storage ---------- */
    var dbp = null;
    function db() {
      return dbp || (dbp = new Promise(function (ok, no) {
        var r = indexedDB.open('nexa-gn', 1);
        r.onupgradeneeded = function () { r.result.createObjectStore('kv'); };
        r.onsuccess = function () { ok(r.result); };
        r.onerror = function () { dbp = null; no(r.error); };
      }));
    }
    function kvGet(k) {
      return db().then(function (d) {
        return new Promise(function (ok) {
          var q = d.transaction('kv').objectStore('kv').get(k);
          q.onsuccess = function () { ok(q.result == null ? null : q.result); };
          q.onerror = function () { ok(null); };
        });
      }).catch(function () { return null; });
    }
    function kvSet(k, v) {
      return db().then(function (d) {
        return new Promise(function (ok) {
          var t = d.transaction('kv', 'readwrite');
          t.objectStore('kv').put(v, k);
          t.oncomplete = function () { ok(true); };
          t.onerror = t.onabort = function () { ok(false); };
        });
      }).catch(function () { return false; });
    }
    function savePos(id, page) {
      if (!(page > 0)) return;
      var a = readJSON(KEY_POS) || {};
      a[id] = Object.assign({}, a[id], { page: page });
      writeJSON(KEY_POS, a);
    }
    function savePage(e) {
      if (!e || !e.g) return;
      try {
        var p = e.g.getPage() + 1;
        if (p > 0) {
          e.page = p;
          savePos(e.id, p);
        }
      } catch (x) {}
    }

    /* ---------- per-file renderer (own queue, so files never block each other) ---------- */
    function makeRenderer(doc) {
      var cancels = new WeakMap();
      var dead = new WeakSet();
      var q = [];
      var running = 0;
      var MAXR = 2;
      var clT = 0;
      function pump() {
        while (running < MAXR && q.length) {
          var j = q.shift();
          running++;
          j().then(done, done);
        }
      }
      function done() {
        running--;
        pump();
        if (!running && !q.length) {
          clearTimeout(clT);
          clT = setTimeout(function () {
            if (running || q.length) return;
            try { Promise.resolve(doc.cleanup()).catch(function () {}); } catch (e) {}
          }, 800);
        }
      }
      function enqueue(job) {
        return new Promise(function (res, rej) {
          q.push(function () { return job().then(res, rej); });
          pump();
        });
      }
      function base(i, cv, w, p) {
        var prev = cancels.get(cv);
        if (prev) { try { prev.cancel(); } catch (e) {} cancels.delete(cv); }
        dead.delete(cv);
        return enqueue(function () {
          if (dead.has(cv) || cv.width <= 1) return Promise.resolve();
          return doc.getPage(p.pdf).then(function (pg) {
            if (dead.has(cv) || cv.width <= 1) { try { pg.cleanup(); } catch (e) {} return; }
            var v1 = pg.getViewport({ scale: 1 });
            var vp = pg.getViewport({ scale: cv.width / v1.width });
            var x = cv.getContext('2d');
            x.fillStyle = '#fff';
            x.fillRect(0, 0, cv.width, cv.height);
            var t = pg.render({ canvasContext: x, viewport: vp });
            cancels.set(cv, t);
            return t.promise.then(function () {
              if (cancels.get(cv) === t) cancels.delete(cv);
              try { pg.cleanup(); } catch (e) {}
            }, function (er) {
              try { pg.cleanup(); } catch (x2) {}
              throw er;
            });
          });
        });
      }
      function drop(cv) {
        dead.add(cv);
        var t = cancels.get(cv);
        if (t) { try { t.cancel(); } catch (e) {} cancels.delete(cv); }
      }
      return { base: base, drop: drop };
    }

    function sizeOf(pg) {
      var v = pg.getViewport({ scale: 1 });
      var r = { w: v.width, h: v.height };
      try { pg.cleanup(); } catch (e) {}
      return r;
    }
    function firstSizes(doc, k) {
      var out = new Array(k);
      var CH = 12;
      var chain = Promise.resolve();
      function step(s0) {
        chain = chain.then(function () {
          var js = [];
          for (var j = s0; j < Math.min(k, s0 + CH); j++) {
            js.push(doc.getPage(j + 1).then((function (jj) { return function (pg) { out[jj] = sizeOf(pg); }; })(j)));
          }
          return Promise.all(js);
        });
      }
      for (var s0 = 0; s0 < k; s0 += CH) step(s0);
      return chain.then(function () { return out; });
    }
    async function refine(e, g, from) {
      var doc = e.doc;
      var n = doc.numPages;
      var CH = 10;
      for (var s0 = from; s0 < n; s0 += CH) {
        if (e.destroyed || e.g !== g) return;
        var upd = [];
        for (var j = s0; j < Math.min(n, s0 + CH); j++) {
          try {
            var sz = sizeOf(await doc.getPage(j + 1));
            upd.push({ i: j, w: sz.w, h: Math.round(900 * sz.h / sz.w), pw: sz.w, ph: sz.h });
          } catch (er) {}
        }
        if (e.destroyed || e.g !== g) return;
        g.setSizes(upd);
        await new Promise(function (r) { setTimeout(r, 40); });
      }
    }

    function fsEl() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
    function elFs(el) {
      if (fsEl() === el) { (document.exitFullscreen || document.webkitExitFullscreen).call(document); return; }
      var req = el.requestFullscreen || el.webkitRequestFullscreen;
      if (!req) return;
      try {
        var r = req.call(el);
        if (r && r.catch) r.catch(function () {});
      } catch (x) {}
    }
    function onFsChange() {
      var f = fsEl();
      files.forEach(function (e) { if (e.g) { try { e.g.setFs(f === e.pane); } catch (x) {} } });
    }
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);

    /* ---------- one viewer instance per file ---------- */
    async function mountInst(e, startPage, onProgress) {
      await NX.load();
      var doc = e.doc;
      var n = doc.numPages;
      var K = Math.min(n, 25);
      var first = await firstSizes(doc, K);
      if (onProgress) { try { onProgress(1); } catch (x) {} }
      var saved = await kvGet('pdf:' + e.id);
      if (e.destroyed) return;
      var items = [];
      var pages = [];
      var i;
      for (i = 0; i < n; i++) items.push(saved && saved.items && Array.isArray(saved.items[i]) ? saved.items[i] : []);
      for (i = 0; i < n; i++) {
        var s2 = first[i] || first[0];
        pages.push({ w: 900, h: Math.round(900 * s2.h / s2.w), pw: s2.w, ph: s2.h, paper: 'blank', pdf: i + 1 });
      }
      var rootEl = document.createElement('div');
      e.pane.replaceChildren(rootEl);
      var rend = makeRenderer(doc);
      var key = 'pdf:' + e.id;
      var g = window.GN(rootEl, {
        lang: isAr() ? 'ar' : 'en',
        title: e.title || '',
        pages: pages,
        items: items,
        fixed: 1,
        maxPx: 5e6,
        base: rend.base,
        drop: rend.drop,
        exportName: (e.title || 'document').replace(/\.pdf$/i, '').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 60),
        save: function (it) { kvSet(key, { items: it, n: n }); },
        onBack: function () {
          if (e.mode === 'float') dockFile(e);
          else hideWs();
        },
        onFs: function () { elFs(e.pane); }
      });
      g.setTheme(theme());
      e.g = g;
      e.root = rootEl;
      setTimeout(function () {
        try { g.fit(); } catch (x) {}
        if (startPage > 1) { try { g.goPage(startPage - 1); } catch (x) {} }
      }, 60);
      if (n > K) setTimeout(function () { refine(e, g, K); }, 400);
    }

    function unmountInst(e) {
      if (!e.g) return;
      try {
        e.page = e.g.getPage() + 1;
        e.g.flush();
        e.g.destroy();
      } catch (x) {}
      if (e.root) e.root.remove();
      e.g = null;
      e.root = null;
    }

    function lock(e) {
      var d = e.doc;
      if (!d || d.__nxm || typeof d.destroy !== 'function') return;
      var real = d.destroy.bind(d);
      d.__nxm = 1;
      e.realDestroy = real;
      d.destroy = function () { return Promise.resolve(); };
    }

    /* ---------- DOM ---------- */
    var CSS = [
      '.nxw{--wb:#f3f7f6;--wf:#15221e;--wbar:#e2ebe8;--wline:rgba(0,0,0,.12);position:fixed;inset:0;display:none;flex-direction:column;background:var(--wb);color:var(--wf)}',
      'html[data-theme="dark"] .nxw{--wb:#0b1417;--wf:#e8f3f0;--wbar:#13232a;--wline:rgba(255,255,255,.14)}',
      '.nxw.show{display:flex}',
      '.nxw-bar{flex:none;display:flex;align-items:center;gap:6px;height:48px;padding:0 8px;background:var(--wbar);border-bottom:1px solid var(--wline)}',
      '.nxw-b{flex:none;width:34px;height:34px;padding:0;display:grid;place-items:center;border-radius:10px;border:0;background:rgba(128,128,128,.16);color:inherit;cursor:pointer}',
      '.nxw-b:hover{background:rgba(128,128,128,.32)}',
      '.nxw-b.act{background:linear-gradient(135deg,#3cc3a2,#208a74);color:#fff}',
      '.nxw-b svg{width:18px;height:18px}',
      'html[dir="rtl"] .nxw-back svg{transform:scaleX(-1)}',
      '.nxw-tabs{flex:1 1 auto;min-width:0;display:flex;align-items:center;gap:6px;overflow-x:auto;scrollbar-width:none}',
      '.nxw-tabs::-webkit-scrollbar{display:none}',
      '.nxw-tab{flex:none;max-width:220px;display:inline-flex;align-items:center;gap:8px;height:36px;padding:0 6px 0 12px;border-radius:10px;border:1px solid var(--wline);background:rgba(128,128,128,.1);color:inherit;font:inherit;font-size:13px;font-weight:700;cursor:pointer}',
      '.nxw-tab.on{background:linear-gradient(135deg,#3cc3a2,#208a74);border-color:transparent;color:#fff}',
      '.nxw-tab.on2{border-color:#3cc3a2;box-shadow:inset 0 0 0 1px #3cc3a2}',
      '.nxw-tab span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.nxw-tab i{flex:none;width:22px;height:22px;border-radius:50%;display:grid;place-items:center;font-style:normal;font-size:16px;line-height:1;opacity:.75}',
      '.nxw-tab i:hover{opacity:1;background:rgba(229,72,77,.35)}',
      '.nxw-tab.ld{opacity:.7;cursor:default}',
      '.nxw-tab.ld u{flex:none;width:14px;height:14px;border-radius:50%;border:2px solid currentColor;border-top-color:transparent;animation:nxwspin .8s linear infinite}',
      '@keyframes nxwspin{to{transform:rotate(360deg)}}',
      '.nxw-body{position:relative;flex:1 1 auto;min-height:0;direction:ltr}',
      'html[dir="rtl"] .nxw-pane{direction:rtl}',
      '.nxw-pane{position:absolute;inset:0;display:none;background:var(--wb)}',
      '.nxw-pane.on{display:block}',
      '.nxw-div{display:none;flex:none;background:rgba(128,128,128,.4);touch-action:none;order:2}',
      '.nxw-div:hover{background:#3cc3a2}',
      '.nxw-body.split{display:flex;flex-direction:row}',
      '.nxw-body.split.v{flex-direction:column}',
      '.nxw-body.split .nxw-pane.on{position:relative;inset:auto;min-width:0;min-height:0}',
      '.nxw-body.split .nxw-pane.p1{order:1;flex:0 0 calc(var(--sp,50) * 1%)}',
      '.nxw-body.split .nxw-pane.p2{order:3;flex:1 1 0}',
      '.nxw-body.split .nxw-div{display:block;width:7px;cursor:col-resize}',
      '.nxw-body.split.v .nxw-div{width:auto;height:7px;cursor:row-resize}',
      '.nxw-body.split .nxw-pane.fc::after{content:"";position:absolute;inset:0;border:2px solid #3cc3a2;pointer-events:none;z-index:4}',
      '.nxw-win .nxw-pane{display:block;position:absolute;inset:0}',
      '.nxw-win{--wb:#f3f7f6;--wf:#15221e;--wbar:#e2ebe8;--wline:rgba(0,0,0,.12);position:fixed;display:flex;flex-direction:column;border-radius:14px;overflow:hidden;background:var(--wb);color:var(--wf);box-shadow:0 18px 44px rgba(0,0,0,.45),0 0 0 1px rgba(143,245,222,.35)}',
      'html[data-theme="dark"] .nxw-win{--wb:#0b1417;--wf:#e8f3f0;--wbar:#13232a;--wline:rgba(255,255,255,.14)}',
      '.nxw-wh{flex:none;display:flex;align-items:center;gap:6px;height:42px;padding:0 6px 0 12px;background:var(--wbar);border-bottom:1px solid var(--wline);cursor:grab;touch-action:none;user-select:none;-webkit-user-select:none}',
      '.nxw-wh.dragging{cursor:grabbing}',
      '.nxw-wt{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;font-weight:700}',
      '.nxw-wh .nxw-b{width:30px;height:30px}',
      '.nxw-wh .nxw-b svg{width:16px;height:16px}',
      '.nxw-wb{position:relative;flex:1 1 auto;min-height:0}',
      '.nxw-rz{position:absolute;right:0;bottom:0;width:30px;height:30px;z-index:5;cursor:nwse-resize;touch-action:none}',
      '.nxw-rz::before{content:"";position:absolute;right:7px;bottom:7px;width:11px;height:11px;background:linear-gradient(135deg,transparent 0 46%,rgba(128,128,128,.85) 46% 54%,transparent 54% 68%,rgba(128,128,128,.85) 68% 76%,transparent 76%)}',
      '.nxw-pop,.nxw-menu{display:none;position:fixed;z-index:1;max-height:55vh;overflow:auto;padding:8px;border-radius:14px;background:linear-gradient(145deg,rgba(16,44,54,.98),rgba(7,22,32,.99));border:1px solid rgba(143,245,222,.34);box-shadow:0 14px 34px rgba(0,0,0,.45);color:#fff;width:min(320px,calc(100vw - 20px))}',
      '.nxw-pop.show,.nxw-menu.show{display:block}',
      '.nxw-pop h6,.nxw-menu h6{margin:2px 8px 6px;font-size:12px;opacity:.65;font-weight:700}',
      '.nxw-row{display:flex;align-items:center;gap:6px;margin:2px 0}',
      '.nxw-row button{border:0;background:transparent;color:inherit;font:inherit;cursor:pointer;border-radius:10px}',
      '.nxw-row .t{flex:1;min-width:0;text-align:start;padding:9px 10px;font-weight:700;font-size:13.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.nxw-row .t:hover{background:rgba(255,255,255,.12)}',
      '.nxw-row.on .t{background:rgba(63,182,143,.35)}',
      '.nxw-row .c{flex:none;width:30px;height:30px;font-size:18px;line-height:1}',
      '.nxw-row .c:hover{background:#e5484d}',
      '.nxw-empty{padding:10px;font-size:13px;opacity:.75}',
      '.nxw-dock{display:none;position:fixed;left:14px;bottom:96px;z-index:9550;width:50px;height:50px;padding:0;border-radius:50%;place-items:center;color:#8ff5de;background:linear-gradient(145deg,rgba(16,44,54,.95),rgba(7,22,32,.97));border:1px solid rgba(143,245,222,.4);box-shadow:0 10px 28px rgba(0,0,0,.4),0 0 22px rgba(72,205,178,.35);cursor:pointer}',
      '.nxw-dock.show{display:grid}',
      '.nxw-dock svg{width:24px;height:24px}',
      '.nxw-dock b{position:absolute;top:-4px;right:-4px;min-width:20px;height:20px;padding:0 5px;border-radius:10px;background:#e5484d;color:#fff;font-size:12px;font-weight:800;display:grid;place-items:center}'
    ].join('\n');
    var style = document.createElement('style');
    style.id = 'nx-multi-css';
    style.textContent = CSS;
    document.head.appendChild(style);

    var ws = document.createElement('div');
    ws.className = 'nxw';
    ws.innerHTML =
      '<div class="nxw-bar">' +
        '<button type="button" class="nxw-b nxw-back" data-a="back">' + svg(IC.back) + '</button>' +
        '<div class="nxw-tabs"></div>' +
        '<button type="button" class="nxw-b" data-a="add">' + svg(IC.plus) + '</button>' +
        '<button type="button" class="nxw-b" data-a="split">' + svg(IC.split) + '</button>' +
        '<button type="button" class="nxw-b" data-a="mini">' + svg(IC.mini) + '</button>' +
      '</div>' +
      '<div class="nxw-body"><div class="nxw-div"></div></div>';
    document.body.appendChild(ws);
    var tabsEl = ws.querySelector('.nxw-tabs');
    var wsBody = ws.querySelector('.nxw-body');
    var divEl = ws.querySelector('.nxw-div');
    var btnBack = ws.querySelector('[data-a="back"]');
    var btnAdd = ws.querySelector('[data-a="add"]');
    var btnSplit = ws.querySelector('[data-a="split"]');
    var btnMini = ws.querySelector('[data-a="mini"]');

    var pop = document.createElement('div');
    pop.className = 'nxw-pop';
    document.body.appendChild(pop);

    var dock = document.createElement('button');
    dock.type = 'button';
    dock.className = 'nxw-dock';
    dock.innerHTML = svg(IC.doc) + '<b>0</b>';
    document.body.appendChild(dock);
    var badge = dock.querySelector('b');
    var menu = document.createElement('div');
    menu.className = 'nxw-menu';
    document.body.appendChild(menu);

    function baseZ() {
      var z = parseInt(getComputedStyle(reader).zIndex, 10);
      return isNaN(z) ? 9000 : z;
    }

    /* ---------- layout / fit ---------- */
    function fit(e) {
      setTimeout(function () {
        if (e && e.g) { try { e.g.fit(); } catch (x) {} }
      }, 60);
    }
    function fitShown() {
      fit(active);
      if (second) fit(second);
    }

    function labels() {
      btnBack.title = L('Back to library', 'العودة إلى المكتبة');
      btnAdd.title = L('Open another file', 'فتح ملف آخر');
      btnSplit.title = second ? L('Close split view', 'إلغاء التقسيم') : L('Split view (two files side by side)', 'عرض مقسّم (ملفان جنباً إلى جنب)');
      btnMini.title = L('Minimize to a window', 'تصغير إلى نافذة');
      dock.title = L('Open files', 'الملفات المفتوحة');
      [btnBack, btnAdd, btnSplit, btnMini, dock].forEach(function (b) { b.setAttribute('aria-label', b.title); });
      files.forEach(function (f) {
        if (!f.win) return;
        f.win.dockBtn.title = L('Back to tabs', 'إعادته إلى التبويبات');
        f.win.xBtn.title = L('Close', 'إغلاق');
      });
    }

    function render() {
      tabsEl.textContent = '';
      var cur = slotFile();
      tabFiles().forEach(function (f) {
        var b = document.createElement('button');
        b.type = 'button';
        var cls = 'nxw-tab';
        if (f === cur) cls += ' on';
        else if (f === active || f === second) cls += ' on2';
        b.className = cls;
        b.title = f.title;
        var s = document.createElement('span');
        s.textContent = f.title;
        var x = document.createElement('i');
        x.textContent = '\u00d7';
        x.setAttribute('data-x', '1');
        b.appendChild(s);
        b.appendChild(x);
        b.addEventListener('click', function (ev) {
          if (ev.target.closest('[data-x]')) {
            ev.stopPropagation();
            closeFile(f);
            return;
          }
          activate(f);
        });
        tabsEl.appendChild(b);
      });
      Object.keys(loading).forEach(function (k) {
        var b = document.createElement('div');
        b.className = 'nxw-tab ld';
        var u = document.createElement('u');
        var s = document.createElement('span');
        s.textContent = loading[k].title;
        b.appendChild(u);
        b.appendChild(s);
        tabsEl.appendChild(b);
      });
      var act = tabsEl.querySelector('.nxw-tab.on');
      if (act && act.scrollIntoView) { try { act.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (x) {} }

      menu.textContent = '';
      var h = document.createElement('h6');
      h.textContent = L('Open files', 'الملفات المفتوحة');
      menu.appendChild(h);
      files.forEach(function (f) {
        var row = document.createElement('div');
        row.className = 'nxw-row' + (f === cur && f.mode === 'tab' ? ' on' : '');
        var a = document.createElement('button');
        a.type = 'button';
        a.className = 't';
        a.textContent = (f.mode === 'float' ? '\u29c9 ' : '') + f.title;
        a.addEventListener('click', function () {
          menu.classList.remove('show');
          if (f.mode === 'float') raise(f);
          else activate(f);
        });
        var c = document.createElement('button');
        c.type = 'button';
        c.className = 'c';
        c.textContent = '\u00d7';
        c.addEventListener('click', function () {
          closeFile(f);
          if (!files.length) menu.classList.remove('show');
        });
        row.appendChild(a);
        row.appendChild(c);
        menu.appendChild(row);
      });
    }

    function sync() {
      var tf = tabFiles();
      if (!tf.length) wsOpen = false;
      if (!valid(active)) active = valid(second) ? second : (tf[0] || null);
      if (!valid(second) || second === active) second = null;
      if (wsOpen && !active && tf.length) active = tf[0];
      if (!second) focus = 'a';
      ws.style.zIndex = String(baseZ() - 1);
      ws.classList.toggle('show', wsOpen);
      var split = wsOpen && !!second;
      wsBody.classList.toggle('split', split);
      wsBody.classList.toggle('v', innerWidth < 720);
      var cur = slotFile();
      files.forEach(function (f) {
        if (f.mode === 'tab') {
          var shown = wsOpen && (f === active || f === second);
          f.pane.classList.toggle('on', shown);
          f.pane.classList.toggle('p1', split && f === active);
          f.pane.classList.toggle('p2', split && f === second);
          f.pane.classList.toggle('fc', split && f === cur);
        } else {
          f.pane.classList.remove('on', 'p1', 'p2', 'fc');
        }
      });
      btnSplit.classList.toggle('act', !!second);
      var showDock = files.length > 0 && !wsOpen;
      dock.classList.toggle('show', showDock);
      if (!showDock) menu.classList.remove('show');
      badge.textContent = files.length;
      if (wsOpen) document.body.style.overflow = 'hidden';
      labels();
      render();
    }

    function activate(f) {
      if (!f) return;
      if (f.mode === 'float') { dockFile(f); return; }
      if (second) {
        if (f === active || f === second) {
          focus = f === second ? 'b' : 'a';
        } else if (focus === 'b') {
          savePage(second);
          second = f;
        } else {
          savePage(active);
          active = f;
        }
      } else {
        if (active && active !== f) savePage(active);
        active = f;
      }
      wsOpen = true;
      sync();
      fitShown();
    }

    function hideWs() {
      tabFiles().forEach(savePage);
      wsOpen = false;
      pendingSplit = false;
      document.body.style.overflow = '';
      sync();
    }

    function toggleSplit() {
      if (second) {
        var keep = slotFile();
        second = null;
        active = keep;
        focus = 'a';
        sync();
        fitShown();
        return;
      }
      var cand = tabFiles().filter(function (f) { return f !== active; });
      if (cand.length) {
        second = cand[cand.length - 1];
        focus = 'b';
        pendingSplit = false;
        wsOpen = true;
        sync();
        fitShown();
      } else {
        pendingSplit = true;
        showPop();
      }
    }

    /* ---------- floating windows ---------- */
    function clampGeom(g) {
      g.w = Math.max(Math.min(300, innerWidth - 8), Math.min(g.w, innerWidth - 8));
      g.h = Math.max(Math.min(320, innerHeight - 8), Math.min(g.h, innerHeight - 8));
      g.x = Math.max(4, Math.min(g.x, innerWidth - g.w - 4));
      g.y = Math.max(4, Math.min(g.y, innerHeight - g.h - 4));
      return g;
    }

    function raise(f) {
      if (!f.win) return;
      f.win.el.style.zIndex = String(baseZ() + 10 + (++zTop));
    }

    function makeWin(f) {
      var el = document.createElement('div');
      el.className = 'nxw-win';
      el.innerHTML =
        '<div class="nxw-wh"><span class="nxw-wt"></span>' +
        '<button type="button" class="nxw-b" data-a="dock">' + svg(IC.expand) + '</button>' +
        '<button type="button" class="nxw-b" data-a="x">' + svg(IC.x) + '</button></div>' +
        '<div class="nxw-wb"></div><span class="nxw-rz" aria-hidden="true"></span>';
      document.body.appendChild(el);
      var w = { el: el };
      w.head = el.querySelector('.nxw-wh');
      w.body = el.querySelector('.nxw-wb');
      w.rz = el.querySelector('.nxw-rz');
      w.dockBtn = el.querySelector('[data-a="dock"]');
      w.xBtn = el.querySelector('[data-a="x"]');
      el.querySelector('.nxw-wt').textContent = f.title;

      var saved = readJSON(KEY_G) || {};
      var n = files.filter(function (x) { return x.mode === 'float'; }).length;
      var gw = saved.w || Math.min(innerWidth - 16, 380);
      var gh = saved.h || Math.min(innerHeight - 120, 500);
      var off = (n % 6) * 30;
      w.g = clampGeom({ w: gw, h: gh, x: innerWidth - gw - 14 - off, y: innerHeight - gh - 90 - off });
      function apply() {
        w.g = clampGeom(w.g);
        el.style.left = w.g.x + 'px';
        el.style.top = w.g.y + 'px';
        el.style.width = w.g.w + 'px';
        el.style.height = w.g.h + 'px';
      }
      w.apply = apply;
      apply();
      f.win = w;
      raise(f);

      el.addEventListener('pointerdown', function () { raise(f); }, true);
      w.dockBtn.addEventListener('click', function () { dockFile(f); });
      w.xBtn.addEventListener('click', function () { closeFile(f); });

      var drag = null;
      w.head.addEventListener('pointerdown', function (e) {
        if (e.button !== 0 || e.target.closest('button')) return;
        drag = { dx: e.clientX - w.g.x, dy: e.clientY - w.g.y, id: e.pointerId };
        try { w.head.setPointerCapture(e.pointerId); } catch (x) {}
        w.head.classList.add('dragging');
      });
      w.head.addEventListener('pointermove', function (e) {
        if (!drag || e.pointerId !== drag.id) return;
        w.g.x = e.clientX - drag.dx;
        w.g.y = e.clientY - drag.dy;
        apply();
      });
      function endDrag(e) {
        if (!drag || e.pointerId !== drag.id) return;
        drag = null;
        w.head.classList.remove('dragging');
      }
      w.head.addEventListener('pointerup', endDrag);
      w.head.addEventListener('pointercancel', endDrag);

      var rd = null;
      var fitT = 0;
      w.rz.addEventListener('pointerdown', function (e) {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        rd = { id: e.pointerId, sx: e.clientX, sy: e.clientY, w: w.g.w, h: w.g.h };
        try { w.rz.setPointerCapture(e.pointerId); } catch (x) {}
      });
      w.rz.addEventListener('pointermove', function (e) {
        if (!rd || e.pointerId !== rd.id) return;
        w.g.w = rd.w + (e.clientX - rd.sx);
        w.g.h = rd.h + (e.clientY - rd.sy);
        apply();
        clearTimeout(fitT);
        fitT = setTimeout(function () { if (f.g) { try { f.g.fit(); } catch (x) {} } }, 80);
      });
      function endRz(e) {
        if (!rd || e.pointerId !== rd.id) return;
        rd = null;
        writeJSON(KEY_G, { w: w.g.w, h: w.g.h });
        fit(f);
      }
      w.rz.addEventListener('pointerup', endRz);
      w.rz.addEventListener('pointercancel', endRz);
      return w;
    }

    function floatFile(f) {
      if (!f || f.mode === 'float') return;
      savePage(f);
      f.mode = 'float';
      var w = makeWin(f);
      w.body.appendChild(f.pane);
      if (active === f) active = null;
      if (second === f) second = null;
      var tf = tabFiles();
      if (!tf.length) {
        wsOpen = false;
        document.body.style.overflow = '';
      }
      sync();
      fit(f);
      fitShown();
    }

    function dockFile(f) {
      if (!f || f.mode !== 'float') return;
      if (f.win) { f.win.el.remove(); f.win = null; }
      f.mode = 'tab';
      wsBody.appendChild(f.pane);
      if (second) {
        if (focus === 'b') second = f;
        else active = f;
      } else {
        active = f;
      }
      wsOpen = true;
      sync();
      fit(f);
      fitShown();
    }

    function closeFile(f) {
      var i = files.indexOf(f);
      if (i < 0) return;
      savePage(f);
      f.destroyed = true;
      unmountInst(f);
      try { f.realDestroy && f.realDestroy(); } catch (x) {}
      if (f.win) { f.win.el.remove(); f.win = null; }
      f.pane.remove();
      files.splice(i, 1);
      var wasActive = active === f;
      if (second === f) second = null;
      if (wasActive) {
        var tf = tabFiles();
        active = second || tf[Math.min(i, tf.length - 1)] || null;
        if (active === second) second = null;
      }
      sync();
      fitShown();
    }

    /* ---------- adopting documents opened by the normal library flow ---------- */
    function newEntry(id, title, doc) {
      var pane = document.createElement('div');
      pane.className = 'nxw-pane';
      wsBody.appendChild(pane);
      var f = { id: id, title: title || id, doc: doc, pane: pane, mode: 'tab', page: 1, g: null, root: null, win: null, destroyed: false };
      pane.addEventListener('pointerdown', function () {
        if (second && (f === active || f === second)) {
          var nf = f === second ? 'b' : 'a';
          if (nf !== focus) {
            focus = nf;
            sync();
          }
        }
      }, true);
      lock(f);
      return f;
    }

    async function adopt(o) {
      var id = String(o.fileId);
      var f = byId(id);
      if (f) {
        unmountInst(f);
        if (f.doc !== o.doc) {
          try { f.realDestroy && f.realDestroy(); } catch (x) {}
          f.doc = o.doc;
          f.realDestroy = null;
          lock(f);
        }
        f.title = o.title || f.title;
      } else {
        f = newEntry(id, o.title, o.doc);
        files.push(f);
      }
      f.page = o.startPage || 1;
      try {
        await mountInst(f, f.page, o.onProgress);
      } catch (err) {
        closeFile(f);
        delete loading[id];
        render();
        throw err;
      }
      delete loading[id];
      if (f.mode === 'tab') {
        if (pendingSplit && active && active !== f) {
          second = f;
          focus = 'b';
          pendingSplit = false;
        } else if (second) {
          if (focus === 'b') second = f;
          else active = f;
        } else {
          active = f;
        }
        wsOpen = true;
      }
      sync();
      fitShown();
      fakePage = f.page;
      fakeOn = true;
      var c = document.getElementById('nr-close');
      if (c) c.click();
      else fakeOn = false;
    }

    NX.mountPdf = function (h, o) {
      if (o && o.doc && o.fileId != null) return adopt(o);
      return origMount.apply(this, arguments);
    };
    NX.closePdf = function () {
      if (fakeOn) {
        fakeOn = false;
        return fakePage;
      }
      return origClose.apply(this, arguments);
    };
    NX.active = function () {
      return fakeOn || origActive.apply(this, arguments);
    };

    /* ---------- opening more files from the tab bar ---------- */
    function libBooks() {
      var s = readJSON('nexa.site.v1') || {};
      return (s.books || []).filter(function (b) { return b && b.fn; });
    }

    function openById(id) {
      id = String(id);
      var f = byId(id);
      if (f) {
        if (f.mode === 'float') raise(f);
        else if (pendingSplit && f !== active && f.mode === 'tab') {
          second = f;
          focus = 'b';
          pendingSplit = false;
          wsOpen = true;
          sync();
          fitShown();
        } else activate(f);
        return;
      }
      if (loading[id]) return;
      var lib = document.getElementById('lib');
      if (!lib) return;
      var m = libBooks().filter(function (b) { return String(b.id) === id; })[0];
      loading[id] = { id: id, title: (m && (m.t || m.fn)) || '...' };
      render();
      var t = document.createElement('button');
      t.hidden = true;
      t.setAttribute('data-open', id);
      lib.appendChild(t);
      t.click();
      t.remove();
      setTimeout(function () {
        if (loading[id]) {
          delete loading[id];
          render();
        }
      }, 120000);
    }

    function showPop() {
      pop.textContent = '';
      var h = document.createElement('h6');
      h.textContent = pendingSplit ? L('Choose the second file', 'اختر الملف الثاني') : L('Open from library', 'فتح من المكتبة');
      pop.appendChild(h);
      var bs = libBooks();
      if (!bs.length) {
        var em = document.createElement('div');
        em.className = 'nxw-empty';
        em.textContent = L('No files in the library yet.', 'لا توجد ملفات في المكتبة بعد.');
        pop.appendChild(em);
      }
      bs.forEach(function (b) {
        var open = !!byId(b.id);
        var row = document.createElement('div');
        row.className = 'nxw-row' + (open ? ' on' : '');
        var a = document.createElement('button');
        a.type = 'button';
        a.className = 't';
        a.style.width = '100%';
        a.textContent = (open ? '\u2713 ' : '') + (b.t || b.fn);
        a.addEventListener('click', function () {
          pop.classList.remove('show');
          openById(b.id);
        });
        row.appendChild(a);
        pop.appendChild(row);
      });
      var anchor = pendingSplit ? btnSplit : btnAdd;
      var r = anchor.getBoundingClientRect();
      pop.style.zIndex = String(baseZ() + 5);
      pop.style.top = (r.bottom + 6) + 'px';
      var left = isAr() ? r.left : Math.min(r.left, innerWidth - 330);
      pop.style.left = Math.max(8, left) + 'px';
      pop.classList.add('show');
    }

    /* ---------- split divider ---------- */
    var dg = null;
    var dFitT = 0;
    divEl.addEventListener('pointerdown', function (e) {
      dg = { id: e.pointerId };
      try { divEl.setPointerCapture(e.pointerId); } catch (x) {}
      e.preventDefault();
    });
    divEl.addEventListener('pointermove', function (e) {
      if (!dg || e.pointerId !== dg.id) return;
      var r = wsBody.getBoundingClientRect();
      var vert = wsBody.classList.contains('v');
      var p = vert ? (e.clientY - r.top) / r.height : (e.clientX - r.left) / r.width;
      p = Math.max(0.2, Math.min(0.8, p));
      wsBody.style.setProperty('--sp', (p * 100).toFixed(1));
      clearTimeout(dFitT);
      dFitT = setTimeout(fitShown, 90);
    });
    function endDiv(e) {
      if (!dg || e.pointerId !== dg.id) return;
      dg = null;
      fitShown();
    }
    divEl.addEventListener('pointerup', endDiv);
    divEl.addEventListener('pointercancel', endDiv);

    /* ---------- events ---------- */
    btnBack.addEventListener('click', hideWs);
    btnAdd.addEventListener('click', function (e) {
      e.stopPropagation();
      if (pop.classList.contains('show')) {
        pop.classList.remove('show');
        return;
      }
      showPop();
    });
    btnSplit.addEventListener('click', function (e) {
      e.stopPropagation();
      toggleSplit();
    });
    btnMini.addEventListener('click', function () {
      var f = slotFile();
      if (f) floatFile(f);
    });
    dock.addEventListener('click', function (e) {
      e.stopPropagation();
      render();
      menu.style.zIndex = String(baseZ() + 12);
      menu.style.left = '14px';
      menu.style.bottom = '154px';
      menu.classList.toggle('show');
    });
    document.addEventListener('click', function (e) {
      if (pop.classList.contains('show') && !pop.contains(e.target)) {
        pop.classList.remove('show');
        pendingSplit = false;
      }
      if (menu.classList.contains('show') && !menu.contains(e.target) && !dock.contains(e.target)) menu.classList.remove('show');
    });

    document.addEventListener('click', function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      var b = t.closest('#lib [data-open]');
      if (!b) return;
      var f = byId(b.dataset.open);
      if (!f) return;
      e.stopPropagation();
      e.preventDefault();
      if (f.mode === 'float') raise(f);
      else activate(f);
    }, true);

    addEventListener('resize', function () {
      files.forEach(function (f) {
        if (f.win) f.win.apply();
        if (f.g && f.mode === 'float') fit(f);
      });
      wsBody.classList.toggle('v', innerWidth < 720);
      if (wsOpen) fitShown();
    });
    addEventListener('pagehide', function () {
      files.forEach(function (f) {
        savePage(f);
        if (f.g) { try { f.g.flush(); } catch (x) {} }
      });
    });
    new MutationObserver(function () {
      files.forEach(function (f) { if (f.g) { try { f.g.setTheme(theme()); } catch (x) {} } });
    }).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    new MutationObserver(function () {
      if (reader.classList.contains('nx-failed') && Object.keys(loading).length) {
        loading = {};
        render();
      }
    }).observe(reader, { attributes: true, attributeFilter: ['class'] });
    addEventListener('nexa:lang', function () {
      files.forEach(function (f) {
        if (!f.g) return;
        var p = 1;
        try { p = f.g.getPage() + 1; } catch (x) {}
        unmountInst(f);
        mountInst(f, p).catch(function (er) { console.error(er); });
      });
      labels();
      render();
    });

    sync();
  }
})();
