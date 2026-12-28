import { describe, it, expect, beforeAll } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// GOZS-186 / GOZS-726: cobros manuales, anotar_alumno_coach (cupo flexible), RLS por coach y KPIs.
// Probado sobre el esquema actual en Postgres real (PGlite) con roles de Supabase simulados.

const ADMIN = "00000000-0000-0000-0000-000000000001";
const COACH_A = "00000000-0000-0000-0000-0000000000a1";
const COACH_B = "00000000-0000-0000-0000-0000000000b1";
const ALU_A1 = "00000000-0000-0000-0000-0000000000a2"; // 1 clase/semana, solo BOXEO
const ALU_A2 = "00000000-0000-0000-0000-0000000000a3"; // pase libre
const ALU_B = "00000000-0000-0000-0000-0000000000b2";
const PLAN_1_BOXEO = "20000000-0000-0000-0000-0000000000a1";
const PLAN_LIBRE = "20000000-0000-0000-0000-0000000000a2";

type Rol = "anon" | "authenticated" | "service_role";

const SEED = `
  INSERT INTO auth.users (id, email) VALUES
    ('${ADMIN}','ad@t'),
    ('${COACH_A}','ca@t'),('${COACH_B}','cb@t'),
    ('${ALU_A1}','a1@t'),('${ALU_A2}','a2@t'),('${ALU_B}','b@t');
  INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
    ('${ADMIN}','ad@t','Admin','ADMIN',NULL,'ACTIVA'),
    ('${COACH_A}','ca@t','Coach A','ENTRENADOR',NULL,'ACTIVA'),
    ('${COACH_B}','cb@t','Coach B','ENTRENADOR',NULL,'ACTIVA'),
    ('${ALU_A1}','a1@t','Alumno A1','ALUMNO','${COACH_A}','ACTIVA'),
    ('${ALU_A2}','a2@t','Alumno A2','ALUMNO','${COACH_A}','ACTIVA'),
    ('${ALU_B}','b@t','Alumno B','ALUMNO','${COACH_B}','ACTIVA')
  ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, nombre_completo = EXCLUDED.nombre_completo, rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id, estado_membresia = EXCLUDED.estado_membresia;
  INSERT INTO public.planes_membresia (id, nombre, limite_semanal, cantidad_actividades, duracion_meses, precio) VALUES
    ('${PLAN_1_BOXEO}','1 por semana',1,1,1,15000),
    ('${PLAN_LIBRE}','Pase libre',NULL,2,1,35000);
  INSERT INTO public.contrataciones
    (alumno_id, tipo_servicio, dia_vencimiento, fecha_inicio, fecha_fin, estado, plan_membresia_id, actividad, precio_pactado) VALUES
    ('${ALU_A1}','PRESENCIAL',5,CURRENT_DATE - 10,CURRENT_DATE + 30,'VIGENTE','${PLAN_1_BOXEO}','BOXEO',14000),
    ('${ALU_A2}','PRESENCIAL',5,CURRENT_DATE - 10,CURRENT_DATE + 30,'VIGENTE','${PLAN_LIBRE}',NULL,30000),
    ('${ALU_B}','PRESENCIAL',5,CURRENT_DATE - 10,CURRENT_DATE + 30,'VIGENTE','${PLAN_LIBRE}',NULL,30000);
`;

// Lunes 00:00 (zona del gimnasio, como anotar_alumno_coach) de la semana próxima; independiente de la fecha de ejecución.
const LUNES_PROXIMO = `((date_trunc('week', now() AT TIME ZONE 'America/Argentina/Buenos_Aires') + interval '7 days') AT TIME ZONE 'America/Argentina/Buenos_Aires')`;

let db: PGlite;

function como<T>(rol: Rol, sub: string | null, sql: string) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify(sub ? { sub, role: rol } : { role: rol }),
    ]);
    await tx.query(`SET LOCAL ROLE ${rol}`);
    return tx.query<T>(sql);
  });
}

