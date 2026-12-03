/* "Which one is the AI picture?" for the Codex console screen.
   Contract: window.PortfolioGames.fake.mount(el). No libraries, no network beyond two
   same-folder files (pairs.json and the 16 images).

   Why the answers are in pairs.json: this is a static site, so anyone who opens the
   network tab can read them. The page keeps them out of the DOM, the alt text and the
   class names until the reveal, which stops casual spoilers, not a determined reader. */
(function () {
  "use strict";

  window.PortfolioGames = window.PortfolioGames || {};

  // Resolve pairs.json and img/ next to this script, wherever the page that mounts it lives.
  var BASE = (function () {
    var s = document.currentScript;
    if (s && s.src) return s.src.replace(/[^\/]*$/, "");
    return "";
  })();

  var LETTER = { a: "A", b: "B" };
  var dataPromise = null;

  function loadData() {
    if (!dataPromise) {
      dataPromise = fetch(BASE + "pairs.json", { cache: "no-cache" }).then(function (r) {
        if (!r.ok) throw new Error("pairs.json: HTTP " + r.status);
        return r.json();
      });
    }
    return dataPromise;
  }

  function h(tag, attrs, kids) {
    var n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === "text") n.textContent = attrs[k];
      else if (k === "class") n.className = attrs[k];
      else n.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) { if (c) n.appendChild(typeof c === "string" ? document.createTextNode(c) : c); });
    return n;
  }

  function pct(x) { return x >= 0.995 ? "over 99 percent" : Math.round(x * 100) + " percent"; }
  function shuffle(a) {
    a = a.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  // What the detector said about one image, in plain words.
  function describeVerdict(d, line) {
    var names = { real: "a real photo", ai_generated: "an AI-made picture", ai_edited: "a real photo changed by AI" };
    var p = { real: d.p_real, ai_generated: d.p_ai_generated, ai_edited: d.p_ai_edited };
    var best = Object.keys(p).sort(function (x, y) { return p[y] - p[x]; })[0];
    var s = "it said " + names[best] + " (confidence " + pct(p[best]);
    if (p[best] < line) s += ", under its " + pct(line) + " line, so it would normally say \"cannot tell\"";
    s += ")";
    return s;
  }

  // Which side the detector picks: the one it rates more likely to be made by AI.
  function detectorPick(pair) {
    return pair.detector.a.p_ai_generated >= pair.detector.b.p_ai_generated ? "a" : "b";
  }

  function mount(el) {
    el.classList.add("g-fake");
    el.textContent = "";
    var state = null;

    function setPage(nodes, focusNode) {
      el.textContent = "";
      nodes.forEach(function (n) { el.appendChild(n); });
      if (focusNode) { focusNode.setAttribute("tabindex", "-1"); focusNode.focus({ preventScroll: false }); }
    }

    function top(left, right) {
      return h("div", { class: "g-fake-top" }, [
        h("span", { class: "k-label", text: left }),
        h("span", { class: "k-small k-num", "aria-live": "polite", text: right || "" })
      ]);
    }

    function showError(err) {
      setPage([
        top("Spot the AI picture"),
        h("div", { class: "g-fake-msg", role: "alert" }, [
          h("p", { text: "The pictures did not load." }),
          h("p", { class: "k-small", text: "This page has to be opened through a web server, not as a file on disk. (" + err.message + ")" })
        ])
      ]);
    }

    function intro(data) {
      var start = h("button", { class: "k-btn k-btn--primary", type: "button", text: "Start" });
      start.addEventListener("click", function () { begin(data); });
      setPage([
        top("Spot the AI picture", "8 pairs"),
        h("h4", { class: "k-h", text: "One is a photo, one was made by an AI." }),
        h("p", { text: "Tap the AI one in each of 8 pairs, then see how a detector I built did on the same pairs." }),
        start
      ], null);
    }

    function begin(data) {
      state = { data: data, order: shuffle(data.pairs), i: 0, mine: 0, det: 0, log: [] };
      round();
    }

    function round() {
      var pair = state.order[state.i];
      var n = state.i + 1, total = state.order.length;
      var cards = {};
      var chosen = null;

      var pairBox = h("div", { class: "g-fake-pair", role: "group", "aria-label": "Pair " + n + " of " + total });
      ["a", "b"].forEach(function (side) {
        var img = h("img", { src: BASE + pair.images[side], alt: LETTER[side] + ": " + pair.alt[side], width: "512", height: "512", decoding: "async" });
        var btn = h("button", { class: "g-fake-choice", type: "button", "aria-label": "Choose picture " + LETTER[side] + " as the AI one. " + pair.alt[side] }, [img]);
        var tag = h("div", { class: "g-fake-tag" }, [h("span", { class: "g-fake-letter", "aria-hidden": "true", text: LETTER[side] })]);
        var card = h("div", { class: "g-fake-card" }, [btn, tag]);
        cards[side] = { card: card, btn: btn, tag: tag };
        btn.addEventListener("click", function () { choose(side); });
        pairBox.appendChild(card);
      });

      var slot = h("div", {});
      var progress = h("span", { class: "k-small k-num", "aria-live": "polite", text: "Pair " + n + " of " + total + ", you have " + state.mine });
      var topBar = h("div", { class: "g-fake-top" }, [h("span", { class: "k-label", text: "Spot the AI picture" }), progress]);
      var title = h("h4", { class: "k-h", text: "Which one was made by an AI?" });
      setPage([topBar, title, pairBox, slot], null);

      // Warm the next pair so the click feels instant.
      if (state.order[state.i + 1]) {
        var nx = state.order[state.i + 1];
        ["a", "b"].forEach(function (s) { var im = new Image(); im.src = BASE + nx.images[s]; });
      }

      function choose(side) {
        if (chosen) return;
        chosen = side;
        var right = side === pair.fake;
        var dPick = detectorPick(pair);
        var dRight = dPick === pair.fake;
        if (right) state.mine++;
        if (dRight) state.det++;
        state.log.push({ id: pair.id, you: side, right: right, det: dPick, detRight: dRight });

        ["a", "b"].forEach(function (s) {
          var c = cards[s];
          c.btn.disabled = true;
          var isAI = s === pair.fake;
          c.card.setAttribute("data-state", isAI ? "ai" : "photo");
          c.tag.appendChild(h("span", { class: "g-fake-reveal", text: isAI ? "Made by AI" : "Real photo" }));
          if (s === side) c.tag.appendChild(h("span", { class: "g-fake-picked", text: "Your pick" }));
        });
        progress.textContent = "Pair " + n + " of " + total + ", you have " + state.mine;

        var det = pair.detector;
        var line = state.data.abstain_below;
        var last = state.i === total - 1;
        var next = h("button", { class: "k-btn k-btn--primary", type: "button", text: last ? "See my score" : "Next pair" });
        var result = h("div", { class: "g-fake-result", "data-right": right ? "yes" : "no", role: "group", "aria-label": "Answer" }, [
          h("p", { class: "k-lead", text: (right ? "Right. " : "Not this time. ") + "Picture " + LETTER[pair.fake] + " was made by an AI." }),
          h("p", { text: pair.note }),
          h("p", { class: "k-small", text: "The detector chose picture " + LETTER[dPick] + (dRight ? ", which is correct" : ", which is wrong") + ". On A " + describeVerdict(det.a, line) + ". On B " + describeVerdict(det.b, line) + "." }),
          next
        ]);
        slot.appendChild(result);
        result.setAttribute("tabindex", "-1");
        result.focus({ preventScroll: true });
        result.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
        next.addEventListener("click", function () {
          state.i++;
          if (state.i < total) round(); else summary();
        });
      }
    }

    function summary() {
      var data = state.data, total = state.order.length;
      var f = data.figures;
      var again = h("button", { class: "k-btn k-btn--primary", type: "button", text: "Play again" });
      again.addEventListener("click", function () { begin(data); });

      var rows = state.log.map(function (r, k) {
        return h("tr", {}, [
          h("td", { class: "k-num", text: String(k + 1) }),
          h("td", { text: r.right ? "right" : "wrong" }),
          h("td", { text: r.detRight ? "right" : "wrong" })
        ]);
      });
      var table = h("table", { class: "g-fake-table" }, [
        h("thead", {}, [h("tr", {}, [h("th", { scope: "col", text: "Pair" }), h("th", { scope: "col", text: "You" }), h("th", { scope: "col", text: "Detector" })])]),
        h("tbody", {}, rows)
      ]);

      var easy = ".";
      var title = h("h4", { class: "k-h", text: "You found " + state.mine + " of " + total + ". The detector found " + state.det + " of " + total + easy });
      setPage([
        top("Spot the AI picture", "Finished"),
        title,
        h("ul", { class: "g-fake-scores" }, [
          h("li", { class: "g-fake-you" }, [h("span", { class: "k-small", text: "You" }), h("span", { class: "g-fake-big k-num", text: state.mine + " of " + total })]),
          h("li", {}, [h("span", { class: "k-small", text: "Detector" }), h("span", { class: "g-fake-big k-num", text: state.det + " of " + total })])
        ]),
        h("p", { text: "Eight pairs is a tiny sample: one pair moves a score by 12.5 points. People get this wrong, and so does the detector." }),
        h("p", { class: "k-small", text: "Its published figures (" + f.source_date + "): right on " + (f.in_distribution_accuracy * 100).toFixed(1) + " percent of its own test pictures, slightly optimistic, and " + (f.heldout_mean_recall * 100).toFixed(1) + " percent on average for AI tools it had never seen." }),
        h("p", { class: "k-small", text: "These pairs lean in its favour: every AI picture was made with " + data.generator + ", the tool it was trained on. The real photos were shrunk from large originals and the AI pictures were made small, and that matters: when I made the AI pictures large and shrank them, and cut the real photos at their native size, it picked the AI one in 5 of 8 pairs instead of 8. That was a small check on 8 pictures. It counts as right on a pair when it rates the AI picture more likely AI-made. Its confidence numbers run higher than its real hit rate." }),
        h("details", { class: "g-fake-details" }, [h("summary", { class: "k-body", text: "Pair by pair" }), table]),
        again
      ], title);
    }

    // Start: load data, then show the intro.
    el.appendChild(h("p", { class: "k-small", text: "Loading the pictures." }));
    loadData().then(intro, showError);
  }

  window.PortfolioGames.fake = { mount: mount };
})();
