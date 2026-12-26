# Instrucciones del proyecto

## Login de Google durante retoques al HTML (regla permanente)

Mientras trabajamos/retocamos cualquier HTML del dashboard, **el acceso de Google
va desactivado**. Se reactiva **solo al terminar el trabajo**, antes de exportar a GitHub.

**Desactivar (al empezar a editar):** comentar la carga de `auth.js` en el `<head>`
del HTML, dejando el marcador `AUTH-OFF`:

```html
<!-- AUTH-OFF · login de Google desactivado mientras retocamos el HTML.
     REACTIVAR antes de exportar a GitHub (descomentar esta línea).
<script src="auth.js"></script>
-->
```

**Reactivar (al cerrar el trabajo / antes de publicar):** volver a dejar
`<script src="auth.js"></script>` activo y borrar el bloque `AUTH-OFF`.

Aplica a `Dashboard_v15.html` y a cualquier otro HTML del proyecto que cargue `auth.js`.
No hay que preguntar cada vez: al empezar a editar, desactivar; al terminar, reactivar
y avisar en el resumen que quedó reactivado para exportar.

## Conexión con los datos — NO ROMPER (regla permanente)

Error que no tiene que volver:
"No se pudo cargar el detalle · Unexpected token '<', "<!DOCTYPE "... is not valid JSON".

**Causa (28-sep-2026):** al abrir v15 salen ~14 pedidos a la API a la vez: v15 más las
pestañas que precarga (Programas, Calidad, Personal). Los pedidos que tardan pierden la
respuesta en Google: la redirección `script.googleusercontent.com/macros/echo` da 404 con una
página HTML, y el tablero falla al leerla como JSON. Se resolvió en la API (repo privado
`luciopepi/Dashboard`): OPINONA y PLAN salen de una foto ya armada y responden en 1-2 s.
Las reglas completas, el diagnóstico y el verificador `DASHBOARD/tests/verificar_api.js`
están en el `CLAUDE.md` de ese repo.

Reglas para el HTML:
1. No sumar pedidos a la API en la carga inicial ni en las pestañas que se precargan. Lo nuevo
   se pide a demanda: al abrir la pestaña o al tocar el botón.
2. OPINONA se pide una sola vez (`cargarDetalle` de v15: por mes, ver regla 11; con una API
   anterior, las 4 partes de `pedirOpinona`). Programas embebido la toma de
   `window.VSPT_OPINONA`. No volver a pedirla por otro camino ni en otro formato.
3. No cambiar `API_URL`, ni `OPI_PARTES` (tiene que coincidir con la foto de la API), ni cómo
   se unen las partes o los meses, sin cambiar también la API.
4. Si una pestaña necesita datos pesados, se agregan a la foto de la API o a un pedido
   liviano. Nunca se lee en vivo una tabla grande al abrir.
5. Si el cambio del HTML viene con un cambio de la API, correr el verificador del repo
   Dashboard antes de entregar.
6. Para diagnosticar: `?tabla=ping` de la API y F12 → Red → filtro `echo`. Los 404 muestran
   qué pedido perdió la respuesta. No se gastan deploys de Netlify para probar.
7. Los commits que solo tocan documentación llevan `[skip netlify]` en el mensaje, para no
   gastar un deploy. El deploy lo decide el mensaje del último commit que llega a `main`: el
   merge que publica un HTML no lleva `[skip netlify]` (si lo lleva, no se publica). Si el
   HTML depende de una API nueva, tiene que andar también con la anterior y se mergea después
   de publicar y comprobar la API (un solo deploy).
8. **Todo GET a la API pasa por `pedirJson`** (en v15, Programas, Calidad y Personal; en
   Mantenimiento, `pedirMant`; en Planta 3D, `pedirApi`). Planta 3D (desde el 6-oct también en
   Netlify: la pestaña la arma v15; en el tablero de Google la arma el 09 y v15 no la crea si ve
   `window.PRUEBA_SERVIDOR`) pide `?tabla=mant` al abrir la pestaña y `planta3d`, `planta3d_otif`,
   `planta3d_tarjetas` y `planta3d_fotos` recién al elegir Limpieza, Zonas 5S o Tarjetas 5S.
   Los nombres y fotos de los responsables nunca van en este repo (es público): llegan por la API.
   Si Google pierde la respuesta (404 con HTML, texto que no es JSON o corte de red), reintenta
   3 veces con espera creciente. Nunca `fetch(...)` +
   `res.json()` directo. Los POST (guardar, asistente) no se reintentan: podrían duplicar
   una acción.
9. Visto el 29-sep-2026: aun con cada `doGet` respondiendo en 1-2 s, Google redirigía el `echo`
   de vuelta a `/exec` y terminaba en 404 casi todo lo que no era chico, cuando salían ~14
   pedidos juntos. Por eso:
   - las partes de OPINONA salen de a una;
   - las pestañas embebidas se precargan recién cuando termina el detalle, una cada 4,5 s
     (`detalleListo` en v15).
   No volver a lanzar todo en paralelo.
10. Si la API falla, se avisa. **Nunca** se pasa a datos de ejemplo: se ven como reales y, en
    Personal, se podían guardar encima de la asignación real.
