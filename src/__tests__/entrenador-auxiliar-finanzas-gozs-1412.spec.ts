import { beforeAll, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// GOZS-1412: permiso financiero por perfil del entrenador auxiliar. Sin permiso, ningún monto
// sale de la base (escenario trampa): ni tablas, ni v_estado_alumno, ni las RPC de Studio.

const MIGRACION = "20261213120000_entrenador_auxiliar_acceso_financiero.sql";
const MIGRACION_RONDA1 = "20261213130000_auxiliar_finanzas_alumnos_del_admin.sql";
// GOZS-1768 (ADR-008 §2.7): el auxiliar (COACH) con permiso ve solo a sus asignados y en solo lectura.
const MIGRACION_1768 = "20261231252000_multi_org_finanzas_rol_catalogo.sql";

const ADMIN = "00000000-0000-0000-0000-0000001412ad";
const AUX = "00000000-0000-0000-0000-0000001412e1";
const ALUMNO = "00000000-0000-0000-0000-0000001412a1";
const OTRO_ALUMNO = "00000000-0000-0000-0000-0000001412a2";
// Otro negocio: ADMIN B con su alumno. El auxiliar del ADMIN (A) nunca ve sus filas.
const ADMIN_B = "00000000-0000-0000-0000-0000001412bd";
const ALUMNO_B = "00000000-0000-0000-0000-0000001412b1";

const MEMBRESIA_ID = "14120000-0000-4000-8000-000000000001";
const CONTR_ID = "14120000-0000-4000-8000-000000000011";
const CONTR_OTRO_ID = "14120000-0000-4000-8000-000000000012";
const COBRO_ID = "14120000-0000-4000-8000-000000000021";
const CONTR_B_ID = "14120000-0000-4000-8000-000000000013";
const COBRO_OTRO_ID = "14120000-0000-4000-8000-000000000022";
const COBRO_B_ID = "14120000-0000-4000-8000-000000000023";

// Montos únicos: si aparecen en una respuesta, se filtró dinero.
const PRECIO_PLAN = 41273;
const PRECIO_PACTADO = 38917;
const MONTO_COBRO = 36451;
const MONTO_PAGO = 29383;
const MONTOS = [PRECIO_PLAN, PRECIO_PACTADO, MONTO_COBRO, MONTO_PAGO].map(String);

// El calendario del estudio (Buenos Aires), igual que obtener_kpis_negocio: con la sesión en UTC, de 21 a 24 h ART
// del último día del mes CURRENT_DATE ya es el mes siguiente y los KPIs del mes dan 0 (GOZS-1873).
const HOY_AR = `(now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date`;

const SEED = `
  INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES
    ('${ADMIN}', 'admin@t1412', '{"rol":"ADMIN"}'),
    ('${AUX}', 'aux@t1412', '{"rol":"ENTRENADOR"}'),
    ('${ALUMNO}', 'alumno@t1412', '{"rol":"ALUMNO"}'),
    ('${OTRO_ALUMNO}', 'otro@t1412', '{"rol":"ALUMNO"}'),
    ('${ADMIN_B}', 'admin-b@t1412', '{"rol":"ADMIN"}'),
    ('${ALUMNO_B}', 'alumno-b@t1412', '{"rol":"ALUMNO"}');

  INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia, profesor_asignado_id) VALUES
    ('${ADMIN}', 'admin@t1412', 'Admin', 'ADMIN', 'ACTIVA', NULL),
    ('${AUX}', 'aux@t1412', 'Auxiliar', 'ENTRENADOR', 'ACTIVA', '${ADMIN}'),
    ('${ALUMNO}', 'alumno@t1412', 'Alumno', 'ALUMNO', 'ACTIVA', '${AUX}'),
    ('${OTRO_ALUMNO}', 'otro@t1412', 'Otro', 'ALUMNO', 'ACTIVA', '${ADMIN}'),
    ('${ADMIN_B}', 'admin-b@t1412', 'Admin B', 'ADMIN', 'ACTIVA', NULL),
    ('${ALUMNO_B}', 'alumno-b@t1412', 'Alumno B', 'ALUMNO', 'ACTIVA', '${ADMIN_B}')
  ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id;

  INSERT INTO public.planes_membresia (id, nombre, limite_semanal, cantidad_actividades, duracion_meses, precio) VALUES
    ('${MEMBRESIA_ID}', 'Plan 1412', NULL, 2, 1, ${PRECIO_PLAN});

  INSERT INTO public.contrataciones
    (id, alumno_id, tipo_servicio, dia_vencimiento, fecha_inicio, fecha_fin, estado, plan_membresia_id, precio_pactado)
  VALUES
    ('${CONTR_ID}', '${ALUMNO}', 'PRESENCIAL', 5, ${HOY_AR} - 10, ${HOY_AR} + 20, 'VIGENTE', '${MEMBRESIA_ID}', ${PRECIO_PACTADO}),
    ('${CONTR_OTRO_ID}', '${OTRO_ALUMNO}', 'PRESENCIAL', 5, ${HOY_AR} - 10, ${HOY_AR} + 20, 'VIGENTE', '${MEMBRESIA_ID}', ${PRECIO_PACTADO}),
    ('${CONTR_B_ID}', '${ALUMNO_B}', 'PRESENCIAL', 5, ${HOY_AR} - 10, ${HOY_AR} + 20, 'VIGENTE', '${MEMBRESIA_ID}', ${PRECIO_PACTADO});

  INSERT INTO public.cobros (id, contratacion_id, alumno_id, periodo, monto, fecha_vencimiento) VALUES
    ('${COBRO_ID}', '${CONTR_ID}', '${ALUMNO}', date_trunc('month', ${HOY_AR})::date, ${MONTO_COBRO}, ${HOY_AR} + 5),
    ('${COBRO_OTRO_ID}', '${CONTR_OTRO_ID}', '${OTRO_ALUMNO}', date_trunc('month', ${HOY_AR})::date, ${MONTO_COBRO}, ${HOY_AR} + 5),
    ('${COBRO_B_ID}', '${CONTR_B_ID}', '${ALUMNO_B}', date_trunc('month', ${HOY_AR})::date, ${MONTO_COBRO}, ${HOY_AR} + 5);

  INSERT INTO public.pagos (contratacion_id, alumno_id, cobro_id, monto, medio_pago, estado, idempotency_key, confirmado_at) VALUES
    ('${CONTR_ID}', '${ALUMNO}', NULL, ${MONTO_PAGO}, 'TRANSFERENCIA', 'CONFIRMADO', 'idem-1412', now()),
    ('${CONTR_OTRO_ID}', '${OTRO_ALUMNO}', NULL, ${MONTO_PAGO}, 'TRANSFERENCIA', 'CONFIRMADO', 'idem-1412-otro', now()),
    ('${CONTR_B_ID}', '${ALUMNO_B}', NULL, ${MONTO_PAGO}, 'TRANSFERENCIA', 'CONFIRMADO', 'idem-1412-b', now());
`;

let db: PGlite;

function como<T>(sub: string, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub, role: "authenticated" }),
    ]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql, params);
  });
}

