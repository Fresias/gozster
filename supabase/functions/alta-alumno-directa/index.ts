// ============================================================================
// GOZSter Edge Function: alta-alumno-directa (GitHub Issue #55)
// El entrenador da de alta a un alumno con una contraseña temporal segura; el
// alumno debe cambiarla en su primer inicio de sesión (perfiles.debe_cambiar_password).
//
// POST { email, nombre_completo?, telefono?, rol?: "ALUMNO" | "ENTRENADOR_AUXILIAR" (solo ADMIN, GOZS-1412) }
// Authorization: Bearer <access_token del ENTRENADOR o ADMIN>
// 201 { alumno_id, email, password_temporal, email_enviado, aviso_head_coach, mensaje } | 400 | 401 | 403 | 409
// `aviso_head_coach`: true solo si la base registró el aviso del alta para algún head coach (GOZS-1781).
//
// Secrets: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY (automáticos),
// GOZSTER_ALLOWED_ORIGINS (o GOZSTER_ALLOWED_ORIGIN), RESEND_API_KEY + GOZSTER_EMAIL_FROM (opcionales: sin
// ellos no se envía email y el entrenador comparte las credenciales).
// ============================================================================

import { createClient } from "npm:@supabase/supabase-js@2";
import { parsearOrigenesPermitidos } from "../_shared/cors.ts";
import { crearHandler, LOGIN_URL } from "./handler.ts";
import { leerContextoLlamante } from "../_shared/contexto-llamante.ts";

// Allowlist exacta (GOZS-1086): GOZSTER_ALLOWED_ORIGINS="a,b" > GOZSTER_ALLOWED_ORIGIN > producción
const ALLOWED_ORIGINS = parsearOrigenesPermitidos(
  Deno.env.get("GOZSTER_ALLOWED_ORIGINS"),
  Deno.env.get("GOZSTER_ALLOWED_ORIGIN")
);
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY");
const EMAIL_FROM = Deno.env.get("GOZSTER_EMAIL_FROM");

// Cliente de servidor: la clave service_role nunca sale de la función
const admin = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false, autoRefreshToken: false } }
);

const handler = crearHandler(
  {
    async usuarioDesdeToken(token) {
      const { data, error } = await admin.auth.getUser(token);
      return error || !data.user ? null : data.user.id;
    },

    async contextoLlamante(token) {
      // GOZS-1788: con el JWT de quien da el alta, la org y el rol que eligió (superadmin incluido).
      const comoUsuario = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
        global: { headers: { Authorization: `Bearer ${token}` } },
        auth: { persistSession: false, autoRefreshToken: false },
      });
      return leerContextoLlamante((fn) => comoUsuario.rpc(fn));
    },

    async rolDePerfil(id) {
      const { data, error } = await admin.from("perfiles").select("rol").eq("id", id).maybeSingle();
      if (error) throw error;
      return data?.rol ?? null;
    },

    async crearUsuario(attrs) {
      const { data, error } = await admin.auth.admin.createUser(attrs);
      if (error || !data.user) {
        const existe = error?.code === "email_exists" || error?.code === "user_already_exists" || error?.status === 422;
        return { error: existe ? "email_existe" : "otro" };
      }
      return { id: data.user.id };
    },

    async upsertPerfil(perfil) {
      const { error } = await admin.from("perfiles").upsert(perfil, { onConflict: "id" });
      return !error;
    },

    async eliminarUsuario(id) {
      await admin.auth.admin.deleteUser(id);
    },

    async registrarAvisoAlta(alumnoId, coachId) {
      const { data, error } = await admin.rpc("registrar_aviso_alta_alumno", { p_alumno_id: alumnoId, p_coach_id: coachId });
      if (error) throw error;
      return (data as number | null) ?? 0;
    },

    async enviarCredenciales({ email, nombre, password }) {
      if (!RESEND_API_KEY || !EMAIL_FROM) return false;
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: EMAIL_FROM,
          to: [email],
          subject: "Tu cuenta de GOZSter está lista",
          text: [
            `Hola ${nombre}!`,
            "",
            "Tu entrenador te dio de alta en GOZSter. Ingresá con estos datos:",
            `Email: ${email}`,
            `Contraseña temporal: ${password}`,
            "",
            `Entrá en ${LOGIN_URL} — al ingresar vas a elegir tu contraseña definitiva.`,
          ].join("\n"),
        }),
      });
      return res.ok;
    },
  },
  ALLOWED_ORIGINS
);

Deno.serve(handler);
