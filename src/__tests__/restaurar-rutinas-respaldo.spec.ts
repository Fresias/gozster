import * as fs from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import {
  RUTA_SQL_RESTAURAR,
  armarCarga,
  armarCorrida,
  decodificarCampoCopy,
  entornoPg,
  extraerDelDump,
  refDeUrl,
} from "../../scripts/restaurar-rutinas-respaldo.mjs";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// GOZS-1482: rutinas del prod viejo -> prod nuevo con otros id de usuario (mapeo por email).
// El "respaldo" se arma con las filas reales que produce el esquema migrado (todas las columnas,
// en formato texto de COPY, como pg_dump) y se restaura sobre la misma base con usuarios nuevos.

const GONZALO = "gonzasalas2016@gmail.com";
const LUCAS = "lucasimonazzi9@gmail.com";

// Ids del prod viejo
const G_OLD = "00000000-0000-4000-8000-0000000014a1";
const L_OLD = "00000000-0000-4000-8000-0000000014a2";
const X_OLD = "00000000-0000-4000-8000-0000000014a3"; // alumno sin cuenta nueva
const F_OLD = "00000000-0000-4000-8000-0000000014a4"; // entrenador sin cuenta nueva (trampa)
const E_PROPIO = "14820000-0000-4000-8000-0000000000e1";
const E_CAT_OLD = "14820000-0000-4000-8000-0000000000e2";
const P_PLANTILLA = "14820000-0000-4000-8000-000000000001";
const P_LUCAS = "14820000-0000-4000-8000-000000000002";
const P_AUSENTE = "14820000-0000-4000-8000-000000000003";
const P_FANTASMA = "14820000-0000-4000-8000-000000000004";

// Ids del prod nuevo (recreados a mano). Gonzalo ya lo siembra una migración (ADMIN, id fijo).
let G_NEW = "";
let CATALOGO = ""; // un ejercicio del catálogo destino que en el respaldo tiene otro id
const L_NEW = "00000000-0000-4000-8000-0000000014b2";
const OTRO_COACH = "00000000-0000-4000-8000-0000000014b3";
const E_OTRO = "14820000-0000-4000-8000-0000000000e3";
const RECREADO = "Búlgara con pausa GOZS-1482 (restaurado)";

const TABLAS = [
  "perfiles",
  "ejercicios",
  "planes_entrenamiento",
  "dias_rutina",
  "ejercicios_en_rutina",
  "planes_compartidos",
  "registro_sesiones",
  "registro_series",
  "alumno_historial_dolor",
  "sustituciones_ejercicios",
];

// Historial del prod viejo
const S_LUCAS = "14820000-0000-4000-8000-0000000005a1"; // Fuerza Lucas, Día 1, COMPLETADA
const S_LUCAS_EN_CURSO = "14820000-0000-4000-8000-0000000005a2"; // Fuerza Lucas, Día 2, quedó abierta
const S_AUSENTE = "14820000-0000-4000-8000-0000000005a3"; // alumno sin cuenta
const S_FANTASMA = "14820000-0000-4000-8000-0000000005a4"; // Lucas en un plan del entrenador sin cuenta (trampa)

function perfilesSql(filas: [string, string, string, string, string | null][]): string {
  const users = filas.map(([id, email]) => `('${id}', '${email}')`).join(", ");
  const perfiles = filas
    .map(([id, email, nombre, rol, profe]) => `('${id}', '${email}', '${nombre}', '${rol}', ${profe ? `'${profe}'` : "NULL"}, 'ACTIVA')`)
    .join(", ");
  return `
    INSERT INTO auth.users (id, email) VALUES ${users};
    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES ${perfiles}
    ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, nombre_completo = EXCLUDED.nombre_completo, rol = EXCLUDED.rol,
      profesor_asignado_id = EXCLUDED.profesor_asignado_id, estado_membresia = EXCLUDED.estado_membresia;`;
}

