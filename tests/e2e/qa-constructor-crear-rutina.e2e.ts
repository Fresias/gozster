import { randomUUID } from "node:crypto";
import { expect, test, type Page, type Route, type TestInfo } from "@playwright/test";
import { esperarSeccionRevelada } from "./helpers/studio-v3";
import type { DiaRutina, EjercicioEnRutina, PlanEntrenamiento } from "@/types/database.types";
import {
  ALUMNA,
  ALUMNA_NOMBRE,
  CATALOGO,
  COACH,
  ErrorNegocio,
  STUB,
  activarSesionAlumna,
  activarSesionCoach,
  builder,
  campoNotas,
  chequeoBug,
  evidencia,
  idDe,
  planConArbol,
  prepararSesion,
  publicar,
  publicarParaAlumna,
  respuestaErrorRpc,
  siguienteTimestamp,
  tarjetas,
  tipear,
  type Db,
} from "./helpers/qa-constructor";

// GOZS-303 / GOZS-1240 (QA constructor 1/5): un coach arma "Hipertrofia 4 días" de cero por UI,
// guarda, recarga, asigna a una alumna sintética y verifica que la Athlete App refleje la rutina.
// La "BD" es un estado en memoria que emula el contrato vigente de `guardar_rutina` (20261202200000)
// y `asignar_rutina_a_alumno`, publicando cada escritura en el stub (PUT /__e2e/fixtures) para SSR.

type Carga = { buscar: string; nombre: string; series: string; reps: string; descanso: string; rpe: string; notas: string };
const c = (buscar: string, nombre: string, series: string, reps: string, descanso: string, rpe: string, notas: string): Carga =>
  ({ buscar, nombre, series, reps, descanso, rpe, notas });

const RUTINA = {
  nombre: "Hipertrofia 4 días",
  comentarios: "Calentamiento: 10 min de movilidad + 2 series de aproximación. Escala RPE 1-10 (RPE 8 = 2 reps en reserva).",
  dias: [
    {
      nombre: "Día 1: Torso Pesado",
      ejercicios: [
        c("press de banca", "Press de Banca Plano", "4", "12-10-8-6", "180", "8.5", "Pausa de 1 s en el pecho"),
        c("REMO", "Remo con Barra", "4", "8/12", "120", "8", "Torso a 45°, sin tirón"),
        c("militar", "Press Militar", "3", "8/12", "120", "8", "Glúteos apretados"),
        c("Dominadas", "Dominadas", "3", "10", "120", "9", ""),
        c("fondos", "Fondos en Paralelas", "3", "4x10", "90", "7.5", "Inclinación hacia adelante"),
      ],
    },
    {
      nombre: "Día 2: Pierna",
      ejercicios: [
        c("SENTADILLA", "Sentadilla Trasera", "5", "12-10-8-6-4", "180", "8", "Profundidad: cadera bajo rodilla"),
        c("rumano", "Peso Muerto Rumano", "4", "8/12", "150", "8", "Bisagra, barra pegada"),
        c("prensa", "Prensa de Piernas", "3", "10", "120", "8.5", ""),
        c("extension de cuadriceps", "Extensión de Cuádriceps", "3", "4x10", "60", "9", "Sin rebote"),
        c("gemelos", "Elevación de Gemelos", "4", "8/12", "60", "9", "Pausa arriba 2 s"),
      ],
    },
    {
      nombre: "Día 3: Torso Volumen",
      ejercicios: [
        c("inclinado", "Press Inclinado con Mancuernas", "4", "8/12", "90", "8", ""),
        c("jalón", "Jalón al Pecho", "4", "10", "90", "8", "Codos hacia el bolsillo"),
        c("Laterales", "Elevaciones Laterales", "4", "4x10", "60", "9", ""),
        c("biceps", "Curl de Bíceps", "3", "8/12", "60", "8.5", "Sin balanceo"),
        c("tríceps", "Extensión de Tríceps en Polea", "3", "10-8-6", "60", "8", ""),
      ],
    },
    {
      nombre: "Día 4: Pierna + Core",
      ejercicios: [
        c("hip thrust", "Hip Thrust", "4", "8/12", "120", "8", "Mentón al pecho"),
        c("zancadas", "Zancadas Búlgaras", "3", "10", "90", "8", "Por pierna"),
        c("femoral", "Curl Femoral Tumbado", "3", "4x10", "60", "8.5", ""),
        c("PLANCHA", "Plancha Abdominal", "3", "10", "45", "7", "10 = segundos x 3"),
        c("rueda", "Rueda Abdominal", "3", "8/12", "60", "8", ""),
      ],
    },
  ],
};

