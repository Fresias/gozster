// Datos del alta de alumno: tipos, opciones y validaciones, sin React.
import type { HorarioFijo } from "@/services/clases-fijas-service";
import { MENSAJE_SESION_VENCIDA } from "@/lib/sesion-vencida";
import { getHoyFechaString } from "@/lib/planes";
import { detalleFrecuenciaActividad } from "@/lib/alumno-actividades";
import type { ConfigActividadSelector } from "@/components/coach/actividades-frecuencia-selector";

export type ActividadTipo = "FUNCIONAL" | "BOXEO" | "RUTINAS";

export interface ActividadConfiguracion {
  actividad: ActividadTipo;
  veces_por_semana: number | null; // 1..7 o null si pase_libre (o rutinas online: sin cantidad de días)
  pase_libre: boolean;
  /** GOZS-1494: Funcional/Boxeo sin clases fijas; la frecuencia es un cupo mensual (Nx = N × 4 clases). */
  sin_dias_fijos?: boolean;
}

export interface HorarioClaseDisponible {
  id: string;
  actividad: "FUNCIONAL" | "BOXEO";
  dia_semana: number; // 1 = Lunes ... 7 = Domingo
  dia_nombre: string;
  hora_inicio: string; // "18:00"
  duracion_minutos?: number;
  capacidad?: number | null;
}

export const DIAS_SEMANA = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];

/** GOZS-1585: las clases fijas del alta salen de las clases semanales activas de la agenda (`clases_horario`). */
export function horariosDesdeAgenda(horarios: HorarioFijo[]): HorarioClaseDisponible[] {
  return horarios.flatMap((h) => {
    const dia = DIAS_SEMANA[h.dia_semana - 1];
    if (!dia || (h.actividad !== "FUNCIONAL" && h.actividad !== "BOXEO")) return [];
    return [{ id: h.id, actividad: h.actividad, dia_semana: h.dia_semana, dia_nombre: dia, hora_inicio: h.hora_inicio.slice(0, 5) }];
  });
}

/** GOZS-1585: tope de clases fijas por actividad = frecuencia semanal; el pase libre no tiene tope. */
export function topeClasesFijas(cfg: { pase_libre: boolean; veces_por_semana: number }): number {
  return cfg.pase_libre ? Number.POSITIVE_INFINITY : cfg.veces_por_semana;
}

/** Respuesta 201 de la Edge Function `alta-alumno-directa` enriquecida con actividades y clases fijas. */
export interface AltaExitosa {
  alumno_id: string;
  email: string;
  password_temporal: string;
  email_enviado: boolean;
  mensaje: string;
  actividades?: ActividadConfiguracion[];
  clases_fijas?: HorarioClaseDisponible[];
  sexo?: "F" | "M";
  peso_corporal_kg?: number | null;
  cobro_inicial?: {
    monto: number;
    pagado: boolean;
    medio_pago?: "TRANSFERENCIA" | "EFECTIVO";
    nota?: string;
  };
  /** Pasos secundarios que fallaron tras crear la cuenta (G12). */
  advertencias?: string[];
  /**
   * La suscripción y su primera cuota quedaron registradas, aunque el monto sea $0 (beca o sin cargo).
   * `cobro_inicial` solo viene cuando esa cuota tiene monto.
   */
  suscripcion_registrada?: boolean;
  /** GOZS-1584: la primera cuota quedó bonificada por beca. */
  beca?: boolean;
  /** GOZS-1495: el cuestionario inicial quedó pedido en el perfil (la app del alumno lo exige al entrar). */
  cuestionario_pedido?: boolean;
  /**
   * GOZS-1781: lo responde la Edge Function. `true` solo si la base registró el aviso del alta para al menos
   * un head coach (el alta la hizo un COACH de la organización). Sin este dato no se promete ningún aviso.
   */
  aviso_head_coach?: boolean;
}

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Traduce el status de la Edge Function `alta-alumno-directa` a un mensaje para el entrenador. */
export function mensajePorStatus(status: number, serverMsg?: string): string {
  switch (status) {
    case 400:
      return serverMsg || "Datos inválidos. Revisá el email del alumno.";
    case 401:
      return MENSAJE_SESION_VENCIDA;
    case 403:
      return "No tenés permisos para dar de alta alumnos. Iniciá sesión como entrenador.";
    case 409:
      return "Ya existe un usuario registrado con ese email.";
    case 500:
    case 502:
      return "No pudimos crear el alumno por un error del servidor. Intentá de nuevo en unos minutos.";
    default:
      return serverMsg || "No pudimos completar el alta. Intentá de nuevo.";
  }
}

export const DEFAULT_LOGIN_URL = "https://gozster.vercel.app/login";

/** Resuelve la URL de /login para el origen actual (fallback a producción si no hay window). */
export function resolverUrlLogin(origin?: string): string {
  const origenActual =
    origin !== undefined
      ? origin
      : typeof window !== "undefined"
        ? window.location.origin
        : "";
  const limpio = origenActual.trim().replace(/\/+$/, "");
  return limpio && limpio !== "null" ? `${limpio}/login` : DEFAULT_LOGIN_URL;
}

/** Reemplaza la URL hardcodeada de producción por el origen actual en el banner de alta exitosa. */
export function resolverMensajeAlta(mensaje: string, origin?: string): string {
  const loginUrl = resolverUrlLogin(origin);
  if (!mensaje || loginUrl === DEFAULT_LOGIN_URL) return mensaje;
  return mensaje.replaceAll(DEFAULT_LOGIN_URL, loginUrl);
}

