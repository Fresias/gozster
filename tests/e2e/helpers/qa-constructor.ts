import { randomUUID } from "node:crypto";
import { expect, type Locator, type Page, type Route, type TestInfo } from "@playwright/test";
import type { DiaRutina, Ejercicio, EjercicioEnRutina, PlanEntrenamiento } from "@/types/database.types";

// Fixtures sintéticos y helpers compartidos por los specs de QA del constructor de rutinas (GOZS-303..311, GOZS-1240).
// La BD es un estado en memoria que emula el contrato actual de `guardar_rutina` (migración 20261202200000):
// control optimista (GZ011), preservación/reemplazo de días y ejercicios en transacción, limpieza de grupos de
// superserie de 1 y publicación en el stub (PUT /__e2e/fixtures) para que el SSR de la recarga lea lo guardado.
export const STUB = process.env.E2E_STUB_URL ?? "http://localhost:54321";
export const APP_URL = process.env.E2E_APP_URL ?? "http://localhost:3100";
export const COACH = "00000000-0000-4000-8000-000000000001";
export const ALUMNA = "00000000-0000-4000-8000-0000000000a1";
export const ALUMNA_NOMBRE = "Alumna Sintética QA";
export const ALUMNA_EMAIL = "alumna-qa@gozster.test";
export const AHORA = "2026-10-20T00:00:00.000Z";

export const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");

function crearSesion(id: string, email: string) {
  return {
    access_token: `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub: id, exp: 4102444800, role: "authenticated" })}.sig`,
    refresh_token: "e2e-refresh",
    expires_at: 4102444800,
    expires_in: 3600,
    token_type: "bearer",
    user: { id, aud: "authenticated", role: "authenticated", email, app_metadata: {}, user_metadata: {} },
  };
}

export const session = crearSesion(COACH, "coach-e2e@gozster.test");
export const alumnaSession = crearSesion(ALUMNA, ALUMNA_EMAIL);

export const COACH_PERFIL = {
  id: COACH,
  nombre_completo: "Coach Sintético QA",
  rol: "ADMIN",
  email: "coach-e2e@gozster.test",
  estado_cuenta: "ACTIVO",
};

export const ALUMNA_PERFIL = {
  id: ALUMNA,
  nombre_completo: ALUMNA_NOMBRE,
  nombre_preferido: "Alumna QA",
  rol: "ALUMNO",
  email: ALUMNA_EMAIL,
  estado_membresia: "ACTIVA",
  estado_cuenta: "ACTIVO",
  nivel_vista_alumno: "SIMPLE",
  profesor_asignado_id: COACH,
  fecha_baja: null,
  debe_cambiar_password: false,
  created_at: AHORA,
  updated_at: AHORA,
};

export const CONSENTIMIENTO_ALUMNA = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01",
  user_id: ALUMNA,
  version: "2026-12-v1",
  acepta_tratamiento: true,
  acepta_datos_salud: true,
  aceptado_at: AHORA,
  user_agent: "Playwright E2E",
  revocado_at: null,
};

const ejCatalogo = (nombre: string, ...musculos: string[]): Ejercicio => ({
  id: randomUUID(),
  nombre,
  comentario: null,
  url_video: null,
  musculos_principales: musculos,
  musculos_secundarios: [],
  creado_por: null,
  created_at: AHORA,
  updated_at: AHORA,
});

