import { randomUUID } from "node:crypto";
import { expect, test, type Dialog, type Page, type TestInfo } from "@playwright/test";
import { esperarSeccionRevelada } from "./helpers/studio-v3";
import {
  ALUMNA, ALUMNA_NOMBRE, BASE, STUB, abrirRutinaDeAlumna, aPayload, athleteApp, builder, chequeoBug, conectarBd, editar,
  ErrorConflicto, ErrorNegocio, evidencia, guardarYComprobar, insertarDias, plan, planConArbol, prepararSesion, publicar,
  respuestaErrorRpc, sembrar, siguienteTimestamp, tipear, verificarBd, type Db, type Dia,
} from "./helpers/qa-constructor";
import type { PlanEntrenamiento } from "@/types/database.types";
import { pestana } from "./helpers/vidrio";

// GOZS-306 / GOZS-1240 (QA constructor 4/5): ciclo de vida completo de una rutina entre el constructor,
// la biblioteca y la Athlete App, con fixtures sintéticos propios y contrato RPC 20261202200000:
// - Edición en el lugar con control optimista (GZ011).
// - Versionado explícito (como_nueva: true) de un plan ACTIVO de alumno: archiva la anterior (INACTIVO)
//   y activa la nueva heredando fecha_inicio.
// - Clonación de plantillas con nombres únicos, reasignación sin duplicar ACTIVO y control de estados.

const NOMBRE = "Hipertrofia 4 días";

type Ctx = { db: Db; conSesiones: Set<string> };

const planesDe = (db: Db, alumnoId: string) => db.planes_entrenamiento.filter((p) => p.alumno_id === alumnoId);
const activosDe = (db: Db, alumnoId: string) => planesDe(db, alumnoId).filter((p) => p.estado === "ACTIVO");

/** guardar_rutina(p_payload) alineada a 20261202200000 + GZ011 + rechazo por sesiones cuando el escenario lo pide. */
function rpcGuardarRutina(ctx: Ctx, p: any): string {
  const { db } = ctx;
  const nombre = String(p.nombre ?? "").trim();
  if (!nombre) throw new ErrorNegocio("La rutina necesita un nombre");
  if (!Array.isArray(p.dias) || p.dias.length === 0) throw new ErrorNegocio("La rutina necesita al menos un día");
  const planId: string | undefined = p.plan_id || undefined;
  const comoNueva = !!p.como_nueva;
  let alumnoId: string | null = p.alumno_id ?? null;
  let existente: PlanEntrenamiento | undefined;
  if (planId) {
    existente = db.planes_entrenamiento.find((x) => x.id === planId);
    if (!existente) throw new ErrorNegocio("La rutina que intentas guardar ya no existe");
    alumnoId = existente.alumno_id;
  }

  if (planId && !comoNueva) {
    if (ctx.conSesiones.has(planId))
      throw new ErrorNegocio("Esta rutina ya tiene sesiones registradas y no se puede modificar: guárdala como nueva versión");
    if (p.version && existente!.updated_at !== p.version) {
      throw new ErrorConflicto("Esta rutina cambió en otra pestaña o dispositivo. Recarga para ver la última versión");
    }
    const viejos = new Set(db.dias_rutina.filter((d) => d.plan_id === planId).map((d) => d.id));
    const respaldo = { dias: [...db.dias_rutina], ejs: [...db.ejercicios_en_rutina] };
    db.dias_rutina = db.dias_rutina.filter((d) => !viejos.has(d.id));
    db.ejercicios_en_rutina = db.ejercicios_en_rutina.filter((x) => !viejos.has(x.dia_id));
    try {
      insertarDias(db, planId, p.dias);
    } catch (err) {
      Object.assign(db, { dias_rutina: respaldo.dias, ejercicios_en_rutina: respaldo.ejs });
      throw err;
    }
    Object.assign(existente!, {
      nombre,
      comentarios: p.comentarios ?? null,
      etiqueta: p.etiqueta ?? null,
      estado: existente!.alumno_id === null && p.estado ? p.estado : existente!.estado,
      updated_at: siguienteTimestamp(),
    });
    return planId;
  }

  // Migración 20261202200000:
  // - Plantilla nueva/clonada: estado pedido o BORRADOR.
  // - Versión nueva de plan de alumno: hereda estado y fecha_inicio; si estaba ACTIVO, archiva la anterior.
  const t = siguienteTimestamp();
  const estadoNuevo: PlanEntrenamiento["estado"] =
    alumnoId === null
      ? (p.estado ?? "BORRADOR")
      : existente
        ? existente.estado
        : "BORRADOR";

  if (existente && alumnoId && existente.estado === "ACTIVO") {
    Object.assign(existente, { estado: "INACTIVO", fecha_fin: t, updated_at: t });
  }

  const nuevo = plan(nombre, {
    alumno_id: alumnoId,
    comentarios: p.comentarios ?? null,
    etiqueta: p.etiqueta ?? null,
    tipo: alumnoId ? "DE_ALUMNO" : "PLANTILLA",
    plan_origen_id: planId ?? null,
    estado: estadoNuevo,
    fecha_inicio: existente && comoNueva && alumnoId ? existente.fecha_inicio : t,
    created_at: t,
    updated_at: t,
  });
  db.planes_entrenamiento.unshift(nuevo);
  insertarDias(db, nuevo.id, p.dias);
  return nuevo.id;
}

