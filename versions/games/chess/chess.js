/* Chess: a playable board for the portfolio's ChessBot panel.
 *
 * Contract: window.PortfolioGames.chess.mount(el) fills `el` (an empty div, the console screen).
 * CSS is chess.css (scoped g-chess-); the script adds the stylesheet itself if it is missing.
 *
 * This one file holds two things on purpose. The rules (Position, Game) are plain code with no DOM, so
 * the Node tests, the web worker (worker.js) and the page all run the same move generator that perft
 * checked. The UI sits below the rules and only runs when there is a document.
 *
 * Not ChessBot. The real bot is C++ and cannot run in a page. worker.js is a small separate engine.
 */
(function (root) {
  'use strict';

  /* =====================================================================================
     RULES
     0x88 board: sq = rank * 16 + file, rank 0 is White's first rank. A square is on the board
     when (sq & 0x88) === 0, which makes every "walked off the edge" test one AND.
     Piece code = type | (colour << 3). Types: 1 P, 2 N, 3 B, 4 R, 5 Q, 6 K. Colour 0 White, 1 Black.
     Move (an int) = from | to << 8 | promoType << 16 | flags << 20.
     ===================================================================================== */

  var PAWN = 1, KNIGHT = 2, BISHOP = 3, ROOK = 4, QUEEN = 5, KING = 6;
  var F_CAP = 1, F_EP = 2, F_DBL = 4, F_CASTLE = 8;
  var CR_WK = 1, CR_WQ = 2, CR_BK = 4, CR_BQ = 8;

  var KNIGHT_D = [-33, -31, -18, -14, 14, 18, 31, 33];
  var KING_D = [-17, -16, -15, -1, 1, 15, 16, 17];
  var BISHOP_D = [-17, -15, 15, 17];
  var ROOK_D = [-16, -1, 1, 16];

  var START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

  // A move from or to one of these squares can only remove rights, never add them.
  var CASTLE_MASK = new Uint8Array(128);
  CASTLE_MASK.fill(15);
  CASTLE_MASK[0] = 15 & ~CR_WQ;
  CASTLE_MASK[4] = 15 & ~(CR_WK | CR_WQ);
  CASTLE_MASK[7] = 15 & ~CR_WK;
  CASTLE_MASK[112] = 15 & ~CR_BQ;
  CASTLE_MASK[116] = 15 & ~(CR_BK | CR_BQ);
  CASTLE_MASK[119] = 15 & ~CR_BK;

  var PIECE_LETTER = ' PNBRQK';
  var PIECE_NAME = ['', 'pawn', 'knight', 'bishop', 'rook', 'queen', 'king'];

  /* ---------- Zobrist keys (two 32-bit halves, fixed seed so a run is repeatable) ---------- */

  var ZP_LO = new Int32Array(16 * 128), ZP_HI = new Int32Array(16 * 128);
  var ZC_LO = new Int32Array(16), ZC_HI = new Int32Array(16);
  var ZE_LO = new Int32Array(8), ZE_HI = new Int32Array(8);
  var ZS_LO, ZS_HI;
  (function () {
    var s = 0x9e3779b9;
    function rnd() {
      s = (s + 0x6d2b79f5) | 0;
      var t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return (t ^ (t >>> 14)) | 0;
    }
    var i;
    for (i = 0; i < ZP_LO.length; i++) { ZP_LO[i] = rnd(); ZP_HI[i] = rnd(); }
    for (i = 0; i < 16; i++) { ZC_LO[i] = rnd(); ZC_HI[i] = rnd(); }
    for (i = 0; i < 8; i++) { ZE_LO[i] = rnd(); ZE_HI[i] = rnd(); }
    ZS_LO = rnd(); ZS_HI = rnd();
  })();

  function sqName(sq) { return 'abcdefgh'.charAt(sq & 7) + String((sq >> 4) + 1); }
  function parseSq(s) {
    if (!/^[a-h][1-8]$/.test(s)) return -1;
    return (s.charCodeAt(1) - 49) * 16 + (s.charCodeAt(0) - 97);
  }
  function moveFrom(m) { return m & 255; }
  function moveTo(m) { return (m >> 8) & 255; }
  function movePromo(m) { return (m >> 16) & 15; }
  function moveFlags(m) { return m >> 20; }
  function mk(from, to, promo, flags) { return from | (to << 8) | (promo << 16) | (flags << 20); }
  function moveUci(m) {
    var p = movePromo(m);
    return sqName(moveFrom(m)) + sqName(moveTo(m)) + (p ? PIECE_LETTER.charAt(p).toLowerCase() : '');
  }

  function Position() {
    this.b = new Int8Array(128);
    this.side = 0;
    this.castle = 0;
    this.ep = -1;
    this.half = 0;
    this.full = 1;
    this.king = [4, 116];
    this.hlo = 0;
    this.hhi = 0;
    this.ply = 0;
    this.sCap = []; this.sCastle = []; this.sEp = []; this.sHalf = [];
    this.sLo = []; this.sHi = []; this.sMove = [];
    this._bufs = [];
    this.setFen(START_FEN);
  }

  Position.prototype.setFen = function (fen) {
    var parts = String(fen).trim().split(/\s+/);
    if (parts.length < 2) throw new Error('Bad FEN: ' + fen);
    var b = this.b, i;
    b.fill(0);
    var rows = parts[0].split('/');
    if (rows.length !== 8) throw new Error('Bad FEN rows: ' + fen);
    var kings = [-1, -1];
    for (var r = 0; r < 8; r++) {
      var rank = 7 - r, file = 0, row = rows[r];
      for (i = 0; i < row.length; i++) {
        var ch = row.charAt(i);
        if (ch >= '1' && ch <= '8') { file += ch.charCodeAt(0) - 48; continue; }
        var t = PIECE_LETTER.indexOf(ch.toUpperCase());
        if (t < 1 || file > 7) throw new Error('Bad FEN piece: ' + fen);
        var colour = ch === ch.toUpperCase() ? 0 : 1;
        var sq = rank * 16 + file;
        b[sq] = t | (colour << 3);
        if (t === KING) kings[colour] = sq;
        file++;
      }
      if (file !== 8) throw new Error('Bad FEN row length: ' + fen);
    }
    if (kings[0] < 0 || kings[1] < 0) throw new Error('Each side needs a king: ' + fen);
    this.king = kings;
    this.side = parts[1] === 'b' ? 1 : 0;
    var cs = parts[2] || '-';
    var c = 0;
    if (cs.indexOf('K') >= 0 && b[4] === 6 && b[7] === 4) c |= CR_WK;
    if (cs.indexOf('Q') >= 0 && b[4] === 6 && b[0] === 4) c |= CR_WQ;
    if (cs.indexOf('k') >= 0 && b[116] === 14 && b[119] === 12) c |= CR_BK;
    if (cs.indexOf('q') >= 0 && b[116] === 14 && b[112] === 12) c |= CR_BQ;
    this.castle = c;
    var ep = parts[3] && parts[3] !== '-' ? parseSq(parts[3]) : -1;
    this.ep = ep;
    this.half = parts[4] ? parseInt(parts[4], 10) || 0 : 0;
    this.full = parts[5] ? parseInt(parts[5], 10) || 1 : 1;
    this.ply = 0;
    this.sCap.length = this.sCastle.length = this.sEp.length = this.sHalf.length = 0;
    this.sLo.length = this.sHi.length = this.sMove.length = 0;
    this._rehash();
  };

  Position.prototype.fen = function () {
    var out = [], b = this.b;
    for (var r = 7; r >= 0; r--) {
      var s = '', empty = 0;
      for (var f = 0; f < 8; f++) {
        var p = b[r * 16 + f];
        if (!p) { empty++; continue; }
        if (empty) { s += empty; empty = 0; }
        var ch = PIECE_LETTER.charAt(p & 7);
        s += (p >> 3) ? ch.toLowerCase() : ch;
      }
      if (empty) s += empty;
      out.push(s);
    }
    var cs = (this.castle & 1 ? 'K' : '') + (this.castle & 2 ? 'Q' : '') + (this.castle & 4 ? 'k' : '') + (this.castle & 8 ? 'q' : '');
    return out.join('/') + ' ' + (this.side ? 'b' : 'w') + ' ' + (cs || '-') + ' ' + (this.ep >= 0 ? sqName(this.ep) : '-') + ' ' + this.half + ' ' + this.full;
  };

  // The en passant key only counts when a pawn of the side to move can actually take. That is what
  // the repetition rule means by "the same position", and it keeps the hash honest.
  Position.prototype._epFile = function () {
    var ep = this.ep;
    if (ep < 0) return -1;
    var b = this.b, pawn;
    if (this.side === 0) {
      pawn = 1;
      if ((!((ep - 15) & 0x88) && b[ep - 15] === pawn) || (!((ep - 17) & 0x88) && b[ep - 17] === pawn)) return ep & 7;
    } else {
      pawn = 9;
      if ((!((ep + 15) & 0x88) && b[ep + 15] === pawn) || (!((ep + 17) & 0x88) && b[ep + 17] === pawn)) return ep & 7;
    }
    return -1;
  };

  Position.prototype._rehash = function () {
    var lo = 0, hi = 0, b = this.b;
    for (var sq = 0; sq < 128; sq++) {
      if (sq & 0x88) continue;
      var p = b[sq];
      if (p) { lo ^= ZP_LO[p * 128 + sq]; hi ^= ZP_HI[p * 128 + sq]; }
    }
    lo ^= ZC_LO[this.castle]; hi ^= ZC_HI[this.castle];
    if (this.side) { lo ^= ZS_LO; hi ^= ZS_HI; }
    var f = this._epFile();
    if (f >= 0) { lo ^= ZE_LO[f]; hi ^= ZE_HI[f]; }
    this.hlo = lo; this.hhi = hi;
  };

  Position.prototype.attacked = function (sq, by) {
    var b = this.b, i, s, p, d;
    if (by === 0) {
      s = sq - 15; if (!(s & 0x88) && b[s] === 1) return true;
      s = sq - 17; if (!(s & 0x88) && b[s] === 1) return true;
    } else {
      s = sq + 15; if (!(s & 0x88) && b[s] === 9) return true;
      s = sq + 17; if (!(s & 0x88) && b[s] === 9) return true;
    }
    var kn = 2 | (by << 3), ki = 6 | (by << 3);
    for (i = 0; i < 8; i++) {
      s = sq + KNIGHT_D[i]; if (!(s & 0x88) && b[s] === kn) return true;
      s = sq + KING_D[i]; if (!(s & 0x88) && b[s] === ki) return true;
    }
    var bi = 3 | (by << 3), ro = 4 | (by << 3), qu = 5 | (by << 3);
    for (i = 0; i < 4; i++) {
      d = BISHOP_D[i]; s = sq + d;
      while (!(s & 0x88)) { p = b[s]; if (p) { if (p === bi || p === qu) return true; break; } s += d; }
      d = ROOK_D[i]; s = sq + d;
      while (!(s & 0x88)) { p = b[s]; if (p) { if (p === ro || p === qu) return true; break; } s += d; }
    }
    return false;
  };

  Position.prototype.inCheck = function () { return this.attacked(this.king[this.side], this.side ^ 1); };

  // Fills buf with pseudo-legal moves and returns how many. capsOnly gives captures and queen
  // promotions, which is what quiescence search wants. Legality is settled by make().
  Position.prototype.gen = function (buf, capsOnly) {
    var b = this.b, side = this.side, n = 0, r, f, sq, p, t, i, d, s, to, tp;
    for (r = 0; r < 8; r++) {
      for (f = 0; f < 8; f++) {
        sq = r * 16 + f;
        p = b[sq];
        if (!p || (p >> 3) !== side) continue;
        t = p & 7;
        if (t === PAWN) {
          var fwd = side === 0 ? 16 : -16, promoRank = side === 0 ? 6 : 1, startRank = side === 0 ? 1 : 6;
          to = sq + fwd;
          if (!b[to]) {
            if (r === promoRank) {
              buf[n++] = mk(sq, to, QUEEN, 0);
              if (!capsOnly) { buf[n++] = mk(sq, to, ROOK, 0); buf[n++] = mk(sq, to, BISHOP, 0); buf[n++] = mk(sq, to, KNIGHT, 0); }
            } else if (!capsOnly) {
              buf[n++] = mk(sq, to, 0, 0);
              if (r === startRank && !b[to + fwd]) buf[n++] = mk(sq, to + fwd, 0, F_DBL);
            }
          }
          for (i = -1; i <= 1; i += 2) {
            to = sq + fwd + i;
            if (to & 0x88) continue;
            tp = b[to];
            if (tp) {
              if ((tp >> 3) === side) continue;
              if (r === promoRank) {
                buf[n++] = mk(sq, to, QUEEN, F_CAP);
                if (!capsOnly) { buf[n++] = mk(sq, to, ROOK, F_CAP); buf[n++] = mk(sq, to, BISHOP, F_CAP); buf[n++] = mk(sq, to, KNIGHT, F_CAP); }
              } else buf[n++] = mk(sq, to, 0, F_CAP);
            } else if (to === this.ep) buf[n++] = mk(sq, to, 0, F_CAP | F_EP);
          }
        } else if (t === KNIGHT || t === KING) {
          var dirs = t === KNIGHT ? KNIGHT_D : KING_D;
          for (i = 0; i < 8; i++) {
            to = sq + dirs[i];
            if (to & 0x88) continue;
            tp = b[to];
            if (!tp) { if (!capsOnly) buf[n++] = mk(sq, to, 0, 0); }
            else if ((tp >> 3) !== side) buf[n++] = mk(sq, to, 0, F_CAP);
          }
        } else {
          var count = t === QUEEN ? 8 : 4;
          for (i = 0; i < count; i++) {
            d = t === QUEEN ? (i < 4 ? BISHOP_D[i] : ROOK_D[i - 4]) : (t === BISHOP ? BISHOP_D[i] : ROOK_D[i]);
            to = sq + d;
            while (!(to & 0x88)) {
              tp = b[to];
              if (!tp) { if (!capsOnly) buf[n++] = mk(sq, to, 0, 0); }
              else { if ((tp >> 3) !== side) buf[n++] = mk(sq, to, 0, F_CAP); break; }
              to += d;
            }
          }
        }
      }
    }
    if (!capsOnly) {
      var c = this.castle;
      if (side === 0) {
        if ((c & CR_WK) && !b[5] && !b[6] && !this.attacked(4, 1) && !this.attacked(5, 1) && !this.attacked(6, 1)) buf[n++] = mk(4, 6, 0, F_CASTLE);
        if ((c & CR_WQ) && !b[1] && !b[2] && !b[3] && !this.attacked(4, 1) && !this.attacked(3, 1) && !this.attacked(2, 1)) buf[n++] = mk(4, 2, 0, F_CASTLE);
      } else {
        if ((c & CR_BK) && !b[117] && !b[118] && !this.attacked(116, 0) && !this.attacked(117, 0) && !this.attacked(118, 0)) buf[n++] = mk(116, 118, 0, F_CASTLE);
        if ((c & CR_BQ) && !b[113] && !b[114] && !b[115] && !this.attacked(116, 0) && !this.attacked(115, 0) && !this.attacked(114, 0)) buf[n++] = mk(116, 114, 0, F_CASTLE);
      }
    }
    return n;
  };

  // Plays a pseudo-legal move. Returns false, with the board untouched, if it leaves the mover's
  // own king attacked.
  Position.prototype.make = function (m) {
    var b = this.b, from = m & 255, to = (m >> 8) & 255, promo = (m >> 16) & 15, fl = m >> 20;
    var side = this.side, piece = b[from], cap = b[to], n = this.ply, lo = this.hlo, hi = this.hhi, k;
    this.sLo[n] = lo; this.sHi[n] = hi; this.sCastle[n] = this.castle; this.sEp[n] = this.ep;
    this.sHalf[n] = this.half; this.sMove[n] = m;

    var ef = this._epFile();
    if (ef >= 0) { lo ^= ZE_LO[ef]; hi ^= ZE_HI[ef]; }
    lo ^= ZC_LO[this.castle]; hi ^= ZC_HI[this.castle];

    if (fl & F_EP) {
      var capSq = side === 0 ? to - 16 : to + 16;
      cap = b[capSq];
      b[capSq] = 0;
      k = cap * 128 + capSq; lo ^= ZP_LO[k]; hi ^= ZP_HI[k];
    } else if (cap) {
      k = cap * 128 + to; lo ^= ZP_LO[k]; hi ^= ZP_HI[k];
    }
    this.sCap[n] = cap;

    b[from] = 0;
    k = piece * 128 + from; lo ^= ZP_LO[k]; hi ^= ZP_HI[k];
    var np = promo ? (promo | (side << 3)) : piece;
    b[to] = np;
    k = np * 128 + to; lo ^= ZP_LO[k]; hi ^= ZP_HI[k];

    if (fl & F_CASTLE) {
      var rf, rt, rook = 4 | (side << 3);
      if (to > from) { rf = to + 1; rt = to - 1; } else { rf = to - 2; rt = to + 1; }
      b[rf] = 0; b[rt] = rook;
      k = rook * 128 + rf; lo ^= ZP_LO[k]; hi ^= ZP_HI[k];
      k = rook * 128 + rt; lo ^= ZP_LO[k]; hi ^= ZP_HI[k];
    }
    if ((piece & 7) === KING) this.king[side] = to;

    this.castle &= CASTLE_MASK[from] & CASTLE_MASK[to];
    lo ^= ZC_LO[this.castle]; hi ^= ZC_HI[this.castle];

    this.ep = (fl & F_DBL) ? (from + to) >> 1 : -1;
    this.half = ((piece & 7) === PAWN || cap) ? 0 : this.half + 1;
    if (side === 1) this.full++;
    this.side = side ^ 1;
    lo ^= ZS_LO; hi ^= ZS_HI;
    ef = this._epFile();
    if (ef >= 0) { lo ^= ZE_LO[ef]; hi ^= ZE_HI[ef]; }
    this.hlo = lo; this.hhi = hi;
    this.ply = n + 1;

    if (this.attacked(this.king[side], side ^ 1)) { this.unmake(); return false; }
    return true;
  };

  Position.prototype.unmake = function () {
    var n = --this.ply, m = this.sMove[n], b = this.b;
    var from = m & 255, to = (m >> 8) & 255, promo = (m >> 16) & 15, fl = m >> 20;
    var side = this.side ^ 1, cap = this.sCap[n];
    this.side = side;
    var piece = promo ? (PAWN | (side << 3)) : b[to];
    b[from] = piece;
    if (fl & F_EP) {
      b[to] = 0;
      b[side === 0 ? to - 16 : to + 16] = cap;
    } else b[to] = cap;
    if (fl & F_CASTLE) {
      var rf, rt, rook = 4 | (side << 3);
      if (to > from) { rf = to + 1; rt = to - 1; } else { rf = to - 2; rt = to + 1; }
      b[rt] = 0; b[rf] = rook;
    }
    if ((piece & 7) === KING) this.king[side] = from;
    this.castle = this.sCastle[n]; this.ep = this.sEp[n]; this.half = this.sHalf[n];
    this.hlo = this.sLo[n]; this.hhi = this.sHi[n];
    if (side === 1) this.full--;
  };

  Position.prototype.legalMoves = function () {
    var buf = this._bufs[0] || (this._bufs[0] = new Int32Array(256));
    var n = this.gen(buf, false), out = [];
    for (var i = 0; i < n; i++) {
      var m = buf[i];
      if (this.make(m)) { out.push(m); this.unmake(); }
    }
    return out;
  };

  Position.prototype.perft = function (depth) {
    if (depth === 0) return 1;
    var buf = this._bufs[depth] || (this._bufs[depth] = new Int32Array(256));
    var n = this.gen(buf, false), count = 0;
    for (var i = 0; i < n; i++) {
      if (this.make(buf[i])) {
        count += depth === 1 ? 1 : this.perft(depth - 1);
        this.unmake();
      }
    }
    return count;
  };

  // Moves per root move, for finding where two generators disagree.
  Position.prototype.divide = function (depth) {
    var out = {}, list = this.legalMoves();
    for (var i = 0; i < list.length; i++) {
      this.make(list[i]);
      out[moveUci(list[i])] = depth <= 1 ? 1 : this.perft(depth - 1);
      this.unmake();
    }
    return out;
  };

  // How many times the current position has occurred, itself included. Only positions since the last
  // pawn move or capture can repeat, which is what `half` counts.
  Position.prototype.repetitions = function () {
    var count = 1, lo = this.hlo, hi = this.hhi;
    for (var k = this.ply - 2; k >= 0 && k >= this.ply - this.half; k -= 2) {
      if (this.sLo[k] === lo && this.sHi[k] === hi) count++;
    }
    return count;
  };

  Position.prototype.insufficientMaterial = function () {
    var b = this.b, minors = 0, bishopColours = 0, knights = 0;
    for (var sq = 0; sq < 128; sq++) {
      if (sq & 0x88) continue;
      var t = b[sq] & 7;
      if (!t || t === KING) continue;
      if (t === PAWN || t === ROOK || t === QUEEN) return false;
      minors++;
      if (t === KNIGHT) knights++;
      else bishopColours |= 1 << (((sq >> 4) + (sq & 7)) & 1);
    }
    if (minors <= 1) return true;
    // Only bishops, all on one colour of square: no mate is possible whoever owns them.
    return knights === 0 && bishopColours !== 3;
  };

  Position.prototype.clone = function () {
    var p = new Position();
    p.setFen(this.fen());
    return p;
  };

  /* ---------- Game: a Position plus the move record, SAN and the result ---------- */

  function Game() {
    this.pos = new Position();
    this.start = START_FEN;
    this.rec = [];
  }
  Game.prototype.reset = function (fen) { this.start = fen || START_FEN; this.pos.setFen(this.start); this.rec = []; };
  Game.prototype.legal = function () { return this.pos.legalMoves(); };

  Game.prototype.findMove = function (from, to, promo) {
    var list = this.legal();
    for (var i = 0; i < list.length; i++) {
      var m = list[i];
      if (moveFrom(m) === from && moveTo(m) === to && (movePromo(m) || 0) === (promo || 0)) return m;
    }
    return 0;
  };

  Game.prototype.parseUci = function (s) {
    if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(s)) return 0;
    var pr = s.length === 5 ? PIECE_LETTER.indexOf(s.charAt(4).toUpperCase()) : 0;
    return this.findMove(parseSq(s.substr(0, 2)), parseSq(s.substr(2, 2)), pr);
  };

  // Standard algebraic notation for a legal move in the current position.
  Game.prototype.san = function (m) {
    var pos = this.pos, b = pos.b, from = moveFrom(m), to = moveTo(m), fl = moveFlags(m), promo = movePromo(m);
    var piece = b[from] & 7, s;
    if (fl & F_CASTLE) s = to > from ? 'O-O' : 'O-O-O';
    else {
      s = '';
      var capture = (fl & F_CAP) !== 0;
      if (piece === PAWN) {
        if (capture) s += 'abcdefgh'.charAt(from & 7);
      } else {
        s += PIECE_LETTER.charAt(piece);
        var list = this.legal(), sameFile = false, sameRank = false, other = false;
        for (var i = 0; i < list.length; i++) {
          var o = list[i];
          if (o === m || moveTo(o) !== to || moveFrom(o) === from || (b[moveFrom(o)] & 7) !== piece) continue;
          other = true;
          if ((moveFrom(o) & 7) === (from & 7)) sameFile = true;
          if ((moveFrom(o) >> 4) === (from >> 4)) sameRank = true;
        }
        if (other) {
          if (!sameFile) s += 'abcdefgh'.charAt(from & 7);
          else if (!sameRank) s += String((from >> 4) + 1);
          else s += sqName(from);
        }
      }
      if (capture) s += 'x';
      s += sqName(to);
      if (promo) s += '=' + PIECE_LETTER.charAt(promo);
    }
    pos.make(m);
    if (pos.inCheck()) s += pos.legalMoves().length ? '+' : '#';
    pos.unmake();
    return s;
  };

  Game.prototype.play = function (m) {
    var pos = this.pos, b = pos.b, from = moveFrom(m);
    var san = this.san(m);
    var rec = { move: m, san: san, uci: moveUci(m), piece: b[from] & 7, colour: pos.side, captured: 0, fenBefore: null };
    pos.make(m);
    rec.captured = pos.sCap[pos.ply - 1] & 7;
    this.rec.push(rec);
    return rec;
  };

  Game.prototype.undo = function () {
    if (!this.rec.length) return null;
    this.pos.unmake();
    return this.rec.pop();
  };

  // { over, kind, winner, check }. kind is mate, stalemate, material, fifty or repetition.
  Game.prototype.status = function () {
    var pos = this.pos, check = pos.inCheck();
    if (!pos.legalMoves().length) {
      return check ? { over: true, kind: 'mate', winner: pos.side ^ 1, check: true } : { over: true, kind: 'stalemate', winner: -1, check: false };
    }
    if (pos.insufficientMaterial()) return { over: true, kind: 'material', winner: -1, check: check };
    if (pos.half >= 100) return { over: true, kind: 'fifty', winner: -1, check: check };
    if (pos.repetitions() >= 3) return { over: true, kind: 'repetition', winner: -1, check: check };
    return { over: false, kind: '', winner: -1, check: check };
  };

  var rules = {
    START_FEN: START_FEN,
    Position: Position, Game: Game,
    sqName: sqName, parseSq: parseSq, moveUci: moveUci,
    moveFrom: moveFrom, moveTo: moveTo, movePromo: movePromo, moveFlags: moveFlags,
    PAWN: PAWN, KNIGHT: KNIGHT, BISHOP: BISHOP, ROOK: ROOK, QUEEN: QUEEN, KING: KING,
    F_CAP: F_CAP, F_EP: F_EP, F_DBL: F_DBL, F_CASTLE: F_CASTLE,
    PIECE_NAME: PIECE_NAME, PIECE_LETTER: PIECE_LETTER
  };

  /* =====================================================================================
     UI. Only runs where there is a document. Everything is scoped with g-chess-.
     ===================================================================================== */

  if (typeof document !== 'undefined' && typeof window !== 'undefined') {
    // Captured at load: document.currentScript is null later, and the page's own folder is not ours.
    var SCRIPT_SRC = (document.currentScript && document.currentScript.src) || '';
    var BASE_URL = SCRIPT_SRC ? new URL('.', SCRIPT_SRC).href : '';

    var LICHESS_URL = 'https://lichess.org/?user=Crimsy_Bot#friend';
    var LEVEL_IDS = ['easy', 'medium', 'hard'];
    var LEVEL_LABEL = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };
    var VALUES = [0, 1, 3, 3, 5, 9, 0];
    var COLOUR_NAME = ['White', 'Black'];
    var MIN_THINK_MS = 350;   // a reply that lands instantly feels like a glitch, not a thought

    window.PortfolioGames = window.PortfolioGames || {};

    var h = function (tag, cls, text) {
      var n = document.createElement(tag);
      if (cls) n.className = cls;
      if (text != null) n.textContent = text;
      return n;
    };
    var reducedMotion = function () { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); };
    var store = function (key, val) {
      try {
        if (val === undefined) return window.localStorage.getItem('g-chess-' + key);
        window.localStorage.setItem('g-chess-' + key, val);
      } catch (e) { /* private window or blocked storage: the game still works */ }
      return null;
    };

    function ensureStylesheet() {
      if (!SCRIPT_SRC) return;
      var href = new URL('chess.css', BASE_URL).href;
      var links = document.querySelectorAll('link[rel="stylesheet"]');
      for (var i = 0; i < links.length; i++) if (links[i].href === href) return;
      var l = document.createElement('link');
      l.rel = 'stylesheet';
      l.href = href;
      document.head.appendChild(l);
    }

    /* ---------- original piece drawings (45 x 45 box, shared by <use>) ---------- */

    var BASE = '<rect class="g-chess-sh" x="11" y="33" width="23" height="5" rx="2"/>';
    var SHAPES = {
      1: '<circle class="g-chess-sh" cx="22.5" cy="13.5" r="5.6"/>' +
         '<path class="g-chess-sh" d="M17.6 19.6h9.8c.2 4 3.8 6.4 4.8 13.4H12.8c1-7 4.6-9.4 4.8-13.4z"/>' + BASE,
      2: '<path class="g-chess-sh" d="M13.5 33.5c0-6.5 2-10.5 6.5-13.6l-5.2 2.6c-2.4 1.2-4.4-.2-4.4-2.5 0-2 1.6-3.4 3.2-5.2 1.6-1.8 2.6-3.4 2.8-6.3l.2-3.7 3.4 3c3-1.7 6.2-1.7 8.6-.4 5.2 2.8 7.4 9.4 7.4 17.6 0 3.2.1 7.1.1 9.3z"/>' +
         '<circle class="g-chess-fl" cx="19.8" cy="13.6" r="1.35"/>' +
         '<path class="g-chess-dt" d="M25 15.5c3 1.6 5.2 6 5.6 11.5M13.5 20.6l2.6-.3"/>' + BASE,
      3: '<circle class="g-chess-sh" cx="22.5" cy="7.3" r="2.6"/>' +
         '<path class="g-chess-sh" d="M22.5 9.6c4.8 0 8.2 3.8 8.2 8.6 0 3.2-1.8 5.6-3.8 7.4 1.8 2.4 3.6 3.8 4.2 7.4H13.9c.6-3.6 2.4-5 4.2-7.4-2-1.8-3.8-4.2-3.8-7.4 0-4.8 3.4-8.6 8.2-8.6z"/>' +
         '<path class="g-chess-dt" d="M19 15.5l7 7M18 29h9"/>' + BASE,
      4: '<path class="g-chess-sh" d="M15.4 33.4l1-13.4h12.2l1 13.4z"/>' +
         '<path class="g-chess-sh" d="M12.6 20.2V9.6h4.4v3.4h3.6V9.6h3.8v3.4h3.6V9.6h4.4v10.6z"/>' + BASE,
      5: '<path class="g-chess-sh" d="M10.8 14.4l3.2 15 2.6-15.6 3 14.8 2.9-17.2 2.9 17.2 3-14.8 2.6 15.6 3.2-15-1.6 19.4H12.4z"/>' +
         '<circle class="g-chess-sh" cx="10.6" cy="13.2" r="2.2"/><circle class="g-chess-sh" cx="16.6" cy="11.6" r="2.2"/><circle class="g-chess-sh" cx="22.5" cy="9.6" r="2.2"/>' +
         '<circle class="g-chess-sh" cx="28.4" cy="11.6" r="2.2"/><circle class="g-chess-sh" cx="34.4" cy="13.2" r="2.2"/>' + BASE,
      6: '<path class="g-chess-sh" d="M22.5 17.4c-6.4 0-10.6 4-10.2 9.6l.7 6.4h19l.7-6.4c.4-5.6-3.8-9.6-10.2-9.6z"/>' +
         '<path class="g-chess-dt" d="M13.4 28.6c5.6-2.2 12.6-2.2 18.2 0"/>' +
         '<rect class="g-chess-sh" x="20.7" y="3.6" width="3.6" height="13.6" rx="1"/><rect class="g-chess-sh" x="17" y="7.4" width="11" height="3.6" rx="1"/>' + BASE
    };

    var CENTRE = { 1: '0 -0.45', 2: '-0.75 1.1', 3: '0 1.15', 4: '0 -1.3', 5: '0 -0.2', 6: '0 1.7' };
    var defsAdded = false;
    function ensureSymbols() {
      if (defsAdded || document.getElementById('g-chess-symbols')) { defsAdded = true; return; }
      var s = '<svg id="g-chess-symbols" class="g-chess-defs" width="0" height="0" aria-hidden="true" focusable="false"><defs>';
      // Each drawing is shifted so the middle of its visible bounding box (stroke included, measured with
      // getBBox) sits on the middle of the symbol, which is the middle of the square. Pawns, rooks and
      // kings are different heights, so one shared offset left some of them high or low.
      for (var t = 1; t <= 6; t++) s += '<symbol id="g-chess-sym-' + t + '" viewBox="-0.5 -0.5 46 46"><g transform="translate(' + CENTRE[t] + ')">' + SHAPES[t] + '</g></symbol>';
      s += '</defs></svg>';
      var holder = document.createElement('div');
      holder.innerHTML = s;
      document.body.appendChild(holder.firstChild);
      defsAdded = true;
    }
    // The outer box is 0 0 46 46 because <use> puts the symbol's viewport at the origin with a width of 100%,
    // which is 46 units here. The symbol's own viewBox (-0.5 -0.5 46 46) does the centring, so the two must differ.
    function pieceSvg(piece, cls) {
      return '<svg class="g-chess-pc g-chess-pc--' + ((piece >> 3) ? 'b' : 'w') + (cls ? ' ' + cls : '') + '" viewBox="0 0 46 46" aria-hidden="true" focusable="false"><use href="#g-chess-sym-' + (piece & 7) + '"/></svg>';
    }

    /* ---------- words for the screen reader ---------- */

    function sentenceFor(rec, status) {
      var m = rec.move, from = moveFrom(m), to = moveTo(m), fl = moveFlags(m);
      var who = COLOUR_NAME[rec.colour];
      var s;
      if (fl & F_CASTLE) s = who + ' castles ' + (to > from ? 'kingside' : 'queenside');
      else {
        s = who + ' ' + PIECE_NAME[rec.piece] + ' from ' + sqName(from) + ' to ' + sqName(to);
        if (rec.captured) s += ', takes ' + PIECE_NAME[rec.captured];
        if (movePromo(m)) s += ', becomes a ' + PIECE_NAME[movePromo(m)];
      }
      if (status.kind === 'mate') s += ', checkmate';
      else if (status.check) s += ', check';
      return s + '.';
    }

    /* ---------- the game ---------- */

    // options (for the demo page and tests only): startFen, human (0 White, 1 Black).
    function mount(host, options) {
      options = options || {};
      var startFen = options.startFen || START_FEN;
      ensureStylesheet();
      ensureSymbols();

      var game = new Game();
      game.reset(startFen);
      var playGame = game, replayGame = new Game(), replayData = null, replayState = '', autoTimer = 0;
      var st = {
        mode: 'play',        // 'play' (against the engine) or 'replay' (a real game)
        phase: 'setup',      // in play mode: 'setup' (choose level and side) or 'play'
        rIndex: 0,           // replay: how many plies are on the board
        playOrient: 0,       // the play board's side, restored when leaving replay
        pick: 0,             // side chosen on the setup screen
        human: 0,            // colour the person plays
        orient: 0,           // colour at the bottom of the screen
        level: LEVEL_IDS.indexOf(store('level')) >= 0 ? store('level') : 'medium',
        sel: -1,
        targets: {},         // to-square -> [moves] for the selected piece
        focus: 4,
        last: null,          // { from, to } of the latest move
        result: null,        // { text, kind } once the game is over
        resigned: false,
        thinking: false,
        depth: 0,
        token: 0,
        promo: null,
        drag: null,
        confirm: '',
        confirmTimer: 0,
        legal: [],
        status: null,
        engineBroken: false
      };
      var worker = null, replyTimer = 0, dead = false;

      /* ----- DOM ----- */

      var root = h('div', 'g-chess');
      root.setAttribute('role', 'region');
      root.setAttribute('aria-label', 'Chess game against a small engine');
      if (reducedMotion()) root.classList.add('g-chess--still');

      var live = h('div', 'g-chess-sr');
      live.setAttribute('aria-live', 'polite');
      live.setAttribute('aria-atomic', 'true');
      var hint = h('p', 'g-chess-sr', 'Arrow keys move around the board. Enter or Space picks up a piece, then Enter or Space on a marked square puts it down. Escape cancels. In a replay, left and right arrows step through the game, and Space plays or pauses.');
      hint.id = 'g-chess-hint-' + Math.random().toString(36).slice(2, 7);

      var main = h('div', 'g-chess-main');
      var left = h('div', 'g-chess-left');
      var stripTop = makeStrip();
      var stripBottom = makeStrip();
      var wrap = h('div', 'g-chess-boardwrap');
      var board = h('div', 'g-chess-board');
      board.setAttribute('role', 'group');
      board.setAttribute('aria-label', 'Chess board');
      board.setAttribute('aria-describedby', hint.id);
      var sqEls = [];     // visual order, 64 buttons
      var bySq = {};      // 0x88 square -> button
      for (var i = 0; i < 64; i++) {
        var b = h('button', 'g-chess-sq');
        b.type = 'button';
        b.tabIndex = -1;
        b.innerHTML = '<span class="g-chess-co g-chess-co--file" aria-hidden="true"></span><span class="g-chess-co g-chess-co--rank" aria-hidden="true"></span><span class="g-chess-mark" aria-hidden="true"></span><span class="g-chess-slot"></span>';
        sqEls.push(b);
        board.appendChild(b);
      }
      var ghost = h('div', 'g-chess-ghost');
      ghost.hidden = true;
      var promoEl = h('div', 'g-chess-promo');
      promoEl.setAttribute('role', 'dialog');
      promoEl.setAttribute('aria-label', 'Choose a piece for the pawn');
      promoEl.hidden = true;
      wrap.appendChild(board);
      wrap.appendChild(ghost);
      wrap.appendChild(promoEl);
      left.appendChild(stripTop.el);
      left.appendChild(wrap);
      left.appendChild(stripBottom.el);

      var side = h('div', 'g-chess-side');
      function seg(label) {
        var el = h('div', 'k-seg');
        el.setAttribute('role', 'group');
        el.setAttribute('aria-label', label);
        return el;
      }
      function segBtn(label, fn) {
        var bt = h('button', null, label);
        bt.type = 'button';
        bt.dataset.label = label;
        bt.addEventListener('click', fn);
        return bt;
      }
      function field(label, control) {
        var f = h('div', 'g-chess-field');
        f.appendChild(h('span', 'k-label', label));
        f.appendChild(control);
        return f;
      }
      // Two modes: play the engine, or replay a real game the real bot played. Same board, same panel.
      var modeSeg = seg('Mode');
      var modeBtns = {
        play: segBtn('Play', function () { setMode('play'); }),
        replay: segBtn('Replay', function () { setMode('replay'); })
      };
      modeSeg.appendChild(modeBtns.play); modeSeg.appendChild(modeBtns.replay);
      var titleEl = h('h4', 'k-h g-chess-title');
      var statusEl = h('p', 'g-chess-status');   // the engine's one line: whose move, check, the result

      // Setup is its own state: two small segmented strips and one clear Play button. Once the game
      // starts this block is hidden and the level moves into the engine strip.
      var setupEl = h('div', 'g-chess-setup');
      var levelSeg = seg('Level');
      var levelBtns = {};
      LEVEL_IDS.forEach(function (id) {
        levelBtns[id] = segBtn(LEVEL_LABEL[id], function () { setLevel(id); });
        levelSeg.appendChild(levelBtns[id]);
      });
      var sideSeg = seg('Play as');
      var sideBtns = [];
      [['White', 0], ['Black', 1]].forEach(function (p) {
        sideBtns[p[1]] = segBtn(p[0], function () { pickSide(p[1]); });
        sideSeg.appendChild(sideBtns[p[1]]);
      });
      var btnPlay = button('Play', startGame);
      btnPlay.className = 'k-btn k-btn--primary g-chess-play';
      setupEl.appendChild(field('Level', levelSeg));
      setupEl.appendChild(field('Play as', sideSeg));
      setupEl.appendChild(btnPlay);

      // Playing: the move list takes the middle, the actions sit in one fixed row under it.
      var movesEl = h('ol', 'g-chess-moves k-num');
      movesEl.setAttribute('aria-label', 'Moves');
      var rowAct = h('div', 'g-chess-acts');
      var btnUndo = act('Undo', 'Take back your last move', 'M5.5 3.5L2.5 6.5l3 3M2.5 6.5h6.2a3.3 3.3 0 010 6.6H5', undo);
      var btnFlip = act('Flip', 'Flip the board', 'M5 13V3M5 3L2.6 5.4M5 3l2.4 2.4M11 3v10M11 13l-2.4-2.4M11 13l2.4-2.4', flipBoard);
      var btnResign = act('Resign', 'Resign the game', 'M4 14V2M4 3h8l-2 3 2 3H4', resign, 'resign');
      var btnNew = act('New', 'New game', 'M8 3v10M3 8h10', toSetup, 'new');
      rowAct.appendChild(btnUndo); rowAct.appendChild(btnFlip); rowAct.appendChild(btnResign); rowAct.appendChild(btnNew);

      // Replaying: what it is, a link to the real game, and previous, play, next, flip.
      var infoEl = h('div', 'g-chess-info');
      var infoP = h('p', 'k-small', 'A real game the bot played on Lichess. Not this engine.');
      var infoWho = h('p', 'k-small');
      var infoA = h('a', 'g-chess-link', 'Open this game on Lichess');
      infoA.target = '_blank';
      infoA.rel = 'noopener';
      infoA.href = LICHESS_URL;
      infoEl.appendChild(infoP); infoEl.appendChild(infoWho); infoEl.appendChild(infoA);
      var rowRep = h('div', 'g-chess-acts g-chess-acts--replay');
      var btnPrev = act('Back', 'Previous move', 'M10.5 3L5 8l5.5 5', function () { rStep(-1); });
      btnPrev.className = 'k-chip g-chess-act';
      var btnAuto = h('button', 'k-btn k-btn--primary g-chess-auto');
      btnAuto.type = 'button';
      btnAuto.addEventListener('click', toggleAuto);
      var btnNext = act('Next', 'Next move', 'M5.5 3L11 8l-5.5 5', function () { rStep(1); });
      var btnFlip2 = act('Flip', 'Flip the board', 'M5 13V3M5 3L2.6 5.4M5 3l2.4 2.4M11 3v10M11 13l-2.4-2.4M11 13l2.4-2.4', flipBoard);
      rowRep.appendChild(btnPrev); rowRep.appendChild(btnAuto); rowRep.appendChild(btnNext); rowRep.appendChild(btnFlip2);
      var note = h('div', 'g-chess-note');
      var noteP = h('p', null);
      var noteB = h('strong', null, 'Not ChessBot. ');
      noteP.appendChild(noteB);
      noteP.appendChild(document.createTextNode('This is a small JavaScript engine built on the same ideas, so you can play here. The real bot plays on Lichess.'));
      var noteA = h('a', 'g-chess-link', 'Challenge the real bot on Lichess');
      noteA.href = LICHESS_URL;
      noteA.target = '_blank';
      noteA.rel = 'noopener';
      var noteOff = h('span', 'g-chess-off', 'It may be offline.');
      var noteLine = h('p', 'g-chess-line');
      noteLine.appendChild(noteA); noteLine.appendChild(noteOff);
      note.appendChild(noteP); note.appendChild(noteLine);
      side.appendChild(modeSeg);
      side.appendChild(titleEl);
      side.appendChild(statusEl);
      side.appendChild(setupEl);
      side.appendChild(infoEl);
      side.appendChild(movesEl);
      side.appendChild(rowAct);
      side.appendChild(rowRep);
      side.appendChild(note);

      main.appendChild(left);
      main.appendChild(side);
      root.appendChild(live);
      root.appendChild(hint);
      root.appendChild(main);
      host.appendChild(root);

      function button(label, fn, key) {
        var bt = h('button', 'k-btn', label);
        bt.type = 'button';
        bt.dataset.label = label;
        if (key) bt.dataset.key = key;
        bt.addEventListener('click', fn);
        return bt;
      }
      // An icon-first action button: the icon is aria-hidden, the tiny label and the title are the name.
      function act(label, title, path, fn, key) {
        var bt = h('button', 'k-chip g-chess-act');
        bt.type = 'button';
        bt.dataset.label = label;
        bt.title = title;
        bt.setAttribute('aria-label', title);
        if (key) bt.dataset.key = key;
        bt.innerHTML = '<svg class="g-chess-ico" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="' + path + '"/></svg><span class="g-chess-lbl"></span>';
        bt.lastChild.textContent = label;
        bt.addEventListener('click', fn);
        return bt;
      }
      // A player strip sits on the board's edge and is as wide as the board: badge, name, taken pieces.
      function makeStrip() {
        var el = h('div', 'g-chess-strip');
        el.setAttribute('role', 'group');
        var badge = h('span', 'g-chess-badge');
        badge.setAttribute('aria-hidden', 'true');
        var name = h('span', 'g-chess-name');
        var lvl = h('span', 'g-chess-lvl');
        var sw = h('span', 'g-chess-sw');
        sw.setAttribute('aria-hidden', 'true');
        var caps = h('span', 'g-chess-caplist');
        var adv = h('span', 'g-chess-adv');
        var who = h('span', 'g-chess-who');
        who.appendChild(name); who.appendChild(lvl);
        el.appendChild(badge); el.appendChild(who); el.appendChild(sw); el.appendChild(caps); el.appendChild(adv);
        return { el: el, badge: badge, name: name, lvl: lvl, sw: sw, caps: caps, adv: adv };
      }
      function setLabel(bt, text) { (bt.querySelector('.g-chess-lbl') || bt).textContent = text; }
      function flipBoard() { st.orient ^= 1; layoutBoard(); render(); }

      /* ----- helpers ----- */

      function pos() { return game.pos; }
      function humanTurn() { return pos().side === st.human; }
      function me() { return st.phase === 'setup' ? st.pick : st.human; }
      function canMove() { return st.mode === 'play' && st.phase === 'play' && !st.result && !st.thinking && humanTurn() && !st.promo && !st.engineBroken; }
      function announce(text) {
        live.textContent = '';
        setTimeout(function () { if (!dead) live.textContent = text; }, 30);
      }
      function squareOfVisual(i) {
        var row = i >> 3, col = i & 7;
        return st.orient === 0 ? (7 - row) * 16 + col : row * 16 + (7 - col);
      }
      function visualOfSquare(sq) {
        var rank = sq >> 4, file = sq & 7;
        return st.orient === 0 ? (7 - rank) * 8 + file : rank * 8 + (7 - file);
      }
      function pieceName(p) { return COLOUR_NAME[p >> 3].toLowerCase() + ' ' + PIECE_NAME[p & 7]; }

      // Puts the 64 buttons in visual order for the current side, and the coordinate labels with them.
      function layoutBoard() {
        for (var i = 0; i < 64; i++) {
          var sq = squareOfVisual(i), el = sqEls[i];
          bySq[sq] = el;
          el.dataset.sq = sq;
          el.classList.toggle('g-chess-sq--light', ((sq >> 4) + (sq & 7)) % 2 === 1);
          el.classList.toggle('g-chess-sq--dark', ((sq >> 4) + (sq & 7)) % 2 === 0);
          el.querySelector('.g-chess-co--file').textContent = (i >> 3) === 7 ? 'abcdefgh'.charAt(sq & 7) : '';
          el.querySelector('.g-chess-co--rank').textContent = (i & 7) === 0 ? String((sq >> 4) + 1) : '';
        }
      }

      function setFocus(sq, doFocus) {
        st.focus = sq;
        for (var i = 0; i < 64; i++) sqEls[i].tabIndex = -1;
        bySq[sq].tabIndex = 0;
        if (doFocus) bySq[sq].focus({ preventScroll: true });
      }

      /* ----- selection and moves ----- */

      function clearSel() { st.sel = -1; st.targets = {}; }

      function select(sq) {
        st.sel = sq;
        st.targets = {};
        for (var i = 0; i < st.legal.length; i++) {
          var m = st.legal[i];
          if (moveFrom(m) !== sq) continue;
          var to = moveTo(m);
          (st.targets[to] = st.targets[to] || []).push(m);
        }
        var n = Object.keys(st.targets).length;
        if (!n) { st.sel = -1; announce('That piece has no moves.'); return; }
        var names = Object.keys(st.targets).map(function (t) { return sqName(+t); });
        announce('Picked up ' + pieceName(pos().b[sq]) + ' on ' + sqName(sq) + '. ' + n + (n === 1 ? ' move: ' : ' moves: ') + names.join(', ') + '.');
      }

      // Click, tap, or Enter on a square.
      function activate(sq) {
        if (!canMove()) return;
        if (st.sel >= 0 && st.targets[sq]) { tryMove(st.sel, sq, false); return; }
        if (sq === st.sel) { clearSel(); render(); announce('Put it back.'); return; }
        var p = pos().b[sq];
        if (p && (p >> 3) === st.human) select(sq); else clearSel();
        render();
      }

      function tryMove(from, to, dragged) {
        var list = st.targets[to] || [];
        if (!list.length) return false;
        if (list.length > 1) { openPromo(from, to, list); return true; }
        commit(list[0], dragged);
        return true;
      }

      function commit(m, noSlide) {
        var from = moveFrom(m), to = moveTo(m);
        var rec = game.play(m);
        st.last = { from: from, to: to };
        clearSel();
        st.legal = game.legal();
        st.status = game.status();
        afterMove(rec, from, to, noSlide);
      }

      function afterMove(rec, from, to, noSlide) {
        var s = st.status;
        if (s.over) st.result = resultFor(s);
        var sentence = sentenceFor(rec, s);
        if (rec.colour !== st.human) sentence = 'Engine: ' + sentence;
        if (st.result) sentence += ' ' + st.result.text;
        announce(sentence);
        render(noSlide ? null : { from: from, to: to });
        if (!st.result && pos().side !== st.human) startEngine();
      }

      function resultFor(s) {
        if (s.kind === 'mate') return { kind: 'mate', text: s.winner === st.human ? 'Checkmate. You win.' : 'Checkmate. You lose.' };
        if (s.kind === 'stalemate') return { kind: 'draw', text: 'Stalemate. It is a draw.' };
        if (s.kind === 'material') return { kind: 'draw', text: 'Draw. Not enough pieces left to mate.' };
        if (s.kind === 'fifty') return { kind: 'draw', text: 'Draw. Fifty moves with no capture or pawn move.' };
        return { kind: 'draw', text: 'Draw. The same position came up three times.' };
      }

      /* ----- promotion picker ----- */

      function openPromo(from, to, list) {
        st.promo = { from: from, to: to, list: list, returnFocus: st.focus };
        promoEl.innerHTML = '';
        var order = [QUEEN, ROOK, BISHOP, KNIGHT];
        order.forEach(function (t) {
          var m = null;
          for (var i = 0; i < list.length; i++) if (movePromo(list[i]) === t) m = list[i];
          if (!m) return;
          var pb = h('button', 'k-btn g-chess-pbtn');
          pb.type = 'button';
          pb.setAttribute('aria-label', PIECE_NAME[t]);
          pb.dataset.piece = t;
          pb.innerHTML = pieceSvg(t | (st.human << 3)) + '<span>' + PIECE_NAME[t] + '</span>';
          pb.addEventListener('click', function () { choosePromo(m); });
          promoEl.appendChild(pb);
        });
        var cancel = h('button', 'k-btn g-chess-pcancel', 'Cancel');
        cancel.type = 'button';
        cancel.addEventListener('click', closePromo);
        promoEl.appendChild(cancel);
        promoEl.hidden = false;
        wrap.classList.add('g-chess-boardwrap--modal');
        announce('Choose a piece: queen, rook, bishop or knight.');
        promoEl.querySelector('button').focus();
        render();
      }
      function choosePromo(m) {
        closePromo(true);
        commit(m, false);
      }
      function closePromo(chosen) {
        if (!st.promo) return;
        var back = st.promo.returnFocus;
        promoEl.hidden = true;
        wrap.classList.remove('g-chess-boardwrap--modal');
        st.promo = null;
        if (chosen !== true) { render(); setFocus(back, true); }
      }
      promoEl.addEventListener('keydown', function (e) {
        var k = e.key;
        if (k === 'Escape') { e.preventDefault(); e.stopPropagation(); closePromo(); return; }
        var map = { q: QUEEN, r: ROOK, b: BISHOP, n: KNIGHT };
        var t = map[String(k).toLowerCase()];
        if (t && st.promo) {
          for (var i = 0; i < st.promo.list.length; i++) if (movePromo(st.promo.list[i]) === t) { e.preventDefault(); choosePromo(st.promo.list[i]); return; }
        }
        if (k === 'Tab') {
          var items = promoEl.querySelectorAll('button');
          var first = items[0], last = items[items.length - 1];
          if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
          else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
        }
      });

      /* ----- engine ----- */

      function startWorker() {
        if (worker || st.engineBroken) return worker;
        try {
          worker = new Worker(new URL('worker.js', BASE_URL || document.baseURI).href);
        } catch (e) {
          engineFailed();
          return null;
        }
        worker.onmessage = function (e) {
          var d = e.data;
          if (dead || !d || d.id !== st.token) return;
          if (d.type === 'info') { st.depth = d.depth; renderStatus(); }
          else if (d.type === 'move') reply(d);
          else if (d.type === 'error') engineFailed();
        };
        worker.onerror = function () { engineFailed(); };
        return worker;
      }

      function engineFailed() {
        st.engineBroken = true;
        st.thinking = false;
        if (worker) { try { worker.terminate(); } catch (e) { /* already gone */ } worker = null; }
        render();
        announce('The engine did not start. Reload the page to try again.');
      }

      function startEngine() {
        var w = startWorker();
        if (!w) return;
        st.thinking = true;
        st.depth = 0;
        var id = ++st.token;
        st.sentAt = performance.now();
        render();
        w.postMessage({ type: 'search', id: id, fen: startFen, moves: game.rec.map(function (r) { return r.uci; }), level: st.level });
      }

      // Throwing the worker away is the only way to stop a search that is mid-flight, and a new one is cheap.
      function cancelEngine() {
        st.token++;
        st.thinking = false;
        clearTimeout(replyTimer);
        if (worker) { worker.terminate(); worker = null; }
      }

      function reply(d) {
        var wait = Math.max(0, MIN_THINK_MS - (performance.now() - st.sentAt));
        var token = d.id;
        replyTimer = setTimeout(function () {
          if (dead || token !== st.token) return;
          st.thinking = false;
          var m = d.move ? game.parseUci(d.move) : 0;
          if (!m) { render(); return; }
          commit(m, false);
        }, wait);
      }

      /* ----- buttons ----- */

      // A destructive button asks twice: the first press changes its label, the second does the thing.
      function armed(key) {
        if (st.confirm === key) { disarm(); return true; }
        disarm();
        st.confirm = key;
        var bt = root.querySelector('[data-key="' + key + '"]');
        if (bt) setLabel(bt, 'Sure?');
        st.confirmTimer = setTimeout(disarm, 3000);
        return false;
      }
      function disarm() {
        clearTimeout(st.confirmTimer);
        if (st.confirm) {
          var bt = root.querySelector('[data-key="' + st.confirm + '"]');
          if (bt) setLabel(bt, bt.dataset.label);
        }
        st.confirm = '';
      }

      // Starts a game on the chosen side. The setup screen is the only way in, and "New" the only way back.
      function newGame(colour) {
        disarm();
        cancelEngine();
        closePromo(true);
        game.reset(startFen);
        st.phase = 'play';
        st.human = colour;
        st.pick = colour;
        st.orient = colour;
        st.result = null;
        st.resigned = false;
        st.last = null;
        st.engineBroken = false;
        clearSel();
        st.legal = game.legal();
        st.status = game.status();
        if (st.status.over) st.result = resultFor(st.status);
        layoutBoard();
        setFocus(colour === 0 ? 20 : 100);
        render();
        announce('Game started. You are ' + COLOUR_NAME[colour] + '.');
        if (colour === 1 && !st.result) startEngine();
      }
      function startGame() {
        newGame(st.pick);
        bySq[st.focus].focus({ preventScroll: true });
      }
      function pickSide(colour) {
        st.pick = colour;
        st.orient = colour;
        layoutBoard();
        render();
        announce('You will play ' + COLOUR_NAME[colour] + '.');
      }
      // Back to setup. A game under way asks twice, like Resign.
      function toSetup() {
        var inProgress = st.phase === 'play' && !st.result && game.rec.length > 1;
        if (inProgress && !armed('new')) return;
        disarm();
        cancelEngine();
        closePromo(true);
        game.reset(startFen);
        st.phase = 'setup';
        st.result = null;
        st.resigned = false;
        st.last = null;
        st.engineBroken = false;
        st.orient = st.pick;
        clearSel();
        st.legal = game.legal();
        st.status = game.status();
        layoutBoard();
        render();
        btnPlay.focus({ preventScroll: true });
        announce('Choose a level and a side, then press Play.');
      }

      function undoCount() {
        var mine = 0;
        for (var i = 0; i < game.rec.length; i++) if (game.rec[i].colour === st.human) mine++;
        return mine;
      }
      function undo() {
        if (!undoCount()) return;
        disarm();
        cancelEngine();
        closePromo(true);
        // Back to the position before the player's last move, so it is the player's turn again.
        var plies = pos().side === st.human ? 2 : 1;
        for (var i = 0; i < plies; i++) game.undo();
        st.result = null;
        st.resigned = false;
        clearSel();
        st.legal = game.legal();
        st.status = game.status();
        var last = game.rec[game.rec.length - 1];
        st.last = last ? { from: moveFrom(last.move), to: moveTo(last.move) } : null;
        render();
        announce('Took the move back. Your move.');
      }

      function resign() {
        if (st.result) return;
        if (game.rec.length > 1 && !armed('resign')) return;
        disarm();
        cancelEngine();
        closePromo(true);
        st.resigned = true;
        st.result = { kind: 'resigned', text: 'You resigned. ' + COLOUR_NAME[st.human ^ 1] + ' wins.' };
        clearSel();
        render();
        announce(st.result.text);
      }

      function setLevel(id) {
        st.level = id;
        store('level', id);
        render();
        announce('Level ' + LEVEL_LABEL[id] + '. It applies from the engine\'s next move.');
      }

      /* ----- modes and replay ----- */

      function refreshState() {
        clearSel();
        st.legal = game.legal();
        st.status = game.status();
        var last = game.rec[game.rec.length - 1];
        st.last = last ? { from: moveFrom(last.move), to: moveTo(last.move) } : null;
      }

      function replayResult() {
        if (!replayData) return '';
        var botColour = replayData.bot === 'black' ? 1 : 0;
        var botWon = replayData.result === (botColour ? '0-1' : '1-0');
        return (replayData.how === 'checkmate' ? 'Checkmate. ' : '') + (botWon ? 'The real bot wins.' : 'The other bot wins.');
      }

      // The game is one JSON file in the module's own folder: no network at play time.
      function loadReplay() {
        if (replayData || replayState === 'loading') return;
        replayState = 'loading';
        var url = new URL('data/real-game.json', BASE_URL || document.baseURI).href;
        fetch(url).then(function (r) { if (!r.ok) throw new Error('http ' + r.status); return r.json(); }).then(function (d) {
          if (dead) return;
          replayData = d; replayState = 'ready';
          infoA.href = d.url;
          var dt = new Date(d.date + 'T12:00:00Z');
          infoWho.textContent = 'As ' + (d.bot === 'black' ? 'Black' : 'White') + ', the bot ' + (d.result === (d.bot === 'black' ? '0-1' : '1-0') ? 'beat ' : 'played ') + d.opponent + ', on ' + dt.getUTCDate() + ' ' + ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][dt.getUTCMonth()] + ' ' + dt.getUTCFullYear() + '.';
          if (st.mode === 'replay') { st.orient = d.bot === 'black' ? 1 : 0; layoutBoard(); rGoto(0, true); }
        }).catch(function () { replayState = 'error'; if (!dead) render(); });
      }

      function setMode(m) {
        if (m === st.mode) return;
        stopAuto();
        disarm();
        if (m === 'replay') {
          cancelEngine();
          closePromo(true);
          st.playOrient = st.orient;
          st.mode = 'replay';
          game = replayGame;
          st.orient = replayData && replayData.bot === 'black' ? 1 : 0;
          layoutBoard();
          refreshState();
          render();
          loadReplay();
          announce('Replay. A real game the bot played on Lichess. Not this engine. Press Next, or Play.');
        } else {
          st.mode = 'play';
          game = playGame;
          st.orient = st.playOrient;
          layoutBoard();
          refreshState();
          render();
          if (st.phase === 'play' && !st.result && pos().side !== st.human) startEngine();
          announce(st.phase === 'play' ? 'Back to your game.' : 'Choose a level and a side.');
        }
      }

      function rGoto(i, quiet) {
        if (!replayData) return;
        var n = replayData.uci.length;
        i = Math.max(0, Math.min(n, i));
        var from = replayGame.rec.length;
        while (replayGame.rec.length > i) replayGame.undo();
        while (replayGame.rec.length < i) {
          var m = replayGame.parseUci(replayData.uci[replayGame.rec.length]);
          if (!m) { replayState = 'error'; stopAuto(); break; }
          replayGame.play(m);
        }
        st.rIndex = replayGame.rec.length;
        refreshState();
        render(i === from + 1 ? st.last : null);
        if (quiet) return;
        if (i === 0) announce('Start of the game.');
        else if (i > from) {
          var sentence = sentenceFor(game.rec[i - 1], st.status);
          announce('Move ' + Math.ceil(i / 2) + ' of ' + Math.ceil(n / 2) + '. ' + sentence + (i === n ? ' ' + replayResult() : ''));
        } else announce('Back to move ' + Math.ceil(i / 2) + ' of ' + Math.ceil(n / 2) + '.');
      }
      function rStep(d) { stopAuto(); rGoto(st.rIndex + d); }

      function stopAuto() {
        if (!autoTimer) return;
        clearInterval(autoTimer);
        autoTimer = 0;
        if (!dead) render();
      }
      function toggleAuto() {
        if (!replayData) return;
        if (autoTimer) { stopAuto(); announce('Paused.'); return; }
        if (st.rIndex >= replayData.uci.length) rGoto(0, true);
        autoTimer = setInterval(function () {
          if (dead || st.mode !== 'replay') { stopAuto(); return; }
          if (st.rIndex >= replayData.uci.length) { stopAuto(); return; }
          rGoto(st.rIndex + 1);
          if (st.rIndex >= replayData.uci.length) stopAuto();
        }, 1100);
        render();
        rGoto(st.rIndex + 1);
      }

      movesEl.addEventListener('click', function (e) {
        var t = e.target;
        if (st.mode !== 'replay' || !t || !t.dataset || !t.dataset.ply) return;
        stopAuto();
        rGoto(parseInt(t.dataset.ply, 10));
      });

      /* ----- rendering ----- */

      function renderStatus() {
        var t;
        if (st.mode === 'replay') {
          var n = replayData ? replayData.uci.length : 0;
          if (replayState === 'error') t = 'The game could not load.';
          else if (!replayData) t = 'Loading.';
          else if (st.rIndex === 0) t = 'Start of the game.';
          else {
            t = 'Move ' + Math.ceil(st.rIndex / 2) + ' of ' + Math.ceil(n / 2) + '.';
            if (st.rIndex === n) t += ' ' + replayResult();
          }
        }
        else if (st.phase === 'setup') t = 'Choose a level and a side.';
        else if (st.engineBroken) t = 'The engine did not start. Reload the page.';
        else if (st.result) t = st.result.text;
        else if (st.thinking) t = st.depth ? 'Thinking, depth ' + st.depth + '.' : 'Thinking.';
        else if (st.status && st.status.check) t = 'Check. Your move.';
        else t = 'Your move.';
        statusEl.textContent = t;
        statusEl.classList.toggle('g-chess-status--busy', st.thinking);
      }

      function materialOf(colour) {
        var b = pos().b, sum = 0;
        for (var sq = 0; sq < 128; sq++) {
          if (sq & 0x88) continue;
          var p = b[sq];
          if (p && (p >> 3) === colour) sum += VALUES[p & 7];
        }
        return sum;
      }

      var BADGE_ENGINE = '<svg viewBox="0 0 12 12" shape-rendering="crispEdges"><rect x="5" y="0" width="2" height="2" fill="#bcc6dc"/><rect x="2" y="2" width="8" height="7" fill="#f6f4f0"/><rect x="4" y="4" width="1" height="2" fill="#b3352c"/><rect x="7" y="4" width="1" height="2" fill="#b3352c"/><rect x="4" y="7" width="4" height="1" fill="#0f141c"/><rect x="0" y="4" width="2" height="3" fill="#bcc6dc"/><rect x="10" y="4" width="2" height="3" fill="#bcc6dc"/><rect x="3" y="10" width="6" height="2" fill="#bcc6dc"/></svg>';
      var BADGE_YOU = '<svg viewBox="0 0 12 12" shape-rendering="crispEdges"><rect x="4" y="1" width="4" height="4" fill="#f6f4f0"/><rect x="2" y="6" width="8" height="5" fill="#bcc6dc"/><rect x="4" y="6" width="4" height="1" fill="#0f141c"/></svg>';

      // Who sits on each side of the board, by mode.
      function stripInfo(colour) {
        if (st.mode === 'replay') {
          var botColour = replayData && replayData.bot === 'black' ? 1 : 0;
          if (colour === botColour) return { name: 'The real bot', sub: replayData ? replayData.botRating + ' that day' : '', kind: 'engine' };
          return { name: 'A Lichess bot', sub: replayData ? replayData.opponent.replace(/^.*rated /, '') : '', kind: 'engine' };
        }
        var isYou = colour === me();
        return { name: isYou ? 'You' : 'Engine', sub: isYou ? '' : LEVEL_LABEL[st.level], kind: isYou ? 'you' : 'engine' };
      }

      function renderStrip(strip, colour) {
        var info = stripInfo(colour);
        var list = [];
        for (var i = 0; i < game.rec.length; i++) {
          var r = game.rec[i];
          if (r.colour === colour && r.captured) list.push(r.captured);
        }
        list.sort(function (a, b) { return VALUES[b] - VALUES[a]; });
        var html = '';
        for (var k = 0; k < list.length; k++) html += pieceSvg(list[k] | ((colour ^ 1) << 3));
        var diff = materialOf(colour) - materialOf(colour ^ 1);
        strip.name.textContent = info.name;
        strip.lvl.textContent = info.sub;
        if (strip.badge.dataset.k !== info.kind) { strip.badge.innerHTML = info.kind === 'you' ? BADGE_YOU : BADGE_ENGINE; strip.badge.dataset.k = info.kind; }
        strip.sw.className = 'g-chess-sw g-chess-sw--' + (colour ? 'b' : 'w');
        strip.caps.innerHTML = html;
        strip.adv.textContent = diff > 0 ? '+' + diff : '';
        strip.el.setAttribute('aria-label', info.name + (info.sub ? ', ' + info.sub : '') + ', ' + COLOUR_NAME[colour] + (list.length ? ', has taken ' + list.map(function (t) { return PIECE_NAME[t]; }).join(', ') : ''));
      }

      // sans is the whole list to show, cur the index of the move on the board (or -1). Replay shows all
      // of it with the current one marked; play shows what has been played.
      function renderMoves(sans, cur, clickable) {
        movesEl.innerHTML = '';
        var nowEl = null;
        for (var i = 0; i < sans.length; i += 2) {
          var li = h('li', 'g-chess-pair');
          li.appendChild(h('span', 'g-chess-num', String(i / 2 + 1)));
          for (var j = i; j < i + 2; j++) {
            var m = h('span', 'g-chess-mv', sans[j] || '');
            if (sans[j] && clickable) m.dataset.ply = String(j + 1);
            if (j === cur) { m.classList.add('g-chess-mv--now'); nowEl = m; }
            li.appendChild(m);
          }
          movesEl.appendChild(li);
        }
        movesEl.classList.toggle('g-chess-moves--empty', !sans.length);
        if (nowEl) {
          // keep the current move inside the list's own scroll, never the page's
          var top = nowEl.offsetTop - movesEl.offsetTop, h2 = nowEl.offsetHeight;
          if (top < movesEl.scrollTop) movesEl.scrollTop = top - h2;
          else if (top + h2 > movesEl.scrollTop + movesEl.clientHeight) movesEl.scrollTop = top + h2 - movesEl.clientHeight + h2;
        } else movesEl.scrollTop = movesEl.scrollHeight;
      }

      function render(anim) {
        var p = pos(), b = p.b;
        var checkSq = st.status && st.status.check ? p.king[p.side] : -1;
        var frozen = !canMove();
        for (var i = 0; i < 64; i++) {
          var el = sqEls[i], sq = squareOfVisual(i), piece = b[sq];
          var slot = el.lastChild;
          var key = piece + '';
          if (slot.dataset.k !== key) { slot.innerHTML = piece ? pieceSvg(piece) : ''; slot.dataset.k = key; }
          var isTarget = !!st.targets[sq];
          el.classList.toggle('g-chess-sq--sel', sq === st.sel);
          el.classList.toggle('g-chess-sq--last', !!st.last && (sq === st.last.from || sq === st.last.to));
          el.classList.toggle('g-chess-sq--check', sq === checkSq);
          el.classList.toggle('g-chess-sq--go', isTarget && !piece);
          el.classList.toggle('g-chess-sq--take', isTarget && !!piece);
          el.classList.toggle('g-chess-sq--mine', !frozen && !!piece && (piece >> 3) === st.human);
          var label = sqName(sq) + ', ' + (piece ? pieceName(piece) : 'empty');
          if (sq === st.sel) label += ', picked up';
          else if (isTarget) label += piece ? ', can take' : ', can move here';
          if (sq === checkSq) label += ', king in check';
          el.setAttribute('aria-label', label);
        }
        renderStatus();
        renderStrip(stripTop, st.orient ^ 1);
        renderStrip(stripBottom, st.orient);
        var inPlay = st.mode === 'play', setup = inPlay && st.phase === 'setup', playing = inPlay && st.phase === 'play';
        titleEl.textContent = inPlay ? 'Play the engine' : 'Replay a real game';
        modeBtns.play.setAttribute('aria-pressed', inPlay ? 'true' : 'false');
        modeBtns.replay.setAttribute('aria-pressed', inPlay ? 'false' : 'true');
        setupEl.hidden = !setup;
        movesEl.hidden = setup;
        rowAct.hidden = !playing;
        infoEl.hidden = inPlay;
        rowRep.hidden = inPlay;
        note.hidden = !inPlay;
        root.classList.toggle('g-chess--setup', setup);
        root.classList.toggle('g-chess--replay', !inPlay);
        if (inPlay) renderMoves(game.rec.map(function (r) { return r.san; }), game.rec.length - 1, false);
        else {
          renderMoves(replayData ? replayData.san : [], st.rIndex - 1, true);
          var n2 = replayData ? replayData.uci.length : 0;
          btnPrev.disabled = !replayData || st.rIndex === 0;
          btnNext.disabled = !replayData || st.rIndex >= n2;
          btnAuto.disabled = !replayData;
          btnAuto.innerHTML = (autoTimer ? '<svg class="g-chess-ico g-chess-ico--solid" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 3h3v10H4zM9 3h3v10H9z"/></svg><span>Pause</span>' : '<svg class="g-chess-ico g-chess-ico--solid" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 2.5l9 5.5-9 5.5z"/></svg><span>' + (replayData && st.rIndex >= n2 ? 'Again' : 'Play') + '</span>');
          btnAuto.setAttribute('aria-label', autoTimer ? 'Pause the replay' : 'Play the replay');
        }
        LEVEL_IDS.forEach(function (id) {
          levelBtns[id].setAttribute('aria-pressed', id === st.level ? 'true' : 'false');
        });
        sideBtns[0].setAttribute('aria-pressed', st.pick === 0 ? 'true' : 'false');
        sideBtns[1].setAttribute('aria-pressed', st.pick === 1 ? 'true' : 'false');
        btnUndo.disabled = !undoCount();
        btnResign.disabled = !!st.result || st.engineBroken;
        root.classList.toggle('g-chess--busy', st.thinking);
        if (anim && !reducedMotion()) slide(anim.from, anim.to);
      }

      // The moved piece glides from its old square instead of jumping. Off for reduced motion.
      function slide(from, to) {
        var a = bySq[from], z = bySq[to];
        if (!a || !z || !z.animate) return;
        var pc = z.querySelector('.g-chess-pc');
        if (!pc) return;
        var ra = a.getBoundingClientRect(), rz = z.getBoundingClientRect();
        z.classList.add('g-chess-sq--flying');
        var an = pc.animate([{ transform: 'translate(' + (ra.left - rz.left) + 'px,' + (ra.top - rz.top) + 'px)' }, { transform: 'translate(0,0)' }], { duration: 170, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' });
        var done = function () { z.classList.remove('g-chess-sq--flying'); };
        an.onfinish = done; an.oncancel = done;
      }

      /* ----- pointer: click to move and drag and drop ----- */

      function squareAt(x, y) {
        var r = board.getBoundingClientRect();
        if (x < r.left || x >= r.right || y < r.top || y >= r.bottom) return -1;
        var col = Math.floor((x - r.left) / r.width * 8), row = Math.floor((y - r.top) / r.height * 8);
        return squareOfVisual(row * 8 + col);
      }

      function moveGhost(x, y) {
        var r = wrap.getBoundingClientRect(), size = ghost.offsetWidth;
        ghost.style.transform = 'translate(' + (x - r.left - size / 2) + 'px,' + (y - r.top - size / 2) + 'px)';
      }

      function endDrag() {
        if (!st.drag) return;
        var d = st.drag;
        st.drag = null;
        ghost.hidden = true;
        ghost.innerHTML = '';
        board.classList.remove('g-chess-board--drag');
        if (bySq[d.from]) bySq[d.from].classList.remove('g-chess-sq--lifted');
        for (var i = 0; i < 64; i++) sqEls[i].classList.remove('g-chess-sq--over');
        try { board.releasePointerCapture(d.id); } catch (e) { /* already released */ }
      }

      board.addEventListener('pointerdown', function (e) {
        if (e.button !== undefined && e.button > 0) return;
        var sq = squareAt(e.clientX, e.clientY);
        if (sq < 0) return;
        setFocus(sq, false);
        if (!canMove()) return;
        if (st.sel >= 0 && st.targets[sq]) {
          // Second tap on a marked square: the move itself. Nothing to drag.
          e.preventDefault();
          tryMove(st.sel, sq, false);
          return;
        }
        var p = pos().b[sq];
        var mine = p && (p >> 3) === st.human;
        var wasSelected = sq === st.sel;
        if (mine) {
          if (!wasSelected) select(sq);
          render();
          if (st.sel === sq) {
            st.drag = { id: e.pointerId, from: sq, piece: p, x: e.clientX, y: e.clientY, active: false, wasSelected: wasSelected };
            try { board.setPointerCapture(e.pointerId); } catch (err) { /* synthetic events cannot be captured */ }
          }
        } else { clearSel(); render(); }
      });

      board.addEventListener('pointermove', function (e) {
        var d = st.drag;
        if (!d || e.pointerId !== d.id) return;
        if (!d.active) {
          if (Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) < 6) return;
          d.active = true;
          ghost.innerHTML = pieceSvg(d.piece);
          var s = bySq[d.from].offsetWidth;
          ghost.style.width = ghost.style.height = s * 1.15 + 'px';
          ghost.hidden = false;
          bySq[d.from].classList.add('g-chess-sq--lifted');
          board.classList.add('g-chess-board--drag');
        }
        e.preventDefault();
        moveGhost(e.clientX, e.clientY);
        var over = squareAt(e.clientX, e.clientY);
        for (var i = 0; i < 64; i++) sqEls[i].classList.toggle('g-chess-sq--over', parseInt(sqEls[i].dataset.sq, 10) === over && !!st.targets[over]);
      });

      function pointerEnd(e, cancelled) {
        var d = st.drag;
        if (!d || e.pointerId !== d.id) return;
        var target = squareAt(e.clientX, e.clientY);
        var active = d.active, from = d.from, wasSelected = d.wasSelected;
        endDrag();
        if (cancelled) { render(); return; }
        if (active) {
          if (target >= 0 && st.targets[target]) tryMove(from, target, true);
          else render();
        } else if (wasSelected && target === from) {
          // A plain second click on the picked-up piece puts it back.
          clearSel(); render();
        }
      }
      board.addEventListener('pointerup', function (e) { pointerEnd(e, false); });
      board.addEventListener('pointercancel', function (e) { pointerEnd(e, true); });
      board.addEventListener('lostpointercapture', function (e) { if (st.drag && st.drag.id === e.pointerId && st.drag.active) { endDrag(); render(); } });
      board.addEventListener('dragstart', function (e) { e.preventDefault(); });
      board.addEventListener('contextmenu', function (e) { if (st.drag) e.preventDefault(); });

      /* ----- keyboard ----- */

      board.addEventListener('keydown', function (e) {
        var t = e.target;
        if (!t || !t.classList || !t.classList.contains('g-chess-sq')) return;
        var sq = parseInt(t.dataset.sq, 10), k = e.key;
        if (st.mode === 'replay') {
          // In replay the arrow keys step through the game instead of moving around the board.
          if (k === 'ArrowRight') { e.preventDefault(); rStep(1); }
          else if (k === 'ArrowLeft') { e.preventDefault(); rStep(-1); }
          else if (k === 'Home') { e.preventDefault(); stopAuto(); rGoto(0); }
          else if (k === 'End') { e.preventDefault(); stopAuto(); rGoto(replayData ? replayData.uci.length : 0); }
          else if (k === ' ' || k === 'Enter') { e.preventDefault(); toggleAuto(); }
          return;
        }
        var v = visualOfSquare(sq), row = v >> 3, col = v & 7;
        if (k === 'ArrowUp') row = Math.max(0, row - 1);
        else if (k === 'ArrowDown') row = Math.min(7, row + 1);
        else if (k === 'ArrowLeft') col = Math.max(0, col - 1);
        else if (k === 'ArrowRight') col = Math.min(7, col + 1);
        else if (k === 'Enter' || k === ' ' || k === 'Spacebar') { e.preventDefault(); setFocus(sq, false); activate(sq); return; }
        else if (k === 'Escape') { if (st.sel >= 0) { e.preventDefault(); clearSel(); render(); announce('Put it back.'); } return; }
        else return;
        e.preventDefault();
        setFocus(squareOfVisual(row * 8 + col), true);
      });
      // A real click on a square button (assistive tech sends these) goes the same way as Enter.
      board.addEventListener('keyup', function (e) { if (e.key === ' ') e.preventDefault(); });   // Firefox clicks on Space keyup
      board.addEventListener('click', function (e) {
        if (e.detail !== 0) return;   // mouse and touch are handled by pointer events above
        var t = e.target.closest && e.target.closest('.g-chess-sq');
        if (t) activate(parseInt(t.dataset.sq, 10));
      });

      /* ----- start ----- */

      layoutBoard();
      st.legal = game.legal();
      st.status = game.status();
      setFocus(20);
      if (st.status.over) st.result = resultFor(st.status);
      render();
      // The demo page and the tests start a game straight away; the real page opens on setup.
      if (options.startFen || options.human !== undefined) newGame(options.human === 1 ? 1 : 0);

      return {
        newGame: newGame,
        destroy: function () {
          dead = true;
          stopAuto();
          cancelEngine();
          disarm();
          if (root.parentNode) root.parentNode.removeChild(root);
        }
      };
    }

    window.PortfolioGames.chess = { mount: mount, rules: rules };
  }


  if (typeof module === 'object' && module.exports) module.exports = rules;
  if (typeof window === 'undefined' && typeof self !== 'undefined') self.ChessRules = rules;
})(typeof self !== 'undefined' ? self : this);
