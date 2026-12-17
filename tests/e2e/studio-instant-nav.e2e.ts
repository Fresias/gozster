/**
 * ADR-007 T10a (GOZS-1559) y T10d (GOZS-1567) — Cambio de pestaña en Coach Studio: el `h1` de la
 * sección nueva visible < 30 ms después del clic (no solo la URL), sin tareas largas y 0 `_rsc`.
 *
 * Endurece el spec de T03 (GOZS-1540), que solo cubría Inicio → Rutinas después de esperar el
 * precalentado `_rsc` de la cáscara y con un umbral de 500 ms (dejaba pasar lo que falló en el
 * re-dogfood T08). Ahora, contra `tests/e2e/supabase-stub.mjs`, sin esperar ningún precalentado:
 *   - Inicio → Cobros → Auditoría → Cobros → Inicio: el `main h1` visible es el de la sección nueva
 *     < 30 ms después de cada clic (medido con `requestAnimationFrame` desde el `click` en captura; T10a
 *     medía `location.pathname` y dejaba pasar 143–295 ms de sección vieja en pantalla).
 *   - 0 pedidos con `_rsc=` o `rsc: 1` en todo el recorrido, arranque incluido (antes salían 2 de
 *     prefetch a `/studio/rutinas`).
 *   - Al volver a Cobros y a Inicio no se repiten sus lecturas a Supabase.
 *
 * ADR-007 T10e (GOZS-1572): mide como el dogfood de `gozster-dev` (T08c), con clic real (eventos
 * confiables) desde `event.timeStamp`, tareas largas en los 500 ms siguientes y Event Timing. Fixture:
 * el stub con 40 alumnos y sus cuotas (más que `gozster-dev`, que tiene 6). La trampa mide el JS que
 * corre después del clic con la CPU a la mitad: sobre `1c3baf3` Next re-renderizaba Cobros e Inicio al
 * aplicar el `pushState` (72–290 ms); con el arreglo, 18–43 ms.
 *
 * GOZS-1571: Cobros → Inicio también < 30 ms y sin tareas largas en 500 ms. Al volver a mostrarse, el
 * navegador rehacía el layout de las 40 filas del directorio (30–44 ms); ahora se montan tramos de 10.
 */

import { expect, test, type Page, type Request } from "@playwright/test";
import { abrirStudio, prepararStudio } from "./helpers/studio-v3";

const esRsc = (req: Request) => req.url().includes("_rsc=") || req.headers()["rsc"] === "1";

/** Lecturas propias de cada sección (las que el re-dogfood T08 vio repetirse al volver). */
const LECTURAS_COBROS = ["/rest/v1/rpc/vista_pagos", "/rest/v1/cobros", "/rest/v1/contrataciones"];
const LECTURAS_INICIO = ["/rest/v1/rpc/vista_alumnos", "/rest/v1/rpc/contar_alumnos"];

const nav = (page: Page) => page.getByRole("navigation", { name: "Navegación Coach Studio" });

/**
 * GOZS-1572 (ADR-007 T10e): mide como el dogfood de `gozster-dev` (T08c), con clic real.
 *   - El clic es el de Playwright (`locator.click` / `page.mouse`): eventos confiables que pasan por
 *     la cola de entrada del navegador. Se rechaza un clic sintético (`el.click()`), que pasa siempre.
 *   - El tiempo cuenta desde `event.timeStamp` del clic (cuando llegó la entrada), no desde que corre
 *     el manejador: así incluye el retraso de entrada y el costo de procesarlo.
 *   - Se mira en cada `requestAnimationFrame` hasta que el `main h1` visible es el nuevo.
 *   - Tareas largas (> 50 ms) en los 500 ms siguientes al clic, no solo hasta el pintado: T08c vio la
 *     tarea de 87–249 ms arrancar 61–86 ms después del clic, ya con la sección pintada.
 *   - Event Timing del clic: retraso de entrada (`processingStart - startTime`). El navegador solo
 *     informa eventos de 16 ms o más; si no hay entrada, el clic entero duró menos de 16 ms.
 */
const VENTANA_MS = 500;

