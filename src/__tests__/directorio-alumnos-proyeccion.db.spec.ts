import * as fs from "node:fs";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// ADR-007 T04 (GOZS-1541): Proyección incremental `private.directorio_alumnos_resumen`
// mantenida por triggers `FOR EACH STATEMENT + REFERENCING` (patrón T-31) + `pg_cron`,
// 100 % fiel a `private.datos_directorio(uuid)` vivo + rol dual (`GOZS-1530`) +
// modelo financiero global (`GOZS-1412`).

const MIGRACION = "20261229020000_proyeccion_directorio_alumnos.sql";

const uid = (grupo: number, n: number) =>
  `1541${grupo.toString(16).padStart(4, "0")}-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

const U = {
  ADMIN_SIN_ALUMNOS: uid(1, 1), // ADMIN sin ningún alumno en profesor_asignado_id ni profesor_apoyo_id
  COACH_TITULAR: uid(1, 2), // ENTRENADOR con acceso_financiero = true
  COACH_APOYO_SIN_FIN: uid(1, 3), // ENTRENADOR apoyo con acceso_financiero = false (GOZS-1412)
  COACH_DUAL: uid(1, 4), // ENTRENADOR con tambien_entrena = true (GOZS-1530)
  AL_ONLINE_DEBE: uid(2, 1), // Escenario trampa: ASESORIA_ONLINE sin alumno_actividades + cobro vencido
  AL_TRIGGERS: uid(2, 2), // Alumno limpio para probar ciclo completo de triggers + 5 estados + desempate plan_activo
  AL_EXPLICITA: uid(2, 3), // Alumno con filas explícitas en alumno_actividades
  AL_LIBRE: uid(2, 4), // Alumno con pase libre (PRESENCIAL sin actividad -> FUNCIONAL + BOXEO)
  AL_PAUSA: uid(2, 5), // Alumno con contratación EN_PAUSA
  AL_POR_VENCER: uid(2, 6), // Alumno con contratación POR_VENCER -> colapsa a AL_DIA
};

const PLAN_MEM_BASE = uid(3, 1);
const PLAN_MEM_LIBRE = uid(3, 2);

type Rol = "anon" | "authenticated" | "service_role";

type FilaVista = {
  id: string;
  nombre_completo: string;
  cuota: string | null;
  actividades: string[];
  plan_activo: { id: string; nombre: string } | null;
  tambien_entrena?: boolean;
};

type PaginaVista = {
  filas: FilaVista[];
  siguiente: Record<string, string> | null;
};

type Conteo = {
  todos: number;
  activos: number;
  nuevos: number;
  al_dia: number;
  pendiente: number;
  debe: number;
  inactivos: number;
  baja: number;
};

type FilaResumen = {
  alumno_id: string;
  cuota: string | null;
  actividades: string[];
  plan_activo_id: string | null;
  plan_activo_nombre: string | null;
  updated_at?: string;
};

let db: PGlite;

function como<T>(rol: Rol, sub: string | null, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify(sub ? { sub, role: rol } : { role: rol }),
    ]);
    await tx.query(`SET LOCAL ROLE ${rol}`);
    return tx.query<T>(sql, params);
  });
}

async function vista(sub: string, filtro: Record<string, unknown> = {}, limite = 50): Promise<PaginaVista> {
  const r = await como<{ v: PaginaVista }>(
    "authenticated",
    sub,
    `SELECT public.vista_alumnos(NULL, $1::int, $2::jsonb) AS v`,
    [limite, JSON.stringify(filtro)],
  );
  return r.rows[0]!.v;
}

async function contar(sub: string, filtro: Record<string, unknown> = {}): Promise<Conteo> {
  const r = await como<{ c: Conteo }>(
    "authenticated",
    sub,
    `SELECT public.contar_alumnos($1::jsonb) AS c`,
    [JSON.stringify(filtro)],
  );
  return r.rows[0]!.c;
}

async function resumenDirecto(alumnoId: string): Promise<FilaResumen | null> {
  const r = await db.query<FilaResumen>(
    `SELECT alumno_id::text, cuota, actividades, plan_activo_id::text, plan_activo_nombre, updated_at::text
       FROM private.directorio_alumnos_resumen
      WHERE alumno_id = $1`,
    [alumnoId],
  );
  return r.rows[0] ?? null;
}

async function datosDirectoVivo(alumnoId: string) {
  const r = await db.query<{
    cuota: string;
    actividades: string[];
    plan_activo_id: string | null;
    plan_activo_nombre: string | null;
  }>(`SELECT cuota, actividades, plan_activo_id::text, plan_activo_nombre FROM private.datos_directorio($1)`, [
    alumnoId,
  ]);
  return r.rows[0]!;
}

beforeAll(async () => {
  db = await crearDbMigrada();

  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES
      ('${U.ADMIN_SIN_ALUMNOS}', 'admin1541@t'),
      ('${U.COACH_TITULAR}', 'titular1541@t'),
      ('${U.COACH_APOYO_SIN_FIN}', 'apoyo1541@t'),
      ('${U.COACH_DUAL}', 'dual1541@t'),
      ('${U.AL_ONLINE_DEBE}', 'online1541@t'),
      ('${U.AL_TRIGGERS}', 'trg1541@t'),
      ('${U.AL_EXPLICITA}', 'exp1541@t'),
      ('${U.AL_LIBRE}', 'libre1541@t'),
      ('${U.AL_PAUSA}', 'pausa1541@t'),
      ('${U.AL_POR_VENCER}', 'porvencer1541@t');

    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, profesor_apoyo_id, acceso_financiero, tambien_entrena, estado_membresia, estado_cuenta) VALUES
      ('${U.ADMIN_SIN_ALUMNOS}', 'admin1541@t', 'Admin Sin Asignados', 'ADMIN', NULL, NULL, true, false, 'ACTIVA', 'ACTIVO'),
      ('${U.COACH_TITULAR}', 'titular1541@t', 'Coach Titular', 'ENTRENADOR', NULL, NULL, true, false, 'ACTIVA', 'ACTIVO'),
      ('${U.COACH_APOYO_SIN_FIN}', 'apoyo1541@t', 'Coach Apoyo Sin Finanzas', 'ENTRENADOR', NULL, NULL, false, false, 'ACTIVA', 'ACTIVO'),
      ('${U.COACH_DUAL}', 'dual1541@t', 'Coach Dual', 'ENTRENADOR', '${U.COACH_TITULAR}', NULL, false, true, 'ACTIVA', 'ACTIVO'),
      ('${U.AL_ONLINE_DEBE}', 'online1541@t', 'Alumno Online Deudor', 'ALUMNO', '${U.COACH_TITULAR}', '${U.COACH_APOYO_SIN_FIN}', false, false, 'ACTIVA', 'ACTIVO'),
      ('${U.AL_TRIGGERS}', 'trg1541@t', 'Alumno Triggers', 'ALUMNO', '${U.COACH_TITULAR}', NULL, false, false, 'ACTIVA', 'ACTIVO'),
      ('${U.AL_EXPLICITA}', 'exp1541@t', 'Alumno Explicita', 'ALUMNO', '${U.COACH_TITULAR}', NULL, false, false, 'ACTIVA', 'ACTIVO'),
      ('${U.AL_LIBRE}', 'libre1541@t', 'Alumno Pase Libre', 'ALUMNO', '${U.COACH_TITULAR}', NULL, false, false, 'ACTIVA', 'ACTIVO'),
      ('${U.AL_PAUSA}', 'pausa1541@t', 'Alumno En Pausa', 'ALUMNO', '${U.COACH_TITULAR}', NULL, false, false, 'ACTIVA', 'ACTIVO'),
      ('${U.AL_POR_VENCER}', 'porvencer1541@t', 'Alumno Por Vencer', 'ALUMNO', '${U.COACH_TITULAR}', NULL, false, false, 'ACTIVA', 'ACTIVO')
    ON CONFLICT (id) DO UPDATE SET
      rol = EXCLUDED.rol,
      nombre_completo = EXCLUDED.nombre_completo,
      profesor_asignado_id = EXCLUDED.profesor_asignado_id,
      profesor_apoyo_id = EXCLUDED.profesor_apoyo_id,
      acceso_financiero = EXCLUDED.acceso_financiero,
      tambien_entrena = EXCLUDED.tambien_entrena,
      estado_membresia = EXCLUDED.estado_membresia,
      estado_cuenta = EXCLUDED.estado_cuenta;

    INSERT INTO public.planes_membresia (id, nombre, limite_semanal, cantidad_actividades, duracion_meses, precio) VALUES
      ('${PLAN_MEM_BASE}', 'Funcional 3x 1541', 3, 1, 1, 30000),
      ('${PLAN_MEM_LIBRE}', 'Pase libre 1541', NULL, 2, 1, 45000);

    -- Escenario trampa: contratación ASESORIA_ONLINE (sin alumno_actividades) + cobro vencido + plan activo
    INSERT INTO public.contrataciones (id, alumno_id, tipo_servicio, estado, dia_vencimiento, fecha_inicio, fecha_fin, plan_membresia_id, actividad) VALUES
      ('${uid(4, 1)}', '${U.AL_ONLINE_DEBE}', 'ASESORIA_ONLINE', 'VIGENTE', 10, CURRENT_DATE - 30, CURRENT_DATE + 30, NULL, NULL),
      ('${uid(4, 3)}', '${U.AL_EXPLICITA}', 'PRESENCIAL', 'VIGENTE', 10, CURRENT_DATE - 30, CURRENT_DATE + 30, '${PLAN_MEM_BASE}', 'FUNCIONAL'),
      ('${uid(4, 4)}', '${U.AL_LIBRE}', 'PRESENCIAL', 'VIGENTE', 10, CURRENT_DATE - 30, CURRENT_DATE + 30, '${PLAN_MEM_LIBRE}', NULL),
      ('${uid(4, 5)}', '${U.AL_PAUSA}', 'PRESENCIAL', 'EN_PAUSA', 10, CURRENT_DATE - 30, CURRENT_DATE + 30, '${PLAN_MEM_BASE}', 'BOXEO'),
      ('${uid(4, 6)}', '${U.AL_POR_VENCER}', 'PRESENCIAL', 'VIGENTE', 10, CURRENT_DATE - 30, CURRENT_DATE + 2, '${PLAN_MEM_BASE}', 'FUNCIONAL');

    INSERT INTO public.cobros (contratacion_id, alumno_id, periodo, monto, fecha_vencimiento, estado) VALUES
      ('${uid(4, 1)}', '${U.AL_ONLINE_DEBE}', date_trunc('month', CURRENT_DATE - 15)::date, 30000, CURRENT_DATE - 15, 'VENCIDO');

    INSERT INTO public.alumno_actividades (alumno_id, actividad, veces_por_semana, pase_libre) VALUES
      ('${U.AL_EXPLICITA}', 'BOXEO', 2, false);

    INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre, estado, created_at) VALUES
      ('${uid(5, 1)}', '${U.COACH_TITULAR}', '${U.AL_ONLINE_DEBE}', 'Plan Online Deudor', 'ACTIVO', '2026-12-01T10:00:00Z');
  `);
}, 120_000);

