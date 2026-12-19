import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";
import { agregarMiProgreso, type MiProgresoData, type SesionHistorica } from "@/lib/mi-progreso";
import type { SerieHistorica } from "@/lib/historial-ejercicio";

// GOZS-1653 (OPT-13): `mi_progreso_alumno` agrega en el servidor lo que hoy arma `agregarMiProgreso` en el
// teléfono. Paridad sobre todo el historial (más de 1.000 series válidas, el tope de la lectura de hoy),
// versión con `sinCambios`, y trampa del cambio de mes: la versión incluye el día local.

const id = (n: number) => `00000000-0000-4000-8000-${(0x1653000 + n).toString(16).padStart(12, "0")}`;
const COACH = id(0xc1);
const A = id(0xa1);
const B = id(0xb1);
const VACIO = id(0xd1);
const EJ = [id(0xe1), id(0xe2), id(0xe3), id(0xe4), id(0xe5), id(0xe6)];
// Reloj fijo: 2026-11-30 23:30 en Buenos Aires (02:30 UTC del 1/12). Una hora después ya es diciembre.
const AHORA = "2026-12-01T02:30:00Z";
const AHORA_MES_SIGUIENTE = "2026-12-01T03:30:00Z";

type Respuesta = (MiProgresoData & { version: string; sinCambios?: undefined }) | { version: string; sinCambios: true };

let db: PGlite;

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

async function progreso(uid: string | null, version: string | null, ahora: string = AHORA): Promise<Respuesta> {
  const r = await como<{ r: Respuesta }>(uid, `SELECT public.mi_progreso_alumno_al($1, $2::timestamptz) AS r`, [
    version,
    ahora,
  ]);
  return r.rows[0]!.r;
}

async function codigoError(fn: () => Promise<unknown>): Promise<string | undefined> {
  try {
    await fn();
    return undefined;
  } catch (e) {
    return (e as { code?: string }).code;
  }
}

/** Lo que hoy baja el cliente, pero sin topes: todas las series y sesiones del alumno. */
async function esperadoCliente(uid: string, ahora: string): Promise<MiProgresoData> {
  const series = await db.query<SerieHistorica & { nombre: string | null }>(
    `SELECT rs.ejercicio_id, rs.sesion_id, rs.numero_serie, rs.peso_kg::float8 AS peso_kg, rs.reps_hechas,
            rs.rpe_real::float8 AS rpe_real, rs.completada, rs.set_type,
            to_char(s.fecha AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS fecha, e.nombre
       FROM public.registro_series rs
       JOIN public.registro_sesiones s ON s.id = rs.sesion_id
       LEFT JOIN public.ejercicios e ON e.id = rs.ejercicio_id
      WHERE s.alumno_id = $1`,
    [uid],
  );
  const sesiones = await db.query<SesionHistorica>(
    `SELECT id, to_char(fecha AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS fecha,
            effective_volume_kg::float8 AS effective_volume_kg
       FROM public.registro_sesiones WHERE alumno_id = $1`,
    [uid],
  );
  const nombres: Record<string, string> = {};
  for (const s of series.rows) if (s.nombre) nombres[s.ejercicio_id] = s.nombre;
  return agregarMiProgreso(series.rows, sesiones.rows, nombres, new Date(ahora));
}

function comparar(real: MiProgresoData, esperado: MiProgresoData) {
  expect(real.sesiones_mes).toBe(esperado.sesiones_mes);
  expect(real.sesiones_mes_anterior).toBe(esperado.sesiones_mes_anterior);
  expect(Number(real.volumen_mes_kg)).toBeCloseTo(esperado.volumen_mes_kg, 6);
  expect(real.ejercicios.map((e) => e.ejercicio_id)).toEqual(esperado.ejercicios.map((e) => e.ejercicio_id));
  real.ejercicios.forEach((ej, i) => {
    const exp = esperado.ejercicios[i]!;
    expect(ej.nombre).toBe(exp.nombre);
    expect(ej.a_peso_corporal).toBe(exp.a_peso_corporal);
    expect(ej.puntos.length).toBe(exp.puntos.length);
    ej.puntos.forEach((p, j) => {
      const q = exp.puntos[j]!;
      expect(Date.parse(p.fecha)).toBe(Date.parse(q.fecha));
      expect(Number(p.peso_max_kg)).toBeCloseTo(q.peso_max_kg, 9);
      expect(p.reps_max).toBe(q.reps_max);
      expect(Number(p.epley_max_kg)).toBeCloseTo(q.epley_max_kg, 9);
    });
  });
}