export const CATALOGO: Ejercicio[] = [
  ejCatalogo("Press de Banca Plano", "Pectoral"),
  ejCatalogo("Remo con Barra", "Dorsal"),
  ejCatalogo("Press Militar", "Deltoides"),
  ejCatalogo("Dominadas", "Dorsal"),
  ejCatalogo("Fondos en Paralelas", "Pectoral", "Tríceps"),
  ejCatalogo("Sentadilla Trasera", "Cuádriceps"),
  ejCatalogo("Peso Muerto Rumano", "Isquiotibiales"),
  ejCatalogo("Prensa de Piernas", "Cuádriceps"),
  ejCatalogo("Extensión de Cuádriceps", "Cuádriceps"),
  ejCatalogo("Elevación de Gemelos", "Gemelos"),
  ejCatalogo("Press Inclinado con Mancuernas", "Pectoral"),
  ejCatalogo("Jalón al Pecho", "Dorsal"),
  ejCatalogo("Elevaciones Laterales", "Deltoides"),
  ejCatalogo("Curl de Bíceps", "Bíceps"),
  ejCatalogo("Extensión de Tríceps en Polea", "Tríceps"),
  ejCatalogo("Hip Thrust", "Glúteos"),
  ejCatalogo("Zancadas Búlgaras", "Glúteos", "Cuádriceps"),
  ejCatalogo("Curl Femoral Tumbado", "Isquiotibiales"),
  ejCatalogo("Plancha Abdominal", "Core"),
  ejCatalogo("Rueda Abdominal", "Core"),
];
export const idDe = (nombre: string) => CATALOGO.find((x) => x.nombre === nombre)!.id;

// ss: clave de la superserie a la que pertenece (misma clave = mismo grupo en toda la rutina); sin clave = ejercicio suelto.
export type Ej = { nombre: string; series: string; reps: string; descanso: string; rpe: string; notas: string; ss?: string };
export type Dia = { nombre: string; ejercicios: Ej[] };
export const e = (nombre: string, series: string, reps: string, descanso: string, rpe: string, notas = ""): Ej =>
  ({ nombre, series, reps, descanso, rpe, notas });

// Rutina sintética base: combina piramidales coherentes con el número de series (GOZS-360),
// rangos con barra "/" (GOZS-1061/1062), producto NxM y repeticiones simples.
export const BASE: Dia[] = [
  { nombre: "Día 1: Torso Pesado", ejercicios: [
    e("Press de Banca Plano", "4", "12-10-8-6", "180", "8.5", "Pausa de 1 s en el pecho"),
    e("Remo con Barra", "4", "10", "120", "8", "Torso a 45°, sin tirón"),
    e("Press Militar", "3", "8/12", "120", "8", "Glúteos apretados"),
    e("Dominadas", "3", "10", "120", "9", "Rango completo"),
    e("Fondos en Paralelas", "3", "4x10", "90", "7.5", "Inclinación hacia adelante"),
  ] },
  { nombre: "Día 2: Pierna", ejercicios: [
    e("Sentadilla Trasera", "5", "12-10-8-6-4", "180", "8", "Profundidad: cadera bajo rodilla"),
    e("Peso Muerto Rumano", "4", "8/12", "150", "8", "Bisagra, barra pegada"),
    e("Prensa de Piernas", "3", "10", "120", "8.5"),
    e("Extensión de Cuádriceps", "3", "4x10", "60", "9", "Sin rebote"),
    e("Elevación de Gemelos", "4", "8/12", "60", "9", "Pausa arriba 2 s"),
  ] },
  { nombre: "Día 3: Torso Volumen", ejercicios: [
    e("Jalón al Pecho", "4", "10", "90", "8", "Codos hacia el bolsillo"),
    e("Press Inclinado con Mancuernas", "4", "8/12", "90", "8"),
  ] },
  { nombre: "Día 4: Pierna + Core", ejercicios: [
    e("Hip Thrust", "4", "8/12", "120", "8", "Mentón al pecho"),
    e("Curl Femoral Tumbado", "3", "4x10", "60", "8.5"),
    e("Plancha Abdominal", "3", "10", "45", "7", "10 = segundos x 3"),
  ] },
];

// ---------- "BD" emulada ----------
export type Db = {
  planes_entrenamiento: PlanEntrenamiento[];
  dias_rutina: DiaRutina[];
  ejercicios_en_rutina: EjercicioEnRutina[];
  errores_app: Record<string, unknown>[];
};

export class ErrorNegocio extends Error {}
export class ErrorConflicto extends Error {}

let seqTimestamp = Date.parse(AHORA);
export function siguienteTimestamp(): string {
  seqTimestamp = Math.max(Date.now(), seqTimestamp + 1_000);
  return new Date(seqTimestamp).toISOString();
}

