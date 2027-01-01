import * as fs from "node:fs";
import * as path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// GOZS-1764 · Multi-org 3/9: backfill (ADR-008 §2.3). Sin réplica de prod (GOZS-1771 cancelada):
// datos sintéticos con la forma de prod/dev (Gonzalo ENTRENADOR con alumnos, un único ADMIN que
// también entrena y es alumno de Gonzalo, coach con y sin acceso financiero, alumno dado de baja,
// alumno sin profesor, catálogo global y ejercicio propio).
// "Antes del backfill" = base migrada + el plan de rollback del encabezado de la migración.

const MIGRACION = "20261231247000_multi_org_backfill.sql";
const SQL_MIGRACION = fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRACION), "utf-8");

const GONZALO = "f4819866-b758-424e-90b2-555b7887c601";
const uid = (n: number) => `17640000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const GABRIEL = uid(1); // único ADMIN, también entrena, alumno de Gonzalo
const COACH_FIN = uid(2); // ENTRENADOR con acceso financiero
const COACH_SIN = uid(3); // ENTRENADOR sin acceso financiero
const AL_GONZALO = uid(4);
const AL_FIN = uid(5);
const AL_BAJA = uid(6); // alumno de COACH_SIN dado de baja en el gimnasio
const AL_HUERFANO = uid(7); // alumno sin profesor asignado
const AL_PIRULO = uid(8);
const HC_PIRULO = uid(9);

const TABLAS = [
  "alertas_entrenador", "alumno_actividades", "alumno_cuestionario_inicial", "alumno_historial_dolor",
  "auditoria_cambios", "clases", "clases_fijas", "clases_horario", "clases_profesores", "cobros",
  "contrataciones", "conversaciones", "dias_rutina", "ejercicios", "ejercicios_en_rutina",
  "feedback_clase", "logros_racha", "mensajes", "mensajes_predeterminados", "pagos",
  "planes_compartidos", "planes_entrenamiento", "planes_membresia", "planes_membresia_precios",
  "planes_precios_aplicacion", "registro_series", "registro_sesiones", "reservas", "sparring_box",
  "sustituciones_ejercicios",
];
const CON_NOT_NULL = TABLAS.filter((t) => t !== "ejercicios");
/**
 * Tablas creadas después del backfill que completan su organización con el mismo trigger
 * (`private.completar_organizacion_id`). El backfill no las rellena, pero el rollback tiene que soltarles el
 * trigger para poder borrar la función. Una tabla nueva que reuse el trigger se suma acá.
 */
const TABLAS_POSTERIORES = [
  "ejercicios_destacados", // Ficha · ejercicios por día (20261231270500)
  "alumno_dias_entreno", // Días de entreno del alumno (20261231272000, GOZS-1854)
];
const VIEJO = "2026-01-01T00:00:00Z";

/** Plan de rollback del encabezado de la migración: deja la base como la dejó GOZS-1763. */
const ROLLBACK = `
-- GOZS-1765: el espejo de rol y la membresía al alta son posteriores al backfill.
DROP TRIGGER IF EXISTS trg_perfiles_espejo_membresia ON public.perfiles;
DROP TRIGGER IF EXISTS trg_organizacion_miembros_espejo_rol ON public.organizacion_miembros;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[${TABLAS.map((t) => `'${t}'`).join(", ")}] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_organizacion_id_por_defecto ON public.%I', t);
    EXECUTE format('ALTER TABLE public.%I ALTER COLUMN organizacion_id DROP NOT NULL, ALTER COLUMN organizacion_id DROP DEFAULT', t);
    EXECUTE format('ALTER TABLE public.%I DISABLE TRIGGER USER', t);
    EXECUTE format('UPDATE public.%I SET organizacion_id = NULL', t);
    EXECUTE format('ALTER TABLE public.%I ENABLE TRIGGER USER', t);
  END LOOP;
