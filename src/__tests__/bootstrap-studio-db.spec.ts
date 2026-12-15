import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite, Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// ADR-007 T01 (GOZS-1538): verificación real en Postgres (PGlite) con todas las migraciones
// aplicadas sobre `public.bootstrap_studio(p_limite DEFAULT 50, p_filtro DEFAULT '{"pestana":"activos"}')`.
// Comprueba SECURITY INVOKER, search_path vacío, permisos anon/authenticated, aislamiento RLS
// multi-coach, omisión de directorio/contadores para ALUMNO, 8 claves de contadores y paridad
// con `obtener_dataset_studio()`.

const COACH_A = "00000000-0000-4000-8000-00000000153a";
const COACH_B = "00000000-0000-4000-8000-00000000153b";
const ALUMNO_A1 = "00000000-0000-4000-8000-0000000153a1";
const ALUMNO_A2 = "00000000-0000-4000-8000-0000000153a2";
const ALUMNO_A_BAJA = "00000000-0000-4000-8000-0000000153a3";
const ALUMNO_B1 = "00000000-0000-4000-8000-0000000153b1";
const CONTRATACION_A = "00000000-0000-4000-8000-000000153fa1";
const CONTRATACION_B = "00000000-0000-4000-8000-000000153fb1";
const COBRO_A = "00000000-0000-4000-8000-000000153ca1";
const COBRO_B = "00000000-0000-4000-8000-000000153cb1";
const PLAN_A = "00000000-0000-4000-8000-0000001539a1";
const PLAN_B = "00000000-0000-4000-8000-0000001539b1";

const IDS_DE_A = [ALUMNO_A1, ALUMNO_A2, ALUMNO_A_BAJA, CONTRATACION_A, COBRO_A, PLAN_A];

const SEED = `
  INSERT INTO auth.users (id, email) VALUES
    ('${COACH_A}','ca@t'),('${COACH_B}','cb@t'),
    ('${ALUMNO_A1}','a1@t'),('${ALUMNO_A2}','a2@t'),('${ALUMNO_A_BAJA}','a3@t'),
    ('${ALUMNO_B1}','b1@t');

  INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, acceso_financiero, estado_cuenta, estado_membresia, fecha_baja) VALUES
    ('${COACH_A}','ca@t','Coach A','ENTRENADOR',NULL,true,'ACTIVO','ACTIVA',NULL),
    ('${COACH_B}','cb@t','Coach B','ENTRENADOR',NULL,false,'ACTIVO','ACTIVA',NULL),
    ('${ALUMNO_A1}','a1@t','Ana Activa','ALUMNO','${COACH_A}',false,'ACTIVO','ACTIVA',NULL),
    ('${ALUMNO_A2}','a2@t','Bruno Activo','ALUMNO','${COACH_A}',false,'ACTIVO','ACTIVA',NULL),
    ('${ALUMNO_A_BAJA}','a3@t','Carlos Baja','ALUMNO','${COACH_A}',false,'BAJA_ADMINISTRATIVA','BAJA','2026-12-01T00:00:00Z'),
    ('${ALUMNO_B1}','b1@t','Beto Ajeno','ALUMNO','${COACH_B}',false,'ACTIVO','ACTIVA',NULL)
  ON CONFLICT (id) DO UPDATE SET
    rol = EXCLUDED.rol,
    nombre_completo = EXCLUDED.nombre_completo,
    profesor_asignado_id = EXCLUDED.profesor_asignado_id,
    acceso_financiero = EXCLUDED.acceso_financiero,
    estado_cuenta = EXCLUDED.estado_cuenta,
    estado_membresia = EXCLUDED.estado_membresia,
    fecha_baja = EXCLUDED.fecha_baja;

  ALTER TABLE public.contrataciones DISABLE TRIGGER USER;
  INSERT INTO public.contrataciones (id, alumno_id, tipo_servicio, estado, dia_vencimiento, fecha_inicio, fecha_fin, actividad, precio_pactado) VALUES
    ('${CONTRATACION_A}','${ALUMNO_A1}','PRESENCIAL','VIGENTE',10,'2026-12-01','2027-01-31','FUNCIONAL',50000),
    ('${CONTRATACION_B}','${ALUMNO_B1}','PRESENCIAL','VIGENTE',10,'2026-12-01','2027-01-31','BOXEO',40000);
  ALTER TABLE public.contrataciones ENABLE TRIGGER USER;

  ALTER TABLE public.cobros DISABLE TRIGGER USER;
  INSERT INTO public.cobros (id, contratacion_id, alumno_id, periodo, monto, fecha_vencimiento, estado) VALUES
    ('${COBRO_A}','${CONTRATACION_A}','${ALUMNO_A1}','2026-12-01',50000,'2026-12-10','PAGADO'),
    ('${COBRO_B}','${CONTRATACION_B}','${ALUMNO_B1}','2026-12-01',40000,'2026-12-10','PENDIENTE');
  ALTER TABLE public.cobros ENABLE TRIGGER USER;

  INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre, estado) VALUES
    ('${PLAN_A}','${COACH_A}','${ALUMNO_A1}','Rutina A','ACTIVO'),
    ('${PLAN_B}','${COACH_B}','${ALUMNO_B1}','Rutina B','ACTIVO');
`;

