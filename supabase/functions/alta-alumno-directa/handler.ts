// ============================================================================
// GOZSter: lógica de la Edge Function alta-alumno-directa (GitHub Issue #55)
// Solo imports relativos sin dependencias: la usan index.ts (Deno) y los tests
// de Vitest (Node) con dependencias inyectadas.
// ============================================================================

import { corsHeaders } from "../_shared/cors.ts";
import { type ContextoLlamante, rolPerfilDeRolOrg } from "../_shared/contexto-llamante.ts";

export const LOGIN_URL = "https://gozster.vercel.app/login";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Sin caracteres ambiguos (0/O, 1/l/I) para que el alumno pueda copiarla a mano
const MAYUSCULAS = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const MINUSCULAS = "abcdefghijkmnopqrstuvwxyz";
const DIGITOS = "23456789";
const SIMBOLOS = "!@#$%*?-_+=";
const TODOS = MAYUSCULAS + MINUSCULAS + DIGITOS + SIMBOLOS;

/** Entero uniforme en [0, max) con CSPRNG y muestreo por rechazo (sin sesgo de módulo). */
function aleatorio(max: number): number {
  const limite = Math.floor(0x1_0000_0000 / max) * max;
  const buf = new Uint32Array(1);
  do crypto.getRandomValues(buf);
  while (buf[0]! >= limite);
  return buf[0]! % max;
}

/** Contraseña temporal de `longitud` (12-16) con al menos una mayúscula, minúscula, dígito y símbolo. */
export function generarPasswordTemporal(longitud = 14): string {
  if (longitud < 12 || longitud > 16) throw new RangeError("La longitud debe estar entre 12 y 16");
  const chars = [MAYUSCULAS, MINUSCULAS, DIGITOS, SIMBOLOS].map((set) => set.charAt(aleatorio(set.length)));
  while (chars.length < longitud) chars.push(TODOS.charAt(aleatorio(TODOS.length)));
  // Fisher-Yates para que los obligatorios no queden siempre al principio
  for (let i = chars.length - 1; i > 0; i--) {
    const j = aleatorio(i + 1);
    [chars[i], chars[j]] = [chars[j]!, chars[i]!];
  }
  return chars.join("");
}

/** GOZS-1412: el alta crea un alumno o, solo si la pide un ADMIN, un entrenador auxiliar. */
export type RolAlta = "ALUMNO" | "ENTRENADOR_AUXILIAR";

export interface PerfilAlumno {
  id: string;
  email: string;
  nombre_completo: string;
  rol: "ALUMNO" | "ENTRENADOR";
  estado_membresia: "ACTIVA";
  /** Alumno: su entrenador. Auxiliar: el ADMIN que lo creó. */
  profesor_asignado_id: string;
  /** Auxiliar: arranca sin permiso financiero. */
  acceso_financiero?: false;
  /**
   * Auxiliar (GOZS-1530): figura como alumno del ADMIN que lo creó, igual que los auxiliares previos
   * (backfill). Su ficha en el directorio es donde el ADMIN le habilita los montos (GOZS-1412).
   */
  tambien_entrena?: true;
  debe_cambiar_password: true;
  telefono: string | null;
  sexo?: "M" | "F" | null;
  peso_corporal_kg?: number | null;
}

export interface AltaAlumnoDeps {
  /** id del usuario dueño del JWT, o null si es inválido/expirado. */
  usuarioDesdeToken(token: string): Promise<string | null>;
  /** rol en public.perfiles (nunca de user_metadata); lanza si falla la consulta. */
  rolDePerfil(id: string): Promise<string | null>;
  /**
   * GOZS-1765: org activa de quien da el alta (organizacion_miembros). El alta entra a esa org:
   * la base la lee de app_metadata.organizacion_id al crear la membresía. Lanza si falla la consulta.
   */
  organizacionDe?(id: string): Promise<string | null>;
  /**
   * GOZS-1788: org y rol activos de quien da el alta, leídos con su JWT. Si está, mandan sobre
   * rolDePerfil y organizacionDe (el superadmin da el alta en la org que eligió, como head coach).
   * Lanza si falla.
   */
  contextoLlamante?(token: string): Promise<ContextoLlamante>;
  crearUsuario(attrs: {
    email: string;
    password: string;
    email_confirm: true;
    user_metadata: Record<string, unknown>;
    /** Solo service_role la escribe: es la marca que lee el middleware. */
    app_metadata: { must_change_password: true; rol: "ALUMNO" | "ENTRENADOR"; organizacion_id?: string };
  }): Promise<{ id: string } | { error: "email_existe" | "otro" }>;
  upsertPerfil(perfil: PerfilAlumno): Promise<boolean>;
  eliminarUsuario(id: string): Promise<void>;
  /**
   * GOZS-1781: registrar_aviso_alta_alumno (aviso en Studio + push ALTA_ALUMNO a cada head coach).
   * La base decide si corresponde (solo un alta hecha por un COACH, con el alumno asignado a él).
   */
  registrarAvisoAlta?(alumnoId: string, coachId: string): Promise<number>;
  /** Envía las credenciales por email; devuelve false si no está configurado o falla. */
  enviarCredenciales(datos: { email: string; nombre: string; password: string }): Promise<boolean>;
}

