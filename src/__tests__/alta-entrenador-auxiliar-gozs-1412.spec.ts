import { describe, it, expect, beforeAll, vi } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";
import {
  crearHandler,
  type AltaAlumnoDeps,
  type PerfilAlumno,
} from "../../supabase/functions/alta-alumno-directa/handler";

// GOZS-1412: el ADMIN da de alta un entrenador auxiliar desde el alta de alumno. Queda con rol
// ENTRENADOR, vinculado al ADMIN (profesor_asignado_id), sin permiso financiero y con la clave
// temporal del flujo actual.

const ADMIN = "00000000-0000-0000-0000-00000014120a";
const COACH = "00000000-0000-0000-0000-00000014120c";
const NUEVO_ID = "00000000-0000-0000-0000-00000014120e";

const TOKENS: Record<string, string> = { "tok-admin": ADMIN, "tok-coach": COACH };
const ROLES: Record<string, string> = { [ADMIN]: "ADMIN", [COACH]: "ENTRENADOR" };

function deps(over: Partial<AltaAlumnoDeps> = {}) {
  const d: AltaAlumnoDeps = {
    usuarioDesdeToken: vi.fn(async (t: string) => TOKENS[t] ?? null),
    rolDePerfil: vi.fn(async (id: string) => ROLES[id] ?? null),
    crearUsuario: vi.fn(async () => ({ id: NUEVO_ID })),
    upsertPerfil: vi.fn(async () => true),
    eliminarUsuario: vi.fn(async () => {}),
    enviarCredenciales: vi.fn(async () => false),
    ...over,
  };
  return d;
}

function post(body: unknown, token: string) {
  return new Request("https://x/functions/v1/alta-alumno-directa", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
}

describe("GOZS-1412: alta de entrenador auxiliar (handler)", () => {
  it("ADMIN elige «Entrenador auxiliar»: perfil ENTRENADOR vinculado al ADMIN, sin permiso y con clave temporal", async () => {
    const d = deps();
    const res = await crearHandler(d, "*")(
      post({ email: "aux@gozs.com", nombre_completo: "Aux Uno", rol: "ENTRENADOR_AUXILIAR" }, "tok-admin"),
    );
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body).toMatchObject({ alumno_id: NUEVO_ID, rol: "ENTRENADOR", email: "aux@gozs.com" });
    expect(body.password_temporal).toMatch(/^.{14}$/);
    expect(body.mensaje).toMatch(/^Entrenador auxiliar creado/);

    expect(d.crearUsuario).toHaveBeenCalledWith(
      expect.objectContaining({
        password: body.password_temporal,
        email_confirm: true,
        app_metadata: { must_change_password: true, rol: "ENTRENADOR" },
        user_metadata: expect.objectContaining({ rol: "ENTRENADOR", must_change_password: true }),
      }),
    );
    expect(d.upsertPerfil).toHaveBeenCalledWith(
      expect.objectContaining({
        id: NUEVO_ID,
        rol: "ENTRENADOR",
        profesor_asignado_id: ADMIN,
        acceso_financiero: false,
        tambien_entrena: true,
        debe_cambiar_password: true,
      }),
    );
  });

  it("un ENTRENADOR no puede dar de alta auxiliares (403) y no se crea ningún usuario", async () => {
    const d = deps();
    const res = await crearHandler(d, "*")(post({ email: "aux@gozs.com", rol: "ENTRENADOR_AUXILIAR" }, "tok-coach"));
    expect(res.status).toBe(403);
    expect(d.crearUsuario).not.toHaveBeenCalled();
    expect(d.upsertPerfil).not.toHaveBeenCalled();
  });

  it("sin rol o con rol ALUMNO sigue creando un alumno; un rol desconocido es 400", async () => {
    for (const rol of [undefined, "ALUMNO"]) {
      const d = deps();
      const res = await crearHandler(d, "*")(post({ email: "al@gozs.com", rol }, "tok-coach"));
      expect(res.status).toBe(201);
      const perfil = vi.mocked(d.upsertPerfil).mock.calls[0]![0] as PerfilAlumno;
      expect(perfil.rol).toBe("ALUMNO");
      expect(perfil).not.toHaveProperty("acceso_financiero");
      expect(perfil).not.toHaveProperty("tambien_entrena");
    }
    const d = deps();
    const res = await crearHandler(d, "*")(post({ email: "al@gozs.com", rol: "ADMIN" }, "tok-admin"));
    expect(res.status).toBe(400);
    expect(d.crearUsuario).not.toHaveBeenCalled();
  });
});

describe("GOZS-1412: perfil del auxiliar creado por la Edge Function (PGlite)", () => {
  let db: PGlite;

  function como<T>(rol: "authenticated" | "service_role", sub: string | null, sql: string, params: unknown[] = []) {
    return db.transaction(async (tx: Transaction) => {
      await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
        JSON.stringify(sub ? { sub, role: rol } : { role: rol }),
      ]);
      await tx.query(`SET LOCAL ROLE ${rol}`);
      return tx.query<T>(sql, params);
    });
  }

  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(`
      INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES
        ('${ADMIN}', 'admin@t1412b', '{"rol":"ADMIN"}'),
        ('${NUEVO_ID}', 'aux@t1412b', '{"rol":"ENTRENADOR"}');
      INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia) VALUES
        ('${ADMIN}', 'admin@t1412b', 'Admin', 'ADMIN', 'ACTIVA')
      ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol;
    `);
  }, 60_000);

  it("el upsert del alta (service_role) deja el auxiliar listo y visible para el ADMIN", async () => {
    // Mismo payload que arma el handler para ENTRENADOR_AUXILIAR.
    await como(
      "service_role",
      null,
      `INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia, profesor_asignado_id, acceso_financiero, tambien_entrena, debe_cambiar_password)
       VALUES ($1, 'aux@t1412b', 'Aux', 'ENTRENADOR', 'ACTIVA', $2, false, true, true)
       ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id,
         acceso_financiero = EXCLUDED.acceso_financiero, tambien_entrena = EXCLUDED.tambien_entrena,
         debe_cambiar_password = EXCLUDED.debe_cambiar_password`,
      [NUEVO_ID, ADMIN],
    );
    const p = await db.query<Record<string, unknown>>(
      `SELECT rol::text, profesor_asignado_id::text, acceso_financiero, debe_cambiar_password FROM public.perfiles WHERE id = $1`,
      [NUEVO_ID],
    );
    expect(p.rows[0]).toEqual({
      rol: "ENTRENADOR",
      profesor_asignado_id: ADMIN,
      acceso_financiero: false,
      debe_cambiar_password: true,
    });

    // Aparece en el directorio del ADMIN (su ficha es el perfil del auxiliar) con el permiso apagado.
    const d = await como<{
      s: { bloques: { directorio_p1: { filas: Array<{ id: string; acceso_financiero: boolean }> } } };
    }>("authenticated", ADMIN, `SELECT public.sync_studio(NULL) AS s`);
    const aux = d.rows[0]!.s.bloques.directorio_p1.filas.find((a) => a.id === NUEVO_ID);
    expect(aux).toMatchObject({ acceso_financiero: false });

    // El auxiliar arranca sin montos.
    const k = await como<{ ingresos: unknown }>(
      "authenticated",
      NUEVO_ID,
      `SELECT ingresos FROM public.obtener_kpis_negocio(CURRENT_DATE - 30, CURRENT_DATE)`,
    );
    expect(k.rows[0]!.ingresos).toBeNull();
  });
});
