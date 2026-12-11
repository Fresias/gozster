import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { PGlite, type Transaction } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import {
  aplicarMigracion,
  crearDbMigrada,
  listarMigraciones,
  MIGRATIONS_DIR,
  STUBS,
} from "./helpers/pglite-migrada";

// GOZS-1391: Biblioteca Maestra GOZS v1.2 (825 ejercicios) — fusión sin pérdida de historial,
// merges muchos-a-uno con colisión de numero_serie, protección PROD, reapunte de plantillas
// genéricas, criterio estricto de usa_barra, tablas relacionales e idempotencia.

const SUPABASE_DIR = path.resolve(__dirname, "../../supabase");
const V12_MIGRATION = "20261211120000_biblioteca_maestra_v1_2.sql";
const V12_MIG_PATH = path.join(MIGRATIONS_DIR, V12_MIGRATION);
const SEED_PROD_PATH = path.join(SUPABASE_DIR, "seed_produccion.sql");

const COACH_ID = "00000000-0000-4000-8000-0000001391c1";
const ALUMNO_ID = "00000000-0000-4000-8000-0000001391a1";
const PLAN_ALUMNO_ID = "13910000-0000-4000-8000-000000000001";
const DIA_ALUMNO_ID = "13910000-0000-4000-8000-000000000002";
const SESION_COLLISION_ID = "13910000-0000-4000-8000-000000000003";
const EJ_CUSTOM_ID = "13910000-0000-4000-8000-000000000099";

async function crearDbPreV12(): Promise<PGlite> {
  const db = await PGlite.create({ extensions: { pgcrypto } });
  await db.exec(STUBS);
  const todas = listarMigraciones();
  const previas = todas.filter((m) => m < V12_MIGRATION);
  for (const archivo of previas) {
    await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, archivo), "utf-8"));
  }
  return db;
}

function como<T>(
  db: PGlite,
  rol: "anon" | "authenticated" | "service_role",
  sub: string | null,
  sql: string,
  params: unknown[] = [],
) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify(sub ? { sub, role: rol } : { role: rol }),
    ]);
    await tx.query(`SET LOCAL ROLE ${rol}`);
    return tx.query<T>(sql, params);
  });
}

