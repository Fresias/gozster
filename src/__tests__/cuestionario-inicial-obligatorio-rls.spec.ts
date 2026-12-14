import * as fs from "node:fs";
import * as path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// GOZS-1495: cuestionario inicial obligatorio. RLS y triggers sobre Postgres real (PGlite).

const MIGRACION = "20261221120000_cuestionario_inicial_obligatorio.sql";

const ADMIN = "00000000-0000-0000-0000-0000001495a0";
const COACH = "00000000-0000-0000-0000-0000001495c1";
const OTRO_COACH = "00000000-0000-0000-0000-0000001495c2";
const ALUMNO = "00000000-0000-0000-0000-0000001495a1";
const ALUMNO_AJENO = "00000000-0000-0000-0000-0000001495a2";

type Rol = "anon" | "authenticated" | "service_role";

let db: PGlite;

function como<T>(rol: Rol, sub: string | null, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify(sub ? { sub, role: rol } : { role: rol }),
    ]);
    await tx.query(`SET LOCAL ROLE ${rol}`);
    return tx.query<T>(sql, params);
  });
}

async function codigoError(p: Promise<unknown>): Promise<string | null> {
  try {
    await p;
    return null;
  } catch (e) {
    return (e as { code?: string }).code ?? "error";
  }
}

const INSERT_CUESTIONARIO = `
  INSERT INTO public.alumno_cuestionario_inicial
    (alumno_id, objetivo_principal, dias_disponibles_semana, minutos_por_sesion, tiene_lesiones, zonas_lesion,
     molestias_o_lesiones_previas, lugar_entrenamiento)
  VALUES ($1, 'Fuerza', 3, 60, $2, $3::text[], $4, 'GYM')`;

const leerCuestionario = (alumnoId: string) =>
  db.query<{ objetivo_principal: string; dias_disponibles_semana: number }>(
    `SELECT objetivo_principal, dias_disponibles_semana FROM public.alumno_cuestionario_inicial WHERE alumno_id = $1`,
    [alumnoId],
  );