async function contar(sub: string, tabla: string, where = "true"): Promise<number> {
  const r = await como<{ n: number }>(sub, `SELECT count(*)::int AS n FROM public.${tabla} WHERE ${where}`);
  return r.rows[0]!.n;
}

type Kpis = Record<string, unknown>;
async function kpis(sub: string): Promise<Kpis> {
  const r = await como<Kpis>(
    sub,
    `SELECT * FROM public.obtener_kpis_negocio(date_trunc('month', ${HOY_AR})::date, (date_trunc('month', ${HOY_AR}) + interval '1 month - 1 day')::date)`,
  );
  return r.rows[0]!;
}

async function dataset(sub: string): Promise<Record<string, unknown>> {
  const r = await como<{ d: Record<string, unknown> }>(sub, `SELECT public.obtener_dataset_studio() AS d`);
  return r.rows[0]!.d;
}

const CAMPOS_MONETARIOS = [
  "ingresos",
  "ingresos_6m",
  "ingresos_periodo_anterior",
  "ingresos_presencial",
  "ingresos_online",
  "cobranza_pendiente_monto",
  "cobranza_esperada",
  "cobranza_vencida_monto",
  "cobranza_por_vencer_monto",
];

async function setPermiso(valor: boolean) {
  await como(ADMIN, `UPDATE public.perfiles SET acceso_financiero = $2 WHERE id = $1`, [AUX, valor]);
}

