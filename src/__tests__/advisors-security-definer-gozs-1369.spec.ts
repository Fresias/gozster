import { beforeAll, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

const MIGRACION = "20261209190000_advisors_security_definer_y_politicas.sql";

type Rol = "anon" | "authenticated" | "service_role";

const ADMIN = "00000000-0000-0000-0000-00000013690a";
const C1 = "00000000-0000-0000-0000-0000001369c1";
const C2 = "00000000-0000-0000-0000-0000001369c2";
const A1 = "00000000-0000-0000-0000-0000001369a1";
const A2 = "00000000-0000-0000-0000-0000001369a2";
const PLAN = "13690000-0000-4000-8000-000000000001";
const EJERCICIO = "13690000-0000-4000-8000-000000000002";
const SESION_A1 = "13690000-0000-4000-8000-000000000003";

// (a) RPC DEFINER que se quedan expuestas porque validan permisos adentro. Si aparece una DEFINER
// nueva ejecutable por authenticated, este test falla hasta que se documente su decisión.
const DEFINER_EXPUESTAS = [
  // OPT-07 (GOZS-1655): activar_rutina valida autoridad sobre el alumno y toma el candado de perfiles;
  // guardar_rutina_con_arbol y copiar_dia_a_rutina delegan la autorización en guardar_rutina.
  "activar_rutina",
  "copiar_dia_a_rutina",
  "guardar_rutina_con_arbol",
  "actualizar_estado_dolor",
  "actualizar_nombre_preferido",
  "anotar_alumno_coach",
  "asignar_clase_fija",
  "asignar_rutina_a_alumno",
  "asignar_suscripcion_y_cobro",
  "cancelar_clase_con_aviso",
  // El historial de precios no admite DELETE desde la app: borra solo un precio que todavía no rige ni se aplicó,
  // exige acceso financiero y deja registro (aplicar-precios-vigentes.db.spec.ts).
  "cancelar_precio_programado",
  "cancelar_reserva",
  "clonar_plan_entrenamiento",
  "completar_onboarding_alumno",
  "crear_clases_agenda",
  "eliminar_clase_vacia",
  "extender_contratacion_excepcional",
  "guardar_rutina",
  // El precio de un plan alcanza a alumnos de otros entrenadores y la RLS no dejaría contarlos. Exige acceso
  // financiero y nombra solo a los alumnos que quien pregunta ya puede ver (aplicar-precios-vigentes.db.spec.ts).
  "impacto_precio_plan",
  // GOZS-1766: valida rol (COACH solo ALUMNO) y org adentro; el cruce de mails entre orgs lo hace un helper que
  // solo ejecuta org_definer. Dueño org_definer, sin BYPASSRLS (multi-org-invitaciones-gozs-1766.db.spec.ts).
  "invitar_miembro_org",
  "listar_entrenadores_staff",
  "marcar_ausente",
  "marcar_mensajes_leidos",
  "mover_persona_org", // GOZS-1788: DEFINER de org_definer (sin BYPASSRLS); exige superadmin
  "obtener_kpis_negocio",
  "obtener_metricas_retencion",
  "obtener_o_crear_conversacion",
  "obtener_ranking_funcional_alumno",
  // GOZS-1381: RLS oculta los planes globales; solo devuelve ids del catálogo fijo a entrenadores.
  "plantillas_genericas_disponibles",
  "quick_swap_ejercicio",
  "quitar_clase_fija",
  "quitar_reserva_coach",
  "reactivar_clase",
  "registrar_marca_funcional",
  // GOZS-1588: misma razón que registrar_marca_funcional (la RLS de registro_* solo deja escribir al alumno);
  // valida entrenador del alumno, que sea alumno, y la inscripción exige acceso financiero.
  "registrar_marca_ranking",
  "registrar_molestia",
  "registrar_pago",
  "registrar_y_confirmar_renovacion",
  "renovar_contratacion",
  "reservar_clase",
  "revocar_consentimiento_datos",
  "transferir_conversacion_gozs",
  // GOZS-1767: baja de head coach por mayoría y cambio de rol. Escriben membresías (la RLS solo deja al
  // superadmin); validan rol y org adentro y toman FOR UPDATE sobre los head coach de la org. Dueño
  // org_definer, sin BYPASSRLS (multi-org-baja-head-coach-gozs-1767.db.spec.ts, dos orgs por función).
  "baja_directa_head_coach",
  "cambiar_rol_miembro",
  "cancelar_pedido_baja",
  "pedir_baja_head_coach",
  "votar_baja_head_coach",
  // GOZS-1768: el head coach habilita "ve finanzas" (solo lectura) a un coach de su org. Escribe la membresía
  // (la RLS solo deja al superadmin); valida rol y org adentro. Dueño org_definer, sin BYPASSRLS
  // (multi-org-definer-gozs-1765 y multi-org-finanzas-catalogo-gozs-1768, dos orgs).
  "fijar_ve_finanzas_coach",
  // Pagos por confirmar: el alumno informa un pago de una cuota suya (la RLS de pagos no tiene escritura) y el
  // head coach de su org lo confirma o lo rechaza. Validan rol, org y cuota adentro, bloquean la cuota con
  // FOR UPDATE y cobran el monto guardado. Dueño org_definer, sin BYPASSRLS
  // (pagos-informados-por-confirmar.db.spec.ts, dos orgs y cada rol que no puede).
  "informar_pago",
  "confirmar_pago_informado",
  "rechazar_pago_informado",
].sort();

const HELPERS_RLS = [
  "es_admin()",
  "es_entrenador_o_admin()",
  "es_entrenador_de(uuid)",
  "es_entrenador_financiero_de(uuid)",
  "es_profesor_de_clase(uuid)",
  "plan_compartido_conmigo(uuid)",
];

const SEED = `
  INSERT INTO auth.users (id, email) VALUES
    ('${ADMIN}', 'admin1369@test.local'), ('${C1}', 'c1@test.local'), ('${C2}', 'c2@test.local'),
    ('${A1}', 'a1@test.local'), ('${A2}', 'a2@test.local');
  INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
    ('${ADMIN}', 'admin1369@test.local', 'Admin', 'ADMIN', NULL, 'ACTIVA'),
    ('${C1}', 'c1@test.local', 'Coach Uno', 'ENTRENADOR', NULL, 'ACTIVA'),
    ('${C2}', 'c2@test.local', 'Coach Dos', 'ENTRENADOR', NULL, 'ACTIVA'),
    ('${A1}', 'a1@test.local', 'Alumno Uno', 'ALUMNO', '${C1}', 'ACTIVA'),
    ('${A2}', 'a2@test.local', 'Alumno Dos', 'ALUMNO', '${C2}', 'ACTIVA')
  ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, nombre_completo = EXCLUDED.nombre_completo,
    rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id, estado_membresia = EXCLUDED.estado_membresia;
  INSERT INTO public.planes_membresia (id, nombre, limite_semanal, cantidad_actividades, duracion_meses, precio)
    VALUES ('${PLAN}', 'Funcional 2x 1369', 2, 1, 1, 25000);
  INSERT INTO public.ejercicios (id, nombre) VALUES ('${EJERCICIO}', 'Sentadilla 1369');
  INSERT INTO public.registro_sesiones (id, alumno_id, fecha, duracion_minutos) VALUES ('${SESION_A1}', '${A1}', now(), 50);
  INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada)
    VALUES ('${SESION_A1}', '${EJERCICIO}', 1, 100, 10, true);
`;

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

async function codigo(promesa: Promise<unknown>): Promise<string> {
  try {
    await promesa;
    return "OK";
  } catch (err) {
    return (err as { code?: string }).code ?? String(err);
  }
}

/** Alta real por RPC: el head coach crea contratación + cobro PENDIENTE del alumno (GOZS-1768: el coach es solo lectura). */
async function altaCobro(operador: string, alumno: string) {
  const r = await como<{ contratacion_id: string; cobro_id: string }>(
    "authenticated",
    operador,
    `SELECT contratacion_id, cobro_id FROM public.asignar_suscripcion_y_cobro(
       p_alumno_id => $1::uuid, p_plan_id => $2::uuid, p_actividad => 'FUNCIONAL',
       p_monto => 25000, p_pagado => false)`,
    [alumno, PLAN],
  );
  return r.rows[0]!;
}

describe("GOZS-1369: advisors de Supabase (lint 0029, push_cola, 0006)", () => {
  let cobroA1: { contratacion_id: string; cobro_id: string };
  let cobroA2: { contratacion_id: string; cobro_id: string };

  beforeAll(async () => {
    db = await crearDbMigrada();
    // Idempotencia: la migración se re-aplica sin error sobre la base ya migrada.
    await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRACION), "utf-8"));
    await db.exec(SEED);
    // GOZS-1412: el ADMIN habilitó el permiso financiero a los entrenadores de este escenario.
    await db.exec(`UPDATE public.perfiles SET acceso_financiero = true WHERE rol = 'ENTRENADOR'`);
    cobroA1 = await altaCobro(ADMIN, A1);
    cobroA2 = await altaCobro(ADMIN, A2);
  }, 60_000);

  describe("Triage lint 0029", () => {
    it("las únicas DEFINER de public ejecutables por authenticated son las (a) documentadas", async () => {
      const r = await db.query<{ proname: string }>(
        `SELECT DISTINCT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public' AND p.prosecdef AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
         ORDER BY 1`,
      );
      expect(r.rows.map((x) => x.proname)).toEqual(DEFINER_EXPUESTAS);
    });

    it("(b) las analíticas y cancelar_clase son SECURITY INVOKER", async () => {
      const r = await db.query<{ proname: string; prosecdef: boolean }>(
        `SELECT proname, prosecdef FROM pg_proc WHERE oid IN (
           'public.calcular_volumen_semanal(uuid, timestamptz)'::regprocedure,
           'public.detectar_sobrecarga_progresiva(uuid, uuid)'::regprocedure,
           'public.obtener_records_historicos(uuid, uuid)'::regprocedure,
           'public.cancelar_clase(uuid, text)'::regprocedure) ORDER BY 1`,
      );
      expect(r.rows).toEqual([
        { proname: "calcular_volumen_semanal", prosecdef: false },
        { proname: "cancelar_clase", prosecdef: false },
        { proname: "detectar_sobrecarga_progresiva", prosecdef: false },
        { proname: "obtener_records_historicos", prosecdef: false },
      ]);
    });

    it("(b) con INVOKER, RLS sigue limitando: el alumno ve lo suyo, no lo ajeno; el coach asignado ve a su alumno", async () => {
      const vol = `SELECT public.calcular_volumen_semanal($1, now() - interval '1 day') AS v`;
      const rec = `SELECT count(*)::int AS n FROM public.obtener_records_historicos($1, NULL)`;
      const sob = `SELECT count(*)::int AS n FROM public.detectar_sobrecarga_progresiva($1, $2)`;
      expect(Number((await como<{ v: string }>("authenticated", A1, vol, [A1])).rows[0]!.v)).toBe(1000);
      expect(Number((await como<{ v: string }>("authenticated", C1, vol, [A1])).rows[0]!.v)).toBe(1000);
      expect(Number((await como<{ v: string }>("authenticated", A2, vol, [A1])).rows[0]!.v)).toBe(0);
      expect(Number((await como<{ v: string }>("authenticated", C2, vol, [A1])).rows[0]!.v)).toBe(0);
      expect((await como<{ n: number }>("authenticated", C1, rec, [A1])).rows[0]!.n).toBe(1);
      expect((await como<{ n: number }>("authenticated", A2, rec, [A1])).rows[0]!.n).toBe(0);
      expect((await como<{ n: number }>("authenticated", A1, sob, [A1, EJERCICIO])).rows[0]!.n).toBe(1);
      expect((await como<{ n: number }>("authenticated", C2, sob, [A1, EJERCICIO])).rows[0]!.n).toBe(0);
    });

    it("(c) evaluar_vencimientos_contrataciones y puede_gestionar_clases_fijas: sin EXECUTE para anon/authenticated (ni ADMIN); service_role sí", async () => {
      for (const sql of [
        `SELECT * FROM public.evaluar_vencimientos_contrataciones()`,
        `SELECT public.puede_gestionar_clases_fijas('${A1}')`,
      ]) {
        expect(await codigo(como("anon", null, sql)), `anon ${sql}`).toBe("42501");
        for (const sub of [A1, C1, ADMIN]) {
          expect(await codigo(como("authenticated", sub, sql)), `${sub} ${sql}`).toBe("42501");
        }
        expect(await codigo(como("service_role", null, sql)), `service_role ${sql}`).toBe("OK");
      }
    });

    it("(c) los helpers RLS viven en private como DEFINER; en public queda un envoltorio INVOKER que da el mismo resultado", async () => {
      for (const firma of HELPERS_RLS) {
        const r = await db.query<{ priv: boolean; pub: boolean }>(
          `SELECT (SELECT prosecdef FROM pg_proc WHERE oid = to_regprocedure($1)) AS priv,
                  (SELECT prosecdef FROM pg_proc WHERE oid = to_regprocedure($2)) AS pub`,
          [`private.${firma}`, `public.${firma}`],
        );
        expect(r.rows[0], firma).toEqual({ priv: true, pub: false });
      }
      const sql = `SELECT public.es_entrenador_de($1) AS a, private.es_entrenador_de($1) AS b, public.es_admin() AS c`;
      expect((await como("authenticated", C1, sql, [A1])).rows[0]).toEqual({ a: true, b: true, c: false });
      expect((await como("authenticated", C2, sql, [A1])).rows[0]).toEqual({ a: false, b: false, c: false });
      expect((await como("authenticated", ADMIN, `SELECT public.es_admin() AS c`)).rows[0]).toEqual({ c: true });
    });

    it("las políticas RLS apuntan a los helpers de private y siguen filtrando por rol", async () => {
      const r = await db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM pg_policies WHERE schemaname = 'public'
           AND (qual ~ 'private\\.es_' OR with_check ~ 'private\\.es_')`,
      );
      expect(r.rows[0]!.n).toBeGreaterThan(0);
      const sesiones = `SELECT count(*)::int AS n FROM public.registro_sesiones WHERE alumno_id = $1`;
      expect((await como<{ n: number }>("authenticated", C1, sesiones, [A1])).rows[0]!.n).toBe(1);
      expect((await como<{ n: number }>("authenticated", ADMIN, sesiones, [A1])).rows[0]!.n).toBe(1);
      expect((await como<{ n: number }>("authenticated", C2, sesiones, [A1])).rows[0]!.n).toBe(0);
      expect((await como<{ n: number }>("authenticated", A2, sesiones, [A1])).rows[0]!.n).toBe(0);
    });
  });

  describe("Cobros, contrataciones y transferencias: alumno → error, coach (aun con permiso) → error, head coach → OK", () => {
    it("ESCENARIO TRAMPA: alumno A llama a registrar_pago sobre el cobro del alumno B → 42501 y el cobro sigue pendiente", async () => {
      const sql = `SELECT public.registrar_pago($1, 25000, 'EFECTIVO', 'trampa')`;
      expect(await codigo(como("authenticated", A1, sql, [cobroA2.cobro_id]))).toBe("42501");
      expect(await codigo(como("authenticated", A1, sql, [cobroA1.cobro_id]))).toBe("42501");
      expect(await codigo(como("authenticated", C1, sql, [cobroA2.cobro_id]))).toBe("42501");
      const estado = await db.query<{ estado: string; pagos: number }>(
        `SELECT c.estado::text, (SELECT count(*)::int FROM public.pagos p WHERE p.cobro_id = c.id) AS pagos
         FROM public.cobros c WHERE c.id = $1`,
        [cobroA2.cobro_id],
      );
      expect(await codigo(como("authenticated", C2, sql, [cobroA2.cobro_id]))).toBe("42501");
      expect(estado.rows[0]).toEqual({ estado: "PENDIENTE", pagos: 0 });
      expect(await codigo(como("authenticated", ADMIN, sql, [cobroA2.cobro_id]))).toBe("OK");
    });

    it("asignar_suscripcion_y_cobro", async () => {
      const sql = `SELECT * FROM public.asignar_suscripcion_y_cobro(p_alumno_id => $1::uuid, p_plan_id => $2::uuid,
        p_actividad => 'FUNCIONAL', p_monto => 1000, p_pagado => false, p_es_adicional => true)`;
      expect(await codigo(como("authenticated", A1, sql, [A1, PLAN]))).toBe("42501");
      expect(await codigo(como("authenticated", A1, sql, [A2, PLAN]))).toBe("42501");
      expect(await codigo(como("authenticated", C1, sql, [A1, PLAN]))).toBe("42501");
      expect(await codigo(como("authenticated", ADMIN, sql, [A1, PLAN]))).toBe("OK");
    });

    it("renovar_contratacion", async () => {
      const sql = `SELECT * FROM public.renovar_contratacion($1, 25000, 'EFECTIVO', $2)`;
      expect(await codigo(como("authenticated", A1, sql, [cobroA1.contratacion_id, "k-1369-a1"]))).toBe("42501");
      expect(await codigo(como("authenticated", A2, sql, [cobroA1.contratacion_id, "k-1369-a2"]))).toBe("42501");
      expect(await codigo(como("authenticated", C1, sql, [cobroA1.contratacion_id, "k-1369-c1"]))).toBe("42501");
      expect(await codigo(como("authenticated", ADMIN, sql, [cobroA1.contratacion_id, "k-1369-hc"]))).toBe("OK");
    });

    it("registrar_y_confirmar_renovacion", async () => {
      const sql = `SELECT * FROM public.registrar_y_confirmar_renovacion($1, 25000, 'EFECTIVO', $2)`;
      expect(await codigo(como("authenticated", A2, sql, [cobroA2.contratacion_id, "k-1369-rc-a2"]))).toBe("42501");
      expect(await codigo(como("authenticated", A1, sql, [cobroA2.contratacion_id, "k-1369-rc-a1"]))).toBe("42501");
      expect(await codigo(como("authenticated", C2, sql, [cobroA2.contratacion_id, "k-1369-rc-c2"]))).toBe("42501");
      expect(await codigo(como("authenticated", ADMIN, sql, [cobroA2.contratacion_id, "k-1369-rc-hc"]))).toBe("OK");
    });

    it("extender_contratacion_excepcional", async () => {
      const sql = `SELECT * FROM public.extender_contratacion_excepcional($1, CURRENT_DATE + 400, 'lesión')`;
      expect(await codigo(como("authenticated", A1, sql, [cobroA1.contratacion_id]))).toBe("42501");
      expect(await codigo(como("authenticated", A2, sql, [cobroA1.contratacion_id]))).toBe("42501");
      expect(await codigo(como("authenticated", C1, sql, [cobroA1.contratacion_id]))).toBe("42501");
      expect(await codigo(como("authenticated", ADMIN, sql, [cobroA1.contratacion_id]))).toBe("OK");
    });

    it("transferir_conversacion_gozs", async () => {
      const conv = await como<{ r: string }>("authenticated", A1, `SELECT public.obtener_o_crear_conversacion($1) AS r`, [A1]);
      const id = conv.rows[0]!.r;
      const sql = `SELECT public.transferir_conversacion_gozs($1, $2, 'cobertura')`;
      expect(await codigo(como("authenticated", A1, sql, [id, C2]))).toBe("42501");
      expect(await codigo(como("authenticated", A2, sql, [id, C2]))).toBe("42501");
      expect(await codigo(como("authenticated", C2, sql, [id, C2]))).toBe("42501");
      expect(await codigo(como("authenticated", C1, sql, [id, ADMIN]))).toBe("OK");
    });
  });

  describe("push_cola y políticas (lint 0008 / 0006)", () => {
    it("push_cola: sin políticas y sin privilegios para anon/authenticated; documentada", async () => {
      const r = await db.query<{ politicas: number; anon: boolean; auth: boolean; comentario: string | null }>(
        // GOZS-1765: la única política es la de org_definer (dueño de las RPC); ninguna para roles de la API.
        `SELECT (SELECT count(*)::int FROM pg_policies WHERE schemaname = 'public' AND tablename = 'push_cola'
                   AND roles <> '{org_definer}') AS politicas,
                has_table_privilege('anon', 'public.push_cola', 'SELECT,INSERT,UPDATE,DELETE') AS anon,
                has_table_privilege('authenticated', 'public.push_cola', 'SELECT,INSERT,UPDATE,DELETE') AS auth,
                obj_description('public.push_cola'::regclass) AS comentario`,
      );
      expect(r.rows[0]).toMatchObject({ politicas: 0, anon: false, auth: false });
      const def = await db.query<{ policyname: string; roles: string[] }>(
        `SELECT policyname, roles FROM pg_policies WHERE schemaname = 'public' AND tablename = 'push_cola'`,
      );
      expect(def.rows).toEqual([{ policyname: "push_cola_org_definer", roles: ["org_definer"] }]);
      expect(r.rows[0]!.comentario).toMatch(/service_role/);
    });

    it("ninguna tabla de public tiene más de una política permisiva por rol y acción para SELECT de authenticated", async () => {
      const r = await db.query<{ tabla: string }>(
        `SELECT tablename AS tabla FROM pg_policies
         WHERE schemaname = 'public' AND permissive = 'PERMISSIVE' AND 'authenticated' = ANY (roles)
           AND cmd IN ('SELECT', 'ALL') AND tablename IN ('clases', 'clases_horario', 'clases_profesores', 'feriados', 'planes_membresia')
         GROUP BY tablename HAVING count(*) > 1`,
      );
      expect(r.rows).toEqual([]);
    });

    it("las escrituras divididas mantienen el permiso: coach escribe feriados, alumno no; todos leen", async () => {
      const ins = `INSERT INTO public.feriados (fecha, nombre, tipo) VALUES ($1, 'Feriado 1369', 'INAMOVIBLE')`;
      expect(await codigo(como("authenticated", C1, ins, ["2031-03-24"]))).toBe("OK");
      expect(await codigo(como("authenticated", A1, ins, ["2031-03-25"]))).toBe("42501");
      const leer = `SELECT count(*)::int AS n FROM public.feriados WHERE nombre = 'Feriado 1369'`;
      expect((await como<{ n: number }>("authenticated", A1, leer)).rows[0]!.n).toBe(1);
      const upd = `UPDATE public.feriados SET nombre = 'Hackeado' WHERE nombre = 'Feriado 1369'`;
      expect((await como("authenticated", A1, upd)).affectedRows).toBe(0);
      expect((await como("authenticated", C1, upd)).affectedRows).toBe(1);
      const del = `DELETE FROM public.feriados WHERE nombre = 'Hackeado'`;
      expect((await como("authenticated", A1, del)).affectedRows).toBe(0);
      expect((await como("authenticated", C1, del)).affectedRows).toBe(1);
    });
  });
});
