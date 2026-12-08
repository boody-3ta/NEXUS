(function () {
  'use strict';

  if (window.NXA_AI) return;

  // The AI call goes to a server endpoint (see cloudflare/ai-worker.js).
  // No AI provider key lives on this page. Until the owner sets the real
  // endpoint in assets/js/chat-config.js, the bot answers with a "not on yet" note.
  var ROW_SEL = '#chIt [data-nxa="1"]';
  var MAX_CHARS = 500;
  var TIMEOUT_MS = 30000;
  var T = {
    ar: {
      sub: 'مساعدك الذكي ✦',
      ph: 'اكتب رسالتك...',
      send: 'إرسال',
      clear: 'مسح',
      dir: 'rtl',
      greet: 'أهلاً! أنا nexus_ai. اسألني أي حاجة عن مذاكرتك.',
      off: 'خدمة nexus_ai لسه متفعلتش. هتقدر تكلمني قريب.',
      login: 'سجّل دخولك عشان تكلم nexus_ai.',
      limit: 'وصلنا للحد المسموح دلوقتي. جرب تاني بعد شوية أو بكرة.',
      fail: 'حصلت مشكلة، حاول تاني بعد شوية.'
    },
    en: {
      sub: 'Your AI assistant ✦',
      ph: 'Type your message...',
      send: 'Send',
      clear: 'Clear',
      dir: 'ltr',
      greet: "Hi! I'm nexus_ai. Ask me anything about your studies.",
      off: 'nexus_ai is not switched on yet. You will be able to chat with it soon.',
      login: 'Sign in to chat with nexus_ai.',
      limit: "We've reached the limit for now. Please try again later or tomorrow.",
      fail: 'Something went wrong, please try again in a moment.'
    }
  };
  var STYLE = [
    '.nxa{position:relative;display:flex;flex-direction:column;height:100%;min-height:0;color:inherit}',
    '.nxa-head{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid rgba(127,127,127,.2)}',
    '.nxa-av{width:42px;height:42px;border-radius:50%;display:flex;align-items:center;justify-content:center;background:rgba(44,243,234,.15);color:#2cf3ea;font-weight:700;flex:0 0 auto}',
    '.nxa-tt{flex:1;min-width:0;display:flex;flex-direction:column}',
    '.nxa-tt small{opacity:.7;font-size:12px}',
    '.nxa-hb{border:1px solid rgba(127,127,127,.3);background:transparent;color:inherit;border-radius:8px;padding:4px 10px;cursor:pointer;font:inherit;font-size:12px}',
    '.nxa-msgs{flex:1;min-height:0;overflow:auto;padding:12px;display:flex;flex-direction:column;gap:8px}',
    '.nxa-row{display:flex}',
    '.nxa-row.me{justify-content:flex-end}',
    '.nxa-b{max-width:80%;padding:8px 12px;border-radius:12px;background:rgba(127,127,127,.12);white-space:pre-wrap;word-wrap:break-word;line-height:1.6}',
    '.nxa-row.me .nxa-b{background:rgba(44,243,234,.18)}',
    '.nxa-bar{display:flex;gap:8px;padding:10px 12px;border-top:1px solid rgba(127,127,127,.2)}',
    '.nxa-in{flex:1;min-width:0;resize:none;border:1px solid rgba(127,127,127,.3);border-radius:10px;padding:8px 10px;background:transparent;color:inherit;font:inherit;max-height:120px}',
    '.nxa-send{border:0;border-radius:10px;padding:0 16px;background:#2cf3ea;color:#04242a;font:inherit;font-weight:700;cursor:pointer}',
    '.nxa-send:disabled{opacity:.5;cursor:default}'
  ].join('');

  var log = [];
  var busy = false;
  var botActive = false;

  function siteLang() {
    return document.documentElement.lang === 'ar' ? 'ar' : 'en';
  }
  function tx() {
    return T[siteLang()];
  }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function endpoint() {
    var u = (window.NX_CHAT && window.NX_CHAT.AI_ENDPOINT) || '';
    return /^https:\/\//.test(u) && u.indexOf('PLACEHOLDER') === -1 ? u : '';
  }
  function bubble(me, text) {
    var row = el('div', 'nxa-row' + (me ? ' me' : ''));
    var b = el('div', 'nxa-b', text);
    b.dir = 'auto';
    row.appendChild(b);
    return row;
  }
  function applyRowState() {
    document.querySelectorAll(ROW_SEL).forEach(function (r) {
      r.classList.toggle('on', botActive);
    });
  }
  function draw() {
    var M = document.getElementById('chMain');
    if (!M) return;
    var t = tx();
    M.innerHTML = '';
    var wrap = el('div', 'nxa');
    wrap.dir = t.dir;
    wrap.lang = siteLang();

    var head = el('div', 'nxa-head');
    head.appendChild(el('span', 'nxa-av', 'AI'));
    var tt = el('div', 'nxa-tt');
    tt.appendChild(el('b', null, 'NEXUS_AI'));
    tt.appendChild(el('small', null, t.sub));
    head.appendChild(tt);
    var cl = el('button', 'nxa-hb', t.clear);
    cl.type = 'button';
    cl.onclick = function () {
      if (busy) return;
      log = [];
      draw();
    };
    head.appendChild(cl);
    wrap.appendChild(head);

    var list = el('div', 'nxa-msgs');
    list.appendChild(bubble(false, t.greet));
    log.forEach(function (m) {
      list.appendChild(bubble(m.me, m.text));
    });
    if (busy) list.appendChild(bubble(false, '…'));
    wrap.appendChild(list);

    var form = el('form', 'nxa-bar');
    var input = el('textarea', 'nxa-in');
    input.rows = 1;
    input.maxLength = MAX_CHARS;
    input.placeholder = t.ph;
    input.dir = 'auto';
    var send = el('button', 'nxa-send', t.send);
    send.type = 'submit';
    send.disabled = busy;
    form.appendChild(input);
    form.appendChild(send);
    function go() {
      var v = input.value.trim();
      if (!v || busy) return;
      ask(v);
    }
    form.onsubmit = function (e) {
      e.preventDefault();
      go();
    };
    input.onkeydown = function (e) {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        go();
      }
    };
    wrap.appendChild(form);

    M.appendChild(wrap);
    list.scrollTop = list.scrollHeight;
  }
  function ask(text) {
    var t = tx();
    // The last few turns go along so follow-up questions make sense (the server caps them again).
    var history = log.slice(-6).map(function (m) {
      return { role: m.me ? 'user' : 'assistant', content: m.text };
    });
    log.push({ me: true, text: text.slice(0, MAX_CHARS) });
    var url = endpoint();
    if (!url) {
      log.push({ me: false, text: t.off });
      draw();
      return;
    }
    busy = true;
    draw();

    var headers = { 'Content-Type': 'application/json' };
    var A = window.NXAuth;
    if (A && A.session && A.session.access_token) {
      headers.Authorization = 'Bearer ' + A.session.access_token;
    }
    var ctl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = setTimeout(function () {
      if (ctl) ctl.abort();
    }, TIMEOUT_MS);
    var reply = t.fail;

    fetch(url, {
      method: 'POST',
      headers: headers,
      body: JSON.stringify({ message: text, history: history, lang: siteLang() }),
      credentials: 'omit',
      signal: ctl ? ctl.signal : undefined
    })
      .then(function (r) {
        if (r.status === 401) {
          reply = t.login;
          return null;
        }
        if (r.status === 429) {
          reply = t.limit;
          return null;
        }
        if (!r.ok) return null;
        return r.json();
      })
      .then(function (j) {
        if (j && typeof j.reply === 'string' && j.reply.trim()) {
          reply = j.reply.trim().slice(0, 4000);
        }
      })
      .catch(function () {})
      .then(function () {
        clearTimeout(timer);
        busy = false;
        log.push({ me: false, text: reply });
        if (botActive) draw();
      });
  }
  function open() {
    var R = document.getElementById('chR');
    var M = document.getElementById('chMain');
    if (!M) {
      console.error('[NEXUS_AI] chat pane is not ready');
      return false;
    }
    botActive = true;
    applyRowState();
    if (R) R.classList.add('open');
    draw();
    return true;
  }
  function close() {
    botActive = false;
    applyRowState();
    var R = document.getElementById('chR');
    if (R) R.classList.remove('open');
  }

  var s = document.createElement('style');
  s.textContent = STYLE;
  document.head.appendChild(s);

  // Clicking any other row in the chat list turns this bot's highlight off.
  document.addEventListener('click', function (e) {
    var inList = e.target && e.target.closest ? e.target.closest('#chIt') : null;
    if (!inList) return;
    if (e.target.closest(ROW_SEL)) return;
    botActive = false;
    applyRowState();
  }, true);

  // The chat list is redrawn often; keep this row's highlight in step with the pane.
  var pend = 0;
  var observer = new MutationObserver(function () {
    clearTimeout(pend);
    pend = setTimeout(applyRowState, 150);
  });
  observer.observe(document.body, { childList: true, subtree: true });

  window.NXA_AI = {
    open: open,
    close: close
  };
})();
