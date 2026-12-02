/* ThirstTrap figure: a plant pot on a kitchen scale, with a watering can and a saucer.
   No buttons: the can, the saucer and the sun are dragged (pointer events, pointer capture), or operated from the keyboard.
   Method: the iso-figure kit copied from versions/bench/bench.js (MIT method from github.com/MrBongoC/ai-iso-skill).
   Every flat part is a rect on an isometric plane set by one SVG matrix, round parts (pot, can, saucer) are
   polygons projected with the same P(), depth is paint order, and one state object feeds one render().
   The numbers are the ones in the root app.js ThirstTrap demo (BASE, SAUCER, DRY, Theil-Sen, least squares),
   kept identical on purpose so the page and the figure can never disagree. The readings are SYNTHETIC. */
(() => {
  "use strict";
  window.PortfolioGames = window.PortfolioGames || {};

  const isReduced = () => !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const C = Math.cos(Math.PI / 6);
  const S = Math.sin(Math.PI / 6);
  const easeOut = (t) => 1 - Math.pow(1 - t, 3);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;

  /* ---- the demo's numbers, copied from app.js ---- */
  const BASE = [1000, 966, 931, 895, 861, 824, 790, 753, 718, 683];
  const SAUCER = 130;
  const DRY = 720;
  const WET = BASE[0];
  const START = 6; // the page's demo opens with six readings
  const MIN_READINGS = 3; // below this the figure says "wait", as the app refuses to guess from one reading

  function median(a) {
    const s = a.slice().sort((p, q) => p - q);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }
  function theilSen(pts) {
    const slopes = [];
    for (let i = 0; i < pts.length; i++)
      for (let j = i + 1; j < pts.length; j++) slopes.push((pts[j].y - pts[i].y) / (pts[j].x - pts[i].x));
    const m = median(slopes);
    return { m, b: median(pts.map((p) => p.y - m * p.x)) };
  }
  function leastSquares(pts) {
    const n = pts.length;
    const mx = pts.reduce((s, p) => s + p.x, 0) / n;
    const my = pts.reduce((s, p) => s + p.y, 0) / n;
    let num = 0, den = 0;
    pts.forEach((p) => { num += (p.x - mx) * (p.y - my); den += (p.x - mx) ** 2; });
    const m = num / den;
    return { m, b: my - m * mx };
  }
  // Same rule as the page's daysToDry, but returns a value as well as the words.
  function daysToDry(f, fromDay) {
    if (f.m >= -0.5) return { kind: "far", text: "not soon" };
    const d = (DRY - f.b) / f.m - fromDay;
    return d <= 0 ? { kind: "now", text: "now", d: 0 } : { kind: "num", text: d.toFixed(1) + " days", d, day: Math.round(fromDay + d) };
  }
  function answers(pts) {
    if (pts.length < MIN_READINGS) return null;
    const last = pts[pts.length - 1].x;
    return { ts: daysToDry(theilSen(pts), last), ls: daysToDry(leastSquares(pts), last) };
  }

  /* ---- the kit, copied from bench.js (face gets an optional extra class for pegs) ---- */
  function shade(hex, f) {
    const n = parseInt(hex.slice(1), 16);
    const ch = [n >> 16, (n >> 8) & 255, n & 255].map((v) =>
      Math.max(0, Math.min(255, Math.round(f > 1 ? v + (255 - v) * (f - 1) : v * f))));
    return "#" + ch.map((v) => v.toString(16).padStart(2, "0")).join("");
  }
  function mix(a, b, t) {
    const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
    const ch = [16, 8, 0].map((s) => Math.round(lerp((pa >> s) & 255, (pb >> s) & 255, t)));
    return "#" + ch.map((v) => v.toString(16).padStart(2, "0")).join("");
  }

  function kit(ox, oy) {
    const P = (x, y, z) => [(x - y) * C + ox, (x + y) * S - z + oy];
    const D = (x, y, z) => [(x - y) * C, (x + y) * S - z];
    const plane = (O, U, V) => {
      const o = P(...O), u = D(...U), v = D(...V);
      return "matrix(" + [u[0], u[1], v[0], v[1], o[0], o[1]].map((n) => +n.toFixed(3)).join(" ") + ")";
    };
    const TOP = (x, y, z) => plane([x, y, z], [1, 0, 0], [0, 1, 0]);
    const FRONT = (x, y, z) => plane([x, y, z], [1, 0, 0], [0, 0, -1]);
    const SIDE = (x, y, z) => plane([x, y, z], [0, -1, 0], [0, 0, -1]);
    const face = (t, w, h, r, cls, fill) =>
      '<g transform="' + t + '"><rect class="face ' + cls + '" width="' + w + '" height="' + h + '" rx="' + r + '"' +
      (fill ? ' style="fill:' + fill + '"' : "") + "/></g>";
    const box = (x, y, z, w, d, h, o = {}) => {
      const r = o.r || 0;
      const c = o.color;
      const k = o.cls ? " " + o.cls : "";
      return (
        face(SIDE(x + w, y + d, z + h), d, h, Math.min(r, h / 4), "side" + k, c && shade(c, 0.7)) +
        face(FRONT(x, y + d, z + h), w, h, Math.min(r, h / 4), "front" + k, c) +
        face(TOP(x, y, z + h), w, d, r, "top" + k, c && shade(c, 1.28))
      );
    };
    const poly = (pts, cls, fill) =>
      '<polygon class="face ' + cls + '" points="' + pts.map((p) => p.map((n) => +n.toFixed(2)).join(",")).join(" ") + '"' +
      (fill ? ' style="fill:' + fill + '"' : "") + "/>";
    const text = (t, str, size, cls) =>
      '<g transform="' + t + '"><text class="' + (cls || "") + '" font-size="' + size + '">' + str + "</text></g>";
    return { P, plane, TOP, FRONT, SIDE, face, box, poly, text };
  }

  // Convex hull (monotone chain): the silhouette of a cylinder is the hull of its two end rings.
  function hull(pts) {
    pts = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo = [];
    for (const p of pts) {
      while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop();
      lo.push(p);
    }
    const up = [];
    for (let i = pts.length - 1; i >= 0; i--) {
      const p = pts[i];
      while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop();
      up.push(p);
    }
    up.pop(); lo.pop();
    return lo.concat(up);
  }

  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");
  let uid = 0;

  function mount(el) {
    const id = "g-thirst-" + ++uid;
    el.classList.add("g-thirst");
    el.innerHTML =
      '<h4 class="k-h g-thirst-title">When does this plant need water?</h4>' +
      '<div class="g-thirst-body">' +
        '<div class="g-thirst-stage">' +
          '<svg class="g-thirst-fig" role="group" viewBox="0 0 300 200" aria-label="A plant pot on a kitchen scale. Three things you can move: a watering can, a wet saucer and a sun on a rail that moves time one day at a time."></svg>' +
          '<p class="k-small g-thirst-hint">Drag the can onto the pot, the saucer under it, or the sun along the rail. The pegs are the readings.</p>' +
        "</div>" +
        '<div class="g-thirst-side">' +
          '<p class="k-body k-num g-thirst-read"></p>' +
          '<p class="k-body g-thirst-verdict" hidden></p>' +
          '<dl class="g-thirst-answers">' +
            '<div class="g-thirst-ans is-app"><dt class="k-small">The app\'s method says water</dt><dd></dd></div>' +
            '<div class="g-thirst-ans is-plain"><dt class="k-small">An ordinary fit says water</dt><dd></dd></div>' +
          "</dl>" +
          '<p class="k-small g-thirst-note"></p>' +
          '<p class="k-micro g-thirst-eng">For engineers: the app\'s method is Theil-Sen, the ordinary fit is least squares.</p>' +
        "</div>" +
      "</div>" +
      '<p class="k-micro g-thirst-cap">Synthetic readings, not my plants. The real app would count a jump this big as a watering.</p>' +
      '<p class="g-thirst-say" role="status" aria-live="polite"></p>';

    const svg = el.querySelector(".g-thirst-fig");
    const q = (s) => el.querySelector(s);
    const readEl = q(".g-thirst-read"), verdictEl = q(".g-thirst-verdict"), noteEl = q(".g-thirst-note"), sayEl = q(".g-thirst-say");
    const ddApp = q(".is-app dd"), ddPlain = q(".is-plain dd"), cardPlain = q(".is-plain");

    /* ---------------- scene constants ---------------- */
    const OX = 150, OY = 100;
    const K = kit(OX, OY);
    const { P, TOP, FRONT, box, poly, text } = K;
    const WHITE = "#f6f4f0", PEG = "#7a88ad", RED = "#cc4a40", GREEN = "#5fa35a", YELLOW = "#e5c04a", WATER = "#cfe2ff";
    const POT = "#e4e1da", CAN = "#aebbd6";
    const BH = 12, ZP = 4 + BH + 1.5;
    const POT_C = [46, 50];
    const SAU_REST = [106, 92], SAU_H = 2.6;
    const CAN_X = 114, CAN_Y = 50;
    const SOILZ = ZP + 21.3;
    const TIP0 = [CAN_X - 30, CAN_Y, 22], TIPP = [74, CAN_Y, 57];
    const LAND = 16, THETA = (62 * Math.PI) / 180;
    const A = Math.tan(Math.atan2(14, -21) + THETA);
    const CQ = (TIPP[2] - SOILZ - A * LAND) / (LAND * LAND);
    const SUN_Y = 7;
    const xDay = (i) => 42 + i * 9.2;
    const LAST = BASE.length - 1;

    const st = {
      w: BASE[START - 1], sf: 1, peg: 1, flow: 0, clock: 0,
      can: { x: TIP0[0], y: TIP0[1], z: TIP0[2], snap: 0 },
      sau: { x: POT_C[0], y: POT_C[1], z: ZP },
      sunx: xDay(START - 1),
      drag: null,
    };
    let points = BASE.slice(0, START).map((y, x) => ({ x, y: y + (x === START - 1 ? SAUCER : 0), saucer: x === START - 1 }));
    let saucerOn = true;
    // the page opens on a state where the two answers disagree, so the comparison shows something at once
    let lastEvent = "Same readings. The app's method ignores the wet saucer, an ordinary fit does not.";
    let intro = true;
    const dayNow = () => points.length - 1;

    const wilt = (w) => clamp((850 - w) / (850 - BASE[LAST]), 0, 1) * 0.85;
    const moist = (w) => clamp((w - BASE[LAST]) / (WET - BASE[LAST]), 0, 1);
    const shown = () => Math.round(st.w + SAUCER * st.sf);
    const dist = (x, y, p) => Math.hypot(x - p[0], y - p[1]);

    /* ---------------- drawing ---------------- */
    const ring = (ctr, a, r, N) => {
      const out = [], cc = [-a[1], 0, a[0]];
      for (let i = 0; i < N; i++) {
        const f = (i / N) * 2 * Math.PI, c = Math.cos(f), s = Math.sin(f);
        out.push(P(ctr[0] + r * s * cc[0], ctr[1] + r * c, ctr[2] + r * s * cc[2]));
      }
      return out;
    };
    const cyl = (c, a, r0, r1, len, fill, capFill, botFill) => {
      const top = [c[0] + a[0] * len, c[1], c[2] + a[1] * len];
      const R0 = ring(c, a, r0, 26), R1 = ring(top, a, r1, 26);
      let s = poly(hull(R0.concat(R1)), "body", fill);
      const vis = a[0] + a[1];
      if (Math.abs(vis) > 0.05) s += poly(vis > 0 ? R1 : R0, "cap", vis > 0 ? capFill : botFill || shade(fill, 1.12));
      return s;
    };
    const disc = (cx, cy, z, r, cls, fill, op) =>
      '<g transform="' + TOP(cx - r, cy - r, z) + '"><ellipse class="face ' + cls + '" cx="' + r + '" cy="' + r + '" rx="' + r + '" ry="' + r + '"' +
      (fill ? ' style="fill:' + fill + (op !== undefined ? ";fill-opacity:" + op : "") + '"' : "") + "/></g>";
    // a soft drop-target ring: dashed while waiting, filled and solid while the dragged thing is over it
    const target = (cx, cy, z, r, hot) =>
      '<g transform="' + TOP(cx - r, cy - r, z) + '"><ellipse class="g-thirst-hl' + (hot ? " is-hot" : "") + '" cx="' + r + '" cy="' + r + '" rx="' + r + '" ry="' + r + '"/></g>';
    // the focus ring is always in the drawing and shown by CSS (:focus-visible, or while a keyboard pick-up is active)
    const halo = (cx, cy, z, r) =>
      '<g transform="' + TOP(cx - r, cy - r, z) + '"><ellipse class="g-thirst-halo" cx="' + r + '" cy="' + r + '" rx="' + r + '" ry="' + r + '"/></g>';
    // an invisible circle in screen space, never smaller than 44 px across whatever the figure's scale
    let scale = 1.5;
    const hit = (p, r) => '<circle class="g-thirst-hit" cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="' + Math.max(r, 23 / scale).toFixed(1) + '"/>';
    const measure = () => {
      const w = svg.clientWidth, vb = svg.viewBox.baseVal;
      if (w && vb && vb.width) scale = w / vb.width;
    };

    const nearestDay = (x) => {
      const d = dayNow();
      let best = d, bd = Infinity;
      for (const c of [d - 1, d, d + 1]) {
        if (c < 0 || c > LAST) continue;
        const dd = Math.abs(xDay(c) - x);
        if (dd < bd) { bd = dd; best = c; }
      }
      return best;
    };

    function ground() {
      const d = st.drag;
      let o = box(0, 0, 0, 134, 116, 4, { r: 2 });
      // the rail the sun slides along: one dot per day
      o += box(36, 2.5, 4, 92, 9, 1.2, { r: 1 });
      for (let i = 0; i <= LAST; i++) o += disc(xDay(i), SUN_Y, 5.25, 1.1, "slot");
      if (d && d.obj === "sun") {
        const near = nearestDay(d.want);
        const day = dayNow();
        [day + 1, day - 1].forEach((c) => { if (c >= 0 && c <= LAST) o += target(xDay(c), SUN_Y, 5.3, 6, near === c); });
      }
      // scale: body, plate, display
      o += box(14, 22, 4, 64, 56, BH, { r: 3 });
      o += box(22, 26, 4 + BH, 48, 48, 1.5, { r: 3 });
      if (d && d.obj === "saucer") o += target(POT_C[0], POT_C[1], 4 + BH + 1.5, 15, d.over);
      const dry = st.w <= DRY;
      // the display keeps only the digits (body font, at least 12 px rendered); the unit and every label are HTML
      o += '<g transform="' + FRONT(14, 78, 4 + BH) + '">' +
        '<rect class="g-thirst-lcd" x="5" y="1.2" width="46" height="9.6" rx="1.2"/>' +
        '<text class="g-thirst-digits' + (dry ? " is-dry" : "") + '" x="48.5" y="8.9" font-size="8.6" text-anchor="end">' + shown() + "</text>" +
        '<rect class="detail" x="54" y="4" width="3.4" height="3.4" rx="1.2"/>' +
        '<rect class="detail" x="59" y="4" width="3.4" height="3.4" rx="1.2"/></g>';
      // readings: one peg per day, taller is heavier, a saucer reading is white
      const x0 = 12, step = 7, pw = 5;
      o += box(x0 - 2, 94, 4, 10 * step + 1, 10, 1.5, { r: 1 });
      for (let i = 0; i < 10; i++) {
        const px = x0 + i * step, p = points[i];
        if (!p) { o += K.face(TOP(px, 96.5, 5.5), pw, pw, 1, "slot"); continue; }
        const grow = i === points.length - 1 ? st.peg : 1;
        const h = Math.max(1.2, (p.y - 600) * 0.034) * Math.max(0.05, grow);
        o += box(px, 96.5, 5.5, pw, pw, h, { color: p.saucer ? WHITE : p.y <= DRY ? RED : PEG, r: 0.6 });
      }
      return o;
    }

    function sun() {
      const x = st.sunx, z = 5.2, dragging = st.drag && st.drag.obj === "sun";
      const zz = z + (dragging ? 2 : 0), zt = zz + 3.4;
      let o = halo(x, SUN_Y, z, 9);
      o += cyl([x, SUN_Y, zz], [0, 1], 4.6, 4.6, 3.4, shade(WHITE, 0.72), WHITE);
      for (let k = 0; k < 8; k++) {
        const f = (k / 8) * 2 * Math.PI, c = Math.cos(f), s = Math.sin(f);
        const a = P(x + 6.3 * c, SUN_Y + 6.3 * s, zt - 2.6), b = P(x + 8.6 * c, SUN_Y + 8.6 * s, zt - 2.6);
        o += '<line class="g-thirst-ray" x1="' + a[0].toFixed(2) + '" y1="' + a[1].toFixed(2) + '" x2="' + b[0].toFixed(2) + '" y2="' + b[1].toFixed(2) + '"/>';
      }
      return o + hit(P(x, SUN_Y, zt), 14);
    }

    function saucer() {
      const s = st.sau;
      return halo(s.x, s.y, 4, 19) +
        cyl([s.x, s.y, s.z], [0, 1], 14, 15.5, SAU_H, mix(CAN, "#1d2842", 0.1), shade(CAN, 1.12)) +
        disc(s.x, s.y, s.z + SAU_H + 0.05, 12, "water", shade(WATER, 0.62), 0.9);
    }
    // the saucer's grab area sits above the pot, because under the pot its own drawing is covered
    const saucerHit = () => hit(P(st.sau.x, st.sau.y, st.sau.z + SAU_H), 19);

    const LEAVES = [
      [0.2, 24, 62, 5.4], [1.15, 21, 70, 4.8], [2.1, 25, 58, 5.6], [3.0, 22, 66, 5], [3.95, 24, 60, 5.4],
      [4.85, 21, 68, 4.8], [5.6, 25, 56, 5.6], [0.75, 14, 82, 3.6], [3.5, 15, 80, 3.8],
    ];
    function plant(bz) {
      const w = wilt(st.w);
      const col = mix(GREEN, YELLOW, clamp((w - 0.25) / 0.6, 0, 1) * 0.85);
      const list = LEAVES.map((l, i) => {
        const [ang, L, el0, hw] = l;
        const el = (lerp(el0, el0 - 34, w) * Math.PI) / 180;
        const droop = lerp(0.18, 0.95, w) * (0.85 + 0.3 * ((i * 37) % 10) / 10);
        const pts = (side) => {
          const out = [];
          for (let k = 0; k <= 8; k++) {
            const s = k / 8, hz = L * Math.cos(el) * s;
            const zz = Math.max(L * Math.sin(el) * s - droop * L * s * s, -2.2);
            const wd = hw * Math.sin(Math.PI * Math.pow(s, 0.75)) * side;
            out.push(P(POT_C[0] + Math.cos(ang) * hz - Math.sin(ang) * wd, POT_C[1] + Math.sin(ang) * hz + Math.cos(ang) * wd, bz + zz));
          }
          return out;
        };
        const left = pts(1), right = pts(-1);
        return { ring: left.concat(right.reverse()), tip: left[8], ang };
      });
      list.sort((a, b) => a.tip[1] - b.tip[1]);
      return list.map((l) => poly(l.ring, "leaf", shade(col, clamp(0.9 + 0.22 * Math.cos(l.ang - 3.9), 0.75, 1.15)))).join("");
    }
    function pot() {
      const z = ZP + SAU_H * clamp((st.sf - 0.7) / 0.3, 0, 1);
      const soil = mix("#2e241d", "#120d0a", moist(st.w));
      let o = cyl([POT_C[0], POT_C[1], z], [0, 1], 11, 15.5, 19, shade(POT, 0.72), POT);
      o += cyl([POT_C[0], POT_C[1], z + 19], [0, 1], 16.8, 16.8, 3.4, shade(POT, 0.9), shade(POT, 1.12));
      o += disc(POT_C[0], POT_C[1], z + 22.4 - 1.1, 14.2, "soil", soil);
      return o + plant(z + 21.3);
    }
    // the can's pose: free position, blended to the pouring pose by snap
    function canPose() {
      const c = st.can, e = c.snap;
      const T = [lerp(c.x, TIPP[0], e), lerp(c.y, TIPP[1], e), lerp(c.z, TIPP[2], e)];
      const th = THETA * e, cs = Math.cos(th), sn = Math.sin(th);
      const W = (dx, dz) => [T[0] + dx * cs - dz * sn, T[1], T[2] + dx * sn + dz * cs];
      return { T, th, cs, sn, W };
    }
    function can() {
      const { T, cs, sn, W } = canPose();
      const base = W(30, -20), spoutBase = W(21, -14);
      const dir = [T[0] - spoutBase[0], T[2] - spoutBase[2]];
      const L = Math.hypot(dir[0], dir[1]);
      const u = [dir[0] / L, dir[1] / L];
      let o = "";
      o += halo(CAN_X, CAN_Y, 4, 19);
      o += cyl(spoutBase, u, 3, 1.7, L, shade(CAN, 0.85), shade(CAN, 1.2));
      o += cyl([T[0] - u[0] * 3, T[1], T[2] - u[1] * 3], u, 2.2, 4.4, 3.4, shade(CAN, 1.05), "#0f141c");
      o += cyl(base, [-sn, cs], 10, 9, 16, CAN, "#0f141c");
      const h = [W(39, -5), W(46, -7), W(48, -13), W(45.5, -18.5), W(40, -20)].map((w) => P(...w));
      o += '<polyline class="g-thirst-handle" points="' + h.map((p) => p[0].toFixed(2) + "," + p[1].toFixed(2)).join(" ") + '"/>';
      // a generous invisible target around the body
      return o + hit(P(...W(30, -12)), 24);
    }
    function stream() {
      if (st.flow < 0.02) return "";
      const { T } = canPose();
      const pts = [];
      for (let s = 0; s <= LAND; s += 1.5) pts.push(P(T[0] - s, T[1], T[2] - A * s - CQ * s * s));
      const d = pts.map((p) => p[0].toFixed(2) + "," + p[1].toFixed(2)).join(" ");
      const off = -(st.clock / 12) % 11, rip = (st.clock / 500) % 1, f = st.flow.toFixed(2);
      return '<polyline class="g-thirst-water w1" style="opacity:' + f + '" points="' + d + '"/>' +
        '<polyline class="g-thirst-water w2" style="opacity:' + f + ";stroke-dashoffset:" + off.toFixed(1) + '" points="' + d + '"/>' +
        '<g style="opacity:' + (st.flow * (1 - rip)).toFixed(2) + '"><g transform="' + TOP(T[0] - LAND - 5 * rip - 2, T[1] - 5 * rip - 2, SOILZ + 0.2) + '"><ellipse class="g-thirst-ripple" cx="' + (5 * rip + 2) + '" cy="' + (5 * rip + 2) + '" rx="' + (5 * rip + 2) + '" ry="' + (5 * rip + 2) + '"/></g></g>';
    }
    function canTarget() {
      const d = st.drag;
      if (!d || d.obj !== "can") return "";
      return target(POT_C[0], POT_C[1], SOILZ + 0.1, 17, d.over);
    }

    svg.innerHTML =
      '<g class="L-ground"></g>' +
      '<g class="g-thirst-obj L-sun" data-obj="sun" role="button" tabindex="0"></g>' +
      '<g class="g-thirst-obj L-saucer" data-obj="saucer" role="button" tabindex="0"></g>' +
      '<g class="L-pot"></g>' +
      '<g class="g-thirst-obj L-sauhit" data-obj="saucer"></g>' +
      '<g class="L-hi"></g>' +
      '<g class="L-stream"></g>' +
      '<g class="g-thirst-obj L-can" data-obj="can" role="button" tabindex="0"></g>';
    const L = {};
    ["ground", "sun", "saucer", "pot", "sauhit", "hi", "stream", "can"].forEach((n) => (L[n] = svg.querySelector(".L-" + n)));
    function render() {
      L.ground.innerHTML = ground();
      L.sun.innerHTML = sun();
      L.saucer.innerHTML = saucer();
      L.pot.innerHTML = pot();
      L.sauhit.innerHTML = saucerHit();
      L.hi.innerHTML = canTarget();
      L.stream.innerHTML = stream();
      L.can.innerHTML = can();
      ["sun", "saucer", "can"].forEach((n) => {
        L[n].classList.toggle("is-drag", !!(st.drag && st.drag.obj === n));
        L[n].classList.toggle("is-grab", !!(st.drag && st.drag.kbd && st.drag.obj === n));
      });
    }

    function fit() {
      const keep = JSON.parse(JSON.stringify({ w: st.w, sf: st.sf, can: st.can, sau: st.sau, sunx: st.sunx, drag: st.drag }));
      const poses = [
        () => {},
        () => { st.can.snap = 1; },
        () => { st.can.snap = 0; st.sau.x = POT_C[0]; st.sau.y = POT_C[1]; st.sau.z = ZP; st.sf = 1; },
        () => { st.sau.x = SAU_REST[0]; st.sau.y = SAU_REST[1]; st.sau.z = 4; st.sf = 0; st.w = BASE[LAST]; st.sunx = xDay(LAST); },
        () => { st.w = WET; st.sunx = xDay(0); },
      ];
      let u = null;
      st.w = WET; st.sf = 0;
      poses.forEach((fn) => {
        fn(); render();
        const b = svg.getBBox();
        if (!b.width) return;
        u = u ? { x0: Math.min(u.x0, b.x), y0: Math.min(u.y0, b.y), x1: Math.max(u.x1, b.x + b.width), y1: Math.max(u.y1, b.y + b.height) } : { x0: b.x, y0: b.y, x1: b.x + b.width, y1: b.y + b.height };
      });
      Object.assign(st, { w: keep.w, sf: keep.sf, sunx: keep.sunx, drag: keep.drag });
      Object.assign(st.can, keep.can); Object.assign(st.sau, keep.sau);
      if (u) {
        const pad = 6;
        svg.setAttribute("viewBox", [u.x0 - pad, u.y0 - pad, u.x1 - u.x0 + 2 * pad, u.y1 - u.y0 + 2 * pad].map((n) => +n.toFixed(1)).join(" "));
        fitted = true;
      }
      measure();
      render();
    }
    let fitted = false;

    /* ---------------- words ---------------- */
    const numOf = (a) => (a.kind === "now" ? 0 : a.kind === "num" ? a.d : Infinity);
    const say = (txt) => { sayEl.textContent = ""; setTimeout(() => { sayEl.textContent = txt; }, 30); };
    function phrase(x) { return x.kind === "num" ? "in " + x.text : x.kind === "now" ? "now" : "not soon"; }
    function summary() {
      const a = answers(points);
      const day = dayNow();
      return "Day " + day + ", the scale reads " + points[day].y + " grams" + (saucerOn ? " with the saucer on" : "") + ". " +
        (a ? "The app says water " + phrase(a.ts) + ". An ordinary fit says " + phrase(a.ls) + "." : "Not enough readings yet.");
    }
    function updateText() {
      const day = dayNow(), last = points[day];
      const a = answers(points);
      readEl.textContent = "Day " + day + " · the scale reads " + last.y + " g · " + points.length + " reading" + (points.length === 1 ? "" : "s");
      const needNow = (saucerOn ? last.y - SAUCER : last.y) <= DRY;
      verdictEl.hidden = !needNow;
      verdictEl.textContent = needNow ? "At or under " + DRY + " g: it needs water now." : "";
      if (!a) {
        ddApp.innerHTML = ddPlain.innerHTML = '<span class="k-body">needs ' + MIN_READINGS + " readings</span>";
        cardPlain.classList.remove("is-off");
      } else {
        const cell = (x) => '<span class="k-h k-num">' + esc(phrase(x)) + "</span>" +
          (x.kind === "num" ? '<span class="k-small k-num">around day ' + x.day + "</span>" : "");
        ddApp.innerHTML = cell(a.ts); ddPlain.innerHTML = cell(a.ls);
        const gap = numOf(a.ls) - numOf(a.ts);
        const diff = a.ts.text === a.ls.text ? "" : isFinite(gap) ? Math.abs(gap).toFixed(1) + " days " + (gap > 0 ? "later" : "earlier") + " than the app" : "very different from the app";
        cardPlain.classList.toggle("is-off", !!diff);
        if (diff) ddPlain.insertAdjacentHTML("beforeend", '<span class="k-small g-thirst-off">' + esc(diff) + "</span>");
      }
      let extra = "";
      if (points.some((p) => p.saucer) && a && !intro) {
        const c = answers(points.map((p) => ({ x: p.x, y: p.saucer ? p.y - SAUCER : p.y })));
        const moved = Math.abs(numOf(a.ts) - numOf(c.ts)) >= 0.5 || (numOf(a.ts) === Infinity) !== (numOf(c.ts) === Infinity);
        extra = c.ts.text === c.ls.text ? "Without the saucer both say " + c.ts.text + "." : "Without the saucer: app " + c.ts.text + ", ordinary " + c.ls.text + ".";
        if (moved) extra += " Few readings: even the app moves.";
      }
      noteEl.textContent = (lastEvent ? lastEvent + " " : "") + extra;
      svg.querySelector(".L-sun").setAttribute("aria-label", "Sun, day " + day + " of " + LAST + ". Enter to pick it up, left and right arrows to change the day, Enter to put it down, Escape to cancel.");
    }
    svg.querySelector(".L-can").setAttribute("aria-label", "Watering can. Enter to pick it up, arrow keys to move it over the pot or back, Enter to put it down, Escape to cancel.");
    svg.querySelector(".L-saucer").setAttribute("aria-label", "Wet saucer. Enter to pick it up, arrow keys to move it under the pot or away, Enter to put it down, Escape to cancel.");
    function event(txt, withSummary) {
      lastEvent = txt; intro = false;
      updateText();
      say(txt + (withSummary ? " " + summary() : ""));
    }

    /* ---------------- state changes ---------------- */
    function setSaucer(on) {
      const day = dayNow();
      if (on === saucerOn) return false;
      saucerOn = on;
      points[day] = { x: day, y: BASE[day] + (on ? SAUCER : 0), saucer: on };
      event(on ? "Saucer under the pot: this reading is " + SAUCER + " g too heavy." : "Saucer taken away: the reading is honest again.", true);
      return true;
    }
    function stepDay(to) {
      const day = dayNow();
      if (to > day) {
        points.push({ x: day + 1, y: BASE[day + 1] + (saucerOn ? SAUCER : 0), saucer: saucerOn });
        st.peg = 0;
        event("One day on: the pot is " + (BASE[day] - BASE[day + 1]) + " g lighter.", true);
      } else if (to < day) {
        points.pop();
        const d = dayNow();
        points[d] = { x: d, y: BASE[d] + (saucerOn ? SAUCER : 0), saucer: saucerOn };
        event("One day back.", true);
      }
    }
    function watered() {
      points = [{ x: 0, y: WET + (saucerOn ? SAUCER : 0), saucer: saucerOn }];
      st.peg = 1;
      event("Watered. Back to " + WET + " g, and a new cycle starts at day 0.", true);
      if (st.drag) { st.drag.watered = true; if (st.drag.kbd) endDrag(false, true); }
    }

    /* ---------------- motion loop ---------------- */
    let raf = 0, tPrev = 0;
    const kick = () => { if (!raf) { tPrev = performance.now(); raf = requestAnimationFrame(frame); } };
    function frame(now) {
      raf = 0;
      const dt = Math.min(50, now - tPrev); tPrev = now; st.clock = now;
      const rm = isReduced();
      const k = (tau) => (rm ? 1 : 1 - Math.exp(-dt / tau));
      const d = st.drag, day = dayNow();
      let busy = !!d;

      // can
      const c = st.can, dc = d && d.obj === "can";
      const tx = dc ? d.want.x : TIP0[0], ty = dc ? d.want.y : TIP0[1], tz = TIP0[2] + (dc ? 10 : 0);
      const kc = k(dc ? 35 : 110);
      c.x += (tx - c.x) * kc; c.y += (ty - c.y) * kc; c.z += (tz - c.z) * kc;
      const snapT = dc && d.over ? 1 : 0;
      c.snap += (snapT - c.snap) * k(130);
      if (Math.abs(snapT - c.snap) < 0.004) c.snap = snapT;
      busy = busy || Math.abs(c.x - tx) + Math.abs(c.y - ty) + Math.abs(c.z - tz) > 0.15;

      // the pour: while the can is over the pot the weight climbs, and only a full pot counts as watered
      const pouring = dc && d.over && (rm || c.snap > 0.85) && st.w < WET - 0.01 && day > 0;
      if (pouring) {
        if (d.pourFrom === undefined) d.pourFrom = st.w;
        st.w = rm ? WET : Math.min(WET, st.w + Math.max((WET - d.pourFrom) / 1500, 0.08) * dt);
        if (st.w >= WET - 0.01) { st.w = WET; watered(); }
      } else if (!(dc && d.over)) {
        if (d && d.obj === "can") d.pourFrom = undefined;
        let wt = BASE[day];
        if (d && d.obj === "sun") {
          const dx = d.want - xDay(day);
          if (dx > 0 && day < LAST) wt = lerp(BASE[day], BASE[day + 1], clamp(dx / (xDay(day + 1) - xDay(day)), 0, 1));
          else if (dx < 0 && day > 0) wt = lerp(BASE[day], BASE[day - 1], clamp(-dx / (xDay(day) - xDay(day - 1)), 0, 1));
        }
        st.w += (wt - st.w) * k(d && d.obj === "sun" ? 45 : 110);
        if (Math.abs(wt - st.w) < 0.05) st.w = wt; else busy = true;
      }
      const flowT = pouring && st.w < WET ? 1 : 0;
      st.flow += (flowT - st.flow) * k(90);
      if (Math.abs(flowT - st.flow) < 0.01) st.flow = flowT; else busy = true;
      if (st.flow > 0) busy = true;

      // saucer
      const s = st.sau, ds = d && d.obj === "saucer";
      const sx = ds ? d.want.x : saucerOn ? POT_C[0] : SAU_REST[0], sy = ds ? d.want.y : saucerOn ? POT_C[1] : SAU_REST[1];
      const sz = ds ? ZP + 1 : saucerOn ? ZP : 4;
      const ks = k(ds ? 35 : 90);
      s.x += (sx - s.x) * ks; s.y += (sy - s.y) * ks; s.z += (sz - s.z) * ks;
      busy = busy || Math.abs(s.x - sx) + Math.abs(s.y - sy) + Math.abs(s.z - sz) > 0.15;
      const sfT = saucerOn ? 1 : 0;
      st.sf += (sfT - st.sf) * k(120);
      if (Math.abs(sfT - st.sf) < 0.004) st.sf = sfT; else busy = true;

      // sun
      const sux = d && d.obj === "sun" ? d.want : xDay(day);
      st.sunx += (sux - st.sunx) * k(d && d.obj === "sun" ? 35 : 110);
      if (Math.abs(sux - st.sunx) < 0.05) st.sunx = sux; else busy = true;

      st.peg += (1 - st.peg) * k(120);
      if (1 - st.peg < 0.01) st.peg = 1; else busy = true;

      render();
      if (busy) raf = requestAnimationFrame(frame);
    }

    /* ---------------- dragging (pointer) ---------------- */
    function toGround(e, z) {
      const m = svg.getScreenCTM().inverse();
      const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m);
      const a = (p.x - OX) / C, b = (p.y - OY + z) / S;
      return [(a + b) / 2, (b - a) / 2];
    }
    const ZREF = { can: TIP0[2], saucer: 4, sun: 4 };
    function begin(obj, e) {
      if (st.drag) return;
      const g0 = toGround(e, ZREF[obj]);
      const from = obj === "can" ? { x: st.can.x, y: st.can.y } : obj === "saucer" ? { x: st.sau.x, y: st.sau.y } : st.sunx;
      st.drag = { obj, id: e.pointerId, g0, from, want: obj === "sun" ? st.sunx : { ...from }, over: false, kbd: false, moved: false };
      L[obj].classList.add("is-drag");
      kick();
    }
    function aim(e) {
      const d = st.drag;
      const g = toGround(e, ZREF[d.obj]);
      const dx = g[0] - d.g0[0], dy = g[1] - d.g0[1];
      if (Math.hypot(dx, dy) > 2) d.moved = true;
      if (d.obj === "sun") {
        const day = dayNow();
        d.want = clamp(d.from + dx, xDay(Math.max(day - 1, 0)), xDay(Math.min(day + 1, LAST)));
      } else {
        const x = clamp(d.from.x + dx, -5, 150), y = clamp(d.from.y + dy, -5, 122);
        d.want = { x, y };
        d.over = d.obj === "can" ? dist(x - LAND, y, POT_C) < 18 : dist(x, y, POT_C) < 18;
      }
    }
    function endDrag(commit, silent) {
      const d = st.drag;
      if (!d) return;
      st.drag = null;
      if (commit) {
        if (d.obj === "saucer") {
          if (d.over) { if (!setSaucer(true)) event("Saucer is under the pot.", false); }
          else if (saucerOn) setSaucer(false);
          else if (d.moved) event("The saucer needs to go under the pot.", false);
        } else if (d.obj === "sun") {
          const to = nearestDay(d.want);
          if (to !== dayNow()) stepDay(to);
          else if (d.moved) event(dayNow() === LAST ? "That is the last day. Water the plant to start again." : "Drag the sun to the next dot to move one day on.", false);
        } else if (d.obj === "can") {
          if (st.w < WET - 0.5 && d.over) event("Not full yet. Keep the can over the pot until it reads " + WET + " g.", false);
          else if (d.moved && !d.over && dayNow() > 0) event("The can has to be over the pot to water it.", false);
          else if (d.over && dayNow() === 0 && !d.watered) event("The pot is already at its wet weight.", false);
        }
      } else if (!silent && (d.moved || d.kbd)) event("Cancelled.", false);
      L[d.obj].classList.remove("is-drag");
      L[d.obj].setAttribute("aria-pressed", "false");
      updateText();
      kick();
    }
    svg.addEventListener("pointerdown", (e) => {
      const g = e.target.closest("[data-obj]");
      if (!g || e.button > 0 || st.drag) return;
      e.preventDefault();
      svg.setPointerCapture(e.pointerId);
      begin(g.dataset.obj, e);
    });
    svg.addEventListener("pointermove", (e) => {
      const d = st.drag;
      if (!d || d.kbd || e.pointerId !== d.id) return;
      aim(e); kick();
    });
    const up = (commit) => (e) => { const d = st.drag; if (d && !d.kbd && e.pointerId === d.id) endDrag(commit); };
    svg.addEventListener("pointerup", up(true));
    svg.addEventListener("pointercancel", up(false));
    // stop the page scrolling under a finger that is dragging a part
    svg.addEventListener("touchstart", (e) => { if (e.target.closest("[data-obj]")) e.preventDefault(); }, { passive: false });
    svg.addEventListener("contextmenu", (e) => { if (st.drag) e.preventDefault(); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && st.drag && !st.drag.kbd) endDrag(false); });

    /* ---------------- keyboard: pick up, arrows move between targets, Enter drops, Escape cancels ---------------- */
    function kbdTargets(obj) {
      const day = dayNow();
      if (obj === "can") return [{ want: { x: TIP0[0], y: TIP0[1] }, over: false, say: "Back in its place." }, { want: { x: TIPP[0], y: TIPP[1] }, over: true, say: "Over the pot, pouring." }];
      if (obj === "saucer") return [{ want: { x: SAU_REST[0], y: SAU_REST[1] }, over: false, say: "Away from the pot." }, { want: { x: POT_C[0], y: POT_C[1] }, over: true, say: "Under the pot." }];
      const t = [];
      for (const c of [day - 1, day, day + 1]) if (c >= 0 && c <= LAST) t.push({ day: c, want: xDay(c), say: "Day " + c + "." });
      return t;
    }
    function kbdMove(d, i) {
      d.idx = clamp(i, 0, d.targets.length - 1);
      const t = d.targets[d.idx];
      d.want = typeof t.want === "number" ? t.want : { ...t.want };
      d.over = !!t.over;
      if (d.obj !== "sun") d.moved = true;
      else d.moved = t.day !== dayNow();
      say(t.say);
      kick();
    }
    svg.addEventListener("keydown", (e) => {
      const g = e.target.closest("[data-obj]");
      if (!g || e.metaKey || e.ctrlKey || e.altKey) return;
      const obj = g.dataset.obj, d = st.drag;
      if (d && (d.obj !== obj || !d.kbd)) return;
      if (!d) {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          const targets = kbdTargets(obj);
          let idx = 0;
          if (obj === "sun") idx = targets.findIndex((t) => t.day === dayNow());
          if (obj === "saucer" && saucerOn) idx = 1;
          st.drag = { obj, kbd: true, targets, idx, want: null, over: false, moved: false };
          g.setAttribute("aria-pressed", "true");
          kbdMove(st.drag, idx);
          st.drag.moved = false;
          say(obj === "can" ? "Can picked up. Arrow keys move it over the pot or back."
            : obj === "saucer" ? "Saucer picked up. Arrow keys move it under the pot or away."
            : "Sun picked up. Left and right arrows change the day.");
          g.classList.add("is-drag");
          kick();
        }
        return;
      }
      if (e.key === "ArrowRight" || e.key === "ArrowDown") { e.preventDefault(); kbdMove(d, d.idx + 1); }
      else if (e.key === "ArrowLeft" || e.key === "ArrowUp") { e.preventDefault(); kbdMove(d, d.idx - 1); }
      else if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        if (obj === "sun") d.want = d.targets[d.idx].want;
        endDrag(true);
      } else if (e.key === "Escape") { e.preventDefault(); endDrag(false); }
    });

    /* ---------------- start ---------------- */
    updateText();
    fit();
    if ("ResizeObserver" in window) {
      const ro = new ResizeObserver(() => { if (svg.clientWidth > 0) { if (!fitted) fit(); else { measure(); render(); } } });
      ro.observe(svg);
    }
    if (!fitted) svg.setAttribute("viewBox", "-20 -20 340 260");
  }

  window.PortfolioGames.thirst = { mount };
})();