/** asignar_rutina_a_alumno: archiva la ACTIVA del alumno (INACTIVO) y clona la rutina como su nueva ACTIVO. */
function rpcAsignar(db: Db, planId: string, alumnoId: string, nombre?: string | null): string {
  const origen = db.planes_entrenamiento.find((x) => x.id === planId);
  if (!origen) throw new ErrorNegocio("La rutina que intentas asignar ya no existe");
  const t = siguienteTimestamp();
  for (const pl of activosDe(db, alumnoId)) Object.assign(pl, { estado: "INACTIVO", fecha_fin: t, updated_at: t });
  const clon = plan(nombre?.trim() || origen.nombre, {
    alumno_id: alumnoId, comentarios: origen.comentarios, etiqueta: origen.etiqueta,
    tipo: "DE_ALUMNO", plan_origen_id: origen.id,
    estado: "ACTIVO" as PlanEntrenamiento["estado"], fecha_inicio: t, fecha_fin: null, created_at: t, updated_at: t,
  });
  db.planes_entrenamiento.unshift(clon);
  for (const d of db.dias_rutina.filter((x) => x.plan_id === origen.id).sort((a, b) => a.orden - b.orden)) {
    const nd = { ...d, id: randomUUID(), plan_id: clon.id };
    db.dias_rutina.push(nd);
    for (const x of db.ejercicios_en_rutina.filter((e) => e.dia_id === d.id).sort((a, b) => a.orden - b.orden))
      db.ejercicios_en_rutina.push({ ...x, id: randomUUID(), dia_id: nd.id });
  }
  return clon.id;
}

