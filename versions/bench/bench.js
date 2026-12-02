/* Version 1, the bench: three projects become isometric figures you press.
   The method is the iso-figure skill's (github.com/MrBongoC/ai-iso-skill, MIT): every face is a flat
   rect drawn on an isometric plane by one SVG matrix, depth comes from paint order, and one state
   plus one render() drives each figure. Colours are the Codex palette, not the skill's greys.
   Numbers are the ones already on the page, with their sources in NEXT.md. */
(() => {
  "use strict";
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const C = Math.cos(Math.PI / 6);
  const S = Math.sin(Math.PI / 6);
  const easeOut = (t) => 1 - Math.pow(1 - t, 3);

  function shade(hex, f) {
    const n = parseInt(hex.slice(1), 16);
    const ch = [n >> 16, (n >> 8) & 255, n & 255].map((v) =>
      Math.max(0, Math.min(255, Math.round(f > 1 ? v + (255 - v) * (f - 1) : v * f))));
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
      return (
        face(SIDE(x + w, y + d, z + h), d, h, Math.min(r, h / 4), "side", c && shade(c, 0.7)) +
        face(FRONT(x, y + d, z + h), w, h, Math.min(r, h / 4), "front", c) +
        face(TOP(x, y, z + h), w, d, r, "top", c && shade(c, 1.28))
      );
    };
    const poly = (pts, cls, fill) =>
      '<polygon class="face ' + cls + '" points="' + pts.map((p) => p.map((n) => +n.toFixed(2)).join(",")).join(" ") + '"' +
      (fill ? ' style="fill:' + fill + '"' : "") + "/>";
    const text = (t, str, size, cls) =>
      '<g transform="' + t + '"><text class="' + (cls || "") + '" font-size="' + size + '">' + str + "</text></g>";
    const line = (a, b, cls) => {
      const p = P(...a), q = P(...b);
      return '<line class="rod ' + (cls || "") + '" x1="' + p[0].toFixed(2) + '" y1="' + p[1].toFixed(2) + '" x2="' + q[0].toFixed(2) + '" y2="' + q[1].toFixed(2) + '"/>';
    };
    return { P, plane, TOP, FRONT, SIDE, face, box, poly, text, line };
  }

  // Tween a number from its current value to a target. Interruptible: a new target starts from where it is now.
  function tween(state, key, to, dur, onFrame, done) {
    cancelAnimationFrame(state._raf || 0);
    const from = state[key];
    if (reduced || dur === 0) { state[key] = to; onFrame(); if (done) done(); return; }
    const t0 = performance.now();
    const tick = (now) => {
      const t = Math.min(1, (now - t0) / dur);
      state[key] = from + (to - from) * easeOut(t);
      onFrame();
      if (t < 1) state._raf = requestAnimationFrame(tick);
      else if (done) done();
    };
    state._raf = requestAnimationFrame(tick);
  }

  // Size the viewBox to the drawing, measured with the figure in its fullest state, so a figure
  // fills its frame whatever its shape and does not jump while it animates.
  function fit(svg, render, pad, extraTop) {
    render();
    const b = svg.getBBox();
    svg.setAttribute("viewBox", [b.x - pad, b.y - pad - (extraTop || 0), b.width + 2 * pad, b.height + 2 * pad + (extraTop || 0)].map((n) => +n.toFixed(1)).join(" "));
  }

  function press(el) {
    if (!el) return;
    el.classList.add("down");
    setTimeout(() => el.classList.remove("down"), 130);
  }

  /* -------------------------------------------------------------
     No. 014  Who pays for fairness: a scale that levels as people lose approval
     ------------------------------------------------------------- */
  function fairness(root) {
    const svg = root.querySelector("svg");
    const read = root.querySelector(".fig-read");
    const btn = root.querySelector(".fig-btn");
    const K = kit(122, 98);
    const RED = "#d6413b", GREEN = "#5fa35a", GOLD = "#e5c04a";
    const st = { k: 0 };
    let applied = false;

    function render() {
      const k = st.k;
      const { box, poly, TOP, FRONT, text, line, P } = K;
      const tilt = 14 + (1.6 - 14) * k;          // men's pan starts low: the higher approval rate is the heavier pan
      const pz = 86;
      const zAt = (x) => pz + ((x - 65) / 57) * tilt;
      const t = 5;
      let o = box(0, 0, 0, 130, 100, 6, { r: 2 });
      const pan = (cx, label) => {
        const zTop = zAt(cx);
        const zp = zTop - 30;
        return line([cx, 35, zTop], [cx, 35, zp + 3]) + box(cx - 14, 21, zp, 28, 28, 3, { r: 1 }) +
          text(TOP(cx - 11, 40, zp + 3), label, 6, "tiny");
      };
      o += pan(18, "MEN");
      o += box(59, 29, 6, 12, 12, 74, { r: 1 });
      o += poly([P(8, 31, zAt(8) + t), P(122, 31, zAt(122) + t), P(122, 39, zAt(122) + t), P(8, 39, zAt(8) + t)], "top") +
           poly([P(8, 39, zAt(8) + t), P(122, 39, zAt(122) + t), P(122, 39, zAt(122)), P(8, 39, zAt(8))], "front") +
           poly([P(122, 31, zAt(122) + t), P(122, 39, zAt(122) + t), P(122, 39, zAt(122)), P(122, 31, zAt(122))], "side");
      o += pan(112, "WOMEN");
      // who paid: stacks that grow in proportion to 909 men and 316 women
      const hl = 0.6 + 28 * k, hg = 0.6 + 9.7 * k;
      o += box(14, 50, 6, 30, 16, hl, { color: RED });
      o += box(86, 50, 6, 30, 16, hg, { color: GREEN });
      o += text(TOP(14, 70, 6), "MEN WHO LOSE", 4.6, "tiny");
      o += text(TOP(84, 70, 6), "WOMEN WHO GAIN", 4.6, "tiny");
      // the parity gap as a bar: this is the number the fix improves
      const gapNow = 0.186 + (0.018 - 0.186) * k;
      o += text(TOP(14, 80, 6), "PARITY GAP", 4.6, "tiny");
      o += box(14, 85, 6, 102, 7, 1.2, { r: 1 });
      o += box(14, 85, 7.2, Math.max(1.2, 102 * (gapNow / 0.186)), 7, 1.6, { color: GOLD });
      // the key
      o += '<g class="press" data-act="go">' + box(51, 52, 6, 30, 13, 4, { color: GOLD, r: 1 }) +
        text(TOP(55, 62, 10), applied ? "RESET" : "APPLY", 6.5, "key") + "</g>";
      svg.innerHTML = o;
      const gap = 0.186 + (0.018 - 0.186) * k;
      read.textContent = k < 0.02
        ? "parity gap 0.186"
        : "parity gap " + gap.toFixed(3) + " · " + Math.round(909 * k) + " men lose approval · " + Math.round(316 * k) + " women gain";
    }
    function go() {
      applied = !applied;
      btn.textContent = applied ? "Reset the scale" : "Apply the constraint";
      tween(st, "k", applied ? 1 : 0, applied ? 1600 : 450, render);
    }
    svg.addEventListener("click", (e) => { const g = e.target.closest(".press"); if (g) { press(g); go(); } });
    svg.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
    btn.addEventListener("click", go);
    st.k = 1; fit(svg, render, 8); st.k = 0;
    render();
  }

  /* -------------------------------------------------------------
     No. 004  DeepFakeDetector: four slabs, two of them nearly the same height
     ------------------------------------------------------------- */
  function deepfake(root) {
    const svg = root.querySelector("svg");
    const read = root.querySelector(".fig-read");
    const btn = root.querySelector(".fig-btn");
    const K = kit(150, 108);
    const BLUE = "#7fa8ec", YELLOW = "#e5c04a", GREEN = "#5fa35a", GOLD = "#e5c04a";
    const st = { k: 0 };
    let rebuilt = false;
    const SC = 0.75;

    function render() {
      const k = st.k;
      const { box, TOP, FRONT, text } = K;
      let o = box(0, 0, 0, 128, 58, 5, { r: 2 });
      const slab = (x, v, color, name, grow) => {
        const h = v * SC * (grow === undefined ? 1 : Math.max(0.001, grow));
        let s = box(x, 8, 5, 22, 22, Math.max(0.6, h), { color });
        if (h > 14) s += text(FRONT(x + 3, 30, 5 + h - 4), (grow === undefined ? v : (v * grow).toFixed(1)).toString().replace(/\.0$/, ""), 8, "val");
        s += text(TOP(x - 1, 36, 5), name, 4.4, "tiny");
        return s;
      };
      o += slab(8, 89, BLUE, "FIRST");
      o += slab(38, 87.4, YELLOW, "FORMAT");
      o += slab(68, 80.4, GREEN, "REBUILT", k);
      o += slab(98, 72.3, GREEN, "UNSEEN", k);
      o += '<g class="press" data-act="go">' + box(46, 44, 5, 36, 11, 4, { color: GOLD, r: 1 }) +
        text(TOP(50, 52.5, 9), rebuilt ? "RESET" : "REBUILD", 6, "key") + "</g>";
      svg.innerHTML = o;
      read.textContent = k < 0.02
        ? "first model about 89 · file format alone 87.4"
        : "rebuilt " + (80.4 * k).toFixed(1) + " · on generators it never saw " + (72.3 * k).toFixed(1);
    }
    function go() {
      rebuilt = !rebuilt;
      btn.textContent = rebuilt ? "Show the first model again" : "Rebuild without the shortcut";
      tween(st, "k", rebuilt ? 1 : 0, rebuilt ? 900 : 350, render);
    }
    svg.addEventListener("click", (e) => { const g = e.target.closest(".press"); if (g) { press(g); go(); } });
    svg.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
    btn.addEventListener("click", go);
    st.k = 1; fit(svg, render, 8); st.k = 0;
    render();
  }

  /* -------------------------------------------------------------
     No. 001  ChessBot: a knight and the squares it can reach
     ------------------------------------------------------------- */
  function chess(root) {
    const svg = root.querySelector("svg");
    const read = root.querySelector(".fig-read");
    const showBtn = root.querySelector(".fig-btn");
    const moveBtn = root.querySelector(".fig-btn-2");
    const K = kit(150, 66);
    const GOLD = "#e5c04a";
    const N = 11;
    const state = { c: 4, r: 4, show: false };
    const files = "abcdefgh";
    const name = (c, r) => files[c] + (8 - r);
    const moves = (c, r) => [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]]
      .map(([dc, dr]) => [c + dc, r + dr]).filter(([a, b]) => a >= 0 && a < 8 && b >= 0 && b < 8);

    function render() {
      const { box, face, TOP } = K;
      let o = box(-3, -3, 0, 94, 94, 3, { r: 2 });
      const legal = state.show ? moves(state.c, state.r) : [];
      const isLegal = (c, r) => legal.some(([a, b]) => a === c && b === r);
      for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
        o += '<g class="sq' + (isLegal(c, r) ? " lit" : "") + '" data-c="' + c + '" data-r="' + r + '">' +
          face(TOP(c * N, r * N, 3), N, N, 0, "tile " + ((c + r) % 2 ? "dark" : "light")) +
          (isLegal(c, r) ? face(TOP(c * N + 1, r * N + 1, 3.05), N - 2, N - 2, 1, "hl") : "") + "</g>";
      }
      const x = state.c * N, y = state.r * N;
      o += '<g class="piece" tabindex="-1">' + box(x + 2.5, y + 2.5, 3, 6, 6, 2, { color: GOLD }) +
        box(x + 3.5, y + 3.5, 5, 4, 4, 8, { color: GOLD }) + box(x + 3, y + 3, 13, 5, 5, 4, { color: GOLD }) + "</g>";
      svg.innerHTML = o;
      const n = moves(state.c, state.r).length;
      read.textContent = "knight on " + name(state.c, state.r) + " · " + n + " moves" + (state.show ? " shown" : "");
      showBtn.textContent = state.show ? "Hide its moves" : "Show its moves";
    }
    function toggle() { state.show = !state.show; render(); }
    function jump() {
      const list = moves(state.c, state.r);
      const [c, r] = list[(state.c * 3 + state.r) % list.length];
      state.c = c; state.r = r; state.show = true; render();
    }
    svg.addEventListener("click", (e) => {
      const sq = e.target.closest(".sq.lit");
      if (sq) { state.c = +sq.dataset.c; state.r = +sq.dataset.r; render(); return; }
      if (e.target.closest(".piece")) toggle();
    });
    svg.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } });
    showBtn.addEventListener("click", toggle);
    moveBtn.addEventListener("click", jump);
    fit(svg, render, 6, 14);
    render();
  }

  const mounts = { fairness, deepfake, chess };
  // Pages that mount a figure only when it becomes visible (a hidden figure cannot measure itself)
  // set window.BENCH_MANUAL first and call BenchFigures.mount(el) themselves.
  window.BenchFigures = { mount(el) { const f = mounts[el.dataset.fig]; if (f) f(el); } };
  if (!window.BENCH_MANUAL) document.querySelectorAll("[data-fig]").forEach((el) => window.BenchFigures.mount(el));
})();