const SEED_VIEJO = `
  ${perfilesSql([
    [G_OLD, GONZALO, "Gonzalo", "ENTRENADOR", null],
    [L_OLD, LUCAS, "Lucas", "ALUMNO", G_OLD],
    [X_OLD, "ausente@test.local", "Ausente", "ALUMNO", G_OLD],
    [F_OLD, "fantasma@test.local", "Fantasma", "ENTRENADOR", null],
  ])}
  INSERT INTO public.ejercicios (id, nombre, creado_por) VALUES
    ('${E_PROPIO}', 'Búlgara con pausa GOZS-1482', '${G_OLD}'),
    ('${E_CAT_OLD}', 'Plancha GOZS-1482 viejo', NULL);
  INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre, estado, tipo) VALUES
    ('${P_PLANTILLA}', '${G_OLD}', NULL, 'Plantilla Gonza', 'ACTIVO', 'PLANTILLA'),
    ('${P_LUCAS}', '${G_OLD}', '${L_OLD}', 'Fuerza Lucas', 'ACTIVO', 'DE_ALUMNO'),
    ('${P_AUSENTE}', '${G_OLD}', '${X_OLD}', 'Rutina Ausente', 'ACTIVO', 'DE_ALUMNO'),
    ('${P_FANTASMA}', '${F_OLD}', '${L_OLD}', 'Rutina Fantasma', 'INACTIVO', 'DE_ALUMNO');
  INSERT INTO public.dias_rutina (id, plan_id, nombre, orden) VALUES
    ('14820000-0000-4000-8000-0000000000d1', '${P_PLANTILLA}', 'Día A', 1),
    ('14820000-0000-4000-8000-0000000000d2', '${P_LUCAS}', 'Día 1', 1),
    ('14820000-0000-4000-8000-0000000000d3', '${P_LUCAS}', 'Día 2', 2),
    ('14820000-0000-4000-8000-0000000000d4', '${P_AUSENTE}', 'Día 1', 1),
    ('14820000-0000-4000-8000-0000000000d5', '${P_FANTASMA}', 'Día 1', 1);
  INSERT INTO public.ejercicios_en_rutina (id, dia_id, ejercicio_id, orden, series, repeticiones, descanso_segundos, notas, es_superserie, grupo_superserie, rpe_objetivo) VALUES
    ('14820000-0000-4000-8000-0000000000f1', '14820000-0000-4000-8000-0000000000d1', '${E_CAT_OLD}', 1, 4, '8-10', 90, NULL, false, NULL, NULL),
    -- Día 1 de "Fuerza Lucas": superserie (grupo 1) de dos ejercicios; el segundo con RPE.
    ('14820000-0000-4000-8000-0000000000f6', '14820000-0000-4000-8000-0000000000d2', '${E_CAT_OLD}', 2, 3, '10', 60, NULL, true, 1, '8'),
    ('14820000-0000-4000-8000-0000000000f2', '14820000-0000-4000-8000-0000000000d2', '${E_PROPIO}', 1, 3, '12', 60, E'Bajar lento\\tpausa 2"', true, 1, NULL),
    ('14820000-0000-4000-8000-0000000000f3', '14820000-0000-4000-8000-0000000000d3', '${E_CAT_OLD}', 1, 5, '5', 120, NULL, false, NULL, NULL),
    ('14820000-0000-4000-8000-0000000000f4', '14820000-0000-4000-8000-0000000000d4', '${E_PROPIO}', 1, 3, '10', 60, NULL, false, NULL, NULL),
    ('14820000-0000-4000-8000-0000000000f5', '14820000-0000-4000-8000-0000000000d5', '${E_PROPIO}', 1, 3, '10', 60, NULL, false, NULL, NULL);
  INSERT INTO public.registro_sesiones (id, alumno_id, dia_id, estado, fecha) VALUES
    ('${S_LUCAS}', '${L_OLD}', '14820000-0000-4000-8000-0000000000d2', 'COMPLETADA', '2026-12-01T10:00:00Z'),
    ('${S_LUCAS_EN_CURSO}', '${L_OLD}', '14820000-0000-4000-8000-0000000000d3', 'EN_CURSO', '2026-12-03T10:00:00Z'),
    ('${S_AUSENTE}', '${X_OLD}', '14820000-0000-4000-8000-0000000000d4', 'COMPLETADA', '2026-12-02T10:00:00Z'),
    ('${S_FANTASMA}', '${L_OLD}', '14820000-0000-4000-8000-0000000000d5', 'COMPLETADA', '2026-12-04T10:00:00Z');
  INSERT INTO public.registro_series (id, sesion_id, alumno_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada, pain_reported) VALUES
    ('14820000-0000-4000-8000-0000000005b1', '${S_LUCAS}', '${L_OLD}', '${E_PROPIO}', 1, 40, 10, true, true),
    ('14820000-0000-4000-8000-0000000005b2', '${S_LUCAS}', '${L_OLD}', '${E_CAT_OLD}', 1, 20, 12, true, false),
    ('14820000-0000-4000-8000-0000000005b3', '${S_AUSENTE}', '${X_OLD}', '${E_PROPIO}', 1, 30, 10, true, false),
    ('14820000-0000-4000-8000-0000000005b4', '${S_FANTASMA}', '${L_OLD}', '${E_PROPIO}', 1, 30, 10, true, false);
  INSERT INTO public.alumno_historial_dolor (id, alumno_id, ejercicio_id, ejercicio_en_rutina_id, sesion_id, zona_articular, eva) VALUES
    ('14820000-0000-4000-8000-0000000005c1', '${L_OLD}', '${E_PROPIO}', '14820000-0000-4000-8000-0000000000f2', '${S_LUCAS}', 'RODILLA', 3);
`;

