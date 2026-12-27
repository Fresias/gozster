import { beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada, MEMBRESIAS_SIN_TRIGGER } from "./helpers/pglite-migrada";

// GOZS-1442 (T-12, ADR-006): `sync_alumno` devuelve cada bloque (plan, sesiones, clases, racha) solo
// si cambió su versión. SECURITY INVOKER: lo que ve cada alumno es lo que le deja ver la RLS.

const id = (n: number) => `00000000-0000-4000-8000-${(0x1442000 + n).toString(16).padStart(12, "0")}`;
const COACH = id(0xc1);
const A = id(0xa1);
const B = id(0xb1);
const fila = (alumno: "A" | "B", n: number) =>
  `14420000-0000-4000-${alumno === "A" ? "8a" : "8b"}00-${n.toString(16).padStart(12, "0")}`;
const EJ_1 = id(0xe1);
const EJ_2 = id(0xe2);
const EJ_B = id(0xe3);
const CLASE = id(0xd1);
const PM = id(0xf1);

type Bloque = { version: string; sinCambios?: true } & Record<string, unknown>;
type Respuesta = { plan: Bloque; sesiones: Bloque; clases?: Bloque; racha: Bloque };

let db: PGlite;

function sembrar(): string {
  const porAlumno = (fn: (x: "A" | "B", uid: string) => string) => [fn("A", A), fn("B", B)].join(",\n");
  return `
  SET session_replication_role = replica;
  INSERT INTO auth.users (id, email) VALUES ('${COACH}', 'c@t1442'), ('${A}', 'a@t1442'), ('${B}', 'b@t1442');
  INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
    ('${COACH}', 'c@t1442', 'Coach', 'ENTRENADOR', NULL, 'ACTIVA'),
    ('${A}', 'a@t1442', 'Alumna A', 'ALUMNO', '${COACH}', 'ACTIVA'),
    ('${B}', 'b@t1442', 'Alumno B', 'ALUMNO', '${COACH}', 'ACTIVA');
  INSERT INTO public.ejercicios (id, nombre) VALUES ('${EJ_1}', 'Sentadilla 1442'), ('${EJ_2}', 'Press 1442'), ('${EJ_B}', 'Remo solo de B');
  INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre, estado, tipo, created_at) VALUES
    ${porAlumno((x, u) => `('${fila(x, 1)}', '${COACH}', '${u}', 'Plan ${x}', 'ACTIVO', 'DE_ALUMNO', now() - interval '10 days')`)},
    ('${fila("A", 2)}', '${COACH}', '${A}', 'Plan viejo A', 'INACTIVO', 'DE_ALUMNO', now() - interval '90 days');
  INSERT INTO public.dias_rutina (id, plan_id, nombre, orden) VALUES
    ${porAlumno((x) => `('${fila(x, 10)}', '${fila(x, 1)}', 'Día 1 ${x}', 1), ('${fila(x, 11)}', '${fila(x, 1)}', 'Día 2 ${x}', 2)`)};
  INSERT INTO public.ejercicios_en_rutina (id, dia_id, ejercicio_id, orden, series, repeticiones) VALUES
    ('${fila("A", 20)}', '${fila("A", 10)}', '${EJ_1}', 1, 3, '8-10'),
    ('${fila("A", 21)}', '${fila("A", 10)}', '${EJ_2}', 2, 3, '10'),
    ('${fila("A", 22)}', '${fila("A", 11)}', '${EJ_1}', 1, 4, '6'),
    ('${fila("B", 20)}', '${fila("B", 10)}', '${EJ_B}', 1, 3, '12');
  INSERT INTO public.registro_sesiones (id, alumno_id, dia_id, fecha, estado) VALUES
    ${porAlumno((x, u) => `('${fila(x, 30)}', '${u}', '${fila(x, 10)}', now() - interval '3 days', 'COMPLETADA'), ('${fila(x, 31)}', '${u}', '${fila(x, 11)}', now() - interval '20 minutes', 'EN_CURSO')`)};
  INSERT INTO public.registro_series (id, sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada, alumno_id) VALUES
    ${porAlumno((x, u) => `('${fila(x, 40)}', '${fila(x, 31)}', '${x === "A" ? EJ_1 : EJ_B}', 1, 60, 8, true, '${u}')`)};
  INSERT INTO public.planes_membresia (id, nombre, limite_semanal, cantidad_actividades, duracion_meses, precio, activo) VALUES ('${PM}', 'Plan 2x 1442', 2, 1, 1, 30000, true);
  INSERT INTO public.contrataciones (id, alumno_id, tipo_servicio, dia_vencimiento, fecha_inicio, fecha_fin, estado, precio_pactado, plan_membresia_id) VALUES
    ${porAlumno((x, u) => `('${fila(x, 50)}', '${u}', 'PRESENCIAL', 5, CURRENT_DATE - 30, CURRENT_DATE + 300, 'VIGENTE', 30000, '${PM}')`)};
  INSERT INTO public.alumno_actividades (alumno_id, actividad, veces_por_semana, pase_libre) VALUES
    ${porAlumno((_x, u) => `('${u}', 'FUNCIONAL', 2, false)`)};
  INSERT INTO public.clases (id, actividad, inicio, duracion_minutos, capacidad) VALUES ('${CLASE}', 'FUNCIONAL', now() + interval '1 hour', 60, 20);
  INSERT INTO public.reservas (id, clase_id, alumno_id, estado) VALUES
    ${porAlumno((x, u) => `('${fila(x, 60)}', '${CLASE}', '${u}', 'ANOTADO')`)};
  INSERT INTO public.logros_racha (alumno_id, numero_ciclo, tipo) VALUES
    ${porAlumno((_x, u) => `('${u}', 1, 'diamante')`)};
  SET session_replication_role = origin;
  ${MEMBRESIAS_SIN_TRIGGER}
  `;
}