// ---------- "BD" emulada (contrato 20261202200000: guardar_rutina / asignar_rutina_a_alumno) ----------
const nuevaDb = (): Db => ({ planes_entrenamiento: [], dias_rutina: [], ejercicios_en_rutina: [], errores_app: [] });

function guardarRutinaNueva(db: Db, p: any): string {
  const nombre = String(p.nombre ?? "").trim();
  if (!nombre) throw new ErrorNegocio("La rutina necesita un nombre");
  if (!Array.isArray(p.dias) || p.dias.length === 0) throw new ErrorNegocio("La rutina necesita al menos un día");
  if (p.plan_id) throw new Error("GOZS-303: la etapa 1 no edita rutinas existentes");
  const ahora = siguienteTimestamp();
  const alumnoId = p.alumno_id ?? null;
  const estadoPedido = p.estado === "BORRADOR" || p.estado === "ACTIVO" ? p.estado : undefined;
  const planNuevo: PlanEntrenamiento = {
    id: randomUUID(),
    profesor_id: COACH,
    alumno_id: alumnoId,
    nombre,
    comentarios: p.comentarios ?? null,
    etiqueta: p.etiqueta ?? null,
    tipo: alumnoId ? "DE_ALUMNO" : "PLANTILLA",
    plan_origen_id: null,
    // Migración 20261202200000: plantilla nueva nace BORRADOR salvo que el payload pida ACTIVO.
    estado: (alumnoId ? "BORRADOR" : (estadoPedido ?? "BORRADOR")) as PlanEntrenamiento["estado"],
    fecha_inicio: ahora,
    fecha_fin: null,
    created_at: ahora,
    updated_at: ahora,
  };
  const dias: DiaRutina[] = [];
  const ejercicios: EjercicioEnRutina[] = [];
  p.dias.forEach((d: any, i: number) => {
    const dia = { id: randomUUID(), plan_id: planNuevo.id, nombre: String(d.nombre ?? "").trim() || `Día ${i + 1}`, orden: i + 1, created_at: ahora, updated_at: ahora } as DiaRutina;
    dias.push(dia);
    (d.ejercicios ?? []).forEach((e: any, j: number) => {
      const rpeRaw = e.rpe_objetivo === null || e.rpe_objetivo === undefined || String(e.rpe_objetivo).trim() === "" ? null : String(e.rpe_objetivo);
      const rpeNum = rpeRaw === null ? null : Number(rpeRaw);
      const fila = {
        id: randomUUID(),
        dia_id: dia.id,
        ejercicio_id: e.ejercicio_id,
        orden: j + 1,
        series: e.series,
        repeticiones: e.repeticiones,
        descanso_segundos: e.descanso_segundos ?? 90,
        rpe_objetivo: rpeRaw,
        notas: e.notas ?? null,
        es_superserie: e.es_superserie ?? false,
        grupo_superserie: e.grupo_superserie ?? null,
        tempo: e.tempo ?? "3-0-1-0",
        tempo_activo: e.tempo_activo ?? false,
        tipo_serie: e.tipo_serie ?? "NORMAL",
        force_rpe_required: e.force_rpe_required ?? false,
        created_at: ahora,
        updated_at: ahora,
      } as unknown as EjercicioEnRutina;
      if (!CATALOGO.some((x) => x.id === fila.ejercicio_id))
        throw new ErrorNegocio(`No se pudo guardar '${e.nombre}' (día ${i + 1}): el ejercicio ya no existe en el catálogo`);
      if (
        !Number.isInteger(fila.series) || fila.series < 1 || fila.series > 20 ||
        fila.descanso_segundos < 0 || fila.descanso_segundos > 900 ||
        (rpeNum !== null && (Number.isNaN(rpeNum) || rpeNum < 1 || rpeNum > 10)) ||
        !fila.repeticiones
      ) {
        throw new ErrorNegocio(`No se pudo guardar '${e.nombre}' (día ${i + 1}): revisa series, repeticiones y demás valores`);
      }
      ejercicios.push(fila);
    });
  });
  db.planes_entrenamiento.unshift(planNuevo);
  db.dias_rutina.push(...dias);
  db.ejercicios_en_rutina.push(...ejercicios);
  return planNuevo.id;
}

