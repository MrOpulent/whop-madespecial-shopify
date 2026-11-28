/* mscoll: mini buy box cards, who-is-it-for chips, delivery line, sticky offer bar.
   Quick add uses the same bundle property the product pages use (properties.__kaching_bundles), read live from the
   product page's Kaching settings on first interaction. If anything is missing the card sends the shopper to the product page. */
(function () {
  'use strict';
  var root = document.querySelector('.mscoll');
  if (!root || root.__mc) return;
  root.__mc = 1;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var money = function (c) { return '$' + (Math.round(c) / 100).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ','); };
  var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* product page links keep the visitor's UTMs and click ids (the view parameter is dropped) */
  (function () {
    var p = new URLSearchParams(location.search); p.delete('view');
    var qs = p.toString(); if (!qs) return;
    $$('a[data-pdp]', root).forEach(function (a) { a.href = a.getAttribute('href').split('?')[0] + '?' + qs; });
  })();

  /* ---------- delivery window: same logic as the product pages ---------- */
  (function () {
    var p = $('#mc-eta'); if (!p) return;
    function add(d, n) { d = new Date(d); while (n > 0) { d.setDate(d.getDate() + 1); var w = d.getDay(); if (w !== 0 && w !== 6) n--; } return d; }
    var now = new Date(), a = add(now, 2 + 5), b = add(now, 3 + 10);
    var f = function (d) { return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }); };
    $('#mc-eta-d').textContent = f(a) + ' – ' + f(b);
    var xm = new Date(now.getFullYear(), 11, 23);
    if (b <= xm && now.getMonth() >= 9) $('#mc-eta-x').textContent = ', in time for Christmas';
    p.hidden = false;
  })();

  /* ---------- who is it for ---------- */
  var chips = $$('.mc-chip', root), cards = $$('.mc[data-mc]', root);
  chips.forEach(function (c) {
    c.addEventListener('click', function () {
      var on = c.getAttribute('aria-pressed') !== 'true';
      chips.forEach(function (x) { x.setAttribute('aria-pressed', 'false'); });
      cards.forEach(function (card) { card.classList.remove('is-pick'); var t = $('.mc-tag', card); if (t) t.hidden = true; });
      if (!on) return;
      c.setAttribute('aria-pressed', 'true');
      var card = $('.mc[data-mc="' + c.getAttribute('data-pick') + '"]', root); if (!card) return;
      card.classList.add('is-pick');
      var t = $('.mc-tag', card); if (t) { t.textContent = 'Our pick for ' + c.getAttribute('data-who'); t.hidden = false; }
      var r = card.getBoundingClientRect();
      if (r.top < 70 || r.bottom > innerHeight - 20) card.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
    });
  });

  /* ---------- Kaching settings, read from the product page ---------- */
  var kcache = {};
  function loadK(d) {
    if (kcache[d.handle]) return kcache[d.handle];
    var key = 'mscoll-k:' + d.handle;
    try { var s = JSON.parse(sessionStorage.getItem(key) || 'null'); if (s && Date.now() - s.t < 6e5) return (kcache[d.handle] = Promise.resolve(s.k)); } catch (e) {}
    kcache[d.handle] = fetch('/products/' + d.handle, { credentials: 'same-origin', headers: { Accept: 'text/html' } })
      .then(function (r) { if (!r.ok) throw new Error('pdp ' + r.status); return r.text(); })
      .then(function (h) {
        var m = h.match(/<script[^>]*class="kaching-bundles-deal-block-settings"[^>]*>([\s\S]*?)<\/script>/);
        if (!m) throw new Error('no kaching settings');
        var s = JSON.parse(m[1]);
        if (!s.nanoId || !s.versionId || !s.dealBars) throw new Error('bad kaching settings');
        var k = { deal: s.nanoId, v: s.versionId, rounding: !!s.priceRounding, bars: {} };
        s.dealBars.forEach(function (b) { k.bars[b.quantity] = { id: b.id, type: b.discountType, val: b.discountValue }; });
        try { sessionStorage.setItem(key, JSON.stringify({ t: Date.now(), k: k })); } catch (e) {}
        return k;
      });
    kcache[d.handle].catch(function () { delete kcache[d.handle]; });
    return kcache[d.handle];
  }
  function barTotal(k, q, unit) {
    var b = k.bars[q]; if (!b) return null;
    if (b.type === 'specific') return Math.round(b.val * 100);
    if (b.type === 'percentage') { var c = unit * q * (100 - b.val) / 100; return k.rounding ? Math.floor(c / 100) * 100 + 99 : Math.round(c); }
    return q === 1 ? unit : null;
  }

  /* ---------- one card ---------- */
  function Card(el) {
    var buy = $('[data-buy]', el); if (!buy) return;
    var d = JSON.parse($('.mc-data', el).textContent);
    var st = { q: 2, mix: false, c: [], total: d.t };
    var colors = d.colors.filter(function (c) { return c.a; });
    var first = colors.length ? colors[0].n : null;
    for (var i = 0; i < 4; i++) st.c.push(first);
    var colsEl = $('[data-cols]', buy), cap = $('[data-cap]', buy), addB = $('[data-add]', buy), err = $('[data-err]', buy);
    var addT = $('[data-add-t]', buy), addP = $('[data-add-p]', buy), busy = false;

    function swRow(i, label) {
      var h = '<div class="mc-row"><span class="n">' + label + '</span><span class="mc-sws" role="radiogroup" aria-label="' + (label.replace(/<[^>]+>/g, '')) + '">';
      colors.forEach(function (c) {
        h += '<label class="mc-sw" title="' + c.n + '"><input type="radio" name="' + d.handle + '-c' + i + '" value="' + c.n + '"' + (st.c[i] === c.n ? ' checked' : '') + ' aria-label="' + c.n + '"><i style="background:' + c.h + '"></i></label>';
      });
      return h + '</span>';
    }
    function drawCols() {
      if (!colsEl || !colors.length) return;
      var h = '';
      if (st.q > 1 && st.mix) {
        for (var i = 0; i < st.q; i++) h += swRow(i, 'Drum ' + (i + 1)) + (i === 0 ? '<button type="button" class="mc-mix" data-mix>One color</button>' : '') + '</div>';
      } else {
        h += swRow(0, '<b class="cn">' + st.c[0] + '</b>') + (st.q > 1 ? '<button type="button" class="mc-mix" data-mix>Mix colors</button>' : '') + '</div>';
      }
      colsEl.innerHTML = h;
    }
    function names() { return ['', 'One drum', 'Keep one, give one', 'Family set', 'Gift the whole list']; }
    function paint() {
      [1, 2, 3, 4].forEach(function (n) { var b = $('[data-t="' + n + '"]', buy); if (b) b.textContent = money(st.total[n]); });
      var save = d.unit * st.q - st.total[st.q];
      cap.innerHTML = st.q === 1 ? 'One drum' + (st.total[2] < d.unit * 2 ? ' · <b>2 or more saves</b>' : '') : '<b>' + names()[st.q] + '</b> · save <span class="num">' + money(save) + '</span>';
      addT.textContent = st.q === 1 ? 'Add to bag' : 'Add ' + st.q + ' to bag';
      addP.textContent = money(st.total[st.q]);
    }
    $$('input[name="pk-' + el.getAttribute('data-mc') + '"]', buy).forEach(function (r) {
      r.addEventListener('change', function () { st.q = +r.value; if (st.q === 1) st.mix = false; paint(); drawCols(); err.hidden = true; });
    });
    if (colsEl) {
      colsEl.addEventListener('change', function (e) {
        var inp = e.target; if (inp.type !== 'radio') return;
        var i = +inp.name.split('-c').pop();
        if (!st.mix) { for (var j = 0; j < 4; j++) st.c[j] = inp.value; var cn = $('.cn', colsEl); if (cn) cn.textContent = inp.value; }
        else st.c[i] = inp.value;
      });
      colsEl.addEventListener('click', function (e) {
        if (!e.target.closest('[data-mix]')) return;
        st.mix = !st.mix; if (!st.mix) { for (var j = 1; j < 4; j++) st.c[j] = st.c[0]; } drawCols();
      });
    }
    /* warm the Kaching settings on first intent */
    var warmed = false;
    function warm() { if (warmed) return; warmed = true; loadK(d).then(function (k) {
      [2, 3, 4, 1].forEach(function (n) { var t = barTotal(k, n, d.unit); if (t) st.total[n] = t; }); paint();
    }, function () {}); }
    ['pointerenter', 'touchstart', 'focusin', 'pointerdown'].forEach(function (ev) { buy.addEventListener(ev, warm, { passive: true, once: true }); });

    function fail(msg) {
      err.innerHTML = msg + ' <a href="' + el.getAttribute('data-url') + '">Open the product page</a>'; err.hidden = false;
    }
    function openDrawer(data) {
      setTimeout(function () {
        if (document.documentElement.classList.contains('essential-cart__open')) return;
        var cd = document.querySelector('cart-drawer');
        try { if (cd && typeof cd.renderContents === 'function') { cd.renderContents(data); return; } } catch (e) {}
        location.href = '/cart';
      }, 900);
    }
    addB.addEventListener('click', function () {
      if (busy) return; busy = true; err.hidden = true;
      var label = addT.textContent; addB.disabled = true; addT.textContent = 'Adding…';
      loadK(d).then(function (k) {
        var bar = k.bars[st.q]; if (!bar) throw new Error('no bar for ' + st.q);
        var prop = JSON.stringify({ deal: k.deal, pp: d.pid, main: true, v: k.v, bid: bar.id });
        var ids = [], counts = {};
        for (var i = 0; i < st.q; i++) {
          var id = colors.length ? (colors.filter(function (c) { return c.n === st.c[i]; })[0] || colors[0]).id : d.single;
          if (!counts[id]) { counts[id] = 0; ids.push(id); } counts[id]++;
        }
        var items = ids.map(function (id) { return { id: id, quantity: counts[id], properties: { __kaching_bundles: prop } }; });
        return fetch('/cart/add.js', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ items: items, sections: 'cart-drawer,cart-icon-bubble', sections_url: location.pathname }) });
      }).then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.description || j.message || 'add failed'); return j; }); })
        .then(function (data) { addT.textContent = 'Added'; openDrawer(data); setTimeout(function () { addT.textContent = label; addB.disabled = false; busy = false; }, 1600); })
        .catch(function (e) { addB.disabled = false; busy = false; addT.textContent = label; fail('That one didn’t add.'); if (window.console) console.info('mscoll add', e && e.message); });
    });
    paint(); drawCols();
  }
  cards.forEach(Card);

  /* ---------- sticky offer bar: shows once the cards are scrolled past ---------- */
  var bar = $('#mscoll-bar'), grid = $('[data-mcs]', root);
  if (bar && grid && 'IntersectionObserver' in window) {
    new IntersectionObserver(function (es) {
      var e = es[0]; bar.classList.toggle('on', !e.isIntersecting && e.boundingClientRect.top < 0);
    }, { threshold: 0 }).observe(grid);
    var go = bar.querySelector('a'); if (go) go.addEventListener('click', function (e) { e.preventDefault(); grid.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' }); });
  }
})();
