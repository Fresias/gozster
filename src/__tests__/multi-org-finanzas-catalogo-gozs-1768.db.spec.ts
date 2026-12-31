import { beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// GOZS-1768 · Multi-org 7/9: finanzas por rol y catálogo de ejercicios por org (ADR-008 §2.5, §2.7, §2.8).
// Dos orgs: GOZS (head coach, coach A con su alumno, coach B con su alumno) y PIRULO (head coach, coach y alumno).
// Cada función nueva se prueba además contra la otra org.

const uid = (n: number) => `17680000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const SUPER = uid(1);
const HC_G = uid(2);
const CO_A = uid(3);
const CO_B = uid(4);
const AL_A = uid(5); // alumno de GOZS, titular CO_A
const AL_B = uid(6); // alumno de GOZS, titular CO_B
const HC_P = uid(7);
const CO_P = uid(8);
const AL_P = uid(9); // alumno de PIRULO, titular CO_P

const MEM_G = uid(0x100);
const MEM_P = uid(0x101);
const CONTR_A = uid(0x110);
const CONTR_B = uid(0x111);
const CONTR_P = uid(0x112);
const COBRO_A = uid(0x120);
const COBRO_B = uid(0x121);
const COBRO_P = uid(0x122);
const EJ_USADO = uid(0x130); // catálogo de plataforma, usado en la rutina de AL_P
const EJ_LIBRE = uid(0x131); // catálogo de plataforma, sin uso
const EJ_PROPIO_P = uid(0x132);
const PLAN_P = uid(0x140);
const DIA_P = uid(0x141);

// GOZS-1812: obtener_kpis_negocio() usa la fecha de Buenos Aires; CURRENT_DATE (UTC en CI) no coincide entre 00 y 03 UTC.
const HOY = `(now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date`;

let db: PGlite;
let ORG_GOZS: string;
let ORG_PIRULO: string;

function como<T>(sub: string, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub, role: "authenticated" })]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql, params);
  });
}

/** Código SQLSTATE del error, o "ok". */
async function codigo(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "ok";
  } catch (e) {
    return (e as { code?: string }).code ?? String(e);
  }
}

const ids = async (sub: string, sql: string, params: unknown[] = []) =>
  (await como<{ id: string }>(sub, sql, params)).rows.map((r) => r.id).sort();

type Kpis = { ingresos: string | null; cobranza_pendiente_monto: string | null; activos_fin: string | number };
const kpis = async (sub: string) =>
  (await como<Kpis>(sub, `SELECT * FROM public.obtener_kpis_negocio(${HOY} - 30, ${HOY})`)).rows[0]!;

const fijarFinanzas = (sub: string, coach: string, habilitado: boolean) =>
  como(sub, `SELECT public.fijar_ve_finanzas_coach($1, $2)`, [coach, habilitado]);

async function veFinanzas(perfil: string) {
  const r = await db.query<{ ve: boolean; espejo: boolean }>(
    `SELECT m.ve_finanzas AS ve, p.acceso_financiero AS espejo
     FROM public.organizacion_miembros m JOIN public.perfiles p ON p.id = m.perfil_id WHERE m.perfil_id = $1`,
    [perfil],
  );
  return r.rows[0];
}

async function altaUsuario(id: string, rol: string, profesor: string | null, org: string | null) {
  const email = `${id.slice(-4)}@t1768`;
  const meta = org ? { rol, organizacion_id: org } : { rol };
  await db.query(`INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1, $2, $3)`, [id, email, JSON.stringify(meta)]);
  await db.query(
    `INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia)
     VALUES ($1, $2, $3, $4::public.rol_usuario, $5, 'ACTIVA')
     ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id`,
    [id, email, `Persona ${id.slice(-2)}`, rol, profesor],
  );
}

beforeAll(async () => {
  db = await crearDbMigrada();
  ORG_GOZS = (await db.query<{ id: string }>(`SELECT id FROM public.organizaciones WHERE slug = 'gozs'`)).rows[0]!.id;
  await db.query(`INSERT INTO auth.users (id, email) VALUES ($1, 'super@t1768')`, [SUPER]);
  await db.query(`INSERT INTO public.platform_admins (user_id) VALUES ($1)`, [SUPER]);
  await db.exec(`UPDATE private.plataforma_config SET valor = true WHERE clave = 'permitir_varias_organizaciones'`);
  ORG_PIRULO = (await como<{ v: string }>(SUPER, `SELECT public.crear_organizacion('PIRULO', 'pirulo-1768') AS v`)).rows[0]!.v;

  await altaUsuario(HC_G, "ADMIN", null, ORG_GOZS);
  await altaUsuario(CO_A, "ENTRENADOR", null, ORG_GOZS);
  await altaUsuario(CO_B, "ENTRENADOR", null, ORG_GOZS);
  await altaUsuario(AL_A, "ALUMNO", CO_A, ORG_GOZS);
  await altaUsuario(AL_B, "ALUMNO", CO_B, ORG_GOZS);
  await altaUsuario(HC_P, "ADMIN", null, ORG_PIRULO);
  await altaUsuario(CO_P, "ENTRENADOR", null, ORG_PIRULO);
  await altaUsuario(AL_P, "ALUMNO", CO_P, ORG_PIRULO);

  await db.exec(`
    INSERT INTO public.planes_membresia (id, nombre, limite_semanal, cantidad_actividades, duracion_meses, precio, organizacion_id) VALUES
      ('${MEM_G}', 'Pase GOZS 1768', NULL, 2, 1, 35000, '${ORG_GOZS}'),
      ('${MEM_P}', 'Pase PIRULO 1768', NULL, 2, 1, 50000, '${ORG_PIRULO}');
    INSERT INTO public.contrataciones
      (id, alumno_id, tipo_servicio, dia_vencimiento, fecha_inicio, fecha_fin, estado, plan_membresia_id, precio_pactado)
    VALUES
      ('${CONTR_A}', '${AL_A}', 'PRESENCIAL', 5, ${HOY} - 10, ${HOY} + 20, 'VIGENTE', '${MEM_G}', 35000),
      ('${CONTR_B}', '${AL_B}', 'PRESENCIAL', 5, ${HOY} - 10, ${HOY} + 20, 'VIGENTE', '${MEM_G}', 20000),
      ('${CONTR_P}', '${AL_P}', 'PRESENCIAL', 5, ${HOY} - 10, ${HOY} + 20, 'VIGENTE', '${MEM_P}', 50000);
    INSERT INTO public.cobros (id, contratacion_id, alumno_id, periodo, monto, fecha_vencimiento) VALUES
      ('${COBRO_A}', '${CONTR_A}', '${AL_A}', date_trunc('month', ${HOY})::date, 35000, ${HOY} + 5),
      ('${COBRO_B}', '${CONTR_B}', '${AL_B}', date_trunc('month', ${HOY})::date, 20000, ${HOY} + 5),
      ('${COBRO_P}', '${CONTR_P}', '${AL_P}', date_trunc('month', ${HOY})::date, 50000, ${HOY} + 5);
    INSERT INTO public.pagos (contratacion_id, alumno_id, cobro_id, monto, medio_pago, estado, idempotency_key, confirmado_at) VALUES
      ('${CONTR_A}', '${AL_A}', '${COBRO_A}', 35000, 'TRANSFERENCIA', 'CONFIRMADO', 'idem-1768-a', now() - interval '1 day'),
      ('${CONTR_B}', '${AL_B}', '${COBRO_B}', 20000, 'TRANSFERENCIA', 'CONFIRMADO', 'idem-1768-b', now() - interval '1 day'),
      ('${CONTR_P}', '${AL_P}', '${COBRO_P}', 50000, 'TRANSFERENCIA', 'CONFIRMADO', 'idem-1768-p', now() - interval '1 day');

    INSERT INTO public.ejercicios (id, nombre) VALUES ('${EJ_USADO}', 'Global usado 1768'), ('${EJ_LIBRE}', 'Global libre 1768');
    INSERT INTO public.ejercicios (id, nombre, creado_por, organizacion_id) VALUES
      ('${EJ_PROPIO_P}', 'Propio PIRULO 1768', '${HC_P}', '${ORG_PIRULO}');
    INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre, estado, tipo) VALUES
      ('${PLAN_P}', '${CO_P}', '${AL_P}', 'Plan AP 1768', 'ACTIVO', 'DE_ALUMNO');
    INSERT INTO public.dias_rutina (id, plan_id, nombre, orden, organizacion_id) VALUES ('${DIA_P}', '${PLAN_P}', 'Día 1', 1, '${ORG_PIRULO}');
    INSERT INTO public.ejercicios_en_rutina (dia_id, ejercicio_id, orden, series, repeticiones, organizacion_id) VALUES
      ('${DIA_P}', '${EJ_USADO}', 1, 3, '10', '${ORG_PIRULO}');

    -- Estado de partida explícito: GOZS con catálogo, PIRULO sin catálogo; nadie con ve_finanzas.
    INSERT INTO public.organizacion_features (organizacion_id, feature, habilitado) VALUES
      ('${ORG_GOZS}', 'CATALOGO_EJERCICIOS', true), ('${ORG_PIRULO}', 'CATALOGO_EJERCICIOS', false)
    ON CONFLICT (organizacion_id, feature) DO UPDATE SET habilitado = EXCLUDED.habilitado;
    UPDATE public.organizacion_miembros SET ve_finanzas = false WHERE rol = 'COACH';
  `);
}, 120_000);

describe("GOZS-1768 · finanzas por rol", () => {
  it("Gherkin 1: un COACH sin finanzas habilitadas no obtiene cobros, pagos ni montos de KPIs", async () => {
    expect(await veFinanzas(CO_A)).toEqual({ ve: false, espejo: false });
    expect(await ids(CO_A, `SELECT id FROM public.cobros`)).toEqual([]);
    expect(await ids(CO_A, `SELECT id FROM public.pagos`)).toEqual([]);
    const k = await kpis(CO_A);
    expect(k.ingresos).toBeNull();
    expect(k.cobranza_pendiente_monto).toBeNull();
    // Las métricas operativas siguen, pero solo sobre su alumno asignado.
    expect(Number(k.activos_fin)).toBe(1);
  });

  it("el head coach ve las finanzas de toda su org y nada de la otra", async () => {
    expect(await ids(HC_G, `SELECT id FROM public.cobros`)).toEqual([COBRO_A, COBRO_B].sort());
    expect(Number((await kpis(HC_G)).ingresos)).toBe(55000);
    expect(await ids(HC_P, `SELECT id FROM public.cobros`)).toEqual([COBRO_P]);
    expect(Number((await kpis(HC_P)).ingresos)).toBe(50000);
  });

  describe("fijar_ve_finanzas_coach", () => {
    it("un coach no se habilita finanzas a sí mismo ni a otro (42501)", async () => {
      expect(await codigo(fijarFinanzas(CO_A, CO_A, true))).toBe("42501");
      expect(await codigo(fijarFinanzas(CO_B, CO_A, true))).toBe("42501");
      expect(await codigo(fijarFinanzas(AL_A, CO_A, true))).toBe("42501");
      expect(await veFinanzas(CO_A)).toEqual({ ve: false, espejo: false });
    });

    // QA ronda 1: con la GUC del espejo sin definir (sesión nueva), el chequeo daba NULL y el coach se
    // habilitaba solo escribiendo el espejo viejo de perfiles, que copiaba a ve_finanzas.
    it("TRAMPA: un coach no se habilita finanzas por perfiles.acceso_financiero (42501) y sigue sin ver cobros", async () => {
      expect(await codigo(como(CO_A, `UPDATE public.perfiles SET acceso_financiero = true WHERE id = $1`, [CO_A]))).toBe("42501");
      // Sobre otro coach la RLS de perfiles no le deja ver la fila: 0 filas, nada cambia.
      await como(CO_A, `UPDATE public.perfiles SET acceso_financiero = true WHERE id = $1`, [CO_B]);
      expect(await veFinanzas(CO_A)).toEqual({ ve: false, espejo: false });
      expect(await veFinanzas(CO_B)).toEqual({ ve: false, espejo: false });
      expect(await ids(CO_A, `SELECT id FROM public.cobros`)).toEqual([]);
    });

    it("el head coach de otra org no alcanza a un coach de GOZS (P0002) ni lo cambia", async () => {
      expect(await codigo(fijarFinanzas(HC_P, CO_A, true))).toBe("P0002");
      expect(await veFinanzas(CO_A)).toEqual({ ve: false, espejo: false });
    });

    it("solo a un coach activo: un alumno o un head coach se rechazan (22023)", async () => {
      expect(await codigo(fijarFinanzas(HC_G, AL_A, true))).toBe("22023");
      expect(await codigo(fijarFinanzas(HC_G, HC_G, true))).toBe("22023");
    });

    it("el head coach habilita a su coach: ve_finanzas y el espejo de perfiles quedan alineados", async () => {
      expect(await codigo(fijarFinanzas(HC_G, CO_A, true))).toBe("ok");
      expect(await veFinanzas(CO_A)).toEqual({ ve: true, espejo: true });
      // CO_P de PIRULO no se tocó.
      expect(await veFinanzas(CO_P)).toEqual({ ve: false, espejo: false });
    });
  });

  describe("Gherkin 2: COACH con finanzas habilitadas", () => {
    it("ve solo cobros, pagos y KPIs de sus alumnos asignados", async () => {
      expect(await ids(CO_A, `SELECT id FROM public.cobros`)).toEqual([COBRO_A]);
      expect((await como<{ alumno_id: string }>(CO_A, `SELECT alumno_id FROM public.pagos`)).rows).toEqual([{ alumno_id: AL_A }]);
      const k = await kpis(CO_A);
      expect(Number(k.ingresos)).toBe(35000);
      expect(Number(k.activos_fin)).toBe(1);
      // El otro coach, sin finanzas, sigue sin montos.
      expect((await kpis(CO_B)).ingresos).toBeNull();
    });

    it("sin poder editar: registrar_pago, alta de cobro, renovar y extender → 42501; las tablas no cambian", async () => {
      expect(await codigo(como(CO_A, `SELECT public.registrar_pago($1, 35000, 'EFECTIVO', 'x')`, [COBRO_A]))).toBe("42501");
      expect(await codigo(como(CO_A,
        `SELECT * FROM public.asignar_suscripcion_y_cobro(p_alumno_id => $1::uuid, p_plan_id => $2::uuid,
           p_actividad => 'FUNCIONAL', p_monto => 1000, p_pagado => false, p_es_adicional => true)`, [AL_A, MEM_G]))).toBe("42501");
      expect(await codigo(como(CO_A, `SELECT * FROM public.renovar_contratacion($1, 35000, 'EFECTIVO', 'k-1768-co')`, [CONTR_A]))).toBe("42501");
      expect(await codigo(como(CO_A,
        `SELECT * FROM public.extender_contratacion_excepcional($1, ${HOY} + 400, 'lesión')`, [CONTR_A]))).toBe("42501");
      // Escritura directa: la RLS no deja modificar el cobro ni insertar otro.
      await codigo(como(CO_A, `UPDATE public.cobros SET monto = 1 WHERE id = $1`, [COBRO_A]));
      expect(await codigo(como(CO_A,
        `INSERT INTO public.cobros (contratacion_id, alumno_id, periodo, monto, fecha_vencimiento)
         VALUES ($1, $2, ${HOY}, 1, ${HOY})`, [CONTR_A, AL_A]))).toBe("42501");

      const r = await db.query<{ cobros: number; pagos: number; monto: string; contrataciones: number; fin: boolean }>(
        `SELECT (SELECT count(*)::int FROM public.cobros WHERE alumno_id = $1) AS cobros,
                (SELECT count(*)::int FROM public.pagos WHERE alumno_id = $1) AS pagos,
                (SELECT monto::text FROM public.cobros WHERE id = $2) AS monto,
                (SELECT count(*)::int FROM public.contrataciones WHERE alumno_id = $1) AS contrataciones,
                (SELECT fecha_fin = ${HOY} + 20 FROM public.contrataciones WHERE id = $3) AS fin`,
        [AL_A, COBRO_A, CONTR_A],
      );
      expect(r.rows[0]).toEqual({ cobros: 1, pagos: 1, monto: "35000.00", contrataciones: 1, fin: true });
    });

    it("renovar_contratacion: el coach recibe 42501 y el head coach renueva", async () => {
      expect(await codigo(como(CO_A, `SELECT * FROM public.renovar_contratacion($1, 35000, 'EFECTIVO', 'k-1768-co2')`, [CONTR_A]))).toBe("42501");
      expect(await codigo(como(HC_P, `SELECT * FROM public.renovar_contratacion($1, 35000, 'EFECTIVO', 'k-1768-hcp')`, [CONTR_A]))).not.toBe("ok");
      expect(await codigo(como(HC_G, `SELECT * FROM public.renovar_contratacion($1, 35000, 'EFECTIVO', 'k-1768-hc')`, [CONTR_A]))).toBe("ok");
    });

    it("al deshabilitarlo, el coach vuelve a no ver datos", async () => {
      expect(await codigo(fijarFinanzas(HC_G, CO_A, false))).toBe("ok");
      expect(await veFinanzas(CO_A)).toEqual({ ve: false, espejo: false });
      expect(await ids(CO_A, `SELECT id FROM public.cobros`)).toEqual([]);
      expect((await kpis(CO_A)).ingresos).toBeNull();
    });
  });

  it("un coach dentro de una RPC org_definer no cambia estado_cuenta de su alumno; un dato de entrenamiento sí", async () => {
    // Misma forma que las RPC de membresía/arancel: DEFINER con dueño org_definer, sin validar el rol adentro.
    await db.exec(`
      CREATE OR REPLACE FUNCTION public.t1768_tocar_perfil(p_id uuid, p_columna text)
      RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
      BEGIN
        IF p_columna = 'estado_cuenta' THEN
          UPDATE public.perfiles SET estado_cuenta = 'BAJA_ADMINISTRATIVA' WHERE id = p_id;
        ELSE
          UPDATE public.perfiles SET peso_corporal_kg = 81 WHERE id = p_id;
        END IF;
      END $$;
      ALTER FUNCTION public.t1768_tocar_perfil(uuid, text) OWNER TO org_definer;
      GRANT EXECUTE ON FUNCTION public.t1768_tocar_perfil(uuid, text) TO authenticated;
    `);
    expect(await codigo(como(CO_A, `SELECT public.t1768_tocar_perfil($1, 'estado_cuenta')`, [AL_A]))).toBe("42501");
    expect(await codigo(como(CO_A, `SELECT public.t1768_tocar_perfil($1, 'peso')`, [AL_A]))).toBe("ok");
    const r = await db.query<{ estado_cuenta: string; peso: string }>(
      `SELECT estado_cuenta, peso_corporal_kg::text AS peso FROM public.perfiles WHERE id = $1`, [AL_A]);
    expect(r.rows[0]!.estado_cuenta).toBe("ACTIVO");
    expect(Number(r.rows[0]!.peso)).toBe(81);
    // El head coach por el mismo camino sí da la baja.
    expect(await codigo(como(HC_G, `SELECT public.t1768_tocar_perfil($1, 'estado_cuenta')`, [AL_A]))).toBe("ok");
    await db.exec(`DROP FUNCTION public.t1768_tocar_perfil(uuid, text)`);
    await db.query(`UPDATE public.perfiles SET estado_cuenta = 'ACTIVO', fecha_baja = NULL WHERE id = $1`, [AL_A]);
  });
});

describe("GOZS-1768 · catálogo de ejercicios por org", () => {
  it("Gherkin 3: sin la feature, ningún usuario de la org ve el catálogo libre; la rutina cargada queda intacta", async () => {
    for (const sub of [HC_P, CO_P, AL_P]) {
      const vistos = await ids(sub, `SELECT id FROM public.ejercicios WHERE id = ANY($1)`, [[EJ_USADO, EJ_LIBRE, EJ_PROPIO_P]]);
      expect(vistos.includes(EJ_LIBRE), sub).toBe(false);
    }
    // Lo propio de la org no depende de la feature.
    expect(await ids(HC_P, `SELECT id FROM public.ejercicios WHERE id = $1`, [EJ_PROPIO_P])).toEqual([EJ_PROPIO_P]);
    // La rutina ya cargada sigue mostrando su ejercicio del catálogo a quien la ve (coach y alumno).
    for (const sub of [CO_P, AL_P]) {
      const r = await como<{ nombre: string }>(sub,
        `SELECT e.nombre FROM public.ejercicios_en_rutina er JOIN public.ejercicios e ON e.id = er.ejercicio_id WHERE er.dia_id = $1`,
        [DIA_P]);
      expect(r.rows, sub).toEqual([{ nombre: "Global usado 1768" }]);
    }
  });

  it("con la feature, la org ve el catálogo; la otra org no se entera del interruptor", async () => {
    expect(await ids(HC_G, `SELECT id FROM public.ejercicios WHERE id = ANY($1)`, [[EJ_USADO, EJ_LIBRE, EJ_PROPIO_P]]))
      .toEqual([EJ_USADO, EJ_LIBRE].sort());
  });

  it("el interruptor es del superadmin: el head coach no se lo habilita; el superadmin sí y se puede volver atrás", async () => {
    const habilitar = `UPDATE public.organizacion_features SET habilitado = $2 WHERE organizacion_id = $1 AND feature = 'CATALOGO_EJERCICIOS'`;
    await codigo(como(HC_P, habilitar, [ORG_PIRULO, true]));
    const estado = async () => (await db.query<{ h: boolean }>(
      `SELECT habilitado AS h FROM public.organizacion_features WHERE organizacion_id = $1 AND feature = 'CATALOGO_EJERCICIOS'`,
      [ORG_PIRULO])).rows[0]!.h;
    expect(await estado()).toBe(false);
    expect(await ids(HC_P, `SELECT id FROM public.ejercicios WHERE id = $1`, [EJ_LIBRE])).toEqual([]);

    expect((await como(SUPER, habilitar, [ORG_PIRULO, true])).affectedRows).toBe(1);
    expect(await ids(HC_P, `SELECT id FROM public.ejercicios WHERE id = $1`, [EJ_LIBRE])).toEqual([EJ_LIBRE]);
    expect(await ids(AL_P, `SELECT id FROM public.ejercicios WHERE id = $1`, [EJ_LIBRE])).toEqual([EJ_LIBRE]);

    expect((await como(SUPER, habilitar, [ORG_PIRULO, false])).affectedRows).toBe(1);
    expect(await ids(HC_P, `SELECT id FROM public.ejercicios WHERE id = $1`, [EJ_LIBRE])).toEqual([]);
    // Ida y vuelta: la rutina de PIRULO no perdió su ejercicio.
    const n = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.ejercicios_en_rutina WHERE dia_id = $1`, [DIA_P]);
    expect(n.rows[0]!.n).toBe(1);
  });
});
