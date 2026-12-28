import { describe, it, expect, beforeAll } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// GOZS-1588: `registrar_marca_ranking` guarda el récord en el ranking de una actividad. Si el alumno no
// tiene la actividad, lo inscribe en el plan x1 mensual (el más barato distinto de $0) con la primera cuota
// becada ("Beca · Agregado directamente por ranking") y el arancel normal desde el segundo mes.

const COACH = "00000000-0000-0000-0000-000000158801"; // con acceso financiero
const SIN_FIN = "00000000-0000-0000-0000-000000158802"; // entrenador sin acceso financiero
const ADMIN = "00000000-0000-0000-0000-000000158803"; // pasa el chequeo de permisos: solo lo frena la regla de alumno
const NADIE = "00000000-0000-0000-0000-00000015889f"; // id sin perfil
const MARTIN = "00000000-0000-0000-0000-000000158811"; // Funcional, sin Boxeo
const LUCIA = "00000000-0000-0000-0000-000000158812"; // Funcional y Boxeo
const SOFIA = "00000000-0000-0000-0000-000000158813"; // Funcional, sin Plan
const TOMAS = "00000000-0000-0000-0000-000000158814"; // alumno de SIN_FIN, sin Boxeo
const EJ = "10000000-0000-0000-0000-000000158801";
const BOX_X1 = "20000000-0000-0000-0000-000000158801";
const CLASE_BOX = "30000000-0000-0000-0000-000000158801";

let db: PGlite;

async function como<T>(sub: string | null, sql: string): Promise<T[]> {
  let filas: T[] = [];
  await db.transaction(async (tx: Transaction) => {
    if (sub) {
      await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
        JSON.stringify({ sub, role: "authenticated" }),
      ]);
      await tx.query(`SET LOCAL ROLE authenticated`);
    } else {
      await tx.query(`SET LOCAL ROLE anon`);
    }
    filas = (await tx.query<T>(sql)).rows;
  });
  return filas;
}

type Res = { r: { inscripto: boolean; contratacion_id: string | null; plan_nombre: string | null } };
const marca = (sub: string, alumno: string, actividad: string, peso = 60, extra = "DATE '2026-12-18', NULL, NULL, NULL") =>
  como<Res>(sub, `SELECT public.registrar_marca_ranking('${alumno}', '${EJ}', '${actividad}', ${peso}, 5, ${extra}) AS r`);

const q = async <T>(sql: string) => (await db.query<T>(sql)).rows;

