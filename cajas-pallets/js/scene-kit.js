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
  // Silueta de la botella burdeos de Colón Selecto, medida sobre la foto del producto: [altura/H, 0 = cuello · 1 = cuerpo]
  const HOMBRO = [[0.617, 1], [0.633, 0.985], [0.65, 0.947], [0.666, 0.889], [0.682, 0.801], [0.699, 0.669], [0.715, 0.46], [0.727, 0.265], [0.738, 0.127], [0.75, 0.05], [0.765, 0.013], [0.785, 0]];
  // Curvas del perfil [radio relativo al cuerpo, altura relativa]. BU: burdeos · BO: borgoña · SPARK: espumante.
  function perfil(tipo, D, H) {
    const R = D / 2, c = Math.min(14.6, R * 0.42), p = [], cu = (x0, y0, x1, y1, x2, y2, x3, y3, n) => {
      for (let i = 1; i <= n; i++) { const t = i / n, u = 1 - t; p.push([u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3, u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3]); }
    };
    p.push([0.01, H * 0.05]); cu(0.01, H * 0.05, R * 0.4, H * 0.045, R * 0.62, H * 0.004, R * 0.8, 0, 6);   // fondo hundido
    cu(R * 0.8, 0, R * 0.95, 0, R, R * 0.06, R, R * 0.24, 5);
    if (tipo === "borgona") { p.push([R, H * 0.44]); cu(R, H * 0.44, R * 0.99, H * 0.6, c * 1.35, H * 0.66, c, H * 0.8, 16); }
    else if (tipo === "espumante") { p.push([R, H * 0.42]); cu(R, H * 0.42, R * 0.98, H * 0.62, c * 1.5, H * 0.66, c * 1.08, H * 0.84, 16); }
    else HOMBRO.forEach(([y, k]) => p.push([c + (R - c) * k, H * y]));
    p.push([c * 0.96, H * 0.935]); cu(c * 0.96, H * 0.935, c * 1.18, H * 0.94, c * 1.18, H * 0.975, c * 1.02, H * 0.98, 4);
    p.push([c * 0.98, H]); p.push([c * 0.7, H]);
    return { p, R, c, hombro: tipo === "borgona" || tipo === "espumante" ? H * 0.44 : H * 0.617 };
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
  /* Etiqueta Colón Selecto, redibujada en trazos a partir de la foto del producto. 570 unidades = 1 radio de la botella;
     x = 0 es el frente, y va de 0 (arriba) a 2500. */
  const CS = {
    oro: "M-336 2344q-5 3-4 6q0 4 4 8q4 3 17 8q13 6 127 22q113 17 136 27q23 10 112 55q89 44 100 46q10 3 28 3q19 0-19-15q-38-15-127-60q-88-44-120-55q-33-11-76-21q-42-9-87-13q-45-4-65-9q-21-4-26-2zM-812 2148q-3 1-4 86q0 85 2 90q3 4 100 8q98 3 284-4q186-8 222-6q35 1 121 30q86 30 134 39q48 9 82 19q34 10 57 22q23 12 57 35q34 23 55 35q22 13 30 14q8 2 25 0q17-1-83-56q-99-55-138-68q-39-12-84-32q-46-20-70-34q-23-14-62-45q-40-31-62-41q-22-11-58-18q-35-6-148-6q-112-1-178-7q-66-6-107-13q-41-8-106-28q-65-21-69-20zM814 2196q0-130-6-130q-6-1-42 11q-37 12-68 29q-30 18-67 45q-37 27-61 37q-23 11-60 20q-38 9-122 18q-84 9-93 15q-9 6-11 11q-2 4-2 8q1 5 7 11q6 6 21 9q14 4 111 6q97 1 133 4q36 3 90 12q54 8 111 21q57 13 59 9q1-5 0-136zM814 2045q0-5-4-7q-4-2-41 0q-37 2-73 8q-36 5-54 17q-18 12-34 30q-16 18-29 29q-13 11-43 26q-31 14-78 24q-48 11-185 24q-137 13-149 18q-11 6-14 10q-3 5-3 10q0 4 9 15q8 11 20 19q13 7 36 14q24 7 80 20q55 14 109 19q54 5 109 1q54-3 72-2q18 1 91 9q73 8 126 17q53 9 54 6q1-3-1-5q-3-2-104-21q-100-18-180-15q-81 3-112 1q-32-3-74-8q-42-6-65-12q-23-7-62-22q-39-14-49-19q-9-5-13-11q-4-7-1-11q2-4 12-7q10-2 32-5q21-3 95-9q74-6 109-11q35-5 68-12q32-7 56-16q23-9 44-19q20-10 44-28q24-19 50-33q27-14 52-21q24-7 60-10q37-4 38-6q2-2 2-7zM14 1640q3-3-30 2q-34 6-54 6q-20 1-46-4q-25-4-54-12q-30-9-53-12q-23-2-51 2q-29 3-56 11q-28 8-51 11q-23 4-39 3q-16-1-46-9q-30-7-63-8q-33-2-118 6q-85 9-124 16q-39 8-41 10q-3 2-4 36q0 33 2 36q3 2 44-10q42-12 92-22q50-10 94-13q44-3 104-1q61 1 78 0q17-2 42-10q24-7 44-20q21-12 36-16q15-5 34-6q18 0 30 2q13 1 16 3q3 2-16 6q-20 4-80 27q-60 22-142 32q-83 10-180 31q-98 21-144 35q-47 14-50 18q-4 4-4 52q1 48 2 49q2 1 45-29q43-29 81-51q37-22 86-41q48-20 76-26q28-5 72-6q44-2 62-4q18-3 88-30q71-26 94-30q23-4 51-2q28 1 59-2q32-3 72-16q40-12 42-14zM815 1722q0-130-5-132q-4-3-44-5q-40-2-63-1q-23 1-46 4q-23 4-58 14q-35 11-99 36q-64 24-118 35q-54 11-130 39q-76 28-94 29q-18 1-46-1q-28-2-54 0q-26 2-54 9q-29 7-70 23q-40 17-90 20q-50 2-65 8q-15 7-25 16q-11 9-16 18q-6 9-7 20q-1 10 1 16q3 5 8 10q6 4 29 16q23 13 125 42q102 30 154 54q52 23 84 28q32 5 51 4q19-1 37-4q17-4 32-9q14-5 56-26q42-21 54-25q13-3 42-4q28 0 76 4q49 4 83 4q34 1 115-5q80-6 106-6q27 0 29-3q2-3 2-20q0-16-2-18q-2-1-121 10q-118 12-202 11q-84-1-132 3q-49 4-78 10q-29 6-74 20q-46 15-62 17q-15 2-42-5q-26-8-48-18q-22-10-34-24q-13-13-16-20q-4-8-6-16q-1-9 2-20q3-11 10-20q7-10 14-16q7-6 25-15q18-9 107-35q88-27 130-48q42-22 63-30q21-8 60-16q39-8 69-10q29-3 48-2q20 1 34 5q14 4 27 11q13 6 21 14q8 9 10 18q1 9-6 23q-6 14-14 43q-9 30-8 40q2 9 10 18q9 8 21 12q12 4 35 6q24 1 90-7q65-8 67-13q2-5 2-136z",
    rojo: "M-370 2458q-6 6-6 11q0 5 4 15q3 9 8 18q6 9 10 12q4 3 82 4q77 1 56-2q-21-4-33-8q-12-4-55-30q-43-25-52-26q-9 0-14 6zM-496 2392q-6 12-6 22q0 10 17 51q17 41 21 44q4 3 26 4q22 1 25-1q3-1-3-14q-5-13-18-34q-13-22-16-36q-3-13-2-18q2-4 6-6q4-3 11-4q7 0 23 2q16 2 44 14q28 11 92 42q65 32 120 46q54 14 136 14q83 1 4-36q-79-37-186-61q-106-24-160-47q-54-22-68-23q-13-1-28 3q-14 5-24 15q-9 10-14 23zM812 2438q3-2 2-34q-1-33-32-40q-30-8-60-14q-29-5-76-8q-48-4-156-4q-109 1-127 0q-18-1-69-8q-51-7-98-20q-46-13-61-20q-15-6-34-18q-19-11-29-21q-11-10-25-27q-14-18-33-31q-18-13-41-23q-23-11-64-23q-41-12-47-15q-7-3 12-1q19 2 92 19q74 18 105 20q31 1 59 0q27-1 113-14q86-12 135-13q48-1 70-3q22-3 40-9q19-6 36-16q17-10 19-15q2-5-3-16q-4-11-4-18q1-7 6-14q5-8 14-14q10-7 24-12q15-5 41-8q26-2 108 0q82 3 84 0q2-3 1-24q0-20-2-22q-2-1-38-2q-36 0-87 4q-51 3-124 14q-73 12-108 22q-35 10-115 48q-80 39-95 44q-15 5-49 10q-34 5-63 4q-29-1-67-7q-39-6-85-19q-46-14-138-46q-92-32-137-43q-44-11-82-15q-38-4-86-2q-48 3-96 12q-47 8-70 17q-23 9-34 15q-10 7-22 17q-11 10-16 19q-4 9-4 16q1 8 6 14q5 7 34 16q28 9 90 18q61 9 176 20q116 10 164 12q49 3 90 11q40 8 73 24q33 16 49 27q15 10 46 36q32 27 52 38q20 10 38 16q17 7 72 22q56 15 136 47q79 32 118 43q38 12 88 20q50 8 102 10q53 3 98-2q44-5 62-8q19-4 22-6zM808 1894q6-3 5-5q-1-2-87 3q-86 6-126 4q-39-1-62-6q-24-5-40-12q-16-6-38-18q-22-13-44-18q-21-4-44 0q-22 3-71 22q-49 20-58 21q-9 1-13-2q-5-3-4-10q2-7 12-15q10-9 41-20q31-11 56-28q25-18 38-25q13-7 23-10q11-3 54-7q42-4 76-10q34-6 54-15q19-9 20-13q2-4-2-6q-3-3-16 2q-12 5-42 11q-29 6-64 5q-36-2-44-1q-8 1-21 6q-13 5-42 20q-29 15-55 33q-25 18-55 34q-30 15-37 22q-8 7-11 14q-3 8-2 12q1 3 5 6q3 3 14 4q11 1 24-2q12-2 57-17q45-15 63-18q18-3 29-1q11 1 25 6q15 4 50 22q35 19 50 24q14 4 42 4q28 0 132-7q103-7 108-9zM812 1552q2-2-8-5q-10-3-48-5q-37-3-76 0q-40 4-80 13q-40 9-98 29q-59 19-106 29q-48 10-71 9q-23 0-75-10q-52-9-66-8q-13 0-46 12q-33 12-89 39q-56 27-75 29q-19 2-72 4q-53 1-77 4q-24 4-45 10q-22 5-67 22q-45 16-95 29q-51 13-90 20q-39 7-72 21q-33 14-82 46q-50 33-80 50q-29 16-68 32q-39 17-40 21q-2 4-2 30q1 26 2 27q2 2 6 2q3-1 30-16q26-14 124-84q97-70 120-84q24-13 41-20q17-7 87-18q71-10 109-20q38-11 89-17q52-6 80-15q29-8 64-14q35-7 132-38q98-30 124-32q26-3 72 0q46 2 73-2q27-3 89-21q62-18 105-33q43-15 75-23q32-8 73-11q41-4 85-2q45 3 48 0z",
    colon: "M-52 250q-7 0-8 2q0 1 2 6q3 6 2 25q-1 19 0 69q0 51-2 62q-2 10 48 10q51 0 54-1q3-1 10-10q7-9 8-11q0-3-8 2q-8 5-16 6q-7 1-37 2q-30 0-33-2q-4-2-4-4q-1-3-1-72q0-68 3-76q3-7 2-8q-2-1-8-1q-6 0-12 1zM489 254q3-5-13-6q-15 0-16 1q-2 1 2 7q4 7 4 60q1 53 0 55q-2 2-5 1q-3-2-21-20q-18-18-58-60q-39-41-42-42q-2-1-18 0q-16 0-16 2q0 1 4 5q3 4 4 7q1 2 1 68q0 67 1 72q1 6-2 14q-3 7 10 7q14 0 16-1q1-1-3-6q-4-5-5-8q-1-3-2-67q-1-64 0-66q2-2 4-1q3 2 14 14q11 13 40 42q28 30 50 50q21 20 31 30q10 11 13 12q3 0 4-2q0-1-1-17q-1-16-1-77q1-62 2-65q0-3 3-9zM-331 258q-2-1-9-4q-6-2-16-4q-9-1-22-2q-12-1-20 0q-9 0-20 2q-11 3-20 6q-8 4-17 9q-9 5-16 10q-7 5-16 17q-9 11-12 18q-3 7-5 15q-1 8 0 17q1 8 2 15q2 7 10 20q8 13 16 20q7 7 16 13q9 5 18 9q8 4 16 6q9 2 18 3q10 0 26-2q16-1 28-4q12-3 20-6q7-4 9-8q2-4 3-10q1-6 0-8q-1-2-3-1q-2 1-11 9q-8 7-18 12q-10 4-25 5q-15 1-25 0q-9-1-20-5q-11-5-18-10q-8-5-16-14q-7-8-10-16q-4-8-6-20q-2-13 0-24q1-11 4-19q4-8 12-17q7-10 13-15q6-5 13-8q8-3 17-5q9-3 22-3q13 0 30 5q17 4 27 12q10 9 11 7q1-2-1-10q-1-8-2-11q-1-2-3-4zM176 246q-8-1-17 1q-9 2-16 5q-7 2-16 7q-9 5-15 11q-7 6-12 14q-6 7-9 15q-3 8-5 16q-2 8-3 17q-1 9 3 28q4 19 7 24q3 6 9 12q6 7 12 12q6 4 16 8q11 5 20 8q9 2 19 2q10 1 19-2q10-2 17-5q7-3 14-7q7-5 13-12q7-6 12-14q5-7 9-14q4-8 6-16q2-9 3-18q1-10 0-18q-2-9-4-16q-3-7-8-16q-6-10-10-14q-3-4-12-10q-8-6-16-10q-7-3-18-6q-10-2-18-2zM156 259q12-3 24-1q12 2 19 6q7 3 11 6q4 3 12 15q9 12 13 21q4 9 5 16q2 7 0 22q-2 14-5 22q-3 9-7 16q-5 7-10 13q-6 6-11 10q-5 4-13 7q-7 2-14 3q-8 1-16 0q-7-1-14-3q-6-2-11-6q-5-3-11-8q-5-5-9-10q-4-5-9-18q-5-12-6-22q-1-9-1-18q0-8 2-16q2-7 5-13q2-6 7-15q5-8 9-12q5-5 12-8q6-4 18-7zM-166 248q-16-3-34 2q-19 4-33 12q-14 9-22 18q-8 9-11 15q-4 6-6 14q-3 8-4 19q-2 11 0 27q2 16 7 24q5 8 20 21q15 13 23 18q9 4 17 6q8 2 19 2q10 1 19 0q9-2 15-4q6-3 16-9q9-6 14-10q4-4 11-14q7-10 11-19q4-9 6-16q1-7 2-21q0-14-2-21q-1-6-4-14q-3-7-10-17q-7-10-13-15q-6-5-15-10q-10-5-26-8zM-198 258q9-2 20 0q12 1 25 8q13 7 17 12q5 5 8 10q4 5 6 12q3 7 4 13q1 6 1 16q0 10-3 22q-2 12-6 23q-5 11-10 18q-6 7-12 12q-5 5-12 8q-7 2-14 3q-8 1-15 0q-7-1-15-3q-9-3-20-10q-10-7-16-15q-6-8-8-16q-3-8-5-17q-2-9-2-16q0-8 2-16q2-9 5-18q2-9 6-14q3-6 8-12q5-6 10-10q5-3 12-6q6-2 14-4z",
    selecto: "M218 743q-1 6 1 9q2 2 5 3q4 1 7 1q3 0 7-2q3-3 8-10q4-6 8-18q5-11 18-9q14 2 25 3q11 0 17-1q7-1 8-3q2-3 0-4q-2-1-8 0q-6 1-23 0q-17-1-23-2q-6-2-12-6q-6-5-8-6q-3 0-10 8q-7 8-11 14q-4 6-7 12q-2 5-2 11zM243 712q3-2 3 0q0 2-4 14q-3 12-6 16q-3 4-5 5q-2 1-3-1q-1-3 1-10q2-7 7-14q4-8 7-10zM-331 859q0 2 1 5q2 2 4 3q2 1 12 0q11-1 22-5q10-3 24-10q13-7 24-18q12-11 16-17q3-6 4-13q2-7 0-14q-3-7-3-9q0-2 19-14q19-12 42-23q22-11 28-4q6 8 13 10q7 2 17 0q9-3 26-12q18-9 20-9q1 0-4 22q-5 22-6 33q-1 11 1 17q2 6 5 9q2 2 5 3q3 1 9-1q5-2 14-9q10-7 22-20q12-13 24-29q12-15 19-10q7 6 15 6q9 1 17-2q8-3 23-10q15-8 16-7q1 1 2 5q1 5 4 8q2 3 5 5q3 2 7 3q5 1 15-1q10-2 29-13q19-10 20-8q0 1-8 27q-7 26-7 41q0 16 1 20q1 3 3 6q2 4 5 6q2 2 5 2q3 1 4-2q1-2-5-6q-5-4-6-10q-2-6 0-20q2-15 12-46q9-31 17-49q8-18 15-30q7-12 9-13q2-1 15-1q13 0 56-2q42-2 49 1q7 2 14-1q7-3 9-5q1-3-1-4q-2-1-65 2q-63 3-66 2q-3 0-3-2q0-2 15-22q14-19 18-26q3-6 4-14q2-7 1-10q-1-3-3-3q-3 0-8 4q-6 4-10 10q-5 6-18 27q-12 20-15 27q-3 7-5 9q-2 2-38 3q-35 1-47 1q-12 0-19-1q-8-1-10 0q-3 1-2 3q1 2 8 3q8 1 55 1q47 0 47 2q1 1-5 14q-6 13-10 24q-4 11-7 16q-4 4-25 16q-21 12-29 14q-7 1-12 0q-6 0-8-2q-2-3-2-7q0-4 6-15q7-10 13-14q6-5 7-4q0 1-2 4q-1 4 0 6q1 1 4 1q4 0 6-3q3-3 4-6q1-3 0-6q-1-3-3-5q-2-2-5-2q-3 0-10 3q-8 4-17 14q-9 10-19 16q-10 6-22 12q-12 6-18 8q-5 1-8 1q-4 0-8-3q-4-2-5-6q-1-5 8-12q9-7 11-10q3-3 4-6q1-3 0-4q0-2-2-4q-1-1-6 0q-5 0-10 4q-6 5-24 32q-19 26-30 40q-12 13-22 21q-9 8-13 9q-4 2-7 0q-4-3-4-8q-1-6 2-22q2-15 7-35q5-20 17-32q11-12 22-29q12-16 21-36q9-20 10-26q1-5-1-9q-1-4-4-5q-3-2-7 0q-4 2-15 16q-10 13-18 30q-9 16-17 39q-8 23-11 27q-4 3-24 14q-20 11-28 13q-7 2-10 1q-4 0-7-2q-3-3-4-8q-1-4 9-10q9-7 12-12q4-6 2-10q-1-3-6-3q-5 0-10 4q-6 4-12 13q-6 9-19 14q-13 6-33 16q-20 10-30 16q-10 7-13 8q-3 0-35-34q-32-33-42-46q-10-13-14-22q-3-10-3-16q0-5 2-12q2-6 7-12q5-6 12-12q8-7 22-14q14-7 26-12q12-4 36-10q24-5 33-6q9-1 19 1q9 2 13 6q4 4 4 13q0 9-3 20q-3 12-16 34q-13 23-12 26q0 2 3 4q3 1 7-2q4-3 12-19q9-16 12-24q3-8 5-20q2-12-1-22q-2-10-7-15q-5-4-9-6q-5-2-11-4q-6-1-17 0q-11 0-30 4q-18 5-32 10q-13 5-32 16q-20 10-30 18q-10 8-16 16q-5 9-6 20q-2 10 2 20q4 10 10 18q7 8 33 34q26 25 35 36q8 12 11 14q3 2-22 21q-25 19-37 29q-11 11-19 20q-8 9-9 12q-1 3-1 5zM-237 786q1 1 3 8q3 7 2 12q-2 6-4 10q-3 5-10 12q-6 8-14 14q-9 5-21 10q-12 5-21 6q-8 2-14 2q-6-1-6-2q-1-2 0-4q2-2 14-14q11-12 38-32q28-21 30-22q2 0 3 0zM4 614q3-2 4 0q0 1-8 18q-7 16-21 38q-14 22-17 24q-2 3-2 1q0-2 12-30q13-28 21-39q8-11 11-12zM258 588q4-3 0 6q-5 9-9 13q-4 4-3 2q0-2 4-10q5-8 8-11z",
    malbec: "M131 1244q-21 0-21 2q0 1 2 4q3 2 4 4q0 1 0 21q0 20 0 23q-1 2-4 4q-3 3-3 4q0 1 1 2q2 1 22 1q20 0 24-1q5-1 7-6q2-4 1-6q0-3-2-2q-1 0-6 4q-4 4-8 4q-5 1-9 0q-4-1-6-5q-2-4-2-9q0-5 1-7q2-2 6-3q4 0 8 3q4 3 6 1q1-1 1-7q0-6-1-7q-1-2-6 1q-5 3-8 3q-2 0-4-1q-2-1-2-3q-1-3 0-10q0-6 2-7q3-1 8-1q4 0 10 4q6 4 7 2q1-2 0-6q-1-4-4-6q-3-1-24 0zM74 1250q-3-3-6-4q-4-2-9-2q-5-1-17 0q-12 0-14 0q-2 1-2 2q0 2 3 4q3 3 3 25q0 22 0 23q-1 2-4 4q-2 3-2 4q0 2 17 2q17 0 23-2q6-1 10-4q3-2 4-6q2-3 2-6q0-4-2-6q-1-3-5-7q-4-4-1-9q3-4 4-7q0-3-1-5q-1-3-3-6zM48 1280q2-2 7-2q5 1 8 5q3 4 3 9q-1 4-4 8q-4 3-7 2q-3 0-5-2q-3-3-3-10q0-7 1-10zM48 1251q2-2 6-1q5 2 7 6q2 3 1 7q-1 4-4 6q-4 2-6 1q-3 0-4-2q-1-1-1-8q0-7 1-9zM-38 1244q-14 0-14 1q0 1 3 5q3 5 3 26q0 20 0 22q-1 2-4 5q-2 3-2 4q0 1 16 1q16 1 22 1q7 0 9-1q2-1 5-5q2-4 1-7q-1-3-2-2q-1 0-4 4q-3 3-5 4q-3 0-8 0q-6 1-9-2q-3-3-3-24q0-21 2-25q3-4 3-5q0-2-13-2zM-94 1270q-9-26-12-26q-2 1-5 4q-3 3-13 26q-9 23-13 28q-4 4-3 5q0 1 9 1q9 0 9-1q0-1-2-5q-1-3 0-6q1-4 3-6q2-2 5-2q2-1 6-1q4 0 6 1q2 2 4 6q1 5 0 8q-2 4-2 5q1 1 12 1q12 1 13 0q1-1-3-6q-4-6-14-32zM-114 1266q2-1 3 0q1 1 3 6q1 5 0 6q-1 1-4 2q-2 0-4 0q-1-1-2-2q0-2 2-6q1-5 2-6zM-240 1244q-9 0-10 2q0 1 3 4q3 2 3 4q1 3 0 22q-1 20-4 25q-3 5-2 7q0 1 8 1q8 0 10-1q2 0-1-6q-3-5-3-17q0-12 1-15q1-2 3 0q2 2 9 18q7 17 9 18q1 2 3 2q2 0 3-1q2-1 10-18q7-17 9-19q2-1 3 0q1 2 0 14q0 13-2 18q-3 6-2 6q2 1 14 0q11 0 8-6q-2-5-2-24q-1-19 0-22q0-3 3-6q3-4 3-5q-1-1-8-1q-8-1-10 0q-3 1-12 19q-8 18-10 19q-2 2-5-1q-3-3-11-19q-7-17-10-18q-2-1-10 0zM205 1250q-5 3-9 8q-4 5-5 10q-1 6-1 13q1 7 4 13q4 5 10 8q6 4 12 6q6 1 15 1q9 0 15-3q6-2 8-6q2-5 1-7q-1-2-9 5q-8 6-13 6q-5 0-9-1q-4-1-9-7q-5-5-7-12q-2-8 0-15q1-7 6-13q4-5 8-6q5-2 10-2q4 0 7 2q3 1 7 6q5 4 6 2q2-2 0-7q-1-5-7-7q-6-2-13-2q-7 0-14 2q-8 3-13 6z",
    linea: "M-515 1355l7 2l37 2l171 0l79-2l668 1l55-2l10-2l-16-2l-111-3l-701 0l-100 0l-71 2l-24 3z",
    arg: "M212 1416q-1 0-10 18q-8 18-6 19q1 1 2 0q2-1 4-5q1-3 4-6q2-2 2-6q0-3 2-5q1-2 3 0q2 2 1 5q-1 4 2 6q2 2 4 6q2 4 4 5q1 1 3 1q2 0 3-2q0-2-7-18q-7-15-8-16q-1-2-3-2zM172 1434q0-18-2-18q-1-1-2 0q-1 1 0 11q0 10-1 11q-1 2-3 1q-2-1-12-11q-11-10-13-10q-2-1-3 17q0 18 2 19q2 0 3-1q1-1 1-11q-1-9 0-10q1-1 3 0q2 0 11 10q10 10 12 10q3 0 4-18zM106 1416q-2-1-4 0q-1 0-2 1q0 1 0 17q0 17 0 18q1 2 2 2q2 0 4 0q2 0 2-1q1-1 1-18q0-17-1-18q-1-1-2-1zM22 1434q0-18-2-18q-2-1-2 0q-1 1 0 12q1 10 0 12q-2 1-14-10q-13-12-15-12q-2-1-3 18q0 18 2 18q2 0 3 0q1-1 0-11q-1-10 0-11q1-2 12 8q11 10 13 12q2 1 4 1q1 0 2-19zM-50 1415q-8 0-8 1q-1 1-1 19q0 18 1 19q2 1 10 1q8 0 9-2q1-2-4-3q-5 0-6-2q-1-1-1-4q-1-2 0-5q1-3 5-3q4 0 5-2q0-1-1-2q-1-1-5-1q-3 0-4-3q-1-3 0-6q1-3 6-2q4 0 4-2q1-1 0-2q-2-1-10-1zM-214 1416q-1 0-2 2q-2 1-9 18q-7 17-6 18q1 0 3 0q2 0 4-5q3-5 6-7q4-1 6 0q3 2 6 6q3 5 6 6q3 0 4-2q0-2-7-18q-7-16-9-17q-1-1-2-1zM-218 1432q2-2 4-2q1 1 2 2q0 1-1 4q-1 2-3 0q-3-2-2-4zM60 1415q-14 0-15 1q-1 1-1 2q1 2 5 2q4-1 5 0q2 1 2 16q1 16 2 17q1 1 4 1q2 0 3-1q1-1 1-17q0-15 2-16q1-2 5-1q4 1 5-1q0-1-2-2q-2-1-16-1zM-166 1415q-6 1-6 19q0 19 2 20q1 1 3 0q2-1 2-6q0-6 1-8q2-1 9 6q7 7 9 8q3 1 4 1q2 0 2-1q0-2-6-10q-6-7-4-12q3-5 2-9q-1-4-6-7q-5-2-12-1zM-163 1419q1-1 3 1q3 1 4 4q2 3 1 6q-1 2-3 4q-3 1-4 0q-2-1-2-6q-1-4 0-6q0-2 1-3zM-106 1414q-6 2-10 4q-4 3-6 7q-2 4-2 9q0 5 2 9q1 4 4 7q2 2 8 4q5 1 10 2q4 0 8-2q4-1 6-3q1-2 0-9q0-6-4-6q-3 0-4 6q0 7-1 8q-1 1-3 2q-2 0-6-1q-3-1-6-3q-3-3-4-6q-2-3-2-6q-1-4 0-8q2-3 5-6q3-3 8-4q5 0 11 2q5 3 6 2q1-1 0-2q0-2-2-4q-2-1-8-2q-5-1-10 0z",
    chard: "M105 1244q-7 0-7 2q-1 1 2 4q3 2 4 4q1 2 0 22q0 20-2 25q-3 5 4 5q8 1 10 0q1 0-2-6q-2-5-2-20q-1-15 0-16q1-2 19 19q18 21 19 23q2 1 4 0q2 0 3-2q1-3 1-26q0-23 2-28q3-5-6-6q-8 0-10 1q-1 1 2 5q4 5 4 16q1 12 0 14q-1 1-3 0q-2-1-16-18q-14-16-17-17q-2-1-9-1zM-26 1262q-2-4-7-8q-5-4-12-6q-7-3-13-4q-6 0-18 0q-12 1-12 2q0 1 2 6q2 4 2 26q0 21-2 24q-3 4 16 4q18 1 23 0q5-2 9-4q4-3 8-8q4-4 6-10q1-6 0-12q0-6-2-10zM-66 1250q1-1 6 0q4 0 8 2q3 1 6 4q4 3 6 7q1 4 2 10q0 6-2 12q-2 6-5 9q-3 4-7 6q-4 2-8 2q-5-1-7-4q-2-3-3-23q0-20 1-22q1-2 3-3zM-158 1244q-14 1-14 2q0 1 2 6q2 5 2 24q1 18-2 24q-2 6 9 6q11 0 9-6q-2-6-2-11q1-5 2-7q2-1 4 1q3 2 7 8q4 6 7 9q2 3 6 4q4 2 8 2q5 0-3-14q-8-13-3-20q4-8 4-12q0-3-2-6q-2-2-6-4q-3-3-8-4q-6-2-20-2zM-151 1252q2-2 6 0q4 1 6 5q2 4 1 9q-1 4-4 6q-4 3-6 2q-3-1-4-3q-1-2-1-9q0-8 2-10zM-214 1270q-11-25-14-25q-2 0-4 3q-3 3-12 26q-10 22-14 26q-4 4-4 5q1 1 10 1q9 0 8-4q-2-4-2-6q1-3 2-6q2-3 4-4q3-1 8-1q5 0 7 1q2 2 3 6q2 5 1 8q-1 4-1 6q1 1 12 1q10 0 12-1q1-1-2-6q-4-5-14-30zM-234 1264q1-1 2 0q2 1 4 6q1 5 0 6q0 2-2 2q-2 1-4 0q-3 0-4-2q0-1 1-6q1-4 3-6zM330 1269q-11-25-14-25q-2 1-4 4q-3 3-13 25q-10 22-13 27q-4 4-4 5q1 1 10 1q8 0 6-4q-1-3 0-6q0-3 2-6q2-3 5-4q3-1 8 0q5 0 7 1q2 1 4 5q1 4 0 8q-2 4-2 4q1 1 12 2q12 0 14 0q2-1 2-2q-1-2-5-6q-4-4-15-29zM310 1264q1-1 2 0q2 1 4 6q1 5 0 6q-2 2-5 2q-3 1-5 0q-1-1-1-2q0-2 1-6q2-5 4-6zM258 1245q0-1-9-1q-9-1-10 0q-1 0 2 5q3 5 3 17q1 11 0 12q-1 2-3 0q-2-1-17-17q-14-16-16-17q-3-1-10 0q-7 0-7 1q0 1 3 5q2 3 2 24q0 21-2 26q-3 4-3 5q0 1 9 1q8 1 10 0q1-1-2-6q-4-5-4-20q-1-15 0-16q1-2 4 0q2 1 19 20q17 20 19 21q1 1 2 1q2-1 3-4q1-2 1-25q0-23 3-27q3-4 3-5zM40 1242q-5 0-11 2q-6 2-12 6q-6 5-9 10q-3 5-4 12q-1 6 1 12q2 7 5 12q4 5 10 8q5 3 12 4q7 1 14-2q8-2 14-6q5-4 8-8q2-5 2-13q1-8 0-13q-2-6-6-10q-4-5-11-9q-7-4-13-5zM33 1250q4-2 7-1q4 1 7 4q3 3 5 7q2 3 3 8q1 5 1 12q-1 6-2 10q-2 5-5 8q-3 3-7 4q-3 2-7 1q-4-1-7-5q-3-3-5-7q-2-4-3-11q0-6 0-12q1-5 2-8q2-4 4-6q3-3 7-4zM386 1242q-14 1-14 2q-1 1 3 4q4 3 11 18q8 15 8 22q1 7-2 10q-4 4-4 5q0 1 16 1q16 0 16-1q0-1-4-5q-3-3-2-12q0-9 8-21q8-12 13-16q5-4 5-5q1-1-10-2q-10 0-10 4q1 5-4 13q-4 8-6 9q-1 1-3 0q-2-2-6-9q-4-7-3-12q1-5-12-5zM-348 1243q-13 0-13 1q0 1 3 4q2 3 2 24q0 22-2 26q-3 5-2 6q0 1 13 1q13 0 13-1q1-1-2-5q-3-4-3-12q0-8 3-9q2-2 10-2q9 0 12 0q3 1 4 3q2 2 2 9q-1 8-3 12q-2 5 9 6q11 0 12 0q2-1 0-5q-3-4-3-25q0-22 3-27q2-5-10-5q-13-1-14 0q0 1 3 5q3 4 3 11q-1 8-3 9q-2 1-11 1q-8 0-11 0q-3-1-5-3q-1-2-1-8q0-6 3-10q2-4 2-5q-1-1-14-1zM-456 1254q-6 6-8 12q-3 5-2 11q0 6 3 10q3 4 9 9q6 5 15 8q9 2 17 2q8 1 16-1q8-2 10-5q3-4 4-7q1-3 0-4q-2-1-11 5q-9 6-13 6q-4 1-9 0q-5-1-8-3q-3-2-7-5q-3-3-5-10q-2-7-2-11q0-4 2-9q2-4 5-8q4-3 8-5q4-2 8-3q4 0 8 0q5 1 8 2q2 2 6 6q3 4 6 4q2 0 2-3q1-3-2-7q-2-5-11-6q-9-2-19-1q-9 1-16 4q-8 3-14 9z"
  };
  const tz = (k) => lienzoUnico("tz" + k, () => new Path2D(CS[k]));
  const CS_TINTO = { papel: "#1a1819", marco: "#48484a", panel: ["#2a2b2c", "#3d3f40", "#2c2d2e"], ola1: "#a68c4d", ola2: "#7d1b2b", texto: "#9c2438", pais: "#8d8c8e", oro: ["#f6dc92", "#d39f39", "#f0cf7c", "#a8761f"], capsula: "#0e0e10" };
  const CS_BLANCO = { papel: "#ece6da", marco: "#cfc5b6", panel: ["#ddd4c7", "#d5cbbd", "#ddd4c7"], ola1: "#7f6d47", ola2: "#e3d897", texto: "#7a6841", pais: "#8d7c57", oro: ["#e0b95a", "#b3862a", "#d9b257", "#94691a"], capsula: "#b9ab84" };
  // Cilindro completo (el frente en el centro, vidrio transparente a los costados y contraetiqueta atrás). kv: vuelta / alto de la etiqueta.
  function lienzoEtiqueta(claro, kv, Hpx, variedad, foil) {
    const alto = kv > 2 ? 2180 : 2500, vuelta = alto * kv, sube = 2500 - alto, u = Hpx / alto, P = claro ? CS_BLANCO : CS_TINTO;
    return lienzo(vuelta * u, Hpx, (x, W, H) => {
      const r = azar(3), metal = (v) => `rgb(0,${Math.round(255 * (1 - v * 0.62))},${Math.round(255 * v)})`;   // G: aspereza · B: metal
      x.translate(W / 2, 0); x.scale(u, u);
      const papel = (x0, w) => {
        x.fillStyle = foil ? "rgb(0,190,0)" : P.papel; x.fillRect(x0, 0, w, alto);
        if (!foil) for (let i = 0; i < 900; i++) { x.fillStyle = r() > 0.5 ? "rgba(255,255,255,.025)" : "rgba(0,0,0,.045)"; x.fillRect(x0 + r() * w, r() * alto, 20 + r() * 90, 3); }
      };
      const L = Math.min(970, vuelta * 0.33);
      papel(-L, 2 * L);
      x.save(); x.beginPath(); x.rect(-L, 0, 2 * L, alto); x.clip();
      x.save(); x.translate(0, -sube);   // olas; más allá de lo que muestra la foto siguen espejadas
      const olas = () => { x.fillStyle = foil ? metal(0.55) : P.ola1; x.fill(tz("oro"), "evenodd"); x.fillStyle = foil ? metal(0) : P.ola2; x.fill(tz("rojo"), "evenodd"); };
      olas(); [-1624, 1624].forEach((e) => { x.save(); x.translate(e, 0); x.scale(-1, 1); olas(); x.restore(); });
      if (variedad) { x.fillStyle = foil ? metal(0) : P.texto; x.fill(tz(variedad), "evenodd"); x.fill(tz("linea"), "evenodd"); x.fillStyle = foil ? metal(0) : P.pais; x.fill(tz("arg"), "evenodd"); }
      x.restore();
      if (!foil) {   // marco del nombre
        x.strokeStyle = P.marco; x.lineWidth = 13; x.strokeRect(-660, 172, 1320, 323);
        const g = x.createLinearGradient(-605, 0, 605, 0); P.panel.forEach((c, i) => g.addColorStop(i / 2, c)); x.fillStyle = g; x.fillRect(-605, 207, 1210, 253);
      }
      [["colon", 245, 430], ["selecto", 560, 870]].forEach(([k, a, b]) => {   // oro estampado: sombra, cuerpo y filo de luz
        if (foil) { x.fillStyle = "rgb(0,105,150)"; x.fill(tz(k), "evenodd"); return; }
        x.save(); x.translate(3, 5); x.fillStyle = claro ? "rgba(70,48,14,.4)" : "rgba(0,0,0,.75)"; x.fill(tz(k), "evenodd"); x.restore();
        const g = x.createLinearGradient(-520, a, 520, b); [0, 0.2, 0.36, 0.5, 0.66, 0.82, 1].forEach((t, i) => g.addColorStop(t, P.oro[i % 4])); x.fillStyle = g; x.fill(tz(k), "evenodd");
      });
      x.restore();
      const a = Math.min(520, vuelta * 0.17);   // contraetiqueta, partida entre los dos extremos
      [-vuelta / 2, vuelta / 2].forEach((c) => {
        papel(c - a, 2 * a); if (foil) return;
        x.fillStyle = P.pais; x.globalAlpha = 0.75; for (let i = 0; i < 11; i++) x.fillRect(c - a * 0.76, 760 + i * 62, a * (1.52 - (i % 4) * 0.13), 15); x.globalAlpha = 1;
        x.save(); x.translate(c, 210); x.scale(0.62 * a / 520, 0.62 * a / 520); x.fillStyle = P.oro[1]; x.fill(tz("colon"), "evenodd"); x.fill(tz("selecto"), "evenodd"); x.restore();
        x.fillStyle = "#f4f1ea"; x.fillRect(c - a * 0.6, alto - 720, a * 1.2, 380); x.fillStyle = "#17120f"; for (let i = 0, q = 0; q < a * 1.04; i++) { const w = 5 + (i * 7 % 4) * 4; x.fillRect(c - a * 0.52 + q, alto - 690, w, 300); q += w + 7 + (i * 5 % 3) * 5; }
      });
    });
  }
  const variedadDe = (claro, tipo) => tipo === "espumante" ? "" : claro ? "chard" : "malbec";
  // Banda de la etiqueta sobre la botella: [abajo, arriba] en mm
  const bandaEtiqueta = (q, H) => [H * 0.112, q.hombro - H * 0.004];
  // Cápsula: contorno desde abajo. BT (corcho) lisa con anillo arriba; TR (rosca) con hilos y picado.
  function contornoCapsula(q, H, rosca, tipo) {
    const c = q.c, r = c + 0.55, yc = tipo === "espumante" ? H * 0.72 : H * 0.8, K = [[tipo === "espumante" ? c * 1.32 : r, yc], [r - 0.25, H * 0.88]];
    if (!rosca) return { yc, K: K.concat([[r - 0.4, H * 0.94], [r - 0.35, H * 0.9535], [c * 1.045 + 0.4, H * 0.957], [c * 1.045 + 0.5, H * 0.992], [c * 1.02, H * 0.999], [c * 0.93, H + 0.9], [0, H + 1]]) };
    K.push([r - 0.2, H * 0.925], [r + 0.5, H * 0.93], [r + 0.5, H * 0.945], [r - 0.1, H * 0.949]);
    for (let i = 0; i < 3; i++) { const y = 0.954 + i * 0.0125; K.push([r + 0.55, H * (y + 0.003)], [r + 0.6, H * (y + 0.0065)], [r, H * (y + 0.0112)]); }
    return { yc, K: K.concat([[r - 0.2, H * 0.995], [c * 0.93, H + 0.7], [0, H + 1]]) };
  }
  function lienzoCapsula(claro, foil) {
    const P = claro ? CS_BLANCO : CS_TINTO;
    return lienzo(1024, 512, (x, W, H) => {
      x.fillStyle = foil ? "rgb(0,120,150)" : P.capsula; x.fillRect(0, 0, W, H);
      for (let i = 0; i < 3; i++) { x.save(); x.translate(W * (i + 0.5) / 3, H * 0.82); x.scale(0.225, 0.175); x.fillStyle = foil ? "rgb(0,100,150)" : P.oro[1]; x.fill(tz("colon"), "evenodd"); x.restore(); }
    });
  }
  // Partes de la botella parada en y = 0: [geometría, material, ¿hace sombra?]
  function partesBotella(D, H, vidrio, label, cap) {
    const tipo = tipoBotella(label), q = perfil(tipo, D, H), rosca = /\bTR$/.test(label || ""), claro = lum(vidrio) > 0.35;
    const liq = q.p.filter(([, y]) => y <= H * 0.79).map(([r, y]) => [Math.max(0, r - 2.4), Math.max(3, y + 2)]); liq.push([0, liq[liq.length - 1][1]]);
    const mV = conBorde(new THREE.MeshPhysicalMaterial({ color: claro ? "#e4ead2" : "#10140a", roughness: 0.05, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.04, transparent: true, opacity: claro ? 0.16 : 0.62, envMapIntensity: claro ? 1.5 : 1.15 }), claro ? 0.6 : 0.95);
    const mL = new THREE.MeshPhysicalMaterial(claro
      ? { color: "#d2bd74", roughness: 0.12, clearcoat: 0.6, transparent: true, opacity: 0.74, envMapIntensity: 0.6 }
      : { color: "#0d0406", roughness: 0.2, clearcoat: 0.4, envMapIntensity: 0.45 });
    const [h0, h1] = bandaEtiqueta(q, H), kv = 2 * Math.PI * q.R / (h1 - h0), va = variedadDe(claro, tipo), kE = [claro, kv.toFixed(2), va].join();
    const et = new THREE.CylinderGeometry(mm(q.R + 0.35), mm(q.R + 0.35), mm(h1 - h0), 64, 1, true).rotateY(Math.PI).translate(0, mm((h0 + h1) / 2), 0);
    const px = Math.min(1100, 2048 / kv), foilE = unaVez("etF" + kE, () => textura(lienzoEtiqueta(claro, kv, px / 2, va, true), false, true));
    const mE = new THREE.MeshStandardMaterial({ map: unaVez("etC" + kE, () => textura(lienzoEtiqueta(claro, kv, px, va))), roughnessMap: foilE, metalnessMap: foilE, metalness: 1, roughness: 0.92, transparent: true, alphaTest: 0.5, envMapIntensity: claro ? 0.75 : 1 });
    const { yc, K } = contornoCapsula(q, H, rosca, tipo), foilC = unaVez("caF" + claro, () => textura(lienzoCapsula(claro, true), false, true));
    const mC = new THREE.MeshPhysicalMaterial({ map: unaVez("caC" + claro, () => textura(lienzoCapsula(claro))), roughnessMap: foilC, metalnessMap: foilC, metalness: 1, roughness: 0.8, clearcoat: 0.25, clearcoatRoughness: 0.3, envMapIntensity: claro ? 1.1 : 1.25 });
    if (rosca) { mC.bumpMap = unaVez("rosca", () => textura(lienzo(1024, 512, (x, W, Hh) => { x.fillStyle = "#888"; x.fillRect(0, 0, W, Hh); const y = Hh * (1 - (0.9375 - 0.8) / 0.2); for (let i = 0; i < W; i += 8) { x.fillStyle = "#fff"; x.fillRect(i, y - 18, 4, 36); } }), false, true)); mC.bumpScale = 0.003; }
    const gC = torno(K, 48).rotateY(Math.PI), uv = gC.attributes.uv, ps = gC.attributes.position;
    for (let i = 0; i < uv.count; i++) uv.setY(i, Math.max(0, Math.min(1, (ps.getY(i) / mm(1) - yc) / (H - yc))));   // la imagen se reparte por altura, no por punto
    return [[torno(liq, 40), mL, true], [et, mE, false], [gC, mC, true], [torno(q.p, 56), mV, false]];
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
        if (img.sobra) x.drawImage(img, -img.width * 0.25, -img.height * 0.25, img.width * 1.5, img.height * 1.5); else x.drawImage(img, 0, 0);   // textura pareja: pasa los bordes para cubrir la perspectiva
        x.restore();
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
    const interior = () => lienzoUnico("interior", () => { const c = lienzo(420, 420, (y, a, b) => { y.fillStyle = y.createPattern(kraft(), "repeat"); y.fillRect(0, 0, a, b); }); c.sobra = true; return c; });
    const canto = (a, b) => { x.beginPath(); x.moveTo(a[0], a[1]); x.lineTo(b[0], b[1]); x.strokeStyle = "#e6cd9f"; x.lineWidth = 1.8; x.stroke(); };   // borde de arriba del separador
    const NG = 30, SEN = Array.from({ length: NG + 1 }, (_, i) => Math.sin(Math.PI * (i / NG - 0.5))), COS = Array.from({ length: NG + 1 }, (_, i) => Math.cos(Math.PI * (i / NG - 0.5)));
    function botella(cx, y0, cz, q, b, vuelta) {
      const base = punto(cx, y0, cz), aplaste = Math.sin(alza), pt = (r, y) => { const c = punto(cx, y0 + y, cz); return [c[0], c[1], r * F / c[2]]; };
      const claro = lum(b.glass) > 0.35, tipoB = tipoBotella(b.label), rosca = /\bTR$/.test(b.label || ""), P = claro ? CS_BLANCO : CS_TINTO, w = q.R * F / base[2], rumbo = Math.atan2(ojo[0] - cx, ojo[2] - cz) - vuelta;
      const grad = (R, cs) => { const g = x.createLinearGradient(base[0] - R, 0, base[0] + R, 0); cs.forEach(([k, c]) => g.addColorStop(k, c)); return g; };
      const banda = (pts, fill) => {   // sólido de revolución: silueta + tapa elíptica de arriba
        const s = pts.map(([r, y]) => pt(r, y)); x.beginPath(); s.forEach(([a, c, r], i) => (i ? x.lineTo(a - r, c) : x.moveTo(a - r, c)));
        const u = s[s.length - 1]; x.ellipse(u[0], u[1], u[2], u[2] * aplaste, 0, Math.PI, 0);
        for (let i = s.length - 1; i >= 0; i--) x.lineTo(s[i][0] + s[i][2], s[i][1]);
        x.ellipse(s[0][0], s[0][1], s[0][2], s[0][2] * aplaste, 0, 0, Math.PI); x.fillStyle = fill; x.fill();
      };
      // Reflejo que sigue la silueta: entre dos posiciones del ancho (−1 a 1), en capas para que el borde sea suave
      const reflejo = (pts, f0, f1, fuerza, color) => {
        const s = pts.map(([r, y]) => pt(r, y)), m = (f0 + f1) / 2, d = (f1 - f0) / 2;
        for (let k = 1; k <= 7; k++) {
          const a = m - d * k / 7, c = m + d * k / 7, ya = Math.sqrt(1 - a * a) * aplaste, yc = Math.sqrt(1 - c * c) * aplaste;
          x.beginPath(); s.forEach(([u, v, r], i) => (i ? x.lineTo(u + r * a, v + r * ya) : x.moveTo(u + r * a, v + r * ya)));
          for (let i = s.length - 1; i >= 0; i--) x.lineTo(s[i][0] + s[i][2] * c, s[i][1] + s[i][2] * yc);
          x.closePath(); x.fillStyle = `rgba(${color || "255,255,255"},${fuerza / 7})`; x.fill();
        }
      };
      // sombra de apoyo
      const so = x.createRadialGradient(0, 0, w * 0.55, 0, 0, w * 1.45); so.addColorStop(0, "rgba(30,14,6,.55)"); so.addColorStop(1, "rgba(30,14,6,0)");
      x.save(); x.translate(base[0] + w * 0.1, base[1]); x.scale(1, Math.max(0.05, aplaste)); x.fillStyle = so; x.beginPath(); x.arc(0, 0, w * 1.45, 0, 7); x.fill(); x.restore();
      // vidrio con el vino adentro
      const cuerpo = [[q.R * 0.9, 0], [q.R * 0.975, b.H * 0.007], [q.R, b.H * 0.024]].concat(q.p.slice(12).filter(([, y]) => y < b.H * 0.83));
      const vidrio = grad(w, claro
        ? [[0, "#8b8a58"], [0.07, "#b3a96c"], [0.2, "#d8c98c"], [0.38, "#efe5b8"], [0.55, "#dccd90"], [0.8, "#c2b06c"], [0.94, "#a59c5e"], [1, "#838252"]]
        : [[0, "#050604"], [0.05, "#2a2f1e"], [0.13, "#0d0f0a"], [0.45, "#0a0a09"], [0.8, "#080907"], [0.93, "#262b1b"], [1, "#050604"]]);
      cuerpo.slice(0, 3).forEach(([r, y]) => { const a = pt(r, y); x.beginPath(); x.ellipse(a[0], a[1], a[2], a[2] * aplaste, 0, 0, 7); x.fillStyle = vidrio; x.fill(); });   // canto redondeado de la base
      banda(cuerpo, vidrio);
      const hom = cuerpo.filter(([, y]) => y >= q.hombro - b.H * 0.01), pie = [[q.R * 0.975, b.H * 0.012], [q.R, b.H * 0.03], [q.R, b.H * 0.112]];
      reflejo(hom, -0.8, -0.3, claro ? 0.5 : 0.42); reflejo(hom, -0.66, -0.46, claro ? 0.6 : 0.5); reflejo(hom, 0.52, 0.84, claro ? 0.3 : 0.24);
      reflejo(pie, -0.8, -0.42, claro ? 0.4 : 0.26); reflejo(pie, 0.6, 0.84, claro ? 0.25 : 0.14); if (claro) reflejo([[q.R * 0.975, b.H * 0.012], [q.R, b.H * 0.045]], -0.98, 0.98, 0.3, "84,104,40");
      // etiqueta: la imagen del cilindro en gajos, cada uno en su lugar de la vuelta
      const [h0, h1] = bandaEtiqueta(q, b.H), kv = 2 * Math.PI * q.R / (h1 - h0), va = variedadDe(claro, tipoB), e0 = pt(q.R * 1.004, h0), e1 = pt(q.R * 1.004, h1), alto = Math.hypot(e0[1] - e1[1], e0[0] - e1[0]) * canvas.width / W;
      const px = alto > 620 ? 1100 : alto > 400 ? 620 : alto > 250 ? 400 : 250;   // a la medida en que se ve: nítida de cerca y sin puntitos de lejos
      const im = lienzoUnico(["et2", claro, kv.toFixed(2), va, px].join(), () => lienzoEtiqueta(claro, kv, px, va)), IW = im.width, IH = im.height, paso = IW / 2 / NG;
      for (let i = 0; i < NG; i++) {
        const xa = e1[0] + e1[2] * SEN[i], xb = e1[0] + e1[2] * SEN[i + 1], ya = e1[1] + e1[2] * aplaste * COS[i], yb = e1[1] + e1[2] * aplaste * COS[i + 1], xc = e0[0] + e0[2] * SEN[i], yc = e0[1] + e0[2] * aplaste * COS[i];
        let sx = (0.5 + (rumbo + Math.PI * (i / NG - 0.5)) / (2 * Math.PI)) % 1; if (sx < 0) sx += 1; sx *= IW;
        x.save(); x.transform((xb - xa) / paso, (yb - ya) / paso, (xc - xa) / IH, (yc - ya) / IH, xa, ya);
        const s1 = Math.min(paso + 2, IW - sx); x.drawImage(im, sx, 0, s1, IH, 0, 0, s1, IH); if (s1 < paso + 1) x.drawImage(im, 0, 0, paso + 2 - s1, IH, s1, 0, paso + 2 - s1, IH); x.restore();
      }
      x.beginPath(); x.ellipse(e1[0], e1[1], e1[2], e1[2] * aplaste, 0, Math.PI, 0, true); x.ellipse(e0[0], e0[1], e0[2], e0[2] * aplaste, 0, 0, Math.PI); x.closePath();
      x.fillStyle = grad(w * 1.02, claro
        ? [[0, "rgba(60,44,22,.62)"], [0.12, "rgba(60,44,22,.26)"], [0.3, "rgba(255,255,255,.2)"], [0.45, "rgba(255,255,255,.05)"], [0.72, "rgba(60,44,22,.12)"], [0.92, "rgba(60,44,22,.4)"], [1, "rgba(60,44,22,.66)"]]
        : [[0, "rgba(0,0,0,.72)"], [0.1, "rgba(0,0,0,.3)"], [0.22, "rgba(255,255,255,.13)"], [0.32, "rgba(255,255,255,.15)"], [0.48, "rgba(255,255,255,.02)"], [0.72, "rgba(0,0,0,.18)"], [0.86, "rgba(255,255,255,.05)"], [0.94, "rgba(0,0,0,.4)"], [1, "rgba(0,0,0,.75)"]]); x.fill();
      // cápsula
      const { K } = contornoCapsula(q, b.H, rosca, tipoB), Kc = K.slice(0, -2), cw = q.c * 1.05 * F / base[2];
      banda(Kc, grad(cw, claro
        ? [[0, "#6d6242"], [0.12, "#a2946c"], [0.28, "#efe6c8"], [0.4, "#c9bb92"], [0.72, "#a99a70"], [0.9, "#c0b288"], [1, "#6d6242"]]
        : [[0, "#050506"], [0.1, "#2b2b2e"], [0.2, "#4d4d52"], [0.29, "#9a9aa0"], [0.38, "#38383b"], [0.55, "#121214"], [0.8, "#0c0c0e"], [0.92, "#3a3a3e"], [1, "#060607"]]));
      const anillo = (y, r, c, g) => { const a = pt(r, b.H * y); x.beginPath(); x.ellipse(a[0], a[1], a[2], a[2] * aplaste, 0, 0, Math.PI); x.strokeStyle = c; x.lineWidth = Math.max(0.5, w * g); x.stroke(); }, rc = q.c + 0.7;
      if (rosca) { [0.93, 0.9475, 0.965, 0.9775, 0.99].forEach((y) => { anillo(y, rc, "rgba(0,0,0,.42)", 0.022); anillo(y + 0.004, rc, "rgba(255,255,255,.22)", 0.016); }); }
      else { anillo(0.955, rc, "rgba(0,0,0,.6)", 0.03); anillo(0.96, rc + 0.2, "rgba(255,255,255,.2)", 0.018); }
      const kO = pt(rc, b.H * 0.822), ang = 2 * Math.PI / 3; x.fillStyle = claro ? P.oro[3] : P.oro[1];
      for (let i = 0; i < 3; i++) { const t = i * ang - rumbo, c = Math.cos(t); if (c < 0.25) continue; const s = kO[2] * 1.38 / 1000; x.save(); x.translate(kO[0] + kO[2] * Math.sin(t), kO[1] + kO[2] * aplaste * c - 337 * s); x.scale(s * c, s); x.fill(tz("colon"), "evenodd"); x.restore(); }
      const tp = pt(K[K.length - 2][0], b.H + 0.9), g = x.createLinearGradient(tp[0] - tp[2], tp[1] - tp[2] * aplaste, tp[0] + tp[2], tp[1] + tp[2] * aplaste); (claro ? ["#efe6c9", "#c4b78f", "#a4966d"] : ["#5a5a5f", "#26262a", "#151517"]).forEach((c, i) => g.addColorStop(i / 2, c));
      x.beginPath(); x.ellipse(tp[0], tp[1], tp[2], tp[2] * aplaste, 0, 0, 7); x.fillStyle = g; x.fill();
    }
    function dibCaja() {
      const { b, e } = dato, L = b.Lext / 2, A = b.Aext / 2, h = b.Hext, q = punto, g = Math.max(2, (b.Lext - b.Lint) / 2), cs = carasDe(b.Lext, b.Aext, h, { texto: b.texto, peso: b.weight }, 700), al = Math.min(b.Aext / 2, 110), ax = al * 0.91, ay = al * 0.41, C = "#c39b68";
      sombraPiso([-L, L, 0, 0, -A, A]);
      const ki = interior(); plano([q(-L, g, -A), q(L, g, -A), q(L, g, A), q(-L, g, A)], C, ki, 0.32);
      const lado = [   // [visible de frente, pared, aleta, imagen, sombra]
        [ojo[2] > A, [q(-L, h, A), q(L, h, A), q(L, 0, A), q(-L, 0, A)], [q(-L, h, A), q(L, h, A), q(L, h - ay, A + ax), q(-L, h - ay, A + ax)], cs.largo, 0.13],
        [ojo[2] < -A, [q(L, h, -A), q(-L, h, -A), q(-L, 0, -A), q(L, 0, -A)], [q(-L, h, -A), q(L, h, -A), q(L, h - ay, -A - ax), q(-L, h - ay, -A - ax)], cs.largo, 0.42],
        [ojo[0] > L, [q(L, h, A), q(L, h, -A), q(L, 0, -A), q(L, 0, A)], [q(L, h, A), q(L, h, -A), q(L + ax, h - ay, -A), q(L + ax, h - ay, A)], cs.corto, 0.27],
        [ojo[0] < -L, [q(-L, h, -A), q(-L, h, A), q(-L, 0, A), q(-L, 0, -A)], [q(-L, h, A), q(-L, h, -A), q(-L - ax, h - ay, -A), q(-L - ax, h - ay, A)], cs.corto, 0.36]];
      lado.filter((l) => !l[0]).forEach((l) => { plano(l[2], C, ki, 0.04); plano(l[1], C, ki, 0.2); });
      const cx = b.Lint / b.nl, cz = b.Aint / b.na, x0 = -b.Lint / 2, z0 = -b.Aint / 2, hT = g + b.Hint * 0.72, it = [], p = perfil(tipoBotella(b.label), b.D, b.H), d2 = (u, v) => (u - ojo[0]) * ade[0] + (v - ojo[2]) * ade[2];
      for (let i = 0; i < b.nl; i++) for (let j = 0; j < b.na; j++) {
        const u = x0 + cx * (i + 0.5), v = z0 + cz * (j + 0.5); it.push([d2(u, v), () => botella(u, g, v, p, b, 0.35 + (((j * b.nl + i) * 37) % 11 - 5) * 0.035)]);
        if (e > 0 && i) it.push([d2(u - cx / 2, v), () => { plano([q(u - cx / 2, hT, v - cz / 2), q(u - cx / 2, hT, v + cz / 2), q(u - cx / 2, g, v + cz / 2), q(u - cx / 2, g, v - cz / 2)], "#c8a271", ki, 0.12); canto(q(u - cx / 2, hT, v - cz / 2), q(u - cx / 2, hT, v + cz / 2)); }]);
        if (e > 0 && j) it.push([d2(u, v - cz / 2), () => { plano([q(u - cx / 2, hT, v - cz / 2), q(u + cx / 2, hT, v - cz / 2), q(u + cx / 2, g, v - cz / 2), q(u - cx / 2, g, v - cz / 2)], "#d0ab7a", ki, 0.04); canto(q(u - cx / 2, hT, v - cz / 2), q(u + cx / 2, hT, v - cz / 2)); }]);
      }
      it.sort((m, n) => n[0] - m[0]).slice(0, Math.ceil(it.length * entrada)).forEach((f) => f[1]());
      lado.filter((l) => l[0]).forEach((l) => { x.save(); x.globalAlpha = 0.07; plano(l[1], C, null, 0); plano(l[2], C, null, 0); x.restore(); poli(l[1]); x.strokeStyle = "rgba(90,58,28,.75)"; x.lineWidth = 1.3; x.stroke(); });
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
