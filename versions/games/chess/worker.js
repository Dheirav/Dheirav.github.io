/* The opponent: a small JavaScript chess engine. It is NOT ChessBot (that one is C++ and cannot run in
 * a page). It uses the same textbook ideas: negamax with alpha-beta, iterative deepening, a
 * transposition table, quiescence search, move ordering, and a piece-square evaluation.
 *
 * Runs as a Web Worker so the page never freezes. The same file loads in Node for the tests, because
 * the search is a plain function. The rules come from chess.js (the code perft checked).
 *
 * Message in:  { type: 'search', id, fen, moves: ['e2e4', ...], level: 'easy' | 'medium' | 'hard' }
 * Messages out: { type: 'info', id, depth, score }  after each finished depth
 *               { type: 'move', id, move: 'e7e5' | null, score, depth, nodes, ms }
 */
(function (root) {
  'use strict';

  var inWorker = typeof importScripts === 'function';
  var R;
  if (typeof module === 'object' && module.exports) R = require('./chess.js');
  else {
    if (inWorker && !root.ChessRules) importScripts(new URL('chess.js', root.location.href).href);
    R = root.ChessRules;
  }
  var Position = R.Position;

  var MATE = 30000, INF = 32000;
  var VALUE = [0, 100, 320, 330, 500, 900, 0];

  // Strength is set by search depth and a time cap, plus on-purpose noise at Easy so it blunders.
  // These are settings, not ratings: no Elo is claimed for them.
  var LEVELS = {
    easy: { depth: 1, ms: 500, noise: 110 },
    medium: { depth: 4, ms: 1200, noise: 0 },
    hard: { depth: 12, ms: 3000, noise: 0 }
  };

  /* ---------- evaluation: material + piece-square tables (tapered between middlegame and endgame) ---------- */

  // Written the way a board looks from White's side: first row is rank 8.
  var PST_MG = [
    null,
    [0, 0, 0, 0, 0, 0, 0, 0, 50, 50, 50, 50, 50, 50, 50, 50, 10, 10, 20, 30, 30, 20, 10, 10, 5, 5, 10, 25, 25, 10, 5, 5,
      0, 0, 0, 20, 20, 0, 0, 0, 5, -5, -10, 0, 0, -10, -5, 5, 5, 10, 10, -20, -20, 10, 10, 5, 0, 0, 0, 0, 0, 0, 0, 0],
    [-50, -40, -30, -30, -30, -30, -40, -50, -40, -20, 0, 0, 0, 0, -20, -40, -30, 0, 10, 15, 15, 10, 0, -30, -30, 5, 15, 20, 20, 15, 5, -30,
      -30, 0, 15, 20, 20, 15, 0, -30, -30, 5, 10, 15, 15, 10, 5, -30, -40, -20, 0, 5, 5, 0, -20, -40, -50, -40, -30, -30, -30, -30, -40, -50],
    [-20, -10, -10, -10, -10, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 10, 10, 5, 0, -10, -10, 5, 5, 10, 10, 5, 5, -10,
      -10, 0, 10, 10, 10, 10, 0, -10, -10, 10, 10, 10, 10, 10, 10, -10, -10, 5, 0, 0, 0, 0, 5, -10, -20, -10, -10, -10, -10, -10, -10, -20],
    [0, 0, 0, 0, 0, 0, 0, 0, 5, 10, 10, 10, 10, 10, 10, 5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5,
      -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, 0, 0, 0, 5, 5, 0, 0, 0],
    [-20, -10, -10, -5, -5, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 5, 5, 5, 0, -10, -5, 0, 5, 5, 5, 5, 0, -5,
      0, 0, 5, 5, 5, 5, 0, -5, -10, 5, 5, 5, 5, 5, 0, -10, -10, 0, 5, 0, 0, 0, 0, -10, -20, -10, -10, -5, -5, -10, -10, -20],
    [-30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30,
      -20, -30, -30, -40, -40, -30, -30, -20, -10, -20, -20, -20, -20, -20, -20, -10, 20, 20, 0, 0, 0, 0, 20, 20, 20, 30, 10, 0, 0, 10, 30, 20]
  ];
  var PST_EG = PST_MG.slice();
  PST_EG[1] = [0, 0, 0, 0, 0, 0, 0, 0, 90, 90, 90, 90, 90, 90, 90, 90, 55, 55, 55, 55, 55, 55, 55, 55, 30, 30, 30, 30, 30, 30, 30, 30,
    15, 15, 15, 15, 15, 15, 15, 15, 5, 5, 5, 5, 5, 5, 5, 5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  PST_EG[6] = [-50, -40, -30, -20, -20, -30, -40, -50, -30, -20, -10, 0, 0, -10, -20, -30, -30, -10, 20, 30, 30, 20, -10, -30, -30, -10, 30, 40, 40, 30, -10, -30,
    -30, -10, 30, 40, 40, 30, -10, -30, -30, -10, 20, 30, 30, 20, -10, -30, -30, -30, 0, 0, 0, 0, -30, -30, -50, -30, -30, -30, -30, -30, -30, -50];
  var PHASE = [0, 0, 1, 1, 2, 4, 0];

  // Per piece code and 0x88 square: one lookup, no mirroring in the hot loop.
  var MG = new Int16Array(16 * 128), EG = new Int16Array(16 * 128);
  (function () {
    for (var t = 1; t <= 6; t++) {
      for (var sq = 0; sq < 128; sq++) {
        if (sq & 0x88) continue;
        var r = sq >> 4, f = sq & 7;
        var wi = (7 - r) * 8 + f, bi = r * 8 + f;
        MG[t * 128 + sq] = VALUE[t] + PST_MG[t][wi];
        EG[t * 128 + sq] = VALUE[t] + PST_EG[t][wi];
        MG[(t | 8) * 128 + sq] = -(VALUE[t] + PST_MG[t][bi]);
        EG[(t | 8) * 128 + sq] = -(VALUE[t] + PST_EG[t][bi]);
      }
    }
  })();

  // Score for the side to move, in centipawns.
  function evaluate(pos) {
    var b = pos.b, mg = 0, eg = 0, phase = 0, bishops0 = 0, bishops1 = 0;
    for (var r = 0; r < 8; r++) {
      for (var f = 0; f < 8; f++) {
        var sq = r * 16 + f, p = b[sq];
        if (!p) continue;
        var k = p * 128 + sq;
        mg += MG[k]; eg += EG[k];
        phase += PHASE[p & 7];
        if ((p & 7) === 3) { if (p & 8) bishops1++; else bishops0++; }
      }
    }
    if (phase > 24) phase = 24;
    var score = ((mg * phase + eg * (24 - phase)) / 24) | 0;
    if (bishops0 >= 2) score += 25;
    if (bishops1 >= 2) score -= 25;
    return pos.side === 0 ? score : -score;
  }

  /* ---------- search ---------- */

  var TT_BITS = 19, TT_SIZE = 1 << TT_BITS, TT_MASK = TT_SIZE - 1;
  var ttHi = new Int32Array(TT_SIZE), ttMove = new Int32Array(TT_SIZE), ttScore = new Int16Array(TT_SIZE);
  var ttDepth = new Int8Array(TT_SIZE), ttFlag = new Int8Array(TT_SIZE); // 0 empty, 1 exact, 2 lower bound, 3 upper bound

  var MAX_PLY = 64;
  var bufs = [], scoreBufs = [];
  for (var i = 0; i < MAX_PLY + 4; i++) { bufs.push(new Int32Array(256)); scoreBufs.push(new Int32Array(256)); }
  var killers = new Int32Array((MAX_PLY + 4) * 2);
  var history = new Int32Array(2 * 128 * 128);

  var S = { pos: null, nodes: 0, stop: false, deadline: 0 };

  function now() { return (typeof performance !== 'undefined' ? performance.now() : Date.now()); }

  function isRepeat(pos) {
    // One earlier occurrence inside the tree is already treated as a draw: a side that repeats once can repeat again.
    var lo = pos.hlo, hi = pos.hhi;
    for (var k = pos.ply - 2; k >= 0 && k >= pos.ply - pos.half; k -= 2) {
      if (pos.sLo[k] === lo && pos.sHi[k] === hi) return true;
    }
    return false;
  }

  function scoreMoves(pos, buf, sc, n, ply, ttm) {
    var b = pos.b, side = pos.side, k0 = killers[ply * 2], k1 = killers[ply * 2 + 1];
    for (var i = 0; i < n; i++) {
      var m = buf[i], s;
      if (m === ttm) s = 1000000;
      else {
        var fl = m >> 20, promo = (m >> 16) & 15;
        if (fl & 1) {
          var victim = (fl & 2) ? 1 : (b[(m >> 8) & 255] & 7);
          s = 100000 + VALUE[victim] * 10 - VALUE[b[m & 255] & 7] / 10;
        } else if (promo) s = 90000 + VALUE[promo];
        else if (m === k0) s = 80000;
        else if (m === k1) s = 70000;
        else s = history[(side * 128 + (m & 255)) * 128 + ((m >> 8) & 255)];
      }
      sc[i] = s;
    }
  }

  function pickNext(buf, sc, n, from) {
    var best = from, bs = sc[from];
    for (var i = from + 1; i < n; i++) if (sc[i] > bs) { bs = sc[i]; best = i; }
    if (best !== from) {
      var tm = buf[from]; buf[from] = buf[best]; buf[best] = tm;
      var ts = sc[from]; sc[from] = sc[best]; sc[best] = ts;
    }
    return buf[from];
  }

  function quiesce(alpha, beta, ply) {
    var pos = S.pos;
    S.nodes++;
    if ((S.nodes & 2047) === 0 && now() > S.deadline) S.stop = true;
    if (S.stop) return 0;
    var stand = evaluate(pos);
    if (ply >= MAX_PLY) return stand;
    if (stand >= beta) return stand;
    if (stand > alpha) alpha = stand;
    var buf = bufs[ply], sc = scoreBufs[ply];
    var n = pos.gen(buf, true);
    scoreMoves(pos, buf, sc, n, ply, 0);
    for (var i = 0; i < n; i++) {
      var m = pickNext(buf, sc, n, i);
      // Delta pruning: a capture that cannot lift the score back to alpha even with a safe margin is skipped.
      if (!((m >> 16) & 15) && stand + VALUE[((m >> 20) & 2) ? 1 : (pos.b[(m >> 8) & 255] & 7)] + 200 < alpha) continue;
      if (!pos.make(m)) continue;
      var score = -quiesce(-beta, -alpha, ply + 1);
      pos.unmake();
      if (S.stop) return 0;
      if (score >= beta) return score;
      if (score > alpha) alpha = score;
    }
    return alpha;
  }

  function negamax(depth, alpha, beta, ply) {
    var pos = S.pos;
    S.nodes++;
    if ((S.nodes & 2047) === 0 && now() > S.deadline) S.stop = true;
    if (S.stop) return 0;
    if (pos.half >= 100 || isRepeat(pos)) return 0;

    var inCheck = pos.inCheck();
    if (inCheck && ply < MAX_PLY - 8) depth++;
    if (depth <= 0) return quiesce(alpha, beta, ply);
    if (ply >= MAX_PLY) return evaluate(pos);

    var origAlpha = alpha, ttm = 0, idx = pos.hlo & TT_MASK;
    if (ttFlag[idx] && ttHi[idx] === pos.hhi) {
      ttm = ttMove[idx];
      if (ttDepth[idx] >= depth) {
        var ts = ttScore[idx];
        if (ts > MATE - 200) ts -= ply; else if (ts < -MATE + 200) ts += ply;
        var fl = ttFlag[idx];
        if (fl === 1) return ts;
        if (fl === 2 && ts > alpha) alpha = ts;
        else if (fl === 3 && ts < beta) beta = ts;
        if (alpha >= beta) return ts;
      }
    }

    var buf = bufs[ply], sc = scoreBufs[ply];
    var n = pos.gen(buf, false);
    scoreMoves(pos, buf, sc, n, ply, ttm);
    var legal = 0, best = -INF, bestMove = 0, side = pos.side;

    for (var i = 0; i < n; i++) {
      var m = pickNext(buf, sc, n, i);
      if (!pos.make(m)) continue;
      legal++;
      var quiet = !(m >> 20 & 1) && !((m >> 16) & 15);
      var score;
      if (legal === 1) score = -negamax(depth - 1, -beta, -alpha, ply + 1);
      else {
        // Late quiet moves are searched one ply shallower first and re-searched only if they surprise us.
        var red = (quiet && depth >= 3 && legal > 4 && !inCheck) ? 1 : 0;
        score = -negamax(depth - 1 - red, -alpha - 1, -alpha, ply + 1);
        if (score > alpha && red) score = -negamax(depth - 1, -alpha - 1, -alpha, ply + 1);
        if (score > alpha && score < beta) score = -negamax(depth - 1, -beta, -alpha, ply + 1);
      }
      pos.unmake();
      if (S.stop) return 0;
      if (score > best) {
        best = score; bestMove = m;
        if (score > alpha) {
          alpha = score;
          if (alpha >= beta) {
            if (quiet) {
              if (killers[ply * 2] !== m) { killers[ply * 2 + 1] = killers[ply * 2]; killers[ply * 2] = m; }
              var h = (side * 128 + (m & 255)) * 128 + ((m >> 8) & 255);
              history[h] += depth * depth;
              if (history[h] > 60000) history[h] = 60000;
            }
            break;
          }
        }
      }
    }

    if (!legal) return inCheck ? -MATE + ply : 0;

    var flag = best <= origAlpha ? 3 : best >= beta ? 2 : 1;
    var stored = best;
    if (stored > MATE - 200) stored += ply; else if (stored < -MATE + 200) stored -= ply;
    ttHi[idx] = pos.hhi; ttMove[idx] = bestMove; ttScore[idx] = stored; ttDepth[idx] = depth; ttFlag[idx] = flag;
    return best;
  }

  function resetTables() {
    ttFlag.fill(0);
    killers.fill(0);
    history.fill(0);
  }

  // Returns { move (int, 0 if none), score, depth, nodes, ms }.
  function think(pos, level, onInfo) {
    var cfg = typeof level === 'string' ? (LEVELS[level] || LEVELS.medium) : level;
    var t0 = now();
    S.pos = pos; S.nodes = 0; S.stop = false; S.deadline = t0 + cfg.ms;
    resetTables();

    var root = pos.legalMoves();
    if (!root.length) return { move: 0, score: 0, depth: 0, nodes: 0, ms: 0 };
    if (root.length === 1) return { move: root[0], score: 0, depth: 0, nodes: 0, ms: 0 };

    var bestMove = root[0], bestScore = 0, doneDepth = 0, i, d;

    if (cfg.noise > 0) {
      // Easy: score every root move, add random noise, take the best. It looks ahead a little and still
      // sometimes picks a worse move on purpose, so a beginner can win.
      var picks = [];
      for (i = 0; i < root.length; i++) {
        pos.make(root[i]);
        var sc = -negamax(cfg.depth - 1, -INF, INF, 1);
        pos.unmake();
        if (S.stop) break;
        picks.push({ m: root[i], s: sc + (Math.random() * 2 - 1) * cfg.noise });
      }
      if (picks.length) {
        picks.sort(function (a, b) { return b.s - a.s; });
        bestMove = picks[0].m; bestScore = picks[0].s | 0; doneDepth = cfg.depth;
      }
      return { move: bestMove, score: bestScore, depth: doneDepth, nodes: S.nodes, ms: now() - t0 };
    }

    for (d = 1; d <= cfg.depth; d++) {
      var alpha = -INF, iterBest = 0, iterScore = -INF;
      // Best move of the last depth goes first: that is what makes a cut-off search still usable.
      var bi = root.indexOf(bestMove);
      if (bi > 0) { root.splice(bi, 1); root.unshift(bestMove); }
      for (i = 0; i < root.length; i++) {
        var m = root[i];
        pos.make(m);
        var score;
        if (i === 0) score = -negamax(d - 1, -INF, -alpha, 1);
        else {
          score = -negamax(d - 1, -alpha - 1, -alpha, 1);
          if (score > alpha && !S.stop) score = -negamax(d - 1, -INF, -alpha, 1);
        }
        pos.unmake();
        if (S.stop) break;
        if (score > iterScore) { iterScore = score; iterBest = m; if (score > alpha) alpha = score; }
      }
      if (S.stop) {
        // A half-finished depth still counts if it already found a move that beat the previous best.
        if (iterBest && iterScore > bestScore) { bestMove = iterBest; bestScore = iterScore; }
        break;
      }
      bestMove = iterBest; bestScore = iterScore; doneDepth = d;
      if (onInfo) onInfo({ depth: d, score: bestScore });
      if (Math.abs(bestScore) > MATE - 100) break;   // a forced mate is found, no point going deeper
      if (now() > t0 + cfg.ms * 0.6) break;          // the next depth would not finish
    }
    return { move: bestMove, score: bestScore, depth: doneDepth, nodes: S.nodes, ms: now() - t0 };
  }

  // Position from a start FEN plus the moves played since, so repetitions and the 50-move count are right.
  function positionFrom(fen, moves) {
    var pos = new Position();
    pos.setFen(fen);
    var g = new R.Game();
    g.pos = pos;
    for (var i = 0; i < moves.length; i++) {
      var m = g.parseUci(moves[i]);
      if (!m) throw new Error('Illegal move in history: ' + moves[i]);
      pos.make(m);
    }
    return pos;
  }

  var api = { think: think, evaluate: evaluate, positionFrom: positionFrom, LEVELS: LEVELS, MATE: MATE };

  if (typeof module === 'object' && module.exports) module.exports = api;

  if (inWorker) {
    root.onmessage = function (e) {
      var d = e.data;
      if (!d || d.type !== 'search') return;
      try {
        var pos = positionFrom(d.fen, d.moves || []);
        var res = think(pos, d.level, function (info) { root.postMessage({ type: 'info', id: d.id, depth: info.depth, score: info.score }); });
        root.postMessage({ type: 'move', id: d.id, move: res.move ? R.moveUci(res.move) : null, score: res.score, depth: res.depth, nodes: res.nodes, ms: Math.round(res.ms) });
      } catch (err) {
        root.postMessage({ type: 'error', id: d.id, message: String(err && err.message || err) });
      }
    };
  }
})(typeof self !== 'undefined' ? self : this);
