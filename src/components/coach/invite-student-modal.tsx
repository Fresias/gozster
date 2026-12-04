"use client";

import * as React from "react";
import { FunctionsHttpError } from "@supabase/supabase-js";
import {
  Calendar,
  Check,
  CheckSquare,
  Copy,
  CreditCard,
  Dumbbell,
  Flame,
  MessageSquare,
  Smartphone,
  Square,
  Target,
  Timer,
  TriangleAlert,
  UserPlus,
  X,
} from "@/components/coach/icons";
import { createClient } from "@/lib/supabase/browser";
import { Button } from "@/components/ui/button";
import { useClasesStore } from "@/store/use-clases-store";
import { useCobrosStore } from "@/store/use-cobros-store";
import { asignarSuscripcionYCobro } from "@/services/cobros-service";
import { esUuid } from "@/lib/athlete/uuid";
import { reportarErrorApp } from "@/lib/reportar-error-app";
import type { PlanMembresiaConVigencia } from "@/lib/planes";

export type ActividadTipo = "FUNCIONAL" | "BOXEO" | "RUTINAS";

export interface ActividadConfiguracion {
  actividad: ActividadTipo;
  veces_por_semana: number | null; // 1..7 o null si pase_libre
  pase_libre: boolean;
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

export const HORARIOS_PREDETERMINADOS: HorarioClaseDisponible[] = [
  { id: "horario-func-lun-18", actividad: "FUNCIONAL", dia_semana: 1, dia_nombre: "Lunes", hora_inicio: "18:00", duracion_minutos: 60, capacidad: 8 },
  { id: "horario-func-mar-17", actividad: "FUNCIONAL", dia_semana: 2, dia_nombre: "Martes", hora_inicio: "17:00", duracion_minutos: 60, capacidad: 6 },
  { id: "horario-func-mar-18", actividad: "FUNCIONAL", dia_semana: 2, dia_nombre: "Martes", hora_inicio: "18:00", duracion_minutos: 60, capacidad: 8 },
  { id: "horario-func-mie-18", actividad: "FUNCIONAL", dia_semana: 3, dia_nombre: "Miércoles", hora_inicio: "18:00", duracion_minutos: 60, capacidad: 8 },
  { id: "horario-func-jue-17", actividad: "FUNCIONAL", dia_semana: 4, dia_nombre: "Jueves", hora_inicio: "17:00", duracion_minutos: 60, capacidad: 6 },
  { id: "horario-func-jue-18", actividad: "FUNCIONAL", dia_semana: 4, dia_nombre: "Jueves", hora_inicio: "18:00", duracion_minutos: 60, capacidad: 8 },
  { id: "horario-func-vie-18", actividad: "FUNCIONAL", dia_semana: 5, dia_nombre: "Viernes", hora_inicio: "18:00", duracion_minutos: 60, capacidad: 8 },
  { id: "horario-box-lun-1930", actividad: "BOXEO", dia_semana: 1, dia_nombre: "Lunes", hora_inicio: "19:30", duracion_minutos: 60, capacidad: 10 },
  { id: "horario-box-mie-1930", actividad: "BOXEO", dia_semana: 3, dia_nombre: "Miércoles", hora_inicio: "19:30", duracion_minutos: 60, capacidad: 10 },
  { id: "horario-box-vie-1930", actividad: "BOXEO", dia_semana: 5, dia_nombre: "Viernes", hora_inicio: "19:30", duracion_minutos: 60, capacidad: 10 },
];

export interface InviteStudentModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Se invoca tras un alta exitosa (201) para recargar la lista de alumnos del entrenador. */
  onInvited: () => void | Promise<void>;
  /** Horarios disponibles para seleccionar clases fijas (opcional) */
  horariosDisponibles?: HorarioClaseDisponible[];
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
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Traduce el status de la Edge Function `alta-alumno-directa` a un mensaje para el entrenador. */
function mensajePorStatus(status: number, serverMsg?: string): string {
  switch (status) {
    case 400:
      return serverMsg || "Datos inválidos. Revisá el email del alumno.";
    case 401:
    case 403:
      return "No tenés permisos para dar de alta alumnos. Iniciá sesión como entrenador.";
    case 409:
      return "Ya existe un usuario registrado con ese email.";
    case 500:
    case 502:
      return "No se pudo crear el alumno por un error del servidor. Intentá de nuevo en unos minutos.";
    default:
      return serverMsg || "No se pudo completar el alta. Intentá de nuevo.";
  }
}

const DEFAULT_LOGIN_URL = "https://gozster.vercel.app/login";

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

export interface CampoFaltanteAlta {
  id: "alta-email" | "alta-monto-suscripcion";
  label: string;
}

export const CHIPS_ARANCEL_RAPIDO = [
  { valor: "50000", etiqueta: "$50.000 · Estándar", testId: "alta-monto-chip-estandar" },
  { valor: "0", etiqueta: "$0 · Beca o prueba", testId: "alta-monto-chip-beca" },
] as const;

/** Lista los campos obligatorios pendientes que bloquean el alta. */
export function obtenerCamposFaltantesAlta(
  esValido: boolean,
  montoValido: boolean,
): CampoFaltanteAlta[] {
  const faltantes: CampoFaltanteAlta[] = [];
  if (!esValido) {
    faltantes.push({ id: "alta-email", label: "Email" });
  }
  if (!montoValido) {
    faltantes.push({ id: "alta-monto-suscripcion", label: "Arancel mensual ($)" });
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
          : "Rutinas online";
      const detalle = act.pase_libre ? "Pase libre" : `${act.veces_por_semana}x por semana`;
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

/** Datos secundarios que se persisten después de crear la cuenta en Auth (G12). */
export interface DatosPostAlta {
  alumnoId: string;
  alumnoNombre: string;
  alumnoEmail: string;
  alumnoTelefono: string | null;
  sexo?: "F" | "M";
  pesoNum?: number;
  actividades: ActividadConfiguracion[];
  clasesFijas: HorarioClaseDisponible[];
  monto: number;
  pagado: boolean;
  medioPago: "TRANSFERENCIA" | "EFECTIVO";
  nota: string | null;
  planId: string | null;
  planNombre: string | null;
}

/** Qué quedó realmente guardado tras el alta, y qué hay que avisarle al coach. */
export interface ResultadoPostAlta {
  advertencias: string[];
  actividadesGuardadas: boolean;
  clasesFijasGuardadas: HorarioClaseDisponible[];
  cobroRegistrado: boolean;
}

function nombreActividad(act: ActividadTipo): string {
  return act === "FUNCIONAL" ? "Funcional" : act === "BOXEO" ? "Boxeo" : "Rutinas Online";
}

/**
 * Persiste sexo/peso, actividades, clases fijas y cobro inicial tras el alta.
 * Nunca lanza: cada paso que falla suma una advertencia humana y se reporta
 * best-effort a `errores_app`, para no perder las credenciales ya creadas.
 */
export async function persistirDatosPostAlta(
  supabase: ReturnType<typeof createClient>,
  d: DatosPostAlta,
): Promise<ResultadoPostAlta> {
  const advertencias: string[] = [];
  const fallo = (paso: string, mensajeHumano: string, error: unknown) => {
    advertencias.push(mensajeHumano);
    void reportarErrorApp({
      contexto: "alta_alumno_post_creacion",
      mensajeHumano,
      error,
      payloadResumen: { paso, alumno_id: d.alumnoId },
    }).catch(() => {});
  };

  // 1. Sexo y peso corporal en perfiles
  const perfilUpdate: { sexo?: "F" | "M"; peso_corporal_kg?: number } = {};
  const { sexo, pesoNum } = d;
  if (sexo === "F" || sexo === "M") perfilUpdate.sexo = sexo;
  if (pesoNum && !isNaN(pesoNum) && pesoNum > 0) perfilUpdate.peso_corporal_kg = pesoNum;
  if (Object.keys(perfilUpdate).length > 0) {
    try {
      const { error } = await supabase.from("perfiles" as any).update(perfilUpdate as any).eq("id", d.alumnoId);
      if (error) throw error;
    } catch (e) {
      fallo("perfil", "No pudimos guardar el sexo/peso en el perfil.", e);
    }
  }

  // 2. Actividades habilitadas
  let actividadesGuardadas = true;
  if (d.actividades.length > 0) {
    try {
      const { error } = await supabase.from("alumno_actividades" as any).upsert(
        d.actividades.map((a) => ({
          alumno_id: d.alumnoId,
          actividad: a.actividad,
          veces_por_semana: a.veces_por_semana,
          pase_libre: a.pase_libre,
        })) as any,
        { onConflict: "alumno_id,actividad" },
      );
      if (error) throw error;
    } catch (e) {
      actividadesGuardadas = false;
      fallo("actividades", "No pudimos guardar las actividades seleccionadas.", e);
    }
  }

  // 3. Clases fijas (el store devuelve false si la RPC falla)
  const clasesFijasGuardadas: HorarioClaseDisponible[] = [];
  const clasesFallidas: HorarioClaseDisponible[] = [];
  let errorClases: unknown = null;
  for (const cf of d.clasesFijas) {
    try {
      const ok = await useClasesStore.getState().asignarClaseFija(cf.id, d.alumnoId);
      if (ok) {
        clasesFijasGuardadas.push(cf);
      } else {
        clasesFallidas.push(cf);
        errorClases = useClasesStore.getState().error ?? "asignarClaseFija devolvió false";
      }
    } catch (e) {
      clasesFallidas.push(cf);
      errorClases = e;
    }
  }
  if (clasesFallidas.length > 0) {
    const detalle = clasesFallidas.map((c) => `${c.dia_nombre} ${c.hora_inicio} hs`).join(", ");
    fallo("clases_fijas", `No pudimos asignar las clases fijas (${detalle}).`, errorClases);
  }

  // 4. Cobro inicial y suscripción vía RPC transaccional (GOZS-642)
  let cobroRegistrado = false;
  if (d.monto >= 0 && (d.monto > 0 || d.actividades.length > 0)) {
    const actividadPrincipal = d.actividades[0] ?? null;
    const cobroLocal = {
      alumnoId: d.alumnoId,
      alumnoNombre: d.alumnoNombre,
      alumnoEmail: d.alumnoEmail,
      alumnoTelefono: d.alumnoTelefono,
      monto: d.monto,
      pagado: d.pagado,
      medioPago: d.medioPago,
      notas: d.nota || undefined,
      actividad: actividadPrincipal?.actividad,
    };
    try {
      if (esUuid(d.alumnoId)) {
        const resRpc = await asignarSuscripcionYCobro(
          {
            alumnoId: d.alumnoId,
            planId: d.planId,
            actividad: d.actividades.length > 1 ? null : (actividadPrincipal?.actividad ?? null),
            monto: d.monto,
            pagado: d.pagado,
            medioPago: d.medioPago,
            esAdicional: false,
            concepto:
              d.planNombre ??
              (d.actividades.length > 0
                ? d.actividades.map((a) => nombreActividad(a.actividad)).join(" + ")
                : "Rutinas Online"),
            nota: d.nota,
            vecesPorSemana: actividadPrincipal?.veces_por_semana ?? null,
            paseLibre: d.actividades.length > 1 || Boolean(actividadPrincipal?.pase_libre),
          },
          supabase,
        );
        cobroRegistrado = true;
        // El cobro ya está en la base: refrescar la caché local es secundario.
        try {
          await useCobrosStore.getState().cargarCobros();
          if (!useCobrosStore.getState().cobros.some((c) => c.id === resRpc.cobro_id)) {
            await useCobrosStore.getState().registrarCobroInicial(cobroLocal);
          }
        } catch (cacheErr) {
          console.warn("Aviso al refrescar cobros tras el alta:", cacheErr);
        }
      } else if (d.monto > 0) {
        await useCobrosStore.getState().registrarCobroInicial(cobroLocal);
        cobroRegistrado = true;
      }
    } catch (e) {
      fallo("cobro_inicial", "No pudimos registrar el cobro inicial.", e);
    }
  }

  return { advertencias, actividadesGuardadas, clasesFijasGuardadas, cobroRegistrado };
}

/** Arma el resumen mostrando como confirmado solo lo que realmente se guardó (G12). */
export function aplicarResultadoPostAlta(
  base: AltaExitosa,
  d: Pick<DatosPostAlta, "actividades" | "monto" | "pagado" | "medioPago" | "nota">,
  r: ResultadoPostAlta,
): AltaExitosa {
  return {
    ...base,
    actividades: r.actividadesGuardadas ? d.actividades : [],
    clases_fijas: r.clasesFijasGuardadas,
    cobro_inicial:
      d.monto > 0 && r.cobroRegistrado
        ? {
            monto: d.monto,
            pagado: d.pagado,
            medio_pago: d.medioPago,
            nota: d.nota || undefined,
          }
        : undefined,
    advertencias: r.advertencias,
  };
}

/** Resumen del alta exitosa: credenciales, avisos de persistencia parcial y lo confirmado. */
export function AltaExitosaResumen({
  alta,
  children,
}: {
  alta: AltaExitosa;
  children?: React.ReactNode;
}) {
  const advertencias = alta.advertencias ?? [];
  const mensaje = resolverMensajeAlta(alta.mensaje);
  return (
    <div
      className="flex-1 min-h-0 overflow-y-auto overscroll-contain space-y-4 p-4 pb-6 sm:p-5"
      data-testid="alta-alumno-success"
    >
      <div
        role="status"
        className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-600 dark:text-emerald-400"
      >
        {mensaje}
      </div>

      {/* Credenciales temporales */}
      <div className="space-y-2 rounded-xl border border-border bg-background p-3.5">
        <div>
          <p className="text-[0.65rem] font-semibold uppercase tracking-wide text-muted-foreground">
            Email
          </p>
          <p className="select-all break-all text-sm font-semibold text-foreground">
            {alta.email}
          </p>
        </div>
        <div>
          <p className="text-[0.65rem] font-semibold uppercase tracking-wide text-muted-foreground">
            Contraseña temporal
          </p>
          <p className="select-all break-all font-mono text-sm font-semibold text-foreground">
            {alta.password_temporal}
          </p>
        </div>
      </div>

      {/* Persistencia parcial (G12): la cuenta existe, pero algunos datos no se guardaron */}
      {advertencias.length > 0 && (
        <div
          role="alert"
          data-testid="alta-alumno-advertencias"
          className="space-y-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs text-amber-700 dark:text-amber-300"
        >
          <p className="font-semibold">La cuenta se creó, pero quedaron datos sin guardar:</p>
          <ul className="list-disc space-y-0.5 pl-4">
            {advertencias.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
          <p>Podés completarlos desde la ficha del alumno.</p>
        </div>
      )}

      {/* Resumen de Actividades Configuradas */}
      {alta.actividades && alta.actividades.length > 0 && (
        <div className="rounded-xl border border-border bg-background p-3.5 space-y-2" data-testid="alta-success-actividades">
          <p className="text-[0.65rem] font-semibold uppercase tracking-wide text-muted-foreground">
            Actividades habilitadas
          </p>
          <div className="flex flex-wrap gap-2">
            {alta.actividades.map((a) => (
              <span
                key={a.actividad}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-secondary/50 px-2.5 py-1 text-xs font-medium text-foreground"
              >
                {a.actividad === "FUNCIONAL" ? (
                  <Dumbbell className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                ) : a.actividad === "BOXEO" ? (
                  <Flame className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                ) : (
                  <Smartphone className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                )}
                <span>
                  {a.actividad === "FUNCIONAL"
                    ? "Funcional"
                    : a.actividad === "BOXEO"
                    ? "Boxeo"
                    : "Rutinas online"}
                </span>
                <span className="text-muted-foreground">·</span>
                <span className="font-semibold text-primary">
                  {a.pase_libre ? "Pase libre" : `${a.veces_por_semana}x/sem`}
                </span>
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Resumen de Clases Fijas Asignadas */}
      {alta.clases_fijas && alta.clases_fijas.length > 0 && (
        <div className="rounded-xl border border-border bg-background p-3.5 space-y-2" data-testid="alta-success-clases-fijas">
          <p className="text-[0.65rem] font-semibold uppercase tracking-wide text-muted-foreground">
            Clases fijas vinculadas
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {alta.clases_fijas.map((cf) => (
              <div
                key={cf.id}
                className="flex items-center justify-between rounded-lg border border-primary/20 bg-primary/5 px-2.5 py-1.5 text-xs font-medium text-foreground"
              >
                <span className="font-semibold text-primary">
                  {cf.dia_nombre} {cf.hora_inicio} hs
                </span>
                <span className="text-[11px] text-muted-foreground uppercase">
                  {cf.actividad === "FUNCIONAL" ? "Funcional" : "Boxeo"}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Resumen de Cobro Inicial (GOZS-351) */}
      {alta.cobro_inicial && (
        <div className="rounded-xl border border-border bg-background p-3.5 space-y-1.5" data-testid="alta-success-cobro">
          <p className="text-[0.65rem] font-semibold uppercase tracking-wide text-muted-foreground">
            Cobro inicial registrado
          </p>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="text-base font-bold text-foreground">
                ${alta.cobro_inicial.monto.toLocaleString("es-AR")}
              </span>
              <span className="text-xs text-muted-foreground">
                · {alta.cobro_inicial.medio_pago === "EFECTIVO" ? "Efectivo" : "Transferencia"}
              </span>
            </div>
            <span
              className={`inline-flex items-center gap-1 text-xs font-bold px-2 py-0.5 rounded-full ${
                alta.cobro_inicial.pagado
                  ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/40"
                  : "bg-amber-500/20 text-amber-400 border border-amber-500/40"
              }`}
            >
              {alta.cobro_inicial.pagado ? (
                <>
                  <Check className="h-3 w-3" aria-hidden="true" />
                  Liquidado
                </>
              ) : (
                <>
                  <Timer className="h-3 w-3" aria-hidden="true" />
                  Pendiente
                </>
              )}
            </span>
          </div>
          {alta.cobro_inicial.nota && (
            <p className="text-[11px] text-muted-foreground italic">
              "{alta.cobro_inicial.nota}"
            </p>
          )}
        </div>
      )}

      {children}
    </div>
  );
}

export function InviteStudentModal({
  isOpen,
  onClose,
  onInvited,
  horariosDisponibles = HORARIOS_PREDETERMINADOS,
}: InviteStudentModalProps) {
  const [nombreCompleto, setNombreCompleto] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [telefono, setTelefono] = React.useState("");
  const [sexo, setSexo] = React.useState<"F" | "M">("F");
  const [pesoCorporalKg, setPesoCorporalKg] = React.useState<string>("");
  const [error, setError] = React.useState<string | null>(null);
  const [alta, setAlta] = React.useState<AltaExitosa | null>(null);
  const [copiado, setCopiado] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const submittingRef = React.useRef(false);
  const emailInputRef = React.useRef<HTMLInputElement | null>(null);
  const montoInputRef = React.useRef<HTMLInputElement | null>(null);

  // Estado de actividades y frecuencias (GOZS-224 / GOZS-246)
  const [actividades, setActividades] = React.useState<
    Record<ActividadTipo, { habilitada: boolean; veces_por_semana: number; pase_libre: boolean }>
  >({
    FUNCIONAL: { habilitada: true, veces_por_semana: 2, pase_libre: false },
    BOXEO: { habilitada: false, veces_por_semana: 2, pase_libre: false },
    RUTINAS: { habilitada: false, veces_por_semana: 3, pase_libre: false },
  });

  // Estado de clases fijas vinculadas (GOZS-225 / GOZS-246)
  const [clasesFijasSeleccionadas, setClasesFijasSeleccionadas] = React.useState<string[]>([]);

  // Estado de cobro inicial y suscripción (GOZS-351 / GOZS-642)
  const planesCobros = useCobrosStore((s) => s.planes);
  const [montoSuscripcion, setMontoSuscripcion] = React.useState<string>("");
  const [montoEditadoManual, setMontoEditadoManual] = React.useState<boolean>(false);
  const [pagoInicialRealizado, setPagoInicialRealizado] = React.useState<boolean>(false);
  const [medioPagoInicial, setMedioPagoInicial] = React.useState<"TRANSFERENCIA" | "EFECTIVO">("TRANSFERENCIA");
  const [notaPagoInicial, setNotaPagoInicial] = React.useState<string>("");

  const planSugerido = React.useMemo<{ plan: PlanMembresiaConVigencia | null; precio: number | null }>(() => {
    const planesActivos = planesCobros.filter((p) => p.activo !== false);
    const fOn = actividades.FUNCIONAL.habilitada;
    const bOn = actividades.BOXEO.habilitada;
    const rOn = actividades.RUTINAS.habilitada;

    if (fOn && bOn) {
      const combo = planesActivos.find(
        (p) => p.actividad_tipo === "FUNCIONAL_BOXEO" || p.cantidad_actividades === 2,
      );
      return { plan: combo ?? null, precio: combo ? combo.precio : null };
    }
    if (fOn) {
      const freq = actividades.FUNCIONAL.pase_libre ? null : actividades.FUNCIONAL.veces_por_semana;
      const exacto =
        planesActivos.find((p) => p.actividad_tipo === "FUNCIONAL" && p.limite_semanal === freq) ??
        planesActivos.find((p) => p.actividad_tipo === "FUNCIONAL");
      return { plan: exacto ?? null, precio: exacto ? exacto.precio : null };
    }
    if (bOn) {
      const freq = actividades.BOXEO.pase_libre ? null : actividades.BOXEO.veces_por_semana;
      const exacto =
        planesActivos.find((p) => p.actividad_tipo === "BOXEO" && p.limite_semanal === freq) ??
        planesActivos.find((p) => p.actividad_tipo === "BOXEO");
      return { plan: exacto ?? null, precio: exacto ? exacto.precio : null };
    }
    if (rOn) {
      const exacto = planesActivos.find((p) => p.actividad_tipo === "RUTINAS");
      return { plan: exacto ?? null, precio: exacto ? exacto.precio : null };
    }
    return { plan: null, precio: null };
  }, [planesCobros, actividades]);

  React.useEffect(() => {
    if (!montoEditadoManual) {
      setMontoSuscripcion(planSugerido.precio !== null ? String(planSugerido.precio) : "");
    }
  }, [planSugerido.precio, montoEditadoManual]);

  const reset = React.useCallback(() => {
    setNombreCompleto("");
    setEmail("");
    setTelefono("");
    setSexo("F");
    setPesoCorporalKg("");
    setError(null);
    setAlta(null);
    setCopiado(false);
    setLoading(false);
    setMontoSuscripcion("");
    setMontoEditadoManual(false);
    setPagoInicialRealizado(false);
    setMedioPagoInicial("TRANSFERENCIA");
    setNotaPagoInicial("");
    setActividades({
      FUNCIONAL: { habilitada: true, veces_por_semana: 2, pase_libre: false },
      BOXEO: { habilitada: false, veces_por_semana: 2, pase_libre: false },
      RUTINAS: { habilitada: false, veces_por_semana: 3, pase_libre: false },
    });
    setClasesFijasSeleccionadas([]);
  }, []);

  const handleClose = React.useCallback(() => {
    if (loading) return;
    reset();
    onClose();
  }, [loading, reset, onClose]);

  const toggleActividad = (act: ActividadTipo) => {
    setActividades((prev) => {
      const actual = prev[act];
      const nuevaHabilitada = !actual.habilitada;
      // Si se deshabilita una actividad presencial, quitar sus clases fijas
      if (!nuevaHabilitada && (act === "FUNCIONAL" || act === "BOXEO")) {
        setClasesFijasSeleccionadas((prevFijas) =>
          prevFijas.filter((id) => {
            const h = horariosDisponibles.find((item) => item.id === id);
            return h?.actividad !== act;
          }),
        );
      }
      return {
        ...prev,
        [act]: { ...actual, habilitada: nuevaHabilitada },
      };
    });
  };

  const setFrecuenciaPaseLibre = (act: ActividadTipo, paseLibre: boolean) => {
    setActividades((prev) => ({
      ...prev,
      [act]: { ...prev[act], pase_libre: paseLibre },
    }));
  };

  const setFrecuenciaVeces = (act: ActividadTipo, veces: number) => {
    setActividades((prev) => ({
      ...prev,
      [act]: { ...prev[act], veces_por_semana: veces, pase_libre: false },
    }));
  };

  const toggleClaseFija = (horarioId: string) => {
    setClasesFijasSeleccionadas((prev) =>
      prev.includes(horarioId) ? prev.filter((id) => id !== horarioId) : [...prev, horarioId],
    );
  };

  if (!isOpen) return null;

  const emailLimpio = email.trim().toLowerCase();
  const nombreLimpio = nombreCompleto.trim();
  // El nombre es opcional: basta un email válido para dar de alta.
  const esValido = EMAIL_RE.test(emailLimpio);
  const montoValido = esMontoSuscripcionValido(montoSuscripcion);
  const camposFaltantes = obtenerCamposFaltantesAlta(esValido, montoValido);
  const primerCampoFaltante = camposFaltantes[0] ?? null;

  const enfocarCampoFaltante = (campoId: CampoFaltanteAlta["id"]) => {
    const target =
      campoId === "alta-email" ? emailInputRef.current : montoInputRef.current;
    enfocarElementoFormulario(target);
  };

  // Filtrar horarios según las actividades presenciales habilitadas
  const horariosFiltrados = horariosDisponibles.filter(
    (h) => actividades[h.actividad]?.habilitada,
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading || submittingRef.current) return;
    setError(null);

    if (!esValido) {
      setError("Ingresá un email válido.");
      return;
    }

    if (!montoValido) {
      setError("Ingresá un monto de suscripción válido.");
      return;
    }

    submittingRef.current = true;
    setLoading(true);
    try {
      const pesoNum = pesoCorporalKg.trim() ? parseFloat(pesoCorporalKg.trim()) : undefined;
      const supabase = createClient();
      const { data, error: fnError } = await supabase.functions.invoke<AltaExitosa>(
        "alta-alumno-directa",
        {
          body: {
            email: emailLimpio,
            nombre_completo: nombreLimpio || undefined,
            telefono: telefono.trim() || undefined,
            sexo: sexo || undefined,
            peso_corporal_kg: pesoNum && !isNaN(pesoNum) ? pesoNum : undefined,
          },
        },
      );

      if (fnError) {
        if (fnError instanceof FunctionsHttpError) {
          const status = fnError.context?.status ?? 0;
          let serverMsg: string | undefined;
          try {
            const body = await fnError.context.json();
            serverMsg = body?.error;
          } catch {
            // Respuesta sin JSON legible; usamos el mensaje por status.
          }
          setError(mensajePorStatus(status, serverMsg));
        } else {
          setError("No pudimos conectar con el servidor. Revisá tu conexión e intentá otra vez.");
        }
        setLoading(false);
        return;
      }

      if (!data?.password_temporal) {
        setError("El alta se procesó pero no recibimos las credenciales. Recargá la lista de alumnos.");
        setLoading(false);
        return;
      }

      // Preparar actividades seleccionadas
      const actividadesConfiguradas: ActividadConfiguracion[] = (
        Object.entries(actividades) as [ActividadTipo, { habilitada: boolean; veces_por_semana: number; pase_libre: boolean }][]
      )
        .filter(([_, cfg]) => cfg.habilitada)
        .map(([act, cfg]) => ({
          actividad: act,
          veces_por_semana: cfg.pase_libre ? null : cfg.veces_por_semana,
          pase_libre: cfg.pase_libre,
        }));

      // Preparar clases fijas asignadas
      const clasesFijasAsignadas = horariosDisponibles.filter((h) =>
        clasesFijasSeleccionadas.includes(h.id),
      );

      // Persistir sexo/peso, actividades, clases fijas y cobro inicial (G12)
      const montoNum = montoSuscripcion.trim() ? parseFloat(montoSuscripcion.trim()) : 0;
      const datosPostAlta: DatosPostAlta = {
        alumnoId: data.alumno_id,
        alumnoNombre: nombreLimpio || emailLimpio,
        alumnoEmail: emailLimpio,
        alumnoTelefono: telefono.trim() || null,
        sexo,
        pesoNum,
        actividades: actividadesConfiguradas,
        clasesFijas: clasesFijasAsignadas,
        monto: montoNum,
        pagado: pagoInicialRealizado,
        medioPago: medioPagoInicial,
        nota: notaPagoInicial.trim() || null,
        planId: esUuid(planSugerido.plan?.id) ? planSugerido.plan!.id : null,
        planNombre: planSugerido.plan?.nombre ?? null,
      };
      const resultado: ResultadoPostAlta = data.alumno_id
        ? await persistirDatosPostAlta(supabase, datosPostAlta)
        : {
            advertencias: [
              "No recibimos el identificador del alumno: completá actividades, clases fijas y cobro desde su ficha.",
            ],
            actividadesGuardadas: false,
            clasesFijasGuardadas: [],
            cobroRegistrado: false,
          };

      setAlta(
        aplicarResultadoPostAlta(
          { ...data, sexo, peso_corporal_kg: pesoNum && !isNaN(pesoNum) ? pesoNum : null },
          datosPostAlta,
          resultado,
        ),
      );
      await onInvited();
    } catch {
      setError("No pudimos conectar con el servidor. Revisá tu conexión e intentá otra vez.");
    } finally {
      submittingRef.current = false;
      setLoading(false);
    }
  };

  const handleCopiar = async () => {
    if (!alta) return;
    const texto = `Email: ${alta.email}\nContraseña temporal: ${alta.password_temporal}`;
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard) {
        await navigator.clipboard.writeText(texto);
        setCopiado(true);
        window.setTimeout(() => setCopiado(false), 2500);
      }
    } catch {
      setError("No pudimos copiar al portapapeles. Copiá las credenciales manualmente.");
    }
  };

  const whatsappHref = alta
    ? (() => {
        const digits = telefono.replace(/\D/g, "");
        const text = encodeURIComponent(
          mensajeWhatsApp(alta, nombreLimpio, alta.actividades || [], alta.clases_fijas || []),
        );
        return digits ? `https://wa.me/${digits}?text=${text}` : `https://wa.me/?text=${text}`;
      })()
    : "#";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="alta-alumno-modal-title"
      data-testid="alta-alumno-dialog"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-4"
    >
      <div
        data-testid="alta-alumno-sheet"
        className="flex w-full max-w-xl max-h-[92dvh] flex-col overflow-hidden rounded-t-3xl border-t border-x border-border bg-card text-card-foreground shadow-2xl sm:rounded-xl sm:border"
      >
        {/* Handle móvil para bottom sheet */}
        <div
          aria-hidden="true"
          data-testid="alta-sheet-handle"
          className="mx-auto mt-2.5 mb-0.5 h-1.5 w-10 shrink-0 rounded-full bg-input sm:hidden"
        />

        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-border p-4 sm:p-5 shrink-0">
          <div>
            <h2
              id="alta-alumno-modal-title"
              className="flex items-center gap-2 text-lg font-bold tracking-tight text-foreground"
            >
              <UserPlus className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" /> Alta de alumno
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {alta
                ? "Cuenta creada con acceso inmediato. Compartí las credenciales."
                : "Creá la cuenta al instante, configurá actividades y vinculá sus clases fijas."}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleClose}
            aria-label="Cerrar alta de alumno"
            className="min-h-12 min-w-12 sm:min-h-11 sm:min-w-11 text-xs touch-manipulation select-none"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>

        {alta ? (
          /* Tarjeta de contingencia y resumen */
          <>
            <AltaExitosaResumen alta={alta}>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 pt-1">
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleCopiar}
                  className="min-h-12 gap-1.5 text-xs touch-manipulation select-none"
                  data-testid="alta-alumno-copiar"
                >
                  {copiado ? (
                    <>
                      <Check className="h-4 w-4" aria-hidden="true" />
                      Credenciales copiadas
                    </>
                  ) : (
                    <>
                      <Copy className="h-4 w-4" aria-hidden="true" />
                      Copiar credenciales
                    </>
                  )}
                </Button>
                <a
                  href={whatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="alta-alumno-whatsapp"
                  className="inline-flex min-h-12 items-center justify-center gap-1.5 rounded-xl bg-[#25D366] px-4 text-xs font-bold text-white transition-all hover:bg-[#1da851] active:scale-[0.98] touch-manipulation select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                >
                  <MessageSquare className="h-4 w-4" aria-hidden="true" />
                  Enviar por WhatsApp
                </a>
              </div>

              {error && (
                <div
                  role="alert"
                  className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive"
                >
                  {error}
                </div>
              )}
            </AltaExitosaResumen>

            <div className="shrink-0 flex items-center justify-end gap-2 border-t border-border bg-card/95 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] sm:px-5 sm:py-3.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={reset}
                className="min-h-12 sm:min-h-11 text-xs touch-manipulation select-none"
              >
                Dar de alta a otro
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={handleClose}
                className="min-h-12 sm:min-h-11 text-xs touch-manipulation select-none"
              >
                Listo
              </Button>
            </div>
          </>
        ) : (
          /* Formulario de alta completa con actividades, frecuencia y clases fijas */
          <form onSubmit={handleSubmit} className="flex flex-1 min-h-0 flex-col overflow-hidden" noValidate>
            <div
              data-testid="alta-modal-body"
              className="flex-1 min-h-0 overflow-y-auto overscroll-contain space-y-4 p-4 pb-6 sm:p-5"
            >
            {/* 1. Datos personales */}
            <div className="space-y-3">
              <div className="space-y-1.5">
                <label htmlFor="alta-email" className="block text-xs font-semibold text-foreground">
                  Email <span className="text-destructive">*</span>
                </label>
                <input
                  ref={emailInputRef}
                  id="alta-email"
                  name="email"
                  data-testid="alta-email"
                  type="email"
                  inputMode="email"
                  autoCapitalize="none"
                  autoCorrect="off"
                  required
                  autoFocus
                  value={email}
                  onChange={(ev) => setEmail(ev.target.value)}
                  placeholder="alumno@email.com"
                  className="min-h-12 w-full rounded-xl border border-input bg-background px-3.5 text-base sm:text-sm text-foreground placeholder:text-muted-foreground shadow-xs focus:outline-none focus:ring-2 focus:ring-primary"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label htmlFor="alta-nombre" className="block text-xs font-semibold text-foreground">
                    Nombre completo <span className="font-normal text-muted-foreground">(opcional)</span>
                  </label>
                  <input
                    id="alta-nombre"
                    name="nombre_completo"
                    data-testid="alta-nombre"
                    type="text"
                    value={nombreCompleto}
                    onChange={(ev) => setNombreCompleto(ev.target.value)}
                    placeholder="Ej. Juan Pérez"
                    className="min-h-12 w-full rounded-xl border border-input bg-background px-3.5 text-base sm:text-sm text-foreground placeholder:text-muted-foreground shadow-xs focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="alta-telefono" className="block text-xs font-semibold text-foreground">
                    Teléfono <span className="font-normal text-muted-foreground">(opcional, para WhatsApp)</span>
                  </label>
                  <input
                    id="alta-telefono"
                    name="telefono"
                    data-testid="alta-telefono"
                    type="tel"
                    inputMode="tel"
                    value={telefono}
                    onChange={(ev) => setTelefono(ev.target.value)}
                    placeholder="+54 9 11 ..."
                    className="min-h-12 w-full rounded-xl border border-input bg-background px-3.5 text-base sm:text-sm text-foreground placeholder:text-muted-foreground shadow-xs focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </div>
              </div>

              {/* Sexo Biológico y Peso Corporal Aproximado */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label htmlFor="alta-sexo" className="block text-xs font-semibold text-foreground">
                    Sexo Biológico <span className="text-destructive">*</span>
                  </label>
                  <select
                    id="alta-sexo"
                    name="sexo"
                    data-testid="alta-sexo"
                    required
                    value={sexo}
                    onChange={(ev) => setSexo(ev.target.value as "F" | "M")}
                    className="min-h-12 w-full rounded-xl border border-input bg-background px-3.5 text-base sm:text-sm text-foreground shadow-xs focus:outline-none focus:ring-2 focus:ring-primary"
                  >
                    <option value="F">Femenino</option>
                    <option value="M">Masculino</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="alta-peso" className="block text-xs font-semibold text-foreground">
                    Peso Corporal Aproximado (kg)
                  </label>
                  <input
                    id="alta-peso"
                    name="peso_corporal_kg"
                    data-testid="alta-peso"
                    type="number"
                    inputMode="decimal"
                    step="0.1"
                    min="20"
                    max="300"
                    value={pesoCorporalKg}
                    onChange={(ev) => setPesoCorporalKg(ev.target.value)}
                    placeholder="Ej. 65"
                    className="min-h-12 w-full rounded-xl border border-input bg-background px-3.5 text-base sm:text-sm text-foreground placeholder:text-muted-foreground shadow-xs focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </div>
              </div>
            </div>

            {/* 2. Actividades y frecuencia semanal */}
            <div className="space-y-2.5 pt-2 border-t border-border">
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-1.5">
                  <Target className="h-4 w-4 text-primary" aria-hidden="true" /> Actividades y Frecuencia Semanal
                </h3>
                <p className="text-[11px] text-muted-foreground">
                  Elegí las disciplinas que realizará el alumno y definí su frecuencia o pase libre.
                </p>
              </div>

              <div className="space-y-2">
                {/* Funcional */}
                <div
                  className={`rounded-xl border p-3 transition-colors ${
                    actividades.FUNCIONAL.habilitada
                      ? "border-primary/50 bg-primary/5"
                      : "border-border bg-background opacity-75"
                  }`}
                  data-testid="card-actividad-FUNCIONAL"
                >
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="actividad-funcional"
                      className="flex items-center gap-2 text-xs font-bold text-foreground cursor-pointer"
                    >
                      <input
                        id="actividad-funcional"
                        type="checkbox"
                        checked={actividades.FUNCIONAL.habilitada}
                        onChange={() => toggleActividad("FUNCIONAL")}
                        className="h-4 w-4 rounded border-input text-primary focus:ring-primary"
                        data-testid="alta-actividad-FUNCIONAL"
                      />
                      <span className="inline-flex items-center gap-1.5">
                        <Dumbbell className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                        Funcional
                      </span>
                    </label>
                    {actividades.FUNCIONAL.habilitada && (
                      <span className="text-[11px] font-semibold text-primary">
                        {actividades.FUNCIONAL.pase_libre
                          ? "Pase libre"
                          : `${actividades.FUNCIONAL.veces_por_semana}x/semana`}
                      </span>
                    )}
                  </div>

                  {actividades.FUNCIONAL.habilitada && (
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5 pt-2 border-t border-border/50">
                      <Button
                        type="button"
                        size="sm"
                        variant={actividades.FUNCIONAL.pase_libre ? "default" : "outline"}
                        onClick={() => setFrecuenciaPaseLibre("FUNCIONAL", !actividades.FUNCIONAL.pase_libre)}
                        className="min-h-10 gap-1 text-xs px-2.5 touch-manipulation select-none"
                        data-testid="alta-frecuencia-paselibre-FUNCIONAL"
                      >
                        {actividades.FUNCIONAL.pase_libre && (
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        Pase libre
                      </Button>
                      <span className="text-[11px] text-muted-foreground px-1">o</span>
                      {[1, 2, 3, 4, 5, 6].map((veces) => (
                        <Button
                          key={veces}
                          type="button"
                          size="sm"
                          variant={
                            !actividades.FUNCIONAL.pase_libre &&
                            actividades.FUNCIONAL.veces_por_semana === veces
                              ? "default"
                              : "outline"
                          }
                          onClick={() => setFrecuenciaVeces("FUNCIONAL", veces)}
                          className="min-h-10 min-w-9 text-xs px-2 touch-manipulation select-none"
                          data-testid={`alta-frecuencia-veces-FUNCIONAL-${veces}`}
                        >
                          {veces}x
                        </Button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Boxeo */}
                <div
                  className={`rounded-xl border p-3 transition-colors ${
                    actividades.BOXEO.habilitada
                      ? "border-primary/50 bg-primary/5"
                      : "border-border bg-background opacity-75"
                  }`}
                  data-testid="card-actividad-BOXEO"
                >
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="actividad-boxeo"
                      className="flex items-center gap-2 text-xs font-bold text-foreground cursor-pointer"
                    >
                      <input
                        id="actividad-boxeo"
                        type="checkbox"
                        checked={actividades.BOXEO.habilitada}
                        onChange={() => toggleActividad("BOXEO")}
                        className="h-4 w-4 rounded border-input text-primary focus:ring-primary"
                        data-testid="alta-actividad-BOXEO"
                      />
                      <span className="inline-flex items-center gap-1.5">
                        <Flame className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                        Boxeo
                      </span>
                    </label>
                    {actividades.BOXEO.habilitada && (
                      <span className="text-[11px] font-semibold text-primary">
                        {actividades.BOXEO.pase_libre
                          ? "Pase libre"
                          : `${actividades.BOXEO.veces_por_semana}x/semana`}
                      </span>
                    )}
                  </div>

                  {actividades.BOXEO.habilitada && (
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5 pt-2 border-t border-border/50">
                      <Button
                        type="button"
                        size="sm"
                        variant={actividades.BOXEO.pase_libre ? "default" : "outline"}
                        onClick={() => setFrecuenciaPaseLibre("BOXEO", !actividades.BOXEO.pase_libre)}
                        className="min-h-10 gap-1 text-xs px-2.5 touch-manipulation select-none"
                        data-testid="alta-frecuencia-paselibre-BOXEO"
                      >
                        {actividades.BOXEO.pase_libre && (
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        Pase libre
                      </Button>
                      <span className="text-[11px] text-muted-foreground px-1">o</span>
                      {[1, 2, 3, 4, 5].map((veces) => (
                        <Button
                          key={veces}
                          type="button"
                          size="sm"
                          variant={
                            !actividades.BOXEO.pase_libre &&
                            actividades.BOXEO.veces_por_semana === veces
                              ? "default"
                              : "outline"
                          }
                          onClick={() => setFrecuenciaVeces("BOXEO", veces)}
                          className="min-h-10 min-w-9 text-xs px-2 touch-manipulation select-none"
                          data-testid={`alta-frecuencia-veces-BOXEO-${veces}`}
                        >
                          {veces}x
                        </Button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Rutinas Online */}
                <div
                  className={`rounded-xl border p-3 transition-colors ${
                    actividades.RUTINAS.habilitada
                      ? "border-primary/50 bg-primary/5"
                      : "border-border bg-background opacity-75"
                  }`}
                  data-testid="card-actividad-RUTINAS"
                >
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="actividad-rutinas"
                      className="flex items-center gap-2 text-xs font-bold text-foreground cursor-pointer"
                    >
                      <input
                        id="actividad-rutinas"
                        type="checkbox"
                        checked={actividades.RUTINAS.habilitada}
                        onChange={() => toggleActividad("RUTINAS")}
                        className="h-4 w-4 rounded border-input text-primary focus:ring-primary"
                        data-testid="alta-actividad-RUTINAS"
                      />
                      <span className="inline-flex items-center gap-1.5">
                        <Smartphone className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                        Rutinas Online
                      </span>
                    </label>
                    {actividades.RUTINAS.habilitada && (
                      <span className="text-[11px] font-semibold text-primary">
                        {actividades.RUTINAS.pase_libre
                          ? "Pase libre"
                          : `${actividades.RUTINAS.veces_por_semana}x/semana`}
                      </span>
                    )}
                  </div>

                  {actividades.RUTINAS.habilitada && (
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5 pt-2 border-t border-border/50">
                      <Button
                        type="button"
                        size="sm"
                        variant={actividades.RUTINAS.pase_libre ? "default" : "outline"}
                        onClick={() => setFrecuenciaPaseLibre("RUTINAS", !actividades.RUTINAS.pase_libre)}
                        className="min-h-10 gap-1 text-xs px-2.5 touch-manipulation select-none"
                        data-testid="alta-frecuencia-paselibre-RUTINAS"
                      >
                        {actividades.RUTINAS.pase_libre && (
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        Pase libre
                      </Button>
                      <span className="text-[11px] text-muted-foreground px-1">o</span>
                      {[1, 2, 3, 4, 5, 6, 7].map((veces) => (
                        <Button
                          key={veces}
                          type="button"
                          size="sm"
                          variant={
                            !actividades.RUTINAS.pase_libre &&
                            actividades.RUTINAS.veces_por_semana === veces
                              ? "default"
                              : "outline"
                          }
                          onClick={() => setFrecuenciaVeces("RUTINAS", veces)}
                          className="min-h-10 min-w-9 text-xs px-2 touch-manipulation select-none"
                          data-testid={`alta-frecuencia-veces-RUTINAS-${veces}`}
                        >
                          {veces}x
                        </Button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* 3. Clases Fijas Semanales */}
            {horariosFiltrados.length > 0 && (
              <div className="space-y-2.5 pt-2 border-t border-border">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-1.5">
                      <Calendar className="h-4 w-4 text-primary" aria-hidden="true" /> Clases Fijas Semanales
                    </h3>
                    <p className="text-[11px] text-muted-foreground">
                      Vinculá las clases recurrentes que el alumno tendrá fijas con acceso inmediato.
                    </p>
                  </div>
                  <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-secondary text-foreground">
                    {clasesFijasSeleccionadas.length} seleccionada(s)
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto overscroll-contain pr-1">
                  {horariosFiltrados.map((h) => {
                    const isSelected = clasesFijasSeleccionadas.includes(h.id);
                    return (
                      <button
                        key={h.id}
                        type="button"
                        onClick={() => toggleClaseFija(h.id)}
                        className={`flex min-h-12 sm:min-h-11 items-center justify-between rounded-xl border px-3 py-2 text-left text-xs transition-all active:scale-[0.98] touch-manipulation select-none ${
                          isSelected
                            ? "border-primary bg-primary/10 text-primary font-bold shadow-xs"
                            : "border-border bg-background text-foreground hover:bg-secondary/40"
                        }`}
                        data-testid={`alta-clase-fija-${h.id}`}
                      >
                        <div className="flex items-center gap-2">
                          {isSelected ? (
                            <CheckSquare className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                          ) : (
                            <Square className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                          )}
                          <div>
                            <p className="font-semibold leading-tight">
                              {h.dia_nombre} {h.hora_inicio} hs
                            </p>
                            <p className="text-[10px] text-muted-foreground uppercase">
                              {h.actividad === "FUNCIONAL" ? "Funcional" : "Boxeo"}
                            </p>
                          </div>
                        </div>
                        {isSelected && (
                          <span className="text-[10px] font-bold text-primary uppercase">
                            Fija
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 4. Cobro Inicial & Suscripción (GOZS-351) */}
            <div className="space-y-3 pt-2 border-t border-border" data-testid="seccion-cobro-inicial">
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-1.5">
                  <CreditCard className="h-4 w-4 text-primary" aria-hidden="true" /> Cobro Inicial & Suscripción
                </h3>
                <p className="text-[11px] text-muted-foreground">
                  Definí el arancel de suscripción y si el alumno ingresa con su cuota liquidada o pendiente.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label htmlFor="alta-monto-suscripcion" className="block text-xs font-semibold text-foreground">
                    Arancel mensual / Suscripción ($) <span className="text-destructive" aria-hidden="true">*</span>
                  </label>
                  <input
                    ref={montoInputRef}
                    id="alta-monto-suscripcion"
                    name="monto_suscripcion"
                    data-testid="alta-monto-suscripcion"
                    type="number"
                    inputMode="numeric"
                    enterKeyHint="done"
                    min="0"
                    step="100"
                    required
                    aria-required="true"
                    aria-invalid={!montoValido}
                    aria-describedby={!montoValido ? "alta-monto-suscripcion-ayuda" : undefined}
                    value={montoSuscripcion}
                    onChange={(ev) => {
                      setMontoEditadoManual(true);
                      setMontoSuscripcion(ev.target.value);
                    }}
                    placeholder="Ingresá un monto"
                    className={`min-h-12 w-full rounded-xl border bg-background px-3.5 text-base sm:text-sm font-mono tabular-nums text-foreground placeholder:text-muted-foreground shadow-xs focus:outline-none focus:ring-2 focus:ring-primary ${
                      !montoValido ? "border-amber-500/60" : "border-input"
                    }`}
                  />
                  <div className="flex flex-wrap gap-1.5 pt-0.5" data-testid="alta-monto-chips">
                    {CHIPS_ARANCEL_RAPIDO.map((chip) => {
                      const activo = montoSuscripcion.trim() === chip.valor;
                      return (
                        <button
                          key={chip.valor}
                          type="button"
                          data-testid={chip.testId}
                          aria-pressed={activo}
                          onClick={() => {
                            setMontoEditadoManual(true);
                            setMontoSuscripcion(chip.valor);
                          }}
                          className={`min-h-10 sm:min-h-8 rounded-full border px-3 py-1.5 font-mono text-xs font-semibold transition-all cursor-pointer touch-manipulation select-none active:scale-[0.97] ${
                            activo
                              ? "border-primary bg-primary/10 text-primary"
                              : "border-border bg-secondary text-foreground hover:border-primary/60"
                          }`}
                        >
                          {chip.etiqueta}
                        </button>
                      );
                    })}
                  </div>
                  {!montoValido && (
                    <p
                      id="alta-monto-suscripcion-ayuda"
                      data-testid="alta-monto-obligatorio-hint"
                      className="text-[11px] font-medium text-amber-600 dark:text-amber-400"
                    >
                      El arancel es obligatorio para habilitar Dar de alta (ingresá 0 si es sin cargo/becado).
                    </p>
                  )}
                  {planSugerido.precio !== null && (
                    <p className="text-[11px] text-muted-foreground">
                      Estándar sugerido: ${planSugerido.precio.toLocaleString("es-AR")} (editable)
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="alta-estado-pago" className="block text-xs font-semibold text-foreground">
                    Estado de cuota inicial
                  </label>
                  <div className="grid grid-cols-2 gap-1 rounded-xl border border-input bg-secondary/30 p-1 items-center">
                    <button
                      type="button"
                      data-testid="alta-pago-pendiente"
                      aria-pressed={!pagoInicialRealizado}
                      onClick={() => setPagoInicialRealizado(false)}
                      className={`min-h-12 sm:min-h-10 rounded-lg px-2 text-xs font-bold transition-all cursor-pointer touch-manipulation select-none active:scale-[0.97] ${
                        !pagoInicialRealizado
                          ? "bg-amber-500 text-white shadow-xs"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      Pendiente de cobro
                    </button>
                    <button
                      type="button"
                      data-testid="alta-pago-realizado"
                      aria-pressed={pagoInicialRealizado}
                      onClick={() => setPagoInicialRealizado(true)}
                      className={`min-h-12 sm:min-h-10 rounded-lg px-2 text-xs font-bold transition-all cursor-pointer touch-manipulation select-none active:scale-[0.97] ${
                        pagoInicialRealizado
                          ? "bg-emerald-600 text-white shadow-xs"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      Pagó<span className="sr-only"> Liquidado</span>
                    </button>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label htmlFor="alta-medio-pago" className="block text-xs font-semibold text-foreground">
                    Medio de pago
                  </label>
                  <select
                    id="alta-medio-pago"
                    name="medio_pago"
                    data-testid="alta-medio-pago"
                    value={medioPagoInicial}
                    onChange={(ev) => setMedioPagoInicial(ev.target.value as "TRANSFERENCIA" | "EFECTIVO")}
                    className="min-h-12 w-full rounded-xl border border-input bg-background px-3.5 text-base sm:text-sm text-foreground shadow-xs focus:outline-none focus:ring-2 focus:ring-primary"
                  >
                    <option value="TRANSFERENCIA">Transferencia Bancaria</option>
                    <option value="EFECTIVO">Efectivo</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="alta-nota-pago" className="block text-xs font-semibold text-foreground">
                    Nota o acuerdo de pago <span className="font-normal text-muted-foreground">(opcional)</span>
                  </label>
                  <input
                    id="alta-nota-pago"
                    name="nota_pago"
                    data-testid="alta-nota-pago"
                    type="text"
                    value={notaPagoInicial}
                    onChange={(ev) => setNotaPagoInicial(ev.target.value)}
                    placeholder="Ej. Promoción inicio / Pagó en recepción"
                    className="min-h-12 w-full rounded-xl border border-input bg-background px-3.5 text-base sm:text-sm text-foreground placeholder:text-muted-foreground shadow-xs focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </div>
              </div>
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive"
              >
                {error}
              </div>
            )}
            </div>

            {/* Footer sticky fuera del scroll con safe-area y aviso accionable */}
            <div
              data-testid="alta-modal-footer"
              className="shrink-0 space-y-2.5 border-t border-border bg-card/95 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] sm:px-5 sm:py-3.5"
            >
              {primerCampoFaltante && (
                <button
                  type="button"
                  data-testid="alta-footer-faltantes-btn"
                  data-target-field={primerCampoFaltante.id}
                  onClick={() => enfocarCampoFaltante(primerCampoFaltante.id)}
                  className="flex min-h-11 w-full items-center gap-2 rounded-xl border border-warning-soft-border bg-warning-soft px-3 py-2 text-left text-xs font-semibold text-warning-soft-foreground transition-all cursor-pointer touch-manipulation select-none active:scale-[0.98]"
                >
                  <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    Falta completar:{" "}
                    <strong>{camposFaltantes.map((c) => c.label).join(", ")}</strong>
                  </span>
                </button>
              )}
              <div className="flex items-center justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleClose}
                  className="min-h-12 sm:min-h-11 text-xs touch-manipulation select-none"
                >
                  Cancelar
                </Button>
                <Button
                  type="submit"
                  disabled={loading || !esValido || !montoValido}
                  className="min-h-12 gap-1.5 text-xs touch-manipulation select-none"
                  data-testid="invite-student-submit"
                >
                  <Check className="h-4 w-4" aria-hidden="true" />
                  {loading ? "Dando de alta..." : "Dar de alta"}
                </Button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