function codificarCampoCopy(v: string | null): string {
  if (v === null) return "\\N";
  return v.replace(/\\/g, "\\\\").replace(/\t/g, "\\t").replace(/\n/g, "\\n").replace(/\r/g, "\\r");
}

/** Arma un dump plano como el de pg_dump con las filas del "prod viejo" (y lo deshace). */
async function armarDumpViejo(db: PGlite): Promise<string> {
  await db.exec("BEGIN;");
  // El email de Gonzalo es único: en el "prod viejo" lo tiene otra fila (G_OLD).
  await db.exec(`UPDATE public.perfiles SET email = 'tmp-1482@test.local' WHERE email = '${GONZALO}';
    UPDATE auth.users SET email = 'tmp-1482@test.local' WHERE email = '${GONZALO}';`);
  await db.exec(SEED_VIEJO);
  const partes = ["-- Part 1: auth.users ...", "INSERT INTO auth.users (id, email) VALUES ('x', 'y') ON CONFLICT DO NOTHING;"];
  for (const tabla of TABLAS) {
    const cols = (
      await db.query<{ c: string }>(
        `SELECT column_name AS c FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position`,
        [tabla],
      )
    ).rows.map((r) => r.c);
    const select = cols.map((c) => `"${c}"::text AS "${c}"`).join(", ");
    const filtro =
      tabla === "perfiles"
        ? `WHERE id IN ('${G_OLD}', '${L_OLD}', '${X_OLD}', '${F_OLD}')`
        : tabla === "ejercicios"
          ? `WHERE id IN ('${E_PROPIO}', '${E_CAT_OLD}')`
          : tabla === "planes_entrenamiento"
            ? `WHERE id::text LIKE '14820000-%'`
            : `WHERE id::text LIKE '14820000-%'`;
    const filas = (await db.query<Record<string, string | null>>(`SELECT ${select} FROM public.${tabla} ${filtro}`)).rows;
    partes.push(`COPY public.${tabla} (${cols.join(", ")}) FROM stdin;`);
    for (const f of filas) {
      // En el prod viejo este ejercicio del catálogo tenía otro id: en el dump va con E_CAT_OLD.
      if (tabla === "ejercicios" && f.id === E_CAT_OLD) f.nombre = CATALOGO;
      partes.push(cols.map((c) => codificarCampoCopy(f[c] ?? null)).join("\t"));
    }
    partes.push("\\.", "");
  }
  partes.push(
    "COPY public.clases (id, nombre) FROM stdin;",
    "c1\tFuncional",
    "\\.",
  );
  await db.exec("ROLLBACK;");
  return partes.join("\n");
}

type Reporte = { seccion: string; detalle: string }[];

async function correr(db: PGlite, dump: string, aplicar: boolean, rutinas: string[] = []): Promise<Reporte> {
  const extraccion = await extraerDelDump(dump.split("\n"));
  const restaurar = fs.readFileSync(RUTA_SQL_RESTAURAR, "utf8");
  const corrida = armarCorrida(armarCarga(extraccion, [GONZALO, "fantasma@test.local"], rutinas), restaurar, aplicar);
  // Mismo SQL que psql: separo la última sentencia (COMMIT/ROLLBACK) para leer el reporte antes.
  const fin = aplicar ? "COMMIT;" : "ROLLBACK;";
  const cuerpo = corrida.slice(0, corrida.lastIndexOf(fin));
  await db.exec(cuerpo.replace("SELECT seccion, detalle FROM rr_reporte ORDER BY orden, clave, detalle;", ""));
  const reporte = (await db.query<{ seccion: string; detalle: string }>("SELECT seccion, detalle FROM rr_reporte ORDER BY orden, clave, detalle")).rows;
  await db.exec(fin);
  return reporte;
}

