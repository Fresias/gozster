import { expect, test, type Locator, type Page } from "@playwright/test";
import { abrirStudio, prepararStudio } from "./helpers/studio-v3";

// GOZS-1299: con Studio ya cargado, cada cambio de sección dispara UNA ViewTransition y no repite
// ningún pedido del dataset (el layout lo trajo una vez). El stub anota toda petición a PostgREST
// (`/__peticiones`), las del servidor de Next y las del navegador.

const STUB_URL = process.env.E2E_STUB_URL || `http://localhost:${process.env.STUB_PORT || 54321}`;

/** Lecturas del dataset de Studio (`fetchLiveDatasetFromSupabase`, estancados y el árbol de rutinas). */
const DEL_DATASET = [
  "/rest/v1/perfiles",
  "/rest/v1/planes_entrenamiento",
  "/rest/v1/dias_rutina",
  "/rest/v1/ejercicios",
  "/rest/v1/alumno_actividades",
  "/rest/v1/contrataciones",
  "/rest/v1/planes_membresia",
  "/rest/v1/cobros",
  "/rest/v1/v_estado_alumno",
  "/rest/v1/planes_compartidos",
  "/rest/v1/rpc/obtener_alumnos_estancados",
  "/rest/v1/rpc/listar_entrenadores_staff",
  // ADR-007 y GOZS-1658: el arranque y la lista de rutinas, que reemplazaron a varias de las de arriba.
  "/rest/v1/rpc/sync_studio",
  "/rest/v1/rpc/vista_planes_rutinas",
];

type Peticion = { method: string; path: string; query: string };

/**
 * La verificación de rol del proxy (y de `resolverRolStudio` sin rol en el JWT) lee `perfiles.rol` del
 * propio coach en cada pedido al servidor; existía antes de GOZS-1299 y no es una lectura del dataset.
 */
const esChequeoDeRol = (p: Peticion) => p.path === "/rest/v1/perfiles" && p.query.startsWith("?select=rol&id=eq.");
const esDelDataset = (p: Peticion) => DEL_DATASET.includes(p.path) && !esChequeoDeRol(p);

async function peticiones(page: Page): Promise<Peticion[]> {
  const res = await page.request.get(`${STUB_URL}/__peticiones`);
  return ((await res.json()) as { peticiones: Peticion[] }).peticiones;
}

async function registrarTransiciones(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __vt: Array<{ terminada: boolean }> };
    w.__vt = [];
    const original = document.startViewTransition?.bind(document);
    if (!original) return;
    (document as unknown as { startViewTransition: unknown }).startViewTransition = (arg: unknown) => {
      const vt = original(arg as never);
      const reg = { terminada: false };
      w.__vt.push(reg);
      vt.finished.finally(() => {
        reg.terminada = true;
      });
      return vt;
    };
  });
}

type Medida = {
  seccion: string;
  transiciones: number;
  pedidosDataset: string[];
  chequeosDeRol: number;
  pedidosRest: number;
  msHastaContenido: number;
};

async function irA(page: Page, enlace: string, contenido: Locator): Promise<Medida> {
  await page.request.delete(`${STUB_URL}/__peticiones`);
  await page.evaluate(() => {
    (window as unknown as { __vt: unknown[] }).__vt = [];
  });
  const t0 = Date.now();
  await page.getByRole("navigation", { name: "Navegación Coach Studio" }).getByRole("link", { name: enlace, exact: true }).click();
  await expect(contenido).toBeVisible({ timeout: 30_000 });
  const msHastaContenido = Date.now() - t0;
  // Se espera a que terminen las transiciones disparadas (la del esqueleto, si la hubiera, encadena otra).
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __vt: Array<{ terminada: boolean }> }).__vt.every((v) => v.terminada)))
    .toBe(true);
  const transiciones = await page.evaluate(() => (window as unknown as { __vt: unknown[] }).__vt.length);
  const todas = await peticiones(page);
  return {
    seccion: enlace,
    transiciones,
    pedidosDataset: todas.filter(esDelDataset).map((p) => `${p.path}${p.query}`),
    chequeosDeRol: todas.filter(esChequeoDeRol).length,
    pedidosRest: todas.length,
    msHastaContenido,
  };
}

