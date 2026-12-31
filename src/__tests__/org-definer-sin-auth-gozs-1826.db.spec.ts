import { beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// GOZS-1826: en Supabase org_definer no tiene USAGE en el schema auth (el dueño es supabase_admin y
// postgres no tiene opción de grant). Todo lo que corre como org_definer y llama a auth.uid() o
// auth.role() falla con 42501 "permission denied for schema auth": crons diarios, KPIs, directorio y
// planes compartidos en dev desde el 28/12. PGlite migra como superusuario y el GRANT de 249000 sí
// le daba el permiso: por eso los tests pasaban con el bug.
//
// Este spec le saca a org_definer el USAGE en auth, igual que en Supabase, y llama con filas reales:
// los crons sin JWT y las RPC de Studio y de la Athlete App como usuarios autenticados.

const uid = (n: number) => `18260000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const HC = uid(1);
const ALU = uid(2);
const EJ = uid(3);
const CONTRATO = uid(4);
const SESION = uid(5);
const PLAN = uid(6);
const CO = uid(7);

// obtener_kpis_negocio usa la fecha de Buenos Aires (GOZS-1812).
const HOY = `(now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date`;

let db: PGlite;

function como<T>(sub: string, sql: string) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub, role: "authenticated" }),
    ]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql);
  });
}

/** pg_cron: corre como postgres y sin claims de JWT; la función de org_definer corre como org_definer. */
function sinJwt<T>(sql: string) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', '', true)`);
    return tx.query<T>(sql);
  });
}