function asignarRutina(db: Db, planId: string, alumnoId: string, nombre?: string | null): string {
  const origen = db.planes_entrenamiento.find((p) => p.id === planId);
  if (!origen) throw new ErrorNegocio("La rutina que intentas asignar ya no existe");
  const ahora = siguienteTimestamp();
  for (const p of db.planes_entrenamiento)
    if (p.alumno_id === alumnoId && p.estado === "ACTIVO") Object.assign(p, { estado: "INACTIVO", fecha_fin: ahora });
  const clon: PlanEntrenamiento = {
    ...origen,
    id: randomUUID(),
    nombre: nombre?.trim() || origen.nombre,
    alumno_id: alumnoId,
    tipo: "DE_ALUMNO",
    estado: "ACTIVO",
    plan_origen_id: origen.id,
    etiqueta: null,
    fecha_inicio: ahora,
    fecha_fin: null,
    created_at: ahora,
    updated_at: ahora,
  };
  db.planes_entrenamiento.unshift(clon);
  for (const d of db.dias_rutina.filter((x) => x.plan_id === origen.id).sort((a, b) => a.orden - b.orden)) {
    const nd = { ...d, id: randomUUID(), plan_id: clon.id };
    db.dias_rutina.push(nd);
    for (const e of db.ejercicios_en_rutina.filter((x) => x.dia_id === d.id).sort((a, b) => a.orden - b.orden))
      db.ejercicios_en_rutina.push({ ...e, id: randomUUID(), dia_id: nd.id });
  }
  return clon.id;
}

async function conectarBdCrear(page: Page, db: Db) {
  const responder = async (route: Route, fn: () => string) => {
    try {
      const id = fn();
      await publicar(page, db);
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(id) });
    } catch (e) {
      await route.fulfill(respuestaErrorRpc(e));
    }
  };
  // OPT-07: el constructor guarda con `guardar_rutina_con_arbol` (plan + árbol en la respuesta).
  await page.route("**/rest/v1/rpc/guardar_rutina_con_arbol", async (r) => {
    try {
      const id = guardarRutinaNueva(db, r.request().postDataJSON().p_payload);
      await publicar(page, db);
      await r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ...planConArbol(db, id), otros_planes: [] }) });
    } catch (e) {
      await r.fulfill(respuestaErrorRpc(e));
    }
  });
  await page.route("**/rest/v1/rpc/asignar_rutina_a_alumno", (r) => {
    const { p_plan_id, p_alumno_id, p_nombre } = r.request().postDataJSON();
    return responder(r, () => asignarRutina(db, p_plan_id, p_alumno_id, p_nombre));
  });
  // .single() tras guardar: PostgREST devuelve el objeto, no el array que da el stub.
  await page.route("**/rest/v1/planes_entrenamiento*", async (route) => {
    const id = new URL(route.request().url()).searchParams.get("id")?.replace(/^eq\./, "");
    if (route.request().method() !== "GET" || !id) return route.continue();
    const fila = db.planes_entrenamiento.find((p) => p.id === id);
    return fila ? route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(fila) }) : route.continue();
  });
  await page.route("**/rest/v1/errores_app*", async (route) => {
    db.errores_app.push(route.request().postDataJSON());
    await route.fulfill({ status: 201, body: "" });
  });
}

async function agregarDesdeCatalogo(page: Page, info: TestInfo, carga: Carga) {
  await builder(page).getByTestId("open-exercise-catalog-btn").click();
  const buscador = page.getByPlaceholder("Buscar ejercicio por nombre o músculo...");
  await tipear(buscador, carga.buscar);
  await expect(buscador).toHaveValue(carga.buscar);
  const fila = page.locator("div.s-fila", { has: page.getByText(carga.nombre, { exact: true }) });
  const encontrado = await fila.first().isVisible();
  await chequeoBug(page, info, `bug-busqueda-${carga.buscar.replace(/\W+/g, "_")}`, encontrado,
    `buscar "${carga.buscar}" debería mostrar "${carga.nombre}" (mayúsculas/tildes indistintas)`);
  if (!encontrado) await tipear(buscador, carga.nombre);
  await fila.first().getByRole("button", { name: "Agregar", exact: true }).click();
  await expect(tarjetas(page).last()).toHaveText(carga.nombre);
  // La ventana del catálogo se cierra con salida animada: hasta que se desmonta sigue siendo modal.
  await expect(page.getByRole("dialog", { name: /Catálogo Maestro/ })).toBeHidden();
}