export function insertarDias(db: Db, planId: string, dias: any[]) {
  dias.forEach((d, i) => {
    const dia = { id: randomUUID(), plan_id: planId, nombre: String(d.nombre ?? "").trim() || `Día ${i + 1}`, orden: i + 1, repetible: d.repetible ?? false, created_at: AHORA, updated_at: AHORA } as DiaRutina;
    db.dias_rutina.push(dia);
    const ejs = d.ejercicios ?? [];
    const conteoGrupos = new Map<number, number>();
    for (const x of ejs) {
      if (x.es_superserie && Number.isInteger(x.grupo_superserie) && x.grupo_superserie >= 1) {
        conteoGrupos.set(x.grupo_superserie, (conteoGrupos.get(x.grupo_superserie) ?? 0) + 1);
      }
    }
    ejs.forEach((x: any, j: number) => {
      const grupoValido = Boolean(x.es_superserie) && (conteoGrupos.get(x.grupo_superserie) ?? 0) >= 2;
      const rpeNum = x.rpe_objetivo === null || x.rpe_objetivo === undefined || String(x.rpe_objetivo).trim() === ""
        ? null
        : Number(x.rpe_objetivo);
      const fila = {
        id: randomUUID(), dia_id: dia.id, ejercicio_id: x.ejercicio_id, orden: j + 1,
        series: x.series, repeticiones: x.repeticiones, descanso_segundos: x.descanso_segundos ?? 90,
        descanso_max_segundos: x.descanso_max_segundos ?? null, // GOZS-1499 (20261221100000)
        rpe_objetivo: x.rpe_objetivo === null || x.rpe_objetivo === undefined || String(x.rpe_objetivo).trim() === "" ? null : String(x.rpe_objetivo),
        notas: x.notas ?? null,
        es_superserie: grupoValido, grupo_superserie: grupoValido ? x.grupo_superserie : null,
        tempo: x.tempo ?? "3-0-1-0", tempo_activo: x.tempo_activo ?? false, tipo_serie: x.tipo_serie ?? "NORMAL",
        force_rpe_required: x.force_rpe_required ?? false, created_at: AHORA, updated_at: AHORA,
      } as unknown as EjercicioEnRutina;
      if (!CATALOGO.some((c) => c.id === fila.ejercicio_id))
        throw new ErrorNegocio(`No se pudo guardar '${x.nombre}' (día ${i + 1}): el ejercicio ya no existe en el catálogo`);
      if (
        !Number.isInteger(fila.series) || fila.series < 1 || fila.series > 20 ||
        fila.descanso_segundos < 0 || fila.descanso_segundos > 900 ||
        (rpeNum !== null && (Number.isNaN(rpeNum) || rpeNum < 1 || rpeNum > 10)) ||
        !fila.repeticiones
      ) {
        throw new ErrorNegocio(`No se pudo guardar '${x.nombre}' (día ${i + 1}): revisa series, repeticiones y demás valores`);
      }
      db.ejercicios_en_rutina.push(fila);
    });
  });
}

export const aPayload = (dias: Dia[]) => dias.map((d) => ({
  nombre: d.nombre,
  ejercicios: d.ejercicios.map((x) => ({
    ejercicio_id: idDe(x.nombre), series: Number(x.series), repeticiones: x.reps, descanso_segundos: Number(x.descanso),
    rpe_objetivo: x.rpe, notas: x.notas || null, tempo: "2-0-1-0",
  })),
}));

export function plan(nombre: string, extra: Partial<PlanEntrenamiento>): PlanEntrenamiento {
  return {
    id: randomUUID(), profesor_id: COACH, alumno_id: null, nombre, comentarios: "Calentamiento: 10 min de movilidad.",
    etiqueta: null, tipo: "PLANTILLA", plan_origen_id: null, estado: "ACTIVO", fecha_inicio: AHORA, fecha_fin: null,
    created_at: AHORA, updated_at: AHORA, ...extra,
  };
}

