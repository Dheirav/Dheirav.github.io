/*
 * Heads-up no-limit Hold'em against the NashForge baseline strategy.
 *
 * This file is a JavaScript port of the public parts of NashForge-core:
 *   engine/hand_eval_fast.py          -> score7 (ordering only, see tests)
 *   abstraction/equity.py             -> equityVsRandom (same rollout, same random streams)
 *   abstraction/buckets.py            -> bucketFor, nearestCentroid, preflop table
 *   abstraction/betting.py            -> legalActionList
 *   abstraction/translation.py        -> pseudoHarmonicWeight, translationDistribution
 *   slumbot/bridge.py (_as_abstract)  -> perceivedDistribution
 *   games/nolimit.py                  -> the betting state machine
 *   cfr/play.py + evaluation/benchmark.py (cfr_agent) -> the strategy lookup
 * The strategy itself is strategy.json, made by convert_strategy.py from
 * results/cfr/nolimit_strategy.pkl. tests/parity.test.js checks every one of
 * these against the Python, so read that before trusting this file.
 *
 * Why bit-exact random streams: the baseline does not compute a hand's bucket
 * from a fixed table after the flop. It estimates equity with 40 random
 * rollouts, seeded from the cards (np.random.default_rng(hash(cards) % 2**32)),
 * and the strategy was trained on those noisy buckets. Porting the same noise
 * (CPython tuple hash, numpy SeedSequence + PCG64, numba's Mersenne Twister)
 * means the same cards land in the same bucket as in Python, not merely in a
 * similar one.
 */
