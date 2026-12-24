/*
 * KURO SNS  Christmas Special 2026  —  christmas-special.js
 * ----------------------------------------------------------------
 * 12/24 (eve) と 12/25 (day) だけ特別演出を出す。日付は日本時間で判定。
 * 該当日以外は何もしない（CSSも読み込まない）。12/26 になったら、
 * ページを開いたままでも自動で特別演出を外す（30秒ごとに時計を確認）。
 *
 *   <script src="/christmas-special/christmas-special.js?v=20261224-1" defer></script>
 *
 * 通信は一切しません（fetch / XHR / Supabase / Turso / Worker へのアクセスなし）。
 * 保存するのは「プレゼントを開いた／バナーを閉じた」だけ（この端末の localStorage）。
 *
 * 動作確認用: URL に ?xmas=eve / ?xmas=day / ?xmas=off を付けると、その日の表示を試せます。
 * ----------------------------------------------------------------
 */
(function () {
  'use strict';
  if (window.__xmasSpecial) return;
  window.__xmasSpecial = true;

  var YEAR = 2026;
  var CSS_HREF = '/christmas-special/christmas-special.css?v=20261224-1';
  var root = document.documentElement;

  /* ---------- 日付判定（日本時間） ---------- */
  function jst(ts) {
    var d = new Date((ts == null ? Date.now() : ts) + 9 * 3600 * 1000);
    return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() };
  }
  function modeFor(ts) {
    var t = jst(ts);
    if (t.y === YEAR && t.m === 12) {
      if (t.d === 24) return 'eve';
      if (t.d === 25) return 'day';
    }
    return null;
  }
  window.__xmasSpecialMode = modeFor; // テスト用

  var pv;
  try {
    var q = new URLSearchParams(location.search).get('xmas');
    if (q === 'eve' || q === 'day' || q === 'off') pv = q;
  } catch (e) {}
  function current() {
    if (pv === 'off') return null;
    return pv || modeFor();
  }

  /* ---------- 端末内の保存（失敗しても動く） ---------- */
  var mem = {};
  function sget(k) { try { return localStorage.getItem(k); } catch (e) { return mem[k] || null; } }
  function sset(k, v) { try { localStorage.setItem(k, v); } catch (e) { mem[k] = v; } }
  function key(kind, mode) { return 'kuroXmasSpecial2026:' + kind + ':' + mode; }

  /* ---------- 文言 ---------- */
  var TEXT = {
    eve: {
      title: 'Christmas Eve 2026',
      sub: '12月24日だけの特別な夜。プレゼントを開いてみてください。',
      subOpen: '今夜だけのメッセージが届きました。',
      msg: '今夜はクリスマスイブ。KURO SNSをいつも使ってくれてありがとう。あたたかくて、ちょっと特別な夜になりますように。'
    },
    day: {
      title: 'Merry Christmas 2026',
      sub: '12月25日だけのメッセージが届いています。プレゼントを開いてみてください。',
      subOpen: '今日だけのメッセージが届きました。',
      msg: 'メリークリスマス！今日という日を、KURO SNSでいっしょに過ごせてうれしいです。素敵な一日になりますように。'
    }
  };

  /* ---------- 状態 ---------- */
  var active = null, layer = null, fx = null, banner = null, link = null;
  var sparkTimer = null, hostObs = null;

  function el(tag, cls, parent) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (parent) parent.appendChild(e);
    return e;
  }

  /* ---------- きらめき（金色の星をときどき） ---------- */
  function startSparks(mode) {
    stopSparks();
    var every = mode === 'day' ? 1100 : 1600;
    sparkTimer = setInterval(function () {
      if (document.hidden || !fx) return;
      if (fx.querySelectorAll('.xs-spark').length > 6) return;
      var s = el('i', 'xs-spark', fx), size = 10 + Math.random() * 16;
      s.style.width = s.style.height = size + 'px';
      s.style.left = (Math.random() * 96) + '%';
      s.style.top = (mode === 'eve' ? Math.random() * 42 : Math.random() * 88) + '%';
      s.addEventListener('animationend', function () { if (s.parentNode) s.parentNode.removeChild(s); });
    }, every);
  }
  function stopSparks() { if (sparkTimer) { clearInterval(sparkTimer); sparkTimer = null; } }

  /* ---------- プレゼント開封の紙吹雪 ---------- */
  function burst(x, y) {
    if (!fx || !fx.animate) return;
    var colors = ['#ffd76a', '#ff6b7a', '#6ee7a0', '#7fb8ff', '#ffffff', '#ffe9a8'];
    for (var n = 0; n < 40; n++) {
      var p = el('i', '', fx), s = 5 + Math.random() * 7, c = colors[n % colors.length];
      p.style.cssText = 'position:absolute;pointer-events:none;left:' + x + 'px;top:' + y + 'px;width:' + s + 'px;height:' + (n % 3 ? s : s * 0.5) + 'px;background:' + c +
        ';border-radius:' + (n % 4 === 0 ? '50%' : '1px') + ';box-shadow:0 0 6px ' + c;
      var ang = (-90 + (Math.random() - 0.5) * 140) * Math.PI / 180, dist = 90 + Math.random() * 150;
      var dx = Math.cos(ang) * dist, up = Math.sin(ang) * dist, fall = 80 + Math.random() * 120, rot = (Math.random() - 0.5) * 900;
      var a = p.animate([
        { transform: 'translate(0,0) rotate(0)', opacity: 1 },
        { transform: 'translate(' + dx * 0.7 + 'px,' + up + 'px) rotate(' + rot * 0.6 + 'deg)', opacity: 1, offset: 0.45 },
        { transform: 'translate(' + dx + 'px,' + (up + fall) + 'px) rotate(' + rot + 'deg)', opacity: 0 }
      ], { duration: 1400 + Math.random() * 900, easing: 'cubic-bezier(.2,.7,.4,1)', fill: 'forwards' });
      a.onfinish = (function (node) { return function () { if (node.parentNode) node.parentNode.removeChild(node); }; })(p);
    }
  }

  /* ---------- ホームの限定バナー ---------- */
  var GIFT_SVG =
    '<svg viewBox="0 0 50 50" aria-hidden="true">' +
    '<path class="xb-star" d="M25 2l2.6 5.4 5.9.8-4.3 4.2 1 5.9L25 15.4l-5.2 2.9 1-5.9-4.3-4.2 5.9-.8z" fill="#ffd76a"/>' +
    '<rect x="7" y="23" width="36" height="22" rx="3" fill="#e0384c"/>' +
    '<rect x="22" y="23" width="6" height="22" fill="#ffd76a"/>' +
    '<g class="xb-lid"><rect x="4" y="15" width="42" height="10" rx="3" fill="#f05a6c"/>' +
    '<rect x="22" y="15" width="6" height="10" fill="#ffd76a"/>' +
    '<path d="M25 15c-6-9-13-6-10-2 2 3 10 2 10 2zM25 15c6-9 13-6 10-2-2 3-10 2-10 2z" fill="#ffd76a"/></g>' +
    '</svg>';

  function hostEl() {
    return document.getElementById('feed') ||
      document.querySelector('#view-home .feedscroll') ||
      document.querySelector('.feedscroll');
  }

  function buildBanner(mode) {
    var T = TEXT[mode];
    var b = document.createElement('section');
    b.id = 'xmasBanner';
    b.setAttribute('aria-label', 'KURO SNS クリスマススペシャル 2026');
    var lights = '';
    for (var i = 0; i < 16; i++) lights += '<i style="--i:' + i + '"></i>';
    b.innerHTML =
      '<button type="button" class="xb-close" aria-label="バナーを閉じる">×</button>' +
      '<div class="xb-main"><div class="xb-text">' +
      '<div class="xb-kicker">KURO SNS CHRISTMAS SPECIAL 2026</div>' +
      '<div class="xb-title"></div><p class="xb-sub"></p>' +
      '<div class="xb-msg" aria-live="polite"><p></p></div></div>' +
      '<button type="button" class="xb-gift" aria-label="プレゼントを開く">' + GIFT_SVG + '<span>プレゼントを開く</span></button></div>' +
      '<div class="xb-lights" aria-hidden="true">' + lights + '</div>';
    b.querySelector('.xb-title').textContent = T.title;
    b.querySelector('.xb-sub').textContent = T.sub;
    var msg = b.querySelector('.xb-msg p');
    msg.textContent = T.msg;
    var sig = document.createElement('small');
    sig.textContent = '— KURO SNS';
    msg.appendChild(sig);

    var gift = b.querySelector('.xb-gift'), label = gift.querySelector('span');
    function setOpen() {
      b.classList.add('open');
      b.querySelector('.xb-sub').textContent = T.subOpen;
      label.textContent = 'ひらいたよ';
      gift.setAttribute('aria-label', 'プレゼントはもう開いています。もう一度ひらく');
    }
    if (sget(key('opened', mode)) === '1') setOpen();
    gift.addEventListener('click', function () {
      var r = gift.getBoundingClientRect();
      var first = !b.classList.contains('open');
      if (first) { setOpen(); sset(key('opened', mode), '1'); }
      burst(r.left + r.width / 2, r.top + r.height / 3);
    });
    b.querySelector('.xb-close').addEventListener('click', function () {
      sset(key('hide', mode), '1');
      if (b.parentNode) b.parentNode.removeChild(b);
      banner = null;
    });
    return b;
  }

  function ensureBanner() {
    if (!active) return;
    if (sget(key('hide', active)) === '1') return;
    var host = hostEl();
    if (!host) return;
    if (banner && banner.parentNode === host) return;
    if (banner && banner.parentNode) banner.parentNode.removeChild(banner);
    banner = buildBanner(active);
    host.insertBefore(banner, host.firstChild);
    if (hostObs) hostObs.disconnect();
    if (window.MutationObserver) {
      hostObs = new MutationObserver(function () {
        if (active && banner && banner.parentNode !== host) setTimeout(ensureBanner, 0);
      });
      hostObs.observe(host, { childList: true });
    }
  }

  /* ---------- 有効化／解除 ---------- */
  function setup(mode) {
    active = mode;
    root.setAttribute('data-xmas-special', mode);
    if (!link) {
      link = document.createElement('link');
      link.rel = 'stylesheet';
      link.id = 'xmasSpecialCss';
      link.href = CSS_HREF;
      document.head.appendChild(link);
    }
    if (!layer) {
      layer = el('div', '', document.body);
      layer.id = 'xmasSpecial';
      layer.setAttribute('aria-hidden', 'true');
      el('div', 'xs-sky', layer);
      el('div', 'xs-bokeh', layer);
      fx = el('div', 'xs-fx', layer);
    }
    startSparks(mode);
    if (banner && banner.parentNode) banner.parentNode.removeChild(banner);
    banner = null;
    ensureBanner();
    [1000, 3000, 7000].forEach(function (ms) { setTimeout(ensureBanner, ms); });
  }

  function teardown() {
    active = null;
    stopSparks();
    if (hostObs) { hostObs.disconnect(); hostObs = null; }
    root.removeAttribute('data-xmas-special');
    [banner, layer, link].forEach(function (n) { if (n && n.parentNode) n.parentNode.removeChild(n); });
    banner = layer = fx = link = null;
  }

  function apply() {
    var m = current();
    if (m === active) { if (m) ensureBanner(); return; }
    if (!m) teardown(); else setup(m);
  }

  apply();
  // 日付をまたいだら自動で切り替え／解除（通信なし・時計の確認だけ）
  if (!pv) setInterval(apply, 30000);
})();
