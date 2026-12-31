// ============================================================================
// GOZSter: lógica de la Edge Function enviar-push (GOZS-714, PL-1)
// Vacía push_cola: un push por destinatario con sus suscripciones. Sin imports:
// la usan index.ts (Deno) y Vitest (Node) con dependencias inyectadas.
// ============================================================================

export type PushTipo = "MENSAJE_CHAT" | "SESION_COMPLETADA" | "ALERTA_DOLOR" | "RECORD_1RM" | "ALTA_ALUMNO" | "BAJA_HEAD_COACH";

export interface PushPendiente {
  id: string;
  destinatario_id: string;
  tipo?: PushTipo;
  /** GOZS-1075: la sesión de un SESION_COMPLETADA se cerró por 3 h de inactividad. */
  cierre_automatico?: boolean;
}

export interface SuscripcionPush {
  id: string;
  usuario_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface PushPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
}

export interface ProcesarPushDeps {
  /** Marca como enviadas y devuelve hasta `limite` filas de la cola (atómico). */
  reclamarPendientes(limite: number): Promise<PushPendiente[]>;
  suscripciones(usuarioIds: string[]): Promise<SuscripcionPush[]>;
  /** Devuelve el status HTTP del servicio push (201 = ok). Lanza solo si no hay red. */
  enviar(sub: SuscripcionPush, payload: PushPayload): Promise<number>;
  /** OPT-22: una sola llamada con todos los ids vencidos del lote. No se llama si la lista está vacía. */
  eliminarSuscripciones(ids: string[]): Promise<void>;
}

export interface ResultadoPush {
  procesados: number;
  enviados: number;
  sinSuscripcion: number;
  expiradas: number;
  fallidos: number;
}

export const LIMITE_LOTE = 100;
/** OPT-22: tope de envíos en vuelo a la vez (conservador ante límites de tasa del servicio push). */
export const CONCURRENCIA_ENVIO = 8;

export const LEYENDA_CIERRE_AUTOMATICO = "Cierre automático tras 3 horas de inactividad";

/** El texto no incluye datos sensibles ni PII: la pantalla de bloqueo no debe filtrar contenido. */
export function payloadPara(cantidad: number, tipo: PushTipo = "MENSAJE_CHAT", cierreAutomatico = false): PushPayload {
  if (tipo === "SESION_COMPLETADA") {
    const base = cantidad > 1 ? `${cantidad} alumnos finalizaron su entrenamiento.` : "Un alumno finalizó su entrenamiento.";
    return {
      title: "GOZSter",
      body: cierreAutomatico ? `${base} ${LEYENDA_CIERRE_AUTOMATICO}.` : base,
      url: "/studio",
      tag: cierreAutomatico ? "gozs-workout-auto-closed" : "gozs-workout-completed",
    };
  }
  if (tipo === "ALTA_ALUMNO") {
    // GOZS-1781: genérico, sin nombres (la pantalla de bloqueo no los muestra); los nombres y el cobro
    // pendiente están en el aviso de Studio (Equipo).
    return {
      title: "GOZSter",
      body: cantidad > 1 ? `Hay ${cantidad} alumnos nuevos en tu equipo.` : "Hay un alumno nuevo en tu equipo.",
      url: "/studio/equipo",
      tag: "gozs-alta-alumno",
    };
  }
  if (tipo === "BAJA_HEAD_COACH") {
    // GOZS-1767: pedido de baja de un head coach (votar o resultado). Sin nombres en la pantalla de bloqueo.
    return {
      title: "GOZSter",
      body: "Hay novedades en un pedido de baja del equipo.",
      url: "/studio/equipo",
      tag: "gozs-baja-head-coach",
    };
  }
  return {
    title: "GOZSter",
    body: cantidad > 1 ? `Tenés ${cantidad} mensajes nuevos.` : "Tenés un mensaje nuevo.",
    url: "/",
    tag: "gozs-chat-notification",
  };
}