async function instalarCronometro(page: Page) {
  await page.evaluate((ventana) => {
    type Larga = { inicio: number; fin: number };
    type Crono = {
      t0: number;
      confiable: boolean;
      previo: string;
      ms: number | null;
      largas: Larga[];
      retraso: number;
      processing: number;
      listo: boolean;
    };
    const w = window as unknown as { __crono: Crono; __cronos: Crono[] };
    const todas: Larga[] = [];
    const clics: PerformanceEventTiming[] = [];
    new PerformanceObserver((lista) => {
      for (const e of lista.getEntries()) todas.push({ inicio: e.startTime, fin: e.startTime + e.duration });
    }).observe({ type: "longtask" });
    new PerformanceObserver((lista) => {
      for (const e of lista.getEntries() as PerformanceEventTiming[]) if (e.name === "click") clics.push(e);
    }).observe({ type: "event", durationThreshold: 16 } as PerformanceObserverInit);
    const h1Visible = () =>
      Array.from(document.querySelectorAll<HTMLElement>("main h1")).find((h) => h.checkVisibility());
    w.__crono = { t0: 0, confiable: false, previo: "", ms: null, largas: [], retraso: 0, processing: 0, listo: false };
    w.__cronos = [];
    // En `window` y en captura: corre antes que React, cuya raíz en el App Router es `document`.
    window.addEventListener(
      "click",
      (ev) => {
        const t0 = ev.timeStamp;
        const c: Crono = { t0, confiable: ev.isTrusted, previo: h1Visible()?.textContent ?? "", ms: null, largas: [], retraso: 0, processing: 0, listo: false };
        w.__crono = c;
        w.__cronos.push(c);
        const mirar = () => {
          const h1 = h1Visible();
          if (h1 && h1.textContent !== c.previo) {
            c.ms = performance.now() - t0;
            return;
          }
          if (performance.now() - t0 < 5_000) requestAnimationFrame(mirar);
        };
        requestAnimationFrame(mirar);
        // Al cerrar la ventana: tareas largas que tocan [t0, t0 + ventana] y Event Timing del clic.
        window.setTimeout(() => {
          c.largas = todas.filter((t) => t.fin > t0 && t.inicio < t0 + ventana);
          const clic = clics.find((e) => Math.abs(e.startTime - t0) < 1);
          c.retraso = clic ? clic.processingStart - clic.startTime : 0;
          // GOZS-1581: lo que tardaron los manejadores del clic. Sin entrada, el clic entero duró < 16 ms.
          c.processing = clic ? clic.processingEnd - clic.processingStart : 0;
          c.listo = true;
        }, ventana);
      },
      { capture: true },
    );
  }, VENTANA_MS);
}

interface Medida {
  ms: number;
  confiable: boolean;
  largas: { inicio: number; fin: number }[];
  retraso: number;
  processing: number;
}

/** Medida del clic `i` (por defecto, el último) desde que se instaló el cronómetro. */
async function medida(page: Page, i = -1): Promise<Medida> {
  // Se espera a que cierre la ventana de 500 ms del clic (no es una pausa: la cierra la página).
  await expect
    .poll(() => page.evaluate((i) => (window as unknown as { __cronos: { listo: boolean }[] }).__cronos.at(i)?.listo ?? false, i), { timeout: 10_000 })
    .toBe(true);
  const m = await page.evaluate((i) => {
    const c = (window as unknown as { __cronos: (Medida & { t0: number })[] }).__cronos.at(i)!;
    return { ms: c.ms, confiable: c.confiable, retraso: c.retraso, processing: c.processing, largas: c.largas.map((l) => ({ inicio: l.inicio - c.t0, fin: l.fin - c.t0 })) };
  }, i);
  expect(m.confiable, "el clic tiene que ser real (isTrusted), no `el.click()`").toBe(true);
  expect(m.ms, "el h1 nuevo no apareció").not.toBeNull();
  return m as Medida;
}

async function cambiar(page: Page, enlace: ReturnType<Page["getByRole"]>, ruta: string, contenido: string) {
  await enlace.click();
  const m = await medida(page);
  await page.waitForURL(`**${ruta}`);
  await expect(page.getByTestId(contenido)).toBeVisible();
  return m;
}

const fmt = (m: Medida) =>
  `${m.ms.toFixed(1)} ms, retraso=${m.retraso.toFixed(1)}, proc=${m.processing.toFixed(1)}, largas=[${m.largas.map((l) => `${l.inicio.toFixed(0)}..${l.fin.toFixed(0)}`).join(",")}]`;

const h1Visible = (page: Page) => page.locator("main h1:visible");

/**
 * "En idle": con el navegador ocioso el armazón pide los módulos de las secciones cliente (T10a). Se
 * espera un callback ocioso (ya corrieron los de la app, que se agendaron antes) y la red quieta.
 */
async function esperarOcio(page: Page) {
  await page.evaluate(
    () => new Promise<void>((r) => (window.requestIdleCallback ? window.requestIdleCallback(() => r(), { timeout: 3_000 }) : setTimeout(r, 1_000))),
  );
  await page.waitForLoadState("networkidle");
}

