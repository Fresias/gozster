/**
 * ADR-007 T06b (GOZS-1554) — Recarga caliente de /studio sin esqueleto y vuelta a Cobros/Auditoría
 * sin `_rsc`, sobre `next start` y `tests/e2e/supabase-stub.mjs`.
 *
 * Escenario 1: con snapshot propio en `gozs-studio-snapshot-v1`, 5 recargas seguidas. Un
 * MutationObserver instalado antes de que llegue el HTML registra si `studio-loading-skeleton` entra
 * al DOM y cuándo aparece el directorio con alumnos. Un hook mínimo de React DevTools marca cuándo
 * se carga React (antes de hidratar) y cada commit, para medir directorio − inicio de hidratación.
 *
 * Escenario 2: después de visitar Cobros y Auditoría, volver a cada una: 0 `_rsc`, sin esqueleto, sin
 * el contenido de Inicio y con el contenido en < 100 ms desde el clic.
 */

import { expect, test, type Page, type Request } from "@playwright/test";
import { abrirStudio, prepararStudio } from "./helpers/studio-v3";

const esRsc = (req: Request) => req.url().includes("_rsc=") || req.headers()["rsc"] === "1";

interface MedidaCarga {
  esqueleto: boolean;
  reactCargado: number | null;
  primerCommit: number | null;
  directorio: number | null;
}

/** Observa el documento desde antes del HTML: esqueleto montado, React cargado, commits y directorio. */
async function instalarObservador(page: Page, nombres: string[]): Promise<void> {
  await page.addInitScript((nombresAlumnos: string[]) => {
    const w = window as unknown as { __carga: MedidaCarga; __REACT_DEVTOOLS_GLOBAL_HOOK__?: unknown };
    const m: MedidaCarga = { esqueleto: false, reactCargado: null, primerCommit: null, directorio: null };
    w.__carga = m;
    // React (también en producción) se anuncia al hook de DevTools al cargarse y avisa cada commit.
    w.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
      supportsFiber: true,
      renderers: new Map(),
      inject() {
        if (m.reactCargado === null) m.reactCargado = performance.now();
        return 1;
      },
      onCommitFiberRoot() {
        if (m.primerCommit === null) m.primerCommit = performance.now();
      },
      onCommitFiberUnmount() {},
      onPostCommitFiberRoot() {},
      checkDCE() {},
    };
    const revisar = () => {
      if (document.querySelector('[data-testid="studio-loading-skeleton"]')) m.esqueleto = true;
      if (m.directorio === null) {
        const dir = document.querySelector('[data-testid="alumnos-directory"]');
        const texto = dir?.textContent ?? "";
        if (nombresAlumnos.some((n) => texto.includes(n))) m.directorio = performance.now();
      }
    };
    new MutationObserver(revisar).observe(document, { subtree: true, childList: true });
  }, nombres);
}

