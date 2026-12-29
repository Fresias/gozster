import * as fs from "node:fs";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// GOZS-1651 (OPT-06): `registrar_entrenamiento_lote` junta en una escritura la cabecera de la sesión
// y sus series. Escenario trampa: reenviar un lote ya aplicado no reescribe ninguna fila (ni sube
// updated_at, ni cambia la versión física, ni invalida las versiones de sync_alumno).

const id = (n: number) => `00000000-0000-4000-8000-${(0x1651000 + n).toString(16).padStart(12, "0")}`;
const COACH = id(0xc1);
const A = id(0xa1);
const B = id(0xb1);
const PLAN = id(0x01);
const DIA_1 = id(0x10);
const EJ_1 = id(0xe1);
const EJ_2 = id(0xe2);
const EJ_3 = id(0xe3);

type Rechazada = { ejercicio_id: string; numero_serie: number; codigo: string; parcial: boolean };
type Resp = {
  sesion: { id: string; estado: string; dia_id: string | null; duracion_minutos: number | null; volumen_total_kg: number } | null;
  series: { id: string; ejercicio_id: string; numero_serie: number; updated_at: string }[];
  sin_cambios: number;
  rechazadas: Rechazada[];
  dia_descartado: boolean;
};
type Bloque = { version: string; sinCambios?: true };

let db: PGlite;
let sesionN = 0x30;
const nuevaSesion = () => id(sesionN++);

function como<T>(uid: string | null, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    if (uid) {
      await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
        JSON.stringify({ sub: uid, role: "authenticated" }),
      ]);
      await tx.query(`SET LOCAL ROLE authenticated`);
    } else {
      await tx.query(`SET LOCAL ROLE anon`);
    }
    return tx.query<T>(sql, params);
  });
}

async function lote(uid: string | null, p: unknown): Promise<Resp> {
  const r = await como<{ r: Resp }>(uid, `SELECT public.registrar_entrenamiento_lote($1::jsonb) AS r`, [
    JSON.stringify(p),
  ]);
  return r.rows[0]!.r;
}

async function codigoError(uid: string | null, p: unknown): Promise<string | undefined> {
  try {
    await lote(uid, p);
    return undefined;
  } catch (e) {
    return (e as { code?: string }).code;
  }
}

const serie = (ejercicio_id: string, numero_serie: number, peso_kg: number, reps_hechas = 10, extra = {}) => ({
  ejercicio_id,
  numero_serie,
  peso_kg,
  reps_hechas,
  rpe_real: 8,
  set_type: "NORMAL",
  pain_reported: false,
  pain_notes: null,
  video_url: null,
  ...extra,
});

async function versionesFisicas(sid: string) {
  const ses = await db.query<{ v: string }>(
    `SELECT xmin::text || '|' || updated_at::text AS v FROM public.registro_sesiones WHERE id = $1`,
    [sid],
  );
  const ser = await db.query<{ v: string }>(
    `SELECT string_agg(xmin::text || '|' || updated_at::text, ',' ORDER BY ejercicio_id, numero_serie) AS v
       FROM public.registro_series WHERE sesion_id = $1`,
    [sid],
  );
  const perf = await db.query<{ v: string }>(
    `SELECT xmin::text || '|' || updated_at::text AS v FROM public.perfiles WHERE id = $1`,
    [A],
  );
  return { sesion: ses.rows[0]!.v, series: ser.rows[0]!.v, perfil: perf.rows[0]!.v };
}

async function sync(versiones: Record<string, unknown> | null) {
  const r = await como<{ r: Record<string, Bloque> }>(A, `SELECT public.sync_alumno($1::jsonb) AS r`, [
    versiones === null ? null : JSON.stringify(versiones),
  ]);
  return r.rows[0]!.r;
}

async function filasSeries(sid: string) {
  const r = await db.query<{ ejercicio_id: string; numero_serie: number; peso_kg: string; reps_hechas: number; completada: boolean }>(
    `SELECT ejercicio_id, numero_serie, peso_kg::text, reps_hechas, completada
       FROM public.registro_series WHERE sesion_id = $1 ORDER BY ejercicio_id, numero_serie`,
    [sid],
  );
  return r.rows;
}

async function estadoSesion(sid: string) {
  const r = await db.query<{ estado: string; dia_id: string | null; duracion_minutos: number | null }>(
    `SELECT estado, dia_id, duracion_minutos FROM public.registro_sesiones WHERE id = $1`,
    [sid],
  );
  return r.rows[0];
}

