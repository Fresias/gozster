import { expect, test, type Page, type Request } from "@playwright/test";
import { abrirStudio, prepararStudio } from "./helpers/studio-v3";

/**
 * GOZS-1421 · Inicio → Rutinas con la precarga por intención.
 *
 * Sin el árbol de la ruta en la caché, `prefetch({ kind: "full" })` hacía dos viajes en fila (`_tree` y
 * después la página); un clic que llegaba en el medio pedía la página otra vez (el «tercer RSC sin
 * prefetch») y la URL esperaba igual a la precarga. Con el árbol precalentado, la intención es un viaje
 * y el clic la reusa: después de señalar Rutinas sale un único RSC de la ruta.
 *
 * Cada viaje RSC tarda 400 ms (latencia de gozster-dev): así el clic llega con la precarga en vuelo.
 *
 * GOZS-1444 (`partialPrefetching`): el precalentado trae el árbol (`_tree`) y la cáscara de la ruta (App
 * Shell, `next-router-prefetch: 3`; antes `1`). Rutinas no trae datos del servidor, así que la cáscara es
 * la página entera: señalar y hacer clic ya no piden nada. Lo que se cuida es lo mismo: a lo sumo un RSC
 * de la ruta después de señalarla, ninguno de `_tree` y ninguno repetido por el clic.
 */

const LATENCIA_MS = 400;

const esRscRutinas = (r: Request) => r.url().includes("/studio/rutinas") && Boolean(r.headers()["rsc"]);
/** Segunda petición del precalentado (`prefetch` por defecto): la cáscara, después del `_tree`. */
const esCascaraPrecalentada = (r: Request) =>
  esRscRutinas(r) && r.headers()["next-router-prefetch"] !== undefined && !r.headers()["next-router-segment-prefetch"];
const esArbol = (r: Request) => r.headers()["next-router-segment-prefetch"] === "/_tree";

async function abrirInicioPrecalentado(page: Page): Promise<Request[]> {
  await prepararStudio(page);
  const precalentado = page.waitForResponse((res) => esCascaraPrecalentada(res.request()), { timeout: 15_000 });
  await abrirStudio(page, "/studio");
  await precalentado;
  await page.route(/_rsc=/, async (route) => {
    await new Promise((r) => setTimeout(r, LATENCIA_MS)); // harness-allow: latencia de red simulada de gozster-dev (no espera un estado)
    await route.continue();
  });
  const pedidos: Request[] = [];
  page.on("request", (r) => {
    if (esRscRutinas(r)) pedidos.push(r);
  });
  return pedidos;
}

const enlaceRutinas = (page: Page) =>
  page.getByRole("navigation", { name: "Navegación Coach Studio" }).getByRole("link", { name: "Rutinas", exact: true });

const describir = (pedidos: Request[]) =>
  pedidos.map((r) => `${r.url().split("?")[1]} prefetch=${r.headers()["next-router-prefetch"] ?? "-"}`).join(" | ");

test.describe("GOZS-1421 · Inicio → Rutinas reusa la precarga por intención", () => {
  test("señalar y hacer clic con la precarga en vuelo: un solo RSC, sin _tree ni pedido del clic", async ({ page }) => {
    const pedidos = await abrirInicioPrecalentado(page);
    // La intención sale al señalar; con la cáscara ya en la caché no necesita viaje (antes se esperaba uno).
    await enlaceRutinas(page).hover();

    const t0 = Date.now();
    await enlaceRutinas(page).click();
    await page.waitForURL("**/studio/rutinas");
    const ms = Date.now() - t0;

    test.info().annotations.push({ type: "medida", description: `URL a los ${ms} ms del clic; RSC: ${describir(pedidos)}` });
    expect(pedidos.length, describir(pedidos)).toBeLessThanOrEqual(1);
    expect(pedidos.filter(esArbol), describir(pedidos)).toEqual([]);
  });

  test("clic directo: la intención y el clic comparten un solo RSC", async ({ page }) => {
    const pedidos = await abrirInicioPrecalentado(page);

    await enlaceRutinas(page).click();
    await page.waitForURL("**/studio/rutinas");

    test.info().annotations.push({ type: "medida", description: `RSC: ${describir(pedidos)}` });
    expect(pedidos.length, describir(pedidos)).toBeLessThanOrEqual(1);
    expect(pedidos.filter(esArbol), describir(pedidos)).toEqual([]);
  });
});