test.describe("GOZS-1299 · Studio: datos una sola vez, una transición por cambio de sección", () => {
  test("Inicio → Rutinas → Métricas → Agenda → Inicio → Rutinas: a lo sumo 1 ViewTransition y nada del dataset se pide dos veces", async ({ page }) => {
    await registrarTransiciones(page);
    await prepararStudio(page, "light");
    await page.request.delete(`${STUB_URL}/__peticiones`);
    await abrirStudio(page, "/studio");
    const directorio = page.getByTestId("alumnos-directory");
    await expect(directorio).toBeVisible({ timeout: 45_000 });
    await page.waitForLoadState("networkidle");
    const cargaInicial = (await peticiones(page)).filter(esDelDataset).length;

    const main = page.locator("main");
    const medidas: Medida[] = [];
    // GOZS-1658: la lista de rutinas no viene en el arranque; se pide una sola vez, al entrar por primera vez.
    const rutinas = main.getByRole("heading", { level: 1, name: "Rutinas" });
    const LISTA_RUTINAS = "/rest/v1/rpc/vista_planes_rutinas";
    const primera = await irA(page, "Rutinas", rutinas);
    expect(primera.transiciones, "Rutinas: transiciones").toBe(0);
    await expect(page.getByTestId("rutina-acciones-btn").first()).toBeVisible();
    const alEntrar = (await peticiones(page)).filter(esDelDataset).map((p) => p.path);
    expect(alEntrar.filter((p) => p === LISTA_RUTINAS)).toHaveLength(1);
    expect(alEntrar.filter((p) => p === "/rest/v1/rpc/sync_studio")).toEqual([]);
    medidas.push(await irA(page, "Métricas", main.getByRole("heading", { level: 1, name: /Métricas/ })));
    medidas.push(await irA(page, "Agenda", main.getByTestId("class-agenda")));
    medidas.push(await irA(page, "Inicio", directorio));
    medidas.push(await irA(page, "Rutinas", rutinas));

    // Evidencia para el PR (antes/después en las mismas condiciones).
    console.log(`GOZS-1299 medicion ${JSON.stringify({ cargaInicialPedidosDataset: cargaInicial, medidas })}`);
    test.info().annotations.push({ type: "medicion", description: JSON.stringify({ cargaInicial, medidas }) });

    // GOZS-1567 (ADR-007 T10d): entre secciones cliente (Inicio, Agenda, Rutinas) el cambio se pinta en el cuadro
    // del clic, sin transición; hacia y desde Métricas pasa por el router de Next y anima una vez.
    const TRANSICIONES: Record<string, number> = { Métricas: 1, Agenda: 1, Inicio: 0, Rutinas: 0 };
    for (const m of medidas) {
      expect(m.transiciones, `${m.seccion}: transiciones`).toBe(TRANSICIONES[m.seccion]);
      expect(m.pedidosDataset, `${m.seccion}: pedidos del dataset`).toEqual([]);
    }
  });

  test("las secciones con datos propios (Ranking, Cobros, Documentación, Historial) también cambian con 1 ViewTransition", async ({ page }) => {
    await registrarTransiciones(page);
    await prepararStudio(page, "light");
    await abrirStudio(page, "/studio");
    const main = page.locator("main");
    await expect(page.getByTestId("alumnos-directory")).toBeVisible({ timeout: 45_000 });

    // Estas secciones siguen leyendo lo suyo al entrar (cobros, clases, PRs, auditoría): no es el dataset.
    const medidas: Medida[] = [];
    medidas.push(await irA(page, "Ranking", main.getByRole("heading", { level: 1, name: "Ranking" })));
    medidas.push(await irA(page, "Cobros", main.getByTestId("cobros-panel")));
    medidas.push(await irA(page, "Documentación", main.getByRole("heading", { level: 1, name: "Documentación" })));
    medidas.push(await irA(page, "Historial de cambios", main.getByRole("heading", { level: 1, name: "Historial de cambios" })));
    medidas.push(await irA(page, "Inicio", page.getByTestId("alumnos-directory")));
    console.log(`GOZS-1299 medicion-otras ${JSON.stringify(medidas)}`);

    // GOZS-1567 (ADR-007 T10d): Historial → Inicio es un cambio entre secciones cliente; se pinta en el
    // mismo cuadro del clic, sin transición de vista. El resto pasa por el router de Next y anima una vez.
    for (const m of medidas) expect(m.transiciones, `${m.seccion}: transiciones`).toBe(m.seccion === "Inicio" ? 0 : 1);
    // Volver a Inicio no repite el dataset.
    expect(medidas.at(-1)!.pedidosDataset).toEqual([]);
  });
});
