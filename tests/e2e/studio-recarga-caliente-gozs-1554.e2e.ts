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
 * el contenido de Inicio. Los tiempos (metas < 80 ms y < 100 ms) se registran como anotación; el umbral
 * del test solo corta regresiones groseras porque la máquina que lo corre es compartida.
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
  test("5 recargas calientes de /studio: el esqueleto no se monta y el directorio llega sin esperar a sync_studio", async ({ page }) => {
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
    const tiempos: number[] = [];
    // Lecturas a Supabase de cada recarga además de `sync_studio` (el issue pide medirlas: van a T07).
    let lecturas: string[] = [];
    page.on("request", (req) => {
      const url = new URL(req.url());
      if (url.pathname.startsWith("/rest/v1/")) lecturas.push(url.pathname.replace("/rest/v1/", ""));
    });
    for (let i = 1; i <= 5; i++) {
      lecturas = [];
      await page.reload();
      await expect.poll(() => page.evaluate(() => (window as unknown as { __carga: MedidaCarga }).__carga.directorio)).not.toBeNull();
      const m = await page.evaluate(() => (window as unknown as { __carga: MedidaCarga }).__carga);
      const desdeReact = m.directorio! - (m.reactCargado ?? 0);
      medidas.push(
        `recarga ${i}: esqueleto=${m.esqueleto} react=${m.reactCargado?.toFixed(0)} primerCommit=${m.primerCommit?.toFixed(0)} directorio=${m.directorio!.toFixed(0)} (directorio−react=${desdeReact.toFixed(0)} ms)`,
      );
      expect(m.esqueleto, `recarga ${i}: se montó studio-loading-skeleton`).toBe(false);
      expect(m.reactCargado, `recarga ${i}: no se detectó React`).not.toBeNull();
      tiempos.push(desdeReact);
      await page.waitForLoadState("networkidle");
      medidas.push(`recarga ${i} lecturas: ${[...lecturas].sort().join(", ")}`);
    }
    test.info().annotations.push({ type: "medida", description: medidas.join(" | ") });
    // Desde que React se carga (antes de empezar a hidratar, así que mide de más) hasta el directorio
    // con alumnos. Mediana de las 5: un pico aislado de la máquina no decide, una regresión sí.
    // La meta de producto (< 80 ms) la mide el dogfood en gozster-dev; acá, en una máquina compartida,
    // se registra el valor y solo se corta la regresión grosera (esqueleto ~200 ms + UI a ~330 ms en
    // T06): un umbral de producto fijo sería un test inestable.
    const mediana = [...tiempos].sort((a, b) => a - b)[2]!;
    expect(mediana, medidas.join(" | ")).toBeLessThan(150);
  });

  test("volver a Cobros y a Auditoría: 0 _rsc, sin esqueleto, sin la pestaña anterior", async ({ page }) => {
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
      // Inicio terminó su ráfaga de arranque (widgets, conversaciones): se mide la vuelta, no la
      // contención con esas lecturas.
      await page.waitForLoadState("networkidle");
      const rsc: string[] = [];
      const alPedir = (req: Request) => {
        if (esRsc(req)) rsc.push(req.url());
      };
      page.on("request", alPedir);
      // cacheComponents conserva la sección visitada oculta con <Activity>: al volver, React cambia su
      // visibilidad sin insertar nodos. Por eso se sondea cada cuadro desde el clic con checkVisibility().
      await page.evaluate((contenido) => {
        type Vuelta = { esqueleto: boolean; inicioVisible: boolean; contenido: number | null; t0: number };
        const w = window as unknown as { __vuelta: Vuelta };
        w.__vuelta = { esqueleto: false, inicioVisible: false, contenido: null, t0: 0 };
        const visible = (sel: string) =>
          [...document.querySelectorAll(sel)].some((el) => (el as HTMLElement).checkVisibility());
        document.addEventListener(
          "click",
          () => {
            const v = w.__vuelta;
            v.t0 = performance.now();
            const cuadro = () => {
              if (visible('main [data-testid="studio-loading-skeleton"]')) v.esqueleto = true;
              if (visible(`[data-testid="${contenido}"]`)) {
                v.contenido = performance.now();
                v.inicioVisible = visible('[data-testid="alumnos-directory"]');
                return;
              }
              if (performance.now() - v.t0 < 5_000) requestAnimationFrame(cuadro);
            };
            requestAnimationFrame(cuadro);
          },
          { capture: true, once: true },
        );
      }, d.contenido);

      const enlace = nav.getByTestId(d.testid);
      await enlace.hover();
      await enlace.click();
      await page.waitForURL(d.ruta);
      await expect(page.getByTestId(d.contenido)).toBeVisible();
      await expect(page.getByTestId("alumnos-directory")).toBeHidden();
      // El sondeo va un cuadro detrás de lo que ve Playwright: se espera a que lo registre.
      await expect
        .poll(() => page.evaluate(() => (window as unknown as { __vuelta: { contenido: number | null } }).__vuelta.contenido))
        .not.toBeNull();
      const v = await page.evaluate(
        () => (window as unknown as { __vuelta: { esqueleto: boolean; inicioVisible: boolean; contenido: number | null; t0: number } }).__vuelta,
      );
      const ms = (v.contenido ?? Infinity) - v.t0;
      medidas.push(`${d.ruta}: ${ms.toFixed(0)} ms, _rsc=${rsc.length}, esqueleto=${v.esqueleto}`);
      page.off("request", alPedir);

      expect(rsc, `${d.ruta}: _rsc al volver`).toEqual([]);
      expect(v.esqueleto, `${d.ruta}: esqueleto al volver`).toBe(false);
      expect(v.inicioVisible, `${d.ruta}: seguía Inicio cuando apareció el contenido`).toBe(false);
      // Meta de producto < 100 ms (la mide el dogfood); acá se corta la regresión de ~700 ms de T06.
      expect(ms, `${d.ruta}`).toBeLessThan(250);

      await nav.getByRole("link", { name: "Inicio", exact: true }).click();
      await page.waitForURL("**/studio");
      await expect(page.getByTestId("alumnos-directory")).toBeVisible();
    }
    test.info().annotations.push({ type: "medida", description: medidas.join(" | ") });
  });
});
