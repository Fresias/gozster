import { describe, it, expect, beforeAll } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// GOZS-1645 (OPT-22): retención de 7 días de cron.job_run_details.
// PGlite no trae pg_cron: se prueba la función contra un esquema `cron` de prueba con
// las columnas de job_run_details, y que la migración agenda el comando correcto.

const MIGRATION_FILE = "20261230164500_opt22_purgar_historial_cron.sql";
const SQL = fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRATION_FILE), "utf-8");

let db: PGlite;

async function purgar(dias?: number): Promise<number> {
  const llamada = dias === undefined ? "private.purgar_historial_cron()" : `private.purgar_historial_cron(${dias})`;
  const r = await db.query<{ n: number }>(`SELECT ${llamada} AS n`);
  return r.rows[0]!.n;
}

async function runids(): Promise<number[]> {
  const r = await db.query<{ runid: number }>(`SELECT runid::int AS runid FROM cron.job_run_details ORDER BY runid`);
  return r.rows.map((f) => f.runid);
}

function como(rol: "anon" | "authenticated" | "service_role", sql: string) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ role: rol })]);
    await tx.query(`SET LOCAL ROLE ${rol}`);
    return tx.query(sql);
  });
}

describe("GOZS-1645 (OPT-22): purga del historial de pg_cron", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
  }, 120_000);

  it("GIVEN el texto de la migración WHEN se lee la agenda THEN hace unschedule y agenda una sola vez a las 04:30", () => {
    expect(SQL).toMatch(/cron\.unschedule\(jobid\)\s+FROM cron\.job\s+WHERE jobname = 'gozster_purgar_historial_cron'/);
    const agendas = [...SQL.matchAll(/cron\.schedule\(\s*'([^']+)',\s*'([^']+)',\s*'([^']+)'\s*\)/g)];
    expect(agendas).toHaveLength(1);
    const [, nombre, expresion, comando] = agendas[0]!;
    expect(nombre).toBe("gozster_purgar_historial_cron");
    expect(expresion).toBe("30 4 * * *");
    expect(comando).toBe("SELECT private.purgar_historial_cron()");
  });

  it("GIVEN una base sin el esquema cron WHEN se aplica la migración dos veces y se purga THEN no falla y devuelve 0", async () => {
    await aplicarMigracion(db, SQL);
    await aplicarMigracion(db, SQL);
    const cron = await db.query(`SELECT 1 FROM pg_namespace WHERE nspname = 'cron'`);
    expect(cron.rows).toHaveLength(0);
    expect(await purgar()).toBe(0);
  });

  it("anon y authenticated no pueden ejecutar la purga", async () => {
    await expect(como("anon", `SELECT private.purgar_historial_cron()`)).rejects.toThrow(/permission denied/);
    await expect(como("authenticated", `SELECT private.purgar_historial_cron()`)).rejects.toThrow(
      /permission denied/,
    );
  });

  describe("con un esquema cron de prueba", () => {
    beforeAll(async () => {
      await db.exec(`
        CREATE SCHEMA cron;
        CREATE TABLE cron.job_run_details (
          jobid bigint, runid bigint PRIMARY KEY, job_pid integer, database text, username text,
          command text, status text, return_message text,
          start_time timestamptz, end_time timestamptz
        );
      `);
    });

    async function sembrar() {
      await db.exec(`
        TRUNCATE cron.job_run_details;
        INSERT INTO cron.job_run_details (jobid, runid, status, start_time, end_time) VALUES
          (1, 1, 'succeeded', now() - interval '10 days', now() - interval '10 days' + interval '9 ms'),
          (1, 2, 'running',   now() - interval '10 days', NULL),
          (1, 3, 'succeeded', now() - interval '6 days',  now() - interval '6 days' + interval '9 ms'),
          (1, 4, 'running',   now() - interval '1 minute', NULL);
      `);
    }

    it("GIVEN corridas de 10 días, de 6 días y una en curso WHEN purga THEN borra solo las viejas (incluida la colgada sin end_time)", async () => {
      await sembrar();
      expect(await purgar()).toBe(2);
      expect(await runids()).toEqual([3, 4]);
      // Segunda purga seguida: nada que borrar.
      expect(await purgar()).toBe(0);
    });

    it("p_dias menor a 1 se trata como 1 día y NULL como 7", async () => {
      await sembrar();
      expect(await purgar(0)).toBe(3);
      expect(await runids()).toEqual([4]);

      await sembrar();
      const r = await db.query<{ n: number }>(`SELECT private.purgar_historial_cron(NULL) AS n`);
      expect(r.rows[0]!.n).toBe(2);
      expect(await runids()).toEqual([3, 4]);
    });
  });
});