test.describe("ADR-007 T06b (GOZS-1554) · Recarga caliente y vuelta a Cobros/Auditoría", () => {
  test("5 recargas calientes de /studio: el esqueleto no se monta y el directorio llega < 80 ms desde la hidratación", async ({ page }) => {
    const { alumnos } = await prepararStudio(page, "light");
    const nombres = alumnos.map((a) => a.nombre_completo).filter(Boolean);
    await instalarObservador(page, nombres);

    // Carga fría: sin snapshot. Se espera a que `sync_studio` lo guarde en la Cache API.
    await abrirStudio(page, "/studio");
    await expect.poll(() => page.evaluate(() => (window as unknown as { __carga: MedidaCarga }).__carga.directorio)).not.toBeNull();
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const cache = await caches.open("gozs-studio-snapshot-v1");
          return (await cache.keys()).length;
        }),
      )
      .toBe(1);

    const medidas: string[] = [];
    for (let i = 1; i <= 5; i++) {
      await page.reload();
      await expect.poll(() => page.evaluate(() => (window as unknown as { __carga: MedidaCarga }).__carga.directorio)).not.toBeNull();
      const m = await page.evaluate(() => (window as unknown as { __carga: MedidaCarga }).__carga);
      const desdeReact = m.directorio! - (m.reactCargado ?? 0);
      medidas.push(
        `recarga ${i}: esqueleto=${m.esqueleto} react=${m.reactCargado?.toFixed(0)} primerCommit=${m.primerCommit?.toFixed(0)} directorio=${m.directorio!.toFixed(0)} (directorio−react=${desdeReact.toFixed(0)} ms)`,
      );
      expect(m.esqueleto, `recarga ${i}: se montó studio-loading-skeleton`).toBe(false);
      expect(m.reactCargado, `recarga ${i}: no se detectó React`).not.toBeNull();
      // Desde que React se carga (antes de empezar a hidratar) hasta el directorio con alumnos.
      expect(desdeReact, `recarga ${i}`).toBeLessThan(80);
    }
    test.info().annotations.push({ type: "medida", description: medidas.join(" | ") });
  });

  test("volver a Cobros y a Auditoría: 0 _rsc, sin esqueleto, sin la pestaña anterior y < 100 ms", async ({ page }) => {
    await prepararStudio(page, "light");
    await abrirStudio(page, "/studio");
    await expect(page.getByTestId("alumnos-directory")).toBeVisible();

    const nav = page.getByRole("navigation", { name: "Navegación Coach Studio" });
    const destinos = [
      { testid: "sidebar-cobros-link", ruta: "**/studio/cobros", contenido: "cobros-kpis" },
      { testid: "sidebar-auditoria-link", ruta: "**/studio/auditoria", contenido: "auditoria-cambios-panel" },
    ];
    // Primera visita a cada una y vuelta a Inicio.
    for (const d of destinos) {
      await nav.getByTestId(d.testid).click();
      await page.waitForURL(d.ruta);
      await expect(page.getByTestId(d.contenido)).toBeVisible();
      await nav.getByRole("link", { name: "Inicio", exact: true }).click();
      await page.waitForURL("**/studio");
      await expect(page.getByTestId("alumnos-directory")).toBeVisible();
    }

    const medidas: string[] = [];
    for (const d of destinos) {
      const rsc: string[] = [];
      const alPedir = (req: Request) => {
        if (esRsc(req)) rsc.push(req.url());
      };
      page.on("request", alPedir);
      await page.evaluate((contenido) => {
        const w = window as unknown as { __vuelta: { esqueleto: boolean; inicioVisible: boolean; contenido: number | null; t0: number } };
        w.__vuelta = { esqueleto: false, inicioVisible: false, contenido: null, t0: 0 };
        new MutationObserver(() => {
          const v = w.__vuelta;
          if (document.querySelector('main [data-testid="studio-loading-skeleton"]')) v.esqueleto = true;
          if (v.contenido === null && document.querySelector(`[data-testid="${contenido}"]`)) {
            v.contenido = performance.now();
            if (document.querySelector('[data-testid="alumnos-directory"]')) v.inicioVisible = true;
          }
        }).observe(document.body, { subtree: true, childList: true });
        document.addEventListener("click", () => (w.__vuelta.t0 = performance.now()), { capture: true, once: true });
      }, d.contenido);

      const enlace = nav.getByTestId(d.testid);
      await enlace.hover();
      await enlace.click();
      await page.waitForURL(d.ruta);
      await expect(page.getByTestId(d.contenido)).toBeVisible();
      await expect(page.getByTestId("alumnos-directory")).toHaveCount(0);
      const v = await page.evaluate(
        () => (window as unknown as { __vuelta: { esqueleto: boolean; inicioVisible: boolean; contenido: number | null; t0: number } }).__vuelta,
      );
      const ms = (v.contenido ?? Infinity) - v.t0;
      medidas.push(`${d.ruta}: ${ms.toFixed(0)} ms, _rsc=${rsc.length}, esqueleto=${v.esqueleto}`);
      page.off("request", alPedir);

      expect(rsc, `${d.ruta}: _rsc al volver`).toEqual([]);
      expect(v.esqueleto, `${d.ruta}: esqueleto al volver`).toBe(false);
      expect(v.inicioVisible, `${d.ruta}: seguía Inicio cuando apareció el contenido`).toBe(false);
      expect(ms, `${d.ruta}`).toBeLessThan(100);

      await nav.getByRole("link", { name: "Inicio", exact: true }).click();
      await page.waitForURL("**/studio");
      await expect(page.getByTestId("alumnos-directory")).toBeVisible();
    }
    test.info().annotations.push({ type: "medida", description: medidas.join(" | ") });
  });
});
