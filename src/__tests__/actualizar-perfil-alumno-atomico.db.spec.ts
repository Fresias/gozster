import { beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// GOZS-1656 · OPT-08: `actualizar_perfil_alumno` escribe perfil, actividades y arancel en una sola
// transacción. Escenario trampa: un entrenador sin acceso financiero quita una actividad y cambia el
// arancel. Con las escrituras en serie el alumno perdía la actividad aunque el arancel fallara.

const uid = (n: number) => `16560000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const COACH_FIN = uid(1); // ENTRENADOR con acceso financiero
const COACH_SIN_FIN = uid(2); // ENTRENADOR sin acceso financiero
const OTRO_COACH = uid(3);
// GOZS-1766 (ADR-008 §2.6): editar datos administrativos es del head coach; el coach solo el entrenamiento.
const HEAD = uid(4); // ADMIN → HEAD_COACH de la org
const ALU = uid(10); // alumno de COACH_FIN
const ALU_SIN_FIN = uid(11); // alumno de COACH_SIN_FIN
const CONTRATO_ALU = uid(20);
const CONTRATO_SIN_FIN = uid(21);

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

type Respuesta = {
  perfil?: { id: string; nombre_completo: string; telefono: string | null; updated_at: string };
  actividades?: Array<{ id: string; alumno_id: string; actividad: string; veces_por_semana: number | null }>;
  contratacion?: { id: string; alumno_id: string; precio_pactado: number; updated_at: string };
};

const actualizar = async (sub: string, alumno: string, cambios: unknown) =>
  (
    await como<{ r: Respuesta }>(sub, `SELECT public.actualizar_perfil_alumno($1::uuid, $2::jsonb) AS r`, [
      alumno,
      JSON.stringify(cambios),
    ])
  ).rows[0]!.r;

const estado = async (alumno: string, contrato: string) => {
  const p = await db.query<{ nombre_completo: string; telefono: string | null }>(
    `SELECT nombre_completo, telefono FROM public.perfiles WHERE id = $1`,
    [alumno],
  );
  const a = await db.query<{ actividad: string }>(
    `SELECT actividad FROM public.alumno_actividades WHERE alumno_id = $1 ORDER BY actividad`,
    [alumno],
  );
  const c = await db.query<{ precio_pactado: string | null }>(
    `SELECT precio_pactado FROM public.contrataciones WHERE id = $1`,
    [contrato],
  );
  return {
    nombre: p.rows[0]!.nombre_completo,
    telefono: p.rows[0]!.telefono,
    actividades: a.rows.map((r) => r.actividad),
    precio: c.rows[0]?.precio_pactado == null ? null : Number(c.rows[0]!.precio_pactado),
  };
};

beforeAll(async () => {
  db = await crearDbMigrada();
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES
      ('${COACH_FIN}', 'cf1656@t'), ('${COACH_SIN_FIN}', 'cs1656@t'), ('${OTRO_COACH}', 'co1656@t'),
      ('${ALU}', 'a1656@t'), ('${ALU_SIN_FIN}', 'b1656@t'), ('${HEAD}', 'h1656@t');
    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia, acceso_financiero) VALUES
      ('${COACH_FIN}', 'cf1656@t', 'Coach Fin', 'ENTRENADOR', NULL, 'ACTIVA', true),
      ('${COACH_SIN_FIN}', 'cs1656@t', 'Coach Sin Fin', 'ENTRENADOR', NULL, 'ACTIVA', false),
      ('${OTRO_COACH}', 'co1656@t', 'Otro Coach', 'ENTRENADOR', NULL, 'ACTIVA', true),
      ('${HEAD}', 'h1656@t', 'Head Coach', 'ADMIN', NULL, 'ACTIVA', false),
      ('${ALU}', 'a1656@t', 'Alumna Uno', 'ALUMNO', '${COACH_FIN}', 'ACTIVA', false),
      ('${ALU_SIN_FIN}', 'b1656@t', 'Alumno Dos', 'ALUMNO', '${COACH_SIN_FIN}', 'ACTIVA', false)
    ON CONFLICT (id) DO UPDATE SET
      email = EXCLUDED.email, nombre_completo = EXCLUDED.nombre_completo, rol = EXCLUDED.rol,
      profesor_asignado_id = EXCLUDED.profesor_asignado_id, estado_membresia = EXCLUDED.estado_membresia,
      acceso_financiero = EXCLUDED.acceso_financiero;
    INSERT INTO public.contrataciones (id, alumno_id, tipo_servicio, dia_vencimiento, fecha_inicio, fecha_fin, estado, precio_pactado) VALUES
      ('${CONTRATO_ALU}', '${ALU}', 'PRESENCIAL', 5, CURRENT_DATE - 10, CURRENT_DATE + 20, 'VIGENTE', 20000),
      ('${CONTRATO_SIN_FIN}', '${ALU_SIN_FIN}', 'PRESENCIAL', 5, CURRENT_DATE - 10, CURRENT_DATE + 20, 'VIGENTE', 20000);
    INSERT INTO public.alumno_actividades (alumno_id, actividad, veces_por_semana) VALUES
      ('${ALU}', 'FUNCIONAL', 2), ('${ALU}', 'BOXEO', 2),
      ('${ALU_SIN_FIN}', 'FUNCIONAL', 2), ('${ALU_SIN_FIN}', 'BOXEO', 2);
  `);
}, 120_000);

