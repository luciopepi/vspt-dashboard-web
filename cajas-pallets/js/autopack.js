/* ============================================================
   VSPT · Paletizado automático (patrón "Automático")
   1) Máximo de cajas por capa: particiones recursivas en bloques
      (cortes guillotina + "molinete" de 5 bloques, Morabito & Morales),
      sobre los puntos de raster (combinaciones a·L + b·A). Encuentra el
      óptimo en prácticamente todos los casos reales en milisegundos.
   2) Todas las capas con ese máximo se "abren" al borde del pallet:
      las cajas de afuera quedan al ras y el hueco (si sobra) queda adentro.
   3) Fuerza bruta sobre los pares de capas (cada una y sus espejos/giros):
      se elige el par que más traba (cajas apoyadas sobre 2 o más cajas
      de la capa de abajo) con el mejor apoyo.
   Celdas: { x, z, w, d, rot } en mm, centro de la caja, origen = centro del pallet.
   ============================================================ */
(function () {
  "use strict";
  const EPS = 0.5;
  const MAX_CONFIGS = 4000;   // configuraciones de bloques a probar
  const MAX_CAPAS = 120;      // capas distintas que pasan a la búsqueda de pares
  const TOP = 12;             // alternativas que se ofrecen

  function raster(P, a, b) {
    const s = new Set([0]);
    for (let i = 0; i * a <= P + EPS; i++)
      for (let j = 0; i * a + j * b <= P + EPS; j++) s.add(Math.round((i * a + j * b) * 100) / 100);
    return Array.from(s).sort((x, y) => x - y);
  }
  function floorTo(arr, v) {   // mayor valor del raster ≤ v
    let lo = 0, hi = arr.length - 1, r = 0;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (arr[m] <= v + EPS) { r = arr[m]; lo = m + 1; } else hi = m - 1; }
    return r;
  }

  /* ---------- 1) bloques guillotina, con memoria ---------- */
  function makeSolver(L, A, RX, RZ) {
    const memo = new Map();
    const area = L * A;
    function homog(W, H) {
      const a = Math.floor((W + EPS) / L) * Math.floor((H + EPS) / A);
      const b = Math.floor((W + EPS) / A) * Math.floor((H + EPS) / L);
      return a >= b ? { v: a, t: "h", rot: 0 } : { v: b, t: "h", rot: 90 };
    }
    function g(W, H) {
      if (W < Math.min(L, A) - EPS || H < Math.min(L, A) - EPS) return 0;
      const k = W + "|" + H;
      const m = memo.get(k);
      if (m) return m.v;
      let best = homog(W, H);
      const ub = Math.floor((W * H + EPS) / area);
      if (best.v < ub) {
        for (const x of RX) {
          if (x <= 0) continue; if (x > W / 2 + EPS) break;
          const v = g(x, H) + g(floorTo(RX, W - x), H);
          if (v > best.v) { best = { v, t: "x", c: x }; if (v >= ub) break; }
        }
      }
      if (best.v < ub) {
        for (const y of RZ) {
          if (y <= 0) continue; if (y > H / 2 + EPS) break;
          const v = g(W, y) + g(W, floorTo(RZ, H - y));
          if (v > best.v) { best = { v, t: "z", c: y }; if (v >= ub) break; }
        }
      }
      memo.set(k, best);
      return best.v;
    }
    // coloca las cajas del bloque W×H con esquina en (ox, oz) (coordenadas 0..PL, 0..PA)
    function place(W, H, ox, oz, out) {
      if (g(W, H) === 0) return;
      const p = memo.get(W + "|" + H) || homog(W, H);
      if (p.t === "h") {
        const bw = p.rot === 0 ? L : A, bd = p.rot === 0 ? A : L;
        const n1 = Math.floor((W + EPS) / bw), n2 = Math.floor((H + EPS) / bd);
        for (let i = 0; i < n1; i++) for (let j = 0; j < n2; j++)
          out.push({ x: ox + i * bw + bw / 2, z: oz + j * bd + bd / 2, w: bw, d: bd, rot: p.rot });
      } else if (p.t === "x") {
        place(p.c, H, ox, oz, out); place(floorTo(RX, W - p.c), H, ox + p.c, oz, out);
      } else {
        place(W, p.c, ox, oz, out); place(W, floorTo(RZ, H - p.c), ox, oz + p.c, out);
      }
    }
    return { g, place };
  }

  /* ---------- 2) abrir la capa hacia los bordes ---------- */
  function spreadAxis(cells, P, ax) {
    const pos = ax === "x" ? "x" : "z", sz = ax === "x" ? "w" : "d";
    const opos = ax === "x" ? "z" : "x", osz = ax === "x" ? "d" : "w";
    const n = cells.length;
    const order = cells.map((_, i) => i).sort((a, b) => cells[a][pos] - cells[b][pos]);
    const conflict = (i, j) => Math.abs(cells[i][opos] - cells[j][opos]) * 2 < cells[i][osz] + cells[j][osz] - EPS;
    const lo = new Array(n), hi = new Array(n);
    for (let a = 0; a < n; a++) {
      const j = order[a]; let v = -P / 2;
      for (let b = 0; b < a; b++) { const i = order[b]; if (conflict(i, j)) v = Math.max(v, lo[i] + cells[i][sz]); }
      lo[j] = v;
    }
    for (let a = n - 1; a >= 0; a--) {
      const j = order[a]; let v = P / 2 - cells[j][sz];
      for (let b = n - 1; b > a; b--) { const i = order[b]; if (conflict(i, j)) v = Math.min(v, hi[i] - cells[j][sz]); }
      hi[j] = v;
    }
    for (let j = 0; j < n; j++) {
      const c = cells[j], half = c[sz] / 2;
      const mid = (lo[j] + hi[j]) / 2 + half;   // centro "natural" del rango libre: decide el lado
      const left = lo[j] + half, right = hi[j] + half;
      c[pos] = mid < -1 ? left : mid > 1 ? right : (left + right) / 2;
    }
  }
  function spread(cells, PL, PA) {
    for (let k = 0; k < 2; k++) { spreadAxis(cells, PL, "x"); spreadAxis(cells, PA, "z"); }
    return cells;
  }
  function signature(cells) {
    return cells.map((c) => Math.round(c.x) + "," + Math.round(c.z) + "," + c.rot).sort().join(";");
  }

  /* ---------- transformaciones (espejos y giros de la capa) ---------- */
  function transforms(cells, PL, PA) {
    const T = [
      cells.map((c) => ({ ...c, x: -c.x })),
      cells.map((c) => ({ ...c, z: -c.z })),
      cells.map((c) => ({ ...c, x: -c.x, z: -c.z })),
    ];
    if (Math.abs(PL - PA) < EPS) {
      const r90 = (c) => ({ x: -c.z, z: c.x, w: c.d, d: c.w, rot: c.rot === 0 ? 90 : 0 });
      const q = cells.map(r90);
      T.push(q, q.map((c) => ({ ...c, x: -c.x })), q.map((c) => ({ ...c, z: -c.z })), q.map((c) => ({ ...c, x: -c.x, z: -c.z })));
    }
    return T;
  }

  /* ---------- 3) traba entre dos capas ---------- */
  // capa "top" sobre capa "bot". Una caja está trabada si apoya al menos el 25 % de su base
  // en una segunda caja (la que más la sostiene no pasa del 75 %); "puente" vale 1 cuando
  // queda mitad y mitad. También el apoyo mínimo y el promedio.
  function trabaSobre(top, bot) {
    let trabadas = 0, minSup = 1, sumSup = 0, puente = 0;
    for (const t of top) {
      const at = t.w * t.d; let sup = 0, mayor = 0;
      for (const b of bot) {
        const ox = Math.min(t.x + t.w / 2, b.x + b.w / 2) - Math.max(t.x - t.w / 2, b.x - b.w / 2);
        if (ox <= EPS) continue;
        const oz = Math.min(t.z + t.d / 2, b.z + b.d / 2) - Math.max(t.z - t.d / 2, b.z - b.d / 2);
        if (oz <= EPS) continue;
        const a = ox * oz; sup += a; mayor = Math.max(mayor, a);
      }
      const f = Math.min(1, sup / at), resto = sup > 0 ? 1 - mayor / at : 0;
      if (sup > 0 && mayor / at <= 0.75) trabadas++;
      puente += Math.min(1, resto / 0.5);
      minSup = Math.min(minSup, f); sumSup += f;
    }
    const n = top.length || 1;
    return { traba: top.length ? trabadas / n : 0, puente: puente / n, minSup, avgSup: sumSup / n };
  }
  function evalPar(A, B) {
    const ba = trabaSobre(B, A), ab = trabaSobre(A, B);
    const traba = (ba.traba + ab.traba) / 2, puente = (ba.puente + ab.puente) / 2;
    const minSup = Math.min(ba.minSup, ab.minSup);
    const avgSup = (ba.avgSup + ab.avgSup) / 2;
    // traba primero; apoyo mínimo bajo 50 % se castiga fuerte (caja "en el aire")
    const score = traba * 40 + puente * 60 + minSup * 25 + avgSup * 10 - (minSup < 0.5 ? (0.5 - minSup) * 200 : 0);
    return { traba, puente, minSup, avgSup, score };
  }

  /* ---------- API ---------- */
  const cache = new Map();
  function solve(PL, PA, L, A) {
    const key = [PL, PA, L, A].join("|");
    if (cache.has(key)) return cache.get(key);
    const t0 = Date.now();
    let res = { count: 0, options: [], ms: 0 };
    if (!(PL > 0 && PA > 0 && L > 0 && A > 0)) { cache.set(key, res); return res; }
    const RX = raster(PL, L, A), RZ = raster(PA, L, A);
    const S = makeSolver(L, A, RX, RZ);

    // máximo: guillotina o molinete de 5 bloques
    const fx = (v) => floorTo(RX, v), fz = (v) => floorTo(RZ, v);
    const W = PL, H = PA;
    let best = S.g(fx(W), fz(H));
    const configs = [];   // [valor, tipo, ...]
    const molinete = (x1, x2, y1, y2) =>
      S.g(x2, y1) + S.g(fx(W - x2), y2) + S.g(fx(W - x1), fz(H - y2)) + S.g(x1, fz(H - y1)) + S.g(fx(x2 - x1), fz(y2 - y1));
    const anotar = (v, cf) => {
      if (v > best) { best = v; for (let i = configs.length - 1; i >= 0; i--) if (configs[i][0] < best - 1) configs.splice(i, 1); }
      if (v >= best - 1 && configs.length < MAX_CONFIGS * 2) configs.push([v].concat(cf));
    };
    anotar(best, ["g"]);
    for (const x of RX) if (x > 0 && x < W) anotar(S.g(x, fz(H)) + S.g(fx(W - x), fz(H)), ["x", x]);
    for (const y of RZ) if (y > 0 && y < H) anotar(S.g(fx(W), y) + S.g(fx(W), fz(H - y)), ["z", y]);
    for (let a = 1; a < RX.length; a++) for (let b = a + 1; b < RX.length; b++)
      for (let c = 1; c < RZ.length; c++) for (let d = c + 1; d < RZ.length; d++)
        anotar(molinete(RX[a], RX[b], RZ[c], RZ[d]), ["m", RX[a], RX[b], RZ[c], RZ[d]]);

    // armar cada configuración, abrirla al borde y quedarse con las distintas
    function armarCapas(n) {
      const capas = [], vistas = new Set();
      for (const cf of configs) {
        if (cf[0] !== n) continue;
        const out = [];
        if (cf[1] === "m") {
          const [, , x1, x2, y1, y2] = cf;
          // molinete: abajo [0,x2]×[0,y1] · derecha [x2,W]×[0,y2] · arriba [x1,W]×[y2,H] ·
          // izquierda [0,x1]×[y1,H] · centro [x1,x2]×[y1,y2]
          S.place(x2, y1, 0, 0, out);
          S.place(fx(W - x2), y2, x2, 0, out);
          S.place(fx(W - x1), fz(H - y2), x1, y2, out);
          S.place(x1, fz(H - y1), 0, y1, out);
          S.place(fx(x2 - x1), fz(y2 - y1), x1, y1, out);
        } else if (cf[1] === "g") S.place(fx(W), fz(H), 0, 0, out);
        else if (cf[1] === "x") { S.place(cf[2], fz(H), 0, 0, out); S.place(fx(W - cf[2]), fz(H), cf[2], 0, out); }
        else { S.place(fx(W), cf[2], 0, 0, out); S.place(fx(W), fz(H - cf[2]), 0, cf[2], out); }
        if (out.length !== n) continue;
        out.forEach((c) => { c.x -= PL / 2; c.z -= PA / 2; });
        spread(out, PL, PA);
        const sg = signature(out);
        if (vistas.has(sg)) continue;
        vistas.add(sg); capas.push(out);
        if (capas.length >= MAX_CAPAS) break;
      }
      return capas;
    }
    // fuerza bruta sobre los pares: cada capa abajo × cada capa (y sus espejos/giros) arriba
    function mejoresPares(capas) {
      const arriba = [], vistasB = new Set();
      for (const c of capas) for (const t of [c].concat(transforms(c, PL, PA))) {
        const sg = signature(t);
        if (vistasB.has(sg)) continue;
        vistasB.add(sg); arriba.push(t);
      }
      const pares = [];
      for (const A0 of capas) for (const B0 of arriba) pares.push(Object.assign({ A: A0, B: B0 }, evalPar(A0, B0)));
      pares.sort((p, q) => q.score - p.score);
      const options = [], usadas = new Set();
      for (const p of pares) {
        const sa = signature(p.A), sb = signature(p.B);
        if (usadas.has(sa + "/" + sb) || usadas.has(sb + "/" + sa)) continue;
        usadas.add(sa + "/" + sb); options.push(p);
        if (options.length >= TOP) break;
      }
      return { options, pares: pares.length };
    }

    const capasMax = armarCapas(best);
    const r1 = mejoresPares(capasMax);
    let options = r1.options.map((o) => Object.assign(o, { count: best }));
    // si con el máximo la traba queda floja, se ofrecen también capas con una caja menos
    let alt = 0;
    if (best > 2 && (!options.length || options[0].traba < 0.75)) {
      const r2 = mejoresPares(armarCapas(best - 1));
      const extra = r2.options.filter((o) => o.traba > (options[0] ? options[0].traba : 0) + 0.15).slice(0, 6);
      alt = extra.length;
      options = options.concat(extra.map((o) => Object.assign(o, { count: best - 1 })));
    }
    res = { count: best, options, capas: capasMax.length, pares: r1.pares, alternativas: alt, ms: Date.now() - t0 };
    cache.set(key, res);
    return res;
  }

  window.AutoPack = { solve, evalPar, spread };
})();
