// GOZS-1713 (SEC-01) · fn_proteger_campos_perfil protege perfiles.email: el propio usuario no lo
// cambia por PATCH directo; el entrenador del alumno y el admin sí. La edición normal sigue andando.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";
import { como, sqlMigracion } from "./helpers/rls-conjuntos";
import { H, MIGRACION_1713, SEMILLA_1713, aplicarHardening, intentar } from "./helpers/hardening-1713";

let db: PGlite;

beforeAll(async () => {
  db = await crearDbMigrada();
  await db.exec(SEMILLA_1713);
}, 240_000);

afterAll(async () => {
  await db?.close();
});

const cambiarEmail = (uid: string, email: string) =>
  `UPDATE public.perfiles SET email = '${email}' WHERE id = '${uid}'`;

describe("SEC-01 · email del perfil protegido", () => {
  it("GIVEN la migración WHEN se busca THEN existe", () => {
    expect(sqlMigracion(MIGRACION_1713)).not.toBeNull();
  });

  it("GIVEN un alumno WHEN cambia su propio email THEN 42501", async () => {
    const r = await como(db, H.ALUMNO_A, () => intentar(db, cambiarEmail(H.ALUMNO_A, "otro@t1713")));
    expect(r).toBe("42501");
  });

  it("GIVEN un entrenador WHEN cambia su propio email THEN 42501", async () => {
    const r = await como(db, H.COACH_A, () => intentar(db, cambiarEmail(H.COACH_A, "otro-coach@t1713")));
    expect(r).toBe("42501");
  });

  it("GIVEN un alumno WHEN edita su nombre preferido THEN OK y el email no cambia", async () => {
    const r = await como(db, H.ALUMNO_A, async () => {
      const filas = await db.query(
        `UPDATE public.perfiles SET nombre_preferido = 'Ale' WHERE id = '${H.ALUMNO_A}'`,
      );
      const leido = await db.query<{ nombre_preferido: string; email: string }>(
        `SELECT nombre_preferido, email FROM public.perfiles WHERE id = '${H.ALUMNO_A}'`,
      );
      return { filas: filas.affectedRows, ...leido.rows[0] };
    });
    expect(r).toEqual({ filas: 1, nombre_preferido: "Ale", email: "aa@t1713" });
  });

  it("GOZS-1766: GIVEN el entrenador asignado (COACH) WHEN corrige el email del alumno THEN 42501", async () => {
    const r = await como(db, H.COACH_A, () => intentar(db, cambiarEmail(H.ALUMNO_A, "nuevo@t1713")));
    expect(r).toBe("42501");
    const e = await db.query<{ email: string }>(`SELECT email FROM public.perfiles WHERE id = '${H.ALUMNO_A}'`);
    expect(e.rows[0]!.email).toBe("aa@t1713");
  });

  it("GOZS-1766: GIVEN el head coach WHEN corrige el email del alumno THEN 1 fila", async () => {
    const r = await como(db, H.ADMIN, () => intentar(db, cambiarEmail(H.ALUMNO_A, "nuevo@t1713")));
    expect(r).toBe(1);
  });

  it("GIVEN un admin WHEN cambia un email THEN 1 fila", async () => {
    const r = await como(db, H.ADMIN, () => intentar(db, cambiarEmail(H.ALUMNO_B, "nuevo-b@t1713")));
    expect(r).toBe(1);
  });

  it("GIVEN la migración WHEN se reaplica sobre una base ya parcheada THEN no falla ni cambia la función", async () => {
    // GOZS-1826 cambió auth.uid()/auth.role() por los helpers de identidad: se comparan sin ese cambio.
    const def = async () =>
      (await db.query<{ d: string }>(`SELECT pg_get_functiondef('public.fn_proteger_campos_perfil()'::regprocedure) AS d`))
        .rows[0]!.d.replace(/private\.uid_actual\(\)/g, "auth.uid()").replace(/private\.rol_actual\(\)/g, "auth.role()");
    const antes = await def();
    expect(await aplicarHardening(db)).toBe(true);
    expect(await def()).toBe(antes);
    expect(antes).toMatch(/NEW\.email IS DISTINCT FROM OLD\.email/);
  });
});
