// ============================================================================
// GOZSter: lógica de la Edge Function invitacion-miembro (GOZS-1781, ADR-008 §2.2)
// Solo imports relativos sin dependencias: la usan index.ts (Deno) y los tests
// de Vitest (Node) con dependencias inyectadas.
//
// enviar: quien invita llama con su JWT; la invitación la crea invitar_miembro_org con ESE JWT, así la
//   base decide rol permitido (el COACH solo invita alumnos), org (la de quien actúa) y mail de otra org
//   (error genérico). Después se guarda solo el hash del token (un solo uso) y se manda el mail; si no
//   sale, la respuesta trae el enlace para compartir.
// aceptar: sin sesión. El token se busca por su hash; la cuenta nace con la org y el rol de la
//   invitación (app_metadata) y completar_invitacion_org la cierra (borra el hash). Cualquier token
//   usado, vencido o ajeno da el mismo error genérico.
// ============================================================================

import { corsHeaders, ORIGEN_PRODUCCION } from "../_shared/cors.ts";

export type RolOrganizacion = "HEAD_COACH" | "COACH" | "ALUMNO";
type RolPerfil = "ADMIN" | "ENTRENADOR" | "ALUMNO";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** 32 bytes en base64url sin relleno. */
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
export const MIN_PASSWORD = 10;

export const MENSAJE_TOKEN_INVALIDO = "El enlace de invitación no es válido o ya venció. Pedí uno nuevo a quien te invitó.";

/** Rol de perfiles que corresponde a cada rol en la org (el espejo de la base hace lo mismo). */
export const ROL_PERFIL: Record<RolOrganizacion, RolPerfil> = {
  HEAD_COACH: "ADMIN",
  COACH: "ENTRENADOR",
  ALUMNO: "ALUMNO",
};

export interface ErrorDb {
  code?: string;
  message?: string;
}

export interface InvitacionPendienteFila {
  id: string;
  organizacion_id: string;
  email: string;
  rol: RolOrganizacion;
  estado: string;
  expira_at: string;
}

export interface InvitacionDeps {
  /** id del usuario dueño del JWT, o null si es inválido/expirado. */
  usuarioDesdeToken(token: string): Promise<string | null>;
  /** invitar_miembro_org con el JWT de quien invita (la RLS y las reglas de la base aplican). */
  invitarComoUsuario(
    jwt: string,
    args: { p_email: string; p_rol: RolOrganizacion; p_tambien_entrena: boolean; p_organizacion_id?: string },
  ): Promise<{ id: string } | { error: ErrorDb }>;
  /** Guarda el hash si la invitación sigue PENDIENTE y sin token. Devuelve si escribió. */
  guardarTokenHash(invitacionId: string, hash: string): Promise<boolean>;
  /** Si no se pudo guardar el token, la invitación no queda pendiente bloqueando el mail. */
  cancelarInvitacion(invitacionId: string): Promise<void>;
  /** Manda el mail con el enlace; false si no está configurado o falla. */
  enviarMail(datos: { email: string; enlace: string; rol: RolOrganizacion }): Promise<boolean>;
  invitacionPorHash(hash: string): Promise<InvitacionPendienteFila | null>;
  crearUsuario(attrs: {
    email: string;
    password: string;
    email_confirm: true;
    user_metadata: { nombre_completo: string };
    /** Solo service_role escribe app_metadata: la base toma de acá la org de la membresía nueva. */
    app_metadata: { rol: RolPerfil; organizacion_id: string };
  }): Promise<{ id: string } | { error: "email_existe" | "password_debil" | "otro" }>;
  completarInvitacion(invitacionId: string, perfilId: string): Promise<{ rol: RolOrganizacion } | { error: ErrorDb }>;
  eliminarUsuario(id: string): Promise<void>;
  /** Para tests. */
  ahora?(): Date;
}

/** Token de un solo uso: 32 bytes de CSPRNG en base64url. */
export function generarToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** SHA-256 en hex: lo único del token que se guarda en la base. */
export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Base del enlace: el origen de quien invita si está en la allowlist; si no, GOZSTER_APP_URL o producción. */
export function baseEnlace(req: Request, permitidos: readonly string[], appUrl?: string | null): string {
  const origen = req.headers.get("Origin");
  if (origen && permitidos.includes(origen)) return origen;
  const limpia = (appUrl ?? "").trim().replace(/\/+$/, "");
  return /^https?:\/\//.test(limpia) ? limpia : ORIGEN_PRODUCCION;
}

const esRol = (v: unknown): v is RolOrganizacion => v === "HEAD_COACH" || v === "COACH" || v === "ALUMNO";

function statusDeError(code: string | undefined): number {
  if (code === "42501") return 403;
  if (code === "23505") return 409;
  if (code === "22023" || code === "23514") return 400;
  return 500;
}