const RANGO = {
  desde: new Date(Date.now() - 14 * 86_400_000).toISOString(),
  hasta: new Date(Date.now() + 30 * 86_400_000).toISOString(),
};

function como<T>(uid: string | null, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    const claims = uid ? { sub: uid, role: "authenticated" } : { role: "anon" };
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
    await tx.query(`SET LOCAL ROLE ${uid ? "authenticated" : "anon"}`);
    return tx.query<T>(sql, params);
  });
}

async function sync(uid: string, versiones: Record<string, unknown> | null): Promise<Respuesta> {
  const r = await como<{ r: Respuesta }>(uid, `SELECT public.sync_alumno($1::jsonb) AS r`, [
    versiones === null ? null : JSON.stringify(versiones),
  ]);
  return r.rows[0]!.r;
}

const versionesDe = (r: Respuesta) => ({
  plan: r.plan.version,
  sesiones: r.sesiones.version,
  clases: r.clases?.version ?? null,
  racha: r.racha.version,
  rango: RANGO,
});

/** El coach escribe con sus claims (commit real, con triggers). */
async function comoCoach(sql: string) {
  await como(COACH, sql);
}

describe("GOZS-1442 · sync_alumno (bloques por versión, RLS del alumno)", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(sembrar());
  });

  it("es STABLE, SECURITY INVOKER, search_path vacío y sin parámetro de alumno", async () => {
    const r = await db.query<{ args: string; secdef: boolean; vol: string; cfg: string[] | null }>(
      `SELECT pg_get_function_identity_arguments(p.oid) AS args, p.prosecdef AS secdef, p.provolatile AS vol, p.proconfig AS cfg
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname = 'sync_alumno'`,
    );
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ args: "p_versiones jsonb", secdef: false, vol: "s" });
    expect(r.rows[0]!.cfg).toContain('search_path=""');
  });

  it("primera apertura: los 4 bloques completos con la forma de las lecturas actuales", async () => {
    const r = await sync(A, { rango: RANGO });
    expect(r.plan.sinCambios).toBeUndefined();
    expect((r.plan.alumnos as { id: string }[]).map((p) => p.id)).toEqual([A]);
    expect((r.plan.planes as { id: string }[]).map((p) => p.id)).toEqual([fila("A", 1)]);
    expect((r.plan.dias as { orden: number }[]).map((d) => d.orden)).toEqual([1, 2]);
    expect(r.plan.ejerciciosEnRutina as unknown[]).toHaveLength(3);
    expect((r.plan.ejercicios as { id: string }[]).map((e) => e.id).sort()).toEqual([EJ_1, EJ_2].sort());

    expect((r.sesiones.recientes as { id: string }[]).map((s) => s.id)).toEqual([fila("A", 30)]);
    const enCurso = r.sesiones.enCurso as { id: string; registro_series: { id: string }[] }[];
    expect(enCurso.map((s) => s.id)).toEqual([fila("A", 31)]);
    expect(enCurso[0]!.registro_series.map((s) => s.id)).toEqual([fila("A", 40)]);

    expect(r.clases?.sinCambios).toBeUndefined();
    expect((r.clases?.clases as { id: string }[]).map((c) => c.id)).toEqual([CLASE]);
    expect((r.clases?.reservas as { id: string }[]).map((x) => x.id)).toEqual([fila("A", 60)]);
    expect((r.clases?.contrataciones as { id: string }[]).map((x) => x.id)).toEqual([fila("A", 50)]);
    expect((r.clases?.actividades as unknown[]).length).toBe(1);
    expect((r.clases?.planesMembresia as { id: string }[]).map((x) => x.id)).toEqual([PM]);
    expect(r.clases?.resumen).toMatchObject({ limite_semanal: 2 });

    expect(r.racha).toMatchObject({ diamantes: 1 });
  });

  it("sin cambios desde la última apertura: todos los bloques vuelven con sinCambios", async () => {
    const r1 = await sync(A, { rango: RANGO });
    const r2 = await sync(A, versionesDe(r1));
    for (const b of ["plan", "sesiones", "clases", "racha"] as const) {
      expect(r2[b], b).toEqual({ version: r1[b]!.version, sinCambios: true });
    }
    expect(JSON.stringify(r2).length).toBeLessThan(400);
  });

  it("el coach edita un ejercicio de la rutina: vuelve solo el bloque plan, con el cambio", async () => {
    const r1 = await sync(A, { rango: RANGO });
    await comoCoach(`UPDATE public.ejercicios_en_rutina SET series = 5 WHERE id = '${fila("A", 21)}'`);
    const r2 = await sync(A, versionesDe(r1));
    expect(r2.plan.sinCambios).toBeUndefined();
    expect((r2.plan.ejerciciosEnRutina as { id: string; series: number }[]).find((e) => e.id === fila("A", 21))?.series).toBe(5);
    expect(r2.sesiones.sinCambios).toBe(true);
    expect(r2.clases?.sinCambios).toBe(true);
    expect(r2.racha.sinCambios).toBe(true);
  });

  it("el coach quita un ejercicio: desaparece sin tombstones", async () => {
    const r1 = await sync(A, { rango: RANGO });
    await comoCoach(`DELETE FROM public.ejercicios_en_rutina WHERE id = '${fila("A", 22)}'`);
    const r2 = await sync(A, versionesDe(r1));
    expect(r2.plan.sinCambios).toBeUndefined();
    const ids = (r2.plan.ejerciciosEnRutina as { id: string }[]).map((e) => e.id);
    expect(ids).not.toContain(fila("A", 22));
    expect(ids).toHaveLength(2);
  });

  it("una serie nueva en la sesión en curso cambia el bloque sesiones; una reserva cambia clases", async () => {
    const r1 = await sync(A, { rango: RANGO });
    await como(
      A,
      `INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada)
       VALUES ('${fila("A", 31)}', '${EJ_1}', 2, 62.5, 8, true)`,
    );
    const r2 = await sync(A, versionesDe(r1));
    expect(r2.sesiones.sinCambios).toBeUndefined();
    expect(r2.plan.sinCambios).toBe(true);
    // El staff marca la ausencia (por RPC en la app; acá directo en la tabla).
    await db.exec(`UPDATE public.reservas SET estado = 'AUSENTE' WHERE id = '${fila("A", 60)}'`);
    const r3 = await sync(A, versionesDe(r2));
    expect(r3.clases?.sinCambios).toBeUndefined();
    expect((r3.clases?.reservas as { estado: string }[])[0]!.estado).toBe("AUSENTE");
  });

  it("sin rango válido no arma el bloque clases (el cliente usa sus lecturas)", async () => {
    const r = await sync(A, { rango: { desde: "no-es-fecha", hasta: RANGO.hasta } });
    expect(r.clases).toBeUndefined();
    expect(r.plan.version).toBeTruthy();
  });

  it("membresía vencida o baja administrativa: recibe lo que deja ver la RLS (sin ejercicios del plan)", async () => {
    const lecturaRls = async () =>
      (await como<{ n: number }>(A, `SELECT count(*)::int AS n FROM public.ejercicios_en_rutina`)).rows[0]!.n;
    const r1 = await sync(A, { rango: RANGO });
    await db.exec(`UPDATE public.perfiles SET estado_membresia = 'VENCIDA' WHERE id = '${A}'`);
    const r2 = await sync(A, versionesDe(r1));
    expect(await lecturaRls()).toBe(0);
    expect(r2.plan.sinCambios).toBeUndefined();
    expect(r2.plan.ejerciciosEnRutina).toEqual([]);
    expect(r2.plan.ejercicios).toEqual([]);

    await db.exec(`UPDATE public.perfiles SET estado_membresia = 'ACTIVA', estado_cuenta = 'BAJA_ADMINISTRATIVA' WHERE id = '${A}'`);
    const r3 = await sync(A, { rango: RANGO });
    expect(r3.plan.ejerciciosEnRutina).toEqual([]);
    await db.exec(`UPDATE public.perfiles SET estado_cuenta = 'ACTIVO' WHERE id = '${A}'`);
    const r4 = await sync(A, versionesDe(r3));
    expect(r4.plan.sinCambios).toBeUndefined();
    expect((r4.plan.ejerciciosEnRutina as unknown[]).length).toBeGreaterThan(0);
  });

  it("TRAMPA: la respuesta de un alumno no contiene ninguna fila de otro", async () => {
    const r = JSON.stringify(await sync(B, { rango: RANGO }));
    for (const ajeno of [A, fila("A", 1), fila("A", 2), fila("A", 10), fila("A", 20), fila("A", 30), fila("A", 31), fila("A", 40), fila("A", 50), fila("A", 60), EJ_1, EJ_2]) {
      expect(r, ajeno).not.toContain(ajeno);
    }
    expect(r).toContain(fila("B", 20));
  });

  it("TRAMPA: no hay forma de pedir los datos de otro alumno (sin parámetro de alumno; anon no ejecuta)", async () => {
    await expect(como(null, `SELECT public.sync_alumno(NULL)`)).rejects.toThrow(/permission denied/);
    await expect(
      como(A, `SELECT public.sync_alumno($1::jsonb, $2::uuid)`, [null, B]),
    ).rejects.toThrow(/does not exist/);
  });
});
