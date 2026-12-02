import { describe, it, expect, beforeAll, vi } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { guardarRutinaComoPlantilla } from "@/services/rutinas-service";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

const MIGRATION_FILE = "20261202200000_rutinas_inplace_plantilla_rangos.sql";

const COACH_A = "00000000-0000-0000-0000-0000000010a1";
const COACH_B = "00000000-0000-0000-0000-0000000010b2";
const ALUMNO_1 = "00000000-0000-0000-0000-0000000020a1";
const ALUMNO_2 = "00000000-0000-0000-0000-0000000020a2";
const EJ_PRESS = "10000000-0000-0000-0000-0000000010e1";
const EJ_REMO = "10000000-0000-0000-0000-0000000010e2";
const EJ_SENTADILLA = "10000000-0000-0000-0000-0000000010e3";

let db: PGlite;

async function como<T = Record<string, unknown>>(
  role: "authenticated" | "anon",
  userId: string | null,
  sql: string,
  params: unknown[] = [],
) {
  return db.transaction(async (tx: Transaction) => {
    const claims = userId ? { sub: userId, role } : { role };
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
    await tx.query(`SET LOCAL ROLE ${role}`);
    return tx.query<T>(sql, params);
  });
}

async function guardarComo(userId: string, payload: Record<string, unknown>): Promise<string> {
  const res = await como<{ id: string }>(
    "authenticated",
    userId,
    `SELECT public.guardar_rutina($1::jsonb)::text AS id`,
    [JSON.stringify(payload)],
  );
  return res.rows[0]!.id;
}

async function esperarError(promise: Promise<unknown>): Promise<{ message: string; code?: string }> {
  try {
    await promise;
  } catch (e) {
    return e as { message: string; code?: string };
  }
  throw new Error("Se esperaba un error y la operación tuvo éxito");
}

