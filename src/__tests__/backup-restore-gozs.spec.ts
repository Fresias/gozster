import { describe, it, expect, beforeAll } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";
import {
  TABLAS,
  exportarSnapshot,
  hashFilas,
  restaurarSnapshot,
  verificarRestauracion,
  verificarSnapshot,
  type DestinoRespaldo,
  type Fila,
  type FuenteRespaldo,
  type Snapshot,
} from "../../scripts/backup-restore-gozs.mjs";

// Issue #64 (ADR-005): respaldo recuperable verificado. Exporta un snapshot de
// una base GOZS real (PGlite + migraciones), lo restaura en una base vacía con
// la RPC restaurar_filas_respaldo y comprueba integridad e idempotencia.

const COACH = "00000000-0000-0000-0000-00000000c0ac";
const ALUMNO = "00000000-0000-0000-0000-00000000000a";
const EJ = "20000000-0000-0000-0000-000000000001";
const PLAN = "20000000-0000-0000-0000-000000000002";
const DIA = "20000000-0000-0000-0000-000000000003";
const SESION = "20000000-0000-0000-0000-000000000004";
const CONV = "20000000-0000-0000-0000-000000000005";
const CONTRATO = "20000000-0000-0000-0000-000000000006";

const AUTH_USERS = `INSERT INTO auth.users (id, email) VALUES ('${COACH}','coach@t'),('${ALUMNO}','a@t');`;

// Datos que disparan triggers con efectos laterales: la sesión reescribe
// perfiles.ultimo_entreno_at y la serie con dolor crea alerta + historial.
const SEED = `
  INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id) VALUES
    ('${ALUMNO}','a@t','Alumno','ALUMNO','${COACH}'),
    ('${COACH}','coach@t','Coach','ENTRENADOR',NULL);
  INSERT INTO public.ejercicios (id, nombre, musculos_principales, creado_por)
    VALUES ('${EJ}','Sentadilla','{CUADRICEPS}','${COACH}');
  INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre) VALUES ('${PLAN}','${COACH}','${ALUMNO}','Fuerza');
  INSERT INTO public.dias_rutina (id, plan_id, nombre, orden) VALUES ('${DIA}','${PLAN}','Día A',1);
  INSERT INTO public.ejercicios_en_rutina (dia_id, ejercicio_id, orden, series, repeticiones, rpe_objetivo)
    VALUES ('${DIA}','${EJ}',1,4,'8-10',8.5);
  INSERT INTO public.registro_sesiones (id, alumno_id, dia_id, fecha, volumen_total_kg)
    VALUES ('${SESION}','${ALUMNO}','${DIA}','2026-10-15 18:00:00+00',3200.50);
  INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada, pain_reported, pain_notes)
    VALUES ('${SESION}','${EJ}',1,100,8,true,false,NULL),
           ('${SESION}','${EJ}',2,100,6,true,true,'Molestia en rodilla');
  INSERT INTO public.conversaciones (id, alumno_id) VALUES ('${CONV}','${ALUMNO}');
  INSERT INTO public.mensajes (conversacion_id, remitente_id, contenido)
    VALUES ('${CONV}','${ALUMNO}','Hola equipo'),('${CONV}','${COACH}','Hola, ¿cómo va la rodilla?');
  INSERT INTO public.contrataciones (id, alumno_id, dia_vencimiento, fecha_inicio, fecha_fin)
    VALUES ('${CONTRATO}','${ALUMNO}',10,'2026-09-10','2026-10-10');
`;

type Rol = "anon" | "authenticated" | "service_role";

