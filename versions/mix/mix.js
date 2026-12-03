/* The mix: a pinned console, six cartridges that slide into a slot to load a project, and beside them
   the playable games. The cartridges are tabs, so the arrow keys, Home and End work, and each project
   is a tab panel. Next and Back step through the character's lines and across cartridges. The same
   lines are printed in each panel, so the dialogue is a second way to read them and never the only one.
   Each game is mounted the first time its cartridge is loaded, so it can measure itself. */
(() => {
  "use strict";
  const root = document.querySelector(".mix");
  if (!root) return;
  root.classList.add("js");
  document.documentElement.classList.add("js");
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const smooth = reduced ? "auto" : "smooth";
  const isPhone = () => window.matchMedia("(max-width: 900px)").matches;

  const tabs = Array.from(root.querySelectorAll(".cart"));
  const panels = Array.from(root.querySelectorAll(".mix-panel"));
  const aside = root.querySelector(".mix-console");
  const slot = aside.querySelector(".gba-slot");
  const consoleBox = aside.querySelector(".gba");
  const scene = document.getElementById("mix-scene");
  const dialog = scene.querySelector(".dialog");
  const text = document.getElementById("mix-text");
  const hint = document.getElementById("mix-hint");
  const live = document.getElementById("mix-live");
  const nextBtn = document.getElementById("mix-a");
  const backBtn = document.getElementById("mix-b");
  const nextWord = nextBtn.querySelector(".pad-word") || nextBtn;
  const N = tabs.length;

  // The drawing is built once by app.js in the hero console; this console borrows the finished drawing.
  const src = document.getElementById("sprite");
  const dst = document.getElementById("sprite3");
  if (src && dst) dst.innerHTML = src.innerHTML;

  // The four lines come from the text printed in each panel, so there is one source for both.
  const grab = (p, sel) => { const e = p.querySelector(sel); return e ? e.textContent.trim().replace(/\s+/g, " ") : ""; };
  // The character does not read the page aloud: it points at the demo in a few words. The full text is
  // printed in the panel, so nothing is lost if the lines are skipped.
  const data = panels.map((p) => ({
    name: p.dataset.name,
    pages: (p.dataset.lines || "").split("|").map((x) => x.trim()).filter(Boolean).length
      ? p.dataset.lines.split("|").map((x) => x.trim()).filter(Boolean)
      : [grab(p, ".mix-plain"), grab(p, ".mix-finding"), grab(p, ".mix-honest span"), grab(p, ".mix-try")].filter(Boolean),
  }));

  /* ---------- dialogue ---------- */
  let timer = 0;
  let typing = false;
  let full = "";
  function finishTyping() {
    clearInterval(timer);
    typing = false;
    text.textContent = full;
    scene.classList.remove("talking");
  }
  function say(s, silent) {
    clearInterval(timer);
    full = s;
    if (!silent) live.textContent = s;   // screen readers get each line; the dialogue box itself is decorative
    if (reduced) { text.textContent = s; return; }
    let n = 0;
    typing = true;
    text.textContent = "";
    scene.classList.add("talking");
    timer = setInterval(() => {
      n += 6;
      text.textContent = s.slice(0, n);
      if (n >= s.length) finishTyping();
    }, 16);
  }

  /* ---------- the character answers what you do ---------- */
  // Every game already keeps a polite live region for screen readers. The character reads the short, useful
  // lines of it aloud, so the box does not still say "Pick a level" after you have moved. Next, Back or another
  // cartridge brings the scripted lines back. Each filter returns the line to say, or null to stay quiet.
  const oneLine = (t, max) => {
    t = (t || "").replace(/\s+/g, " ").trim();
    if (!t) return null;
    if (t.length <= (max || 90)) return t;
    const s = t.split(/(?<=[.!?])\s/)[0];
    return s.length <= (max || 90) ? s : null;
  };
  const REACT = {
    chess(t) {
      if (/^(Game started|Took the move back|Engine:|Your move)/.test(t) || /checkmate|stalemate|draw|resign|wins|won|lost/i.test(t)) return oneLine(t);
      return null;
    },
    poker: (t) => oneLine(t),
    thirst: (t) => oneLine(t),
    fairness(t) {
      const m = t.match(/(\d+) of (\d+) women approved(\d+) of (\d+) men approved(.*)/);
      return m ? "Women " + m[1] + " of " + m[2] + " approved, men " + m[3] + " of " + m[4] + ". " + m[5].trim() : null;
    },
    fake(t) {
      const m = t.match(/Pair (\d+) of (\d+), you have (\d+)/);
      return m && (+m[3] > 0 || +m[1] > 1) ? "Pair " + m[1] + " of " + m[2] + ". You have " + m[3] + " right so far." : null;
    },
    ukulele(t) {
      if (/^Run started/.test(t)) return "Go. Tap the lanes in time.";
      const m = t.match(/Song complete\. (\d+) percent\. You hit (\d+) of (\d+) notes/);
      return m ? "Song over. You hit " + m[2] + " of " + m[3] + " notes, " + m[1] + " percent." : null;
    },
  };
  function watchGame(host, panelIndex) {
    const filter = REACT[host.dataset.game];
    if (!filter || !window.MutationObserver) return;
    let t = 0;
    new MutationObserver((records) => {
      if (panelIndex !== cur) return;
      let last = "";
      records.forEach((r) => {
        const n = r.target.nodeType === 1 ? r.target : r.target.parentElement;
        const lv = n && n.closest('[aria-live], [role="status"]');
        if (lv && host.contains(lv)) last = lv.textContent;
        // a live region that arrives with its text already in it (the fairness meter) is an added node, not a change inside one
        r.addedNodes.forEach((a) => {
          if (a.nodeType !== 1) return;
          const own = a.matches('[aria-live], [role="status"]') ? a : a.querySelector('[aria-live], [role="status"]');
          if (own && own.textContent.trim()) last = own.textContent;
        });
      });
      if (!last) return;
      clearTimeout(t);
      t = setTimeout(() => {
        const line = filter(last.replace(/\s+/g, " ").trim());
        if (line && line !== full) { say(line, true); dialog.dataset.count = ""; hint.textContent = data[cur].name + ", reacting to your play."; }
      }, 140);
    }).observe(host, { subtree: true, childList: true, characterData: true });
  }

  /* ---------- games ---------- */
  const mounted = new Set();
  function mountHost(host) {
    try {
      if (host.dataset.fig) {
        if (window.BenchFigures) window.BenchFigures.mount(host);
        else throw new Error("figures missing");
      } else {
        const mod = (window.PortfolioGames || {})[host.dataset.game];
        if (!mod || !mod.mount) throw new Error("module missing");
        host.textContent = "";   // the games expect an empty screen
        mod.mount(host);
        watchGame(host, panels.findIndex((p) => p.contains(host)));
      }
    } catch (err) {
      host.innerHTML = '<p class="mix-missing">This part did not load. Reload the page, or use the code link below.</p>';
      if (window.console) console.warn("mix:", host.dataset.game || host.dataset.fig, err);
    }
  }
  function mountGame(i) {
    if (mounted.has(i)) return;
    mounted.add(i);
    panels[i].querySelectorAll("[data-game], [data-fig]").forEach((host) => {
      // a drawing inside a closed disclosure cannot measure itself, so it mounts when it is opened
      const d = host.closest("details");
      if (d && !d.open) {
        d.addEventListener("toggle", function once() {
          if (d.open) { d.removeEventListener("toggle", once); mountHost(host); }
        });
        return;
      }
      mountHost(host);
    });
  }

  /* ---------- where each cartridge goes ---------- */
  // Each cartridge rests in the rack above the console and, when chosen, travels into the slot on the
  // console's top edge. The distance is measured from where things really are on screen at the moment
  // it is needed (not hard coded, not cached from an earlier layout), so it lands on the slot's centre
  // at every width. Each cartridge sits in a fixed box that never moves, and that box is what is measured.
  function measure(list) {
    const sr = slot.getBoundingClientRect();
    if (!sr.width) return;   // the console is hidden (the compact phone bar): nothing to measure against
    const slotX = sr.left + sr.width / 2;
    const top = consoleBox.getBoundingClientRect().top;
    list.forEach((t) => {
      const r = t.parentElement.getBoundingClientRect();
      // the lower part of the cartridge ends up inside the console, behind its top edge
      t.style.setProperty("--dx", (slotX - (r.left + r.width / 2)).toFixed(1) + "px");
      t.style.setProperty("--dy", (top + r.height * 0.55 - r.bottom).toFixed(1) + "px");
    });
  }
  const layoutCarts = () => measure(tabs);
  layoutCarts();
  let lt = 0;
  const relayout = () => { clearTimeout(lt); lt = setTimeout(layoutCarts, 80); };
  window.addEventListener("resize", relayout);
  window.addEventListener("load", layoutCarts);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(layoutCarts);
  if ("ResizeObserver" in window) new ResizeObserver(relayout).observe(aside);

  /* ---------- on a phone, the bar shrinks to the cartridges once you scroll ---------- */
  let compactTick = false;
  let navFreeze = false;   // true while a link is scrolling the page: changing the bar's height would cancel that scroll
  let fullH = 0;
  const stageEl = root.querySelector(".mix-stage");
  function updateCompact() {
    compactTick = false;
    if (navFreeze) return;
    if (!isPhone()) { if (aside.classList.contains("is-compact")) aside.classList.remove("is-compact"); return; }
    const compact = aside.classList.contains("is-compact");
    if (!compact) fullH = aside.offsetHeight;
    // The decision uses where the project text sits, because that does not move when the bar changes
    // height (the scroll position is corrected for it). Two thresholds stop it flickering at the edge.
    const top = stageEl.getBoundingClientRect().top;
    const want = compact ? top < fullH + 30 : top < fullH - 40;
    if (want !== compact) {
      const h0 = aside.offsetHeight;
      const y0 = window.scrollY;
      const barAbove = aside.getBoundingClientRect().top <= 1;   // pinned or already scrolled past
      aside.classList.toggle("is-compact", want);
      // the bar changes height above the content: move the scroll by the difference so the text stays put.
      // An absolute target, so the browser's own clamp at the page bottom is not applied twice, and only
      // when the bar is above the viewport's top edge (from the top of the page nothing moves).
      if (barAbove) window.scrollTo({ top: y0 + aside.offsetHeight - h0, behavior: "instant" });
      requestAnimationFrame(layoutCarts);
    }
  }
  window.addEventListener("scroll", () => { if (!compactTick) { compactTick = true; requestAnimationFrame(updateCompact); } }, { passive: true });
  window.addEventListener("resize", updateCompact);

  /* ---------- cartridges ---------- */
  let cur = -1;
  let page = 0;
  function bringIntoView(i) {
    // switching must not strand you in another section: show the top of the new panel under the console
    const off = isPhone() ? aside.offsetHeight + 12 : 24;
    const r = panels[i].getBoundingClientRect();
    if (r.top < off - 4 || r.top > window.innerHeight * 0.55) {
      window.scrollTo({ top: window.scrollY + r.top - off, behavior: smooth });
    }
  }
  function select(i, opts) {
    opts = opts || {};
    if (i < 0 || i >= N) return;
    const from = cur;
    cur = i;
    page = 0;
    measure([tabs[i]]);
    tabs.forEach((t, k) => {
      t.setAttribute("aria-selected", String(k === i));
      t.tabIndex = k === i ? 0 : -1;
    });
    panels.forEach((p, k) => {
      const on = k === i;
      p.hidden = !on;
      p.classList.remove("enter");
      if (on && from !== -1 && from !== i && !reduced) {
        p.style.setProperty("--from", (i > from ? 16 : -16) + "px");
        void p.offsetWidth;
        p.classList.add("enter");
      }
    });
    if (from !== -1) bringIntoView(i);
    // A game's first mount can be heavy (a strategy table, a worker), and it blocks the page while it runs,
    // so let the cartridge start sliding first, then mount once it has landed.
    if (mounted.has(i) || reduced) mountGame(i);
    else setTimeout(() => { if (cur === i) mountGame(i); }, 420);
    // the screen blanks briefly, as if the cartridge had just gone in, then the character speaks
    if (!reduced) {
      scene.classList.add("booting");
      setTimeout(() => { scene.classList.remove("booting"); show(i, 0); }, 150);
    } else {
      show(i, 0);
    }
    if (opts.focus) tabs[i].focus();
    if (history.replaceState && opts.hash !== false) history.replaceState(null, "", "#" + panels[i].id.replace(/^panel-/, ""));
  }
  function show(i, p) {
    page = p;
    say(data[i].pages[p]);
    const last = p >= data[i].pages.length - 1;
    nextWord.textContent = last ? (i < N - 1 ? "Next project" : "See the rest") : "Next";
    const atStart = i === 0 && p === 0;
    if (atStart && document.activeElement === backBtn) nextBtn.focus();   // a disabled button would drop focus to the page
    backBtn.disabled = atStart;
    dialog.dataset.count = "Next " + (p + 1) + "/" + data[i].pages.length;
    hint.textContent = data[i].name + ", line " + (p + 1) + " of " + data[i].pages.length + ".";
  }

  // the name under a cartridge is part of the same target
  tabs.forEach((t, i) => {
    t.closest(".cart-cell").addEventListener("click", (e) => { if (e.target.closest(".cart-name") && i !== cur) select(i, { focus: true }); });
  });
  tabs.forEach((t, i) => {
    t.addEventListener("click", () => { if (i !== cur) select(i); });
    t.addEventListener("keydown", (e) => {
      const k = e.key;
      let to = -1;
      if (k === "ArrowRight" || k === "ArrowDown") to = (i + 1) % N;
      else if (k === "ArrowLeft" || k === "ArrowUp") to = (i - 1 + N) % N;
      else if (k === "Home") to = 0;
      else if (k === "End") to = N - 1;
      if (to >= 0) { e.preventDefault(); select(to, { focus: true }); }
    });
  });

  function next() {
    if (typing) { finishTyping(); return; }
    if (page < data[cur].pages.length - 1) { show(cur, page + 1); return; }
    if (cur < N - 1) select(cur + 1);
    else { const c = document.getElementById("work-end") || document.getElementById("codex");
      if (c) {
        c.scrollIntoView({ behavior: smooth, block: "start" });
        const h = c.querySelector("h2");
        if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); }   // keyboard users continue from the Codex
      } }
  }
  function back() {
    if (typing) { finishTyping(); return; }
    if (page > 0) { show(cur, page - 1); return; }
    if (cur > 0) select(cur - 1);
  }
  nextBtn.addEventListener("click", next);
  backBtn.addEventListener("click", back);
  // a tap on the dialogue box also moves on, as a convenience; the Next button is the real control
  dialog.addEventListener("click", next);

  // #plants and #chess work as well as the internal ids (#thirsttrap, #chessbot): people type the cartridge label, not the id
  const ALIAS = { chess: "chessbot", poker: "nashforge", plants: "thirsttrap", plant: "thirsttrap", fake: "deepfake", "fake-images": "deepfake", fakeimages: "deepfake", uke: "ukulele" };
  const hashIndex = () => {
    const h = location.hash.replace(/^#/, "").toLowerCase();
    const id = ALIAS[h] || h;
    return panels.findIndex((p) => p.id.replace(/^panel-/, "") === id);
  };
  const fromHash = hashIndex();
  select(fromHash >= 0 ? fromHash : 0, { hash: fromHash >= 0 });
  // a link such as #fairness, on load or from inside the page, opens that cartridge and brings it into view
  const openFromHash = () => {
    const k = hashIndex();
    if (k >= 0 && k !== cur) select(k, { hash: false });
    if (k >= 0) { const w = document.getElementById("work"); if (w) w.scrollIntoView({ behavior: smooth, block: "start" }); }
  };
  window.addEventListener("hashchange", openFromHash);
  if (fromHash >= 0) window.addEventListener("load", () => setTimeout(openFromHash, 0), { once: true });

  /* ---------- dark mode toggle: the choice is saved, and until it is made the system setting decides ---------- */
  const themeBtn = document.getElementById("theme-toggle");
  if (themeBtn) {
    const root = document.documentElement;
    const paintTheme = () => { const dark = root.dataset.theme === "dark"; themeBtn.setAttribute("aria-pressed", String(dark)); };
    themeBtn.addEventListener("click", () => {
      const next = root.dataset.theme === "dark" ? "light" : "dark";
      root.dataset.theme = next;
      try { localStorage.setItem("theme", next); } catch (e) { /* private mode: the choice just is not remembered */ }
      paintTheme();
    });
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const follow = (e) => { let saved = null; try { saved = localStorage.getItem("theme"); } catch (x) { /* ignore */ } if (!saved) { root.dataset.theme = e.matches ? "dark" : "light"; paintTheme(); } };
    if (mq.addEventListener) mq.addEventListener("change", follow);
    paintTheme();
  }

  /* ---------- nav, footer and button links to a section scroll there instead of jumping ---------- */
  document.addEventListener("click", (e) => {
    const a = e.target.closest && e.target.closest('a[href^="#"]');
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const id = decodeURIComponent(a.getAttribute("href").slice(1));
    const target = id ? document.getElementById(id) : null;
    if (!target) return;                       // cartridge links such as #fairness are handled by the hash handler above
    e.preventDefault();
    navFreeze = true;
    let idle;
    const settle = () => { clearTimeout(idle); idle = setTimeout(() => { window.removeEventListener("scroll", settle); navFreeze = false; updateCompact(); }, 150); };
    window.addEventListener("scroll", settle, { passive: true });
    settle();
    target.scrollIntoView({ behavior: smooth, block: "start" });
    if (history.pushState && location.hash !== "#" + id) history.pushState(null, "", "#" + id);
    // keyboard users land at the section, not back on the link they pressed
    if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
    target.focus({ preventScroll: true });
  });

  /* ---------- the mascot: pick what it reacts to; a still picture until you press Play ---------- */
  const axl = document.querySelector(".mix-axl");
  if (axl) {
    const img = axl.querySelector("img");
    const dev = axl.querySelector(".mix-axl-dev");
    const cap = axl.querySelector(".mix-axl-cap");
    const chips = Array.from(axl.querySelectorAll("[data-state]"));
    const base = axl.dataset.base;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let state = chips[0].dataset.state;
    let playing = false;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "k-btn mix-axl-btn";
    const paint = () => {
      img.src = base + state + (playing ? ".gif" : "-still.png");
      btn.textContent = playing ? "Pause the animation" : "Play the animation";
      btn.setAttribute("aria-pressed", String(playing));
    };
    chips.forEach((c) => c.addEventListener("click", () => {
      state = c.dataset.state;
      playing = !reducedMotion;
      chips.forEach((o) => o.setAttribute("aria-pressed", String(o === c)));
      cap.textContent = c.dataset.cap;
      paint();
    }));
    btn.addEventListener("click", () => { playing = !playing; paint(); });
    dev.appendChild(btn);
    paint();
  }

  /* ---------- the Codex screen for everything else ---------- */
  // The plain list stays in the page as the fallback, and is hidden only once the Codex has loaded.
  const cx = (window.PortfolioComponents || {}).codex;
  const cxHost = document.querySelector(".codex-host");
  const cxFallback = document.querySelector(".codex-fallback");
  if (cx && cx.mount && cxHost) {
    const settle = () => { if (cxFallback) cxFallback.hidden = cxHost.dataset.codex === "ready"; };
    try {
      cx.mount(cxHost);
      new MutationObserver(settle).observe(cxHost, { attributes: true, attributeFilter: ["data-codex"] });
      settle();
    } catch (err) {
      if (window.console) console.warn("mix: codex", err);
    }
  }
})();
