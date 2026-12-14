import { randomUUID } from "node:crypto";
import { expect, test, type Page, type Route } from "@playwright/test";
import { esperarSeccionRevelada } from "./helpers/studio-v3";
import type { DiaRutina, PlanEntrenamiento } from "@/types/database.types";
import {
  ALUMNA,
  ALUMNA_NOMBRE,
  COACH,
  ErrorNegocio,
  builder,
  prepararSesion,
  publicar,
  respuestaErrorRpc,
  siguienteTimestamp,
  tipear,
  type Db,
} from "./helpers/qa-constructor";

// GOZS-1497: desde la ficha, «Asignar rutina» → «Crear rutina nueva» abre el constructor para la
// alumna; con «Guardar también como plantilla» quedan dos entidades: su rutina y una plantilla aparte.
// La "BD" emula `guardar_rutina` (20261202200000): plan nuevo del alumno y clon `como_plantilla`.

const NOMBRE = "Fuerza GOZS-1497";

function guardarRutina(db: Db, p: any): string {
  const ahora = siguienteTimestamp();
  if (p.como_plantilla) {
    const origen = db.planes_entrenamiento.find((x) => x.id === p.plan_id);
    if (!origen) throw new ErrorNegocio("La rutina que intentas guardar ya no existe");
    const plantilla: PlanEntrenamiento = {
      ...origen,
      id: randomUUID(),
      nombre: p.nombre,
      alumno_id: null,
      tipo: "PLANTILLA",
      estado: "ACTIVO",
      plan_origen_id: origen.id,
      created_at: ahora,
      updated_at: ahora,
    };
    db.planes_entrenamiento.unshift(plantilla);
    for (const d of db.dias_rutina.filter((x) => x.plan_id === origen.id)) {
      db.dias_rutina.push({ ...d, id: randomUUID(), plan_id: plantilla.id });
    }
    return plantilla.id;
  }
  if (p.plan_id) throw new Error("GOZS-1497: este spec solo crea rutinas nuevas");
  if (!Array.isArray(p.dias) || p.dias.length === 0) throw new ErrorNegocio("La rutina necesita al menos un día");
  const plan: PlanEntrenamiento = {
    id: randomUUID(),
    profesor_id: COACH,
    alumno_id: p.alumno_id ?? null,
    nombre: String(p.nombre).trim(),
    comentarios: p.comentarios ?? null,
    etiqueta: null,
    tipo: p.alumno_id ? "DE_ALUMNO" : "PLANTILLA",
    plan_origen_id: null,
    estado: "ACTIVO",
    fecha_inicio: ahora,
    fecha_fin: null,
    created_at: ahora,
    updated_at: ahora,
  };
  db.planes_entrenamiento.unshift(plan);
  p.dias.forEach((d: any, i: number) =>
    db.dias_rutina.push({ id: randomUUID(), plan_id: plan.id, nombre: d.nombre, orden: i + 1, created_at: ahora, updated_at: ahora } as DiaRutina),
  );
  return plan.id;
}

async function conectarBd(page: Page, db: Db) {
  await page.route("**/rest/v1/rpc/guardar_rutina", async (route: Route) => {
    try {
      const id = guardarRutina(db, route.request().postDataJSON().p_payload);
      await publicar(page, db);
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(id) });
    } catch (err) {
      await route.fulfill(respuestaErrorRpc(err));
    }
  });
  // .single() tras guardar: PostgREST devuelve el objeto, no el array que da el stub.
  await page.route("**/rest/v1/planes_entrenamiento*", async (route) => {
    const id = new URL(route.request().url()).searchParams.get("id")?.replace(/^eq\./, "");
    if (route.request().method() !== "GET" || !id) return route.continue();
    const fila = db.planes_entrenamiento.find((x) => x.id === id);
    return fila ? route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(fila) }) : route.continue();
  });
  await page.route("**/rest/v1/errores_app*", (route) => route.fulfill({ status: 201, body: "" }));
}

test("GOZS-1497: rutina nueva para la alumna desde «Asignar rutina» + «Guardar también como plantilla» → dos entidades", async ({ page }) => {
  test.setTimeout(180_000);
  const db: Db = { planes_entrenamiento: [], dias_rutina: [], ejercicios_en_rutina: [], errores_app: [] };
  await publicar(page, db);
  await conectarBd(page, db);
  await prepararSesion(page);

  await page.goto(`/studio?alumno=${ALUMNA}`);
  await esperarSeccionRevelada(page);
  // Hidratada y con sus datos cargados antes de interactuar (mismo criterio que GOZS-1381)
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("btn-asignar-rutina")).toBeEnabled();
  await page.getByTestId("btn-asignar-rutina").click();
  await expect(page.getByTestId("seccion-preview-rutinas")).toBeVisible();
  await page.getByTestId("btn-crear-rutina-nueva").click();

  const m = builder(page);
  await expect(m).toBeVisible();
  await tipear(m.getByTestId("plan-name-input"), NOMBRE);
  await m.getByTestId("add-first-day-btn").click();
  await tipear(m.getByTestId("day-name-input"), "Día 1: Empuje");
  await m.getByTestId("save-routine-also-template-checkbox").check();
  await m.getByTestId("save-routine-to-supabase-btn").click();
  await expect(m.getByTestId("save-routine-success")).toContainText("son independientes");

  // Dos filas distintas, cada una con su propio día: editar una no toca la otra
  const deAlumna = db.planes_entrenamiento.filter((x) => x.alumno_id === ALUMNA);
  const plantillas = db.planes_entrenamiento.filter((x) => x.alumno_id === null);
  expect(deAlumna.map((x) => x.nombre)).toEqual([NOMBRE]);
  expect(plantillas.map((x) => [x.nombre, x.tipo])).toEqual([[NOMBRE, "PLANTILLA"]]);
  const diasDe = (id: string) => db.dias_rutina.filter((d) => d.plan_id === id).map((d) => d.id);
  expect(diasDe(deAlumna[0]!.id)).toHaveLength(1);
  expect(diasDe(plantillas[0]!.id)).toHaveLength(1);
  expect(diasDe(plantillas[0]!.id)).not.toEqual(diasDe(deAlumna[0]!.id));

  // En la app: la plantilla en Mis Plantillas y la rutina en De alumnos, a nombre de la alumna
  await page.goto("/studio/rutinas");
  await esperarSeccionRevelada(page);
  await expect(page.getByTestId("rutinas-library")).toBeVisible({ timeout: 60_000 });
  await page.getByTestId("tab-plantillas-maestras").click();
  await expect(page.getByTestId("rutina-item").filter({ hasText: NOMBRE })).toHaveCount(1);
  await page.getByTestId("tab-de-alumnos").click();
  await expect(page.getByTestId("rutina-item").filter({ hasText: NOMBRE }).filter({ hasText: ALUMNA_NOMBRE })).toHaveCount(1);
});