async function crearBase(): Promise<PGlite> {
  const db = await crearDbMigrada();
  await db.exec(AUTH_USERS);
  await db.exec("DELETE FROM public.perfiles;");
  // GOZS-1381 / GOZS-1391: las migraciones siembran las plantillas genéricas y el catálogo v1.2;
  // la base de prueba arranca sin datos.
  await db.exec(`
    DELETE FROM public.planes_entrenamiento WHERE alumno_id IS NULL AND profesor_id IS NULL;
    DELETE FROM public.ejercicios_relaciones;
    DELETE FROM public.ejercicios_escaleras_progresion;
    DELETE FROM public.ejercicios_sustitutos_molestia;
    DELETE FROM public.ejercicios_avisos_bloque;
    DELETE FROM public.ejercicios WHERE creado_por IS NULL;
    DELETE FROM public.auditoria_cambios;
  `);
  return db;
}

function como<T>(db: PGlite, rol: Rol, sql: string, params: unknown[] = [], sub?: string) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify(sub ? { sub, role: rol } : { role: rol }),
    ]);
    await tx.query(`SET LOCAL ROLE ${rol}`);
    return tx.query<T>(sql, params);
  });
}

/** Mismo contrato que el adaptador Supabase del script, sobre PGlite como service_role. */
function adaptador(db: PGlite): FuenteRespaldo & DestinoRespaldo {
  return {
    async leerTabla(nombre) {
      const existe = await db.query<{ t: string | null }>(`SELECT to_regclass($1)::text AS t`, [`public.${nombre}`]);
      if (!existe.rows[0]?.t) return null;
      const r = await como<{ fila: Fila }>(db, "service_role", `SELECT to_jsonb(t) AS fila FROM public.${nombre} t ORDER BY id`);
      return r.rows.map((x) => x.fila);
    },
    async restaurarFilas(nombre, filas) {
      const r = await como<{ n: number }>(
        db,
        "service_role",
        `SELECT public.restaurar_filas_respaldo($1, $2::jsonb) AS n`,
        [nombre, JSON.stringify(filas)]
      );
      return r.rows[0]!.n;
    },
  };
}

