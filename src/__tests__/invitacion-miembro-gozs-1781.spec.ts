import { describe, expect, it, vi } from "vitest";
import {
  crearHandler,
  generarToken,
  hashToken,
  MENSAJE_TOKEN_INVALIDO,
  type InvitacionDeps,
  type InvitacionPendienteFila,
} from "../../supabase/functions/invitacion-miembro/handler";

// GOZS-1781 · Edge Function invitacion-miembro: enviar (con el JWT de quien invita, token de un solo uso
// guardado como hash, mail o enlace) y aceptar (cuenta con la org y el rol de la invitación).

const ORIGEN = "https://dev.gozster.test";
const ORG = "org-gozs";
const HC = "hc-1";
const AHORA = new Date("2026-12-28T12:00:00Z");

function pendiente(extra: Partial<InvitacionPendienteFila> = {}): InvitacionPendienteFila {
  return {
    id: "inv-1",
    organizacion_id: ORG,
    email: "nuevo.coach@ficticio.ar",
    rol: "COACH",
    estado: "PENDIENTE",
    expira_at: "2027-01-04T12:00:00Z",
    ...extra,
  };
}

/** Base falsa: invitaciones por hash, como la tabla real (token_hash único; se borra al aceptar). */
function crearDeps(over: Partial<InvitacionDeps> = {}) {
  const porHash = new Map<string, InvitacionPendienteFila>();
  const deps = {
    usuarioDesdeToken: vi.fn(async (t: string) => (t === "jwt-hc" ? HC : null)),
    invitarComoUsuario: vi.fn(async () => ({ id: "inv-1" }) as { id: string } | { error: { code?: string; message?: string } }),
    guardarTokenHash: vi.fn(async (id: string, hash: string) => {
      porHash.set(hash, pendiente({ id }));
      return true;
    }),
    cancelarInvitacion: vi.fn(async () => {}),
    enviarMail: vi.fn(async () => true),
    invitacionPorHash: vi.fn(async (hash: string) => porHash.get(hash) ?? null),
    crearUsuario: vi.fn(async () => ({ id: "perfil-nuevo" }) as { id: string } | { error: "email_existe" | "password_debil" | "otro" }),
    completarInvitacion: vi.fn(async (id: string) => {
      // Un solo uso: completar borra el hash (como completar_invitacion_org).
      for (const [h, inv] of porHash) if (inv.id === id) porHash.set(h, { ...inv, estado: "ACEPTADA" });
      return { rol: "COACH" as const } as { rol: "COACH" } | { error: { code?: string; message?: string } };
    }),
    eliminarUsuario: vi.fn(async () => {}),
    ahora: () => AHORA,
  };
  // `over` reemplaza dependencias en la base falsa, pero `deps` conserva los tipos de vi.fn para los asserts.
  const handler = crearHandler({ ...deps, ...over } as InvitacionDeps, [ORIGEN]);
  Object.assign(deps, over);
  return { deps, porHash, handler };
}

function post(body: unknown, jwt?: string) {
  return new Request("https://fn.test/invitacion-miembro", {
    method: "POST",
    headers: { Origin: ORIGEN, "Content-Type": "application/json", ...(jwt ? { Authorization: `Bearer ${jwt}` } : {}) },
    body: JSON.stringify(body),
  });
}

const tokenDe = (enlace: string) => new URL(enlace).searchParams.get("token")!;

describe("GOZS-1781 · token de un solo uso con hash", () => {
  it("el token es de 32 bytes en base64url y cada uno es distinto; se guarda solo su SHA-256", async () => {
    const a = generarToken();
    const b = generarToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
    const h = await hashToken(a);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).not.toContain(a);
    expect(await hashToken(a)).toBe(h);
  });
});