let db: PGlite;

type Rol = "anon" | "authenticated";

interface BootstrapPayload {
  user_id: string;
  rol: string;
  nombre_completo: string;
  acceso_financiero: boolean;
  dataset: {
    rol: string | null;
    acceso_financiero: boolean;
    alumnos: Array<{ id: string }>;
    planes: Array<{ id: string }>;
    contrataciones: Array<{ id: string }>;
    cobros: Array<{ id: string }>;
  };
  directorio_p1: {
    filas: Array<{ id: string; nombre_completo: string }>;
    siguiente: { orden: string; nombre?: string; id: string } | null;
  } | null;
  contadores: Record<string, number> | null;
}

function como<T>(rol: Rol, sub: string | null, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify(sub ? { sub, role: rol } : { role: rol }),
    ]);
    await tx.query(`SET LOCAL ROLE ${rol}`);
    return tx.query<T>(sql, params);
  });
}

describe("ADR-007 T01 (GOZS-1538) · public.bootstrap_studio en Postgres real (PGlite)", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(SEED);
  }, 120_000);

  it("es SECURITY INVOKER, STABLE, search_path vacío, defaults (50, activos) y anon no puede ejecutarla", async () => {
    const r = await db.query<{
      proname: string;
      prosecdef: boolean;
      provolatile: string;
      proconfig: string[] | null;
      args: string;
    }>(
      `SELECT proname, prosecdef, provolatile, proconfig,
              pg_get_function_arguments(oid) AS args
         FROM pg_proc
        WHERE pronamespace = 'public'::regnamespace
          AND proname = 'bootstrap_studio'`,
    );
    expect(r.rows).toHaveLength(1);
    const fn = r.rows[0]!;
    expect(fn.prosecdef).toBe(false);
    expect(fn.provolatile).toBe("s");
    expect(fn.proconfig).toContain('search_path=""');
    expect(fn.args).toContain("p_limite integer DEFAULT 50");
    expect(fn.args).toContain('{"pestana": "activos"}');

    await expect(como("anon", null, `SELECT public.bootstrap_studio()`)).rejects.toThrow(/permission denied/);
    await expect(como("authenticated", null, `SELECT public.bootstrap_studio()`)).rejects.toThrow(/No autenticado/);
  });

  it("coach A recibe perfil, dataset igual a obtener_dataset_studio(), directorio filtrado por activos y 8 claves de contadores", async () => {
    const res = await como<{ b: BootstrapPayload }>("authenticated", COACH_A, `SELECT public.bootstrap_studio() AS b`);
    const dsDirecto = await como<{ d: BootstrapPayload["dataset"] }>(
      "authenticated",
      COACH_A,
      `SELECT public.obtener_dataset_studio() AS d`,
    );
    const b = res.rows[0]!.b;

    expect(b.user_id).toBe(COACH_A);
    expect(b.rol).toBe("ENTRENADOR");
    expect(b.nombre_completo).toBe("Coach A");
    expect(b.acceso_financiero).toBe(true);
    expect(b.dataset).toEqual(dsDirecto.rows[0]!.d);

    // Con filtro por defecto `{"pestana":"activos"}`, excluye a Carlos Baja y a Beto Ajeno.
    expect(b.directorio_p1).not.toBeNull();
    expect(b.directorio_p1!.filas.map((f) => f.id)).toEqual([ALUMNO_A1, ALUMNO_A2]);
    expect(b.directorio_p1!.siguiente).toBeNull();

    // Contadores con exactamente las 8 claves de ConteoDirectorio.
    expect(b.contadores).not.toBeNull();
    expect(Object.keys(b.contadores!).sort()).toEqual([
      "activos",
      "al_dia",
      "baja",
      "debe",
      "inactivos",
      "nuevos",
      "pendiente",
      "todos",
    ]);
    expect(b.contadores!.todos).toBe(2);
    expect(b.contadores!.activos).toBe(2);
    expect(b.contadores!.baja).toBe(1);
  });

  it("respeta p_limite para paginación keyset en directorio_p1", async () => {
    const res = await como<{ b: BootstrapPayload }>(
      "authenticated",
      COACH_A,
      `SELECT public.bootstrap_studio(1, '{"pestana":"activos"}'::jsonb) AS b`,
    );
    const b = res.rows[0]!.b;
    expect(b.directorio_p1!.filas.map((f) => f.id)).toEqual([ALUMNO_A1]);
    expect(b.directorio_p1!.siguiente).toEqual({ orden: "nombre", nombre: "Ana Activa", id: ALUMNO_A1 });
  });

  it("coach B (aislamiento RLS): sin filas ni finanzas de A en ningún bloque", async () => {
    const res = await como<{ b: BootstrapPayload }>("authenticated", COACH_B, `SELECT public.bootstrap_studio() AS b`);
    const b = res.rows[0]!.b;

    expect(b.user_id).toBe(COACH_B);
    expect(b.rol).toBe("ENTRENADOR");
    expect(b.nombre_completo).toBe("Coach B");
    expect(b.acceso_financiero).toBe(false);
    expect(b.dataset.alumnos.map((a) => a.id)).toEqual([ALUMNO_B1]);
    expect(b.dataset.cobros).toEqual([]);
    expect(b.dataset.contrataciones).toEqual([]);
    expect(b.directorio_p1!.filas.map((f) => f.id)).toEqual([ALUMNO_B1]);

    const serializado = JSON.stringify(b);
    for (const idAjeno of IDS_DE_A) {
      expect(serializado, `fuga de ${idAjeno}`).not.toContain(idAjeno);
    }
  });

  it("ALUMNO omite vista_alumnos y contar_alumnos devolviendo directorio_p1 = null y contadores = null", async () => {
    const res = await como<{ b: BootstrapPayload }>(
      "authenticated",
      ALUMNO_A1,
      `SELECT public.bootstrap_studio() AS b`,
    );
    const b = res.rows[0]!.b;

    expect(b.user_id).toBe(ALUMNO_A1);
    expect(b.rol).toBe("ALUMNO");
    expect(b.nombre_completo).toBe("Ana Activa");
    expect(b.directorio_p1).toBeNull();
    expect(b.contadores).toBeNull();
    expect(b.dataset.alumnos.map((a) => a.id)).toEqual([ALUMNO_A1]);
  });
});