async function contar(db: PGlite, tabla: string): Promise<number> {
  const r = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.${tabla}`);
  return r.rows[0]!.n;
}

function clonar(snapshot: Snapshot): Snapshot {
  return JSON.parse(JSON.stringify(snapshot)) as Snapshot;
}

describe("Issue #64: respaldo y restauración verificada (scripts/backup-restore-gozs.mjs)", () => {
  let origen: PGlite;
  let destino: PGlite;
  let snapshot: Snapshot;

  beforeAll(async () => {
    origen = await crearBase();
    await origen.exec(SEED);
    destino = await crearBase();
    // GOZS-1764: la migración siembra la org GOZS; "base vacía" = también sin esa fila.
    await destino.exec(`DELETE FROM public.organizacion_features; DELETE FROM public.organizaciones;`);
    snapshot = await exportarSnapshot(adaptador(origen));
  }, 120_000);

  it("el mapa de FKs del script coincide con pg_constraint y cubre todas las tablas de public", async () => {
    const r = await origen.query<{ tabla: string; columna: string; referida: string }>(`
      SELECT c.conrelid::regclass::text AS tabla, a.attname AS columna, c.confrelid::regclass::text AS referida
      FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
      WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace
        AND c.confrelid::regclass::text NOT LIKE 'auth.%'`);
    const real: Record<string, Record<string, string>> = {};
    for (const { tabla, columna, referida } of r.rows) (real[tabla] ??= {})[columna] = referida;

    const existentes = await origen.query<{ tablename: string }>(`SELECT tablename FROM pg_tables WHERE schemaname = 'public'`);
    const nombres = new Set(TABLAS.map((t) => t.nombre));
    expect(existentes.rows.map((t) => t.tablename).filter((t) => !nombres.has(t))).toEqual([]);

    for (const { nombre, fks } of TABLAS) {
      if (!existentes.rows.some((t) => t.tablename === nombre)) continue;
      expect(fks, nombre).toEqual(real[nombre] ?? {});
    }

    // Orden de restauración: toda tabla referida aparece antes (salvo auto-referencias)
    const orden = TABLAS.map((t) => t.nombre);
    for (const { nombre, fks } of TABLAS) {
      for (const referida of Object.values(fks)) {
        if (referida !== nombre) expect(orden.indexOf(referida), `${nombre} -> ${referida}`).toBeLessThan(orden.indexOf(nombre));
      }
    }
  });

  it("exporta todas las tablas con conteo y sha256, y omite las opcionales inexistentes", () => {
    expect(snapshot.formato).toBe("gozs-backup");
    expect(snapshot.omitidas).toEqual([]);
    expect(snapshot.tablas.perfiles!.total).toBe(2);
    expect(snapshot.tablas.registro_series!.total).toBe(2);
    expect(snapshot.tablas.mensajes!.total).toBe(2);
    expect(snapshot.tablas.alertas_entrenador!.total).toBe(1);
    expect(snapshot.tablas.alumno_historial_dolor!.total).toBe(1);
    expect(snapshot.tablas.contrataciones!.total).toBe(1);
    expect(snapshot.tablas.perfiles!.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(verificarSnapshot(snapshot)).toEqual({ ok: true, errores: [] });
  });

  it("detecta snapshots alterados: checksum, conteo e integridad referencial", () => {
    const alterado = clonar(snapshot);
    alterado.tablas.registro_series!.filas[0]!.peso_kg = 999;
    expect(verificarSnapshot(alterado).errores).toContain("registro_series: sha256 no coincide");

    const truncado = clonar(snapshot);
    truncado.tablas.mensajes!.filas.pop();
    expect(verificarSnapshot(truncado).errores).toContain("mensajes: 1 filas, se esperaban 2");

    // Snapshot consistente en checksums pero sin el día de rutina referido
    const huerfano = clonar(snapshot);
    huerfano.tablas.dias_rutina = { total: 0, sha256: hashFilas([]), filas: [] };
    const errores = verificarSnapshot(huerfano).errores;
    expect(errores.every((e) => e.includes("no existe en dias_rutina"))).toBe(true);
    expect(errores.some((e) => e.startsWith(`ejercicios_en_rutina.dia_id=${DIA} no existe en dias_rutina`))).toBe(true);
    expect(errores.some((e) => e.startsWith(`registro_sesiones.dia_id=${DIA} no existe en dias_rutina`))).toBe(true);
  });

  it("restaura en una base vacía, fila por fila idéntica y sin efectos laterales de triggers", async () => {
    const insertadas = await restaurarSnapshot(adaptador(destino), snapshot, { tamanoLote: 1 });
    for (const [nombre, tabla] of Object.entries(snapshot.tablas)) {
      expect(insertadas[nombre], nombre).toBe(tabla.total);
      expect(await contar(destino, nombre), nombre).toBe(tabla.total);
    }
    // La serie con dolor no generó una segunda alerta ni otro historial
    expect(await contar(destino, "alertas_entrenador")).toBe(1);
    expect(await contar(destino, "alumno_historial_dolor")).toBe(1);

    expect(await verificarRestauracion(adaptador(destino), snapshot)).toEqual({ ok: true, errores: [] });
  });

  it("es idempotente: restaurar dos veces no duplica ni modifica filas", async () => {
    const insertadas = await restaurarSnapshot(adaptador(destino), snapshot);
    expect(Object.values(insertadas).every((n) => n === 0)).toBe(true);
    expect(await verificarRestauracion(adaptador(destino), snapshot)).toEqual({ ok: true, errores: [] });

    const reexport = await exportarSnapshot(adaptador(destino));
    for (const [nombre, tabla] of Object.entries(snapshot.tablas)) {
      expect(reexport.tablas[nombre]!.sha256, nombre).toBe(tabla.sha256);
    }
  });

  it("los triggers de usuario quedan reactivados tras restaurar", async () => {
    const r = await destino.query<{ n: number }>(`
      SELECT count(*)::int AS n FROM pg_trigger
      WHERE NOT tgisinternal AND tgenabled = 'D' AND tgrelid::regclass::text NOT LIKE 'auth.%'`);
    expect(r.rows[0]!.n).toBe(0);
  });

  it("verificarRestauracion detecta filas faltantes o distintas en el destino", async () => {
    await destino.exec(`UPDATE public.registro_sesiones SET volumen_total_kg = 1 WHERE alumno_id = '${ALUMNO}'`);
    const { ok, errores } = await verificarRestauracion(adaptador(destino), snapshot);
    expect(ok).toBe(false);
    expect(errores.some((e) => e.startsWith("registro_sesiones: la fila"))).toBe(true);
  });

  it("restaurar_filas_respaldo es exclusiva de service_role y de las tablas de GOZS", async () => {
    const llamada = `SELECT public.restaurar_filas_respaldo('perfiles', '[]'::jsonb)`;
    await expect(como(destino, "authenticated", llamada, [], COACH)).rejects.toThrow(/permission denied/);
    await expect(como(destino, "anon", llamada)).rejects.toThrow(/permission denied/);
    await expect(
      como(destino, "service_role", `SELECT public.restaurar_filas_respaldo('pg_authid', '[]'::jsonb)`)
    ).rejects.toThrow(/no restaurable/);
  });

  it("rechaza restaurar un snapshot inválido sin escribir nada", async () => {
    const vacio = await crearBase();
    const alterado = clonar(snapshot);
    alterado.tablas.pagos!.total = 5;
    await expect(restaurarSnapshot(adaptador(vacio), alterado)).rejects.toThrow(/Snapshot inválido/);
    expect(await contar(vacio, "perfiles")).toBe(0);
  }, 60_000);
});

describe("GOZS-1763: respaldo de un origen sin la migración de la fundación multi-org", () => {
  it("exporta sin las tablas de la fundación, el snapshot es válido y se restaura en una base que sí las tiene", async () => {
    const origen = await crearBase();
    await origen.exec(SEED);
    await origen.exec(`
      DROP TABLE public.organizacion_miembros, public.organizacion_features, public.platform_admins, public.organizaciones CASCADE;
      DO $$ DECLARE v text; BEGIN
        FOR v IN SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'organizacion_id' LOOP
          -- CASCADE: también se van las políticas de aislamiento por org (GOZS-1765), que ese prod no tiene.
          EXECUTE format('ALTER TABLE public.%I DROP COLUMN organizacion_id CASCADE', v);
        END LOOP;
      END $$;
    `);
    const snap = await exportarSnapshot(adaptador(origen));
    expect(snap.omitidas).toEqual(["organizaciones", "organizacion_features", "platform_admins", "organizacion_miembros"]);
    expect(verificarSnapshot(snap)).toEqual({ ok: true, errores: [] });

    const destino = await crearBase();
    const insertadas = await restaurarSnapshot(adaptador(destino), snap);
    expect(insertadas.perfiles).toBe(snap.tablas.perfiles!.total);
    expect(await contar(destino, "pagos")).toBe(snap.tablas.pagos!.total);
    expect(await contar(destino, "organizacion_miembros")).toBe(0);
    // GOZS-1764: las filas del snapshot viejo (sin organizacion_id) quedan en GOZS, no violan el NOT NULL.
    const sinOrg = await destino.query<{ n: number }>(
      `SELECT (SELECT count(*) FROM public.pagos WHERE organizacion_id IS DISTINCT FROM o.id)
            + (SELECT count(*) FROM public.registro_series WHERE organizacion_id IS DISTINCT FROM o.id)
            + (SELECT count(*) FROM public.ejercicios WHERE creado_por IS NOT NULL AND organizacion_id IS DISTINCT FROM o.id) AS n
       FROM public.organizaciones o WHERE o.slug = 'gozs'`,
    );
    expect(Number(sinOrg.rows[0]!.n)).toBe(0);
    expect(await contar(destino, "registro_series")).toBe(snap.tablas.registro_series!.total);
  }, 120_000);
});