export function sembrar(): { db: Db; plantillaId: string; planAlumnaId: string } {
  const db: Db = { planes_entrenamiento: [], dias_rutina: [], ejercicios_en_rutina: [], errores_app: [] };
  const plantilla = plan("Hipertrofia 4 días", {});
  const deAlumna = plan("Hipertrofia 4 días", { alumno_id: ALUMNA, tipo: "DE_ALUMNO", plan_origen_id: plantilla.id });
  db.planes_entrenamiento.push(deAlumna, plantilla);
  insertarDias(db, plantilla.id, aPayload(BASE));
  insertarDias(db, deAlumna.id, aPayload(BASE));
  return { db, plantillaId: plantilla.id, planAlumnaId: deAlumna.id };
}

// guardar_rutina en el lugar con control optimista (GZ011), alineado a 20261202200000.
export function guardarRutina(db: Db, p: any): string {
  const nombre = String(p.nombre ?? "").trim();
  if (!nombre) throw new ErrorNegocio("La rutina necesita un nombre");
  if (!Array.isArray(p.dias) || p.dias.length === 0) throw new ErrorNegocio("La rutina necesita al menos un día");
  const existente = db.planes_entrenamiento.find((x) => x.id === p.plan_id);
  if (!existente || p.como_nueva) throw new Error("QA constructor: estos specs solo editan rutinas existentes en el lugar");
  if (p.version && existente.updated_at !== p.version) {
    throw new ErrorConflicto("Esta rutina cambió en otra pestaña o dispositivo. Recarga para ver la última versión");
  }
  const viejos = new Set(db.dias_rutina.filter((d) => d.plan_id === existente.id).map((d) => d.id));
  const respaldo = { dias: [...db.dias_rutina], ejs: [...db.ejercicios_en_rutina] };
  db.dias_rutina = db.dias_rutina.filter((d) => !viejos.has(d.id));
  db.ejercicios_en_rutina = db.ejercicios_en_rutina.filter((x) => !viejos.has(x.dia_id));
  try {
    insertarDias(db, existente.id, p.dias);
  } catch (err) {
    Object.assign(db, { dias_rutina: respaldo.dias, ejercicios_en_rutina: respaldo.ejs });
    throw err;
  }
  Object.assign(existente, {
    nombre,
    comentarios: p.comentarios ?? null,
    etiqueta: p.etiqueta ?? null,
    estado: existente.alumno_id === null && p.estado ? p.estado : existente.estado,
    updated_at: siguienteTimestamp(),
  });
  return existente.id;
}

export async function activarSesionCoach(page: Page) {
  await page.context().addCookies([{ name: "sb-localhost-auth-token", value: `base64-${b64url(session)}`, url: APP_URL }]);
}

export async function activarSesionAlumna(page: Page) {
  await page.context().addCookies([{ name: "sb-localhost-auth-token", value: `base64-${b64url(alumnaSession)}`, url: APP_URL }]);
}

export async function publicar(page: Page, db: Db, soloPlanId?: string) {
  const planes = soloPlanId ? db.planes_entrenamiento.filter((x) => x.id === soloPlanId) : db.planes_entrenamiento;
  const diasIds = new Set(db.dias_rutina.filter((d) => planes.some((x) => x.id === d.plan_id)).map((d) => d.id));
  await page.request.put(`${STUB}/__e2e/fixtures`, {
    data: {
      rol: "ADMIN",
      user: session.user,
      perfil: COACH_PERFIL,
      alumnos: [ALUMNA_PERFIL],
      ejercicios: CATALOGO,
      planes_entrenamiento: planes,
      dias_rutina: db.dias_rutina.filter((d) => diasIds.has(d.id)),
      ejercicios_en_rutina: db.ejercicios_en_rutina.filter((x) => diasIds.has(x.dia_id)),
    },
  });
}

export async function publicarParaAlumna(page: Page, db: Db, soloPlanId?: string) {
  const planes = soloPlanId ? db.planes_entrenamiento.filter((x) => x.id === soloPlanId) : db.planes_entrenamiento;
  const diasIds = new Set(db.dias_rutina.filter((d) => planes.some((x) => x.id === d.plan_id)).map((d) => d.id));
  await page.request.put(`${STUB}/__e2e/fixtures`, {
    data: {
      rol: "ALUMNO",
      user: alumnaSession.user,
      perfil: ALUMNA_PERFIL,
      alumnos: [ALUMNA_PERFIL],
      ejercicios: CATALOGO,
      planes_entrenamiento: planes,
      dias_rutina: db.dias_rutina.filter((d) => diasIds.has(d.id)),
      ejercicios_en_rutina: db.ejercicios_en_rutina.filter((x) => diasIds.has(x.dia_id)),
      consentimientos_datos: [CONSENTIMIENTO_ALUMNA],
    },
  });
}