export async function procesarCola(
  deps: ProcesarPushDeps,
  limite = LIMITE_LOTE,
  concurrencia = CONCURRENCIA_ENVIO,
): Promise<ResultadoPush> {
  const pendientes = await deps.reclamarPendientes(limite);
  const res: ResultadoPush = { procesados: pendientes.length, enviados: 0, sinSuscripcion: 0, expiradas: 0, fallidos: 0 };
  if (pendientes.length === 0) return res;

  const grupos = new Map<string, { destinatario_id: string; tipo: PushTipo; cierre: boolean; cantidad: number }>();
  const destinatarios = new Set<string>();
  for (const p of pendientes) {
    const tipo: PushTipo = p.tipo ?? "MENSAJE_CHAT";
    const cierre = tipo === "SESION_COMPLETADA" && p.cierre_automatico === true;
    const clave = `${p.destinatario_id}\0${tipo}\0${cierre}`;
    destinatarios.add(p.destinatario_id);
    const actual = grupos.get(clave);
    if (actual) actual.cantidad++;
    else grupos.set(clave, { destinatario_id: p.destinatario_id, tipo, cierre, cantidad: 1 });
  }

  const subs = await deps.suscripciones([...destinatarios]);
  const subsPorUsuario = new Map<string, SuscripcionPush[]>();
  for (const s of subs) subsPorUsuario.set(s.usuario_id, [...(subsPorUsuario.get(s.usuario_id) ?? []), s]);

  // OPT-22: lista plana de envíos (grupo × suscripción) procesada con un grupo de trabajo de tamaño fijo.
  const envios: { sub: SuscripcionPush; payload: PushPayload }[] = [];
  for (const { destinatario_id: usuarioId, tipo, cierre, cantidad } of grupos.values()) {
    const suscripciones = subsPorUsuario.get(usuarioId) ?? [];
    if (suscripciones.length === 0) {
      res.sinSuscripcion++;
      continue;
    }
    const payload = payloadPara(cantidad, tipo, cierre);
    for (const sub of suscripciones) envios.push({ sub, payload });
  }

  const vencidas: string[] = [];
  let siguiente = 0;
  // Cada trabajador toma el próximo envío; los contadores se tocan en un solo hilo de JS.
  async function trabajador() {
    while (siguiente < envios.length) {
      const { sub, payload } = envios[siguiente++]!;
      try {
        const status = await deps.enviar(sub, payload);
        if (status === 404 || status === 410) {
          vencidas.push(sub.id);
          res.expiradas++;
        } else if (status >= 200 && status < 300) res.enviados++;
        else res.fallidos++;
      } catch {
        res.fallidos++;
      }
    }
  }
  const tope = Math.max(1, Math.min(Math.floor(concurrencia) || 1, envios.length));
  await Promise.all(Array.from({ length: tope }, trabajador));

  if (vencidas.length > 0) {
    // Lo enviado no se revierte: un fallo al borrar no cambia el resultado del lote.
    try {
      await deps.eliminarSuscripciones(vencidas);
    } catch {
      /* se reintenta en el próximo envío que devuelva 404/410 */
    }
  }
  return res;
}

// GOZS-1593: aviso manual de versión nueva. Lo dispara el owner (no el deploy) con
// POST {"aviso":"version-nueva"}; va a todas las suscripciones de alumnos, una vez.
export const PAYLOAD_VERSION_NUEVA: PushPayload = {
  title: "GOZSter",
  body: "Nueva versión disponible",
  url: "/athlete",
  tag: "gozs-version-nueva",
};

export function esAvisoVersionNueva(cuerpo: string | null | undefined): boolean {
  if (!cuerpo) return false;
  try {
    const json = JSON.parse(cuerpo) as { aviso?: unknown } | null;
    return json?.aviso === "version-nueva";
  } catch {
    return false;
  }
}

export interface AvisoVersionDeps {
  /** Suscripciones de alumnos (rol ALUMNO o staff que también entrena). */
  suscripcionesDeAlumnos(): Promise<SuscripcionPush[]>;
  enviar: ProcesarPushDeps["enviar"];
  eliminarSuscripcion(id: string): Promise<void>;
}

export async function avisarVersionNueva(deps: AvisoVersionDeps): Promise<ResultadoPush> {
  const subs = await deps.suscripcionesDeAlumnos();
  const res: ResultadoPush = { procesados: subs.length, enviados: 0, sinSuscripcion: 0, expiradas: 0, fallidos: 0 };
  for (const sub of subs) {
    try {
      const status = await deps.enviar(sub, PAYLOAD_VERSION_NUEVA);
      if (status === 404 || status === 410) {
        await deps.eliminarSuscripcion(sub.id);
        res.expiradas++;
      } else if (status >= 200 && status < 300) res.enviados++;
      else res.fallidos++;
    } catch {
      res.fallidos++;
    }
  }
  return res;
}

function claimsJwt(token: string): { role?: unknown; ref?: unknown } | null {
  const partes = token.split(".");
  if (partes.length !== 3) return null;
  try {
    const b64 = partes[1]!.replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4)));
  } catch {
    return null;
  }
}

/**
 * Bearer igual (tiempo constante) a la service_role key del entorno, o un JWT
 * `service_role` del mismo proyecto. Lo segundo cubre que el entorno de la
 * función tenga otra clave (p. ej. `sb_secret_…`) que la guardada en Vault
 * (GOZS-1837). La firma la valida el gateway: `verify_jwt = true` está fijado
 * en `supabase/config.toml`, así que un JWT falso no llega hasta acá.
 */
export function autorizado(
  authorization: string | null,
  serviceKey: string | undefined,
  projectRef?: string,
): boolean {
  if (!authorization?.startsWith("Bearer ")) return false;
  const token = authorization.slice(7);
  if (serviceKey && token.length === serviceKey.length) {
    let diff = 0;
    for (let i = 0; i < token.length; i++) diff |= token.charCodeAt(i) ^ serviceKey.charCodeAt(i);
    if (diff === 0) return true;
  }
  if (!projectRef) return false;
  const claims = claimsJwt(token);
  return claims?.role === "service_role" && claims.ref === projectRef;
}

/** `https://<ref>.supabase.co` → `<ref>`; sin URL válida, undefined. */
export function refProyecto(supabaseUrl: string | undefined): string | undefined {
  try {
    return new URL(supabaseUrl ?? "").hostname.split(".")[0] || undefined;
  } catch {
    return undefined;
  }
}