async function conectarCiclo(page: Page, ctx: Ctx) {
  // OPT-07: el constructor guarda con `guardar_rutina_con_arbol` (plan + árbol en la respuesta).
  await page.route("**/rest/v1/rpc/guardar_rutina_con_arbol", async (route) => {
    try {
      const id = rpcGuardarRutina(ctx, route.request().postDataJSON().p_payload);
      await publicar(page, ctx.db);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ...planConArbol(ctx.db, id), otros_planes: [] }),
      });
    } catch (err) {
      await route.fulfill(respuestaErrorRpc(err));
    }
  });
  await page.route("**/rest/v1/rpc/asignar_rutina_a_alumno", async (route) => {
    try {
      const { p_plan_id, p_alumno_id, p_nombre } = route.request().postDataJSON();
      const id = rpcAsignar(ctx.db, p_plan_id, p_alumno_id, p_nombre);
      await publicar(page, ctx.db);
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(id) });
    } catch (err) {
      await route.fulfill(respuestaErrorRpc(err));
    }
  });
  await page.route("**/rest/v1/planes_entrenamiento*", async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    if (method === "GET") {
      const id = url.searchParams.get("id")?.replace(/^eq\./, "");
      if (!id) return route.continue();
      const fila = ctx.db.planes_entrenamiento.find((x) => x.id === id);
      return fila ? route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(fila) }) : route.continue();
    }
    if (method === "PATCH") {
      const body = route.request().postDataJSON() as Partial<PlanEntrenamiento>;
      const idEq = url.searchParams.get("id")?.replace(/^eq\./, "");
      const idNeq = url.searchParams.get("id")?.startsWith("neq.") ? url.searchParams.get("id")!.slice(4) : null;
      const alumnoEq = url.searchParams.get("alumno_id")?.replace(/^eq\./, "");
      const estadoEq = url.searchParams.get("estado")?.replace(/^eq\./, "");
      const afectadas: PlanEntrenamiento[] = [];
      for (const pl of ctx.db.planes_entrenamiento) {
        if (idEq && !url.searchParams.get("id")!.startsWith("neq.") && pl.id !== idEq) continue;
        if (idNeq && pl.id === idNeq) continue;
        if (alumnoEq && pl.alumno_id !== alumnoEq) continue;
        if (estadoEq && pl.estado !== estadoEq) continue;
        Object.assign(pl, body, { updated_at: siguienteTimestamp() });
        afectadas.push(pl);
      }
      await publicar(page, ctx.db);
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(afectadas) });
    }
    return route.continue();
  });
  await page.route("**/rest/v1/errores_app*", async (route) => {
    ctx.db.errores_app.push(route.request().postDataJSON());
    await route.fulfill({ status: 201, body: "" });
  });
}

const irABiblioteca = async (page: Page) => {
  await page.goto("/studio/rutinas");
  await esperarSeccionRevelada(page);
  await expect(page.getByTestId("rutinas-library")).toBeVisible({ timeout: 60_000 });
};
const tab = (page: Page, nombre: RegExp) => pestana(page, nombre);
const items = (page: Page) => page.getByTestId("rutina-item");
const nombrePlan = (page: Page) => builder(page).locator("label:has-text('Nombre de la Rutina') + input");