const insertadas = (r: Reporte) =>
  Object.fromEntries(
    r.filter((x) => x.seccion === "filas insertadas").map((x) => {
      const [t, n] = x.detalle.split(": ");
      return [t, Number(n)];
    }),
  );

async function contar(db: PGlite, sql: string): Promise<number> {
  return Number((await db.query<{ n: number }>(sql)).rows[0]?.n);
}

describe("restaurar-rutinas-respaldo (GOZS-1482)", () => {
  let db: PGlite;
  let dump: string;
  let antes: { plantillas: string; catalogo: string };

  const huella = async () => ({
    plantillas: JSON.stringify(
      (
        await db.query(
          `SELECT p.id, p.nombre, d.id AS dia, e.id AS eer, e.series, e.repeticiones FROM public.planes_entrenamiento p
           LEFT JOIN public.dias_rutina d ON d.plan_id = p.id LEFT JOIN public.ejercicios_en_rutina e ON e.dia_id = d.id
           WHERE p.profesor_id IS NULL AND p.tipo = 'PLANTILLA' ORDER BY 1, 3, 4`,
        )
      ).rows,
    ),
    catalogo: JSON.stringify((await db.query(`SELECT id, nombre FROM public.ejercicios WHERE creado_por IS NULL ORDER BY id`)).rows),
  });

  beforeAll(async () => {
    db = await crearDbMigrada();
    G_NEW = (await db.query<{ id: string }>(`SELECT id FROM public.perfiles WHERE email = '${GONZALO}'`)).rows[0]?.id ?? "";
    expect(G_NEW).not.toBe(G_OLD);
    CATALOGO = (await db.query<{ nombre: string }>("SELECT nombre FROM public.ejercicios WHERE creado_por IS NULL ORDER BY nombre LIMIT 1")).rows[0]?.nombre ?? "";
    dump = await armarDumpViejo(db);
    // Prod nuevo: Lucas recreado con otro id; otro coach de relleno.
    await db.exec(
      perfilesSql([
        [OTRO_COACH, "otro@test.local", "Otro", "ENTRENADOR", null],
        [L_NEW, LUCAS, "Lucas", "ALUMNO", G_NEW],
      ]),
    );
    // Otro entrenador tiene un ejercicio propio con el mismo nombre que el de Gonzalo: no sirve
    // (el alumno de Gonzalo no lo vería por RLS) y además ocupa el nombre, que es UNIQUE.
    await db.exec(`INSERT INTO public.ejercicios (id, nombre, creado_por) VALUES ('${E_OTRO}', 'Búlgara con pausa GOZS-1482', '${OTRO_COACH}');`);
    antes = await huella();
    expect(JSON.parse(antes.plantillas).length).toBeGreaterThan(0);
  }, 120_000);

  it("decodifica el formato texto de COPY (NULL, escapes y octales)", () => {
    expect(decodificarCampoCopy("\\N")).toBeNull();
    expect(decodificarCampoCopy("a\\tb\\nc\\\\d")).toBe("a\tb\nc\\d");
    expect(decodificarCampoCopy("\\101\\x42")).toBe("AB");
    expect(decodificarCampoCopy("{Piernas,Core}")).toBe("{Piernas,Core}");
  });

  it("solo carga las columnas permitidas de perfiles y los ejercicios usados", async () => {
    const ex = await extraerDelDump(dump.split("\n"));
    expect(Object.keys(ex.filas.perfiles?.[0] ?? {}).sort()).toEqual(["email", "id", "rol"]);
    expect((ex.filas.ejercicios ?? []).map((e) => e.id).sort()).toEqual([E_PROPIO, E_CAT_OLD].sort());
    expect(ex.historial.registro_sesiones).toBe(4);
    expect(ex.sesionesPorAlumno[L_OLD]).toBe(3);
    expect(ex.filas.registro_series).toHaveLength(4);
    expect(ex.filas).not.toHaveProperty("clases");
  });

  it("toma el ref del destino de la URL y pasa las credenciales por variables PG*", () => {
    const url = "postgresql://postgres.ccchaswmjffcrgorqlpv:p%40ss@aws-0-sa-east-1.pooler.supabase.com:5432/postgres?sslmode=require";
    expect(refDeUrl(url)).toBe("ccchaswmjffcrgorqlpv");
    expect(refDeUrl("postgresql://postgres:x@db.infyzltyhhzawjwgezed.supabase.co:5432/postgres")).toBe("infyzltyhhzawjwgezed");
    expect(entornoPg(url)).toMatchObject({ PGUSER: "postgres.ccchaswmjffcrgorqlpv", PGPASSWORD: "p@ss", PGSSLMODE: "require", PGDATABASE: "postgres" });
  });

  it("dry-run: reporta rutinas por entrenador, alumnos encontrados/omitidos y ejercicios no mapeados sin escribir", async () => {
    const planesAntes = await contar(db, "SELECT count(*) AS n FROM public.planes_entrenamiento");
    const reporte = await correr(db, dump, false);
    const texto = reporte.map((r) => `${r.seccion} | ${r.detalle}`);

    expect(texto).toContain(
      "rutinas por entrenador | go***@gmail.com: 3 a restaurar (1 plantillas, 1 de alumno, 1 como plantilla por alumno sin cuenta)",
    );
    expect(texto).toContain("rutinas a restaurar | «Fuerza Lucas» · asignada a lu***@gmail.com");
    expect(texto).toContain("rutinas a restaurar | «Plantilla Gonza» · plantilla");
    expect(texto).toContain("alumnos encontrados | lu***@gmail.com: 1 rutinas");
    expect(texto).toContain(
      "alumnos sin cuenta con ese email | au***@test.local: 1 rutinas restauradas como plantilla (alumno au***@test.local sin cuenta)",
    );
    expect(texto).toContain(`ejercicios no mapeados (se recrean como ejercicio del entrenador) | ${RECREADO}`);
    expect(texto).toContain("ejercicios | mapeados por nombre: 1");
    expect(texto).toContain("historial a restaurar | lu***@gmail.com: 2 sesiones, 2 series, 1 molestias");
    expect(texto).toContain("historial omitido | au***@test.local: 1 sesiones (1 series) · alumno sin cuenta");
    expect(texto).toContain("historial omitido | lu***@gmail.com: 1 sesiones (1 series) · rutina no restaurada");
    expect(texto).toContain("aviso | 1 sesiones EN_CURSO entran cerradas (COMPLETADA, cierre_automatico)");
    expect(insertadas(reporte)).toMatchObject({ planes_entrenamiento: 3, dias_rutina: 4, ejercicios_en_rutina: 5, ejercicios: 1,
      registro_sesiones: 2, registro_series: 2, alumno_historial_dolor: 1 });
    // Ningún email completo en el reporte (los logs de Actions son públicos).
    expect(texto.join("\n")).not.toMatch(/gonzasalas2016|lucasimonazzi9/);

    expect(await contar(db, "SELECT count(*) AS n FROM public.planes_entrenamiento")).toBe(planesAntes);
  });

  it("detalle por rutina: días y ejercicios en orden, con series, repeticiones, RPE, descanso, notas y superseries", async () => {
    const detalle = (await correr(db, dump, false)).filter((r) => r.seccion === "detalle de rutina").map((r) => r.detalle);
    const inicio = detalle.indexOf("«Fuerza Lucas» → asignada a lu***@gmail.com por go***@gmail.com");
    expect(inicio).toBeGreaterThanOrEqual(0);
    expect(detalle.slice(inicio, inicio + 6)).toEqual([
      "«Fuerza Lucas» → asignada a lu***@gmail.com por go***@gmail.com",
      "  Día 1 · Día 1",
      '    1. Búlgara con pausa GOZS-1482 · superserie 1 · series 3 · repeticiones 12 · descanso 60 s · notas: Bajar lento\tpausa 2"',
      `    2. ${CATALOGO} · superserie 1 · series 3 · repeticiones 10 · rpe_objetivo 8 · descanso 60 s`,
      "  Día 2 · Día 2",
      `    1. ${CATALOGO} · series 5 · repeticiones 5 · descanso 120 s`,
    ]);
    // Cada rutina a restaurar tiene su bloque; la del entrenador sin cuenta no.
    expect(detalle.filter((d) => d.startsWith("«"))).toEqual([
      "«Fuerza Lucas» → asignada a lu***@gmail.com por go***@gmail.com",
      "«Plantilla Gonza» → plantilla de go***@gmail.com",
      "«Rutina Ausente» → plantilla de go***@gmail.com (alumno au***@test.local sin cuenta)",
    ]);
  });

  it("--rutinas: solo las que coinciden por nombre (ILIKE); el historial sigue al filtro", async () => {
    const reporte = await correr(db, dump, false, ["fuerza%"]);
    const texto = reporte.map((r) => `${r.seccion} | ${r.detalle}`);
    expect(texto.filter((t) => t.startsWith("rutinas a restaurar"))).toEqual(["rutinas a restaurar | «Fuerza Lucas» · asignada a lu***@gmail.com"]);
    expect(texto).toContain("rutinas omitidas | go***@gmail.com: 2 rutinas · fuera_de_filtro");
    expect(insertadas(reporte)).toMatchObject({ planes_entrenamiento: 1, registro_sesiones: 2 });
  });

  it("trampa: la rutina de un entrenador sin cuenta con ese email se omite y no queda asignada a otro", async () => {
    const reporte = await correr(db, dump, false);
    expect(reporte.map((r) => r.detalle)).toContain("fa***@test.local: 1 rutinas · entrenador_sin_cuenta");
    await correr(db, dump, true);
    expect(await contar(db, "SELECT count(*) AS n FROM public.planes_entrenamiento WHERE nombre = 'Rutina Fantasma'")).toBe(0);
    expect(await contar(db, `SELECT count(*) AS n FROM public.planes_entrenamiento WHERE profesor_id = '${OTRO_COACH}'`)).toBe(0);
  });

  it("ejecución real: Gonzalo tiene sus rutinas con los mismos nombres, días y ejercicios; Lucas la suya asignada", async () => {
    const planes = (
      await db.query<{ nombre: string; tipo: string; alumno_id: string | null; estado: string }>(
        `SELECT nombre, tipo, alumno_id, estado FROM public.planes_entrenamiento WHERE profesor_id = '${G_NEW}' ORDER BY nombre`,
      )
    ).rows;
    expect(planes).toEqual([
      { nombre: "Fuerza Lucas", tipo: "DE_ALUMNO", alumno_id: L_NEW, estado: "ACTIVO" },
      { nombre: "Plantilla Gonza", tipo: "PLANTILLA", alumno_id: null, estado: "ACTIVO" },
      { nombre: "Rutina Ausente", tipo: "PLANTILLA", alumno_id: null, estado: "BORRADOR" },
    ]);
    const detalle = (
      await db.query<{ dia: string; ejercicio: string; series: number; repeticiones: string; descanso_segundos: number; notas: string | null }>(
        `SELECT d.nombre AS dia, ej.nombre AS ejercicio, e.series, e.repeticiones, e.descanso_segundos, e.notas
         FROM public.planes_entrenamiento p JOIN public.dias_rutina d ON d.plan_id = p.id
         JOIN public.ejercicios_en_rutina e ON e.dia_id = d.id JOIN public.ejercicios ej ON ej.id = e.ejercicio_id
         WHERE p.alumno_id = '${L_NEW}' ORDER BY d.orden, e.orden`,
      )
    ).rows;
    expect(detalle).toEqual([
      { dia: "Día 1", ejercicio: RECREADO, series: 3, repeticiones: "12", descanso_segundos: 60, notas: 'Bajar lento\tpausa 2"' },
      { dia: "Día 1", ejercicio: CATALOGO, series: 3, repeticiones: "10", descanso_segundos: 60, notas: null },
      { dia: "Día 2", ejercicio: CATALOGO, series: 5, repeticiones: "5", descanso_segundos: 120, notas: null },
    ]);
    // El ejercicio propio se recreó a nombre de Gonzalo (no se usó el homónimo del otro entrenador);
    // el del catálogo usa el id del destino.
    expect(await contar(db, `SELECT count(*) AS n FROM public.ejercicios WHERE nombre = '${RECREADO}' AND creado_por = '${G_NEW}'`)).toBe(1);
    expect(await contar(db, `SELECT count(*) AS n FROM public.ejercicios_en_rutina WHERE ejercicio_id = '${E_OTRO}'`)).toBe(0);
    expect(await contar(db, `SELECT count(*) AS n FROM public.ejercicios WHERE id = '${E_CAT_OLD}'`)).toBe(0);
  });

  it("historial: la sesión de Lucas vuelve con sus series y molestia, colgada de su rutina restaurada y sin avisos nuevos", async () => {
    const sesiones = (
      await db.query<{ estado: string; cierre_automatico: boolean; dia: string; plan: string; profesor_id: string; series: number }>(
        `SELECT s.estado, s.cierre_automatico, d.nombre AS dia, p.nombre AS plan, p.profesor_id,
                (SELECT count(*)::int FROM public.registro_series r WHERE r.sesion_id = s.id) AS series
         FROM public.registro_sesiones s JOIN public.dias_rutina d ON d.id = s.dia_id
         JOIN public.planes_entrenamiento p ON p.id = d.plan_id
         WHERE s.alumno_id = '${L_NEW}' ORDER BY s.fecha`,
      )
    ).rows;
    expect(sesiones).toEqual([
      { estado: "COMPLETADA", cierre_automatico: false, dia: "Día 1", plan: "Fuerza Lucas", profesor_id: G_NEW, series: 2 },
      { estado: "COMPLETADA", cierre_automatico: true, dia: "Día 2", plan: "Fuerza Lucas", profesor_id: G_NEW, series: 0 },
    ]);
    const series = (
      await db.query<{ ejercicio: string; peso_kg: number; reps_hechas: number; alumno_id: string }>(
        `SELECT ej.nombre AS ejercicio, r.peso_kg::float AS peso_kg, r.reps_hechas, r.alumno_id FROM public.registro_series r
         JOIN public.ejercicios ej ON ej.id = r.ejercicio_id WHERE r.alumno_id = '${L_NEW}' ORDER BY r.peso_kg DESC`,
      )
    ).rows;
    expect(series).toEqual([
      { ejercicio: RECREADO, peso_kg: 40, reps_hechas: 10, alumno_id: L_NEW },
      { ejercicio: CATALOGO, peso_kg: 20, reps_hechas: 12, alumno_id: L_NEW },
    ]);
    expect(await contar(db, `SELECT count(*) AS n FROM public.alumno_historial_dolor WHERE alumno_id = '${L_NEW}' AND zona_articular = 'RODILLA'`)).toBe(1);
    // Hechos viejos: ni push de sesión completada ni alertas de dolor.
    expect(await contar(db, `SELECT count(*) AS n FROM public.push_cola WHERE sesion_id IN (SELECT id FROM public.registro_sesiones WHERE alumno_id = '${L_NEW}')`)).toBe(0);
    expect(await contar(db, `SELECT count(*) AS n FROM public.alertas_entrenador WHERE alumno_id = '${L_NEW}'`)).toBe(0);
    // Los triggers pausados volvieron a quedar activos.
    expect(
      await contar(db, `SELECT count(*) AS n FROM pg_trigger WHERE tgname IN ('trg_notificar_sesion_completada', 'trg_crear_alerta_dolor', 'trg_alumno_historial_dolor_alerta_critica') AND tgenabled = 'D'`),
    ).toBe(0);
  });

  it("historial (trampa): ninguna sesión queda colgada de un plan de otro entrenador; la del alumno sin cuenta se omite", async () => {
    expect(
      await contar(
        db,
        `SELECT count(*) AS n FROM public.registro_sesiones s JOIN public.dias_rutina d ON d.id = s.dia_id
         JOIN public.planes_entrenamiento p ON p.id = d.plan_id
         WHERE s.id IN (SELECT md5('gozs-1482:registro_sesiones:' || x)::uuid FROM unnest(ARRAY['${S_LUCAS}', '${S_LUCAS_EN_CURSO}', '${S_AUSENTE}', '${S_FANTASMA}']) x)
           AND p.profesor_id IS DISTINCT FROM '${G_NEW}'`,
      ),
    ).toBe(0);
    for (const omitida of [S_FANTASMA, S_AUSENTE]) {
      expect(await contar(db, `SELECT count(*) AS n FROM public.registro_sesiones WHERE id = md5('gozs-1482:registro_sesiones:${omitida}')::uuid`)).toBe(0);
    }
  });

  it("historial: Lucas ve sus sesiones y series (RLS de alumno) y Gonzalo también (RLS de entrenador)", async () => {
    for (const [sub, sesiones, series] of [[L_NEW, 2, 2], [G_NEW, 2, 2]] as const) {
      await db.exec(`SET ROLE authenticated; SELECT set_config('request.jwt.claims', '{"sub":"${sub}","role":"authenticated"}', false);`);
      try {
        expect(await contar(db, `SELECT count(*) AS n FROM public.registro_sesiones WHERE alumno_id = '${L_NEW}'`)).toBe(sesiones);
        expect(await contar(db, `SELECT count(*) AS n FROM public.registro_series WHERE alumno_id = '${L_NEW}'`)).toBe(series);
      } finally {
        await db.exec(`RESET ROLE; SELECT set_config('request.jwt.claims', '', false);`);
      }
    }
  });

  it("alumno sin cuenta: la rutina de Gonzalo entra como plantilla suya sin asignar, con sus días y ejercicios", async () => {
    const fila = (
      await db.query<{ tipo: string; alumno_id: string | null; estado: string; dias: number; ejercicios: number }>(
        `SELECT p.tipo, p.alumno_id, p.estado, count(DISTINCT d.id)::int AS dias, count(e.id)::int AS ejercicios
         FROM public.planes_entrenamiento p LEFT JOIN public.dias_rutina d ON d.plan_id = p.id
         LEFT JOIN public.ejercicios_en_rutina e ON e.dia_id = d.id
         WHERE p.nombre = 'Rutina Ausente' AND p.profesor_id = '${G_NEW}' GROUP BY p.id`,
      )
    ).rows;
    expect(fila).toEqual([{ tipo: "PLANTILLA", alumno_id: null, estado: "BORRADOR", dias: 1, ejercicios: 1 }]);
    // Gonzalo la ve con su sesión (RLS de entrenador).
    await db.exec(`SET ROLE authenticated; SELECT set_config('request.jwt.claims', '{"sub":"${G_NEW}","role":"authenticated"}', false);`);
    try {
      expect(await contar(db, "SELECT count(*) AS n FROM public.planes_entrenamiento WHERE nombre = 'Rutina Ausente'")).toBe(1);
    } finally {
      await db.exec(`RESET ROLE; SELECT set_config('request.jwt.claims', '', false);`);
    }
  });

  it("Lucas ve la rutina restaurada con su sesión (RLS de alumno)", async () => {
    await db.exec(`SET ROLE authenticated; SELECT set_config('request.jwt.claims', '{"sub":"${L_NEW}","role":"authenticated"}', false);`);
    try {
      const vistos = (await db.query<{ nombre: string }>("SELECT nombre FROM public.planes_entrenamiento WHERE estado = 'ACTIVO'")).rows;
      expect(vistos.map((v) => v.nombre)).toEqual(["Fuerza Lucas"]);
      expect(await contar(db, "SELECT count(*) AS n FROM public.ejercicios_en_rutina")).toBe(3);
    } finally {
      await db.exec(`RESET ROLE; SELECT set_config('request.jwt.claims', '', false);`);
    }
  });

  it("idempotente: volver a correr inserta 0 filas", async () => {
    const reporte = await correr(db, dump, true);
    expect(insertadas(reporte)).toEqual({
      ejercicios: 0, planes_entrenamiento: 0, dias_rutina: 0, ejercicios_en_rutina: 0, planes_compartidos: 0,
      registro_sesiones: 0, registro_series: 0, alumno_historial_dolor: 0, sustituciones_ejercicios: 0,
    });
  });

  it("las 3 plantillas base y el catálogo siguen intactos", async () => {
    const reporte = await correr(db, dump, false);
    expect(reporte.map((r) => r.detalle)).toContain("plantillas base intactas: sí · catálogo intacto: sí");
    expect(await huella()).toEqual(antes);
  });

  it("si el alumno ya tiene otra rutina ACTIVA, la restaurada entra INACTIVA y se avisa", async () => {
    await db.exec(`
      DELETE FROM public.planes_entrenamiento WHERE alumno_id = '${L_NEW}';
      INSERT INTO public.planes_entrenamiento (profesor_id, alumno_id, nombre, estado, tipo)
      VALUES ('${G_NEW}', '${L_NEW}', 'Nueva de Studio', 'ACTIVO', 'DE_ALUMNO');`);
    const reporte = await correr(db, dump, true);
    expect(reporte.map((r) => r.detalle)).toContain("lu***@gmail.com: ya tiene una rutina ACTIVA en el destino; la restaurada entra INACTIVA");
    const estados = (
      await db.query<{ nombre: string; estado: string }>(`SELECT nombre, estado FROM public.planes_entrenamiento WHERE alumno_id = '${L_NEW}' ORDER BY nombre`)
    ).rows;
    expect(estados).toEqual([
      { nombre: "Fuerza Lucas", estado: "INACTIVO" },
      { nombre: "Nueva de Studio", estado: "ACTIVO" },
    ]);
  });
});
