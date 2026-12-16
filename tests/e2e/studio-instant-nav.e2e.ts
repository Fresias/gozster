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
 */

import { expect, test, type Page, type Request } from "@playwright/test";
import { abrirStudio, prepararStudio } from "./helpers/studio-v3";

const esRsc = (req: Request) => req.url().includes("_rsc=") || req.headers()["rsc"] === "1";

/** Lecturas propias de cada sección (las que el re-dogfood T08 vio repetirse al volver). */
const LECTURAS_COBROS = ["/rest/v1/rpc/vista_pagos", "/rest/v1/cobros", "/rest/v1/contrataciones"];
const LECTURAS_INICIO = ["/rest/v1/rpc/vista_alumnos", "/rest/v1/rpc/contar_alumnos"];

const nav = (page: Page) => page.getByRole("navigation", { name: "Navegación Coach Studio" });

/**
 * GOZS-1567 (ADR-007 T10d): mide en la página el tiempo entre el clic y el cuadro en que el `main h1`
 * visible ya es el de la sección nueva (no `location.pathname`: T10a la cambiaba a los 11–43 ms y la
 * sección se pintaba a los 143–295 ms). Se mira en cada `requestAnimationFrame`, que corre justo
 * antes de pintar el cuadro. Registra además las tareas largas (> 50 ms) entre el clic y ese cuadro.
 */
async function instalarCronometro(page: Page) {
  await page.evaluate(() => {
    type Larga = { inicio: number; fin: number };
    type Crono = { t0: number; previo: string; ms: number | null; largas: Larga[]; todas: Larga[] };
    const w = window as unknown as { __crono: Crono };
    const todas: Larga[] = [];
    new PerformanceObserver((lista) => {
      for (const e of lista.getEntries()) todas.push({ inicio: e.startTime, fin: e.startTime + e.duration });
    }).observe({ type: "longtask" });
    const h1Visible = () =>
      Array.from(document.querySelectorAll<HTMLElement>("main h1")).find((h) => h.checkVisibility());
    w.__crono = { t0: 0, previo: "", ms: null, largas: [], todas };
    // En `window` y en captura: corre antes que React, cuya raíz en el App Router es `document`.
    window.addEventListener(
      "click",
      () => {
        const c = w.__crono;
        c.t0 = performance.now();
        c.previo = h1Visible()?.textContent ?? "";
        c.ms = null;
        c.largas = [];
        const mirar = () => {
          const h1 = h1Visible();
          if (h1 && h1.textContent !== c.previo) {
            c.ms = performance.now() - c.t0;
            const fin = c.t0 + c.ms;
            c.largas = todas.filter((t) => t.fin > c.t0 && t.inicio < fin);
            return;
          }
          if (performance.now() - c.t0 < 5_000) requestAnimationFrame(mirar);
        };
        requestAnimationFrame(mirar);
      },
      { capture: true },
    );
  });
}

interface Medida {
  ms: number;
  largas: { inicio: number; fin: number }[];
}

async function medida(page: Page): Promise<Medida> {
  // El cronómetro lo cierra el primer cuadro con el h1 nuevo; acá solo se espera a que ese cuadro pase.
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __crono: { ms: number | null } }).__crono.ms))
    .not.toBeNull();
  return page.evaluate(() => {
    const c = (window as unknown as { __crono: Medida }).__crono;
    return { ms: c.ms, largas: c.largas };
  });
}

async function cambiar(page: Page, enlace: ReturnType<Page["getByRole"]>, ruta: string, contenido: string) {
  await enlace.click();
  const m = await medida(page);
  await page.waitForURL(`**${ruta}`);
  await expect(page.getByTestId(contenido)).toBeVisible();
  return m;
}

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
  test("Inicio → Cobros → Auditoría → Cobros → Inicio, dos vueltas: h1 nuevo < 30 ms, sin tareas largas, 0 _rsc y sin relecturas al volver", async ({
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
      medidas.push(`${nombre}: ${m.ms.toFixed(1)} ms, largas=${m.largas.length}`);
    }
    test.info().annotations.push({ type: "medida", description: `${medidas.join(" | ")} | _rsc=${rsc.length}` });

    expect(rsc, "pedidos _rsc (arranque incluido)").toEqual([]);
    for (const { nombre, m } of resultados) {
      // Decisión PM 2026-12-16 (Gherkin 1): la vuelta al Inicio paga el layout nativo del directorio
      // (40 filas), < 50 ms sin tareas largas; bajarla a < 30 ms es GOZS-1571. El resto, < 30 ms.
      const umbral = nombre.endsWith("cobros→inicio") ? 50 : 30;
      expect(m.ms, `${nombre}: click → h1 nuevo visible (< ${umbral} ms)`).toBeLessThan(umbral);
      expect(m.largas, `${nombre}: tareas largas entre el clic y el pintado`).toEqual([]);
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
    await expect(page.getByTestId("seccion-armazon-cargando")).toBeVisible();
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