describe("GOZS-1495: cuestionario inicial obligatorio (RLS)", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    // Idempotencia: la migración se puede reaplicar sin error.
    await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRACION), "utf-8"));
    await db.exec(`
      INSERT INTO auth.users (id, email) VALUES
        ('${ADMIN}','admin@t'),('${COACH}','c1@t'),('${OTRO_COACH}','c2@t'),('${ALUMNO}','a1@t'),('${ALUMNO_AJENO}','a2@t');
      INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id) VALUES
        ('${ADMIN}','admin@t','Admin','ADMIN',NULL),
        ('${COACH}','c1@t','Coach','ENTRENADOR',NULL),
        ('${OTRO_COACH}','c2@t','Otro coach','ENTRENADOR',NULL),
        ('${ALUMNO}','a1@t','Alumno','ALUMNO','${COACH}'),
        ('${ALUMNO_AJENO}','a2@t','Alumno ajeno','ALUMNO','${OTRO_COACH}')
      ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id;
    `);
  }, 120_000);

  describe("perfiles.cuestionario_requerido", () => {
    it("arranca apagado para cualquier alumno", async () => {
      const { rows } = await db.query<{ cuestionario_requerido: boolean }>(
        `SELECT cuestionario_requerido FROM public.perfiles WHERE id = $1`,
        [ALUMNO],
      );
      expect(rows[0]?.cuestionario_requerido).toBe(false);
    });

    it("el entrenador del alumno lo pide desde el alta", async () => {
      const res = await como("authenticated", COACH, `UPDATE public.perfiles SET cuestionario_requerido = true WHERE id = $1`, [ALUMNO]);
      expect(res.affectedRows).toBe(1);
      const { rows } = await db.query<{ cuestionario_requerido: boolean }>(
        `SELECT cuestionario_requerido FROM public.perfiles WHERE id = $1`,
        [ALUMNO],
      );
      expect(rows[0]?.cuestionario_requerido).toBe(true);
    });

    it("el alumno no puede apagarlo para saltearse el cuestionario", async () => {
      expect(
        await codigoError(
          como("authenticated", ALUMNO, `UPDATE public.perfiles SET cuestionario_requerido = false WHERE id = $1`, [ALUMNO]),
        ),
      ).toBe("42501");
      const { rows } = await db.query<{ cuestionario_requerido: boolean }>(
        `SELECT cuestionario_requerido FROM public.perfiles WHERE id = $1`,
        [ALUMNO],
      );
      expect(rows[0]?.cuestionario_requerido).toBe(true);
    });

    it("el alumno sigue pudiendo editar otros datos propios (no se rompe el UPDATE de su perfil)", async () => {
      const res = await como("authenticated", ALUMNO, `UPDATE public.perfiles SET nombre_preferido = 'Ale' WHERE id = $1`, [ALUMNO]);
      expect(res.affectedRows).toBe(1);
    });

    it("otro coach no puede pedirlo para un alumno ajeno", async () => {
      const res = await como(
        "authenticated",
        OTRO_COACH,
        `UPDATE public.perfiles SET cuestionario_requerido = true WHERE id = $1`,
        [ALUMNO],
      ).catch((e: { code?: string }) => e);
      // O RLS filtra la fila (0 filas) o el trigger la rechaza: en ningún caso cambia.
      if ("affectedRows" in (res as object)) expect((res as { affectedRows: number }).affectedRows).toBe(0);
      const { rows } = await db.query<{ cuestionario_requerido: boolean }>(
        `SELECT cuestionario_requerido FROM public.perfiles WHERE id = $1`,
        [ALUMNO_AJENO],
      );
      expect(rows[0]?.cuestionario_requerido).toBe(false);
    });
  });

  describe("alumno_cuestionario_inicial", () => {
    it("rechaza 'Lesiones: sí' sin zona del cuerpo", async () => {
      expect(
        await codigoError(como("authenticated", ALUMNO, INSERT_CUESTIONARIO, [ALUMNO, true, "{}", "Me duele"])),
      ).toBe("23514");
    });

    it("rechaza una zona fuera de la lista cerrada", async () => {
      expect(
        await codigoError(como("authenticated", ALUMNO, INSERT_CUESTIONARIO, [ALUMNO, true, "{PANZA}", null])),
      ).toBe("23514");
    });

    it("el alumno envía su cuestionario una vez", async () => {
      const res = await como("authenticated", ALUMNO, INSERT_CUESTIONARIO, [ALUMNO, true, "{RODILLA,LUMBAR}", "Menisco operado"]);
      expect(res.affectedRows).toBe(1);
    });

    it("trampa: el alumno que ya lo envió no puede reenviarlo", async () => {
      expect(
        await codigoError(como("authenticated", ALUMNO, INSERT_CUESTIONARIO, [ALUMNO, false, "{}", null])),
      ).toBe("23505");
    });

    it("trampa: el alumno no puede modificarlo vía API (UPDATE no toca filas)", async () => {
      const res = await como(
        "authenticated",
        ALUMNO,
        `UPDATE public.alumno_cuestionario_inicial SET objetivo_principal = 'Hipertrofia', dias_disponibles_semana = 6 WHERE alumno_id = $1`,
        [ALUMNO],
      );
      expect(res.affectedRows).toBe(0);
      const { rows } = await leerCuestionario(ALUMNO);
      expect(rows[0]).toMatchObject({ objetivo_principal: "Fuerza", dias_disponibles_semana: 3 });
    });

    it("trampa: el reenvío idempotente de la cola offline (ON CONFLICT DO NOTHING) no pisa lo enviado", async () => {
      const res = await como(
        "authenticated",
        ALUMNO,
        `${INSERT_CUESTIONARIO} ON CONFLICT (alumno_id) DO NOTHING`,
        [ALUMNO, false, "{}", null],
      );
      expect(res.affectedRows).toBe(0);
      const { rows } = await leerCuestionario(ALUMNO);
      expect(rows[0]?.objetivo_principal).toBe("Fuerza");
    });

    it("trampa: un upsert que intenta pisar lo enviado es rechazado por RLS", async () => {
      expect(
        await codigoError(
          como(
            "authenticated",
            ALUMNO,
            `${INSERT_CUESTIONARIO} ON CONFLICT (alumno_id) DO UPDATE SET objetivo_principal = EXCLUDED.objetivo_principal`,
            [ALUMNO, false, "{}", null],
          ),
        ),
      ).toBe("42501");
    });

    it("el coach del alumno ve las respuestas", async () => {
      const { rows } = await como<{ zonas_lesion: string[]; minutos_por_sesion: number }>(
        "authenticated",
        COACH,
        `SELECT zonas_lesion, minutos_por_sesion FROM public.alumno_cuestionario_inicial WHERE alumno_id = $1`,
        [ALUMNO],
      );
      expect(rows).toEqual([{ zonas_lesion: ["RODILLA", "LUMBAR"], minutos_por_sesion: 60 }]);
    });

    it("trampa: otro coach no obtiene filas del cuestionario de un alumno ajeno", async () => {
      const { rows } = await como(
        "authenticated",
        OTRO_COACH,
        `SELECT * FROM public.alumno_cuestionario_inicial WHERE alumno_id = $1`,
        [ALUMNO],
      );
      expect(rows).toHaveLength(0);
    });

    it("el coach no puede escribir el cuestionario de su alumno", async () => {
      const res = await como(
        "authenticated",
        COACH,
        `UPDATE public.alumno_cuestionario_inicial SET objetivo_principal = 'x' WHERE alumno_id = $1`,
        [ALUMNO],
      );
      expect(res.affectedRows).toBe(0);
    });

    it("admin conserva la corrección manual", async () => {
      const res = await como(
        "authenticated",
        ADMIN,
        `UPDATE public.alumno_cuestionario_inicial SET dias_disponibles_semana = 4 WHERE alumno_id = $1`,
        [ALUMNO],
      );
      expect(res.affectedRows).toBe(1);
    });
  });
});