11. **OPINONA por mes (29-sep, API 2026-09-29b o posterior).** Aun de a una, las partes de
    1,4 MB se perdían (~30 s cada vez) y el detalle tardaba hasta 4 minutos. Lo que llega
    siempre son las respuestas chicas. v15 (`cargarOpinonaPorMes`):
    - pide el índice (`?tabla=opinona_meses`) y cada mes (`?tabla=opinona_mes&mes=AAAA-MM`,
      gzip + base64, 12-45 KB), de a 2, cada intento cortado a los 15 s (`pedirJson` con
      `reintentarSiVence`);
    - guarda cada mes en `localStorage` (`vspt_opi_mes_v1:AAAA-MM` + índice `vspt_opi_meses_v1`,
      ~600 KB): al abrir dibuja lo guardado y baja sólo los meses cuya huella cambió;
    - orden: el año activo primero, del mes en curso hacia enero; después el resto;
    - el detalle de un año se dibuja con **todos** sus meses (nunca YTD parcial); mientras,
      quedan los KPI de la hoja mensual con el avance;
    - sin `DecompressionStream` pide `&gz=0` y no guarda nada.
    Si cambia el formato de lo guardado, cambiar la versión de las claves (`_v2`). Lo nuevo que
    se pida al abrir, también chico (hasta ~100 KB por respuesta).
12. **Día en vivo desde AppSheet (4-oct, API 2026-10-04a o posterior).** El botón "Traer de
    AppSheet" del Reporte Diario pide `?tabla=opinona_dia&fecha=AAAA-MM-DD` por `pedirJson` (a
    demanda, nunca al abrir; ~30 KB) y el Reporte Diario —tabla, torta, KPI y sus detalles— se
    dibuja con esos registros en lugar de los de la BD (`diarioBase()`). No escribe nada y las
    demás pestañas siguen con la BD, que se pone al día con el ETL. Con una API anterior avisa
    "hace falta publicar la API nueva". Sólo días desde el corte de AppSheet (7-jul-2026).
13. **Los cambios del HTML se prueban primero en Google** (`…E3fK/exec?rama=<rama>`, ver el
    `CLAUDE.md` del repo Dashboard): commits de la rama con `[skip netlify]`; el merge a `main` es
    el deploy de Netlify.
14. **Fuentes de contaminación (7-oct, API 2026-10-07a, capa "Contaminación" de Planta 3D).** Vienen en el
    mismo `?tabla=planta3d` (campo `fdc`): no hay pedido nuevo. El semáforo (abierta / en tratamiento /
    cerrada) se cambia por POST `planta3d_fdc`, sin reintento. Con una API anterior se ven las FDC de la
    planilla y avisa que falta publicar la API.
15. **Buscador, filtro de texto y orden de tablas (11-nov, sólo v15, sin pedidos nuevos).** "Buscar en
    observaciones" (`f-obs`) filtra por texto en Observaciones + sub-clasificación (`txCompilar` /
    `txCoincide`: espacio = Y, coma = O, `-palabra`, "frase"; sin acentos ni plurales) y vale para todas
    las pestañas de OPINONA. La pestaña **Buscador** (`renderBuscador`) cuantifica lo filtrado por línea,
    clasificación, equipo, turno y origen, con palabras frecuentes, evolución y CSV. Toda tabla con
    `<thead>` se ordena tocando el encabezado (manejador global; `data-nosort` la excluye; `data-sort`
    en la celda da el valor). El asistente recibe primero en el digest los registros que coinciden
    (`busParaIA`) con el total ya calculado: mismo POST `preguntar`, sin cambio de API.
    12-nov: filtro lateral "Día de la semana" (`f-dia`, vale para todas las pestañas de OPINONA) y, en el
    Buscador, "Por día de la semana" y "Detalle por fecha" (`busVolumenHTML`: días trabajados, cajas, C9L,
    botellas, horas de producción y de paro). Las horas extra se traen sólo con el botón "+ Horas extra"
    (`?tabla=he` por `pedirJson`, a demanda; son de toda la planta).