describe("GOZS-1061 (Refs #788): chk_eer_repeticiones_formato, guardar_rutina in-place, modo plantilla y tags", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(`
      INSERT INTO auth.users (id, email) VALUES
        ('${COACH_A}', 'coach.a@test.com'),
        ('${COACH_B}', 'coach.b@test.com'),
        ('${ALUMNO_1}', 'alumno1@test.com'),
        ('${ALUMNO_2}', 'alumno2@test.com');

      INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
        ('${COACH_A}', 'coach.a@test.com', 'Coach A', 'ENTRENADOR', NULL, 'ACTIVA'),
        ('${COACH_B}', 'coach.b@test.com', 'Coach B', 'ENTRENADOR', NULL, 'ACTIVA'),
        ('${ALUMNO_1}', 'alumno1@test.com', 'Alumno 1', 'ALUMNO', '${COACH_A}', 'ACTIVA'),
        ('${ALUMNO_2}', 'alumno2@test.com', 'Alumno 2', 'ALUMNO', '${COACH_A}', 'ACTIVA')
      ON CONFLICT (id) DO UPDATE SET
        email = EXCLUDED.email,
        nombre_completo = EXCLUDED.nombre_completo,
        rol = EXCLUDED.rol,
        profesor_asignado_id = EXCLUDED.profesor_asignado_id,
        estado_membresia = EXCLUDED.estado_membresia;

      INSERT INTO public.ejercicios (id, nombre) VALUES
        ('${EJ_PRESS}', 'Press Banca'),
        ('${EJ_REMO}', 'Remo con Barra'),
        ('${EJ_SENTADILLA}', 'Sentadilla Libre');
    `);
  }, 120_000);

  describe("1. Migración append-only, idempotencia y firmas", () => {
    it("tiene versión > 20261202180000, es idempotente y mantiene clonar_plan_entrenamiento y search_path", async () => {
      expect(MIGRATION_FILE > "20261202180000_backfill_rol_app_metadata.sql").toBe(true);
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRATION_FILE), "utf-8");
      await expect(aplicarMigracion(db, sql)).resolves.toBeUndefined();

      const chk = await db.query<{ convalidated: boolean }>(
        `SELECT convalidated FROM pg_constraint WHERE conname = 'chk_eer_repeticiones_formato'`,
      );
      expect(chk.rows[0]?.convalidated).toBe(true);

      const fn = await db.query<{ oid: string | null; proconfig: string[] | null }>(
        `SELECT p.oid::text AS oid, p.proconfig
         FROM pg_proc p
         JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public' AND p.proname = 'guardar_rutina'`,
      );
      expect(fn.rows).toHaveLength(1);
      expect(fn.rows[0]?.proconfig).toContain("search_path=public");

      const clonar = await db.query<{ oid: string | null }>(
        `SELECT to_regprocedure('public.clonar_plan_entrenamiento(uuid, text)')::text AS oid`,
      );
      expect(clonar.rows[0]?.oid).not.toBeNull();
    });
  });

  describe("2. chk_eer_repeticiones_formato: rangos con '/' y 'AL FALLO'", () => {
    it.each(["8/12", "1/100", "8/8", "AL FALLO", "al fallo", "10", "8-12", "3x10"])(
      "acepta '%s' al guardar vía guardar_rutina",
      async (reps) => {
        const planId = await guardarComo(COACH_A, {
          nombre: `Plan reps ${reps}`,
          dias: [
            {
              nombre: "Día 1",
              ejercicios: [
                {
                  ejercicio_id: EJ_PRESS,
                  series: 3,
                  repeticiones: reps,
                  descanso_segundos: 90,
                },
              ],
            },
          ],
        });
        expect(planId).toBeTruthy();
        const saved = await db.query<{ repeticiones: string }>(
          `SELECT er.repeticiones
           FROM public.ejercicios_en_rutina er
           JOIN public.dias_rutina d ON d.id = er.dia_id
           WHERE d.plan_id = $1`,
          [planId],
        );
        expect(saved.rows[0]?.repeticiones).toBe(reps);
      },
    );

    it.each(["12/8", "0/10", "8/101", "8 / 12"])(
      "rechaza '%s' con GZ010, mensaje humano con 8/12 y AL FALLO, y sin escribir filas",
      async (reps) => {
        const antes = (
          await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.planes_entrenamiento`)
        ).rows[0]!.n;

        const err = await esperarError(
          guardarComo(COACH_A, {
            nombre: `Plan inválido ${reps}`,
            dias: [
              {
                nombre: "Día 1",
                ejercicios: [
                  {
                    ejercicio_id: EJ_PRESS,
                    series: 3,
                    repeticiones: reps,
                    descanso_segundos: 90,
                  },
                ],
              },
            ],
          }),
        );

        expect(err.code).toBe("GZ010");
        expect(err.message).toContain("8/12");
        expect(err.message).toContain("AL FALLO");

        const despues = (
          await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.planes_entrenamiento`)
        ).rows[0]!.n;
        expect(despues).toBe(antes);
      },
    );
  });

  describe("3. Edición in-place con registro_sesiones, molestias, reordenamiento, tags y aislamiento", () => {
    it("conserva plan_id, dias_rutina.id, ejercicios_en_rutina.id, FKs históricas y tags sin tocar origen ni otros alumnos", async () => {
      // 1) Crear plantilla origen con tags
      const plantillaOrigenId = await guardarComo(COACH_A, {
        nombre: "Plantilla Fuerza Base",
        comentarios: "Bloque base",
        etiqueta: "STANDARD",
        tags: ["Fuerza"],
        estado: "ACTIVO",
        dias: [
          {
            nombre: "Día A",
            ejercicios: [
              { ejercicio_id: EJ_PRESS, series: 4, repeticiones: "6-8", descanso_segundos: 120 },
              { ejercicio_id: EJ_REMO, series: 3, repeticiones: "10", descanso_segundos: 90 },
            ],
          },
          {
            nombre: "Día B",
            ejercicios: [
              { ejercicio_id: EJ_SENTADILLA, series: 4, repeticiones: "5", descanso_segundos: 180 },
            ],
          },
        ],
      });

      // 2) Asignar a ALUMNO_1 (P1) y ALUMNO_2 (P2)
      const p1 = (
        await como<{ id: string }>(
          "authenticated",
          COACH_A,
          `SELECT public.asignar_rutina_a_alumno($1, $2)::text AS id`,
          [plantillaOrigenId, ALUMNO_1],
        )
      ).rows[0]!.id;

      const p2 = (
        await como<{ id: string }>(
          "authenticated",
          COACH_A,
          `SELECT public.asignar_rutina_a_alumno($1, $2)::text AS id`,
          [plantillaOrigenId, ALUMNO_2],
        )
      ).rows[0]!.id;

      const diasP1 = (
        await db.query<{ id: string; nombre: string; orden: number }>(
          `SELECT id::text, nombre, orden FROM public.dias_rutina WHERE plan_id = $1 ORDER BY orden ASC`,
          [p1],
        )
      ).rows;
      expect(diasP1).toHaveLength(2);
      const diaAId = diasP1[0]!.id;
      const diaBId = diasP1[1]!.id;

      const ejsDiaA = (
        await db.query<{ id: string; ejercicio_id: string }>(
          `SELECT id::text, ejercicio_id::text FROM public.ejercicios_en_rutina WHERE dia_id = $1 ORDER BY orden ASC`,
          [diaAId],
        )
      ).rows;
      const ejPressId = ejsDiaA[0]!.id;
      const ejRemoId = ejsDiaA[1]!.id;

      // 3) Registrar sesión en registro_sesiones (dia_id + dia_sugerido_id) y molestia en alumno_historial_dolor
      const sesionId = (
        await db.query<{ id: string }>(
          `INSERT INTO public.registro_sesiones (alumno_id, dia_id, dia_sugerido_id, fecha)
           VALUES ($1, $2, $3, '2026-12-01T15:00:00Z') RETURNING id::text`,
          [ALUMNO_1, diaAId, diaBId],
        )
      ).rows[0]!.id;

      const molestiaId = (
        await db.query<{ id: string }>(
          `INSERT INTO public.alumno_historial_dolor (alumno_id, ejercicio_id, zona_articular, eva, notas_alumno, sesion_id, ejercicio_en_rutina_id)
           VALUES ($1, $2, 'HOMBRO', 5, 'Molestia leve', $3, $4) RETURNING id::text`,
          [ALUMNO_1, EJ_PRESS, sesionId, ejPressId],
        )
      ).rows[0]!.id;

      // 4) Editar P1 in-place: reordenar días (B primero, A segundo), agregar día nuevo con ID temporal no-UUID,
      // modificar Press (conservando id) con reps '8/12', quitar Remo y agregar Sentadilla nueva, actualizar tags
      const planUpdatedAt = (
        await db.query<{ updated_at: string }>(
          `SELECT updated_at::text FROM public.planes_entrenamiento WHERE id = $1`,
          [p1],
        )
      ).rows[0]!.updated_at;

      const resultadoId = await guardarComo(COACH_A, {
        plan_id: p1,
        como_nueva: false,
        version: planUpdatedAt,
        nombre: "Plan Alumno 1 Ajustado",
        comentarios: "Ajuste por molestia en hombro",
        etiqueta: "STANDARD",
        tags: ["Fuerza", "Rehabilitación"],
        dias: [
          {
            id: diaBId,
            nombre: "Día B (ahora 1)",
            ejercicios: [
              { ejercicio_id: EJ_SENTADILLA, series: 4, repeticiones: "8/12", descanso_segundos: 150 },
            ],
          },
          {
            id: diaAId,
            nombre: "Día A (ahora 2)",
            ejercicios: [
              {
                id: ejPressId,
                ejercicio_id: EJ_PRESS,
                series: 3,
                repeticiones: "8/12",
                descanso_segundos: 120,
                notas: "Bajar carga",
              },
              {
                id: "temp-client-ej-id",
                ejercicio_id: EJ_SENTADILLA,
                series: 2,
                repeticiones: "AL FALLO",
                descanso_segundos: 60,
              },
            ],
          },
          {
            id: "temp-client-day-id",
            nombre: "Día C (nuevo)",
            ejercicios: [
              { ejercicio_id: EJ_REMO, series: 3, repeticiones: "10/15", descanso_segundos: 90 },
            ],
          },
        ],
      });

      // Mismo plan_id
      expect(resultadoId).toBe(p1);

      // Tags, nombre, estado intactos en P1
      const planP1 = (
        await db.query<{ nombre: string; estado: string; tags: string[]; alumno_id: string }>(
          `SELECT nombre, estado::text, tags, alumno_id::text FROM public.planes_entrenamiento WHERE id = $1`,
          [p1],
        )
      ).rows[0]!;
      expect(planP1).toEqual({
        nombre: "Plan Alumno 1 Ajustado",
        estado: "ACTIVO",
        tags: ["Fuerza", "Rehabilitación"],
        alumno_id: ALUMNO_1,
      });

      // Días conservan IDs originales con nuevo orden y día C creado
      const diasPost = (
        await db.query<{ id: string; nombre: string; orden: number }>(
          `SELECT id::text, nombre, orden FROM public.dias_rutina WHERE plan_id = $1 ORDER BY orden ASC`,
          [p1],
        )
      ).rows;
      expect(diasPost).toHaveLength(3);
      expect(diasPost[0]).toEqual({ id: diaBId, nombre: "Día B (ahora 1)", orden: 1 });
      expect(diasPost[1]).toEqual({ id: diaAId, nombre: "Día A (ahora 2)", orden: 2 });
      expect(diasPost[2]!.nombre).toBe("Día C (nuevo)");

      // Ejercicios en Día A: ejPressId conservado y actualizado, ejRemoId eliminado, nuevo agregado
      const ejsPost = (
        await db.query<{ id: string; repeticiones: string; notas: string | null }>(
          `SELECT id::text, repeticiones, notas FROM public.ejercicios_en_rutina WHERE dia_id = $1 ORDER BY orden ASC`,
          [diaAId],
        )
      ).rows;
      expect(ejsPost).toHaveLength(2);
      expect(ejsPost[0]).toEqual({ id: ejPressId, repeticiones: "8/12", notas: "Bajar carga" });
      expect(ejsPost[1]!.repeticiones).toBe("AL FALLO");
      expect(ejsPost.some((e) => e.id === ejRemoId)).toBe(false);

      // FKs históricas intactas (NO quedaron en NULL)
      const sesionPost = (
        await db.query<{ dia_id: string | null; dia_sugerido_id: string | null }>(
          `SELECT dia_id::text, dia_sugerido_id::text FROM public.registro_sesiones WHERE id = $1`,
          [sesionId],
        )
      ).rows[0]!;
      expect(sesionPost).toEqual({ dia_id: diaAId, dia_sugerido_id: diaBId });

      const molestiaPost = (
        await db.query<{ ejercicio_en_rutina_id: string | null }>(
          `SELECT ejercicio_en_rutina_id::text FROM public.alumno_historial_dolor WHERE id = $1`,
          [molestiaId],
        )
      ).rows[0]!;
      expect(molestiaPost.ejercicio_en_rutina_id).toBe(ejPressId);

      // Omitir tags en edición in-place conserva los tags actuales sin borrarlos
      await guardarComo(COACH_A, {
        plan_id: p1,
        como_nueva: false,
        nombre: "Plan Alumno 1 Ajustado",
        comentarios: "Ajuste por molestia en hombro",
        etiqueta: "STANDARD",
        dias: [
          {
            id: diaBId,
            nombre: "Día B (ahora 1)",
            ejercicios: [
              { ejercicio_id: EJ_SENTADILLA, series: 4, repeticiones: "8/12", descanso_segundos: 150 },
            ],
          },
          {
            id: diaAId,
            nombre: "Día A (ahora 2)",
            ejercicios: [
              {
                id: ejPressId,
                ejercicio_id: EJ_PRESS,
                series: 3,
                repeticiones: "8/12",
                descanso_segundos: 120,
                notas: "Bajar carga",
              },
            ],
          },
        ],
      });
      const tagsConservados = (
        await db.query<{ tags: string[] }>(`SELECT tags FROM public.planes_entrenamiento WHERE id = $1`, [p1])
      ).rows[0]!.tags;
      expect(tagsConservados).toEqual(["Fuerza", "Rehabilitación"]);

      // Tags inválidos se rechazan con GZ010
      const errTagInvalido = await esperarError(
        guardarComo(COACH_A, {
          plan_id: p1,
          como_nueva: false,
          nombre: "Plan Tag Inválido",
          tags: ["TagInexistente"],
          dias: [{ id: diaAId, nombre: "Día A", ejercicios: [] }],
        }),
      );
      expect(errTagInvalido.code).toBe("GZ010");

      // Control optimista GZ011 sigue vigente si version está vieja
      const conflicto = await esperarError(
        guardarComo(COACH_A, {
          plan_id: p1,
          version: "2020-01-01T00:00:00Z",
          nombre: "Conflicto",
          dias: [{ id: diaAId, nombre: "Día A", ejercicios: [] }],
        }),
      );
      expect(conflicto.code).toBe("GZ011");

      // Plantilla origen y plan de ALUMNO_2 sin cambios
      const origenPost = (
        await db.query<{ nombre: string; tags: string[] }>(
          `SELECT nombre, tags FROM public.planes_entrenamiento WHERE id = $1`,
          [plantillaOrigenId],
        )
      ).rows[0]!;
      expect(origenPost).toEqual({ nombre: "Plantilla Fuerza Base", tags: ["Fuerza"] });

      const p2Post = (
        await db.query<{ nombre: string; tags: string[] }>(
          `SELECT nombre, tags FROM public.planes_entrenamiento WHERE id = $1`,
          [p2],
        )
      ).rows[0]!;
      expect(p2Post).toEqual({ nombre: "Plantilla Fuerza Base", tags: ["Fuerza"] });
    });
  });

  describe("4. Modo plantilla reutilizable (como_plantilla: true) y seguridad RLS", () => {
    it("con dias explícitos y sin dias (desde menú '…') crea PLANTILLA independiente y deja ACTIVO el plan del alumno", async () => {
      const plantillaBase = await guardarComo(COACH_A, {
        nombre: "Base Hipertrofia",
        comentarios: "Comentarios base",
        etiqueta: "STANDARD",
        tags: ["Hipertrofia"],
        estado: "ACTIVO",
        dias: [
          {
            nombre: "Upper",
            ejercicios: [
              {
                ejercicio_id: EJ_PRESS,
                series: 4,
                repeticiones: "8/12",
                descanso_segundos: 90,
                rpe_objetivo: "8",
                notas: "Controlado",
                es_superserie: true,
                grupo_superserie: 1,
                es_unilateral: true,
              },
              {
                ejercicio_id: EJ_REMO,
                series: 4,
                repeticiones: "10/12",
                descanso_segundos: 90,
                es_superserie: true,
                grupo_superserie: 1,
              },
            ],
          },
        ],
      });

      const planAlumnoId = (
        await como<{ id: string }>(
          "authenticated",
          COACH_A,
          `SELECT public.asignar_rutina_a_alumno($1, $2)::text AS id`,
          [plantillaBase, ALUMNO_1],
        )
      ).rows[0]!.id;

      // Caso A: como_plantilla = true SIN dias (clon directo desde plan_id en menú '…')
      const plantillaClonDirecto = await guardarComo(COACH_A, {
        plan_id: planAlumnoId,
        como_plantilla: true,
        nombre: "Plantilla Desde Menú",
        estado: "ACTIVO",
      });
      expect(plantillaClonDirecto).not.toBe(planAlumnoId);

      const metaDirecta = (
        await db.query<{
          alumno_id: string | null;
          tipo: string;
          estado: string;
          plan_origen_id: string | null;
          comentarios: string | null;
          etiqueta: string | null;
          tags: string[];
        }>(
          `SELECT alumno_id::text, tipo, estado::text, plan_origen_id::text, comentarios, etiqueta, tags
           FROM public.planes_entrenamiento WHERE id = $1`,
          [plantillaClonDirecto],
        )
      ).rows[0]!;
      expect(metaDirecta).toEqual({
        alumno_id: null,
        tipo: "PLANTILLA",
        estado: "ACTIVO",
        plan_origen_id: planAlumnoId,
        comentarios: "Comentarios base",
        etiqueta: "STANDARD",
        tags: ["Hipertrofia"],
      });

      const ejsClonDirecto = (
        await db.query<{ repeticiones: string; es_superserie: boolean; es_unilateral: boolean }>(
          `SELECT er.repeticiones, er.es_superserie, er.es_unilateral
           FROM public.ejercicios_en_rutina er
           JOIN public.dias_rutina d ON d.id = er.dia_id
           WHERE d.plan_id = $1 ORDER BY er.orden ASC`,
          [plantillaClonDirecto],
        )
      ).rows;
      expect(ejsClonDirecto).toEqual([
        { repeticiones: "8/12", es_superserie: true, es_unilateral: true },
        { repeticiones: "10/12", es_superserie: true, es_unilateral: false },
      ]);

      // Caso B: como_plantilla = true CON dias editados (desde Constructor)
      const plantillaDesdeConstructor = await guardarComo(COACH_A, {
        plan_id: planAlumnoId,
        alumno_id: ALUMNO_1, // aunque venga en payload, como_plantilla DEBE guardar alumno_id = NULL
        como_plantilla: true,
        nombre: "Plantilla Desde Constructor",
        comentarios: "Editada antes de guardar como plantilla",
        tags: ["Potencia"],
        estado: "BORRADOR",
        dias: [
          {
            nombre: "Día Potencia",
            ejercicios: [
              { ejercicio_id: EJ_SENTADILLA, series: 5, repeticiones: "3/5", descanso_segundos: 180 },
            ],
          },
        ],
      });

      const metaConstructor = (
        await db.query<{ alumno_id: string | null; tipo: string; estado: string; tags: string[] }>(
          `SELECT alumno_id::text, tipo, estado::text, tags
           FROM public.planes_entrenamiento WHERE id = $1`,
          [plantillaDesdeConstructor],
        )
      ).rows[0]!;
      expect(metaConstructor).toEqual({
        alumno_id: null,
        tipo: "PLANTILLA",
        estado: "BORRADOR",
        tags: ["Potencia"],
      });

      // El plan del alumno permanece intacto y ACTIVO
      const planAlumnoPost = (
        await db.query<{ estado: string; fecha_fin: string | null; nombre: string }>(
          `SELECT estado::text, fecha_fin::text, nombre FROM public.planes_entrenamiento WHERE id = $1`,
          [planAlumnoId],
        )
      ).rows[0]!;
      expect(planAlumnoPost).toEqual({
        estado: "ACTIVO",
        fecha_fin: null,
        nombre: "Base Hipertrofia",
      });

      // Seguridad: COACH_B (ajeno) NO puede editar ni clonar como plantilla el plan del alumno de COACH_A
      const errAjenoEdit = await esperarError(
        guardarComo(COACH_B, {
          plan_id: planAlumnoId,
          nombre: "Hack",
          dias: [{ nombre: "Día 1", ejercicios: [{ ejercicio_id: EJ_PRESS, series: 3, repeticiones: "10" }] }],
        }),
      );
      expect(errAjenoEdit.code).toBe("GZ010");

      const errAjenoPlantilla = await esperarError(
        guardarComo(COACH_B, {
          plan_id: planAlumnoId,
          como_plantilla: true,
          nombre: "Robo Plantilla",
        }),
      );
      expect(errAjenoPlantilla.code).toBe("GZ010");

      // Seguridad: ALUMNO_1 NO puede editar ni clonar como plantilla
      const errAlumnoEdit = await esperarError(
        guardarComo(ALUMNO_1, {
          plan_id: planAlumnoId,
          nombre: "Autoedición",
          dias: [{ nombre: "Día 1", ejercicios: [{ ejercicio_id: EJ_PRESS, series: 3, repeticiones: "10" }] }],
        }),
      );
      expect(errAlumnoEdit.code).toBe("GZ010");

      const errAlumnoPlantilla = await esperarError(
        guardarComo(ALUMNO_1, {
          plan_id: planAlumnoId,
          como_plantilla: true,
          nombre: "Autoplantilla",
        }),
      );
      expect(errAlumnoPlantilla.code).toBe("GZ010");

      // Seguridad: anon no puede invocar guardar_rutina (42501)
      const errAnon = await esperarError(
        como("anon", null, `SELECT public.guardar_rutina($1::jsonb)`, [
          JSON.stringify({ plan_id: planAlumnoId, como_plantilla: true, nombre: "Anon" }),
        ]),
      );
      expect(errAnon.code).toBe("42501");

      // Plantilla compartida con COACH_B: puede guardarla como plantilla propia pero NO editarla in-place
      await db.query(
        `INSERT INTO public.planes_compartidos (plan_id, profesor_id, compartido_por) VALUES ($1, $2, $3)`,
        [plantillaBase, COACH_B, COACH_A],
      );

      const errCompartidaEdit = await esperarError(
        guardarComo(COACH_B, {
          plan_id: plantillaBase,
          nombre: "Edición indebida",
          dias: [{ nombre: "Día 1", ejercicios: [{ ejercicio_id: EJ_PRESS, series: 3, repeticiones: "10" }] }],
        }),
      );
      expect(errCompartidaEdit.code).toBe("GZ010");

      const copiaCompartidaId = await guardarComo(COACH_B, {
        plan_id: plantillaBase,
        como_plantilla: true,
        nombre: "Mi Copia Compartida",
      });
      const copiaCompartida = (
        await db.query<{ profesor_id: string; alumno_id: string | null; tipo: string }>(
          `SELECT profesor_id::text, alumno_id::text, tipo FROM public.planes_entrenamiento WHERE id = $1`,
          [copiaCompartidaId],
        )
      ).rows[0]!;
      expect(copiaCompartida).toEqual({
        profesor_id: COACH_B,
        alumno_id: null,
        tipo: "PLANTILLA",
      });
    });
  });

  describe("5. Servicio TypeScript guardarRutinaComoPlantilla", () => {
    it("invoca guardar_rutina con como_plantilla: true y estado ACTIVO", async () => {
      const rpc = vi.fn().mockResolvedValue({ data: "nueva-plantilla-id", error: null });
      const client = { rpc } as unknown as SupabaseClient<Database>;

      const id = await guardarRutinaComoPlantilla("plan-alumno-1", "Mi Plantilla", client);
      expect(id).toBe("nueva-plantilla-id");
      expect(rpc).toHaveBeenCalledWith("guardar_rutina", {
        p_payload: {
          plan_id: "plan-alumno-1",
          como_plantilla: true,
          nombre: "Mi Plantilla",
          estado: "ACTIVO",
        },
      });
    });

    it("propaga el mensaje humano en GZ010 y usa mensaje genérico para errores técnicos", async () => {
      const rpcGz010 = vi.fn().mockResolvedValue({
        data: null,
        error: { code: "GZ010", message: "No tienes permiso para guardar esta rutina como plantilla" },
      });
      await expect(
        guardarRutinaComoPlantilla("plan-1", "Copia", { rpc: rpcGz010 } as unknown as SupabaseClient<Database>),
      ).rejects.toThrow("No tienes permiso para guardar esta rutina como plantilla");

      const rpcTech = vi.fn().mockResolvedValue({
        data: null,
        error: { code: "42501", message: "permission denied for function guardar_rutina" },
      });
      await expect(
        guardarRutinaComoPlantilla("plan-1", "Copia", { rpc: rpcTech } as unknown as SupabaseClient<Database>),
      ).rejects.toThrow("No pudimos guardar la rutina como plantilla. Intenta de nuevo.");
    });
  });
});
