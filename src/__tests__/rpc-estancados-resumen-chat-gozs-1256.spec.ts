// GOZS-1256: RPCs agregadas de solo lectura sobre Postgres real (PGlite) con roles de Supabase simulados.
// - obtener_alumnos_estancados: mismo resultado que la versión JS anterior (estaEstancado/diasSinPR
//   sobre registro_series paginada) con > 1000 series, y RLS: un coach no ve alumnos de otro.
// - listar_conversaciones_resumen: último mensaje, no leídos y total; RLS entre coaches.
import { beforeAll, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";
import { diasSinPR, estaEstancado } from "@/lib/estancamiento";
import type { SerieHistorica } from "@/lib/historial-ejercicio";

const NEW_MIGRATION = "20261209000000_estancados_y_resumen_chat.sql";

const COACH = "00000000-0000-0000-0000-00000000c0ac";
const OTRO_COACH = "00000000-0000-0000-0000-0000000000c2";
const ALUMNOS_COACH = [
  "00000000-0000-0000-0000-0000000000a1",
  "00000000-0000-0000-0000-0000000000a2",
  "00000000-0000-0000-0000-0000000000a3",
  "00000000-0000-0000-0000-0000000000a4",
  "00000000-0000-0000-0000-0000000000a5",
];
const ALUMNO_AJENO = "00000000-0000-0000-0000-0000000000b1";
const EJERCICIOS = [
  "e0000000-0000-4000-8000-000000000001",
  "e0000000-0000-4000-8000-000000000002",
  "e0000000-0000-4000-8000-000000000003",
];
const AHORA = new Date("2026-12-09T15:00:00.000Z");
const MS_DIA = 86_400_000;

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

/** PRNG determinista (mulberry32): el fixture es siempre el mismo. */
function prng(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Historial por alumno: sesiones cada ~2 días durante 120 días, 3 ejercicios × 3-4 series.
 * Perfiles: progresa siempre (no estancado), progresaba y se estancó hace 45 días (estancado),
 * empezó hace 20 días (sin 30 días de datos), dejó de entrenar hace 40 días, y uno con calentamientos
 * (W/WARMUP), series sin completar o sin reps y peso corporal, para cubrir las reglas de serie válida.
 */
async function sembrarHistorial(): Promise<number> {
  const rand = prng(1256);
  const perfiles: Record<string, "progresa" | "estancado" | "nuevo" | "inactivo" | "mixto"> = {
    [ALUMNOS_COACH[0]!]: "progresa",
    [ALUMNOS_COACH[1]!]: "estancado",
    [ALUMNOS_COACH[2]!]: "nuevo",
    [ALUMNOS_COACH[3]!]: "inactivo",
    [ALUMNOS_COACH[4]!]: "mixto",
    [ALUMNO_AJENO]: "estancado",
  };
  let total = 0;
  const filas: string[] = [];
  const sesiones: string[] = [];
  for (const [alumno, perfil] of Object.entries(perfiles)) {
    const desdeDias = perfil === "nuevo" ? 20 : 120;
    const hastaDias = perfil === "inactivo" ? 40 : 0;
    for (let d = desdeDias; d >= hastaDias; d -= 1 + Math.floor(rand() * 2)) {
      const fecha = new Date(AHORA.getTime() - d * MS_DIA - Math.floor(rand() * 6) * 3_600_000);
      const sesionId = `5e000000-0000-4000-8000-${alumno.slice(-2)}${String(d).padStart(10, "0")}`;
      sesiones.push(`('${sesionId}', '${alumno}', '${fecha.toISOString()}')`);
      for (const [k, ej] of EJERCICIOS.entries()) {
        const base = 40 + k * 20;
        // Progresión: sube de a 2.5 kg cada ~10 días; el estancado se planta hace 45 días.
        const diasDesdeInicio = desdeDias - d;
        const congelado = perfil === "estancado" && d < 45 ? desdeDias - 45 : diasDesdeInicio;
        const peso = base + Math.floor(congelado / 10) * 2.5;
        const nSeries = 3 + Math.floor(rand() * 2);
        for (let n = 1; n <= nSeries; n++) {
          let setType = "NORMAL";
          let completada = true;
          let reps = 6 + Math.floor(rand() * 3);
          let pesoSerie = perfil === "estancado" && d < 45 ? peso - 2.5 * Math.floor(rand() * 3) : peso;
          if (perfil === "mixto") {
            const r = rand();
            if (r < 0.15) setType = n === 1 ? "W" : "WARMUP";
            else if (r < 0.25) completada = false;
            else if (r < 0.3) reps = 0;
            else if (r < 0.4) pesoSerie = 0;
            else if (r < 0.45) setType = "DROPSET";
          }
          filas.push(
            `('${sesionId}', '${ej}', ${n}, ${pesoSerie}, ${reps}, ${completada}, '${setType}')`,
          );
          total++;
        }
      }
    }
  }
  await db.exec(`INSERT INTO public.registro_sesiones (id, alumno_id, fecha) VALUES ${sesiones.join(",\n")};`);
  for (let i = 0; i < filas.length; i += 500) {
    await db.exec(
      `INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada, set_type)
       VALUES ${filas.slice(i, i + 500).join(",\n")};`,
    );
  }
  return total;
}

/** Versión anterior (JS): registro_series completada en orden de id, agrupada por alumno. */
async function estancadosVersionAnterior(visibles: string[]) {
  const res = await db.query<{
    alumno_id: string;
    ejercicio_id: string;
    sesion_id: string;
    numero_serie: number;
    peso_kg: string | number;
    reps_hechas: number;
    rpe_real: number | null;
    completada: boolean;
    set_type: string;
    fecha: Date | string;
  }>(
    `SELECT s.alumno_id, rs.ejercicio_id, rs.sesion_id, rs.numero_serie, rs.peso_kg, rs.reps_hechas,
            rs.rpe_real, rs.completada, rs.set_type, s.fecha
     FROM public.registro_series rs JOIN public.registro_sesiones s ON s.id = rs.sesion_id
     WHERE rs.completada ORDER BY rs.id`,
  );
  const porAlumno = new Map<string, SerieHistorica[]>();
  for (const r of res.rows) {
    if (!visibles.includes(r.alumno_id)) continue;
    const lista = porAlumno.get(r.alumno_id) ?? [];
    lista.push({
      ejercicio_id: r.ejercicio_id,
      sesion_id: r.sesion_id,
      numero_serie: r.numero_serie,
      peso_kg: Number(r.peso_kg),
      reps_hechas: r.reps_hechas,
      rpe_real: r.rpe_real,
      completada: r.completada,
      set_type: r.set_type,
      fecha: new Date(r.fecha).toISOString(),
    });
    porAlumno.set(r.alumno_id, lista);
  }
  const ahora = AHORA.getTime();
  return [...porAlumno]
    .filter(([, series]) => estaEstancado(series, ahora))
    .map(([alumnoId, series]) => ({ alumnoId, diasSinPR: diasSinPR(series, ahora) }))
    .sort((a, b) => b.diasSinPR - a.diasSinPR || a.alumnoId.localeCompare(b.alumnoId));
}

async function estancadosRpc(sub: string) {
  const res = await como<{ alumno_id: string; dias_sin_pr: number }>(
    "authenticated",
    sub,
    `SELECT * FROM public.obtener_alumnos_estancados($1::timestamptz)`,
    [AHORA.toISOString()],
  );
  return res.rows.map((r) => ({ alumnoId: r.alumno_id, diasSinPR: Number(r.dias_sin_pr) }));
}

describe("GOZS-1256: RPCs agregadas de Studio (PGlite)", () => {
  let totalSeries = 0;

  beforeAll(async () => {
    db = await crearDbMigrada();
    // Idempotencia: la migración se vuelve a aplicar sin error.
    await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, NEW_MIGRATION), "utf-8"));

    const usuarios = [COACH, OTRO_COACH, ...ALUMNOS_COACH, ALUMNO_AJENO];
    await db.exec(`
      INSERT INTO auth.users (id, email) VALUES ${usuarios.map((u) => `('${u}', '${u.slice(-4)}@t')`).join(",")};
      INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
        ('${COACH}', 'c0ac@t', 'Coach', 'ENTRENADOR', NULL, 'ACTIVA'),
        ('${OTRO_COACH}', '00c2@t', 'Otro Coach', 'ENTRENADOR', NULL, 'ACTIVA'),
        ${ALUMNOS_COACH.map((a, i) => `('${a}', '${a.slice(-4)}@t', 'Alumno ${i + 1}', 'ALUMNO', '${COACH}', 'ACTIVA')`).join(",\n")},
        ('${ALUMNO_AJENO}', '00b1@t', 'Alumno Ajeno', 'ALUMNO', '${OTRO_COACH}', 'ACTIVA')
      ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, nombre_completo = EXCLUDED.nombre_completo, rol = EXCLUDED.rol,
        profesor_asignado_id = EXCLUDED.profesor_asignado_id, estado_membresia = EXCLUDED.estado_membresia;
      INSERT INTO public.ejercicios (id, nombre) VALUES
        ('${EJERCICIOS[0]}', 'GOZS-1256 Sentadilla'),
        ('${EJERCICIOS[1]}', 'GOZS-1256 Press'),
        ('${EJERCICIOS[2]}', 'GOZS-1256 Remo');
    `);
    totalSeries = await sembrarHistorial();
  }, 120_000);

  describe("obtener_alumnos_estancados", () => {
    it("GIVEN más de 1000 series completadas WHEN la llama el coach THEN el resultado es igual al de la versión JS anterior", async () => {
      expect(totalSeries).toBeGreaterThan(1000);
      const esperado = await estancadosVersionAnterior(ALUMNOS_COACH);
      const obtenido = await estancadosRpc(COACH);
      // El fixture cubre ambos casos: hay estancados y no estancados.
      expect(esperado.length).toBeGreaterThan(0);
      expect(esperado.length).toBeLessThan(ALUMNOS_COACH.length);
      expect(obtenido).toEqual(esperado);
      expect(obtenido.map((r) => r.alumnoId)).toContain(ALUMNOS_COACH[1]);
    });

    it("TRAMPA: GIVEN dos coaches con alumnos distintos WHEN cada uno la llama THEN RLS solo devuelve sus alumnos", async () => {
      const delCoach = await estancadosRpc(COACH);
      expect(delCoach.map((r) => r.alumnoId)).not.toContain(ALUMNO_AJENO);

      const delOtro = await estancadosRpc(OTRO_COACH);
      expect(delOtro).toEqual(await estancadosVersionAnterior([ALUMNO_AJENO]));
      expect(delOtro.map((r) => r.alumnoId)).toEqual([ALUMNO_AJENO]);
    });

    it("es SECURITY INVOKER, STABLE y anon no puede ejecutarla", async () => {
      const def = await db.query<{ prosecdef: boolean; provolatile: string }>(
        `SELECT prosecdef, provolatile FROM pg_proc WHERE proname = 'obtener_alumnos_estancados'`,
      );
      expect(def.rows).toEqual([{ prosecdef: false, provolatile: "s" }]);
      await expect(
        como("anon", null, `SELECT * FROM public.obtener_alumnos_estancados()`),
      ).rejects.toThrow(/permission denied/);
    });
  });

  describe("listar_conversaciones_resumen", () => {
    const CONV_1 = "c0000000-0000-4000-8000-000000000001";
    const CONV_AJENA = "c0000000-0000-4000-8000-000000000002";

    beforeAll(async () => {
      await db.exec(`
        INSERT INTO public.conversaciones (id, alumno_id) VALUES
          ('${CONV_1}', '${ALUMNOS_COACH[0]}'),
          ('${CONV_AJENA}', '${ALUMNO_AJENO}');
      `);
      const filas: string[] = [];
      for (let i = 0; i < 80; i++) {
        const delAlumno = i % 3 === 0;
        const leido = i < 70; // los últimos 10 sin leer
        const t = new Date(AHORA.getTime() - (80 - i) * 60_000).toISOString();
        filas.push(
          `('${CONV_1}', '${delAlumno ? ALUMNOS_COACH[0] : COACH}', 'm${i}', ${leido}, '${t}')`,
        );
      }
      filas.push(`('${CONV_AJENA}', '${ALUMNO_AJENO}', 'secreto', false, '${AHORA.toISOString()}')`);
      await db.exec(
        `INSERT INTO public.mensajes (conversacion_id, remitente_id, contenido, leido, created_at) VALUES ${filas.join(",\n")};`,
      );
    });

    it("GIVEN una conversación de 80 mensajes WHEN el coach lista THEN recibe 1 fila con el último mensaje, los no leídos de hoy y el total", async () => {
      const res = await como<{
        id: string;
        ultimo_contenido: string;
        no_leidos: number;
        total_mensajes: number;
      }>("authenticated", COACH, `SELECT * FROM public.listar_conversaciones_resumen()`);
      expect(res.rows).toHaveLength(1);
      const fila = res.rows[0]!;
      expect(fila.id).toBe(CONV_1);
      expect(fila.ultimo_contenido).toBe("m79");
      expect(fila.total_mensajes).toBe(80);
      // Mismo criterio que unreadCount: mensajes del alumno con leido = false (i % 3 === 0 e i >= 70).
      const esperado = Array.from({ length: 80 }, (_, i) => i).filter((i) => i % 3 === 0 && i >= 70).length;
      expect(fila.no_leidos).toBe(esperado);
    });

    it("TRAMPA: GIVEN dos coaches WHEN el otro coach lista THEN no ve la conversación ajena y viceversa", async () => {
      const otro = await como<{ id: string; ultimo_contenido: string }>(
        "authenticated",
        OTRO_COACH,
        `SELECT * FROM public.listar_conversaciones_resumen()`,
      );
      expect(otro.rows.map((r) => r.id)).toEqual([CONV_AJENA]);
      const propio = await como<{ id: string; ultimo_contenido: string }>(
        "authenticated",
        COACH,
        `SELECT * FROM public.listar_conversaciones_resumen()`,
      );
      expect(propio.rows.map((r) => r.ultimo_contenido)).not.toContain("secreto");
    });

    it("es SECURITY INVOKER y anon no puede ejecutarla", async () => {
      const def = await db.query<{ prosecdef: boolean }>(
        `SELECT prosecdef FROM pg_proc WHERE proname = 'listar_conversaciones_resumen'`,
      );
      expect(def.rows).toEqual([{ prosecdef: false }]);
      await expect(
        como("anon", null, `SELECT * FROM public.listar_conversaciones_resumen()`),
      ).rejects.toThrow(/permission denied/);
    });
  });
});