describe("GOZS-1781 · enviar", () => {
  it("head coach invita como COACH: la invitación sale con SU JWT, se guarda el hash y el mail sale (sin enlace en la respuesta)", async () => {
    const { deps, handler } = crearDeps();
    const res = await handler(post({ accion: "enviar", email: " Nuevo.Coach@Ficticio.ar ", rol: "COACH", tambien_entrena: true }, "jwt-hc"));
    expect(res.status).toBe(201);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(deps.invitarComoUsuario).toHaveBeenCalledWith("jwt-hc", {
      p_email: "nuevo.coach@ficticio.ar",
      p_rol: "COACH",
      p_tambien_entrena: false, // solo head coach entrena por invitación
    });
    const { enlace } = (deps.enviarMail.mock.calls[0] as unknown as [{ enlace: string }])[0];
    expect(enlace.startsWith(`${ORIGEN}/invitacion?token=`)).toBe(true);
    // Lo guardado es el hash del token del mail, nunca el token.
    const [idGuardado, hashGuardado] = deps.guardarTokenHash.mock.calls[0] as unknown as [string, string];
    expect(idGuardado).toBe("inv-1");
    expect(hashGuardado).toBe(await hashToken(tokenDe(enlace)));
    expect(await res.json()).toEqual({ invitacion_id: "inv-1", email: "nuevo.coach@ficticio.ar", email_enviado: true, enlace: null });
  });

  it("si el mail no sale, la respuesta trae el enlace para compartir y su token es el del hash guardado", async () => {
    const { deps, handler } = crearDeps({ enviarMail: vi.fn(async () => false) });
    const res = await handler(post({ accion: "enviar", email: "a@ficticio.ar", rol: "ALUMNO" }, "jwt-hc"));
    const body = await res.json();
    expect(res.status).toBe(201);
    expect(body.email_enviado).toBe(false);
    expect(body.enlace).toMatch(new RegExp(`^${ORIGEN}/invitacion\\?token=[A-Za-z0-9_-]{43}$`));
    const [, hash] = deps.guardarTokenHash.mock.calls[0] as unknown as [string, string];
    expect(hash).toBe(await hashToken(tokenDe(body.enlace)));
  });

  it("head coach con «también entrena» y superadmin con org elegida: se pasan a la base, que valida la org", async () => {
    const { deps, handler } = crearDeps();
    await handler(post({ accion: "enviar", email: "h@ficticio.ar", rol: "HEAD_COACH", tambien_entrena: true, organizacion_id: "org-pirulo" }, "jwt-hc"));
    expect(deps.invitarComoUsuario).toHaveBeenCalledWith("jwt-hc", {
      p_email: "h@ficticio.ar",
      p_rol: "HEAD_COACH",
      p_tambien_entrena: true,
      p_organizacion_id: "org-pirulo",
    });
  });

  it("TRAMPA: un COACH que invita como COACH recibe el 403 de la base; no se guarda token ni sale mail", async () => {
    const { deps, handler } = crearDeps({
      invitarComoUsuario: vi.fn(async () => ({ error: { code: "42501", message: "Un coach solo puede invitar alumnos" } })),
    });
    const res = await handler(post({ accion: "enviar", email: "x@ficticio.ar", rol: "COACH" }, "jwt-hc"));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "Un coach solo puede invitar alumnos", code: "42501" });
    expect(deps.guardarTokenHash).not.toHaveBeenCalled();
    expect(deps.enviarMail).not.toHaveBeenCalled();
  });

  it("mail de otra org: 409 con el mensaje genérico de la base (no dice cuál)", async () => {
    const { handler } = crearDeps({
      invitarComoUsuario: vi.fn(async () => ({ error: { code: "23505", message: "Esa persona ya pertenece a otra organización." } })),
    });
    const res = await handler(post({ accion: "enviar", email: "x@ficticio.ar", rol: "COACH" }, "jwt-hc"));
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body).toEqual({ error: "Esa persona ya pertenece a otra organización.", code: "23505" });
    expect(JSON.stringify(body)).not.toMatch(/pirulo|gozs/i);
  });

  it("sin sesión o con sesión vencida: 401 y no se llama a la base", async () => {
    const { deps, handler } = crearDeps();
    expect((await handler(post({ accion: "enviar", email: "a@ficticio.ar", rol: "COACH" }))).status).toBe(401);
    expect((await handler(post({ accion: "enviar", email: "a@ficticio.ar", rol: "COACH" }, "jwt-vencido"))).status).toBe(401);
    expect(deps.invitarComoUsuario).not.toHaveBeenCalled();
  });

  it("mail vacío o rol inválido: 400 sin tocar la base (un campo vacío no es un mail)", async () => {
    const { deps, handler } = crearDeps();
    expect((await handler(post({ accion: "enviar", email: "  ", rol: "COACH" }, "jwt-hc"))).status).toBe(400);
    expect((await handler(post({ accion: "enviar", email: "a@ficticio.ar", rol: "SUPERADMIN" }, "jwt-hc"))).status).toBe(400);
    expect(deps.invitarComoUsuario).not.toHaveBeenCalled();
  });

  it("si no se pudo guardar el token, la invitación se cancela (no queda pendiente bloqueando el mail)", async () => {
    const { deps, handler } = crearDeps({ guardarTokenHash: vi.fn(async () => false) });
    const res = await handler(post({ accion: "enviar", email: "a@ficticio.ar", rol: "COACH" }, "jwt-hc"));
    expect(res.status).toBe(500);
    expect(deps.cancelarInvitacion).toHaveBeenCalledWith("inv-1");
    expect(deps.enviarMail).not.toHaveBeenCalled();
  });
});

