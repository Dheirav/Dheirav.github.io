/* Codex screen: a list of small projects on the left, the selected one on the right.
 *
 * Contract: window.PortfolioComponents.codex.mount(el) fills `el` (an empty div) and returns
 * { ready, destroy }. `ready` resolves to true when entries.json loaded and the screen is built,
 * and to false when it did not; in that case `el` holds one short line and the caller keeps its
 * own plain list. The same result is on el.dataset.codex ("ready" or "failed").
 *
 * Layout is chosen by CSS container queries on the component's own root (codex.css), so it follows
 * the column it is placed in, not the window. This file only builds the markup and handles keys.
 *
 * Accessibility model: the list is a listbox, rows are options with a roving tabindex, and the
 * selection follows focus (the detail pane changes at once, as the brief asks). The three group
 * chips are toggle buttons that filter the list.
 */
(function () {
  'use strict';

  window.PortfolioComponents = window.PortfolioComponents || {};

  // Captured while the script loads, because document.currentScript is null afterwards.
  var SCRIPT_SRC = (document.currentScript && document.currentScript.src) || '';
  var BASE_URL = SCRIPT_SRC ? new URL('.', SCRIPT_SRC).href : '';
  var SVG_NS = 'http://www.w3.org/2000/svg';
  var uid = 0;

  function h(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function ensureStylesheet() {
    if (!BASE_URL) return;
    var href = new URL('codex.css', BASE_URL).href;
    var links = document.querySelectorAll('link[rel="stylesheet"]');
    for (var i = 0; i < links.length; i++) if (links[i].href === href) return;
    var l = document.createElement('link');
    l.rel = 'stylesheet';
    l.href = href;
    document.head.appendChild(l);
  }

  // The shared kit (buttons, type) must come before codex.css so this file only has to add layout.
  // The real page already links it; this covers demo.html and any page that forgot.
  function ensureKit() {
    if (!BASE_URL) return;
    var href = new URL('../../kit/kit.css', BASE_URL).href;
    var links = document.querySelectorAll('link[rel="stylesheet"]');
    var own = null;
    for (var i = 0; i < links.length; i++) {
      if (links[i].href === href) return;
      if (links[i].href === new URL('codex.css', BASE_URL).href) own = links[i];
    }
    var l = document.createElement('link');
    l.rel = 'stylesheet';
    l.href = href;
    if (own) own.parentNode.insertBefore(l, own); else document.head.appendChild(l);
  }

  // One <svg> per use. shape-rendering keeps the pixel edges sharp at any scale.
  function sprite(data) {
    var svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 ' + data.size + ' ' + data.size);
    svg.setAttribute('shape-rendering', 'crispEdges');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    data.paths.forEach(function (p) {
      var path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', p.d);
      path.setAttribute('fill', p.fill);
      svg.appendChild(path);
    });
    return svg;
  }

  function reducedMotion() {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  function build(root, data) {
    var id = 'g-codex-' + (++uid);
    var entries = data.entries;
    var groups = data.groups;
    var state = { filter: 'all', selected: entries[0].repo };

    root.textContent = '';
    var inner = h('div', 'g-codex-inner');
    root.appendChild(inner);

    /* ----- header: title and group chips ----- */
    var head = h('div', 'g-codex-head');
    head.appendChild(h('p', 'g-codex-title k-label', 'Codex'));
    var chips = h('div', 'g-codex-chips k-seg');
    chips.setAttribute('role', 'group');
    chips.setAttribute('aria-label', 'Show');
    var chipEls = {};
    [{ id: 'all', short: 'All', label: 'All projects' }].concat(groups).forEach(function (g) {
      var b = h('button', null, g.short);
      b.type = 'button';
      b.setAttribute('aria-label', g.label || g.short);
      b.addEventListener('click', function () { setFilter(g.id); });
      chips.appendChild(b);
      chipEls[g.id] = b;
    });
    head.appendChild(chips);
    inner.appendChild(head);

    /* ----- body: list and detail ----- */
    var body = h('div', 'g-codex-body');
    inner.appendChild(body);

    var list = h('div', 'g-codex-list');
    list.id = id + '-list';
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', 'Projects');
    body.appendChild(list);

    var detail = h('section', 'g-codex-detail');
    detail.id = id + '-detail';
    detail.setAttribute('aria-label', 'Selected project');
    body.appendChild(detail);
    list.setAttribute('aria-controls', detail.id);

    /* ----- list rows, built once; filtering only hides groups ----- */
    var rows = {};        // repo -> option element
    var groupEls = {};    // group id -> wrapper element
    groups.forEach(function (g) {
      var wrap = h('div', 'g-codex-group');
      wrap.setAttribute('role', 'group');
      var hid = id + '-g-' + g.id;
      var gh = h('h3', 'g-codex-group-h k-label', g.label);
      gh.id = hid;
      wrap.setAttribute('aria-labelledby', hid);
      wrap.appendChild(gh);
      var items = h('div', 'g-codex-items');
      wrap.appendChild(items);
      list.appendChild(wrap);
      groupEls[g.id] = wrap;

      entries.filter(function (e) { return e.group === g.id; }).forEach(function (e) {
        var o = h('div', 'g-codex-item');
        o.id = id + '-o-' + e.repo;
        o.setAttribute('role', 'option');
        o.setAttribute('aria-selected', 'false');
        o.tabIndex = -1;
        o.dataset.repo = e.repo;
        var ic = h('span', 'g-codex-icon');
        ic.appendChild(sprite(e.sprite));
        o.appendChild(ic);
        var tx = h('span', 'g-codex-text');
        tx.appendChild(h('span', 'g-codex-kind k-body', e.kind));
        var meta = h('span', 'g-codex-meta k-micro k-num');
        meta.appendChild(h('span', 'g-codex-no', e.number));
        meta.appendChild(h('span', 'g-codex-name', e.name));
        tx.appendChild(meta);
        o.appendChild(tx);
        o.addEventListener('click', function () {
          select(e.repo, { focus: true, fromPointer: true });
        });
        items.appendChild(o);
        rows[e.repo] = o;
      });
    });

    /* ----- detail ----- */
    var dSpritePanel = h('div', 'g-codex-art');
    var dNo = h('p', 'g-codex-d-no k-small k-num');
    var dGroup = h('p', 'g-codex-d-group k-small');
    var dKind = h('h4', 'g-codex-d-kind k-h k-h--big');
    var dLink = h('a', 'g-codex-link k-body');
    var dLinkName = h('span', 'g-codex-link-name');
    var dLinkCta = h('span', 'g-codex-link-cta', 'Code on GitHub');
    dLink.appendChild(dLinkName);
    dLink.appendChild(dLinkCta);
    var dText = h('p', 'g-codex-d-text k-body');
    var dQuiet = h('p', 'g-codex-d-quiet k-small');

    var dCopy = h('div', 'g-codex-d-copy');
    [dNo, dGroup, dKind, dLink, dText, dQuiet].forEach(function (n) { dCopy.appendChild(n); });
    var dBody = h('div', 'g-codex-d-body');
    dBody.appendChild(dSpritePanel);
    dBody.appendChild(dCopy);

    var nav = h('div', 'g-codex-nav');
    var prev = h('button', 'k-btn', 'Previous');
    var next = h('button', 'k-btn', 'Next');
    prev.type = next.type = 'button';
    var count = h('span', 'g-codex-count k-small k-num');
    count.setAttribute('aria-live', 'polite');
    nav.appendChild(prev);
    nav.appendChild(count);
    nav.appendChild(next);
    prev.addEventListener('click', function () { move(-1, true); });
    next.addEventListener('click', function () { move(1, true); });

    detail.appendChild(dBody);
    detail.appendChild(nav);

    var groupLabel = {};
    groups.forEach(function (g) { groupLabel[g.id] = g.label; });

    function byRepo(repo) {
      for (var i = 0; i < entries.length; i++) if (entries[i].repo === repo) return entries[i];
      return null;
    }

    function visible() {
      return entries.filter(function (e) { return state.filter === 'all' || e.group === state.filter; });
    }

    function paintDetail(e, animate) {
      dSpritePanel.textContent = '';
      dSpritePanel.appendChild(sprite(e.sprite));
      dNo.textContent = e.number;
      dGroup.textContent = groupLabel[e.group];
      dKind.textContent = e.kind;
      dLinkName.textContent = e.name;
      dLink.href = e.url;
      dLink.setAttribute('aria-label', e.name + ', code on GitHub');
      dText.textContent = e.sentence;
      dQuiet.textContent = e.language + ', since ' + e.year;
      var vis = visible();
      count.textContent = (vis.indexOf(e) + 1) + ' of ' + vis.length;
      prev.disabled = vis.indexOf(e) <= 0;
      next.disabled = vis.indexOf(e) >= vis.length - 1;
      if (animate && !reducedMotion()) {
        // Restart the short fade by removing and re-adding the class around a reflow.
        dBody.classList.remove('g-codex-swap');
        void dBody.offsetWidth;
        dBody.classList.add('g-codex-swap');
      }
    }

    function select(repo, opts) {
      opts = opts || {};
      var e = byRepo(repo);
      if (!e) return;
      state.selected = repo;
      Object.keys(rows).forEach(function (r) {
        var on = r === repo;
        rows[r].setAttribute('aria-selected', on ? 'true' : 'false');
        rows[r].tabIndex = on ? 0 : -1;
      });
      paintDetail(e, !opts.silent);
      if (opts.focus) rows[repo].focus({ preventScroll: !opts.scrollRow });
      if (opts.scrollRow) rows[repo].scrollIntoView({ block: 'nearest' });
      // On a phone the detail sits below the tiles and may be off screen after a tap.
      if (opts.fromPointer) {
        var r = detail.getBoundingClientRect();
        if (r.top > window.innerHeight - 120) {
          detail.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
        }
      }
    }

    // Up and Down in the tile grid go to the nearest tile in the next row up or down, read from
    // the layout (rows differ in length between groups). In the list that is simply the row
    // above or below. Returns an index into the visible entries, or -1 at the first or last row.
    function vertical(vis, i, dir) {
      var cur = rows[vis[i].repo], cx = cur.offsetLeft + cur.offsetWidth / 2, best = -1, bestTop = null, bestDx = 0;
      for (var j = 0; j < vis.length; j++) {
        var o = rows[vis[j].repo];
        if (dir > 0 ? o.offsetTop <= cur.offsetTop : o.offsetTop >= cur.offsetTop) continue;
        var dx = Math.abs(o.offsetLeft + o.offsetWidth / 2 - cx);
        var closer = bestTop === null || (dir > 0 ? o.offsetTop < bestTop : o.offsetTop > bestTop);
        if (closer || (o.offsetTop === bestTop && dx < bestDx)) { best = j; bestTop = o.offsetTop; bestDx = dx; }
      }
      return best;
    }

    function sideways() {
      var vis = visible();
      return vis.length > 1 && rows[vis[0].repo].offsetTop === rows[vis[1].repo].offsetTop;
    }

    function move(delta, focus) {
      var vis = visible();
      var i = vis.indexOf(byRepo(state.selected));
      var j = Math.max(0, Math.min(vis.length - 1, i + delta));
      if (j === i) return;
      select(vis[j].repo, { focus: !!focus, scrollRow: true });
    }

    list.addEventListener('keydown', function (ev) {
      var k = ev.key, vis = visible(), i = vis.indexOf(byRepo(state.selected)), to = null;
      if (k === 'ArrowDown') to = vertical(vis, i, 1);
      else if (k === 'ArrowUp') to = vertical(vis, i, -1);
      else if (k === 'ArrowRight' && sideways()) to = Math.min(vis.length - 1, i + 1);
      else if (k === 'ArrowLeft' && sideways()) to = Math.max(0, i - 1);
      else if (k === 'Home') to = 0;
      else if (k === 'End') to = vis.length - 1;
      else return;
      ev.preventDefault();
      if (to !== null && to >= 0 && to !== i) select(vis[to].repo, { focus: true, scrollRow: true });
    });

    function setFilter(f) {
      state.filter = f;
      Object.keys(chipEls).forEach(function (k) {
        chipEls[k].setAttribute('aria-pressed', k === f ? 'true' : 'false');
      });
      groups.forEach(function (g) { groupEls[g.id].hidden = !(f === 'all' || f === g.id); });
      var vis = visible();
      var keep = vis.some(function (e) { return e.repo === state.selected; });
      select(keep ? state.selected : vis[0].repo, { silent: keep });
    }

    setFilter('all');
    select(state.selected, { silent: true });

    return {
      select: select,
      destroy: function () { root.textContent = ''; }
    };
  }

  window.PortfolioComponents.codex = {
    mount: function (el) {
      ensureKit();
      ensureStylesheet();
      el.classList.add('g-codex');
      var root = h('div', 'g-codex-root');
      el.appendChild(root);

      var api = { ready: null, destroy: function () { el.textContent = ''; el.classList.remove('g-codex'); } };
      var url = BASE_URL ? new URL('entries.json', BASE_URL).href : 'entries.json';

      api.ready = fetch(url)
        .then(function (r) {
          if (!r.ok) throw new Error('HTTP ' + r.status);
          return r.json();
        })
        .then(function (data) {
          if (!data || !data.entries || !data.entries.length) throw new Error('no entries');
          var inst = build(root, data);
          api.select = inst.select;
          el.dataset.codex = 'ready';
          el.dispatchEvent(new CustomEvent('codex:ready', { bubbles: true }));
          return true;
        })
        .catch(function () {
          root.textContent = '';
          var p = h('p', 'g-codex-fail', 'The project browser could not load. The plain list is the full list.');
          p.setAttribute('role', 'status');
          root.appendChild(p);
          el.dataset.codex = 'failed';
          el.dispatchEvent(new CustomEvent('codex:failed', { bubbles: true }));
          return false;
        });
      return api;
    }
  };
})();