(function (root) {
  'use strict';

  /* ------------------------------------------------------------------ */
  /* Constants                                                           */
  /* ------------------------------------------------------------------ */

  var RANKS = '23456789TJQKA';
  var SUITS = 'hdcs'; // index = suit * 13 + rank, as engine/cards.py
  var FOLD = 0, CHECK_CALL = 1, RAISE_HALF = 2, RAISE_POT = 3, RAISE_TWO = 4, ALL_IN = 5;
  var RAISE_FRACTION = { 2: 0.5, 3: 1.0, 4: 2.0 };
  var RAISE_SIZES = [2, 3, 4, 5];
  var STREET_BOARD_SIZE = [0, 3, 4, 5];
  var STREET_NAMES = ['preflop', 'flop', 'turn', 'river'];
  var CHANCE = -1;

  /* ------------------------------------------------------------------ */
  /* Randomness: crypto, with a test hook                                */
  /* ------------------------------------------------------------------ */

  var testRandom = null; // function returning a float in [0,1), tests only
  var cryptoObj = (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.getRandomValues)
    ? globalThis.crypto : null;
  if (!cryptoObj && typeof require === 'function') {
    try { cryptoObj = require('crypto').webcrypto; } catch (e) { /* none */ }
  }
  var buf = new Uint32Array(64), bufAt = 64;

  function randU32() {
    if (!cryptoObj) throw new Error('no crypto.getRandomValues available');
    if (bufAt >= buf.length) { cryptoObj.getRandomValues(buf); bufAt = 0; }
    return buf[bufAt++];
  }
  function randFloat() {
    if (testRandom) return testRandom();
    // 53 random bits, the same construction as MT19937's genrand_res53
    return ((randU32() >>> 5) * 67108864 + (randU32() >>> 6)) / 9007199254740992;
  }
  function randInt(n) { // uniform in [0, n), no modulo bias
    if (testRandom) return Math.floor(testRandom() * n);
    var limit = Math.floor(4294967296 / n) * n, x;
    do { x = randU32(); } while (x >= limit);
    return x % n;
  }
  function shuffledDeck() { // Fisher-Yates
    var d = [], i, j, t;
    for (i = 0; i < 52; i++) d.push(i);
    for (i = 51; i > 0; i--) { j = randInt(i + 1); t = d[i]; d[i] = d[j]; d[j] = t; }
    return d;
  }

  /* ------------------------------------------------------------------ */
  /* Seven-card evaluator                                                */
  /* ------------------------------------------------------------------ */

  // Score = category << 20 | five 4-bit slots. Higher wins, equal scores tie.
  function pack(cat, ranks) {
    var s = cat << 20, i;
    for (i = 0; i < ranks.length && i < 5; i++) s |= ranks[i] << (4 * (4 - i));
    return s;
  }
  function straightHigh(mask) {
    for (var h = 12; h >= 4; h--) {
      var bits = 0x1f << (h - 4);
      if ((mask & bits) === bits) return h;
    }
    if ((mask & 0x100f) === 0x100f) return 3; // A-2-3-4-5, ranks below a six-high straight
    return -1;
  }
  function topRanks(mask, n, exclude) {
    var out = [];
    for (var r = 12; r >= 0 && out.length < n; r--) {
      if ((mask >> r) & 1 && exclude.indexOf(r) < 0) out.push(r);
    }
    return out;
  }
  function score7(cards) {
    var rc = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], sc = [0, 0, 0, 0], sm = [0, 0, 0, 0], all = 0, i, r, s;
    for (i = 0; i < cards.length; i++) {
      r = cards[i] % 13; s = (cards[i] / 13) | 0;
      rc[r]++; sc[s]++; sm[s] |= 1 << r; all |= 1 << r;
    }
    var fs = -1;
    for (s = 0; s < 4; s++) if (sc[s] >= 5) fs = s;
    if (fs >= 0) {
      var sf = straightHigh(sm[fs]);
      if (sf >= 0) return pack(8, [sf]);
    }
    var quad = -1, trips = [], pairs = [];
    for (r = 12; r >= 0; r--) {
      if (rc[r] === 4) quad = r;
      else if (rc[r] === 3) trips.push(r);
      else if (rc[r] === 2) pairs.push(r);
    }
    if (quad >= 0) return pack(7, [quad].concat(topRanks(all, 1, [quad])));
    if (trips.length && (trips.length > 1 || pairs.length)) {
      var under = trips.length > 1 ? trips[1] : -1;
      if (pairs.length && pairs[0] > under) under = pairs[0];
      return pack(6, [trips[0], under]);
    }
    if (fs >= 0) return pack(5, topRanks(sm[fs], 5, []));
    var sh = straightHigh(all);
    if (sh >= 0) return pack(4, [sh]);
    if (trips.length) return pack(3, [trips[0]].concat(topRanks(all, 2, [trips[0]])));
    if (pairs.length >= 2) return pack(2, [pairs[0], pairs[1]].concat(topRanks(all, 1, [pairs[0], pairs[1]])));
    if (pairs.length === 1) return pack(1, [pairs[0]].concat(topRanks(all, 3, [pairs[0]])));
    return pack(0, topRanks(all, 5, []));
  }

  var RANK_WORD = ['two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'jack', 'queen', 'king', 'ace'];
  var RANK_PLURAL = ['twos', 'threes', 'fours', 'fives', 'sixes', 'sevens', 'eights', 'nines', 'tens', 'jacks', 'queens', 'kings', 'aces'];
  function describeScore(score) {
    var cat = score >> 20, k = [], i;
    for (i = 0; i < 5; i++) k.push((score >> (4 * (4 - i))) & 15);
    switch (cat) {
      case 8: return k[0] === 12 ? 'royal flush' : 'straight flush, ' + RANK_WORD[k[0]] + ' high';
      case 7: return 'four ' + RANK_PLURAL[k[0]];
      case 6: return 'full house, ' + RANK_PLURAL[k[0]] + ' and ' + RANK_PLURAL[k[1]];
      case 5: return 'flush, ' + RANK_WORD[k[0]] + ' high';
      case 4: return 'straight, ' + RANK_WORD[k[0]] + ' high';
      case 3: return 'three ' + RANK_PLURAL[k[0]];
      case 2: return 'two pair, ' + RANK_PLURAL[k[0]] + ' and ' + RANK_PLURAL[k[1]];
      case 1: return 'a pair of ' + RANK_PLURAL[k[0]];
      default: return RANK_WORD[k[0]] + ' high';
    }
  }

  /* ------------------------------------------------------------------ */
  /* Bit-exact ports of the random streams the Python buckets use         */
  /* ------------------------------------------------------------------ */

  var M64 = (1n << 64n) - 1n, M128 = (1n << 128n) - 1n;

  // CPython 3.8+ tuple hash (xxHash based) over ints. hash(int) == int here.
  var XXP1 = 11400714785074694791n, XXP2 = 14029467366897019727n, XXP5 = 2870177450012600261n;
  function tupleHash(lanes) {
    var acc = XXP5, i;
    for (i = 0; i < lanes.length; i++) {
      acc = (acc + lanes[i] * XXP2) & M64;
      acc = ((acc << 31n) | (acc >> 33n)) & M64;
      acc = (acc * XXP1) & M64;
    }
    acc = (acc + (BigInt(lanes.length) ^ (XXP5 ^ 3527539n))) & M64;
    return acc === M64 ? 1546275796n : acc;
  }
  // hash((tuple(hole), tuple(board))) % 2**32, as bucket_for / cfr_agent seed their generator
  function pySeed32(hole, board) {
    var a = tupleHash(hole.map(BigInt)), b = tupleHash(board.map(BigInt));
    return Number(tupleHash([a, b]) & 0xffffffffn);
  }

  // numpy SeedSequence(int) -> PCG64, then Generator.integers(0, 2**31 - 1)
  function seedSequenceState(entropy) {
    var INIT_A = 0x43b0d7e5, MULT_A = 0x931e8875, INIT_B = 0x8b51f9dd, MULT_B = 0x58f38ded;
    var MIX_L = 0xca01f9dd, MIX_R = 0x4973f715;
    var hc = INIT_A, pool = [0, 0, 0, 0], i, j;
    function hashmix(v) {
      v = (v ^ hc) >>> 0;
      hc = Math.imul(hc, MULT_A) >>> 0;
      v = Math.imul(v, hc) >>> 0;
      return (v ^ (v >>> 16)) >>> 0;
    }
    function mix(x, y) {
      var r = (Math.imul(MIX_L, x) - Math.imul(MIX_R, y)) >>> 0;
      return (r ^ (r >>> 16)) >>> 0;
    }
    for (i = 0; i < 4; i++) pool[i] = hashmix(i < 1 ? entropy >>> 0 : 0);
    for (i = 0; i < 4; i++) for (j = 0; j < 4; j++) if (i !== j) pool[j] = mix(pool[j], hashmix(pool[i]));
    // generate_state(4, uint64) -> 8 uint32 words
    var words = [], hb = INIT_B;
    for (i = 0; i < 8; i++) {
      var v = (pool[i % 4] ^ hb) >>> 0;
      hb = Math.imul(hb, MULT_B) >>> 0;
      v = Math.imul(v, hb) >>> 0;
      words.push((v ^ (v >>> 16)) >>> 0);
    }
    var u64 = [];
    for (i = 0; i < 4; i++) u64.push((BigInt(words[2 * i + 1]) << 32n) | BigInt(words[2 * i]));
    return u64;
  }
  var PCG_MULT = (2549297995355413924n << 64n) | 4865540595714422341n;
  function makePCG64(seed) {
    var s = seedSequenceState(seed);
    var initstate = (s[0] << 64n) | s[1], initseq = (s[2] << 64n) | s[3];
    var inc = ((initseq << 1n) | 1n) & M128, state = 0n;
    state = (state * PCG_MULT + inc) & M128;
    state = (state + initstate) & M128;
    state = (state * PCG_MULT + inc) & M128;
    var haveHalf = false, half = 0;
    function next64() {
      state = (state * PCG_MULT + inc) & M128;
      var rot = state >> 122n, x = ((state >> 64n) ^ state) & M64;
      return ((x >> rot) | (x << ((64n - rot) & 63n))) & M64;
    }
    return {
      next32: function () {
        if (haveHalf) { haveHalf = false; return half; }
        var n = next64();
        haveHalf = true; half = Number(n >> 32n);
        return Number(n & 0xffffffffn);
      }
    };
  }
  // Generator.integers(0, 2**31 - 1) on a fresh generator: Lemire bounded draw
  function pcgInteger31(seed) {
    var g = makePCG64(seed), rng = 2147483647 - 1; // inclusive range, high - low - 1
    var excl = rng + 1; // 2**31 - 1
    var m = BigInt(g.next32()) * BigInt(excl), left = Number(m & 0xffffffffn);
    if (left < excl) {
      var threshold = (4294967295 - rng) % excl;
      while (left < threshold) { m = BigInt(g.next32()) * BigInt(excl); left = Number(m & 0xffffffffn); }
    }
    return Number(m >> 32n);
  }

  // numba's np.random: MT19937 seeded with init_genrand, random() = genrand_res53
  function makeMT(seed) {
    var mt = new Uint32Array(624), i, idx = 624;
    mt[0] = seed >>> 0;
    for (i = 1; i < 624; i++) {
      var p = mt[i - 1] ^ (mt[i - 1] >>> 30);
      mt[i] = (Math.imul(1812433253, p) + i) >>> 0;
    }
    function shuffle() {
      var k, y;
      for (k = 0; k < 624; k++) {
        y = (mt[k] & 0x80000000) | (mt[(k + 1) % 624] & 0x7fffffff);
        mt[k] = mt[(k + 397) % 624] ^ (y >>> 1) ^ ((y & 1) ? 0x9908b0df : 0);
      }
      idx = 0;
    }
    function u32() {
      if (idx >= 624) shuffle();
      var y = mt[idx++];
      y ^= y >>> 11; y ^= (y << 7) & 0x9d2c5680; y ^= (y << 15) & 0xefc60000; y ^= y >>> 18;
      return y >>> 0;
    }
    return { random: function () { return ((u32() >>> 5) * 67108864 + (u32() >>> 6)) / 9007199254740992; } };
  }

  /* ------------------------------------------------------------------ */
  /* Equity and buckets (abstraction/equity.py, abstraction/buckets.py)   */
  /* ------------------------------------------------------------------ */

  // Equity of `hole` against one random hand, ties half, `samples` rollouts seeded by `seed`.
  function equityVsRandom(hole, board, samples, seed) {
    var seen = {}, pool = [], i, k;
    hole.concat(board).forEach(function (c) { seen[c] = true; });
    for (i = 0; i < 52; i++) if (!seen[i]) pool.push(i);
    var n = pool.length, runout = 5 - board.length, draw = 2 + runout;
    var mt = makeMT(seed), wins = 0, ties = 0, mine = [], theirs = [], j, t;
    for (i = 0; i < samples; i++) {
      for (k = 0; k < draw; k++) {
        j = k + Math.floor(mt.random() * (n - k));
        if (j >= n) j = n - 1;
        t = pool[k]; pool[k] = pool[j]; pool[j] = t;
      }
      mine = [hole[0], hole[1]].concat(board);
      theirs = [pool[0], pool[1]].concat(board);
      for (k = 0; k < runout; k++) { mine.push(pool[2 + k]); theirs.push(pool[2 + k]); }
      var a = score7(mine), b = score7(theirs);
      if (a > b) wins++; else if (a === b) ties++;
    }
    return (wins + 0.5 * ties) / samples;
  }

  function nearestCentroid(c, value) { // bisect_left, then the closer neighbour
    var lo = 0, hi = c.length;
    while (lo < hi) { var mid = (lo + hi) >> 1; if (c[mid] < value) lo = mid + 1; else hi = mid; }
    if (lo === 0) return 0;
    if (lo === c.length) return c.length - 1;
    return (c[lo] - value) < (value - c[lo - 1]) ? lo : lo - 1;
  }

  function preflopKey(hole) {
    var a = hole[0] % 13, b = hole[1] % 13, hi = Math.max(a, b), lo = Math.min(a, b);
    var suited = ((hole[0] / 13) | 0) === ((hole[1] / 13) | 0);
    return RANKS[hi] + RANKS[lo] + (suited ? 's' : 'o');
  }

  function Strategy(data) {
    this.meta = data.meta;
    this.preflop = data.preflop;
    this.centroids = data.centroids;
    this.table = data.strategy;
    this.cache = {};
  }
  // The bucket for these cards, 0 (weakest) to 5. Pure function of the cards, like bucket_for.
  Strategy.prototype.bucketFor = function (hole, board) {
    if (!board.length) return this.preflop[preflopKey(hole)];
    var memo = hole.join(',') + '/' + board.join(',');
    var hit = this.cache[memo];
    if (hit !== undefined) return hit;
    var street = STREET_NAMES[board.length === 3 ? 1 : board.length === 4 ? 2 : 3];
    var seed32 = pySeed32(hole, board);
    var seed = pcgInteger31(seed32);
    var value = equityVsRandom(hole, board, this.meta.equity_samples, seed);
    var b = nearestCentroid(this.centroids[street], value);
    this.cache[memo] = b;
    return b;
  };
  Strategy.prototype.clearCache = function () { this.cache = {}; };

  /* ------------------------------------------------------------------ */
  /* Action abstraction and translation                                   */
  /* ------------------------------------------------------------------ */

  // abstraction/betting.py legal_actions with raise_cap 1: one raise per street
  function legalActionList(raisesSoFar, facingBet, lastAction) {
    if (lastAction === ALL_IN) return [FOLD, CHECK_CALL];
    var out = [];
    if (facingBet) out.push(FOLD);
    out.push(CHECK_CALL);
    if (raisesSoFar < 1) out = out.concat(RAISE_SIZES);
    return out;
  }

  // abstraction/translation.py
  function pseudoHarmonicWeight(smaller, larger, actual) {
    if (larger <= smaller) return 1.0;
    actual = Math.min(Math.max(actual, smaller), larger);
    var w = ((larger - actual) * (1.0 + smaller)) / ((larger - smaller) * (1.0 + actual));
    return Math.min(Math.max(w, 0.0), 1.0);
  }
  function bracket(sizes, actual) {
    var last = sizes.length - 1;
    if (actual <= sizes[0]) return [0, 0];
    if (actual >= sizes[last]) return [last, last];
    var upper = 0;
    while (sizes[upper] < actual) upper++;
    return [upper - 1, upper];
  }
  function translationDistribution(sizes, actual) {
    var w = sizes.map(function () { return 0; }), b = bracket(sizes, actual);
    if (b[0] === b[1]) { w[b[0]] = 1.0; return w; }
    var p = pseudoHarmonicWeight(sizes[b[0]], sizes[b[1]], actual);
    w[b[0]] = p; w[b[1]] = 1.0 - p;
    return w;
  }
  // slumbot/bridge.py _as_abstract at raise depth 0: which abstract raise a real bet is read as.
  // `fraction` is the raise as a multiple of the pot after the call, as the engine defines it.
  function perceivedDistribution(fraction) {
    var fr = [0.5, 1.0, 2.0], out = {};
    if (fraction >= fr[fr.length - 1] * 1.5) { out[ALL_IN] = 1; return out; }
    var d = translationDistribution(fr, Math.max(fraction, fr[0]));
    out[RAISE_HALF] = d[0]; out[RAISE_POT] = d[1]; out[RAISE_TWO] = d[2];
    return out;
  }
  function samplePerceived(fraction) {
    var d = perceivedDistribution(fraction), u = randFloat(), acc = 0, last = ALL_IN, k;
    for (k in d) {
      if (d[k] > 0) last = +k;
      acc += d[k];
      if (u < acc) return +k;
    }
    return last;
  }

  /* ------------------------------------------------------------------ */
  /* The betting state machine (games/nolimit.py)                         */
  /* ------------------------------------------------------------------ */

  function pyRound(x) { // Python 3 round(): half to even
    var f = Math.floor(x), d = x - f;
    if (d < 0.5) return f;
    if (d > 0.5) return f + 1;
    return f % 2 === 0 ? f : f + 1;
  }
  function streetActions(history) { return history.slice(history.lastIndexOf('/') + 1); }

  function initialState(stack, sb, bb) {
    return { hole: null, board: [], history: '', contributions: [sb, bb], committed: [sb, bb],
      stacks: [stack - sb, stack - bb], street: 0, cfg: { stack: stack, sb: sb, bb: bb } };
  }
  function copy(s, patch) {
    var o = {}, k;
    for (k in s) o[k] = s[k];
    for (k in patch) o[k] = patch[k];
    return o;
  }
  function deal(s, hole) { return copy(s, { hole: hole, board: [] }); }

  function isAllIn(s) { return Math.min(s.stacks[0], s.stacks[1]) === 0 && s.committed[0] === s.committed[1]; }
  function streetClosed(s) {
    var a = streetActions(s.history);
    if (a.length < 2 || a.charAt(a.length - 1) !== String(CHECK_CALL)) return false;
    if (s.committed[0] === s.committed[1]) return true;
    return Math.min(s.stacks[0], s.stacks[1]) === 0;
  }
  function isTerminal(s) {
    if (!s.hole) return false;
    if (s.history.indexOf(String(FOLD)) >= 0) return true;
    if (s.street >= STREET_NAMES.length) return true;
    return isAllIn(s) && s.board.length === STREET_BOARD_SIZE[3];
  }
  function currentPlayer(s) {
    if (!s.hole) return CHANCE;
    if (isAllIn(s)) return CHANCE;
    if (streetClosed(s)) return CHANCE;
    var first = s.street === 0 ? 0 : 1;
    return (first + streetActions(s.history).length) % 2;
  }
  function raisesOnStreet(s) {
    var a = streetActions(s.history), n = 0, i, c;
    for (i = 0; i < a.length; i++) { c = +a.charAt(i); if (c === 2 || c === 3 || c === 4 || c === ALL_IN) n++; }
    return n;
  }
  function legalActions(s) {
    var a = streetActions(s.history), facing = s.committed[0] !== s.committed[1];
    var last = a.length ? +a.charAt(a.length - 1) : null;
    var list = legalActionList(raisesOnStreet(s), facing, last);
    var p = currentPlayer(s), toCall = Math.abs(s.committed[0] - s.committed[1]);
    if (s.stacks[p] <= toCall) list = list.filter(function (x) { return x === FOLD || x === CHECK_CALL; });
    return list;
  }
  function toCallFor(s, p) { return Math.max(s.committed[1 - p] - s.committed[p], 0); }
  function raiseCostByChips(s, p, raiseBy) { // chips a raise of `raiseBy` over the call costs, calling included
    return Math.min(toCallFor(s, p) + Math.max(raiseBy, s.cfg.bb), s.stacks[p]);
  }
  function raiseCost(s, p, fraction) {
    var pot = s.contributions[0] + s.contributions[1] + toCallFor(s, p);
    return raiseCostByChips(s, p, pyRound(fraction * pot));
  }
  function commit(s, p, pay, recorded) {
    var c = s.contributions.slice(), m = s.committed.slice(), k = s.stacks.slice();
    c[p] += pay; m[p] += pay; k[p] -= pay;
    var u = copy(s, { history: s.history + recorded, contributions: c, committed: m, stacks: k });
    if (u.street === STREET_NAMES.length - 1 && streetClosed(u)) return copy(u, { street: STREET_NAMES.length });
    return u;
  }
  function applyAction(s, action) {
    var p = currentPlayer(s), pay;
    if (action === FOLD) pay = 0;
    else if (action === CHECK_CALL) pay = Math.min(toCallFor(s, p), s.stacks[p]);
    else if (action === ALL_IN) pay = s.stacks[p];
    else pay = raiseCost(s, p, RAISE_FRACTION[action]);
    return commit(s, p, pay, String(action));
  }
  // A bet the abstraction does not contain: real chips move, the history names `perceived`.
  function raiseByFraction(s, fraction, perceived) {
    var p = currentPlayer(s);
    return commit(s, p, raiseCost(s, p, fraction), String(perceived));
  }
  function raiseByChips(s, raiseBy, perceived) {
    var p = currentPlayer(s);
    return commit(s, p, raiseCostByChips(s, p, raiseBy), String(perceived));
  }
  function revealStreet(s, board) {
    return copy(s, { board: board, history: s.history + '/', committed: [0, 0], street: s.street + 1 });
  }
  function whoFolded(s) {
    var pos = s.history.indexOf(String(FOLD)), prefix = s.history.slice(0, pos);
    var street = prefix.split('/').length - 1, before = prefix.slice(prefix.lastIndexOf('/') + 1).length;
    return ((street === 0 ? 0 : 1) + before) % 2;
  }
  // Chips won (negative: lost) by player p. Only the matched part of the pot is at risk.
  function utility(s, p) {
    var o = 1 - p;
    if (s.history.indexOf(String(FOLD)) >= 0) {
      return whoFolded(s) === p ? -s.contributions[p] : s.contributions[o];
    }
    var mine = score7(s.hole[p].concat(s.board)), theirs = score7(s.hole[o].concat(s.board));
    var atRisk = Math.min(s.contributions[0], s.contributions[1]);
    return mine > theirs ? atRisk : mine < theirs ? -atRisk : 0;
  }

  /* ------------------------------------------------------------------ */
  /* The opponent                                                         */
  /* ------------------------------------------------------------------ */

  // Probabilities over legalActions(s) for the player to act, or miss:true if the table has no entry.
  function botDistribution(strategy, s) {
    var p = currentPlayer(s), legal = legalActions(s);
    var bucket = strategy.bucketFor(s.hole[p], s.board);
    var key = bucket + '|' + s.history, probs = strategy.table[key];
    if (!probs || probs.length !== legal.length) {
      return { actions: legal, probs: legal.map(function () { return 1 / legal.length; }), miss: true, bucket: bucket, key: key };
    }
    var total = 0, i;
    for (i = 0; i < probs.length; i++) total += probs[i];
    if (!(total > 0)) return { actions: legal, probs: legal.map(function () { return 1 / legal.length; }), miss: true, bucket: bucket, key: key };
    return { actions: legal, probs: probs.map(function (x) { return x / total; }), miss: false, bucket: bucket, key: key };
  }
  function sampleAction(dist) {
    var u = randFloat(), acc = 0, i;
    for (i = 0; i < dist.actions.length; i++) {
      acc += dist.probs[i];
      if (u < acc) return dist.actions[i];
    }
    return dist.actions[dist.actions.length - 1];
  }

  var core = {
    RANKS: RANKS, SUITS: SUITS, FOLD: FOLD, CHECK_CALL: CHECK_CALL, ALL_IN: ALL_IN, CHANCE: CHANCE,
    STREET_BOARD_SIZE: STREET_BOARD_SIZE, STREET_NAMES: STREET_NAMES,
    score7: score7, describeScore: describeScore,
    pySeed32: pySeed32, pcgInteger31: pcgInteger31, makeMT: makeMT, equityVsRandom: equityVsRandom,
    nearestCentroid: nearestCentroid, preflopKey: preflopKey, Strategy: Strategy,
    legalActionList: legalActionList, pseudoHarmonicWeight: pseudoHarmonicWeight,
    translationDistribution: translationDistribution, perceivedDistribution: perceivedDistribution,
    samplePerceived: samplePerceived,
    pyRound: pyRound, initialState: initialState, deal: deal, isTerminal: isTerminal,
    currentPlayer: currentPlayer, legalActions: legalActions, applyAction: applyAction,
    raiseByFraction: raiseByFraction, raiseByChips: raiseByChips, raiseCost: raiseCost,
    raiseCostByChips: raiseCostByChips, revealStreet: revealStreet, utility: utility,
    botDistribution: botDistribution, sampleAction: sampleAction, toCallFor: toCallFor,
    shuffledDeck: shuffledDeck, randInt: randInt, randFloat: randFloat,
    setTestRandom: function (fn) { testRandom = fn; }
  };

  /* ------------------------------------------------------------------ */
  /* The interface                                                        */
  /* ------------------------------------------------------------------ */

  var SCRIPT_URL = '';
  try { if (typeof document !== 'undefined' && document.currentScript && document.currentScript.src) SCRIPT_URL = document.currentScript.src; } catch (e) { /* none */ }

  var OPPONENT_LABEL = 'Opponent: NashForge baseline, the public strategy. Not the private competition bot.';
  var RANK_NAME = ['Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Jack', 'Queen', 'King', 'Ace'];
  var SUIT_NAME = ['hearts', 'diamonds', 'clubs', 'spades'];
  var SUIT_PATH = [
    'M12 21C5 15.5 3 12 3 8.5A4.5 4.5 0 0 1 12 6.5 4.5 4.5 0 0 1 21 8.5C21 12 19 15.5 12 21z',
    'M12 2l8 10-8 10-8-10z',
    'M12 3a4 4 0 0 0-3.3 6.2A4.5 4.5 0 1 0 10.5 16.5C10.3 18.5 9.6 20.3 8 22h8c-1.600-1.700-2.300-3.500-2.500-5.500a4.5 4.5 0 1 0 1.800-7.300A4 4 0 0 0 12 3z',
    'M12 2C9 7 4 9.5 4 14a4 4 0 0 0 6.5 3.1C10.3 19 9.6 20.5 8 22h8c-1.600-1.500-2.300-3-2.500-4.900A4 4 0 0 0 20 14c0-4.500-5-7-8-12z'
  ];
  var SVGNS = 'http://www.w3.org/2000/svg';

  function el$(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function rankLabel(c) { var r = c % 13; return r === 8 ? '10' : RANKS[r]; }
  function suitIdx(c) { return (c / 13) | 0; }
  function cardName(c) { return RANK_NAME[c % 13] + ' of ' + SUIT_NAME[suitIdx(c)]; }
  function suitSvg(si, cls) {
    var svg = document.createElementNS(SVGNS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('class', cls);
    svg.setAttribute('aria-hidden', 'true');
    var p = document.createElementNS(SVGNS, 'path');
    p.setAttribute('d', SUIT_PATH[si]);
    svg.appendChild(p);
    return svg;
  }
  function cardEl(c, extra) {
    var d = el$('div', 'g-poker-card' + (extra ? ' ' + extra : ''));
    if (c == null) { d.className += ' g-poker-card-back'; d.setAttribute('role', 'img'); d.setAttribute('aria-label', 'Face-down card'); return d; }
    var si = suitIdx(c);
    d.className += (si < 2) ? ' g-poker-red' : ' g-poker-black';
    d.setAttribute('role', 'img');
    d.setAttribute('aria-label', cardName(c));
    d.appendChild(el$('span', 'g-poker-card-rank', rankLabel(c)));
    d.appendChild(suitSvg(si, 'g-poker-card-pip'));
    d.appendChild(suitSvg(si, 'g-poker-card-big'));
    return d;
  }
  function emptySlot() { var d = el$('div', 'g-poker-card g-poker-card-empty'); d.setAttribute('aria-hidden', 'true'); return d; }
  function cardsText(list) {
    return list.map(function (c) { return rankLabel(c) + ['♥', '♦', '♣', '♠'][suitIdx(c)]; }).join(' ');
  }

  function mount(el, opts) {
    opts = opts || {};
    if (typeof document === 'undefined') throw new Error('poker.js mount needs a browser');
    if (el.__gPokerDestroy) el.__gPokerDestroy();

    var reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    var strategyUrl = opts.strategyUrl || (SCRIPT_URL ? new URL('strategy.json', SCRIPT_URL).href : 'strategy.json');
    var strategy = null, cfg = null;
    var timers = [], destroyed = false;

    var G = {
      handNo: 0, human: 1, bot: 0, state: null, hole: null, future: null, showOpp: false, phase: 'intro',
      results: [], log: [], over: null, lastSaid: ['', ''], botDecisions: 0, botMisses: 0, runout: false,
      raiseOpen: false, customTo: null, hadFocus: false
    };

    /* ---------- skeleton ---------- */
    el.innerHTML = '';
    var root = el$('div', 'g-poker');
    root.setAttribute('data-phase', 'intro');
    el.appendChild(root);

    var head = el$('div', 'g-poker-head');
    var title = el$('h4', 'g-poker-title k-h', 'Heads-up poker');
    head.appendChild(title);
    head.appendChild(el$('p', 'g-poker-note k-small', OPPONENT_LABEL));
    root.appendChild(head);

    var intro = el$('div', 'g-poker-intro');
    root.appendChild(intro);

    var game = el$('div', 'g-poker-game');
    game.hidden = true;
    root.appendChild(game);

    var main = el$('div', 'g-poker-main');
    var side = el$('div', 'g-poker-side');
    game.appendChild(main);
    game.appendChild(side);

    var table = el$('section', 'g-poker-table');
    table.setAttribute('aria-label', 'Poker table');
    main.appendChild(table);
    function makeSeat(cls) {
      var seat = el$('div', 'g-poker-seat ' + cls), top = el$('div', 'g-poker-seat-top');
      var parts = { seat: seat };
      parts.name = el$('p', 'g-poker-name k-label');
      parts.dealer = el$('span', 'g-poker-dealer', 'D');
      parts.dealer.setAttribute('role', 'img'); parts.dealer.setAttribute('aria-label', 'Dealer button');
      parts.pos = el$('span', 'g-poker-pos k-micro');
      parts.stack = el$('p', 'g-poker-stack k-num');
      top.appendChild(parts.name); top.appendChild(parts.dealer); top.appendChild(parts.pos); top.appendChild(parts.stack);
      parts.hand = el$('div', 'g-poker-hand');
      parts.slots = [el$('div', 'g-poker-slot'), el$('div', 'g-poker-slot')];
      parts.slots.forEach(function (x) { parts.hand.appendChild(x); });
      parts.bet = el$('p', 'g-poker-bet k-small');
      seat.appendChild(top); seat.appendChild(parts.hand); seat.appendChild(parts.bet);
      return parts;
    }
    var seatOpp = makeSeat('g-poker-seat-opp'), seatYou = makeSeat('g-poker-seat-you');
    var mid = el$('div', 'g-poker-mid');
    var board = el$('div', 'g-poker-board');
    var boardSlots = [];
    for (var bi = 0; bi < 5; bi++) { var bs = el$('div', 'g-poker-slot'); boardSlots.push(bs); board.appendChild(bs); }
    var potEl = el$('p', 'g-poker-pot k-num');
    mid.appendChild(board); mid.appendChild(potEl);
    table.appendChild(seatOpp.seat); table.appendChild(mid); table.appendChild(seatYou.seat);

    var controls = el$('div', 'g-poker-controls');
    main.appendChild(controls);

    var tallyBox = el$('section', 'g-poker-tally');
    tallyBox.setAttribute('aria-label', 'Running tally');
    var logBox = el$('details', 'g-poker-details g-poker-logbox');
    logBox.appendChild(el$('summary', 'k-label', 'Hand log'));
    var logList = el$('ol', 'g-poker-log');
    logList.setAttribute('aria-label', 'Hand log');
    logList.tabIndex = 0;
    logBox.appendChild(logList);
    // the log is collapsed by default, so screen readers get the latest line from here instead
    var liveLine = el$('p', 'g-poker-sr');
    liveLine.setAttribute('role', 'status');
    liveLine.setAttribute('aria-live', 'polite');
    side.appendChild(tallyBox); side.appendChild(logBox); side.appendChild(liveLine);

    var foot = el$('div', 'g-poker-foot');
    game.appendChild(foot);

    /* ---------- helpers ---------- */
    function later(fn, ms) {
      var id = setTimeout(function () { if (!destroyed) fn(); }, ms);
      timers.push(id);
      return id;
    }
    function clearTimers() { timers.forEach(clearTimeout); timers = []; }
    function bb(chips) {
      var v = chips / cfg.big_blind;
      return (Math.round(v * 2) / 2).toFixed(1).replace(/\.0$/, '');
    }
    function bigBlinds(chips) { var v = bb(chips); return v + (v === '1' ? ' big blind' : ' big blinds'); }
    function signed(chips) { var v = bb(chips); return (chips > 0 ? '+' : '') + v; }
    function pause(n) { return reduced ? Math.min(n, 250) : n; }
    function say(text, kind) {
      G.log.push({ text: text, kind: kind || '' });
      var li = el$('li', 'g-poker-log-' + (kind || 'plain'), text);
      logList.appendChild(li);
      logList.scrollTop = logList.scrollHeight;
      liveLine.textContent = text;
    }

    function strengthSentence() {
      var c = cfg.claims;
      return 'In the repo\u2019s tests it won ' + c.vs_random + ' and ' + c.vs_always_call + ' big blinds per 100 hands against random and always-call players, and beat two learned bots. All were programs, not people.';
    }

    /* ---------- intro ---------- */
    function renderIntro(error) {
      intro.innerHTML = '';
      intro.appendChild(el$('p', 'k-body', 'Play a few hands, one on one.'));
      if (error) {
        var err = el$('p', 'g-poker-error k-small', error);
        err.setAttribute('role', 'alert');
        intro.appendChild(err);
      }
      var go = el$('button', 'k-btn k-btn--primary', error ? 'Try again' : 'Deal me in');
      go.type = 'button';
      go.addEventListener('click', start);
      intro.appendChild(go);
    }

    function start() {
      G.hadFocus = true; // the person just pressed a button here, so move focus along with the game
      var btn = intro.querySelector('button');
      if (btn) { btn.disabled = true; btn.textContent = 'Loading...'; }
      var ready = strategy ? Promise.resolve() : fetch(strategyUrl).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      }).then(function (data) {
        strategy = new Strategy(data);
        cfg = data.meta;
      });
      ready.then(function () {
        if (destroyed) return;
        intro.hidden = true; game.hidden = false;
        title.textContent = 'Heads-up poker';
        buildFoot();
        newHand();
      }).catch(function (err) {
        if (destroyed) return;
        renderIntro('Could not load strategy.json (' + err.message + '). Serve the page over http.');
      });
    }

    /* ---------- footer: label, strength line, how it works ---------- */
    function buildFoot() {
      foot.innerHTML = '';
      foot.appendChild(el$('p', 'g-poker-strength k-small', strengthSentence()));
      var det = el$('details', 'g-poker-details');
      det.appendChild(el$('summary', 'k-label', 'How this table works'));
      var ul = el$('ul', 'g-poker-list k-small');
      [
        'One player deals and posts a small bet, the other posts a bigger one, and they swap every hand.',
        'One raise per street, as the strategy was trained. After a raise you can only fold or call.',
        'Both stacks reset to ' + (cfg.stack / cfg.big_blind) + ' big blinds every hand.',
        'A bet between its sizes is read as a mix of the two nearest.',
        'It does not see your cards or learn from you.'
      ].forEach(function (t) { ul.appendChild(el$('li', null, t)); });
      det.appendChild(ul);
      var stat = el$('p', 'g-poker-miss k-micro');
      det.appendChild(stat);
      foot.appendChild(det);
      foot.__miss = stat;
    }
    function updateMiss() {
      if (!foot.__miss) return;
      foot.__miss.textContent = G.botDecisions
        ? 'No stored answer at ' + G.botMisses + ' of ' + G.botDecisions + ' opponent decisions (it then plays a random legal move).'
        : '';
    }

    /* ---------- a hand ---------- */
    function newHand() {
      clearTimers();
      G.handNo++;
      if (G.handNo === 1) G.human = randInt(2); else G.human = 1 - G.human; // seat 0 is the button and small blind
      G.bot = 1 - G.human;
      var deck = shuffledDeck();
      G.hole = [[deck[0], deck[1]], [deck[2], deck[3]]];
      G.future = deck.slice(4, 9);
      G.state = deal(initialState(cfg.stack, cfg.small_blind, cfg.big_blind), G.hole);
      G.showOpp = false; G.over = null; G.runout = false; G.raiseOpen = false; G.moreOpen = false; G.customTo = null;
      [seatOpp.slots, seatYou.slots, boardSlots].forEach(function (list) { list.forEach(function (x) { x.__k = undefined; }); });
      G.lastSaid = ['', ''];
      G.log = []; logList.innerHTML = '';
      say('Hand ' + G.handNo + '. ' + (G.human === 0 ? 'You deal and post the small bet (' + bigBlinds(cfg.small_blind) + ').' : 'The opponent deals and posts the small bet (' + bigBlinds(cfg.small_blind) + ').'), 'sys');
      say('Your cards: ' + cardsText(G.hole[G.human]) + '.', 'sys');
      G.phase = 'running';
      render();
      step();
    }

    function step() {
      if (destroyed) return;
      var s = G.state;
      if (isTerminal(s)) { finish(); return; }
      var p = currentPlayer(s);
      if (p === CHANCE) {
        G.phase = 'running';
        G.runout = isAllInState(s);
        var need = STREET_BOARD_SIZE[s.street + 1];
        var board = G.future.slice(0, need);
        later(function () {
          G.state = revealStreet(G.state, board);
          G.lastSaid = ['', ''];
          say(STREET_NAMES[G.state.street].charAt(0).toUpperCase() + STREET_NAMES[G.state.street].slice(1) + ': ' + cardsText(board.slice(s.board.length)) + '.', 'sys');
          render();
          step();
        }, pause(G.runout ? 1000 : 450));
        render();
        return;
      }
      if (p === G.bot) {
        G.phase = 'bot';
        render();
        later(botMove, pause(700));
        return;
      }
      G.phase = 'human';
      render();
      if (G.hadFocus) {
        var b = controls.querySelector('[data-first]');
        if (b) b.focus({ preventScroll: true });
      }
    }
    function isAllInState(s) { return Math.min(s.stacks[0], s.stacks[1]) === 0 && s.committed[0] === s.committed[1]; }

    function describeMove(s, before, p, who) {
      // what just happened, in words, from the state change
      var h = s.history, last = +h.charAt(h.length - 1), call = toCallFor(before, p);
      var paid = before.stacks[p] - s.stacks[p], to = s.committed[p];
      if (last === FOLD) return who + ' fold' + (who === 'You' ? '' : 's') + '.';
      var v = (who === 'You');
      if (last === CHECK_CALL) return call === 0 ? who + ' check' + (v ? '' : 's') + '.' : who + ' call' + (v ? '' : 's') + ' ' + bigBlinds(paid) + '.';
      var allin = s.stacks[p] === 0;
      var verb = call === 0 && before.committed[1 - p] === 0 ? (v ? 'bet' : 'bets') : (v ? 'raise' : 'raises');
      return who + ' ' + verb + ' to ' + bigBlinds(to) + (allin ? ' and ' + (v ? 'are' : 'is') + ' all-in.' : '.');
    }

    function botMove() {
      var s = G.state, p = G.bot;
      if (G.phase !== 'bot' || currentPlayer(s) !== p) return;
      var d = botDistribution(strategy, s);
      G.botDecisions++; if (d.miss) G.botMisses++;
      var a = sampleAction(d);
      var next = applyAction(s, a);
      var text = describeMove(next, s, p, 'Opponent');
      G.lastSaid[p] = text.replace(/^Opponent /, '');
      G.state = next;
      say(text, 'opp');
      updateMiss();
      step();
    }

    function humanMove(kind, arg) {
      if (G.phase !== 'human') return;
      var s = G.state, p = G.human, next, note = '';
      G.hadFocus = root.contains(document.activeElement);
      if (kind === 'a') {
        next = applyAction(s, arg);
      } else { // a custom raise-to amount, in chips
        var info = raiseInfo(s, p);
        var to = Math.max(info.minTo, Math.min(arg, info.maxTo));
        if (to >= info.maxTo) next = applyAction(s, ALL_IN);
        else {
          var raiseBy = to - s.committed[1 - p], fraction = raiseBy / info.potAfterCall;
          var perceived = samplePerceived(fraction);
          next = raiseByChips(s, raiseBy, perceived);
          note = ' Read as ' + ({ 2: 'half pot', 3: 'pot', 4: 'two pots', 5: 'all-in' })[perceived] + '.';
        }
      }
      var text = describeMove(next, s, p, 'You');
      G.lastSaid[p] = text.replace(/^You /, '');
      G.state = next; G.raiseOpen = false; G.customTo = null;
      say(text + note, 'you');
      step();
    }

    function finish() {
      var s = G.state, me = G.human, u = utility(s, me), folded = s.history.indexOf('0') >= 0;
      var line, detail = '';
      if (!folded) {
        G.showOpp = true;
        var mine = score7(G.hole[me].concat(s.board)), theirs = score7(G.hole[G.bot].concat(s.board));
        detail = 'You had ' + describeScore(mine) + '. The opponent had ' + describeScore(theirs) + '.';
        say('Showdown. The opponent shows ' + cardsText(G.hole[G.bot]) + '. ' + detail, 'sys');
      }
      if (u > 0) line = folded ? 'The opponent folded. You win ' + bigBlinds(u) + '.' : 'You win ' + bigBlinds(u) + '.';
      else if (u < 0) line = folded ? 'You folded and lose ' + bigBlinds(-u) + '.' : 'You lose ' + bigBlinds(-u) + '.';
      else line = 'The pot is split. Nobody wins or loses.';
      say(line, 'res');
      G.over = { line: line, detail: detail, chips: u };
      G.results.push(u / cfg.big_blind);
      G.phase = 'over';
      render();
      var nb = controls.querySelector('[data-first]');
      if (nb && (G.hadFocus || root.contains(document.activeElement) || document.activeElement === document.body)) nb.focus({ preventScroll: true });
    }

    /* ---------- derived numbers ---------- */
    function raiseInfo(s, me) {
      if (legalActions(s).indexOf(2) < 0) return null;
      var oppC = s.committed[1 - me], myC = s.committed[me], toCall = toCallFor(s, me);
      var maxTo = myC + s.stacks[me];
      var minTo = Math.min(oppC + cfg.big_blind, maxTo);
      var potAfterCall = s.contributions[0] + s.contributions[1] + toCall;
      // Three presets up front (the smallest sizes), the rest behind "More". Sizes that equal an
      // all-in are dropped here because the All-in button covers them.
      var all = [{ name: toCall > 0 ? 'Min raise' : 'Min bet', to: minTo, custom: true }].concat([[2, 'Half pot'], [3, 'Pot'], [4, 'Two pots']].map(function (x) {
        return { action: x[0], name: x[1], to: myC + raiseCost(s, me, RAISE_FRACTION[x[0]]) };
      })).filter(function (x) { return x.to < maxTo; });
      var seen = {}, list = [];
      all.forEach(function (x) { if (!seen[x.to]) { seen[x.to] = true; list.push(x); } });
      var presets = list.slice(0, 3), more = list.slice(3);
      return { minTo: minTo, maxTo: maxTo, potAfterCall: potAfterCall, presets: presets, more: more, toCall: toCall };
    }

    function tallyStats() {
      var n = G.results.length, total = 0, i;
      for (i = 0; i < n; i++) total += G.results[i];
      var out = { n: n, total: total };
      if (n >= 2) {
        var m = total / n, sq = 0;
        for (i = 0; i < n; i++) sq += (G.results[i] - m) * (G.results[i] - m);
        out.sd = Math.sqrt(sq / (n - 1));
        out.band = 1.96 * out.sd * Math.sqrt(n);
      }
      out.big = n ? Math.max.apply(null, G.results.map(Math.abs)) : 0;
      return out;
    }
    function fmtBB(v) { var r = Math.round(v * 2) / 2; return (r > 0 ? '+' : '') + r.toFixed(1).replace(/\.0$/, ''); }

    /* ---------- drawing ---------- */
    // A slot keeps its card element between renders, so only a card that changes is redrawn and animated.
    function setSlot(slot, c, faceUp) {
      var key = c == null ? 'empty' : (faceUp ? 'f' + c : 'back');
      if (slot.__k === key) return;
      var wasEmpty = slot.__k === 'empty' || slot.__k === undefined;
      slot.__k = key;
      slot.innerHTML = '';
      var node = c == null ? emptySlot() : cardEl(faceUp ? c : null);
      if (c != null && wasEmpty && !reduced) node.className += ' g-poker-dealt';
      slot.appendChild(node);
    }
    function updateSeat(parts, who) {
      var s = G.state, isYou = who === G.human;
      parts.name.textContent = isYou ? 'You' : 'Opponent';
      parts.dealer.hidden = who !== 0;
      parts.pos.textContent = who === 0 ? 'Deals and posts the small bet' : 'Posts the big bet';
      // once the hand is over the chips have moved: show the stacks as they stand after the pot is paid
      var stackNow = G.over ? cfg.stack + (isYou ? G.over.chips : -G.over.chips) : s.stacks[who];
      parts.stack.textContent = bigBlinds(stackNow);
      parts.stack.setAttribute('aria-label', 'Stack ' + bb(stackNow) + ' big blinds');
      var show = isYou || G.showOpp;
      parts.slots.forEach(function (slot, i) { setSlot(slot, G.hole[who][i], show); });
      var said = G.lastSaid[who] ? G.lastSaid[who].replace(/\.$/, '').replace(/^./, function (c) { return c.toUpperCase(); }) : '';
      var inFront = G.over ? 0 : s.committed[who], front = inFront > 0 ? bigBlinds(inFront) + ' in front' : '';
      parts.bet.textContent = said || front;
    }

    function renderTable() {
      var s = G.state;
      updateSeat(seatOpp, G.bot);
      updateSeat(seatYou, G.human);
      board.setAttribute('aria-label', s.board.length ? 'Board: ' + s.board.map(cardName).join(', ') : 'No community cards yet');
      boardSlots.forEach(function (slot, i) { setSlot(slot, i < s.board.length ? s.board[i] : null, true); });
      var pot = s.contributions[0] + s.contributions[1];
      potEl.innerHTML = '';
      potEl.appendChild(el$('span', 'g-poker-potlabel k-label', 'Pot'));
      potEl.appendChild(document.createTextNode(G.over ? ' paid out' : ' ' + bigBlinds(pot)));
    }

    function btn(label, cls, onClick, sub) {
      var b = el$('button', 'k-btn g-poker-btn' + (sub ? ' g-poker-btn-stack' : '') + (cls ? ' ' + cls : ''));
      b.type = 'button';
      b.appendChild(el$('span', 'g-poker-btn-main', label));
      if (sub) b.appendChild(el$('span', 'g-poker-btn-sub k-micro', sub));
      if (onClick) b.addEventListener('click', onClick);
      return b;
    }
    function chip(label, onClick) {
      var b = el$('button', 'k-chip g-poker-chipbtn', label);
      b.type = 'button';
      b.addEventListener('click', onClick);
      return b;
    }

    function renderControls() {
      controls.innerHTML = '';
      var s = G.state;
      if (G.phase === 'over') {
        var res = el$('div', 'g-poker-result');
        var r1 = el$('p', 'g-poker-result-line k-lead', G.over.line);
        res.appendChild(r1);
        if (G.over.detail) res.appendChild(el$('p', 'k-small', G.over.detail));
        controls.appendChild(res);
        var nb = btn('Next hand', 'k-btn--primary', newHand);
        nb.setAttribute('data-first', '');
        controls.appendChild(nb);
        return;
      }
      if (G.phase !== 'human') {
        var wait = el$('p', 'g-poker-wait k-small', G.phase === 'bot' ? 'Opponent is thinking...' : 'Dealing...');
        wait.setAttribute('aria-live', 'polite');
        controls.appendChild(wait);
        return;
      }
      var me = G.human, legal = legalActions(s), toCall = toCallFor(s, me);
      var turn = el$('p', 'g-poker-turn k-small', 'Your turn.');
      controls.appendChild(turn);
      var row = el$('div', 'g-poker-actionrow');
      if (legal.indexOf(0) >= 0) row.appendChild(btn('Fold', '', function () { humanMove('a', FOLD); }));
      var cc = btn(toCall > 0 ? 'Call' : 'Check', 'k-btn--primary', function () { humanMove('a', CHECK_CALL); }, toCall > 0 ? bigBlinds(Math.min(toCall, s.stacks[me])) : null);
      cc.setAttribute('data-first', '');
      row.appendChild(cc);
      var info = raiseInfo(s, me);
      var rb = btn(toCall > 0 ? 'Raise' : 'Bet', G.raiseOpen ? 'is-selected' : '', function () {
        G.raiseOpen = !G.raiseOpen; G.hadFocus = true;
        renderControls();
        var again = controls.querySelector('.g-poker-raisebtn');
        if (again) again.focus({ preventScroll: true });
      });
      rb.className += ' g-poker-raisebtn';
      if (info) {
        rb.setAttribute('aria-expanded', G.raiseOpen ? 'true' : 'false');
        rb.setAttribute('aria-controls', 'g-poker-raisepanel');
        rb.querySelector('.g-poker-btn-main').textContent = (toCall > 0 ? 'Raise' : 'Bet') + (G.raiseOpen ? ' ▴' : ' ▾');
      } else {
        rb.disabled = true;
        rb.setAttribute('aria-describedby', 'g-poker-noraise');
      }
      row.appendChild(rb);
      controls.appendChild(row);
      if (!info) {
        var why = el$('p', 'k-small', 'No re-raise: one raise per street.');
        why.id = 'g-poker-noraise';
        controls.appendChild(why);
      }
      if (info && G.raiseOpen) controls.appendChild(raisePanel(s, me, info));
    }

    function raisePanel(s, me, info) {
      var panel = el$('div', 'g-poker-raisepanel');
      panel.id = 'g-poker-raisepanel';
      var presets = el$('div', 'g-poker-presets');
      function presetBtn(x) {
        return btn(x.name, '', function () { if (x.custom) humanMove('r', x.to); else humanMove('a', x.action); }, 'to ' + bigBlinds(x.to));
      }
      info.presets.forEach(function (x) { presets.appendChild(presetBtn(x)); });
      var moreBtn = chip(G.moreOpen ? 'Fewer' : 'More', function () {
        G.moreOpen = !G.moreOpen; G.hadFocus = true;
        renderControls();
        var again = controls.querySelector('.g-poker-morebtn');
        if (again) again.focus({ preventScroll: true });
      });
      moreBtn.className += ' g-poker-morebtn';
      moreBtn.setAttribute('aria-expanded', G.moreOpen ? 'true' : 'false');
      moreBtn.setAttribute('aria-controls', 'g-poker-morepanel');
      presets.appendChild(moreBtn);
      panel.appendChild(presets);
      if (!G.moreOpen) return panel;
      var more = el$('div', 'g-poker-more');
      more.id = 'g-poker-morepanel';
      var grid = el$('div', 'g-poker-presets');
      info.more.forEach(function (x) { grid.appendChild(presetBtn(x)); });
      grid.appendChild(btn('All-in', '', function () { humanMove('a', ALL_IN); }, bigBlinds(info.maxTo)));
      more.appendChild(grid);
      if (info.minTo < info.maxTo) {
        var custom = el$('div', 'g-poker-custom');
        var id = 'g-poker-range-' + G.handNo;
        var lab = el$('label', 'k-small', 'Your own size');
        lab.setAttribute('for', id);
        var range = document.createElement('input');
        range.type = 'range'; range.id = id;
        // Geometric scale: most useful sizes are small, and a straight scale to 100 big blinds
        // would put every sensible bet in the first few pixels.
        var lo = info.minTo, hi = info.maxTo;
        function toAt(t) { return Math.max(lo, Math.min(hi, Math.round(lo * Math.pow(hi / lo, t / 1000)))); }
        function atTo(v) { return Math.round(1000 * Math.log(v / lo) / Math.log(hi / lo)); }
        range.min = 0; range.max = 1000; range.step = 10;
        if (G.customTo == null || G.customTo < lo || G.customTo > hi) G.customTo = Math.min(hi, Math.max(lo, Math.round(s.committed[1 - me] + info.potAfterCall * 0.7)));
        range.value = atTo(G.customTo);
        var out = el$('output', 'g-poker-out k-small');
        out.setAttribute('for', id);
        var go = btn('Raise to ' + bb(G.customTo), '');
        function upd() {
          G.customTo = +range.value >= 1000 ? hi : toAt(+range.value);
          var frac = (G.customTo - s.committed[1 - me]) / info.potAfterCall;
          out.textContent = G.customTo >= hi ? 'All-in, ' + bigBlinds(G.customTo) : bigBlinds(G.customTo) + ', about ' + (Math.round(frac * 10) / 10) + ' of the pot';
          range.setAttribute('aria-valuetext', out.textContent);
          go.querySelector('.g-poker-btn-main').textContent = (G.customTo >= hi ? 'All-in ' : 'Raise to ') + bigBlinds(G.customTo);
        }
        range.addEventListener('input', upd);
        go.addEventListener('click', function () { humanMove('r', G.customTo); });
        upd();
        custom.appendChild(lab); custom.appendChild(range); custom.appendChild(out); custom.appendChild(go);
        more.appendChild(custom);
      }
      panel.appendChild(more);
      return panel;
    }

    function renderSide() {
      var st = tallyStats();
      tallyBox.innerHTML = '';
      var big = el$('p', 'g-poker-bigtally k-small');
      big.appendChild(el$('strong', 'g-poker-num k-num' + (st.total > 0 ? ' g-poker-up' : st.total < 0 ? ' g-poker-down' : ''), (st.n ? fmtBB(st.total) : '0') + ' big blinds'));
      big.appendChild(document.createTextNode(' after ' + st.n + (st.n === 1 ? ' hand' : ' hands') + '. A few hands say little.'));
      tallyBox.appendChild(big);
      if (st.n) tallyBox.appendChild(chip('Reset', function () { G.results = []; renderSide(); }));
    }

    function render() {
      root.setAttribute('data-phase', G.phase);
      renderTable();
      renderControls();
      renderSide();
    }

    /* ---------- go ---------- */
    root.__g = G;
    renderIntro();
    el.__gPokerDestroy = function () { destroyed = true; clearTimers(); el.innerHTML = ''; delete el.__gPokerDestroy; };
    return { destroy: el.__gPokerDestroy, _state: G };
  }


  root.PortfolioGames = root.PortfolioGames || {};
  root.PortfolioGames.poker = { mount: mount, _core: core };
  if (typeof module === 'object' && module.exports) module.exports = root.PortfolioGames.poker;
})(typeof window !== 'undefined' ? window : globalThis);