afterAll(async () => {
  await db?.close();
});

describe("ADR-007 T04 (GOZS-1541) · Proyección incremental private.directorio_alumnos_resumen", () => {
  it("mantiene el vocabulario congelado (5 estados + atajos + POR_VENCER->AL_DIA), fallback derivado de actividades y orden plan_activo", async () => {
    // 1. Estado inicial de AL_TRIGGERS sin contratación ni alumno_actividades -> SIN_PLAN, actividades = []
    const inicial = await resumenDirecto(U.AL_TRIGGERS);
    expect(inicial).not.toBeNull();
    expect(inicial!.cuota).toBe("SIN_PLAN");
    expect(inicial!.actividades).toEqual([]);
    expect(inicial!.plan_activo_id).toBeNull();
    expect(inicial!.plan_activo_nombre).toBeNull();

    // 2. Insertar contratación ASESORIA_ONLINE sin filas en alumno_actividades -> trigger FOR EACH STATEMENT actualiza actividades = ['RUTINAS'] en la misma transacción
    const contratoTrg = uid(4, 20);
    const dentroDeTx = await db.transaction(async (tx) => {
      await tx.query(
        `INSERT INTO public.contrataciones (id, alumno_id, tipo_servicio, estado, dia_vencimiento, fecha_inicio, fecha_fin)
         VALUES ($1, $2, 'ASESORIA_ONLINE', 'VIGENTE', 10, CURRENT_DATE - 10, CURRENT_DATE + 20)`,
        [contratoTrg, U.AL_TRIGGERS],
      );
      const r = await tx.query<FilaResumen>(
        `SELECT alumno_id::text, cuota, actividades, plan_activo_id::text, plan_activo_nombre
           FROM private.directorio_alumnos_resumen WHERE alumno_id = $1`,
        [U.AL_TRIGGERS],
      );
      return r.rows[0]!;
    });
    expect(dentroDeTx.actividades).toEqual(["RUTINAS"]);
    expect(dentroDeTx.cuota).toBe("AL_DIA");

    // 3. Cobro PENDIENTE -> cuota = 'PENDIENTE' (atajo pre-contratación / pendiente)
    const cobroPend = uid(6, 20);
    await db.query(
      `INSERT INTO public.cobros (id, contratacion_id, alumno_id, periodo, monto, fecha_vencimiento, estado)
       VALUES ($1, $2, $3, date_trunc('month', CURRENT_DATE + 5)::date, 20000, CURRENT_DATE + 5, 'PENDIENTE')`,
      [cobroPend, contratoTrg, U.AL_TRIGGERS],
    );
    expect((await resumenDirecto(U.AL_TRIGGERS))!.cuota).toBe("PENDIENTE");

    // 4. Dos planes ACTIVO (escenario legado antes de uq_planes_un_activo_por_alumno) -> elige el de
    //    `created_at DESC, id DESC` (no updated_at), con paridad exacta contra `datos_directorio`.
    const planViejo = uid(5, 21);
    const planNuevo = uid(5, 22);
    const planMismoTsMenorId = "15410005-0000-4000-8000-000000000023";
    const planMismoTsMayorId = "15410005-0000-4000-8000-000000000024";
    await db.transaction(async (tx) => {
      // Relajamos el índice único únicamente dentro de una transacción con rollback para ejercitar
      // el desempate real con 2 planes ACTIVO simultáneos.
      await tx.exec(`DROP INDEX IF EXISTS public.uq_planes_un_activo_por_alumno`);
      await tx.exec(`
        INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre, estado, created_at, updated_at) VALUES
          ('${planViejo}', '${U.COACH_TITULAR}', '${U.AL_TRIGGERS}', 'Plan Viejo Editado', 'ACTIVO', '2026-11-01T10:00:00Z', '2026-12-14T10:00:00Z'),
          ('${planNuevo}', '${U.COACH_TITULAR}', '${U.AL_TRIGGERS}', 'Plan Reciente', 'ACTIVO', '2026-12-01T10:00:00Z', '2026-12-01T10:00:00Z');
      `);
      let proj = (
        await tx.query<FilaResumen>(
          `SELECT alumno_id::text, cuota, actividades, plan_activo_id::text, plan_activo_nombre
             FROM private.directorio_alumnos_resumen WHERE alumno_id = $1`,
          [U.AL_TRIGGERS],
        )
      ).rows[0]!;
      let vivo = (
        await tx.query<{ plan_activo_id: string | null; plan_activo_nombre: string | null }>(
          `SELECT plan_activo_id::text, plan_activo_nombre FROM private.datos_directorio($1)`,
          [U.AL_TRIGGERS],
        )
      ).rows[0]!;
      expect(proj.plan_activo_id).toBe(planNuevo);
      expect(proj.plan_activo_nombre).toBe("Plan Reciente");
      expect(proj.plan_activo_id).toBe(vivo.plan_activo_id);

      // Desempate por id DESC a igual created_at
      await tx.exec(`
        INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre, estado, created_at) VALUES
          ('${planMismoTsMenorId}', '${U.COACH_TITULAR}', '${U.AL_TRIGGERS}', 'Empate Menor', 'ACTIVO', '2026-12-10T10:00:00Z'),
          ('${planMismoTsMayorId}', '${U.COACH_TITULAR}', '${U.AL_TRIGGERS}', 'Empate Mayor', 'ACTIVO', '2026-12-10T10:00:00Z');
      `);
      proj = (
        await tx.query<FilaResumen>(
          `SELECT alumno_id::text, cuota, actividades, plan_activo_id::text, plan_activo_nombre
             FROM private.directorio_alumnos_resumen WHERE alumno_id = $1`,
          [U.AL_TRIGGERS],
        )
      ).rows[0]!;
      vivo = (
        await tx.query<{ plan_activo_id: string | null; plan_activo_nombre: string | null }>(
          `SELECT plan_activo_id::text, plan_activo_nombre FROM private.datos_directorio($1)`,
          [U.AL_TRIGGERS],
        )
      ).rows[0]!;
      expect(proj.plan_activo_id).toBe(planMismoTsMayorId);
      expect(proj.plan_activo_nombre).toBe("Empate Mayor");
      expect(proj.plan_activo_id).toBe(vivo.plan_activo_id);

      await tx.rollback();
    });

    // Insertar un plan ACTIVO real (respetando uq_planes_un_activo_por_alumno) para el resto del flujo
    await db.exec(`
      INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre, estado, created_at) VALUES
        ('${planNuevo}', '${U.COACH_TITULAR}', '${U.AL_TRIGGERS}', 'Plan Reciente', 'ACTIVO', '2026-12-01T10:00:00Z');
    `);
    const rPlan = (await resumenDirecto(U.AL_TRIGGERS))!;
    expect(rPlan.plan_activo_id).toBe(planNuevo);
    expect(rPlan.plan_activo_nombre).toBe("Plan Reciente");

    // 5. Cobro VENCIDO -> cuota = 'VENCIDA'
    await db.query(`UPDATE public.cobros SET estado = 'VENCIDO', fecha_vencimiento = CURRENT_DATE - 3 WHERE id = $1`, [
      cobroPend,
    ]);
    expect((await resumenDirecto(U.AL_TRIGGERS))!.cuota).toBe("VENCIDA");

    // 6. Verificar paridad 100% con `private.datos_directorio(uuid)` vivo en todos los casos (EN_PAUSA, POR_VENCER->AL_DIA, explícitas vs derivadas, pase libre, rol dual)
    for (const alumnoId of [
      U.AL_ONLINE_DEBE,
      U.AL_TRIGGERS,
      U.AL_EXPLICITA,
      U.AL_LIBRE,
      U.AL_PAUSA,
      U.AL_POR_VENCER,
      U.COACH_DUAL,
    ]) {
      const proj = (await resumenDirecto(alumnoId))!;
      const vivo = await datosDirectoVivo(alumnoId);
      expect(proj.cuota, alumnoId).toBe(vivo.cuota);
      expect([...proj.actividades].sort(), alumnoId).toEqual([...vivo.actividades].sort());
      expect(proj.plan_activo_id, alumnoId).toBe(vivo.plan_activo_id);
      expect(proj.plan_activo_nombre, alumnoId).toBe(vivo.plan_activo_nombre);
    }

    expect((await resumenDirecto(U.AL_PAUSA))!.cuota).toBe("EN_PAUSA");
    expect((await resumenDirecto(U.AL_POR_VENCER))!.cuota).toBe("AL_DIA");
    expect((await resumenDirecto(U.AL_EXPLICITA))!.actividades).toEqual(["BOXEO"]);
    expect([...(await resumenDirecto(U.AL_LIBRE))!.actividades].sort()).toEqual(["BOXEO", "FUNCIONAL"]);
  });

  it("ESCENARIO TRAMPA 1 (D4): ADMIN sin alumnos asignados ve cuota real, actividades derivadas y contadores.debe >= 1", async () => {
    const p = await vista(U.ADMIN_SIN_ALUMNOS, { pestana: "activos" }, 50);
    const fila = p.filas.find((f) => f.id === U.AL_ONLINE_DEBE);
    expect(fila).toBeDefined();
    expect(fila!.cuota).toBe("VENCIDA");
    expect(fila!.actividades).toEqual(["RUTINAS"]);
    expect(fila!.plan_activo).toEqual({ id: uid(5, 1), nombre: "Plan Online Deudor" });

    // También verifica rol dual (`tambien_entrena`) preservado en `vista_alumnos` (GOZS-1530)
    const filaDual = p.filas.find((f) => f.id === U.COACH_DUAL);
    expect(filaDual).toBeDefined();
    expect(filaDual!.tambien_entrena).toBe(true);

    const c = await contar(U.ADMIN_SIN_ALUMNOS, { pestana: "activos" });
    expect(Object.keys(c).sort()).toEqual([
      "activos",
      "al_dia",
      "baja",
      "debe",
      "inactivos",
      "nuevos",
      "pendiente",
      "sin_rutina",
      "todos",
    ]);
    expect(c.debe).toBeGreaterThanOrEqual(1);
  });

  it("ESCENARIO TRAMPA 2 (R3/GOZS-1412): Coach Apoyo sin acceso_financiero global recibe cuota = NULL y filtro debe no expone deuda", async () => {
    const p = await vista(U.COACH_APOYO_SIN_FIN, { pestana: "activos" }, 50);
    expect(p.filas.map((f) => f.id)).toEqual([U.AL_ONLINE_DEBE]);
    const fila = p.filas[0]!;
    expect(fila.actividades).toEqual(["RUTINAS"]);
    expect(fila.plan_activo).toEqual({ id: uid(5, 1), nombre: "Plan Online Deudor" });
    expect(fila.cuota).toBeNull();

    // El filtro `debe` y `contar_alumnos` no filtran ni cuentan deuda sin permiso financiero global
    const pDebe = await vista(U.COACH_APOYO_SIN_FIN, { pestana: "activos", cuota: "debe" }, 50);
    expect(pDebe.filas).toEqual([]);
    const c = await contar(U.COACH_APOYO_SIN_FIN, { pestana: "activos" });
    expect(c.debe).toBe(0);
    expect(c.pendiente).toBe(0);
    expect(c.al_dia).toBe(0);
    expect(c.todos).toBe(1);

    // Contraste: Coach Titular CON acceso_financiero = true sí ve cuota = 'VENCIDA' y debe >= 1
    const pTitular = await vista(U.COACH_TITULAR, { pestana: "activos", cuota: "debe" }, 50);
    expect(pTitular.filas.map((f) => f.id)).toContain(U.AL_ONLINE_DEBE);
    expect(pTitular.filas.find((f) => f.id === U.AL_ONLINE_DEBE)!.cuota).toBe("VENCIDA");
  });

  it("ESCENARIO TRAMPA 3 (R6): ALUMNO conserva su propia fila no financiera con cuota = NULL", async () => {
    const seg = await como<FilaResumen>(
      "authenticated",
      U.AL_ONLINE_DEBE,
      `SELECT alumno_id::text, cuota, actividades, plan_activo_id::text, plan_activo_nombre
         FROM private.leer_directorio_alumnos_seguro()`,
    );
    expect(seg.rows).toHaveLength(1);
    expect(seg.rows[0]!.alumno_id).toBe(U.AL_ONLINE_DEBE);
    expect(seg.rows[0]!.cuota).toBeNull();
    expect(seg.rows[0]!.actividades).toEqual(["RUTINAS"]);
    expect(seg.rows[0]!.plan_activo_nombre).toBe("Plan Online Deudor");

    const pAlumno = await vista(U.AL_ONLINE_DEBE, { pestana: "activos" }, 50);
    expect(pAlumno.filas).toHaveLength(1);
    expect(pAlumno.filas[0]!.id).toBe(U.AL_ONLINE_DEBE);
    expect(pAlumno.filas[0]!.cuota).toBeNull();
    expect(pAlumno.filas[0]!.actividades).toEqual(["RUTINAS"]);
  });

  it("CORRECCIÓN CRÍTICA 2: UPDATE frecuente en perfiles sin cambiar rol ni tambien_entrena no recalcula ni genera write-amplification", async () => {
    // Fijamos una marca temporal pasada conocida para detectar si el trigger toca la proyección
    const marcaFija = "2020-01-01T00:00:00Z";
    await db.query(`UPDATE private.directorio_alumnos_resumen SET updated_at = $1 WHERE alumno_id = $2`, [
      marcaFija,
      U.AL_ONLINE_DEBE,
    ]);
    const antes = (await resumenDirecto(U.AL_ONLINE_DEBE))!.updated_at;

    await db.exec(`SET stats_fetch_consistency = none`);
    await db.query(`SELECT pg_stat_force_next_flush()`);
    const updAntes = (
      await db.query<{ n: number }>(
        `SELECT n_tup_upd::int AS n FROM pg_stat_user_tables WHERE relid = 'private.directorio_alumnos_resumen'::regclass`,
      )
    ).rows[0]!.n;

    // Updates frecuentes: ultimo_entreno_at, peso_corporal_kg y nombre_preferido
    await db.query(
      `UPDATE public.perfiles
          SET ultimo_entreno_at = now(),
              peso_corporal_kg = 78.5,
              nombre_preferido = 'Onli'
        WHERE id = $1`,
      [U.AL_ONLINE_DEBE],
    );

    await db.query(`SELECT pg_stat_force_next_flush()`);
    const updDespues = (
      await db.query<{ n: number }>(
        `SELECT n_tup_upd::int AS n FROM pg_stat_user_tables WHERE relid = 'private.directorio_alumnos_resumen'::regclass`,
      )
    ).rows[0]!.n;
    const despues = (await resumenDirecto(U.AL_ONLINE_DEBE))!.updated_at;

    expect(despues).toBe(antes);
    expect(updDespues - updAntes).toBe(0);

    // Contraste: cambiar `tambien_entrena` SÍ dispara el trigger (purga al apagar, reinserta al prender)
    await db.query(`UPDATE public.perfiles SET tambien_entrena = false WHERE id = $1`, [U.COACH_DUAL]);
    expect(await resumenDirecto(U.COACH_DUAL)).toBeNull();
    await db.query(`UPDATE public.perfiles SET tambien_entrena = true WHERE id = $1`, [U.COACH_DUAL]);
    expect(await resumenDirecto(U.COACH_DUAL)).not.toBeNull();
  });

  it("seguridad, idempotencia, reconciliación y conservación de private.datos_directorio", async () => {
    // 1. RLS habilitado en private.directorio_alumnos_resumen y sin acceso directo a anon/authenticated
    const rls = await db.query<{ relrowsecurity: boolean }>(
      `SELECT relrowsecurity FROM pg_class WHERE oid = 'private.directorio_alumnos_resumen'::regclass`,
    );
    expect(rls.rows[0]!.relrowsecurity).toBe(true);

    await expect(
      como("authenticated", U.ADMIN_SIN_ALUMNOS, `SELECT * FROM private.directorio_alumnos_resumen`),
    ).rejects.toThrow(/permission denied/);
    await expect(
      como("anon", null, `SELECT * FROM private.leer_directorio_alumnos_seguro()`),
    ).rejects.toThrow(/permission denied/);

    // 2. `private.datos_directorio(uuid)` sigue existiendo (no se borra en T04)
    const dd = await db.query<{ oid: number | null }>(`SELECT to_regprocedure('private.datos_directorio(uuid)')::oid AS oid`);
    expect(dd.rows[0]!.oid).not.toBeNull();

    // 3. Reconciliación reconstruye filas faltantes o corruptas
    await db.query(`DELETE FROM private.directorio_alumnos_resumen WHERE alumno_id = $1`, [U.AL_ONLINE_DEBE]);
    expect(await resumenDirecto(U.AL_ONLINE_DEBE)).toBeNull();
    const n = (await db.query<{ n: number }>(`SELECT private.reconciliar_directorio_alumnos() AS n`)).rows[0]!.n;
    expect(n).toBeGreaterThanOrEqual(7);
    expect((await resumenDirecto(U.AL_ONLINE_DEBE))!.cuota).toBe("VENCIDA");

    // 4. La migración es idempotente al re-aplicarla
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRACION), "utf-8");
    await expect(db.exec(sql)).resolves.toBeDefined();
  });

  it("EXPLAIN y tiempo en seed de volumen: sin datos_directorio (sin CROSS JOIN LATERAL) y mediana < 50 ms en PGlite", async () => {
    // 1. Definición viva de vista_alumnos y contar_alumnos sin datos_directorio ni CROSS JOIN LATERAL
    for (const fn of ["public.vista_alumnos(jsonb,integer,jsonb)", "public.contar_alumnos(jsonb)"]) {
      const def = (await db.query<{ d: string }>(`SELECT pg_get_functiondef($1::regprocedure) AS d`, [fn])).rows[0]!.d;
      expect(def, fn).not.toContain("datos_directorio");
      expect(def, fn).not.toMatch(/CROSS\s+JOIN\s+LATERAL/i);
      expect(def, fn).toContain("leer_directorio_alumnos_seguro");
    }

    // 2. Seed de volumen: 120 alumnos adicionales con contrataciones y cobros
    await db.exec(`
      INSERT INTO auth.users (id, email)
        SELECT ('15410099-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, 'vol' || g || '@t1541'
        FROM generate_series(1, 120) g;
      INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia, estado_cuenta)
        SELECT ('15410099-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, 'vol' || g || '@t1541',
               'Volumen ' || lpad(g::text, 3, '0'), 'ALUMNO', '${U.COACH_TITULAR}', 'ACTIVA', 'ACTIVO'
        FROM generate_series(1, 120) g
      ON CONFLICT (id) DO UPDATE SET nombre_completo = EXCLUDED.nombre_completo, profesor_asignado_id = EXCLUDED.profesor_asignado_id;
      INSERT INTO public.contrataciones (id, alumno_id, tipo_servicio, estado, dia_vencimiento, fecha_inicio, fecha_fin, plan_membresia_id, actividad)
        SELECT ('1541009a-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid,
               ('15410099-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid,
               'PRESENCIAL', 'VIGENTE', 10, CURRENT_DATE - 15, CURRENT_DATE + 30, '${PLAN_MEM_BASE}',
               CASE WHEN g % 2 = 0 THEN 'FUNCIONAL' ELSE 'BOXEO' END
        FROM generate_series(1, 120) g;
      ANALYZE;
    `);

    // 3. EXPLAIN (ANALYZE, FORMAT JSON) tras warmup: el plan no contiene datos_directorio y el tiempo
    //    se toma como mediana de MUESTRAS_EXPLAIN corridas (una sola muestra refleja la carga del runner,
    //    no el plan).
    const MUESTRAS_EXPLAIN = 5;
    // Umbral de PGlite/CI, no de producción: PGlite (Postgres en WASM) en un runner compartido de GitHub
    // mide 20-30 ms con el mismo plan que en local da < 15 ms (GOZS-1549). El contrato de diseño de T04 lo
    // guardan las aserciones estructurales (sin datos_directorio, sin CROSS JOIN LATERAL, 0 llamadas en
    // track_functions); este umbral solo detecta una regresión de orden de magnitud. El objetivo real
    // < 15 ms contra Postgres de Supabase lo mide GOZS-1483 (M-0x).
    const UMBRAL_MEDIANA_MS_PGLITE = 50;
    type ExplainJson = { "QUERY PLAN": [{ Plan: Record<string, unknown>; "Execution Time": number }] };
    const mediana = (xs: number[]) => {
      const o = [...xs].sort((a, b) => a - b);
      const m = Math.floor(o.length / 2);
      return o.length % 2 ? o[m]! : (o[m - 1]! + o[m]!) / 2;
    };
    const medirExplain = async (sql: string) =>
      db.transaction(async (tx) => {
        await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
          JSON.stringify({ sub: U.ADMIN_SIN_ALUMNOS, role: "authenticated" }),
        ]);
        await tx.query(`SET LOCAL ROLE authenticated`);
        // Warmup de planificación y caché
        await tx.query(sql);
        const planes: string[] = [];
        const tiempos: number[] = [];
        for (let i = 0; i < MUESTRAS_EXPLAIN; i++) {
          const { rows } = await tx.query<ExplainJson>(`EXPLAIN (ANALYZE, FORMAT JSON) ${sql}`);
          const plan = rows[0]!["QUERY PLAN"][0]!;
          planes.push(JSON.stringify(plan));
          tiempos.push(plan["Execution Time"]);
        }
        return { planes, tiempos, ms: mediana(tiempos) };
      });

    const expVista = await medirExplain(`SELECT public.vista_alumnos(NULL, 50, '{"pestana":"activos"}'::jsonb)`);
    const expContar = await medirExplain(`SELECT public.contar_alumnos('{"pestana":"activos"}'::jsonb)`);

    expect(expVista.tiempos).toHaveLength(MUESTRAS_EXPLAIN);
    expect(expContar.tiempos).toHaveLength(MUESTRAS_EXPLAIN);
    for (const texto of [...expVista.planes, ...expContar.planes]) {
      expect(texto).not.toContain("datos_directorio");
      expect(texto).not.toMatch(/CROSS\s+JOIN\s+LATERAL/i);
    }
    expect(expVista.ms, `vista_alumnos: ${expVista.tiempos.join(", ")} ms`).toBeLessThan(UMBRAL_MEDIANA_MS_PGLITE);
    expect(expContar.ms, `contar_alumnos: ${expContar.tiempos.join(", ")} ms`).toBeLessThan(UMBRAL_MEDIANA_MS_PGLITE);

    // 4. Verificación en runtime con track_functions = 'all': 0 llamadas a datos_directorio
    await db.exec(`SET track_functions = 'all'`);
    await db.exec(`SET stats_fetch_consistency = none`);
    await db.query(`SELECT pg_stat_force_next_flush()`);
    const calls = async (fnName: string) => {
      const r = await db.query<{ c: number }>(
        `SELECT COALESCE(sum(calls), 0)::int AS c FROM pg_stat_user_functions WHERE schemaname = 'private' AND funcname = $1`,
        [fnName],
      );
      return r.rows[0]!.c;
    };
    const ddAntes = await calls("datos_directorio");
    const segAntes = await calls("leer_directorio_alumnos_seguro");

    await vista(U.ADMIN_SIN_ALUMNOS, { pestana: "activos" }, 50);
    await contar(U.ADMIN_SIN_ALUMNOS, { pestana: "activos" });

    await db.query(`SELECT pg_stat_force_next_flush()`);
    expect((await calls("datos_directorio")) - ddAntes).toBe(0);
    expect((await calls("leer_directorio_alumnos_seguro")) - segAntes).toBeGreaterThanOrEqual(2);
  });
});
