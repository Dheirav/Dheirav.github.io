(() => {
  "use strict";

  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const easeOut = (t) => 1 - Math.pow(1 - t, 3);

  /* ---------------------------------------------------------------
     1. Who pays for fairness (numbers from the project README)
     --------------------------------------------------------------- */
  (function fairness() {
    const GAP_BEFORE = 0.186;
    const GAP_AFTER = 0.018;
    const LOSE = 909;
    const GAIN = 316;

    const gapFill = document.getElementById("gap-fill");
    const gapVal = document.getElementById("gap-val");
    const loseCv = document.getElementById("cv-lose");
    const gainCv = document.getElementById("cv-gain");
    const nLose = document.getElementById("n-lose");
    const nGain = document.getElementById("n-gain");
    const result = document.getElementById("fair-result");
    const runBtn = document.getElementById("fair-run");
    if (!gapFill || !loseCv || !gainCv || !runBtn) return;

    const FINAL_TEXT = result.innerHTML;
    const colors = {
      off: css("--screen-dim"),
      lose: css("--data-red"),
      gain: css("--data-green"),
    };

    const SQ = 6;
    const GAP = 2;
    let running = false;
    let raf = 0;

    function size(cv, total) {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = cv.parentElement.clientWidth || 400;
      const step = SQ + GAP;
      const cols = Math.max(1, Math.floor((width + GAP) / step));
      const rows = Math.ceil(total / cols);
      const h = rows * step - GAP;
      cv.width = Math.round(width * dpr);
      cv.height = Math.round(h * dpr);
      cv.style.width = width + "px";
      cv.style.height = h + "px";
      cv._geo = { cols, step, dpr };
    }

    function draw(cv, total, lit, onColor) {
      const ctx = cv.getContext("2d");
      const { cols, step, dpr } = cv._geo;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cv.width, cv.height);
      for (let i = 0; i < total; i++) {
        ctx.fillStyle = i < lit ? onColor : colors.off;
        const x = (i % cols) * step;
        const y = Math.floor(i / cols) * step;
        ctx.fillRect(x, y, SQ, SQ);
      }
    }

    function setState(t) {
      // t runs 0 to 1 over the whole animation: the metric falls first while the men flip,
      // then the women flip.
      const loseLit = Math.round(LOSE * Math.min(1, t / 0.7));
      const gainLit = Math.round(GAIN * Math.max(0, Math.min(1, (t - 0.55) / 0.45)));
      const gap = GAP_BEFORE + (GAP_AFTER - GAP_BEFORE) * Math.min(1, t / 0.7);
      draw(loseCv, LOSE, loseLit, colors.lose);
      draw(gainCv, GAIN, gainLit, colors.gain);
      gapFill.style.transform = "scaleX(" + (gap / GAP_BEFORE).toFixed(4) + ")";
      gapVal.textContent = gap.toFixed(3);
      nLose.textContent = loseLit + " / " + LOSE;
      nGain.textContent = gainLit + " / " + GAIN;
    }

    function layout() {
      size(loseCv, LOSE);
      size(gainCv, GAIN);
    }

    function finish() {
      running = false;
      runBtn.textContent = "Replay";
      runBtn.disabled = false;
      result.innerHTML = FINAL_TEXT;
    }

    function play() {
      if (running) return;
      running = true;
      runBtn.disabled = true;
      result.textContent = "";
      if (reduced) {
        setState(1);
        finish();
        return;
      }
      const start = performance.now();
      const dur = 2200;
      const tick = (now) => {
        const t = Math.min(1, (now - start) / dur);
        setState(easeOut(t));
        if (t < 1) raf = requestAnimationFrame(tick);
        else finish();
      };
      raf = requestAnimationFrame(tick);
    }

    layout();
    setState(0);
    result.textContent = "A fairness constraint is about to be applied.";
    let resizeTimer;
    window.addEventListener("resize", () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        layout();
        if (!running) setState(runBtn.textContent === "Replay" ? 1 : 0);
      }, 120);
    });
    runBtn.addEventListener("click", () => {
      cancelAnimationFrame(raf);
      running = false;
      setState(0);
      play();
    });
    // Play once when the panel scrolls into view.
    const host = runBtn.closest(".device") || runBtn;
    if ("IntersectionObserver" in window) {
      const io = new IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          io.disconnect();
          setTimeout(play, reduced ? 0 : 400);
        }
      }, { threshold: 0.5 });
      io.observe(host);
    } else {
      play();
    }
  })();

  /* ---------------------------------------------------------------
     2. Deepfake audit bars (numbers from the CV and repo)
     --------------------------------------------------------------- */
  (function deepfake() {
    const list = document.getElementById("df-bars");
    const btn = document.getElementById("df-run");
    const cap = document.getElementById("df-cap");
    if (!list || !btn) return;
    const rows = Array.from(list.querySelectorAll(".bar-row"));

    function fill(row, on) {
      const bar = row.querySelector(".bar-fill");
      const v = parseFloat(row.dataset.v);
      bar.style.background = row.dataset.c;
      bar.style.transform = "scaleX(" + (on ? v / 100 : 0) + ")";
    }
    // Start the visible rows from zero, then grow them once.
    rows.forEach((r) => {
      if (!r.hasAttribute("data-late")) fill(r, false);
    });
    const growVisible = () => rows.forEach((r) => !r.hidden && fill(r, true));
    requestAnimationFrame(() => requestAnimationFrame(growVisible));

    let rebuilt = false;
    btn.addEventListener("click", () => {
      rebuilt = !rebuilt;
      btn.setAttribute("aria-pressed", String(rebuilt));
      btn.textContent = rebuilt ? "Show the first model again" : "Rebuild without the shortcut";
      rows.forEach((r) => {
        if (!r.hasAttribute("data-late")) return;
        if (rebuilt) {
          r.hidden = false;
          fill(r, false);
          r.classList.add("enter");
          requestAnimationFrame(() => requestAnimationFrame(() => fill(r, true)));
        } else {
          r.hidden = true;
          r.classList.remove("enter");
        }
      });
      cap.textContent = rebuilt
        ? "The rebuilt model scores less, and the number means something. On generators it had never seen, it still finds 72 percent. The 80 percent is slightly optimistic, because the best training round was picked on the same test set."
        : "The two top bars are almost the same height. That is the finding.";
    });
  })();

  /* ---------------------------------------------------------------
     3. ThirstTrap: Theil-Sen against least squares (synthetic readings)
     --------------------------------------------------------------- */
  (function thirsttrap() {
    const svg = document.getElementById("tt-chart");
    if (!svg) return;
    const okBtn = document.getElementById("tt-ok");
    const badBtn = document.getElementById("tt-bad");
    const resetBtn = document.getElementById("tt-reset");
    const tsOut = document.getElementById("tt-ts");
    const lsOut = document.getElementById("tt-ls");
    const cap = document.getElementById("tt-cap");

    let W = 520;
    let H = 250;
    const PAD = { l: 44, r: 28, t: 12, b: 28 };
    const X_MAX = 10;
    const Y_MIN = 650;
    const Y_MAX = 1050;
    const DRY = 720;
    // A pot losing about 35 g a day. Readings a person would take on a kitchen scale.
    const BASE = [1000, 966, 931, 895, 861, 824, 790, 753, 718, 683];
    const SAUCER = 130;

    let points = [];
    const reset = () => {
      points = BASE.slice(0, 6).map((y, x) => ({ x, y, saucer: false }));
    };

    const sx = (x) => PAD.l + (x / X_MAX) * (W - PAD.l - PAD.r);
    const sy = (y) => PAD.t + (1 - (y - Y_MIN) / (Y_MAX - Y_MIN)) * (H - PAD.t - PAD.b);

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
      const b = median(pts.map((p) => p.y - m * p.x));
      return { m, b };
    }
    function leastSquares(pts) {
      const n = pts.length;
      const mx = pts.reduce((s, p) => s + p.x, 0) / n;
      const my = pts.reduce((s, p) => s + p.y, 0) / n;
      let num = 0;
      let den = 0;
      pts.forEach((p) => {
        num += (p.x - mx) * (p.y - my);
        den += (p.x - mx) ** 2;
      });
      const m = num / den;
      return { m, b: my - m * mx };
    }
    const daysToDry = ({ m, b }, fromDay) => {
      if (m >= -0.5) return "not soon";
      const d = (DRY - b) / m - fromDay;
      return d <= 0 ? "now" : d.toFixed(1) + " days";
    };

    function line(fit, cls) {
      const x0 = 0;
      const x1 = X_MAX;
      return (
        '<line class="' + cls + '" x1="' + sx(x0) + '" y1="' + sy(fit.m * x0 + fit.b) +
        '" x2="' + sx(x1) + '" y2="' + sy(fit.m * x1 + fit.b) + '"/>'
      );
    }

    function render() {
      // Draw in real pixels so the labels stay readable on a phone.
      const box = svg.parentElement.clientWidth || 520;
      W = box;
      H = Math.max(210, Math.min(250, Math.round(box * 0.48)));
      svg.setAttribute("viewBox", "0 0 " + W + " " + H);
      let out = "";
      for (let y = 700; y <= 1000; y += 100) {
        out += '<line class="axis" x1="' + PAD.l + '" y1="' + sy(y) + '" x2="' + (W - PAD.r) + '" y2="' + sy(y) + '"/>';
        out += '<text x="' + (PAD.l - 8) + '" y="' + (sy(y) + 4) + '" text-anchor="end">' + y + "</text>";
      }
      for (let x = 0; x <= X_MAX; x += 2) {
        out += '<text x="' + sx(x) + '" y="' + (H - 8) + '" text-anchor="middle">day ' + x + "</text>";
      }
      out += '<line class="dry" x1="' + PAD.l + '" y1="' + sy(DRY) + '" x2="' + (W - PAD.r) + '" y2="' + sy(DRY) + '"/>';
      out += '<text x="' + (W - PAD.r) + '" y="' + (sy(DRY) - 6) + '" text-anchor="end" style="fill:var(--data-yellow)">needs water</text>';

      const ts = theilSen(points);
      const ls = leastSquares(points);
      out += line(ls, "line-ls") + line(ts, "line-ts");
      points.forEach((p) => {
        out += '<circle class="pt' + (p.saucer ? " saucer" : "") + '" cx="' + sx(p.x) + '" cy="' + sy(p.y) + '" r="5"/>';
      });
      svg.innerHTML = out;

      const last = points[points.length - 1].x;
      tsOut.textContent = daysToDry(ts, last);
      lsOut.textContent = daysToDry(ls, last);
    }

    function add(saucer) {
      const day = points.length;
      if (day >= BASE.length) {
        cap.textContent = "That is all the days in this example. Reset to start again.";
        return;
      }
      points.push({ x: day, y: BASE[day] + (saucer ? SAUCER : 0), saucer });
      render();
      cap.textContent = saucer
        ? "One reading with a wet saucer under the pot. Least squares tilts toward it and puts the next watering later. Theil-Sen barely moves."
        : "A normal reading. Both fits agree when nothing is wrong.";
    }

    okBtn.addEventListener("click", () => add(false));
    badBtn.addEventListener("click", () => add(true));
    resetBtn.addEventListener("click", () => {
      reset();
      render();
      cap.textContent = "Synthetic readings for illustration, not data from my plants. The pot needs water at " + DRY + " g.";
    });

    reset();
    render();
    let rt;
    window.addEventListener("resize", () => {
      clearTimeout(rt);
      rt = setTimeout(render, 120);
    });
  })();

  /* ---------------------------------------------------------------
     4. The sprite: a pixel drawing, built from rectangles
     --------------------------------------------------------------- */
  (function sprite() {
    const svg = document.getElementById("sprite");
    if (!svg) return;
    // 24 by 67 cells, rebuilt from the owner's own drawing (_notes/sprite/base-2026-12-01.png) by
    // _notes/sprite/from_base.py, which also holds the hand-drawn face. Edit there and paste the output,
    // or edit any cell by hand here. The earlier 24 by 49 drawing came from make_sprite.py (kept for reference).
    const rows = [
      "...............KK.......",
      ".........KKKKKK.KK......",
      "......KKKKKccaKKKKK.....",
      "...FKKccaKbbbcaKKKKK....",
      "...KaccFaKKKaaaKKKKKKK..",
      "...KaFaKKKaKKaaKaccaKK..",
      "...KKKKaacFaKKKKFaaKKaK.",
      ".KccaaaaaaaKKcbabaKKaaK.",
      ".KKFaKKKaKKKFFaKKKKFaKK.",
      ".KKKKKaaKKsKKKKKKKaaKK..",
      "..KaaaKKSSSSSSKKKaaaK...",
      "..KaaKsSSSSSSSSSsKaaK...",
      "..KKKKsKKKSSSKKKsKKKK...",
      "...aaaKKKKKKKKKKKaaa....",
      "...aaaKEEEKKKEEEKaaa....",
      "...DsSKEKEKSKEKEKSsD....",
      "...DsSKKKKKSKKKKKSsD....",
      "...DsssSSDSSSDSSsssD....",
      "......sSSSDDDSSSs.......",
      ".......sSSSSSSSs........",
      "........sSSSSSs.........",
      ".........sssss..........",
      ".........sSSSs..........",
      "....ggGGGggGSSggGggK....",
      "..KgGGGGGGGgSgGGGGGggK..",
      ".KgGGGGGGGGKggGGGGGGGgK.",
      ".KGGggGGGGGgBGGGGGGgGGK.",
      ".KGGGgKGGGGKgGGGGGKgGGK.",
      ".KGGggKGGGGgBGGGGGKgGGK.",
      ".KGGggKGGGGggGGGGGKgGGK.",
      ".KGGgKKgGGGGGGGGGgKgGGK.",
      "KGGGgKKggGGGGGGGggKggGGK",
      "KgGggKKggGGGGGGgggKKgGgK",
      "KKKKKKKgGGGGgggggKKKKKKK",
      "KGGGGgKgGGGGggggGgKgGGGK",
      "KKKKKKKggGGGGGGGGgKKKKgK",
      ".KsssKKggggggGGGggKKssK.",
      ".KSSSKggGGGGGgggKKgKSSK.",
      ".KSSSKKKgGGGGGGGggKKSSK.",
      ".KSSsaFnFKKnnnnnKKnKSSK.",
      ".KSSSDnNNnnnKKKKnNKSSSK.",
      ".KSSSSKnnNNNnNNNNnKSSSK.",
      ".KSSsSnNNNNNnNnnNNKsSSK.",
      ".KsssKNNNNNnnnnNNNnKssK.",
      "..KKKKNNNNNnnnNNNNnnKK..",
      ".....aNNNNnnKnNNNNnK....",
      ".....KNNNnnnKnNNNNnK....",
      ".....KNNNnNnKnNNNNnK....",
      ".....KNNnNNnKnNNNNnK....",
      ".....aNNNNNn.nnNNNnK....",
      "....aNnNNNnn.KnNNNnK....",
      "....anNNNNnn.KnNNnnNn...",
      "....annNNnn..KnNnnNNK...",
      "....annNNnn..KnNnNNNn...",
      "....anNNnnK..KnNNNNNn...",
      "....anNnnnK..KnNNNNNn...",
      "....aNNnnnn..KnnNNNNn...",
      "...KNNNnNnn..KnnnNNNK...",
      "...KNNNNNnK..KnnNNNnn...",
      "...KncnnNnK..KnNNnnnF...",
      "...KcNNNnnK...nnnNNNF...",
      "...KNNNNNnK..KnnNNNNn...",
      "...KnNNNNnK...KnNNNNnK..",
      "..KwWWWWWwK...KwWWWWWwK.",
      ".KwWWWWWWWWK.KwWWWWWWWWK",
      ".KWWWWWWWWWK.KWWWWWWWWWK",
      ".KKKKKKKKKKK.KKKKKKKKKKK"
    ];
    const palette = { K: "#0c0f18", a: "#1c1e2a", b: "#2e3140", c: "#4b4f62", S: "#ea9246", s: "#c76a2f", D: "#5b2a14", g: "#1f3c28", G: "#2f5638", H: "#437550", B: "#86ab92", n: "#4c6d98", N: "#7094bf", L: "#a3bddb", W: "#ebebee", w: "#a8aab5", E: "#8fc3ec", F: "#262b3d", M: "#7a2e2a" };
    const mouth = [[10, 17, "K"], [11, 17, "K"], [12, 17, "K"], [10, 18, "K"], [11, 18, "M"], [12, 18, "K"], [11, 19, "K"]];   // drawn over the smile while the character talks
    const lids = [[7, 14, "S"], [8, 14, "S"], [9, 14, "S"], [13, 14, "S"], [14, 14, "S"], [15, 14, "S"], [7, 15, "K"], [8, 15, "K"], [9, 15, "K"], [13, 15, "K"], [14, 15, "K"], [15, 15, "K"]];    // skin over the lenses plus a dark lash line, for a blink
    let out = "";
    // Merge runs of one colour into a single rect, so the drawing stays small in the DOM.
    rows.forEach((row, y) => {
      let x = 0;
      while (x < row.length) {
        const ch = row[x];
        let n = 1;
        while (x + n < row.length && row[x + n] === ch) n++;
        if (palette[ch]) out += '<rect x="' + x + '" y="' + y + '" width="' + n + '" height="1" fill="' + palette[ch] + '"/>';
        x += n;
      }
    });
    const cells = (list) => list.map(([x, y, c]) => '<rect x="' + x + '" y="' + y + '" width="1" height="1" fill="' + palette[c] + '"/>').join("");
    out += '<g class="mouth-open">' + cells(mouth) + "</g>";
    out += '<g class="blink">' + cells(lids) + "</g>";
    svg.innerHTML = out;
  })();

  /* ---------------------------------------------------------------
     5. Three bots, one game: the NashForge comparison (results/comparison in the repo)
     --------------------------------------------------------------- */
  const compare = (function () {
    // Big blinds won per 100 hands, 40,000 hands per pairing. Source: NashForge-core README table.
    const DATA = {
      evo: { label: "Evolved bot", sub: "36M hands", random: 202.7, call: -0.2, solver: -211.8 },
      ppo5: { label: "Trained bot", sub: "0.5M hands", random: 191.2, call: 372.6, solver: -84.6 },
      ppo8: { label: "Trained bot", sub: "8M hands", random: 226.8, call: 329.1, solver: -74.9 },
      cfr: { label: "Solver bot", sub: "game-theory method", random: 258.7, call: 647.3, solver: 0 }
    };
    const NOTES = {
      random: "Against a player who acts at random, every bot wins. That tells you almost nothing.",
      call: "Against a player who always calls, the solver wins most. Evolution only breaks even.",
      solver: "Against the solver, both learned bots lose: PPO by about 75 at every training budget, evolution by about 212."
    };
    const MIN = -260;
    const MAX = 700;
    const zero = ((0 - MIN) / (MAX - MIN)) * 100;
    const fmt = (v) => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(1);

    const instances = [];
    function mount(root) {
      const rowsEl = root.querySelector(".cmp-rows");
      const note = root.querySelector(".cmp-note");
      const buttons = Array.from(root.querySelectorAll(".seg button"));
      const ids = rowsEl.dataset.rows.split(",");
      rowsEl.style.setProperty("--zero", zero + "%");
      const els = ids.map((id) => {
        const row = document.createElement("div");
        row.className = "cmp-row";
        row.innerHTML =
          '<span class="cmp-label">' + DATA[id].label + "<small>" + DATA[id].sub + "</small></span>" +
          '<span class="cmp-track"><i class="cmp-zero"></i><i class="cmp-bar"></i></span>' +
          '<b class="cmp-val"></b>';
        rowsEl.appendChild(row);
        return { id, bar: row.querySelector(".cmp-bar"), val: row.querySelector(".cmp-val") };
      });
      let timers = [];
      function show(opp) {
        buttons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.opp === opp)));
        if (!note.hasAttribute("data-static")) note.textContent = NOTES[opp];
        els.forEach((e) => {
          const v = DATA[e.id][opp];
          const w = (Math.abs(v) / (MAX - MIN)) * 100;
          e.bar.style.width = w + "%";
          e.bar.style.left = (v >= 0 ? zero : zero - w) + "%";
          e.bar.className = "cmp-bar " + (v >= 0 ? "pos" : "neg");
          e.val.textContent = e.id === "cfr" && opp === "solver" ? "itself" : fmt(v);
        });
      }
      function stop() { timers.forEach(clearTimeout); timers = []; }
      buttons.forEach((b) => b.addEventListener("click", () => { stop(); show(b.dataset.opp); }));
      function auto() {
        stop();
        show("random");
        if (reduced) { show("solver"); return; }
        timers.push(setTimeout(() => show("call"), 1700));
        timers.push(setTimeout(() => show("solver"), 3600));
      }
      show("random");
      return { auto, show };
    }
    document.querySelectorAll(".panel-compare, #cmp-entry").forEach((root) => instances.push(mount(root)));

    // The entry plays once when it scrolls into view.
    const entry = document.getElementById("cmp-entry");
    const entryInst = instances[instances.length - 1];
    if (entry && "IntersectionObserver" in window) {
      const io = new IntersectionObserver((list) => {
        if (list.some((e) => e.isIntersecting)) { io.disconnect(); entryInst.auto(); }
      }, { threshold: 0.6 });
      io.observe(entry);
    }
    return { autoHero() { if (instances[0]) instances[0].auto(); } };
  })();

  /* ---------------------------------------------------------------
     6. The story: scroll, or press A, and the drawing keeps talking
     --------------------------------------------------------------- */
  (function story() {
    const wrap = document.getElementById("stage-wrap");
    const scene = document.getElementById("scene");
    const text = document.getElementById("dialog-text");
    const aBtn = document.getElementById("gba-a");
    const bBtn = document.getElementById("gba-b");
    const hint = document.getElementById("hint");
    const dotsEl = document.getElementById("dots");
    if (!wrap || !scene || !text) return;

    const lines = Array.from(document.querySelectorAll("#transcript li")).map((li) => li.textContent.trim());
    const N = lines.length;
    wrap.style.setProperty("--steps", N);
    lines.forEach((_, i) => {
      const li = document.createElement("li");
      dotsEl.appendChild(li);
    });
    const dotItems = Array.from(dotsEl.children);

    // The scroll-driven story is off on pages that set STORY_MANUAL: the line advances with Next only, so the
    // first project is not four screens down. Reduced motion takes the same path.
    const scrolling = !reduced && !window.STORY_MANUAL;
    if (!scrolling) document.documentElement.classList.add("no-story");

    let cur = -1;
    let timer = 0;

    function speak(i) {
      clearInterval(timer);
      const s = lines[i];
      if (reduced) {
        text.textContent = s;
        scene.classList.remove("talking");
        return;
      }
      let n = 0;
      text.textContent = "";
      scene.classList.add("talking");
      timer = setInterval(() => {
        n += 1;
        text.textContent = s.slice(0, n);
        if (n >= s.length) {
          clearInterval(timer);
          scene.classList.remove("talking");
        }
      }, 17);
    }

    function setChapter(i) {
      cur = i;
      // Chapters 3 and 4 only exist in CSS to slide the sprite aside for the chart panels. Pages without those
      // panels keep the last non-panel chapter, so he stays centred (and on narrow screens is not hidden).
      scene.dataset.chapter = String(document.getElementById("panel-compare") ? i : Math.min(i, 2));
      dotItems.forEach((d, k) => d.classList.toggle("on", k === i));
      speak(i);
      if (i === 3 && document.getElementById("panel-compare")) compare.autoHero();
      if (window.STORY_MANUAL) { const w = aBtn.querySelector(".pad-word") || aBtn; w.textContent = i === N - 1 ? "See the work" : "Next"; }
      if (bBtn) bBtn.disabled = i === 0;
      hint.textContent = i === N - 1 ? "That is the end. Keep scrolling for the work." : scrolling ? "Scroll, or press A, to keep going." : "Press Next to keep going.";
    }

    const stage = document.getElementById("stage");
    // The stage sticks at its CSS `top`, so progress runs from that moment until the track ends.
    const stuckAt = () => parseFloat(getComputedStyle(stage).top) || 0;
    const trackLength = () => Math.max(1, wrap.getBoundingClientRect().height - stage.offsetHeight);
    function progress() {
      const r = wrap.getBoundingClientRect();
      return Math.min(1, Math.max(0, (stuckAt() - r.top) / trackLength()));
    }
    let ticking = false;
    function onScroll() {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        ticking = false;
        const i = Math.round(progress() * (N - 1));
        if (i !== cur) setChapter(i);
      });
    }

    aBtn.addEventListener("click", () => {
      if (cur >= N - 1) {
        const work = document.getElementById("work");
        if (work) work.scrollIntoView({ behavior: reduced ? "auto" : "smooth" });
        return;
      }
      if (scrolling) {
        const r = wrap.getBoundingClientRect();
        const target = window.scrollY + r.top - stuckAt() + ((cur + 1) / (N - 1)) * trackLength() + 4;
        window.scrollTo({ top: target, behavior: "smooth" });
      } else {
        setChapter(cur + 1);
      }
    });

    if (bBtn) bBtn.addEventListener("click", () => { if (cur > 0) { setChapter(cur - 1); if (bBtn.disabled) aBtn.focus(); } });

    if (scrolling) {
      window.addEventListener("scroll", onScroll, { passive: true });
      window.addEventListener("resize", onScroll);
    }
    setChapter(scrolling ? Math.round(progress() * (N - 1)) : 0);
  })();
})();