describe("GOZS-1781 · aceptar", () => {
  async function invitar(deps: ReturnType<typeof crearDeps>) {
    deps.deps.enviarMail.mockResolvedValueOnce(false);
    const r = await deps.handler(post({ accion: "enviar", email: "nuevo.coach@ficticio.ar", rol: "COACH" }, "jwt-hc"));
    return tokenDe((await r.json()).enlace);
  }

  it("Gherkin 1: con el enlace, nombre y contraseña, la cuenta nace en la org y con el rol de la invitación y queda COACH", async () => {
    const d = crearDeps();
    const token = await invitar(d);
    const res = await d.handler(post({ accion: "aceptar", token, nombre_completo: "  Nora Coach ", password: "Clave-segura-1", email: "otro@ficticio.ar" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ email: "nuevo.coach@ficticio.ar", rol: "COACH" });
    // El mail es el de la invitación, nunca el del cuerpo; la org y el rol van en app_metadata.
    expect(d.deps.crearUsuario).toHaveBeenCalledWith({
      email: "nuevo.coach@ficticio.ar",
      password: "Clave-segura-1",
      email_confirm: true,
      user_metadata: { nombre_completo: "Nora Coach" },
      app_metadata: { rol: "ENTRENADOR", organizacion_id: ORG },
    });
    expect(d.deps.completarInvitacion).toHaveBeenCalledWith("inv-1", "perfil-nuevo");
  });

  it("head coach y alumno: el rol de perfil acompaña al de la org (ADMIN / ALUMNO)", async () => {
    for (const [rol, rolPerfil] of [["HEAD_COACH", "ADMIN"], ["ALUMNO", "ALUMNO"]] as const) {
      const token = generarToken();
      const hash = await hashToken(token);
      const d = crearDeps({ invitacionPorHash: vi.fn(async (h: string) => (h === hash ? pendiente({ rol }) : null)) });
      await d.handler(post({ accion: "aceptar", token, nombre_completo: "N", password: "Clave-segura-1" }));
      expect((d.deps.crearUsuario.mock.calls[0] as unknown as [{ app_metadata: unknown }])[0].app_metadata).toEqual({ rol: rolPerfil, organizacion_id: ORG });
    }
  });

  it("TRAMPA Gherkin 2: token ya usado, vencido, de otra invitación o mal formado → mismo error genérico y no se crea cuenta", async () => {
    const d = crearDeps();
    const token = await invitar(d);
    expect((await d.handler(post({ accion: "aceptar", token, nombre_completo: "N", password: "Clave-segura-1" }))).status).toBe(200);
    d.deps.crearUsuario.mockClear();

    const vencido = generarToken();
    d.porHash.set(await hashToken(vencido), pendiente({ id: "inv-2", expira_at: "2026-12-28T11:59:59Z" }));
    const cancelada = generarToken();
    d.porHash.set(await hashToken(cancelada), pendiente({ id: "inv-3", estado: "CANCELADA" }));

    const casos = {
      usado: token,
      vencido,
      cancelada,
      ajeno: generarToken(), // de ninguna invitación
      malFormado: "abc",
    };
    const respuestas: Record<string, { status: number; body: unknown }> = {};
    for (const [caso, t] of Object.entries(casos)) {
      const r = await d.handler(post({ accion: "aceptar", token: t, nombre_completo: "N", password: "Clave-segura-1" }));
      respuestas[caso] = { status: r.status, body: await r.json() };
    }
    for (const r of Object.values(respuestas)) expect(r).toEqual({ status: 400, body: { error: MENSAJE_TOKEN_INVALIDO } });
    expect(d.deps.crearUsuario).not.toHaveBeenCalled();
  });

  it("si ya existe una cuenta con ese mail (aceptar en paralelo), error genérico y no se completa", async () => {
    const d = crearDeps({ crearUsuario: vi.fn(async () => ({ error: "email_existe" as const })) });
    const token = await invitar(d);
    const r = await d.handler(post({ accion: "aceptar", token, nombre_completo: "N", password: "Clave-segura-1" }));
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({ error: MENSAJE_TOKEN_INVALIDO });
    expect(d.deps.completarInvitacion).not.toHaveBeenCalled();
  });

  it("si la base rechaza completar (otra org, vencida en el medio), se borra la cuenta nueva: no quedan huérfanas", async () => {
    const d = crearDeps({
      completarInvitacion: vi.fn(async () => ({ error: { code: "23505", message: "Esa persona ya pertenece a otra organización." } })),
    });
    const token = await invitar(d);
    const r = await d.handler(post({ accion: "aceptar", token, nombre_completo: "N", password: "Clave-segura-1" }));
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({ error: MENSAJE_TOKEN_INVALIDO });
    expect(d.deps.eliminarUsuario).toHaveBeenCalledWith("perfil-nuevo");
  });

  it("nombre vacío o contraseña corta: 400 antes de buscar el token", async () => {
    const d = crearDeps();
    const token = await invitar(d);
    d.deps.invitacionPorHash.mockClear();
    const sinNombre = await d.handler(post({ accion: "aceptar", token, nombre_completo: "   ", password: "Clave-segura-1" }));
    expect(sinNombre.status).toBe(400);
    expect(await sinNombre.json()).toEqual({ error: "Ingresá tu nombre." });
    const corta = await d.handler(post({ accion: "aceptar", token, nombre_completo: "N", password: "corta" }));
    expect(corta.status).toBe(400);
    expect(d.deps.invitacionPorHash).not.toHaveBeenCalled();
    expect(d.deps.crearUsuario).not.toHaveBeenCalled();
  });

  it("acción desconocida o método distinto de POST se rechazan", async () => {
    const { handler } = crearDeps();
    expect((await handler(post({ accion: "borrar" }))).status).toBe(400);
    expect((await handler(new Request("https://fn.test/x", { method: "GET" }))).status).toBe(405);
  });
});