/** OPT-07: respuesta de `guardar_rutina_con_arbol` / `copiar_dia_a_rutina` (plan con su árbol). */
export function planConArbol(db: Db, id: string) {
  const dias = db.dias_rutina.filter((d) => d.plan_id === id).sort((a, b) => a.orden - b.orden);
  const ids = new Set(dias.map((d) => d.id));
  return {
    plan: db.planes_entrenamiento.find((x) => x.id === id),
    dias,
    ejercicios_en_rutina: db.ejercicios_en_rutina.filter((e) => ids.has(e.dia_id)),
  };
}
export function respuestaErrorRpc(err: unknown) {
  const code = err instanceof ErrorConflicto ? "GZ011" : err instanceof ErrorNegocio ? "GZ010" : "XX000";
  return {
    status: 400,
    contentType: "application/json",
    body: JSON.stringify({ code, message: (err as Error).message, details: null, hint: null }),
  };
}

export async function conectarBd(page: Page, db: Db) {
  // OPT-07: un viaje; la respuesta trae el plan con su árbol y los otros planes tocados.
  await page.route("**/rest/v1/rpc/guardar_rutina_con_arbol", async (route: Route) => {
    try {
      const id = guardarRutina(db, route.request().postDataJSON().p_payload);
      await publicar(page, db);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ...planConArbol(db, id), otros_planes: [] }),
      });
    } catch (err) {
      await route.fulfill(respuestaErrorRpc(err));
    }
  });
  await page.route("**/rest/v1/errores_app*", async (route) => {
    db.errores_app.push(route.request().postDataJSON());
    await route.fulfill({ status: 201, body: "" });
  });
}

// ---------- Interacción determinista (sin esperas fijas) ----------
export async function tipear(campo: Locator, texto: string) {
  await campo.scrollIntoViewIfNeeded();
  await campo.fill(texto);
}

export async function evidencia(page: Page, info: TestInfo, nombre: string) {
  const path = info.outputPath(`${nombre}.png`);
  await page.screenshot({ path, fullPage: true });
  await info.attach(nombre, { path, contentType: "image/png" });
}

/** Chequeo de bug: soft (el recorrido sigue) + screenshot si falla. */
export async function chequeoBug(page: Page, info: TestInfo, nombre: string, ok: boolean, mensaje: string) {
  expect.soft(ok, `${nombre}: ${mensaje}`).toBe(true);
  if (!ok) await evidencia(page, info, nombre);
}

/** Como lo hace mucha gente: va al final del campo, borra con Backspace y escribe. */
export async function borrarYTipear(campo: Locator, texto: string) {
  await campo.scrollIntoViewIfNeeded();
  await campo.click();
  await campo.press("End");
  const actual = await campo.inputValue();
  for (let k = 0; k < actual.length; k++) await campo.press("Backspace");
  await campo.pressSequentially(texto);
}