test.describe("ADR-007 T10a/T10d · Cambio de pestaña en Coach Studio (h1 nuevo < 30 ms, 0 _rsc)", () => {
  test("clic real, Inicio → Cobros → Auditoría → Cobros → Inicio, dos vueltas: h1 nuevo < 30 ms desde event.timeStamp, sin tareas largas en 500 ms, 0 _rsc y sin relecturas al volver", async ({
    page,
  }) => {
    const rsc: string[] = [];
    const supabase: { url: string; tramo: string }[] = [];
    let tramo = "arranque";
    page.on("request", (req) => {
      if (esRsc(req)) rsc.push(`${tramo}: ${req.url()}`);
      const u = new URL(req.url());
      if (u.pathname.startsWith("/rest/v1/")) supabase.push({ url: u.pathname, tramo });
    });

    await prepararStudio(page, "light");
    await abrirStudio(page, "/studio");
    await expect(page.getByTestId("alumnos-directory")).toBeVisible();
    // Arranque en idle: termina la ráfaga de arranque y la precarga de los módulos de las secciones.
    await page.waitForLoadState("networkidle");
    await esperarOcio(page);
    await instalarCronometro(page);

    const inicio = nav(page).getByRole("link", { name: "Inicio", exact: true });
    const cobros = nav(page).getByTestId("sidebar-cobros-link");
    const auditoria = nav(page).getByTestId("sidebar-auditoria-link");

    const recorrido = [
      { nombre: "inicio→cobros", enlace: cobros, ruta: "/studio/cobros", contenido: "cobros-kpis", h1: /^Cobros$/ },
      { nombre: "cobros→auditoria", enlace: auditoria, ruta: "/studio/auditoria", contenido: "auditoria-cambios-panel", h1: /^Historial de cambios$/ },
      { nombre: "auditoria→cobros", enlace: cobros, ruta: "/studio/cobros", contenido: "cobros-kpis", h1: /^Cobros$/ },
      { nombre: "cobros→inicio", enlace: inicio, ruta: "/studio", contenido: "alumnos-directory", h1: /^Hola/ },
    ];
    // Vuelta 1: primera visita a Cobros y Auditoría (se montan en el clic; pintan su armazón).
    // Vuelta 2: GIVEN del issue, con las secciones ya visitadas una vez.
    const pasos = [...recorrido.map((p) => ({ ...p, vuelta: 1 })), ...recorrido.map((p) => ({ ...p, vuelta: 2 }))];
    const medidas: string[] = [];
    const resultados: { nombre: string; m: Medida }[] = [];
    for (const p of pasos) {
      const nombre = `v${p.vuelta} ${p.nombre}`;
      tramo = nombre;
      const m = await cambiar(page, p.enlace, p.ruta, p.contenido);
      await expect(h1Visible(page)).toHaveText(p.h1);
      // La sección termina sus lecturas antes del próximo clic: así se atribuye cada lectura a su tramo.
      await page.waitForLoadState("networkidle");
      resultados.push({ nombre, m });
      medidas.push(`${nombre}: ${fmt(m)}`);
    }
    test.info().annotations.push({ type: "medida", description: `${medidas.join(" | ")} | _rsc=${rsc.length}` });
    console.log(`[GOZS-1572] clic real: ${medidas.join(" | ")} | _rsc=${rsc.length}`);

    expect(rsc, "pedidos _rsc (arranque incluido)").toEqual([]);
    for (const { nombre, m } of resultados) {
      // GOZS-1571: la vuelta al Inicio también < 30 ms. El directorio solo monta las filas recorridas (15 de 40),
      // así que al volver a mostrarse el navegador no rehace el layout de las 40 (base `bc473a48`: 44 ms).
      expect(m.ms, `${nombre}: click → h1 nuevo visible (< 30 ms)`).toBeLessThan(30);
      // Ninguna tarea larga en los 500 ms siguientes al clic: en la vuelta 2 (secciones ya visitadas) en los
      // cuatro cambios, y en la vuelta 1 en Cobros → Inicio, que ya estaba montado (GOZS-1571). El resto de la
      // vuelta 1 (primera visita: monta la sección y lee sus datos): ninguna entre el clic y el pintado (T10d).
      const ventana = nombre.startsWith("v2") || nombre.endsWith("cobros→inicio");
      const largas = ventana ? m.largas : m.largas.filter((l) => l.inicio < m.ms);
      const cuando = ventana ? "en los 500 ms siguientes al clic" : "entre el clic y el pintado";
      expect(largas, `${nombre}: tareas largas (> 50 ms) ${cuando}`).toEqual([]);
    }

    // Primera visita a Cobros: sí lee (si no, las aserciones de la vuelta no probarían nada).
    const de = (t: string, rutas: string[]) => supabase.filter((s) => s.tramo === t && rutas.includes(s.url)).map((s) => s.url);
    expect(de("v1 inicio→cobros", LECTURAS_COBROS).length, "Cobros no leyó en la primera visita").toBeGreaterThan(0);
    for (const t of ["v1 auditoria→cobros", "v2 inicio→cobros", "v2 auditoria→cobros"]) {
      expect(de(t, LECTURAS_COBROS), `${t}: Cobros releyó al volver`).toEqual([]);
    }
    for (const t of ["v1 cobros→inicio", "v2 cobros→inicio"]) {
      expect(de(t, LECTURAS_INICIO), `${t}: Inicio releyó al volver`).toEqual([]);
    }
  });

  test("GOZS-1581 (T10g): datos con la forma de gozster-dev y CPU 4×, clic real, Inicio → Cobros → Auditoría → Cobros → Inicio 3 veces con 1,2 s de reposo: h1 mediana < 30 ms y ninguno > 40 ms, sin tareas largas, processing < 16 ms y 0 _rsc", async ({
    page,
  }) => {
    // T08d midió en `gozster-dev` (clic real): h1 a 40–66 ms, tareas largas de 118–293 ms en 9 de 12 cambios
    // y `processing` de 39–44 ms al entrar o salir del Inicio. Con 2× y el historial de 3 filas el stub no lo
    // reproducía; con el historial de 80 filas de `gozster-dev` y la CPU a un cuarto, sí.
    test.setTimeout(180_000);
    const rsc: string[] = [];
    page.on("request", (req) => {
      if (esRsc(req)) rsc.push(req.url());
    });
    await prepararStudio(page, "light", { auditoriaFormaDev: true });
    await abrirStudio(page, "/studio");
    await expect(page.getByTestId("alumnos-directory")).toBeVisible();
    await page.waitForLoadState("networkidle");
    await esperarOcio(page);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await instalarCronometro(page);

    const inicio = nav(page).getByRole("link", { name: "Inicio", exact: true });
    const cobros = nav(page).getByTestId("sidebar-cobros-link");
    const auditoria = nav(page).getByTestId("sidebar-auditoria-link");
    const recorrido = [
      { nombre: "inicio→cobros", enlace: cobros, h1: /^Cobros$/ },
      { nombre: "cobros→auditoria", enlace: auditoria, h1: /^Historial de cambios$/ },
      { nombre: "auditoria→cobros", enlace: cobros, h1: /^Cobros$/ },
      { nombre: "cobros→inicio", enlace: inicio, h1: /^Hola/ },
    ];
    const resultados: { nombre: string; m: Medida }[] = [];
    for (let vuelta = 1; vuelta <= 3; vuelta++) {
      for (const p of recorrido) {
        // Reposo de 1,2 s antes de cada clic, como el dogfood (el Gherkin lo fija; no espera un estado).
        // Clic real (eventos confiables) como el de una persona: el puntero llega a la pestaña, reposa 1,2 s y
        // aprieta. `locator.click()` mueve el puntero y aprieta en el mismo instante, y así el `pointerover` y el
        // `:hover` de la pestaña caían adentro del clic medido.
        await p.enlace.hover();
        await page.waitForTimeout(1_200); // harness-allow: el Gherkin de GOZS-1581 fija 1,2 s de reposo antes de cada clic.
        await page.mouse.down();
        await page.mouse.up();
        const m = await medida(page);
        await expect(h1Visible(page)).toHaveText(p.h1);
        resultados.push({ nombre: `v${vuelta} ${p.nombre}`, m });
      }
    }
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    // El historial pintó las filas de `gozster-dev` (si no, la prueba no prueba nada).
    await auditoria.click();
    await expect(page.getByTestId("auditoria-registro").locator("visible=true")).toHaveCount(50);

    const texto = resultados.map(({ nombre, m }) => `${nombre}: ${fmt(m)}`).join(" | ");
    test.info().annotations.push({ type: "medida", description: `CPU 4×: ${texto} | _rsc=${rsc.length}` });
    console.log(`[GOZS-1581] CPU 4×, forma gozster-dev: ${texto} | _rsc=${rsc.length}`);
    expect(rsc, "pedidos _rsc (arranque incluido)").toEqual([]);
    // Gherkin (decisión PM 2026-12-16): con CPU 4× el h1 se mide por mediana y tope. El SLO < 30 ms en cada cambio
    // se verifica sin throttling en gozster-dev (T08e, GOZS-1582).
    const ordenados = resultados.map(({ m }) => m.ms).sort((a, b) => a - b);
    const mediana = (ordenados[5]! + ordenados[6]!) / 2;
    expect(mediana, `mediana de click → h1 en los 12 cambios (${texto})`).toBeLessThan(30);
    const fallas = resultados.flatMap(({ nombre, m }) => {
      const dur = (l: { inicio: number; fin: number }) => l.fin - l.inicio;
      // Vueltas 2 y 3 (secciones ya visitadas): ninguna tarea larga en los 500 ms. Vuelta 1 (primera visita a Cobros
      // y Auditoría y la llegada de sus datos): ninguna entre el clic y el pintado, y ninguna de más de 100 ms después.
      const largas = nombre.startsWith("v1")
        ? m.largas.filter((l) => l.inicio < m.ms || dur(l) > 100)
        : m.largas;
      return [
        ...(m.ms <= 40 ? [] : [`${nombre}: h1 a ${m.ms.toFixed(1)} ms (> 40)`]),
        ...(largas.length === 0 ? [] : [`${nombre}: tarea(s) larga(s) ${largas.map((l) => `${l.inicio.toFixed(0)}..${l.fin.toFixed(0)}`).join(",")}`]),
        ...(m.processing < 16 ? [] : [`${nombre}: processing ${m.processing.toFixed(1)} ms (≥ 16)`]),
      ];
    });
    expect(fallas, `12 cambios con CPU 4× (${texto})`).toEqual([]);
  });

  test("hover 300 ms y clic (como un usuario): retraso de entrada < 16 ms en cada cambio, también justo después del anterior", async ({
    page,
  }) => {
    await prepararStudio(page, "light");
    await abrirStudio(page, "/studio");
    await expect(page.getByTestId("alumnos-directory")).toBeVisible();
    await page.waitForLoadState("networkidle");
    await esperarOcio(page);

    const inicio = nav(page).getByRole("link", { name: "Inicio", exact: true });
    const cobros = nav(page).getByTestId("sidebar-cobros-link");
    const auditoria = nav(page).getByTestId("sidebar-auditoria-link");
    // Primera vuelta sin medir: el GIVEN es con las secciones visitadas una vez.
    for (const [enlace, h1] of [[cobros, /^Cobros$/], [auditoria, /^Historial de cambios$/], [inicio, /^Hola/]] as const) {
      await enlace.click();
      await expect(h1Visible(page)).toHaveText(h1);
    }
    await page.waitForLoadState("networkidle");
    await esperarOcio(page);
    await instalarCronometro(page);

    const recorrido = [
      { nombre: "inicio→cobros", enlace: cobros, h1: /^Cobros$/ },
      { nombre: "cobros→auditoria", enlace: auditoria, h1: /^Historial de cambios$/ },
      { nombre: "auditoria→cobros", enlace: cobros, h1: /^Cobros$/ },
      { nombre: "cobros→inicio", enlace: inicio, h1: /^Hola/ },
    ];
    for (const p of recorrido) {
      // El puntero llega a la pestaña apenas se ve la sección anterior (sin esperar a que el hilo
      // principal quede libre) y el clic sale 300 ms después: si el cambio anterior dejó trabajo
      // pendiente, ese trabajo retrasa este clic (lo que T08c midió en `tabs-4-hover.json`).
      await p.enlace.hover();
      await page.waitForTimeout(300); // harness-allow: el Gherkin fija 300 ms de hover antes del clic; no espera un estado.
      await page.mouse.down();
      await page.mouse.up();
      await expect(h1Visible(page)).toHaveText(p.h1);
    }
    const medidas: { nombre: string; m: Medida }[] = [];
    for (const [i, p] of recorrido.entries()) medidas.push({ nombre: p.nombre, m: await medida(page, i) });
    const texto = medidas.map(({ nombre, m }) => `${nombre}: ${fmt(m)}`).join(" | ");
    test.info().annotations.push({ type: "medida", description: texto });
    console.log(`[GOZS-1572] hover y clic: ${texto}`);
    for (const { nombre, m } of medidas) {
      expect(m.retraso, `${nombre}: retraso de entrada del clic (processingStart − startTime)`).toBeLessThan(16);
      // GOZS-1572 (QA ronda 1) y GOZS-1571: el mismo criterio que el recorrido principal en los cuatro cambios.
      expect(m.ms, `${nombre}: click → h1 nuevo visible (< 30 ms)`).toBeLessThan(30);
      expect(m.largas, `${nombre}: tareas largas (> 50 ms) en los 500 ms siguientes al clic`).toEqual([]);
    }
  });

  test("trampa GOZS-1572: después del clic, las secciones no se vuelven a renderizar (JS sumado de 4 cambios < 130 ms en los 500 ms siguientes a cada clic, CPU 2×)", async ({
    page,
  }) => {
    // T08c vio en `gozster-dev` una tarea de 87–249 ms que arrancaba ~60–90 ms después del clic: Next
    // aplica el `pushState` a `usePathname`/`useSearchParams`/`useRouter` y eso re-renderizaba Cobros e
    // Inicio enteros (visibles u ocultos en `<Activity>`). En esta máquina ese trabajo se parte en
    // porciones de 5 ms y no llega a "tarea larga", así que se mide el JS del hilo principal (CDP
    // `ScriptDuration`) con la CPU a la mitad, como la del dogfood, sumado en los 4 cambios.
    await prepararStudio(page, "light");
    await abrirStudio(page, "/studio");
    await expect(page.getByTestId("alumnos-directory")).toBeVisible();
    await page.waitForLoadState("networkidle");
    const inicio = nav(page).getByRole("link", { name: "Inicio", exact: true });
    const cobros = nav(page).getByTestId("sidebar-cobros-link");
    const auditoria = nav(page).getByTestId("sidebar-auditoria-link");
    // GIVEN: secciones visitadas una vez.
    for (const [enlace, h1] of [[cobros, /^Cobros$/], [auditoria, /^Historial de cambios$/], [cobros, /^Cobros$/], [inicio, /^Hola/]] as const) {
      await enlace.click();
      await expect(h1Visible(page)).toHaveText(h1);
      await page.waitForLoadState("networkidle");
    }
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Performance.enable");
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 2 });
    const jsMs = async () => {
      const { metrics } = await cdp.send("Performance.getMetrics");
      return (metrics.find((x) => x.name === "ScriptDuration")?.value ?? 0) * 1000;
    };
    const recorrido = [
      { nombre: "inicio→cobros", enlace: cobros, h1: /^Cobros$/ },
      { nombre: "cobros→auditoria", enlace: auditoria, h1: /^Historial de cambios$/ },
      { nombre: "auditoria→cobros", enlace: cobros, h1: /^Cobros$/ },
      { nombre: "cobros→inicio", enlace: inicio, h1: /^Hola/ },
    ];
    const medidas: { nombre: string; js: number }[] = [];
    for (const p of recorrido) {
      await esperarOcio(page);
      const antes = await jsMs();
      await p.enlace.click();
      await expect(h1Visible(page)).toHaveText(p.h1);
      await page.evaluate(() => new Promise((r) => setTimeout(r, 500))); // harness-allow: la ventana del criterio son 500 ms desde el clic.
      medidas.push({ nombre: p.nombre, js: (await jsMs()) - antes });
    }
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    const texto = medidas.map((m) => `${m.nombre}: ${m.js.toFixed(0)} ms`).join(" | ");
    test.info().annotations.push({ type: "medida", description: `JS en 500 ms (CPU 2×): ${texto}` });
    console.log(`[GOZS-1572] JS en 500 ms tras el clic (CPU 2×): ${texto}`);
    // GOZS-1572 (QA ronda 1): se compara la suma de los 4 cambios, no el máximo por cambio: un cambio suelto
    // tiene ±20 ms de ruido y la base podía pasar 3 de 4. Suma medida: base 194–296 ms, arreglo 64–91 ms.
    const total = medidas.reduce((acc, m) => acc + m.js, 0);
    expect(total, `JS del hilo principal en los 500 ms siguientes a cada clic, sumado (${texto})`).toBeLessThan(130);
  });

  test("trampa GOZS-1571: Cobros → Inicio 4 veces con clic real, suma de click → h1 < 100 ms (promedio < 25) y sin tareas largas en 500 ms", async ({
    page,
  }) => {
    // Un cambio suelto tiene ±5–10 ms de ruido en esta máquina; la suma de 4 separa la base del arreglo. Con
    // las 40 filas montadas (base `bc473a48`) el navegador rehace su layout en cada vuelta: 30–44 ms por
    // vuelta (suma ≥ 120). Con el directorio en tramos de 10: 17–24 ms.
    await prepararStudio(page, "light");
    await abrirStudio(page, "/studio");
    await expect(page.getByTestId("alumnos-directory")).toBeVisible();
    await page.waitForLoadState("networkidle");
    const inicio = nav(page).getByRole("link", { name: "Inicio", exact: true });
    const cobros = nav(page).getByTestId("sidebar-cobros-link");
    // GIVEN: Inicio y Cobros ya visitados.
    await cobros.click();
    await expect(h1Visible(page)).toHaveText(/^Cobros$/);
    await page.waitForLoadState("networkidle");
    await esperarOcio(page);
    await instalarCronometro(page);
    const medidas: Medida[] = [];
    for (let i = 0; i < 4; i++) {
      await inicio.click();
      medidas.push(await medida(page));
      await expect(h1Visible(page)).toHaveText(/^Hola/);
      await cobros.click();
      await medida(page);
      await expect(h1Visible(page)).toHaveText(/^Cobros$/);
      await page.waitForLoadState("networkidle");
      await esperarOcio(page);
    }
    const texto = medidas.map(fmt).join(" | ");
    test.info().annotations.push({ type: "medida", description: `Cobros → Inicio ×4: ${texto}` });
    console.log(`[GOZS-1571] Cobros → Inicio ×4 (clic real): ${texto}`);
    const total = medidas.reduce((acc, m) => acc + m.ms, 0);
    expect(total, `suma de click → h1 del Inicio en 4 vueltas (${texto})`).toBeLessThan(100);
    for (const m of medidas) expect(m.largas, "tareas largas (> 50 ms) en los 500 ms siguientes al clic").toEqual([]);
  });

  test("primera visita a Cobros con /studio recién abierto: el armazón (h1 y estructura) se pinta < 30 ms aunque los datos sigan cargando", async ({
    page,
  }) => {
    await prepararStudio(page, "light");
    // Los pagos tardan: el armazón no puede esperarlos.
    let soltarPagos: () => void = () => {};
    const pagosRetenidos = new Promise<void>((r) => (soltarPagos = r));
    await page.route("**/rest/v1/rpc/vista_pagos*", async (route) => {
      await pagosRetenidos;
      await route.fallback();
    });
    await abrirStudio(page, "/studio");
    await expect(page.getByTestId("alumnos-directory")).toBeVisible();
    await esperarOcio(page);
    await instalarCronometro(page);

    await nav(page).getByTestId("sidebar-cobros-link").click();
    const m = await medida(page);
    await expect(h1Visible(page)).toHaveText(/^Cobros$/);
    // GOZS-1581: Cobros y Auditoría quedan montadas y ocultas desde el ocio del arranque: el armazón visible es el de Cobros.
    await expect(page.getByTestId("seccion-armazon-cargando").locator("visible=true")).toBeVisible();
    await expect(page.getByTestId("cobros-kpis")).toHaveCount(0);
    test.info().annotations.push({ type: "medida", description: `Inicio -> Cobros (1.ª vez, datos pendientes): ${m.ms.toFixed(1)} ms` });
    expect(m.ms).toBeLessThan(30);
    expect(m.largas).toEqual([]);

    soltarPagos();
    await expect(page.getByTestId("cobros-kpis")).toBeVisible();
  });

  test("al volver, la sección conserva su scroll", async ({ page }) => {
    await prepararStudio(page, "light");
    await page.setViewportSize({ width: 1440, height: 500 });
    await abrirStudio(page, "/studio");
    await expect(page.getByTestId("alumnos-directory")).toBeVisible();
    await esperarOcio(page);
    const alto = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
    expect(alto, "el Inicio tiene que tener scroll a este alto (si no, la prueba no prueba nada)").toBeGreaterThanOrEqual(80);
    const y = Math.min(200, alto);
    await page.evaluate((top) => window.scrollTo({ top }), y);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(y);

    await nav(page).getByTestId("sidebar-cobros-link").click();
    await expect(h1Visible(page)).toHaveText(/^Cobros$/);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);

    await nav(page).getByRole("link", { name: "Inicio", exact: true }).click();
    await expect(h1Visible(page)).toHaveText(/^Hola/);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(y);
  });

  test("al volver, cada sección conserva sus filtros (Gherkin 3): no se remonta", async ({ page }) => {
    await prepararStudio(page, "light");
    await abrirStudio(page, "/studio");
    const directorio = page.getByTestId("alumnos-directory");
    await expect(directorio).toBeVisible();
    await esperarOcio(page);

    // Trampa: el buscador del directorio es estado local de `CoachStudioView` (useState). Si Inicio se
    // remontara al volver, el texto volvería vacío.
    const buscadorInicio = directorio.getByLabel("Buscar alumno").locator("visible=true").first();
    await buscadorInicio.fill("zzqa-inicio");
    await nav(page).getByTestId("sidebar-cobros-link").click();
    await expect(h1Visible(page)).toHaveText(/^Cobros$/);
    // El de Cobros vive en `useCobrosStore`; se verifica igual porque es el filtro visible de la sección.
    const buscadorCobros = page.getByTestId("cobros-search-input").locator("visible=true").first();
    await buscadorCobros.fill("zzqa-cobros");

    await nav(page).getByTestId("sidebar-auditoria-link").click();
    await expect(h1Visible(page)).toHaveText(/^Historial de cambios$/);

    await nav(page).getByTestId("sidebar-cobros-link").click();
    await expect(h1Visible(page)).toHaveText(/^Cobros$/);
    await expect(page.getByTestId("cobros-search-input").locator("visible=true").first()).toHaveValue("zzqa-cobros");

    await nav(page).getByRole("link", { name: "Inicio", exact: true }).click();
    await expect(h1Visible(page)).toHaveText(/^Hola/);
    await expect(directorio.getByLabel("Buscar alumno").locator("visible=true").first()).toHaveValue("zzqa-inicio");
  });

  test("GOZS-1571: el directorio monta 10 filas y, al recorrerlo, muestra los mismos alumnos en el mismo orden que la base; ordenar abarca todo lo cargado", async ({
    page,
  }) => {
    // La primera página del directorio llega en `sync_studio` (bloque `directorio_p1`) o, si no, de `vista_alumnos`.
    type Pagina = { filas: { nombre_completo: string }[] };
    const paginas: Pagina[] = [];
    const buscarPagina = (v: unknown): Pagina | null => {
      if (!v || typeof v !== "object") return null;
      const o = v as Record<string, unknown>;
      if (o.directorio_p1) return o.directorio_p1 as Pagina;
      for (const hijo of Object.values(o)) {
        const p = buscarPagina(hijo);
        if (p) return p;
      }
      return null;
    };
    page.on("response", async (res) => {
      const u = res.url();
      if (!res.ok()) return;
      if (u.includes("/rest/v1/rpc/sync_studio")) {
        const p = buscarPagina(await res.json());
        if (p) paginas.push(p);
      } else if (u.includes("/rest/v1/rpc/vista_alumnos")) paginas.push(await res.json());
    });
    await prepararStudio(page, "light");
    await abrirStudio(page, "/studio");
    const directorio = page.getByTestId("alumnos-directory");
    await expect(directorio).toBeVisible();
    await page.waitForLoadState("networkidle");
    const nombres = () => directorio.locator("tbody tr .s-persona__nombre").allTextContents();
    const filas = directorio.locator("tbody tr");
    // Al volver al Inicio el navegador rehace el layout de lo montado: solo el primer tramo.
    await expect(filas).toHaveCount(10);

    // Orden de referencia: lo que devolvió la base (40 alumnos, una sola página de 50).
    const referencia = paginas.at(-1)?.filas.map((f) => f.nombre_completo);
    expect(referencia, "el Inicio leyó el directorio de la base").toHaveLength(40);

    // Recorrer la lista hasta el final: el sentinela suma tramos al entrar en pantalla.
    await expect(async () => {
      const mas = page.getByTestId("directorio-mas-alumnos");
      if (await mas.count()) await mas.scrollIntoViewIfNeeded();
      await expect(filas).toHaveCount(40, { timeout: 1_000 });
    }).toPass();
    const recorridos = await nombres();
    expect(new Set(recorridos).size, "sin filas repetidas").toBe(40);
    // Los mismos alumnos y en el mismo orden que devuelve la base.
    expect(recorridos).toEqual(referencia);

    // Ordenar por «Alumno» (descendente) ordena los 40, no solo un tramo.
    await page.evaluate(() => window.scrollTo({ top: 0 }));
    const orden = directorio.locator("thead").getByRole("button", { name: /Alumno/ });
    await orden.click();
    await orden.click();
    await expect(directorio.locator("thead [aria-sort]")).toHaveAttribute("aria-sort", "descending");
    await expect.poll(nombres).toEqual([...recorridos].reverse());
  });

  test("Inicio → Rutinas sin precalentado: h1 de Rutinas < 30 ms y 0 _rsc", async ({ page }) => {
    const rsc: string[] = [];
    page.on("request", (req) => {
      if (esRsc(req)) rsc.push(req.url());
    });
    await prepararStudio(page, "light");
    await abrirStudio(page, "/studio");
    await expect(page.getByTestId("alumnos-directory")).toBeVisible();
    await esperarOcio(page);
    await instalarCronometro(page);

    const rutinas = nav(page).getByRole("link", { name: "Rutinas", exact: true });
    await rutinas.click();
    const m = await medida(page);
    await page.waitForURL("**/studio/rutinas");
    await expect(h1Visible(page)).toContainText(/rutinas/i);
    test.info().annotations.push({ type: "medida", description: `Inicio -> Rutinas: ${m.ms.toFixed(1)} ms, _rsc=${rsc.length}` });

    expect(rsc).toEqual([]);
    expect(m.ms).toBeLessThan(30);
  });
});