async function completarEjercicio(page: Page, i: number, carga: Carga) {
  const m = builder(page);
  await tipear(m.getByTestId("exercise-series-input").nth(i), carga.series);
  await tipear(m.getByTestId("exercise-reps-input").nth(i), carga.reps);
  await tipear(m.getByTestId("exercise-rest-input").nth(i), carga.descanso);
  await tipear(m.getByTestId("exercise-rpe-input").nth(i), carga.rpe);
  if (carga.notas) await tipear(campoNotas(page).nth(i), carga.notas);
}

async function verificarDiaEnBuilder(page: Page, dia: (typeof RUTINA.dias)[number]) {
  const m = builder(page);
  await m.getByRole("button", { name: `${dia.nombre} (${dia.ejercicios.length})` }).click();
  await expect(m.getByTestId("day-name-input")).toHaveValue(dia.nombre);
  await expect(tarjetas(page)).toHaveText(dia.ejercicios.map((e) => e.nombre));
  for (const [i, e] of dia.ejercicios.entries()) {
    await expect(m.getByTestId("exercise-series-input").nth(i)).toHaveValue(e.series);
    await expect(m.getByTestId("exercise-reps-input").nth(i)).toHaveValue(e.reps);
    await expect(m.getByTestId("exercise-rest-input").nth(i)).toHaveValue(e.descanso);
    await expect.soft(m.getByTestId("exercise-rpe-input").nth(i), `${e.nombre}: RPE`).toHaveValue(e.rpe);
    await expect(campoNotas(page).nth(i)).toHaveValue(e.notas);
  }
}