beforeAll(async () => {
  db = await crearDbMigrada();
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES ('${COACH}','c1588@t'), ('${SIN_FIN}','s1588@t'), ('${ADMIN}','a1588@t'),
      ('${MARTIN}','m1588@t'), ('${LUCIA}','l1588@t'), ('${SOFIA}','so1588@t'), ('${TOMAS}','t1588@t');
    INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia, acceso_financiero) VALUES
      ('${COACH}','c1588@t','Coach Fin','ENTRENADOR','ACTIVA', true),
      ('${SIN_FIN}','s1588@t','Coach Sin','ENTRENADOR','ACTIVA', false),
      ('${ADMIN}','a1588@t','Admin 1588','ADMIN','ACTIVA', true)
      ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, acceso_financiero = EXCLUDED.acceso_financiero;
    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
      ('${MARTIN}','m1588@t','Martin Prueba','ALUMNO','${COACH}','ACTIVA'),
      ('${LUCIA}','l1588@t','Lucia Prueba','ALUMNO','${COACH}','ACTIVA'),
      ('${SOFIA}','so1588@t','Sofia Prueba','ALUMNO','${COACH}','ACTIVA'),
      ('${TOMAS}','t1588@t','Tomas Prueba','ALUMNO','${SIN_FIN}','ACTIVA')
      ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id;
    INSERT INTO public.alumno_actividades (alumno_id, actividad, veces_por_semana) VALUES
      ('${MARTIN}','FUNCIONAL',2), ('${LUCIA}','FUNCIONAL',2), ('${LUCIA}','BOXEO',2),
      ('${SOFIA}','FUNCIONAL',2), ('${TOMAS}','FUNCIONAL',2);
    INSERT INTO public.ejercicios (id, nombre) VALUES ('${EJ}','Press 1588');
    -- Boxeo: el x1 mensual es el más barato con precio; hay uno de $0, un x2 más barato y un x1 trimestral.
    INSERT INTO public.planes_membresia (id, nombre, cantidad_actividades, duracion_meses, limite_semanal, precio, activo) VALUES
      ('${BOX_X1}', 'Boxeo x1', 1, 1, 1, 25000, true),
      (gen_random_uuid(), 'Boxeo x1 caro', 1, 1, 1, 27000, true),
      (gen_random_uuid(), 'Boxeo x1 corpo', 1, 1, 1, 0, true),
      (gen_random_uuid(), 'Boxeo x2', 1, 1, 2, 20000, true),
      (gen_random_uuid(), 'Boxeo x1 trimestral', 1, 3, 1, 15000, true),
      (gen_random_uuid(), 'Funcional y Boxeo x1', 2, 1, 1, 10000, true),
      (gen_random_uuid(), 'Rutinas online mensual', 1, 1, NULL, 18000, true),
      -- Con plan Funcional x1: sin la regla de alumno, un ADMIN inscribiría a un entrenador (mutante de QA).
      (gen_random_uuid(), 'Funcional x1', 1, 1, 1, 30000, true);
    INSERT INTO public.clases (id, actividad, inicio, duracion_minutos, capacidad) VALUES
      ('${CLASE_BOX}', 'BOXEO', '2026-12-10T19:00:00Z', 60, 20);
  `);
});

describe("GOZS-1588 · registrar_marca_ranking", () => {
  it("GIVEN un alumno sin Boxeo WHEN se carga su récord de Boxeo THEN se guarda, queda inscripto en Boxeo x1 con la primera cuota becada y la nota, y cobra x1 desde el segundo mes", async () => {
    // GOZS-1768: inscribir crea suscripción y cobro, así que es del head coach. El coach con finanzas
    // habilitadas (solo lectura) queda como el que no las tiene: se rechaza entero.
    await expect(marca(COACH, MARTIN, "BOXEO")).rejects.toThrow(/No autorizado/);
    const { r } = (await marca(ADMIN, MARTIN, "BOXEO"))[0]!;
    expect(r.inscripto).toBe(true);
    expect(r.plan_nombre).toBe("Boxeo x1");

    const actividades = await q<{ actividad: string; veces_por_semana: number | null }>(
      `SELECT actividad::text, veces_por_semana FROM public.alumno_actividades WHERE alumno_id = '${MARTIN}' ORDER BY 1`,
    );
    expect(actividades).toEqual([
      { actividad: "BOXEO", veces_por_semana: 1 },
      { actividad: "FUNCIONAL", veces_por_semana: 2 },
    ]);

    const contr = await q<{ plan_membresia_id: string; actividad: string; precio_pactado: string }>(
      `SELECT plan_membresia_id, actividad::text, precio_pactado::text FROM public.contrataciones WHERE alumno_id = '${MARTIN}'`,
    );
    expect(contr).toEqual([{ plan_membresia_id: BOX_X1, actividad: "BOXEO", precio_pactado: "25000.00" }]);

    const cobros = await q<{ monto: string; estado: string; notas: string }>(
      `SELECT monto::text, estado::text, notas FROM public.cobros WHERE alumno_id = '${MARTIN}'`,
    );
    expect(cobros).toEqual([{ monto: "0.00", estado: "PAGADO", notas: "Beca · Agregado directamente por ranking" }]);

    const pr = await como<{ peso_kg: string }>(COACH, `SELECT peso_kg::text FROM public.v_prs WHERE alumno_id = '${MARTIN}' AND ejercicio_id = '${EJ}'`);
    expect(pr).toEqual([{ peso_kg: "60.00" }]);
  });

  it("GIVEN un alumno que ya tiene la actividad WHEN se carga un récord (también en una clase de esa actividad) THEN no se crea ninguna suscripción", async () => {
    const { r } = (await marca(COACH, LUCIA, "BOXEO", 70, `DATE '2026-12-10', '${CLASE_BOX}', 58, 'F'`))[0]!;
    expect(r.inscripto).toBe(false);
    expect(r.contratacion_id).toBeNull();
    // Martín ya quedó inscripto en el caso anterior: un segundo récord tampoco duplica.
    await marca(COACH, MARTIN, "BOXEO", 65);
    const n = await q<{ n: number }>(`SELECT count(*)::int AS n FROM public.contrataciones WHERE alumno_id IN ('${LUCIA}','${MARTIN}')`);
    expect(n[0]!.n).toBe(1);
    const cobros = await q<{ n: number }>(`SELECT count(*)::int AS n FROM public.cobros WHERE alumno_id IN ('${LUCIA}','${MARTIN}')`);
    expect(cobros[0]!.n).toBe(1);
    const perfil = await q<{ sexo: string; peso: string }>(`SELECT sexo, peso_corporal_kg::text AS peso FROM public.perfiles WHERE id = '${LUCIA}'`);
    expect(perfil).toEqual([{ sexo: "F", peso: "58.00" }]);
  });

  it("GIVEN un alumno sin Plan WHEN se carga su récord de Plan THEN se lo inscribe en el plan mensual online", async () => {
    const { r } = (await marca(ADMIN, SOFIA, "RUTINAS"))[0]!;
    expect(r.inscripto).toBe(true);
    expect(r.plan_nombre).toBe("Rutinas online mensual");
    const contr = await q<{ precio_pactado: string; tipo_servicio: string }>(
      `SELECT precio_pactado::text, tipo_servicio::text FROM public.contrataciones WHERE alumno_id = '${SOFIA}'`,
    );
    expect(contr).toEqual([{ precio_pactado: "18000.00", tipo_servicio: "ASESORIA_ONLINE" }]);
  });

  it("GIVEN una persona que no es alumno WHEN se intenta cargar un récord THEN no se permite y no se guarda nada", async () => {
    // Un ADMIN pasa el chequeo de permisos: lo único que lo frena es la regla de alumno (`es_alumno`).
    await expect(marca(ADMIN, SIN_FIN, "FUNCIONAL")).rejects.toThrow(/primero dalo de alta/);
    await expect(marca(ADMIN, NADIE, "FUNCIONAL")).rejects.toThrow(/primero dalo de alta/);
    // Un entrenador ni siquiera llega: no es entrenador de ese perfil.
    await expect(marca(COACH, SIN_FIN, "FUNCIONAL")).rejects.toThrow(/entrenador del alumno/);
    await expect(marca(COACH, NADIE, "FUNCIONAL")).rejects.toThrow(/entrenador del alumno/);

    const sesiones = await q<{ n: number }>(
      `SELECT count(*)::int AS n FROM public.registro_sesiones WHERE alumno_id IN ('${SIN_FIN}', '${NADIE}')`,
    );
    expect(sesiones[0]!.n).toBe(0);
    const contrataciones = await q<{ n: number }>(
      `SELECT count(*)::int AS n FROM public.contrataciones WHERE alumno_id IN ('${SIN_FIN}', '${NADIE}')`,
    );
    expect(contrataciones[0]!.n).toBe(0);
    const actividades = await q<{ n: number }>(
      `SELECT count(*)::int AS n FROM public.alumno_actividades WHERE alumno_id = '${SIN_FIN}'`,
    );
    expect(actividades[0]!.n).toBe(0);
  });

  it("GIVEN un entrenador sin acceso financiero WHEN carga un récord de un alumno sin la actividad THEN se rechaza entero (ni marca ni inscripción)", async () => {
    await expect(marca(SIN_FIN, TOMAS, "BOXEO")).rejects.toThrow(/No autorizado/);
    const sesiones = await q<{ n: number }>(`SELECT count(*)::int AS n FROM public.registro_sesiones WHERE alumno_id = '${TOMAS}'`);
    expect(sesiones[0]!.n).toBe(0);
    // Con la actividad que ya tiene, el mismo entrenador sí carga.
    const { r } = (await marca(SIN_FIN, TOMAS, "FUNCIONAL"))[0]!;
    expect(r.inscripto).toBe(false);
  });

  it("GIVEN que no hay plan x1 mensual con precio WHEN se inscribe THEN se rechaza con un mensaje claro", async () => {
    await db.exec(`UPDATE public.planes_membresia SET activo = false WHERE nombre ILIKE 'rutinas%'`);
    await expect(marca(ADMIN, LUCIA, "RUTINAS")).rejects.toThrow(/No hay un plan online x1 mensual/);
    await db.exec(`UPDATE public.planes_membresia SET activo = true WHERE nombre ILIKE 'rutinas%'`);
  });

  it("otro entrenador, un alumno y anon no pueden invocarla; la clase tiene que ser de la actividad", async () => {
    await expect(marca(SIN_FIN, MARTIN, "BOXEO")).rejects.toThrow(/entrenador del alumno/);
    await expect(marca(MARTIN, MARTIN, "BOXEO")).rejects.toThrow(/entrenador del alumno/);
    await expect(como(null, `SELECT public.registrar_marca_ranking('${MARTIN}', '${EJ}', 'BOXEO', 60, 5)`)).rejects.toThrow(
      /permission denied/i,
    );
    await expect(marca(COACH, LUCIA, "FUNCIONAL", 60, `DATE '2026-12-10', '${CLASE_BOX}', NULL, NULL`)).rejects.toThrow(
      /no es de esa actividad/,
    );
    await expect(marca(COACH, LUCIA, "YOGA")).rejects.toThrow(/Actividad inválida/);
  });
});
