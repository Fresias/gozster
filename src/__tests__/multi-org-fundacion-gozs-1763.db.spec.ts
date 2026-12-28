import * as fs from "node:fs";
import * as path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// GOZS-1763 · Multi-org 2/9 (ADR-008 §2.2, §2.4): tablas de organizaciones, pertenencia,
// superadmin, features, organizacion_id y helpers. Datos sintéticos de dos orgs: GOZS y PIRULO.

const MIGRACION = "20261231246000_multi_org_fundacion.sql";
// GOZS-1788 quita a authenticated los GRANT de escritura que 1763 da: se reaplica después para volver a la base final.
const MIGRACION_REVOKE = "20261231254000_seguridad_multi_org_auditoria.sql";
const uid = (n: number) => `17630000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const SUPER = uid(1); // superadmin de plataforma
const HC_G = uid(2); // head coach de GOZS
const CO_G = uid(3); // coach de GOZS
const AL_G1 = uid(4); // alumno de GOZS asignado a CO_G
const AL_G2 = uid(5); // alumno de GOZS asignado a HC_G
const HC_P = uid(6); // head coach de PIRULO
const AL_P = uid(7); // alumno de PIRULO con CO_G cargado como profesor (cruce de orgs)
const ADMIN_LEGACY = uid(8); // ADMIN de hoy, sin membresía
const SIN_ORG = uid(9); // ALUMNO de hoy, sin membresía

const BUSINESS = [
  "alertas_entrenador", "alumno_actividades", "alumno_cuestionario_inicial", "alumno_historial_dolor",
  "auditoria_cambios", "clases", "clases_fijas", "clases_horario", "clases_profesores", "cobros",
  "contrataciones", "conversaciones", "dias_rutina", "ejercicios", "ejercicios_en_rutina",
  "feedback_clase", "logros_racha", "mensajes", "mensajes_predeterminados", "pagos",
  "planes_compartidos", "planes_entrenamiento", "planes_membresia", "planes_membresia_precios",
  "planes_precios_aplicacion", "registro_series", "registro_sesiones", "reservas", "sparring_box",
  "sustituciones_ejercicios",
];

let db: PGlite;
let ORG_GOZS: string;
let ORG_PIRULO: string;

function como<T>(sub: string, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub, role: "authenticated" }),
    ]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql, params);
  });
}

async function errorDe(p: Promise<unknown>): Promise<{ code?: string; message: string }> {
  try {
    await p;
  } catch (e) {
    return e as { code?: string; message: string };
  }
  throw new Error("se esperaba un error y la sentencia pasó");
}

const escalar = async <T>(sub: string, expr: string, params: unknown[] = []) =>
  (await como<{ v: T }>(sub, `SELECT ${expr} AS v`, params)).rows[0]!.v;

// GOZS-1764: el backfill ya da de alta en GOZS a los perfiles que siembran las migraciones (Gonzalo);
// acá solo cuentan las personas sintéticas de este spec.
const miembrosVisibles = async (sub: string) =>
  (await como<{ perfil_id: string }>(sub, `SELECT perfil_id FROM public.organizacion_miembros ORDER BY perfil_id`)).rows
    .map((r) => r.perfil_id)
    .filter((id) => id.startsWith("17630000-"));

beforeAll(async () => {
  db = await crearDbMigrada();
  // GOZS-1765 da de alta en una org a cada perfil nuevo y espeja el rol; este spec arma a mano las
  // membresías (y perfiles sin org) como quedaban después de GOZS-1763, así que apaga ese espejo.
  await db.exec(`ALTER TABLE public.perfiles DISABLE TRIGGER trg_perfiles_espejo_membresia;
    ALTER TABLE public.organizacion_miembros DISABLE TRIGGER trg_organizacion_miembros_espejo_rol;`);
  const usuarios: Array<[string, string, string, string | null]> = [
    [SUPER, "Super", "ADMIN", null],
    [HC_G, "HC GOZS", "ADMIN", null],
    [CO_G, "Coach GOZS", "ENTRENADOR", null],
    [AL_G1, "Alumno GOZS 1", "ALUMNO", CO_G],
    [AL_G2, "Alumno GOZS 2", "ALUMNO", HC_G],
    [HC_P, "HC PIRULO", "ENTRENADOR", null],
    [AL_P, "Alumno PIRULO", "ALUMNO", CO_G],
    [ADMIN_LEGACY, "Admin Legacy", "ADMIN", null],
    [SIN_ORG, "Sin Org", "ALUMNO", ADMIN_LEGACY],
  ];
  for (const [id, nombre, rol, profesor] of usuarios) {
    const email = `${id.slice(-4)}@t1763`;
    await db.query(`INSERT INTO auth.users (id, email) VALUES ($1, $2)`, [id, email]);
    await db.query(
      `INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia, estado_cuenta)
       VALUES ($1, $2, $3, $4::public.rol_usuario, $5, 'ACTIVA', 'ACTIVO')
       ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, nombre_completo = EXCLUDED.nombre_completo,
         rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id,
         estado_membresia = EXCLUDED.estado_membresia, estado_cuenta = EXCLUDED.estado_cuenta`,
      [id, email, nombre, rol, profesor],
    );
  }
  // Alta del superadmin: solo por SQL con privilegios (acá, el dueño de la base).
  await db.query(`INSERT INTO public.platform_admins (user_id) VALUES ($1)`, [SUPER]);
  // GOZS-1764: el backfill ya crea la org GOZS (slug `gozs`, catálogo habilitado) también en una base vacía.
  ORG_GOZS = (await db.query<{ id: string }>(`SELECT id FROM public.organizaciones WHERE slug = 'gozs'`)).rows[0]!.id;
  // Dev: se abre el candado para la segunda org.
  await db.exec(`UPDATE private.plataforma_config SET valor = true WHERE clave = 'permitir_varias_organizaciones'`);
  ORG_PIRULO = (await como<{ v: string }>(SUPER, `SELECT public.crear_organizacion('PIRULO', 'pirulo') AS v`)).rows[0]!.v;
  const miembros: Array<[string, string, string]> = [
    [HC_G, ORG_GOZS, "HEAD_COACH"],
    [CO_G, ORG_GOZS, "COACH"],
    [AL_G1, ORG_GOZS, "ALUMNO"],
    [AL_G2, ORG_GOZS, "ALUMNO"],
    [HC_P, ORG_PIRULO, "HEAD_COACH"],
    [AL_P, ORG_PIRULO, "ALUMNO"],
  ];
  // GOZS-1788: authenticated (ni el superadmin) ya no escribe membresías directo; las arma el dueño de la base.
  for (const [perfil, org, rol] of miembros) {
    await db.query(`INSERT INTO public.organizacion_miembros (perfil_id, organizacion_id, rol) VALUES ($1, $2, $3)`, [
      perfil,
      org,
      rol,
    ]);
  }
  await como(SUPER, `INSERT INTO public.organizacion_features (organizacion_id, feature, habilitado) VALUES ($1, 'CATALOGO_EJERCICIOS', true)
     ON CONFLICT (organizacion_id, feature) DO NOTHING`, [
    ORG_GOZS,
  ]);
}, 120_000);

describe("GOZS-1763 · fundación multi-org (PGlite)", () => {
  it("la migración es idempotente: re-aplicarla sobre la base ya migrada no falla ni duplica", async () => {
    await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRACION), "utf-8"));
    await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRACION_REVOKE), "utf-8"));
    const r = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM private.plataforma_config WHERE clave = 'permitir_varias_organizaciones'`,
    );
    expect(r.rows[0]!.n).toBe(1);
  });

  describe("una persona, una organización", () => {
    it("GIVEN un usuario de GOZS WHEN se intenta darlo de alta también en PIRULO THEN la restricción UNIQUE lo impide", async () => {
      // GOZS-1788: el superadmin ya no inserta membresías directo (sin privilegio).
      const directo = await errorDe(
        como(SUPER, `INSERT INTO public.organizacion_miembros (perfil_id, organizacion_id, rol) VALUES ($1, $2, 'ALUMNO')`, [
          AL_G1,
          ORG_PIRULO,
        ]),
      );
      expect(directo.code).toBe("42501");
      const e = await errorDe(
        db.query(`INSERT INTO public.organizacion_miembros (perfil_id, organizacion_id, rol) VALUES ($1, $2, 'ALUMNO')`, [
          AL_G1,
          ORG_PIRULO,
        ]),
      );
      expect(e.code).toBe("23505");
      expect(e.message).toContain("organizacion_miembros_una_org_por_persona");
      expect((await db.query(`SELECT 1 FROM public.organizacion_miembros WHERE perfil_id = $1`, [AL_G1])).rows).toHaveLength(1);
    });

    it("la restricción vale también fuera de la RLS (dueño de la base) y con el miembro dado de baja", async () => {
      await db.query(`UPDATE public.organizacion_miembros SET estado = 'BAJA', fecha_baja = now() WHERE perfil_id = $1`, [AL_G2]);
      try {
        const e = await errorDe(
          db.query(`INSERT INTO public.organizacion_miembros (perfil_id, organizacion_id, rol) VALUES ($1, $2, 'ALUMNO')`, [
            AL_G2,
            ORG_PIRULO,
          ]),
        );
        expect(e.code).toBe("23505");
      } finally {
        await db.query(`UPDATE public.organizacion_miembros SET estado = 'ACTIVO', fecha_baja = NULL WHERE perfil_id = $1`, [AL_G2]);
      }
    });

    it("mover es cambiar organizacion_id (no sumar otra fila); el superadmin lo hace por mover_persona_org, no directo", async () => {
      // GOZS-1788: UPDATE directo de authenticated → sin privilegio.
      expect((await errorDe(como(SUPER, `UPDATE public.organizacion_miembros SET organizacion_id = $2 WHERE perfil_id = $1`, [SIN_ORG, ORG_PIRULO]))).code).toBe("42501");
      await db.query(`UPDATE public.organizacion_miembros SET organizacion_id = $2 WHERE perfil_id = $1`, [SIN_ORG, ORG_PIRULO]);
      // SIN_ORG no tiene fila: el UPDATE no crea nada.
      expect((await db.query(`SELECT 1 FROM public.organizacion_miembros WHERE perfil_id = $1`, [SIN_ORG])).rows).toHaveLength(0);
    });
  });

  describe("superadmin", () => {
    it("GIVEN un usuario sin bandera WHEN intenta marcarse superadmin THEN la RLS lo rechaza", async () => {
      const e = await errorDe(como(HC_G, `INSERT INTO public.platform_admins (user_id) VALUES ($1)`, [HC_G]));
      expect(e.code).toBe("42501");
      // GOZS-1788: authenticated no tiene INSERT en platform_admins (antes lo frenaba la RLS).
      expect(e.message).toMatch(/permission denied for table platform_admins/i);
      expect(await escalar<boolean>(HC_G, `public.es_superadmin()`)).toBe(false);
    });

    it("tampoco puede apropiarse de la fila de otro superadmin ni borrarla", async () => {
      // GOZS-1788: sin UPDATE/DELETE para authenticated (antes: 0 filas por la RLS).
      expect((await errorDe(como(HC_G, `UPDATE public.platform_admins SET user_id = $1 WHERE user_id = $2`, [HC_G, SUPER]))).code).toBe("42501");
      expect((await errorDe(como(HC_G, `DELETE FROM public.platform_admins WHERE user_id = $1`, [SUPER]))).code).toBe("42501");
      expect(await escalar<boolean>(SUPER, `public.es_superadmin()`)).toBe(true);
    });

    it("cada usuario ve solo su propia fila de platform_admins", async () => {
      expect((await como(HC_G, `SELECT * FROM public.platform_admins`)).rows).toHaveLength(0);
      expect((await como(SUPER, `SELECT * FROM public.platform_admins`)).rows).toHaveLength(1);
    });
  });

  describe("crear organización", () => {
    it("solo el superadmin: un head coach recibe 42501 por la RPC y por INSERT directo", async () => {
      const rpc = await errorDe(como(HC_G, `SELECT public.crear_organizacion('Otra', 'otra')`));
      expect(rpc.code).toBe("42501");
      const directo = await errorDe(como(HC_G, `INSERT INTO public.organizaciones (nombre, slug) VALUES ('Otra', 'otra')`));
      expect(directo.code).toBe("42501");
      expect(directo.message).toMatch(/row-level security/i);
      expect((await db.query(`SELECT 1 FROM public.organizaciones WHERE slug = 'otra'`)).rows).toHaveLength(0);
    });

    it("valida las entradas en el borde: nombre vacío y slug inválido", async () => {
      expect((await errorDe(como(SUPER, `SELECT public.crear_organizacion('   ', 'x')`))).code).toBe("22023");
      expect((await errorDe(como(SUPER, `SELECT public.crear_organizacion('X', 'Con Espacios')`))).code).toBe("22023");
    });

    it("candado: con el interruptor apagado no se crea otra organización, ni siquiera el superadmin", async () => {
      await db.exec(`UPDATE private.plataforma_config SET valor = false WHERE clave = 'permitir_varias_organizaciones'`);
      try {
        const e = await errorDe(como(SUPER, `SELECT public.crear_organizacion('Tercera', 'tercera')`));
        expect(e.code).toBe("42501");
        expect(e.message).toContain("segunda organización");
      } finally {
        await db.exec(`UPDATE private.plataforma_config SET valor = true WHERE clave = 'permitir_varias_organizaciones'`);
      }
    });

    it("un usuario autenticado no puede abrir el candado (private.plataforma_config fuera de su alcance)", async () => {
      const e = await errorDe(
        como(HC_G, `UPDATE private.plataforma_config SET valor = true WHERE clave = 'permitir_varias_organizaciones'`),
      );
      expect(e.code).toBe("42501");
    });

    it("cada miembro ve solo su organización; el superadmin ve todas", async () => {
      const slugs = async (sub: string) =>
        (await como<{ slug: string }>(sub, `SELECT slug FROM public.organizaciones ORDER BY slug`)).rows.map((r) => r.slug);
      expect(await slugs(HC_P)).toEqual(["pirulo"]);
      expect(await slugs(AL_G1)).toEqual(["gozs"]);
      expect(await slugs(SIN_ORG)).toEqual([]);
      expect(await slugs(SUPER)).toEqual(["gozs", "pirulo"]);
    });
  });

  describe("aislamiento de miembros entre orgs", () => {
    it("GIVEN el head coach de PIRULO WHEN lista miembros THEN no ve ninguno de GOZS", async () => {
      expect(await miembrosVisibles(HC_P)).toEqual([HC_P, AL_P].sort());
    });

    it("GIVEN el head coach de GOZS WHEN lista miembros THEN ve toda su org y nada de PIRULO", async () => {
      expect(await miembrosVisibles(HC_G)).toEqual([HC_G, CO_G, AL_G1, AL_G2].sort());
    });

    it("el coach ve sus asignados de su org y a sí mismo; no ve al alumno de PIRULO aunque lo tenga cargado como profesor", async () => {
      expect(await miembrosVisibles(CO_G)).toEqual([CO_G, AL_G1].sort());
    });

    it("el alumno ve solo su propia fila; el superadmin ve todas", async () => {
      expect(await miembrosVisibles(AL_G1)).toEqual([AL_G1]);
      expect(await miembrosVisibles(SUPER)).toEqual([HC_G, CO_G, AL_G1, AL_G2, HC_P, AL_P].sort());
    });

    it("un head coach no edita miembros (escritura solo del superadmin en esta etapa): no se cambia de rol ni de org", async () => {
      // GOZS-1788: sin UPDATE para authenticated (antes: 0 filas por la RLS).
      const upd = await errorDe(como(HC_P, `UPDATE public.organizacion_miembros SET organizacion_id = $1 WHERE perfil_id = $2`, [
        ORG_GOZS,
        HC_P,
      ]));
      expect(upd.code).toBe("42501");
      expect((await db.query<{ org: string }>(`SELECT organizacion_id AS org FROM public.organizacion_miembros WHERE perfil_id = $1`, [HC_P])).rows)
        .toEqual([{ org: ORG_PIRULO }]);
      const ins = await errorDe(
        como(HC_P, `INSERT INTO public.organizacion_miembros (perfil_id, organizacion_id, rol) VALUES ($1, $2, 'ALUMNO')`, [
          SIN_ORG,
          ORG_PIRULO,
        ]),
      );
      expect(ins.code).toBe("42501");
    });
  });

  describe("helpers", () => {
    it("mi_organizacion() / org_actual() y mi_rol_org() devuelven la org y el rol del miembro activo", async () => {
      expect(await escalar<string>(HC_P, `public.mi_organizacion()`)).toBe(ORG_PIRULO);
      expect(await escalar<string>(CO_G, `public.org_actual()`)).toBe(ORG_GOZS);
      expect(await escalar<string>(CO_G, `public.mi_rol_org()::text`)).toBe("COACH");
      expect(await escalar<string | null>(SIN_ORG, `public.mi_organizacion()`)).toBeNull();
    });

    it("un miembro dado de baja deja de tener organización y rol", async () => {
      await db.query(`UPDATE public.organizacion_miembros SET estado = 'BAJA', fecha_baja = now() WHERE perfil_id = $1`, [AL_G2]);
      try {
        expect(await escalar<string | null>(AL_G2, `public.mi_organizacion()`)).toBeNull();
        expect(await escalar<string | null>(AL_G2, `public.mi_rol_org()::text`)).toBeNull();
      } finally {
        await db.query(`UPDATE public.organizacion_miembros SET estado = 'ACTIVO', fecha_baja = NULL WHERE perfil_id = $1`, [AL_G2]);
      }
    });

    it("es_head_coach(): solo el HEAD_COACH; el superadmin sin membresía no lo es", async () => {
      expect(await escalar<boolean>(HC_G, `public.es_head_coach()`)).toBe(true);
      expect(await escalar<boolean>(CO_G, `public.es_head_coach()`)).toBe(false);
      expect(await escalar<boolean>(SUPER, `public.es_head_coach()`)).toBe(false);
    });

    it("es_coach_de(alumno): asignado y de la misma org; el cruce de orgs da false", async () => {
      expect(await escalar<boolean>(CO_G, `public.es_coach_de($1)`, [AL_G1])).toBe(true);
      expect(await escalar<boolean>(CO_G, `public.es_coach_de($1)`, [AL_P])).toBe(false);
      expect(await escalar<boolean>(CO_G, `public.es_coach_de($1)`, [AL_G2])).toBe(false);
      expect(await escalar<boolean>(HC_G, `public.es_coach_de($1)`, [AL_G2])).toBe(true);
      expect(await escalar<boolean>(AL_G1, `public.es_coach_de($1)`, [AL_G1])).toBe(false);
    });

    it("org_tiene_feature(): GOZS tiene el catálogo, PIRULO no", async () => {
      expect(await escalar<boolean>(CO_G, `public.org_tiene_feature('CATALOGO_EJERCICIOS')`)).toBe(true);
      expect(await escalar<boolean>(HC_P, `public.org_tiene_feature('CATALOGO_EJERCICIOS')`)).toBe(false);
    });

    it("solo el superadmin habilita features: un head coach no puede prenderse el catálogo", async () => {
      const e = await errorDe(
        como(HC_P, `INSERT INTO public.organizacion_features (organizacion_id, feature, habilitado) VALUES ($1, 'CATALOGO_EJERCICIOS', true)`, [
          ORG_PIRULO,
        ]),
      );
      expect(e.code).toBe("42501");
      const upd = await como(HC_G, `UPDATE public.organizacion_features SET habilitado = false WHERE organizacion_id = $1`, [ORG_GOZS]);
      expect(upd.affectedRows).toBe(0);
    });

    it("ve_finanzas solo aplica a COACH", async () => {
      // GOZS-1788: la restricción se prueba como dueño; authenticated ya no escribe membresías directo.
      const e = await errorDe(db.query(`UPDATE public.organizacion_miembros SET ve_finanzas = true WHERE perfil_id = $1`, [HC_G]));
      expect(e.code).toBe("23514");
      await db.query(`UPDATE public.organizacion_miembros SET ve_finanzas = true WHERE perfil_id = $1`, [CO_G]);
      await db.query(`UPDATE public.organizacion_miembros SET ve_finanzas = false WHERE perfil_id = $1`, [CO_G]);
      expect((await errorDe(como(SUPER, `UPDATE public.organizacion_miembros SET ve_finanzas = true WHERE perfil_id = $1`, [CO_G]))).code).toBe("42501");
    });
  });

  // GOZS-1765 (ADR-008 §2.4.1) redefinió los helpers de hoy por org: este bloque fija el contrato nuevo.
  describe("es_admin() y los helpers de hoy se resuelven por la org (GOZS-1765)", () => {
    it("es_admin() es HEAD_COACH de mi org: el ADMIN sin membresía deja de ser admin; el HEAD_COACH con rol ENTRENADOR sí", async () => {
      expect(await escalar<boolean>(ADMIN_LEGACY, `public.es_admin()`)).toBe(false);
      expect(await escalar<boolean>(HC_G, `public.es_admin()`)).toBe(true);
      expect(await escalar<boolean>(HC_P, `public.es_admin()`)).toBe(true);
      expect(await escalar<boolean>(HC_P, `public.es_entrenador_o_admin()`)).toBe(true);
      // El cruce de orgs ya no pasa por el vínculo de perfiles.
      expect(await escalar<boolean>(CO_G, `public.es_entrenador_de($1)`, [AL_P])).toBe(false);
      expect(await escalar<boolean>(CO_G, `public.es_entrenador_de($1)`, [AL_G1])).toBe(true);
    });

    it("dar de alta miembros no toca perfiles.rol (sin espejo en esta etapa)", async () => {
      const r = await db.query<{ id: string; rol: string }>(`SELECT id, rol::text FROM public.perfiles WHERE id = ANY($1) ORDER BY id`, [
        [HC_P, CO_G],
      ]);
      expect(r.rows).toEqual([
        { id: CO_G, rol: "ENTRENADOR" },
        { id: HC_P, rol: "ENTRENADOR" },
      ]);
    });

    // Reemplaza a "los helpers de hoy conservan su cuerpo": mismo catálogo, contrato nuevo de GOZS-1765.
    it("los helpers de hoy siguen siendo una función cada uno (el OID que usan las políticas) y su cuerpo resuelve por la org", async () => {
      const r = await db.query<{ proname: string; def: string }>(
        `SELECT p.proname, pg_get_functiondef(p.oid) AS def FROM pg_proc p
         WHERE p.pronamespace = 'private'::regnamespace
           AND p.proname IN ('es_admin', 'es_entrenador_o_admin', 'es_entrenador_de', 'es_entrenador_financiero_de')
         ORDER BY p.proname`,
      );
      expect(r.rows.map((x) => x.proname)).toEqual(["es_admin", "es_entrenador_de", "es_entrenador_financiero_de", "es_entrenador_o_admin"]);
      for (const { proname, def } of r.rows) expect(def, proname).toMatch(/es_head_coach|mi_rol_org|es_coach_de|mi_organizacion|org_de_perfil/);
      const admin = r.rows.find((x) => x.proname === "es_admin")!;
      expect(admin.def).not.toContain("rol = 'ADMIN'");
      // Las políticas existentes siguen apuntando a esos mismos helpers (no se recrearon).
      const usos = await db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM pg_policies WHERE schemaname = 'public' AND (qual LIKE '%private.es_admin()%' OR with_check LIKE '%private.es_admin()%')`,
      );
      expect(usos.rows[0]!.n).toBeGreaterThan(30);
    });
  });

  it("organizacion_id existe y referencia organizaciones con índice en cada tabla de negocio (NOT NULL desde GOZS-1764, salvo ejercicios)", async () => {
    const r = await db.query<{ tabla: string; nullable: string; fk: boolean; idx: boolean }>(
      `SELECT c.table_name AS tabla, c.is_nullable AS nullable,
         EXISTS (
           SELECT 1 FROM pg_constraint k JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = ANY (k.conkey)
           WHERE k.contype = 'f' AND k.conrelid = ('public.' || c.table_name)::regclass
             AND a.attname = 'organizacion_id' AND k.confrelid = 'public.organizaciones'::regclass
         ) AS fk,
         EXISTS (
           SELECT 1 FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = i.indkey[0]
           WHERE i.indrelid = ('public.' || c.table_name)::regclass AND a.attname = 'organizacion_id'
         ) AS idx
       FROM information_schema.columns c
       WHERE c.table_schema = 'public' AND c.column_name = 'organizacion_id' AND c.table_name = ANY($1)
       ORDER BY 1`,
      [BUSINESS],
    );
    expect(r.rows.map((x) => x.tabla)).toEqual([...BUSINESS].sort());
    for (const fila of r.rows) {
      expect(fila, fila.tabla).toMatchObject({ nullable: fila.tabla === "ejercicios" ? "YES" : "NO", fk: true, idx: true });
    }
    const globales = await db.query(
      `SELECT table_name FROM information_schema.columns
       WHERE table_schema = 'public' AND column_name = 'organizacion_id'
         AND table_name IN ('perfiles', 'feriados', 'web_vitals', 'errores_app')`,
    );
    expect(globales.rows).toEqual([]);
  });
});