export function crearHandler(deps: InvitacionDeps, origenesPermitidos: string | readonly string[], appUrl?: string | null) {
  const permitidos = typeof origenesPermitidos === "string" ? [origenesPermitidos] : origenesPermitidos;

  return async (req: Request): Promise<Response> => {
    const cors = corsHeaders(req, permitidos);
    const json = (status: number, body: Record<string, unknown>) =>
      new Response(JSON.stringify(body), {
        status,
        // La respuesta de enviar puede llevar el enlace con el token: nunca cachear.
        headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
      });

    if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
    if (req.method !== "POST") return json(405, { error: "Método no permitido" });

    let body: Record<string, unknown>;
    try {
      const b = await req.json();
      if (!b || typeof b !== "object" || Array.isArray(b)) return json(400, { error: "Cuerpo JSON inválido" });
      body = b as Record<string, unknown>;
    } catch {
      return json(400, { error: "Cuerpo JSON inválido" });
    }

    if (body.accion === "enviar") return enviar(req, body, json);
    if (body.accion === "aceptar") return aceptar(body, json);
    return json(400, { error: "La acción debe ser 'enviar' o 'aceptar'" });
  };

  async function enviar(
    req: Request,
    body: Record<string, unknown>,
    json: (s: number, b: Record<string, unknown>) => Response,
  ): Promise<Response> {
    const jwt = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") ?? "";
    if (!jwt) return json(401, { error: "Falta la sesión" });
    let yo: string | null;
    try {
      yo = await deps.usuarioDesdeToken(jwt);
    } catch {
      return json(502, { error: "No se pudo verificar la sesión" });
    }
    if (!yo) return json(401, { error: "Sesión inválida o expirada" });

    const email = String(body.email ?? "").trim().toLowerCase();
    if (!EMAIL_RE.test(email)) return json(400, { error: "Ingresá un mail válido.", code: "22023" });
    if (!esRol(body.rol)) return json(400, { error: "Elegí el rol", code: "22023" });
    const rol = body.rol;
    const org = typeof body.organizacion_id === "string" && body.organizacion_id ? body.organizacion_id : undefined;

    let creada: Awaited<ReturnType<InvitacionDeps["invitarComoUsuario"]>>;
    try {
      creada = await deps.invitarComoUsuario(jwt, {
        p_email: email,
        p_rol: rol,
        p_tambien_entrena: rol === "HEAD_COACH" && body.tambien_entrena === true,
        ...(org ? { p_organizacion_id: org } : {}),
      });
    } catch {
      return json(502, { error: "No se pudo crear la invitación" });
    }
    if ("error" in creada) {
      // El mensaje de la base ya es genérico (mail de otra org: no dice cuál).
      const code = creada.error.code;
      const status = statusDeError(code);
      return json(status, { error: status === 500 ? "No se pudo crear la invitación" : creada.error.message, code });
    }

    const token = generarToken();
    let guardado = false;
    try {
      guardado = await deps.guardarTokenHash(creada.id, await hashToken(token));
    } catch {
      guardado = false;
    }
    if (!guardado) {
      await deps.cancelarInvitacion(creada.id).catch(() => {});
      return json(500, { error: "No se pudo crear la invitación" });
    }

    const enlace = `${baseEnlace(req, permitidos, appUrl)}/invitacion?token=${token}`;
    const emailEnviado = await deps.enviarMail({ email, enlace, rol }).catch(() => false);
    return json(201, {
      invitacion_id: creada.id,
      email,
      email_enviado: emailEnviado,
      // Solo si el mail no salió: quien invita lo comparte por otro medio.
      enlace: emailEnviado ? null : enlace,
    });
  }

  async function aceptar(body: Record<string, unknown>, json: (s: number, b: Record<string, unknown>) => Response): Promise<Response> {
    const invalido = () => json(400, { error: MENSAJE_TOKEN_INVALIDO });
    const token = typeof body.token === "string" ? body.token : "";
    if (!TOKEN_RE.test(token)) return invalido();
    const nombre = String(body.nombre_completo ?? "").trim();
    if (!nombre) return json(400, { error: "Ingresá tu nombre." });
    const password = typeof body.password === "string" ? body.password : "";
    if (password.length < MIN_PASSWORD) {
      return json(400, { error: `La contraseña debe tener al menos ${MIN_PASSWORD} caracteres.` });
    }

    let inv: InvitacionPendienteFila | null;
    try {
      inv = await deps.invitacionPorHash(await hashToken(token));
    } catch {
      return json(502, { error: "No se pudo verificar la invitación" });
    }
    const ahora = deps.ahora?.() ?? new Date();
    if (!inv || inv.estado !== "PENDIENTE" || !(new Date(inv.expira_at) > ahora) || !esRol(inv.rol)) return invalido();

    let creado: Awaited<ReturnType<InvitacionDeps["crearUsuario"]>>;
    try {
      creado = await deps.crearUsuario({
        email: inv.email,
        password,
        email_confirm: true,
        user_metadata: { nombre_completo: nombre },
        app_metadata: { rol: ROL_PERFIL[inv.rol], organizacion_id: inv.organizacion_id },
      });
    } catch {
      return json(502, { error: "No se pudo crear la cuenta" });
    }
    if ("error" in creado) {
      if (creado.error === "password_debil") {
        return json(400, { error: "Elegí una contraseña más segura: combiná mayúsculas, minúsculas, números y símbolos." });
      }
      // Una cuenta con ese mail ya existe (otro aceptar en paralelo o alta previa): mismo error genérico.
      return creado.error === "email_existe" ? invalido() : json(502, { error: "No se pudo crear la cuenta" });
    }

    let completada: Awaited<ReturnType<InvitacionDeps["completarInvitacion"]>>;
    try {
      completada = await deps.completarInvitacion(inv.id, creado.id);
    } catch {
      completada = { error: {} };
    }
    if ("error" in completada) {
      // Sin cuenta huérfana: si la invitación no se pudo cerrar, la cuenta nueva se borra.
      await deps.eliminarUsuario(creado.id).catch(() => {});
      return completada.error.code === "22023" || completada.error.code === "23505"
        ? invalido()
        : json(500, { error: "No se pudo aceptar la invitación" });
    }
    return json(200, { email: inv.email, rol: completada.rol });
  }
}