describe("GOZS-1656 · actualizar_perfil_alumno en una transacción (PGlite)", () => {
  it("(a) GIVEN perfil, actividades y arancel WHEN el head coach guarda THEN se aplican las 3 partes y vuelven con ids reales", async () => {
    const r = await actualizar(HEAD, ALU, {
      perfil: { nombre_completo: "Alumna Uno Editada", telefono: "+54 11 5555-0000" },
      actividades: [
        { actividad: "FUNCIONAL", veces_por_semana: 3, pase_libre: false, sin_dias_fijos: false },
        { actividad: "RUTINAS", veces_por_semana: null, pase_libre: true, sin_dias_fijos: false },
      ],
      arancel: { contratacion_id: CONTRATO_ALU, precio: 25000 },
    });

    expect(r.perfil).toMatchObject({ id: ALU, nombre_completo: "Alumna Uno Editada", telefono: "+54 11 5555-0000" });
    expect(r.perfil!.updated_at).toBeTruthy();
    expect(r.actividades!.map((a) => a.actividad).sort()).toEqual(["FUNCIONAL", "RUTINAS"]);
    for (const a of r.actividades!) {
      expect(a.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(a.alumno_id).toBe(ALU);
    }
    expect(r.actividades!.find((a) => a.actividad === "FUNCIONAL")!.veces_por_semana).toBe(3);
    expect(r.contratacion).toMatchObject({ id: CONTRATO_ALU, alumno_id: ALU });
    expect(Number(r.contratacion!.precio_pactado)).toBe(25000);

    expect(await estado(ALU, CONTRATO_ALU)).toEqual({
      nombre: "Alumna Uno Editada",
      telefono: "+54 11 5555-0000",
      actividades: ["FUNCIONAL", "RUTINAS"],
      precio: 25000,
    });
  });

  it("solo devuelve las partes pedidas", async () => {
    const r = await actualizar(HEAD, ALU, { perfil: { telefono: "123" } });
    expect(Object.keys(r)).toEqual(["perfil"]);
  });

  it("GOZS-1766 espejo: GIVEN el coach financiero WHEN edita perfil, actividades y arancel de su alumno THEN 42501 y ninguna tabla cambia", async () => {
    const antes = await estado(ALU, CONTRATO_ALU);
    await expect(
      actualizar(COACH_FIN, ALU, {
        perfil: { nombre_completo: "No debería quedar", telefono: "000" },
        actividades: [{ actividad: "BOXEO", veces_por_semana: 1, pase_libre: false, sin_dias_fijos: false }],
        arancel: { contratacion_id: CONTRATO_ALU, precio: 1 },
      }),
    ).rejects.toMatchObject({ code: "42501" });
    expect(await estado(ALU, CONTRATO_ALU)).toEqual(antes);
    await expect(actualizar(COACH_FIN, ALU, { perfil: { telefono: "000" } })).rejects.toMatchObject({ code: "42501" });
    expect(await estado(ALU, CONTRATO_ALU)).toEqual(antes);
  });

  it("(b) TRAMPA: GIVEN un entrenador sin acceso financiero WHEN quita una actividad y cambia el arancel THEN 42501 y ninguna tabla cambia", async () => {
    const antes = await estado(ALU_SIN_FIN, CONTRATO_SIN_FIN);
    await expect(
      actualizar(COACH_SIN_FIN, ALU_SIN_FIN, {
        perfil: { nombre_completo: "No debería quedar" },
        actividades: [{ actividad: "FUNCIONAL", veces_por_semana: 2, pase_libre: false, sin_dias_fijos: false }],
        arancel: { contratacion_id: CONTRATO_SIN_FIN, precio: 1 },
      }),
    ).rejects.toMatchObject({ code: "42501" });
    expect(await estado(ALU_SIN_FIN, CONTRATO_SIN_FIN)).toEqual(antes);
    expect(antes.actividades).toEqual(["BOXEO", "FUNCIONAL"]);
  });

  it("el mismo entrenador sin acceso financiero sí edita perfil y actividades si no toca el arancel", async () => {
    await actualizar(COACH_SIN_FIN, ALU_SIN_FIN, {
      actividades: [{ actividad: "BOXEO", veces_por_semana: 1, pase_libre: false, sin_dias_fijos: false }],
    });
    expect((await estado(ALU_SIN_FIN, CONTRATO_SIN_FIN)).actividades).toEqual(["BOXEO"]);
  });

  it("el arancel de una contratación de otro alumno da 42501 y el teléfono no cambia", async () => {
    const antes = await estado(ALU, CONTRATO_ALU);
    await expect(
      actualizar(COACH_FIN, ALU, {
        perfil: { telefono: "999" },
        arancel: { contratacion_id: CONTRATO_SIN_FIN, precio: 1 },
      }),
    ).rejects.toMatchObject({ code: "42501" });
    expect(await estado(ALU, CONTRATO_ALU)).toEqual(antes);
  });

  it("(c) GIVEN una lista de actividades vacía WHEN se guarda THEN borra todas", async () => {
    const r = await actualizar(COACH_FIN, ALU, { actividades: [] });
    expect(r.actividades).toEqual([]);
    expect((await estado(ALU, CONTRATO_ALU)).actividades).toEqual([]);
  });

  it("(d) GIVEN una clave de perfil fuera de la lista WHEN se guarda THEN 22023 y no cambia nada", async () => {
    const antes = await estado(ALU, CONTRATO_ALU);
    await expect(actualizar(COACH_FIN, ALU, { perfil: { telefono: "000", rol: "ADMIN" } })).rejects.toMatchObject({
      code: "22023",
    });
    expect(await estado(ALU, CONTRATO_ALU)).toEqual(antes);
  });

  it("(e) GIVEN un entrenador ajeno WHEN edita perfil o actividades del alumno THEN 42501", async () => {
    const antes = await estado(ALU_SIN_FIN, CONTRATO_SIN_FIN);
    await expect(actualizar(OTRO_COACH, ALU_SIN_FIN, { perfil: { telefono: "1" } })).rejects.toMatchObject({
      code: "42501",
    });
    await expect(actualizar(OTRO_COACH, ALU_SIN_FIN, { actividades: [] })).rejects.toMatchObject({ code: "42501" });
    expect(await estado(ALU_SIN_FIN, CONTRATO_SIN_FIN)).toEqual(antes);
  });

  it("repetir la misma llamada deja el mismo estado (idempotente)", async () => {
    const cambios = {
      actividades: [{ actividad: "FUNCIONAL", veces_por_semana: 2, pase_libre: false, sin_dias_fijos: false }],
    };
    const r1 = await actualizar(COACH_FIN, ALU, cambios);
    const r2 = await actualizar(COACH_FIN, ALU, cambios);
    expect(r2.actividades!.map((a) => a.id)).toEqual(r1.actividades!.map((a) => a.id));
  });
});