async function recorrido(page: Page, info: TestInfo) {
  test.setTimeout(300_000);
  const db = nuevaDb();
  await publicar(page, db);
  await conectarBdCrear(page, db);
  await prepararSesion(page);
  await page.goto("/studio/rutinas");
  await esperarSeccionRevelada(page);
  await expect(page.getByTestId("rutinas-library")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("Todavía no hay plantillas.")).toBeVisible();

  // 1. Rutina nueva con comentarios globales, en BORRADOR.
  await page.getByRole("button", { name: "Nueva rutina" }).click();
  const m = builder(page);
  await expect(m).toBeVisible();
  await tipear(m.locator("label:has-text('Nombre de la Rutina') + input"), RUTINA.nombre);
  await tipear(m.locator("label:has-text('Comentarios Globales') + input"), RUTINA.comentarios);
  const selectEstado = m.getByTestId("routine-estado-select");
  const hayEstado = await selectEstado.isVisible();
  await chequeoBug(page, info, "bug-sin-estado-borrador", hayEstado, "el constructor debería permitir crear la rutina como BORRADOR");
  if (hayEstado) await expect(selectEstado).toHaveValue("BORRADOR");

  // 2-4. Cuatro días, 5 ejercicios cada uno, con todos los campos.
  for (const [d, dia] of RUTINA.dias.entries()) {
    if (d === 0) await m.getByTestId("add-first-day-btn").click();
    else await m.getByTestId("add-day-btn").click();
    await tipear(m.getByTestId("day-name-input"), dia.nombre);
    if (d === 0) {
      // El placeholder promete búsqueda por músculo.
      await m.getByTestId("open-exercise-catalog-btn").click();
      const buscador = page.getByPlaceholder("Buscar ejercicio por nombre o músculo...");
      await tipear(buscador, "pectoral");
      await expect(buscador).toHaveValue("pectoral");
      const porMusculo = await page.getByText("Press de Banca Plano", { exact: true }).isVisible();
      await chequeoBug(page, info, "bug-busqueda-por-musculo", porMusculo, 'buscar "pectoral" debería listar ejercicios de pectoral');
      await page.getByRole("dialog", { name: /Catálogo Maestro/ }).getByRole("button", { name: "Cerrar", exact: true }).click();
    }
    for (const [i, carga] of dia.ejercicios.entries()) {
      await agregarDesdeCatalogo(page, info, carga);
      await completarEjercicio(page, i, carga);
    }
    await expect(m.getByRole("button", { name: `${dia.nombre} (${dia.ejercicios.length})` })).toBeVisible();
  }
  await verificarDiaEnBuilder(page, RUTINA.dias[0]!);

  // 5. Guardar → BD → recargar → abrir desde la biblioteca y comparar campo por campo.
  await m.getByTestId("save-routine-to-supabase-btn").click();
  await expect(m.getByTestId("save-routine-success")).toBeVisible();
  await expect(m).toBeHidden();

  expect(db.planes_entrenamiento).toHaveLength(1);
  const planGuardado = db.planes_entrenamiento[0]!;
  expect(planGuardado).toMatchObject({ nombre: RUTINA.nombre, comentarios: RUTINA.comentarios, alumno_id: null, tipo: "PLANTILLA" });
  await chequeoBug(page, info, "bug-plantilla-nace-activa", planGuardado.estado === "BORRADOR", `estado en BD = ${planGuardado.estado}, se esperaba BORRADOR`);
  const diasBd = db.dias_rutina.filter((x) => x.plan_id === planGuardado.id).sort((a, b) => a.orden - b.orden);
  expect(diasBd.map((x) => [x.orden, x.nombre])).toEqual(RUTINA.dias.map((x, i) => [i + 1, x.nombre]));
  for (const [i, dia] of RUTINA.dias.entries()) {
    const filas = db.ejercicios_en_rutina.filter((x) => x.dia_id === diasBd[i]!.id).sort((a, b) => a.orden - b.orden);
    expect(filas.map((f) => ({ id: f.ejercicio_id, series: f.series, reps: f.repeticiones, desc: f.descanso_segundos, notas: f.notas ?? "" })))
      .toEqual(dia.ejercicios.map((e) => ({ id: idDe(e.nombre), series: Number(e.series), reps: e.reps, desc: Number(e.descanso), notas: e.notas })));
    for (const [j, e] of dia.ejercicios.entries())
      expect.soft(Number(filas[j]!.rpe_objetivo), `BD ${dia.nombre} / ${e.nombre}: rpe_objetivo`).toBe(Number(e.rpe));
  }

  await page.reload();
  await expect(page.getByTestId("rutinas-library")).toBeVisible({ timeout: 60_000 });
  await page.getByTestId("tab-plantillas-maestras").click();
  const item = page.getByTestId("rutina-item").filter({ hasText: RUTINA.nombre });
  await expect(item).toHaveCount(1);
  await item.getByTestId("rutina-acciones-btn").click();
  await page.getByRole("menuitem", { name: "Abrir" }).click();
  await expect(m.locator("label:has-text('Nombre de la Rutina') + input")).toHaveValue(RUTINA.nombre);
  await expect(m.locator("label:has-text('Comentarios Globales') + input")).toHaveValue(RUTINA.comentarios);
  for (const dia of RUTINA.dias) await verificarDiaEnBuilder(page, dia);
  await m.getByRole("button", { name: "Cancelar" }).click();
  await expect(m).toBeHidden();

  // 6. Asignar a la alumna sintética: queda ACTIVA y con el mismo contenido.
  await item.getByRole("button", { name: "Asignar a alumno" }).click();
  await page.locator("#rutinas-alumno").selectOption({ label: ALUMNA_NOMBRE });
  await page.getByRole("button", { name: "Asignar", exact: true }).click();
  await expect(m).toBeVisible();
  await expect(m.getByText(ALUMNA_NOMBRE)).toBeVisible();
  for (const dia of RUTINA.dias) await verificarDiaEnBuilder(page, dia);
  await m.getByRole("button", { name: "Cancelar" }).click();
  const clon = db.planes_entrenamiento.find((p) => p.alumno_id === ALUMNA)!;
  expect(clon).toMatchObject({ estado: "ACTIVO", tipo: "DE_ALUMNO", plan_origen_id: planGuardado.id });
  await page.getByTestId("tab-de-alumnos").click();
  await expect(page.getByTestId("rutina-item").filter({ hasText: RUTINA.nombre })).toContainText("Vigente");
  expect(db.errores_app, "no debe haber filas nuevas en errores_app").toEqual([]);

  // 7. Athlete App: sesión de la alumna + consentimiento + cálculo dinámico de SEMANA N (GOZS-631).
  await publicarParaAlumna(page, db, clon.id);
  await activarSesionAlumna(page);
  await page.goto("/athlete");
  await expect(page.getByTestId("inicio-mis-dias-container")).toBeVisible({ timeout: 60_000 });
  const filasDia = page.locator('[data-testid^="dia-row-"]');
  await expect(filasDia).toHaveCount(4);
  for (const [i, dia] of RUTINA.dias.entries()) await expect(filasDia.nth(i)).toContainText(dia.nombre);
  await evidencia(page, info, "athlete-mis-dias");

  const semanaTitulo = page.getByTestId("semana-plan-titulo");
  await expect(semanaTitulo).toBeVisible();
  const textoSemanaHoy = (await semanaTitulo.innerText()).trim();
  await chequeoBug(page, info, "bug-semana-hardcodeada", /^SEMANA\s+1$/i.test(textoSemanaHoy),
    `un plan asignado hoy debería mostrar "SEMANA 1" (no un número hardcodeado); se vio: "${textoSemanaHoy}"`);

  // Mutación de fecha_inicio (-21 días calendario locales): la semana del plan debe avanzar dinámicamente a SEMANA 4.
  const fechaLocalOffset = (diasDelta: number) => {
    const f = new Date();
    f.setDate(f.getDate() + diasDelta);
    const y = f.getFullYear();
    const mm = String(f.getMonth() + 1).padStart(2, "0");
    const dd = String(f.getDate()).padStart(2, "0");
    return `${y}-${mm}-${dd}`;
  };
  Object.assign(clon, {
    fecha_inicio: fechaLocalOffset(-21),
    fecha_fin: fechaLocalOffset(35),
  });
  await publicarParaAlumna(page, db, clon.id);
  await page.reload();
  await expect(page.getByTestId("inicio-mis-dias-container")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("semana-plan-titulo")).toHaveText(/^SEMANA\s+4$/i, { timeout: 15_000 });
  await chequeoBug(page, info, "bug-dia-prefijo-duplicado", !(await filasDia.first().innerText()).includes("Día 1 · Día 1"),
    'la fila del día repite el prefijo: "Día 1 · Día 1: Torso Pesado"');

  const hero = await page.getByTestId("hero-dia-hoy").innerText();
  const matchOrden = hero.match(/D[ií]a\s+(\d+)/i);
  const diaHero = matchOrden ? RUTINA.dias[Number(matchOrden[1]) - 1] : undefined;
  expect(diaHero, `el héroe debe mostrar un día válido de la rutina; se vio: "${hero}"`).toBeTruthy();
  await expect(page.getByTestId("hero-dia-hoy")).toContainText(`${diaHero!.ejercicios.length} ejercicios`);
  await page.getByTestId("empezar-dia-btn").click();
  const botones = page.locator('[data-testid^="exercise-select-btn-"]');
  await expect(botones).toHaveCount(diaHero!.ejercicios.length, { timeout: 30_000 });
  for (const [i, e] of diaHero!.ejercicios.entries()) await expect(botones.nth(i)).toContainText(e.nombre);
  await evidencia(page, info, "athlete-dia-en-curso");
  await activarSesionCoach(page);
}

test.describe("GOZS-303: QA humano — crear rutina desde cero en el constructor", () => {
  test.afterEach(async ({ request }) => {
    await request.delete(`${STUB}/__e2e/fixtures`);
  });

  test("desktop 1440×900: coach arma Hipertrofia 4 días, guarda, recarga, asigna y la alumna la ve igual", async ({ page }, info) => {
    await recorrido(page, info);
  });

  test.describe("mobile 390×844", () => {
    test.use({ viewport: { width: 390, height: 844 } });
    test("@mobile coach arma Hipertrofia 4 días, guarda, recarga, asigna y la alumna la ve igual", async ({ page }, info) => {
      await recorrido(page, info);
    });
  });
});