END $$;
ALTER TABLE public.ejercicios DROP CONSTRAINT IF EXISTS ejercicios_propio_con_organizacion;
DELETE FROM public.organizacion_features;
DELETE FROM public.organizacion_miembros;
DELETE FROM public.platform_admins;
DELETE FROM public.organizaciones;
${TABLAS_POSTERIORES.map((t) => `DROP TRIGGER IF EXISTS trg_organizacion_id_por_defecto ON public.${t};`).join("\n")}
DROP FUNCTION IF EXISTS private.completar_organizacion_id();
DROP FUNCTION IF EXISTS private.org_por_defecto();
`;

type Perfil = [id: string, rol: string, profesor: string | null, tambienEntrena: boolean, accesoFin: boolean, baja: boolean];
const PERFILES: Perfil[] = [
  [GONZALO, "ENTRENADOR", GONZALO, true, false, false],
  [GABRIEL, "ADMIN", GONZALO, true, false, false],
  [COACH_FIN, "ENTRENADOR", null, false, true, false],
  [COACH_SIN, "ENTRENADOR", null, false, false, false],
  [AL_GONZALO, "ALUMNO", GONZALO, false, false, false],
  [AL_FIN, "ALUMNO", COACH_FIN, false, false, false],
  [AL_BAJA, "ALUMNO", COACH_SIN, false, false, true],
  [AL_HUERFANO, "ALUMNO", null, false, false, false],
];

async function sembrarPerfiles(db: PGlite, perfiles: Perfil[]) {
  for (const [id, rol, profesor, tambien, fin, baja] of perfiles) {
    const email = `${id.slice(-4)}@t1764`;
    await db.query(`INSERT INTO auth.users (id, email) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING`, [id, email]);
    await db.query(
      `INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia, estado_cuenta)
       VALUES ($1, $2, $3, $4::public.rol_usuario, 'ACTIVA', 'ACTIVO')
       ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, email = EXCLUDED.email`,
      [id, email, `P ${id.slice(-4)}`, rol],
    );
    await db.query(
      `UPDATE public.perfiles SET profesor_asignado_id = $2, tambien_entrena = $3, acceso_financiero = $4,
         fecha_baja = CASE WHEN $5 THEN now() ELSE NULL END WHERE id = $1`,
      [id, profesor, tambien, fin, baja],
    );
  }
}

/** Base en estado "dev antes del backfill" con datos de negocio. */
async function baseAntesDelBackfill(perfiles: Perfil[] = PERFILES): Promise<PGlite> {
  const db = await crearDbMigrada();
  await db.exec(ROLLBACK);
  // Solo las personas del escenario (la base migrada trae perfiles sembrados por migraciones viejas).
  const ids = perfiles.map((p) => p[0]);
  await db.query(`DELETE FROM public.perfiles WHERE NOT (id = ANY($1::uuid[]))`, [ids]);
  await db.query(`DELETE FROM auth.users WHERE NOT (id = ANY($1::uuid[]))`, [ids]);
  await sembrarPerfiles(db, perfiles);
  if (perfiles.length === 0) return db;
  await db.exec(`
    ALTER TABLE public.alumno_actividades DISABLE TRIGGER USER;
    INSERT INTO public.alumno_actividades (alumno_id, actividad, pase_libre, updated_at) VALUES
      ('${AL_GONZALO}', 'FUNCIONAL', true, '${VIEJO}'), ('${AL_FIN}', 'BOXEO', true, '${VIEJO}');
    ALTER TABLE public.alumno_actividades ENABLE TRIGGER USER;
    INSERT INTO public.ejercicios (nombre, creado_por) VALUES ('Sentadilla global 1764', NULL), ('Propio 1764', '${COACH_FIN}');
    INSERT INTO public.mensajes_predeterminados (texto, entrenador_id) VALUES ('Hola 1764', '${COACH_FIN}');
    INSERT INTO public.auditoria_cambios (entidad, entidad_id, accion) VALUES ('test', '${AL_FIN}', 'INSERT');
    INSERT INTO public.clases_horario (actividad, dia_semana, hora_inicio, duracion_minutos) VALUES ('FUNCIONAL', 1, '09:00', 60);
  `);
  return db;
}

const filas = async <T>(db: PGlite, sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows;
const gozs = async (db: PGlite) =>
  (await filas<{ id: string }>(db, `SELECT id FROM public.organizaciones WHERE slug = 'gozs'`))[0]?.id;

async function sinOrg(db: PGlite) {
  const r: Record<string, number> = {};
  for (const t of TABLAS) {
    const filtro = t === "ejercicios" ? " AND creado_por IS NOT NULL" : "";
    r[t] = (await filas<{ n: number }>(db, `SELECT count(*)::int AS n FROM public.${t} WHERE organizacion_id IS NULL${filtro}`))[0]!.n;
  }
  return r;
}

async function foto(db: PGlite) {
  const partes: unknown[] = [];
  partes.push(await filas(db, `SELECT id, nombre, slug, estado, updated_at FROM public.organizaciones ORDER BY slug`));
  partes.push(await filas(db, `SELECT perfil_id, organizacion_id, rol, ve_finanzas, estado, updated_at FROM public.organizacion_miembros ORDER BY perfil_id`));
  partes.push(await filas(db, `SELECT user_id FROM public.platform_admins ORDER BY user_id`));
  partes.push(await filas(db, `SELECT organizacion_id, feature, habilitado FROM public.organizacion_features ORDER BY feature`));
  for (const t of TABLAS) {
    partes.push(await filas(db, `SELECT organizacion_id::text AS o, count(*)::int AS n FROM public.${t} GROUP BY 1 ORDER BY 1`));
  }
  partes.push(await filas(db, `SELECT id, rol, profesor_asignado_id, tambien_entrena, acceso_financiero, updated_at FROM public.perfiles ORDER BY id`));
  return JSON.stringify(partes);
}

describe("GOZS-1764 · backfill multi-org (PGlite)", () => {
  let db: PGlite;
  let ORG: string;
  let auditoriaAntes: number;

  beforeAll(async () => {
    db = await baseAntesDelBackfill();
    // Trampa: antes del backfill hay filas de negocio sin org y nadie es miembro.
    const antes = await sinOrg(db);
    expect(antes.alumno_actividades).toBe(2);
    expect(antes.ejercicios).toBe(1);
    expect((await filas(db, `SELECT 1 FROM public.organizacion_miembros`))).toHaveLength(0);
    auditoriaAntes = (await filas<{ n: number }>(db, `SELECT count(*)::int AS n FROM public.auditoria_cambios`))[0]!.n;
    await aplicarMigracion(db, SQL_MIGRACION);
    ORG = (await gozs(db))!;
  }, 180_000);

  it("GIVEN la base de dev WHEN corre el backfill THEN ninguna fila de negocio queda con organizacion_id NULL", async () => {
    expect(ORG).toBeTruthy();
    const despues = await sinOrg(db);
    expect(Object.entries(despues).filter(([, n]) => n > 0)).toEqual([]);
    // Filas sembradas (y las que crean los triggers de la app al sembrar): todas en GOZS.
    for (const t of ["alumno_actividades", "mensajes_predeterminados", "clases_horario", "auditoria_cambios"]) {
      const r = await filas<{ n: number; gozs: number }>(
        db,
        `SELECT count(*)::int AS n, count(*) FILTER (WHERE organizacion_id = $1)::int AS gozs FROM public.${t}`,
        [ORG],
      );
      expect(r[0]!.n, t).toBeGreaterThan(0);
      expect(r[0]!.gozs, t).toBe(r[0]!.n);
    }
  });

  it("el catálogo global de ejercicios queda sin org y el ejercicio propio queda en GOZS", async () => {
    const r = await filas<{ nombre: string; organizacion_id: string | null }>(
      db,
      `SELECT nombre, organizacion_id FROM public.ejercicios WHERE nombre LIKE '%1764' ORDER BY nombre`,
    );
    expect(r).toEqual([
      { nombre: "Propio 1764", organizacion_id: ORG },
      { nombre: "Sentadilla global 1764", organizacion_id: null },
    ]);
  });

  it("GIVEN los ENTRENADOR actuales WHEN termina el backfill THEN son COACH y Gonzalo es el único HEAD_COACH", async () => {
    const m = await filas<{ perfil_id: string; rol: string; ve_finanzas: boolean; estado: string; organizacion_id: string }>(
      db,
      `SELECT perfil_id, rol::text AS rol, ve_finanzas, estado, organizacion_id FROM public.organizacion_miembros ORDER BY perfil_id`,
    );
    const por = Object.fromEntries(m.map((x) => [x.perfil_id, x]));
    expect(m.every((x) => x.organizacion_id === ORG)).toBe(true);
    expect(m.filter((x) => x.rol === "HEAD_COACH").map((x) => x.perfil_id)).toEqual([GONZALO]);
    expect(por[COACH_FIN]).toMatchObject({ rol: "COACH", ve_finanzas: true });
    expect(por[COACH_SIN]).toMatchObject({ rol: "COACH", ve_finanzas: false });
    expect(por[GABRIEL]).toMatchObject({ rol: "COACH", ve_finanzas: false });
    for (const a of [AL_GONZALO, AL_FIN, AL_BAJA, AL_HUERFANO]) {
      expect(por[a]).toMatchObject({ rol: "ALUMNO", ve_finanzas: false, estado: "ACTIVO" });
    }
    expect(m).toHaveLength(PERFILES.length);
  });

  it("los alumnos quedan asignados a su entrenador: profesor_asignado_id, tambien_entrena y perfiles.rol no cambian", async () => {
    const p = await filas<{ id: string; rol: string; profesor_asignado_id: string | null; tambien_entrena: boolean; acceso_financiero: boolean }>(
      db,
      `SELECT id, rol::text AS rol, profesor_asignado_id, tambien_entrena, acceso_financiero FROM public.perfiles ORDER BY id`,
    );
    const esperado = PERFILES.map(([id, rol, profesor, tambien, fin]) => ({
      id, rol, profesor_asignado_id: profesor, tambien_entrena: tambien, acceso_financiero: fin,
    })).sort((a, b) => a.id.localeCompare(b.id));
    expect(p).toEqual(esperado);
    // es_coach_de() ya ve la asignación dentro de la org.
    const ve = await db.transaction(async (tx) => {
      await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: COACH_FIN, role: "authenticated" })]);
      return (await tx.query<{ a: boolean; b: boolean }>(`SELECT private.es_coach_de($1) AS a, private.es_coach_de($2) AS b`, [AL_FIN, AL_GONZALO])).rows[0];
    });
    expect(ve).toEqual({ a: true, b: false });
  });

  // Desde GOZS-1765 es_admin() es "HEAD_COACH de mi org" (el superadmin, HEAD_COACH de la org activa).
  it("Gabriel (el único ADMIN) queda como superadmin; con GOZS-1765 Gonzalo (HEAD_COACH) es admin", async () => {
    expect(await filas(db, `SELECT user_id FROM public.platform_admins`)).toEqual([{ user_id: GABRIEL }]);
    const admin = async (sub: string) =>
      db.transaction(async (tx) => {
        await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub, role: "authenticated" })]);
        return (await tx.query<{ v: boolean }>(`SELECT private.es_admin() AS v`)).rows[0]!.v;
      });
    expect(await admin(GABRIEL)).toBe(true);
    expect(await admin(GONZALO)).toBe(true);
    expect(await admin(COACH_FIN)).toBe(false);
  });

  it("GOZS tiene el catálogo habilitado; PIRULO se omite con el candado cerrado", async () => {
    expect(await filas(db, `SELECT feature, habilitado FROM public.organizacion_features WHERE organizacion_id = $1`, [ORG])).toEqual([
      { feature: "CATALOGO_EJERCICIOS", habilitado: true },
    ]);
    expect(await filas(db, `SELECT slug FROM public.organizaciones ORDER BY slug`)).toEqual([{ slug: "gozs" }]);
  });

  it("el backfill no toca updated_at (delta offline) ni genera auditoría", async () => {
    const r = await filas<{ updated_at: Date }>(db, `SELECT updated_at FROM public.alumno_actividades ORDER BY alumno_id`);
    expect(r.map((x) => new Date(x.updated_at).toISOString())).toEqual([VIEJO, VIEJO].map((v) => new Date(v).toISOString()));
    const auditoria = await filas<{ n: number; con_org: number }>(
      db,
      `SELECT count(*)::int AS n, count(*) FILTER (WHERE organizacion_id = $1)::int AS con_org FROM public.auditoria_cambios`,
      [ORG],
    );
    expect(auditoria[0]).toEqual({ n: auditoriaAntes, con_org: auditoriaAntes });
  });

  it("organizacion_id queda NOT NULL en 29 tablas; en ejercicios, CHECK propio ⇒ con org", async () => {
    const nulos = await filas<{ table_name: string }>(
      db,
      `SELECT table_name FROM information_schema.columns
       WHERE table_schema = 'public' AND column_name = 'organizacion_id' AND is_nullable = 'YES'
         AND table_name = ANY($1::text[]) ORDER BY 1`,
      [TABLAS],
    );
    expect(nulos.map((x) => x.table_name)).toEqual(["ejercicios"]);
    const e = await db.query(`INSERT INTO public.ejercicios (nombre, creado_por, organizacion_id) VALUES ('x', $1, NULL)`, [COACH_FIN]).catch((err) => err);
    // El trigger completa la org; el CHECK solo salta si alguien la borra después.
    expect(e).not.toBeInstanceOf(Error);
    const check = await db.query(`UPDATE public.ejercicios SET organizacion_id = NULL WHERE nombre = 'Propio 1764'`).catch((err) => err);
    expect((check as { code?: string }).code).toBe("23514");
    expect(CON_NOT_NULL).toHaveLength(29);
  });

  it("GIVEN el backfill WHEN se ejecuta por segunda vez THEN no duplica ni cambia nada", async () => {
    const antes = await foto(db);
    await aplicarMigracion(db, SQL_MIGRACION);
    expect(await foto(db)).toBe(antes);
  });

  describe("default de organizacion_id después del backfill", () => {
    let ORG_P: string;

    beforeAll(async () => {
      await db.exec(`UPDATE private.plataforma_config SET valor = true WHERE clave = 'permitir_varias_organizaciones'`);
      await sembrarPerfiles(db, [
        [HC_PIRULO, "ENTRENADOR", null, false, false, false],
        [AL_PIRULO, "ALUMNO", HC_PIRULO, false, false, false],
      ]);
      ORG_P = (await filas<{ id: string }>(db, `INSERT INTO public.organizaciones (nombre, slug) VALUES ('PIRULO', 'pirulo') RETURNING id`))[0]!.id;
      await db.query(
        `INSERT INTO public.organizacion_miembros (perfil_id, organizacion_id, rol) VALUES ($1, $3, 'HEAD_COACH'), ($2, $3, 'ALUMNO')`,
        [HC_PIRULO, AL_PIRULO, ORG_P],
      );
    });

    it("una fila con alumno toma la org del alumno aunque inserte el servicio sin sesión (trampa: el fallback daría GOZS)", async () => {
      const r = await filas<{ organizacion_id: string }>(
        db,
        `INSERT INTO public.alumno_actividades (alumno_id, actividad, pase_libre) VALUES ($1, 'FUNCIONAL', true) RETURNING organizacion_id`,
        [AL_PIRULO],
      );
      expect(r[0]!.organizacion_id).toBe(ORG_P);
    });

    it("una fila sin alumno toma la org activa de quien inserta; sin sesión, GOZS", async () => {
      const comoHc = await db.transaction(async (tx) => {
        await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: HC_PIRULO, role: "authenticated" })]);
        return (await tx.query<{ organizacion_id: string }>(
          `INSERT INTO public.mensajes_predeterminados (texto, entrenador_id) VALUES ('de PIRULO', $1) RETURNING organizacion_id`, [HC_PIRULO],
        )).rows[0]!.organizacion_id;
      });
      expect(comoHc).toBe(ORG_P);
      const servicio = await filas<{ organizacion_id: string }>(
        db,
        `INSERT INTO public.mensajes_predeterminados (texto, entrenador_id, organizacion_id) VALUES ('del servicio', $1, NULL) RETURNING organizacion_id`, [COACH_FIN],
      );
      expect(servicio[0]!.organizacion_id).toBe(ORG);
    });

    it("un ejercicio global sigue sin org y uno propio toma la org de quien lo crea", async () => {
      const r = await db.transaction(async (tx) => {
        await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: HC_PIRULO, role: "authenticated" })]);
        return (await tx.query<{ creado_por: string | null; organizacion_id: string | null }>(
          `INSERT INTO public.ejercicios (nombre, creado_por) VALUES ('global b', NULL), ('propio b', $1)
           RETURNING creado_por, organizacion_id`,
          [HC_PIRULO],
        )).rows;
      });
      expect(r).toEqual([
        { creado_por: null, organizacion_id: null },
        { creado_por: HC_PIRULO, organizacion_id: ORG_P },
      ]);
    });

    // GOZS-1765: espejo con dos orgs del cambio de es_admin() (Gonzalo pasó a admin por ser HEAD_COACH).
    it("es_admin() es por org: Gonzalo y el head coach de PIRULO son admin, cada uno solo de su org", async () => {
      const ve = async (sub: string) =>
        db.transaction(async (tx) => {
          await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub, role: "authenticated" })]);
          await tx.query(`SET LOCAL ROLE authenticated`);
          return (await tx.query<{ admin: boolean; perfiles_ajenos: number }>(
            `SELECT public.es_admin() AS admin,
               (SELECT count(*)::int FROM public.perfiles WHERE id = ANY($1)) AS perfiles_ajenos`,
            [sub === GONZALO ? [HC_PIRULO, AL_PIRULO] : [GONZALO, AL_GONZALO, GABRIEL]],
          )).rows[0];
        });
      expect(await ve(GONZALO)).toEqual({ admin: true, perfiles_ajenos: 0 });
      expect(await ve(HC_PIRULO)).toEqual({ admin: true, perfiles_ajenos: 0 });
    });
  });
});

describe("GOZS-1764 · casos límite del backfill", () => {
  it("con más de un ADMIN aborta y no adivina el superadmin", async () => {
    const db = await baseAntesDelBackfill([...PERFILES, [uid(20), "ADMIN", null, false, false, false]]);
    await expect(aplicarMigracion(db, SQL_MIGRACION)).rejects.toThrow(/exactamente 1 perfil ADMIN para el superadmin y hay 2/);
  }, 120_000);

  it("sin el perfil de Gonzalo aborta y no adivina el head coach", async () => {
    const db = await baseAntesDelBackfill(PERFILES.filter(([id]) => id !== GONZALO).map((p) => [p[0], p[1], p[2] === GONZALO ? null : p[2], p[3], p[4], p[5]] as Perfil));
    await expect(aplicarMigracion(db, SQL_MIGRACION)).rejects.toThrow(/no existe el perfil de Gonzalo/);
  }, 120_000);

  it("en una base recién migrada (CI/PGlite/local) crea GOZS con el catálogo, Gonzalo HEAD_COACH y sin superadmin", async () => {
    const db = await crearDbMigrada();
    expect(await filas(db, `SELECT slug FROM public.organizaciones`)).toEqual([{ slug: "gozs" }]);
    const hc = await filas(db, `SELECT perfil_id FROM public.organizacion_miembros WHERE rol = 'HEAD_COACH'`);
    expect(hc).toEqual([{ perfil_id: GONZALO }]);
    expect(await filas(db, `SELECT 1 FROM public.platform_admins`)).toHaveLength(0);
    expect(await filas(db, `SELECT feature FROM public.organizacion_features`)).toEqual([{ feature: "CATALOGO_EJERCICIOS" }]);
  }, 120_000);

  it("con el candado de segunda org abierto crea también PIRULO vacía", async () => {
    const db = await baseAntesDelBackfill();
    await db.exec(`UPDATE private.plataforma_config SET valor = true WHERE clave = 'permitir_varias_organizaciones'`);
    await aplicarMigracion(db, SQL_MIGRACION);
    const r = await filas<{ slug: string; miembros: number }>(
      db,
      `SELECT o.slug, (SELECT count(*)::int FROM public.organizacion_miembros m WHERE m.organizacion_id = o.id) AS miembros
       FROM public.organizaciones o ORDER BY o.slug`,
    );
    expect(r).toEqual([{ slug: "gozs", miembros: PERFILES.length }, { slug: "pirulo", miembros: 0 }]);
  }, 120_000);
});

describe("GOZS-1764 (corrección) · Gabriel ALUMNO de Gonzalo en GOZS", () => {
  const CORRECCION = fs.readFileSync(path.join(MIGRATIONS_DIR, "20261231253000_multi_org_gabriel_alumno.sql"), "utf-8");
  let db: PGlite;

  beforeAll(async () => {
    // Gabriel con otro profesor para probar que pasa a Gonzalo.
    db = await baseAntesDelBackfill();
    await db.query(`UPDATE public.perfiles SET profesor_asignado_id = $2, acceso_financiero = true WHERE id = $1`, [GABRIEL, COACH_FIN]);
    await aplicarMigracion(db, SQL_MIGRACION);
    // Trampa: el backfill solo lo deja como COACH.
    expect(await filas(db, `SELECT rol::text AS rol FROM public.organizacion_miembros WHERE perfil_id = $1`, [GABRIEL])).toEqual([{ rol: "COACH" }]);
    await aplicarMigracion(db, CORRECCION);
  }, 180_000);

  it("GIVEN el backfill aplicado WHEN corre la corrección THEN Gabriel es ALUMNO de GOZS, sin finanzas y con Gonzalo de profesor", async () => {
    const r = await filas(
      db,
      `SELECT m.rol::text AS rol, m.ve_finanzas, m.estado, m.organizacion_id = o.id AS en_gozs, p.profesor_asignado_id
       FROM public.organizacion_miembros m JOIN public.perfiles p ON p.id = m.perfil_id
       JOIN public.organizaciones o ON o.slug = 'gozs' WHERE m.perfil_id = $1`,
      [GABRIEL],
    );
    expect(r).toEqual([{ rol: "ALUMNO", ve_finanzas: false, estado: "ACTIVO", en_gozs: true, profesor_asignado_id: GONZALO }]);
  });

  it("sigue siendo superadmin; Gonzalo sigue siendo el único HEAD_COACH; perfiles.rol y tambien_entrena no cambian (espejo en GOZS-1765)", async () => {
    expect(await filas(db, `SELECT user_id FROM public.platform_admins`)).toEqual([{ user_id: GABRIEL }]);
    expect(await filas(db, `SELECT perfil_id FROM public.organizacion_miembros WHERE rol = 'HEAD_COACH'`)).toEqual([{ perfil_id: GONZALO }]);
    expect(await filas(db, `SELECT rol::text AS rol, tambien_entrena FROM public.perfiles WHERE id = $1`, [GABRIEL])).toEqual([
      { rol: "ADMIN", tambien_entrena: true },
    ]);
    // Como hoy: es_alumno() lo sigue contando como alumno (KPIs, directorio, cobros).
    expect(await filas(db, `SELECT public.es_alumno(rol, tambien_entrena) AS v FROM public.perfiles WHERE id = $1`, [GABRIEL])).toEqual([{ v: true }]);
  });

  it("es idempotente", async () => {
    const antes = await foto(db);
    await aplicarMigracion(db, CORRECCION);
    expect(await foto(db)).toBe(antes);
  });

  it("aborta si hay más de un superadmin: no adivina quién es Gabriel", async () => {
    const otra = await baseAntesDelBackfill();
    await aplicarMigracion(otra, SQL_MIGRACION);
    // Con el espejo de GOZS-1765, un segundo superadmin también queda ADMIN: salta cualquiera de los dos guardas.
    await otra.query(`INSERT INTO public.platform_admins (user_id) VALUES ($1)`, [COACH_SIN]);
    await expect(aplicarMigracion(otra, CORRECCION)).rejects.toThrow(/GOZS-1764: (se esperaba exactamente 1 perfil ADMIN|el único ADMIN no coincide)/);
    await otra.exec("ROLLBACK"); // la migración abortó dentro de su BEGIN
    const m = await filas(otra, `SELECT rol::text AS rol FROM public.organizacion_miembros WHERE perfil_id = $1`, [GABRIEL]);
    expect(m).toEqual([{ rol: "COACH" }]);
  }, 120_000);
});
