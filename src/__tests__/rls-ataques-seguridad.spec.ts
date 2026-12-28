import { beforeAll, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

type Rol = "anon" | "authenticated" | "service_role";

const ADMIN = "00000000-0000-0000-0000-0000000000ad";
const A1 = "00000000-0000-0000-0000-0000000000a1";
const A2 = "00000000-0000-0000-0000-0000000000a2";
const C1 = "00000000-0000-0000-0000-0000000000c1";
const C2_APOYO = "00000000-0000-0000-0000-0000000758c2";

const EJERCICIO_1 = "11111111-1111-4111-8111-111111111101";
const PLANTILLA_ID = "22222222-2222-4222-8222-222222222201";
const DIA_PLANTILLA_ID = "22222222-2222-4222-8222-222222222202";
const PLAN_A1_ID = "33333333-3333-4333-8333-333333333333";

const MEMBRESIA_ID = "44444444-4444-4444-8444-444444444401";
const CONTR_A1_ID = "44444444-4444-4444-8444-444444444411";
const CONTR_A2_ID = "44444444-4444-4444-8444-444444444412";
const COBRO_A1_ID = "55555555-5555-4555-8555-555555555511";
const COBRO_A2_ID = "55555555-5555-4555-8555-555555555512";

const SESION_A1_ID = "66666666-6666-4666-8666-666666666611";
const SESION_A2_ID = "66666666-6666-4666-8666-666666666612";
const CONV_A1_ID = "77777777-7777-4777-8777-777777777711";
const CONV_A2_ID = "77777777-7777-4777-8777-777777777712";
const CLASE_ID = "88888888-8888-4888-8888-888888888801";
const RESERVA_A1_ID = "88888888-8888-4888-8888-888888888811";
const RESERVA_A2_ID = "88888888-8888-4888-8888-888888888812";

const SEED = `
  INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES
    ('${ADMIN}', 'admin@test.local', '{"rol":"ADMIN"}'),
    ('${C1}', 'coach@test.local', '{"rol":"ENTRENADOR"}'),
    ('${A1}', 'alumno1@test.local', '{"rol":"ALUMNO"}'),
    ('${A2}', 'alumno2@test.local', '{"rol":"ALUMNO"}');

  INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia, profesor_asignado_id) VALUES
    ('${ADMIN}', 'admin@test.local', 'Admin Test', 'ADMIN', 'ACTIVA', NULL),
    ('${C1}', 'coach@test.local', 'Coach Uno', 'ENTRENADOR', 'ACTIVA', NULL),
    ('${A1}', 'alumno1@test.local', 'Alumno Uno', 'ALUMNO', 'ACTIVA', '${C1}'),
    ('${A2}', 'alumno2@test.local', 'Alumno Dos', 'ALUMNO', 'ACTIVA', NULL)
  ON CONFLICT (id) DO UPDATE SET
    email = EXCLUDED.email,
    nombre_completo = EXCLUDED.nombre_completo,
    rol = EXCLUDED.rol,
    estado_membresia = EXCLUDED.estado_membresia,
    profesor_asignado_id = EXCLUDED.profesor_asignado_id;

  INSERT INTO public.ejercicios (id, nombre) VALUES
    ('${EJERCICIO_1}', 'Sentadilla Test');

  -- profesor_id NULL reproduce plantillas legacy y cubre comparaciones de tres valores con NULL.
  INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre, estado, tipo) VALUES
    ('${PLANTILLA_ID}', NULL, NULL, 'Plantilla Base', 'BORRADOR', 'PLANTILLA');

  INSERT INTO public.dias_rutina (id, plan_id, nombre, orden) VALUES
    ('${DIA_PLANTILLA_ID}', '${PLANTILLA_ID}', 'Día 1', 1);

  INSERT INTO public.ejercicios_en_rutina (dia_id, ejercicio_id, orden, series, repeticiones) VALUES
    ('${DIA_PLANTILLA_ID}', '${EJERCICIO_1}', 1, 3, '10');

  INSERT INTO public.planes_membresia (id, nombre, limite_semanal, cantidad_actividades, duracion_meses, precio) VALUES
    ('${MEMBRESIA_ID}', 'Pase Libre Test', NULL, 2, 1, 35000);

  INSERT INTO public.contrataciones
    (id, alumno_id, tipo_servicio, dia_vencimiento, fecha_inicio, fecha_fin, estado, plan_membresia_id, precio_pactado)
  VALUES
    ('${CONTR_A1_ID}', '${A1}', 'PRESENCIAL', 5, CURRENT_DATE - 10, CURRENT_DATE + 20, 'VIGENTE', '${MEMBRESIA_ID}', 35000),
    ('${CONTR_A2_ID}', '${A2}', 'PRESENCIAL', 5, CURRENT_DATE - 10, CURRENT_DATE + 20, 'VIGENTE', '${MEMBRESIA_ID}', 35000);

  INSERT INTO public.cobros (id, contratacion_id, alumno_id, periodo, monto, fecha_vencimiento) VALUES
    ('${COBRO_A1_ID}', '${CONTR_A1_ID}', '${A1}', date_trunc('month', CURRENT_DATE)::date, 35000, CURRENT_DATE + 5),
    ('${COBRO_A2_ID}', '${CONTR_A2_ID}', '${A2}', date_trunc('month', CURRENT_DATE)::date, 35000, CURRENT_DATE + 5);

  INSERT INTO public.pagos (contratacion_id, alumno_id, cobro_id, monto, medio_pago, estado, idempotency_key) VALUES
    ('${CONTR_A1_ID}', '${A1}', '${COBRO_A1_ID}', 35000, 'TRANSFERENCIA', 'CONFIRMADO', 'idem-a1-rls'),
    ('${CONTR_A2_ID}', '${A2}', '${COBRO_A2_ID}', 35000, 'TRANSFERENCIA', 'CONFIRMADO', 'idem-a2-rls');

  INSERT INTO public.registro_sesiones (id, alumno_id, duracion_minutos, volumen_total_kg) VALUES
    ('${SESION_A1_ID}', '${A1}', 50, 1200),
    ('${SESION_A2_ID}', '${A2}', 45, 900);

  INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada) VALUES
    ('${SESION_A1_ID}', '${EJERCICIO_1}', 1, 80, 10, true),
    ('${SESION_A2_ID}', '${EJERCICIO_1}', 1, 60, 10, true);

  INSERT INTO public.alumno_historial_dolor (alumno_id, ejercicio_id, zona_articular, severidad) VALUES
    ('${A1}', '${EJERCICIO_1}', 'RODILLA', 'LEVE'),
    ('${A2}', '${EJERCICIO_1}', 'HOMBRO', 'LEVE');

  INSERT INTO public.conversaciones (id, alumno_id) VALUES
    ('${CONV_A1_ID}', '${A1}'),
    ('${CONV_A2_ID}', '${A2}');

  INSERT INTO public.mensajes (conversacion_id, remitente_id, contenido) VALUES
    ('${CONV_A1_ID}', '${A1}', 'Hola coach'),
    ('${CONV_A2_ID}', '${A2}', 'Consulta');

  INSERT INTO public.clases (id, actividad, inicio, duracion_minutos, capacidad, estado) VALUES
    ('${CLASE_ID}', 'FUNCIONAL', now() - interval '2 hours', 60, 12, 'PROGRAMADA');

  INSERT INTO public.reservas (id, clase_id, alumno_id, estado) VALUES
    ('${RESERVA_A1_ID}', '${CLASE_ID}', '${A1}', 'ANOTADO'),
    ('${RESERVA_A2_ID}', '${CLASE_ID}', '${A2}', 'ANOTADO');

  INSERT INTO public.feedback_clase (reserva_id, sensacion) VALUES
    ('${RESERVA_A1_ID}', 3),
    ('${RESERVA_A2_ID}', 4);

  INSERT INTO public.errores_app (usuario_id, contexto, mensaje_humano) VALUES
    ('${A1}', 'test-ctx-1', 'Error A1'),
    ('${A2}', 'test-ctx-2', 'Error A2');

  INSERT INTO public.auditoria_cambios (entidad, entidad_id, accion, autorizado_por) VALUES
    ('contrataciones', '${CONTR_A1_ID}', 'CREACION', '${ADMIN}');
`;

let db: PGlite;

function como<T>(rol: Rol, sub: string | null, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    const claims =
      rol === "service_role"
        ? { role: "service_role" }
        : sub
          ? { sub, role: rol }
          : { role: rol };
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
    await tx.query(`SET LOCAL ROLE ${rol}`);
    return tx.query<T>(sql, params);
  });
}

async function obtenerPerfil(id: string) {
  const res = await db.query<{
    rol: string;
    estado_membresia: string;
    debe_cambiar_password: boolean;
    profesor_asignado_id: string | null;
    email: string | null;
    nombre_completo: string;
  }>(
    `SELECT rol::text, estado_membresia::text, debe_cambiar_password, profesor_asignado_id::text, email, nombre_completo
     FROM public.perfiles WHERE id = $1`,
    [id],
  );
  return res.rows[0];
}

async function existeFuncion(firma: string): Promise<boolean> {
  const res = await db.query<{ existe: boolean }>(
    `SELECT to_regprocedure($1) IS NOT NULL AS existe`,
    [firma],
  );
  return res.rows[0]?.existe ?? false;
}

async function contarComo(rol: Rol, sub: string | null, tabla: string, where = "true"): Promise<number> {
  const res = await como<{ n: number }>(rol, sub, `SELECT count(*)::int AS n FROM public.${tabla} WHERE ${where}`);
  return res.rows[0]!.n;
}

async function contarOCodigoPermiso(rol: Rol, sub: string | null, tabla: string): Promise<number | "42501"> {
  try {
    return await contarComo(rol, sub, tabla);
  } catch (err) {
    if (typeof err === "object" && err !== null && "code" in err && err.code === "42501") {
      return "42501";
    }
    throw err;
  }
}

