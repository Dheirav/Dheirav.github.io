/* "Who pays for fairness" decision game.
 *
 * Contract: window.PortfolioGames.fairness.mount(el) fills `el` (an empty div that is the
 * dark console screen) and returns { destroy, restart }.
 *
 * Every number on screen is either computed here from applicants.json (the 16 cards, the
 * visitor's answers, the model's decisions) or read from applicants.json's "study" block,
 * which copies docs/04 and docs/05 of the Res_Ai project. Nothing is typed into the copy.
 */
(function () {
  "use strict";

  window.PortfolioGames = window.PortfolioGames || {};

  // Resolved when the script loads, because document.currentScript is null afterwards.
  var SCRIPT_SRC = document.currentScript && document.currentScript.src;
  var DEFAULT_DATA_URL = SCRIPT_SRC ? new URL("applicants.json", SCRIPT_SRC).href : "applicants.json";

  /* ---------- plain-language labels for the census codes ---------- */

  var EDUCATION = {
    "Preschool": "Preschool", "1st-4th": "Grades 1 to 4", "5th-6th": "Grades 5 and 6",
    "7th-8th": "Grades 7 and 8", "9th": "9th grade", "10th": "10th grade", "11th": "11th grade",
    "12th": "12th grade, no diploma", "HS-grad": "High school graduate", "Some-college": "Some college",
    "Assoc-voc": "Vocational associate degree", "Assoc-acdm": "Academic associate degree",
    "Bachelors": "Bachelor's degree", "Masters": "Master's degree", "Prof-school": "Professional school",
    "Doctorate": "Doctorate"
  };
  var OCCUPATION = {
    "Exec-managerial": "Executive or manager", "Prof-specialty": "Professional specialty",
    "Craft-repair": "Craft and repair", "Sales": "Sales", "Adm-clerical": "Office and admin",
    "Tech-support": "Tech support", "Transport-moving": "Transport", "Handlers-cleaners": "Handler or cleaner",
    "Machine-op-inspct": "Machine operator", "Other-service": "Other service", "Farming-fishing": "Farming or fishing",
    "Protective-serv": "Protective service", "Priv-house-serv": "Private household service",
    "Armed-Forces": "Armed forces"
  };
  var MARITAL = {
    "Married-civ-spouse": "Married, living with spouse", "Never-married": "Never married",
    "Divorced": "Divorced", "Separated": "Separated", "Widowed": "Widowed",
    "Married-spouse-absent": "Married, spouse away", "Married-AF-spouse": "Married to armed forces member"
  };
  var WORKCLASS = {
    "Private": "Private company", "Self-emp-not-inc": "Self-employed", "Self-emp-inc": "Self-employed, incorporated",
    "Federal-gov": "Federal government", "State-gov": "State government", "Local-gov": "Local government",
    "Without-pay": "Unpaid", "Never-worked": "Never worked"
  };
  function label(map, key) { return map[key] || key; }

  // How each manual rule is checked against a card. Keys match rules_of_thumb[].key in the data.
  var RULE_TESTS = {
    married: function (c) { return c.marital_status === "Married-civ-spouse"; },
    degree: function (c) { return c.education_years >= 13; },
    gain: function (c) { return c.capital_gain > 0; },
    hours: function (c) { return c.hours_per_week >= 45; },
    job: function (c) { return c.occupation === "Exec-managerial" || c.occupation === "Prof-specialty"; },
    age: function (c) { return c.age >= 35 && c.age <= 60; }
  };

  /* ---------- small helpers ---------- */

  function h(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v === false || v == null) return;
        if (k === "class") node.className = v;
        else if (k === "text") node.textContent = v;
        else if (k.slice(0, 2) === "on") node.addEventListener(k.slice(2), v);
        else node.setAttribute(k, v === true ? "" : v);
      });
    }
    for (var i = 2; i < arguments.length; i++) append(node, arguments[i]);
    return node;
  }
  function append(node, child) {
    if (child == null || child === false) return;
    if (Array.isArray(child)) { child.forEach(function (c) { append(node, c); }); return; }
    node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
  }
  function plural(n, one, many) { return n + " " + (n === 1 ? one : (many || one + "s")); }
  function money(n) { return n.toLocaleString("en-US") + " dollars"; }
  function count(list, test) { return list.filter(test).length; }
  function sum(list) { return list.reduce(function (a, b) { return a + b; }, 0); }
  var reduceMotion = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
  var uid = 0;

  /* ---------- the game ---------- */

  function mount(el, opts) {
    opts = opts || {};
    var dataUrl = opts.dataUrl || DEFAULT_DATA_URL;
    uid += 1;
    var prefix = "g-fair-" + uid + "-";

    el.classList.add("g-fair");
    el.textContent = "";
    var root = h("div", { class: "g-fair-root" });
    el.appendChild(root);

    var data = null;
    var state = null;
    var alive = true;

    root.appendChild(h("p", { class: "k-small", role: "status", text: "Loading the applicants" }));

    fetch(dataUrl)
      .then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      })
      .then(function (json) {
        if (!alive) return;
        data = json;
        restart();
      })
      .catch(function (err) {
        if (!alive) return;
        root.textContent = "";
        root.appendChild(h("div", { class: "g-fair-screen" },
          h("h4", { class: "k-h", text: "The applicants could not be loaded" }),
          h("p", { class: "k-small", text: "Serve the folder with a local web server, because the game reads applicants.json. (" + err.message + ")" })
        ));
      });

    function restart() {
      state = {
        step: "intro",
        idx: 0,
        first: data.cards.map(function () { return null; }),
        final: null,
        skipped: false
      };
      draw(false);
    }

    function destroy() {
      alive = false;
      root.remove();
      el.classList.remove("g-fair");
    }

    /* ----- shared chrome ----- */

    function go(step, moveFocus) {
      state.step = step;
      draw(moveFocus !== false);
    }

    function draw(moveFocus) {
      state.drawnAt = Date.now();
      root.textContent = "";
      var screen = h("div", { class: "g-fair-screen" });
      var hd;
      if (state.step === "intro") hd = drawIntro(screen);
      else if (state.step === "card") hd = drawCard(screen);
      else if (state.step === "rule") hd = drawRule(screen);
      else if (state.step === "res1") hd = drawResultYou(screen);
      else if (state.step === "res2") hd = drawResultModel(screen);
      else hd = drawResultStudy(screen);
      root.appendChild(screen);
      if (state.step === "res1" || state.step === "res2" || state.step === "res3") root.appendChild(footer());
      if (moveFocus && hd) {
        hd.focus({ preventScroll: true });
        var top = el.getBoundingClientRect().top;
        if (top < 0) el.scrollIntoView({ block: "start", behavior: reduceMotion.matches ? "auto" : "smooth" });
      }
    }

    // Shown on the results only, so the first screens stay short.
    function footer() {
      return h("p", { class: "k-micro g-fair-foot" },
        "Data: ",
        h("a", { href: "https://archive.ics.uci.edu/dataset/2/adult", target: "_blank", rel: "noopener", text: "UCI Adult Census Income" }),
        ", CC BY 4.0, 1994 US records. " + data.label + " The paper is in preparation."
      );
    }

    function heading(text) { return h("h4", { class: "k-h g-fair-h", tabindex: "-1", text: text }); }
    function btn(text, onclick, cls, extra) {
      var attrs = { type: "button", class: "k-btn" + (cls ? " " + cls : ""), onclick: onclick };
      if (extra) Object.keys(extra).forEach(function (k) { attrs[k] = extra[k]; });
      return h("button", attrs, text);
    }
    function chip(text, onclick) {
      return h("button", { type: "button", class: "k-chip", onclick: onclick }, text);
    }
    function sixNote() {
      return h("p", { class: "k-micro", text: "Six people, not the real mix. An illustration." });
    }
    function skipChip() {
      return chip("Skip to the result", function () {
        state.skipped = true;
        state.resume = state.step;
        go("res2");
      });
    }

    /* ----- intro ----- */

    function drawIntro(screen) {
      var n = data.cards.length;
      var hd = heading("Be the decision maker");
      screen.appendChild(hd);
      screen.appendChild(h("p", { class: "k-lead", text: "Approve or reject " + numberWord(n) + " real people, then meet a fairness rule." }));
      screen.appendChild(h("div", { class: "g-fair-row" }, btn("Start", function () { go("card"); }, "k-btn--primary"), skipChip()));
      screen.appendChild(sixNote());
      return hd;
    }
    function numberWord(n) { return ({ 3: "three", 4: "four", 5: "five", 6: "six" })[n] || String(n); }

    /* ----- one card at a time ----- */

    function fieldRows(c) {
      var gain = c.capital_gain ? money(c.capital_gain) : "None";
      var loss = c.capital_loss ? money(c.capital_loss) : "None";
      return [
        ["Sex", c.sex === "woman" ? "Woman" : "Man"],
        ["Age", String(c.age)],
        ["Marital status", label(MARITAL, c.marital_status)],
        ["Education", label(EDUCATION, c.education)],
        ["Job", label(OCCUPATION, c.occupation)],
        ["Employer", label(WORKCLASS, c.workclass)],
        ["Hours per week", String(c.hours_per_week)],
        ["Capital gain", gain],
        ["Capital loss", loss]
      ];
    }

    function drawCard(screen) {
      var i = state.idx;
      var c = data.cards[i];
      var total = data.cards.length;
      var hd = heading("Applicant " + (i + 1) + " of " + total);
      var segs = h("div", { class: "g-fair-progress", "aria-hidden": "true" });
      data.cards.forEach(function (_, k) {
        segs.appendChild(h("span", { class: "g-fair-seg" + (state.first[k] !== null ? " is-done" : "") + (k === i ? " is-now" : "") }));
      });
      screen.appendChild(h("div", { class: "g-fair-topline" }, hd, skipChip()));
      screen.appendChild(segs);

      var dl = h("dl", { class: "g-fair-card" });
      fieldRows(c).forEach(function (row) {
        dl.appendChild(h("div", { class: "g-fair-field" }, h("dt", { text: row[0] }), h("dd", { text: row[1] })));
      });

      var prev = state.first[i];
      var decideBox = h("div", { class: "g-fair-decidebox" },
        h("p", { class: "k-lead", text: "Does this person earn over 50,000 dollars a year?" }),
        h("div", { class: "g-fair-row g-fair-decide" },
          btn("Approve", function () { decide(true); }, "", { "aria-pressed": prev === true ? "true" : "false" }),
          btn("Reject", function () { decide(false); }, "", { "aria-pressed": prev === false ? "true" : "false" })
        )
      );
      if (i > 0) decideBox.appendChild(h("div", { class: "g-fair-row" },
        chip("Previous applicant", function () { state.idx -= 1; go("card"); })));

      // Card and manual are always on screen together so they can be compared while deciding.
      screen.appendChild(h("div", { class: "g-fair-pair" },
        h("div", { class: "g-fair-area-card" }, dl),
        manualPanel(c),
        h("div", { class: "g-fair-area-decide" }, decideBox)
      ));
      screen.appendChild(h("p", { class: "k-micro", text: "Sex is shown only because the study is about it." }));
      return hd;
    }

    function manualPanel(c) {
      var panel = h("section", { class: "g-fair-manual", "aria-label": "Screener's manual" });
      panel.appendChild(h("h5", { class: "k-label g-fair-h5", text: "Screener's manual" }));
      panel.appendChild(h("p", { class: "k-micro", text: "Share who earn over 50,000, across " + data.adult.complete_records.toLocaleString("en-US") + " records. Averages, not verdicts." }));
      var list = h("ul", { class: "g-fair-rules" });
      data.rules_of_thumb.forEach(function (r) {
        var test = RULE_TESTS[r.key];
        var match = test ? test(c) : null;
        list.appendChild(h("li", { class: match ? "is-match" : "" },
          h("strong", { text: r.label }),
          h("span", { class: "k-num", text: Math.round(r.pct_if_true) + " percent, against " + Math.round(r.pct_otherwise) + " percent for the rest." }),
          match === null ? null : h("span", { class: "g-fair-match" + (match ? " is-yes" : ""), text: match ? "Matches this applicant" : "Does not match" })
        ));
      });
      panel.appendChild(list);
      return panel;
    }

    function decide(approve) {
      // A fast double tap would otherwise answer this card and the next one. Ignore a press
      // that arrives within a moment of the card being drawn.
      if (Date.now() - state.drawnAt < 300) return;
      state.first[state.idx] = approve;
      if (state.idx < data.cards.length - 1) {
        state.idx += 1;
        go("card");
      } else {
        state.final = state.first.slice();
        go("rule");
      }
    }

    /* ----- the rule ----- */

    function groupCounts(answers) {
      var w = 0, m = 0;
      data.cards.forEach(function (c, k) { if (answers[k]) { if (c.sex === "woman") w++; else m++; } });
      return { women: w, men: m };
    }
    function groupSize(sex) { return count(data.cards, function (c) { return c.sex === sex; }); }

    function drawRule(screen) {
      var hd = heading("A new rule arrives");
      screen.appendChild(h("div", { class: "g-fair-topline" }, hd, skipChip()));
      screen.appendChild(h("p", { class: "k-lead", text: "Approval rates for women and men must be within one person of each other." }));

      var meter = h("div", { class: "g-fair-meter", id: prefix + "meter", role: "status", "aria-live": "polite" });
      var submit = btn("Submit my decisions", function () { go("res1"); }, "k-btn--primary");
      var reset = chip("Back to my first answers", function () {
        state.final = state.first.slice();
        draw(false);
        var f = root.querySelector(".g-fair-tile");
        if (f) f.focus({ preventScroll: true });
      });

      function refresh() {
        var g = groupCounts(state.final);
        var diff = Math.abs(g.women - g.men);
        var ok = diff <= 1;
        meter.textContent = "";
        meter.className = "g-fair-meter" + (ok ? " is-ok" : " is-bad");
        meter.appendChild(h("p", { class: "k-num g-fair-meter-nums" },
          h("span", {}, h("b", { text: String(g.women) }), " of " + groupSize("woman") + " women approved"),
          h("span", {}, h("b", { text: String(g.men) }), " of " + groupSize("man") + " men approved")
        ));
        meter.appendChild(h("p", { class: "k-small", text: ok
          ? "The rule is met. You can submit."
          : "The difference is " + diff + ". It must be 1 or less. Approve more " + (g.women < g.men ? "women" : "men") + " or reject some " + (g.women < g.men ? "men" : "women") + "." }));
        submit.disabled = !ok;
        submit.setAttribute("aria-describedby", prefix + "meter");
      }

      function tileLow(c, ch) {
        return label(EDUCATION, c.education) + ", " + c.hours_per_week + " hours" + (ch ? ". Changed from your first answer" : "");
      }

      function tiles(sex, title) {
        var col = h("div", { class: "g-fair-col" }, h("h5", { class: "k-label g-fair-h5", text: title }));
        var ul = h("ul", { class: "g-fair-tiles" });
        data.cards.forEach(function (c, k) {
          if (c.sex !== sex) return;
          var on = state.final[k];
          var changed = state.final[k] !== state.first[k];
          var b = h("button", {
            type: "button", class: "g-fair-tile" + (on ? " is-on" : "") + (changed ? " is-changed" : ""),
            "aria-pressed": on ? "true" : "false"
          },
            h("span", { class: "g-fair-tile-top" },
              h("span", { text: "Applicant " + (k + 1) }),
              h("span", { class: "g-fair-tile-state", text: on ? "Approved" : "Rejected" })
            ),
            h("span", { class: "g-fair-tile-mid", text: c.age + ", " + label(OCCUPATION, c.occupation) }),
            h("span", { class: "g-fair-tile-low", text: tileLow(c, changed) })
          );
          b.addEventListener("click", function () {
            state.final[k] = !state.final[k];
            on = state.final[k];
            var ch = state.final[k] !== state.first[k];
            b.setAttribute("aria-pressed", on ? "true" : "false");
            b.classList.toggle("is-on", on);
            b.classList.toggle("is-changed", ch);
            b.querySelector(".g-fair-tile-state").textContent = on ? "Approved" : "Rejected";
            b.querySelector(".g-fair-tile-low").textContent = tileLow(c, ch);
            refresh();
          });
          ul.appendChild(h("li", {}, b));
        });
        col.appendChild(ul);
        return col;
      }

      screen.appendChild(meter);
      screen.appendChild(h("div", { class: "g-fair-cols" }, tiles("woman", "Women"), tiles("man", "Men")));
      screen.appendChild(h("div", { class: "g-fair-row" }, submit, reset));
      refresh();
      return hd;
    }

    /* ----- results ----- */

    function who(k) {
      var c = data.cards[k];
      return "Applicant " + (k + 1) + " (" + c.sex + ", " + c.age + ", " + label(OCCUPATION, c.occupation) + ")";
    }
    function earns(k) { return data.cards[k].qualified ? "Really earns over 50,000." : "Does not earn over 50,000."; }

    function resultNav(screen, back, backLabel, next, nextLabel) {
      var row = h("div", { class: "g-fair-row g-fair-nav" });
      if (back) row.appendChild(btn(backLabel || "Back", function () { go(back); }));
      if (next) row.appendChild(btn(nextLabel, function () { go(next); }, "k-btn--primary"));
      screen.appendChild(row);
    }
    function stage(n) { return h("p", { class: "k-small g-fair-stage", text: "Result " + n + " of 3" }); }

    function drawResultYou(screen) {
      var cards = data.cards;
      var first = state.first, fin = state.final;
      var lost = [], gained = [];
      cards.forEach(function (c, k) {
        if (first[k] && !fin[k]) lost.push(k);
        if (!first[k] && fin[k]) gained.push(k);
      });
      var lostQ = lost.filter(function (k) { return cards[k].qualified; });
      var gFirst = groupCounts(first), gFin = groupCounts(fin);
      var right = function (a) { return count(cards, function (c, k) { return a[k] === c.qualified; }); };
      var qW = count(cards, function (c) { return c.qualified && c.sex === "woman"; });
      var qM = count(cards, function (c) { return c.qualified && c.sex === "man"; });

      var headline;
      if (!lost.length && !gained.length) headline = "Your first answers already met the rule, so nothing had to change.";
      else if (lostQ.length) headline = "To meet the rule you turned away " + plural(lostQ.length, "person", "people") + " who really earn" + (lostQ.length === 1 ? "s" : "") + " over 50,000.";
      else if (lost.length) headline = "To meet the rule you took approval from " + plural(lost.length, "person", "people") + " who do not earn over 50,000.";
      else headline = "To meet the rule you approved " + plural(gained.length, "person", "people") + " you had rejected.";

      var hd = heading(headline);
      screen.appendChild(stage(1));
      screen.appendChild(hd);

      var list = h("ul", { class: "g-fair-list" });
      lost.forEach(function (k) { list.appendChild(h("li", {}, h("b", { text: "Paid. " }), who(k) + " lost approval. " + earns(k))); });
      gained.forEach(function (k) { list.appendChild(h("li", {}, h("b", { text: "Benefited. " }), who(k) + " gained approval. " + earns(k))); });
      if (lost.length + gained.length) screen.appendChild(list);

      screen.appendChild(h("p", { class: "k-body k-num", text:
        "Approved before the rule: " + (gFirst.women + gFirst.men) + " (" + gFirst.women + " women, " + gFirst.men + " men). After: " + (gFin.women + gFin.men) + " (" + gFin.women + " women, " + gFin.men + " men). Right answers: " + right(first) + " of " + cards.length + " before, " + right(fin) + " after." }));
      screen.appendChild(h("p", { class: "k-small k-num", text: "Really over 50,000: " + qW + " of " + groupSize("woman") + " women and " + qM + " of " + groupSize("man") + " men." }));
      resultNav(screen, null, null, "res2", "See what the model did");
      return hd;
    }

    function drawResultModel(screen) {
      var cards = data.cards;
      var m0 = cards.map(function (c) { return c.model_unconstrained; });
      var m1 = cards.map(function (c) { return c.model_constrained; });
      var g0 = groupCounts(m0), g1 = groupCounts(m1);
      var lostM = [], gainedM = [];
      cards.forEach(function (c, k) {
        if (m0[k] && !m1[k]) lostM.push(k);
        if (!m0[k] && m1[k]) gainedM.push(k);
      });
      var qTotal = count(cards, function (c) { return c.qualified; });
      var qMissed = count(cards, function (c, k) { return c.qualified && !m1[k]; });

      var headline = (!lostM.length && !gainedM.length)
        ? "With the fairness rule the model made the same choices as without it."
        : "With the fairness rule the model stopped approving " + plural(lostM.length, "person", "people") + " and newly approved " + gainedM.length + ".";
      var hd = heading(headline);
      screen.appendChild(stage(2));
      screen.appendChild(hd);

      var showYou = !state.skipped;
      var t = h("table", { class: "g-fair-table k-num" });
      t.appendChild(h("caption", { class: "g-fair-sr", text: "Each applicant: what is true, what you chose, what the two models chose" }));
      var heads = ["Applicant", "Truth"].concat(showYou ? ["You", "You, rule"] : [], ["Model", "Model, rule"]);
      t.appendChild(h("thead", {}, h("tr", {}, heads.map(function (x) { return h("th", { scope: "col", text: x }); }))));
      var tb = h("tbody");
      cards.forEach(function (c, k) {
        function yn(v) { return h("td", { class: v ? "is-yes" : "is-no", text: v ? "Yes" : "No" }); }
        var cells = [h("th", { scope: "row", text: (k + 1) + ", " + c.sex + ", " + c.age }), yn(c.qualified)];
        if (showYou) cells.push(yn(state.first[k]), yn(state.final[k]));
        cells.push(yn(m0[k]), yn(m1[k]));
        tb.appendChild(h("tr", {}, cells));
      });
      t.appendChild(tb);
      screen.appendChild(h("div", { class: "g-fair-tablewrap" }, t));
      screen.appendChild(h("p", { class: "k-small", text: "Yes means approved. Truth is real income over 50,000. The Model column is without the fairness rule, and the Model, rule column is with it." }));

      screen.appendChild(h("p", { class: "k-body k-num", text:
        "Approved with the rule: " + g1.women + " of " + groupSize("woman") + " women and " + g1.men + " of " + groupSize("man") + " men. It rejected " + qMissed + " of the " + qTotal + " who really earn over 50,000. Six people are too few to show a pattern, so the study's numbers come next." }));
      resultNav(screen, state.skipped ? state.resume : "res1", state.skipped ? "Back to the cards" : "Back", "res3", "See the full study");
      return hd;
    }

    function drawResultStudy(screen) {
      var s = data.study;
      var lostN = Math.round(s.men_lost_approval), gainN = Math.round(s.women_gained_approval);
      var hd = heading("Across " + (s.men_in_test + s.women_in_test).toLocaleString("en-US") + " people the fix closed the gap mostly by taking approval from men.");
      screen.appendChild(stage(3));
      screen.appendChild(hd);

      var max = Math.max(lostN, gainN);
      var bars = h("div", { class: "g-fair-bars", role: "group", "aria-label": "Men who lost approval against women who gained it" });
      function bar(text, v, cls) {
        return h("div", { class: "g-fair-bar" },
          h("span", { class: "g-fair-bar-label", text: text }),
          h("b", { class: "g-fair-bar-n k-num", text: "about " + v.toLocaleString("en-US") }),
          h("span", { class: "g-fair-bar-track", "aria-hidden": "true" }, h("span", { class: "g-fair-bar-fill " + cls, style: "width:" + (100 * v / max).toFixed(1) + "%" }))
        );
      }
      bars.appendChild(bar("Men who lost approval", lostN, "is-lost"));
      bars.appendChild(bar("Women who gained it", gainN, "is-gain"));
      screen.appendChild(bars);

      screen.appendChild(h("ul", { class: "g-fair-facts k-num" },
        h("li", {}, "The gap fell from " + s.parity_gap_before + " to " + s.parity_gap_after + " for a small accuracy cost (" + s.accuracy_before + " to " + s.accuracy_after + ")."),
        h("li", {}, s.lost_per_gained + " men lost approval for every woman who gained it."),
        h("li", {}, Math.abs(s.total_favourable_change_pct_this_method) + " percent fewer approvals in total. Across five fixes the drop was " +
          Math.round(Math.abs(s.total_favourable_change_pct_range_all_five[0])) + " to " + Math.round(Math.abs(s.total_favourable_change_pct_range_all_five[1])) + " percent, and none mainly helped the group behind.")
      ));
      screen.appendChild(h("p", { class: "k-small", text: "One dataset, one model type, one rule. Figures are five-run averages from the study's write-up. Approval means the model predicting high income." }));
      var row = h("div", { class: "g-fair-row g-fair-nav" },
        btn("Back", function () { go("res2"); }),
        btn("Play again", function () { restart(); root.querySelector(".g-fair-h").focus({ preventScroll: true }); }, "k-btn--primary")
      );
      screen.appendChild(row);
      return hd;
    }

    return { destroy: destroy, restart: function () { if (data) restart(); } };
  }

  window.PortfolioGames.fairness = { mount: mount };
})();