16. **3D realista y liviano (22-dic, Cajas y Pallets, Planta 3D y la pestaña Planta 3D de Mantenimiento, sin pedidos
    nuevos).** El motor de Planta 3D está copiado en `Dashboard_planta3d.html` y `Dashboard_mantenimiento.html`
    (three 0.160): **un cambio en uno va también en el otro**.
    - Una sola malla por equipo: el color sale de `P3.uni` según el atributo `rol` de cada vértice (`p3MatPieza`), no de
      un material por pieza. De ~1.340 llamadas de dibujo a ~360. No volver a un material por pieza.
    - Quieto no dibuja nada: sólo se dibuja con `P3.dirty` (`p3SeMovio` compara la cámara; el aviso "change" de
      OrbitControls con cámara ortográfica salta en cada cuadro y no sirve). Las sombras se rehacen sólo si algo se movió.
    - `S.cam` (ortográfica) es la de los controles; se dibuja, se toca y se ubican las etiquetas con `S.ojo` (`p3Ojo`).
    - Sin WebGL (aceleración por hardware apagada, controlador, política del equipo) pasa al plano 2D con el motivo, cómo
      activarlo y "Reintentar 3D". En Cajas y Pallets se ve un 3D simple en canvas (`scene-kit.js`) y todo sigue andando.
    - Cajas y Pallets usa three r147 (jsdelivr, respaldo unpkg) y un solo contexto WebGL para las dos vistas. No sumar JS
      sin agregarlo a `CAJAS_ARCHIVOS` del 09.
    - La botella de Cajas y Pallets es Colón Selecto (Malbec en vidrio verde, Chardonnay en vidrio blanco): silueta (`HOMBRO`) y
      etiqueta en trazos vectoriales (`CS`, `lienzoEtiqueta` en `scene-kit.js`) redibujados de la foto del producto. No se sube la
      foto (el repo es público). La usan los dos motores: un cambio en la etiqueta se ve en el realista y en el simple.
    - **Distribución según el plano (25-dic).** Los datos del plano están arriba del motor, iguales en los dos HTML: `P3_UBIC`
      (dónde va cada equipo si en el maestro está sin ubicar o con la posición vieja; **lo que guarde un editor en otro lugar
      manda**), `P3_CINTAS` (botellas), `P3_CINTA_CAJAS` (cajas: armadora → U → encajonadora → cerradora; en L1 y L2 la U cruza
      por debajo de la cinta de botellas) y `P3_NUEVOS` (equipos del plano que no están en el maestro).
    - La insertadora de separadores de L3 está en `P3_NUEVOS`: no se mueve ni lleva lubricación hasta darla de alta en
      Mantenimiento → Equipos (L3, "INSERTADORA DE SEPARADORES"); ahí pasa a usarse la del maestro y la del plano desaparece.
    - Medidas en `P3_MODELOS`: las tres cerradoras comparten `P3_CERRADORA`; el Sonic es un gabinete de 1 × 1 × 1,5 m al
      costado de la cinta, con dos sopladores sobre la botella y sin cabina.
17. **Pestaña DPP (24-dic, sólo v15, API 2026-12-24a o posterior).** Diferencia de Proceso Productivo: mermas
    reales vs presupuesto, con el formato del tablero "Control de Gestión & Pérdidas" del área. Pide
    `?tabla=dpp` por `pedirJson` al abrir la pestaña (~16 KB; nunca en la carga inicial) y `&fresco=1` con el
    botón "Sincronizar". No espera a OPINONA ni usa los filtros laterales. Vista 1: insumos secos por tipo y
    resumen del último mes; vista 2: insumo seco, semielaborado y vino, con el año anterior y el presupuesto
    (YTD = promedio simple de los meses cargados, los mismos en las tres series; el vino llega neteado). Sólo
    lectura: se corrige en la planilla, cuyo link llega por la API. Este repo es público: ni el link ni los datos
    de la planilla van acá. Con una API anterior avisa que falta publicarla.
    25-dic: el Insumo Seco sigue el criterio de Control de Gestión (cápsula + empaque + envase + tapas) y las
    **etiquetas van aparte**, con su presupuesto, en las dos vistas. Se calcula en la página (`dppPreparar`, `DPP_SECOS`)
    con merma ÷ consumo teórico de `BD DPP`; un mes sin consumos por material usa el total de `Mermas` y la nota al pie
    dice cuáles. Sin cambio de API ni pedidos nuevos.
    25-dic: **animación por material** en las tarjetas (`DppAnim`, dentro de v15: el tablero de Google no sirve archivos
    sueltos). Dibujadas en canvas por código, sin librerías, imágenes ni pedidos. Cada escena es una función del avance
    `t` (0 a 1) en 200 × 200; un solo reloj, corren sólo las que están en pantalla y se frenan en otra pestaña; con "reducir
    movimiento" quedan quietas. Sumar una: agregarla a `E` y ponerla con `dppAni('CLAVE')`.
18. **Años y Línea Móvil (26-dic, sin pedidos nuevos; anda con la API anterior).**
    - Ningún año fijo en el código. v15 arma los botones desde `PRIMER_ANIO` y abre en el último año con datos (`anioInicial`), salvo
      que la persona haya elegido otro. La evolución compara el año anterior con el activo (`parAnios`); si al anterior le faltan
      meses por bajar va su KPI mensual, nunca una línea parcial. Un año sin filas dice "Todavía no hay registros de …".
    - Programas usa año y semana ISO (`anioDeSemana`: la 53 de 2026 llega al 3-ene-2027) y abre en la semana actual o en la próxima
      con programas. Calidad tiene filtro Año: los N° de desvío se repiten cada año, así que todo cruce va por año + número.
    - **Línea Móvil (LM): no se le mide OPINONA.** Sus filas se separan al recibirlas (`ponerFilas` / `filasLM` en v15, `sinLM` en
      Programas, `cargarOpinona` en Planta 3D). Sólo se ven sus cajas de 9L en Planta, "Volumen Envasado", aparte del total. No
      sumarla a ningún OPI, paro, filtro, gráfico ni pestaña.
