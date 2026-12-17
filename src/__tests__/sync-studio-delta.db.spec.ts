import * as fs from "node:fs";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// ADR-007 T05a (GOZS-1542): RPC incremental `public.sync_studio(p_versiones jsonb DEFAULT NULL)`
// + higiene RLS de `storage.objects.videos_series_select_alumno_o_entrenador` usando
// `private.mis_alumnos()` con guard de esquema `storage` para compatibilidad con PGlite.

const MIGRACION = "20261229030000_sync_studio_delta_y_storage_rls.sql";

const uid = (grupo: number, n: number) =>
  `1542${grupo.toString(16).padStart(4, "0")}-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

const U = {
  ADMIN: uid(1, 1),
  COACH_FIN: uid(1, 2), // ENTRENADOR con acceso_financiero = true
  COACH_SIN_FIN: uid(1, 3), // ENTRENADOR con acceso_financiero = false (escenario trampa)
  COACH_APOYO: uid(1, 4), // ENTRENADOR de apoyo de AL_A1
  SIN_PERFIL: uid(1, 5), // Usuario en auth.users sin fila en public.perfiles (prueba catch insufficient_privilege)
  AL_A1: uid(2, 1), // Alumno activo de COACH_FIN (apoyo: COACH_APOYO)
  AL_A_BAJA: uid(2, 2), // Alumno dado de baja de COACH_FIN
  AL_B1: uid(2, 3), // Alumno activo de COACH_SIN_FIN (con contratación + cobro vencido)
  AL_B2: uid(2, 4), // Segundo alumno activo de COACH_SIN_FIN (al día)
};

const PM_BARATO = uid(3, 1);
const PM_MEDIO = uid(3, 2);
const PM_CARO = uid(3, 3);
const EJ_1 = uid(4, 1);
const EJ_NUEVO = uid(4, 2);

type Rol = "anon" | "authenticated" | "service_role";

interface VersionesStudio {
  perfil: string;
  staff: string;
  planes_membresia: string;
  directorio: string;
  catalogo: string;
}

interface PlanMembresiaSync {
  id: string;
  nombre: string;
  limite_semanal: number | null;
  cantidad_actividades: number;
  duracion_meses: number;
  precio: number | null;
  activo: boolean;
  notas: string | null;
  orden?: unknown;
}

interface FilaDirectorioSync {
  id: string;
  nombre_completo: string;
  ultimo_entreno_at: string | null;
  estado_cuenta: string;
  cuota: string | null;
  actividades: string[];
  plan_activo: { id: string; nombre: string } | null;
}

interface SyncStudioRespuesta {
  sin_cambios: boolean;
  versiones: VersionesStudio;
  bloques: Partial<{
    perfil: {
      user_id: string;
      rol: string;
      nombre_completo: string;
      acceso_financiero: boolean;
    };
    staff: Array<{ id: string; nombre_completo: string }>;
    planes_membresia: PlanMembresiaSync[];
    contadores: Record<string, number>;
    directorio_p1: {
      filas: FilaDirectorioSync[];
      siguiente: Record<string, unknown> | null;
    };
  }> &
    Record<string, unknown>;
}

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

async function syncStudio(sub: string, versiones: Partial<VersionesStudio> | null = null): Promise<SyncStudioRespuesta> {
  const r = await como<{ res: SyncStudioRespuesta }>(
    "authenticated",
    sub,
    `SELECT public.sync_studio($1::jsonb) AS res`,
    [versiones === null ? null : JSON.stringify(versiones)],
  );
  return r.rows[0]!.res;
}

beforeAll(async () => {
  db = await crearDbMigrada();

  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES
      ('${U.ADMIN}', 'admin1542@t'),
      ('${U.COACH_FIN}', 'coachfin1542@t'),
      ('${U.COACH_SIN_FIN}', 'coachsinfin1542@t'),
      ('${U.COACH_APOYO}', 'coachapoyo1542@t'),
      ('${U.SIN_PERFIL}', 'sinperfil1542@t'),
      ('${U.AL_A1}', 'ala1_1542@t'),
      ('${U.AL_A_BAJA}', 'alabaja_1542@t'),
      ('${U.AL_B1}', 'alb1_1542@t'),
      ('${U.AL_B2}', 'alb2_1542@t');

    INSERT INTO public.perfiles (
      id, email, nombre_completo, rol, profesor_asignado_id, profesor_apoyo_id,
      acceso_financiero, estado_membresia, estado_cuenta, fecha_baja, ultimo_entreno_at
    ) VALUES
      ('${U.ADMIN}', 'admin1542@t', 'Admin 1542', 'ADMIN', NULL, NULL, true, 'ACTIVA', 'ACTIVO', NULL, NULL),
      ('${U.COACH_FIN}', 'coachfin1542@t', 'Coach Finanzas', 'ENTRENADOR', NULL, NULL, true, 'ACTIVA', 'ACTIVO', NULL, NULL),
      ('${U.COACH_SIN_FIN}', 'coachsinfin1542@t', 'Coach Sin Finanzas', 'ENTRENADOR', NULL, NULL, false, 'ACTIVA', 'ACTIVO', NULL, NULL),
      ('${U.COACH_APOYO}', 'coachapoyo1542@t', 'Coach Apoyo', 'ENTRENADOR', NULL, NULL, false, 'ACTIVA', 'ACTIVO', NULL, NULL),
      ('${U.AL_A1}', 'ala1_1542@t', 'Ana Activa A', 'ALUMNO', '${U.COACH_FIN}', '${U.COACH_APOYO}', false, 'ACTIVA', 'ACTIVO', NULL, '2026-12-10T10:00:00Z'),
      ('${U.AL_A_BAJA}', 'alabaja_1542@t', 'Carlos Baja A', 'ALUMNO', '${U.COACH_FIN}', NULL, false, 'BAJA', 'BAJA_ADMINISTRATIVA', '2026-12-01T00:00:00Z', NULL),
      ('${U.AL_B1}', 'alb1_1542@t', 'Bruno Deudor B', 'ALUMNO', '${U.COACH_SIN_FIN}', NULL, false, 'ACTIVA', 'ACTIVO', NULL, '2026-12-11T10:00:00Z'),
      ('${U.AL_B2}', 'alb2_1542@t', 'Belén Al Día B', 'ALUMNO', '${U.COACH_SIN_FIN}', NULL, false, 'ACTIVA', 'ACTIVO', NULL, '2026-12-12T10:00:00Z')
    ON CONFLICT (id) DO UPDATE SET
      rol = EXCLUDED.rol,
      nombre_completo = EXCLUDED.nombre_completo,
      profesor_asignado_id = EXCLUDED.profesor_asignado_id,
      profesor_apoyo_id = EXCLUDED.profesor_apoyo_id,
      acceso_financiero = EXCLUDED.acceso_financiero,
      estado_membresia = EXCLUDED.estado_membresia,
      estado_cuenta = EXCLUDED.estado_cuenta,
      fecha_baja = EXCLUDED.fecha_baja,
      ultimo_entreno_at = EXCLUDED.ultimo_entreno_at;

    -- El trigger de auth.users crea un perfil ALUMNO automático; borrarlo deja a SIN_PERFIL sin fila en perfiles
    -- para ejercitar realmente la captura defensiva EXCEPTION WHEN insufficient_privilege de listar_entrenadores_staff().
    DELETE FROM public.perfiles WHERE id = '${U.SIN_PERFIL}';

    INSERT INTO public.planes_membresia (id, nombre, limite_semanal, cantidad_actividades, duracion_meses, precio, activo, notas) VALUES
      ('${PM_CARO}', 'Plan Caro 1542', NULL, 2, 1, 45000, true, 'Pase libre'),
      ('${PM_BARATO}', 'Plan Barato 1542', 2, 1, 1, 15000, true, 'Inicial'),
      ('${PM_MEDIO}', 'Plan Medio 1542', 3, 1, 1, 30000, true, NULL);

    INSERT INTO public.contrataciones (id, alumno_id, tipo_servicio, estado, dia_vencimiento, fecha_inicio, fecha_fin, plan_membresia_id, actividad) VALUES
      ('${uid(5, 1)}', '${U.AL_A1}', 'PRESENCIAL', 'VIGENTE', 10, CURRENT_DATE - 20, CURRENT_DATE + 20, '${PM_MEDIO}', 'FUNCIONAL'),
      ('${uid(5, 2)}', '${U.AL_B1}', 'PRESENCIAL', 'VIGENTE', 10, CURRENT_DATE - 30, CURRENT_DATE + 20, '${PM_MEDIO}', 'BOXEO'),
      ('${uid(5, 3)}', '${U.AL_B2}', 'PRESENCIAL', 'VIGENTE', 10, CURRENT_DATE - 10, CURRENT_DATE + 30, '${PM_BARATO}', 'FUNCIONAL');

    INSERT INTO public.cobros (contratacion_id, alumno_id, periodo, monto, fecha_vencimiento, estado) VALUES
      ('${uid(5, 2)}', '${U.AL_B1}', date_trunc('month', CURRENT_DATE - 15)::date, 30000, CURRENT_DATE - 10, 'VENCIDO');

    INSERT INTO public.ejercicios (id, nombre) VALUES
      ('${EJ_1}', 'Sentadilla Sync Studio 1542');
  `);
}, 120_000);

