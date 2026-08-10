/* wblib.js — shared, DOM-free core for the CS0/CS1 workbook pipeline.
 * Used by: preview.py (inlined), workbook-editor.html, live-preview.html,
 * workbook-site.html, and wbdocx.js. Also require()-able in Node for tests.
 *
 * Responsibilities: CSV parse/serialize, warm-up <-> rows model, figure-spec
 * parsing, figure -> SVG, and full workbook -> HTML (warm-up / unit / course).
 * No DOM, no fetch — callers supply the CSV text.
 */
(function () {
  "use strict";

  var COLS = ["course", "unit", "warmup_no", "page", "section", "seq",
              "type", "content", "hint", "figure"];

  /* ------------------------------------------------------------------ *
   * CSV (RFC-4180-ish): quoted fields, embedded commas/newlines/quotes  *
   * ------------------------------------------------------------------ */
  function parseCSV(text) {
    text = String(text == null ? "" : text).replace(/^\uFEFF/, "");
    var rows = [], field = "", row = [], i = 0, n = text.length, q = false, c;
    function endField() { row.push(field); field = ""; }
    function endRow() { endField(); rows.push(row); row = []; }
    while (i < n) {
      c = text[i];
      if (q) {
        if (c === '"') {
          if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
          q = false; i++; continue;
        }
        field += c; i++; continue;
      }
      if (c === '"') { q = true; i++; continue; }
      if (c === ",") { endField(); i++; continue; }
      if (c === "\r") { i++; continue; }
      if (c === "\n") { endRow(); i++; continue; }
      field += c; i++;
    }
    if (field.length || row.length) endRow();
    if (!rows.length) return [];
    var header = rows.shift().map(function (h) { return h.trim(); });
    return rows
      .filter(function (r) { return r.some(function (x) { return x !== ""; }); })
      .map(function (r) {
        var o = {};
        header.forEach(function (h, j) { o[h] = r[j] == null ? "" : r[j]; });
        COLS.forEach(function (k) { if (!(k in o)) o[k] = ""; });
        return o;
      });
  }

  function csvCell(v) {
    v = v == null ? "" : String(v);
    return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  }
  function toCSV(rows, cols) {
    cols = cols || COLS;
    var out = [cols.join(",")];
    rows.forEach(function (r) {
      out.push(cols.map(function (c) { return csvCell(r[c]); }).join(","));
    });
    return out.join("\r\n") + "\r\n";
  }

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  /* Inline markdown: **bold**, *italic*, `code`. Escape first, always — the
   * patterns below run on already-escaped text, so raw < & " never reach here. */
  function mdInline(s) {
    s = esc(s);
    s = s.replace(/`([^`]+)`/g, '<code class="ic">$1</code>');
    s = s.replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");
    s = s.replace(/(^|[^*])\*([^*]+)\*/g, "$1<i>$2</i>");
    return s;
  }

  /* ------------------------------------------------------------------ *
   * Row selection helpers                                               *
   * ------------------------------------------------------------------ */
  function courses(rows) {
    return uniq(rows.map(function (r) { return r.course || "cs1"; }));
  }
  function units(rows, course) {
    return uniq(rows.filter(function (r) { return (r.course || "cs1") === course; })
      .map(function (r) { return r.unit; })).sort(function (a, b) { return (+a) - (+b); });
  }
  function warmPages(rows, course, unit) {
    var seen = {}, order = [];
    rows.forEach(function (r) {
      if ((r.course || "cs1") === course && String(r.unit) === String(unit) && /^w/.test(r.page)) {
        if (!seen[r.page]) { seen[r.page] = 1; order.push(r.page); }
      }
    });
    return order;
  }
  function pageRows(rows, course, unit, page) {
    return rows.filter(function (r) {
      return (r.course || "cs1") === course && String(r.unit) === String(unit) && r.page === page;
    });
  }
  function uniq(a) { var s = {}, o = []; a.forEach(function (x) { if (!s[x]) { s[x] = 1; o.push(x); } }); return o; }
  function bySeq(a, b) { return (parseInt(a.seq, 10) || 0) - (parseInt(b.seq, 10) || 0); }

  /* ------------------------------------------------------------------ *
   * Model: rows <-> warm-up object                                      *
   *   sections: meta(topic/ican) | vocab | part1 | part2                *
   * ------------------------------------------------------------------ */
  function warmupFromRows(rows) {
    var meta = rows[0] || {};
    var w = {
      course: meta.course || "cs1", unit: meta.unit || "1",
      no: meta.warmup_no || "", page: meta.page || "w1",
      topic: "", ican: [], reflect: "", checkin: "", vocab: [], part1: [], part2: []
    };
    rows.slice().forEach(function (r) {
      var sec = r.section, it = { type: r.type, content: r.content, hint: r.hint, figure: r.figure, seq: r.seq };
      if (sec === "meta") {
        if (r.type === "topic") w.topic = r.content;
        else if (r.type === "ican") w.ican.push(r.content);
        else if (r.type === "reflect") w.reflect = r.content;
        else if (r.type === "checkin") w.checkin = r.content;
      } else if (sec === "vocab") w.vocab.push(it);
      else if (sec === "part1") w.part1.push(it);
      else if (sec === "part2") w.part2.push(it);
    });
    [w.vocab, w.part1, w.part2].forEach(function (a) { a.sort(bySeq); });
    return w;
  }

  function rowsFromWarmup(w) {
    var rows = [], seq = 0;
    function base() {
      return { course: w.course, unit: String(w.unit), warmup_no: String(w.no), page: w.page };
    }
    function push(section, type, content, hint, figure) {
      var r = base();
      r.section = section; r.seq = String(seq++); r.type = type;
      r.content = content == null ? "" : content;
      r.hint = hint == null ? "" : hint;
      r.figure = figure == null ? "" : figure;
      rows.push(r);
    }
    push("meta", "topic", w.topic);
    (w.ican || []).forEach(function (t) { push("meta", "ican", t); });
    if (w.reflect) push("meta", "reflect", w.reflect);
    if (w.checkin) push("meta", "checkin", w.checkin);
    (w.vocab || []).forEach(function (it) { push("vocab", it.type || "vocab", it.content, it.hint, it.figure); });
    (w.part1 || []).forEach(function (it) { push("part1", it.type || "p", it.content, it.hint, it.figure); });
    (w.part2 || []).forEach(function (it) { push("part2", it.type || "p", it.content, it.hint, it.figure); });
    return rows;
  }

  function blankWarmup(course, unit, no) {
    return {
      course: course || "cs1", unit: unit || 1, no: no || 1, page: "w" + (no || 1),
      topic: "New warm-up",
      ican: ["I can … (skill 1)", "I can … (skill 2)"],
      vocab: [{ type: "vocab", content: "term — write it in your own words", hint: "n=2" }],
      part1: [{ type: "p", content: "First prompt.", hint: "n=3" }],
      part2: [{ type: "p", content: "Stretch: keep going if you finish early.", hint: "n=3" }]
    };
  }

  /* ------------------------------------------------------------------ *
   * START HERE strip (A–E). A fixed, B/C from ican. D and E use the page's *
   * authored meta/reflect and meta/checkin rows verbatim when present;      *
   * SEL only backfills E for pages that never authored one.                 *
   * ------------------------------------------------------------------ */
  var SEL = [
    "One word for how today is going so far:",
    "Something you are looking forward to this week:",
    "A person you could ask for help if you get stuck:",
    "One thing that is going well outside of this class:",
    "If you finish early today, what will you try next?",
    "A goal — small is fine — for this class period:"
  ];
  function stripItems(w) {
    var no = parseInt(w.no, 10) || 0;
    var ican = w.ican && w.ican.length ? w.ican : ["I can start today's warm-up.", "I can ask for help when stuck."];
    return [
      { L: "A", kind: "pace", text: "Pace check — circle one:", opts: ["feeling good", "a bit distracted", "stuck"] },
      { L: "B", kind: "ican", text: ican[0] || "" },
      { L: "C", kind: "ican", text: ican[1] || "" },
      { L: "D", kind: "reflect",
        text: w.reflect || "Looking back at last class — one thing that clicked, and one thing still fuzzy:" },
      { L: "E", kind: "sel",
        text: w.checkin || SEL[no % SEL.length] }
    ];
  }

  /* ------------------------------------------------------------------ *
   * Figure spec parser (shared by SVG + canvas + PIL)                   *
   *   grid | circle cx,cy,r[,g] | rect l,t,w,h[,g] | oval cx,cy,w,h[,g] *
   *   star cx,cy,r,points[,g] | line x1,y1,x2,y2 | dot x,y              *
   *   options anywhere: canvas=NNN  grid=off                            *
   * ------------------------------------------------------------------ */
  var GRAYNAME = {
    black: 0, dimgray: 105, gray: 128, grey: 128, darkgray: 169, silver: 192,
    lightgray: 211, lightgrey: 211, gainsboro: 220, white: 255
  };
  function grayToColor(tok) {
    if (tok == null || tok === "") return null; // null => no fill
    tok = String(tok).trim().toLowerCase();
    if (tok in GRAYNAME) tok = GRAYNAME[tok];
    var v = parseInt(tok, 10);
    if (isNaN(v)) return null;
    v = Math.max(0, Math.min(255, v));
    var h = ("0" + v.toString(16)).slice(-2);
    return "#" + h + h + h;
  }
  function nums(a) { return a.map(function (x) { return parseFloat(x); }); }

  function parseFigure(spec) {
    var out = { canvas: 400, grid: true, shapes: [] };
    if (!spec) return out;
    String(spec).split(";").forEach(function (raw) {
      var part = raw.trim(); if (!part) return;
      var mC = part.match(/canvas\s*=\s*(\d+)/i); if (mC) { out.canvas = +mC[1]; return; }
      if (/grid\s*=\s*off/i.test(part)) { out.grid = false; return; }
      var toks = part.split(/\s+/);
      var kw = toks.shift().toLowerCase();
      var args = toks.join(" ").split(",").map(function (s) { return s.trim(); }).filter(function (s) { return s !== ""; });
      if (kw === "grid") { return; }
      if (kw === "circle") { var a = nums(args); out.shapes.push({ t: "circle", cx: a[0], cy: a[1], r: a[2], fill: grayToColor(args[3]) }); }
      else if (kw === "rect") { var b = nums(args); out.shapes.push({ t: "rect", x: b[0], y: b[1], w: b[2], h: b[3], fill: grayToColor(args[4]) }); }
      else if (kw === "oval") { var o = nums(args); out.shapes.push({ t: "oval", cx: o[0], cy: o[1], w: o[2], h: o[3], fill: grayToColor(args[4]) }); }
      else if (kw === "star") { var s = nums(args); out.shapes.push({ t: "star", cx: s[0], cy: s[1], r: s[2], pts: s[3] || 5, fill: grayToColor(args[4]) }); }
      else if (kw === "line") { var l = nums(args); out.shapes.push({ t: "line", x1: l[0], y1: l[1], x2: l[2], y2: l[3] }); }
      else if (kw === "dot") { var d = nums(args); out.shapes.push({ t: "dot", x: d[0], y: d[1] }); }
      else if (kw === "text") { out.shapes.push({ t: "text", x: +args[0], y: +args[1], label: (args.slice(2).join(",") || "").replace(/_/g, " ") }); }
    });
    return out;
  }

  function starPoints(cx, cy, r, pts) {
    pts = pts || 5; var inner = r * 0.42, p = [];
    for (var k = 0; k < pts * 2; k++) {
      var rr = (k % 2 === 0) ? r : inner;
      var ang = -Math.PI / 2 + k * Math.PI / pts;
      p.push([cx + rr * Math.cos(ang), cy + rr * Math.sin(ang)]);
    }
    return p;
  }

  /* ------------------------------------------------------------------ *
   * Robot grid figures (AP CSP robot/maze questions) — a discrete RxC   *
   * cell grid instead of the numeric coordinate plane. A spec whose      *
   * first token is `robot` is a robot grid; figureSVG/drawFigure below   *
   * dispatch to robotSVG/drawRobot for it. Mirrors parse_robot/          *
   * render_robot in figrender.py exactly.                                *
   *   robot RxC | wall r,c | start r,c,dir | goal r,c | labels=off       *
   * dir = up|down|left|right. `goal` is a plain target square — a        *
   * candidate final position/heading reuses `start` in a choice's own    *
   * grid spec, not `goal`.                                               *
   * ------------------------------------------------------------------ */
  var ROBOT_DIR = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
  function isRobotSpec(spec) { return /^\s*robot\b/i.test(String(spec || "")); }
  function parseRobot(spec) {
    var out = { rows: 8, cols: 8, labels: true, walls: [], start: null, goal: null };
    String(spec || "").split(";").forEach(function (raw) {
      var part = raw.trim(); if (!part) return;
      if (/^labels\s*=\s*off$/i.test(part)) { out.labels = false; return; }
      var toks = part.split(/\s+/);
      var kw = toks.shift().toLowerCase();
      var args = toks.join(" ").split(",").map(function (s) { return s.trim(); }).filter(function (s) { return s !== ""; });
      if (kw === "robot") {
        var m = args[0] && /^(\d+)x(\d+)$/i.exec(args[0]);
        if (m) { out.rows = +m[1]; out.cols = +m[2]; }
      } else if (kw === "wall" && args.length >= 2) {
        out.walls.push([+args[0], +args[1]]);
      } else if (kw === "start" && args.length >= 3) {
        out.start = { r: +args[0], c: +args[1], dir: args[2].toLowerCase() };
      } else if (kw === "goal" && args.length >= 2) {
        out.goal = { r: +args[0], c: +args[1] };
      }
    });
    return out;
  }
  function robotTriangle(cx, cy, dir, s) {
    var v = ROBOT_DIR[dir] || ROBOT_DIR.up, dx = v[0], dy = v[1], px = -dy, py = dx;
    var apex = [cx + dx * s, cy + dy * s];
    var base = [cx - dx * s * 0.6, cy - dy * s * 0.6];
    return [apex, [base[0] + px * s * 0.7, base[1] + py * s * 0.7], [base[0] - px * s * 0.7, base[1] - py * s * 0.7]];
  }
  function robotSVG(spec) {
    var g = parseRobot(spec), C = 400, rows = g.rows, cols = g.cols;
    var m = g.labels ? C * 0.14 : 0, cell = (C - m) / Math.max(rows, cols);
    var gx0 = m, gy0 = m, gx1 = m + cols * cell, gy1 = m + rows * cell;
    var s = '<svg viewBox="0 0 ' + C + ' ' + C + '" xmlns="http://www.w3.org/2000/svg" width="100%" preserveAspectRatio="xMidYMid meet">';
    s += '<rect x="0" y="0" width="' + C + '" height="' + C + '" fill="#ffffff"/>';
    g.walls.forEach(function (w) {
      s += '<rect x="' + (m + (w[1] - 1) * cell) + '" y="' + (m + (w[0] - 1) * cell) + '" width="' + cell + '" height="' + cell + '" fill="#000"/>';
    });
    if (g.goal) {
      var pad = cell * 0.18;
      s += '<rect x="' + (m + (g.goal.c - 1) * cell + pad) + '" y="' + (m + (g.goal.r - 1) * cell + pad) +
        '" width="' + (cell - 2 * pad) + '" height="' + (cell - 2 * pad) + '" fill="#b3b3b3"/>';
    }
    for (var r = 0; r <= rows; r++) { var y = gy0 + r * cell; s += '<line x1="' + gx0 + '" y1="' + y + '" x2="' + gx1 + '" y2="' + y + '" stroke="#a3a3a3" stroke-width="1"/>'; }
    for (var c = 0; c <= cols; c++) { var x = gx0 + c * cell; s += '<line x1="' + x + '" y1="' + gy0 + '" x2="' + x + '" y2="' + gy1 + '" stroke="#a3a3a3" stroke-width="1"/>'; }
    s += '<rect x="' + gx0 + '" y="' + gy0 + '" width="' + (gx1 - gx0) + '" height="' + (gy1 - gy0) + '" fill="none" stroke="#333" stroke-width="1.5"/>';
    if (g.labels) {
      var fs = Math.max(14, C * 0.05);
      for (var cc = 1; cc <= cols; cc++) s += '<text x="' + (m + (cc - 0.5) * cell) + '" y="' + (m * 0.42) + '" font-size="' + fs + '" fill="#555" font-family="sans-serif" text-anchor="middle">c' + cc + '</text>';
      for (var rr = 1; rr <= rows; rr++) s += '<text x="' + (m * 0.9) + '" y="' + (m + (rr - 0.5) * cell) + '" font-size="' + fs + '" fill="#555" font-family="sans-serif" text-anchor="end" dominant-baseline="middle">r' + rr + '</text>';
    }
    if (g.start) {
      var cx = m + (g.start.c - 0.5) * cell, cy = m + (g.start.r - 0.5) * cell, ts = cell * 0.32;
      var tp = robotTriangle(cx, cy, g.start.dir, ts).map(function (p) { return p[0].toFixed(1) + "," + p[1].toFixed(1); }).join(" ");
      s += '<polygon points="' + tp + '" fill="#111" stroke="#000" stroke-width="1"/>';
    }
    return s + "</svg>";
  }
  function drawRobot(ctx, spec, px) {
    var g = parseRobot(spec), C = 400, rows = g.rows, cols = g.cols;
    var m = g.labels ? C * 0.14 : 0, cell = (C - m) / Math.max(rows, cols), k = px / C;
    function X(c) { return (m + (c - 1) * cell) * k; }
    function Y(r) { return (m + (r - 1) * cell) * k; }
    var gx0 = m * k, gy0 = m * k, gx1 = (m + cols * cell) * k, gy1 = (m + rows * cell) * k;
    ctx.save();
    ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, px, px);
    g.walls.forEach(function (w) { ctx.fillStyle = "#000"; ctx.fillRect(X(w[1]), Y(w[0]), cell * k, cell * k); });
    if (g.goal) {
      var pad = cell * k * 0.18;
      ctx.fillStyle = "#b3b3b3";
      ctx.fillRect(X(g.goal.c) + pad, Y(g.goal.r) + pad, cell * k - 2 * pad, cell * k - 2 * pad);
    }
    ctx.strokeStyle = "#a3a3a3"; ctx.lineWidth = 1 * k;
    for (var r = 0; r <= rows; r++) { ctx.beginPath(); ctx.moveTo(gx0, gy0 + r * cell * k); ctx.lineTo(gx1, gy0 + r * cell * k); ctx.stroke(); }
    for (var c = 0; c <= cols; c++) { ctx.beginPath(); ctx.moveTo(gx0 + c * cell * k, gy0); ctx.lineTo(gx0 + c * cell * k, gy1); ctx.stroke(); }
    ctx.strokeStyle = "#333"; ctx.lineWidth = 1.5 * k; ctx.strokeRect(gx0 + 0.75, gy0 + 0.75, gx1 - gx0 - 1.5, gy1 - gy0 - 1.5);
    if (g.labels) {
      var fs = Math.max(14, C * 0.05) * k;
      ctx.fillStyle = "#555"; ctx.font = fs + "px sans-serif";
      ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
      for (var cc = 1; cc <= cols; cc++) ctx.fillText("c" + cc, X(cc) + cell * k / 2, m * k * 0.42 + fs * 0.35);
      ctx.textAlign = "right"; ctx.textBaseline = "middle";
      for (var rr = 1; rr <= rows; rr++) ctx.fillText("r" + rr, m * k * 0.9, Y(rr) + cell * k / 2);
      ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
    }
    if (g.start) {
      var cx = X(g.start.c) + cell * k / 2, cy = Y(g.start.r) + cell * k / 2, ts = cell * k * 0.32;
      var tp = robotTriangle(cx, cy, g.start.dir, ts);
      ctx.fillStyle = "#111"; ctx.strokeStyle = "#000"; ctx.lineWidth = 1;
      ctx.beginPath(); tp.forEach(function (p, i) { if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); }); ctx.closePath();
      ctx.fill(); ctx.stroke();
    }
    ctx.restore();
  }

  /* `type=robot` item content DSL — the whole robot MC question (stem code
   * + stem grid + prompt + lettered A/B/C/... choices) lives in one row's
   * `content` cell:
   *   code: ...              (multi-line, until the next header)
   *   grid: <robot spec>     (optional stem grid)
   *   ask: <prompt text>
   *   A: <choice text>  |  A: grid: <robot spec>   (repeatable, any letter)
   * No answer key field — those stay out of this public repo (see README).
   * Shared by the HTML renderer here and wbdocx.js (via L.parseRobotItem). */
  var ROBOT_HEADER = /^(code|grid|ask|[A-Za-z]):\s?(.*)$/;
  function parseRobotItem(content) {
    var text = String(content == null ? "" : content).replace(/\r\n/g, "\n");
    var out = { code: "", grid: "", ask: "", choices: [] };
    var cur = null, buf = [];
    function flush() {
      if (cur === "code") out.code = buf.join("\n").replace(/^\n+/, "").replace(/\s+$/, "");
      else if (cur === "grid") out.grid = buf.join(" ").trim();
      else if (cur === "ask") out.ask = buf.join(" ").trim();
      else if (cur) {
        var v = buf.join(" ").trim();
        var m = /^grid:\s*(.*)$/i.exec(v);
        out.choices.push(m ? { letter: cur.toUpperCase(), type: "grid", spec: m[1].trim() }
                            : { letter: cur.toUpperCase(), type: "text", text: v });
      }
      buf = [];
    }
    text.split("\n").forEach(function (line) {
      var m = ROBOT_HEADER.exec(line);
      if (m) { flush(); cur = m[1]; buf = [m[2]]; } else if (cur) buf.push(line);
    });
    flush();
    return out;
  }
  /* Every robot grid spec an item references — the stem plus any grid
   * choices — so figureSpecs() below can find them for rasterization. */
  function robotItemSpecs(content) {
    var ri = parseRobotItem(content), out = [];
    if (ri.grid) out.push(ri.grid);
    ri.choices.forEach(function (c) { if (c.type === "grid") out.push(c.spec); });
    return out;
  }

  /* `type=mc` item content DSL — a general AP CSP-style multiple-choice
   * question (optional stem code + optional stem figure + prompt + lettered
   * A/B/C/... choices) lives in one row's `content` cell:
   *   code: ...                (multi-line, until the next header)
   *   figure: <figure spec>    (optional stem figure — any spec, see Figure
   *                             specs in README, including a `robot ...` grid)
   *   ask: <prompt text>
   *   A: <choice text>  |  A: figure: <spec>   (repeatable, any letter)
   * Same shape as type=robot's DSL, generalized: `figure:` takes any figure
   * grammar instead of robot grids only, for non-robot AP CSP MC questions.
   * No answer key field — those stay out of this public repo (see README). */
  var MC_HEADER = /^(code|figure|ask|[A-Za-z]):\s?(.*)$/;
  function parseMCItem(content) {
    var text = String(content == null ? "" : content).replace(/\r\n/g, "\n");
    var out = { code: "", figure: "", ask: "", choices: [] };
    var cur = null, buf = [];
    function flush() {
      if (cur === "code") out.code = buf.join("\n").replace(/^\n+/, "").replace(/\s+$/, "");
      else if (cur === "figure") out.figure = buf.join(" ").trim();
      else if (cur === "ask") out.ask = buf.join(" ").trim();
      else if (cur) {
        var v = buf.join(" ").trim();
        var m = /^figure:\s*(.*)$/i.exec(v);
        out.choices.push(m ? { letter: cur.toUpperCase(), type: "figure", spec: m[1].trim() }
                            : { letter: cur.toUpperCase(), type: "text", text: v });
      }
      buf = [];
    }
    text.split("\n").forEach(function (line) {
      var m = MC_HEADER.exec(line);
      if (m) { flush(); cur = m[1]; buf = [m[2]]; } else if (cur) buf.push(line);
    });
    flush();
    return out;
  }
  /* Every figure spec an mc item references — the stem plus any figure
   * choices — so figureSpecs() below can find them for rasterization. */
  function mcItemSpecs(content) {
    var mi = parseMCItem(content), out = [];
    if (mi.figure) out.push(mi.figure);
    mi.choices.forEach(function (c) { if (c.type === "figure") out.push(c.spec); });
    return out;
  }

  function figureSVG(spec) {
    if (isRobotSpec(spec)) return robotSVG(spec);
    var f = parseFigure(spec), C = f.canvas, step = 50;
    var m = f.grid ? Math.round(C * 0.17) : 0; // margin reserved for axis numbers, outside the box
    var s = '<svg viewBox="' + (-m) + ' ' + (-m) + ' ' + (C + m) + ' ' + (C + m) + '" xmlns="http://www.w3.org/2000/svg" width="100%" preserveAspectRatio="xMidYMid meet">';
    s += '<rect x="0" y="0" width="' + C + '" height="' + C + '" fill="#ffffff" stroke="#333" stroke-width="1.5"/>';
    if (f.grid) {
      for (var g = step; g < C; g += step) {
        var major = (g % 200 === 0), quarter = !major && (g % 100 === 0);
        var sw = major ? 3 : (quarter ? 2 : 1);
        var col = major ? "#7a7a7a" : (quarter ? "#a3a3a3" : "#e2e2e2");
        s += '<line x1="' + g + '" y1="0" x2="' + g + '" y2="' + C + '" stroke="' + col + '" stroke-width="' + sw + '"/>';
        s += '<line x1="0" y1="' + g + '" x2="' + C + '" y2="' + g + '" stroke="' + col + '" stroke-width="' + sw + '"/>';
      }
      // big numbers outside the box at every 100, so they still read once printed
      var fs = Math.max(16, Math.round(C * 0.06)), lbl = Math.round(fs * 0.7);
      for (var t = 100; t < C; t += 100) {
        s += '<text x="' + t + '" y="' + (-lbl) + '" font-size="' + fs + '" fill="#555" font-family="sans-serif" text-anchor="middle">' + t + '</text>';
        s += '<text x="' + (-lbl) + '" y="' + t + '" font-size="' + fs + '" fill="#555" font-family="sans-serif" text-anchor="end" dominant-baseline="middle">' + t + '</text>';
      }
    }
    var textFs = Math.max(14, Math.round(C * 0.045));
    f.shapes.forEach(function (sh) {
      var fill = sh.fill || "none", st = 'stroke="#111" stroke-width="2"';
      if (sh.t === "circle") s += '<circle cx="' + sh.cx + '" cy="' + sh.cy + '" r="' + sh.r + '" fill="' + fill + '" ' + st + '/>';
      else if (sh.t === "rect") s += '<rect x="' + sh.x + '" y="' + sh.y + '" width="' + sh.w + '" height="' + sh.h + '" fill="' + fill + '" ' + st + '/>';
      else if (sh.t === "oval") s += '<ellipse cx="' + sh.cx + '" cy="' + sh.cy + '" rx="' + (sh.w / 2) + '" ry="' + (sh.h / 2) + '" fill="' + fill + '" ' + st + '/>';
      else if (sh.t === "star") { var pp = starPoints(sh.cx, sh.cy, sh.r, sh.pts).map(function (p) { return p[0].toFixed(1) + "," + p[1].toFixed(1); }).join(" "); s += '<polygon points="' + pp + '" fill="' + fill + '" ' + st + '/>'; }
      else if (sh.t === "line") s += '<line x1="' + sh.x1 + '" y1="' + sh.y1 + '" x2="' + sh.x2 + '" y2="' + sh.y2 + '" stroke="#111" stroke-width="2.5"/>';
      else if (sh.t === "dot") s += '<circle cx="' + sh.x + '" cy="' + sh.y + '" r="5" fill="#111"/>';
      else if (sh.t === "text") s += '<text x="' + sh.x + '" y="' + sh.y + '" font-size="' + textFs + '" font-weight="700" font-family="sans-serif" fill="#111">' + esc(sh.label) + '</text>';
    });
    return s + "</svg>";
  }

  // Draw the same figure onto a 2D canvas context scaled to `px` (browser + node-canvas)
  function drawFigure(ctx, spec, px) {
    if (isRobotSpec(spec)) { drawRobot(ctx, spec, px); return; }
    var f = parseFigure(spec), C = f.canvas, step = 50;
    var m = f.grid ? C * 0.17 : 0; // margin reserved for axis numbers, in canvas units
    var k = px / (C + m), ox = m * k, oy = m * k;
    function X(x) { return ox + x * k; }
    function Y(y) { return oy + y * k; }
    ctx.save();
    ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, px, px);
    ctx.lineWidth = 1.5; ctx.strokeStyle = "#333"; ctx.strokeRect(ox + 0.75, oy + 0.75, C * k - 1.5, C * k - 1.5);
    if (f.grid) {
      for (var g = step; g < C; g += step) {
        var major = (g % 200 === 0), quarter = !major && (g % 100 === 0);
        ctx.lineWidth = (major ? 3 : quarter ? 2 : 1) * k;
        ctx.strokeStyle = major ? "#7a7a7a" : (quarter ? "#a3a3a3" : "#e2e2e2");
        ctx.beginPath(); ctx.moveTo(X(g), oy); ctx.lineTo(X(g), oy + C * k); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(ox, Y(g)); ctx.lineTo(ox + C * k, Y(g)); ctx.stroke();
      }
      var fs = Math.max(16, C * 0.06) * k, gap = fs * 0.7;
      ctx.fillStyle = "#555"; ctx.font = fs + "px sans-serif";
      ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
      for (var t = 100; t < C; t += 100) { ctx.fillText(String(t), X(t), oy - gap); }
      ctx.textAlign = "right"; ctx.textBaseline = "middle";
      for (var t2 = 100; t2 < C; t2 += 100) { ctx.fillText(String(t2), ox - gap, Y(t2)); }
      ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
    }
    var textFs = Math.max(14, C * 0.045) * k;
    f.shapes.forEach(function (sh) {
      ctx.lineWidth = 2 * k; ctx.strokeStyle = "#111";
      function fillstroke() { if (sh.fill) { ctx.fillStyle = sh.fill; ctx.fill(); } ctx.stroke(); }
      if (sh.t === "circle") { ctx.beginPath(); ctx.arc(X(sh.cx), Y(sh.cy), sh.r * k, 0, 2 * Math.PI); fillstroke(); }
      else if (sh.t === "rect") { ctx.beginPath(); ctx.rect(X(sh.x), Y(sh.y), sh.w * k, sh.h * k); fillstroke(); }
      else if (sh.t === "oval") { ctx.beginPath(); ctx.ellipse(X(sh.cx), Y(sh.cy), (sh.w / 2) * k, (sh.h / 2) * k, 0, 0, 2 * Math.PI); fillstroke(); }
      else if (sh.t === "star") { var pp = starPoints(sh.cx, sh.cy, sh.r, sh.pts); ctx.beginPath(); pp.forEach(function (p, i) { var x = X(p[0]), y = Y(p[1]); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); }); ctx.closePath(); fillstroke(); }
      else if (sh.t === "line") { ctx.lineWidth = 2.5 * k; ctx.beginPath(); ctx.moveTo(X(sh.x1), Y(sh.y1)); ctx.lineTo(X(sh.x2), Y(sh.y2)); ctx.stroke(); }
      else if (sh.t === "dot") { ctx.fillStyle = "#111"; ctx.beginPath(); ctx.arc(X(sh.x), Y(sh.y), 5 * k, 0, 2 * Math.PI); ctx.fill(); }
      else if (sh.t === "text") { ctx.fillStyle = "#111"; ctx.font = "700 " + textFs + "px sans-serif"; ctx.textAlign = "left"; ctx.textBaseline = "alphabetic"; ctx.fillText(sh.label, X(sh.x), Y(sh.y)); }
    });
    ctx.restore();
  }

  /* collect every distinct figure spec used, for pre-rasterization —
   * including robot sub-grids, which live inside a type=robot row's
   * `content` DSL rather than its `figure` column. */
  function figureSpecs(rows) {
    var seen = {}, list = [];
    function add(s) { if (s && !seen[s]) { seen[s] = 1; list.push(s); } }
    rows.forEach(function (r) {
      add(r.figure);
      if (r.type === "robot") robotItemSpecs(r.content).forEach(add);
      if (r.type === "mc") mcItemSpecs(r.content).forEach(add);
    });
    return list;
  }

  /* ------------------------------------------------------------------ *
   * HTML rendering (paged). opts.lineH = writing-line height in px.     *
   * ------------------------------------------------------------------ */
  function lines(n, cls) {
    n = parseInt(n, 10) || 1; var s = '<div class="wl ' + (cls || "") + '">';
    for (var i = 0; i < n; i++) s += '<div class="wline"></div>';
    return s + "</div>";
  }
  function hintN(hint, dflt) { var m = /n\s*=\s*(\d+)/.exec(hint || ""); return m ? +m[1] : dflt; }
  function hintW(hint, dflt) { var m = /w\s*=\s*(\d+)/.exec(hint || ""); return m ? +m[1] : dflt; }
  function hintH(hint, dflt) { var m = /h\s*=\s*(\d+)/.exec(hint || ""); return m ? +m[1] : dflt; }
  function hintNoHead(hint) { return /head\s*=\s*0/.test(String(hint || "")); }
  function hintCols(hint) { var m = /cols\s*=\s*(\d+)/.exec(hint || ""); return m ? +m[1] : null; }
  /* Bare `q` token anywhere in hint (any separator — no formal one is
   * enforced, see README) marks "this row starts a new question". */
  function hintQ(hint) { return /\bq\b/.test(String(hint || "")); }

  /* table content: rows separated by newline, cells by | (shared by all renderers) */
  function tableRows(content) {
    var text = String(content == null ? "" : content).replace(/\r\n/g, "\n");
    return text.split("\n").filter(function (ln) { return ln !== ""; })
      .map(function (ln) { return ln.split("|").map(function (c) { return c.trim(); }); });
  }

  /* match content: one pair per line, left/right separated by :: (shared by
   * all renderers). Author pre-scrambles the right column; never reordered
   * here. */
  function matchPairs(content) {
    var text = String(content == null ? "" : content).replace(/\r\n/g, "\n");
    return text.split("\n").filter(function (ln) { return ln !== ""; })
      .map(function (ln) {
        var i = ln.indexOf("::");
        return i < 0 ? [ln.trim(), ""] : [ln.slice(0, i).trim(), ln.slice(i + 2).trim()];
      });
  }

  function itemHTML(it) {
    var t = it.type;
    if (t === "figure") {
      var w = hintW(it.hint, 230);
      return '<div class="fig" style="max-width:' + w + 'px">' + figureSVG(it.figure || "grid") + '</div>';
    }
    if (t === "code") return '<pre class="code">' + esc(it.content) + "</pre>";
    if (t === "error") return '<pre class="error"><b>Python says:</b> ' + esc(it.content) + "</pre>";
    if (t === "note") return '<div class="note">' + mdInline(it.content) + "</div>";
    if (t === "table") {
      var trows = tableRows(it.content);
      var noHead = hintNoHead(it.hint);
      var h = hintH(it.hint, null);
      var hStyle = h ? (' style="height:' + h + 'px"') : "";
      var out = '<table class="ttable">';
      trows.forEach(function (cells, ri) {
        var isHead = !noHead && ri === 0, tag = isHead ? "th" : "td";
        out += "<tr>" + cells.map(function (c) {
          return "<" + tag + (isHead ? "" : hStyle) + ">" + mdInline(c) + "</" + tag + ">";
        }).join("") + "</tr>";
      });
      return out + "</table>";
    }
    if (t === "match") {
      var mpairs = matchPairs(it.content);
      var mout = '<table class="match">';
      mpairs.forEach(function (pr) {
        mout += '<tr><td class="mterm">' + mdInline(pr[0]) + '</td><td class="mgap"></td>' +
          '<td class="mmeaning">' + mdInline(pr[1]) + "</td></tr>";
      });
      return mout + "</table>";
    }
    if (t === "robot") {
      var ri = parseRobotItem(it.content), rw = hintW(it.hint, 200), rout = "";
      var stem = "";
      if (ri.code) stem += '<pre class="code">' + esc(ri.code) + "</pre>";
      if (ri.grid) stem += '<div class="fig" style="max-width:' + rw + 'px">' + robotSVG(ri.grid) + "</div>";
      if (stem) rout += '<div class="rstem">' + stem + "</div>";
      if (ri.ask) rout += '<div class="rask">' + mdInline(ri.ask) + "</div>";
      if (ri.choices.length) {
        rout += '<div class="rchoices">' + ri.choices.map(function (ch) {
          var body = ch.type === "grid"
            ? '<div class="fig" style="max-width:150px">' + robotSVG(ch.spec) + "</div>"
            : '<span class="rtext">' + mdInline(ch.text) + "</span>";
          return '<div class="rchoice"><span class="rlet">' + esc(ch.letter) + ".</span>" + body + "</div>";
        }).join("") + "</div>";
      }
      return '<div class="robotq">' + rout + "</div>";
    }
    if (t === "mc") {
      var mi = parseMCItem(it.content), mw = hintW(it.hint, 200), mout = "";
      var mstem = "";
      if (mi.code) mstem += '<pre class="code">' + esc(mi.code) + "</pre>";
      if (mi.figure) mstem += '<div class="fig" style="max-width:' + mw + 'px">' + figureSVG(mi.figure) + "</div>";
      if (mstem) mout += '<div class="rstem">' + mstem + "</div>";
      if (mi.ask) mout += '<div class="rask">' + mdInline(mi.ask) + "</div>";
      if (mi.choices.length) {
        mout += '<div class="rchoices">' + mi.choices.map(function (ch) {
          var body = ch.type === "figure"
            ? '<div class="fig" style="max-width:150px">' + figureSVG(ch.spec) + "</div>"
            : '<span class="rtext">' + mdInline(ch.text) + "</span>";
          return '<div class="rchoice"><span class="rlet">' + esc(ch.letter) + ".</span>" + body + "</div>";
        }).join("") + "</div>";
      }
      return '<div class="mcq">' + mout + "</div>";
    }
    if (t === "label") return '<div class="ilabel">' + mdInline(it.content) + "</div>";
    if (t === "lines") return lines(hintN(it.hint, 3));
    if (t === "vocab") {
      return '<div class="vocab"><span class="term">' + mdInline(it.content) + "</span>" + lines(hintN(it.hint, 2)) + "</div>";
    }
    // p (prompt) — text then writing lines (default 2)
    var n = hintN(it.hint, 2);
    return '<div class="prompt"><div class="ptext">' + mdInline(it.content) + "</div>" + (n > 0 ? lines(n) : "") + "</div>";
  }

  /* Split items into questions: a run starting at a `q`-flagged item (or
   * unconditionally the very first item) and absorbing every following item
   * that isn't itself `q`-flagged. This is the atomic unit pagination
   * guarantees will never be split across a page break — see "start of a
   * new question" in README. */
  function groupItems(items) {
    var groups = [], i = 0;
    while (i < items.length) {
      var group = [items[i]]; i++;
      while (i < items.length && !hintQ(items[i].hint)) { group.push(items[i]); i++; }
      groups.push(group);
    }
    return groups;
  }

  /* Render one question's items, grouping consecutive figures that share the
   * same cols=N hint into one side-by-side row instead of stacking them. */
  function groupHTML(group) {
    var out = "", i = 0;
    while (i < group.length) {
      var it = group[i], c = it.type === "figure" ? hintCols(it.hint) : null;
      if (c && c >= 2) {
        var run = [it], j = i + 1;
        while (j < group.length && group[j].type === "figure" && hintCols(group[j].hint) === c) { run.push(group[j]); j++; }
        out += '<div class="figcols">' + run.map(itemHTML).join("") + "</div>";
        i = j;
      } else {
        out += itemHTML(it);
        i++;
      }
    }
    return out;
  }

  function numberedHTML(n, html) {
    return '<div class="qnum"><span class="qno">' + n + '.</span><div class="qbody">' + html + "</div></div>";
  }

  /* One block per question. `numbered` prefixes each with its 1-based
   * position among these items (Part 1 and Part 2 each restart at 1, since
   * they're passed to this separately — see warmupBlocks). */
  function itemsBlocks(items, numbered) {
    return groupItems(items).map(function (group, idx) {
      var html = groupHTML(group);
      return numbered ? numberedHTML(idx + 1, html) : html;
    });
  }
  function itemsHTML(items, numbered) { return itemsBlocks(items, numbered).join(""); }

  /* Blank grid figures for a page-mode fill page (Even mode padding). */
  function fillGridsHTML() {
    return '<div class="figcols">' +
      '<div class="fig" style="max-width:260px">' + figureSVG("grid") + '</div>' +
      '<div class="fig" style="max-width:260px">' + figureSVG("grid") + '</div>' +
      '</div>';
  }

  /* Ordered, paginatable blocks for one warm-up: an atomic header+strip
   * lead block (always starts a page), then section labels and item blocks
   * flowing continuously with no forced section breaks. keepWithNext marks
   * a section label/bar that shouldn't be stranded alone at a page bottom.
   * opts.numberQuestions numbers Part 1 and Part 2 each starting at 1;
   * opts.numberVocab numbers vocabulary separately from either. */
  function warmupBlocks(w, opts) {
    opts = opts || {};
    var blocks = [{ html: headerHTML(w) + stripHTML(w), keepWithNext: false }];
    var vocab = w.vocab || [];
    if (vocab.length) {
      blocks.push({ html: '<div class="seclabel">Vocabulary — write each in your own words</div>', keepWithNext: true });
      itemsBlocks(vocab, opts.numberVocab).forEach(function (h) { blocks.push({ html: h, keepWithNext: false }); });
    }
    blocks.push({ html: '<div class="seclabel">Part 1</div>', keepWithNext: true });
    itemsBlocks(w.part1, opts.numberQuestions).forEach(function (h) { blocks.push({ html: h, keepWithNext: false }); });
    blocks.push({ html: '<div class="part2bar">PART 2</div>', keepWithNext: true });
    itemsBlocks(w.part2, opts.numberQuestions).forEach(function (h) { blocks.push({ html: h, keepWithNext: false }); });
    return blocks;
  }

  function headerHTML(w) {
    return '<table class="hdr"><tr>' +
      '<td class="hc" style="width:52%">Name</td><td class="hc" style="width:28%">Date</td><td class="hc">Period</td></tr>' +
      '<tr><td class="hc">Partner</td><td class="hc">Points ___ / ___</td><td class="hc">Marked by:&nbsp; ☐ me &nbsp; ☐ partner</td></tr></table>' +
      '<div class="titlebar"><span class="wno">Warm-up ' + esc(w.no) + '</span>&nbsp;&mdash;&nbsp;' + esc(w.topic) + '</div>';
  }
  function stripHTML(w) {
    // Label on the left, circle-one options flushed right (A/B/C read consistently).
    function optsRow(label, opts) {
      return '<div class="srow"><span class="slab">' + label + '</span>' +
        '<span class="sopt">' + opts.map(esc).join(' &nbsp;&nbsp; ') + '</span></div>';
    }
    var its = stripItems(w), rows = its.map(function (x) {
      var right;
      if (x.kind === "pace") right = optsRow(esc(x.text), x.opts);
      else if (x.kind === "ican") right = optsRow(esc(x.text), ["got it", "shaky", "not yet"]);
      else right = esc(x.text) + '<div class="wline"></div>';
      return '<tr><td class="sL">' + x.L + "</td><td>" + right + "</td></tr>";
    }).join("");
    return '<div class="striphead">START HERE</div><table class="strip">' + rows + "</table>";
  }

  function warmupHTML(w, opts) {
    opts = opts || {};
    var vocab = w.vocab || [];
    var p1 = headerHTML(w) + stripHTML(w) +
      (vocab.length ? '<div class="seclabel">Vocabulary — write each in your own words</div>' +
        itemsHTML(vocab, opts.numberVocab) : "");
    var p2 = '<div class="seclabel">Part 1</div>' + itemsHTML(w.part1, opts.numberQuestions) +
      '<div class="part2bar">PART 2</div>' +
      itemsHTML(w.part2, opts.numberQuestions);
    return '<section class="page" data-page="' + esc(w.page) + '">' + p1 + '</section>' +
           '<section class="page">' + p2 + "</section>";
  }

  function unitCoverHTML(course, unit, ws) {
    var skills = [];
    ws.forEach(function (w) { (w.ican || []).forEach(function (s) { skills.push(s); }); });
    var vocabCount = ws.reduce(function (a, w) { return a + w.vocab.length; }, 0);
    return '<section class="page cover"><div class="covertag">' + esc(course.toUpperCase()) + '</div>' +
      '<h1>Unit ' + esc(unit) + '</h1>' +
      '<div class="coversub">' + ws.length + ' warm-ups &middot; ' + vocabCount + ' vocabulary terms</div>' +
      '<div class="coverbox"><div class="cbh">By the end of this unit, I can…</div><ul>' +
      uniq(skills).map(function (s) { return "<li>☐ " + esc(s) + "</li>"; }).join("") +
      '</ul></div>' +
      '<div class="coverbox"><div class="cbh">How to use these pages</div>' +
      '<p>Each warm-up is two pages. Page 1 is the header, the <b>START HERE</b> strip (A–E), and Vocabulary. ' +
      'Page 2 is <b>Part 1</b> (everyone) and <b>Part 2</b> (keep going if you finish early). ' +
      'Mark your own or a partner’s work — it does not count against you.</p></div></section>';
  }

  function unitHTML(rows, course, unit, opts) {
    var pages = warmPages(rows, course, unit);
    var ws = pages.map(function (p) { return warmupFromRows(pageRows(rows, course, unit, p)); });
    return unitCoverHTML(course, unit, ws) + ws.map(function (w) { return warmupHTML(w, opts); }).join("");
  }

  function scopeHTML(rows, sel, opts) {
    sel = sel || {}; var scope = sel.scope || "unit";
    if (scope === "warmup") {
      var w = warmupFromRows(pageRows(rows, sel.course, sel.unit, sel.page));
      return warmupHTML(w, opts);
    }
    if (scope === "course") {
      return units(rows, sel.course).map(function (u) { return unitHTML(rows, sel.course, u, opts); }).join("");
    }
    return unitHTML(rows, sel.course, sel.unit, opts);
  }

  /* small nav model for editor/site pickers */
  function warmupCardsHTML(rows, course, unit) {
    return warmPages(rows, course, unit).map(function (p) {
      var w = warmupFromRows(pageRows(rows, course, unit, p));
      return '<button class="wcard" data-page="' + esc(p) + '"><b>Warm-up ' + esc(w.no) + "</b><span>" + esc(w.topic) + "</span></button>";
    }).join("");
  }

  /* print/preview CSS shared by every HTML surface. opts.lineH etc. */
  function styleCSS() {
    return [
"*{box-sizing:border-box}",
":root{--line-h:30px;--fs:13pt;--ink:#111;--rule:#111;--shade:#eee;--accent:#1f3a5f;--fig-max:230px}",
"body{margin:0;background:#f4f4f6;font-family:'Segoe UI',Arial,sans-serif;color:var(--ink)}",
// .page targets 8.3x10.8in rather than the full 8.5x11in sheet — most
// printers can't actually print edge-to-edge, so content sized to the full
// sheet forces users to manually scale down (e.g. to 90-95%) to avoid
// clipping. The 0.1in gap this leaves on every edge is reproduced in print
// (see the @media print rule below), so it's real paper margin, not just a
// screen-preview affordance.
".page{background:#fff;width:8.3in;min-height:10.8in;margin:16px auto;padding:0.6in 0.7in;box-shadow:0 1px 6px rgba(0,0,0,.15);page-break-after:always;font-size:var(--fs)}",
".page:last-child{page-break-after:auto}", // no forced break after the final page — printers otherwise emit one extra blank page
".hdr{width:100%;border-collapse:collapse;margin-bottom:6px}",
".hdr td{border:1px solid var(--rule);padding:16px 6px 5px;font-size:10pt;vertical-align:bottom}",
".titlebar{background:var(--accent);color:#fff;padding:7px 10px;font-weight:600;border-radius:2px}",
".wno{font-weight:800}",
".striphead{font-weight:800;letter-spacing:.06em;margin:12px 0 3px;font-size:10pt}",
".strip{width:100%;border-collapse:collapse}",
".strip td{border:1px solid var(--rule);padding:6px 8px;font-size:10.5pt;vertical-align:top}",
".strip .sL{width:20px;text-align:center;font-weight:800;background:var(--shade)}",
".srow{display:flex;justify-content:space-between;align-items:baseline;gap:18px}",
".srow .sopt{white-space:nowrap;text-align:right}",
".seclabel{font-weight:700;margin:14px 0 4px;border-bottom:2px solid var(--accent);padding-bottom:2px}",
".part2bar{background:var(--shade);border-left:4px solid var(--accent);padding:5px 8px;font-weight:700;margin:14px 0 6px}",
".qnum{display:flex;gap:8px;align-items:flex-start}",
".qnum>.qno{font-weight:800;flex:0 0 auto;min-width:1.4em;color:var(--accent)}",
".qnum>.qbody{flex:1 1 auto;min-width:0}",
".prompt{margin:8px 0}.ptext{margin-bottom:4px}",
".vocab{margin:6px 0}.vocab .term{font-weight:700}",
".ilabel{font-weight:700;margin:8px 0 2px}",
".wl{margin:3px 0}",
".wline{border-bottom:1px solid #9aa;height:var(--line-h)}",
".code{background:#f5f5f5;border:1px solid #ccc;border-left:4px solid #888;padding:8px 10px;font-family:Consolas,monospace;font-size:11pt;white-space:pre-wrap;border-radius:2px}",
".error{background:var(--shade);border:1px solid #ccc;border-left:4px solid #888;padding:8px 10px;font-family:Consolas,monospace;font-size:11pt;white-space:pre-wrap;border-radius:2px}",
".note{border:1px solid var(--rule);padding:8px 10px;margin:8px 0}",
".ttable{width:100%;border-collapse:collapse;margin:8px 0}",
".ttable th,.ttable td{border:1px solid var(--rule);padding:4px 8px;text-align:left;vertical-align:top;overflow-wrap:break-word}",
".ttable td{height:var(--line-h)}",
".ttable th{background:var(--shade);font-weight:700}",
".match{width:100%;border-collapse:collapse;margin:8px 0}",
".match td{vertical-align:top;padding:0 10px;height:var(--line-h)}",
".match .mterm{font-weight:700;width:38%}",
".match .mgap{width:20%}",
".match .mmeaning{width:42%}",
".ic{background:var(--shade);font-family:Consolas,monospace;font-size:0.92em;padding:0 3px}",
".fig{max-width:var(--fig-max);margin:8px 0}.fig svg{display:block;width:100%;height:auto}",
".figcols{display:flex;gap:8px}.figcols .fig{margin:8px 0;flex:0 0 auto}",
".robotq,.mcq{margin:8px 0}",
".rstem{display:flex;gap:14px;align-items:flex-start;flex-wrap:wrap}",
".rstem .code{flex:1 1 220px;margin:0}.rstem .fig{flex:0 0 auto;margin:0}",
".rask{font-weight:700;margin:8px 0 6px}",
".rchoices{display:grid;grid-template-columns:1fr 1fr;gap:8px 16px;margin:6px 0}",
".rchoice{display:flex;gap:6px;align-items:flex-start}",
".rchoice .rlet{font-weight:800;color:var(--accent);flex:0 0 auto}",
".rchoice .fig{margin:0}",
".cover h1{font-size:34pt;margin:.2in 0 0}.covertag{color:var(--accent);font-weight:800;letter-spacing:.12em}",
".coversub{color:#555;margin-bottom:.25in}",
".coverbox{border:1px solid var(--rule);padding:10px 14px;margin:12px 0}.cbh{font-weight:800;margin-bottom:4px}",
".coverbox ul{margin:4px 0;padding-left:18px}.coverbox li{margin:3px 0}",
".wcard{display:block;width:100%;text-align:left;border:1px solid #ccd;background:#fff;padding:8px 10px;margin:4px 0;border-radius:4px;cursor:pointer}",
".wcard b{display:block}.wcard span{color:#666;font-size:12px}",
"@page{size:letter;margin:0}",
"@media print{body{background:#fff}.page{margin:0.1in auto;box-shadow:none;min-height:auto}.noprint{display:none!important}}"
    ].join("\n");
  }

  var API = {
    COLS: COLS, parseCSV: parseCSV, toCSV: toCSV, esc: esc, mdInline: mdInline,
    courses: courses, units: units, warmPages: warmPages, pageRows: pageRows,
    warmupFromRows: warmupFromRows, rowsFromWarmup: rowsFromWarmup, blankWarmup: blankWarmup,
    stripItems: stripItems, parseFigure: parseFigure, starPoints: starPoints,
    figureSVG: figureSVG, drawFigure: drawFigure, figureSpecs: figureSpecs,
    warmupHTML: warmupHTML, unitHTML: unitHTML, scopeHTML: scopeHTML,
    warmupCardsHTML: warmupCardsHTML, unitCoverHTML: unitCoverHTML, styleCSS: styleCSS,
    hintN: hintN, hintW: hintW, hintH: hintH, hintNoHead: hintNoHead, hintCols: hintCols,
    tableRows: tableRows, matchPairs: matchPairs, itemHTML: itemHTML, itemsHTML: itemsHTML,
    itemsBlocks: itemsBlocks, warmupBlocks: warmupBlocks, fillGridsHTML: fillGridsHTML,
    parseRobot: parseRobot, robotSVG: robotSVG, drawRobot: drawRobot,
    parseRobotItem: parseRobotItem, isRobotSpec: isRobotSpec, parseMCItem: parseMCItem
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  if (typeof window !== "undefined") window.L = API;
  if (typeof globalThis !== "undefined" && !globalThis.L) globalThis.L = API;
})();