describe("GOZS-1391 · Migración Biblioteca Maestra v1.2 (PGlite)", () => {
  it("Escenario 1 & 2: fusión in-place, 5 merges muchos-a-uno con colisiones, 2 archivados, custom intacto, plantillas reapuntadas, usa_barra estricto e idempotencia", async () => {
    const db = await crearDbPreV12();
    const v12Sql = fs.readFileSync(V12_MIG_PATH, "utf-8");

    // 1. Sembrar el catálogo anterior completo (89 de seed_produccion + Remo sentado (uni/bi lateral) = 90)
    //    más los 5 de plantillas genéricas ya presentes desde 20261210130000.
    await db.exec(fs.readFileSync(SEED_PROD_PATH, "utf-8"));
    await db.exec(`
      INSERT INTO public.ejercicios (nombre, comentario, musculos_principales, musculos_secundarios, creado_por)
      VALUES ('Remo sentado (uni/bi lateral)', 'Remo en polea sentada', ARRAY['Espalda'], ARRAY['Brazos'], NULL)
      ON CONFLICT (nombre) DO NOTHING;

      INSERT INTO auth.users (id, email) VALUES
        ('${COACH_ID}', 'coach1391@gozs.test'),
        ('${ALUMNO_ID}', 'alumno1391@gozs.test');

      INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia, profesor_asignado_id) VALUES
        ('${COACH_ID}', 'coach1391@gozs.test', 'Coach 1391', 'ENTRENADOR', 'ACTIVA', NULL),
        ('${ALUMNO_ID}', 'alumno1391@gozs.test', 'Alumno 1391', 'ALUMNO', 'ACTIVA', '${COACH_ID}')
      ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id;

      -- Ejercicio propio creado por el coach (debe permanecer 100% intacto)
      INSERT INTO public.ejercicios (id, nombre, comentario, musculos_principales, creado_por)
      VALUES ('${EJ_CUSTOM_ID}', 'Mi Remo Personalizado Coach', 'Nota privada', ARRAY['Espalda'], '${COACH_ID}');
    `);

    // Capturar UUIDs originales de mapeos 1-a-1 y de las 5 parejas muchos-a-uno
    const idPorNombre = async (nombre: string): Promise<string> => {
      const r = await db.query<{ id: string }>(
        `SELECT id FROM public.ejercicios WHERE nombre = $1`,
        [nombre],
      );
      expect(r.rows, `Debe existir ejercicio legado: ${nombre}`).toHaveLength(1);
      return r.rows[0]!.id;
    };

    const idPressPlano = await idPorNombre("Press Plano con Barra");
    const idSentadillaBarra = await idPorNombre("Sentadilla con Barra");
    const idSentadillaCopa = await idPorNombre("Sentadilla Copa (Enfocada en Cuádriceps)");
    const idDorsiflexion = await idPorNombre("Dorsiflexion y movilidad de cadera");
    const idPressGuia = await idPorNombre("Press militar en guia");
    const idArch1 = await idPorNombre("Remo al Mentón+ Press de Hombro c/ Banda");
    const idArch2 = await idPorNombre("Rotaciones de hombro con disco");

    const parejas: Array<{ codigo: string; a: string; b: string }> = [
      { codigo: "MO06", a: await idPorNombre("Rotaciones toracicas en Cuadripedia"), b: await idPorNombre("Rotaciones Dorsales") },
      { codigo: "RD40", a: await idPorNombre("Prensa 45°"), b: await idPorNombre("Prensa de Piernas") },
      { codigo: "RD51", a: await idPorNombre("Sillon de Cuadriceps"), b: await idPorNombre("Extension de rodilla") },
      { codigo: "RD61", a: await idPorNombre("Sentadilla Bulgara con Peso Corporal"), b: await idPorNombre("Sentadilla skater facilitada") },
      { codigo: "TH17", a: await idPorNombre("Remo Inclinado Agarre Prono con Barra"), b: await idPorNombre("Remo con barra desde rack") },
    ];

    // Crear rutina, sesión y series CON COLISIÓN DE (sesion_id, ejercicio_id, numero_serie)
    // en TODAS las 5 parejas muchos-a-uno + ejercicio 1-a-1 + dolor + alerta + sustitución
    await db.exec(`
      INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre, estado, tipo)
      VALUES ('${PLAN_ALUMNO_ID}', '${COACH_ID}', '${ALUMNO_ID}', 'Plan Histórico 1391', 'ACTIVO', 'DE_ALUMNO');

      INSERT INTO public.dias_rutina (id, plan_id, nombre, orden)
      VALUES ('${DIA_ALUMNO_ID}', '${PLAN_ALUMNO_ID}', 'Día Completo', 1);

      INSERT INTO public.ejercicios_en_rutina (dia_id, ejercicio_id, orden, series, repeticiones, descanso_segundos)
      VALUES ('${DIA_ALUMNO_ID}', '${idPressPlano}', 1, 4, '8', 90),
             ('${DIA_ALUMNO_ID}', '${idSentadillaBarra}', 2, 4, '6', 120);

      INSERT INTO public.registro_sesiones (id, alumno_id, dia_id, fecha, duracion_minutos)
      VALUES ('${SESION_COLLISION_ID}', '${ALUMNO_ID}', '${DIA_ALUMNO_ID}', '2026-12-09 18:00:00+00', 60);

      -- Series en ejercicios 1-a-1 (incluyendo los 3 ajustes del entrenador: RD10, MO09, EV08)
      INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada)
      VALUES ('${SESION_COLLISION_ID}', '${idPressPlano}', 1, 80, 8, true),
             ('${SESION_COLLISION_ID}', '${idSentadillaBarra}', 1, 110, 6, true),
             ('${SESION_COLLISION_ID}', '${idSentadillaCopa}', 1, 24, 12, true),
             ('${SESION_COLLISION_ID}', '${idPressGuia}', 1, 40, 10, true);
    `);

    let orden = 3;
    for (const p of parejas) {
      await db.query(
        `INSERT INTO public.ejercicios_en_rutina (dia_id, ejercicio_id, orden, series, repeticiones, descanso_segundos)
         VALUES ($1, $2, $3, 3, '10', 60), ($1, $4, $5, 3, '10', 60)`,
        [DIA_ALUMNO_ID, p.a, orden, p.b, orden + 1],
      );
      orden += 2;

      // Misma sesion_id y MISMO numero_serie = 1 y 2 en ambos ejercicios de la pareja -> colisión real!
      await db.query(
        `INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada)
         VALUES ($1, $2, 1, 50, 10, true),
                ($1, $2, 2, 55, 10, true),
                ($1, $3, 1, 45, 12, true),
                ($1, $3, 2, 47.5, 12, true)`,
        [SESION_COLLISION_ID, p.a, p.b],
      );

      // Historial de dolor, alerta y sustitución apuntando al ejercicio secundario (p.b)
      await db.query(
        `INSERT INTO public.alumno_historial_dolor (alumno_id, ejercicio_id, zona_articular, severidad, sesion_id, numero_serie)
         VALUES ($1, $2, 'RODILLA', 'LEVE', $3, 1)`,
        [ALUMNO_ID, p.b, SESION_COLLISION_ID],
      );
      await db.query(
        `INSERT INTO public.alertas_entrenador (alumno_id, profesor_id, ejercicio_id, tipo_alerta, titulo)
         VALUES ($1, $2, $3, 'DOLOR_ARTICULAR', 'Alerta pareja ' || $4)`,
        [ALUMNO_ID, COACH_ID, p.b, p.codigo],
      );
      await db.query(
        `INSERT INTO public.sustituciones_ejercicios (plan_id, ejercicio_original_id, ejercicio_sustituto_id, motivo, responsable_id)
         VALUES ($1, $2, $3, 'Test merge ' || $4, $5)`,
        [PLAN_ALUMNO_ID, p.b, idPressPlano, p.codigo, COACH_ID],
      );
    }

    const seriesAntes = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.registro_series`)).rows[0]!.n;
    const alertasAntes = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.alertas_entrenador`)).rows[0]!.n;
    expect(seriesAntes).toBe(4 + parejas.length * 4); // 24 series totales

    // 2. Aplicar la migración GOZS-1391
    await aplicarMigracion(db, v12Sql);

    // 3. Verificar conteos exactos (Escenario 1)
    const activosCod = await db.query<{ total: number; distintos: number }>(
      `SELECT count(*)::int AS total, count(DISTINCT codigo)::int AS distintos
         FROM public.ejercicios
        WHERE codigo IS NOT NULL AND archivado = false`,
    );
    expect(activosCod.rows[0]).toEqual({ total: 825, distintos: 825 });

    // Códigos nuevos agregados en v1.2 presentes
    const agregadosV12 = await db.query<{ codigo: string }>(
      `SELECT codigo FROM public.ejercicios
        WHERE codigo = ANY($1::text[]) AND archivado = false
        ORDER BY codigo`,
      [["BI27", "BI28", "CR81", "MO73", "RD145"]],
    );
    expect(agregadosV12.rows.map((r) => r.codigo)).toEqual(["BI27", "BI28", "CR81", "MO73", "RD145"]);

    // Duplicados descartados NO existen
    const descartados = await db.query<{ codigo: string }>(
      `SELECT codigo FROM public.ejercicios WHERE codigo = ANY($1::text[])`,
      [["TH22", "EH70", "RD128"]],
    );
    expect(descartados.rows).toEqual([]);

    // Los 2 ejercicios sin equivalente quedan con archivado = true (no borrados)
    const archivadosSinEq = await db.query<{ id: string; archivado: boolean; codigo: string | null }>(
      `SELECT id, archivado, codigo FROM public.ejercicios WHERE id = ANY($1::uuid[]) ORDER BY id`,
      [[idArch1, idArch2]],
    );
    expect(archivadosSinEq.rows).toHaveLength(2);
    for (const row of archivadosSinEq.rows) {
      expect(row.archivado).toBe(true);
      expect(row.codigo).toBeNull();
    }

    // Ejercicio propio del coach queda 100% intacto
    const customRow = await db.query<{ id: string; nombre: string; creado_por: string; archivado: boolean; codigo: string | null }>(
      `SELECT id, nombre, creado_por, archivado, codigo FROM public.ejercicios WHERE id = $1`,
      [EJ_CUSTOM_ID],
    );
    expect(customRow.rows[0]).toEqual({
      id: EJ_CUSTOM_ID,
      nombre: "Mi Remo Personalizado Coach",
      creado_por: COACH_ID,
      archivado: false,
      codigo: null,
    });

    // 4. Verificar preservación de UUID e historial en mapeos 1-a-1 y merges muchos-a-uno (Escenario 2)
    const pressNuevo = await db.query<{ id: string; codigo: string; nombre: string; usa_barra: boolean; url_video: string | null; url_video_2: string | null }>(
      `SELECT id, codigo, nombre, usa_barra, url_video, url_video_2 FROM public.ejercicios WHERE id = $1`,
      [idPressPlano],
    );
    expect(pressNuevo.rows[0]).toMatchObject({
      id: idPressPlano,
      codigo: "EH30",
      nombre: "Press de banca plano con barra",
      usa_barra: true,
    });
    expect(pressNuevo.rows[0]!.url_video).toContain("youtube.com");

    // 3 ajustes finales del entrenador: RD10, MO09, EV08 conservando UUID e historial
    const ajustes = await db.query<{ id: string; codigo: string; nombre: string; usa_barra: boolean }>(
      `SELECT id, codigo, nombre, usa_barra FROM public.ejercicios WHERE id = ANY($1::uuid[]) ORDER BY codigo`,
      [[idSentadillaCopa, idDorsiflexion, idPressGuia]],
    );
    expect(ajustes.rows).toEqual([
      { id: idPressGuia, codigo: "EV08", nombre: "Press de hombros en máquina", usa_barra: false },
      { id: idDorsiflexion, codigo: "MO09", nombre: "Estiramiento más grande del mundo (world's greatest stretch)", usa_barra: false },
      { id: idSentadillaCopa, codigo: "RD10", nombre: "Sentadilla goblet", usa_barra: false },
    ]);

    // Los 12 grupos musculares macro oficiales incluyen "Bíceps y antebrazo" (sin "Bíceps" suelto)
    const macrosDb = await db.query<{ g: string }>(
      `SELECT DISTINCT unnest(grupo_muscular_macro) AS g
         FROM public.ejercicios
        WHERE codigo IS NOT NULL AND archivado = false
        ORDER BY g`,
    );
    expect(macrosDb.rows.map((r) => r.g)).toContain("Bíceps y antebrazo");
    expect(macrosDb.rows.map((r) => r.g)).not.toContain("Bíceps");
    expect(macrosDb.rows).toHaveLength(12);

    // Total de series preservado al 100% (cero pérdidas, cero falsas alertas)
    const seriesDespues = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.registro_series`)).rows[0]!.n;
    expect(seriesDespues).toBe(seriesAntes);
    const alertasDespues = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.alertas_entrenador`)).rows[0]!.n;
    expect(alertasDespues).toBe(alertasAntes);

    // Cada una de las 5 parejas muchos-a-uno consolidó las 4 series en la misma sesión con numero_serie 1..4
    for (const p of parejas) {
      const principal = await db.query<{ id: string }>(
        `SELECT id FROM public.ejercicios WHERE codigo = $1 AND archivado = false`,
        [p.codigo],
      );
      expect(principal.rows, `Código ${p.codigo}`).toHaveLength(1);
      const prinId = principal.rows[0]!.id;
      const secId = prinId === p.a ? p.b : p.a;

      // Secundario quedó archivado (no borrado)
      const secRow = await db.query<{ archivado: boolean; codigo: string | null }>(
        `SELECT archivado, codigo FROM public.ejercicios WHERE id = $1`,
        [secId],
      );
      expect(secRow.rows[0]).toEqual({ archivado: true, codigo: null });

      // Todas las 4 series de la sesión colisionada están ahora bajo prinId con numero_serie 1,2,3,4
      const nums = await db.query<{ numero_serie: number }>(
        `SELECT numero_serie FROM public.registro_series
          WHERE sesion_id = $1 AND ejercicio_id = $2
          ORDER BY numero_serie`,
        [SESION_COLLISION_ID, prinId],
      );
      expect(nums.rows.map((r) => r.numero_serie), `Series merge ${p.codigo}`).toEqual([1, 2, 3, 4]);

      // Ninguna FK quedó colgando en el secundario
      for (const [tabla, col] of [
        ["registro_series", "ejercicio_id"],
        ["ejercicios_en_rutina", "ejercicio_id"],
        ["alumno_historial_dolor", "ejercicio_id"],
        ["alertas_entrenador", "ejercicio_id"],
        ["sustituciones_ejercicios", "ejercicio_original_id"],
        ["sustituciones_ejercicios", "ejercicio_sustituto_id"],
      ]) {
        const colgantes = await db.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM public.${tabla} WHERE ${col} = $1`,
          [secId],
        );
        expect(colgantes.rows[0]!.n, `${tabla}.${col} en secundario ${p.codigo}`).toBe(0);
      }
    }

    // 5. Reapunte de plantillas genéricas a códigos oficiales (RD40, TV13, EH57, TH15, CR10)
    const tplCodigos = await db.query<{ codigo: string | null; archivado: boolean }>(
      `SELECT DISTINCT e.codigo, e.archivado
         FROM public.ejercicios_en_rutina eer
         JOIN public.dias_rutina d ON d.id = eer.dia_id
         JOIN public.ejercicios e ON e.id = eer.ejercicio_id
        WHERE d.plan_id = ANY($1::uuid[])
        ORDER BY e.codigo`,
      [[
        "22222222-2222-4222-8222-2222222222a1",
        "22222222-2222-4222-8222-2222222222b2",
        "22222222-2222-4222-8222-2222222222c3",
      ]],
    );
    expect(tplCodigos.rows).toEqual([
      { codigo: "CR10", archivado: false },
      { codigo: "EH57", archivado: false },
      { codigo: "RD40", archivado: false },
      { codigo: "TH15", archivado: false },
      { codigo: "TV13", archivado: false },
    ]);

    // 6. Tablas relacionales completas y alineación de zonas de molestia
    const conteosRel = await db.query<{
      regresiones: number;
      progresiones: number;
      escaleras: number;
      sustitutos: number;
      avisos: number;
    }>(`
      SELECT
        (SELECT count(*)::int FROM public.ejercicios_relaciones WHERE tipo = 'REGRESION') AS regresiones,
        (SELECT count(*)::int FROM public.ejercicios_relaciones WHERE tipo = 'PROGRESION') AS progresiones,
        (SELECT count(*)::int FROM public.ejercicios_escaleras_progresion) AS escaleras,
        (SELECT count(*)::int FROM public.ejercicios_sustitutos_molestia) AS sustitutos,
        (SELECT count(*)::int FROM public.ejercicios_avisos_bloque) AS avisos
    `);
    expect(conteosRel.rows[0]).toEqual({
      regresiones: 903,
      progresiones: 830,
      escaleras: 119,
      sustitutos: 58,
      avisos: 11,
    });

    // Ninguna zona de sustitutos_por_molestia discrepa de cuidar_molestia (incluidas Ingle / aductor y Cadera / flexores)
    const discrepancias = await db.query<{ zona_molestia: string }>(`
      SELECT DISTINCT s.zona_molestia
      FROM public.ejercicios_sustitutos_molestia s
      WHERE NOT EXISTS (
        SELECT 1 FROM public.ejercicios e
        WHERE e.archivado = false AND s.zona_molestia = ANY(e.cuidar_molestia)
      )
    `);
    expect(discrepancias.rows).toEqual([]);

    const zonasClave = await db.query<{ zona_molestia: string }>(`
      SELECT DISTINCT zona_molestia FROM public.ejercicios_sustitutos_molestia
       WHERE zona_molestia IN ('Ingle / aductor', 'Cadera / flexores')
       ORDER BY zona_molestia
    `);
    expect(zonasClave.rows.map((r) => r.zona_molestia)).toEqual([
      "Cadera / flexores",
      "Ingle / aductor",
    ]);

    // 7. Criterio estricto de usa_barra (58 true; excluye barra Z, trap bar, wrist curls, landmine, poleas, safety bar)
    const totalBarra = (
      await db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM public.ejercicios WHERE codigo IS NOT NULL AND usa_barra = true`,
      )
    ).rows[0]!.n;
    expect(totalBarra).toBe(58);

    const barraTrueChecks = await db.query<{ codigo: string; usa_barra: boolean }>(
      `SELECT codigo, usa_barra FROM public.ejercicios WHERE codigo = ANY($1::text[])`,
      [["RD20", "EH30", "BC21", "EV03", "TH17", "RD145", "PO14"]],
    );
    expect(barraTrueChecks.rows.every((r) => r.usa_barra === true)).toBe(true);

    const barraFalseChecks = await db.query<{ codigo: string; usa_barra: boolean }>(
      `SELECT codigo, usa_barra FROM public.ejercicios WHERE codigo = ANY($1::text[])`,
      [["BC23", "PO20", "AC03", "RD26", "BI09", "TR16", "BI27", "BI28", "EV20", "TH11", "CR36", "TR03", "AI20"]],
    );
    expect(barraFalseChecks.rows).toHaveLength(13);
    expect(barraFalseChecks.rows.every((r) => r.usa_barra === false)).toBe(true);

    // 8. Reaplicar la migración es 100% idempotente (cero duplicados, mismos conteos)
    await aplicarMigracion(db, v12Sql);
    const activosReaplicado = (
      await db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM public.ejercicios WHERE codigo IS NOT NULL AND archivado = false`,
      )
    ).rows[0]!.n;
    expect(activosReaplicado).toBe(825);
    const seriesReaplicado = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.registro_series`)).rows[0]!.n;
    expect(seriesReaplicado).toBe(seriesAntes);
  }, 120_000);

  it("Escenario 3 (TRAMPA · Protección PROD): falla explícitamente nombrando ejercicios de catálogo (creado_por IS NULL) ausentes en el mapeo", async () => {
    const db = await crearDbPreV12();
    const v12Sql = fs.readFileSync(V12_MIG_PATH, "utf-8");

    await db.exec(`
      INSERT INTO public.ejercicios (nombre, musculos_principales, creado_por)
      VALUES ('Ejercicio Sorpresa PROD Alpha', ARRAY['Core'], NULL),
             ('Ejercicio Sorpresa PROD Beta', ARRAY['Pecho'], NULL);
    `);

    await expect(aplicarMigracion(db, v12Sql)).rejects.toThrow(
      /Ejercicio Sorpresa PROD Alpha.*Ejercicio Sorpresa PROD Beta/,
    );
    await db.exec("ROLLBACK;");

    // Al fallar dentro de BEGIN..COMMIT, la transacción se revierte: ningún cambio parcial queda aplicado
    const columnasCodigo = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'ejercicios' AND column_name = 'codigo'`,
    );
    expect(columnasCodigo.rows[0]!.n).toBe(0);
  }, 120_000);

  it("RLS en las 4 tablas nuevas: anon bloqueado, authenticated solo lectura", async () => {
    const db = await crearDbMigrada();
    await db.exec(`
      INSERT INTO auth.users (id, email) VALUES ('${ALUMNO_ID}', 'rls1391@gozs.test');
      INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia)
      VALUES ('${ALUMNO_ID}', 'rls1391@gozs.test', 'Alumno RLS', 'ALUMNO', 'ACTIVA')
      ON CONFLICT (id) DO NOTHING;
    `);

    for (const tabla of [
      "ejercicios_relaciones",
      "ejercicios_escaleras_progresion",
      "ejercicios_sustitutos_molestia",
      "ejercicios_avisos_bloque",
    ]) {
      await expect(
        como(db, "anon", null, `SELECT count(*) FROM public.${tabla}`),
      ).rejects.toThrow(/permission denied/i);

      const authSelect = await como<{ n: number }>(
        db,
        "authenticated",
        ALUMNO_ID,
        `SELECT count(*)::int AS n FROM public.${tabla}`,
      );
      expect(authSelect.rows[0]!.n, `authenticated SELECT ${tabla}`).toBeGreaterThan(0);

      await expect(
        como(db, "authenticated", ALUMNO_ID, `DELETE FROM public.${tabla}`),
      ).rejects.toThrow(/permission denied/i);
    }
  }, 120_000);
});