beforeAll(async () => {
  db = await crearDbMigrada();
  await db.exec(`
    SET session_replication_role = replica;
    INSERT INTO auth.users (id, email) VALUES ('${COACH}', 'c@t1651'), ('${A}', 'a@t1651'), ('${B}', 'b@t1651');
    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia, estado_cuenta, peso_corporal_kg)
    VALUES
      ('${COACH}', 'c@t1651', 'Coach 1651', 'ENTRENADOR', NULL, 'ACTIVA', 'ACTIVO', NULL),
      ('${A}', 'a@t1651', 'Alumna 1651', 'ALUMNO', '${COACH}', 'ACTIVA', 'ACTIVO', 70),
      ('${B}', 'b@t1651', 'Alumno 1651', 'ALUMNO', '${COACH}', 'ACTIVA', 'ACTIVO', 80)
    ON CONFLICT (id) DO NOTHING;
    INSERT INTO public.ejercicios (id, nombre) VALUES
      ('${EJ_1}', 'Sentadilla 1651'), ('${EJ_2}', 'Press 1651'), ('${EJ_3}', 'Remo 1651');
    INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre, estado, tipo)
    VALUES ('${PLAN}', '${COACH}', '${A}', 'Plan 1651', 'ACTIVO', 'DE_ALUMNO');
    INSERT INTO public.dias_rutina (id, plan_id, nombre, orden) VALUES ('${DIA_1}', '${PLAN}', 'Día 1', 1);
    INSERT INTO public.ejercicios_en_rutina (id, dia_id, ejercicio_id, orden, series, repeticiones) VALUES
      ('${id(0x20)}', '${DIA_1}', '${EJ_1}', 1, 3, '10');
    SET session_replication_role = origin;
  `);
}, 120_000);

afterAll(async () => {
  await db?.close();
});

