/* ============================================================
   VSPT · Visualización 3D — Caja abierta con botellas (WebGL)
   Las paredes que quedan entre la cámara y las botellas se vuelven
   transparentes solas al girar.
   ============================================================ */
(function () {
  "use strict";
  const K = window.SceneKit, { mm, makeSpring } = K;

  function create(stage) {
    const root = new THREE.Group();
    stage.content.add(root);
    const S = {};   // medidas en mm, con transición
    ["Lint", "Aint", "Hint", "Lext", "Aext", "Hext", "D", "H", "e"].forEach((k) => { S[k] = makeSpring(100); });

    let nl = 0, na = 0, firstFrame = true, claveBot = "", claveCar = "", pendiente = true, entrada = 0;
    const O = new THREE.Object3D(), cubo = new THREE.BoxGeometry(1, 1, 1);

    const M = (map, o) => new THREE.MeshStandardMaterial(Object.assign({ map, roughness: 0.92, metalness: 0, envMapIntensity: 0.62 }, o));
    const mesh = (geo, mat, sombra) => { const m = new THREE.Mesh(geo, mat); m.castShadow = sombra !== false; m.receiveShadow = true; root.add(m); return m; };

    /* ---- cartón: piso, 4 paredes con su aleta y tabiques ---- */
    const fondo = mesh(cubo, M(null));
    const lados = [[0, 1], [0, -1], [1, 0], [-1, 0]].map(([nx, nz]) => {   // frente, fondo, derecha, izquierda
      const mats = Array.from({ length: 6 }, () => M(null, { transparent: true }));
      const pared = mesh(cubo, mats), aleta = mesh(cubo, mats);
      const linea = new THREE.LineSegments(new THREE.EdgesGeometry(cubo), new THREE.LineBasicMaterial({ color: "#6b4a2a", transparent: true }));
      root.add(linea);
      return { nx, nz, pared, aleta, linea, mats, op: makeSpring(1) };
    });
    const matTab = M(null, { color: "#e9dfd0" });
    let tabiques = [];
    let botellas = [];   // mallas instanciadas: vino, etiqueta, cápsula, vidrio

    function carton(b) {
      const k = [b.Lext, b.Aext, b.Hext].map(Math.round).join("|") + "|" + b.count;
      if (k === claveCar) return;
      claveCar = k;
      const liso = K.cara(b.Lext, b.Hext), mats = K.matsCaja(b.Lext, b.Aext, b.Hext, { texto: b.texto, peso: b.weight });
      const viejos = new Set(); lados.forEach((l) => l.mats.forEach((m) => m.map && viejos.add(m.map))); if (fondo.material.map) viejos.add(fondo.material.map);
      viejos.forEach((t) => t.dispose());
      const canto = K.textura(K.lienzo(1024, 16, (x, W, H) => {   // canto del cartón: se ve la onda
        x.fillStyle = "#c9a06c"; x.fillRect(0, 0, W, H); x.strokeStyle = "rgba(94,60,24,.75)"; x.lineWidth = 2.4; x.beginPath();
        for (let i = 0; i <= W; i++) { const y = H / 2 + Math.sin(i / 1024 * Math.PI * 2 * 40) * H * 0.3; i ? x.lineTo(i, y) : x.moveTo(i, y); } x.stroke();
      }), true);
      lados.forEach((l) => {   // +x −x +y −y +z −z del cubo: afuera impreso, adentro liso
        const fuera = l.nz ? mats[3].map : mats[0].map;
        l.mats.forEach((m, i) => {
          const n = [[1, 0], [-1, 0], null, null, [0, 1], [0, -1]][i];
          m.map = !n ? canto : n[0] === l.nx && n[1] === l.nz ? fuera : n[0] === -l.nx && n[1] === -l.nz ? liso : canto; m.needsUpdate = true;
        });
        l.aleta.material = l.mats.map((m, i) => (i === 2 || i === 3 ? l.lisa || (l.lisa = M(null, { transparent: true })) : l.canto || (l.canto = M(null, { transparent: true }))));
        l.lisa.map = liso; l.canto.map = canto; l.lisa.needsUpdate = l.canto.needsUpdate = true;
      });
      fondo.material.map = liso; fondo.material.needsUpdate = true; matTab.map = liso; matTab.needsUpdate = true;
      [mats[1].map, mats[1].roughnessMap, mats[2].map].forEach((t) => t.dispose());
    }
    function buildBotellas(b) {
      const k = [b.D, b.H, b.glass, b.label, b.nl * b.na].join("|");
      if (k === claveBot) return;
      if (claveBot && botellas.length && botellas[0].count !== b.nl * b.na) entrada = 0;
      claveBot = k;
      botellas.forEach((m) => { root.remove(m); m.geometry.dispose(); m.material.dispose(); m.dispose(); });
      botellas = K.partesBotella(b.D, b.H, b.glass, b.label, b.cap).map(([geo, mat, sombra], i) => {
        const m = new THREE.InstancedMesh(geo, mat, b.nl * b.na);
        m.castShadow = sombra; m.receiveShadow = i < 3; m.frustumCulled = false; m.renderOrder = i; root.add(m); return m;
      });
      botellas.D = b.D; botellas.H = b.H;
    }

    function update(b, o) {
      o = o || {};
      if (!b) return;
      const n = (b.nl - 1) + (b.na - 1);
      if (b.nl !== nl || b.na !== na) {
        nl = b.nl; na = b.na; entrada = 0;
        tabiques.forEach((t) => root.remove(t));
        tabiques = Array.from({ length: n }, () => mesh(cubo, matTab));
        o.snap = true;
      }
      const v = { Lint: b.Lint, Aint: b.Aint, Hint: b.Hint, Lext: b.Lext, Aext: b.Aext, Hext: b.Hext, D: b.D, H: b.H, e: o.e == null ? 3 : o.e };
      for (const k in v) (o.snap || K.REDUCIDO) ? S[k].jump(v[k]) : S[k].set(v[k]);
      carton(b); buildBotellas(b);
      if (K.REDUCIDO) entrada = 1;
      pendiente = true; stage.pedir();
      if (firstFrame || o.snap) { encuadrar(b); firstFrame = false; }
    }
    function encuadrar(b) {
      const al = Math.min(b.Aext / 2, 110), V = (x, y, z) => new THREE.Vector3(x, y, z);
      stage.frameObject(new THREE.Box3(V(-mm(b.Lext / 2 + al * 0.6), 0, -mm(b.Aext / 2 + al * 0.6)), V(mm(b.Lext / 2 + al * 0.6), mm(b.Hext + 14), mm(b.Aext / 2 + al * 0.6))), 1.05, firstFrame ? V(0.72, 0.62, 1) : null);
      stage.contacto.scale.set(mm(b.Lext) * 1.35, mm(b.Aext) * 1.4, 1);
    }

    function layout() {
      const Lint = S.Lint.value, Aint = S.Aint.value, Hint = S.Hint.value, Lext = S.Lext.value, Aext = S.Aext.value, Hext = S.Hext.value;
      const g = Math.max(2, (Lext - Lint) / 2), h = mm(Hext), G = mm(g);
      fondo.scale.set(mm(Lext) - 0.002, G, mm(Aext) - 0.002); fondo.position.y = G / 2;
      const largo = mm(Math.min(Aext / 2, 110)), ang = 0.42;   // aletas abiertas, caídas hacia afuera
      lados.forEach((l) => {
        const w = l.nz ? mm(Lext) : mm(Aext) - 2 * G, prof = (l.nz ? mm(Aext) : mm(Lext)) / 2 - G / 2;
        l.pared.scale.set(l.nz ? w : G, h, l.nz ? G : w); l.pared.position.set(l.nx * prof, h / 2, l.nz * prof);
        l.linea.scale.copy(l.pared.scale); l.linea.position.copy(l.pared.position);
        const c = Math.cos(ang) * largo / 2 + G * 0.3, s = Math.sin(ang) * largo / 2;
        l.aleta.scale.set(l.nz ? w - 0.04 : largo, G, l.nz ? largo : w - 0.04);
        l.aleta.position.set(l.nx * (prof + c), h - s + G * 0.2, l.nz * (prof + c));
        l.aleta.rotation.set(l.nz * ang, 0, -l.nx * ang);
      });
      const e = mm(S.e.value), hay = e > 0.001, dH = mm(Hint) * 0.72, y = G + dH / 2, cx = mm(Lint) / nl, cz = mm(Aint) / na, x0 = -mm(Lint) / 2, z0 = -mm(Aint) / 2;
      let i = 0;
      for (let k = 1; k < nl; k++) { const m = tabiques[i++]; m.visible = hay; m.scale.set(Math.max(e, 0.001), dH, mm(Aint)); m.position.set(x0 + cx * k, y, 0); }
      for (let k = 1; k < na; k++) { const m = tabiques[i++]; m.visible = hay; m.scale.set(mm(Lint), dH * 0.985, Math.max(e, 0.001)); m.position.set(0, y, z0 + cz * k); }
      const ex = S.D.value / botellas.D, ey = S.H.value / botellas.H;
      i = 0;
      for (let q = 0; q < na; q++) for (let p = 0; p < nl; p++, i++) {   // las botellas bajan de a una a su celda
        const t = Math.max(0, Math.min(1, entrada * 1.6 - i / (nl * na) * 0.6)), k = 1 - Math.pow(1 - t, 3);
        O.position.set(x0 + cx * (p + 0.5), G + (1 - k) * mm(S.H.value) * 0.9, z0 + cz * (q + 0.5));
        O.rotation.y = 0.35 + ((i * 37) % 11 - 5) * 0.035; O.scale.set(ex, ey, ex); if (t <= 0) O.scale.setScalar(0);
        O.updateMatrix(); botellas.forEach((m) => m.setMatrixAt(i, O.matrix));
      }
      botellas.forEach((m) => { m.instanceMatrix.needsUpdate = true; });
    }

    // Pared entre la cámara y las botellas → transparente
    function paredes() {
      const dx = stage.camera.position.x - stage.controls.target.x, dz = stage.camera.position.z - stage.controls.target.z, q = Math.hypot(dx, dz) || 1;
      let vivo = false;
      lados.forEach((l) => {
        l.op.set((l.nx * dx + l.nz * dz) / q > 0.12 ? 0.025 : 1);
        if (!l.op.quieto) { l.op.step(0.16); if (Math.abs(l.op.value - l.op.target) < 0.01) l.op.jump(l.op.target); vivo = true; }
        const o = l.op.value, opaca = o > 0.97;
        l.mats.concat(l.lisa || [], l.canto || []).forEach((m) => { m.opacity = o; m.depthWrite = opaca; if (m.transparent === opaca) { m.transparent = !opaca; m.needsUpdate = true; } });
        l.pared.castShadow = l.aleta.castShadow = o > 0.5; l.pared.renderOrder = l.aleta.renderOrder = opaca ? 0 : 8;
        l.linea.material.opacity = (1 - o) * 0.8; l.linea.visible = o < 0.95;
      });
      return vivo;
    }

    stage.onTick((dt) => {
      if (!botellas.length) return false;
      let vivo = false;
      for (const k in S) if (!S[k].quieto) { S[k].step(0.16); vivo = true; }
      if (entrada < 1) { entrada = Math.min(1, entrada + dt / 1.1); vivo = true; }
      if (vivo || pendiente) { layout(); pendiente = false; stage.renderer.shadowMap.needsUpdate = true; }
      return paredes() || vivo;
    });

    return { update, show(v) { root.visible = v; }, reframe() { firstFrame = true; }, root };
  }

  window.BoxViz = { create };
})();
