import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// ADR-007 T10b (GOZS-1560, spec OPT-02): los bloques del Inicio viajan en `sync_studio`
// (`dolor_activo`, `clases_hoy`, `estancados`, `kpis_mes`) y `perfil` trae `tambien_entrena`.

const uid = (grupo: number, n: number) =>
  `1560${grupo.toString(16).padStart(4, "0")}-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

const U = {
  COACH: uid(1, 1),
  COACH_AJENO: uid(1, 2),
  AL_PROPIO: uid(2, 1),
  AL_AJENO: uid(2, 2),
};
const EJ = uid(3, 1);
const CLASE_HOY = uid(4, 1);

const CLAVES_T05A = ["perfil", "staff", "planes_membresia", "directorio", "catalogo"] as const;
const CLAVES_INICIO = ["dolor_activo", "clases_hoy", "estancados", "kpis_mes"] as const;

interface Respuesta {
  sin_cambios: boolean;
  versiones: Record<string, string>;
  bloques: Record<string, unknown>;
}

let db: PGlite;

function como<T>(sub: string, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub, role: "authenticated" }),
    ]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql, params);
  });
}

async function sync(sub: string, versiones: Record<string, unknown> | null): Promise<Respuesta> {
  const r = await como<{ res: Respuesta }>(sub, `SELECT public.sync_studio($1::jsonb) AS res`, [
    versiones === null ? null : JSON.stringify(versiones),
  ]);
  return r.rows[0]!.res;
}

/** Primera carga del Inicio: las cinco claves de siempre más las del Inicio en null. */
const primeraCarga = () =>
  Object.fromEntries(CLAVES_INICIO.map((k) => [k, null])) as Record<string, unknown>;

beforeAll(async () => {
  db = await crearDbMigrada();
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES
      ('${U.COACH}', 'coach1560@t'),
      ('${U.COACH_AJENO}', 'ajeno1560@t'),
      ('${U.AL_PROPIO}', 'propio1560@t'),
      ('${U.AL_AJENO}', 'ajenoal1560@t');

    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, acceso_financiero, estado_membresia, estado_cuenta)
    VALUES
      ('${U.COACH}', 'coach1560@t', 'Coach 1560', 'ENTRENADOR', NULL, true, 'ACTIVA', 'ACTIVO'),
      ('${U.COACH_AJENO}', 'ajeno1560@t', 'Coach Ajeno 1560', 'ENTRENADOR', NULL, false, 'ACTIVA', 'ACTIVO'),
      ('${U.AL_PROPIO}', 'propio1560@t', 'Alumna Propia', 'ALUMNO', '${U.COACH}', false, 'ACTIVA', 'ACTIVO'),
      ('${U.AL_AJENO}', 'ajenoal1560@t', 'Alumno Ajeno', 'ALUMNO', '${U.COACH_AJENO}', false, 'ACTIVA', 'ACTIVO')
    ON CONFLICT (id) DO UPDATE SET
      rol = EXCLUDED.rol,
      nombre_completo = EXCLUDED.nombre_completo,
      profesor_asignado_id = EXCLUDED.profesor_asignado_id,
      acceso_financiero = EXCLUDED.acceso_financiero;

    INSERT INTO public.ejercicios (id, nombre) VALUES ('${EJ}', 'Press Inicio 1560');

    INSERT INTO public.clases (id, actividad, inicio, duracion_minutos, capacidad)
    VALUES ('${CLASE_HOY}', 'FUNCIONAL',
            ((now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date + time '23:00') AT TIME ZONE 'America/Argentina/Buenos_Aires',
            60, 10);
    INSERT INTO public.reservas (clase_id, alumno_id, estado) VALUES ('${CLASE_HOY}', '${U.AL_PROPIO}', 'ANOTADO');
  `);
}, 120_000);

afterAll(async () => {
  await db?.close();
});