/** Valida que el arancel ingresado sea un número >= 0 (acepta 0 para alumnos sin cargo/becados). */
export function esMontoSuscripcionValido(valor: string): boolean {
  return valor.trim() !== "" && !Number.isNaN(Number(valor)) && Number(valor) >= 0;
}

/** GOZS-1493: la fecha de pago del alta es obligatoria y puede ser pasada, nunca futura. */
export function esFechaPagoAltaValida(valor: string, hoy: string = getHoyFechaString()): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(valor) && !Number.isNaN(Date.parse(valor)) && valor <= hoy;
}

export interface CampoFaltanteAlta {
  id: "alta-email" | "alta-monto-suscripcion" | "alta-fecha-pago";
  label: string;
}

// GOZS-1584: sin chip "$0": la beca es un toggle que bonifica la primera cuota (ADR-001).
export const CHIPS_ARANCEL_RAPIDO = [
  { valor: "50000", etiqueta: "$50.000 · Estándar", testId: "alta-monto-chip-estandar" },
] as const;

/** GOZS-1584: nota del cobro bonificado por beca ("Beca" o "Beca · <nota del coach>"). */
export function notaBeca(nota: string | null | undefined): string {
  const limpia = nota?.trim();
  return limpia ? `Beca · ${limpia}` : "Beca";
}

/** GOZS-1584: una suscripción por actividad, cada una con su plan y su arancel. */
export interface SuscripcionAlta {
  actividad: ActividadTipo;
  planId: string | null;
  planNombre: string | null;
  monto: number;
  vecesPorSemana: number | null;
  paseLibre: boolean;
}

/** Lista los campos obligatorios pendientes que bloquean el alta. */
export function obtenerCamposFaltantesAlta(
  esValido: boolean,
  montoValido: boolean,
  fechaPagoValida = true,
): CampoFaltanteAlta[] {
  const faltantes: CampoFaltanteAlta[] = [];
  if (!esValido) {
    faltantes.push({ id: "alta-email", label: "Email" });
  }
  if (!montoValido) {
    faltantes.push({ id: "alta-monto-suscripcion", label: "Arancel mensual ($)" });
  }
  if (!fechaPagoValida) {
    faltantes.push({ id: "alta-fecha-pago", label: "Fecha de pago" });
  }
  return faltantes;
}

/** Enfoca (y centra si el navegador soporta scrollIntoView) el campo faltante indicado desde el footer. */
export function enfocarElementoFormulario(
  target:
    | (Pick<HTMLElement, "focus"> & { scrollIntoView?: HTMLElement["scrollIntoView"] })
    | null,
): boolean {
  if (!target) return false;
  if (typeof target.scrollIntoView === "function") {
    target.scrollIntoView({ behavior: "smooth", block: "center" });
  }
  target.focus();
  return true;
}

/** Arma el mensaje de WhatsApp con las credenciales, actividades y clases fijas listas para pegar al alumno. */
export function mensajeWhatsApp(
  alta: AltaExitosa,
  nombre: string,
  actividades: ActividadConfiguracion[] = [],
  clasesFijas: HorarioClaseDisponible[] = [],
): string {
  const loginUrl = resolverUrlLogin();
  const saludo = nombre ? `Hola ${nombre}!` : "Hola!";
  const lineas = [
    saludo,
    "",
    "Te di de alta en GOZSter. Ingresá con estos datos:",
    `Email: ${alta.email}`,
    `Contraseña temporal: ${alta.password_temporal}`,
  ];

  if (actividades.length > 0) {
    lineas.push("");
    lineas.push("Tus actividades:");
    actividades.forEach((act) => {
      const nombreAct =
        act.actividad === "FUNCIONAL"
          ? "Funcional"
          : act.actividad === "BOXEO"
          ? "Boxeo"
          : "Rutina online";
      const detalle = detalleFrecuenciaActividad(act);
      lineas.push(`• ${nombreAct}: ${detalle}`);
    });
  }

  if (clasesFijas.length > 0) {
    lineas.push("");
    lineas.push("Tus clases fijas semanales:");
    clasesFijas.forEach((c) => {
      const nombreAct = c.actividad === "FUNCIONAL" ? "Funcional" : "Boxeo";
      lineas.push(`• ${c.dia_nombre} ${c.hora_inicio} hs (${nombreAct})`);
    });
  }

  lineas.push("");
  lineas.push(`Entrá en ${loginUrl} y al ingresar vas a elegir tu contraseña definitiva.`);
  return lineas.join("\n");
}

export function nombreActividad(act: ActividadTipo): string {
  return act === "FUNCIONAL" ? "Funcional" : act === "BOXEO" ? "Boxeo" : "Rutina online";
}

export type ConfigActividadAlta = ConfigActividadSelector;

/** Secciones del alta (K21 en modo índice). El nombre accesible de cada paso es el título de su sección. */
export const SECCION_DATOS = "alta-seccion-datos";

export const SECCION_ACTIVIDADES = "alta-seccion-actividades";

export const SECCION_CLASES = "alta-seccion-clases";

export const SECCION_COBRO = "alta-seccion-cobro";

/** Con esto arranca (y vuelve a arrancar) el alta. */
export const ACTIVIDADES_INICIALES: Record<ActividadTipo, ConfigActividadAlta> = {
  FUNCIONAL: { habilitada: true, veces_por_semana: 2, pase_libre: false, sin_dias_fijos: false },
  BOXEO: { habilitada: false, veces_por_semana: 2, pase_libre: false, sin_dias_fijos: false },
  RUTINAS: { habilitada: false, veces_por_semana: 3, pase_libre: false, sin_dias_fijos: false },
};
