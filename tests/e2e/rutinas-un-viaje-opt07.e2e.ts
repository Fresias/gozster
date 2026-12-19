import { expect, test, type Page } from "@playwright/test";
import { esperarSeccionRevelada } from "./helpers/studio-v3";
import { ALUMNA, ALUMNA_NOMBRE, abrirRutinaDeAlumna, builder, conectarBd, plan, prepararSesion, publicar, sembrar } from "./helpers/qa-constructor";

// OPT-07 (GOZS-1655): guardar desde el constructor y activar desde la Biblioteca hacen 1 pedido de Rutinas cada uno.
// Antes: guardar = rpc guardar_rutina + select del plan + árbol (3 en serie); activar = 2 UPDATE + recarga.

/** Pedidos del navegador a tablas de Rutinas o a RPC de rutinas, desde que se llama hasta que se lee. */
function contarPedidosDeRutinas(page: Page) {
  const pedidos: string[] = [];
  page.on("request", (req) => {
    const ruta = new URL(req.url()).pathname;
    const m = ruta.match(/\/rest\/v1\/(rpc\/[a-z_]*rutina[a-z_]*|planes_entrenamiento|dias_rutina|ejercicios_en_rutina)$/);
    if (m) pedidos.push(`${req.method()} ${m[1]}`);
  });
  return pedidos;
}

test("OPT-07: guardar una rutina desde el constructor hace 1 pedido (rpc/guardar_rutina_con_arbol) y ninguno a planes ni días", async ({ page }) => {
  test.setTimeout(120_000);
  const { db } = sembrar();
  await conectarBd(page, db);
  await prepararSesion(page);
  await publicar(page, db);
  await page.goto("/studio/rutinas");
  await esperarSeccionRevelada(page);
  await abrirRutinaDeAlumna(page);

  const pedidos = contarPedidosDeRutinas(page);
  const m = builder(page);
  await m.getByTestId("save-routine-to-supabase-btn").click();
  await expect(m.getByTestId("save-routine-success")).toBeVisible();
  await expect(m).toBeHidden();

  expect(pedidos).toEqual(["POST rpc/guardar_rutina_con_arbol"]);
  expect(db.errores_app).toEqual([]);
});

test("OPT-07: activar una rutina desde la Biblioteca hace 1 pedido (rpc/activar_rutina) y deja una sola Vigente", async ({ page }) => {
  test.setTimeout(120_000);
  const { db } = sembrar();
  const borrador = plan("Fuerza diciembre", { alumno_id: ALUMNA, tipo: "DE_ALUMNO", estado: "BORRADOR" });
  db.planes_entrenamiento.push(borrador);
  // Sin page.route para activar: responde el stub (tests/e2e/supabase-stub.mjs) con el contrato de la migración.
  await prepararSesion(page);
  await publicar(page, db);
  await page.goto("/studio/rutinas");
  await esperarSeccionRevelada(page);
  await expect(page.getByTestId("rutinas-library")).toBeVisible({ timeout: 60_000 });
  await page.getByTestId("tab-borradores").click();
  const item = page.getByTestId("rutina-item").filter({ hasText: "Fuerza diciembre" });
  await expect(item).toHaveCount(1);

  const pedidos = contarPedidosDeRutinas(page);
  await item.getByTestId("rutina-acciones-btn").click();
  await page.getByRole("menuitem", { name: "Activar" }).click();

  await page.getByTestId("tab-de-alumnos").click();
  const vigentes = page.getByTestId("rutina-item").filter({ hasText: ALUMNA_NOMBRE }).filter({ hasText: "Vigente" });
  await expect(vigentes).toHaveCount(1);
  await expect(vigentes).toContainText("Fuerza diciembre");
  expect(pedidos).toEqual(["POST rpc/activar_rutina"]);
});
