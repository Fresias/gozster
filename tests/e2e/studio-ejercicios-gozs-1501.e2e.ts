import { expect, test, type Page } from "@playwright/test";
import { esperarSeccionRevelada } from "./helpers/studio-v3";
import { ALUMNA_PERFIL, COACH, COACH_PERFIL, STUB, prepararSesion, session } from "./helpers/qa-constructor";
import { elegirEnFiltro } from "./helpers/vidrio";

// GOZS-1501: pestaña Ejercicios de Studio. Se entra por la barra lateral, se filtra por patrón (bloque)
// y enfoque, y la lista llega paginada desde `buscar_ejercicios_biblioteca` (nunca la tabla entera).

const ej = (id: string, nombre: string, extra: Record<string, unknown>) => ({
  id,
  nombre,
  comentario: null,
  url_video: null,
  musculos_principales: [],
  musculos_secundarios: [],
  grupo_muscular_macro: [],
  equipamiento_tags: [],
  creado_por: null,
  archivado: false,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  ...extra,
});

const BISAGRA = { bloque_num: 1, bloque: "Bisagra de cadera", patron_movimiento: "Bisagra de cadera" };
const POTENCIA = { bloque_num: 8, bloque: "Potencia, balísticos y pliometría" };

const EJERCICIOS = [
  ej("e2e-1501-pmr", "Peso muerto rumano", { ...BISAGRA, enfoque: "Fuerza", grupo_muscular_macro: ["Isquiosurales"] }),
  ej("e2e-1501-hip", "Hip thrust", { ...BISAGRA, enfoque: "Hipertrofia", grupo_muscular_macro: ["Glúteos"] }),
  ej("e2e-1501-swing", "Swing ruso", {
    ...POTENCIA,
    patron_movimiento: "Balísticos y derivados olímpicos",
    enfoque: "Potencia",
    grupo_muscular_macro: ["Glúteos"],
    equipamiento_tags: ["Kettlebell"],
  }),
  ej("e2e-1501-cargada", "Cargada colgante", {
    ...POTENCIA,
    patron_movimiento: "Balísticos y derivados olímpicos",
    enfoque: "Potencia",
    grupo_muscular_macro: ["Glúteos", "Espalda"],
    equipamiento_tags: ["Barra"],
  }),
  ej("e2e-1501-salto", "Salto al cajón", {
    ...POTENCIA,
    patron_movimiento: "Pliometría horizontal, lateral y unilateral",
    enfoque: "Potencia",
    grupo_muscular_macro: ["Cuádriceps"],
  }),
  ej("e2e-1501-propio", "Swing propio del coach", {
    ...POTENCIA,
    patron_movimiento: "Balísticos y derivados olímpicos",
    enfoque: "Potencia",
    grupo_muscular_macro: ["Glúteos"],
    creado_por: COACH,
  }),
];

async function abrirEjercicios(page: Page) {
  await prepararSesion(page);
  await page.request.put(`${STUB}/__e2e/fixtures`, {
    data: { rol: "ENTRENADOR", user: session.user, perfil: { ...COACH_PERFIL, rol: "ENTRENADOR" }, alumnos: [ALUMNA_PERFIL], ejercicios: EJERCICIOS },
  });
  await page.goto("/studio");
  await esperarSeccionRevelada(page);
  await page.getByTestId("sidebar-ejercicios-link").first().click();
  await expect(page).toHaveURL(/\/studio\/ejercicios$/);
  await expect(page.getByTestId("studio-ejercicios")).toBeVisible();
}

const tarjeta = (page: Page, id: string) => page.getByTestId(`ejercicio-card-${id}`);

test.describe("GOZS-1501: pestaña Ejercicios", () => {
  test.afterEach(async ({ request }) => {
    await request.delete(`${STUB}/__e2e/fixtures`);
  });

  test("bloque Potencia + enfoque Potencia, y bloque Bisagra + enfoque Fuerza: solo esos ejercicios", async ({ page }) => {
    await abrirEjercicios(page);
    await expect(tarjeta(page, "e2e-1501-pmr")).toBeVisible();

    await page.getByTestId("biblioteca-bloque-8").click();
    await page.getByTestId("biblioteca-enfoque-potencia").click();
    for (const id of ["e2e-1501-swing", "e2e-1501-cargada", "e2e-1501-salto", "e2e-1501-propio"]) {
      await expect(tarjeta(page, id)).toBeVisible();
    }
    await expect(tarjeta(page, "e2e-1501-pmr")).toHaveCount(0);
    await expect(tarjeta(page, "e2e-1501-hip")).toHaveCount(0);

    // Sub-patrón del bloque elegido (leído de los datos).
    await page.getByTestId("biblioteca-subpatron").getByRole("button", { name: /Pliometría/ }).click();
    await expect(tarjeta(page, "e2e-1501-salto")).toBeVisible();
    await expect(tarjeta(page, "e2e-1501-swing")).toHaveCount(0);

    await page.getByTestId("biblioteca-bloque-1").click();
    await page.getByTestId("biblioteca-enfoque-fuerza").click();
    await expect(tarjeta(page, "e2e-1501-pmr")).toBeVisible();
    await expect(tarjeta(page, "e2e-1501-hip")).toHaveCount(0);
    await expect(tarjeta(page, "e2e-1501-salto")).toHaveCount(0);
  });

  // OPT-11 (a) (GOZS-1646): con el catálogo ya en memoria, los filtros y la búsqueda se resuelven en
  // el cliente con las reglas de la RPC: ningún pedido a `buscar_ejercicios_biblioteca` por filtro o tecla.
  test("3 filtros combinados y búsqueda con el catálogo en memoria: sin pedidos a la RPC", async ({ page }) => {
    await abrirEjercicios(page);
    await expect(tarjeta(page, "e2e-1501-pmr")).toBeVisible();
    const pedidos: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes("/rest/v1/rpc/buscar_ejercicios_biblioteca")) pedidos.push(r.url());
    });
    await page.getByTestId("biblioteca-bloque-8").click();
    await page.getByTestId("biblioteca-enfoque-potencia").click();
    await elegirEnFiltro(page, "biblioteca-filtro-grupo", "Glúteos");

    await expect(tarjeta(page, "e2e-1501-swing")).toBeVisible();
    await expect(tarjeta(page, "e2e-1501-cargada")).toBeVisible();
    await expect(tarjeta(page, "e2e-1501-salto")).toHaveCount(0);

    await page.getByTestId("search-ejercicios-input").pressSequentially("swing");
    await expect(tarjeta(page, "e2e-1501-swing")).toBeVisible();
    await expect(tarjeta(page, "e2e-1501-cargada")).toHaveCount(0);
    expect(pedidos).toHaveLength(0);
  });

  test("editar solo aparece en el ejercicio propio, no en el catálogo global", async ({ page }) => {
    await abrirEjercicios(page);
    await expect(page.getByTestId("btn-acciones-ejercicio-e2e-1501-propio")).toBeVisible();
    await expect(page.getByTestId("btn-acciones-ejercicio-e2e-1501-swing")).toHaveCount(0);
  });
});
