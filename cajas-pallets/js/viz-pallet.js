/* ============================================================
   VSPT · Visualización 3D — Pallet & Contenedor (WebGL)
   Todas las cajas son instancias de una sola: 4 llamadas de dibujo
   en total, haya 10 o 3.000.
   ============================================================ */
(function () {
  "use strict";
  const K = window.SceneKit, { mm } = K;

  // Celdas de todas las capas (mm; y = base de la caja). La usan los dos motores 3D.
  function cajasDe(res, o) {
    const ctx = {
      PL: res.PL, PA: res.PA, Lext: o.Lext, Aext: o.Aext,
      manualCells: o.manualCells, manualCellsB: o.manualCellsB, manualXf: o.manualXf,
      alternate: o.alternate !== false, autoIdx: o.autoIdx || 0,
    };
    const lista = [];
    for (let c = 0; c < res.Nalto; c++)
      for (const k of window.Patterns.layer(o.pattern, c, ctx))
        lista.push({ x: k.x, z: k.z, w: k.w, d: k.d, y: res.hPallet + o.Hext * c, h: o.Hext, capa: c, girada: k.rot === 90 });
    return lista;
  }
  // Centros de los pallets adentro del contenedor (mm).
  function palletsDe(cont, res) {
    const bx = cont.orient === 0 ? res.PL : res.PA, bz = cont.orient === 0 ? res.PA : res.PL;
    const n1 = Math.floor(cont.L / bx), n2 = Math.floor(cont.A / bz), lista = [];
    for (let t = 0; t < cont.tiers; t++) for (let i = 0; i < n1; i++) for (let j = 0; j < n2; j++)
      lista.push({ x: -cont.L / 2 + bx * (i + 0.5) + 20, y: t * res.stackHeight, z: -n2 * bz / 2 + bz * (j + 0.5), fila: i, giro: cont.orient !== 0 });
    return { lista, bx, bz, n1 };
  }

  function create(stage) {
    const root = new THREE.Group();
    stage.content.add(root);
    const palletGrp = new THREE.Group(), boxGrp = new THREE.Group(), contGrp = new THREE.Group();
    root.add(palletGrp, boxGrp, contGrp);

    let firstFrame = true, mode = "pallet", mats = null, clave = "", clavePal = "", malla = null, items = [], reloj = 0, fin = 0;
    const O = new THREE.Object3D(), R = K.azar(41), C = new THREE.Color();

    /* ---------- pallet ---------- */
    function buildPallet(PL, PA, hP) {
      const k = [PL, PA, hP].join("|");
      if (k === clavePal) return;
      clavePal = k; vaciar(palletGrp);
      const p = K.pallet(PL, PA, hP), m = new THREE.Mesh(p.geo, K.matMadera());
      m.castShadow = m.receiveShadow = true; palletGrp.add(m);
      const cl = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.035, 0.035, 0.012, 8), new THREE.MeshStandardMaterial({ color: "#6d6660", metalness: 0.9, roughness: 0.42 }), p.clavos.length);
      p.clavos.forEach(([x, y, z], i) => { O.position.set(x, y + 0.002, z); O.rotation.set(0, 0, 0); O.scale.setScalar(1); O.updateMatrix(); cl.setMatrixAt(i, O.matrix); });
      palletGrp.add(cl);
      const sello = new THREE.MeshStandardMaterial({ map: K.texSello(), transparent: true, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2 });
      const lado = Math.min(p.taco * 0.8, p.hTaco * 1.7);
      [[mm(PL) / 2 + 0.004, mm(PA) / 2 - p.taco / 2, Math.PI / 2], [-mm(PL) / 2 + p.taco / 2, mm(PA) / 2 + 0.004, 0]].forEach(([x, z, ry]) => {
        const s = new THREE.Mesh(new THREE.PlaneGeometry(lado, lado / 2), sello); s.position.set(x, p.yTaco, z); s.rotation.y = ry; palletGrp.add(s);
      });
    }

    /* ---------- cajas ---------- */
    function materiales(L, A, H, info) {
      const k = [Math.round(L), Math.round(A), Math.round(H), info.texto, (info.peso || 0).toFixed(1)].join("|");
      if (k === clave) return false;
      clave = k;
      if (mats) mats.forEach((m) => { if (m.map) m.map.dispose(); if (m.roughnessMap) m.roughnessMap.dispose(); m.dispose(); });
      mats = K.matsCaja(L, A, H, info);
      return true;
    }
    function nuevaMalla(grp, geo, n) {
      const m = new THREE.InstancedMesh(geo, mats, n);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.castShadow = m.receiveShadow = true; m.frustumCulled = false; grp.add(m);
      return m;
    }
    // Cada caja recuerda dónde estaba: al cambiar de patrón se acomoda desde ahí y no se arma todo de nuevo.
    function buildBoxes(res, o) {
      const otra = materiales(o.Lext, o.Aext, o.Hext, o.info || {}), cajas = cajasDe(res, o), n = cajas.length;
      if (otra || !malla || malla.instanceMatrix.count < n) {
        vaciar(boxGrp);
        malla = nuevaMalla(boxGrp, K.cajaRedonda(mm(o.Lext) - 0.012, mm(o.Hext) - 0.008, mm(o.Aext) - 0.012, 0.035), Math.max(n, 1) + 40);
      }
      malla.count = n;
      const previas = otra ? [] : items, usadas = new Set(), porCapa = {};
      previas.forEach((p) => { (porCapa[p.capa] = porCapa[p.capa] || []).push(p); });
      const enCapa = {};
      cajas.forEach((c) => { enCapa[c.capa] = (enCapa[c.capa] || 0) + 1; });
      const orden = {};
      let nuevasDesde = null;
      items = cajas.map((c) => {
        const i = orden[c.capa] = (orden[c.capa] || 0) + 1;
        const it = {
          capa: c.capa, x: mm(c.x) + (R() - 0.5) * 0.012, y: mm(c.y + c.h / 2), z: mm(c.z) + (R() - 0.5) * 0.012,
          ry: (c.girada ? Math.PI / 2 : 0) + (R() - 0.5) * 0.007, luz: 0.93 + R() * 0.11 - (c.capa % 2) * 0.05,
        };
        // etiqueta hacia afuera: el cabezal mira al borde más cercano
        if ((c.girada ? -c.z : c.x) < 0) it.ry += Math.PI;
        let mejor = null, dm = Infinity;
        for (const p of porCapa[c.capa] || []) {
          if (usadas.has(p)) continue;
          const d = Math.hypot(p.x - it.x, p.z - it.z) + (Math.abs(Math.sin(p.ry - it.ry)) > 0.5 ? 1.2 : 0);
          if (d < dm) { dm = d; mejor = p; }
        }
        if (mejor) {   // ya estaba: se desliza (o queda donde está)
          usadas.add(mejor);
          const a = mejor.act || mejor;
          it.de = { x: a.x, y: a.y, z: a.z, ry: a.ry };
          while (it.ry - it.de.ry > Math.PI / 2 + 0.1) it.de.ry += Math.PI;
          while (it.de.ry - it.ry > Math.PI / 2 + 0.1) it.de.ry -= Math.PI;
          it.salta = dm > 0.15; it.t0 = it.salta ? c.capa * 0.05 + i * 0.008 : 0; it.dur = it.salta ? 0.55 : 0.001;
        } else {       // nueva: cae en su lugar, capa por capa
          if (nuevasDesde == null) nuevasDesde = c.capa;
          it.cae = true; it.t0 = (c.capa - nuevasDesde) * 0.2 + i / enCapa[c.capa] * 0.22; it.dur = 0.5;
        }
        return it;
      });
      items.forEach((it, i) => malla.setColorAt(i, C.setRGB(it.luz, it.luz * 0.995, it.luz * 0.98)));
      if (malla.instanceColor) malla.instanceColor.needsUpdate = true;
      reloj = K.REDUCIDO ? 1e6 : 0;
      fin = items.reduce((m, it) => Math.max(m, it.t0 + it.dur), 0);
      mover();
    }
    function mover() {
      items.forEach((it, i) => {
        const t = Math.max(0, Math.min(1, (reloj - it.t0) / it.dur)), a = it.act || (it.act = {});
        let s = 1;
        a.x = it.x; a.y = it.y; a.z = it.z; a.ry = it.ry;
        if (it.cae && t < 1) {   // caída con un rebote corto
          s = Math.min(1, t * 5); const c = t / 0.72;
          a.y += c < 1 ? 3.2 * (1 - c * c) : 0.09 * Math.sin((t - 0.72) / 0.28 * Math.PI) * (1 - t);
        } else if (it.de && t < 1) {
          const k = t * t * (3 - 2 * t), d = it.de;
          a.x = d.x + (it.x - d.x) * k; a.y = d.y + (it.y - d.y) * k; a.z = d.z + (it.z - d.z) * k; a.ry = d.ry + (it.ry - d.ry) * k;
          if (it.salta) a.y += Math.sin(t * Math.PI) * 0.5;
        }
        if (it.cae && t <= 0) s = 0;
        O.position.set(a.x, a.y, a.z); O.rotation.set(0, a.ry, 0); O.scale.setScalar(s); O.updateMatrix();
        malla.setMatrixAt(i, O.matrix);
      });
      malla.instanceMatrix.needsUpdate = true;
    }

    /* ---------- contenedor ---------- */
    let carga = null, claveCont = "";
    // Chapa trapezoidal de largo l y alto h, parada sobre el eje x. sentido: para qué lado mira.
    function chapa(l, h, sentido) {
      const paso = 2.78, prof = 0.32, n = Math.max(1, Math.round(l / paso)), p = l / n, xs = [], pos = [], nor = [], uv = [], idx = [];
      for (let i = 0; i < n; i++) xs.push([i * p, 0], [(i + 0.26) * p, 0], [(i + 0.5) * p, 1], [(i + 0.76) * p, 1]);
      xs.push([l, 0]);
      for (let i = 0; i < xs.length - 1; i++) {
        const [x0, z0] = xs[i], [x1, z1] = xs[i + 1], b = pos.length / 3, dx = x1 - x0, dz = (z1 - z0) * prof, q = Math.hypot(dx, dz);
        for (const [x, z] of [[x0, z0], [x1, z1]]) for (const y of [0, h]) { pos.push(x - l / 2, y, z * prof * sentido); nor.push(-dz / q * sentido * sentido, 0, dx / q * sentido); uv.push(x / l, y / h); }
        idx.push(...(sentido > 0 ? [b, b + 2, b + 1, b + 1, b + 2, b + 3] : [b, b + 1, b + 2, b + 1, b + 3, b + 2]));
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx); return g;
    }
    function buildContainer(cont, res, o) {
      const otra = materiales(o.Lext, o.Aext, o.Hext, o.info || {});
      const k = JSON.stringify([clave, cont.L, cont.A, cont.H, cont.tiers, cont.orient, res.PL, res.PA, res.hPallet, res.Nalto, o.pattern, o.autoIdx, o.manualXf, o.alternate, o.pattern === "manual" ? [o.manualCells, o.manualCellsB] : 0]);
      if (otra) { items = []; malla = null; vaciar(boxGrp); }
      if (k === claveCont && !otra) return;
      claveCont = k; vaciar(contGrp);
      const l = mm(cont.L), a = mm(cont.A), h = mm(cont.H), M = (c, x) => new THREE.MeshStandardMaterial(Object.assign({ color: c, roughness: 0.5, metalness: 0.25, envMapIntensity: 0.75 }, x));
      const dentro = M("#d9d9d2"), fuera = M("#7a1f33", { roughness: 0.42, metalness: 0.35 }), marco = M("#5e1727", { roughness: 0.45, metalness: 0.35 }), acero = M("#b9bcc0", { metalness: 0.85, roughness: 0.32 });
      const pon = (g, m, x, y, z, s) => { const q = new THREE.Mesh(g, m); q.position.set(x, y, z); q.castShadow = s !== false; q.receiveShadow = true; contGrp.add(q); return q; };
      // Las paredes se ven sólo desde adentro: la que queda entre la cámara y la carga desaparece sola.
      pon(chapa(l, h, 1), dentro, 0, 0, -a / 2 - 0.32, false); pon(chapa(l, h, -1), dentro, 0, 0, a / 2 + 0.32, false);
      const fondo = pon(chapa(a, h, 1), dentro, -l / 2 - 0.32, 0, 0, false); fondo.rotation.y = Math.PI / 2;
      const piso = pon(new THREE.BoxGeometry(l + 0.6, 0.28, a + 0.6), new THREE.MeshStandardMaterial({ color: "#8a5a34", roughness: 0.7, envMapIntensity: 0.6 }), 0, -0.14, 0, false);
      piso.material.map = K.matMadera().map.clone(); piso.material.map.needsUpdate = true; piso.material.map.repeat.set(l / 12, 3.5);
      // esquineros, largueros y puertas abiertas
      const e = 1.1, B = (w, hh, d, x, y, z, m) => pon(K.cajaRedonda(w, hh, d, 0.05), m || marco, x, y, z);
      [-1, 1].forEach((sx) => [-1, 1].forEach((sz) => { B(e, h + 1.4, e, sx * (l / 2 + e / 2), h / 2 - 0.1, sz * (a / 2 + e / 2)); [-0.75, h + 0.55].forEach((y) => B(e * 1.12, 0.75, e * 1.12, sx * (l / 2 + e / 2), y, sz * (a / 2 + e / 2), acero)); }));
      [-1, 1].forEach((sz) => { B(l, 0.5, 0.5, 0, h + 0.25, sz * (a / 2 + e / 2)); B(l, 0.8, 0.5, 0, -0.55, sz * (a / 2 + e / 2)); });
      [-1, 1].forEach((sx) => { B(e, 0.55, a, sx * (l / 2 + e / 2), h + 0.25, 0); B(e, 0.8, a, sx * (l / 2 + e / 2), -0.55, 0); });
      [-1, 1].forEach((sz) => {
        const G = new THREE.Group(); G.position.set(l / 2 + e, 0, sz * (a / 2 + e * 0.6)); G.rotation.y = -sz * 2.05; contGrp.add(G);
        const pu = new THREE.Mesh(K.cajaRedonda(0.4, h, a / 2, 0.05), fuera); pu.position.set(0, h / 2, -sz * a / 4); pu.castShadow = pu.receiveShadow = true; G.add(pu);
        [0.3, 0.72].forEach((f) => { const b = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, h * 0.96, 12), acero); b.position.set(0.34, h / 2, -sz * a / 2 * f); b.castShadow = true; G.add(b); });
      });

      const P = palletsDe(cont, res), cajas = cajasDe(res, o), nP = P.lista.length;
      const pg = K.pallet(res.PL, res.PA, res.hPallet).geo, mp = new THREE.InstancedMesh(pg, K.matMadera(), Math.max(1, nP));
      mp.count = nP; mp.castShadow = mp.receiveShadow = true; mp.frustumCulled = false; contGrp.add(mp);
      const geo = new THREE.BoxGeometry(mm(o.Lext) - 0.014, mm(o.Hext) - 0.01, mm(o.Aext) - 0.014), q = geo.index.count / 6;
      geo.clearGroups(); geo.addGroup(0, 2 * q, 0); geo.addGroup(2 * q, q, 1); geo.addGroup(3 * q, q, 2); geo.addGroup(4 * q, 2 * q, 3);
      const mc = nuevaMalla(contGrp, geo, Math.max(1, nP * cajas.length));
      mc.count = nP * cajas.length;
      for (let i = 0; i < mc.count; i++) { const v = 0.92 + R() * 0.12; mc.setColorAt(i, C.setRGB(v, v, v * 0.985)); }
      carga = { P, cajas, mp, mc, entra: l * 0.55 };
      reloj = K.REDUCIDO ? 1e6 : 0; fin = P.n1 * 0.09 + 0.9;
      cargar();
    }
    // Los pallets entran por la puerta, del fondo hacia adelante.
    function cargar() {
      const { P, cajas, mp, mc } = carga, A = new THREE.Matrix4(), B = new THREE.Matrix4();
      let i = 0;
      P.lista.forEach((p, n) => {
        const t = Math.max(0, Math.min(1, (reloj - p.fila * 0.09) / 0.85)), k = 1 - Math.pow(1 - t, 3);
        O.position.set(mm(p.x) + (1 - k) * carga.entra, mm(p.y), mm(p.z)); O.rotation.set(0, p.giro ? Math.PI / 2 : 0, 0); O.scale.setScalar(t > 0 ? 1 : 0); O.updateMatrix();
        A.copy(O.matrix); mp.setMatrixAt(n, A);
        for (const c of cajas) {
          O.position.set(mm(c.x), mm(c.y + c.h / 2), mm(c.z)); O.rotation.set(0, (c.girada ? Math.PI / 2 : 0) + ((c.girada ? -c.z : c.x) < 0 ? Math.PI : 0), 0); O.scale.setScalar(1); O.updateMatrix();
          mc.setMatrixAt(i++, B.multiplyMatrices(A, O.matrix));
        }
      });
      mp.instanceMatrix.needsUpdate = mc.instanceMatrix.needsUpdate = true;
    }

    /* ---------- API ---------- */
    function update(res, o) {
      const antes = mode;
      mode = o.viewMode === "contenedor" && o.container ? "contenedor" : "pallet";
      const cont = mode === "contenedor";
      palletGrp.visible = boxGrp.visible = !cont; contGrp.visible = cont;
      if (cont) buildContainer(o.container, res, o);
      else { buildPallet(res.PL, res.PA, res.hPallet); if (antes !== mode) items = []; buildBoxes(res, o); }
      if (firstFrame || antes !== mode || (o.reframe && cambioTamano(res, o))) frame(res, o);
      firstFrame = false;
      stage.sombras();
    }
    let tam = "";
    function cambioTamano(res, o) {
      const k = [res.PL, res.PA, res.hPallet, res.Nalto, o.Hext, mode].join("|");
      if (k === tam) return false;
      tam = k; return true;
    }
    function frame(res, o) {
      cambioTamano(res, o);
      const V = (x, y, z) => new THREE.Vector3(x, y, z);
      if (mode === "contenedor") {
        const c = o.container; stage.frameObject(new THREE.Box3(V(-mm(c.L) / 2 - 1, -1, -mm(c.A) / 2 - 1), V(mm(c.L) / 2 + 11, mm(c.H) + 0.6, mm(c.A) / 2 + 1)), 1.03, V(0.5, 0.55, 1));
        stage.contacto.scale.multiplyScalar(0.98); stage.piso.position.y = -1; stage.contacto.position.y = -0.99;
        return;
      }
      stage.piso.position.y = -0.004; stage.contacto.position.y = 0.004;
      stage.frameObject(new THREE.Box3(V(-mm(res.PL) / 2, 0, -mm(res.PA) / 2), V(mm(res.PL) / 2, mm(Math.max(res.hPallet + res.Nalto * o.Hext, 400)), mm(res.PA) / 2)), 1.1);
    }

    stage.onTick((dt) => {
      if (reloj >= fin) return false;
      reloj += dt;
      if (mode === "pallet") { if (malla) mover(); } else if (carga) cargar();
      return true;
    });

    return { update, show(v) { root.visible = v; }, reframe() { firstFrame = true; }, root };
  }

  function vaciar(g) {   // libera las geometrías; los materiales compartidos quedan
    for (const c of g.children.slice()) { c.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.isInstancedMesh) o.dispose(); }); g.remove(c); }
  }

  window.PalletViz = { create, cajasDe, palletsDe };
})();