beforeAll(async () => {
  db = await crearDbMigrada();
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES ('${HC}', 'hc1826@t'), ('${ALU}', 'alu1826@t'), ('${CO}', 'co1826@t');
    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia, estado_cuenta, created_at)
    VALUES
      ('${HC}', 'hc1826@t', 'Head Coach 1826', 'ADMIN', NULL, 'ACTIVA', 'ACTIVO', now() - interval '30 days'),
      ('${CO}', 'co1826@t', 'Coach 1826', 'ENTRENADOR', NULL, 'ACTIVA', 'ACTIVO', now() - interval '30 days'),
      ('${ALU}', 'alu1826@t', 'Alumno 1826', 'ALUMNO', '${HC}', 'ACTIVA', 'ACTIVO', now() - interval '30 days')
    ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id,
      nombre_completo = EXCLUDED.nombre_completo, estado_membresia = EXCLUDED.estado_membresia,
      estado_cuenta = EXCLUDED.estado_cuenta, created_at = EXCLUDED.created_at;
    INSERT INTO public.ejercicios (id, nombre, musculos_principales, creado_por)
    VALUES ('${EJ}', 'Sentadilla 1826', '{PIERNAS}', '${HC}') ON CONFLICT (id) DO NOTHING;
    -- Contratación vencida hace 2 días: el job diario la marca VENCIDA.
    INSERT INTO public.contrataciones (id, alumno_id, tipo_servicio, dia_vencimiento, fecha_inicio, fecha_fin, estado, precio_pactado)
    VALUES ('${CONTRATO}', '${ALU}', 'PRESENCIAL', 5, CURRENT_DATE - 40, CURRENT_DATE - 2, 'VIGENTE', 20000);
    -- Plantilla del head coach compartida con el coach: la RLS de planes_entrenamiento llama a
    -- private.planes_compartidos_conmigo() (de org_definer).
    INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre, estado)
    VALUES ('${PLAN}', '${HC}', NULL, 'Plantilla 1826', 'ACTIVO');
    INSERT INTO public.planes_compartidos (plan_id, profesor_id, compartido_por) VALUES ('${PLAN}', '${CO}', '${HC}');
    -- Sesión EN_CURSO con la última serie hace 4 horas: cerrar_sesiones_inactivas la cierra.
    INSERT INTO public.registro_sesiones (id, alumno_id, fecha, estado)
    VALUES ('${SESION}', '${ALU}', now() - interval '5 hours', 'EN_CURSO');
    SET session_replication_role = replica;
    INSERT INTO public.registro_series (sesion_id, alumno_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada, set_type, created_at, updated_at)
    VALUES ('${SESION}', '${ALU}', '${EJ}', 1, 100, 8, true, 'NORMAL', now() - interval '4 hours', now() - interval '4 hours');
    SET session_replication_role = origin;
  `);
  // Como en Supabase: org_definer sin USAGE en auth (PGlite migra como superusuario y 249000 sí se lo da).
  await db.exec(`REVOKE USAGE ON SCHEMA auth FROM org_definer`);
}, 120_000);

describe("GOZS-1826 · org_definer sin USAGE en auth (como en Supabase)", () => {
  it("TRAMPA: GIVEN el cron del día sin JWT WHEN corre job_diario_contrataciones THEN marca la contratación vencida sin 42501", async () => {
    const r = await sinJwt<{ r: { vencidas: number } }>(`SELECT public.job_diario_contrataciones() AS r`);
    expect(r.rows[0]!.r.vencidas).toBe(1);
    const c = await db.query<{ estado: string }>(`SELECT estado FROM public.contrataciones WHERE id = '${CONTRATO}'`);
    expect(c.rows[0]!.estado).toBe("VENCIDA");
  });

  it("TRAMPA: GIVEN una sesión EN_CURSO vieja WHEN el cron corre cerrar_sesiones_inactivas THEN la cierra (pasa por la RLS _def)", async () => {
    const r = await sinJwt<{ sesion_id: string }>(`SELECT c.sesion_id FROM public.cerrar_sesiones_inactivas() c`);
    expect(r.rows.map((x) => x.sesion_id)).toEqual([SESION]);
    const s = await db.query<{ estado: string; cierre_automatico: boolean }>(
      `SELECT estado, cierre_automatico FROM public.registro_sesiones WHERE id = '${SESION}'`,
    );
    expect(s.rows[0]).toEqual({ estado: "COMPLETADA", cierre_automatico: true });
  });

  it("TRAMPA: GIVEN un head coach WHEN abre Studio THEN obtener_kpis_negocio y el directorio responden con su alumno", async () => {
    const k = await como<{ ids: string[] }>(
      HC,
      `SELECT sin_entrenar_7d_ids AS ids FROM public.obtener_kpis_negocio(date_trunc('month', ${HOY})::date, ${HOY})`,
    );
    expect(k.rows).toHaveLength(1);
    expect(Array.isArray(k.rows[0]!.ids)).toBe(true);
    const d = await como<{ v: { filas: { id: string }[] } }>(
      HC,
      `SELECT public.vista_alumnos(NULL, 50, '{"pestana":"activos"}'::jsonb) AS v`,
    );
    expect(d.rows[0]!.v.filas.map((f) => f.id)).toContain(ALU);
  });

  it("TRAMPA: GIVEN una plantilla compartida con un coach WHEN el coach lee sus planes THEN la ve (planes_compartidos_conmigo)", async () => {
    const r = await como<{ id: string }>(CO, `SELECT id FROM public.planes_entrenamiento WHERE id = '${PLAN}'`);
    expect(r.rows.map((x) => x.id)).toEqual([PLAN]);
  });

  it("los helpers de identidad devuelven lo mismo que auth.uid() y auth.role()", async () => {
    const r = await como<{ u: string; r: string; s: boolean }>(
      ALU,
      `SELECT private.uid_actual()::text AS u, private.rol_actual() AS r, private.sin_usuario() AS s`,
    );
    expect(r.rows[0]).toEqual({ u: ALU, r: "authenticated", s: false });
    const c = await sinJwt<{ u: string | null; s: boolean }>(`SELECT private.uid_actual()::text AS u, private.sin_usuario() AS s`);
    expect(c.rows[0]).toEqual({ u: null, s: true });
  });
});

// Guardián: nada que corra como org_definer referencia auth. directo.
const FUNCIONES_CON_AUTH = `
  SELECT n.nspname || '.' || p.proname AS f
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname IN ('public', 'private') AND p.prokind IN ('f', 'p')
    AND (p.proowner = 'org_definer'::regrole
         OR (NOT p.prosecdef AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')))
    AND NOT EXISTS (SELECT 1 FROM pg_depend d
                    WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
    -- Sin comentarios de línea: un comentario que nombra auth.users no corre.
    AND regexp_replace(pg_get_functiondef(p.oid), '--[^\n]*', '', 'g') ~ '\\mauth\\.'
  ORDER BY 1`;

describe("GOZS-1826 · guardián: org_definer no referencia auth. directo", () => {
  it("ninguna función de org_definer ni INVOKER de public/private referencia auth.", async () => {
    const r = await db.query<{ f: string }>(FUNCIONES_CON_AUTH);
    expect(r.rows.map((x) => x.f)).toEqual([]);
  });

  it("ninguna política de org_definer (las _def) referencia auth.", async () => {
    const r = await db.query<{ p: string }>(`
      SELECT schemaname || '.' || tablename || '.' || policyname AS p FROM pg_policies
      WHERE schemaname IN ('public', 'private') AND 'org_definer' = ANY (roles)
        AND coalesce(qual, '') || coalesce(with_check, '') ~ '\\mauth\\.'
      ORDER BY 1`);
    expect(r.rows.map((x) => x.p)).toEqual([]);
  });

  it("ningún DEFAULT de columnas de public/private referencia auth.", async () => {
    const r = await db.query<{ c: string }>(`
      SELECT c.relname || '.' || a.attname AS c
      FROM pg_attrdef ad
      JOIN pg_class c ON c.oid = ad.adrelid
      JOIN pg_attribute a ON a.attrelid = ad.adrelid AND a.attnum = ad.adnum
      WHERE c.relnamespace IN ('public'::regnamespace, 'private'::regnamespace)
        AND pg_get_expr(ad.adbin, ad.adrelid) ~ '\\mauth\\.'
      ORDER BY 1`);
    expect(r.rows.map((x) => x.c)).toEqual([]);
  });

  it("TRAMPA: una función nueva de org_definer con auth.uid() hace fallar el guardián", async () => {
    await db.exec(`
      GRANT CREATE ON SCHEMA public TO org_definer;
      CREATE FUNCTION public.zz_definer_auth_1826() RETURNS uuid LANGUAGE sql SECURITY DEFINER SET search_path = ''
        AS $$ SELECT auth.uid() $$;
      ALTER FUNCTION public.zz_definer_auth_1826() OWNER TO org_definer;
      REVOKE CREATE ON SCHEMA public FROM org_definer;
    `);
    try {
      const r = await db.query<{ f: string }>(FUNCIONES_CON_AUTH);
      expect(r.rows.map((x) => x.f)).toEqual(["public.zz_definer_auth_1826"]);
    } finally {
      await db.exec(`DROP FUNCTION public.zz_definer_auth_1826()`);
    }
  });
});
