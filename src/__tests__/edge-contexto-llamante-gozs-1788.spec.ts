import { describe, expect, it, vi } from "vitest";
import {
  crearHandler as crearReset,
  type PerfilResumen,
  type ResetearPasswordDeps,
} from "../../supabase/functions/resetear-password-alumno/handler";
import { crearHandler as crearAlta, type AltaAlumnoDeps } from "../../supabase/functions/alta-alumno-directa/handler";
import { leerContextoLlamante, type ContextoLlamante } from "../../supabase/functions/_shared/contexto-llamante";

// GOZS-1788 (#6 de la auditoría GOZS-1787): el superadmin tiene perfiles.rol = ADMIN y membresía
// en GOZS. Las Edge Functions tienen que usar la org y el rol que eligió (leídos con su JWT), no
// tratarlo como head coach de GOZS.

const SUPER = "00000000-0000-0000-0000-0000000017a1";
const ALUMNO_GOZS = "00000000-0000-0000-0000-0000000017a2";
const ALUMNO_PIRULO = "00000000-0000-0000-0000-0000000017a3";
const COACH_PIRULO = "00000000-0000-0000-0000-0000000017a4";
const GOZS = "org-gozs";
const PIRULO = "org-pirulo";

const PERFILES: Record<string, PerfilResumen> = {
  // Lo que ve service_role: perfiles.rol y la membresía (GOZS).
  [SUPER]: { rol: "ADMIN", profesor_asignado_id: null, organizacion_id: GOZS },
  [ALUMNO_GOZS]: { rol: "ALUMNO", profesor_asignado_id: null, organizacion_id: GOZS },
  [ALUMNO_PIRULO]: { rol: "ALUMNO", profesor_asignado_id: COACH_PIRULO, organizacion_id: PIRULO },
};

const EN_PIRULO: ContextoLlamante = { organizacion_id: PIRULO, rol_org: "HEAD_COACH" };
// Lo que devuelve la base sin org elegida: mi_organizacion() = org de su membresía ACTIVO (GOZS) y
// mi_rol_org() = HEAD_COACH para todo superadmin con org (20261231248000). Decisión del PM: se queda así.
const SIN_ORG_ELEGIDA: ContextoLlamante = { organizacion_id: GOZS, rol_org: "HEAD_COACH" };

