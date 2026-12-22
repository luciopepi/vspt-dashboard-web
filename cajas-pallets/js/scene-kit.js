/* ============================================================
   VSPT · Scene Kit — base 3D de Cajas & Pallets
   1 unidad three.js = 100 mm  (SCALE = 0.01)

   Dos motores con la misma interfaz:
   · createStage()  → WebGL (three.js), realista. Un solo contexto para las dos
     pestañas y dibuja sólo cuando algo cambia (quieto no consume placa de video).
   · crearSimple()  → canvas 2D, sin WebGL. Es el que se ve mientras baja three.js
     y el que queda en las PC donde el navegador no puede usar WebGL.
   Va todo en este archivo a propósito: el tablero de Google mete adentro de la
   página los JS de una lista fija (CAJAS_ARCHIVOS, 09_TABLERO_GOOGLE.gs).
   ============================================================ */
(function () {
  "use strict";
  const SCALE = 0.01;
  const mm = (v) => v * SCALE;
  const REDUCIDO = !!(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches);

  /* azar repetible: la misma caja sale siempre igual */
  function azar(semilla) {
    let s = semilla >>> 0 || 1;
    return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  }

  /* tween numérico simple (lerp por cuadro hacia un target) */
  function makeSpring(initial) {
    let cur = initial, target = initial;
    return {
      set(v) { target = v; },
      jump(v) { cur = v; target = v; },
      step(k) {
        cur += (target - cur) * (k == null ? 0.18 : k);
        if (Math.abs(target - cur) < 0.02) cur = target;
        return cur;
      },
      get quieto() { return cur === target; },
      get value() { return cur; },
      get target() { return target; },
    };
  }

  /* ---------- ¿este navegador puede con WebGL? ----------
     Se prueba antes de bajar three.js. Si no puede, el navegador dice por qué. */
  function probarWebGL() {
    const c = document.createElement("canvas");
    let motivo = "", gl = null;
    c.addEventListener("webglcontextcreationerror", (e) => { motivo = e.statusMessage || motivo; });
    for (const tipo of ["webgl2", "webgl"]) {
      try { gl = c.getContext(tipo); } catch (e) { motivo = motivo || e.message; }
      if (gl) break;
    }
    if (!gl) return { ok: false, motivo };
    const inf = gl.getExtension("WEBGL_debug_renderer_info");
    const placa = String(gl.getParameter(inf ? inf.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || "");
    const soltar = gl.getExtension("WEBGL_lose_context");
    if (soltar) soltar.loseContext();
    return { ok: true, placa, lento: /swiftshader|llvmpipe|basic render|software/i.test(placa) };
  }

  /* ============================================================
     MOTOR WEBGL
     ============================================================ */
  let G = null;   // renderer, entorno y texturas compartidos por las dos pestañas

  // Reflejos: una nave con tubos de luz en el techo y un portón abierto a un costado.
  function nave() {
    const s = new THREE.Scene();
    const caja = (w, h, d, x, y, z, color, k, adentro) => {
      const mat = new THREE.MeshBasicMaterial({ color, side: adentro ? THREE.BackSide : THREE.FrontSide });
      mat.color.multiplyScalar(k);
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z); s.add(m);
    };
    caja(34, 14, 34, 0, 6, 0, "#cfc3b4", 0.62, true);
    caja(33, 0.2, 33, 0, -0.9, 0, "#8d8172", 0.5);
    [-10.5, -3.5, 3.5, 10.5].forEach((x) => caja(0.9, 0.15, 25, x, 12.6, 0, "#fff6e6", 13));
    caja(0.2, 8.5, 15, -16.6, 4.4, 3, "#eaf2ff", 5.2);
    caja(11, 6, 0.2, 7, 4.5, 16.6, "#ffe9cf", 2.6);
    caja(3, 9, 0.6, 12, 3.6, -16, "#4a4038", 0.5);
    caja(6, 5, 0.6, -6, 1.6, -16, "#6b5b4c", 0.5);
    return s;
  }

  function motor() {
    if (G) return G;
    THREE.ColorManagement.legacyMode = false;   // colores en luz lineal: el cartón y el vidrio salen con su tono
    const canvas = document.createElement("canvas");
    canvas.className = "stage";
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.96;
    renderer.setClearColor(0x000000, 0);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate = false;      // las sombras se rehacen sólo si se movió algo
    const pm = new THREE.PMREMGenerator(renderer), ns = nave();
    const entorno = pm.fromScene(ns, 0.02).texture;
    pm.dispose(); disposeDeep(ns);
    G = { canvas, renderer, entorno, tex: {}, nivel: 0, activa: null, perdido: null };
    canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); if (G && G.perdido) G.perdido(); });
    return G;
  }
  // Suelta el motor (se perdió el contexto): el próximo createStage arma uno nuevo.
  function soltarMotor() {
    if (!G) return;
    const g = G; G = null;
    try { g.renderer.dispose(); } catch (e) {}
    g.canvas.remove();
  }

  // Resolución mientras se mueve; quieto vuelve a la máxima. Baja sola si la PC no llega.
  const PR_MAX = () => Math.min(window.devicePixelRatio || 1, 2);
  const NIVELES = [1, 0.75, 0.55, 0.4];

  function createStage(lienzo2d, opts) {
    opts = opts || {};
    const g = motor(), renderer = g.renderer, host = lienzo2d.parentNode;
    if (opts.lento) g.nivel = 2;
    const scene = new THREE.Scene();
    scene.environment = g.entorno;
    const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 2000);
    camera.position.set(9, 7, 12);

    /* ---- luces: el entorno da el ambiente; el sol, la sombra ---- */
    const sol = new THREE.DirectionalLight(0xffecd2, 1.75);
    sol.castShadow = true;
    sol.shadow.mapSize.set(2048, 2048);
    sol.shadow.bias = -0.0004; sol.shadow.normalBias = 0.045; sol.shadow.radius = 3;
    scene.add(sol, sol.target);

    /* ---- piso de hormigón pulido que se funde con el fondo ---- */
    const piso = new THREE.Mesh(discoPiso(), new THREE.MeshStandardMaterial({
      map: texPiso(), roughness: 0.55, metalness: 0, transparent: true, vertexColors: true, envMapIntensity: 0.5,
    }));
    piso.rotation.x = -Math.PI / 2; piso.position.y = -0.004; piso.receiveShadow = true; piso.renderOrder = -2;
    scene.add(piso);
    const contacto = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({
      map: texMancha(), transparent: true, depthWrite: false, opacity: 0.55, color: 0x140a10, toneMapped: false,
    }));
    contacto.rotation.x = -Math.PI / 2; contacto.position.y = 0.004; contacto.renderOrder = -1; contacto.visible = false;
    scene.add(contacto);

    /* ---- controles orbit (el lienzo es compartido: sólo anda el de la pestaña activa) ---- */
    const controls = new THREE.OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true; controls.dampingFactor = 0.1;
    controls.minDistance = 1.2; controls.maxDistance = 500;
    controls.maxPolarAngle = Math.PI * 0.492;
    controls.enabled = false;
    controls.target.set(0, 1.4, 0);
    controls.addEventListener("change", pedir);
    controls.addEventListener("start", () => { vuelo = null; });

    const content = new THREE.Group();
    scene.add(content);

    const tickers = [];
    const onTick = (fn) => tickers.push(fn);

    let raf = 0, running = false, sucio = true, previo = 0, reposo = 0, vuelo = null, ancho = 0, alto = 0, tiempos = [];
    function pedir() { sucio = true; if (running && !raf) raf = requestAnimationFrame(cuadro); }
    function sombras() { renderer.shadowMap.needsUpdate = true; pedir(); }
    function resolucion(k) {
      const pr = PR_MAX() * k;
      if (Math.abs(renderer.getPixelRatio() - pr) > 0.01) renderer.setPixelRatio(pr);
    }
    function resize() {
      if (g.activa !== api) return;
      const r = host.getBoundingClientRect(), w = Math.max(1, Math.round(r.width)), h = Math.max(1, Math.round(r.height));
      if (w === ancho && h === alto && renderer.domElement.width > 1) return;
      ancho = w; alto = h;
      renderer.setSize(w, h, false);
      camera.aspect = w / h; camera.updateProjectionMatrix();
      pedir();
    }
    function cuadro(t) {
      raf = 0;
      if (!running) return;
      const seguido = t - previo < 250, dt = seguido ? Math.min(0.05, (t - previo) / 1000) : 1 / 60;
      let vivo = false;
      sucio = false;
      for (const fn of tickers) if (fn(dt)) vivo = true;
      if (vivo) renderer.shadowMap.needsUpdate = true;
      if (vuelo) { vivo = true; volar(dt); }
      if (controls.update()) vivo = true;
      resolucion(NIVELES[g.nivel]);
      renderer.render(scene, camera);
      // ¿llega a buen ritmo? con la mitad de los cuadros por encima de 34 ms, baja la resolución en movimiento
      if (seguido) {
        tiempos.push(t - previo);
        if (tiempos.length >= 20) {
          const med = tiempos.sort((a, b) => a - b)[10]; tiempos = [];
          if (med > 34 && g.nivel < NIVELES.length - 1) g.nivel++;
        }
      }
      previo = t;
      clearTimeout(reposo);
      if (vivo || sucio) { if (!raf) raf = requestAnimationFrame(cuadro); }
      else if (g.nivel > 0) reposo = setTimeout(() => {   // quieto: un cuadro nítido
        if (!running || raf) return;
        resolucion(1); renderer.render(scene, camera);
      }, 180);
    }
    function start() {
      if (running) return;
      if (g.activa && g.activa !== api) g.activa.stop();
      g.activa = api; running = true; controls.enabled = true;
      lienzo2d.style.display = "none";
      host.insertBefore(renderer.domElement, lienzo2d);
      ancho = alto = 0; tiempos = [];
      resize(); sombras();
    }
    function stop() {
      running = false; controls.enabled = false;
      if (raf) cancelAnimationFrame(raf);
      raf = 0; clearTimeout(reposo);
    }
    const ro = new ResizeObserver(resize);
    ro.observe(host);

    /* ---- encuadre ----
       Proyecta las 8 esquinas sobre los ejes de la cámara y calcula la distancia mínima
       para que todo entre en el cuadro. Conserva el ángulo elegido por el usuario. */
    let encuadrado = false;
    function frameObject(box3, pad, dirIni) {
      pad = pad || 1.06;
      const center = box3.getCenter(new THREE.Vector3());
      const dir = encuadrado && !dirIni ? camera.position.clone().sub(controls.target).normalize()
        : (dirIni || new THREE.Vector3(0.85, 0.5, 1)).clone().normalize();
      const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), dir).normalize();
      const up = new THREE.Vector3().crossVectors(dir, right).normalize();
      const tv = Math.tan((camera.fov * Math.PI) / 360), th = tv * camera.aspect;
      const min = box3.min, max = box3.max, v = new THREE.Vector3();
      let dist = 0, radio = 0;
      for (let i = 0; i < 8; i++) {
        v.set(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z).sub(center);
        const f = v.dot(dir);
        dist = Math.max(dist, Math.abs(v.dot(up)) / tv + f, Math.abs(v.dot(right)) / th + f);
        radio = Math.max(radio, v.length());
      }
      dist *= pad;
      const pos = center.clone().add(dir.multiplyScalar(dist));
      camera.near = Math.max(0.05, dist * 0.06); camera.far = dist * 3 + radio * 12 + 10;
      camera.updateProjectionMatrix();
      controls.maxDistance = dist * 4; controls.minDistance = Math.max(0.6, radio * 0.35);
      luzPara(box3, radio);
      if (encuadrado && !REDUCIDO) vuelo = { t: 0, p0: camera.position.clone(), p1: pos, t0: controls.target.clone(), t1: center };
      else { vuelo = null; controls.target.copy(center); camera.position.copy(pos); controls.update(); }
      encuadrado = true;
      pedir();
    }
    function volar(dt) {
      vuelo.t = Math.min(1, vuelo.t + dt / 0.7);
      const k = 1 - Math.pow(1 - vuelo.t, 3);
      camera.position.lerpVectors(vuelo.p0, vuelo.p1, k); controls.target.lerpVectors(vuelo.t0, vuelo.t1, k);
      if (vuelo.t >= 1) vuelo = null;
    }
    // el sol y el piso se ajustan al tamaño de lo que se ve: la sombra sale siempre nítida
    function luzPara(box3, radio) {
      const c = box3.getCenter(new THREE.Vector3()), R = radio * 1.35;
      sol.target.position.set(c.x, 0, c.z);
      sol.position.set(c.x + R * 0.62, R * 2, c.z + R * 1.65);
      Object.assign(sol.shadow.camera, { left: -R, right: R, top: R, bottom: -R, near: R * 0.3, far: R * 5 });
      sol.shadow.camera.updateProjectionMatrix();
      piso.scale.setScalar(radio * 7);
      piso.material.map.repeat.setScalar(Math.min(9, radio * 7 / 14));
      const sx = box3.max.x - box3.min.x, sz = box3.max.z - box3.min.z;
      contacto.scale.set(sx * 1.32, sz * 1.36, 1); contacto.position.x = c.x; contacto.position.z = c.z;
      contacto.visible = true;
      sombras();
    }

    const api = {
      scene, camera, renderer, controls, content, contacto, piso,
      onTick, start, stop, resize, frameObject, pedir, sombras, SCALE, mm,
      alPerder(fn) { g.perdido = fn; },
    };
    return api;
  }

  function disposeDeep(obj) {
    obj.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) [].concat(o.material).forEach((m) => m.dispose());
    });
  }

  /* ============================================================
     TEXTURAS (se dibujan en el momento: no hay que bajar imágenes)
     ============================================================ */
  function lienzo(w, h, fn) {
    const c = document.createElement("canvas"); c.width = Math.round(w); c.height = Math.round(h);
    fn(c.getContext("2d"), c.width, c.height); return c;
  }
  function textura(c, repetir, dato) {
    const t = new THREE.CanvasTexture(c);
    if (!dato) t.encoding = THREE.sRGBEncoding;
    t.anisotropy = Math.min(8, G ? G.renderer.capabilities.getMaxAnisotropy() : 1);
    if (repetir) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    return t;
  }
  const unaVez = (k, fn) => G.tex[k] || (G.tex[k] = fn());
  const LZ = {}, lienzoUnico = (k, fn) => LZ[k] || (LZ[k] = fn());   // lienzos: los usan los dos motores
  function ruido(x, W, H, fuerza, r) {   // grano fino sobre lo ya dibujado
    const d = x.getImageData(0, 0, W, H), a = d.data;
    for (let i = 0; i < a.length; i += 4) { const n = (r() - 0.5) * fuerza; a[i] += n; a[i + 1] += n; a[i + 2] += n; }
    x.putImageData(d, 0, 0);
  }

  function discoPiso() {
    const n = 72, rs = [0, 0.3, 0.55, 0.78, 1], al = [1, 1, 0.62, 0.18, 0], pos = [], uv = [], col = [], idx = [], nor = [];
    rs.forEach((r, i) => { for (let k = 0; k <= n; k++) {
      const a = k / n * Math.PI * 2, x = Math.cos(a) * r, y = Math.sin(a) * r;
      pos.push(x, y, 0); nor.push(0, 0, 1); uv.push(x, y); col.push(1, 1, 1, al[i]);
    } });
    for (let i = 0; i < rs.length - 1; i++) for (let k = 0; k < n; k++) {
      const a = i * (n + 1) + k, b = a + n + 1; idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute("color", new THREE.Float32BufferAttribute(col, 4));
    g.setIndex(idx); return g;
  }
  const texPiso = () => {
    const t = textura(lienzo(1024, 1024, (x, W, H) => {
      const r = azar(11);
      x.fillStyle = "#a89e92"; x.fillRect(0, 0, W, H);
      for (let i = 0; i < 260; i++) {   // manchas suaves del hormigón, repetidas en los bordes para que no se note la junta
        const px = r() * W, py = r() * H, R = 40 + r() * 150, claro = r() > 0.5;
        for (const dx of [-W, 0, W]) for (const dy of [-H, 0, H]) {
          if (px + dx + R < 0 || px + dx - R > W || py + dy + R < 0 || py + dy - R > H) continue;
          const gr = x.createRadialGradient(px + dx, py + dy, 0, px + dx, py + dy, R);
          gr.addColorStop(0, claro ? "rgba(255,248,236,.014)" : "rgba(70,56,48,.014)"); gr.addColorStop(1, "rgba(0,0,0,0)");
          x.fillStyle = gr; x.fillRect(px + dx - R, py + dy - R, 2 * R, 2 * R);
        }
      }
      for (let i = 0; i < 2200; i++) { x.fillStyle = r() > 0.5 ? "rgba(255,255,255,.12)" : "rgba(50,40,36,.14)"; const s = 0.6 + r() * 1.6; x.fillRect(r() * W, r() * H, s, s); }
      ruido(x, W, H, 12, r);
    }), true);
    return t;
  };
  const texMancha = () => unaVez("mancha", () => textura(lienzo(128, 128, (x, W) => {
    // rectángulo difuso: sombra de contacto debajo del pallet
    x.filter = "blur(9px)"; x.fillStyle = "#fff"; x.fillRect(W * 0.14, W * 0.14, W * 0.72, W * 0.72);
  })));

  /* ---- cartón ---- */
  const kraft = () => lienzoUnico("kraft", () => lienzo(512, 512, (x, W, H) => {
    const r = azar(5);
    x.fillStyle = "#b88f5f"; x.fillRect(0, 0, W, H);
    for (let i = 0; i < W; i += 7) { x.fillStyle = "rgba(90,58,24,.045)"; x.fillRect(i, 0, 3, H); }   // onda que se marca apenas
    for (let i = 0; i < 5200; i++) {   // fibras
      x.strokeStyle = r() > 0.45 ? `rgba(236,205,160,${0.05 + r() * 0.13})` : `rgba(84,52,22,${0.05 + r() * 0.13})`;
      x.lineWidth = 0.5 + r() * 0.7; const px = r() * W, py = r() * H, a = r() * Math.PI, l = 3 + r() * 13;
      x.beginPath(); x.moveTo(px, py); x.lineTo(px + Math.cos(a) * l, py + Math.sin(a) * l); x.stroke();
    }
    ruido(x, W, H, 15, r);
  }));
  // Cara de cartón de w × h mm; dib(x, k) imprime encima (k = píxeles por mm).
  const cara = (w, h, dib) => textura(lienzoCara(w, h, dib));
  function lienzoCara(w, h, dib) {
    const k = Math.min(3, Math.max(0.8, 700 / Math.max(w, h)));
    return lienzo(w * k, h * k, (x, W, H) => {
      x.fillStyle = x.createPattern(kraft(), "repeat"); x.fillRect(0, 0, W, H);
      if (dib) { x.save(); dib(x, k, W, H); x.restore(); }
      const b = 9 * k;   // las aristas se oscurecen: separan una caja de la otra
      [[0, 0, b, 0], [W, 0, W - b, 0], [0, 0, 0, b], [0, H, 0, H - b]].forEach(([x0, y0, x1, y1]) => {
        const g = x.createLinearGradient(x0, y0, x1, y1); g.addColorStop(0, "rgba(46,24,8,.34)"); g.addColorStop(0.35, "rgba(46,24,8,.11)"); g.addColorStop(1, "rgba(46,24,8,0)");
        x.fillStyle = g; x.fillRect(0, 0, W, H);
      });
    });
  }
  const TINTA = "rgba(64,20,50,.86)";
  function icono(x, tipo, cx, cy, s) {   // símbolos de manejo, en un cuadrado de lado s
    x.save(); x.translate(cx - s / 2, cy - s / 2); x.scale(s / 100, s / 100);
    x.strokeStyle = x.fillStyle = TINTA; x.lineWidth = 5; x.lineJoin = "round"; x.strokeRect(4, 4, 92, 92);
    x.beginPath();
    if (tipo === "copa") {
      x.moveTo(32, 16); x.lineTo(68, 16); x.bezierCurveTo(70, 42, 64, 52, 53, 55); x.lineTo(53, 76); x.lineTo(68, 84); x.lineTo(32, 84); x.lineTo(47, 76); x.lineTo(47, 55); x.bezierCurveTo(36, 52, 30, 42, 32, 16); x.fill();
      x.strokeStyle = "#b88f5f"; x.lineWidth = 4; x.beginPath(); x.moveTo(52, 16); x.lineTo(46, 28); x.lineTo(54, 35); x.lineTo(49, 47); x.stroke();
    } else if (tipo === "arriba") {
      [31, 69].forEach((c) => { x.moveTo(c, 16); x.lineTo(c + 15, 40); x.lineTo(c + 6, 40); x.lineTo(c + 6, 74); x.lineTo(c - 6, 74); x.lineTo(c - 6, 40); x.lineTo(c - 15, 40); x.closePath(); });
      x.fill(); x.fillRect(14, 80, 72, 6);
    } else {
      x.arc(50, 46, 32, Math.PI, 0); x.closePath(); x.fill(); x.lineWidth = 5; x.beginPath(); x.moveTo(50, 44); x.lineTo(50, 76); x.arc(57, 76, 7, Math.PI, 0, true); x.stroke();
      [[24, 14], [40, 8], [60, 8], [76, 14]].forEach(([a, b]) => x.fillRect(a - 2, b, 4, 5));
    }
    x.restore();
  }
  const letra = (x, txt, cx, cy, px, peso, esp) => {
    x.font = `${peso || 700} ${px}px Montserrat, "Helvetica Neue", Arial, sans-serif`; x.textAlign = "center"; x.textBaseline = "middle";
    if (esp && "letterSpacing" in x) x.letterSpacing = esp * px + "px";
    x.fillText(txt, cx, cy); if ("letterSpacing" in x) x.letterSpacing = "0px";
  };
  // Caras impresas de la caja cerrada: cabezal (lado corto), tapa, base y frente (lado largo)
  function carasCaja(L, A, H, info) {
    info = info || {};
    const txt = info.texto || "6 × 750 ml", kg = info.peso ? info.peso.toFixed(1).replace(".", ",") + " kg" : "";
    const frente = lienzoCara(L, H, (x, k, W, Hh) => {
      const u = Math.min(W, Hh * 1.15);
      x.fillStyle = TINTA;
      letra(x, "VSPT", W / 2, Hh * 0.27, u * 0.2, 800, 0.14);
      x.fillRect(W / 2 - u * 0.3, Hh * 0.385, u * 0.6, Math.max(1, 1.1 * k));
      letra(x, "WINE GROUP", W / 2, Hh * 0.44, u * 0.062, 600, 0.3);
      letra(x, txt, W / 2, Hh * 0.56, u * 0.085, 700, 0.04);
      const s = u * 0.17; ["copa", "arriba", "paraguas"].forEach((t, i) => icono(x, t, W / 2 + (i - 1) * s * 1.25, Hh * 0.78, s));
    });
    const cabezal = lienzoCara(A, H, (x, k, W, Hh) => {
      cinta(x, W / 2, 0, 50 * k, 62 * k, true);
      const w = Math.min(W * 0.78, 118 * k), h = Math.min(Hh * 0.36, 78 * k), px = (W - w) / 2, py = Hh * 0.4;   // etiqueta logística
      x.fillStyle = "rgba(40,20,8,.28)"; x.fillRect(px + 1.2 * k, py + 1.4 * k, w, h);
      x.fillStyle = "#f4f1ea"; x.fillRect(px, py, w, h);
      x.fillStyle = "#1d1a1c"; letra(x, `${Math.round(L)} × ${Math.round(A)} × ${Math.round(H)} mm`, W / 2, py + h * 0.16, h * 0.13, 700);
      letra(x, [txt, kg].filter(Boolean).join("  ·  "), W / 2, py + h * 0.33, h * 0.105, 600);
      const r = azar(77); let bx = px + w * 0.1; while (bx < px + w * 0.89) { const a = (0.5 + Math.floor(r() * 3) * 0.55) * k; x.fillRect(bx, py + h * 0.46, a, h * 0.42); bx += a + (0.6 + r() * 1.3) * k; }
      icono(x, "arriba", W / 2, Hh * 0.88, Math.min(W * 0.2, Hh * 0.13));
    });
    const tapa = lienzoCara(L, A, (x, k, W, Hh) => {
      x.fillStyle = "rgba(40,20,6,.5)"; x.fillRect(0, Hh / 2 - 0.6 * k, W, 1.2 * k);   // unión de las aletas
      cinta(x, 0, Hh / 2, W, 50 * k);
    });
    return { cabezal, tapa, base: lienzoCara(L, A, (x, k, W, Hh) => cinta(x, 0, Hh / 2, W, 50 * k)), frente };
  }
  // Sus materiales, en el orden de los grupos de cajaRedonda
  function matsCaja(L, A, H, info) {
    const c = carasCaja(L, A, H, info), brillo = textura(lienzo(32, 64, (x, W, Hh) => {   // la cinta brilla; el cartón no
      x.fillStyle = "rgb(0,226,0)"; x.fillRect(0, 0, W, Hh); const c = 50 / A * Hh; x.fillStyle = "rgb(0,92,0)"; x.fillRect(0, (Hh - c) / 2, W, c);
    }), false, true);
    const M = (map, extra) => new THREE.MeshStandardMaterial(Object.assign({ map, roughness: 0.9, metalness: 0, envMapIntensity: 0.58 }, extra));
    return [M(textura(c.cabezal)), M(textura(c.tapa), { roughness: 1, roughnessMap: brillo }), M(textura(c.base)), M(textura(c.frente))];
  }
  function cinta(x, cx, cy, a, b, vertical) {   // cinta de embalar: translúcida, con burbujas y un brillo
    const X = vertical ? cx - a / 2 : cx, Y = vertical ? cy : cy - b / 2;
    x.save(); x.beginPath(); x.rect(X, Y, a, b); x.clip();
    x.fillStyle = "rgba(196,150,84,.62)"; x.fillRect(X, Y, a, b);
    const r = azar(31); x.strokeStyle = "rgba(255,240,205,.16)";
    for (let i = 0; i < 46; i++) { const px = X + r() * a, py = Y + r() * b; x.lineWidth = 0.6 + r() * 1.6; x.beginPath(); x.moveTo(px, py); if (vertical) x.lineTo(px + (r() - 0.5) * 5, py + 12 + r() * 30); else x.lineTo(px + 16 + r() * 60, py + (r() - 0.5) * 3); x.stroke(); }
    x.strokeStyle = "rgba(90,56,18,.4)"; x.lineWidth = 1.2; x.strokeRect(X, Y, a, b);
    x.restore();
  }

  /* ---- madera: 6 tablas distintas apiladas en una sola textura ---- */
  const FAJAS = 6;
  const texMadera = () => unaVez("madera", () => textura(lienzo(1024, 768, (x, W, H) => {
    const r = azar(23), h = H / FAJAS;
    for (let f = 0; f < FAJAS; f++) {
      const y0 = f * h, tono = 34 + r() * 5, luz = 60 + r() * 8;
      x.save(); x.beginPath(); x.rect(0, y0, W, h); x.clip();
      x.fillStyle = `hsl(${tono},${36 + r() * 8}%,${luz}%)`; x.fillRect(0, y0, W, h);
      const nudos = Array.from({ length: 1 + Math.floor(r() * 3) }, () => [r() * W, y0 + h * (0.2 + r() * 0.6), 5 + r() * 9]);
      for (let i = 0; i < 46; i++) {   // vetas que rodean los nudos
        const y = y0 + (i + r()) * h / 46, a = 0.05 + r() * 0.22;
        x.strokeStyle = r() > 0.32 ? `rgba(104,64,26,${a})` : `rgba(255,226,176,${a * 0.8})`; x.lineWidth = 0.6 + r() * 1.7;
        x.beginPath();
        for (let px = 0; px <= W; px += 16) {
          let py = y + Math.sin(px * 0.006 + i * 0.21 + f) * 3.2;
          for (const [nx, ny, nr] of nudos) { const dx = (px - nx) / (nr * 4.5), g = Math.exp(-dx * dx); py += (y < ny ? -1 : 1) * nr * 1.25 * g * Math.exp(-Math.abs(y - ny) / (nr * 2.4)); }
          px ? x.lineTo(px, py) : x.moveTo(px, py);
        }
        x.stroke();
      }
      for (const [nx, ny, nr] of nudos) { const g = x.createRadialGradient(nx, ny, 0, nx, ny, nr); g.addColorStop(0, "rgba(58,30,10,.9)"); g.addColorStop(0.6, "rgba(92,54,22,.65)"); g.addColorStop(1, "rgba(92,54,22,0)"); x.fillStyle = g; x.beginPath(); x.ellipse(nx, ny, nr * 1.25, nr * 0.85, 0, 0, 7); x.fill(); }
      const b = x.createLinearGradient(0, y0, 0, y0 + h); b.addColorStop(0, "rgba(50,28,8,.42)"); b.addColorStop(0.07, "rgba(50,28,8,0)"); b.addColorStop(0.93, "rgba(50,28,8,0)"); b.addColorStop(1, "rgba(50,28,8,.42)");
      x.fillStyle = b; x.fillRect(0, y0, W, h);
      x.restore();
    }
    ruido(x, W, H, 14, r);
  }), true));
  const texSello = () => unaVez("sello", () => textura(lienzo(256, 128, (x, W, H) => {   // tratamiento térmico de la madera
    x.strokeStyle = x.fillStyle = "rgba(38,20,10,.8)"; x.lineWidth = 5; x.strokeRect(6, 6, W - 12, H - 12);
    x.beginPath(); x.moveTo(98, 6); x.lineTo(98, H - 6); x.stroke();
    x.lineWidth = 6; x.beginPath(); x.moveTo(52, 104); x.lineTo(52, 36); x.moveTo(34, 104); x.lineTo(70, 104); x.stroke();
    x.beginPath(); x.ellipse(52, 52, 13, 30, 0, 0, 7); x.stroke();
    letra(x, "AR", 176, 44, 46, 800); letra(x, "HT", 176, 92, 46, 800);
  })));

  /* ============================================================
     GEOMETRÍAS
     ============================================================ */
  // Caja con aristas redondeadas. Grupos: 0 = ±x · 1 = +y · 2 = −y · 3 = ±z. UV plano por cara.
  function cajaRedonda(w, h, d, r) {
    const g = new THREE.BoxGeometry(1, 1, 1, 3, 3, 3), P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv;
    r = Math.min(r, w / 2, h / 2, d / 2);
    const bx = w / 2 - r, by = h / 2 - r, bz = d / 2 - r, n = new THREE.Vector3(), porCara = P.count / 6;
    for (let i = 0; i < P.count; i++) {
      const x = P.getX(i), y = P.getY(i), z = P.getZ(i), q = (v) => v - Math.sign(v) / 6;
      n.set(q(x), q(y), q(z)).normalize();
      const X = Math.sign(x) * bx + n.x * r, Y = Math.sign(y) * by + n.y * r, Z = Math.sign(z) * bz + n.z * r;
      P.setXYZ(i, X, Y, Z); N.setXYZ(i, n.x, n.y, n.z);
      const c = Math.floor(i / porCara), a = X / w, b = Y / h, e = Z / d;
      const uv = [[0.5 - e, 0.5 + b], [0.5 + e, 0.5 + b], [0.5 + a, 0.5 - e], [0.5 + a, 0.5 + e], [0.5 + a, 0.5 + b], [0.5 - a, 0.5 + b]][c];
      U.setXY(i, uv[0], uv[1]);
    }
    const t = g.index.count / 6;
    g.clearGroups(); g.addGroup(0, 2 * t, 0); g.addGroup(2 * t, t, 1); g.addGroup(3 * t, t, 2); g.addGroup(4 * t, 2 * t, 3);
    return g;
  }
  // Une geometrías indexadas (position, normal, uv, color) en una sola: una llamada de dibujo.
  function unir(geos) {
    let nv = 0, ni = 0; geos.forEach((g) => { nv += g.attributes.position.count; ni += g.index.count; });
    const out = new THREE.BufferGeometry(), idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
    const A = { position: 3, normal: 3, uv: 2, color: 3 }, B = {};
    for (const k in A) B[k] = new Float32Array(nv * A[k]).fill(k === "color" ? 1 : 0);
    let vo = 0, io = 0;
    geos.forEach((g) => {
      for (const k in A) if (g.attributes[k]) B[k].set(g.attributes[k].array, vo * A[k]);
      const a = g.index.array; for (let i = 0; i < a.length; i++) idx[io + i] = a[i] + vo;
      vo += g.attributes.position.count; io += a.length; g.dispose();
    });
    for (const k in A) out.setAttribute(k, new THREE.BufferAttribute(B[k], A[k]));
    out.setIndex(new THREE.BufferAttribute(idx, 1)); out.computeBoundingSphere();
    return out;
  }
  // Tabla de madera (unidades de escena) con su faja de veta a lo largo. eje: "x" o "z".
  function tabla(l, alto, a, eje, x, y, z, r) {
    const g = eje === "x" ? cajaRedonda(l, alto, a, 0.025) : cajaRedonda(a, alto, l, 0.025);
    const P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv, n = P.count, C = new Float32Array(n * 3);
    const f = Math.floor(r() * FAJAS), du = r(), luz = 0.8 + r() * 0.3, inv = r() > 0.5 ? 1 : -1;
    for (let i = 0; i < n; i++) {
      const largo = eje === "x" ? P.getX(i) : P.getZ(i), trans = eje === "x" ? P.getZ(i) : P.getX(i);
      const punta = Math.abs(eje === "x" ? N.getX(i) : N.getZ(i)) > 0.8, canto = Math.abs(N.getY(i)) < 0.5 && !punta;
      const v = canto ? P.getY(i) / alto * 0.25 + 0.3 : trans / a * 0.94 + 0.5;
      U.setXY(i, du + inv * (punta ? P.getY(i) * 0.2 : largo) / 12, (f + Math.min(0.98, Math.max(0.02, v))) / FAJAS);
      const k = luz * (punta ? 0.62 : canto ? 0.84 : 1); C[i * 3] = k; C[i * 3 + 1] = k * 0.985; C[i * 3 + 2] = k * 0.96;
    }
    g.setAttribute("color", new THREE.BufferAttribute(C, 3));
    return g.translate(x, y, z);
  }
  // Pallet de 9 tacos en mm: tablas de arriba, travesaños, tacos y patines, con sus clavos.
  function pallet(PL, PA, hP) {
    const r = azar(97), e = mm(Math.min(22, hP / 5)), sx = mm(PL), sz = mm(PA), hT = mm(hP) - 3 * e, taco = mm(Math.min(145, PL * 0.12, PA * 0.145)), geos = [], clavos = [];
    const xs = [-sx / 2 + taco / 2, 0, sx / 2 - taco / 2], zs = [-sz / 2 + taco / 2, 0, sz / 2 - taco / 2], n = 7, luzT = 0.26;
    const anchoT = sx / (n + (n - 1) * luzT);
    for (let i = 0; i < n; i++) {
      const an = anchoT, x = -sx / 2 + anchoT / 2 + i * anchoT * (1 + luzT);
      geos.push(tabla(sz, e, an, "z", x, mm(hP) - e / 2, 0, r));
      zs.forEach((z) => [-0.27, 0.27].forEach((k) => clavos.push([x + k * an, mm(hP), z + (r() - 0.5) * 0.3])));
    }
    zs.forEach((z) => geos.push(tabla(sx, e, taco * 0.95, "x", 0, mm(hP) - e * 1.5, z, r)));
    xs.forEach((x) => { zs.forEach((z) => geos.push(tabla(taco, hT, taco, "x", x, e + hT / 2, z, r))); geos.push(tabla(sz, e, taco * 0.95, "z", x, e / 2, 0, r)); });
    return { geo: unir(geos), clavos, taco, yTaco: e + hT / 2, hTaco: hT };
  }
  const matMadera = () => unaVez("matMadera", () => new THREE.MeshStandardMaterial({ map: texMadera(), vertexColors: true, roughness: 0.86, envMapIntensity: 0.6 }));

  /* ============================================================
     BOTELLA — perfil por tipo, vidrio con reflejo de borde y vino adentro
     ============================================================ */
  // Curvas del perfil [radio relativo al cuerpo, altura relativa]. BU: burdeos · BO: borgoña · SPARK: espumante.
  function perfil(tipo, D, H) {
    const R = D / 2, c = Math.min(14.6, R * 0.42), p = [], cu = (x0, y0, x1, y1, x2, y2, x3, y3, n) => {
      for (let i = 1; i <= n; i++) { const t = i / n, u = 1 - t; p.push([u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3, u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3]); }
    };
    p.push([0.01, H * 0.05]); cu(0.01, H * 0.05, R * 0.4, H * 0.045, R * 0.62, H * 0.004, R * 0.8, 0, 6);   // fondo hundido
    cu(R * 0.8, 0, R * 0.95, 0, R, R * 0.06, R, R * 0.24, 5);
    if (tipo === "borgona") { p.push([R, H * 0.44]); cu(R, H * 0.44, R * 0.99, H * 0.6, c * 1.35, H * 0.66, c, H * 0.8, 16); }
    else if (tipo === "espumante") { p.push([R, H * 0.42]); cu(R, H * 0.42, R * 0.98, H * 0.62, c * 1.5, H * 0.66, c * 1.08, H * 0.84, 16); }
    else { p.push([R, H * 0.6]); cu(R, H * 0.6, R, H * 0.685, c * 1.12, H * 0.685, c, H * 0.755, 14); }
    p.push([c * 0.96, H * 0.935]); cu(c * 0.96, H * 0.935, c * 1.18, H * 0.94, c * 1.18, H * 0.975, c * 1.02, H * 0.98, 4);
    p.push([c * 0.98, H]); p.push([c * 0.7, H]);
    return { p, R, c, hombro: tipo === "borgona" || tipo === "espumante" ? H * 0.44 : H * 0.6 };
  }
  const tipoBotella = (label) => /^SPARK/i.test(label || "") ? "espumante" : /^(BO|BOR)\b/i.test(label || "") ? "borgona" : "burdeos";
  const torno = (pts, seg) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(mm(Math.max(0, r)), mm(y))), seg || 40);
  function conBorde(mat, borde) {   // el vidrio se ve más opaco y brillante de canto que de frente
    mat.onBeforeCompile = (s) => {
      s.fragmentShader = s.fragmentShader.replace("#include <output_fragment>",
        `float canto = pow(1.0 - abs(dot(normalize(normal), normalize(vViewPosition))), 2.4);
         diffuseColor.a = mix(diffuseColor.a, 1.0, canto * ${borde.toFixed(2)});\n#include <output_fragment>`);
    };
    return mat;
  }
  function texEtiqueta(claro, cap) {
    return unaVez("etiq" + claro + cap, () => textura(lienzo(1024, 512, (x, W, H) => {
      // el cilindro completo: frente en el centro, contraetiqueta a los costados, vidrio (transparente) entre medio
      const r = azar(3), papel = (px, w) => {
        x.fillStyle = "#f3ecdd"; x.beginPath(); x.roundRect ? x.roundRect(px, 0, w, H, 10) : x.rect(px, 0, w, H); x.fill();
        for (let i = 0; i < 900; i++) { x.fillStyle = r() > 0.5 ? "rgba(255,255,255,.25)" : "rgba(120,100,70,.07)"; x.fillRect(px + r() * w, r() * H, 1 + r() * 6, 1); }
      };
      const w = W * 0.4, px = (W - w) / 2, tono = claro ? "#8a6a2c" : "#4E1742";
      papel(px, w);
      x.strokeStyle = tono; x.lineWidth = 3; x.strokeRect(px + 16, 16, w - 32, H - 32);
      x.fillStyle = tono; x.fillRect(px + 16, H * 0.6, w - 32, H * 0.13);
      x.save(); x.translate(W / 2, H * 0.22); x.lineWidth = 4;   // racimo
      [[0, 34], [-13, 14], [13, 14], [-26, -6], [0, -6], [26, -6]].forEach(([a, b]) => { x.beginPath(); x.arc(a, b, 11, 0, 7); x.fill(); });
      x.beginPath(); x.moveTo(0, -14); x.quadraticCurveTo(2, -34, 16, -42); x.stroke(); x.restore();
      x.fillStyle = tono; letra(x, "VSPT", W / 2, H * 0.46, 66, 800, 0.16);
      x.fillStyle = "#f3ecdd"; letra(x, claro ? "VINO BLANCO" : "VINO TINTO", W / 2, H * 0.665, 34, 700, 0.16);
      x.fillStyle = tono; letra(x, "SAN JUAN · ARGENTINA", W / 2, H * 0.8, 22, 600, 0.12); letra(x, cap, W / 2, H * 0.88, 21, 600, 0.06);
      x.save(); x.beginPath(); x.rect(0, 0, W, H); x.clip();   // contraetiqueta, partida entre los dos extremos
      [-W * 0.11, W * 0.89].forEach((q) => { papel(q, W * 0.22); x.fillStyle = tono; for (let i = 0; i < 7; i++) x.fillRect(q + 24, 60 + i * 26, W * 0.22 - 48 - (i % 3) * 26, 7); for (let i = 0; i < 34; i++) x.fillRect(q + 34 + i * 4.7, H * 0.62, 1 + (i * 7 % 3), 100); });
      x.restore();
    })));
  }
  // Partes de la botella parada en y = 0: [geometría, material, ¿hace sombra?]
  function partesBotella(D, H, vidrio, label, cap) {
    const tipo = tipoBotella(label), q = perfil(tipo, D, H), rosca = /\bTR$/.test(label || ""), claro = lum(vidrio) > 0.35;
    const liq = q.p.filter(([, y]) => y <= H * 0.86).map(([r, y]) => [Math.max(0, r - 2.6), Math.max(3, y + 2)]); liq.push([0, liq[liq.length - 1][1]]);
    const mV = conBorde(new THREE.MeshPhysicalMaterial({ color: claro ? "#dfe9d8" : vidrio, roughness: 0.045, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.03, transparent: true, opacity: claro ? 0.2 : 0.5, envMapIntensity: 1.5 }), claro ? 0.75 : 0.9);
    const mL = new THREE.MeshPhysicalMaterial(claro
      ? { color: "#b98a12", roughness: 0.1, clearcoat: 0.6, transparent: true, opacity: 0.6, envMapIntensity: 0.45 }
      : { color: "#2a0510", roughness: 0.16, clearcoat: 0.5, envMapIntensity: 0.7 });
    const h0 = H * 0.13, h1 = q.hombro - H * 0.05, et = new THREE.CylinderGeometry(mm(q.R + 0.7), mm(q.R + 0.7), mm(h1 - h0), 48, 1, true).rotateY(Math.PI).translate(0, mm((h0 + h1) / 2), 0);
    const mE = new THREE.MeshStandardMaterial({ map: texEtiqueta(claro, cap || ""), transparent: true, alphaTest: 0.5, roughness: 0.72, envMapIntensity: 0.7 });
    // cápsula: aluminio con rosca (TR) o estaño liso hasta más abajo (BT)
    const yc = rosca ? H * 0.845 : tipo === "espumante" ? H * 0.72 : H * 0.8, r1 = q.c + 0.9, K = [[r1, yc], [r1, H * 0.928], [q.c * 1.2, H * 0.936], [q.c * 1.2, H * 0.985], [q.c * 1.12, H + 0.8], [0, H + 1]];
    if (tipo === "espumante") K[0][0] = q.c * 1.32;
    const mC = new THREE.MeshPhysicalMaterial({ color: claro ? "#c9a24a" : "#6a1230", metalness: 0.75, roughness: rosca ? 0.34 : 0.26, clearcoat: 0.4, envMapIntensity: 1.15 });
    if (rosca) { mC.bumpMap = unaVez("rosca", () => { const t = textura(lienzo(256, 64, (x, W, Hh) => { x.fillStyle = "#888"; x.fillRect(0, 0, W, Hh); for (let i = 0; i < W; i += 4) { x.fillStyle = "#fff"; x.fillRect(i, 0, 2, Hh * 0.55); } x.fillStyle = "#111"; x.fillRect(0, Hh * 0.8, W, 3); }), true, true); return t; }); mC.bumpScale = 0.004; }
    return [[torno(liq, 36), mL, true], [et, mE, false], [torno(K, 36), mC, true], [torno(q.p, 48), mV, false]];
  }
  const lum = (c) => { const m = /^#(..)(..)(..)/.exec(c || "#000000"); return (parseInt(m[1], 16) * 0.3 + parseInt(m[2], 16) * 0.59 + parseInt(m[3], 16) * 0.11) / 255; };

  /* ============================================================
     MOTOR SIMPLE — canvas 2D, sin WebGL
     Pinta de atrás hacia adelante. Como las cajas no se superponen, el orden es exacto
     (no hace falta placa de video). Misma interfaz que stage + viz del motor WebGL.
     ============================================================ */
  function crearSimple(canvas, tipo) {
    const x = canvas.getContext("2d");
    let giro = 0.7, alza = 0.42, dist = 5000, zoom = 1, ojo = [0, 0, 0], centro = [0, 0, 0], W = 1, H = 1, F = 1, raf = 0, activo = false, dato = null, entrada = 1, t0 = 0;
    let der, arr, ade;
    if (tipo === "box") { giro = 0.62; alza = 0.52; }

    /* cámara en mm */
    function camara() {
      const cp = Math.cos(alza), d = [Math.sin(giro) * cp, Math.sin(alza), Math.cos(giro) * cp], D = dist / zoom;
      ojo = centro.map((c, i) => c + d[i] * D); ade = d.map((v) => -v);
      der = [Math.cos(giro), 0, -Math.sin(giro)];
      arr = [-Math.sin(giro) * Math.sin(alza), cp, -Math.cos(giro) * Math.sin(alza)];
      F = H / 2 / Math.tan(15 * Math.PI / 180);
    }
    const punto = (a, b, c) => { const p = a - ojo[0], q = b - ojo[1], r = c - ojo[2], z = Math.max(1, p * ade[0] + q * ade[1] + r * ade[2]); return [W / 2 + (p * der[0] + r * der[2]) * F / z, H / 2 - (p * arr[0] + q * arr[1] + r * arr[2]) * F / z, z]; };
    function encuadrar(m) {   // m: [x0, x1, y0, y1, z0, z1]
      centro = [(m[0] + m[1]) / 2, (m[2] + m[3]) / 2, (m[4] + m[5]) / 2]; zoom = 1; dist = 1e5; camara();
      const tv = Math.tan(15 * Math.PI / 180), th = tv * W / H; let D = 0;
      for (let i = 0; i < 8; i++) {
        const v = [m[i & 1], m[2 + (i >> 1 & 1)], m[4 + (i >> 2 & 1)]].map((c, k) => c - centro[k]), dot = (e) => v[0] * e[0] + v[1] * e[1] + v[2] * e[2];
        D = Math.max(D, Math.abs(dot(arr)) / tv - dot(ade), Math.abs(dot(der)) / th - dot(ade));
      }
      dist = D * 1.12;
    }
    const poli = (ps) => { x.beginPath(); ps.forEach((p, i) => (i ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1]))); x.closePath(); };
    // Cara: 4 esquinas (arriba-izq, arriba-der, abajo-der, abajo-izq), color de base, imagen y sombra 0–1
    function plano(ps, color, img, sombra) {
      poli(ps); x.fillStyle = color; x.fill();
      if (img) {
        const [a, b, c, d] = ps; x.save(); x.clip();
        x.transform((b[0] - a[0] + c[0] - d[0]) / 2 / img.width, (b[1] - a[1] + c[1] - d[1]) / 2 / img.width, (d[0] - a[0] + c[0] - b[0]) / 2 / img.height, (d[1] - a[1] + c[1] - b[1]) / 2 / img.height, a[0], a[1]);
        x.drawImage(img, 0, 0); x.restore();
        poli(ps);
      }
      if (sombra) { x.fillStyle = `rgba(38,18,14,${sombra})`; x.fill(); }
      x.strokeStyle = "rgba(60,34,14,.45)"; x.lineWidth = 0.8; x.stroke();
    }
    const LUZ = { "+y": 0, "+z": 0.13, "+x": 0.27, "-x": 0.36, "-z": 0.42 };
    // Prisma recto; caras: { largo, corto, tapa } opcional; girada: el largo corre en z
    function prisma(p, color, caras, girada) {
      const { x0, x1, y0, y1, z0, z1 } = p, P = punto, fx = caras && (girada ? caras.largo : caras.corto), fz = caras && (girada ? caras.corto : caras.largo);
      if (ojo[0] > x1) plano([P(x1, y1, z1), P(x1, y1, z0), P(x1, y0, z0), P(x1, y0, z1)], color, fx, LUZ["+x"]);
      else if (ojo[0] < x0) plano([P(x0, y1, z0), P(x0, y1, z1), P(x0, y0, z1), P(x0, y0, z0)], color, fx, LUZ["-x"]);
      if (ojo[2] > z1) plano([P(x0, y1, z1), P(x1, y1, z1), P(x1, y0, z1), P(x0, y0, z1)], color, fz, LUZ["+z"]);
      else if (ojo[2] < z0) plano([P(x1, y1, z0), P(x0, y1, z0), P(x0, y0, z0), P(x1, y0, z0)], color, fz, LUZ["-z"]);
      if (ojo[1] > y1) plano(girada ? [P(x0, y1, z1), P(x0, y1, z0), P(x1, y1, z0), P(x1, y1, z1)] : [P(x0, y1, z0), P(x1, y1, z0), P(x1, y1, z1), P(x0, y1, z1)], color, caras && caras.tapa, 0);
    }
    // Orden de pintado dentro de una misma camada: b tapa a a si están separados por un plano con el ojo del lado de b.
    function ordenar(l) {
      const n = l.length, antes = l.map(() => 0), sig = l.map(() => []), e = 0.5;
      const tapa = (a, b) => {   // ¿a puede tapar a b?
        const [X, , Z] = ojo;
        if (a.x1 <= b.x0 + e && X >= b.x0) return false; if (a.x0 >= b.x1 - e && X <= b.x1) return false;
        if (a.z1 <= b.z0 + e && Z >= b.z0) return false; if (a.z0 >= b.z1 - e && Z <= b.z1) return false;
        return true;
      };
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (i !== j && tapa(l[j], l[i]) && !tapa(l[i], l[j])) { sig[i].push(j); antes[j]++; }
      const cola = [], out = [], listo = new Set(); for (let i = 0; i < n; i++) if (!antes[i]) cola.push(i);
      while (cola.length) { const i = cola.pop(); if (listo.has(i)) continue; listo.add(i); out.push(l[i]); sig[i].forEach((j) => { if (!--antes[j]) cola.push(j); }); }
      if (out.length < n) l.forEach((p, i) => { if (!listo.has(i)) out.push(p); });
      return out;
    }
    // Camadas: primero las que están por encima del ojo (de arriba abajo), después las de abajo hacia arriba
    function pintar(lista) {
      const cam = new Map(); lista.forEach((p) => { const k = Math.round(p.y0); if (!cam.has(k)) cam.set(k, []); cam.get(k).push(p); });
      const ks = [...cam.keys()].sort((a, b) => a - b), alto = ks.filter((k) => k > ojo[1]).reverse();
      alto.concat(ks.filter((k) => k <= ojo[1])).forEach((k) => ordenar(cam.get(k)).forEach((p) => prisma(p, p.color, p.caras, p.girada)));
    }
    function sombraPiso(m, y) {
      const lado = Math.min(m[1] - m[0], m[5] - m[4]) * 0.2;   // polígonos cada vez más chicos: borde difuso
      for (let i = 24; i > 0; i--) { const e = Math.pow(i / 24, 1.6) * lado, p = [[m[0] - e, m[4] - e], [m[1] + e, m[4] - e], [m[1] + e, m[5] + e], [m[0] - e, m[5] + e]].map(([a, b]) => punto(a, y || 0, b)); poli(p); x.fillStyle = "rgba(52,28,30,.02)"; x.fill(); }
    }
    const caja = (cx, y0, cz, w, h, d, color, o) => Object.assign({ x0: cx - w / 2, x1: cx + w / 2, y0, y1: y0 + h, z0: cz - d / 2, z1: cz + d / 2, color }, o);
    function maderas(PL, PA, hP, ox, oy, oz) {
      const e = Math.min(22, hP / 5), t = Math.min(145, PL * 0.12, PA * 0.145), l = [], n = 7, a = PL / (n + (n - 1) * 0.26);
      [-1, 0, 1].forEach((i) => {
        l.push(caja(ox + i * (PL - t) / 2, oy, oz, t, e, PA, "#c39a62"));
        [-1, 0, 1].forEach((j) => l.push(caja(ox + i * (PL - t) / 2, oy + e, oz + j * (PA - t) / 2, t, hP - 3 * e, t, "#b58a52")));
        l.push(caja(ox, oy + hP - 2 * e, oz + i * (PA - t) / 2, PL, e, t, "#c49b63"));
      });
      for (let i = 0; i < n; i++) l.push(caja(ox - PL / 2 + a / 2 + i * a * 1.26, oy + hP - e, oz, a, e, PA, i % 2 ? "#cfa66c" : "#d8b07a"));
      return l;
    }
    const achicar = (c, w) => { while (c.width > w * 2) { const o = c; c = lienzo(o.width / 2, o.height / 2, (y, a, b) => y.drawImage(o, 0, 0, a, b)); } return c; };
    let claveCaras = "", caras = null;
    function carasDe(L, A, Hc, info, w) {
      const k = [L, A, Hc].map(Math.round).join("|") + (info.texto || "") + (info.peso || 0).toFixed(1) + w;
      if (k !== claveCaras) { claveCaras = k; const c = carasCaja(L, A, Hc, info); caras = { largo: achicar(c.frente, w), corto: achicar(c.cabezal, w), tapa: achicar(c.tapa, w) }; }
      return caras;
    }

    /* ---- pallet y contenedor ---- */
    function dibPallet() {
      const { res, o } = dato;
      if (o.viewMode === "contenedor" && o.container) return dibContenedor();
      const cs = carasDe(o.Lext, o.Aext, o.Hext, o.info || {}, 190), todas = window.PalletViz.cajasDe(res, o);
      sombraPiso([-res.PL / 2, res.PL / 2, 0, 0, -res.PA / 2, res.PA / 2]);
      pintar(maderas(res.PL, res.PA, res.hPallet, 0, 0, 0));
      pintar(todas.slice(0, Math.ceil(todas.length * entrada)).map((c) => caja(c.x, c.y, c.z, c.w - 1.5, c.h - 1, c.d - 1.5, "#b88f5f", { caras: cs, girada: c.girada })));
    }
    function dibContenedor() {
      const { res, o } = dato, c = o.container, P = window.PalletViz.palletsDe(c, res), l = c.L / 2, a = c.A / 2 + 20, h = c.H, q = punto;
      sombraPiso([-l, l, 0, 0, -a, a], -20);
      plano([q(-l, 0, -a), q(l, 0, -a), q(l, 0, a), q(-l, 0, a)], "#a5764a");
      const pared = (p, s) => plano(p, "#d3d2ca", null, s);
      if (ojo[2] > -a) pared([q(-l, h, -a), q(l, h, -a), q(l, 0, -a), q(-l, 0, -a)], 0.08); if (ojo[2] < a) pared([q(l, h, a), q(-l, h, a), q(-l, 0, a), q(l, 0, a)], 0.16);
      if (ojo[0] > -l) pared([q(-l, h, a), q(-l, h, -a), q(-l, 0, -a), q(-l, 0, a)], 0.2);
      const n = Math.ceil(P.lista.length * entrada), l2 = [];
      P.lista.slice(0, n).forEach((p) => {
        l2.push(caja(p.x, p.y, p.z, P.bx * 0.985, res.hPallet, P.bz * 0.985, "#c39a62"));
        for (let k = 0; k < res.Nalto; k++) l2.push(caja(p.x, p.y + res.hPallet + k * o.Hext, p.z, P.bx * 0.97, o.Hext - 1, P.bz * 0.97, k % 2 ? "#bd9464" : "#c59d6c"));
      });
      pintar(l2);
      x.strokeStyle = "#6a1a30"; x.lineWidth = 3;
      const A = [[-l, -a], [l, -a], [l, a], [-l, a]];
      A.forEach(([u, v], i) => { const [u2, v2] = A[(i + 1) % 4]; [[q(u, 0, v), q(u, h, v)], [q(u, h, v), q(u2, h, v2)], [q(u, 0, v), q(u2, 0, v2)]].forEach(([s, t]) => { x.beginPath(); x.moveTo(s[0], s[1]); x.lineTo(t[0], t[1]); x.stroke(); }); });
    }

    /* ---- caja abierta con botellas ---- */
    function botella(cx, y0, cz, q, b) {
      const base = punto(cx, y0, cz), aplaste = Math.sin(alza), pt = (r, y) => { const c = punto(cx, y0 + y, cz); return [c[0], c[1], r * F / c[2]]; };
      const claro = lum(b.glass) > 0.35, w = q.R * F / base[2], gr = x.createLinearGradient(base[0] - w, 0, base[0] + w, 0);
      (claro ? [[0, "#8f9a72"], [0.16, "#e6dca4"], [0.3, "#fbf5d6"], [0.5, "#d9bf6a"], [0.85, "#c4a754"], [1, "#7f8a5e"]] : [[0, "#0d1108"], [0.14, "#39451f"], [0.24, "#8d9a70"], [0.34, "#23290f"], [0.7, "#12100a"], [0.92, "#3c4722"], [1, "#0d1108"]]).forEach(([k, c]) => gr.addColorStop(k, c));
      const banda = (pts, fill) => {   // sólido de revolución: silueta + tapa elíptica de arriba
        const s = pts.map(([r, y]) => pt(r, y)); x.beginPath(); s.forEach(([a, c, r], i) => (i ? x.lineTo(a - r, c) : x.moveTo(a - r, c)));
        const u = s[s.length - 1]; x.ellipse(u[0], u[1], u[2], u[2] * aplaste, 0, Math.PI, 0);
        for (let i = s.length - 1; i >= 0; i--) x.lineTo(s[i][0] + s[i][2], s[i][1]);
        x.ellipse(s[0][0], s[0][1], s[0][2], s[0][2] * aplaste, 0, 0, Math.PI); x.fillStyle = fill; x.fill();
      };
      banda([[q.R * 0.97, 0]].concat(q.p.slice(12), [[q.c, b.H]]), gr);
      const papel = x.createLinearGradient(base[0] - w, 0, base[0] + w, 0); [[0, "#a99f8c"], [0.3, "#f8f2e4"], [0.65, "#ece3d0"], [1, "#9d927e"]].forEach(([k, c]) => papel.addColorStop(k, c));
      const e0 = pt(q.R, b.H * 0.13), e1 = pt(q.R, q.hombro - b.H * 0.05), ap = (e) => e[2] * aplaste;
      x.beginPath(); x.ellipse(e1[0], e1[1], e1[2], ap(e1), 0, Math.PI, 0, true); x.ellipse(e0[0], e0[1], e0[2], ap(e0), 0, 0, Math.PI); x.closePath(); x.fillStyle = papel; x.fill();
      const f0 = pt(q.R, b.H * 0.2), f1 = pt(q.R, b.H * 0.25);
      x.beginPath(); x.ellipse(f1[0], f1[1], f1[2], ap(f1), 0, Math.PI, 0, true); x.ellipse(f0[0], f0[1], f0[2], ap(f0), 0, 0, Math.PI); x.closePath(); x.fillStyle = claro ? "rgba(140,106,40,.75)" : "rgba(78,23,66,.78)"; x.fill();
      x.fillStyle = claro ? "#8a6a2c" : "#4E1742"; letra(x, "VSPT", e1[0], e1[1] + (e0[1] - e1[1]) * 0.42 + ap(e1), w * 0.42, 800, 0.1);
      const cw = q.c * 1.2 * F / base[2], cg = x.createLinearGradient(base[0] - cw, 0, base[0] + cw, 0); (claro ? ["#6e5216", "#f2d78c", "#a47f2c"] : ["#33060f", "#c2496a", "#4c0d20"]).forEach((c, i) => cg.addColorStop([0, 0.32, 1][i], c));
      banda([[q.c + 1, b.H * 0.82], [q.c + 1, b.H * 0.93], [q.c * 1.2, b.H * 0.94], [q.c * 1.2, b.H]], cg);
      const tp = pt(q.c * 1.2, b.H); x.beginPath(); x.ellipse(tp[0], tp[1], tp[2], tp[2] * aplaste, 0, 0, 7); x.fillStyle = claro ? "#e3c579" : "#8a2342"; x.fill();
    }
    function dibCaja() {
      const { b, e } = dato, L = b.Lext / 2, A = b.Aext / 2, h = b.Hext, q = punto, g = Math.max(2, (b.Lext - b.Lint) / 2), cs = carasDe(b.Lext, b.Aext, h, { texto: b.texto, peso: b.weight }, 700), al = Math.min(b.Aext / 2, 110), ax = al * 0.91, ay = al * 0.41, C = "#c39b68";
      sombraPiso([-L, L, 0, 0, -A, A]);
      plano([q(-L, g, -A), q(L, g, -A), q(L, g, A), q(-L, g, A)], C, null, 0.3);
      const lado = [   // [visible de frente, pared, aleta, imagen, sombra]
        [ojo[2] > A, [q(-L, h, A), q(L, h, A), q(L, 0, A), q(-L, 0, A)], [q(-L, h, A), q(L, h, A), q(L, h - ay, A + ax), q(-L, h - ay, A + ax)], cs.largo, 0.13],
        [ojo[2] < -A, [q(L, h, -A), q(-L, h, -A), q(-L, 0, -A), q(L, 0, -A)], [q(-L, h, -A), q(L, h, -A), q(L, h - ay, -A - ax), q(-L, h - ay, -A - ax)], cs.largo, 0.42],
        [ojo[0] > L, [q(L, h, A), q(L, h, -A), q(L, 0, -A), q(L, 0, A)], [q(L, h, A), q(L, h, -A), q(L + ax, h - ay, -A), q(L + ax, h - ay, A)], cs.corto, 0.27],
        [ojo[0] < -L, [q(-L, h, -A), q(-L, h, A), q(-L, 0, A), q(-L, 0, -A)], [q(-L, h, A), q(-L, h, -A), q(-L - ax, h - ay, -A), q(-L - ax, h - ay, A)], cs.corto, 0.36]];
      lado.filter((l) => !l[0]).forEach((l) => { plano(l[2], C, null, 0.05); plano(l[1], C, null, 0.2); });
      const cx = b.Lint / b.nl, cz = b.Aint / b.na, x0 = -b.Lint / 2, z0 = -b.Aint / 2, hT = g + b.Hint * 0.72, it = [], p = perfil(tipoBotella(b.label), b.D, b.H), d2 = (u, v) => (u - ojo[0]) * ade[0] + (v - ojo[2]) * ade[2];
      for (let i = 0; i < b.nl; i++) for (let j = 0; j < b.na; j++) {
        const u = x0 + cx * (i + 0.5), v = z0 + cz * (j + 0.5); it.push([d2(u, v), () => botella(u, g, v, p, b)]);
        if (e > 0 && i) it.push([d2(u - cx / 2, v), () => plano([q(u - cx / 2, hT, v - cz / 2), q(u - cx / 2, hT, v + cz / 2), q(u - cx / 2, g, v + cz / 2), q(u - cx / 2, g, v - cz / 2)], "#c8a271", null, 0.14)]);
        if (e > 0 && j) it.push([d2(u, v - cz / 2), () => plano([q(u - cx / 2, hT, v - cz / 2), q(u + cx / 2, hT, v - cz / 2), q(u + cx / 2, g, v - cz / 2), q(u - cx / 2, g, v - cz / 2)], "#d0ab7a", null, 0.06)]);
      }
      it.sort((m, n) => n[0] - m[0]).slice(0, Math.ceil(it.length * entrada)).forEach((f) => f[1]());
      lado.filter((l) => l[0]).forEach((l) => { x.save(); x.globalAlpha = 0.1; plano(l[1], C, null, 0); x.globalAlpha = 0.28; plano(l[2], C, null, 0); x.restore(); poli(l[1]); x.strokeStyle = "rgba(90,58,28,.75)"; x.lineWidth = 1.3; x.stroke(); });
    }

    /* ---- bucle a demanda ---- */
    function pedir() { if (activo && !raf) raf = requestAnimationFrame(cuadro); }
    function cuadro(t) {
      raf = 0; if (!activo || !dato) return;
      if (entrada < 1) { if (!t0) t0 = t; entrada = Math.min(1, (t - t0) / 550); }
      const pr = canvas.width / W; x.setTransform(pr, 0, 0, pr, 0, 0); x.clearRect(0, 0, W, H); x.lineJoin = "round";
      camara(); (tipo === "box" ? dibCaja : dibPallet)();
      if (entrada < 1) pedir();
    }
    function resize() {
      const r = canvas.getBoundingClientRect(); if (r.width < 2) return;
      const pr = Math.min(window.devicePixelRatio || 1, 2), w = Math.round(r.width * pr), h = Math.round(r.height * pr);
      const nuevo = W === 1; W = r.width; H = r.height;
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      if (dato && nuevo) encuadrar(limites()); pedir();
    }
    const dedos = new Map(); let pinza = 0;
    canvas.addEventListener("pointerdown", (e) => { dedos.set(e.pointerId, [e.clientX, e.clientY]); try { canvas.setPointerCapture(e.pointerId); } catch (_) {} pinza = 0; });
    canvas.addEventListener("pointermove", (e) => {
      const d = dedos.get(e.pointerId); if (!d) return;
      const mx = e.clientX - d[0], my = e.clientY - d[1]; d[0] = e.clientX; d[1] = e.clientY;
      if (dedos.size > 1) { const [a, b] = [...dedos.values()], l = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinza) zoom = Math.max(0.4, Math.min(5, zoom * l / pinza)); pinza = l; }
      else { giro -= mx * 0.0085; alza = Math.max(0.06, Math.min(1.5, alza + my * 0.0085)); }
      pedir();
    });
    ["pointerup", "pointercancel"].forEach((n) => canvas.addEventListener(n, (e) => { dedos.delete(e.pointerId); pinza = 0; }));
    canvas.addEventListener("wheel", (e) => { e.preventDefault(); zoom = Math.max(0.4, Math.min(5, zoom * Math.exp(-e.deltaY * 0.0012))); pedir(); }, { passive: false });
    const ro = new ResizeObserver(resize); ro.observe(canvas);

    let tam = "", primera = true;
    function limites() {
      if (tipo === "box") { const b = dato.b, a = 60; return [-b.Lext / 2 - a, b.Lext / 2 + a, 0, b.Hext + 14, -b.Aext / 2 - a, b.Aext / 2 + a]; }
      const { res, o } = dato, c = o.viewMode === "contenedor" && o.container;
      return c ? [-c.L / 2, c.L / 2, 0, c.H, -c.A / 2, c.A / 2] : [-res.PL / 2, res.PL / 2, 0, Math.max(400, res.hPallet + res.Nalto * o.Hext), -res.PA / 2, res.PA / 2];
    }
    function poner(d, animar) {
      dato = d; const k = limites().map(Math.round).join("|");
      if (k !== tam || primera) { tam = k; encuadrar(limites()); }
      if ((primera || animar) && !REDUCIDO) { entrada = 0; t0 = 0; }
      primera = false; pedir();
    }
    return {
      stage: {
        start() { activo = true; canvas.style.display = ""; resize(); pedir(); },
        stop() { activo = false; if (raf) cancelAnimationFrame(raf); raf = 0; }, resize, pedir,
      },
      viz: {
        update(a, o) { if (!a) return; if (tipo === "box") poner({ b: a, e: o && o.e != null ? o.e : 3 }, false); else poner({ res: a, o }, false); },
        reframe() { primera = true; },
      },
    };
  }

  window.SceneKit = {
    createStage, crearSimple, probarWebGL, soltarMotor, makeSpring, disposeDeep, azar,
    matsCaja, cara, cinta, kraft, cajaRedonda, unir, tabla, pallet, matMadera, texSello, textura, lienzo,
    partesBotella, perfil, tipoBotella, lum, REDUCIDO, SCALE, mm,
  };
})();
