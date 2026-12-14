// Our rail world: one map, several lenses. Pure canvas. Data: data/world.json (+ timetable, conflicts, solution, dispatch).
const MapView = (() => {
  const C = {field: '#001450', trk: '#dbe9ee', stn: '#36b8bf', trn: '#f0922e', red: '#ff667e', ok: '#7ee0a1', vio: '#a98bf0', ink: '#eaf1ff', dim: '#8fa6d6'};
  const FONT = '"Noto Sans", system-ui, sans-serif';
  let cv, ctx, W = 0, H = 0, s = 1, ox = 0, oy = 0, lens = 'world', geo = {}, terrainCv = null, started = false;
  const D = {world: null, timetable: null, conflicts: null, solution: null, dispatch: null, demand: null, disruptions: null, costs: null, lineplan: null, harness: null, process: null, validation: null, crew: null};
  const opts = {T: 1, speed: 1.25, solved: true};
  const st = {t0: performance.now(), routes: [], seen: null, fresh: {}, hits: [], dis: new Set(), policy: 'detour'};
  const X = x => ox + x * s, Y = y => oy + y * s;
  // clicked disruptions survive a reload (stored in this browser)
  function saveDis() { try { localStorage.setItem('amore.disruptions', JSON.stringify({dis: [...st.dis], policy: st.policy})); } catch {} }
  try { const j = JSON.parse(localStorage.getItem('amore.disruptions') || 'null'); if (j) { st.dis = new Set(j.dis || []); st.policy = j.policy || 'detour'; } } catch {}

  // ------------------------------------------------------------ helpers
  function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  function hash(str) { let h = 2166136261; for (const c of String(str)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; }
  function spline(pts, n = 20) {
    const P = [pts[0], ...pts, pts[pts.length - 1]], o = [];
    for (let i = 1; i < P.length - 2; i++) for (let j = 0; j < n; j++) {
      const t = j / n, t2 = t * t, t3 = t2 * t, f = (a, b, c, d) => .5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      o.push([f(P[i - 1][0], P[i][0], P[i + 1][0], P[i + 2][0]), f(P[i - 1][1], P[i][1], P[i + 1][1], P[i + 2][1])]);
    }
    o.push(pts[pts.length - 1]); return o;
  }
  function offset(poly, d) { return poly.map((p, i) => { const a = poly[Math.max(0, i - 1)], b = poly[Math.min(poly.length - 1, i + 1)], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1; return [p[0] - dy / l * d, p[1] + dx / l * d]; }); }
  function lengths(poly) { const L = [0]; for (let i = 1; i < poly.length; i++) L.push(L[i - 1] + Math.hypot(poly[i][0] - poly[i - 1][0], poly[i][1] - poly[i - 1][1])); return L; }
  function pointAt(poly, L, u) {
    const d = Math.max(0, Math.min(1, u)) * L[L.length - 1]; let i = 1; while (i < L.length - 1 && L[i] < d) i++;
    const k = (d - L[i - 1]) / ((L[i] - L[i - 1]) || 1), a = poly[i - 1], b = poly[i];
    return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, Math.atan2(b[1] - a[1], b[0] - a[0])];
  }
  const stations = () => D.world?.stations || [];
  const S = id => stations().find(x => x.id === id || x.name === id);
  const key = (a, b) => a < b ? a + '-' + b : b + '-' + a;
  function link(a, b) { const sa = S(a), sb = S(b); if (!sa || !sb) return null; const g = geo[key(sa.id, sb.id)]; if (!g) return null; return g.a === sa.id ? g : {...g, poly: [...g.poly].reverse()}; }
  function stroke(poly, col, lw, dash) {
    ctx.beginPath(); poly.forEach((p, i) => i ? ctx.lineTo(X(p[0]), Y(p[1])) : ctx.moveTo(X(p[0]), Y(p[1])));
    ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.setLineDash(dash || []); ctx.stroke(); ctx.setLineDash([]);
  }
  function txt(t, x, y, px, col = C.ink, align = 'center', w = 500, halo = true) {
    ctx.font = `${w} ${px}px ${FONT}`; ctx.textAlign = align; ctx.textBaseline = 'middle';
    if (halo) { ctx.strokeStyle = 'rgba(0,14,58,.9)'; ctx.lineWidth = px * .32; ctx.lineJoin = 'round'; ctx.strokeText(t, x, y); }
    ctx.fillStyle = col; ctx.fillText(t, x, y);
  }
  function chip(t, x, y, px, fill, col, align = 'center', strokeCol) {
    ctx.font = `600 ${px}px ${FONT}`; const w = ctx.measureText(t).width + px * 1.1, h = px * 1.75, x0 = align === 'center' ? x - w / 2 : align === 'left' ? x : x - w;
    ctx.beginPath(); ctx.roundRect(x0, y - h / 2, w, h, h / 2); ctx.fillStyle = fill; ctx.fill(); if (strokeCol) { ctx.strokeStyle = strokeCol; ctx.lineWidth = 1.5; ctx.stroke(); }
    ctx.fillStyle = col; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(t, x0 + px * .55, y + 1); return w;
  }
  const px = (min, k) => Math.max(min, k * s);
  const hhmm = m => { m = ((Math.floor(m) % 1440) + 1440) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };

  // ------------------------------------------------------------ geometry
  function build() {
    geo = {}; const w = D.world; if (!w) return;
    const now = performance.now(), keys = new Set();
    for (const t of stations()) keys.add('s:' + t.id);
    for (const l of w.links || []) {
      const a = S(l.a), b = S(l.b); if (!a || !b) continue;
      const poly = spline([[a.x, a.y], ...(l.via || []), [b.x, b.y]]);
      geo[key(a.id, b.id)] = {a: a.id, b: b.id, poly, L: lengths(poly), tracks: l.tracks || 1, link: l}; keys.add('l:' + key(a.id, b.id) + ':' + (l.tracks || 1));
    }
    if (st.seen) for (const k of keys) if (!st.seen.has(k)) st.fresh[k] = now;
    st.seen = keys;
    st.routes = (w.services || []).map(sv => {
      let poly = []; for (let i = 1; i < (sv.route || []).length; i++) { const g = link(sv.route[i - 1], sv.route[i]); if (g) poly = poly.concat(poly.length ? g.poly.slice(1) : g.poly); }
      return {sv, poly, L: lengths(poly.length > 1 ? poly : [[0, 0], [0, 0]])};
    }).filter(r => r.poly.length > 1);
    terrainCv = null;
  }
  function size() {
    const d = devicePixelRatio || 1; W = cv.clientWidth; H = cv.clientHeight; cv.width = W * d; cv.height = H * d; ctx.setTransform(d, 0, 0, d, 0, 0);
    const [ww, wh] = D.world?.size || [160, 90]; s = Math.min(W / ww, H / wh); ox = (W - ww * s) / 2; oy = (H - wh * s) / 2; terrainCv = null;
  }

  // ------------------------------------------------------------ terrain (cached)
  function town(c, x, y, size, seed) {
    const r = rng(seed), n = 10 + size * 14, R = 2.2 + size * 1.5;
    for (let i = 0; i < n; i++) {
      const a = r() * 6.283, d = Math.pow(r(), .7) * R, bx = x + Math.cos(a) * d * 1.35, by = y + Math.sin(a) * d * .8, w = .55 + r() * .9, h = .45 + r() * .6;
      c.fillStyle = `rgba(${200 + r() * 40 | 0},${215 + r() * 25 | 0},235,${.16 + r() * .2})`; c.fillRect(X(bx - w / 2), Y(by - h / 2), w * s, h * s);
    }
  }
  const freeTowns = () => (D.world?.terrain?.towns || []).filter(t => !stations().some(q => Math.hypot(q.x - t.x, q.y - t.y) < 6));
  function terrain() {
    if (terrainCv) return terrainCv;
    const d = devicePixelRatio || 1; terrainCv = document.createElement('canvas'); terrainCv.width = W * d; terrainCv.height = H * d;
    const c = terrainCv.getContext('2d'); c.setTransform(d, 0, 0, d, 0, 0);
    const g = c.createRadialGradient(W * .45, H * .45, 0, W * .5, H * .5, W * .75); g.addColorStop(0, '#0a2468'); g.addColorStop(1, '#001450'); c.fillStyle = g; c.fillRect(0, 0, W, H);
    const [ww, wh] = D.world?.size || [160, 90]; c.strokeStyle = 'rgba(207,227,232,.04)'; c.lineWidth = 1;
    for (let x = 0; x <= ww; x += 8) { c.beginPath(); c.moveTo(X(x), 0); c.lineTo(X(x), H); c.stroke(); }
    for (let y = 0; y <= wh; y += 8) { c.beginPath(); c.moveTo(0, Y(y)); c.lineTo(W, Y(y)); c.stroke(); }
    const T = D.world?.terrain || {};
    for (const h of T.hills || []) for (let k = 1; k <= 4; k++) { c.beginPath(); c.ellipse(X(h.x + k * .6), Y(h.y - k * .3), h.r * s * (1 - k * .2), h.r * s * .62 * (1 - k * .2), -.2, 0, 6.3); c.strokeStyle = `rgba(160,190,235,${.07 + k * .025})`; c.lineWidth = 1.2; c.stroke(); }
    for (const f of T.forests || []) { const r = rng(hash('f' + f.x + f.y)); for (let i = 0; i < f.r * 9; i++) { const a = r() * 6.283, dd = Math.sqrt(r()) * f.r; c.beginPath(); c.arc(X(f.x + Math.cos(a) * dd * 1.3), Y(f.y + Math.sin(a) * dd * .75), (.5 + r() * .7) * s, 0, 6.3); c.fillStyle = `rgba(40,${150 + r() * 40 | 0},140,${.10 + r() * .10})`; c.fill(); } }
    if (T.river) { const p = spline(T.river, 14); const dr = (col, lw) => { c.beginPath(); p.forEach((q, i) => i ? c.lineTo(X(q[0]), Y(q[1])) : c.moveTo(X(q[0]), Y(q[1]))); c.strokeStyle = col; c.lineWidth = lw; c.lineCap = 'round'; c.lineJoin = 'round'; c.stroke(); };
      dr('rgba(40,110,220,.35)', 3.6 * s); dr('#0d3f9e', 2.9 * s); dr('rgba(120,180,255,.10)', 1.1 * s); }
    for (const l of T.lakes || []) { c.beginPath(); c.ellipse(X(l.x), Y(l.y), l.rx * s, l.ry * s, .15, 0, 6.3); c.fillStyle = '#0d3f9e'; c.fill(); c.strokeStyle = 'rgba(40,110,220,.5)'; c.lineWidth = 2; c.stroke(); }
    for (const r of D.world?.roads || []) { const a = S(r.a), b = S(r.b); if (!a || !b) continue; const p = spline([[a.x, a.y], ...(r.via || []), [b.x, b.y]]);
      const dr = (col, lw) => { c.beginPath(); p.forEach((q, i) => i ? c.lineTo(X(q[0]), Y(q[1])) : c.moveTo(X(q[0]), Y(q[1]))); c.strokeStyle = col; c.lineWidth = lw; c.lineCap = 'round'; c.lineJoin = 'round'; c.stroke(); };
      dr('rgba(0,10,40,.8)', 1.3 * s); dr('rgba(235,200,130,.55)', .8 * s); }  // roads (motorways): sand-coloured
    for (const t of T.towns || []) town(c, t.x, t.y, t.size || 1, hash('t' + t.x + t.y));
    for (const t of stations()) if (!(T.towns || []).some(q => Math.hypot(q.x - t.x, q.y - t.y) < 6)) town(c, t.x, t.y + (t.label === 'n' ? 3 : -3), t.size || 1, hash(t.id));
    for (const t of freeTowns()) { c.beginPath(); c.arc(X(t.x), Y(t.y), 5.2 * s, 0, 6.3); c.setLineDash([6, 7]); c.strokeStyle = 'rgba(240,146,46,.55)'; c.lineWidth = 1.5; c.stroke(); c.setLineDash([]); }
    return terrainCv;
  }

  // ------------------------------------------------------------ layers
  function freshK(k) { const t = st.fresh[k]; if (!t) return 0; const a = (performance.now() - t) / 4000; if (a > 1) { delete st.fresh[k]; return 0; } return 1 - a; }
  function drawTracks(alpha = 1, only) {
    for (const g of Object.values(geo)) {
      if (only && !only(g)) continue;
      const f = freshK('l:' + key(g.a, g.b) + ':' + g.tracks); if (f) stroke(g.poly, `rgba(240,146,46,${.55 * f})`, 2.2 * s);
      ctx.globalAlpha = alpha;
      if (g.tracks >= 2) { stroke(offset(g.poly, 1.05), C.trk, px(1.6, .3)); stroke(offset(g.poly, -1.05), C.trk, px(1.6, .3)); } else stroke(g.poly, C.trk, px(1.8, .34));
      ctx.globalAlpha = 1;
    }
  }
  function drawStations(alpha = 1, names = true) {
    for (const t of stations()) {
      const f = freshK('s:' + t.id); if (f) { ctx.beginPath(); ctx.arc(X(t.x), Y(t.y), (3 + 9 * (1 - f)) * s, 0, 6.3); ctx.strokeStyle = `rgba(240,146,46,${f})`; ctx.lineWidth = 3; ctx.stroke(); }
      ctx.globalAlpha = alpha; const w = (4.2 + (t.size || 1) * 1.3) * s, h = 1.9 * s;
      ctx.beginPath(); ctx.roundRect(X(t.x) - w / 2, Y(t.y) - h / 2, w, h, h / 2); ctx.fillStyle = C.stn; ctx.fill(); ctx.strokeStyle = '#001450'; ctx.lineWidth = 2; ctx.stroke();
      if (names) txt(t.name, X(t.x), Y(t.y) + (t.label === 'n' ? -3.1 : 3.3) * s, px(13, 1.75 + (t.size || 1) * .16), C.ink, 'center', 600);
      ctx.globalAlpha = 1;
    }
    ctx.globalAlpha = alpha; for (const t of freeTowns()) txt(t.name || '?', X(t.x), Y(t.y), 2.4 * s, 'rgba(240,146,46,.85)', 'center', 600); ctx.globalAlpha = 1;
  }

  // ------------------------------------------------------------ time and trains
  function range(tt) { let a = 1e9, b = -1e9; for (const tr of tt?.trains || []) for (const p of tr.stops || []) { a = Math.min(a, p.dep ?? p.arr); b = Math.max(b, p.arr ?? p.dep); } return a < b ? [a - 4, b + 6] : null; }
  function simTime() {
    const el = (performance.now() - st.t0) / 1000 * opts.speed, r = range(D.timetable);
    if (opts.freeze != null) return opts.freeze; if (!r) return 360 + el; return r[0] + el % (r[1] - r[0]);
  }
  function trainsFrom(tt, t) {
    const out = [];
    for (const tr of tt?.trains || []) { const p = tr.stops || []; if (p.length < 2) continue;
      const lab = tr.service || tr.id;
      for (let i = 0; i < p.length; i++) {
        const arr = p[i].arr ?? p[i].dep, dep = p[i].dep ?? p[i].arr;
        if (t >= arr && t <= dep) { const q = S(p[i].station); if (q) { const g = i < p.length - 1 ? link(p[i].station, p[i + 1].station) : null; out.push({id: tr.id, lab, x: q.x, y: q.y, ang: g ? pointAt(g.poly, g.L, 0)[2] : 0, at: q.id}); } break; }
        if (i < p.length - 1) { const a2 = p[i + 1].arr ?? p[i + 1].dep; if (t > dep && t < a2) { const g = link(p[i].station, p[i + 1].station); if (g) { const wt = p[i + 1].wait || 0, run = a2 - wt - dep, q = pointAt(g.poly, g.L, wt ? Math.min(1, (t - dep) / run) * .88 : (t - dep) / (a2 - dep));  /* wait = blocked before a full station */ const o = g.tracks >= 2 ? 1.05 : 0; out.push({id: tr.id, lab, x: q[0] - Math.sin(q[2]) * o, y: q[1] + Math.cos(q[2]) * o, ang: q[2], on: key(g.a, g.b), waiting: wt && t > a2 - wt ? S(p[i + 1].station).id : null}); /* double track: right-hand track per direction */ } break; } }
      }
    }
    return out;
  }
  function shuttle(t) {
    const out = []; st.routes.forEach((r, ri) => { const n = r.sv.trains || 1, period = (r.sv.minutes || 40) * 1.1;
      for (let k = 0; k < n; k++) { const ph = ((t / period) + k * 2 / n + ri * .37) % 2, u = ph < 1 ? ph : 2 - ph, p = pointAt(r.poly, r.L, u); out.push({id: r.sv.id + '#' + k, lab: r.sv.id, x: p[0], y: p[1], ang: p[2] + (ph < 1 ? 0 : Math.PI)}); } });
    return out;
  }
  const trains = t => D.timetable ? trainsFrom(D.timetable, t) : shuttle(t);
  // replan the timetable around blocked lines: cancel the train, or detour it on the shortest open path (1 min per 3 units)
  function path(a, b) {
    const dist = {[a]: 0}, prev = {}, todo = new Set(stations().map(x => x.id));
    while (todo.size) { let u = null; for (const v of todo) if (dist[v] != null && (u == null || dist[v] < dist[u])) u = v; if (u == null || u === b) break; todo.delete(u);
      for (const [k, g] of Object.entries(geo)) { if (st.dis.has(k) || (g.a !== u && g.b !== u)) continue; const v = g.a === u ? g.b : g.a, d = dist[u] + g.L[g.L.length - 1];
        if (dist[v] == null || d < dist[v]) { dist[v] = d; prev[v] = u; } } }
    if (dist[b] == null) return null; const p = [b]; while (p[0] !== a) p.unshift(prev[p[0]]); return p;
  }
  function replan(tt) {
    const out = {trains: [], cancelled: [], detoured: new Set(), extra: 0};
    for (const tr of tt?.trains || []) {
      const p = tr.stops || [], ns = [{...p[0]}]; let shift = 0, ok = true;
      for (let i = 1; i < p.length; i++) { const a = p[i - 1], b = p[i], k = key(S(a.station)?.id, S(b.station)?.id);
        if (!st.dis.has(k)) { ns.push({...b, arr: b.arr + shift, ...(b.dep != null ? {dep: b.dep + shift} : {})}); continue; }
        if (st.policy === 'cancel') { ok = false; break; }
        const q = path(S(a.station).id, S(b.station).id); if (!q) { ok = false; break; }
        let tm = ns[ns.length - 1].dep ?? (a.dep + shift);
        for (let j = 1; j < q.length; j++) { const g = geo[key(q[j - 1], q[j])]; tm += Math.ceil(g.L[g.L.length - 1] / 3); if (j < q.length - 1) ns.push({station: q[j], arr: tm, dep: tm}); }
        const add = tm - (b.arr + shift); shift += add; out.extra += add; out.detoured.add(tr.id);
        ns.push({...b, arr: b.arr + shift, ...(b.dep != null ? {dep: b.dep + shift} : {})}); }
      if (ok) out.trains.push({...tr, stops: ns}); else out.cancelled.push(tr.id);
    }
    return out;
  }
  // station capacity: at most `platforms` trains in a station; a train that finds it full waits on the track before it
  const TURN = 10, cap = id => S(id)?.platforms || 99;
  function capacity(trs) {
    const T = trs.map(tr => ({...tr, stops: tr.stops.map(x => ({...x}))})), occ = {}, todo = [];
    T.forEach((tr, i) => tr.stops.forEach((x, k) => { if (k > 0) todo.push([i, k]); }));
    while (todo.length) {
      todo.sort((u, v) => T[u[0]].stops[u[1]].arr - T[v[0]].stops[v[1]].arr); const [i, k] = todo.shift(), p = T[i].stops, x = p[k], id = S(x.station)?.id;
      const stay = (x.dep ?? x.arr + TURN) - x.arr, iv = occ[id] = occ[id] || []; let a = x.arr;
      for (let n = 0; n < 50; n++) { const busy = iv.filter(([f, e]) => f <= a && a < e); if (busy.length < cap(id)) break; a = Math.min(...busy.map(b => b[1])); }
      const w = a - x.arr; if (w > 0) { x.wait = (x.wait || 0) + w; for (let j = k; j < p.length; j++) { p[j].arr += w; if (p[j].dep != null && j > k - 1) p[j].dep += w; } }
      iv.push([x.arr, x.arr + stay]);
    }
    return T;
  }
  function inStation(trs, t) { const n = {}, q = {};
    for (const tr of trs) tr.stops.forEach((x, k) => { if (k === 0) return; const id = S(x.station)?.id; if (x.arr <= t && t < (x.dep ?? x.arr + TURN)) n[id] = (n[id] || 0) + 1; if (x.wait && x.arr - x.wait <= t && t < x.arr) q[id] = (q[id] || 0) + 1; });
    return {n, q}; }
  function drawLoad(trs, t) { const {n, q} = inStation(trs, t);
    for (const sta of stations()) { if (!sta.platforms) continue; const k = n[sta.id] || 0, full = k >= sta.platforms, y = Y(sta.y) + (sta.label === 'n' ? 3.4 : -3.4) * s;
      chip(`${k}/${sta.platforms}${q[sta.id] ? ' +' + q[sta.id] + ' waiting' : ''}`, X(sta.x) + 5.5 * s, y, px(11, 1.25), full ? C.red : '#123a8a', full ? '#001450' : C.ink, 'left', full ? '#fff' : C.stn); } }
  // the plan as it runs: solved (or plain) timetable, around disruptions, through station capacity
  // cost of the running plan against the timetable (data/costs.json): delay per minute, cancellation, extra detour minutes
  function costOf(R) {
    const c = D.costs; if (!c || !D.timetable) return null; const ref = {}; D.timetable.trains.forEach(tr => ref[tr.id] = tr);
    const cls = id => String(ref[id]?.service || id).split(' ')[0], last = tr => tr.stops[tr.stops.length - 1].arr;
    let delay = 0, cancel = 0;
    for (const tr of R.trains) if (ref[tr.id]) delay += Math.max(0, last(tr) - last(ref[tr.id])) * (c.delay_per_min?.[cls(tr.id)] || 0);
    for (const id of R.cancelled) cancel += c.cancel_per_train?.[cls(id)] || 0;
    const detour = R.extra * (c.detour_per_extra_min || 0);
    return {delay, cancel, detour, total: delay + cancel + detour, cur: c.currency || '€'};
  }
  const costChip = R => { const k = costOf(R); return k ? [[`cost ${k.cur} ${Math.round(k.total).toLocaleString('en')}`, C.trn, '#001450'], [`delay ${Math.round(k.delay).toLocaleString('en')} · cancel ${k.cancel.toLocaleString('en')} · detour ${k.detour.toLocaleString('en')}`, '#123a8a', C.ink, C.trn]] : []; };
  // delay of each train right now: at its next stop, running plan vs timetable; a chip on top of the train
  function delayNow(tr, t) { const ref = D.timetable?.trains.find(x => x.id === tr.id); if (!ref) return 0;
    const nx = tr.stops.find((x, k) => k > 0 && x.arr >= t && ref.stops.some(r => r.station === x.station)) || tr.stops[tr.stops.length - 1], r = ref.stops.find(x => x.station === nx.station);
    return r ? Math.max(0, (nx.arr ?? nx.dep) - (r.arr ?? r.dep)) : 0; }
  function drawDelays(R, on, t) { let sum = 0;
    for (const x of on) { const tr = R.trains.find(y => y.id === x.id); if (!tr) continue; const d = delayNow(tr, t); sum += d;
      if (d >= 1) chip(`+${Math.round(d)}`, X(x.x), Y(x.y) - 2.6 * s, px(11, 1.3), C.red, '#001450'); }
    txt(`delay now: ${Math.round(sum)} min`, W - 24, H - 6.2 * s - 30, px(20, 2.8), sum ? C.red : C.ok, 'right', 600, false); }
  const running = () => { const R = replan(D.solution || D.timetable); R.trains = capacity(R.trains); return R; };
  function drawTrain(tr, col = C.trn, label = true) {
    const L = 5.6 * s, hgt = 2.1 * s; ctx.save(); ctx.translate(X(tr.x), Y(tr.y)); const flip = Math.cos(tr.ang) < 0; ctx.rotate(tr.ang);
    ctx.beginPath(); ctx.roundRect(-L / 2, -hgt / 2, L, hgt, hgt / 2); ctx.fillStyle = col; ctx.shadowColor = col; ctx.shadowBlur = 10; ctx.fill(); ctx.shadowBlur = 0;
    ctx.fillStyle = '#001450'; ctx.beginPath(); ctx.arc(L / 2 - hgt * .45, 0, hgt * .22, 0, 6.3); ctx.fill();
    if (label) { if (flip) ctx.rotate(Math.PI); ctx.font = `600 ${px(10, 1.3)}px ${FONT}`; ctx.fillStyle = '#001450'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(String(tr.lab).slice(0, 6), (flip ? 1 : -1) * hgt * .15, 1); }
    ctx.restore();
  }
  function title(t, sub) { if (opts.bare) return; ctx.font = `600 ${px(15, 1.5)}px ${FONT}`; ctx.fillStyle = C.stn; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(t.toUpperCase(), 22, 30); if (sub) txt(sub, 22, 30 + 2.4 * s, px(12, 1.25), C.dim, 'left', 400, false); }
  function clock(t) { txt(hhmm(t), 22, H - 6.2 * s - 30, px(20, 2.8), C.ink, 'left', 600, false); }
  function bottomChips(list) { let x = 22; const y = H - 3.2 * s - 30; for (const [t, fill, col, sc] of list) x += chip(t, x, y, px(14, 1.5), fill, col, 'left', sc) + 8; }

  // ------------------------------------------------------------ lenses
  const LENS = {
    world(t) { drawTracks(); drawStations(); if (D.timetable) { const R = running(); const on = trainsFrom({trains: R.trains}, t); on.forEach(tr => drawTrain(tr, tr.waiting || R.detoured.has(tr.id) ? C.red : C.trn)); drawLoad(R.trains, t); drawDelays(R, on, t); bottomChips(costChip(R)); } else trains(t).forEach(tr => drawTrain(tr));  /* solved timetable + disruptions + station capacity */ if (D.timetable || st.routes.length) clock(t);
      if (!stations().length && !Object.keys(D.world?.terrain || {}).length) txt('an empty world', W / 2, H / 2, px(18, 2.2), 'rgba(207,227,232,.35)', 'center', 400, false); },

    tokens() {
      drawTracks(.35); const tk = opts.tokens || {};
      for (const sta of stations()) {
        const parts = tk[sta.name] || [sta.name]; ctx.font = `600 ${1.7 * s}px ${FONT}`;
        const ws = parts.map(p => ctx.measureText(p).width + 1.1 * s), tot = ws.reduce((a, b) => a + b + 3, 0); let x = X(sta.x) - tot / 2;
        parts.forEach((p, i) => { const hue = [C.stn, C.trn, C.vio, C.ok][(hash(p) + i) % 4]; ctx.beginPath(); ctx.roundRect(x, Y(sta.y) - 1.5 * s, ws[i], 3 * s, 5); ctx.fillStyle = hue; ctx.fill(); ctx.fillStyle = '#001450'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(p.replace(/ /g, '·'), x + ws[i] / 2, Y(sta.y) + 1); x += ws[i] + 3; });
        if (tk[sta.name]) txt(parts.length + (parts.length === 1 ? ' token' : ' tokens'), X(sta.x), Y(sta.y) + 3.4 * s, 1.2 * s, C.dim, 'center', 400);
      }
      for (const g of Object.values(geo)) { const m = pointAt(g.poly, g.L, .5); chip(`"${g.a}","${g.b}",${g.tracks}`, X(m[0]), Y(m[1]), 1.05 * s, 'rgba(0,14,58,.85)', C.dim, 'center', 'rgba(143,166,214,.4)'); }
      title('Tokens', 'the map as the model reads it');
      if (opts.worldTokens) txt(`this world = ${opts.worldTokens.toLocaleString('en')} tokens`, W - 24, H - 3.2 * s - 30, px(16, 1.9), C.ink, 'right', 600, false);
    },

    // next token = next station; width = probability; the dots are samples
    prob(t) {
      const P = opts.prob; drawTracks(.3); drawStations(.55);
      title('Next token', 'the model does not know the way: it has a probability for every continuation');
      if (!P || !S(P.at)) { txt('ask the agent: where does the train go next?', W / 2, H * .16, px(16, 2), C.dim, 'center', 400); return; }
      const z = P.options.map(o => Math.exp(o.logprob / opts.T)), sum = z.reduce((a, b) => a + b, 0) || 1, p = z.map(v => v / sum), mx = Math.max(...p);
      const el = (performance.now() - st.t0) / 1000;
      P.options.forEach((o, i) => { const g = link(P.at, o.to); if (!g) return; stroke(g.poly, `rgba(240,146,46,${.25 + .6 * p[i] / mx})`, 3 + 5.5 * s * p[i]);
        const to = S(o.to); txt((p[i] * 100).toFixed(0) + ' %', X(to.x), Y(to.y) + (to.label === 'n' ? 5.6 : -5.2) * s, px(22, 3.4), C.trn, 'center', 600); });
      const dt = .55, k0 = Math.floor(el / dt);
      for (let k = k0; k > k0 - 5; k--) { const r = rng(k * 7919 + 13)(); let acc = 0, i = 0; for (; i < p.length - 1; i++) { acc += p[i]; if (r < acc) break; }
        const g = link(P.at, P.options[i].to), u = (el - k * dt) / (dt * 4.2); if (!g || u > 1) continue; const q = pointAt(g.poly, g.L, u);
        ctx.beginPath(); ctx.arc(X(q[0]), Y(q[1]), .75 * s, 0, 6.3); ctx.fillStyle = '#fff'; ctx.shadowColor = C.trn; ctx.shadowBlur = 14; ctx.fill(); ctx.shadowBlur = 0; }
      const at = S(P.at); ctx.beginPath(); ctx.arc(X(at.x), Y(at.y), 3.2 * s, 0, 6.3); ctx.strokeStyle = C.trn; ctx.lineWidth = 3; ctx.stroke();
      let x = 22; const y = 30 + 5.2 * s; (P.prompt || []).forEach(tok => { x += chip(tok.replace(/ /g, '·'), x, y, px(13, 1.45), '#123a8a', C.ink, 'left', C.stn) + 5; }); chip('?', x, y, px(13, 1.45), C.trn, '#001450', 'left');
      txt(`T = ${opts.T.toFixed(2)}`, W - 24, H - 3.2 * s - 30, px(20, 2.8), C.trn, 'right', 600, false);
      const list = [[(P.model || 'model') + ' · on our server', '#123a8a', C.ink, C.stn]];
      if (P.share != null) list.push([`a station name at all: ${(P.share * 100).toFixed(P.share < .1 ? 1 : 0)} %`, '#123a8a', C.ink, C.trn]);
      if (P.top) list.push([`its favourite word: "${P.top.token.trim()}" ${(P.top.p * 100).toFixed(0)} %`, '#123a8a', C.ink, C.trn]);
      bottomChips(list);
    },

    // single track = shared resource, order = yes/no decision
    model(t) {
      const single = Object.values(geo).filter(g => g.tracks < 2), solved = !!D.solution && opts.solved !== false;
      drawTracks(.3, g => g.tracks >= 2); single.forEach(g => { stroke(g.poly, 'rgba(169,139,240,.28)', 1.7 * s); stroke(g.poly, C.vio, px(2, .4)); });
      drawStations(.9); const tr = solved ? trainsFrom(D.solution, t) : trains(t); tr.forEach(x => drawTrain(x, solved ? C.ok : C.trn));
      const conf = D.conflicts?.conflicts; let live = 0;
      single.forEach(g => { const m = pointAt(g.poly, g.L, .5); let n = 0, clash = false;
        if (conf) { const mine = conf.filter(c => { const a = S(c.a), b = S(c.b); return a && b && key(a.id, b.id) === key(g.a, g.b); }); n = mine.length; clash = !solved && mine.some(c => t >= (c.from ?? 0) - 2 && t <= (c.to ?? 0) + 2); }
        else { const on = tr.filter(x => x.on === key(g.a, g.b) || (!D.timetable && g.poly.some(p => Math.hypot(p[0] - x.x, p[1] - x.y) < .9))); clash = !solved && on.length >= 2 && on.some(a => on.some(b => Math.cos(a.ang - b.ang) < 0)); }
        if (clash) { live++; const pu = 1 + .25 * Math.sin(performance.now() / 160); ctx.beginPath(); ctx.arc(X(m[0]), Y(m[1]), 4.2 * s * pu, 0, 6.3); ctx.strokeStyle = C.red; ctx.lineWidth = 3; ctx.stroke(); stroke(g.poly, 'rgba(255,102,126,.55)', 1.7 * s); }
        const hot = clash || (n && !solved);
        ctx.beginPath(); ctx.arc(X(m[0]), Y(m[1]), 1.9 * s, 0, 6.3); ctx.fillStyle = clash ? C.red : solved && n ? '#0d3a2a' : '#1b1450'; ctx.fill(); ctx.strokeStyle = hot ? C.red : solved && n ? C.ok : C.vio; ctx.lineWidth = 2; ctx.stroke();
        if (n) txt(solved ? '✓' : String(n), X(m[0]), Y(m[1]) + 1, 1.9 * s, clash ? '#001450' : solved ? C.ok : C.red, 'center', 600, false);
        else { ctx.strokeStyle = clash ? '#001450' : C.vio; ctx.lineWidth = 2; const q = .8 * s; [[-1, -.35], [1, .35]].forEach(([dir, dy]) => { ctx.beginPath(); ctx.moveTo(X(m[0]) - q * dir, Y(m[1]) + dy * s); ctx.lineTo(X(m[0]) + q * dir, Y(m[1]) + dy * s); ctx.lineTo(X(m[0]) + q * dir * .45, Y(m[1]) + dy * s - .3 * s); ctx.moveTo(X(m[0]) + q * dir, Y(m[1]) + dy * s); ctx.lineTo(X(m[0]) + q * dir * .45, Y(m[1]) + dy * s + .3 * s); ctx.stroke(); }); } });
      title('Optimisation model', 'violet = one track, two directions: who goes first is a yes/no decision');
      const nt = (D.timetable?.trains || []).length || tr.length, list = [[`${single.length} shared sections`, C.vio, '#001450'], [`${nt} trains`, C.trn, '#001450']];
      if (conf) list.push([`${conf.length} conflict${conf.length === 1 ? '' : 's'} in the plan`, solved ? '#123a8a' : C.red, solved ? C.ink : '#001450', C.red]); else if (live) list.push([`${live} conflict${live > 1 ? 's' : ''} now`, C.red, '#001450']);
      if (D.solution) list.push([`MILP${solved ? '' : ' (hidden)'}: Σ +${D.solution.total_delay_min ?? '?'} min`, solved ? C.ok : '#123a8a', solved ? '#001450' : C.ink, C.ok]);
      bottomChips(list); clock(t);
    },

    // travel demand: one curved band per direction, width = trips per day (static: no transport yet)
    demand() {
      drawTracks(.25); const od = D.demand?.od || [], mx = Math.max(1, ...od.map(o => o.trips)), el = (performance.now() - st.t0) / 1000;
      let tot = 0;
      for (const o of od) { const a = S(o.from), b = S(o.to); if (!a || !b || !o.trips) continue; tot += o.trips;
        const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1, bend = l * .12, m = [(a.x + b.x) / 2 - dy / l * bend, (a.y + b.y) / 2 + dx / l * bend];
        const poly = spline([[a.x, a.y], m, [b.x, b.y]]), L = lengths(poly), w = 2 + 9 * s * o.trips / mx;
        stroke(poly, 'rgba(169,139,240,.55)', w);
        const c = pointAt(poly, L, .5); chip(o.trips.toLocaleString('en'), X(c[0]), Y(c[1]), px(12, 1.4), C.vio, '#001450'); }
      drawStations();
      title('Demand', 'people who want to travel between the towns, per day and direction');
      bottomChips([[`${tot.toLocaleString('en')} trips per day`, C.vio, '#001450'], [D.demand?.model || 'no demand yet', '#123a8a', C.ink, C.vio]]);
    },

    // disruptions: a button on every line (click = block it) and a switch: cancel or detour
    disrupt(t) {
      st.hits = []; const R = running();
      drawTracks(.5); for (const k of st.dis) if (geo[k]) stroke(geo[k].poly, C.red, px(3, .6), [8, 6]);
      drawStations(.9); const on = trainsFrom({trains: R.trains}, t); on.forEach(tr => drawTrain(tr, tr.waiting || R.detoured.has(tr.id) ? C.red : C.trn)); drawLoad(R.trains, t); drawDelays(R, on, t);
      for (const [k, g] of Object.entries(geo)) { const m = pointAt(g.poly, g.L, .5), on = st.dis.has(k), x = X(m[0]), y = Y(m[1]);
        ctx.beginPath(); ctx.arc(x, y, 1.6 * s, 0, 6.3); ctx.fillStyle = on ? C.red : 'rgba(0,14,58,.9)'; ctx.fill(); ctx.strokeStyle = on ? '#fff' : C.red; ctx.lineWidth = 2; ctx.stroke();
        txt(on ? '✕' : '!', x, y + 1, 1.8 * s, on ? '#001450' : C.red, 'center', 600, false); st.hits.push({x, y, r: 2.2 * s, k}); }
      title('Disruptions', 'click a line to block it · click the switch: cancel or detour');
      const pol = st.policy === 'detour' ? 'on disruption: DETOUR' : 'on disruption: CANCEL', y0 = H - 3.2 * s - 30;
      ctx.font = `600 ${px(14, 1.5)}px ${FONT}`; const pw = ctx.measureText(pol).width + px(14, 1.5) * 1.1;
      bottomChips([[pol, st.policy === 'detour' ? C.vio : C.red, '#001450'], [`${st.dis.size} line${st.dis.size === 1 ? '' : 's'} blocked`, '#123a8a', C.ink, C.red],
        [`${R.cancelled.length} cancelled`, R.cancelled.length ? C.red : '#123a8a', R.cancelled.length ? '#001450' : C.ink], [`${R.detoured.size} detoured · +${R.extra} min`, '#123a8a', C.ink, C.red], ...costChip(R).slice(0, 1)]);
      st.hits.push({x0: 22, y0: y0 - px(14, 1.5), x1: 22 + pw, y1: y0 + px(14, 1.5), policy: true}); clock(t);
    },

    // line planning MILP as formulas; on the map: seats ≥ demand on every section
    lineplan() {
      const P = D.lineplan; drawTracks(.35); drawStations(.9); title('Optimisation: line planning', 'cheapest number of trains per hour such that every passenger has a seat');
      if (!P) return; const seen = {};
      for (const e of P.sections) { const g = link(e.a, e.b); if (!g) continue; const k = key(e.a, e.b), side = seen[k] = (seen[k] || 0) + 1, ok = e.seats >= e.demand;
        stroke(offset(g.poly, side === 1 ? 1.05 : -1.05), ok ? C.ok : C.red, 1 + 6 * s * e.demand / 2000);
        const m = pointAt(g.poly, g.L, side === 1 ? .38 : .62), o = side === 1 ? 3.2 : -3.2;
        chip(`${e.demand} ≤ ${e.seats}`, X(m[0] - Math.sin(m[2]) * o), Y(m[1] + Math.cos(m[2]) * o), px(10, 1.15), ok ? '#0d3a2a' : C.red, ok ? C.ok : '#001450', 'center', ok ? C.ok : null); }
      const x0 = 22, F = px(15, 1.7); let y = 30 + 6 * s;
      ctx.fillStyle = 'rgba(0,14,58,.88)'; ctx.beginPath(); ctx.roundRect(x0 - 10, y - F * 1.3, F * 21, F * (5.8 + P.lines.length * 1.25), 12); ctx.fill();
      txt(P.objective, x0, y, F * 1.15, C.trn, 'left', 600, false); y += F * 1.6;
      for (const c of P.constraints) { txt('s.t.  ' + c, x0, y, F * .95, C.ink, 'left', 500, false); y += F * 1.3; }
      y += F * .4; for (const l of P.lines) { txt(`f(${l.id}) = ${l.f}`, x0, y, F * .9, l.f ? C.ok : C.dim, 'left', 600, false); txt(`c = ${l.c} €/h · cap = ${l.cap} seats`, x0 + F * 7, y, F * .85, C.dim, 'left', 400, false); y += F * 1.25; }
      bottomChips([[`cost ${P.total_cost_per_hour.toLocaleString('en')} € per hour`, C.trn, '#001450'], ['label = passengers ≤ seats per peak hour, each direction', '#123a8a', C.ink, C.ok]]);
    },

    // the agent's harness: model in the middle, tool groups around it
    harness() {
      const Hh = D.harness; drawTracks(.2); drawStations(.3, false); title('Harness', 'what the agent is, and what it can touch');
      if (!Hh) return; const cx = W / 2, cy = H / 2 - 2 * s, F = px(13, 1.45), G = Hh.groups || [];
      G.forEach((g, i) => { const a = -Math.PI / 2 + i * 2 * Math.PI / G.length, gx = cx + Math.cos(a) * 46 * s, gy = cy + Math.sin(a) * 27 * s, col = C[g.colour] || C.stn;
        ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(gx, gy); ctx.strokeStyle = col; ctx.globalAlpha = .5; ctx.lineWidth = 2; ctx.stroke(); ctx.globalAlpha = 1;
        txt(g.name, gx, gy - F * 1.2 * Math.ceil(g.items.length / 3) / 2 - F * 1.3, F * 1.1, col, 'center', 600);
        g.items.forEach((it, j) => { const r = Math.floor(j / 3), n = Math.min(3, g.items.length - r * 3), c = j % 3; chip(it, gx + (c - (n - 1) / 2) * F * 7.6, gy + (r - (Math.ceil(g.items.length / 3) - 1) / 2) * F * 2.1, F * .9, '#0a2468', C.ink, 'center', col); }); });
      ctx.beginPath(); ctx.arc(cx, cy, 9 * s, 0, 6.3); ctx.fillStyle = '#001450'; ctx.fill(); ctx.strokeStyle = C.trn; ctx.lineWidth = 3; ctx.stroke();
      txt(Hh.agent, cx, cy - F * .8, F * 1.3, C.ink, 'center', 600, false); txt(Hh.model, cx, cy + F * .8, F * 1.05, C.trn, 'center', 600, false);
      bottomChips([[Hh.harness, '#123a8a', C.ink, C.trn], [Hh.llm_endpoint, '#123a8a', C.dim, C.vio]]);
    },

    // how we work together: a loop from the class to the agent to the map and back; a token runs around it
    process() {
      const P = D.process; drawTracks(.2); drawStations(.3, false); title('Process', 'how Jörn, the class and the agent build this world together');
      if (!P) return; const n = P.steps.length, cx = W / 2, cy = H / 2 - 1 * s, rx = 52 * s, ry = 27 * s, F = px(13, 1.5), pos = i => { const a = -Math.PI / 2 + i * 2 * Math.PI / n; return [cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]; };
      ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, 6.3); ctx.strokeStyle = 'rgba(143,166,214,.35)'; ctx.lineWidth = 2; ctx.setLineDash([6, 8]); ctx.stroke(); ctx.setLineDash([]);
      const el = (performance.now() - st.t0) / 1000, u = (el / 2.2) % n, cur = Math.floor(u), a = -Math.PI / 2 + u * 2 * Math.PI / n;
      ctx.beginPath(); ctx.arc(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry, 1.1 * s, 0, 6.3); ctx.fillStyle = '#fff'; ctx.shadowColor = C.trn; ctx.shadowBlur = 16; ctx.fill(); ctx.shadowBlur = 0;
      P.steps.forEach((p, i) => { const [x, y] = pos(i), col = C[p.colour] || C.ink, on = i === cur;
        chip(`${i + 1}  ${p.who}`, x, y - F * .7, F * (on ? 1.25 : 1.05), on ? col : '#0a2468', on ? '#001450' : C.ink, 'center', col);
        txt(p.what, x, y + F * 1.3, F * .9, on ? C.ink : C.dim, 'center', 500); });
      txt('↻', cx, cy - F, F * 3, 'rgba(240,146,46,.6)', 'center', 600, false); txt(P.note, cx, cy + F * 1.6, F * .95, C.dim, 'center', 400, false);
    },

    // eval: Pydantic checks what the agent wrote; green = valid, red = the objects that fail
    validation() {
      const V = D.validation; title('Validation', 'is what the agent wrote into the world valid? schema + meaning, checked by Pydantic'); if (!V) return;
      const bad = new Set(V.bad || []);
      for (const g of Object.values(geo)) stroke(g.poly, bad.has(g.a + '-' + g.b) || bad.has(g.b + '-' + g.a) ? C.red : 'rgba(126,224,161,.55)', px(2, .45));
      for (const t of stations()) { ctx.beginPath(); ctx.arc(X(t.x), Y(t.y), 1.6 * s, 0, 6.3); ctx.fillStyle = bad.has(t.id) ? C.red : C.ok; ctx.fill(); txt(t.name, X(t.x), Y(t.y) + (t.label === 'n' ? -3 : 3.2) * s, px(11, 1.4), C.dim, 'center', 500); }
      const F = px(14, 1.55), x0 = 22; let y = 30 + 6 * s; const nOk = V.checks.filter(c => c.ok && !c.skipped).length;
      ctx.fillStyle = 'rgba(0,14,58,.9)'; ctx.beginPath(); ctx.roundRect(x0 - 10, y - F * 1.2, F * 24, F * (1.6 + V.checks.reduce((a, c) => a + 1.35 + Math.min(2, c.errors.length) * 1.1, 0)), 12); ctx.fill();
      for (const c of V.checks) { const col = c.skipped ? C.dim : c.ok ? C.ok : C.red;
        txt(c.skipped ? '–' : c.ok ? '✓' : '✕', x0 + F * .4, y, F * 1.2, col, 'center', 600, false); txt(c.name + (c.n > 1 ? `  (${c.n})` : ''), x0 + F * 1.4, y, F, col === C.ok ? C.ink : col, 'left', 600, false); y += F * 1.35;
        for (const e of c.errors.slice(0, 2)) { txt(e.slice(0, 60), x0 + F * 1.4, y - F * .1, F * .8, C.red, 'left', 400, false); y += F * 1.1; } }
      bottomChips([[`${nOk} / ${V.checks.length} checks pass`, nOk === V.checks.length ? C.ok : C.red, '#001450'], [V.tool + ' · scripts/validate.py', '#123a8a', C.ink, C.ok]]);
    },

    // crew rescheduling (Potthoff et al. 2010): changed duties as driver paths, cancelled tasks red, model as formulas
    crew() {
      const P = D.crew; drawTracks(.3); drawStations(.8); title('Crew rescheduling', 'Potthoff, Huisman, Desaulniers (2010): one completion per driver, every task driven or cancelled'); if (!P) return;
      const along = (sts, off) => { let poly = []; for (let i = 1; i < sts.length; i++) { const q = path(sts[i - 1], sts[i]) || []; for (let j = 1; j < q.length; j++) { const g = link(q[j - 1], q[j]); if (g) poly = poly.concat(g.poly); } } return poly.length ? offset(poly, off) : null; };
      for (const c of P.cancelled_paths || []) { const p = along(c, 0); if (p) stroke(p, C.red, px(3, .6), [6, 6]); }
      P.duties.filter(d => d.changed).forEach((d, n) => { const o = (n % 3 - 1) * 1.4, old = along(d.old_path, o), nw = d.new.length ? along(d.path, o) : null;
        if (old) stroke(old, 'rgba(143,166,214,.55)', px(2, .35), [3, 5]); if (nw) stroke(nw, C.ok, px(3, .55));
        const at = S(d.at); if (at) chip(`${d.id} · ${d.new.length ? d.new.join(' → ') : 'stays at ' + at.name}`, X(at.x), Y(at.y) + (5.5 + n * 2.3) * s * (at.label === 'n' ? 1 : -1), px(10, 1.15), C.ok, '#001450'); });
      const F = px(13, 1.45), x0 = 22; let y = 30 + 6 * s;
      ctx.fillStyle = 'rgba(0,14,58,.9)'; ctx.beginPath(); ctx.roundRect(x0 - 10, y - F * 1.2, F * 22, F * 6.6, 12); ctx.fill();
      P.formulas.forEach((f, i) => { txt((i ? 's.t.  ' : '') + f, x0, y, i ? F : F * 1.1, i ? C.ink : C.trn, 'left', 600, false); y += F * 1.4; });
      txt(`(1) cost  (2) cover or cancel  (3) one completion per duty`, x0, y, F * .8, C.dim, 'left', 400, false);
      bottomChips([[`rescheduling at ${hhmm(P.T0)}`, '#123a8a', C.ink, C.stn], [`${P.n_duties} drivers · ${P.n_tasks} tasks · ${P.n_columns} columns`, '#123a8a', C.ink, C.vio],
        [`${P.duties.filter(d => d.changed).length} duties changed`, C.ok, '#001450'], [`${P.cancelled.length} cancelled`, P.cancelled.length ? C.red : '#123a8a', P.cancelled.length ? '#001450' : C.ink], [`cost ${P.cost}`, C.trn, '#001450']]);
    },

    // what an agent sees and can do: a window and a few levers
    agent(t) {
      const dis = D.dispatch, decs = (dis?.decisions || []).filter(d => S(d.at));
      drawTracks(); drawStations(); const tr = dis?.trains ? trainsFrom(dis, t) : trains(t); tr.forEach(x => drawTrain(x, dis?.trains ? C.vio : C.trn));
      const past = decs.filter(d => (d.time ?? 0) <= t), cur = past[past.length - 1];
      let at = S(opts.agentAt) || (cur && S(cur.at)); if (!at) { const deg = {}; Object.values(geo).forEach(g => { deg[g.a] = (deg[g.a] || 0) + 1; deg[g.b] = (deg[g.b] || 0) + 1; }); at = stations().slice().sort((a, b) => (deg[b.id] || 0) - (deg[a.id] || 0))[0]; }
      if (at) { const R = 30, d = devicePixelRatio || 1, fog = document.createElement('canvas'); fog.width = W * d; fog.height = H * d; const f = fog.getContext('2d'); f.setTransform(d, 0, 0, d, 0, 0);
        f.fillStyle = 'rgba(0,6,28,.84)'; f.fillRect(0, 0, W, H); const g = f.createRadialGradient(X(at.x), Y(at.y), R * s * .55, X(at.x), Y(at.y), R * s); g.addColorStop(0, 'rgba(0,0,0,1)'); g.addColorStop(1, 'rgba(0,0,0,0)');
        f.globalCompositeOperation = 'destination-out'; f.fillStyle = g; f.beginPath(); f.arc(X(at.x), Y(at.y), R * s, 0, 6.3); f.fill(); ctx.drawImage(fog, 0, 0, W, H);
        ctx.beginPath(); ctx.arc(X(at.x), Y(at.y), R * s * .8, 0, 6.3); ctx.setLineDash([3, 9]); ctx.strokeStyle = 'rgba(169,139,240,.7)'; ctx.lineWidth = 2; ctx.stroke(); ctx.setLineDash([]);
        const used = [...new Set(decs.map(d => d.tool).filter(Boolean))]; const tools = [...new Set([...(used.length ? used : dis ? [] : ['hold_train', 'let_pass']), ...(opts.tools || [])])]; const up = Y(at.y) > H * .3 ? 1 : -1;
        tools.slice(0, 6).forEach((tool, i) => { const a = -2.5 + i * (tools.length > 4 ? .5 : .75), x = Math.min(W - 90, Math.max(90, X(at.x) + Math.cos(a) * 15 * s)), y = Y(at.y) + up * Math.sin(a) * 15 * s, hot = cur && cur.tool === tool && t - cur.time < 6;
          ctx.beginPath(); ctx.moveTo(X(at.x), Y(at.y)); ctx.lineTo(x, y); ctx.strokeStyle = hot ? C.trn : 'rgba(169,139,240,.5)'; ctx.lineWidth = hot ? 3 : 1.5; ctx.stroke(); chip(tool, x, y, px(14, 1.5), hot ? C.trn : C.vio, '#001450'); });
        if (cur && t - cur.time < 8) chip(`${cur.tool}(${[cur.train, cur.minutes != null ? cur.minutes + ' min' : null].filter(Boolean).join(', ')})`, X(at.x), Y(at.y) + 7 * s, px(15, 1.7), '#fff', '#001450'); }
      title('Agent', 'it sees a window, thinks, pulls a lever, looks again');
      const list = []; if (dis) list.push([`LLM dispatcher: ${decs.length} decisions · Σ +${dis.total_delay_min ?? '?'} min`, C.vio, '#001450']); if (D.solution) list.push([`MILP: Σ +${D.solution.total_delay_min ?? '?'} min`, C.ok, '#001450']);
      if (!dis) list.push(['no dispatcher yet', '#123a8a', C.ink, C.vio]); bottomChips(list); clock(t);
    },
  };

  function frame() {
    if (cv.clientWidth !== W || cv.clientHeight !== H) size();
    ctx.clearRect(0, 0, W, H);
    if (!D.world) { ctx.fillStyle = C.field; ctx.fillRect(0, 0, W, H); ctx.strokeStyle = 'rgba(207,227,232,.05)'; for (let x = 0; x < W; x += 48) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); } for (let y = 0; y < H; y += 48) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
      txt('EMPTY REPOSITORY', W / 2, H / 2, 22, 'rgba(207,227,232,.4)', 'center', 500, false); requestAnimationFrame(frame); return; }
    ctx.drawImage(terrain(), 0, 0, W, H);
    if (lens !== 'world' && lens !== 'agent') { ctx.fillStyle = 'rgba(0,10,44,.45)'; ctx.fillRect(0, 0, W, H); }
    try { (LENS[lens] || LENS.world)(simTime()); } catch (e) { console.error(e); }
    requestAnimationFrame(frame);
  }
  const api = {
    init(canvas, o = {}) { cv = canvas; ctx = cv.getContext('2d'); Object.assign(opts, o); size(); addEventListener('resize', size);
      cv.addEventListener('click', e => { if (lens !== 'disrupt') return; const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;  // disruption buttons
        for (const h of st.hits) { if (h.policy && x >= h.x0 && x <= h.x1 && y >= h.y0 && y <= h.y1) { st.policy = st.policy === 'detour' ? 'cancel' : 'detour'; saveDis(); return; }
          if (h.k && Math.hypot(x - h.x, y - h.y) < h.r) { st.dis.has(h.k) ? st.dis.delete(h.k) : st.dis.add(h.k); saveDis(); return; } } }); if (!started) { started = true; frame(); } return api; },
    setData(d) { const worldChanged = 'world' in d; Object.assign(D, d); if (worldChanged) { size(); build(); }
      if (d.disruptions) { st.dis = new Set((d.disruptions.links || []).map(([a, b]) => key(a, b))); st.policy = d.disruptions.policy || st.policy; } },  // data/disruptions.json sets the buttons too
    setLens(l) { lens = l; }, set(o) { Object.assign(opts, o); }, get lens() { return lens; }, get data() { return D; }, get opts() { return opts; },
    // poll data files (works on the stage and on the public page); onChange(name, json)
    poll(base = 'data/', onChange, every = 1500) {
      const last = {}; const tick = async () => { for (const n of Object.keys(D)) { try { const r = await fetch(`${base}${n}.json?t=${Date.now()}`, {cache: 'no-store'}); const body = r.ok ? await r.text() : '';
            if (body !== last[n]) { last[n] = body; let j = null; try { j = body ? JSON.parse(body) : null; } catch { continue; } api.setData({[n]: j}); onChange && onChange(n, j); } } catch {} } };
      tick(); return setInterval(tick, every);
    },
  };
  return api;
})();