export const builder = (page: Page) => page.getByTestId("routine-builder-modal");
export const tarjetas = (page: Page) => builder(page).locator("h4");
export const numeros = (page: Page) => builder(page).locator("span", { hasText: /^#\d+$/ });
export const campoNotas = (page: Page) => builder(page).getByPlaceholder("Notas técnicas del coach para el atleta...");
export const indice = (dia: Dia, nombre: string) => dia.ejercicios.findIndex((x) => x.nombre === nombre);
/** Cabecera de la tarjeta del ejercicio i del día abierto (número, nombre y badges). */
export const cabecera = (page: Page, i: number) => tarjetas(page).nth(i).locator("xpath=..");
/** Tarjeta completa del ejercicio i (cabecera, banner de superserie, campos y botones). */
export const tarjeta = (page: Page, i: number) => cabecera(page, i).locator("xpath=../..");
/** Badge "Superserie A<n>" del ejercicio i, o null si es un ejercicio suelto. */
export async function etiquetaSs(page: Page, i: number): Promise<string | null> {
  const badge = cabecera(page, i).getByText(/^Superserie A\d+$/);
  return (await badge.count()) ? (await badge.textContent())!.trim() : null;
}
/** Agrupa por igualdad: cada elemento pasa a ser la posición del primero de su grupo (null = suelto). */
export const particion = (claves: (string | number | null | undefined)[]) =>
  claves.map((k) => (k === null || k === undefined ? null : claves.indexOf(k)));

/** Un ejercicio intermedio de una superserie tiene descanso inmediato (0s) en UI y BD. */
export const esIntermedioSs = (dia: Dia, i: number): boolean => {
  const ss = dia.ejercicios[i]?.ss;
  return Boolean(ss) && dia.ejercicios.slice(i + 1).some((x) => x.ss === ss);
};

export async function irAlDia(page: Page, dia: Dia) {
  await builder(page).getByRole("button", { name: `${dia.nombre} (${dia.ejercicios.length})` }).click();
  await expect(builder(page).getByTestId("day-name-input")).toHaveValue(dia.nombre);
}

/** Lo que muestra el constructor del día seleccionado: orden, numeración #1..#n sin huecos y cada campo. */
export async function verificarDia(page: Page, info: TestInfo, dia: Dia, etapa: string) {
  const m = builder(page);
  await irAlDia(page, dia);
  try {
    await expect(tarjetas(page)).toHaveText(dia.ejercicios.map((x) => x.nombre));
    await expect(numeros(page)).toHaveText(dia.ejercicios.map((_, i) => `#${i + 1}`));
    for (const [i, x] of dia.ejercicios.entries()) {
      const descansoEsperado = esIntermedioSs(dia, i) ? "0" : x.descanso;
      await expect(m.getByTestId("exercise-series-input").nth(i), `${x.nombre}: series`).toHaveValue(x.series);
      await expect(m.getByTestId("exercise-reps-input").nth(i), `${x.nombre}: reps`).toHaveValue(x.reps);
      await expect(m.getByTestId("exercise-rest-input").nth(i), `${x.nombre}: descanso`).toHaveValue(descansoEsperado);
      await expect(m.getByTestId("exercise-rpe-input").nth(i), `${x.nombre}: RPE`).toHaveValue(x.rpe);
      await expect(campoNotas(page).nth(i), `${x.nombre}: notas`).toHaveValue(x.notas);
    }
    const etiquetas = await Promise.all(dia.ejercicios.map((_, i) => etiquetaSs(page, i)));
    expect(particion(etiquetas), `${dia.nombre}: superseries agrupadas como se armaron (${etiquetas.join(", ")})`)
      .toEqual(particion(dia.ejercicios.map((x) => x.ss)));
  } catch (err) {
    await evidencia(page, info, `fallo-${etapa}-${dia.nombre.replace(/\W+/g, "_")}`);
    throw err;
  }
}

/**
 * Estado en BD del plan editado: mismo id, días 1..n, ejercicios con orden 1..n sin huecos ni duplicados, cada campo,
 * superseries agrupadas igual que en la rutina (en todo el plan, no solo por día) y sin huérfanos.
 */
export function verificarBd(db: Db, planId: string, esperado: Dia[]) {
  const dias = db.dias_rutina.filter((d) => d.plan_id === planId).sort((a, b) => a.orden - b.orden);
  expect(dias.map((d) => [d.orden, d.nombre])).toEqual(esperado.map((d, i) => [i + 1, d.nombre]));
  const planes = new Set(db.planes_entrenamiento.map((x) => x.id));
  const diasIds = new Set(db.dias_rutina.map((d) => d.id));
  expect(db.dias_rutina.filter((d) => !planes.has(d.plan_id)), "dias_rutina huérfanos").toEqual([]);
  expect(db.ejercicios_en_rutina.filter((x) => !diasIds.has(x.dia_id)), "ejercicios_en_rutina huérfanos").toEqual([]);
  const filasPlan = dias.flatMap((d) => db.ejercicios_en_rutina.filter((x) => x.dia_id === d.id).sort((a, b) => a.orden - b.orden));
  expect(filasPlan.map((f) => f.es_superserie), "es_superserie").toEqual(esperado.flatMap((d) => d.ejercicios.map((x) => !!x.ss)));
  expect(particion(filasPlan.map((f) => f.grupo_superserie as number | null)), "grupo_superserie agrupa como en la UI")
    .toEqual(particion(esperado.flatMap((d) => d.ejercicios.map((x) => x.ss))));
  for (const [i, dia] of esperado.entries()) {
    const filas = db.ejercicios_en_rutina.filter((x) => x.dia_id === dias[i]!.id).sort((a, b) => a.orden - b.orden);
    expect(filas.map((f) => f.orden), `${dia.nombre}: orden sin huecos ni duplicados`).toEqual(filas.map((_, j) => j + 1));
    expect(
      filas.map((f) => ({ id: f.ejercicio_id, series: f.series, reps: f.repeticiones, desc: f.descanso_segundos, rpe: Number(f.rpe_objetivo), notas: f.notas ?? "" })),
      `${dia.nombre}: ejercicios_en_rutina`,
    ).toEqual(dia.ejercicios.map((x, idx) => ({
      id: idDe(x.nombre),
      series: Number(x.series),
      reps: x.reps,
      desc: esIntermedioSs(dia, idx) ? 0 : Number(x.descanso),
      rpe: Number(x.rpe),
      notas: x.notas,
    })));
  }
}

export async function agregar(page: Page, dia: Dia, x: Ej) {
  const m = builder(page);
  await m.getByTestId("open-exercise-catalog-btn").click();
  await tipear(page.getByTestId("catalog-search-input"), x.nombre);
  await page.locator("div.s-fila", { has: page.getByText(x.nombre, { exact: true }) }).first()
    .getByRole("button", { name: "Agregar", exact: true }).click();
  dia.ejercicios.push({ ...x });
  const i = dia.ejercicios.length - 1;
  await expect(tarjetas(page).nth(i)).toHaveText(x.nombre);
  // La ventana del catálogo se cierra con salida animada: hasta que se desmonta sigue siendo modal.
  await expect(page.getByRole("dialog", { name: /Catálogo Maestro/ })).toBeHidden();
  await editar(page, dia, x.nombre, x);
}

export async function editar(page: Page, dia: Dia, nombre: string, cambios: Partial<Ej>) {
  const m = builder(page);
  const i = indice(dia, nombre);
  if (cambios.series !== undefined) await tipear(m.getByTestId("exercise-series-input").nth(i), cambios.series);
  if (cambios.reps !== undefined) await tipear(m.getByTestId("exercise-reps-input").nth(i), cambios.reps);
  if (cambios.descanso !== undefined) {
    const restInput = m.getByTestId("exercise-rest-input").nth(i);
    if (!(await restInput.isDisabled())) await tipear(restInput, cambios.descanso);
  }
  if (cambios.rpe !== undefined) await tipear(m.getByTestId("exercise-rpe-input").nth(i), cambios.rpe);
  if (cambios.notas !== undefined) await tipear(campoNotas(page).nth(i), cambios.notas);
  Object.assign(dia.ejercicios[i]!, cambios);
}

export async function borrar(page: Page, dia: Dia, nombre: string) {
  await builder(page).getByRole("button", { name: `Eliminar ${nombre}`, exact: true }).click();
  dia.ejercicios.splice(indice(dia, nombre), 1);
  await expect(tarjetas(page)).toHaveCount(dia.ejercicios.length);
}

export async function mover(page: Page, dia: Dia, nombre: string, sentido: "Subir" | "Bajar", veces = 1) {
  for (let k = 0; k < veces; k++) {
    await builder(page).getByRole("button", { name: `${sentido} orden de ${nombre}`, exact: true }).click();
    const i = indice(dia, nombre);
    const paso = sentido === "Subir" ? -1 : 1;
    let destino = i + paso;
    const g = dia.ejercicios[destino]?.ss ?? null;
    const miG = dia.ejercicios[i]!.ss ?? null;
    if (g !== null && g !== miG) {
      while (destino + paso >= 0 && destino + paso < dia.ejercicios.length && (dia.ejercicios[destino + paso]?.ss ?? null) === g) {
        destino += paso;
      }
    }
    const [x] = dia.ejercicios.splice(i, 1);
    dia.ejercicios.splice(destino, 0, x!);
    await expect(tarjetas(page).nth(destino)).toHaveText(nombre);
  }
}

export async function abrirRutinaDeAlumna(page: Page) {
  await expect(page.getByTestId("rutinas-library")).toBeVisible({ timeout: 60_000 });
  await page.getByTestId("tab-de-alumnos").click();
  const item = page.getByTestId("rutina-item").filter({ hasText: ALUMNA_NOMBRE });
  await expect(item).toHaveCount(1);
  await expect(item).toContainText("Vigente");
  await item.getByTestId("rutina-acciones-btn").click();
  await page.getByRole("menuitem", { name: "Editar" }).click();
  await expect(builder(page)).toBeVisible();
  await expect(builder(page).locator("label:has-text('Nombre de la Rutina') + input")).toHaveValue("Hipertrofia 4 días");
}

export async function guardarYComprobar(page: Page, info: TestInfo, db: Db, planAlumnaId: string, rutina: Dia[], etapa: string) {
  const m = builder(page);
  await m.getByTestId("save-routine-to-supabase-btn").click();
  await expect(m.getByTestId("save-routine-success")).toBeVisible();
  await expect(m).toBeHidden();
  expect(db.errores_app, `${etapa}: sin filas nuevas en errores_app`).toEqual([]);
  expect(db.planes_entrenamiento.find((x) => x.id === planAlumnaId), `${etapa}: se edita en el lugar y sigue ACTIVO`)
    .toMatchObject({ alumno_id: ALUMNA, tipo: "DE_ALUMNO", estado: "ACTIVO", nombre: "Hipertrofia 4 días" });
  expect(db.planes_entrenamiento, `${etapa}: no aparecen planes nuevos`).toHaveLength(2);
  verificarBd(db, planAlumnaId, rutina);

  await page.reload();
  await abrirRutinaDeAlumna(page);
  for (const dia of rutina) await verificarDia(page, info, dia, `${etapa}-recarga`);
}

export async function prepararSesion(page: Page) {
  await activarSesionCoach(page);
  // Solo la primera vez: la Athlete App conserva su store persistido entre visitas (clave por usuario).
  await page.addInitScript((userId: string) => {
    const key = `gozster-athlete-store:${userId}`;
    const payload = JSON.stringify({ state: { onboardingCompletado: true, nivelVistaAlumno: "SIMPLE", membershipStatus: "ACTIVE" }, version: 2 });
    if (!window.localStorage.getItem(key)) window.localStorage.setItem(key, payload);
    if (!window.localStorage.getItem("gozster-athlete-store")) window.localStorage.setItem("gozster-athlete-store", payload);
  }, ALUMNA);
}

export async function athleteApp(page: Page, db: Db, planAlumnaId: string, rutina: Dia[]) {
  await publicarParaAlumna(page, db, planAlumnaId);
  await activarSesionAlumna(page);
  await page.goto("/athlete");
  await expect(page.getByTestId("inicio-mis-dias-container")).toBeVisible({ timeout: 60_000 });
  const filas = page.locator('[data-testid^="dia-row-"]');
  await expect(filas).toHaveCount(rutina.length);
  for (const [i, dia] of rutina.entries()) await expect(filas.nth(i)).toContainText(dia.nombre);
  const hoy = rutina[0]!;
  await expect(page.getByTestId("hero-dia-hoy")).toContainText("Día 1");
  await expect(page.getByTestId("hero-dia-hoy")).toContainText(`${hoy.ejercicios.length} ejercicios`);
  await page.getByTestId("empezar-dia-btn").click();
  const botones = page.locator('[data-testid^="exercise-select-btn-"]');
  await expect(botones).toHaveCount(hoy.ejercicios.length, { timeout: 30_000 });
  for (const [i, x] of hoy.ejercicios.entries()) await expect(botones.nth(i)).toContainText(x.nombre);
  await activarSesionCoach(page);
}