describe("GOZS-1412: permiso financiero del entrenador auxiliar", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(SEED);
  }, 60_000);

  it("la migración es idempotente y el permiso arranca apagado", async () => {
    await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRACION), "utf-8"));
    await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRACION_RONDA1), "utf-8"));
    // Reaplicada otra vez: la reescritura del trigger se salta si ya está hecha.
    await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRACION_RONDA1), "utf-8"));
    // Las de arriba son anteriores a multi-org y pisan los helpers de finanzas: se vuelve a la regla vigente.
    await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRACION_1768), "utf-8"));
    const col = await db.query<{ is_nullable: string; column_default: string | null }>(
      `SELECT is_nullable, column_default FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'perfiles' AND column_name = 'acceso_financiero'`,
    );
    expect(col.rows).toEqual([{ is_nullable: "NO", column_default: "false" }]);
    const r = await db.query<{ acceso_financiero: boolean }>(
      `SELECT acceso_financiero FROM public.perfiles WHERE id = $1`,
      [AUX],
    );
    expect(r.rows[0]!.acceso_financiero).toBe(false);
  });

  describe("auxiliar sin permiso (default)", () => {
    it("no ve filas de contrataciones, cobros, pagos ni v_estado_alumno", async () => {
      expect(await contar(AUX, "contrataciones")).toBe(0);
      expect(await contar(AUX, "cobros")).toBe(0);
      expect(await contar(AUX, "pagos")).toBe(0);
      expect(await contar(AUX, "v_estado_alumno")).toBe(0);
    });

    it("obtener_kpis_negocio devuelve NULL en cada campo monetario", async () => {
      const k = await kpis(AUX);
      for (const campo of CAMPOS_MONETARIOS) expect(k[campo], campo).toBeNull();
    });

    it("obtener_dataset_studio no trae montos y declara el permiso apagado", async () => {
      const d = await dataset(AUX);
      expect(d.acceso_financiero).toBe(false);
      expect(d.contrataciones).toEqual([]);
      expect(d.cobros).toEqual([]);
      expect(d.estados_alumno).toEqual([]);
      const planes = d.planes_membresia as Array<Record<string, unknown>>;
      expect(planes.length).toBeGreaterThan(0);
      for (const p of planes) {
        expect(p.precio).toBeNull();
        expect(p).not.toHaveProperty("orden");
      }
      // Sigue operativo: ve a su alumno.
      expect((d.alumnos as Array<{ id: string }>).map((a) => a.id)).toContain(ALUMNO);
    });

    it("trampa: ningún monto real aparece en las respuestas", async () => {
      const respuestas = JSON.stringify([
        await dataset(AUX),
        await kpis(AUX),
        (await como(AUX, `SELECT * FROM public.cobros`)).rows,
        (await como(AUX, `SELECT * FROM public.pagos`)).rows,
        (await como(AUX, `SELECT * FROM public.contrataciones`)).rows,
        (await como(AUX, `SELECT * FROM public.v_estado_alumno`)).rows,
      ]);
      for (const monto of MONTOS) expect(respuestas).not.toContain(monto);
    });

    it("GOZS-1766: el auxiliar (COACH) NO opera a su alumno: baja, membresía, cuenta ni vencimiento de cuota", async () => {
      const antes = await db.query(
        `SELECT estado_membresia::text, estado_cuenta, fecha_baja, fecha_vencimiento_cuota FROM public.perfiles WHERE id = $1`,
        [ALUMNO],
      );
      await expect(
        como(
          AUX,
          `UPDATE public.perfiles
             SET estado_membresia = 'INACTIVA', estado_cuenta = 'BAJA_ADMINISTRATIVA', fecha_baja = now(),
                 fecha_vencimiento_cuota = CURRENT_DATE + 30
           WHERE id = $1`,
          [ALUMNO],
        ),
      ).rejects.toMatchObject({ code: "42501" });
      const despues = await db.query(
        `SELECT estado_membresia::text, estado_cuenta, fecha_baja, fecha_vencimiento_cuota FROM public.perfiles WHERE id = $1`,
        [ALUMNO],
      );
      expect(despues.rows).toEqual(antes.rows);
    });

    it("el head coach opera al alumno del auxiliar: baja, membresía, cuenta y vencimiento de cuota", async () => {
      await como(
        ADMIN,
        `UPDATE public.perfiles
           SET estado_membresia = 'INACTIVA', estado_cuenta = 'BAJA_ADMINISTRATIVA', fecha_baja = now(),
               fecha_vencimiento_cuota = CURRENT_DATE + 30
         WHERE id = $1`,
        [ALUMNO],
      );
      const r = await db.query<Record<string, unknown>>(
        `SELECT estado_membresia::text, estado_cuenta, fecha_baja IS NOT NULL AS baja,
                fecha_vencimiento_cuota = CURRENT_DATE + 30 AS venc
         FROM public.perfiles WHERE id = $1`,
        [ALUMNO],
      );
      expect(r.rows[0]).toEqual({ estado_membresia: "INACTIVA", estado_cuenta: "BAJA_ADMINISTRATIVA", baja: true, venc: true });
      // Reactivación (renovación de la membresía) también.
      await como(ADMIN, `UPDATE public.perfiles SET estado_membresia = 'ACTIVA', estado_cuenta = 'ACTIVO', fecha_baja = NULL WHERE id = $1`, [ALUMNO]);
      // Pero no opera alumnos ajenos (0 filas por RLS).
      const ajeno = await como(AUX, `UPDATE public.perfiles SET estado_membresia = 'INACTIVA' WHERE id = $1`, [ALUMNO_B]);
      expect(ajeno.affectedRows).toBe(0);
      // Y sigue sin ver montos.
      expect(await contar(AUX, "cobros")).toBe(0);
    });

    it("el propio alumno sigue viendo su estado de cuota", async () => {
      expect(await contar(ALUMNO, "v_estado_alumno", `alumno_id = '${ALUMNO}'`)).toBe(1);
    });
  });

  describe("solo el ADMIN otorga el permiso", () => {
    it("el auxiliar no puede habilitárselo con un update directo (42501)", async () => {
      await expect(
        como(AUX, `UPDATE public.perfiles SET acceso_financiero = true WHERE id = $1`, [AUX]),
      ).rejects.toMatchObject({ code: "42501" });
    });

    it("un alumno tampoco puede tocarlo", async () => {
      await expect(
        como(ALUMNO, `UPDATE public.perfiles SET acceso_financiero = true WHERE id = $1`, [ALUMNO]),
      ).rejects.toMatchObject({ code: "42501" });
    });

    it("el permiso solo queda en un ENTRENADOR y el permiso por alumno queda retirado", async () => {
      await como(ADMIN, `UPDATE public.perfiles SET acceso_financiero = true WHERE id = $1`, [ALUMNO]);
      await como(ADMIN, `UPDATE public.perfiles SET apoyo_acceso_financiero = true, profesor_apoyo_id = $2 WHERE id = $1`, [
        OTRO_ALUMNO,
        AUX,
      ]);
      const r = await db.query<{ id: string; acceso_financiero: boolean; apoyo_acceso_financiero: boolean }>(
        `SELECT id, acceso_financiero, apoyo_acceso_financiero FROM public.perfiles WHERE id IN ($1, $2) ORDER BY id`,
        [ALUMNO, OTRO_ALUMNO],
      );
      expect(r.rows).toEqual([
        { id: ALUMNO, acceso_financiero: false, apoyo_acceso_financiero: false },
        { id: OTRO_ALUMNO, acceso_financiero: false, apoyo_acceso_financiero: false },
      ]);
      // El permiso por alumno ya no abre dinero.
      expect(await contar(AUX, "cobros")).toBe(0);
      await como(ADMIN, `UPDATE public.perfiles SET profesor_apoyo_id = NULL WHERE id = $1`, [OTRO_ALUMNO]);
    });
  });

  describe("auxiliar con permiso ve solo sus alumnos asignados, en solo lectura (GOZS-1768)", () => {
    beforeAll(async () => {
      await setPermiso(true);
    });

    it("los KPIs monetarios se recalculan sobre sus asignados (el ADMIN ve los de toda la org)", async () => {
      const [aux, admin] = [await kpis(AUX), await kpis(ADMIN)];
      // Un pago por alumno: el auxiliar solo suma el de su alumno; el head coach, los tres de la org.
      expect(Number(aux.ingresos)).toBe(MONTO_PAGO);
      expect(Number(admin.ingresos)).toBe(3 * MONTO_PAGO);
      for (const campo of CAMPOS_MONETARIOS) expect(aux[campo], campo).not.toBeNull();
    });

    it("ve cobros, pagos, contrataciones y estado de su alumno asignado, y nada de los alumnos del ADMIN que lo creó", async () => {
      for (const [alumno, n] of [[ALUMNO, 1], [OTRO_ALUMNO, 0]] as const) {
        expect(await contar(AUX, "cobros", `alumno_id = '${alumno}'`), `cobros ${alumno}`).toBe(n);
        expect(await contar(AUX, "pagos", `alumno_id = '${alumno}'`), `pagos ${alumno}`).toBe(n);
        expect(await contar(AUX, "contrataciones", `alumno_id = '${alumno}'`), `contrataciones ${alumno}`).toBe(n);
      }
      // v_estado_alumno: este spec reaplica MIGRACION_RONDA1, que reescribe la vista con el helper viejo por fila.
      // Lo que ve el coach por la vista vigente lo cubre rls-conjuntos-estado-cuota.spec.ts; acá, que no se abre
      // el alumno del ADMIN.
      expect(await contar(AUX, "v_estado_alumno", `alumno_id = '${OTRO_ALUMNO}'`)).toBe(0);
      // Sin abrir perfiles (ni datos de salud) del alumno del ADMIN.
      expect(await contar(AUX, "perfiles", `id = '${OTRO_ALUMNO}'`)).toBe(0);
    });

    it("trampa: el auxiliar del ADMIN A no ve filas de los alumnos del ADMIN B", async () => {
      for (const tabla of ["cobros", "pagos", "contrataciones", "v_estado_alumno"]) {
        expect(await contar(AUX, tabla, `alumno_id = '${ALUMNO_B}'`), tabla).toBe(0);
      }
      expect(await contar(AUX, "perfiles", `id = '${ALUMNO_B}'`)).toBe(0);
      await expect(
        como(AUX, `SELECT public.registrar_pago($1, ${MONTO_COBRO}, 'EFECTIVO', 'k-1412-b')`, [COBRO_B_ID]),
      ).rejects.toMatchObject({ code: "42501" });
      // El ADMIN B sí los ve (control positivo).
      expect(await contar(ADMIN_B, "cobros", `alumno_id = '${ALUMNO_B}'`)).toBe(1);
    });

    it("no opera cobros de su alumno (registrar_pago es del head coach)", async () => {
      await expect(
        como(AUX, `SELECT public.registrar_pago($1, ${MONTO_COBRO}, 'EFECTIVO', 'k-1412-pago')`, [COBRO_ID]),
      ).rejects.toMatchObject({ code: "42501" });
      const antes = await db.query<{ estado: string }>(`SELECT estado::text FROM public.cobros WHERE id = $1`, [COBRO_ID]);
      expect(antes.rows[0]!.estado).toBe("PENDIENTE");
      await como(ADMIN, `SELECT public.registrar_pago($1, ${MONTO_COBRO}, 'EFECTIVO', 'k-1412-pago')`, [COBRO_ID]);
      const r = await db.query<{ estado: string }>(`SELECT estado::text FROM public.cobros WHERE id = $1`, [COBRO_ID]);
      expect(r.rows[0]!.estado).toBe("PAGADO");
    });

    it("el dataset trae los montos y el precio del catálogo", async () => {
      const d = await dataset(AUX);
      expect(d.acceso_financiero).toBe(true);
      expect(JSON.stringify(d.cobros)).toContain(String(MONTO_COBRO));
      expect((d.planes_membresia as Array<{ precio: number | null }>)[0]!.precio).toBe(PRECIO_PLAN);
    });

    it("al revocarlo vuelve a quedar sin montos", async () => {
      await setPermiso(false);
      expect(await contar(AUX, "cobros")).toBe(0);
      expect((await kpis(AUX)).ingresos).toBeNull();
    });
  });

  // GOZS-1451 (T-30b): el acceso financiero se calcula como conjunto (`private.mis_alumnos_finanzas()`),
  // una vez por consulta, sin cambiar a quién alcanza.
  describe("T-30b: acceso financiero por conjunto", () => {
    async function conjunto(sub: string): Promise<string[]> {
      const r = await como<{ id: string }>(sub, `SELECT private.mis_alumnos_finanzas() AS id ORDER BY 1`);
      return r.rows.map((x) => x.id);
    }

    it("las policies de cobros, pagos y contrataciones usan el conjunto y no el helper por fila", async () => {
      const r = await db.query<{ tabla: string; texto: string }>(
        `SELECT tablename AS tabla, coalesce(qual, '') || ' ' || coalesce(with_check, '') AS texto
         FROM pg_policies WHERE schemaname = 'public' AND tablename IN ('cobros', 'pagos', 'contrataciones', 'auditoria_cambios')`,
      );
      expect(r.rows.length).toBeGreaterThan(0);
      for (const p of r.rows) expect(p.texto, p.tabla).not.toMatch(/es_entrenador_financiero_de\(/);
      expect(r.rows.filter((p) => p.texto.includes("mis_alumnos_finanzas()")).map((p) => p.tabla).sort()).toEqual(
        // GOZS-1768: las escrituras (INSERT de cobros, INSERT/UPDATE de contrataciones) pasan a es_admin().
        ["cobros", "contrataciones", "pagos"],
      );
      // GOZS-1673: la auditoría llega al mismo conjunto a través de `private.mis_contrataciones()`.
      expect(r.rows.filter((p) => p.texto.includes("mis_contrataciones()")).map((p) => p.tabla)).toEqual(["auditoria_cambios"]);
      const helper = await db.query<{ prosrc: string }>(
        `SELECT prosrc FROM pg_proc WHERE oid = 'private.mis_contrataciones()'::regprocedure`,
      );
      expect(helper.rows[0]!.prosrc).toMatch(/alumno_id IN \(SELECT private\.mis_alumnos_finanzas\(\)\)/);
    });

    it("trampa: sin acceso_financiero el auxiliar no ve ningún cobro; con el permiso, solo los de sus alumnos asignados", async () => {
      await setPermiso(false);
      expect(await conjunto(AUX)).toEqual([]);
      expect(await contar(AUX, "cobros")).toBe(0);
      expect(await contar(AUX, "pagos")).toBe(0);

      await setPermiso(true);
      try {
        // GOZS-1768: solo sus asignados (ya no los del ADMIN que lo creó).
        expect(await conjunto(AUX)).toEqual([ALUMNO]);
        const alumnos = await como<{ alumno_id: string }>(AUX, `SELECT DISTINCT alumno_id::text FROM public.cobros ORDER BY 1`);
        expect(alumnos.rows.map((x) => x.alumno_id)).toEqual([ALUMNO]);
        expect(await contar(AUX, "cobros", `alumno_id = '${ALUMNO_B}'`)).toBe(0);
        // El ADMIN B no ve por el conjunto del auxiliar: su conjunto no incluye alumnos del ADMIN A.
        expect(await conjunto(ADMIN_B)).not.toContain(ALUMNO);
      } finally {
        await setPermiso(false);
      }
    });
  });
});
