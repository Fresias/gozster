import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada, MEMBRESIAS_SIN_TRIGGER } from "./helpers/pglite-migrada";

// GOZS-1642 (OPT-09): la huella del bloque `plan` de `sync_alumno` ignora `perfiles.updated_at` y
// `ultimo_entreno_at`, que suben con cada sesión COMPLETADA. Cualquier otro cambio real del perfil
// sigue invalidando el plan, y `sync_studio` sigue enterándose del último entreno.

const id = (n: number) => `00000000-0000-4000-8000-${(0x1642000 + n).toString(16).padStart(12, "0")}`;
const COACH = id(0xc1);
const A = id(0xa1);
const PLAN = id(0x01);
const DIA_1 = id(0x10);
const DIA_2 = id(0x11);
const EJ_1 = id(0xe1);
const EJ_2 = id(0xe2);

type Bloque = { version: string; sinCambios?: true } & Record<string, unknown>;
type Respuesta = { plan: Bloque; sesiones: Bloque; racha: Bloque };
type Perfil = { id: string } & Record<string, unknown>;

let db: PGlite;
let sesionN = 0x30;

function como<T>(uid: string, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub: uid, role: "authenticated" }),
    ]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql, params);
  });
}

async function sync(versiones: Record<string, unknown> | null): Promise<Respuesta> {
  const r = await como<{ r: Respuesta }>(A, `SELECT public.sync_alumno($1::jsonb) AS r`, [
    versiones === null ? null : JSON.stringify(versiones),
  ]);
  return r.rows[0]!.r;
}

const versionesDe = (r: Respuesta) => ({ plan: r.plan.version, sesiones: r.sesiones.version, racha: r.racha.version });
const perfilDe = (r: Respuesta) => (r.plan.alumnos as Perfil[])[0]!;

async function perfilCrudo() {
  const r = await db.query<{ updated_at: string; ultimo_entreno_at: string | null }>(
    `SELECT updated_at::text, ultimo_entreno_at::text FROM public.perfiles WHERE id = $1`,
    [A],
  );
  return r.rows[0]!;
}

/** Cierra una sesión del alumno: inserta EN_CURSO y la pasa a COMPLETADA (dispara fn_actualizar_ultimo_entreno). */
async function completarSesion() {
  const sid = id(sesionN++);
  await db.query(
    `INSERT INTO public.registro_sesiones (id, alumno_id, dia_id, fecha, estado) VALUES ($1, $2, $3, now(), 'EN_CURSO')`,
    [sid, A, DIA_1],
  );
  await db.query(`UPDATE public.registro_sesiones SET estado = 'COMPLETADA' WHERE id = $1`, [sid]);
}

beforeAll(async () => {
  db = await crearDbMigrada();
  await db.exec(`
    SET session_replication_role = replica;
    INSERT INTO auth.users (id, email) VALUES ('${COACH}', 'c@t1642'), ('${A}', 'a@t1642');
    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia, estado_cuenta, peso_corporal_kg)
    VALUES
      ('${COACH}', 'c@t1642', 'Coach 1642', 'ENTRENADOR', NULL, 'ACTIVA', 'ACTIVO', NULL),
      ('${A}', 'a@t1642', 'Alumna 1642', 'ALUMNO', '${COACH}', 'ACTIVA', 'ACTIVO', 70)
    ON CONFLICT (id) DO NOTHING;
    INSERT INTO public.ejercicios (id, nombre) VALUES ('${EJ_1}', 'Sentadilla 1642'), ('${EJ_2}', 'Press 1642');
    INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre, estado, tipo)
    VALUES ('${PLAN}', '${COACH}', '${A}', 'Plan 1642', 'ACTIVO', 'DE_ALUMNO');
    INSERT INTO public.dias_rutina (id, plan_id, nombre, orden) VALUES
      ('${DIA_1}', '${PLAN}', 'Día 1', 1), ('${DIA_2}', '${PLAN}', 'Día 2', 2);
    INSERT INTO public.ejercicios_en_rutina (id, dia_id, ejercicio_id, orden, series, repeticiones) VALUES
      ('${id(0x20)}', '${DIA_1}', '${EJ_1}', 1, 3, '8'),
      ('${id(0x21)}', '${DIA_2}', '${EJ_2}', 1, 3, '10');
    SET session_replication_role = origin;
    ${MEMBRESIAS_SIN_TRIGGER}
  `);
}, 120_000);

afterAll(async () => {
  await db?.close();
});