describe("GOZS-1651 (OPT-06) · registrar_entrenamiento_lote", () => {
  it("lote que no cierra: crea la sesión EN_CURSO y sus series; el mismo lote otra vez no cambia nada", async () => {
    const sid = nuevaSesion();
    const p = { sesion: { id: sid, alumno_id: A, dia_id: DIA_1 }, series: [serie(EJ_1, 1, 50), serie(EJ_1, 2, 60)] };
    const r1 = await lote(A, p);
    expect(r1.sesion?.estado).toBe("EN_CURSO");
    expect(r1.series).toHaveLength(2);
    expect(r1.sin_cambios).toBe(0);
    expect(Number(r1.sesion?.volumen_total_kg)).toBe(1100);

    const antes = await versionesFisicas(sid);
    const r2 = await lote(A, p);
    expect(r2.series).toEqual([]);
    expect(r2.sin_cambios).toBe(2);
    expect(await versionesFisicas(sid)).toEqual(antes);
  });

  it("TRAMPA · reenviar un cierre ya aplicado no reescribe sesión, series ni perfil y sync_alumno responde sinCambios", async () => {
    const sid = nuevaSesion();
    const cierre = {
      sesion: {
        id: sid,
        alumno_id: A,
        dia_id: DIA_1,
        estado: "COMPLETADA",
        duracion_minutos: 55,
        finalizada_at: "2026-12-16T01:50:32Z",
      },
      series: [serie(EJ_1, 1, 60), serie(EJ_1, 2, 62.5), serie(EJ_1, 3, 65)],
    };
    // (1) Cada paso en su propia transacción: dentro de una sola, now() no avanza.
    const r1 = await lote(A, cierre);
    expect(r1.sesion?.estado).toBe("COMPLETADA");
    expect(r1.series).toHaveLength(3);

    // (2) Versión física (xmin) y updated_at de sesión, series y perfil, más las versiones de sync_alumno.
    const antes = await versionesFisicas(sid);
    const s1 = await sync(null);
    const versiones = { plan: s1.plan!.version, sesiones: s1.sesiones!.version, racha: s1.racha!.version };

    // (3) La respuesta se perdió y la cola reenvía el mismo lote.
    const r2 = await lote(A, cierre);

    // (4) Nada se reescribió.
    expect(r2.series).toEqual([]);
    expect(r2.sin_cambios).toBe(3);
    expect(r2.rechazadas).toEqual([]);
    expect(await versionesFisicas(sid)).toEqual(antes);
    const s2 = await sync(versiones);
    expect(s2.plan!.sinCambios).toBe(true);
    expect(s2.sesiones!.sinCambios).toBe(true);
    expect(s2.racha!.sinCambios).toBe(true);
  });

  it("GHERKIN · 3 series con 1 inválida: las otras 2 quedan guardadas y la inválida vuelve en rechazadas", async () => {
    const sid = nuevaSesion();
    const r = await lote(A, {
      sesion: { id: sid, alumno_id: A, dia_id: DIA_1 },
      series: [serie(EJ_1, 1, 60), serie(EJ_2, 1, 40, 10, { rpe_real: 11 }), serie(EJ_3, 1, 30)],
    });
    expect(r.rechazadas).toEqual([{ ejercicio_id: EJ_2, numero_serie: 1, codigo: "23514", parcial: false }]);
    expect(r.series).toHaveLength(2);
    const filas = await filasSeries(sid);
    expect(filas.map((f) => f.ejercicio_id).sort()).toEqual([EJ_1, EJ_3].sort());
  });

  it("cierre con serie nueva, inválida y edición parcial: acota la duración, conserva el día y edita el peso", async () => {
    const sid = nuevaSesion();
    await lote(A, { sesion: { id: sid, alumno_id: A, dia_id: DIA_1 }, series: [serie(EJ_1, 1, 60), serie(EJ_1, 2, 60)] });
    const r = await lote(A, {
      sesion: { id: sid, alumno_id: A, estado: "COMPLETADA", duracion_minutos: 9999, finalizada_at: "2026-12-16T02:00:00Z" },
      series: [serie(EJ_1, 3, 70), serie(EJ_2, 1, 50, 10, { rpe_real: 11 })],
      series_parciales: [{ ejercicio_id: EJ_1, numero_serie: 2, peso_kg: 65, reps_hechas: 8 }],
    });
    expect(r.sesion).toMatchObject({ estado: "COMPLETADA", dia_id: DIA_1, duracion_minutos: 480 });
    expect(r.rechazadas).toEqual([{ ejercicio_id: EJ_2, numero_serie: 1, codigo: "23514", parcial: false }]);
    const filas = await filasSeries(sid);
    expect(filas).toHaveLength(3);
    expect(filas.find((f) => f.numero_serie === 2)).toMatchObject({ peso_kg: "65.00", reps_hechas: 8, completada: true });
  });

  it("GHERKIN · una serie tardía sobre una sesión COMPLETADA se guarda y la sesión sigue COMPLETADA", async () => {
    const sid = nuevaSesion();
    await lote(A, {
      sesion: { id: sid, alumno_id: A, dia_id: DIA_1, estado: "COMPLETADA", duracion_minutos: 30, finalizada_at: "2026-12-16T03:00:00Z" },
      series: [serie(EJ_1, 1, 60)],
    });
    const r = await lote(A, { sesion: { id: sid, alumno_id: A, dia_id: DIA_1 }, series: [serie(EJ_1, 2, 60)] });
    expect(r.series).toHaveLength(1);
    expect((await estadoSesion(sid))?.estado).toBe("COMPLETADA");
  });

  it("día borrado por el entrenador (FK 23503): guarda la sesión sin día y lo avisa", async () => {
    const sid = nuevaSesion();
    const r = await lote(A, { sesion: { id: sid, alumno_id: A, dia_id: id(0xdead) }, series: [serie(EJ_1, 1, 60)] });
    expect(r.dia_descartado).toBe(true);
    expect(r.series).toHaveLength(1);
    expect((await estadoSesion(sid))?.dia_id).toBeNull();
  });

  it("la misma serie repetida en el lote no tira el envío: queda el último valor", async () => {
    const sid = nuevaSesion();
    const r = await lote(A, { sesion: { id: sid, alumno_id: A }, series: [serie(EJ_1, 1, 60), serie(EJ_1, 1, 70)] });
    expect(r.rechazadas).toEqual([]);
    const filas = await filasSeries(sid);
    expect(filas).toHaveLength(1);
    expect(filas[0]!.peso_kg).toBe("70.00");
  });

  it("GHERKIN · un alumno con el id de una sesión ajena recibe 42501 y no se escribe nada", async () => {
    const sid = nuevaSesion();
    await lote(A, { sesion: { id: sid, alumno_id: A }, series: [serie(EJ_1, 1, 60)] });
    const antes = await versionesFisicas(sid);

    expect(await codigoError(B, { sesion: { id: sid }, series: [serie(EJ_1, 1, 99)] })).toBe("42501");
    expect(
      await codigoError(B, {
        sesion: { id: sid, estado: "COMPLETADA", duracion_minutos: 5, finalizada_at: "2026-12-16T04:00:00Z" },
        series: [],
      }),
    ).toBe("42501");
    // alumno_id ajeno en una sesión nueva.
    expect(await codigoError(B, { sesion: { id: nuevaSesion(), alumno_id: A }, series: [] })).toBe("42501");

    expect(await versionesFisicas(sid)).toEqual(antes);
    expect((await filasSeries(sid))[0]!.peso_kg).toBe("60.00");
  });

  it("anon no puede ejecutarla y un lote sin sesión.id o de más de 500 series da 22023", async () => {
    expect(await codigoError(null, { sesion: { id: nuevaSesion() } })).toBe("42501");
    expect(await codigoError(A, { series: [] })).toBe("22023");
    const muchas = Array.from({ length: 501 }, (_, i) => serie(EJ_1, i + 1, 10));
    expect(await codigoError(A, { sesion: { id: nuevaSesion() }, series: muchas })).toBe("22023");
  });

  it("es SECURITY INVOKER con search_path vacío", async () => {
    const r = await db.query<{ prosecdef: boolean; proconfig: string[] }>(
      `SELECT prosecdef, proconfig FROM pg_proc WHERE oid = 'public.registrar_entrenamiento_lote(jsonb)'::regprocedure`,
    );
    expect(r.rows[0]!.prosecdef).toBe(false);
    expect(r.rows[0]!.proconfig).toContain('search_path=""');
  });
});