afterAll(async () => {
  await db?.close();
});

describe("ADR-007 T05a (GOZS-1542) · public.sync_studio(p_versiones) y limpieza RLS storage.objects", () => {
  it("declara SECURITY INVOKER, STABLE, search_path vacío, permisos correctos y conserva obtener_dataset_studio/bootstrap_studio", async () => {
    const r = await db.query<{
      proname: string;
      prosecdef: boolean;
      provolatile: string;
      proconfig: string[] | null;
      args: string;
      def: string;
    }>(
      `SELECT proname, prosecdef, provolatile, proconfig,
              pg_get_function_arguments(oid) AS args,
              pg_get_functiondef(oid) AS def
         FROM pg_proc
        WHERE pronamespace = 'public'::regnamespace
          AND proname = 'sync_studio'`,
    );
    expect(r.rows).toHaveLength(1);
    const fn = r.rows[0]!;
    expect(fn.prosecdef).toBe(false);
    expect(fn.provolatile).toBe("s");
    expect(fn.proconfig).toContain('search_path=""');
    expect(fn.args).toBe("p_versiones jsonb DEFAULT NULL::jsonb");
    expect(fn.def).toContain("vista_alumnos(NULL::jsonb, 50");
    expect(fn.def).toContain("pestana");
    expect(fn.def).toContain("activos");
    expect(fn.def).toContain("ORDER BY pm.precio");

    // anon no tiene EXECUTE; authenticated sin sub dispara 42501 ('No autenticado').
    await expect(como("anon", null, `SELECT public.sync_studio(NULL)`)).rejects.toThrow(/permission denied/);
    await expect(como("authenticated", null, `SELECT public.sync_studio(NULL)`)).rejects.toThrow(/No autenticado/);

    // T05b (GOZS-1543) retiró definitivamente los monolitos `obtener_dataset_studio` y `bootstrap_studio`.
    const retiradas = await db.query<{ proname: string }>(
      `SELECT proname FROM pg_proc
        WHERE pronamespace = 'public'::regnamespace
          AND proname IN ('obtener_dataset_studio', 'bootstrap_studio')
        ORDER BY proname`,
    );
    expect(retiradas.rows).toEqual([]);
  });

  it("primera sincronización devuelve bloques iniciales con paridad de vista_alumnos(50, activos), contar_alumnos(activos) y sin bloques lazy", async () => {
    const r1 = await syncStudio(U.COACH_FIN, null);

    expect(r1.sin_cambios).toBe(false);
    expect(Object.keys(r1.versiones).sort()).toEqual([
      "catalogo",
      "directorio",
      "perfil",
      "planes_membresia",
      "staff",
    ]);

    expect(r1.bloques.perfil).toEqual({
      user_id: U.COACH_FIN,
      rol: "ENTRENADOR",
      nombre_completo: "Coach Finanzas",
      acceso_financiero: true,
      // GOZS-1560: el perfil trae la bandera «También entrena» (OPT-02).
      tambien_entrena: false,
    });

    // Staff listado defensivamente con entrenadores/admin activos
    expect(Array.isArray(r1.bloques.staff)).toBe(true);
    const staffIds = r1.bloques.staff!.map((s) => s.id);
    expect(staffIds).toContain(U.ADMIN);
    expect(staffIds).toContain(U.COACH_FIN);
    expect(staffIds).toContain(U.COACH_SIN_FIN);

    // planes_membresia ordenados por precio ASC y sin campo `orden`
    const planes = r1.bloques.planes_membresia!;
    expect(planes.length).toBeGreaterThanOrEqual(3);
    const nuestros = planes.filter((p) => [PM_BARATO, PM_MEDIO, PM_CARO].includes(p.id));
    expect(nuestros.map((p) => p.id)).toEqual([PM_BARATO, PM_MEDIO, PM_CARO]);
    expect(nuestros.map((p) => Number(p.precio))).toEqual([15000, 30000, 45000]);
    for (const p of planes) {
      expect(p).not.toHaveProperty("orden");
    }

    // Paridad exacta con vista_alumnos(NULL, 50, '{"pestana":"activos"}') y contar_alumnos('{"pestana":"activos"}')
    const vistaDirecta = (
      await como<{ v: unknown }>(
        "authenticated",
        U.COACH_FIN,
        `SELECT public.vista_alumnos(NULL::jsonb, 50, '{"pestana":"activos"}'::jsonb) AS v`,
      )
    ).rows[0]!.v;
    const conteoDirecto = (
      await como<{ c: unknown }>(
        "authenticated",
        U.COACH_FIN,
        `SELECT public.contar_alumnos('{"pestana":"activos"}'::jsonb) AS c`,
      )
    ).rows[0]!.c;

    expect(r1.bloques.directorio_p1).toEqual(vistaDirecta);
    expect(r1.bloques.contadores).toEqual(conteoDirecto);
    expect(r1.bloques.directorio_p1!.filas.map((f) => f.id)).toEqual([U.AL_A1]);
    expect(r1.bloques.contadores!.baja).toBe(1);

    // Cobros, Auditoría, Ranking, Rutinas y catálogo de ejercicios quedan fuera de `bloques`
    expect(r1.bloques).not.toHaveProperty("cobros");
    expect(r1.bloques).not.toHaveProperty("auditoria");
    expect(r1.bloques).not.toHaveProperty("ranking");
    expect(r1.bloques).not.toHaveProperty("planes");
    expect(r1.bloques).not.toHaveProperty("ejercicios");
    expect(r1.bloques).not.toHaveProperty("catalogo");
  });

  it("GHERKIN 1 · sin cambios para coach y para ADMIN responde sin_cambios: true, bloques: {} y payload < 400 bytes", async () => {
    for (const actor of [U.COACH_FIN, U.ADMIN]) {
      const r1 = await syncStudio(actor, null);
      const r2 = await syncStudio(actor, r1.versiones);

      expect(r2.sin_cambios).toBe(true);
      expect(r2.bloques).toEqual({});
      expect(r2.versiones).toEqual(r1.versiones);
      const bytes = Buffer.byteLength(JSON.stringify(r2), "utf8");
      expect(bytes).toBeLessThan(400);
    }
  });

  it("GHERKIN 2 · al actualizar un plan_membresia reenvía únicamente bloques.planes_membresia + nuevas versiones", async () => {
    const r1 = await syncStudio(U.COACH_FIN, null);

    await db.query(`UPDATE public.planes_membresia SET precio = 32500, notas = 'Actualizado 1542' WHERE id = $1`, [
      PM_MEDIO,
    ]);

    const r2 = await syncStudio(U.COACH_FIN, r1.versiones);
    expect(r2.sin_cambios).toBe(false);
    expect(Object.keys(r2.bloques)).toEqual(["planes_membresia"]);
    expect(r2.versiones.planes_membresia).not.toBe(r1.versiones.planes_membresia);
    expect(r2.versiones.perfil).toBe(r1.versiones.perfil);
    expect(r2.versiones.staff).toBe(r1.versiones.staff);
    expect(r2.versiones.directorio).toBe(r1.versiones.directorio);
    expect(r2.versiones.catalogo).toBe(r1.versiones.catalogo);

    const actualizado = r2.bloques.planes_membresia!.find((p) => p.id === PM_MEDIO);
    expect(Number(actualizado?.precio)).toBe(32500);
    expect(actualizado?.notas).toBe("Actualizado 1542");

    // Siguiente sync con V2 vuelve a sin_cambios: true
    const r3 = await syncStudio(U.COACH_FIN, r2.versiones);
    expect(r3.sin_cambios).toBe(true);
    expect(r3.bloques).toEqual({});
  });

  it("GHERKIN 3 · actualizar nombre_completo, ultimo_entreno_at o estado_cuenta en perfiles invalida v_ver_directorio", async () => {
    const r1 = await syncStudio(U.COACH_FIN, null);

    // 1) Cambio de nombre_completo (T04 filtra este update en trg_dir_perfiles_upd)
    await db.query(`UPDATE public.perfiles SET nombre_completo = 'Ana Renombrada 1542' WHERE id = $1`, [U.AL_A1]);
    const r2 = await syncStudio(U.COACH_FIN, r1.versiones);

    expect(r2.sin_cambios).toBe(false);
    expect(r2.versiones.directorio).not.toBe(r1.versiones.directorio);
    expect(Object.keys(r2.bloques).sort()).toEqual(["contadores", "directorio_p1"]);
    expect(r2.bloques.directorio_p1!.filas.find((f) => f.id === U.AL_A1)?.nombre_completo).toBe("Ana Renombrada 1542");

    // 2) Cambio de ultimo_entreno_at (tampoco dispara trg_dir_perfiles_upd)
    const nuevoEntreno = "2026-12-15T14:30:00Z";
    await db.query(`UPDATE public.perfiles SET ultimo_entreno_at = $2 WHERE id = $1`, [U.AL_A1, nuevoEntreno]);
    const r3 = await syncStudio(U.COACH_FIN, r2.versiones);

    expect(r3.sin_cambios).toBe(false);
    expect(r3.versiones.directorio).not.toBe(r2.versiones.directorio);
    expect(Object.keys(r3.bloques).sort()).toEqual(["contadores", "directorio_p1"]);
    expect(new Date(r3.bloques.directorio_p1!.filas.find((f) => f.id === U.AL_A1)!.ultimo_entreno_at!).toISOString()).toBe(
      "2026-12-15T14:30:00.000Z",
    );

    // 3) Cambio de estado_cuenta (ACTIVO -> BAJA_ADMINISTRATIVA -> ACTIVO)
    await db.query(`UPDATE public.perfiles SET estado_cuenta = 'BAJA_ADMINISTRATIVA' WHERE id = $1`, [U.AL_A1]);
    const r4 = await syncStudio(U.COACH_FIN, r3.versiones);
    expect(r4.sin_cambios).toBe(false);
    expect(r4.versiones.directorio).not.toBe(r3.versiones.directorio);
    expect(r4.bloques.directorio_p1!.filas.map((f) => f.id)).not.toContain(U.AL_A1);

    // Restaurar
    await db.query(`UPDATE public.perfiles SET estado_cuenta = 'ACTIVO', nombre_completo = 'Ana Activa A' WHERE id = $1`, [
      U.AL_A1,
    ]);
  });

  it("TRAMPA OBLIGATORIA · cambio de acceso_financiero (false->true y true->false) o rol invalida perfil, planes_membresia y directorio sin tocar alumnos", async () => {
    // Estado inicial: COACH_SIN_FIN tiene acceso_financiero = false
    const r1 = await syncStudio(U.COACH_SIN_FIN, null);
    expect(r1.bloques.perfil!.acceso_financiero).toBe(false);
    expect(r1.bloques.planes_membresia!.every((p) => p.precio === null)).toBe(true);
    expect(r1.bloques.directorio_p1!.filas.every((f) => f.cuota === null)).toBe(true);
    expect(r1.bloques.contadores!.debe).toBe(0);
    expect(r1.bloques.contadores!.al_dia).toBe(0);

    // Verificar estado estable V1
    const estable = await syncStudio(U.COACH_SIN_FIN, r1.versiones);
    expect(estable.sin_cambios).toBe(true);

    // 1) ADMIN otorga acceso_financiero = true SIN tocar ninguna tabla de alumnos ni planes_membresia
    await db.query(`UPDATE public.perfiles SET acceso_financiero = true WHERE id = $1`, [U.COACH_SIN_FIN]);

    const rConFin = await syncStudio(U.COACH_SIN_FIN, r1.versiones);
    expect(rConFin.sin_cambios).toBe(false);
    expect(rConFin.versiones.perfil).not.toBe(r1.versiones.perfil);
    expect(rConFin.versiones.planes_membresia).not.toBe(r1.versiones.planes_membresia);
    expect(rConFin.versiones.directorio).not.toBe(r1.versiones.directorio);

    expect(rConFin.bloques.perfil).toMatchObject({ user_id: U.COACH_SIN_FIN, acceso_financiero: true });
    expect(rConFin.bloques.planes_membresia!.find((p) => p.id === PM_BARATO)?.precio).toBe(15000);
    expect(rConFin.bloques.directorio_p1!.filas.find((f) => f.id === U.AL_B1)?.cuota).toBe("VENCIDA");
    expect(rConFin.bloques.directorio_p1!.filas.find((f) => f.id === U.AL_B2)?.cuota).toBe("AL_DIA");
    expect(rConFin.bloques.contadores!.debe).toBe(1);
    expect(rConFin.bloques.contadores!.al_dia).toBe(1);

    // 2) ADMIN revoca acceso_financiero = false SIN tocar alumnos ni planes_membresia
    await db.query(`UPDATE public.perfiles SET acceso_financiero = false WHERE id = $1`, [U.COACH_SIN_FIN]);

    const rSinFin = await syncStudio(U.COACH_SIN_FIN, rConFin.versiones);
    expect(rSinFin.sin_cambios).toBe(false);
    expect(rSinFin.versiones.perfil).not.toBe(rConFin.versiones.perfil);
    expect(rSinFin.versiones.planes_membresia).not.toBe(rConFin.versiones.planes_membresia);
    expect(rSinFin.versiones.directorio).not.toBe(rConFin.versiones.directorio);

    expect(rSinFin.bloques.perfil).toMatchObject({ user_id: U.COACH_SIN_FIN, acceso_financiero: false });
    expect(rSinFin.bloques.planes_membresia!.every((p) => p.precio === null)).toBe(true);
    expect(rSinFin.bloques.directorio_p1!.filas.every((f) => f.cuota === null)).toBe(true);
    expect(rSinFin.bloques.contadores!.debe).toBe(0);

    // 3) Cambio de rol (ENTRENADOR -> ADMIN -> ENTRENADOR) sin tocar tablas de alumnos
    await db.query(`UPDATE public.perfiles SET rol = 'ADMIN' WHERE id = $1`, [U.COACH_SIN_FIN]);
    const rComoAdmin = await syncStudio(U.COACH_SIN_FIN, rSinFin.versiones);
    expect(rComoAdmin.sin_cambios).toBe(false);
    expect(rComoAdmin.versiones.perfil).not.toBe(rSinFin.versiones.perfil);
    expect(rComoAdmin.versiones.planes_membresia).not.toBe(rSinFin.versiones.planes_membresia);
    expect(rComoAdmin.versiones.directorio).not.toBe(rSinFin.versiones.directorio);
    expect(rComoAdmin.bloques.perfil).toMatchObject({ rol: "ADMIN", acceso_financiero: true });
    // Como ADMIN ahora ve también a AL_A1 y los precios reales
    expect(rComoAdmin.bloques.directorio_p1!.filas.map((f) => f.id)).toContain(U.AL_A1);
    expect(rComoAdmin.bloques.planes_membresia!.find((p) => p.id === PM_BARATO)?.precio).toBe(15000);

    // Restaurar a ENTRENADOR sin acceso_financiero
    await db.query(`UPDATE public.perfiles SET rol = 'ENTRENADOR', acceso_financiero = false WHERE id = $1`, [
      U.COACH_SIN_FIN,
    ]);
    const rRestaurado = await syncStudio(U.COACH_SIN_FIN, rComoAdmin.versiones);
    expect(rRestaurado.sin_cambios).toBe(false);
    expect(rRestaurado.bloques.perfil).toMatchObject({ rol: "ENTRENADOR", acceso_financiero: false });
    expect(rRestaurado.bloques.directorio_p1!.filas.map((f) => f.id)).not.toContain(U.AL_A1);
  });

  it("aislamiento RLS multi-coach, captura defensiva de insufficient_privilege en listar_entrenadores_staff y versión de catalogo sin transferir ejercicios", async () => {
    // 1) Aislamiento RLS: COACH_SIN_FIN nunca ve datos de alumnos de COACH_FIN
    const rCoachB = await syncStudio(U.COACH_SIN_FIN, null);
    const serializadoB = JSON.stringify(rCoachB);
    expect(serializadoB).not.toContain(U.AL_A1);
    expect(serializadoB).not.toContain(U.AL_A_BAJA);
    expect(rCoachB.bloques.directorio_p1!.filas.map((f) => f.id).sort()).toEqual([U.AL_B1, U.AL_B2].sort());

    // 2) Cambio en staff (renombrar a otro coach) invalida v_ver_staff también para un ENTRENADOR no-admin
    await db.query(`UPDATE public.perfiles SET nombre_completo = 'Coach Apoyo Editado' WHERE id = $1`, [U.COACH_APOYO]);
    const rStaffUpd = await syncStudio(U.COACH_SIN_FIN, rCoachB.versiones);
    expect(rStaffUpd.sin_cambios).toBe(false);
    expect(Object.keys(rStaffUpd.bloques)).toEqual(["staff"]);
    expect(rStaffUpd.bloques.staff!.find((s) => s.id === U.COACH_APOYO)?.nombre_completo).toBe("Coach Apoyo Editado");
    await db.query(`UPDATE public.perfiles SET nombre_completo = 'Coach Apoyo' WHERE id = $1`, [U.COACH_APOYO]);

    // 3) ALUMNO omite staff sin fallar y llega a sin_cambios: true
    const rAlumno1 = await syncStudio(U.AL_A1, null);
    expect(rAlumno1.bloques.perfil?.rol).toBe("ALUMNO");
    expect(rAlumno1.bloques.staff).toBeUndefined();
    const rAlumno2 = await syncStudio(U.AL_A1, rAlumno1.versiones);
    expect(rAlumno2.sin_cambios).toBe(true);
    expect(rAlumno2.bloques).toEqual({});

    // 4) Usuario autenticado sin fila en perfiles: listar_entrenadores_staff() dispara insufficient_privilege
    //    y sync_studio lo captura devolviendo staff = [] en vez de fallar (paridad defensiva con obtener_dataset_studio).
    const rSinPerfil = await syncStudio(U.SIN_PERFIL, null);
    expect(rSinPerfil.bloques.staff).toEqual([]);

    // 5) Catálogo global: insertar un ejercicio cambia versiones.catalogo sin enviar filas de ejercicios
    const rCat1 = await syncStudio(U.COACH_FIN, null);
    await db.query(`INSERT INTO public.ejercicios (id, nombre) VALUES ($1, 'Press Sync Studio 1542')`, [EJ_NUEVO]);
    const rCat2 = await syncStudio(U.COACH_FIN, rCat1.versiones);
    expect(rCat2.versiones.catalogo).not.toBe(rCat1.versiones.catalogo);
    expect(rCat2.sin_cambios).toBe(true);
    expect(rCat2.bloques).toEqual({});
  });

  it("higiene RLS: reescribe storage.objects.videos_series_select_alumno_o_entrenador con private.mis_alumnos() y guard de esquema storage", async () => {
    const sqlPath = path.join(MIGRATIONS_DIR, MIGRACION);
    expect(fs.existsSync(sqlPath)).toBe(true);
    const sql = fs.readFileSync(sqlPath, "utf8");

    expect(sql).toContain("videos_series_select_alumno_o_entrenador");
    expect(sql).toContain("private.mis_alumnos()");

    // Verificar el bloque DO de storage.objects ejecutándolo realmente sobre un esquema `storage` simulado
    // dentro de una transacción que se revierte al terminar (no contamina el estado de PGlite).
    const doMatch = sql.match(/DO \$\$[\s\S]*?videos_series_select_alumno_o_entrenador[\s\S]*?END \$\$;/);
    expect(doMatch, "debe contener bloque DO $$ con guard de storage.objects").not.toBeNull();
    const storagePolicyBlock = doMatch![0];
    expect(storagePolicyBlock).not.toContain("es_entrenador_de");

    await db.transaction(async (tx) => {
      await tx.exec(`
        CREATE SCHEMA storage;
        CREATE TABLE storage.objects (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          bucket_id text NOT NULL,
          name text NOT NULL
        );
        ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
        GRANT USAGE ON SCHEMA storage TO authenticated, service_role;
        GRANT SELECT ON TABLE storage.objects TO authenticated, service_role;
        CREATE FUNCTION storage.foldername(p_name text) RETURNS text[]
        LANGUAGE sql IMMUTABLE AS $$
          SELECT string_to_array(p_name, '/')
        $$;
        GRANT EXECUTE ON FUNCTION storage.foldername(text) TO authenticated, service_role;

        INSERT INTO storage.objects (bucket_id, name) VALUES
          ('videos-series', '${U.AL_A1}/s1/e1/1-a.mp4'),
          ('videos-series', '${U.AL_B1}/s2/e2/1-b.mp4'),
          ('videos-series', 'no-es-uuid/s3/e3/1-x.mp4'),
          ('otro-bucket', '${U.AL_A1}/s4/e4/1-o.mp4');
      `);

      // Ejecutar el bloque real de la migración sobre storage.objects recién creado
      await tx.exec(storagePolicyBlock);

      // Verificar definición en pg_policies (sin es_entrenador_de, con private.mis_alumnos)
      const pol = await tx.query<{ qual: string }>(
        `SELECT qual FROM pg_policies
          WHERE schemaname = 'storage' AND tablename = 'objects'
            AND policyname = 'videos_series_select_alumno_o_entrenador'`,
      );
      expect(pol.rows).toHaveLength(1);
      expect(pol.rows[0]!.qual).toContain("private.mis_alumnos()");
      expect(pol.rows[0]!.qual).not.toContain("es_entrenador_de");

      const verVideosComo = async (sub: string) => {
        await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
          JSON.stringify({ sub, role: "authenticated" }),
        ]);
        await tx.query(`SET LOCAL ROLE authenticated`);
        const res = await tx.query<{ name: string }>(`SELECT name FROM storage.objects ORDER BY name`);
        await tx.query(`RESET ROLE`);
        return res.rows.map((r) => r.name);
      };

      // Alumno A1 ve solo su propio video en videos-series
      expect(await verVideosComo(U.AL_A1)).toEqual([`${U.AL_A1}/s1/e1/1-a.mp4`]);
      // Coach titular (COACH_FIN) ve el video de su alumno A1, nunca el de B1 ni otro-bucket ni crashea con 'no-es-uuid'
      expect(await verVideosComo(U.COACH_FIN)).toEqual([`${U.AL_A1}/s1/e1/1-a.mp4`]);
      // Coach de apoyo (COACH_APOYO) también está incluido en private.mis_alumnos() y ve el video de A1
      expect(await verVideosComo(U.COACH_APOYO)).toEqual([`${U.AL_A1}/s1/e1/1-a.mp4`]);
      // Coach B ve solo a B1
      expect(await verVideosComo(U.COACH_SIN_FIN)).toEqual([`${U.AL_B1}/s2/e2/1-b.mp4`]);
      // ADMIN ve todos los objetos de videos-series (no otro-bucket)
      expect(await verVideosComo(U.ADMIN)).toEqual([
        `${U.AL_A1}/s1/e1/1-a.mp4`,
        `${U.AL_B1}/s2/e2/1-b.mp4`,
        "no-es-uuid/s3/e3/1-x.mp4",
      ]);

      await tx.rollback();
    });
  });
});