export function crearHandler(deps: AltaAlumnoDeps, origenesPermitidos: string | readonly string[]) {
  const permitidos = typeof origenesPermitidos === "string" ? [origenesPermitidos] : origenesPermitidos;

  return async (req: Request): Promise<Response> => {
    const cors = corsHeaders(req, permitidos);
    const json = (status: number, body: Record<string, unknown>) =>
      new Response(JSON.stringify(body), {
        status,
        // La respuesta 201 lleva la contraseña temporal: nunca cachear
        headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
      });

    if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
    if (req.method !== "POST") return json(405, { error: "Método no permitido" });

    // 1. Identificar al llamante con su propio JWT
    const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") ?? "";
    if (!token) return json(401, { error: "Falta la sesión del entrenador" });
    let entrenadorId: string | null;
    try {
      entrenadorId = await deps.usuarioDesdeToken(token);
    } catch {
      return json(502, { error: "No se pudo verificar la sesión del entrenador" });
    }
    if (!entrenadorId) return json(401, { error: "Sesión inválida o expirada" });

    // 2. Sólo ENTRENADOR o ADMIN
    let rol: string | null;
    let ctx: ContextoLlamante | null = null;
    try {
      rol = await deps.rolDePerfil(entrenadorId);
      if (deps.contextoLlamante) {
        ctx = await deps.contextoLlamante(token);
        rol = rolPerfilDeRolOrg(ctx.rol_org);
      }
    } catch {
      return json(500, { error: "No se pudo verificar el rol del entrenador" });
    }
    if (!rol || !["ENTRENADOR", "ADMIN"].includes(rol)) {
      return json(403, { error: "Solo entrenadores o administradores pueden dar de alta alumnos" });
    }

    // GOZS-1765: el alta queda en la org de quien la hace, nunca en la org por defecto.
    let organizacionId: string | null = null;
    if (ctx) {
      organizacionId = ctx.organizacion_id;
      if (!organizacionId) return json(403, { error: "El entrenador no pertenece a una organización activa" });
    } else if (deps.organizacionDe) {
      try {
        organizacionId = await deps.organizacionDe(entrenadorId);
      } catch {
        return json(500, { error: "No se pudo verificar la organización del entrenador" });
      }
      if (!organizacionId) return json(403, { error: "El entrenador no pertenece a una organización activa" });
    }

    // 3. Validar entrada
    let body: {
      email?: unknown;
      nombre_completo?: unknown;
      telefono?: unknown;
      sexo?: unknown;
      peso_corporal_kg?: unknown;
      rol?: unknown;
    };
    try {
      body = await req.json();
    } catch {
      return json(400, { error: "Cuerpo JSON inválido" });
    }
    if (!body || typeof body !== "object") return json(400, { error: "Cuerpo JSON inválido" });

    // GOZS-1412: rol del alta. Solo un ADMIN da de alta entrenadores auxiliares.
    const rolAlta: RolAlta | null =
      body.rol === undefined || body.rol === null || body.rol === "" || body.rol === "ALUMNO"
        ? "ALUMNO"
        : body.rol === "ENTRENADOR_AUXILIAR"
          ? "ENTRENADOR_AUXILIAR"
          : null;
    if (!rolAlta) return json(400, { error: "El rol debe ser 'ALUMNO' o 'ENTRENADOR_AUXILIAR'" });
    if (rolAlta === "ENTRENADOR_AUXILIAR" && rol !== "ADMIN") {
      return json(403, { error: "Solo un administrador puede dar de alta entrenadores auxiliares" });
    }
    const rolPerfil = rolAlta === "ENTRENADOR_AUXILIAR" ? "ENTRENADOR" : "ALUMNO";
    const email = String(body.email ?? "").trim().toLowerCase();
    if (!EMAIL_RE.test(email)) return json(400, { error: "El email no es válido" });
    const nombreCompleto = String(body.nombre_completo ?? "").trim() || email.slice(0, email.indexOf("@"));
    const telefono = body.telefono ? String(body.telefono).trim() : null;

    let sexo: "M" | "F" | null = null;
    if (body.sexo !== undefined && body.sexo !== null && body.sexo !== "") {
      const s = String(body.sexo).trim().toUpperCase();
      if (s === "M" || s === "F") {
        sexo = s;
      } else {
        return json(400, { error: "El sexo biológico debe ser 'M' o 'F'" });
      }
    }

    let pesoCorporalKg: number | null = null;
    if (body.peso_corporal_kg !== undefined && body.peso_corporal_kg !== null && body.peso_corporal_kg !== "") {
      const p = Number(body.peso_corporal_kg);
      if (Number.isFinite(p) && p > 0 && p <= 500) {
        pesoCorporalKg = Math.round(p * 100) / 100;
      } else {
        return json(400, { error: "El peso corporal debe ser un número mayor a 0 y hasta 500 kg" });
      }
    }

    // 4. Crear el usuario con contraseña temporal y email ya confirmado
    const passwordTemporal = generarPasswordTemporal();
    let creado: Awaited<ReturnType<AltaAlumnoDeps["crearUsuario"]>>;
    try {
      creado = await deps.crearUsuario({
      email,
      password: passwordTemporal,
      email_confirm: true,
      user_metadata: {
        must_change_password: true,
        rol: rolPerfil,
        nombre_completo: nombreCompleto,
        ...(sexo ? { sexo } : {}),
        ...(pesoCorporalKg !== null ? { peso_corporal_kg: pesoCorporalKg } : {}),
      },
      app_metadata: {
        must_change_password: true,
        rol: rolPerfil,
        ...(organizacionId ? { organizacion_id: organizacionId } : {}),
      },
      });
    } catch {
      return json(502, { error: "No se pudo crear el usuario del alumno" });
    }
    if ("error" in creado) {
      return creado.error === "email_existe"
        ? json(409, { error: "Ya existe un usuario registrado con ese email" })
        : json(502, { error: "No se pudo crear el usuario del alumno" });
    }

    // 5. Perfil vinculado al entrenador, con cambio de contraseña obligatorio
    let perfilOk = false;
    try {
      perfilOk = await deps.upsertPerfil({
      id: creado.id,
      email,
      nombre_completo: nombreCompleto,
      rol: rolPerfil,
      estado_membresia: "ACTIVA",
      profesor_asignado_id: entrenadorId,
      ...(rolPerfil === "ENTRENADOR" ? { acceso_financiero: false as const, tambien_entrena: true as const } : {}),
      debe_cambiar_password: true,
      telefono,
      ...(sexo ? { sexo } : {}),
      ...(pesoCorporalKg !== null ? { peso_corporal_kg: pesoCorporalKg } : {}),
      });
    } catch {
      perfilOk = false;
    }
    if (!perfilOk) {
      // Evitar usuarios de Auth huérfanos sin perfil (el cleanup no debe abortar la respuesta)
      try {
        await deps.eliminarUsuario(creado.id);
      } catch {
        /* best effort */
      }
      return json(500, { error: "No se pudo crear el perfil del alumno" });
    }

    // GOZS-1781: aviso al head coach (best effort: el alta ya quedó hecha y el aviso no la deshace).
    // La cantidad de avisos creados vuelve en la respuesta: Studio solo dice «le avisamos al head coach»
    // cuando la base lo registró de verdad (un COACH de la organización, con head coach activo).
    let avisosAlta = 0;
    if (rolPerfil === "ALUMNO" && deps.registrarAvisoAlta) {
      avisosAlta = await deps.registrarAvisoAlta(creado.id, entrenadorId).catch(() => 0);
    }

    // 6. Credenciales por email (best effort: la respuesta ya las entrega al entrenador)
    const emailEnviado = await deps
      .enviarCredenciales({ email, nombre: nombreCompleto, password: passwordTemporal })
      .catch(() => false);

    return json(201, {
      alumno_id: creado.id,
      rol: rolPerfil,
      email,
      password_temporal: passwordTemporal,
      email_enviado: emailEnviado,
      aviso_head_coach: avisosAlta > 0,
      sexo,
      peso_corporal_kg: pesoCorporalKg,
      mensaje: emailEnviado
        ? `${rolPerfil === "ENTRENADOR" ? "Entrenador auxiliar" : "Alumno"} creado. Le enviamos sus credenciales a ${email}.`
        : `${rolPerfil === "ENTRENADOR" ? "Entrenador auxiliar" : "Alumno"} creado. Compartile sus credenciales: deberá cambiar la contraseña al ingresar en ${LOGIN_URL}.`,
    });
  };
}