describe("GOZS-1674 · duracion_minutos nula en registrar_entrenamiento_lote", () => {
  const cierre = (sid: string, duracion_minutos: number | null) => ({
    sesion: {
      id: sid,
      alumno_id: A,
      dia_id: DIA_1,
      estado: "COMPLETADA",
      duracion_minutos,
      finalizada_at: "2026-12-16T05:00:00Z",
    },
    series: [],
  });

  it("TRAMPA · un cierre con duración null guarda NULL, no 0", async () => {
    const sid = nuevaSesion();
    const r = await lote(A, cierre(sid, null));
    expect(r.sesion?.duracion_minutos).toBeNull();
    expect((await estadoSesion(sid))?.duracion_minutos).toBeNull();
  });

  it.each([
    [45, 45],
    [-5, 0],
    [900, 480],
  ])("una duración de %i se guarda como %i", async (enviada, guardada) => {
    const sid = nuevaSesion();
    await lote(A, cierre(sid, enviada));
    expect((await estadoSesion(sid))?.duracion_minutos).toBe(guardada);
  });

  it("sobre una sesión que ya existe: null explícito pisa el valor (como el upsert previo) y la clave ausente lo conserva", async () => {
    const sid = nuevaSesion();
    await lote(A, cierre(sid, 45));
    await lote(A, { sesion: { id: sid, alumno_id: A, estado: "COMPLETADA" }, series: [] });
    expect((await estadoSesion(sid))?.duracion_minutos).toBe(45);
    await lote(A, cierre(sid, null));
    expect((await estadoSesion(sid))?.duracion_minutos).toBeNull();
  });

  it("la migración se puede aplicar dos veces y conserva seguridad, search_path y permisos", async () => {
    const definicion = async () =>
      (
        await db.query(
          `SELECT prosrc, prosecdef, provolatile, proconfig, proacl::text AS acl
             FROM pg_proc WHERE oid = 'public.registrar_entrenamiento_lote(jsonb)'::regprocedure`,
        )
      ).rows as Record<string, unknown>[];
    // GOZS-1826 cambió auth.uid()/auth.role() por los helpers de identidad: se compara sin ese cambio.
    const antes = (await definicion()).map((r) => ({ ...r, prosrc: String(r.prosrc).replace(/private\.uid_actual\(\)/g, "auth.uid()").replace(/private\.rol_actual\(\)/g, "auth.role()") }));
    const sql = fs.readFileSync(
      path.join(MIGRATIONS_DIR, "20261231230000_registrar_entrenamiento_lote_duracion_nula.sql"),
      "utf-8",
    );
    await aplicarMigracion(db, sql);
    await aplicarMigracion(db, sql);
    expect(await definicion()).toEqual(antes);
  });
});
