/**
 * ADR-007 T10a (GOZS-1559) — Cambio de pestaña en Coach Studio: < 30 ms y 0 `_rsc`.
 *
 * Endurece el spec de T03 (GOZS-1540), que solo cubría Inicio → Rutinas después de esperar el
 * precalentado `_rsc` de la cáscara y con un umbral de 500 ms (dejaba pasar lo que falló en el
 * re-dogfood T08). Ahora, contra `tests/e2e/supabase-stub.mjs`, sin esperar ningún precalentado:
 *   - Inicio → Cobros → Auditoría → Cobros → Inicio: `location.pathname` cambia < 30 ms después de cada
 *     clic (medido en la página, desde el `click` en captura hasta el cambio de pathname).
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

/** Mide en la página el tiempo entre el clic (captura) y el cambio de `location.pathname`. */
async function instalarCronometro(page: Page) {
  await page.evaluate(() => {
    type Crono = { t0: number; desde: string; ms: number | null };
    const w = window as unknown as { __crono: Crono };
    w.__crono = { t0: 0, desde: location.pathname, ms: null };
    const mirar = () => {
      const c = w.__crono;
      if (c.ms === null && location.pathname !== c.desde) c.ms = performance.now() - c.t0;
    };
    for (const metodo of ["pushState", "replaceState"] as const) {
      const original = history[metodo].bind(history);
      history[metodo] = (...args: Parameters<History["pushState"]>) => {
        const r = original(...args);
        mirar();
        return r;
      };
    }
    // En `window` y en captura: corre antes que React, cuya raíz en el App Router es `document`.
    window.addEventListener(
      "click",
      () => {
        w.__crono.t0 = performance.now();
        w.__crono.desde = location.pathname;
        w.__crono.ms = null;
        // Respaldo por si el cambio no pasa por history (no debería): un sondeo por tarea.
        const sondear = () => {
          mirar();
          if (w.__crono.ms === null && performance.now() - w.__crono.t0 < 5_000) setTimeout(sondear, 0);
        };
        setTimeout(sondear, 0);
      },
      { capture: true },
    );
  });
}

async function cambiar(page: Page, enlace: ReturnType<Page["getByRole"]>, ruta: string, contenido: string) {
  await enlace.click();
  await page.waitForURL(`**${ruta}`);
  await expect(page.getByTestId(contenido)).toBeVisible();
  const ms = await page.evaluate(() => (window as unknown as { __crono: { ms: number | null } }).__crono.ms);
  return ms ?? Infinity;
}

test.describe("ADR-007 T10a · Cambio de pestaña en Coach Studio (< 30 ms, 0 _rsc)", () => {
  test("Inicio → Cobros → Auditoría → Cobros → Inicio: < 30 ms por cambio, 0 _rsc y sin relecturas al volver", async ({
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
    // Arranque en idle: termina la ráfaga de arranque sin esperar ningún precalentado en particular.
    await page.waitForLoadState("networkidle");
    await instalarCronometro(page);

    const inicio = nav(page).getByRole("link", { name: "Inicio", exact: true });
    const cobros = nav(page).getByTestId("sidebar-cobros-link");
    const auditoria = nav(page).getByTestId("sidebar-auditoria-link");

    const pasos = [
      { nombre: "inicio→cobros", enlace: cobros, ruta: "/studio/cobros", contenido: "cobros-kpis" },
      { nombre: "cobros→auditoria", enlace: auditoria, ruta: "/studio/auditoria", contenido: "auditoria-cambios-panel" },
      { nombre: "auditoria→cobros", enlace: cobros, ruta: "/studio/cobros", contenido: "cobros-kpis" },
      { nombre: "cobros→inicio", enlace: inicio, ruta: "/studio", contenido: "alumnos-directory" },
    ];
    const medidas: string[] = [];
    const tiempos: number[] = [];
    for (const p of pasos) {
      tramo = p.nombre;
      const ms = await cambiar(page, p.enlace, p.ruta, p.contenido);
      // La sección termina sus lecturas antes del próximo clic: así se atribuye cada lectura a su tramo.
      await page.waitForLoadState("networkidle");
      tiempos.push(ms);
      medidas.push(`${p.nombre}: ${ms.toFixed(1)} ms`);
    }
    test.info().annotations.push({ type: "medida", description: `${medidas.join(" | ")} | _rsc=${rsc.length}` });

    expect(rsc, "pedidos _rsc (arranque incluido)").toEqual([]);
    for (const [i, ms] of tiempos.entries()) expect(ms, medidas[i]).toBeLessThan(30);

    // Primera visita a Cobros: sí lee (si no, la aserción de la vuelta no probaría nada).
    const de = (t: string, rutas: string[]) => supabase.filter((s) => s.tramo === t && rutas.includes(s.url)).map((s) => s.url);
    expect(de("inicio→cobros", LECTURAS_COBROS).length, "Cobros no leyó en la primera visita").toBeGreaterThan(0);
    expect(de("auditoria→cobros", LECTURAS_COBROS), "Cobros releyó al volver").toEqual([]);
    expect(de("cobros→inicio", LECTURAS_INICIO), "Inicio releyó al volver").toEqual([]);
  });

  test("Inicio → Rutinas sin precalentado: < 30 ms y 0 _rsc", async ({ page }) => {
    const rsc: string[] = [];
    page.on("request", (req) => {
      if (esRsc(req)) rsc.push(req.url());
    });
    await prepararStudio(page, "light");
    await abrirStudio(page, "/studio");
    await expect(page.getByTestId("alumnos-directory")).toBeVisible();
    await instalarCronometro(page);

    const rutinas = nav(page).getByRole("link", { name: "Rutinas", exact: true });
    await rutinas.click();
    await page.waitForURL("**/studio/rutinas");
    await expect(page.locator("main h1").first()).toContainText(/rutinas/i);
    const ms = await page.evaluate(() => (window as unknown as { __crono: { ms: number | null } }).__crono.ms);
    test.info().annotations.push({ type: "medida", description: `Inicio -> Rutinas: ${ms} ms, _rsc=${rsc.length}` });

    expect(rsc).toEqual([]);
    expect(ms ?? Infinity).toBeLessThan(30);
  });
});
