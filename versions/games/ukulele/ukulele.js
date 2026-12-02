/* Ukulele Tiles: a falling-tiles rhythm game whose notes can come from the UkuleleTabsMaker project.
 *
 * Contract: window.PortfolioGames.ukulele.mount(el) fills `el` (an empty div, the console screen).
 * CSS lives in ukulele.css (scoped g-uke-); this file adds the stylesheet itself if it is missing.
 * Songs are plain JSON in songs/, listed in songs/index.json. See README.md for the format.
 *
 * Why the string numbering looks backwards: the tab maker's `string_index` counts staff lines from
 * the top, and tab draws the highest string on top, so 0 is the A string and 3 is the G. The lanes
 * run the other way (G C E A, left to right, like the open strings low to high), so lane = 3 - index.
 */
(function () {
  'use strict';

  window.PortfolioGames = window.PortfolioGames || {};

  var SCRIPT_SRC = (document.currentScript && document.currentScript.src) || '';
  var BASE_URL = SCRIPT_SRC ? new URL('.', SCRIPT_SRC).href : '';

  // Open strings as MIDI numbers, by the tab maker's string_index (A, E, C, G). The G is the high
  // reentrant one, as on a normal soprano ukulele (same table as src/audio/onsets.py there).
  var OPEN_MIDI = [69, 64, 60, 67];
  var LANE_NAMES = ['G', 'C', 'E', 'A'];
  var LANE_KEYS = ['d', 'f', 'j', 'k'];   // silent aliases; the digits are the labelled keys
  var LANE_DIGITS = ['1', '2', '3', '4'];
  var MAX_FRET = 24;

  // Real-time seconds. Wider in practice mode so a slow run is gentle, not just slow.
  var WINDOW_PERFECT = 0.1;
  var WINDOW_GOOD = 0.22;
  var TRAVEL_SECONDS = 2.2;   // top of the screen to the hit line
  var LEAD_SECONDS = 3.2;     // quiet run-in before the first note reaches the line
  var TAIL_SECONDS = 1.3;     // after the last note

  var SPEEDS = [
    { id: 'practice', label: 'Slow', rate: 0.6, hint: 'Slower, with more time to tap.' },
    { id: 'normal', label: 'Normal', rate: 1, hint: 'The speed it was written.' },
    { id: 'quick', label: 'Quick', rate: 1.3, hint: '30 percent faster.' }
  ];

  var PIXEL_FONT = '"Pixelify Sans", "Segoe UI", system-ui, sans-serif';   // short words, 16px and up, never digits
  var NUM_FONT = '"Bricolage Grotesque", "Segoe UI", system-ui, sans-serif';

  /* ---------- small helpers ---------- */

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function store(key, val) {
    try { if (val === undefined) return window.localStorage.getItem('g-uke-' + key); window.localStorage.setItem('g-uke-' + key, val); } catch (e) { /* private window or blocked */ }
    return null;
  }
  function reducedMotion() {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  // The page normally links both. This only fills a gap, so the module also works in a bare demo.
  function ensureStylesheet(rel) {
    if (!SCRIPT_SRC) return;
    var href = new URL(rel, BASE_URL).href;
    var links = document.querySelectorAll('link[rel="stylesheet"]');
    for (var i = 0; i < links.length; i++) {
      if (links[i].href === href) return;
    }
    var l = document.createElement('link');
    l.rel = 'stylesheet';
    l.href = href;
    document.head.appendChild(l);
  }
  // Test hooks exist only when the page URL carries ?debug.
  var DEBUG = /[?&]debug(&|$|=)/.test(window.location.search);

  /* ---------- song loading ---------- */

  // Accepts the tab maker's tabs.json as it is (notes[].time / string_index / fret) and the same
  // keys under shorter names. Anything unusable is dropped and counted, never guessed at.
  function normaliseSong(raw, entry) {
    entry = entry || {};
    var list = Array.isArray(raw) ? raw : (raw && raw.notes) || [];
    var notes = [];
    var dropped = 0;
    var sawConfidence = false;
    for (var i = 0; i < list.length; i++) {
      var n = list[i] || {};
      var t = Number(n.time != null ? n.time : n.t);
      var si = Number(n.string_index != null ? n.string_index : n.string);
      var fret = Number(n.fret != null ? n.fret : n.f);
      if (n.confidence != null) sawConfidence = true;
      if (!isFinite(t) || t < 0 || si !== Math.floor(si) || si < 0 || si > 3 || fret !== Math.floor(fret) || fret < 0 || fret > MAX_FRET) {
        dropped++;
        continue;
      }
      notes.push({ time: t, lane: 3 - si, fret: fret, midi: OPEN_MIDI[si] + fret, state: 0, fade: 0 });
    }
    notes.sort(function (a, b) { return a.time - b.time || a.lane - b.lane; });
    // Two reads of one note a hair apart would stack into one tile.
    var clean = [];
    for (var j = 0; j < notes.length; j++) {
      var prev = null;
      for (var k = clean.length - 1; k >= 0 && notes[j].time - clean[k].time < 0.06; k--) {
        if (clean[k].lane === notes[j].lane) { prev = clean[k]; break; }
      }
      if (prev) dropped++; else clean.push(notes[j]);
    }
    notes = clean;

    var src = (raw && raw.source) || {};
    var meta = (raw && raw.metadata) || {};
    var kind = src.kind || entry.kind || (sawConfidence ? 'tab-maker' : 'unknown');
    var title = (raw && raw.title) || entry.title || meta.title || 'Untitled song';
    var text = src.text || entry.source;
    if (!text) {
      if (kind === 'tab-maker') text = 'Notes read by the tab maker from a video' + (meta.title ? ' (' + meta.title + ')' : '') + '. It can miss notes.';
      else if (kind === 'hand-entered') text = 'Notes typed in by hand. Not tab maker output.';
      else text = 'Where these notes came from is not stated.';
    }
    return { title: title, kind: kind, sourceText: text, extra: src.extra || '', notes: notes, dropped: dropped };
  }

  function fetchJson(url) {
    return fetch(url, { cache: 'no-cache' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status + ' for ' + url);
      return r.json();
    });
  }

  /* ---------- audio: plucked string, Karplus-Strong ---------- */

  // A noise burst circulates in a short delay line and is averaged each pass, which is what a
  // plucked string does: the highs die first. The line length is a whole number of samples, so its
  // pitch is slightly off; playbackRate corrects that exactly rather than living with the error.
  function pluckBuffer(ctx, midi) {
    var sr = ctx.sampleRate;
    var f = 440 * Math.pow(2, (midi - 69) / 12);
    // Measured, not assumed: averaging a sample with the NEXT one makes the loop half a sample short.
    var n = Math.max(2, Math.round(sr / f + 0.5));
    var f0 = sr / (n - 0.5);
    var dur = 1.8;
    var len = Math.floor(sr * dur);
    var buf = ctx.createBuffer(1, len, sr);
    var data = buf.getChannelData(0);
    var line = new Float32Array(n);
    var seed = 12345 + midi * 977;
    var prev = 0;
    for (var i = 0; i < n; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      var noise = (seed / 4294967296) * 2 - 1;
      prev = prev * 0.55 + noise * 0.45; // softer than raw noise: nylon, not steel
      line[i] = prev;
    }
    var g = Math.pow(0.001, 1 / (1.4 * f0));
    var idx = 0;
    var peak = 0;
    for (var s = 0; s < len; s++) {
      var y = line[idx];
      var nx = line[idx + 1 === n ? 0 : idx + 1];
      line[idx] = (y + nx) * 0.5 * g;
      data[s] = y;
      var a = y < 0 ? -y : y;
      if (a > peak) peak = a;
      idx = idx + 1 === n ? 0 : idx + 1;
    }
    var norm = peak > 0 ? 0.9 / peak : 1;
    var attack = Math.floor(sr * 0.003);
    var release = Math.floor(sr * 0.15);
    for (var m = 0; m < len; m++) {
      var env = norm;
      if (m < attack) env *= m / attack;
      if (m > len - release) env *= (len - m) / release;
      data[m] *= env;
    }
    return { buffer: buf, rate: f / f0 };
  }

  /* ---------- castle and sky (original pixel art, Codex palette) ---------- */

  function R(x, y, w, h, c, extra) {
    return '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" fill="' + c + '"' + (extra || '') + '/>';
  }
  // Stepped pyramid roof: left half lit, right half in shade. Rows 4 units high.
  function roof(cx, baseY, halfW, lit, shade) {
    var s = '';
    for (var w = halfW, y = baseY; w >= 4; w -= 4, y -= 4) {
      s += R(cx - w, y - 4, w, 4, lit) + R(cx, y - 4, w, 4, shade);
    }
    return s;
  }
  function windows(x, y, cols, rows, stepX, stepY, cls) {
    var s = '';
    for (var r = 0; r < rows; r++) for (var c = 0; c < cols; c++) {
      var lit = ((r * 3 + c * 5) % 4) !== 1;
      s += R(x + c * stepX, y + r * stepY, 4, 8, lit ? '#e5c04a' : '#1b2230', lit && cls && (r + c) % 3 === 0 ? ' class="' + cls + '"' : '');
    }
    return s;
  }
  function crenels(x, y, w, c) {
    var s = '';
    for (var i = 0; i < w; i += 8) s += R(x + i, y - 4, 4, 4, c);
    return s;
  }
  function puff(x, y, delay, size) {
    return '<rect class="g-uke-puff" x="' + x + '" y="' + y + '" width="' + size + '" height="' + size + '" fill="#9fb2d0" style="animation-delay:' + delay + 's"/>';
  }

  function castleSvg() {
    var body = '#3a4a68', shade = '#2b3548', deep = '#1b2230', red = '#8e1e18', redShade = '#5f1410', grass = '#3f7a45', grassDark = '#2c5632';
    var s = '<svg class="g-uke-castle-svg" viewBox="0 0 400 300" shape-rendering="crispEdges" aria-hidden="true" focusable="false">';
    s += '<g class="g-uke-bob">';
    // Rock underneath, built from steps so it reads as pixel art.
    s += '<polygon points="76,210 324,210 316,224 300,230 292,246 266,254 252,270 228,280 212,298 196,282 176,274 160,256 130,248 114,230 90,224" fill="' + shade + '"/>';
    s += '<polygon points="76,210 200,210 196,282 176,274 160,256 130,248 114,230 90,224" fill="#34415c"/>';
    s += R(120, 232, 28, 4, deep) + R(168, 250, 36, 4, deep) + R(236, 238, 40, 4, deep) + R(210, 262, 24, 4, deep) + R(96, 218, 20, 4, deep);
    s += R(142, 252, 4, 14, shade) + R(262, 252, 4, 12, shade) + R(124, 244, 4, 10, deep);
    // Grass lip on top of the island.
    s += R(76, 204, 248, 8, grass) + R(76, 210, 248, 4, grassDark);
    for (var g = 0; g < 248; g += 20) s += R(80 + g, 200, 4, 4, grass);

    // Back tower, far left, and its hall.
    s += R(86, 162, 24, 42, shade) + R(98, 162, 12, 42, deep);
    s += crenels(86, 162, 24, shade) + roof(98, 152, 16, red, redShade) + R(96, 118, 4, 12, '#9fb2d0') + R(100, 118, 12, 6, '#d6413b');
    s += windows(92, 172, 2, 2, 10, 14);
    s += R(146, 164, 30, 40, body) + R(164, 164, 12, 40, shade) + windows(152, 172, 2, 2, 10, 14);

    // Great keep in the middle.
    s += R(168, 116, 68, 88, body) + R(212, 116, 24, 88, shade);
    s += crenels(168, 116, 68, body);
    s += roof(202, 108, 36, red, redShade);
    s += R(184, 78, 8, 18, shade) + R(184, 74, 8, 4, deep);                 // chimney
    s += windows(176, 128, 4, 3, 14, 18, 'g-uke-win');
    s += R(194, 180, 16, 24, deep) + R(196, 184, 12, 20, '#e5c04a') + R(200, 184, 4, 20, deep);   // door

    // Tall spire on the right.
    s += R(250, 90, 36, 114, body) + R(272, 90, 14, 114, shade);
    s += crenels(250, 90, 36, body) + roof(268, 82, 24, red, redShade);
    s += R(266, 28, 4, 24, '#9fb2d0') + R(270, 28, 14, 8, '#e5c04a');          // flag
    s += windows(256, 102, 3, 5, 10, 18, 'g-uke-win');
    s += R(292, 120, 18, 84, body) + R(302, 120, 8, 84, shade) + roof(301, 112, 12, red, redShade);
    s += R(278, 66, 6, 16, shade) + R(278, 62, 6, 4, deep);                  // chimney

    // Left tower.
    s += R(118, 128, 32, 76, body) + R(138, 128, 12, 76, shade);
    s += crenels(118, 128, 32, body) + roof(134, 120, 20, red, redShade);
    s += R(124, 96, 6, 14, shade) + R(124, 92, 6, 4, deep);                  // chimney
    s += windows(124, 140, 2, 3, 12, 20, 'g-uke-win');

    // Arched bridge from the spire to the right islet, and a rope bridge to the left islet.
    s += R(310, 180, 52, 4, '#5a6f96');
    s += R(314, 184, 4, 6, deep) + R(326, 184, 4, 10, deep) + R(338, 184, 4, 10, deep) + R(350, 184, 4, 6, deep);
    s += R(318, 190, 8, 4, shade) + R(330, 194, 8, 4, shade) + R(342, 190, 8, 4, shade);
    s += R(340, 214, 56, 8, grass) + R(340, 220, 56, 6, grassDark);
    s += '<polygon points="340,226 396,226 384,240 368,252 362,240 350,236" fill="' + shade + '"/>';
    s += R(352, 178, 24, 36, body) + R(366, 178, 10, 36, shade) + roof(364, 170, 16, red, redShade) + windows(358, 188, 1, 2, 0, 14);
    s += R(60, 190, 26, 3, '#5a6f96');
    for (var p = 0; p < 24; p += 8) s += R(62 + p, 192, 2, 8, deep);
    s += R(8, 206, 56, 8, grass) + R(8, 212, 56, 6, grassDark);
    s += '<polygon points="8,218 64,218 54,232 38,244 30,232 16,226" fill="' + shade + '"/>';
    s += R(14, 176, 22, 30, body) + R(28, 176, 8, 30, shade) + roof(25, 168, 14, red, redShade) + windows(18, 186, 1, 2, 0, 12);

    // Smoke from the four chimneys.
    s += puff(186, 68, 0, 6) + puff(186, 68, 2.4, 5) + puff(186, 68, 4.8, 6);
    s += puff(280, 56, 1, 6) + puff(280, 56, 3.4, 5) + puff(280, 56, 5.8, 6);
    s += puff(126, 86, 0.6, 6) + puff(126, 86, 3, 5) + puff(126, 86, 5.4, 6);
    s += '</g></svg>';
    return s;
  }

  function cloudShape(x, y, u, c) {
    return R(x + 3 * u, y, 8 * u, u, c) + R(x, y + u, 14 * u, u, c) + R(x + 2 * u, y + 2 * u, 11 * u, u, c);
  }
  function cloudLayer(rows, colour, opacity) {
    var s = '<svg viewBox="0 0 2400 200" shape-rendering="crispEdges" aria-hidden="true" focusable="false" style="opacity:' + opacity + '">';
    for (var rep = 0; rep < 3; rep++) {
      for (var i = 0; i < rows.length; i++) s += cloudShape(rows[i][0] + rep * 800, rows[i][1], rows[i][2], colour);
    }
    return s + '</svg>';
  }
  function starsSvg() {
    var seed = 77, s = '<svg class="g-uke-stars" viewBox="0 0 400 300" preserveAspectRatio="xMidYMid slice" shape-rendering="crispEdges" aria-hidden="true" focusable="false">';
    for (var i = 0; i < 46; i++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      var x = seed % 400;
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      var y = seed % 190;
      s += R(x, y, 2, 2, '#dceaff', ' opacity="' + (0.25 + (i % 4) * 0.12).toFixed(2) + '"');
    }
    var moon = [[4, 8], [2, 12], [0, 14], [0, 14], [0, 14], [0, 14], [2, 12], [4, 8]];
    for (var mr = 0; mr < moon.length; mr++) s += R(40 + moon[mr][0], 30 + mr * 2, moon[mr][1], 2, '#dceaff', ' opacity="0.4"');
    return s + '</svg>';
  }

  /* ---------- icons ---------- */

  var ICON = {
    pause: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="6" y="5" width="4" height="14" fill="currentColor"/><rect x="14" y="5" width="4" height="14" fill="currentColor"/></svg>',
    play: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M7 4.5v15l12-7.5z" fill="currentColor"/></svg>',
    restart: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 5a7 7 0 1 1-6.6 4.7" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M3 4l4.6 1 -1.6 4.4z" fill="currentColor"/></svg>',
    sound: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
    muted: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/><path d="M16 9l5 6M21 9l-5 6" fill="none" stroke="currentColor" stroke-width="2.2"/></svg>'
  };

  var TABMAKER_NOTES = [
    'On four clips that show only tab, which I checked by hand, it found 312 of 316 notes and invented none.',
    'That score only covers videos that show tab alone. With sheet music above the tab it can print a wrong sheet and still report a good score.'
  ];

  /* ---------- the game ---------- */

  function mount(host, options) {
    options = options || {};
    ensureStylesheet('../../kit/kit.css');
    ensureStylesheet('ukulele.css');
    var songsBase = options.songsBase || (BASE_URL ? new URL('songs/', BASE_URL).href : 'songs/');

    var root = el('div', 'g-uke');
    root.setAttribute('role', 'region');
    root.setAttribute('aria-label', 'Ukulele tiles game');
    host.appendChild(root);

    var still = reducedMotion();
    if (still) root.classList.add('g-uke--still');

    // Backdrop: sky, stars, parallax clouds, castle. Behind the canvas, never interactive.
    var sky = el('div', 'g-uke-sky');
    sky.setAttribute('aria-hidden', 'true');
    sky.innerHTML =
      starsSvg() +
      '<div class="g-uke-cloud g-uke-cloud--far" style="top:14%">' + cloudLayer([[40, 40, 6], [330, 90, 5], [620, 30, 7]], '#1d2740', 0.9) + '</div>' +
      '<div class="g-uke-castle"><div class="g-uke-drift">' + castleSvg() + '</div></div>' +
      '<div class="g-uke-cloud g-uke-cloud--mid" style="top:42%">' + cloudLayer([[120, 30, 7], [470, 70, 5], [700, 20, 6]], '#26334f', 0.7) + '</div>' +
      '<div class="g-uke-cloud g-uke-cloud--near" style="top:70%">' + cloudLayer([[10, 40, 8], [390, 20, 9], [640, 80, 7]], '#2f3f60', 0.5) + '</div>';
    root.appendChild(sky);

    var canvas = el('canvas', 'g-uke-canvas');
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', 'Play field. Four lanes numbered 1 to 4, for the strings G C E A. Tap a lane, or press 1 2 3 4, as a tile reaches the line.');
    root.appendChild(canvas);
    var ctx = canvas.getContext('2d');

    // HUD
    var hud = el('div', 'g-uke-hud');
    var stats = el('div', 'g-uke-stats');
    var songLine = el('div', 'g-uke-songline');
    var songTitle = el('span', 'g-uke-songtitle');
    var songBadge = el('span', 'g-uke-badge k-small');
    songLine.appendChild(songTitle);
    songLine.appendChild(songBadge);
    var statRow = el('div', 'g-uke-statrow k-small k-num');
    var comboStat = el('span', 'g-uke-stat');
    var hitsStat = el('span', 'g-uke-stat');
    statRow.appendChild(comboStat);
    statRow.appendChild(hitsStat);
    stats.appendChild(songLine);
    stats.appendChild(statRow);
    var btns = el('div', 'g-uke-btns');
    function iconButton(icon, label) {
      var b = el('button', 'k-chip g-uke-chip');
      b.type = 'button';
      b.setAttribute('aria-label', label);
      b.innerHTML = icon + '<span class="g-uke-chip-text">' + label + '</span>';
      return b;
    }
    var pauseBtn = iconButton(ICON.pause, 'Pause');
    var restartBtn = iconButton(ICON.restart, 'Restart');
    var muteBtn = iconButton(ICON.sound, 'Mute');
    muteBtn.setAttribute('aria-pressed', 'false');
    btns.appendChild(pauseBtn);
    btns.appendChild(restartBtn);
    btns.appendChild(muteBtn);
    hud.appendChild(stats);
    hud.appendChild(btns);
    root.appendChild(hud);

    var live = el('div', 'g-uke-sr');
    live.setAttribute('aria-live', 'polite');
    root.appendChild(live);

    var panel = el('div', 'g-uke-panel');
    root.appendChild(panel);

    /* ----- state ----- */
    var colours = {};
    function readColours() {
      var cs = getComputedStyle(root);
      function v(name, fb) { var x = cs.getPropertyValue(name).trim(); return x || fb; }
      colours = {
        ink: v('--g-uke-ink', '#dceaff'), soft: v('--g-uke-soft', '#9fb2d0'), dim: v('--g-uke-dim', '#2b3548'),
        screen: v('--g-uke-screen', '#0f141c'), white: v('--g-uke-white', '#f6f4f0'), red: v('--g-uke-red', '#d6413b'),
        lanes: ['#7fa8ec', '#7cc177', '#e5c04a', '#ef7f77']
      };
    }
    readColours();

    var S = {
      phase: 'loading',       // loading | menu | playing | paused | resuming | ended | error
      songs: [], songIdx: 0, song: null, notes: [],
      speed: 1, speedId: 'normal',
      g: 0, firstPending: 0, drawStart: 0,
      combo: 0, best: 0, hits: 0, perfect: 0, good: 0, miss: 0,
      flash: [0, 0, 0, 0], floaters: [], rings: [],
      resumeIn: 0, endTimer: 0, runStart: 0, error: ''
    };

    var audio = { ctx: null, master: null, muted: store('muted') === '1', cache: {}, played: 0, failed: '' };
    function syncMuteButton() {
      muteBtn.setAttribute('aria-pressed', audio.muted ? 'true' : 'false');
      muteBtn.innerHTML = (audio.muted ? ICON.muted : ICON.sound) + '<span class="g-uke-chip-text">Mute</span>';
      if (audio.master) audio.master.gain.value = audio.muted ? 0 : 0.7;
    }
    syncMuteButton();

    // Only ever called from a click or key press, so the browser allows the context to run.
    function ensureAudio() {
      try {
        if (!audio.ctx) {
          var AC = window.AudioContext || window.webkitAudioContext;
          if (!AC) { audio.failed = 'no WebAudio'; return; }
          audio.ctx = new AC();
          var comp = audio.ctx.createDynamicsCompressor();
          audio.master = audio.ctx.createGain();
          audio.master.gain.value = audio.muted ? 0 : 0.7;
          audio.master.connect(comp);
          comp.connect(audio.ctx.destination);
        }
        if (audio.ctx.state === 'suspended') audio.ctx.resume();
      } catch (e) { audio.failed = String(e); }
    }
    function playNote(midi) {
      if (!audio.ctx || audio.muted) return;
      try {
        var c = audio.cache[midi] || (audio.cache[midi] = pluckBuffer(audio.ctx, midi));
        var src = audio.ctx.createBufferSource();
        src.buffer = c.buffer;
        src.playbackRate.value = c.rate;
        src.connect(audio.master);
        src.start();
        audio.played++;
      } catch (e) { audio.failed = String(e); }
    }

    /* ----- layout ----- */
    var L = { W: 0, H: 0, x0: 0, w: 0, laneW: 0, tileH: 64, hitY: 0, keyY: 0, keyH: 52, pxps: 300, dpr: 1 };
    function layout() {
      var r = root.getBoundingClientRect();
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      var W = Math.max(1, Math.round(r.width)), H = Math.max(1, Math.round(r.height));
      if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
        canvas.width = Math.round(W * dpr);
        canvas.height = Math.round(H * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      L.dpr = dpr; L.W = W; L.H = H;
      L.w = W <= 480 ? W : 336;   // compact on desktop, full width on a phone
      L.x0 = Math.round((W - L.w) / 2);
      L.laneW = L.w / 4;
      L.tileH = clamp(Math.round(L.laneW * 0.8), 56, 108);
      L.keyH = 56;
      L.keyY = H - L.keyH - 12;
      L.hitY = L.keyY - 12 - L.tileH / 2;
      L.pxps = (L.hitY + L.tileH / 2) / TRAVEL_SECONDS;
    }

    /* ----- run control ----- */
    function windows() {
      var k = S.speed < 1 ? 1.5 : 1;
      return { perfect: WINDOW_PERFECT * k, good: WINDOW_GOOD * k };
    }
    function resetRun() {
      var n = S.notes;
      for (var i = 0; i < n.length; i++) { n[i].state = 0; n[i].fade = 0; }
      S.firstPending = 0; S.drawStart = 0;
      S.combo = 0; S.best = 0; S.hits = 0; S.perfect = 0; S.good = 0; S.miss = 0;
      S.flash = [0, 0, 0, 0]; S.floaters = []; S.rings = [];
      S.g = (n.length ? n[0].time : 0) - LEAD_SECONDS * S.speed;
      S.endTimer = 0; S.resumeIn = 0;
      updateStats();
    }
    function startRun() {
      if (!S.notes.length) return;
      ensureAudio();
      resetRun();
      S.phase = 'playing';
      S.runStart = performance.now();
      hidePanel();
      pauseBtn.disabled = false; restartBtn.disabled = false;
      setPauseIcon(false);
      live.textContent = 'Run started.';
      pauseBtn.focus({ preventScroll: true });
    }
    function pauseRun() {
      if (S.phase !== 'playing' && S.phase !== 'resuming') return;
      S.phase = 'paused';
      setPauseIcon(true);
      showPause();
    }
    function resumeRun() {
      if (S.phase !== 'paused') return;
      ensureAudio();
      S.phase = 'resuming';
      S.resumeIn = 1.2;
      setPauseIcon(false);
      hidePanel();
      pauseBtn.focus({ preventScroll: true });
    }
    function toMenu() {
      S.phase = 'menu';
      pauseBtn.disabled = true; restartBtn.disabled = true;
      setPauseIcon(false);
      resetRun();
      showMenu();
    }
    function finishRun() {
      S.phase = 'ended';
      pauseBtn.disabled = true;
      showEnd();
    }
    function setPauseIcon(paused) {
      pauseBtn.innerHTML = (paused ? ICON.play : ICON.pause) + '<span class="g-uke-chip-text">' + (paused ? 'Resume' : 'Pause') + '</span>';
      pauseBtn.setAttribute('aria-label', paused ? 'Resume' : 'Pause');
    }

    function updateStats() {
      comboStat.innerHTML = '<b>' + S.combo + '</b> in a row';
      hitsStat.innerHTML = '<b>' + S.hits + '</b> of ' + S.notes.length + ' hit';
    }

    /* ----- input ----- */
    function laneX(lane) { return L.x0 + (lane + 0.5) * L.laneW; }
    function addFloater(lane, text, colour) {
      S.floaters.push({ x: laneX(lane), y: L.hitY - L.tileH / 2 - 10, text: text, colour: colour, age: 0 });
    }
    function press(lane) {
      if (S.phase !== 'playing') return;
      S.flash[lane] = 1;
      ensureAudio();
      var w = windows();
      var n = S.notes;
      var found = null;
      for (var i = S.firstPending; i < n.length; i++) {
        var d = (S.g - n[i].time) / S.speed;
        if (d < -w.good) break;
        if (n[i].state === 0 && n[i].lane === lane && d <= w.good) { found = n[i]; found.d = d; break; }
      }
      if (!found) {
        // A stray tap costs nothing: no tile was near enough to count, so it is only shown, not scored.
        S.rings.push({ x: laneX(lane), y: L.hitY, age: 0, colour: colours.soft, stray: true });
        return;
      }
      var perfect = Math.abs(found.d) <= w.perfect;
      found.state = 1;
      found.fade = 0;
      S.hits++;
      S.combo++;
      if (S.combo > S.best) S.best = S.combo;
      if (perfect) S.perfect++; else S.good++;
      playNote(found.midi);
      addFloater(lane, perfect ? 'Perfect' : (found.d < 0 ? 'Good, early' : 'Good, late'), perfect ? colours.white : colours.soft);
      S.rings.push({ x: laneX(lane), y: L.hitY, age: 0, colour: colours.lanes[lane] });
      while (S.firstPending < n.length && n[S.firstPending].state !== 0) S.firstPending++;
      updateStats();
    }

    function laneFromPointer(e) {
      var r = canvas.getBoundingClientRect();
      var x = e.clientX - r.left - L.x0;
      if (x < 0 || x >= L.w) return -1;
      return clamp(Math.floor(x / L.laneW), 0, 3);
    }
    function onPointerDown(e) {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      var lane = laneFromPointer(e);
      if (lane < 0) return;
      e.preventDefault();
      press(lane);
    }
    canvas.addEventListener('pointerdown', onPointerDown);

    function onKeyDown(e) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      var t = e.target;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      var k = (e.key || '').toLowerCase();
      if (S.phase === 'playing') {
        var lane = LANE_DIGITS.indexOf(k);
        if (lane < 0) lane = LANE_KEYS.indexOf(k);
        if (lane >= 0) {
          if (e.repeat) return;
          e.preventDefault();
          press(lane);
          return;
        }
      }
      if (k === 'escape' || (k === 'p' && (S.phase === 'playing' || S.phase === 'paused'))) {
        if (S.phase === 'playing' || S.phase === 'resuming') { e.preventDefault(); pauseRun(); }
        else if (S.phase === 'paused') { e.preventDefault(); resumeRun(); }
      }
    }
    document.addEventListener('keydown', onKeyDown);

    pauseBtn.addEventListener('click', function () {
      if (S.phase === 'paused') resumeRun(); else pauseRun();
    });
    restartBtn.addEventListener('click', function () { if (S.notes.length) startRun(); });
    muteBtn.addEventListener('click', function () {
      audio.muted = !audio.muted;
      store('muted', audio.muted ? '1' : '0');
      syncMuteButton();
    });

    // Never leave a run going while nobody can see it.
    function autoPause() { if (S.phase === 'playing') pauseRun(); }
    function onVisibility() { if (document.hidden) autoPause(); }
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', autoPause);
    var onScreen = true;
    var io = null;
    if ('IntersectionObserver' in window) {
      io = new IntersectionObserver(function (entries) {
        onScreen = entries[0].isIntersecting;
        if (!onScreen) autoPause();
      }, { threshold: 0.15 });
      io.observe(root);
    }

    var mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    function onMotion() { still = reducedMotion(); root.classList.toggle('g-uke--still', still); }
    if (mq && mq.addEventListener) mq.addEventListener('change', onMotion);

    /* ----- panels ----- */
    function clearPanel() { panel.textContent = ''; }
    function hidePanel() { panel.classList.remove('is-open'); root.classList.remove('g-uke--panel'); panel.textContent = ''; }
    function openPanel() { panel.classList.add('is-open'); root.classList.add('g-uke--panel'); panel.scrollTop = 0; }
    function card(heading) {
      var c = el('div', 'g-uke-card');
      var h = el('h4', 'k-h', heading);   // h4: the page's panel heading above is an h3
      c.appendChild(h);
      return { c: c, h: h };
    }
    function button(text, primary, fn) {
      var b = el('button', 'k-btn' + (primary ? ' k-btn--primary' : ''), text);
      b.type = 'button';
      b.addEventListener('click', fn);
      return b;
    }
    function sourceBlock(song) {
      var d = el('div', 'g-uke-source');
      d.appendChild(el('span', 'k-label', 'Where the notes came from'));
      d.appendChild(el('p', 'k-small', song.sourceText));
      return d;
    }
    // Normal is the default and the only one that is not a choice: the other two sit in a small
    // secondary control beside Start, so there is one main action on the screen (Hick's law).
    function speedSeg() {
      var seg = el('div', 'k-seg g-uke-seg');
      seg.setAttribute('role', 'group');
      seg.setAttribute('aria-label', 'Speed');
      var buttons = [];
      SPEEDS.forEach(function (sp) {
        var b = el('button', '', sp.label);
        b.type = 'button';
        b.setAttribute('aria-pressed', sp.id === S.speedId ? 'true' : 'false');
        b.setAttribute('title', sp.hint);
        b.addEventListener('click', function () {
          S.speedId = sp.id; S.speed = sp.rate;
          buttons.forEach(function (o, i) { o.setAttribute('aria-pressed', SPEEDS[i].id === sp.id ? 'true' : 'false'); });
        });
        buttons.push(b);
        seg.appendChild(b);
      });
      return seg;
    }

    function showMenu() {
      clearPanel();
      var cd = card('Ukulele Tiles');
      var c = cd.c;
      c.appendChild(el('p', 'k-body', 'Tap each tile as it reaches the line.'));
      if (S.songs.length > 1) {
        var sel = el('select', 'g-uke-select');
        sel.setAttribute('aria-label', 'Song');
        S.songs.forEach(function (s, i) {
          var o = el('option', '', s.title);
          o.value = String(i);
          sel.appendChild(o);
        });
        sel.value = String(S.songIdx);
        sel.addEventListener('change', function () { selectSong(Number(sel.value)); });
        c.appendChild(sel);
      }
      if (S.song) {
        c.appendChild(el('p', 'k-lead k-num', S.song.title + ', ' + S.song.notes.length + ' notes'));
        c.appendChild(sourceBlock(S.song));
      }
      var row = el('div', 'g-uke-startrow');
      var go = button(S.song ? 'Start' : 'Loading song', true, function () { startRun(); });
      go.disabled = !S.song;
      row.appendChild(go);
      row.appendChild(speedSeg());
      c.appendChild(row);
      c.appendChild(el('p', 'k-small', 'Tiles show the fret. Press 1 to 4, or tap. Esc pauses.'));
      panel.appendChild(c);
      openPanel();
    }

    function showPause() {
      clearPanel();
      var cd = card('Paused');
      cd.c.appendChild(el('p', 'k-body k-num', S.hits + ' of ' + S.notes.length + ' notes hit so far.'));
      var row = el('div', 'g-uke-actions');
      var b = button('Resume', true, resumeRun);
      row.appendChild(b);
      row.appendChild(button('Restart', false, startRun));
      row.appendChild(button('Back to menu', false, toMenu));
      cd.c.appendChild(row);
      panel.appendChild(cd.c);
      openPanel();
      b.focus({ preventScroll: true });
    }

    function showEnd() {
      clearPanel();
      var total = S.notes.length;
      var pct = total ? Math.round(100 * S.hits / total) : 0;
      var cd = card('Song complete');
      var c = cd.c;
      var big = el('p', 'g-uke-big k-num');
      big.innerHTML = '<b>' + pct + '%</b> accuracy';
      c.appendChild(big);
      c.appendChild(el('p', 'k-body k-num', 'You hit ' + S.hits + ' of ' + total + ' notes. Longest streak: ' + S.best + '.'));
      var tally = el('ul', 'g-uke-tally k-num');
      [['Perfect', S.perfect, 'perfect'], ['Good', S.good, 'good'], ['Missed', S.miss, 'miss']].forEach(function (r) {
        var li = el('li', 'g-uke-tally-' + r[2]);
        li.innerHTML = '<span class="k-small">' + r[0] + '</span><b>' + r[1] + '</b>';
        tally.appendChild(li);
      });
      c.appendChild(tally);
      var row = el('div', 'g-uke-actions');
      var again = button('Play again', true, startRun);
      row.appendChild(again);
      row.appendChild(button('Change speed or song', false, toMenu));
      c.appendChild(row);

      var about = el('div', 'g-uke-about');
      about.appendChild(el('span', 'k-label', 'What the tab maker did'));
      TABMAKER_NOTES.forEach(function (t) { about.appendChild(el('p', 'k-small', t)); });
      if (S.song && S.song.extra) about.appendChild(el('p', 'k-small', S.song.extra));
      c.appendChild(about);
      if (S.song) c.appendChild(sourceBlock(S.song));
      panel.appendChild(c);
      openPanel();
      again.focus({ preventScroll: true });
      panel.scrollTop = 0;
      requestAnimationFrame(function () { panel.scrollTop = 0; });
      live.textContent = 'Song complete. ' + pct + ' percent. You hit ' + S.hits + ' of ' + total + ' notes.';
    }

    function showError(msg) {
      S.phase = 'error';
      clearPanel();
      var cd = card('Could not load the songs');
      cd.c.appendChild(el('p', 'k-body', msg));
      cd.c.appendChild(el('p', 'k-small', 'Open this page through a web server, not as a file.'));
      cd.c.appendChild(button('Try again', true, loadAll));
      panel.appendChild(cd.c);
      openPanel();
    }

    /* ----- songs ----- */
    function selectSong(i) {
      S.songIdx = i;
      var entry = S.songs[i];
      S.song = null; S.notes = [];
      showMenu();
      fetchJson(songsBase + entry.file).then(function (raw) {
        var song = normaliseSong(raw, entry);
        if (!song.notes.length) throw new Error('No usable notes in ' + entry.file + '.');
        S.song = song; S.notes = song.notes;
        songTitle.textContent = song.title;
        songBadge.textContent = song.kind === 'tab-maker' ? 'from the tab maker' : song.kind === 'hand-entered' ? 'typed by hand' : 'source not stated';
        resetRun();
        if (S.phase === 'menu') showMenu();
      }).catch(function (err) { showError(String(err && err.message || err)); });
    }
    function loadAll() {
      S.phase = 'loading';
      pauseBtn.disabled = true; restartBtn.disabled = true;
      clearPanel();
      panel.appendChild(el('p', 'k-body', 'Loading songs'));
      openPanel();
      fetchJson(songsBase + 'index.json').then(function (idx) {
        var list = (idx && idx.songs) || [];
        if (!list.length) throw new Error('songs/index.json lists no songs.');
        S.songs = list;
        S.phase = 'menu';
        selectSong(0);
      }).catch(function (err) { showError(String(err && err.message || err)); });
    }

    /* ----- update and draw ----- */
    var last = 0, raf = 0, alive = true;
    function update(dt) {
      var i;
      for (i = 0; i < 4; i++) if (S.flash[i] > 0) S.flash[i] = Math.max(0, S.flash[i] - dt * 4);
      for (i = S.floaters.length - 1; i >= 0; i--) { S.floaters[i].age += dt; if (S.floaters[i].age > 0.7) S.floaters.splice(i, 1); }
      for (i = S.rings.length - 1; i >= 0; i--) { S.rings[i].age += dt; if (S.rings[i].age > 0.4) S.rings.splice(i, 1); }
      var n = S.notes;
      for (i = S.drawStart; i < n.length; i++) if (n[i].state === 1) n[i].fade += dt;

      if (S.phase === 'resuming') {
        S.resumeIn -= dt;
        if (S.resumeIn <= 0) S.phase = 'playing';
        return;
      }
      if (S.phase !== 'playing') return;
      S.g += dt * S.speed;
      var w = windows();
      for (i = S.firstPending; i < n.length; i++) {
        var d = (S.g - n[i].time) / S.speed;
        if (d <= w.good) break;
        if (n[i].state === 0) {
          n[i].state = 2;
          S.miss++;
          S.combo = 0;
          addFloater(n[i].lane, 'Miss', colours.red);
          updateStats();
        }
      }
      while (S.firstPending < n.length && n[S.firstPending].state !== 0) S.firstPending++;
      if (n.length && S.g > n[n.length - 1].time + TAIL_SECONDS * S.speed) finishRun();
    }

    function rr(x, y, w, h, r) {
      ctx.beginPath();
      if (ctx.roundRect) { ctx.roundRect(x, y, w, h, r); return; }
      ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
    }
    function hexA(hex, a) {
      var h = hex.replace('#', '');
      if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
      return 'rgba(' + parseInt(h.slice(0, 2), 16) + ',' + parseInt(h.slice(2, 4), 16) + ',' + parseInt(h.slice(4, 6), 16) + ',' + a + ')';
    }

    function draw() {
      var i, W = L.W, H = L.H;
      ctx.clearRect(0, 0, W, H);
      // Lanes: a dim glass over the sky so the castle stays readable at the sides and behind.
      ctx.fillStyle = 'rgba(15,20,28,0.6)';
      ctx.fillRect(L.x0, 0, L.w, H);
      ctx.strokeStyle = 'rgba(159,178,208,0.16)';
      ctx.lineWidth = 1;
      for (i = 0; i <= 4; i++) {
        var lx = Math.round(L.x0 + i * L.laneW) + 0.5;
        ctx.beginPath(); ctx.moveTo(lx, 0); ctx.lineTo(lx, H); ctx.stroke();
      }
      // Lane press glow.
      for (i = 0; i < 4; i++) {
        if (S.flash[i] <= 0) continue;
        var gr = ctx.createLinearGradient(0, L.hitY - L.tileH * 2.2, 0, L.hitY + L.tileH / 2);
        gr.addColorStop(0, hexA(colours.lanes[i], 0));
        gr.addColorStop(1, hexA(colours.lanes[i], 0.32 * S.flash[i]));
        ctx.fillStyle = gr;
        ctx.fillRect(L.x0 + i * L.laneW, L.hitY - L.tileH * 2.2, L.laneW, L.tileH * 2.7);
      }
      // Hit zone.
      ctx.fillStyle = hexA(colours.white, 0.07);
      ctx.fillRect(L.x0, L.hitY - L.tileH / 2, L.w, L.tileH);
      ctx.fillStyle = hexA(colours.white, 0.85);
      ctx.fillRect(L.x0, Math.round(L.hitY) - 1, L.w, 2);

      // Key caps.
      for (i = 0; i < 4; i++) {
        var kx = L.x0 + i * L.laneW + 3, kw = L.laneW - 6;
        ctx.fillStyle = S.flash[i] > 0.3 ? hexA(colours.lanes[i], 0.5) : 'rgba(43,53,72,0.92)';
        rr(kx, L.keyY, kw, L.keyH, 8); ctx.fill();
        ctx.fillStyle = colours.lanes[i];
        ctx.fillRect(kx + 8, L.keyY, kw - 16, 3);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = colours.ink;
        ctx.font = '700 26px ' + NUM_FONT;
        ctx.fillText(LANE_DIGITS[i], kx + kw / 2, L.keyY + 23);
        ctx.fillStyle = colours.soft;
        ctx.font = '600 14px ' + NUM_FONT;
        ctx.fillText(LANE_NAMES[i], kx + kw / 2, L.keyY + 44);
      }

      // Tiles.
      var n = S.notes;
      var tw = L.laneW - 10;
      var nextPending = S.firstPending < n.length ? n[S.firstPending] : null;
      while (S.drawStart < n.length && L.hitY - (n[S.drawStart].time - S.g) / S.speed * L.pxps > H + L.tileH && n[S.drawStart].state !== 0 && n[S.drawStart].state !== 3) S.drawStart++;
      for (i = S.drawStart; i < n.length; i++) {
        var nt = n[i];
        var cy = L.hitY - (nt.time - S.g) / S.speed * L.pxps;
        if (cy < -L.tileH) break;
        if (cy > H + L.tileH) continue;
        var cx = L.x0 + nt.lane * L.laneW + L.laneW / 2;
        var alpha = 1, scale = 1;
        if (nt.state === 1) {
          var f = nt.fade / 0.22;
          if (f >= 1) continue;
          alpha = 1 - f; scale = still ? 1 : 1 + 0.14 * f;
        }
        var th = L.tileH * scale, twd = tw * scale;
        var x = cx - twd / 2, y = cy - th / 2;
        ctx.globalAlpha = alpha * (nt.state === 2 ? 0.5 : 1);
        ctx.fillStyle = nt.state === 2 ? '#5d3a3d' : colours.lanes[nt.lane];
        rr(x, y, twd, th, 8); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.28)';
        ctx.fillRect(x + 6, y + 3, twd - 12, 3);
        ctx.fillStyle = 'rgba(15,20,28,0.22)';
        ctx.fillRect(x + 6, y + th - 7, twd - 12, 4);
        if (nt === nextPending && nt.state === 0) {
          ctx.strokeStyle = colours.ink; ctx.lineWidth = 2;
          rr(x - 2, y - 2, twd + 4, th + 4, 10); ctx.stroke();
        }
        ctx.fillStyle = nt.state === 2 ? '#c99' : colours.screen;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.font = '700 ' + Math.round(Math.min(36, L.tileH * 0.46)) + 'px ' + NUM_FONT;
        ctx.fillText(String(nt.fret), cx, cy + 2);
        ctx.globalAlpha = 1;
      }

      // Rings and floating words.
      if (!still) {
        for (i = 0; i < S.rings.length; i++) {
          var rg = S.rings[i], p = rg.age / 0.4;
          ctx.strokeStyle = hexA(rg.colour, (rg.stray ? 0.5 : 0.9) * (1 - p));
          ctx.lineWidth = 3;
          ctx.beginPath(); ctx.arc(rg.x, rg.y, 8 + p * (rg.stray ? 18 : 34), 0, 6.2832); ctx.stroke();
        }
      }
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = '600 16px ' + PIXEL_FONT;
      for (i = 0; i < S.floaters.length; i++) {
        var fl = S.floaters[i], fp = fl.age / 0.7;
        ctx.fillStyle = hexA(fl.colour, 1 - fp * fp);
        ctx.fillText(fl.text, fl.x, fl.y - (still ? 0 : fp * 26));
      }

      // Combo, large and faint, behind the action.
      if (S.combo >= 4 && (S.phase === 'playing' || S.phase === 'resuming')) {
        ctx.fillStyle = hexA(colours.ink, 0.16);
        ctx.font = '700 64px ' + NUM_FONT;
        ctx.fillText(String(S.combo), W / 2, L.hitY * 0.42);
      }
      if (S.phase === 'resuming') {
        ctx.fillStyle = colours.ink;
        ctx.font = '700 28px ' + PIXEL_FONT;
        ctx.fillText('Ready', W / 2, L.hitY * 0.45);
      } else if (S.phase === 'playing' && n.length && S.g < n[0].time - (LEAD_SECONDS - 1.2) * S.speed) {
        ctx.fillStyle = hexA(colours.ink, 0.9);
        ctx.font = '700 28px ' + PIXEL_FONT;
        ctx.fillText('Get ready', W / 2, L.hitY * 0.45);
      }
    }

    function frame(now) {
      if (!alive) return;
      raf = requestAnimationFrame(frame);
      var dt = last ? Math.min(0.1, (now - last) / 1000) : 0;   // dt, so speed never depends on frame rate
      last = now;
      if (!onScreen && S.phase !== 'playing') return;
      layout();
      update(dt);
      draw();
    }

    var ro = null;
    if ('ResizeObserver' in window) { ro = new ResizeObserver(function () { layout(); }); ro.observe(root); }
    window.addEventListener('resize', layout);
    layout();
    if (document.fonts && document.fonts.load) {
      document.fonts.load('700 22px "Pixelify Sans"').catch(function () {});
      document.fonts.load('700 26px "Bricolage Grotesque"').catch(function () {});
    }
    pauseBtn.disabled = true; restartBtn.disabled = true;
    raf = requestAnimationFrame(frame);
    loadAll();

    var api = {
      pause: pauseRun,
      restart: function () { if (S.notes.length) startRun(); },
      destroy: function () {
        alive = false;
        cancelAnimationFrame(raf);
        document.removeEventListener('keydown', onKeyDown);
        document.removeEventListener('visibilitychange', onVisibility);
        window.removeEventListener('blur', autoPause);
        window.removeEventListener('resize', layout);
        if (io) io.disconnect();
        if (ro) ro.disconnect();
        if (mq && mq.removeEventListener) mq.removeEventListener('change', onMotion);
        if (audio.ctx) { try { audio.ctx.close(); } catch (e) { /* already closed */ } }
        if (root.parentNode) root.parentNode.removeChild(root);
      }
    };
    // Test hooks: only when the page URL has ?debug. The most recent mount is then at PortfolioGames.ukulele.last.
    if (DEBUG) {
      api._debug = {
        state: function () { return { phase: S.phase, g: S.g, hits: S.hits, miss: S.miss, perfect: S.perfect, good: S.good, combo: S.combo, best: S.best, speed: S.speed, notes: S.notes.length, audioState: audio.ctx ? audio.ctx.state : 'none', audioPlayed: audio.played, audioFailed: audio.failed }; },
        notes: function () { return S.notes.map(function (n) { return { time: n.time, lane: n.lane, fret: n.fret, midi: n.midi, state: n.state }; }); },
        layout: function () { return JSON.parse(JSON.stringify(L)); },
        pluck: function (midi) {
          var OC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
          var c = new OC(1, 44100, 44100);
          var p = pluckBuffer(c, midi);
          return { data: Array.prototype.slice.call(p.buffer.getChannelData(0), 0, 22050), rate: p.rate, sr: 44100 };
        },
        normalise: function (raw) { return normaliseSong(raw, {}); }
      };
      window.PortfolioGames.ukulele.last = api;
    }
    return api;
  }

  window.PortfolioGames.ukulele = { mount: mount };
})();