describe("GOZS-1642 (OPT-09) · huella del plan sin campos que cambian al entrenar", () => {
  it("GHERKIN 1 · completar una sesión sube perfiles.updated_at pero el plan vuelve sinCambios y sesiones completo", async () => {
    const r1 = await sync(null);
    expect(r1.plan.sinCambios).toBeUndefined();
    const antes = await perfilCrudo();

    await completarSesion();

    const despues = await perfilCrudo();
    expect(despues.updated_at).not.toBe(antes.updated_at);
    expect(despues.ultimo_entreno_at).not.toBe(antes.ultimo_entreno_at);

    const r2 = await sync(versionesDe(r1));
    expect(r2.plan).toEqual({ version: r1.plan.version, sinCambios: true });
    expect(r2.sesiones.sinCambios).toBeUndefined();
    expect((r2.sesiones.recientes as unknown[]).length).toBe(1);
    // El bloque plan pesa menos de 100 bytes (criterio de Verificación de la spec).
    expect(JSON.stringify(r2.plan).length).toBeLessThan(100);
  });

  it("un UPDATE del perfil que no cambia valores tampoco invalida el plan", async () => {
    const r1 = await sync(null);
    await db.query(`UPDATE public.perfiles SET nombre_completo = nombre_completo WHERE id = $1`, [A]);
    const r2 = await sync(versionesDe(r1));
    expect(r2.plan.sinCambios).toBe(true);
  });

  it("GHERKIN 2 · cambiar peso_corporal_kg o nombre_preferido devuelve el plan completo con el valor nuevo", async () => {
    const r1 = await sync(null);
    await db.query(`UPDATE public.perfiles SET peso_corporal_kg = 74.5 WHERE id = $1`, [A]);
    const r2 = await sync(versionesDe(r1));
    expect(r2.plan.sinCambios).toBeUndefined();
    expect(Number(perfilDe(r2).peso_corporal_kg)).toBe(74.5);

    await db.query(`UPDATE public.perfiles SET nombre_preferido = 'Ali' WHERE id = $1`, [A]);
    const r3 = await sync(versionesDe(r2));
    expect(r3.plan.sinCambios).toBeUndefined();
    expect(perfilDe(r3).nombre_preferido).toBe("Ali");
  });

  // TRAMPA 2: una lista corta de campos se olvidaría de estado_cuenta o tambien_entrena.
  const CAMPOS: [campo: string, set: string, restaurar: string][] = [
    ["nombre_completo", "nombre_completo = 'Alumna Renombrada'", "nombre_completo = 'Alumna 1642'"],
    ["nombre_preferido", "nombre_preferido = 'Otra'", "nombre_preferido = NULL"],
    ["rol", "rol = 'ENTRENADOR'", "rol = 'ALUMNO'"],
    ["tambien_entrena", "tambien_entrena = true", "tambien_entrena = false"],
    ["onboarding_completado", "onboarding_completado = NOT onboarding_completado", "onboarding_completado = NOT onboarding_completado"],
    ["cuestionario_requerido", "cuestionario_requerido = NOT cuestionario_requerido", "cuestionario_requerido = NOT cuestionario_requerido"],
    ["nivel_vista_alumno", "nivel_vista_alumno = 'TECNICA'", "nivel_vista_alumno = 'SIMPLE'"],
    ["peso_corporal_kg", "peso_corporal_kg = 81", "peso_corporal_kg = 70"],
    ["sexo", "sexo = 'F'", "sexo = NULL"],
    ["estado_membresia", "estado_membresia = 'VENCIDA'", "estado_membresia = 'ACTIVA'"],
    ["estado_cuenta", "estado_cuenta = 'SUSPENDIDO'", "estado_cuenta = 'ACTIVO'"],
  ];

  it.each(CAMPOS)("TRAMPA · cambiar %s invalida el plan", async (campo, set, restaurar) => {
    const r1 = await sync(null);
    await db.exec(`UPDATE public.perfiles SET ${set} WHERE id = '${A}'`);
    const r2 = await sync(versionesDe(r1));
    expect(r2.plan.sinCambios, campo).toBeUndefined();
    expect(r2.plan.version, campo).not.toBe(r1.plan.version);
    await db.exec(`UPDATE public.perfiles SET ${restaurar} WHERE id = '${A}'`);
  });

  it("GHERKIN 3 y 4 · VENCIDA devuelve el plan sin ejercicios; volver a ACTIVA lo devuelve con ejercicios", async () => {
    const r1 = await sync(null);
    expect((r1.plan.ejerciciosEnRutina as unknown[]).length).toBe(2);

    await db.query(`UPDATE public.perfiles SET estado_membresia = 'VENCIDA' WHERE id = $1`, [A]);
    const r2 = await sync(versionesDe(r1));
    expect(r2.plan.sinCambios).toBeUndefined();
    expect(r2.plan.ejerciciosEnRutina).toEqual([]);

    await db.query(`UPDATE public.perfiles SET estado_membresia = 'ACTIVA' WHERE id = $1`, [A]);
    const r3 = await sync(versionesDe(r2));
    expect(r3.plan.sinCambios).toBeUndefined();
    expect((r3.plan.ejerciciosEnRutina as unknown[]).length).toBe(2);
    expect((r3.plan.ejercicios as unknown[]).length).toBe(2);
  });

  it("GHERKIN 5 · el entrenador edita un ejercicio del plan: el plan vuelve completo", async () => {
    const r1 = await sync(null);
    await db.query(`UPDATE public.ejercicios SET nombre = 'Sentadilla búlgara 1642' WHERE id = $1`, [EJ_1]);
    const r2 = await sync(versionesDe(r1));
    expect(r2.plan.sinCambios).toBeUndefined();
    expect((r2.plan.ejercicios as { id: string; nombre: string }[]).find((e) => e.id === EJ_1)?.nombre).toBe(
      "Sentadilla búlgara 1642",
    );

    await db.query(`UPDATE public.ejercicios_en_rutina SET series = 5 WHERE id = $1`, [id(0x21)]);
    const r3 = await sync(versionesDe(r2));
    expect(r3.plan.sinCambios).toBeUndefined();
  });

  it("TRAMPA 1 · sync_studio sigue cambiando la versión de directorio cuando el alumno entrena", async () => {
    const studio = async (versiones: unknown) =>
      (
        await como<{ r: { versiones: { directorio: string } } }>(COACH, `SELECT public.sync_studio($1::jsonb) AS r`, [
          versiones === null ? null : JSON.stringify(versiones),
        ])
      ).rows[0]!.r;
    const s1 = await studio(null);
    const a1 = await sync(null);

    await completarSesion();

    const s2 = await studio(s1.versiones);
    expect(s2.versiones.directorio).not.toBe(s1.versiones.directorio);
    // Y el alumno, en la misma situación, no vuelve a bajar el plan.
    expect((await sync(versionesDe(a1))).plan.sinCambios).toBe(true);
  });
});