function post(url: string, body: unknown) {
  return new Request(url, {
    method: "POST",
    headers: { Authorization: "Bearer tok-super", "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("GOZS-1788 · resetear-password-alumno con la org activa del llamante", () => {
  function deps(ctx: ContextoLlamante | Error) {
    const d: ResetearPasswordDeps = {
      generarPassword: () => "Temporal-1788x",
      usuarioDesdeToken: vi.fn(async () => SUPER),
      perfil: vi.fn(async (id: string) => PERFILES[id] ?? null),
      cambiarPassword: vi.fn(async () => true),
      marcarCambioObligatorio: vi.fn(async () => true),
      contextoLlamante: vi.fn(async () => {
        if (ctx instanceof Error) throw ctx;
        return ctx;
      }),
    };
    return d;
  }
  const reset = (d: ResetearPasswordDeps, alumno: string) =>
    crearReset(d, "*")(post("https://fn.test/resetear-password-alumno", { alumno_id: alumno }));

  it("GIVEN el superadmin con PIRULO elegida WHEN resetea a un alumno de GOZS THEN 403 y no toca la clave", async () => {
    const d = deps(EN_PIRULO);
    expect((await reset(d, ALUMNO_GOZS)).status).toBe(403);
    expect(d.cambiarPassword).not.toHaveBeenCalled();
    expect(d.contextoLlamante).toHaveBeenCalledWith("tok-super");
  });

  it("GIVEN el superadmin con PIRULO elegida WHEN resetea a un alumno de PIRULO THEN actúa como su head coach (200)", async () => {
    const d = deps(EN_PIRULO);
    expect((await reset(d, ALUMNO_PIRULO)).status).toBe(200);
    expect(d.cambiarPassword).toHaveBeenCalledWith(ALUMNO_PIRULO, "Temporal-1788x");
  });

  it("sin org elegida, el superadmin es head coach de la org de su membresía (GOZS): 200 en GOZS, 403 en PIRULO", async () => {
    const d = deps(SIN_ORG_ELEGIDA);
    expect((await reset(d, ALUMNO_PIRULO)).status).toBe(403);
    expect(d.cambiarPassword).not.toHaveBeenCalled();
    expect((await reset(d, ALUMNO_GOZS)).status).toBe(200);
    expect(d.cambiarPassword).toHaveBeenCalledWith(ALUMNO_GOZS, "Temporal-1788x");
  });

  it("si no se puede leer el contexto del llamante → 500 sin tocar la clave", async () => {
    const d = deps(new Error("rpc"));
    expect((await reset(d, ALUMNO_PIRULO)).status).toBe(500);
    expect(d.cambiarPassword).not.toHaveBeenCalled();
  });
});

describe("GOZS-1788 · alta-alumno-directa con la org activa del llamante", () => {
  function deps(ctx: ContextoLlamante) {
    const d: AltaAlumnoDeps = {
      usuarioDesdeToken: vi.fn(async () => SUPER),
      rolDePerfil: vi.fn(async () => "ADMIN"),
      organizacionDe: vi.fn(async () => GOZS),
      contextoLlamante: vi.fn(async () => ctx),
      crearUsuario: vi.fn(async () => ({ id: "00000000-0000-0000-0000-0000000017ae" })),
      upsertPerfil: vi.fn(async () => true),
      eliminarUsuario: vi.fn(async () => {}),
      enviarCredenciales: vi.fn(async () => true),
    };
    return d;
  }
  const alta = (d: AltaAlumnoDeps, body: Record<string, unknown>) =>
    crearAlta(d, "*")(post("https://fn.test/alta-alumno-directa", body));

  it("GIVEN el superadmin con PIRULO elegida WHEN da un alta THEN el alumno entra a PIRULO, no a GOZS", async () => {
    const d = deps(EN_PIRULO);
    expect((await alta(d, { email: "nuevo@pirulo.com" })).status).toBe(201);
    expect(d.crearUsuario).toHaveBeenCalledWith(
      expect.objectContaining({ app_metadata: { must_change_password: true, rol: "ALUMNO", organizacion_id: PIRULO } }),
    );
    expect(d.organizacionDe).not.toHaveBeenCalled();
  });

  it("con PIRULO elegida es head coach: puede dar de alta un entrenador auxiliar en PIRULO", async () => {
    const d = deps(EN_PIRULO);
    expect((await alta(d, { email: "aux@pirulo.com", rol: "ENTRENADOR_AUXILIAR" })).status).toBe(201);
    expect(d.crearUsuario).toHaveBeenCalledWith(
      expect.objectContaining({ app_metadata: { must_change_password: true, rol: "ENTRENADOR", organizacion_id: PIRULO } }),
    );
  });

  it("sin org elegida es head coach de GOZS (su membresía): el alta entra a GOZS (201)", async () => {
    const d = deps(SIN_ORG_ELEGIDA);
    expect((await alta(d, { email: "x@gozs.com" })).status).toBe(201);
    expect(d.crearUsuario).toHaveBeenCalledWith(
      expect.objectContaining({ app_metadata: { must_change_password: true, rol: "ALUMNO", organizacion_id: GOZS } }),
    );
  });

  it("rol activo de coach sin org → 403", async () => {
    const d = deps({ organizacion_id: null, rol_org: "COACH" });
    expect((await alta(d, { email: "x@gozs.com" })).status).toBe(403);
    expect(d.crearUsuario).not.toHaveBeenCalled();
  });
});

describe("GOZS-1788 · leerContextoLlamante", () => {
  it("lee mi_organizacion y mi_rol_org con el cliente del llamante", async () => {
    const rpc = vi.fn(async (fn: string) => ({ data: fn === "mi_organizacion" ? PIRULO : "HEAD_COACH", error: null }));
    expect(await leerContextoLlamante(rpc)).toEqual(EN_PIRULO);
    expect(rpc.mock.calls.map((c) => c[0]).sort()).toEqual(["mi_organizacion", "mi_rol_org"]);
  });

  it("si una RPC falla, lanza (el handler responde 500)", async () => {
    const rpc = vi.fn(async (fn: string) => ({ data: null, error: fn === "mi_rol_org" ? { message: "x" } : null }));
    await expect(leerContextoLlamante(rpc)).rejects.toEqual({ message: "x" });
  });
});