async function crearClase(actividad: "FUNCIONAL" | "BOXEO", inicio: string, capacidad: number | null = null) {
  const r = await db.query<{ id: string }>(
    `INSERT INTO public.clases (actividad, inicio, duracion_minutos, capacidad)
     VALUES ('${actividad}', ${inicio}, 60, ${capacidad ?? "NULL"}) RETURNING id`
  );
  return r.rows[0]!.id;
}

async function crearCobro(contratacionAlumno: string, monto: number, venceEnDias: number, periodo: string) {
  const r = await db.query<{ id: string }>(
    `INSERT INTO public.cobros (contratacion_id, alumno_id, periodo, monto, fecha_vencimiento)
     SELECT id, alumno_id, '${periodo}', ${monto}, CURRENT_DATE + ${venceEnDias}
     FROM public.contrataciones WHERE alumno_id = '${contratacionAlumno}' RETURNING id`
  );
  return r.rows[0]!.id;
}

const anotar = (sub: string, clase: string, alumno: string, forzar = false) =>
  como<{
    reserva_id: string | null;
    requiere_confirmacion: boolean;
    tipo_aviso: string;
    sobrecupo: boolean;
    aviso: string | null;
  }>("authenticated", sub, `SELECT * FROM public.anotar_alumno_coach('${clase}', '${alumno}', ${forzar})`);