beforeAll(async () => {
  db = await crearDbMigrada();
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES
      ('${COACH}','c@t1653'),('${A}','a@t1653'),('${B}','b@t1653'),('${VACIO}','v@t1653');
    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id) VALUES
      ('${COACH}','c@t1653','Coach 1653','ENTRENADOR',NULL),
      ('${A}','a@t1653','Alumna 1653','ALUMNO','${COACH}'),
      ('${B}','b@t1653','Alumno 1653','ALUMNO','${COACH}'),
      ('${VACIO}','v@t1653','Sin sesiones 1653','ALUMNO','${COACH}')
    ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id;
    INSERT INTO public.ejercicios (id, nombre) VALUES
      ('${EJ[0]}','Sentadilla 1653'),('${EJ[1]}','Press 1653'),('${EJ[2]}','Remo 1653'),
      ('${EJ[3]}','Dominadas 1653'),('${EJ[4]}','Peso muerto 1653'),('${EJ[5]}','Fondos 1653')
    ON CONFLICT (id) DO NOTHING;
  `);
  // A: 110 sesiones, una cada 3 días hacia atrás desde el reloj (cruza el corte de 90 días y el cambio de
  // mes), con una sesión EN_CURSO del mes en curso. Series: 5 ejercicios × 2 series (1.100 válidas), más
  // aproximaciones W/WARMUP, una incompleta y una de 0 reps que no cuentan. Fondos (EJ 5) es a peso corporal.
  await db.exec(`
    INSERT INTO public.registro_sesiones (id, alumno_id, fecha, estado, effective_volume_kg)
      SELECT md5('a1653' || g)::uuid, '${A}', timestamptz '${AHORA}' - make_interval(days => 3 * g, hours => 1),
             CASE WHEN g = 1 THEN 'EN_CURSO' ELSE 'COMPLETADA' END, 100 + g
        FROM generate_series(0, 109) g;
    INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada, set_type)
      SELECT md5('a1653' || g)::uuid, e.ej, n,
             CASE WHEN e.i = 5 THEN 0 ELSE 20 * e.i + (g % 17) + n END,
             CASE WHEN e.i = 2 THEN 14 ELSE 6 + (g % 5) END, true, 'NORMAL'
        FROM generate_series(0, 109) g,
             unnest(ARRAY['${EJ[0]}','${EJ[1]}','${EJ[2]}','${EJ[4]}','${EJ[5]}']::uuid[]) WITH ORDINALITY e(ej, i),
             generate_series(1, 2) n
       WHERE e.i <> 3 OR g % 4 = 0;
    INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada, set_type)
      SELECT md5('a1653' || g)::uuid, '${EJ[0]}', 10 + k, 300, 5, k <> 3, (ARRAY['W','WARMUP','WARMUP','NORMAL'])[k]
        FROM generate_series(0, 109) g, generate_series(1, 4) k;
    INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada, set_type)
      SELECT md5('a1653' || g)::uuid, '${EJ[1]}', 20, 400, 0, true, 'NORMAL' FROM generate_series(0, 109) g;
    -- B: datos propios que A nunca debe ver (Dominadas solo las hace B, con mucho peso).
    INSERT INTO public.registro_sesiones (id, alumno_id, fecha, estado)
      SELECT md5('b1653' || g)::uuid, '${B}', timestamptz '${AHORA}' - make_interval(days => g), 'COMPLETADA'
        FROM generate_series(1, 30) g;
    INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada, set_type)
      SELECT md5('b1653' || g)::uuid, '${EJ[3]}', n, 500, 5, true, 'NORMAL'
        FROM generate_series(1, 30) g, generate_series(1, 6) n;
  `);
}, 120_000);

afterAll(async () => {
  await db?.close();
});

describe("mi_progreso_alumno (OPT-13)", () => {
  it("con más de 1.000 series válidas da lo mismo que agregarMiProgreso sobre todo el historial", async () => {
    const validas = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM public.registro_series rs JOIN public.registro_sesiones s ON s.id = rs.sesion_id
        WHERE s.alumno_id = $1 AND rs.completada AND rs.reps_hechas >= 1
          AND upper(btrim(coalesce(rs.set_type, ''))) NOT IN ('W','WARMUP')`,
      [A],
    );
    expect(validas.rows[0]!.n).toBeGreaterThan(1000);

    const real = await progreso(A, null);
    expect(real.sinCambios).toBeUndefined();
    const esperado = await esperadoCliente(A, AHORA);
    expect(esperado.ejercicios).toHaveLength(4);
    expect(esperado.ejercicios.some((e) => e.a_peso_corporal)).toBe(true);
    comparar(real as MiProgresoData, esperado);
    // La sesión EN_CURSO del mes cuenta (decisión de Gabriel).
    expect((real as MiProgresoData).sesiones_mes).toBe(esperado.sesiones_mes);
  });

  it("el respaldo sin series recientes usa todo el historial, igual que el cliente", async () => {
    const enMayo = "2027-06-15T12:00:00Z"; // más de 90 días después de la última sesión de A
    const real = await progreso(A, null, enMayo);
    comparar(real as MiProgresoData, await esperadoCliente(A, enMayo));
    expect((real as MiProgresoData).ejercicios).toHaveLength(4);
  });

  it("pesa menos de 10 kB y repite la versión con {version, sinCambios} si nada cambió", async () => {
    const completa = await progreso(A, null);
    expect(JSON.stringify(completa).length).toBeLessThan(10_000);
    const otra = await progreso(A, completa.version);
    expect(otra).toEqual({ version: completa.version, sinCambios: true });
  });

  it("trampa: al cambiar el mes la versión guardada deja de valer y los conteos se mueven", async () => {
    const noviembre = (await progreso(A, null, AHORA)) as MiProgresoData & { version: string };
    const diciembre = await progreso(A, noviembre.version, AHORA_MES_SIGUIENTE);
    expect(diciembre.sinCambios).toBeUndefined();
    const dic = diciembre as MiProgresoData;
    comparar(dic, await esperadoCliente(A, AHORA_MES_SIGUIENTE));
    expect(dic.sesiones_mes_anterior).toBe(noviembre.sesiones_mes);
    expect(dic.sesiones_mes).toBe(0);
  });

  it("editar una serie cambia la versión", async () => {
    const antes = await progreso(A, null);
    await db.exec(`
      UPDATE public.registro_series SET peso_kg = peso_kg + 1
       WHERE sesion_id = md5('a16535')::uuid AND ejercicio_id = '${EJ[0]}' AND numero_serie = 1;
    `);
    const despues = await progreso(A, antes.version);
    expect(despues.sinCambios).toBeUndefined();
    expect(despues.version).not.toBe(antes.version);
  });

  it("cada alumno ve solo lo suyo; anon no puede ejecutar; sin sesión responde 42501", async () => {
    const a = (await progreso(A, null)) as MiProgresoData;
    expect(a.ejercicios.map((e) => e.ejercicio_id)).not.toContain(EJ[3]);
    const b = (await progreso(B, null)) as MiProgresoData;
    expect(b.ejercicios.map((e) => e.ejercicio_id)).toEqual([EJ[3]]);
    expect(b.sesiones_mes + b.sesiones_mes_anterior).toBe(30);

    const vacio = await progreso(VACIO, null);
    expect(vacio).toMatchObject({ sesiones_mes: 0, sesiones_mes_anterior: 0, volumen_mes_kg: 0, ejercicios: [] });

    expect(await codigoError(() => como(null, `SELECT public.mi_progreso_alumno(NULL)`))).toBe("42501");
    expect(
      await codigoError(() =>
        db.transaction(async (tx) => {
          await tx.query(`SET LOCAL ROLE authenticated`);
          return tx.query(`SELECT public.mi_progreso_alumno(NULL)`);
        }),
      ),
    ).toBe("42501");
  });

  it("el contrato público usa el reloj del servidor", async () => {
    const r = await como<{ a: Respuesta; b: Respuesta }>(
      A,
      `SELECT public.mi_progreso_alumno(NULL) AS a, public.mi_progreso_alumno_al(NULL, now()) AS b`,
    );
    expect(r.rows[0]!.a).toEqual(r.rows[0]!.b);
  });
});