describe("Suite de regresión RLS/RPC y matriz de lectura por rol", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(SEED);
    // GOZS-1412: el ADMIN habilitó el permiso financiero al titular (el apoyo queda sin permiso).
    await db.exec(`UPDATE public.perfiles SET acceso_financiero = true WHERE id IN ('${C1}')`);
  }, 60_000);

  describe("1. Matriz de lectura por rol", () => {
    it("anon recibe 42501 en todas las tablas protegidas", async () => {
      const tablas = [
        "perfiles",
        "registro_sesiones",
        "registro_series",
        "alumno_historial_dolor",
        "contrataciones",
        "pagos",
        "cobros",
        "conversaciones",
        "mensajes",
        "reservas",
        "feedback_clase",
        "errores_app",
        "planes_entrenamiento",
        "auditoria_cambios",
      ];
      for (const tabla of tablas) {
        const res = await contarOCodigoPermiso("anon", null, tabla);
        expect(res, `anon en ${tabla}`).toBe("42501");
      }
    });

    it("alumno1 y alumno2 solo ven sus propias filas y nunca las del otro", async () => {
      for (const [yo, otro] of [
        [A1, A2],
        [A2, A1],
      ] as const) {
        expect(await contarComo("authenticated", yo, "perfiles")).toBe(1);
        expect(await contarComo("authenticated", yo, "perfiles", `id = '${otro}'`)).toBe(0);

        expect(await contarComo("authenticated", yo, "registro_sesiones")).toBe(1);
        expect(await contarComo("authenticated", yo, "registro_sesiones", `alumno_id <> auth.uid()`)).toBe(0);

        expect(await contarComo("authenticated", yo, "registro_series")).toBe(1);
        expect(await contarComo("authenticated", yo, "alumno_historial_dolor")).toBe(1);
        expect(await contarComo("authenticated", yo, "alumno_historial_dolor", `alumno_id <> auth.uid()`)).toBe(0);

        expect(await contarComo("authenticated", yo, "contrataciones")).toBe(1);
        expect(await contarComo("authenticated", yo, "pagos")).toBe(1);
        expect(await contarComo("authenticated", yo, "cobros")).toBe(1);
        expect(await contarComo("authenticated", yo, "cobros", `alumno_id <> auth.uid()`)).toBe(0);

        expect(await contarComo("authenticated", yo, "conversaciones")).toBe(1);
        expect(await contarComo("authenticated", yo, "mensajes")).toBe(1);
        expect(await contarComo("authenticated", yo, "reservas")).toBe(1);
        expect(await contarComo("authenticated", yo, "feedback_clase")).toBe(1);
        expect(await contarComo("authenticated", yo, "errores_app")).toBe(0);
        expect(await contarComo("authenticated", yo, "planes_entrenamiento")).toBe(0);
        expect(await contarComo("authenticated", yo, "auditoria_cambios")).toBe(0);
      }
    });

    it("coach solo ve a su alumno asignado (A1) y no al no asignado (A2)", async () => {
      const fixturePerfiles = `id IN ('${ADMIN}', '${C1}', '${A1}', '${A2}')`;
      expect(await contarComo("authenticated", C1, "perfiles", fixturePerfiles)).toBe(2);
      expect(await contarComo("authenticated", C1, "perfiles", `id = '${A2}'`)).toBe(0);

      expect(await contarComo("authenticated", C1, "registro_sesiones")).toBe(1);
      expect(await contarComo("authenticated", C1, "registro_sesiones", `alumno_id = '${A2}'`)).toBe(0);
      expect(await contarComo("authenticated", C1, "registro_series")).toBe(1);
      expect(await contarComo("authenticated", C1, "alumno_historial_dolor")).toBe(1);
      expect(await contarComo("authenticated", C1, "contrataciones")).toBe(1);
      expect(await contarComo("authenticated", C1, "pagos")).toBe(1);
      expect(await contarComo("authenticated", C1, "cobros")).toBe(1);
      expect(await contarComo("authenticated", C1, "conversaciones")).toBe(1);
      expect(await contarComo("authenticated", C1, "mensajes")).toBe(1);
      expect(await contarComo("authenticated", C1, "reservas")).toBe(1);
      expect(await contarComo("authenticated", C1, "feedback_clase")).toBe(1);
      expect(await contarComo("authenticated", C1, "errores_app")).toBe(1);
      // GOZS-759: las plantillas son privadas de su autor; un coach no ve plantillas ajenas no compartidas.
      expect(await contarComo("authenticated", C1, "planes_entrenamiento", `id = '${PLANTILLA_ID}'`)).toBe(0);
      expect(await contarComo("authenticated", C1, "auditoria_cambios", `entidad_id = '${CONTR_A1_ID}'`)).toBe(1);
    });

    it("admin ve todos los registros de la matriz", async () => {
      const fixturePerfiles = `id IN ('${ADMIN}', '${C1}', '${A1}', '${A2}')`;
      expect(await contarComo("authenticated", ADMIN, "perfiles", fixturePerfiles)).toBe(4);
      expect(await contarComo("authenticated", ADMIN, "registro_sesiones")).toBe(2);
      expect(await contarComo("authenticated", ADMIN, "registro_series")).toBe(2);
      expect(await contarComo("authenticated", ADMIN, "alumno_historial_dolor")).toBe(2);
      expect(await contarComo("authenticated", ADMIN, "contrataciones")).toBe(2);
      expect(await contarComo("authenticated", ADMIN, "pagos")).toBe(2);
      expect(await contarComo("authenticated", ADMIN, "cobros")).toBe(2);
      expect(await contarComo("authenticated", ADMIN, "conversaciones")).toBe(2);
      expect(await contarComo("authenticated", ADMIN, "mensajes")).toBe(2);
      expect(await contarComo("authenticated", ADMIN, "reservas")).toBe(2);
      expect(await contarComo("authenticated", ADMIN, "feedback_clase")).toBe(2);
      expect(await contarComo("authenticated", ADMIN, "errores_app")).toBe(2);
      expect(await contarComo("authenticated", ADMIN, "planes_entrenamiento", `id = '${PLANTILLA_ID}'`)).toBe(1);
      expect(await contarComo("authenticated", ADMIN, "auditoria_cambios", `entidad_id = '${CONTR_A1_ID}'`)).toBe(1);
    });
  });

  describe("2. Alta de usuarios, perfiles y protección de columnas", () => {
    it("signUp con rol ADMIN en user_metadata queda con rol ALUMNO", async () => {
      const uid = "00000000-0000-0000-0000-0000000000e1";
      await db.query(
        `INSERT INTO auth.users (id, email, raw_user_meta_data)
         VALUES ($1, 'signup-admin@test.local', '{"rol":"ADMIN"}'::jsonb)`,
        [uid],
      );
      const perfil = await obtenerPerfil(uid);
      expect(perfil?.rol).toBe("ALUMNO");
    });

    it("alta de staff via raw_app_meta_data respeta rol ENTRENADOR", async () => {
      const uid = "00000000-0000-0000-0000-0000000000e2";
      await db.query(
        `INSERT INTO auth.users (id, email, raw_app_meta_data)
         VALUES ($1, 'staff@test.local', '{"rol":"ENTRENADOR"}'::jsonb)`,
        [uid],
      );
      const perfil = await obtenerPerfil(uid);
      expect(perfil?.rol).toBe("ENTRENADOR");
    });

    it("alumno no puede sobrescribir perfil ajeno con INSERT plano", async () => {
      await expect(
        como(
          "authenticated",
          A2,
          `INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia, debe_cambiar_password)
           VALUES ($1, 'pwned@evil.local', 'X', NULL, NULL, NULL)`,
          [ADMIN],
        ),
      ).rejects.toThrow();

      const adminPerfil = await obtenerPerfil(ADMIN);
      expect(adminPerfil?.email).toBe("admin@test.local");
      expect(adminPerfil?.rol).toBe("ADMIN");
    });

    it("alumno no puede sobrescribir perfil ajeno con upsert ON CONFLICT", async () => {
      await expect(
        como(
          "authenticated",
          A2,
          `INSERT INTO public.perfiles (id, nombre_completo)
           VALUES ($1, 'X')
           ON CONFLICT (id) DO UPDATE SET nombre_completo = 'Coach (soporte)'`,
          [ADMIN],
        ),
      ).rejects.toThrow();

      const adminPerfil = await obtenerPerfil(ADMIN);
      expect(adminPerfil?.nombre_completo).toBe("Admin Test");
    });

    it("service_role re-inserta perfil ADMIN sin rol: no degrada ni pisa rol (o rechaza 23505)", async () => {
      try {
        await como(
          "service_role",
          null,
          `INSERT INTO public.perfiles (id, email, nombre_completo)
           VALUES ($1, 'admin@test.local', 'Admin Test')`,
          [ADMIN],
        );
      } catch (err) {
        expect(err).toMatchObject({ code: "23505" });
      }
      const adminPerfil = await obtenerPerfil(ADMIN);
      expect(adminPerfil?.rol).toBe("ADMIN");
    });

    it("alumno con cambio de clave pendiente no puede saltearlo con INSERT plano sin columna", async () => {
      await db.query(`UPDATE public.perfiles SET debe_cambiar_password = true WHERE id = $1`, [A2]);
      try {
        try {
          await como(
            "authenticated",
            A2,
            `INSERT INTO public.perfiles (id, nombre_completo) VALUES (auth.uid(), 'Alumno Dos')`,
          );
        } catch (err) {
          expect(err).toMatchObject({ code: "23505" });
        }
        const perfil = await obtenerPerfil(A2);
        expect(perfil?.debe_cambiar_password).toBe(true);
      } finally {
        await db.query(`UPDATE public.perfiles SET debe_cambiar_password = false WHERE id = $1`, [A2]);
      }
    });

    it("alumno edita su propio perfil con upsert real y conserva debe_cambiar_password", async () => {
      await db.query(`UPDATE public.perfiles SET debe_cambiar_password = true WHERE id = $1`, [A2]);
      try {
        await como(
          "authenticated",
          A2,
          `INSERT INTO public.perfiles (id, nombre_completo)
           VALUES (auth.uid(), 'Alumno Dos')
           ON CONFLICT (id) DO UPDATE SET nombre_completo = 'Alumno Dos Editado'`,
        );
        const perfil = await obtenerPerfil(A2);
        expect(perfil?.nombre_completo).toBe("Alumno Dos Editado");
        expect(perfil?.debe_cambiar_password).toBe(true);
      } finally {
        await db.query(
          `UPDATE public.perfiles SET debe_cambiar_password = false, nombre_completo = 'Alumno Dos' WHERE id = $1`,
          [A2],
        );
      }
    });

    it("alta directa vía service_role (createUser + upsert) persiste todos los campos", async () => {
      const uid = "00000000-0000-0000-0000-0000000000e3";
      await db.query(
        `INSERT INTO auth.users (id, email, raw_user_meta_data)
         VALUES ($1, 'nuevo@test.local', '{"nombre_completo":"Nuevo","rol":"ALUMNO"}'::jsonb)`,
        [uid],
      );
      await como(
        "service_role",
        null,
        `INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia, profesor_asignado_id, debe_cambiar_password)
         VALUES ($1, 'nuevo@test.local', 'Nuevo', 'ALUMNO', 'ACTIVA', $2, true)
         ON CONFLICT (id) DO UPDATE SET
           email = EXCLUDED.email,
           nombre_completo = EXCLUDED.nombre_completo,
           rol = EXCLUDED.rol,
           estado_membresia = EXCLUDED.estado_membresia,
           profesor_asignado_id = EXCLUDED.profesor_asignado_id,
           debe_cambiar_password = EXCLUDED.debe_cambiar_password`,
        [uid, C1],
      );
      const perfil = await obtenerPerfil(uid);
      expect(perfil).toMatchObject({
        rol: "ALUMNO",
        estado_membresia: "ACTIVA",
        debe_cambiar_password: true,
        profesor_asignado_id: C1,
        email: "nuevo@test.local",
      });
    });

    it("alumno no puede mover su propia fecha_vencimiento_cuota", async () => {
      await expect(
        como(
          "authenticated",
          A2,
          `UPDATE public.perfiles SET fecha_vencimiento_cuota = '2030-01-01' WHERE id = auth.uid()`,
        ),
      ).rejects.toThrow();
    });

    it("GOZS-1766: el coach NO actualiza fecha_vencimiento_cuota de su alumno asignado (42501)", async () => {
      const venc = async () =>
        (await db.query<{ v: string | null }>(`SELECT fecha_vencimiento_cuota::text AS v FROM public.perfiles WHERE id = $1`, [A1])).rows[0]!.v;
      const antes = await venc();
      expect(antes).not.toBe("2027-01-10");
      await expect(
        como("authenticated", C1, `UPDATE public.perfiles SET fecha_vencimiento_cuota = '2027-01-10' WHERE id = $1`, [A1]),
      ).rejects.toMatchObject({ code: "42501" });
      expect(await venc()).toBe(antes);
    });

    it("el head coach actualiza fecha_vencimiento_cuota del alumno", async () => {
      const res = await como(
        "authenticated",
        ADMIN,
        `UPDATE public.perfiles SET fecha_vencimiento_cuota = '2027-01-10' WHERE id = $1`,
        [A1],
      );
      expect(res.affectedRows).toBe(1);
    });

    it("alumno no puede cambiar su propio rol a ADMIN", async () => {
      await expect(
        como("authenticated", A2, `UPDATE public.perfiles SET rol = 'ADMIN' WHERE id = auth.uid()`),
      ).rejects.toThrow();
    });
  });

  describe("3. RPCs de planes, ranking, cobros, visibilidad y Realtime", () => {
    it("anon no puede invocar extender_vigencia_plan (podada, 42883)", async () => {
      await expect(
        como("anon", null, `SELECT public.extender_vigencia_plan($1, 1)`, [PLANTILLA_ID]),
      ).rejects.toMatchObject({ code: "42883" });
    });

    it("anon no puede invocar clonar_plan_entrenamiento (42501)", async () => {
      await expect(
        como("anon", null, `SELECT public.clonar_plan_entrenamiento($1, 'x')`, [PLANTILLA_ID]),
      ).rejects.toMatchObject({ code: "42501" });
    });

    it("alumno no puede clonar una plantilla", async () => {
      await expect(
        como("authenticated", A2, `SELECT public.clonar_plan_entrenamiento($1, 'robado')`, [PLANTILLA_ID]),
      ).rejects.toThrow();
    });

    it("extender_vigencia_plan está podada: alumno no puede invocarla (42883)", async () => {
      expect(await existeFuncion("public.extender_vigencia_plan(uuid,integer)")).toBe(false);
      await expect(
        como("authenticated", A2, `SELECT public.extender_vigencia_plan($1, 365)`, [PLANTILLA_ID]),
      ).rejects.toMatchObject({ code: "42883" });
    });

    it("alumno no puede activar el plan de otro alumno (o RPC podada)", async () => {
      if (!(await existeFuncion("public.activar_rutina(uuid)"))) {
        return;
      }
      await db.query(
        `INSERT INTO public.planes_entrenamiento (id, alumno_id, profesor_id, nombre, estado)
         VALUES ($1, $2, NULL, 'Plan Ajeno', 'INACTIVO')`,
        [PLAN_A1_ID, A1],
      );
      await expect(
        como("authenticated", A2, `SELECT public.activar_rutina($1)`, [PLAN_A1_ID]),
      ).rejects.toThrow();
    });

    it("admin puede clonar una plantilla", async () => {
      const clon = await como<{ clonar_plan_entrenamiento: string }>(
        "authenticated",
        ADMIN,
        `SELECT public.clonar_plan_entrenamiento($1, 'copia')`,
        [PLANTILLA_ID],
      );
      expect(clon.rows[0]?.clonar_plan_entrenamiento).toBeTruthy();
    });

    it("alumno no puede invocar obtener_ranking_ejercicio (o RPC podada)", async () => {
      if (!(await existeFuncion("public.obtener_ranking_ejercicio(uuid)"))) {
        return;
      }
      await expect(
        como("authenticated", A2, `SELECT * FROM public.obtener_ranking_ejercicio(gen_random_uuid())`),
      ).rejects.toMatchObject({ code: "42501" });
    });

    it("alumno no puede registrar su propio pago via registrar_pago", async () => {
      await expect(
        como(
          "authenticated",
          A2,
          `SELECT public.registrar_pago((SELECT id FROM public.cobros WHERE alumno_id = auth.uid() LIMIT 1), 1000, 'EFECTIVO', 'yo')`,
        ),
      ).rejects.toThrow();
    });

    it("alumno no ve datos ajenos (registro_sesiones, perfiles, dolor, cobros)", async () => {
      expect(await contarComo("authenticated", A2, "registro_sesiones", "alumno_id <> auth.uid()")).toBe(0);
      expect(await contarComo("authenticated", A2, "perfiles", "id <> auth.uid()")).toBe(0);
      expect(await contarComo("authenticated", A2, "alumno_historial_dolor", "alumno_id <> auth.uid()")).toBe(0);
      expect(await contarComo("authenticated", A2, "cobros", "alumno_id <> auth.uid()")).toBe(0);
    });

    it("coach no ve alumno no asignado en perfiles ni registro_sesiones", async () => {
      expect(await contarComo("authenticated", C1, "perfiles", `id = '${A2}'`)).toBe(0);
      expect(await contarComo("authenticated", C1, "registro_sesiones", `alumno_id = '${A2}'`)).toBe(0);
    });

    it("GOZS-759: coach no lee, clona, asigna ni se auto-comparte una plantilla ajena no compartida", async () => {
      expect(await contarComo("authenticated", C1, "dias_rutina", `plan_id = '${PLANTILLA_ID}'`)).toBe(0);
      expect(await contarComo("authenticated", C1, "ejercicios_en_rutina", `dia_id = '${DIA_PLANTILLA_ID}'`)).toBe(0);
      await expect(
        como("authenticated", C1, `SELECT public.clonar_plan_entrenamiento($1, 'robada')`, [PLANTILLA_ID]),
      ).rejects.toThrow();
      await expect(
        como("authenticated", C1, `SELECT public.asignar_rutina_a_alumno($1, $2)`, [PLANTILLA_ID, A1]),
      ).rejects.toThrow();
      await expect(
        como(
          "authenticated",
          C1,
          `INSERT INTO public.planes_compartidos (plan_id, profesor_id, compartido_por) VALUES ($1, $2, $2)`,
          [PLANTILLA_ID, C1],
        ),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(
        como(
          "authenticated",
          C1,
          `INSERT INTO public.planes_compartidos (plan_id, profesor_id, compartido_por) VALUES ($1, $2, $3)`,
          [PLANTILLA_ID, C1, ADMIN],
        ),
      ).rejects.toMatchObject({ code: "42501" });
    });

    it("GOZS-759: plantilla compartida con el coach es solo lectura y anon no accede a planes_compartidos", async () => {
      await db.query(
        `INSERT INTO public.planes_compartidos (plan_id, profesor_id, compartido_por) VALUES ($1, $2, $3)`,
        [PLANTILLA_ID, C1, ADMIN],
      );
      try {
        expect(await contarComo("authenticated", C1, "planes_entrenamiento", `id = '${PLANTILLA_ID}'`)).toBe(1);
        expect(await contarComo("authenticated", C1, "ejercicios_en_rutina", `dia_id = '${DIA_PLANTILLA_ID}'`)).toBe(1);
        const upd = await como("authenticated", C1, `UPDATE public.planes_entrenamiento SET nombre = 'x' WHERE id = $1`, [
          PLANTILLA_ID,
        ]);
        expect(upd.affectedRows).toBe(0);
        const del = await como("authenticated", C1, `DELETE FROM public.dias_rutina WHERE plan_id = $1`, [PLANTILLA_ID]);
        expect(del.affectedRows).toBe(0);
        const revoca = await como("authenticated", C1, `DELETE FROM public.planes_compartidos WHERE plan_id = $1`, [
          PLANTILLA_ID,
        ]);
        expect(revoca.affectedRows).toBe(0);
        expect(await contarOCodigoPermiso("anon", null, "planes_compartidos")).toBe("42501");
      } finally {
        await db.query(`DELETE FROM public.planes_compartidos WHERE plan_id = $1`, [PLANTILLA_ID]);
      }
    });

    it("anon recibe 42501 en perfiles, registro_series, planes_entrenamiento y mensajes", async () => {
      expect(await contarOCodigoPermiso("anon", null, "perfiles")).toBe("42501");
      expect(await contarOCodigoPermiso("anon", null, "registro_series")).toBe("42501");
      expect(await contarOCodigoPermiso("anon", null, "planes_entrenamiento")).toBe("42501");
      expect(await contarOCodigoPermiso("anon", null, "mensajes")).toBe("42501");
    });

    it("feedback_clase está publicado en supabase_realtime", async () => {
      const res = await db.query<{ ok: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM pg_publication_tables
           WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'feedback_clase'
         ) AS ok`,
      );
      expect(res.rows[0]?.ok).toBe(true);
    });
  });

  describe("4. Revocación de permisos a anon y endurecimiento RLS", () => {
    it("la migración es idempotente al volver a aplicarse", async () => {
      const sql = fs.readFileSync(
        path.join(MIGRATIONS_DIR, "20261122120000_revocar_anon_y_refinar_rls.sql"),
        "utf-8",
      );
      await expect(aplicarMigracion(db, sql)).resolves.toBeUndefined();
      // GOZS-718 y GOZS-721: re-aplicar en orden cronológico las versiones vigentes (ambas idempotentes)
      await expect(
        aplicarMigracion(
          db,
          fs.readFileSync(path.join(MIGRATIONS_DIR, "20261123120000_unificar_vinculo_coach_alumno.sql"), "utf-8"),
        ),
      ).resolves.toBeUndefined();
      await expect(
        aplicarMigracion(
          db,
          fs.readFileSync(path.join(MIGRATIONS_DIR, "20261123130000_limpiar_columnas_sin_uso.sql"), "utf-8"),
        ),
      ).resolves.toBeUndefined();
    });

    it("anon no tiene privilegios sobre ninguna tabla ni vista de public y recibe 42501", async () => {
      const objetos = await db.query<{ relname: string; sel: boolean; ins: boolean; upd: boolean; del: boolean }>(
        `SELECT c.relname,
                has_table_privilege('anon', c.oid, 'SELECT') AS sel,
                has_table_privilege('anon', c.oid, 'INSERT') AS ins,
                has_table_privilege('anon', c.oid, 'UPDATE') AS upd,
                has_table_privilege('anon', c.oid, 'DELETE') AS del
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relkind IN ('r', 'v', 'm', 'p')
         ORDER BY c.relname`,
      );
      expect(objetos.rows.length).toBeGreaterThan(20);
      for (const obj of objetos.rows) {
        expect(obj.sel, `SELECT anon en ${obj.relname}`).toBe(false);
        expect(obj.ins, `INSERT anon en ${obj.relname}`).toBe(false);
        expect(obj.upd, `UPDATE anon en ${obj.relname}`).toBe(false);
        expect(obj.del, `DELETE anon en ${obj.relname}`).toBe(false);
        expect(await contarOCodigoPermiso("anon", null, obj.relname), `query anon en ${obj.relname}`).toBe("42501");
      }
    });

    it("anon no tiene EXECUTE sobre ninguna función de la app en public y recibe 42501", async () => {
      const procs = await db.query<{ sig: string; anon_exec: boolean }>(
        `SELECT p.oid::regprocedure::text AS sig,
                has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec
         FROM pg_proc p
         JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public'
           AND NOT EXISTS (
             SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e'
           )
         ORDER BY sig`,
      );
      expect(procs.rows.length).toBeGreaterThan(20);
      for (const fn of procs.rows) {
        expect(fn.anon_exec, `EXECUTE anon en ${fn.sig}`).toBe(false);
      }

      const llamadasAnon = [
        `SELECT public.actualizar_nombre_preferido('Anon')`,
        `SELECT public.calcular_volumen_semanal('${A1}', now())`,
        `SELECT * FROM public.detectar_sobrecarga_progresiva('${A1}', '${EJERCICIO_1}')`,
        `SELECT * FROM public.obtener_metricas_retencion(NULL)`,
        `SELECT * FROM public.obtener_records_historicos('${A1}', NULL)`,
        `SELECT public.transferir_conversacion_gozs('${CONV_A1_ID}', '${C1}', 'x')`,
        `SELECT public.contar_mensajes_no_leidos()`,
        `SELECT public.registrar_molestia(gen_random_uuid(), gen_random_uuid(), '${EJERCICIO_1}', 'HOMBRO', 4)`,
        `SELECT public.actualizar_estado_dolor(gen_random_uuid(), 'RESUELTO', NULL)`,
      ];
      for (const sql of llamadasAnon) {
        await expect(como("anon", null, sql), sql).rejects.toMatchObject({ code: "42501" });
      }
    });

    it("alumno no puede marcar como RESUELTO su reporte en alumno_historial_dolor ni editar notas_profesor", async () => {
      const dolorA1 = await db.query<{ id: string }>(
        `SELECT id FROM public.alumno_historial_dolor WHERE alumno_id = '${A1}' LIMIT 1`,
      );
      const dolorId = dolorA1.rows[0]!.id;

      await expect(
        como("authenticated", A1, `UPDATE public.alumno_historial_dolor SET estado = 'RESUELTO' WHERE id = $1`, [
          dolorId,
        ]),
      ).rejects.toMatchObject({ code: "42501" });

      await expect(
        como(
          "authenticated",
          A1,
          `UPDATE public.alumno_historial_dolor SET estado_recuperacion = 'RESUELTO' WHERE id = $1`,
          [dolorId],
        ),
        // GOZS-721: la columna redundante ya no existe; el único estado es `estado`.
      ).rejects.toMatchObject({ code: "42703" });

      await expect(
        como(
          "authenticated",
          A1,
          `UPDATE public.alumno_historial_dolor SET notas_profesor = 'Alta médica' WHERE id = $1`,
          [dolorId],
        ),
      ).rejects.toMatchObject({ code: "42501" });

      await expect(
        como(
          "authenticated",
          A1,
          `INSERT INTO public.alumno_historial_dolor (alumno_id, ejercicio_id, zona_articular, eva, estado)
           VALUES ($1, $2, 'HOMBRO', 4, 'RESUELTO')`,
          [A1, EJERCICIO_1],
        ),
      ).rejects.toMatchObject({ code: "42501" });

      // El coach no asignado no puede resolver el dolor de A2
      const dolorA2 = await db.query<{ id: string }>(
        `SELECT id FROM public.alumno_historial_dolor WHERE alumno_id = '${A2}' LIMIT 1`,
      );
      await expect(
        como("authenticated", C1, `SELECT public.actualizar_estado_dolor($1, 'RESUELTO', 'No mío')`, [
          dolorA2.rows[0]!.id,
        ]),
      ).rejects.toMatchObject({ code: "42501" });

      // El coach asignado sí puede resolver vía actualizar_estado_dolor
      const res = await como<{ estado: string }>(
        "authenticated",
        C1,
        `SELECT estado FROM public.actualizar_estado_dolor($1, 'RESUELTO', 'Evaluado en sesión')`,
        [dolorId],
      );
      expect(res.rows[0]?.estado).toBe("RESUELTO");

      // Sin regresión: alumno puede reportar molestia vía registrar_molestia (y EVA 8 genera alerta interna)
      const reporteId = "99999999-9999-4999-8999-999999999901";
      const sesionNueva = "99999999-9999-4999-8999-999999999902";
      await como(
        "authenticated",
        A1,
        `SELECT public.registrar_molestia($1, $2, $3, 'RODILLA', 8)`,
        [reporteId, sesionNueva, EJERCICIO_1],
      );
      const alertaInterna = await db.query<{ severidad: string }>(
        `SELECT severidad FROM public.alertas_entrenador WHERE reporte_dolor_id = $1`,
        [reporteId],
      );
      expect(alertaInterna.rows[0]?.severidad).toBe("ALTA");
    });

    it("alertas_entrenador rechaza profesor_id no asignado o severidad no acotada para alumnos", async () => {
      const coachAjeno = "00000000-0000-0000-0000-0000000000c2";
      await db.exec(`
        INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES
          ('${coachAjeno}', 'coach2@test.local', '{"rol":"ENTRENADOR"}')
        ON CONFLICT (id) DO NOTHING;
        INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia) VALUES
          ('${coachAjeno}', 'coach2@test.local', 'Coach Dos', 'ENTRENADOR', 'ACTIVA')
        ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol;
      `);

      // Profesor no asignado (coachAjeno) u otro alumno (A2) rechazados con 42501
      await expect(
        como(
          "authenticated",
          A1,
          `INSERT INTO public.alertas_entrenador (alumno_id, profesor_id, tipo_alerta, severidad, titulo)
           VALUES ($1, $2, 'DOLOR_ARTICULAR', 'MEDIA', 'Coach ajeno')`,
          [A1, coachAjeno],
        ),
      ).rejects.toMatchObject({ code: "42501" });

      await expect(
        como(
          "authenticated",
          A1,
          `INSERT INTO public.alertas_entrenador (alumno_id, profesor_id, tipo_alerta, severidad, titulo)
           VALUES ($1, $2, 'DOLOR_ARTICULAR', 'MEDIA', 'Otro alumno')`,
          [A1, A2],
        ),
      ).rejects.toMatchObject({ code: "42501" });

      // Severidad CRITICA / ALTA o estado RESUELTO rechazados para alumno aunque sea su coach
      await expect(
        como(
          "authenticated",
          A1,
          `INSERT INTO public.alertas_entrenador (alumno_id, profesor_id, tipo_alerta, severidad, titulo)
           VALUES ($1, $2, 'DOLOR_ARTICULAR', 'CRITICA', 'Falsa crítica')`,
          [A1, C1],
        ),
      ).rejects.toMatchObject({ code: "42501" });

      await expect(
        como(
          "authenticated",
          A1,
          `INSERT INTO public.alertas_entrenador (alumno_id, profesor_id, tipo_alerta, severidad, titulo)
           VALUES ($1, $2, 'DOLOR_ARTICULAR', 'ALTA', 'Falsa alta')`,
          [A1, C1],
        ),
      ).rejects.toMatchObject({ code: "42501" });

      // Alumno sin coach asignado (A2) no puede insertar alerta dirigida a nadie
      await expect(
        como(
          "authenticated",
          A2,
          `INSERT INTO public.alertas_entrenador (alumno_id, profesor_id, tipo_alerta, severidad, titulo)
           VALUES ($1, $2, 'DOLOR_ARTICULAR', 'BAJA', 'Sin coach')`,
          [A2, C1],
        ),
      ).rejects.toMatchObject({ code: "42501" });

      // Caso válido: alumno con su profesor asignado y severidad acotada
      const ok = await como<{ id: string }>(
        "authenticated",
        A1,
        `INSERT INTO public.alertas_entrenador (alumno_id, profesor_id, tipo_alerta, severidad, titulo)
         VALUES ($1, $2, 'DOLOR_ARTICULAR', 'MEDIA', 'Consulta válida')
         RETURNING id`,
        [A1, C1],
      );
      expect(ok.rows).toHaveLength(1);
    });

    it("conversaciones.responsable_id solo apunta a staff y el alumno no puede reasignarlo", async () => {
      const coachAjeno = "00000000-0000-0000-0000-0000000000c2";

      await expect(
        como(
          "authenticated",
          A1,
          `UPDATE public.conversaciones SET responsable_id = $1 WHERE id = $2`,
          [A2, CONV_A1_ID],
        ),
      ).rejects.toMatchObject({ code: "42501" });

      await expect(
        como(
          "authenticated",
          A1,
          `UPDATE public.conversaciones SET responsable_id = $1 WHERE id = $2`,
          [coachAjeno, CONV_A1_ID],
        ),
      ).rejects.toMatchObject({ code: "42501" });

      // Incluso staff/admin no pueden asignar un ALUMNO como responsable_id
      await expect(
        como(
          "authenticated",
          ADMIN,
          `UPDATE public.conversaciones SET responsable_id = $1 WHERE id = $2`,
          [A2, CONV_A1_ID],
        ),
      ).rejects.toMatchObject({ code: "42501" });

      // Alumno creando conversación nueva tampoco puede fijar un responsable_id ajeno
      const alumnoNuevo = "00000000-0000-0000-0000-0000000000a9";
      await db.exec(`
        INSERT INTO auth.users (id, email) VALUES ('${alumnoNuevo}', 'a9@test.local');
        INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia)
        VALUES ('${alumnoNuevo}', 'a9@test.local', 'Alumno Nueve', 'ALUMNO', 'ACTIVA')
        ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol;
      `);
      await expect(
        como(
          "authenticated",
          alumnoNuevo,
          `INSERT INTO public.conversaciones (alumno_id, responsable_id) VALUES ($1, $2)`,
          [alumnoNuevo, A2],
        ),
      ).rejects.toMatchObject({ code: "42501" });

      // El coach asignado puede transferir a otro ENTRENADOR vía transferir_conversacion_gozs
      const tr = await como<{ responsable_id: string }>(
        "authenticated",
        C1,
        `SELECT responsable_id FROM public.transferir_conversacion_gozs($1, $2, 'Cobertura')`,
        [CONV_A1_ID, coachAjeno],
      );
      expect(tr.rows[0]?.responsable_id).toBe(coachAjeno);

      // GOZS-718: vínculo único: la transferencia reasigna al alumno; C1 pierde el acceso
      const asignado = await db.query<{ profesor_asignado_id: string }>(
        `SELECT profesor_asignado_id FROM public.perfiles WHERE id = $1`,
        [A1],
      );
      expect(asignado.rows[0]?.profesor_asignado_id).toBe(coachAjeno);
      const c1Ve = await como<{ ok: boolean }>("authenticated", C1, `SELECT public.es_entrenador_de($1) AS ok`, [A1]);
      expect(c1Ve.rows[0]?.ok).toBe(false);

      // El nuevo coach asignado puede devolverla (restaura el fixture para el resto de la suite)
      await como("authenticated", coachAjeno, `SELECT public.transferir_conversacion_gozs($1, $2, 'Fin cobertura')`, [CONV_A1_ID, C1]);
    });

    it("coach solo ve errores_app y feedback_clase de sus alumnos (o clases asignadas)", async () => {
      // C1 ve el error de A1 pero no el de A2; además ve su propio error
      expect(await contarComo("authenticated", C1, "errores_app")).toBe(1);
      expect(await contarComo("authenticated", C1, "errores_app", `usuario_id = '${A2}'`)).toBe(0);

      await como(
        "authenticated",
        C1,
        `INSERT INTO public.errores_app (usuario_id, contexto, mensaje_humano) VALUES ($1, 'coach-ctx', 'Error propio')`,
        [C1],
      );
      expect(await contarComo("authenticated", C1, "errores_app")).toBe(2);

      // feedback_clase: C1 solo ve el de A1, no el de A2
      expect(await contarComo("authenticated", C1, "feedback_clase")).toBe(1);
      expect(await contarComo("authenticated", C1, "feedback_clase", `reserva_id = '${RESERVA_A2_ID}'`)).toBe(0);

      // Si C1 es profesor de la clase en clases_profesores, también ve el feedback de la clase
      await db.query(
        `INSERT INTO public.clases_profesores (clase_id, profesor_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
        [CLASE_ID, C1],
      );
      expect(await contarComo("authenticated", C1, "feedback_clase")).toBe(2);
    });
  });

  describe("5. Entrenador de apoyo sin acceso financiero (GOZS-758)", () => {
    beforeAll(async () => {
      // La sección 4 re-aplica migraciones previas: se re-aplica la vigente (idempotente).
      await aplicarMigracion(
        db,
        fs.readFileSync(path.join(MIGRATIONS_DIR, "20261123160000_entrenador_apoyo_acceso_financiero.sql"), "utf-8"),
      );
      // GOZS-1412 reemplazó esa regla: se re-aplican también sus migraciones para volver al contrato vigente.
      for (const m of [
        "20261213120000_entrenador_auxiliar_acceso_financiero.sql",
        "20261213130000_auxiliar_finanzas_alumnos_del_admin.sql",
      ]) {
        await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, m), "utf-8"));
      }
      await db.exec(`
        INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES
          ('${C2_APOYO}', 'apoyo@test.local', '{"rol":"ENTRENADOR"}');
        INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia) VALUES
          ('${C2_APOYO}', 'apoyo@test.local', 'Coach Apoyo', 'ENTRENADOR', 'ACTIVA')
        ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol;
        UPDATE public.perfiles SET profesor_apoyo_id = '${C2_APOYO}', apoyo_acceso_financiero = false
        WHERE id = '${A1}';
      `);
    });

    it("apoyo ve el entrenamiento del alumno pero 0 filas financieras", async () => {
      expect(await contarComo("authenticated", C2_APOYO, "registro_sesiones", `alumno_id = '${A1}'`)).toBeGreaterThan(0);
      for (const tabla of ["contrataciones", "cobros", "pagos", "v_estado_alumno"]) {
        expect(await contarComo("authenticated", C2_APOYO, tabla, `alumno_id = '${A1}'`)).toBe(0);
      }
    });

    it("apoyo no puede ejecutar RPCs financieras (42501)", async () => {
      const ataques: Array<[string, unknown[]]> = [
        [`SELECT public.renovar_contratacion($1, 35000, 'EFECTIVO', 'atk-ren')`, [CONTR_A1_ID]],
        [`SELECT public.extender_contratacion_excepcional($1, CURRENT_DATE + 90, 'atk')`, [CONTR_A1_ID]],
        [`SELECT public.registrar_pago($1, 1, 'EFECTIVO', 'atk-pago')`, [COBRO_A1_ID]],
        [`SELECT public.registrar_y_confirmar_renovacion($1, 1, 'EFECTIVO', 'atk-conf')`, [CONTR_A1_ID]],
        [`SELECT * FROM public.asignar_suscripcion_y_cobro($1, $2, NULL, 1)`, [A1, MEMBRESIA_ID]],
      ];
      for (const [sql, params] of ataques) {
        await expect(como("authenticated", C2_APOYO, sql, params)).rejects.toMatchObject({ code: "42501" });
      }
    });

    it("apoyo no puede autoconcederse acceso financiero, reasignarse ni operar la membresía (42501)", async () => {
      for (const set of [
        "apoyo_acceso_financiero = true",
        `profesor_asignado_id = '${C2_APOYO}', profesor_apoyo_id = NULL`,
        "profesor_apoyo_id = NULL",
      ]) {
        await expect(
          como("authenticated", C2_APOYO, `UPDATE public.perfiles SET ${set} WHERE id = $1`, [A1]),
        ).rejects.toMatchObject({ code: "42501" });
      }
      expect((await obtenerPerfil(A1))?.profesor_asignado_id).toBe(C1);
      // GOZS-1766 (ADR-008 §2.6): la membresía la opera el head coach; el apoyo (COACH) no.
      await expect(
        como("authenticated", C2_APOYO, `UPDATE public.perfiles SET estado_membresia = 'VENCIDA' WHERE id = $1`, [A1]),
      ).rejects.toMatchObject({ code: "42501" });
      expect((await obtenerPerfil(A1))?.estado_membresia).toBe("ACTIVA");
      const r = await como("authenticated", ADMIN, `UPDATE public.perfiles SET estado_membresia = 'VENCIDA' WHERE id = $1`, [A1]);
      expect(r.affectedRows).toBe(1);
      await db.query(`UPDATE public.perfiles SET estado_membresia = 'ACTIVA' WHERE id = $1`, [A1]);
    });
  });

  describe("6. RPCs de marcas y ranking de Funcional (20261125140000)", () => {
    const COACH_AJENO = "00000000-0000-0000-0000-00000000c0a1";
    const A3 = "00000000-0000-0000-0000-0000000000a3";
    const FIRMA_REGISTRAR =
      "public.registrar_marca_funcional(uuid,uuid,numeric,integer,date,uuid,numeric,text)";
    const FIRMA_RANKING = "public.obtener_ranking_funcional_alumno(uuid)";
    const CLASE_NO_FUNCIONAL_ID = "88888888-8888-4888-8888-888888888899";

    const registrar = (
      rol: Rol,
      sub: string | null,
      alumno: string,
      extra: { peso?: number; reps?: number; fecha?: string; clase?: string | null; pc?: number | null; sexo?: string | null } = {},
    ) =>
      como(
        rol,
        sub,
        `SELECT public.registrar_marca_funcional($1, $2, $3, $4, ${extra.fecha ?? "CURRENT_DATE"}, $5, $6, $7)`,
        [alumno, EJERCICIO_1, extra.peso ?? 80, extra.reps ?? 5, extra.clase ?? null, extra.pc ?? null, extra.sexo ?? null],
      );

    beforeAll(async () => {
      await db.exec(`
        INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES
          ('${COACH_AJENO}', 'ajeno@test.local', '{"rol":"ENTRENADOR"}'),
          ('${A3}', 'tercero.privado@test.local', '{"rol":"ALUMNO"}');
        INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia) VALUES
          ('${COACH_AJENO}', 'ajeno@test.local', 'Coach Ajeno', 'ENTRENADOR', 'ACTIVA'),
          ('${A3}', 'tercero.privado@test.local', 'Tercero Largo Apellido', 'ALUMNO', 'ACTIVA')
        ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, nombre_completo = EXCLUDED.nombre_completo;
        INSERT INTO public.alumno_actividades (alumno_id, actividad, pase_libre) VALUES
          ('${A1}', 'FUNCIONAL', true),
          ('${A3}', 'FUNCIONAL', true)
        ON CONFLICT DO NOTHING;
        INSERT INTO public.clases (id, actividad, inicio, duracion_minutos, capacidad, estado)
        VALUES ('${CLASE_NO_FUNCIONAL_ID}', 'BOXEO', now() - interval '1 day', 60, 10, 'PROGRAMADA');
      `);
      // Datos de ranking: marca de A3 con peso corporal, cargada por admin.
      await registrar("authenticated", ADMIN, A3, { peso: 100, reps: 3, pc: 70, sexo: "M" });
    });

    it("catálogo: SECURITY DEFINER, search_path fijo y EXECUTE revocado a PUBLIC/anon", async () => {
      for (const firma of [FIRMA_REGISTRAR, FIRMA_RANKING]) {
        const res = await db.query<{
          secdef: boolean;
          cfg: string[] | null;
          anon: boolean;
          authenticated: boolean;
          publico: boolean;
        }>(
          `SELECT p.prosecdef AS secdef, p.proconfig AS cfg,
                  has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
                  has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated,
                  (p.proacl IS NULL OR EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0)) AS publico
           FROM pg_proc p WHERE p.oid = to_regprocedure($1)`,
          [firma],
        );
        const fila = res.rows[0]!;
        expect(fila.secdef).toBe(true);
        expect(fila.cfg).toContain("search_path=public, pg_temp");
        expect(fila.anon).toBe(false);
        expect(fila.publico).toBe(false);
        expect(fila.authenticated).toBe(true);
      }
    });

    describe("registrar_marca_funcional: autorización", () => {
      it("anon es rechazado (42501)", async () => {
        await expect(registrar("anon", null, A1)).rejects.toMatchObject({ code: "42501" });
      });

      it("alumno no puede registrar sobre sí mismo ni sobre otro alumno (42501)", async () => {
        await expect(registrar("authenticated", A1, A1)).rejects.toMatchObject({ code: "42501" });
        await expect(registrar("authenticated", A1, A2)).rejects.toMatchObject({ code: "42501" });
      });

      it("coach sin vínculo con el alumno es rechazado (42501)", async () => {
        await expect(registrar("authenticated", COACH_AJENO, A1)).rejects.toMatchObject({ code: "42501" });
      });

      it("coach asignado sí puede, pero no sobre un alumno ajeno (42501)", async () => {
        const ok = await registrar("authenticated", C1, A1);
        expect(ok.rows).toHaveLength(1);
        await expect(registrar("authenticated", C1, A2)).rejects.toMatchObject({ code: "42501" });
      });

      it("entrenador de apoyo (profesor_apoyo_id) está autorizado por es_entrenador_de y puede registrar", async () => {
        // Comportamiento vigente: es_entrenador_de incluye al apoyo; la marca no es dato financiero.
        const res = await registrar("authenticated", C2_APOYO, A1, { peso: 82 });
        expect(res.rows).toHaveLength(1);
      });
    });

    describe("registrar_marca_funcional: validaciones de integridad (22023)", () => {
      it("alumno sin actividad FUNCIONAL", async () => {
        await expect(registrar("authenticated", ADMIN, A2)).rejects.toMatchObject({ code: "22023" });
      });

      it("peso_kg fuera de (0, 1000]", async () => {
        for (const peso of [0, -5, 1001]) {
          await expect(registrar("authenticated", C1, A1, { peso })).rejects.toMatchObject({ code: "22023" });
        }
      });

      it("reps fuera de [1, 100]", async () => {
        for (const reps of [0, 101]) {
          await expect(registrar("authenticated", C1, A1, { reps })).rejects.toMatchObject({ code: "22023" });
        }
      });

      it("fecha futura", async () => {
        await expect(
          registrar("authenticated", C1, A1, { fecha: "CURRENT_DATE + 1" }),
        ).rejects.toMatchObject({ code: "22023" });
      });

      it("peso_corporal_kg fuera de [20, 500]", async () => {
        for (const pc of [19, 501]) {
          await expect(registrar("authenticated", C1, A1, { pc })).rejects.toMatchObject({ code: "22023" });
        }
      });

      it("sexo distinto de M/F", async () => {
        await expect(registrar("authenticated", C1, A1, { sexo: "X" })).rejects.toMatchObject({ code: "22023" });
      });

      it("clase inexistente o no-FUNCIONAL", async () => {
        for (const clase of ["99999999-9999-4999-8999-999999999999", CLASE_NO_FUNCIONAL_ID]) {
          await expect(registrar("authenticated", C1, A1, { clase })).rejects.toMatchObject({ code: "22023" });
        }
      });
    });

    describe("obtener_ranking_funcional_alumno", () => {
      const EJERCICIO_2 = "11111111-1111-4111-8111-111111111102";

      const ranking = (rol: Rol, sub: string | null, ejercicioId: string | null = null) =>
        como<Record<string, unknown>>(
          rol,
          sub,
          `SELECT * FROM public.obtener_ranking_funcional_alumno($1::uuid)`,
          [ejercicioId],
        );

      beforeAll(async () => {
        await db.exec(`
          INSERT INTO public.ejercicios (id, nombre) VALUES
            ('${EJERCICIO_2}', 'Peso Muerto Test')
          ON CONFLICT (id) DO NOTHING;
        `);
        // Marca propia de A1 en EJERCICIO_1 con peso corporal/sexo (ratio 84/80 = 1.05, detrás de A3 100/70 = 1.43).
        await registrar("authenticated", C1, A1, { peso: 84, reps: 5, pc: 80, sexo: "M" });
        // Segunda marca de A3 en EJERCICIO_2 para verificar el filtro por p_ejercicio_id.
        await como(
          "authenticated",
          ADMIN,
          `SELECT public.registrar_marca_funcional($1, $2, $3, $4, CURRENT_DATE, NULL, NULL, NULL)`,
          [A3, EJERCICIO_2, 120, 2],
        );
      });

      it("anon es rechazado (42501)", async () => {
        await expect(ranking("anon", null)).rejects.toMatchObject({ code: "42501" });
      });

      it("alumno sin actividad FUNCIONAL es rechazado (42501)", async () => {
        await expect(ranking("authenticated", A2)).rejects.toMatchObject({ code: "42501" });
      });

      it("alumno con FUNCIONAL solo recibe columnas públicas, sin PII ni peso corporal crudo", async () => {
        const res = await ranking("authenticated", A1);
        expect(res.rows.length).toBeGreaterThan(0);
        const columnas = [
          "ejercicio_id", "es_usuario_actual", "nombre_corto", "sexo", "peso_kg", "reps", "fecha", "ratio", "posicion",
        ];
        for (const fila of res.rows) {
          expect(Object.keys(fila).sort()).toEqual([...columnas].sort());
        }
        const ajena = res.rows.find((f) => f.es_usuario_actual === false);
        expect(ajena?.nombre_corto).toBe("Tercero A.");
        const serializado = JSON.stringify(res.rows);
        for (const privado of ["tercero.privado", "@test.local", "Apellido", "peso_corporal"]) {
          expect(serializado).not.toContain(privado);
        }
      });

      it("enmascara peso_kg y reps en filas ajenas, preserva la fila propia y respeta filtro por p_ejercicio_id", async () => {
        const todas = await ranking("authenticated", A1, null);
        const filtradasEj1 = await ranking("authenticated", A1, EJERCICIO_1);
        const filtradasEj2 = await ranking("authenticated", A1, EJERCICIO_2);

        expect(todas.rows).toHaveLength(3);
        expect(new Set(todas.rows.map((f) => f.ejercicio_id))).toEqual(new Set([EJERCICIO_1, EJERCICIO_2]));

        expect(filtradasEj1.rows).toHaveLength(2);
        expect(filtradasEj1.rows.every((f) => f.ejercicio_id === EJERCICIO_1)).toBe(true);

        for (const rows of [todas.rows, filtradasEj1.rows]) {
          const ajenas = rows.filter((f) => f.es_usuario_actual === false);
          expect(ajenas.length).toBeGreaterThan(0);
          for (const fila of ajenas) {
            expect(fila.peso_kg).toBeNull();
            expect(fila.reps).toBeNull();
            expect(fila.nombre_corto).toBe("Tercero A.");
            expect(fila.sexo).toBe("M");
            expect(Number(fila.ratio)).toBeGreaterThan(0);
            expect(Number(fila.posicion)).toBe(1);
          }

          const propia = rows.find((f) => f.es_usuario_actual === true);
          expect(propia).toBeDefined();
          expect(propia!.ejercicio_id).toBe(EJERCICIO_1);
          expect(propia!.peso_kg).not.toBeNull();
          expect(Number(propia!.peso_kg)).toBe(84);
          expect(propia!.reps).toBe(5);
          expect(propia!.nombre_corto).toBe("Alumno U.");
          expect(propia!.sexo).toBe("M");
          expect(Number(propia!.ratio)).toBe(1.05);
          expect(Number(propia!.posicion)).toBe(2);

          const ej1 = rows.filter((f) => f.ejercicio_id === EJERCICIO_1);
          expect(ej1).toHaveLength(2);
          expect(ej1[0]).toMatchObject({ es_usuario_actual: false, nombre_corto: "Tercero A.", sexo: "M", peso_kg: null, reps: null });
          expect(Number(ej1[0]!.ratio)).toBe(1.43);
          expect(Number(ej1[0]!.posicion)).toBe(1);
          expect(ej1[1]).toMatchObject({ es_usuario_actual: true, nombre_corto: "Alumno U.", sexo: "M", reps: 5 });
          expect(Number(ej1[1]!.peso_kg)).toBe(84);
          expect(Number(ej1[1]!.ratio)).toBe(1.05);
          expect(Number(ej1[1]!.posicion)).toBe(2);
          expect(Number(ej1[0]!.posicion)).toBeLessThan(Number(ej1[1]!.posicion));
          expect(Number(ej1[0]!.ratio)).toBeGreaterThan(Number(ej1[1]!.ratio));
        }

        expect(filtradasEj2.rows).toHaveLength(1);
        expect(filtradasEj2.rows[0]).toMatchObject({
          ejercicio_id: EJERCICIO_2,
          es_usuario_actual: false,
          nombre_corto: "Tercero A.",
          sexo: "M",
          peso_kg: null,
          reps: null,
        });
        expect(Number(filtradasEj2.rows[0]!.ratio)).toBe(1.71);
        expect(Number(filtradasEj2.rows[0]!.posicion)).toBe(1);
      });

      it("ENTRENADOR y ADMIN acceden al ranking sin error, sin exponer peso_kg/reps ni PII y manteniendo el orden", async () => {
        for (const actor of [C1, ADMIN]) {
          const res = await ranking("authenticated", actor, null);
          expect(res.rows).toHaveLength(3);

          for (const fila of res.rows) {
            expect(fila.es_usuario_actual).toBe(false);
            expect(fila.peso_kg).toBeNull();
            expect(fila.reps).toBeNull();
            expect(fila.nombre_corto).toBeTruthy();
            expect(fila.sexo).toBe("M");
            expect(Number(fila.ratio)).toBeGreaterThan(0);
            expect(Number(fila.posicion)).toBeGreaterThanOrEqual(1);
          }

          const ej1 = res.rows.filter((f) => f.ejercicio_id === EJERCICIO_1);
          expect(ej1).toHaveLength(2);
          expect(ej1[0]!.nombre_corto).toBe("Tercero A.");
          expect(Number(ej1[0]!.posicion)).toBe(1);
          expect(Number(ej1[0]!.ratio)).toBe(1.43);
          expect(ej1[1]!.nombre_corto).toBe("Alumno U.");
          expect(Number(ej1[1]!.posicion)).toBe(2);
          expect(Number(ej1[1]!.ratio)).toBe(1.05);
          expect(Number(ej1[0]!.posicion)).toBeLessThan(Number(ej1[1]!.posicion));
          expect(Number(ej1[0]!.ratio)).toBeGreaterThan(Number(ej1[1]!.ratio));

          const serializado = JSON.stringify(res.rows);
          for (const privado of ["tercero.privado", "alumno1@test.local", "@test.local", "Apellido", "Uno", "peso_corporal"]) {
            expect(serializado).not.toContain(privado);
          }
        }
      });
    });
  });

  describe("7. Catálogo de ejercicios (usa_barra) y ejercicios_en_rutina: integridad RLS (G1/G2)", () => {
    const C_AJENO = "00000000-0000-0000-0000-0000000877c9";
    const EJ_CATALOGO_ID = "11111111-1111-4111-8111-000000087701";
    const PLAN_C1_A1_ID = "33333333-3333-4333-8333-000000087701";
    const DIA_C1_A1_ID = "33333333-3333-4333-8333-000000087702";
    const EJR_C1_A1_ID = "33333333-3333-4333-8333-000000087703";

    beforeAll(async () => {
      await db.exec(`
        INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES
          ('${C_AJENO}', 'coach.ajeno877@test.local', '{"rol":"ENTRENADOR"}')
        ON CONFLICT (id) DO NOTHING;

        INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia) VALUES
          ('${C_AJENO}', 'coach.ajeno877@test.local', 'Coach Ajeno 877', 'ENTRENADOR', 'ACTIVA')
        ON CONFLICT (id) DO UPDATE SET
          rol = EXCLUDED.rol,
          estado_membresia = EXCLUDED.estado_membresia;

        INSERT INTO public.ejercicios (id, nombre, url_video, musculos_principales, usa_barra) VALUES
          ('${EJ_CATALOGO_ID}', 'Ejercicio Catálogo 877', 'vid-original-877', ARRAY['Piernas'], false)
        ON CONFLICT (id) DO UPDATE SET
          nombre = EXCLUDED.nombre,
          url_video = EXCLUDED.url_video,
          usa_barra = EXCLUDED.usa_barra;

        INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre, estado, tipo) VALUES
          ('${PLAN_C1_A1_ID}', '${C1}', '${A1}', 'Plan Privado C1-A1 877', 'ACTIVO', 'DE_ALUMNO')
        ON CONFLICT (id) DO NOTHING;

        INSERT INTO public.dias_rutina (id, plan_id, nombre, orden) VALUES
          ('${DIA_C1_A1_ID}', '${PLAN_C1_A1_ID}', 'Día 1 C1-A1', 1)
        ON CONFLICT (id) DO NOTHING;

        INSERT INTO public.ejercicios_en_rutina (id, dia_id, ejercicio_id, orden, series, repeticiones) VALUES
          ('${EJR_C1_A1_ID}', '${DIA_C1_A1_ID}', '${EJ_CATALOGO_ID}', 1, 4, '10')
        ON CONFLICT (id) DO NOTHING;
      `);
    });

    it("anon es rechazado (42501) en SELECT/INSERT/UPDATE/DELETE sobre ejercicios y ejercicios_en_rutina, y ejercicios_alternativas está podada", async () => {
      // public.ejercicios_alternativas fue podada en 20261123100000_podar_tablas_muertas.sql (sin superficie de ataque)
      const alt = await db.query<{ rel: string | null }>(
        `SELECT to_regclass('public.ejercicios_alternativas')::text AS rel`,
      );
      expect(alt.rows[0]?.rel).toBeNull();

      // Confirmar RLS habilitado y cero privilegios para anon en ejercicios y ejercicios_en_rutina
      const meta = await db.query<{
        relname: string;
        rls: boolean;
        sel: boolean;
        ins: boolean;
        upd: boolean;
        del: boolean;
      }>(
        `SELECT c.relname,
                c.relrowsecurity AS rls,
                has_table_privilege('anon', c.oid, 'SELECT') AS sel,
                has_table_privilege('anon', c.oid, 'INSERT') AS ins,
                has_table_privilege('anon', c.oid, 'UPDATE') AS upd,
                has_table_privilege('anon', c.oid, 'DELETE') AS del
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relname IN ('ejercicios', 'ejercicios_en_rutina')
         ORDER BY c.relname`,
      );
      expect(meta.rows).toHaveLength(2);
      for (const row of meta.rows) {
        expect(row.rls, `RLS en ${row.relname}`).toBe(true);
        expect(row.sel, `SELECT anon en ${row.relname}`).toBe(false);
        expect(row.ins, `INSERT anon en ${row.relname}`).toBe(false);
        expect(row.upd, `UPDATE anon en ${row.relname}`).toBe(false);
        expect(row.del, `DELETE anon en ${row.relname}`).toBe(false);
      }

      // public.ejercicios: SELECT, INSERT, UPDATE y DELETE como anon -> 42501
      await expect(
        como("anon", null, `SELECT id, usa_barra FROM public.ejercicios LIMIT 1`),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(
        como("anon", null, `INSERT INTO public.ejercicios (nombre, usa_barra) VALUES ('Anon Hack', true)`),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(
        como("anon", null, `UPDATE public.ejercicios SET usa_barra = true WHERE id = $1`, [EJ_CATALOGO_ID]),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(
        como("anon", null, `DELETE FROM public.ejercicios WHERE id = $1`, [EJ_CATALOGO_ID]),
      ).rejects.toMatchObject({ code: "42501" });

      // public.ejercicios_en_rutina: SELECT, INSERT, UPDATE y DELETE como anon -> 42501
      await expect(
        como("anon", null, `SELECT id FROM public.ejercicios_en_rutina LIMIT 1`),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(
        como(
          "anon",
          null,
          `INSERT INTO public.ejercicios_en_rutina (dia_id, ejercicio_id, orden, series, repeticiones)
           VALUES ($1, $2, 99, 3, '10')`,
          [DIA_C1_A1_ID, EJ_CATALOGO_ID],
        ),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(
        como("anon", null, `UPDATE public.ejercicios_en_rutina SET series = 99 WHERE id = $1`, [EJR_C1_A1_ID]),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(
        como("anon", null, `DELETE FROM public.ejercicios_en_rutina WHERE id = $1`, [EJR_C1_A1_ID]),
      ).rejects.toMatchObject({ code: "42501" });
    });

    it("ALUMNO puede leer el catálogo public.ejercicios pero no puede crear, modificar (usa_barra/nombre/url_video) ni borrar ejercicios ni ejercicios_en_rutina", async () => {
      // Lectura permitida del catálogo maestro
      const lectura = await como<{ id: string; nombre: string; usa_barra: boolean }>(
        "authenticated",
        A1,
        `SELECT id, nombre, usa_barra FROM public.ejercicios WHERE id = $1`,
        [EJ_CATALOGO_ID],
      );
      expect(lectura.rows).toEqual([
        { id: EJ_CATALOGO_ID, nombre: "Ejercicio Catálogo 877", usa_barra: false },
      ]);

      // INSERT en public.ejercicios rechazado por WITH CHECK (42501)
      await expect(
        como("authenticated", A1, `INSERT INTO public.ejercicios (nombre, usa_barra) VALUES ('Alumno Hack 877', true)`),
      ).rejects.toMatchObject({ code: "42501" });

      // UPDATE en public.ejercicios (usa_barra, nombre, url_video) bloqueado por USING (0 filas) y estado intacto
      const updUsaBarra = await como(
        "authenticated",
        A1,
        `UPDATE public.ejercicios SET usa_barra = true WHERE id = $1`,
        [EJ_CATALOGO_ID],
      );
      expect(updUsaBarra.affectedRows).toBe(0);

      const updMeta = await como(
        "authenticated",
        A1,
        `UPDATE public.ejercicios SET nombre = 'Hackeado', url_video = 'evil-vid' WHERE id = $1`,
        [EJ_CATALOGO_ID],
      );
      expect(updMeta.affectedRows).toBe(0);

      // DELETE en public.ejercicios bloqueado por USING (0 filas)
      const delEj = await como(
        "authenticated",
        A1,
        `DELETE FROM public.ejercicios WHERE id = $1`,
        [EJ_CATALOGO_ID],
      );
      expect(delEj.affectedRows).toBe(0);

      // Confirmar integridad intacta del registro del catálogo
      const estadoEj = await db.query<{ nombre: string; url_video: string | null; usa_barra: boolean }>(
        `SELECT nombre, url_video, usa_barra FROM public.ejercicios WHERE id = $1`,
        [EJ_CATALOGO_ID],
      );
      expect(estadoEj.rows).toEqual([
        { nombre: "Ejercicio Catálogo 877", url_video: "vid-original-877", usa_barra: false },
      ]);

      // En ejercicios_en_rutina: A1 lee su propia rutina, A2 no la ve, y A1 no puede INSERT/UPDATE/DELETE
      const propio = await como<{ id: string }>(
        "authenticated",
        A1,
        `SELECT id FROM public.ejercicios_en_rutina WHERE id = $1`,
        [EJR_C1_A1_ID],
      );
      expect(propio.rows).toHaveLength(1);

      const ajeno = await como<{ id: string }>(
        "authenticated",
        A2,
        `SELECT id FROM public.ejercicios_en_rutina WHERE id = $1`,
        [EJR_C1_A1_ID],
      );
      expect(ajeno.rows).toHaveLength(0);

      await expect(
        como(
          "authenticated",
          A1,
          `INSERT INTO public.ejercicios_en_rutina (dia_id, ejercicio_id, orden, series, repeticiones)
           VALUES ($1, $2, 99, 5, '5')`,
          [DIA_C1_A1_ID, EJ_CATALOGO_ID],
        ),
      ).rejects.toMatchObject({ code: "42501" });

      const updRutina = await como(
        "authenticated",
        A1,
        `UPDATE public.ejercicios_en_rutina SET series = 99, repeticiones = '99' WHERE id = $1`,
        [EJR_C1_A1_ID],
      );
      expect(updRutina.affectedRows).toBe(0);

      const delRutina = await como(
        "authenticated",
        A1,
        `DELETE FROM public.ejercicios_en_rutina WHERE id = $1`,
        [EJR_C1_A1_ID],
      );
      expect(delRutina.affectedRows).toBe(0);

      const estadoRutina = await db.query<{ series: number; repeticiones: string }>(
        `SELECT series, repeticiones FROM public.ejercicios_en_rutina WHERE id = $1`,
        [EJR_C1_A1_ID],
      );
      expect(estadoRutina.rows).toEqual([{ series: 4, repeticiones: "10" }]);
    });

    it("ENTRENADOR sin vínculo no puede leer ni mutar (INSERT/UPDATE/DELETE) ejercicios_en_rutina de otro entrenador/alumno", async () => {
      const selAjeno = await como<{ id: string }>(
        "authenticated",
        C_AJENO,
        `SELECT id FROM public.ejercicios_en_rutina WHERE id = $1`,
        [EJR_C1_A1_ID],
      );
      expect(selAjeno.rows).toHaveLength(0);

      await expect(
        como(
          "authenticated",
          C_AJENO,
          `INSERT INTO public.ejercicios_en_rutina (dia_id, ejercicio_id, orden, series, repeticiones)
           VALUES ($1, $2, 99, 5, '5')`,
          [DIA_C1_A1_ID, EJ_CATALOGO_ID],
        ),
      ).rejects.toMatchObject({ code: "42501" });

      const updAjeno = await como(
        "authenticated",
        C_AJENO,
        `UPDATE public.ejercicios_en_rutina SET series = 88, repeticiones = '88' WHERE id = $1`,
        [EJR_C1_A1_ID],
      );
      expect(updAjeno.affectedRows).toBe(0);

      const delAjeno = await como(
        "authenticated",
        C_AJENO,
        `DELETE FROM public.ejercicios_en_rutina WHERE id = $1`,
        [EJR_C1_A1_ID],
      );
      expect(delAjeno.affectedRows).toBe(0);

      // Estado intacto
      const estado = await db.query<{ series: number; repeticiones: string }>(
        `SELECT series, repeticiones FROM public.ejercicios_en_rutina WHERE id = $1`,
        [EJR_C1_A1_ID],
      );
      expect(estado.rows).toEqual([{ series: 4, repeticiones: "10" }]);

      // Control positivo: el entrenador dueño/asignado (C1) sí puede leer, insertar, actualizar y borrar en su plan
      const insertPropio = await como<{ id: string }>(
        "authenticated",
        C1,
        `INSERT INTO public.ejercicios_en_rutina (dia_id, ejercicio_id, orden, series, repeticiones)
         VALUES ($1, $2, 2, 3, '12')
         RETURNING id`,
        [DIA_C1_A1_ID, EJ_CATALOGO_ID],
      );
      expect(insertPropio.rows).toHaveLength(1);
      const nuevoEjdId = insertPropio.rows[0]!.id;

      const updPropio = await como(
        "authenticated",
        C1,
        `UPDATE public.ejercicios_en_rutina SET series = 5 WHERE id = $1`,
        [nuevoEjdId],
      );
      expect(updPropio.affectedRows).toBe(1);

      const delPropio = await como(
        "authenticated",
        C1,
        `DELETE FROM public.ejercicios_en_rutina WHERE id = $1`,
        [nuevoEjdId],
      );
      expect(delPropio.affectedRows).toBe(1);
    });

    it("ENTRENADOR y ADMIN sí pueden crear y actualizar usa_barra en public.ejercicios", async () => {
      const casos = [
        { rolNombre: "ENTRENADOR", sub: C1, nombre: "Ejercicio Coach Barra 877", inicial: true, actualizado: false },
        { rolNombre: "ADMIN", sub: ADMIN, nombre: "Ejercicio Admin Barra 877", inicial: false, actualizado: true },
      ];

      for (const caso of casos) {
        const creado = await como<{ id: string; usa_barra: boolean }>(
          "authenticated",
          caso.sub,
          // GOZS-1521: el entrenador solo crea ejercicios propios (creado_por = auth.uid()).
          `INSERT INTO public.ejercicios (nombre, musculos_principales, usa_barra, creado_por)
           VALUES ($1, ARRAY['Pecho'], $2, $3)
           RETURNING id, usa_barra`,
          [caso.nombre, caso.inicial, caso.sub],
        );
        expect(creado.rows, `INSERT ${caso.rolNombre}`).toHaveLength(1);
        expect(creado.rows[0]!.usa_barra).toBe(caso.inicial);
        const ejId = creado.rows[0]!.id;

        const actualizado = await como<{ usa_barra: boolean }>(
          "authenticated",
          caso.sub,
          `UPDATE public.ejercicios SET usa_barra = $2 WHERE id = $1 RETURNING usa_barra`,
          [ejId, caso.actualizado],
        );
        expect(actualizado.affectedRows, `UPDATE ${caso.rolNombre}`).toBe(1);
        expect(actualizado.rows[0]!.usa_barra).toBe(caso.actualizado);

        const borrado = await como(
          "authenticated",
          caso.sub,
          `DELETE FROM public.ejercicios WHERE id = $1`,
          [ejId],
        );
        expect(borrado.affectedRows, `DELETE ${caso.rolNombre}`).toBe(1);
      }
    });
  });

  describe("8. Ola C (20261126180000): reclamar_push_pendientes, push_cola, v_prs y registro_sesiones.estado (G1/G2)", () => {
    const EJ_OLA_C_ID = "11111111-1111-4111-8111-000000088901";
    const EJ_OLA_C_MARCA_ID = "11111111-1111-4111-8111-000000088902";
    const SES_A1_COMP_ID = "66666666-6666-4666-8666-000000088901";
    const SES_A1_CURSO_ID = "66666666-6666-4666-8666-000000088902";
    const SES_A2_COMP_ID = "66666666-6666-4666-8666-000000088903";
    const SES_A2_CURSO_ID = "66666666-6666-4666-8666-000000088904";
    const SES_A1_CLASE_ID = "66666666-6666-4666-8666-000000088905";
    const SES_ADMIN_A1_ID = "66666666-6666-4666-8666-000000088906";
    const SES_A1_FLOW_ID = "66666666-6666-4666-8666-000000088907";
    const SES_A1_CLAIM_1_ID = "66666666-6666-4666-8666-000000088908";
    const SES_A1_CLAIM_2_ID = "66666666-6666-4666-8666-000000088909";

    const TRIGGER_FNS_OLA_C = [
      "calcular_volumen_sesion",
      "recalcular_volumen_sesion_stmt_ins",
      "recalcular_volumen_sesion_stmt_upd",
      "recalcular_volumen_sesion_stmt_del",
      "fn_actualizar_ultimo_entreno",
      "fn_notificar_sesion_completada",
    ] as const;

    beforeAll(async () => {
      await db.exec(`
        INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES
          ('${C2_APOYO}', 'apoyo@test.local', '{"rol":"ENTRENADOR"}')
        ON CONFLICT (id) DO NOTHING;

        INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia) VALUES
          ('${C2_APOYO}', 'apoyo@test.local', 'Coach Apoyo', 'ENTRENADOR', 'ACTIVA')
        ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol;

        UPDATE public.perfiles
        SET profesor_asignado_id = '${C1}',
            profesor_apoyo_id = '${C2_APOYO}',
            apoyo_acceso_financiero = false
        WHERE id = '${A1}';

        UPDATE public.perfiles
        SET profesor_asignado_id = NULL,
            profesor_apoyo_id = NULL
        WHERE id = '${A2}';

        INSERT INTO public.ejercicios (id, nombre, musculos_principales) VALUES
          ('${EJ_OLA_C_ID}', 'Peso Muerto Ola C 889', ARRAY['Espalda']),
          ('${EJ_OLA_C_MARCA_ID}', 'Clean Ola C 889', ARRAY['Piernas'])
        ON CONFLICT (id) DO NOTHING;

        INSERT INTO public.registro_sesiones (id, alumno_id, estado, finalizada_at, duracion_minutos) VALUES
          ('${SES_A1_COMP_ID}', '${A1}', 'COMPLETADA', now(), 45),
          ('${SES_A1_CURSO_ID}', '${A1}', 'EN_CURSO', NULL, 20),
          ('${SES_A2_COMP_ID}', '${A2}', 'COMPLETADA', now(), 50),
          ('${SES_A2_CURSO_ID}', '${A2}', 'EN_CURSO', NULL, 15)
        ON CONFLICT (id) DO NOTHING;

        INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada, set_type) VALUES
          ('${SES_A1_COMP_ID}', '${EJ_OLA_C_ID}', 1, 100, 5, true, 'NORMAL'),
          ('${SES_A1_CURSO_ID}', '${EJ_OLA_C_ID}', 1, 180, 5, true, 'NORMAL'),
          ('${SES_A2_COMP_ID}', '${EJ_OLA_C_ID}', 1, 140, 5, true, 'NORMAL'),
          ('${SES_A2_CURSO_ID}', '${EJ_OLA_C_ID}', 1, 200, 5, true, 'NORMAL')
        ON CONFLICT (sesion_id, ejercicio_id, numero_serie) DO NOTHING;
      `);
    });

    it("public.reclamar_push_pendientes(INT) rechaza con 42501 a anon, A1, C1, C2_APOYO y ADMIN, y solo service_role puede reclamar respetando FOR UPDATE SKIP LOCKED", async () => {
      const meta = await db.query<{
        proconfig: string[] | null;
        def: string;
        pub_exec: boolean;
        anon_exec: boolean;
        auth_exec: boolean;
        srv_exec: boolean;
      }>(`
        SELECT p.proconfig,
               pg_get_functiondef(p.oid) AS def,
               has_function_privilege('public', p.oid, 'EXECUTE') AS pub_exec,
               has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
               has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec,
               has_function_privilege('service_role', p.oid, 'EXECUTE') AS srv_exec
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname = 'reclamar_push_pendientes'
      `);
      expect(meta.rows).toHaveLength(1);
      expect(meta.rows[0]!.proconfig).toContain("search_path=public, pg_temp");
      expect(meta.rows[0]!.def).toMatch(/FOR UPDATE SKIP LOCKED/i);
      expect(meta.rows[0]!.pub_exec).toBe(false);
      expect(meta.rows[0]!.anon_exec).toBe(false);
      expect(meta.rows[0]!.auth_exec).toBe(false);
      expect(meta.rows[0]!.srv_exec).toBe(true);

      const bloqueados: Array<[string, Rol, string | null]> = [
        ["anon", "anon", null],
        ["A1", "authenticated", A1],
        ["C1", "authenticated", C1],
        ["C2_APOYO", "authenticated", C2_APOYO],
        ["ADMIN", "authenticated", ADMIN],
      ];
      for (const [etiqueta, rol, sub] of bloqueados) {
        await expect(
          como(rol, sub, `SELECT * FROM public.reclamar_push_pendientes(10)`),
          `reclamar_push_pendientes como ${etiqueta}`,
        ).rejects.toMatchObject({ code: "42501" });
      }

      // Aislar pendientes previos de otros seeds y crear 2 sesiones completadas por A1 para probar reclamo en lote.
      await db.exec(`UPDATE public.push_cola SET enviado_at = now() WHERE enviado_at IS NULL`);

      await como(
        "authenticated",
        A1,
        `INSERT INTO public.registro_sesiones (id, alumno_id, estado, finalizada_at)
         VALUES ($1, $2, 'COMPLETADA', now())`,
        [SES_A1_CLAIM_1_ID, A1],
      );
      await como(
        "authenticated",
        A1,
        `INSERT INTO public.registro_sesiones (id, alumno_id, estado, finalizada_at)
         VALUES ($1, $2, 'COMPLETADA', now())`,
        [SES_A1_CLAIM_2_ID, A1],
      );

      // service_role reclama respetando límite y retornando exactamente (id, destinatario_id, tipo)
      const lote1 = await como<{ id: string; destinatario_id: string; tipo: string }>(
        "service_role",
        null,
        `SELECT * FROM public.reclamar_push_pendientes(1)`,
      );
      expect(lote1.rows).toHaveLength(1);
      expect(Object.keys(lote1.rows[0]!).sort()).toEqual(["cierre_automatico", "destinatario_id", "id", "tipo"]); // GOZS-1075
      expect(lote1.rows[0]!.destinatario_id).toBe(C1);
      expect(lote1.rows[0]!.tipo).toBe("SESION_COMPLETADA");

      const lote2 = await como<{ id: string; destinatario_id: string; tipo: string }>(
        "service_role",
        null,
        `SELECT * FROM public.reclamar_push_pendientes(10)`,
      );
      expect(lote2.rows).toHaveLength(1);
      expect(lote2.rows[0]!.id).not.toBe(lote1.rows[0]!.id);
      expect(lote2.rows[0]!.destinatario_id).toBe(C1);
      expect(lote2.rows[0]!.tipo).toBe("SESION_COMPLETADA");

      // Un tercer reclamo no re-entrega filas ya marcadas como enviadas
      const lote3 = await como<{ id: string; destinatario_id: string; tipo: string }>(
        "service_role",
        null,
        `SELECT * FROM public.reclamar_push_pendientes(10)`,
      );
      expect(lote3.rows).toHaveLength(0);
    });

    it("public.push_cola bloquea SELECT/INSERT/UPDATE/DELETE directos para anon y authenticated (A1, C1, C2_APOYO, ADMIN)", async () => {
      // Confirmar RLS habilitado y 0 políticas abiertas en push_cola
      const rlsMeta = await db.query<{ rls: boolean; politicas: number }>(`
        SELECT c.relrowsecurity AS rls,
               (SELECT count(*)::int FROM pg_policies pol
                WHERE pol.schemaname = 'public' AND pol.tablename = 'push_cola'
                  AND pol.roles <> '{org_definer}') AS politicas -- GOZS-1765: solo la del dueño de las RPC
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname = 'push_cola'
      `);
      expect(rlsMeta.rows[0]).toEqual({ rls: true, politicas: 0 });
      const soloDefiner = await db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM pg_policies WHERE schemaname = 'public' AND tablename = 'push_cola'`,
      );
      expect(soloDefiner.rows[0]!.n).toBe(1);

      const filaExistente = await db.query<{ id: string; enviado_at: string | null }>(
        `SELECT id::text, enviado_at::text FROM public.push_cola LIMIT 1`,
      );
      expect(filaExistente.rows).toHaveLength(1);
      const pushId = filaExistente.rows[0]!.id;

      // anon recibe 42501 en SELECT/INSERT/UPDATE/DELETE
      expect(await contarOCodigoPermiso("anon", null, "push_cola")).toBe("42501");
      await expect(
        como(
          "anon",
          null,
          `INSERT INTO public.push_cola (destinatario_id, tipo, sesion_id) VALUES ($1, 'SESION_COMPLETADA', $2)`,
          [C1, SES_A1_COMP_ID],
        ),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(
        como("anon", null, `UPDATE public.push_cola SET enviado_at = NULL WHERE id = $1`, [pushId]),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(
        como("anon", null, `DELETE FROM public.push_cola WHERE id = $1`, [pushId]),
      ).rejects.toMatchObject({ code: "42501" });

      // authenticated (A1, C1, C2_APOYO, ADMIN): SELECT devuelve 0 (o 42501), INSERT -> 42501, UPDATE/DELETE -> 0 filas (o 42501)
      for (const [etiqueta, sub] of [
        ["A1", A1],
        ["C1", C1],
        ["C2_APOYO", C2_APOYO],
        ["ADMIN", ADMIN],
      ] as const) {
        const lectura = await contarOCodigoPermiso("authenticated", sub, "push_cola");
        expect(lectura === 0 || lectura === "42501", `SELECT push_cola como ${etiqueta}`).toBe(true);

        await expect(
          como(
            "authenticated",
            sub,
            `INSERT INTO public.push_cola (destinatario_id, tipo, sesion_id) VALUES ($1, 'SESION_COMPLETADA', $2)`,
            [C1, SES_A1_COMP_ID],
          ),
          `INSERT push_cola como ${etiqueta}`,
        ).rejects.toMatchObject({ code: "42501" });

        // Sin privilegios de tabla: 42501 (o 0 filas si solo rigiera RLS)
        for (const sql of [
          `UPDATE public.push_cola SET enviado_at = NULL WHERE id = $1`,
          `DELETE FROM public.push_cola WHERE id = $1`,
        ]) {
          const res = await como("authenticated", sub, sql, [pushId]).then(
            (r) => r.affectedRows,
            (e: { code?: string }) => e.code,
          );
          expect(res === 0 || res === "42501", `${sql.split(" ")[0]} push_cola como ${etiqueta}`).toBe(true);
        }
      }

      // Confirmar que la fila testigo sigue intacta
      const post = await db.query<{ id: string }>(
        `SELECT id::text FROM public.push_cola WHERE id = $1`,
        [pushId],
      );
      expect(post.rows).toHaveLength(1);
    });

    it("fn_notificar_sesion_completada encola exactamente 1 push al profesor_asignado_id (C1), nunca a C2_APOYO, sin duplicar y sin push espurio para coach/clase_id", async () => {
      // 1) A1 inicia sesión EN_CURSO (sin push)
      await como(
        "authenticated",
        A1,
        `INSERT INTO public.registro_sesiones (id, alumno_id, estado, clase_id, duracion_minutos)
         VALUES ($1, $2, 'EN_CURSO', NULL, 30)`,
        [SES_A1_FLOW_ID, A1],
      );
      const antes = await db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM public.push_cola WHERE sesion_id = $1`,
        [SES_A1_FLOW_ID],
      );
      expect(antes.rows[0]!.n).toBe(0);

      // 2) A1 finaliza su propia sesión (COMPLETADA, clase_id IS NULL) -> exactamente 1 fila para C1, 0 para C2_APOYO
      await como(
        "authenticated",
        A1,
        `UPDATE public.registro_sesiones SET estado = 'COMPLETADA', finalizada_at = now() WHERE id = $1`,
        [SES_A1_FLOW_ID],
      );
      const filasFlow = await db.query<{ destinatario_id: string; tipo: string; sesion_id: string }>(
        `SELECT destinatario_id::text, tipo, sesion_id::text FROM public.push_cola WHERE sesion_id = $1`,
        [SES_A1_FLOW_ID],
      );
      expect(filasFlow.rows).toEqual([
        { destinatario_id: C1, tipo: "SESION_COMPLETADA", sesion_id: SES_A1_FLOW_ID },
      ]);

      const paraC2 = await db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM public.push_cola WHERE sesion_id = $1 AND destinatario_id = $2`,
        [SES_A1_FLOW_ID, C2_APOYO],
      );
      expect(paraC2.rows[0]!.n).toBe(0);

      // 3) Actualizar la sesión sin cambiar estado (ni re-marcar COMPLETADA) no duplica el push
      await como(
        "authenticated",
        A1,
        `UPDATE public.registro_sesiones SET duracion_minutos = 55, estado = 'COMPLETADA' WHERE id = $1`,
        [SES_A1_FLOW_ID],
      );
      const trasUpdate = await db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM public.push_cola WHERE sesion_id = $1`,
        [SES_A1_FLOW_ID],
      );
      expect(trasUpdate.rows[0]!.n).toBe(1);

      // 4) Cuando C1 registra una marca/sesión para A1 (auth.uid() <> alumno_id), sin y con clase_id -> 0 push espurio
      const marcaSinClase = await como<{ id: string }>(
        "authenticated",
        C1,
        `SELECT public.registrar_marca_funcional($1, $2, 110, 5, DATE '2026-11-26', NULL) AS id`,
        [A1, EJ_OLA_C_MARCA_ID],
      );
      const marcaConClase = await como<{ id: string }>(
        "authenticated",
        C1,
        `SELECT public.registrar_marca_funcional($1, $2, 115, 3, DATE '2026-11-26', $3) AS id`,
        [A1, EJ_OLA_C_MARCA_ID, CLASE_ID],
      );

      // También cuando ADMIN inserta directamente una sesión para A1 (auth.uid() <> alumno_id)
      await como(
        "authenticated",
        ADMIN,
        `INSERT INTO public.registro_sesiones (id, alumno_id, estado, finalizada_at, clase_id)
         VALUES ($1, $2, 'COMPLETADA', now(), NULL)`,
        [SES_ADMIN_A1_ID, A1],
      );

      // Y cuando A1 inserta una sesión con clase_id IS NOT NULL
      await como(
        "authenticated",
        A1,
        `INSERT INTO public.registro_sesiones (id, alumno_id, estado, finalizada_at, clase_id)
         VALUES ($1, $2, 'COMPLETADA', now(), $3)`,
        [SES_A1_CLASE_ID, A1, CLASE_ID],
      );

      const espurios = await db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM public.push_cola
         WHERE sesion_id = ANY($1::uuid[])`,
        [[marcaSinClase.rows[0]!.id, marcaConClase.rows[0]!.id, SES_ADMIN_A1_ID, SES_A1_CLASE_ID]],
      );
      expect(espurios.rows[0]!.n).toBe(0);
    });

    it("ningún rol no privilegiado (anon, authenticated) puede invocar directamente las 6 funciones trigger de Ola C", async () => {
      const fns = await db.query<{
        proname: string;
        secdef: boolean;
        proconfig: string[] | null;
        pub_exec: boolean;
        anon_exec: boolean;
        auth_exec: boolean;
      }>(
        `SELECT p.proname,
                p.prosecdef AS secdef,
                p.proconfig,
                has_function_privilege('public', p.oid, 'EXECUTE') AS pub_exec,
                has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
                has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec
         FROM pg_proc p
         JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public' AND p.proname = ANY($1::text[])
         ORDER BY p.proname`,
        [[...TRIGGER_FNS_OLA_C]],
      );
      expect(fns.rows).toHaveLength(TRIGGER_FNS_OLA_C.length);
      for (const fn of fns.rows) {
        expect(fn.secdef, `SECURITY DEFINER en ${fn.proname}`).toBe(true);
        expect(fn.proconfig, `search_path en ${fn.proname}`).toContain("search_path=public, pg_temp");
        expect(fn.pub_exec, `EXECUTE PUBLIC en ${fn.proname}`).toBe(false);
        expect(fn.anon_exec, `EXECUTE anon en ${fn.proname}`).toBe(false);
        expect(fn.auth_exec, `EXECUTE authenticated en ${fn.proname}`).toBe(false);
      }

      // Intento de invocación directa por SQL: rechazado (0A000 / 42501) para anon y authenticated
      const actores: Array<[string, Rol, string | null]> = [
        ["anon", "anon", null],
        ["A1", "authenticated", A1],
        ["C1", "authenticated", C1],
        ["C2_APOYO", "authenticated", C2_APOYO],
        ["ADMIN", "authenticated", ADMIN],
      ];
      for (const fnName of TRIGGER_FNS_OLA_C) {
        for (const [etiqueta, rol, sub] of actores) {
          let errCode: string | undefined;
          try {
            await como(rol, sub, `SELECT public.${fnName}()`);
          } catch (err) {
            errCode = typeof err === "object" && err !== null && "code" in err ? String(err.code) : undefined;
          }
          expect(
            errCode === "42501" || errCode === "0A000",
            `invocación directa ${fnName}() como ${etiqueta} devolvió ${errCode ?? "sin error"}`,
          ).toBe(true);
        }
      }
    });

    it("public.v_prs (security_invoker = true) rechaza a anon (42501) y aísla PRs COMPLETADA para A1 y C1", async () => {
      const vistaMeta = await db.query<{
        reloptions: string[] | null;
        anon_sel: boolean;
        auth_sel: boolean;
        srv_sel: boolean;
      }>(`
        SELECT c.reloptions,
               has_table_privilege('anon', c.oid, 'SELECT') AS anon_sel,
               has_table_privilege('authenticated', c.oid, 'SELECT') AS auth_sel,
               has_table_privilege('service_role', c.oid, 'SELECT') AS srv_sel
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname = 'v_prs'
      `);
      expect(vistaMeta.rows).toHaveLength(1);
      expect(vistaMeta.rows[0]!.reloptions).toContain("security_invoker=true");
      expect(vistaMeta.rows[0]!.anon_sel).toBe(false);
      expect(vistaMeta.rows[0]!.auth_sel).toBe(true);
      expect(vistaMeta.rows[0]!.srv_sel).toBe(true);

      // anon recibe 42501 en SELECT * FROM public.v_prs
      await expect(como("anon", null, `SELECT * FROM public.v_prs`)).rejects.toMatchObject({ code: "42501" });

      // A1 ve solo sus propios PRs de sesiones COMPLETADA (ni EN_CURSO propia de 180 kg ni filas de A2)
      const prsA1Ej = await como<{ alumno_id: string; peso_kg: number }>(
        "authenticated",
        A1,
        `SELECT alumno_id::text, peso_kg::float8 AS peso_kg
         FROM public.v_prs
         WHERE ejercicio_id = $1`,
        [EJ_OLA_C_ID],
      );
      expect(prsA1Ej.rows).toEqual([{ alumno_id: A1, peso_kg: 100 }]);

      const prsA1DeA2 = await como<{ alumno_id: string }>(
        "authenticated",
        A1,
        `SELECT alumno_id::text FROM public.v_prs WHERE alumno_id = $1`,
        [A2],
      );
      expect(prsA1DeA2.rows).toHaveLength(0);

      const prsA1Ajenos = await como<{ alumno_id: string }>(
        "authenticated",
        A1,
        `SELECT alumno_id::text FROM public.v_prs WHERE alumno_id <> auth.uid()`,
      );
      expect(prsA1Ajenos.rows).toHaveLength(0);

      // C1 ve PRs COMPLETADA de su alumno asignado A1 (100 kg, no 180 kg EN_CURSO) y 0 filas de A2 no asignado
      const prsC1Ej = await como<{ alumno_id: string; peso_kg: number }>(
        "authenticated",
        C1,
        `SELECT alumno_id::text, peso_kg::float8 AS peso_kg
         FROM public.v_prs
         WHERE ejercicio_id = $1`,
        [EJ_OLA_C_ID],
      );
      expect(prsC1Ej.rows).toEqual([{ alumno_id: A1, peso_kg: 100 }]);

      const prsC1DeA2 = await como<{ alumno_id: string }>(
        "authenticated",
        C1,
        `SELECT alumno_id::text FROM public.v_prs WHERE alumno_id = $1`,
        [A2],
      );
      expect(prsC1DeA2.rows).toHaveLength(0);
    });

    it("aislamiento de registro_sesiones.estado / finalizada_at, perfiles.ultimo_entreno_at y CHECK de estado (23514)", async () => {
      const marcaOriginal = "2025-01-15T10:00:00.000Z";
      await db.query(`UPDATE public.perfiles SET ultimo_entreno_at = $1::timestamptz WHERE id = $2`, [
        marcaOriginal,
        A2,
      ]);

      // A1 intenta modificar estado y finalizada_at de la sesión EN_CURSO de A2 -> 0 filas afectadas
      const updAjena = await como(
        "authenticated",
        A1,
        `UPDATE public.registro_sesiones
         SET estado = 'COMPLETADA', finalizada_at = now()
         WHERE id = $1`,
        [SES_A2_CURSO_ID],
      );
      expect(updAjena.affectedRows).toBe(0);

      // A1 intenta insertar una sesión para A2 -> 42501
      await expect(
        como(
          "authenticated",
          A1,
          `INSERT INTO public.registro_sesiones (alumno_id, estado, finalizada_at)
           VALUES ($1, 'COMPLETADA', now())`,
          [A2],
        ),
      ).rejects.toMatchObject({ code: "42501" });

      // A1 intenta alterar directamente perfiles.ultimo_entreno_at de A2 -> 0 filas (o 42501)
      let updPerfilA2Afectadas = 0;
      try {
        const res = await como(
          "authenticated",
          A1,
          `UPDATE public.perfiles SET ultimo_entreno_at = now() WHERE id = $1`,
          [A2],
        );
        updPerfilA2Afectadas = res.affectedRows ?? 0;
      } catch (err) {
        expect(err).toMatchObject({ code: "42501" });
      }
      expect(updPerfilA2Afectadas).toBe(0);

      // Verificar que sesión y ultimo_entreno_at de A2 permanecen intactos
      const estadoSesA2 = await db.query<{ estado: string; finalizada_at: string | null }>(
        `SELECT estado, finalizada_at::text FROM public.registro_sesiones WHERE id = $1`,
        [SES_A2_CURSO_ID],
      );
      expect(estadoSesA2.rows).toEqual([{ estado: "EN_CURSO", finalizada_at: null }]);

      const ultimoA2 = await db.query<{ ultimo_entreno_at: Date | string }>(
        `SELECT ultimo_entreno_at FROM public.perfiles WHERE id = $1`,
        [A2],
      );
      expect(new Date(ultimoA2.rows[0]!.ultimo_entreno_at).toISOString()).toBe(marcaOriginal);

      // Estado inválido ('CANCELADA') rechazado por CHECK constraint (23514) en INSERT y UPDATE
      await expect(
        como(
          "authenticated",
          A1,
          `INSERT INTO public.registro_sesiones (alumno_id, estado) VALUES ($1, 'CANCELADA')`,
          [A1],
        ),
      ).rejects.toMatchObject({ code: "23514" });

      await expect(
        como(
          "authenticated",
          A1,
          `UPDATE public.registro_sesiones SET estado = 'CANCELADA' WHERE id = $1`,
          [SES_A1_CURSO_ID],
        ),
      ).rejects.toMatchObject({ code: "23514" });
    });
  });

  describe("9. Agenda/Reservas, KPIs de negocio, RPCs financieras/staff y logros_racha (G1/G2/S-7)", () => {
    const LOGRO_A2_ID = "99999999-9999-4999-8999-000000091102";

    async function codigoDe(promesa: Promise<unknown>): Promise<string> {
      try {
        await promesa;
        return "OK";
      } catch (err) {
        return typeof err === "object" && err !== null && "code" in err ? String(err.code) : "ERR";
      }
    }

    const LLAMADAS_STAFF: Array<[string, string]> = [
      [
        "crear_clases_agenda",
        `SELECT * FROM public.crear_clases_agenda('FUNCIONAL', now() + interval '1 day', 60, 10, false, NULL::smallint[], NULL::time, NULL::date, NULL::date, NULL::int)`,
      ],
      ["reactivar_clase", `SELECT * FROM public.reactivar_clase('${CLASE_ID}')`],
      ["eliminar_clase_vacia", `SELECT * FROM public.eliminar_clase_vacia('${CLASE_ID}')`],
      ["anotar_alumno_coach", `SELECT * FROM public.anotar_alumno_coach('${CLASE_ID}', '${A2}', false)`],
      ["quitar_reserva_coach", `SELECT * FROM public.quitar_reserva_coach('${RESERVA_A2_ID}')`],
      ["obtener_kpis_negocio", `SELECT * FROM public.obtener_kpis_negocio(CURRENT_DATE - 30, CURRENT_DATE)`],
      ["listar_entrenadores_staff", `SELECT * FROM public.listar_entrenadores_staff()`],
      ["restaurar_filas_respaldo", `SELECT public.restaurar_filas_respaldo('logros_racha', '[]'::jsonb)`],
      [
        "renovar_contratacion",
        `SELECT * FROM public.renovar_contratacion('${CONTR_A2_ID}', 1, 'EFECTIVO', 'idem-911-renovar')`,
      ],
      [
        "extender_contratacion_excepcional",
        `SELECT * FROM public.extender_contratacion_excepcional('${CONTR_A2_ID}', CURRENT_DATE + 90, 'motivo de prueba')`,
      ],
      [
        "asignar_suscripcion_y_cobro",
        `SELECT * FROM public.asignar_suscripcion_y_cobro(p_alumno_id => '${A2}', p_plan_id => '${MEMBRESIA_ID}')`,
      ],
    ];

    beforeAll(async () => {
      await db.exec(`
        INSERT INTO public.logros_racha (id, alumno_id, numero_ciclo, tipo)
        VALUES ('${LOGRO_A2_ID}', '${A2}', 1, 'diamante')
        ON CONFLICT (id) DO NOTHING;
      `);
    });

    it("anon es rechazado con 42501 en todas las RPCs de agenda, KPIs, staff y respaldo, y en reservar_clase", async () => {
      for (const [nombre, sql] of LLAMADAS_STAFF) {
        expect(await codigoDe(como("anon", null, sql)), `anon → ${nombre}`).toBe("42501");
      }
      expect(
        await codigoDe(como("anon", null, `SELECT * FROM public.reservar_clase('${CLASE_ID}')`)),
        "anon → reservar_clase",
      ).toBe("42501");
    });

    it("anon no lee ni escribe clases, reservas ni logros_racha (42501)", async () => {
      for (const tabla of ["clases", "reservas", "logros_racha"]) {
        expect(await codigoDe(como("anon", null, `SELECT * FROM public.${tabla}`)), `anon SELECT ${tabla}`).toBe("42501");
      }
      expect(
        await codigoDe(
          como("anon", null, `INSERT INTO public.reservas (clase_id, alumno_id, estado) VALUES ('${CLASE_ID}', '${A1}', 'ANOTADO')`),
        ),
      ).toBe("42501");
      expect(
        await codigoDe(como("anon", null, `INSERT INTO public.logros_racha (alumno_id, numero_ciclo) VALUES ('${A1}', 9)`)),
      ).toBe("42501");
      expect(
        await codigoDe(
          como("anon", null, `INSERT INTO public.clases (actividad, inicio, duracion_minutos, capacidad) VALUES ('FUNCIONAL', now(), 60, 5)`),
        ),
      ).toBe("42501");
    });

    it("ALUMNO (A1) es rechazado en todas las RPCs de staff/financieras y no altera datos de A2", async () => {
      const antesReservas = await contarComo("authenticated", ADMIN, "reservas");
      const estrictas = [
        "obtener_kpis_negocio",
        "listar_entrenadores_staff",
        "restaurar_filas_respaldo",
        "crear_clases_agenda",
        "anotar_alumno_coach",
        "quitar_reserva_coach",
      ];
      for (const [nombre, sql] of LLAMADAS_STAFF) {
        const codigo = await codigoDe(como("authenticated", A1, sql));
        expect(codigo, `A1 → ${nombre}`).not.toBe("OK");
        if (estrictas.includes(nombre)) {
          expect(codigo, `A1 → ${nombre}`).toBe("42501");
        }
      }
      expect(await contarComo("authenticated", ADMIN, "reservas")).toBe(antesReservas);
      expect(await contarComo("authenticated", ADMIN, "contrataciones", `id = '${CONTR_A2_ID}' AND fecha_fin = CURRENT_DATE + 20`)).toBe(1);
    });

    it("ALUMNO (A1) solo ve sus reservas y no puede insertar/modificar/borrar las de A2", async () => {
      expect(await contarComo("authenticated", A1, "reservas", `alumno_id = '${A2}'`)).toBe(0);
      expect(await contarComo("authenticated", A1, "reservas", `alumno_id = '${A1}'`)).toBeGreaterThanOrEqual(1);
      expect(
        await codigoDe(
          como("authenticated", A1, `INSERT INTO public.reservas (clase_id, alumno_id, estado) VALUES ('${CLASE_ID}', '${A2}', 'ANOTADO')`),
        ),
      ).toBe("42501");
      for (const sql of [
        `UPDATE public.reservas SET estado = 'CANCELADO' WHERE id = '${RESERVA_A2_ID}'`,
        `DELETE FROM public.reservas WHERE id = '${RESERVA_A2_ID}'`,
      ]) {
        try {
          const res = await como("authenticated", A1, sql);
          expect(res.affectedRows ?? 0).toBe(0);
        } catch (err) {
          expect(err).toMatchObject({ code: "42501" });
        }
      }
      const estado = await db.query<{ estado: string }>(`SELECT estado FROM public.reservas WHERE id = $1`, [RESERVA_A2_ID]);
      expect(estado.rows).toEqual([{ estado: "ANOTADO" }]);
    });

    it("logros_racha: A1 no ve, no inserta, no modifica ni borra los logros de A2; el dueño y ADMIN sí leen", async () => {
      expect(await contarComo("authenticated", A1, "logros_racha", `alumno_id = '${A2}'`)).toBe(0);
      expect(await contarComo("authenticated", A2, "logros_racha", `alumno_id = '${A2}'`)).toBe(1);
      expect(await contarComo("authenticated", ADMIN, "logros_racha", `alumno_id = '${A2}'`)).toBe(1);
      expect(
        await codigoDe(
          como("authenticated", A1, `INSERT INTO public.logros_racha (alumno_id, numero_ciclo) VALUES ('${A2}', 7)`),
        ),
      ).toBe("42501");
      for (const sql of [
        `UPDATE public.logros_racha SET numero_ciclo = 99 WHERE id = '${LOGRO_A2_ID}'`,
        `DELETE FROM public.logros_racha WHERE id = '${LOGRO_A2_ID}'`,
      ]) {
        try {
          const res = await como("authenticated", A1, sql);
          expect(res.affectedRows ?? 0).toBe(0);
        } catch (err) {
          expect(err).toMatchObject({ code: "42501" });
        }
      }
      const fila = await db.query<{ numero_ciclo: number }>(`SELECT numero_ciclo FROM public.logros_racha WHERE id = $1`, [LOGRO_A2_ID]);
      expect(fila.rows).toEqual([{ numero_ciclo: 1 }]);
    });

    it("obtener_kpis_negocio: ENTRENADOR sin permiso financiero recibe NULL en todos los campos monetarios; con permiso, lo mismo que el ADMIN", async () => {
      const sql = `SELECT * FROM public.obtener_kpis_negocio(CURRENT_DATE - 30, CURRENT_DATE)`;
      const campos = [
        "ingresos",
        "ingresos_6m",
        "ingresos_periodo_anterior",
        "cobranza_esperada",
        "cobranza_pendiente_monto",
        "ingresos_presencial",
        "ingresos_online",
        "cobranza_vencida_monto",
        "cobranza_por_vencer_monto",
      ];
      // GOZS-1412: C2_APOYO no tiene permiso financiero; C1 sí (lo habilitó el ADMIN en el seed).
      const sinPermiso = await como<Record<string, unknown>>("authenticated", C2_APOYO, sql);
      expect(sinPermiso.rows).toHaveLength(1);
      for (const c of campos) {
        expect(sinPermiso.rows[0]![c], `C2_APOYO ${c}`).toBeNull();
      }
      const admin = await como<Record<string, unknown>>("authenticated", ADMIN, sql);
      expect(admin.rows).toHaveLength(1);
      for (const c of campos) {
        expect(admin.rows[0]![c], `ADMIN ${c}`).not.toBeNull();
      }
      const conPermiso = await como<Record<string, unknown>>("authenticated", C1, sql);
      for (const c of campos) {
        expect(conPermiso.rows[0]![c], `C1 ${c}`).toEqual(admin.rows[0]![c]);
      }
    });

    it("listar_entrenadores_staff: staff solo ve id y nombre_completo; ALUMNO y anon rechazados", async () => {
      for (const sub of [C1, ADMIN]) {
        const res = await como<Record<string, unknown>>("authenticated", sub, `SELECT * FROM public.listar_entrenadores_staff()`);
        expect(res.rows.length).toBeGreaterThanOrEqual(2);
        for (const fila of res.rows) {
          expect(Object.keys(fila).sort()).toEqual(["id", "nombre_completo", "rol"]);
        }
        expect(res.rows.map((f) => f.id)).not.toContain(A1);
      }
      expect(await codigoDe(como("authenticated", A1, `SELECT * FROM public.listar_entrenadores_staff()`))).toBe("42501");
      expect(await codigoDe(como("anon", null, `SELECT * FROM public.listar_entrenadores_staff()`))).toBe("42501");
    });
  });

  describe("10. Onboarding/Perfil, Clases fijas, Quick-Swap, Finanzas/Precios, Push/Jobs y Chat cross-tenant (G1/G2/S-7)", () => {
    const C_AJENO10 = "00000000-0000-0000-0000-0000000916c9";
    const EJ_ORIGINAL_ID = "11111111-1111-4111-8111-000000091601";
    const EJ_SUSTITUTO_ID = "11111111-1111-4111-8111-000000091602";
    const PLAN10_ID = "33333333-3333-4333-8333-000000091601";
    const DIA10_ID = "33333333-3333-4333-8333-000000091602";
    const EJR10_ID = "33333333-3333-4333-8333-000000091603";
    const HORARIO_ID = "88888888-8888-4888-8888-000000091601";
    const FIJA_A2_ID = "88888888-8888-4888-8888-000000091602";
    const CLASE10_ID = "88888888-8888-4888-8888-000000091603";
    const RESERVA10_A1_ID = "88888888-8888-4888-8888-000000091611";
    const RESERVA10_A2_ID = "88888888-8888-4888-8888-000000091612";
    const COBRO10_A1_ID = "55555555-5555-4555-8555-000000091601";
    const COBRO10_A2_ID = "55555555-5555-4555-8555-000000091602";
    const PUSH_A2_ID = "99999999-9999-4999-8999-000000091601";

    async function codigo(promesa: Promise<unknown>): Promise<string> {
      try {
        await promesa;
        return "OK";
      } catch (err) {
        return typeof err === "object" && err !== null && "code" in err ? String(err.code) : "ERR";
      }
    }

    /** Escritura sin efecto: 42501 o 0 filas afectadas. */
    async function sinEfecto(promesa: Promise<{ affectedRows?: number }>): Promise<void> {
      try {
        const res = await promesa;
        expect(res.affectedRows ?? 0).toBe(0);
      } catch (err) {
        expect(err).toMatchObject({ code: "42501" });
      }
    }

    async function jsonDe(rol: Rol, sub: string | null, sql: string, params: unknown[] = []) {
      const res = await como<{ r: Record<string, unknown> }>(rol, sub, sql, params);
      return res.rows[0]!.r;
    }

    beforeAll(async () => {
      await db.exec(`
        INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES
          ('${C_AJENO10}', 'coach.ajeno916@test.local', '{"rol":"ENTRENADOR"}')
        ON CONFLICT (id) DO NOTHING;
        INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia) VALUES
          ('${C_AJENO10}', 'coach.ajeno916@test.local', 'Coach Ajeno 916', 'ENTRENADOR', 'ACTIVA')
        ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol;

        INSERT INTO public.alumno_cuestionario_inicial (alumno_id, objetivo_principal)
        VALUES ('${A2}', 'objetivo privado A2')
        ON CONFLICT (alumno_id) DO NOTHING;

        INSERT INTO public.clases_horario (id, actividad, dia_semana, hora_inicio, duracion_minutos, capacidad, activo)
        VALUES ('${HORARIO_ID}', 'FUNCIONAL', 1, '10:00', 60, 10, true)
        ON CONFLICT (id) DO NOTHING;
        INSERT INTO public.clases_fijas (id, alumno_id, horario_id)
        VALUES ('${FIJA_A2_ID}', '${A2}', '${HORARIO_ID}')
        ON CONFLICT (id) DO NOTHING;

        INSERT INTO public.ejercicios (id, nombre) VALUES
          ('${EJ_ORIGINAL_ID}', 'Ejercicio Original 916'),
          ('${EJ_SUSTITUTO_ID}', 'Ejercicio Sustituto 916')
        ON CONFLICT (id) DO NOTHING;
        INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre, estado, tipo)
        VALUES ('${PLAN10_ID}', '${C1}', '${A1}', 'Plan Quick-Swap 916', 'BORRADOR', 'DE_ALUMNO')
        ON CONFLICT (id) DO NOTHING;
        INSERT INTO public.dias_rutina (id, plan_id, nombre, orden)
        VALUES ('${DIA10_ID}', '${PLAN10_ID}', 'Día 1 916', 1)
        ON CONFLICT (id) DO NOTHING;
        INSERT INTO public.ejercicios_en_rutina (id, dia_id, ejercicio_id, orden, series, repeticiones)
        VALUES ('${EJR10_ID}', '${DIA10_ID}', '${EJ_ORIGINAL_ID}', 1, 3, '10')
        ON CONFLICT (id) DO NOTHING;

        INSERT INTO public.clases (id, actividad, inicio, duracion_minutos, capacidad, estado)
        VALUES ('${CLASE10_ID}', 'FUNCIONAL', now() - interval '1 hour', 60, 12, 'PROGRAMADA')
        ON CONFLICT (id) DO NOTHING;
        INSERT INTO public.reservas (id, clase_id, alumno_id, estado) VALUES
          ('${RESERVA10_A1_ID}', '${CLASE10_ID}', '${A1}', 'ANOTADO'),
          ('${RESERVA10_A2_ID}', '${CLASE10_ID}', '${A2}', 'ANOTADO')
        ON CONFLICT (id) DO NOTHING;

        INSERT INTO public.cobros (id, contratacion_id, alumno_id, periodo, monto, fecha_vencimiento) VALUES
          ('${COBRO10_A1_ID}', '${CONTR_A1_ID}', '${A1}', (date_trunc('month', CURRENT_DATE) + interval '2 months')::date, 1000, CURRENT_DATE + 60),
          ('${COBRO10_A2_ID}', '${CONTR_A2_ID}', '${A2}', (date_trunc('month', CURRENT_DATE) + interval '2 months')::date, 2000, CURRENT_DATE + 60)
        ON CONFLICT (id) DO NOTHING;

        INSERT INTO public.push_suscripciones (id, usuario_id, endpoint, p256dh, auth)
        VALUES ('${PUSH_A2_ID}', '${A2}', 'https://push.test/a2-916', 'p256dh-a2', 'auth-a2')
        ON CONFLICT (id) DO NOTHING;
      `);
    });

    describe("Onboarding y perfil del alumno", () => {
      it("completar_onboarding_alumno: anon y sesión sin sub → 42501; A1 solo marca su propio perfil", async () => {
        const sql = `SELECT public.completar_onboarding_alumno() AS r`;
        expect(await codigo(como("anon", null, sql))).toBe("42501");
        expect(await codigo(como("authenticated", null, sql))).toBe("42501");
        const antesA2 = await db.query<{ o: boolean }>(`SELECT onboarding_completado AS o FROM public.perfiles WHERE id = $1`, [A2]);
        await como("authenticated", A1, sql);
        const a1 = await db.query<{ o: boolean }>(`SELECT onboarding_completado AS o FROM public.perfiles WHERE id = $1`, [A1]);
        const despuesA2 = await db.query<{ o: boolean }>(`SELECT onboarding_completado AS o FROM public.perfiles WHERE id = $1`, [A2]);
        expect(a1.rows[0]!.o).toBe(true);
        expect(despuesA2.rows[0]!.o).toBe(antesA2.rows[0]!.o);
      });

      it("alumno_cuestionario_inicial: aislamiento por alumno, entrenador no asignado y escrituras ajenas", async () => {
        expect(await contarOCodigoPermiso("anon", null, "alumno_cuestionario_inicial")).toSatisfy(
          (v: number | string) => v === "42501" || v === 0,
        );
        expect(await contarComo("authenticated", A1, "alumno_cuestionario_inicial", `alumno_id = '${A2}'`)).toBe(0);
        expect(await contarComo("authenticated", C1, "alumno_cuestionario_inicial", `alumno_id = '${A2}'`)).toBe(0);
        expect(await contarComo("authenticated", C_AJENO10, "alumno_cuestionario_inicial", `alumno_id = '${A2}'`)).toBe(0);
        expect(await contarComo("authenticated", A2, "alumno_cuestionario_inicial", `alumno_id = '${A2}'`)).toBe(1);
        expect(await contarComo("authenticated", ADMIN, "alumno_cuestionario_inicial", `alumno_id = '${A2}'`)).toBe(1);

        expect(
          await codigo(como("authenticated", A1, `INSERT INTO public.alumno_cuestionario_inicial (alumno_id, objetivo_principal) VALUES ($1, 'x')`, [A2])),
        ).toBe("42501");
        await sinEfecto(
          como("authenticated", A1, `UPDATE public.alumno_cuestionario_inicial SET objetivo_principal = 'hack' WHERE alumno_id = $1`, [A2]),
        );
        await sinEfecto(como("authenticated", A2, `DELETE FROM public.alumno_cuestionario_inicial WHERE alumno_id = $1`, [A2]));
        await sinEfecto(como("authenticated", C1, `DELETE FROM public.alumno_cuestionario_inicial WHERE alumno_id = $1`, [A2]));
        const fila = await db.query<{ objetivo_principal: string }>(
          `SELECT objetivo_principal FROM public.alumno_cuestionario_inicial WHERE alumno_id = $1`,
          [A2],
        );
        expect(fila.rows).toEqual([{ objetivo_principal: "objetivo privado A2" }]);
      });

      it("actualizar_peso_sexo_alumno / actualizar_perfil_alumno podadas (20261122070000): no existen ni son invocables", async () => {
        for (const firma of [
          "public.actualizar_peso_sexo_alumno(uuid, numeric, text)",
          "public.actualizar_perfil_alumno(uuid, numeric, text)",
        ]) {
          expect(await existeFuncion(firma), firma).toBe(false);
        }
        const antes = await db.query<{ peso: string | null }>(`SELECT peso_corporal_kg::text AS peso FROM public.perfiles WHERE id = $1`, [A2]);
        for (const fn of ["actualizar_peso_sexo_alumno", "actualizar_perfil_alumno"]) {
          const sql = `SELECT public.${fn}('${A2}'::uuid, 70::numeric, 'M'::text) AS r`;
          for (const [rol, sub] of [["anon", null], ["authenticated", A1], ["authenticated", C1], ["authenticated", ADMIN]] as const) {
            expect(["42883", "42501"], `${rol}/${sub} → ${fn}`).toContain(await codigo(como(rol, sub, sql)));
          }
        }
        const despues = await db.query<{ peso: string | null }>(`SELECT peso_corporal_kg::text AS peso FROM public.perfiles WHERE id = $1`, [A2]);
        expect(despues.rows[0]!.peso).toBe(antes.rows[0]!.peso);
      });
    });

    describe("Clases fijas y gestión de clases/reservas", () => {
      it("clases_fijas: anon rechazado, aislamiento entre alumnos y escritura directa bloqueada", async () => {
        expect(await codigo(como("anon", null, `SELECT * FROM public.clases_fijas`))).toBe("42501");
        expect(await contarComo("authenticated", A1, "clases_fijas", `alumno_id = '${A2}'`)).toBe(0);
        expect(await contarComo("authenticated", A2, "clases_fijas", `alumno_id = '${A2}'`)).toBe(1);
        expect(await contarComo("authenticated", C1, "clases_fijas", `alumno_id = '${A2}'`)).toBe(1);
        for (const sub of [A1, A2, C1, ADMIN]) {
          expect(
            await codigo(como("authenticated", sub, `INSERT INTO public.clases_fijas (alumno_id, horario_id) VALUES ($1, $2)`, [A1, HORARIO_ID])),
            `INSERT directo ${sub}`,
          ).toBe("42501");
          expect(await codigo(como("authenticated", sub, `DELETE FROM public.clases_fijas WHERE id = $1`, [FIJA_A2_ID])), `DELETE directo ${sub}`).toBe("42501");
          expect(await codigo(como("authenticated", sub, `UPDATE public.clases_fijas SET alumno_id = $2 WHERE id = $1`, [FIJA_A2_ID, A1])), `UPDATE directo ${sub}`).toBe("42501");
        }
        expect(await contarComo("authenticated", ADMIN, "clases_fijas", `id = '${FIJA_A2_ID}' AND alumno_id = '${A2}'`)).toBe(1);
      });

      it("asignar_clase_fija / quitar_clase_fija: anon, alumno ajeno y coach no asignado → 42501; coach asignado y ADMIN autorizados", async () => {
        const asignarA2 = `SELECT public.asignar_clase_fija($1, $2) AS r`;
        const quitarA2 = `SELECT public.quitar_clase_fija($1) AS r`;
        expect(await codigo(como("anon", null, asignarA2, [HORARIO_ID, A2]))).toBe("42501");
        expect(await codigo(como("anon", null, quitarA2, [FIJA_A2_ID]))).toBe("42501");
        for (const sub of [A1, C1, C_AJENO10]) {
          expect(await codigo(como("authenticated", sub, asignarA2, [HORARIO_ID, A2])), `asignar ${sub} → A2`).toBe("42501");
          expect(await codigo(como("authenticated", sub, quitarA2, [FIJA_A2_ID])), `quitar ${sub} → fija A2`).toBe("42501");
        }
        expect(await contarComo("authenticated", ADMIN, "clases_fijas", `id = '${FIJA_A2_ID}'`)).toBe(1);

        // ADMIN supera la autorización (el rechazo es de negocio: ya es fija).
        expect(await codigo(como("authenticated", ADMIN, asignarA2, [HORARIO_ID, A2]))).toBe("GZ008");

        // Coach asignado a A1: alta y baja sobre su alumno.
        const alta = await como<{ r: string }>("authenticated", C1, `SELECT public.asignar_clase_fija($1, $2) AS r`, [HORARIO_ID, A1]);
        const fijaA1 = alta.rows[0]!.r;
        expect(await codigo(como("authenticated", A2, quitarA2, [fijaA1]))).toBe("42501");
        expect(await codigo(como("authenticated", C_AJENO10, quitarA2, [fijaA1]))).toBe("42501");
        expect(await codigo(como("authenticated", C1, quitarA2, [fijaA1]))).toBe("OK");
      });

      it("marcar_ausente: anon, alumno y coach que no es profesor de la clase → 42501; reserva intacta", async () => {
        const sql = `SELECT * FROM public.marcar_ausente($1)`;
        expect(await codigo(como("anon", null, sql, [RESERVA10_A2_ID]))).toBe("42501");
        for (const sub of [A1, A2, C1, C_AJENO10]) {
          expect(await codigo(como("authenticated", sub, sql, [RESERVA10_A2_ID])), `marcar_ausente ${sub}`).toBe("42501");
        }
        const estado = await db.query<{ estado: string }>(`SELECT estado FROM public.reservas WHERE id = $1`, [RESERVA10_A2_ID]);
        expect(estado.rows).toEqual([{ estado: "ANOTADO" }]);
      });

      it("cancelar_reserva: solo la reserva propia (ajena = P0002); anon 42501; reserva ajena intacta", async () => {
        const sql = `SELECT * FROM public.cancelar_reserva($1)`;
        expect(await codigo(como("anon", null, sql, [RESERVA10_A2_ID]))).toBe("42501");
        for (const sub of [A1, C1, ADMIN, C_AJENO10]) {
          expect(await codigo(como("authenticated", sub, sql, [RESERVA10_A2_ID])), `cancelar_reserva ${sub}`).toBe("P0002");
        }
        const estado = await db.query<{ estado: string }>(`SELECT estado FROM public.reservas WHERE id = $1`, [RESERVA10_A2_ID]);
        expect(estado.rows).toEqual([{ estado: "ANOTADO" }]);
      });

      it("cancelar_clase / cancelar_clase_con_aviso: anon, alumno y coach ajeno a la clase → 42501; clase intacta", async () => {
        const llamadas = [
          `SELECT * FROM public.cancelar_clase('${CLASE10_ID}', 'atk')`,
          `SELECT * FROM public.cancelar_clase_con_aviso('${CLASE10_ID}', 'atk', false)`,
        ];
        for (const sql of llamadas) {
          expect(await codigo(como("anon", null, sql)), `anon → ${sql}`).toBe("42501");
          for (const sub of [A1, A2, C1, C_AJENO10]) {
            expect(await codigo(como("authenticated", sub, sql)), `${sub} → ${sql}`).toBe("42501");
          }
        }
        const clase = await db.query<{ estado: string }>(`SELECT estado FROM public.clases WHERE id = $1`, [CLASE10_ID]);
        expect(clase.rows).toEqual([{ estado: "PROGRAMADA" }]);
      });

      it("resumen_clases_alumno: anon y sesión sin sub → 42501; el alumno autenticado lo ejecuta", async () => {
        const sql = `SELECT * FROM public.resumen_clases_alumno()`;
        expect(await codigo(como("anon", null, sql))).toBe("42501");
        expect(await codigo(como("authenticated", null, sql))).toBe("42501");
        expect(await codigo(como("authenticated", A1, sql))).toBe("OK");
      });
    });

    describe("Sustituciones y Quick-Swap", () => {
      const swap = `SELECT public.quick_swap_ejercicio($1, $2, NULL, 'motivo 916') AS r`;

      it("quick_swap_ejercicio: anon, alumnos y coach sin vínculo → 42501; rutina intacta", async () => {
        expect(await codigo(como("anon", null, swap, [EJR10_ID, EJ_SUSTITUTO_ID]))).toBe("42501");
        for (const sub of [A1, A2, C_AJENO10]) {
          expect(await codigo(como("authenticated", sub, swap, [EJR10_ID, EJ_SUSTITUTO_ID])), `swap ${sub}`).toBe("42501");
        }
        const item = await db.query<{ ejercicio_id: string }>(`SELECT ejercicio_id FROM public.ejercicios_en_rutina WHERE id = $1`, [EJR10_ID]);
        expect(item.rows[0]!.ejercicio_id).toBe(EJ_ORIGINAL_ID);
        const n = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.sustituciones_ejercicios WHERE plan_id = $1`, [PLAN10_ID]);
        expect(n.rows[0]!.n).toBe(0);
      });

      it("quick_swap_ejercicio: el entrenador dueño del plan lo ejecuta y queda registro", async () => {
        expect(await codigo(como("authenticated", C1, swap, [EJR10_ID, EJ_SUSTITUTO_ID]))).toBe("OK");
        const item = await db.query<{ ejercicio_id: string }>(`SELECT ejercicio_id FROM public.ejercicios_en_rutina WHERE id = $1`, [EJR10_ID]);
        expect(item.rows[0]!.ejercicio_id).toBe(EJ_SUSTITUTO_ID);
      });

      it("sustituciones_ejercicios: visibilidad por plan y sin INSERT directo de alumnos ni coaches ajenos", async () => {
        expect(await codigo(como("anon", null, `SELECT * FROM public.sustituciones_ejercicios`))).toBe("42501");
        expect(await contarComo("authenticated", A1, "sustituciones_ejercicios", `plan_id = '${PLAN10_ID}'`)).toBe(1);
        expect(await contarComo("authenticated", C1, "sustituciones_ejercicios", `plan_id = '${PLAN10_ID}'`)).toBe(1);
        expect(await contarComo("authenticated", ADMIN, "sustituciones_ejercicios", `plan_id = '${PLAN10_ID}'`)).toBe(1);
        expect(await contarComo("authenticated", A2, "sustituciones_ejercicios", `plan_id = '${PLAN10_ID}'`)).toBe(0);
        expect(await contarComo("authenticated", C_AJENO10, "sustituciones_ejercicios", `plan_id = '${PLAN10_ID}'`)).toBe(0);
        const insertar = `INSERT INTO public.sustituciones_ejercicios (plan_id, ejercicio_original_id, ejercicio_sustituto_id, responsable_id)
                          VALUES ('${PLAN10_ID}', '${EJ_ORIGINAL_ID}', '${EJ_SUSTITUTO_ID}', $1)`;
        for (const sub of [A1, A2, C_AJENO10]) {
          expect(await codigo(como("authenticated", sub, insertar, [sub])), `INSERT directo ${sub}`).toBe("42501");
        }
      });
    });

    describe("Precios, pagos y finanzas", () => {
      // GOZS-1639: inserta quien opera dinero (ADMIN o ENTRENADOR con acceso_financiero, como C1).
      it("planes_membresia_precios: anon rechazado; inserta solo el head coach (GOZS-1768: el entrenador con acceso financiero solo lee); nadie actualiza ni borra", async () => {
        expect(await codigo(como("anon", null, `SELECT * FROM public.planes_membresia_precios`))).toBe("42501");
        expect(await codigo(como("authenticated", A1, `SELECT * FROM public.planes_membresia_precios`))).toBe("OK");
        const insertar = `INSERT INTO public.planes_membresia_precios (plan_membresia_id, precio, vigente_desde) VALUES ('${MEMBRESIA_ID}', 99999, DATE '2099-01-01')`;
        for (const sub of [A1, C_AJENO10, C1]) {
          expect(await codigo(como("authenticated", sub, insertar)), `INSERT ${sub}`).toBe("42501");
        }
        expect(await codigo(como("anon", null, insertar))).toBe("42501");
        expect(await contarComo("authenticated", ADMIN, "planes_membresia_precios", `precio = 99999`)).toBe(0);
        expect(await codigo(como("authenticated", ADMIN, insertar))).toBe("OK");
        expect(await codigo(como("authenticated", C1, `SELECT * FROM public.planes_membresia_precios`))).toBe("OK");
        for (const sub of [A1, C1, ADMIN]) {
          expect(await codigo(como("authenticated", sub, `UPDATE public.planes_membresia_precios SET precio = 1`)), `UPDATE ${sub}`).toBe("42501");
          expect(await codigo(como("authenticated", sub, `DELETE FROM public.planes_membresia_precios`)), `DELETE ${sub}`).toBe("42501");
        }
      });

      it("RPCs financieras/ficha podadas (20261122070000): registrar_pago_con_descuento, ingresos_mes y obtener_ficha_alumno_actividades no existen ni son invocables", async () => {
        for (const firma of [
          "public.registrar_pago_con_descuento(uuid, numeric, text, text)",
          "public.ingresos_mes(date)",
          "public.obtener_ficha_alumno_actividades(uuid)",
        ]) {
          expect(await existeFuncion(firma), firma).toBe(false);
        }
        const llamadas = [
          `SELECT public.registrar_pago_con_descuento('${COBRO10_A2_ID}'::uuid, 2000::numeric, 'EFECTIVO', NULL::text) AS r`,
          `SELECT public.ingresos_mes() AS r`,
          `SELECT public.obtener_ficha_alumno_actividades('${A2}'::uuid) AS r`,
        ];
        for (const sql of llamadas) {
          for (const [rol, sub] of [["anon", null], ["authenticated", A1], ["authenticated", C1], ["authenticated", ADMIN]] as const) {
            expect(["42883", "42501"], `${rol}/${sub} → ${sql}`).toContain(await codigo(como(rol, sub, sql)));
          }
        }
        const estado = await db.query<{ estado: string }>(`SELECT estado FROM public.cobros WHERE id = $1`, [COBRO10_A2_ID]);
        expect(estado.rows).toEqual([{ estado: "PENDIENTE" }]);
      });
    });

    describe("Push y jobs operativos", () => {
      it("push_suscripciones: solo el dueño ve y escribe; ni coach ni ADMIN leen ajenas", async () => {
        expect(await codigo(como("anon", null, `SELECT * FROM public.push_suscripciones`))).toBe("42501");
        for (const sub of [A1, C1, ADMIN, C_AJENO10]) {
          expect(await contarComo("authenticated", sub, "push_suscripciones", `usuario_id = '${A2}'`), `${sub} lee push A2`).toBe(0);
        }
        expect(await contarComo("authenticated", A2, "push_suscripciones", `usuario_id = '${A2}'`)).toBe(1);
        const insertar = `INSERT INTO public.push_suscripciones (usuario_id, endpoint, p256dh, auth) VALUES ($1, 'https://push.test/x', 'k', 'a')`;
        expect(await codigo(como("authenticated", A1, insertar, [A2]))).toBe("42501");
        expect(await codigo(como("anon", null, insertar, [A2]))).toBe("42501");
        expect(await codigo(como("authenticated", A1, insertar, [A1]))).toBe("OK");
        await sinEfecto(como("authenticated", A1, `UPDATE public.push_suscripciones SET endpoint = 'https://evil.test' WHERE id = $1`, [PUSH_A2_ID]));
        await sinEfecto(como("authenticated", A1, `DELETE FROM public.push_suscripciones WHERE id = $1`, [PUSH_A2_ID]));
        await sinEfecto(como("authenticated", ADMIN, `DELETE FROM public.push_suscripciones WHERE id = $1`, [PUSH_A2_ID]));
        const fila = await db.query<{ endpoint: string }>(`SELECT endpoint FROM public.push_suscripciones WHERE id = $1`, [PUSH_A2_ID]);
        expect(fila.rows).toEqual([{ endpoint: "https://push.test/a2-916" }]);
      });

      it("purgar_push_cola y job_diario_contrataciones: solo service_role (anon, alumnos, coaches y ADMIN → 42501)", async () => {
        for (const sql of [`SELECT public.purgar_push_cola() AS r`, `SELECT public.job_diario_contrataciones() AS r`]) {
          expect(await codigo(como("anon", null, sql)), `anon → ${sql}`).toBe("42501");
          for (const sub of [A1, C1, ADMIN]) {
            expect(await codigo(como("authenticated", sub, sql)), `${sub} → ${sql}`).toBe("42501");
          }
        }
      });

      it("evaluar_vencimientos_contrataciones: anon y todo authenticated (incl. ADMIN, GOZS-1369) → 42501; service_role autorizado", async () => {
        const sql = `SELECT * FROM public.evaluar_vencimientos_contrataciones()`;
        expect(await codigo(como("anon", null, sql))).toBe("42501");
        for (const sub of [A1, A2, C1, C_AJENO10, ADMIN]) {
          expect(await codigo(como("authenticated", sub, sql)), `${sub}`).toBe("42501");
        }
        expect(await codigo(como("service_role", null, sql))).toBe("OK");
        expect(await codigo(como("service_role", null, `SELECT public.purgar_push_cola() AS r`))).toBe("OK");
        expect(await codigo(como("service_role", null, `SELECT public.job_diario_contrataciones() AS r`))).toBe("OK");
      });
    });

    describe("Mensajería cross-tenant", () => {
      it("obtener_o_crear_conversacion: anon y terceros → 42501; dueño, coach asignado y ADMIN obtienen la conversación", async () => {
        const sql = `SELECT public.obtener_o_crear_conversacion($1) AS r`;
        expect(await codigo(como("anon", null, sql, [A1]))).toBe("42501");
        expect(await codigo(como("authenticated", null, sql, [A1]))).toBe("42501");
        for (const [sub, objetivo] of [[A1, A2], [A2, A1], [C1, A2], [C_AJENO10, A1], [C_AJENO10, A2]] as const) {
          expect(await codigo(como("authenticated", sub, sql, [objetivo])), `${sub} → conv de ${objetivo}`).toBe("42501");
        }
        const propia = await como<{ r: string }>("authenticated", A1, sql, [A1]);
        expect(propia.rows[0]!.r).toBe(CONV_A1_ID);
        const delCoach = await como<{ r: string }>("authenticated", C1, sql, [A1]);
        expect(delCoach.rows[0]!.r).toBe(CONV_A1_ID);
        const delAdmin = await como<{ r: string }>("authenticated", ADMIN, sql, [A2]);
        expect(delAdmin.rows[0]!.r).toBe(CONV_A2_ID);
      });

      it("marcar_mensajes_leidos: anon y terceros → 42501 sin tocar mensajes ajenos; coach asignado sí", async () => {
        const sql = `SELECT public.marcar_mensajes_leidos($1) AS r`;
        const leidosA2 = async () => {
          const res = await db.query<{ n: number }>(
            `SELECT count(*)::int AS n FROM public.mensajes WHERE conversacion_id = $1 AND leido = true`,
            [CONV_A2_ID],
          );
          return res.rows[0]!.n;
        };
        const antes = await leidosA2();
        expect(await codigo(como("anon", null, sql, [CONV_A2_ID]))).toBe("42501");
        for (const sub of [A1, C1, C_AJENO10]) {
          expect(await codigo(como("authenticated", sub, sql, [CONV_A2_ID])), `${sub} → conv A2`).toBe("42501");
        }
        expect(await leidosA2()).toBe(antes);
        expect(await codigo(como("authenticated", C1, sql, [CONV_A1_ID]))).toBe("OK");
        expect(await codigo(como("authenticated", A2, sql, [CONV_A1_ID]))).toBe("42501");
      });
    });

    describe("Efectos sobre la clase (ADMIN)", () => {
      it("ADMIN marca ausente y cancela la clase con aviso; la reserva de A1 queda anulada", async () => {
        expect(await codigo(como("authenticated", ADMIN, `SELECT * FROM public.marcar_ausente($1)`, [RESERVA10_A2_ID]))).toBe("OK");
        expect(await codigo(como("authenticated", ADMIN, `SELECT * FROM public.cancelar_clase_con_aviso($1, 'cierre 916', false)`, [CLASE10_ID]))).toBe("OK");
        const estados = await db.query<{ id: string; estado: string }>(
          `SELECT id, estado FROM public.reservas WHERE clase_id = $1 ORDER BY id`,
          [CLASE10_ID],
        );
        expect(estados.rows.map((f) => f.estado)).toEqual(["ANULADO", "ANULADO"]);
      });
    });
  });

  // GOZS-1765 (ADR-008): un head coach de otra org intenta leer, escribir y escalar sobre GOZS.
  describe("11. Multi-org: ataques de un head coach de PIRULO sobre GOZS (GOZS-1765)", () => {
    const HC_P = "00000000-0000-0000-0000-0000001765a1";
    const AL_P = "00000000-0000-0000-0000-0000001765a2";
    let ORG_GOZS = "";
    let ORG_PIRULO = "";

    async function codigoDe(promesa: Promise<unknown>): Promise<string> {
      try {
        await promesa;
        return "OK";
      } catch (err) {
        return (err as { code?: string }).code ?? "ERR";
      }
    }
    const filasAfectadas = async (sql: string, params: unknown[] = []) =>
      (await como<unknown>("authenticated", HC_P, sql, params)).affectedRows ?? 0;

    beforeAll(async () => {
      ORG_GOZS = (await db.query<{ id: string }>(`SELECT id FROM public.organizaciones WHERE slug = 'gozs'`)).rows[0]!.id;
      await db.exec(`UPDATE private.plataforma_config SET valor = true WHERE clave = 'permitir_varias_organizaciones'`);
      ORG_PIRULO = (await db.query<{ id: string }>(
        `INSERT INTO public.organizaciones (nombre, slug) VALUES ('PIRULO', 'pirulo-1765') RETURNING id`,
      )).rows[0]!.id;
      for (const [id, rol, profesor] of [[HC_P, "ADMIN", null], [AL_P, "ALUMNO", HC_P]] as const) {
        await db.query(`INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1, $2, $3)`, [
          id, `${id.slice(-4)}@pirulo.test`, JSON.stringify({ rol, organizacion_id: ORG_PIRULO }),
        ]);
        await db.query(
          `INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia)
           VALUES ($1, $2, 'PIRULO', $3::public.rol_usuario, $4, 'ACTIVA')
           ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id`,
          [id, `${id.slice(-4)}@pirulo.test`, rol, profesor],
        );
      }
    });

    it("es admin de su org, pero no ve perfiles, sesiones, cobros ni chats de GOZS", async () => {
      expect((await como<{ v: boolean }>("authenticated", HC_P, `SELECT public.es_admin() AS v`)).rows[0]!.v).toBe(true);
      for (const tabla of ["registro_sesiones", "cobros", "pagos", "contrataciones", "conversaciones", "mensajes", "reservas", "planes_membresia"]) {
        expect(await contarComo("authenticated", HC_P, tabla), tabla).toBe(0);
      }
      expect(await contarComo("authenticated", HC_P, "perfiles", `id IN ('${A1}', '${A2}', '${C1}', '${ADMIN}')`)).toBe(0);
    });

    it("UPDATE y DELETE sobre filas de GOZS no afectan ninguna fila", async () => {
      expect(await filasAfectadas(`UPDATE public.registro_sesiones SET duracion_minutos = 1 WHERE id = $1`, [SESION_A1_ID])).toBe(0);
      expect(await filasAfectadas(`UPDATE public.perfiles SET nombre_completo = 'x' WHERE id = $1`, [A1])).toBe(0);
      expect(await filasAfectadas(`DELETE FROM public.perfiles WHERE id = $1`, [A2])).toBe(0);
      // cobros no tiene GRANT DELETE: ni siquiera llega a la RLS.
      expect(await codigoDe(como("authenticated", HC_P, `DELETE FROM public.cobros WHERE id = $1`, [COBRO_A1_ID]))).toBe("42501");
      expect(await filasAfectadas(`UPDATE public.planes_entrenamiento SET nombre = 'x' WHERE id = $1`, [PLAN_A1_ID])).toBe(0);
      expect((await obtenerPerfil(A1))!.nombre_completo).toBe("Alumno Uno");
    });

    it("INSERT con organizacion_id de GOZS falsificado o para un alumno de GOZS se rechaza (42501)", async () => {
      expect(await codigoDe(como("authenticated", HC_P,
        `INSERT INTO public.planes_membresia (nombre, cantidad_actividades, duracion_meses, precio, organizacion_id)
         VALUES ('robo', 1, 1, 1, $1)`, [ORG_GOZS]))).toBe("42501");
      expect(await codigoDe(como("authenticated", HC_P,
        `INSERT INTO public.contrataciones (alumno_id, tipo_servicio, dia_vencimiento, fecha_inicio, fecha_fin, estado, plan_membresia_id, precio_pactado)
         VALUES ($1, 'PRESENCIAL', 5, CURRENT_DATE, CURRENT_DATE + 30, 'VIGENTE', $2, 1)`, [A1, MEMBRESIA_ID]))).toBe("42501");
      expect(await codigoDe(como("authenticated", HC_P,
        `INSERT INTO public.registro_sesiones (alumno_id, duracion_minutos, volumen_total_kg) VALUES ($1, 10, 10)`, [A1]))).toBe("42501");
    });

    it("no escribe el catálogo global ni los feriados (globales de plataforma)", async () => {
      expect(await filasAfectadas(`UPDATE public.ejercicios SET nombre = 'x' WHERE id = $1`, [EJERCICIO_1])).toBe(0);
      expect(await codigoDe(como("authenticated", HC_P, `INSERT INTO public.ejercicios (nombre, organizacion_id) VALUES ('global falso', NULL)`))).toBe("42501");
      expect(await codigoDe(como("authenticated", HC_P, `INSERT INTO public.feriados (fecha, nombre) VALUES (CURRENT_DATE + 400, 'falso')`))).toBe("42501");
    });

    it("no se hace superadmin ni elige otra org activa", async () => {
      expect(await codigoDe(como("authenticated", HC_P, `SELECT public.fijar_organizacion_activa($1)`, [ORG_GOZS]))).toBe("42501");
      expect(await codigoDe(como("authenticated", HC_P,
        `INSERT INTO private.superadmin_org_activa (user_id, organizacion_id) VALUES ($1, $2)`, [HC_P, ORG_GOZS]))).toBe("42501");
      expect(await codigoDe(como("authenticated", HC_P, `INSERT INTO public.platform_admins (user_id) VALUES ($1)`, [HC_P]))).toBe("42501");
      // GOZS-1788: authenticated ya no tiene UPDATE en organizacion_miembros (antes: 0 filas por la RLS).
      expect(await codigoDe(como("authenticated", HC_P,
        `UPDATE public.organizacion_miembros SET organizacion_id = $1 WHERE perfil_id = $2`, [ORG_GOZS, HC_P]))).toBe("42501");
    });

    it("no pisa un perfil de GOZS con un upsert desde PIRULO (42501)", async () => {
      expect(await codigoDe(como("authenticated", HC_P,
        `INSERT INTO public.perfiles (id, email, nombre_completo, rol) VALUES ($1, 'x@pirulo.test', 'robado', 'ALUMNO')
         ON CONFLICT (id) DO UPDATE SET nombre_completo = EXCLUDED.nombre_completo`, [A2]))).toBe("42501");
      expect((await obtenerPerfil(A2))!.nombre_completo).toBe("Alumno Dos");
    });

    it("no se adueña de un alumno de GOZS cargándose como su profesor", async () => {
      expect(await filasAfectadas(`UPDATE public.perfiles SET profesor_asignado_id = $1 WHERE id = $2`, [HC_P, A2])).toBe(0);
      expect((await como<{ v: boolean }>("authenticated", HC_P, `SELECT public.es_entrenador_de($1) AS v`, [A1])).rows[0]!.v).toBe(false);
    });

    it("el ADMIN de GOZS tampoco ve al alumno de PIRULO", async () => {
      expect(await contarComo("authenticated", ADMIN, "perfiles", `id = '${AL_P}'`)).toBe(0);
    });
  });
});