describe("GOZS-186: cobros, anotar_alumno_coach y RLS por coach (PGlite)", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(SEED);
    // GOZS-1412: el ADMIN habilitó el permiso financiero a los entrenadores de este escenario.
    await db.exec(`UPDATE public.perfiles SET acceso_financiero = true WHERE rol = 'ENTRENADOR'`);
  }, 60_000);

  describe("anotar_alumno_coach", () => {
    it("advierte sin anotar un servicio no cubierto por la suscripción", async () => {
      const funcional = await crearClase("FUNCIONAL", "now() + interval '2 days'");
      const res = await anotar(COACH_A, funcional, ALU_A1, false);
      expect(res.rows[0]!.reserva_id).toBeNull();
      expect(res.rows[0]!.requiere_confirmacion).toBe(true);
      expect(res.rows[0]!.tipo_aviso).toBe("ACTIVIDAD_DISTINTA");
      expect(res.rows[0]!.aviso).toContain("FUNCIONAL");

      const reservas = await db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM public.reservas WHERE clase_id = '${funcional}' AND alumno_id = '${ALU_A1}' AND estado <> 'CANCELADO'`
      );
      expect(reservas.rows[0]!.n).toBe(0);
    });

    it("anota y luego advierte sin insertar al superar las veces por semana", async () => {
      // Anclado al miércoles de la semana próxima (zona del gimnasio): nunca cruza el borde de semana.
      const mie = `${LUNES_PROXIMO} + interval '2 days 12 hours'`;
      const b1 = await crearClase("BOXEO", mie);
      const b2 = await crearClase("BOXEO", `${mie} + interval '1 hour'`);
      const ok = await anotar(COACH_A, b1, ALU_A1);
      expect(ok.rows[0]!.reserva_id).toBeTruthy();
      expect(ok.rows[0]!.requiere_confirmacion).toBe(false);
      expect(ok.rows[0]!.sobrecupo).toBe(false);

      const exceso = await anotar(COACH_A, b2, ALU_A1, false);
      expect(exceso.rows[0]!.reserva_id).toBeNull();
      expect(exceso.rows[0]!.requiere_confirmacion).toBe(true);
      expect(exceso.rows[0]!.tipo_aviso).toBe("LIMITE_SEMANAL");

      const countB2 = await db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM public.reservas WHERE clase_id = '${b2}' AND estado <> 'CANCELADO'`
      );
      expect(countB2.rows[0]!.n).toBe(0);
    });

    it("el tope semanal se reinicia en el borde de semana (domingo 23:30 vs lunes 00:30)", async () => {
      const lunes = `${LUNES_PROXIMO} + interval '14 days'`;
      const domingo = await crearClase("BOXEO", `${lunes} - interval '30 minutes'`);
      const lunesSig = await crearClase("BOXEO", `${lunes} + interval '30 minutes'`);
      const lunesSig2 = await crearClase("BOXEO", `${lunes} + interval '2 hours'`);
      const rDom = await anotar(COACH_A, domingo, ALU_A1);
      expect(rDom.rows[0]!.reserva_id).toBeTruthy();
      expect(rDom.rows[0]!.requiere_confirmacion).toBe(false);

      const rLun = await anotar(COACH_A, lunesSig, ALU_A1);
      expect(rLun.rows[0]!.reserva_id).toBeTruthy();
      expect(rLun.rows[0]!.requiere_confirmacion).toBe(false);

      const rLun2 = await anotar(COACH_A, lunesSig2, ALU_A1, false);
      expect(rLun2.rows[0]!.reserva_id).toBeNull();
      expect(rLun2.rows[0]!.requiere_confirmacion).toBe(true);
      expect(rLun2.rows[0]!.tipo_aviso).toBe("LIMITE_SEMANAL");

      const countLun2 = await db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM public.reservas WHERE clase_id = '${lunesSig2}' AND estado <> 'CANCELADO'`
      );
      expect(countLun2.rows[0]!.n).toBe(0);
    });

    it("superar el cupo advierte sobrecupo y permite forzar con aviso", async () => {
      const clase = await crearClase("FUNCIONAL", "now() + interval '3 days'", 1);
      const primero = await anotar(COACH_A, clase, ALU_A2);
      expect(primero.rows[0]!.reserva_id).toBeTruthy();
      expect(primero.rows[0]!.sobrecupo).toBe(false);

      // Segundo alumno del mismo coach: otro pase libre
      await db.query(`UPDATE public.perfiles SET profesor_asignado_id = '${COACH_A}' WHERE id = '${ALU_B}'`);
      try {
        const aviso = await anotar(COACH_A, clase, ALU_B, false);
        expect(aviso.rows[0]!.reserva_id).toBeNull();
        expect(aviso.rows[0]!.requiere_confirmacion).toBe(true);
        expect(aviso.rows[0]!.tipo_aviso).toBe("SOBRECUPO");
        expect(aviso.rows[0]!.sobrecupo).toBe(true);
        expect(aviso.rows[0]!.aviso).toContain("sobrecupo");

        const segundo = await anotar(COACH_A, clase, ALU_B, true);
        expect(segundo.rows[0]!.reserva_id).toBeTruthy();
        expect(segundo.rows[0]!.requiere_confirmacion).toBe(false);
        expect(segundo.rows[0]!.sobrecupo).toBe(true);
        expect(segundo.rows[0]!.aviso).toContain("sobrecupo: 2/1");

        const total = await db.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM public.reservas WHERE clase_id = '${clase}' AND estado <> 'CANCELADO'`
        );
        expect(total.rows[0]!.n).toBe(2);
      } finally {
        await db.query(`UPDATE public.perfiles SET profesor_asignado_id = '${COACH_B}' WHERE id = '${ALU_B}'`);
      }
    });

    it("rechaza anotar al alumno de otro coach", async () => {
      const clase = await crearClase("FUNCIONAL", "now() + interval '4 days'");
      await expect(anotar(COACH_B, clase, ALU_A2, false)).rejects.toMatchObject({ code: "42501" });
      await expect(anotar(COACH_B, clase, ALU_A2, true)).rejects.toMatchObject({ code: "42501" });
    });

    it("el alumno no puede usarla sobre sí mismo", async () => {
      const clase = await crearClase("FUNCIONAL", "now() + interval '4 days'");
      await expect(anotar(ALU_A2, clase, ALU_A2, false)).rejects.toMatchObject({ code: "42501" });
    });
  });

  describe("registrar_pago", () => {
    it("marca el cobro como pagado y registra confirmado_por", async () => {
      const cobro = await crearCobro(ALU_A1, 14000, -3, "2026-10-01");
      // GOZS-1768: el coach con finanzas habilitadas solo lee; registrar el pago es del head coach.
      await expect(
        como("authenticated", COACH_A, `SELECT * FROM public.registrar_pago('${cobro}', 14000, 'TRANSFERENCIA', NULL)`)
      ).rejects.toMatchObject({ code: "42501" });
      const r = await como<{ estado: string }>(
        "authenticated",
        ADMIN,
        `SELECT * FROM public.registrar_pago('${cobro}', 14000, 'TRANSFERENCIA', NULL)`
      );
      expect(r.rows[0]!.estado).toBe("PAGADO");
      const pago = await db.query<{
        confirmado_por: string;
        medio_pago: string;
        estado: string;
        monto: number;
        monto_lista: number;
      }>(
        `SELECT confirmado_por, medio_pago, estado, monto::int AS monto, monto_lista::int AS monto_lista
         FROM public.pagos WHERE cobro_id = '${cobro}'`
      );
      expect(pago.rows).toEqual([
        { confirmado_por: ADMIN, medio_pago: "TRANSFERENCIA", estado: "CONFIRMADO", monto: 14000, monto_lista: 14000 },
      ]);
    });

    it("rechaza pagar dos veces, métodos inválidos, montos <= 0 / NULL y coach ajeno", async () => {
      const cobro = await crearCobro(ALU_A2, 30000, 5, "2026-11-01");
      await expect(
        como("authenticated", ADMIN, `SELECT * FROM public.registrar_pago('${cobro}', 30000, 'TARJETA', NULL)`)
      ).rejects.toMatchObject({ code: "22023" });
      for (const montoInvalido of ["0", "-100", "NULL"]) {
        await expect(
          como("authenticated", ADMIN, `SELECT * FROM public.registrar_pago('${cobro}', ${montoInvalido}, 'EFECTIVO', NULL)`)
        ).rejects.toMatchObject({ code: "22023" });
      }
      await expect(
        como("authenticated", COACH_B, `SELECT * FROM public.registrar_pago('${cobro}', 30000, 'EFECTIVO', NULL)`)
      ).rejects.toMatchObject({ code: "42501" });
      // GOZS-1768: tampoco el coach titular con finanzas habilitadas.
      await expect(
        como("authenticated", COACH_A, `SELECT * FROM public.registrar_pago('${cobro}', 30000, 'EFECTIVO', NULL)`)
      ).rejects.toMatchObject({ code: "42501" });

      const pagado = await como<{ estado: string }>(
        "authenticated",
        ADMIN,
        `SELECT * FROM public.registrar_pago('${cobro}', 30000, 'EFECTIVO', NULL)`
      );
      expect(pagado.rows[0]!.estado).toBe("PAGADO");
      await expect(
        como("authenticated", ADMIN, `SELECT * FROM public.registrar_pago('${cobro}', 30000, 'EFECTIVO', NULL)`)
      ).rejects.toMatchObject({ code: "GZ020" });
    });

    it("el estado del cobro no se edita directo (solo vía RPC)", async () => {
      const cobro = await crearCobro(ALU_B, 30000, 5, "2026-12-01");
      await expect(
        como("authenticated", COACH_B, `UPDATE public.cobros SET estado = 'PAGADO' WHERE id = '${cobro}'`)
      ).rejects.toMatchObject({ code: "42501" });
      const check = await db.query<{ estado: string }>(`SELECT estado FROM public.cobros WHERE id = '${cobro}'`);
      expect(check.rows[0]!.estado).toBe("PENDIENTE");
    });
  });

  describe("RLS por coach", () => {
    it("coach B ve 0 filas de los alumnos del coach A", async () => {
      const ids = `('${ALU_A1}','${ALU_A2}')`;
      for (const tabla of ["cobros", "pagos", "contrataciones", "reservas"]) {
        const ajeno = await como<{ n: string }>(
          "authenticated",
          COACH_B,
          `SELECT count(*)::text AS n FROM public.${tabla} WHERE alumno_id IN ${ids}`
        );
        expect(ajeno.rows[0]!.n, `${tabla} (coach B)`).toBe("0");

        const propio = await como<{ n: string }>(
          "authenticated",
          COACH_A,
          `SELECT count(*)::text AS n FROM public.${tabla} WHERE alumno_id IN ${ids}`
        );
        expect(Number(propio.rows[0]!.n), `${tabla} (coach A)`).toBeGreaterThan(0);
      }
    });

    it("el alumno solo lee lo propio y no puede insertar cobros", async () => {
      const ajenos = await como<{ n: string }>(
        "authenticated",
        ALU_A1,
        `SELECT count(*)::text AS n FROM public.cobros WHERE alumno_id <> '${ALU_A1}'`
      );
      expect(ajenos.rows[0]!.n).toBe("0");

      const propios = await como<{ n: string }>(
        "authenticated",
        ALU_A1,
        `SELECT count(*)::text AS n FROM public.cobros WHERE alumno_id = '${ALU_A1}'`
      );
      expect(Number(propios.rows[0]!.n)).toBeGreaterThan(0);

      await expect(
        como(
          "authenticated",
          ALU_A1,
          `INSERT INTO public.cobros (contratacion_id, alumno_id, periodo, monto, fecha_vencimiento)
           SELECT id, alumno_id, '2027-01-01', 1, CURRENT_DATE FROM public.contrataciones WHERE alumno_id = '${ALU_A1}'`
        )
      ).rejects.toMatchObject({ code: "42501" });
    });

    it("anon no accede a cobros", async () => {
      await expect(como("anon", null, `SELECT * FROM public.cobros`)).rejects.toMatchObject({ code: "42501" });
    });
  });

  describe("morosos e ingresos del mes", () => {
    it("v_morosos lista solo cobros vencidos impagos del coach", async () => {
      await crearCobro(ALU_A1, 14000, -5, "2027-02-01");
      const a = await como<{ alumno_id: string; dias_atraso: number }>(
        "authenticated",
        COACH_A,
        `SELECT alumno_id, dias_atraso FROM public.v_morosos`
      );
      expect(a.rows.length).toBe(1);
      expect(a.rows[0]!.alumno_id).toBe(ALU_A1);
      expect(Number(a.rows[0]!.dias_atraso)).toBeGreaterThanOrEqual(4);
      const b = await como("authenticated", COACH_B, `SELECT * FROM public.v_morosos`);
      expect(b.rows.length).toBe(0);
    });

    it("obtener_kpis_negocio suma pagos confirmados del mes para admin y oculta montos a entrenador y alumno", async () => {
      const rangoMesActual = `
        date_trunc('month', now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date,
        (date_trunc('month', now() AT TIME ZONE 'America/Argentina/Buenos_Aires') + interval '1 month - 1 day')::date
      `;
      const admin = await como<{ ingresos: string | null }>(
        "authenticated",
        ADMIN,
        `SELECT ingresos::text FROM public.obtener_kpis_negocio(${rangoMesActual})`
      );
      expect(Number(admin.rows[0]!.ingresos)).toBe(44000);

      // GOZS-1768: con finanzas habilitadas el coach ve los montos solo de sus alumnos asignados (los dos pagos
      // del mes son de alumnos de A: A ve 44000 y B ve 0, no el total del negocio); sin permiso, NULL.
      const kpisCoach = (coach: string) =>
        como<{ ingresos: string | null }>(
          "authenticated",
          coach,
          `SELECT ingresos::text FROM public.obtener_kpis_negocio(${rangoMesActual})`
        );
      expect(Number((await kpisCoach(COACH_A)).rows[0]!.ingresos)).toBe(44000);
      expect((await kpisCoach(COACH_B)).rows[0]!.ingresos).toBe("0");
      await db.exec(`UPDATE public.perfiles SET acceso_financiero = false WHERE id = '${COACH_B}'`);
      expect((await kpisCoach(COACH_B)).rows[0]!.ingresos).toBeNull();
      await db.exec(`UPDATE public.perfiles SET acceso_financiero = true WHERE id = '${COACH_B}'`);

      await expect(
        como("authenticated", ALU_A1, `SELECT ingresos FROM public.obtener_kpis_negocio(${rangoMesActual})`)
      ).rejects.toMatchObject({ code: "42501" });
    });
  });
});
