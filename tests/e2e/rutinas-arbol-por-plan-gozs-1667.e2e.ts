import { expect, test, type Page, type Request } from "@playwright/test";
import { esperarSeccionRevelada } from "./helpers/studio-v3";
import { STUB, abrirRutinaDeAlumna, builder, conectarBd, prepararSesion, publicar, sembrar } from "./helpers/qa-constructor";

// GOZS-1667 · OPT-15 PR-B: entrar a Rutinas trae la lista con conteos (`rpc/vista_planes_rutinas`) y ningún
// árbol; abrir una rutina pide el árbol de ese plan una vez, y reabrirla sin cambios no pide nada.

function contarPedidos(page: Page) {
  const dias: string[] = [];
  const lista: string[] = [];
  page.on("request", (r: Request) => {
    const url = r.url();
    if (url.includes("/rest/v1/dias_rutina")) dias.push(decodeURIComponent(url));
    if (url.includes("/rest/v1/rpc/vista_planes_rutinas")) lista.push(url);
  });
  return { dias, lista };
}

test.describe("GOZS-1667: árbol de rutinas bajo demanda", () => {
  test.afterEach(async ({ request }) => {
    await request.delete(`${STUB}/__e2e/fixtures`);
  });

  test("entrar a Rutinas no baja árboles; abrir una rutina pide 1 árbol y reabrirla no pide otro", async ({ page }) => {
    test.setTimeout(180_000);
    const { db, planAlumnaId } = sembrar();
    await conectarBd(page, db);
    await prepararSesion(page);
    await publicar(page, db);
    const pedidos = contarPedidos(page);

    await page.goto("/studio/rutinas");
    await esperarSeccionRevelada(page);
    await expect(page.getByTestId("rutinas-library")).toBeVisible({ timeout: 60_000 });
    await expect.poll(() => pedidos.lista.length).toBeGreaterThan(0);
    expect(pedidos.dias).toEqual([]);

    await abrirRutinaDeAlumna(page);
    await expect.poll(() => pedidos.dias.length).toBe(1);
    expect(pedidos.dias[0]).toContain(`plan_id=in.(${planAlumnaId})`);

    await builder(page).getByTestId("routine-builder-back-btn").click();
    await expect(page.getByTestId("rutinas-library")).toBeVisible();
    await abrirRutinaDeAlumna(page);
    expect(pedidos.dias).toHaveLength(1);
  });
});