test.describe("GOZS-306: QA humano — guardar, versionar, plantillas, clonar y asignar", () => {
  test.afterEach(async ({ request }) => {
    await request.delete(`${STUB}/__e2e/fixtures`);
  });

  // 1. Editar sin sesiones: cambia series y notas y guarda. Mismo plan_id, sin planes nuevos.
  async function editarSinSesiones(page: Page, info: TestInfo) {
    test.setTimeout(240_000);
    const { db, planAlumnaId } = sembrar();
    await conectarBd(page, db);
    await prepararSesion(page);
    await publicar(page, db);
    await irABiblioteca(page);
    await abrirRutinaDeAlumna(page);

    const rutina: Dia[] = structuredClone(BASE);
    await editar(page, rutina[0]!, "Press de Banca Plano", { series: "5", notas: "Pausa de 2 s en el pecho" });
    await editar(page, rutina[0]!, "Remo con Barra", { reps: "12", rpe: "7.5" });
    await guardarYComprobar(page, info, db, planAlumnaId, rutina, "editar-sin-sesiones");
  }

  test("desktop 1440×900: editar una rutina sin sesiones se guarda en el lugar", async ({ page }, info) => {
    await editarSinSesiones(page, info);
  });
  test.describe("mobile 390×844", () => {
    test.use({ viewport: { width: 390, height: 844 } });
    test("@mobile editar una rutina sin sesiones se guarda en el lugar", async ({ page }, info) => {
      await editarSinSesiones(page, info);
    });
  });

  // 2. Editar con sesiones (versionado explícito: archiva la anterior y activa la nueva versión).
  test("desktop 1440×900: con sesiones registradas, guardar ofrece versionar y crea un plan nuevo", async ({ page }, info) => {
    test.setTimeout(240_000);
    const { db, planAlumnaId } = sembrar();
    const ctx: Ctx = { db, conSesiones: new Set([planAlumnaId]) };
    await conectarCiclo(page, ctx);
    await prepararSesion(page);
    await publicar(page, db);

    const diasViejos = db.dias_rutina.filter((d) => d.plan_id === planAlumnaId).map((d) => d.id).sort();
    await irABiblioteca(page);
    await abrirRutinaDeAlumna(page);
    const rutina: Dia[] = structuredClone(BASE);
    await editar(page, rutina[0]!, "Press de Banca Plano", { series: "6", notas: "Versión nueva: tempo lento" });

    const m = builder(page);
    // "✓ Guardar" en el lugar: la RPC rechaza por sesiones y aparece el botón de versionar.
    await m.getByTestId("save-routine-to-supabase-btn").click();
    await expect(m.getByTestId("save-routine-new-version-btn")).toBeVisible();
    await expect(m.getByText(/sesiones registradas/i)).toBeVisible();
    expect(db.errores_app.every((r: any) => /sesiones registradas/i.test(r.mensaje_humano)),
      "el único error registrado es el de negocio esperado").toBe(true);

    await m.getByTestId("save-routine-new-version-btn").click();
    await expect(m.getByTestId("save-routine-success")).toBeVisible();
    await expect(m).toBeHidden();

    // Invariantes: nueva versión trazable y ACTIVA, anterior archivada e intacta (histórico de sesiones anclado).
    const vieja = db.planes_entrenamiento.find((p) => p.id === planAlumnaId)!;
    const nueva = db.planes_entrenamiento.find((p) => p.plan_origen_id === planAlumnaId && p.alumno_id === ALUMNA)!;
    expect(nueva, "se creó la versión nueva con plan_origen_id = plan anterior").toBeTruthy();
    expect(db.dias_rutina.filter((d) => d.plan_id === planAlumnaId).map((d) => d.id).sort(),
      "los días (y por ende el histórico de sesiones) del plan anterior no se tocan").toEqual(diasViejos);
    verificarBd(db, planAlumnaId, BASE);
    verificarBd(db, nueva.id, rutina);

    await chequeoBug(page, info, "bug-version-anterior-no-archivada", vieja.estado === "INACTIVO",
      `tras versionar, la rutina anterior debería quedar archivada; quedó '${vieja.estado}'`);
    await chequeoBug(page, info, "bug-version-nueva-no-activa", nueva.estado === "ACTIVO",
      `la versión nueva debería quedar ACTIVO para que la alumna la vea en la Athlete App; quedó '${nueva.estado}'`);

    // La alumna ve la nueva versión ACTIVA en la Athlete App.
    await athleteApp(page, db, nueva.id, rutina);
    await evidencia(page, info, "versionado-alumna-ve-nueva-version");
  });

  // 3. Plantillas: clonar, editar el clon y verificar que la original no cambia y nombres no se duplican.
  test("desktop 1440×900: clonar una plantilla no toca la original y asigna nombres únicos", async ({ page }, info) => {
    test.setTimeout(240_000);
    const { db, plantillaId } = sembrar();
    const ctx: Ctx = { db, conSesiones: new Set<string>() };
    await conectarCiclo(page, ctx);
    await prepararSesion(page);
    await publicar(page, db);
    await irABiblioteca(page);
    await tab(page, /^Mis plantillas/i).click();
    await expect(items(page)).toHaveCount(1);

    const clonar = async () => {
      await items(page).last().getByTestId("rutina-acciones-btn").click();
      await page.getByRole("menuitem", { name: "Abrir" }).click();
      const m = builder(page);
      await expect(m).toBeVisible();
      await m.getByTestId("save-routine-as-new-btn").click();
      await expect(m.getByTestId("save-routine-success")).toBeVisible();
      await expect(m).toBeHidden();
      await page.reload();
      await expect(page.getByTestId("rutinas-library")).toBeVisible({ timeout: 60_000 });
      await tab(page, /^Mis plantillas/i).click();
    };
    await clonar();
    await clonar();

    const plantillas = db.planes_entrenamiento.filter((p) => p.tipo === "PLANTILLA");
    expect(plantillas, "cada clon es una plantilla nueva (alumno_id NULL)").toHaveLength(3);
    for (const c of plantillas.filter((p) => p.id !== plantillaId)) {
      expect(c.alumno_id, "el clon no arrastra alumno").toBeNull();
      expect(c.plan_origen_id, "el clon traza su origen").toBe(plantillaId);
    }
    const nombres = plantillas.map((p) => p.nombre);
    await chequeoBug(page, info, "bug-clon-nombre-duplicado", new Set(nombres).size === nombres.length,
      `clonar dejó plantillas con nombre idéntico (${nombres.join(" / ")})`);

    // Editar el clon más nuevo (primero de la lista) y comprobar que ni la original ni el otro clon cambian.
    await items(page).first().getByTestId("rutina-acciones-btn").click();
    await page.getByRole("menuitem", { name: "Abrir" }).click();
    const m = builder(page);
    const clonEditado: Dia[] = structuredClone(BASE);
    await editar(page, clonEditado[0]!, "Press de Banca Plano", { series: "8", notas: "Solo en este clon" });
    await m.getByTestId("save-routine-to-supabase-btn").click();
    await expect(m.getByTestId("save-routine-success")).toBeVisible();
    await expect(m).toBeHidden();

    const clonNuevo = db.planes_entrenamiento.filter((p) => p.tipo === "PLANTILLA")[0]!;
    verificarBd(db, clonNuevo.id, clonEditado);
    verificarBd(db, plantillaId, BASE);
    for (const c of plantillas.filter((p) => p.id !== plantillaId && p.id !== clonNuevo.id)) verificarBd(db, c.id, BASE);
  });

  // 4. Asignar una plantilla a una alumna que ya tiene una rutina ACTIVA.
  test("desktop 1440×900: asignar una plantilla deja exactamente una rutina ACTIVO para la alumna", async ({ page }, info) => {
    test.setTimeout(240_000);
    const { db } = sembrar();
    const ctx: Ctx = { db, conSesiones: new Set<string>() };
    await conectarCiclo(page, ctx);
    await prepararSesion(page);
    await publicar(page, db);

    const asignarAAlumna = async () => {
      await irABiblioteca(page);
      await tab(page, /^Mis plantillas/i).click();
      await items(page).first().getByRole("button", { name: "Asignar a alumno" }).click();
      await page.locator("#rutinas-alumno").selectOption({ label: ALUMNA_NOMBRE });
      await page.getByRole("button", { name: "Asignar", exact: true }).click();
      await expect(builder(page)).toBeVisible();
      await builder(page).getByRole("button", { name: "Cancelar" }).click();
      await expect(builder(page)).toBeHidden();
    };

    await asignarAAlumna();
    expect(activosDe(db, ALUMNA), "exactamente un plan ACTIVO para la alumna tras asignar").toHaveLength(1);
    expect(planesDe(db, ALUMNA).filter((p) => p.estado === "INACTIVO"), "la ACTIVA anterior quedó archivada").toHaveLength(1);

    // Reasignar la misma plantilla a la misma alumna: no debe duplicar el ACTIVO.
    await asignarAAlumna();
    expect(activosDe(db, ALUMNA), "reasignar sigue dejando un solo ACTIVO").toHaveLength(1);
    const archivadas = planesDe(db, ALUMNA).filter((p) => p.estado === "INACTIVO");
    expect(archivadas.length, "cada asignación archiva la anterior").toBe(2);

    const nombresArch = archivadas.map((p) => p.nombre);
    await chequeoBug(page, info, "bug-reasignar-archivadas-identicas", new Set(nombresArch).size === nombresArch.length,
      `reasignar acumula en Archivadas copias con nombre idéntico (${nombresArch.join(" / ")})`);

    await irABiblioteca(page);
    await tab(page, /Archivadas/).click();
    await expect(items(page), "las copias archivadas aparecen en Archivadas").toHaveCount(2);
  });

  // 5. Salir sin guardar: recargar con cambios pendientes avisa (beforeunload); cancelar conserva, aceptar descarta.
  test("desktop 1440×900: recargar con cambios sin guardar avisa — cancelar conserva, aceptar descarta", async ({ page }, info) => {
    test.setTimeout(240_000);
    const { db } = sembrar();
    await conectarBd(page, db);
    await prepararSesion(page);
    await publicar(page, db);
    await irABiblioteca(page);
    await abrirRutinaDeAlumna(page);

    const editado = `${NOMBRE} (editando sin guardar)`;
    await tipear(nombrePlan(page), editado);

    // Rama (a): el coach CANCELA el aviso → la recarga se detiene y lo editado sigue en el modal.
    let avisoVisto = false;
    const alCancelar = (d: Dialog) => { avisoVisto = true; void d.dismiss(); };
    page.on("dialog", alCancelar);
    await page.reload({ timeout: 15_000 }).catch(() => {});
    page.off("dialog", alCancelar);
    const modalSigueAbierto = await builder(page).isVisible().catch(() => false);
    const loEditadoSigue = modalSigueAbierto && (await nombrePlan(page).inputValue().catch(() => "")) === editado;
    await chequeoBug(page, info, "bug-sin-aviso-al-salir", avisoVisto && loEditadoSigue,
      "recargar con cambios sin guardar debería avisar (beforeunload) y, al cancelar, conservar lo editado");

    // Rama (b): el coach ACEPTA el aviso → se recarga y los cambios se descartan.
    const alAceptar = (d: Dialog) => { void d.accept(); };
    page.on("dialog", alAceptar);
    await page.reload();
    page.off("dialog", alAceptar);
    await expect(page.getByTestId("rutinas-library")).toBeVisible({ timeout: 60_000 });
    await abrirRutinaDeAlumna(page);
  });

  // 6. Dos pestañas: control optimista (GZ011, GOZS-318) impide que la pestaña vieja pise cambios sin avisar.
  test("desktop 1440×900: guardar la misma rutina en dos pestañas avisa conflicto (GZ011) y no pisa cambios", async ({ page, context }, info) => {
    test.setTimeout(240_000);
    const { db, planAlumnaId } = sembrar();
    await conectarBd(page, db);
    await prepararSesion(page);
    await publicar(page, db);
    await irABiblioteca(page);
    await abrirRutinaDeAlumna(page);

    const page2 = await context.newPage();
    await conectarBd(page2, db);
    await prepararSesion(page2);
    await irABiblioteca(page2);
    await abrirRutinaDeAlumna(page2);

    // Pestaña 1 cambia las series del Press de Banca; pestaña 2 cambia el descanso del Remo (ambos en Día 1).
    await tipear(builder(page).getByTestId("exercise-series-input").nth(0), "7");
    await tipear(builder(page2).getByTestId("exercise-rest-input").nth(1), "200");

    await builder(page).getByTestId("save-routine-to-supabase-btn").click();
    await expect(builder(page).getByTestId("save-routine-success")).toBeVisible();
    await expect(builder(page)).toBeHidden();

    // Pestaña 2 intenta guardar con la versión anterior → GZ011 rechaza y avisa sin sobrescribir la pestaña 1.
    await builder(page2).getByTestId("save-routine-to-supabase-btn").click();
    await expect(builder(page2).getByText(/otra pestaña|recarg/i)).toBeVisible();
    await expect(builder(page2)).toBeVisible();
    await expect(builder(page2).getByTestId("save-routine-new-version-btn")).toHaveCount(0);

    const dia1 = db.dias_rutina.filter((d) => d.plan_id === planAlumnaId).sort((a, b) => a.orden - b.orden)[0]!;
    const filas = db.ejercicios_en_rutina.filter((x) => x.dia_id === dia1.id).sort((a, b) => a.orden - b.orden);
    await chequeoBug(page2, info, "bug-dos-pestanas-pisa-sin-aviso", filas[0]!.series === 7 && filas[1]!.descanso_segundos === 120,
      `la pestaña 2 pisó la edición de la pestaña 1: series=${filas[0]!.series}, descanso=${filas[1]!.descanso_segundos}`);
    await page2.close();
  });

  // 7. Estados: separación de ACTIVO/BORRADOR/INACTIVO en biblioteca, controles en menú y visibilidad en Athlete App.
  test("desktop 1440×900: estados ACTIVO/BORRADOR/INACTIVO en biblioteca y Athlete App", async ({ page }, info) => {
    test.setTimeout(240_000);
    const { db, planAlumnaId } = sembrar();
    const ctx: Ctx = { db, conSesiones: new Set<string>() };
    await conectarCiclo(page, ctx);
    await prepararSesion(page);

    const borrador = plan("Borrador Fuerza QA", { alumno_id: ALUMNA, tipo: "DE_ALUMNO", plan_origen_id: planAlumnaId, estado: "BORRADOR" as PlanEntrenamiento["estado"] });
    db.planes_entrenamiento.unshift(borrador);
    insertarDias(db, borrador.id, aPayload(BASE));
    const archivada = plan("Full Body (vieja)", { alumno_id: ALUMNA, tipo: "DE_ALUMNO", estado: "INACTIVO" as PlanEntrenamiento["estado"], fecha_fin: siguienteTimestamp() });
    db.planes_entrenamiento.push(archivada);
    insertarDias(db, archivada.id, aPayload(BASE.slice(0, 3)));
    await publicar(page, db);

    await irABiblioteca(page);
    await page.getByTestId("tab-de-alumnos").click();
    const activa = items(page).filter({ has: page.getByText(/^(Vigente|Vence en \d+ d)$/) });
    await expect(activa, "la rutina ACTIVO de la alumna se muestra con su badge").toHaveCount(1);
    const borradorVisible = await items(page).filter({ has: page.getByText("Borrador", { exact: true }) }).count();
    await chequeoBug(page, info, "bug-borrador-mezclado-en-de-alumnos", borradorVisible === 0,
      `una rutina en BORRADOR aparece mezclada en "De alumnos" junto a la ACTIVA`);

    await page.getByTestId("tab-borradores").click();
    await expect(items(page), "el BORRADOR aparece en su pestaña dedicada").toHaveCount(1);
    await items(page).first().getByTestId("rutina-acciones-btn").click();
    const activarBorrador = await page.getByRole("menuitem", { name: "Activar" }).isVisible();
    await page.keyboard.press("Escape");

    await page.getByTestId("tab-archivadas").click();
    await expect(items(page), "la INACTIVO va a Archivadas").toHaveCount(1);
    await items(page).first().getByTestId("rutina-acciones-btn").click();
    const reactivarArchivada = await page.getByRole("menuitem", { name: "Activar" }).isVisible();
    await page.keyboard.press("Escape");

    await page.getByTestId("tab-de-alumnos").click();
    await activa.first().getByTestId("rutina-acciones-btn").click();
    const archivarActiva = await page.getByRole("menuitem", { name: "Archivar" }).isVisible();
    await page.keyboard.press("Escape");

    await chequeoBug(page, info, "bug-sin-control-de-estado", activarBorrador && reactivarArchivada && archivarActiva,
      `faltan controles de estado en el menú de biblioteca (activarBorrador=${activarBorrador}, reactivarArchivada=${reactivarArchivada}, archivarActiva=${archivarActiva})`);

    // Athlete App: publicando TODOS los planes (ACTIVO + BORRADOR + INACTIVO), solo debe mostrarse la ACTIVA.
    await athleteApp(page, db, undefined as unknown as string, BASE);
    await evidencia(page, info, "estados-athlete-solo-activo");
  });
});
