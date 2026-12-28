// ============================================================================
// GOZSter Edge Function: invitacion-miembro (GOZS-1781, ADR-008 §2.2)
//
// POST { accion: "enviar", email, rol: "HEAD_COACH"|"COACH"|"ALUMNO", tambien_entrena?, organizacion_id? }
//   Authorization: Bearer <access_token de quien invita>
//   201 { invitacion_id, email, email_enviado, enlace | null } | 400 | 401 | 403 | 409
// POST { accion: "aceptar", token, nombre_completo, password }   (sin sesión)
//   200 { email, rol } | 400 (error genérico para token usado, vencido o ajeno)
//
// Desplegar con --no-verify-jwt: «aceptar» no tiene sesión y «enviar» valida el JWT acá.
// Secrets: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY (automáticos),
// GOZSTER_ALLOWED_ORIGINS (o GOZSTER_ALLOWED_ORIGIN), GOZSTER_APP_URL (opcional, base del enlace),
// RESEND_API_KEY + GOZSTER_EMAIL_FROM (opcionales: sin ellos se devuelve el enlace para compartir).
// ============================================================================

import { createClient } from "npm:@supabase/supabase-js@2";
import { parsearOrigenesPermitidos } from "../_shared/cors.ts";
import { crearHandler, type RolOrganizacion } from "./handler.ts";

const ALLOWED_ORIGINS = parsearOrigenesPermitidos(
  Deno.env.get("GOZSTER_ALLOWED_ORIGINS"),
  Deno.env.get("GOZSTER_ALLOWED_ORIGIN"),
);
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY");
const EMAIL_FROM = Deno.env.get("GOZSTER_EMAIL_FROM");

// Cliente de servidor: la clave service_role nunca sale de la función.
const admin = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const ROTULO: Record<RolOrganizacion, string> = { HEAD_COACH: "head coach", COACH: "coach", ALUMNO: "alumno" };

const handler = crearHandler(
  {
    async usuarioDesdeToken(token) {
      const { data, error } = await admin.auth.getUser(token);
      return error || !data.user ? null : data.user.id;
    },

    async invitarComoUsuario(jwt, args) {
      // Cliente con el JWT de quien invita: invitar_miembro_org toma su uid, su org y su rol.
      const comoUsuario = createClient(SUPABASE_URL, ANON_KEY, {
        global: { headers: { Authorization: `Bearer ${jwt}` } },
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data, error } = await comoUsuario.rpc("invitar_miembro_org", args);
      if (error) return { error: { code: error.code, message: error.message } };
      return { id: data as string };
    },

    async guardarTokenHash(invitacionId, hash) {
      const { data, error } = await admin
        .from("invitaciones")
        .update({ token_hash: hash })
        .eq("id", invitacionId)
        .eq("estado", "PENDIENTE")
        .is("token_hash", null)
        .select("id");
      return !error && (data?.length ?? 0) === 1;
    },

    async cancelarInvitacion(invitacionId) {
      await admin.from("invitaciones").update({ estado: "CANCELADA", token_hash: null }).eq("id", invitacionId).eq("estado", "PENDIENTE");
    },

    async enviarMail({ email, enlace, rol }) {
      if (!RESEND_API_KEY || !EMAIL_FROM) return false;
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: EMAIL_FROM,
          to: [email],
          subject: "Te invitaron a GOZSter",
          text: [
            "¡Hola!",
            "",
            `Te invitaron a sumarte a un equipo en GOZSter como ${ROTULO[rol]}.`,
            "Para aceptar, entrá a este enlace, completá tu nombre y elegí tu contraseña:",
            enlace,
            "",
            "El enlace sirve una sola vez y vence en 7 días.",
          ].join("\n"),
        }),
      });
      return res.ok;
    },

    async invitacionPorHash(hash) {
      const { data, error } = await admin
        .from("invitaciones")
        .select("id, organizacion_id, email, rol, estado, expira_at")
        .eq("token_hash", hash)
        .maybeSingle();
      if (error) throw error;
      return data;
    },

    async crearUsuario(attrs) {
      const { data, error } = await admin.auth.admin.createUser(attrs);
      if (error || !data.user) {
        if (error?.code === "weak_password") return { error: "password_debil" };
        const existe = error?.code === "email_exists" || error?.code === "user_already_exists" || error?.status === 422;
        return { error: existe ? "email_existe" : "otro" };
      }
      return { id: data.user.id };
    },

    async completarInvitacion(invitacionId, perfilId) {
      const { data, error } = await admin.rpc("completar_invitacion_org", {
        p_invitacion_id: invitacionId,
        p_perfil_id: perfilId,
      });
      if (error) return { error: { code: error.code, message: error.message } };
      return { rol: data as RolOrganizacion };
    },

    async eliminarUsuario(id) {
      await admin.auth.admin.deleteUser(id);
    },
  },
  ALLOWED_ORIGINS,
  Deno.env.get("GOZSTER_APP_URL"),
);

Deno.serve(handler);