describe("GOZS-1560 · bloques del Inicio en sync_studio", () => {
  it("el llamador de T05a (solo las cinco claves) no ve versiones nuevas y sigue sin cambios", async () => {
    const primera = await sync(U.COACH, null);
    const versionesT05a = Object.fromEntries(CLAVES_T05A.map((k) => [k, primera.versiones[k]]));
    const segunda = await sync(U.COACH, versionesT05a);
    expect(segunda.sin_cambios).toBe(true);
    expect(segunda.bloques).toEqual({});
    for (const k of CLAVES_INICIO) expect(segunda.versiones).not.toHaveProperty(k);
  });

  it("perfil trae tambien_entrena y su versión cambia cuando cambia la bandera", async () => {
    const antes = await sync(U.COACH, null);
    expect((antes.bloques.perfil as { tambien_entrena: boolean }).tambien_entrena).toBe(false);
    await db.exec(`UPDATE public.perfiles SET tambien_entrena = true WHERE id = '${U.COACH}'`);
    const despues = await sync(U.COACH, antes.versiones);
    expect(despues.versiones.perfil).not.toBe(antes.versiones.perfil);
    expect((despues.bloques.perfil as { tambien_entrena: boolean }).tambien_entrena).toBe(true);
    await db.exec(`UPDATE public.perfiles SET tambien_entrena = false WHERE id = '${U.COACH}'`);
  });

  it("primera carga del Inicio: un solo pedido trae los cuatro bloques; la visita repetida responde sin cambios y < 1.000 bytes", async () => {
    const primera = await sync(U.COACH, primeraCarga());
    for (const k of CLAVES_INICIO) {
      expect(primera.versiones[k]).toMatch(/^[0-9a-f]{32}$/);
      expect(primera.bloques).toHaveProperty(k);
    }
    const clases = primera.bloques.clases_hoy as { dia: string; clases: Array<{ id: string }>; reservas: Array<{ alumno_id: string }> };
    expect(clases.clases.map((c) => c.id)).toEqual([CLASE_HOY]);
    expect(clases.reservas.map((r) => r.alumno_id)).toEqual([U.AL_PROPIO]);

    const repetida = await sync(U.COACH, primera.versiones);
    expect(repetida.sin_cambios).toBe(true);
    expect(repetida.bloques).toEqual({});
    expect(JSON.stringify(repetida).length).toBeLessThan(1000);
  });

  it("una molestia nueva de un alumno visible invalida solo dolor_activo", async () => {
    const base = await sync(U.COACH, primeraCarga());
    await db.exec(`
      INSERT INTO public.alumno_historial_dolor (alumno_id, ejercicio_id, zona_articular)
      VALUES ('${U.AL_PROPIO}', '${EJ}', 'RODILLA');
    `);
    const despues = await sync(U.COACH, base.versiones);
    expect(despues.sin_cambios).toBe(false);
    expect(Object.keys(despues.bloques)).toEqual(["dolor_activo"]);
    const filas = despues.bloques.dolor_activo as Array<Record<string, unknown>>;
    expect(filas.map((f) => f.alumno_id)).toContain(U.AL_PROPIO);
    expect(filas[0]).not.toHaveProperty("alumno_email");
  });

  it("los bloques diferibles no se evalúan si su clave no viene (kpis_mes, estancados)", async () => {
    const r = await sync(U.COACH, { dolor_activo: null, clases_hoy: null });
    expect(r.versiones).toHaveProperty("dolor_activo");
    expect(r.versiones).toHaveProperty("clases_hoy");
    expect(r.versiones).not.toHaveProperty("kpis_mes");
    expect(r.versiones).not.toHaveProperty("estancados");
    expect(r.bloques).not.toHaveProperty("kpis_mes");
  });

  it("kpis_mes usa del día 1 del mes a hoy (Buenos Aires) y respeta un rango explícito", async () => {
    const hoy = await db.query<{ desde: string; hasta: string }>(
      `SELECT to_char(date_trunc('month', (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date), 'YYYY-MM-DD') AS desde,
              to_char((now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date, 'YYYY-MM-DD') AS hasta`,
    );
    const r = await sync(U.COACH, { kpis_mes: null });
    const kpis = r.bloques.kpis_mes as { desde: string; hasta: string; fila: Record<string, unknown> | null };
    expect({ desde: kpis.desde, hasta: kpis.hasta }).toEqual(hoy.rows[0]);
    expect(kpis.fila).not.toBeNull();
    expect(kpis.fila).toHaveProperty("activos_fin");

    const explicito = await sync(U.COACH, { kpis_mes: null, kpis_rango: { desde: "2026-11-01", hasta: "2026-11-15" } });
    const k2 = explicito.bloques.kpis_mes as { desde: string; hasta: string };
    expect([k2.desde, k2.hasta]).toEqual(["2026-11-01", "2026-11-15"]);
  });

  it("un alumno no recibe bloques del Inicio", async () => {
    const r = await sync(U.AL_PROPIO, primeraCarga());
    for (const k of CLAVES_INICIO) expect(r.versiones).not.toHaveProperty(k);
  });

  // Escenario trampa (OPT-02): cambio de día sin ninguna escritura.
  it("clases_hoy cambia de versión al cambiar el día sin escrituras", async () => {
    const r = await como<{ ayer: string; hoy: string }>(
      U.COACH,
      `SELECT md5(private.studio_bloque_clases_hoy(d)::text) AS hoy,
              md5(private.studio_bloque_clases_hoy(d - 1)::text) AS ayer
         FROM (SELECT (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date AS d) x`,
    );
    expect(r.rows[0]!.hoy).not.toBe(r.rows[0]!.ayer);
    const bloques = await como<{ b: { dia: string; clases: unknown[] } }>(
      U.COACH,
      `SELECT private.studio_bloque_clases_hoy((now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date - 1) AS b`,
    );
    // Ayer no tenía clases: el Inicio no puede mostrar las de otro día como "hoy".
    expect(bloques.rows[0]!.b.clases).toEqual([]);
  });

  it("estancados no filtra marcas de alumnos ajenos", async () => {
    const base = await sync(U.COACH, { estancados: null });
    // Alumno ajeno estancado: marca hace 90 días y una sesión reciente sin superarla (los triggers
    // de marcas arman `private.marcas_alumno_ejercicio`).
    await db.exec(`
      INSERT INTO public.registro_sesiones (id, alumno_id, fecha, duracion_minutos, estado) VALUES
        ('${uid(9, 1)}', '${U.AL_AJENO}', now() - interval '90 days', 50, 'COMPLETADA'),
        ('${uid(9, 2)}', '${U.AL_AJENO}', now() - interval '5 days', 50, 'COMPLETADA');
      INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada) VALUES
        ('${uid(9, 1)}', '${EJ}', 1, 100, 5, true),
        ('${uid(9, 2)}', '${EJ}', 1, 50, 5, true);
    `);
    const ajeno = await sync(U.COACH_AJENO, { estancados: null });
    // El dueño sí lo ve (la marca es válida y sale como estancado)...
    expect((ajeno.bloques.estancados as Array<{ alumno_id: string }>).map((e) => e.alumno_id)).toContain(U.AL_AJENO);
    // ...pero la versión del otro entrenador no se mueve.
    const despues = await sync(U.COACH, { estancados: base.versiones.estancados });
    expect(despues.versiones.estancados).toBe(base.versiones.estancados);
    expect(despues.bloques).not.toHaveProperty("estancados");
  });
});
