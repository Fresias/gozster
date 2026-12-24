import { expect, test, type Page } from "@playwright/test";
import { abrirStudio, prepararStudio, STUB_URL, type StudioFixturesBundle } from "./helpers/studio-v3";
import { PLANTILLAS_GENERICAS } from "@/services/plantillas-genericas";
import type { PlanEntrenamiento } from "@/types/database.types";

/**
 * GOZS-1381 · Asignar una plantilla genérica desde la ficha y desde Métricas (/studio/dashboard).
 * La base recién migrada siembra las 3 plantillas: el stub responde `plantillas_genericas_disponibles`
 * con sus id. La RPC `asignar_rutina_a_alumno` se intercepta para devolver el clon y la recarga de
 * planes lo incluye, como en la base real; el toast confirma el plan asignado al alumno.
 */

const CLON_ID = "13810000-0000-4000-8000-0000000000c1";

function alumnosSinRutina(bundle: StudioFixturesBundle) {
  const planes = (bundle.fixtures.planes_entrenamiento ?? []) as PlanEntrenamiento[];
  return bundle.alumnos.filter(
    (a) => a.estado_membresia === "ACTIVA" && !planes.some((p) => p.alumno_id === a.id && p.estado === "ACTIVO"),
  );
}

/** Intercepta la asignación: registra el payload y hace que la recarga traiga el clon ACTIVO del alumno. */
async function simularAsignacion(page: Page) {
  const enviados: { p_plan_id: string; p_alumno_id: string }[] = [];
  await page.route("**/rest/v1/rpc/asignar_rutina_a_alumno", async (route) => {
    const body = route.request().postDataJSON() as { p_plan_id: string; p_alumno_id: string };
    enviados.push(body);
    const plantilla = PLANTILLAS_GENERICAS.find((p) => p.id === body.p_plan_id);
    const ahora = new Date().toISOString();
    const clon: PlanEntrenamiento = {
      id: CLON_ID,
      profesor_id: "00000000-0000-4000-8000-000000000001",
      alumno_id: body.p_alumno_id,
      nombre: plantilla?.nombre ?? "?",
      estado: "ACTIVO",
      comentarios: plantilla?.comentarios ?? null,
      fecha_inicio: ahora,
      fecha_fin: null,
      tipo: "DE_ALUMNO",
      etiqueta: null,
      plan_origen_id: body.p_plan_id,
      created_at: ahora,
      updated_at: ahora,
    };
    // GOZS-1658: la lista de planes se relee con la RPC `vista_planes_rutinas`, ya no con la tabla.
    await page.route("**/rest/v1/rpc/vista_planes_rutinas", async (r) => {
      const resp = await r.fetch();
      const { planes } = (await resp.json()) as { planes: unknown[] };
      await r.fulfill({ response: resp, json: { planes: [{ ...clon, dias_count: 0, ejercicios_count: 0 }, ...planes] } });
    });
    await route.fulfill({ json: CLON_ID });
  });
  return enviados;
}

/** Abre la ficha por URL y espera que termine de hidratar y de cargar sus datos antes de interactuar. */
async function abrirFicha(page: Page, alumnoId: string) {
  await abrirStudio(page, `/studio?alumno=${alumnoId}`);
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("btn-asignar-rutina")).toBeEnabled();
}

/** Elige la plantilla en el modal de preview, confirma y espera el toast del plan asignado. */
async function asignarEnModal(page: Page, plantillaId: string, nombrePlantilla: string, nombreAlumno: string) {
  const modal = page.getByTestId("seccion-preview-rutinas");
  await expect(modal).toBeVisible();
  for (const p of PLANTILLAS_GENERICAS) {
    await expect(page.getByTestId(`opcion-plantilla-${p.id}`)).toBeVisible();
  }
  await page.getByTestId(`opcion-plantilla-${plantillaId}`).click();
  await expect(page.getByTestId("preview-rutina-generica")).toContainText(nombrePlantilla);
  await page.getByTestId("btn-continuar-confirmacion").click();
  await expect(page.getByTestId("seccion-confirmacion-asignacion")).toContainText(nombrePlantilla);
  await page.getByTestId("btn-confirmar-asignacion").click();
  await expect(page.getByTestId("studio-avisos")).toContainText(`Se asignó "${nombrePlantilla}" a ${nombreAlumno}`);
  await expect(page.getByTestId("studio-avisos")).not.toContainText("ya no existe");
}

test.describe("GOZS-1381: plantillas genéricas asignables", () => {
  test.afterEach(async ({ request }) => {
    await request.delete(`${STUB_URL}/__e2e/fixtures`);
  });

  for (const plantilla of PLANTILLAS_GENERICAS) {
    test(`desde la ficha: asigna «${plantilla.nombre}» y el alumno queda con el plan`, async ({ page }) => {
      const bundle = await prepararStudio(page);
      const alumno = alumnosSinRutina(bundle)[0]!;
      const enviados = await simularAsignacion(page);

      await abrirFicha(page, alumno.id);
      await page.getByTestId("btn-asignar-rutina").click();
      await asignarEnModal(page, plantilla.id, plantilla.nombre, alumno.nombre_completo);

      expect(enviados).toEqual([{ p_plan_id: plantilla.id, p_alumno_id: alumno.id }]);
    });

    test(`desde Métricas: asigna «${plantilla.nombre}» al primer alumno sin rutina`, async ({ page }) => {
      await prepararStudio(page);
      const enviados = await simularAsignacion(page);

      await abrirStudio(page, "/studio/dashboard");
      await page.getByRole("button", { name: "Asignar rutina a alumnos sin rutina" }).click();
      const urgente = page.getByRole("dialog").filter({ hasText: "Asignación urgente de rutina" });
      const tarjeta = urgente.locator(".s-card__cuerpo").first();
      const nombreAlumno = (await tarjeta.locator("h3").innerText()).trim();
      await tarjeta.getByRole("button", { name: "Asignar Rutina" }).click();
      await asignarEnModal(page, plantilla.id, plantilla.nombre, nombreAlumno);

      expect(enviados).toHaveLength(1);
      expect(enviados[0]!.p_plan_id).toBe(plantilla.id);
    });
  }

  test("(trampa) sin las filas en la base, el modal no ofrece ninguna genérica", async ({ page }) => {
    const bundle = await prepararStudio(page);
    await page.request.put(`${STUB_URL}/__e2e/fixtures`, {
      // GOZS-1497: el modal también ofrece plantillas propias y rutinas de alumnos; sin planes, solo quedarían genéricas
      data: { ...bundle.fixtures, plantillas_genericas_disponibles: [], planes_entrenamiento: [] },
    });
    const alumno = alumnosSinRutina(bundle)[0]!;
    let asignaciones = 0;
    await page.route("**/rest/v1/rpc/asignar_rutina_a_alumno", (route) => {
      asignaciones += 1;
      return route.fulfill({ status: 400, json: { code: "GZ010", message: "La rutina que intentas asignar ya no existe" } });
    });

    await abrirFicha(page, alumno.id);
    await page.getByTestId("btn-asignar-rutina").click();
    await expect(page.getByTestId("plantillas-genericas-vacio")).toBeVisible();
    await expect(page.locator('[data-testid^="opcion-plantilla-"]')).toHaveCount(0);
    await expect(page.getByTestId("btn-continuar-confirmacion")).toBeDisabled();
    expect(asignaciones).toBe(0);
  });
});
