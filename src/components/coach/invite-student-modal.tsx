"use client";

import * as React from "react";
import { ViewTransition, addTransitionType } from "react";
import { FunctionsHttpError } from "@supabase/supabase-js";
import {
  AlertTriangle,
  Calendar,
  Check,
  Copy,
  CreditCard,
  Dumbbell,
  Flame,
  Smartphone,
  Target,
  Timer,
  UserPlus,
  WhatsApp,
  X,
} from "@/components/ui/icons";
import { createClient } from "@/lib/supabase/browser";
import { useCerrarConAtras } from "@/components/athlete/use-cerrar-con-atras";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Chip, ChipButton } from "@/components/ui/chip";
import { CopyField } from "@/components/ui/copy-field";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";
import { OptionCard, OptionCardGroup } from "@/components/ui/option-card";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Stepper, type StepStatus } from "@/components/ui/stepper";
import { StatusBadge } from "@/components/ui/status-badge";
import { StudioButton, StudioTabs } from "@/components/coach/glass";
import { useClasesStore } from "@/store/use-clases-store";
import { useCobrosStore } from "@/store/use-cobros-store";
import { asignarSuscripcionYCobro } from "@/services/cobros-service";
import { listarHorariosActivos, type HorarioFijo } from "@/services/clases-fijas-service";
import { esUuid } from "@/lib/athlete/uuid";
import { reportarErrorApp } from "@/lib/reportar-error-app";
import { cerrarPorSesionVencida, esSesionVencida, MENSAJE_SESION_VENCIDA } from "@/lib/sesion-vencida";
import { getHoyFechaString } from "@/lib/planes";
import { sugerirPlanActividad } from "@/lib/plan-sugerido";
import { cupoMensualPorFrecuencia, detalleFrecuenciaActividad } from "@/lib/alumno-actividades";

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

const DIAS_SEMANA = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];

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

export interface InviteStudentModalProps {
  isOpen: boolean;
  onClose: () => void;
  /**
   * Se invoca tras un alta exitosa (201) para recargar la lista de alumnos del entrenador. Recibe el id del alumno
   * creado (si la función lo devolvió) para que la lista marque la fila nueva (M11, GOZS-1379 fila 19).
   */
  onInvited: (alumnoId?: string) => void | Promise<void>;
  /** Horarios para clases fijas; sin este prop se leen las clases semanales activas de la agenda. */
  horariosDisponibles?: HorarioClaseDisponible[];
  /** GOZS-1412: solo el ADMIN puede elegir el rol «Entrenador auxiliar» (la Edge Function lo revalida). */
  puedeAltaAuxiliar?: boolean;
  /**
   * GOZS-1575: el usuario puede registrar cobros (`puedeVerFinanzas`: ADMIN o ENTRENADOR con
   * `acceso_financiero`). Sin permiso, el alta no ofrece el cobro inicial ni llama a la RPC de cobro.
   */
  puedeRegistrarCobro?: boolean;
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
      return MENSAJE_SESION_VENCIDA;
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
          : "Rutinas online";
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

/** Datos secundarios que se persisten después de crear la cuenta en Auth (G12). */
export interface DatosPostAlta {
  alumnoId: string;
  alumnoNombre: string;
  alumnoEmail: string;
  alumnoTelefono: string | null;
  sexo?: "F" | "M";
  pesoNum?: number;
  /** GOZS-1495: el coach pide el cuestionario inicial (obligatorio en la Athlete App). */
  cuestionarioRequerido?: boolean;
  actividades: ActividadConfiguracion[];
  clasesFijas: HorarioClaseDisponible[];
  monto: number;
  pagado: boolean;
  medioPago: "TRANSFERENCIA" | "EFECTIVO";
  nota: string | null;
  /** GOZS-1493: fecha del pago (`YYYY-MM-DD`); el ciclo y su vencimiento arrancan ese día. */
  fechaPago?: string | null;
  planId: string | null;
  planNombre: string | null;
  /** GOZS-1575: false si el usuario no tiene acceso financiero; se omite el paso de cobro inicial. */
  registrarCobro?: boolean;
  /**
   * GOZS-1584: una suscripción por actividad (sin combos). Si viene, reemplaza la suscripción única
   * armada con `monto`/`planId`/`planNombre`.
   */
  suscripciones?: SuscripcionAlta[];
  /**
   * GOZS-1584: beca. La suscripción queda por el arancel del plan (`precio_pactado`) y solo la primera
   * cuota se bonifica al 100 % (cobro $0 liquidado con nota "Beca"); las siguientes se cobran normal.
   */
  beca?: boolean;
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

  // 1. Sexo, peso corporal y pedido de cuestionario en perfiles
  const perfilUpdate: { sexo?: "F" | "M"; peso_corporal_kg?: number; cuestionario_requerido?: boolean } = {};
  const { sexo, pesoNum } = d;
  if (sexo === "F" || sexo === "M") perfilUpdate.sexo = sexo;
  if (pesoNum && !isNaN(pesoNum) && pesoNum > 0) perfilUpdate.peso_corporal_kg = pesoNum;
  if (d.cuestionarioRequerido) perfilUpdate.cuestionario_requerido = true;
  if (Object.keys(perfilUpdate).length > 0) {
    try {
      const { error } = await supabase.from("perfiles" as any).update(perfilUpdate as any).eq("id", d.alumnoId);
      if (error) throw error;
    } catch (e) {
      fallo(
        "perfil",
        d.cuestionarioRequerido
          ? "No pudimos guardar el sexo/peso ni el pedido del cuestionario inicial en el perfil."
          : "No pudimos guardar el sexo/peso en el perfil.",
        e,
      );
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
          sin_dias_fijos: Boolean(a.sin_dias_fijos),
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
  if (d.registrarCobro !== false && d.suscripciones && esUuid(d.alumnoId)) {
    // GOZS-1584: una suscripción por actividad. `esAdicional` evita que la segunda pause la primera
    // o borre las actividades ya guardadas en el paso 2.
    const fallidas: string[] = [];
    let errorSuscripcion: unknown = null;
    for (const s of d.suscripciones) {
      try {
        const res = await asignarSuscripcionYCobro(
          {
            alumnoId: d.alumnoId,
            planId: s.planId,
            actividad: s.actividad,
            monto: d.beca ? 0 : s.monto,
            pagado: d.beca ? true : d.pagado,
            medioPago: d.beca ? "OTRO" : d.medioPago,
            esAdicional: true,
            concepto: s.planNombre ?? nombreActividad(s.actividad),
            nota: d.beca ? notaBeca(d.nota) : d.nota,
            vecesPorSemana: s.vecesPorSemana,
            paseLibre: s.paseLibre,
            fechaPago: d.fechaPago ?? null,
          },
          supabase,
        );
        cobroRegistrado = true;
        if (d.beca && s.monto > 0) {
          // La cuota bonificada no cambia el precio de la suscripción: las siguientes salen de precio_pactado.
          const { error } = await supabase
            .from("contrataciones")
            .update({ precio_pactado: s.monto })
            .eq("id", res.contratacion_id);
          if (error) {
            fallo(
              "beca_precio_pactado",
              `${nombreActividad(s.actividad)}: la beca quedó registrada, pero no pudimos fijar el arancel de las cuotas siguientes.`,
              error,
            );
          }
        }
      } catch (e) {
        fallidas.push(nombreActividad(s.actividad));
        errorSuscripcion = e;
      }
    }
    if (fallidas.length > 0) {
      fallo("cobro_inicial", `No pudimos registrar la suscripción de ${fallidas.join(", ")}.`, errorSuscripcion);
    }
    if (cobroRegistrado) {
      try {
        await useCobrosStore.getState().cargarCobros();
      } catch (cacheErr) {
        console.warn("Aviso al refrescar cobros tras el alta:", cacheErr);
      }
    }
  } else if (d.registrarCobro !== false && d.monto >= 0 && (d.monto > 0 || d.actividades.length > 0)) {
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
            fechaPago: d.fechaPago ?? null,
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

/** Resumen del alta exitosa: credenciales, avisos de persistencia parcial y lo confirmado (K49 · resultado). */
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
    <div className="s-resultado" data-testid="alta-alumno-success">
      <Alert
        variant="success"
        role="status"
        icon={<Check className="s-ic s-ic-16" aria-hidden="true" />}
        className="w-full text-left"
      >
        {mensaje}
      </Alert>

      {/* Credenciales temporales */}
      <div className="s-bloque grid gap-3">
        <div className="grid gap-1">
          <p className="s-t-label text-subtle-foreground">Email</p>
          <CopyField value={alta.email} copyLabel="Copiar email" data-testid="alta-copiar-email" />
        </div>
        <div className="grid gap-1">
          <p className="s-t-label text-subtle-foreground">Contraseña temporal</p>
          <CopyField
            value={alta.password_temporal}
            copyLabel="Copiar contraseña temporal"
            data-testid="alta-copiar-password"
          />
        </div>
      </div>

      {/* Persistencia parcial (G12): la cuenta existe, pero algunos datos no se guardaron */}
      {advertencias.length > 0 && (
        <Alert
          variant="warning"
          data-testid="alta-alumno-advertencias"
          icon={<AlertTriangle className="s-ic s-ic-16" aria-hidden="true" />}
          className="w-full text-left"
        >
          <p className="s-t-strong">La cuenta se creó, pero quedaron datos sin guardar:</p>
          <ul className="list-disc space-y-1 pl-4">
            {advertencias.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
          <p>Podés completarlos desde la ficha del alumno.</p>
        </Alert>
      )}

      {/* Resumen de Actividades Configuradas */}
      {alta.actividades && alta.actividades.length > 0 && (
        <div className="s-bloque grid gap-2" data-testid="alta-success-actividades">
          <p className="s-t-label text-subtle-foreground">Actividades habilitadas</p>
          <div className="flex flex-wrap gap-2">
            {alta.actividades.map((a) => (
              <Chip
                key={a.actividad}
                variant="neutral"
                icon={
                  a.actividad === "FUNCIONAL" ? (
                    <Dumbbell className="s-ic s-ic-16" aria-hidden="true" />
                  ) : a.actividad === "BOXEO" ? (
                    <Flame className="s-ic s-ic-16" aria-hidden="true" />
                  ) : (
                    <Smartphone className="s-ic s-ic-16" aria-hidden="true" />
                  )
                }
              >
                {a.actividad === "FUNCIONAL"
                  ? "Funcional"
                  : a.actividad === "BOXEO"
                  ? "Boxeo"
                  : "Rutinas online"}
                {" · "}
                {detalleFrecuenciaActividad(a, "x/sem")}
              </Chip>
            ))}
          </div>
        </div>
      )}

      {/* Resumen de Clases Fijas Asignadas */}
      {alta.clases_fijas && alta.clases_fijas.length > 0 && (
        <div className="s-bloque grid gap-2" data-testid="alta-success-clases-fijas">
          <p className="s-t-label text-subtle-foreground">Clases fijas vinculadas</p>
          <div className="flex flex-wrap gap-2">
            {alta.clases_fijas.map((cf) => (
              <Chip key={cf.id} variant="neutral">
                {cf.dia_nombre} {cf.hora_inicio} hs · {cf.actividad === "FUNCIONAL" ? "Funcional" : "Boxeo"}
              </Chip>
            ))}
          </div>
        </div>
      )}

      {/* Resumen de Cobro Inicial (GOZS-351) */}
      {alta.cobro_inicial && (
        <div className="s-bloque grid gap-2" data-testid="alta-success-cobro">
          <p className="s-t-label text-subtle-foreground">Cobro inicial registrado</p>
          <div className="flex items-center justify-between gap-2">
            <p className="s-t-num-lg text-foreground">
              ${alta.cobro_inicial.monto.toLocaleString("es-AR")}
              <span className="s-t-sec text-muted-foreground">
                {" "}· {alta.cobro_inicial.medio_pago === "EFECTIVO" ? "Efectivo" : "Transferencia"}
              </span>
            </p>
            {alta.cobro_inicial.pagado ? (
              <StatusBadge
                variant="success"
                icon={<Check className="s-ic s-ic-16" aria-hidden="true" />}
              >
                Liquidado
              </StatusBadge>
            ) : (
              <StatusBadge
                variant="warning"
                icon={<Timer className="s-ic s-ic-16" aria-hidden="true" />}
              >
                Pendiente
              </StatusBadge>
            )}
          </div>
          {alta.cobro_inicial.nota && (
            <p className="s-t-sec text-muted-foreground">
              &quot;{alta.cobro_inicial.nota}&quot;
            </p>
          )}
        </div>
      )}

      {children}
    </div>
  );
}

type ConfigActividadAlta = { habilitada: boolean; veces_por_semana: number; pase_libre: boolean; sin_dias_fijos: boolean };

/** Actividades del alta: datos de presentación; los `data-testid` son los de siempre. */
const ACTIVIDADES_ALTA = [
  {
    tipo: "FUNCIONAL",
    nombre: "Funcional",
    Icono: Dumbbell,
    maxVeces: 6,
    testId: "alta-actividad-FUNCIONAL",
    cardTestId: "card-actividad-FUNCIONAL",
    paseLibreTestId: "alta-frecuencia-paselibre-FUNCIONAL",
    vecesTestId: "alta-frecuencia-veces-FUNCIONAL-",
  },
  {
    tipo: "BOXEO",
    nombre: "Boxeo",
    Icono: Flame,
    maxVeces: 5,
    testId: "alta-actividad-BOXEO",
    cardTestId: "card-actividad-BOXEO",
    paseLibreTestId: "alta-frecuencia-paselibre-BOXEO",
    vecesTestId: "alta-frecuencia-veces-BOXEO-",
  },
  {
    tipo: "RUTINAS",
    nombre: "Rutinas Online",
    Icono: Smartphone,
    maxVeces: 7,
    testId: "alta-actividad-RUTINAS",
    cardTestId: "card-actividad-RUTINAS",
    paseLibreTestId: "alta-frecuencia-paselibre-RUTINAS",
    vecesTestId: "alta-frecuencia-veces-RUTINAS-",
  },
] as const;

/** Secciones del alta (K21 en modo índice). El nombre accesible de cada paso es el título de su sección. */
const SECCION_DATOS = "alta-seccion-datos";
const SECCION_ACTIVIDADES = "alta-seccion-actividades";
const SECCION_CLASES = "alta-seccion-clases";
const SECCION_COBRO = "alta-seccion-cobro";
export function InviteStudentModal({
  isOpen,
  onClose,
  onInvited,
  horariosDisponibles: horariosProp,
  puedeAltaAuxiliar = false,
  puedeRegistrarCobro = true,
}: InviteStudentModalProps) {
  const [rolAlta, setRolAlta] = React.useState<"ALUMNO" | "ENTRENADOR_AUXILIAR">("ALUMNO");
  // Un auxiliar no lleva actividades, clases fijas ni cobro: queda ENTRENADOR sin permiso financiero.
  const esAuxiliar = puedeAltaAuxiliar && rolAlta === "ENTRENADOR_AUXILIAR";
  // GOZS-1575: el bloque de cobro solo aparece (y se valida) si el alta lo lleva y el usuario puede cobrar.
  const conCobro = !esAuxiliar && puedeRegistrarCobro;
  const [nombreCompleto, setNombreCompleto] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [telefono, setTelefono] = React.useState("");
  const [sexo, setSexo] = React.useState<"F" | "M">("F");
  const [pesoCorporalKg, setPesoCorporalKg] = React.useState<string>("");
  const [pedirCuestionario, setPedirCuestionario] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [alta, setAlta] = React.useState<AltaExitosa | null>(null);
  const [copiado, setCopiado] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const submittingRef = React.useRef(false);
  const emailInputRef = React.useRef<HTMLInputElement | null>(null);
  const montoInputRef = React.useRef<HTMLInputElement | null>(null);
  const fechaPagoInputRef = React.useRef<HTMLInputElement | null>(null);

  // Estado de actividades y frecuencias (GOZS-224 / GOZS-246)
  const [actividades, setActividades] = React.useState<
    Record<ActividadTipo, ConfigActividadAlta>
  >({
    FUNCIONAL: { habilitada: true, veces_por_semana: 2, pase_libre: false, sin_dias_fijos: false },
    BOXEO: { habilitada: false, veces_por_semana: 2, pase_libre: false, sin_dias_fijos: false },
    RUTINAS: { habilitada: false, veces_por_semana: 3, pase_libre: false, sin_dias_fijos: false },
  });

  // Estado de clases fijas vinculadas (GOZS-225 / GOZS-246)
  const [clasesFijasSeleccionadas, setClasesFijasSeleccionadas] = React.useState<string[]>([]);
  // GOZS-1585: clases semanales activas de la agenda, leídas al abrir el alta (no en el boot de /studio).
  const [horariosAgenda, setHorariosAgenda] = React.useState<HorarioClaseDisponible[]>([]);
  React.useEffect(() => {
    if (!isOpen || horariosProp) return;
    let vigente = true;
    listarHorariosActivos()
      .then((hs) => {
        if (vigente) setHorariosAgenda(horariosDesdeAgenda(hs));
      })
      // Las clases fijas son opcionales: si la lectura falla, la sección no aparece y el alta sigue.
      .catch(() => {
        if (vigente) setHorariosAgenda([]);
      });
    return () => {
      vigente = false;
    };
  }, [isOpen, horariosProp]);
  const horariosDisponibles = horariosProp ?? horariosAgenda;

  // Estado de cobro inicial y suscripción (GOZS-351 / GOZS-642)
  const planesCobros = useCobrosStore((s) => s.planes);
  // GOZS-1584: arancel por actividad. Mientras el coach no lo edita, se muestra el del plan sugerido.
  const [montosEditados, setMontosEditados] = React.useState<Partial<Record<ActividadTipo, string>>>({});
  const [beca, setBeca] = React.useState<boolean>(false);
  const [pagoInicialRealizado, setPagoInicialRealizado] = React.useState<boolean>(false);
  const [medioPagoInicial, setMedioPagoInicial] = React.useState<"TRANSFERENCIA" | "EFECTIVO">("TRANSFERENCIA");
  const [notaPagoInicial, setNotaPagoInicial] = React.useState<string>("");
  const [fechaPagoInicial, setFechaPagoInicial] = React.useState<string>(getHoyFechaString);

  // GOZS-1584: un plan sugerido por actividad elegida (exacto o inmediato superior; si no, pase libre).
  const suscripcionesAlta = React.useMemo(
    () =>
      (Object.keys(actividades) as ActividadTipo[])
        .filter((act) => actividades[act].habilitada)
        .map((act) => {
          const cfg = actividades[act];
          const plan = sugerirPlanActividad(planesCobros, act, {
            vecesPorSemana: act === "RUTINAS" ? null : cfg.veces_por_semana,
            paseLibre: act !== "RUTINAS" && cfg.pase_libre,
          });
          const precioSugerido = plan && plan.precio != null ? plan.precio : null;
          const editado = montosEditados[act];
          return {
            actividad: act,
            plan,
            precioSugerido,
            monto: editado ?? (precioSugerido !== null ? String(precioSugerido) : ""),
          };
        }),
    [planesCobros, actividades, montosEditados],
  );

  const reset = React.useCallback(() => {
    setNombreCompleto("");
    setEmail("");
    setTelefono("");
    setSexo("F");
    setPesoCorporalKg("");
    setPedirCuestionario(false);
    setError(null);
    setAlta(null);
    setCopiado(false);
    setLoading(false);
    setMontosEditados({});
    setBeca(false);
    setPagoInicialRealizado(false);
    setMedioPagoInicial("TRANSFERENCIA");
    setNotaPagoInicial("");
    setFechaPagoInicial(getHoyFechaString());
    setActividades({
      FUNCIONAL: { habilitada: true, veces_por_semana: 2, pase_libre: false, sin_dias_fijos: false },
      BOXEO: { habilitada: false, veces_por_semana: 2, pase_libre: false, sin_dias_fijos: false },
      RUTINAS: { habilitada: false, veces_por_semana: 3, pase_libre: false, sin_dias_fijos: false },
    });
    setClasesFijasSeleccionadas([]);
  }, []);

  const handleClose = React.useCallback(() => {
    if (loading) return;
    reset();
    onClose();
  }, [loading, reset, onClose]);
  // GOZS-1577 (C4): Atrás del navegador cierra solo el modal; la pestaña de Studio no cambia.
  useCerrarConAtras(isOpen, handleClose);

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
    // GOZS-1585: al bajar la frecuencia, se conservan solo las primeras clases fijas hasta el nuevo tope.
    setClasesFijasSeleccionadas((prevFijas) => {
      let deLaActividad = 0;
      return prevFijas.filter((id) => {
        if (horariosDisponibles.find((item) => item.id === id)?.actividad !== act) return true;
        deLaActividad += 1;
        return deLaActividad <= veces;
      });
    });
  };

  // GOZS-1494: sin días fijos, la actividad no lleva clases fijas (se quitan las elegidas).
  const setSinDiasFijos = (act: ActividadTipo, sinDiasFijos: boolean) => {
    setActividades((prev) => ({
      ...prev,
      [act]: { ...prev[act], sin_dias_fijos: sinDiasFijos },
    }));
    if (sinDiasFijos) {
      setClasesFijasSeleccionadas((prevFijas) =>
        prevFijas.filter((id) => horariosDisponibles.find((item) => item.id === id)?.actividad !== act),
      );
    }
  };

  const fijasDeActividad = (ids: string[], act: ActividadTipo) =>
    ids.filter((id) => horariosDisponibles.find((item) => item.id === id)?.actividad === act).length;

  const toggleClaseFija = (horarioId: string) => {
    setClasesFijasSeleccionadas((prev) => {
      if (prev.includes(horarioId)) return prev.filter((id) => id !== horarioId);
      const act = horariosDisponibles.find((item) => item.id === horarioId)?.actividad;
      // GOZS-1585: el tope es la frecuencia de la actividad (el pase libre no tiene tope).
      if (act && fijasDeActividad(prev, act) >= topeClasesFijas(actividades[act])) return prev;
      return [...prev, horarioId];
    });
  };

  // El foco inicial es el email (como antes con `autoFocus`): el diálogo se abre después de montar.
  React.useEffect(() => {
    if (isOpen && !alta) emailInputRef.current?.focus();
  }, [isOpen, alta]);

  // Paso «actual» del índice: la sección que está a la vista (solo presentación).
  const [pasoActual, setPasoActual] = React.useState<string>(SECCION_DATOS);
  if (!isOpen) return null;

  const emailLimpio = email.trim().toLowerCase();
  const nombreLimpio = nombreCompleto.trim();
  // El nombre es opcional: basta un email válido para dar de alta.
  const esValido = EMAIL_RE.test(emailLimpio);
  const montoValido = suscripcionesAlta.every((s) => esMontoSuscripcionValido(s.monto));
  const hoyFecha = getHoyFechaString();
  const fechaPagoValida = esFechaPagoAltaValida(fechaPagoInicial, hoyFecha);
  const camposFaltantes = obtenerCamposFaltantesAlta(
    esValido,
    !conCobro || montoValido,
    !conCobro || fechaPagoValida,
  );
  const primerCampoFaltante = camposFaltantes[0] ?? null;

  const enfocarCampoFaltante = (campoId: CampoFaltanteAlta["id"]) => {
    const target =
      campoId === "alta-email"
        ? emailInputRef.current
        : campoId === "alta-fecha-pago"
          ? fechaPagoInputRef.current
          : montoInputRef.current;
    enfocarElementoFormulario(target);
  };

  // Filtrar horarios según las actividades presenciales habilitadas
  const horariosFiltrados = horariosDisponibles.filter(
    (h) => actividades[h.actividad]?.habilitada && !actividades[h.actividad]?.sin_dias_fijos,
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading || submittingRef.current) return;
    setError(null);

    if (!esValido) {
      setError("Ingresá un email válido.");
      return;
    }

    if (conCobro && !montoValido) {
      setError("Ingresá un monto de suscripción válido.");
      return;
    }

    if (conCobro && !fechaPagoValida) {
      setError("Ingresá la fecha de pago: puede ser hoy o pasada, no futura.");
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
            ...(esAuxiliar ? { rol: "ENTRENADOR_AUXILIAR" } : {}),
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
          // GOZS-1576: un 401 (o un 403 sin sesión detrás) es sesión vencida, no falta de permiso.
          if (await esSesionVencida(fnError, supabase)) {
            setError(MENSAJE_SESION_VENCIDA);
            void cerrarPorSesionVencida();
            return;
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

      if (esAuxiliar) {
        React.startTransition(() => {
          addTransitionType("alta-ok");
          setAlta(data);
        });
        await onInvited(data.alumno_id || undefined);
        return;
      }

      // Preparar actividades seleccionadas
      const actividadesConfiguradas: ActividadConfiguracion[] = (
        Object.entries(actividades) as [ActividadTipo, ConfigActividadAlta][]
      )
        .filter(([_, cfg]) => cfg.habilitada)
        .map(([act, cfg]) =>
          // Rutinas online: precio fijo mensual, sin cantidad de días (GOZS-1494).
          act === "RUTINAS"
            ? { actividad: act, veces_por_semana: null, pase_libre: false, sin_dias_fijos: false }
            : {
                actividad: act,
                veces_por_semana: cfg.pase_libre ? null : cfg.veces_por_semana,
                pase_libre: cfg.pase_libre,
                sin_dias_fijos: !cfg.pase_libre && cfg.sin_dias_fijos,
              },
        );

      // Preparar clases fijas asignadas
      const clasesFijasAsignadas = horariosDisponibles.filter((h) =>
        clasesFijasSeleccionadas.includes(h.id),
      );

      // Persistir sexo/peso, actividades, clases fijas y cobro inicial (G12)
      const suscripciones: SuscripcionAlta[] = suscripcionesAlta.map((s) => {
        const cfg = actividadesConfiguradas.find((a) => a.actividad === s.actividad);
        return {
          actividad: s.actividad,
          planId: esUuid(s.plan?.id) ? s.plan!.id : null,
          planNombre: s.plan?.nombre ?? null,
          monto: Number(s.monto),
          vecesPorSemana: cfg?.veces_por_semana ?? null,
          paseLibre: Boolean(cfg?.pase_libre),
        };
      });
      const montoNum = beca ? 0 : suscripciones.reduce((total, s) => total + s.monto, 0);
      const primera = suscripcionesAlta[0];
      const datosPostAlta: DatosPostAlta = {
        alumnoId: data.alumno_id,
        alumnoNombre: nombreLimpio || emailLimpio,
        alumnoEmail: emailLimpio,
        alumnoTelefono: telefono.trim() || null,
        sexo,
        pesoNum,
        cuestionarioRequerido: pedirCuestionario,
        actividades: actividadesConfiguradas,
        clasesFijas: clasesFijasAsignadas,
        monto: montoNum,
        pagado: beca || pagoInicialRealizado,
        medioPago: medioPagoInicial,
        nota: notaPagoInicial.trim() || null,
        fechaPago: fechaPagoInicial,
        planId: esUuid(primera?.plan?.id) ? primera!.plan!.id : null,
        planNombre: primera?.plan?.nombre ?? null,
        registrarCobro: puedeRegistrarCobro,
        suscripciones,
        beca,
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

      const altaLista = aplicarResultadoPostAlta(
        { ...data, sexo, peso_corporal_kg: pesoNum && !isNaN(pesoNum) ? pesoNum : null },
        datosPostAlta,
        resultado,
      );
      // GOZS-1379 (fila 18): el paso a «resultado» llega después de varios `await`. Fuera de una Transition el
      // contenido cambiaría sin animación; con el tipo `alta-ok` la caja pasa del formulario al resultado (ficha 14).
      React.startTransition(() => {
        addTransitionType("alta-ok");
        setAlta(altaLista);
      });
      await onInvited(data.alumno_id || undefined);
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


  const pasosDelIndice: { id: string; titulo: string; falta: boolean }[] = esAuxiliar
    ? [{ id: SECCION_DATOS, titulo: "Datos personales", falta: !esValido }]
    : [
    { id: SECCION_DATOS, titulo: "Datos personales", falta: !esValido },
    { id: SECCION_ACTIVIDADES, titulo: "Actividades y Frecuencia Semanal", falta: false },
    ...(horariosFiltrados.length > 0
      ? [{ id: SECCION_CLASES, titulo: "Clases Fijas Semanales", falta: false }]
      : []),
    ...(conCobro
      ? [{ id: SECCION_COBRO, titulo: "Cobro Inicial & Suscripción", falta: !montoValido }]
      : []),
    ];

  const estadoDelPaso = (id: string, index: number, falta: boolean): StepStatus => {
    if (falta) return "incomplete";
    const actual = pasosDelIndice.findIndex((p) => p.id === pasoActual);
    if (index === actual) return "current";
    return index < actual ? "done" : "pending";
  };

  const irASeccion = (id: string) => {
    const reducir =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    document.getElementById(id)?.scrollIntoView({ behavior: reducir ? "auto" : "smooth", block: "start" });
    setPasoActual(id);
  };

  const alDesplazar = (ev: React.UIEvent<HTMLElement>) => {
    const arriba = ev.currentTarget.getBoundingClientRect().top;
    let visible = pasosDelIndice[0]?.id ?? SECCION_DATOS;
    for (const p of pasosDelIndice) {
      const el = document.getElementById(p.id);
      if (el && el.getBoundingClientRect().top - arriba <= 96) visible = p.id;
    }
    if (visible !== pasoActual) setPasoActual(visible);
  };

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(abierto) => {
        if (!abierto) handleClose();
      }}
    >
      <DialogContent
        layout="sections"
        size="md"
        dismissible={false}
        closeOnEscape
        hideClose
        className="s-dialogo--proceso"
        aria-labelledby="alta-alumno-modal-title"
        data-testid="alta-alumno-dialog"
      >
        {/* GOZS-1379 (fila 18, receta 8): el límite está en el contenido porque el diálogo no se toca (D10).
            Solo anima en `alta-ok`; ese tipo le pasa el nombre a la caja (`data-vt-caja`, 13-transiciones-vista.css). */}
        <ViewTransition update={{ "alta-ok": "s-vt-caja", default: "none" }} default="none">
        <div data-testid="alta-alumno-sheet" data-vt-caja="" className="flex min-h-0 flex-1 flex-col">
          {/* La manija de la hoja inferior la dibuja el diálogo; este elemento conserva su `data-testid`. */}
          <span aria-hidden="true" data-testid="alta-sheet-handle" className="hidden" />

          <DialogHeader>
            <DialogTitle id="alta-alumno-modal-title" className="flex items-center gap-2">
              <UserPlus className="s-ic s-ic-24 shrink-0" aria-hidden="true" /> Alta de alumno
            </DialogTitle>
            <DialogDescription>
              {alta
                ? "Cuenta creada con acceso inmediato. Compartí las credenciales."
                : "Creá la cuenta al instante, configurá actividades y vinculá sus clases fijas."}
            </DialogDescription>
          </DialogHeader>
          <IconButton
            onClick={handleClose}
            disabled={loading}
            aria-label="Cerrar alta de alumno"
            className="s-dialogo__cerrar"
          >
            <X className="s-ic s-ic-20" aria-hidden="true" />
          </IconButton>

          {alta ? (
            /* Tarjeta de contingencia y resumen */
            <>
              <DialogBody>
                <AltaExitosaResumen alta={alta}>
                  <div className="grid w-full grid-cols-1 gap-2 sm:grid-cols-2">
                    <StudioButton
                      type="button"
                      variant="outline"
                      onClick={handleCopiar}
                      data-testid="alta-alumno-copiar"
                    >
                      {copiado ? (
                        <>
                          <Check className="s-ic s-ic-16" aria-hidden="true" />
                          Credenciales copiadas
                        </>
                      ) : (
                        <>
                          <Copy className="s-ic s-ic-16" aria-hidden="true" />
                          Copiar credenciales
                        </>
                      )}
                    </StudioButton>
                    {/* Botón dibujado como enlace (L10 §4.9): `Button` solo dibuja `<button>` */}
                    <a
                      href={whatsappHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid="alta-alumno-whatsapp"
                      className="s-btn s-btn--contorno"
                    >
                      <WhatsApp className="s-ic s-ic-16" aria-hidden="true" />
                      Enviar por WhatsApp
                    </a>
                  </div>

                  {error && (
                    <Alert
                      variant="destructive"
                      icon={<AlertTriangle className="s-ic s-ic-16" aria-hidden="true" />}
                      className="w-full text-left"
                    >
                      {error}
                    </Alert>
                  )}
                </AltaExitosaResumen>
              </DialogBody>

              <DialogFooter>
                <StudioButton type="button" variant="outline" onClick={reset} disabled={loading}>
                  Dar de alta a otro
                </StudioButton>
                <StudioButton type="button" onClick={handleClose} disabled={loading}>
                  Listo
                </StudioButton>
              </DialogFooter>
            </>
          ) : (
            /* Formulario de alta completa con actividades, frecuencia y clases fijas */
            <>
              <div className="s-dialogo__pasos">
                <Stepper
                  mode="index"
                  aria-label="Pasos del alta"
                  data-testid="alta-pasos"
                  current={pasoActual}
                  steps={pasosDelIndice.map((p, i) => ({
                    id: p.id,
                    label: <span className="s-sr">{p.titulo}</span>,
                    status: estadoDelPaso(p.id, i, p.falta),
                  }))}
                  onStepSelect={(id, ev) => {
                    ev.preventDefault();
                    irASeccion(id);
                  }}
                />
              </div>

              <form
                onSubmit={handleSubmit}
                className="flex min-h-0 flex-1 flex-col"
                noValidate
              >
                <DialogBody data-testid="alta-modal-body" onScroll={alDesplazar}>
                  {/* 1. Datos personales */}
                  <section
                    id={SECCION_DATOS}
                    aria-label="Datos personales"
                    className="s-bloque s-bloque--borde grid gap-4"
                  >
                    {puedeAltaAuxiliar && (
                      <Field label="Rol" htmlFor="alta-rol">
                        <Select
                          id="alta-rol"
                          data-testid="alta-rol"
                          value={rolAlta}
                          onChange={(e) =>
                            setRolAlta(e.target.value === "ENTRENADOR_AUXILIAR" ? "ENTRENADOR_AUXILIAR" : "ALUMNO")
                          }
                          disabled={loading}
                        >
                          <option value="ALUMNO">Alumno</option>
                          <option value="ENTRENADOR_AUXILIAR">Entrenador auxiliar</option>
                        </Select>
                      </Field>
                    )}
                    {esAuxiliar && (
                      <p className="s-t-sec m-0 text-muted-foreground" data-testid="alta-aviso-auxiliar">
                        Queda vinculado a vos, entra a Studio con clave temporal y no ve montos hasta que lo habilites en su perfil.
                      </p>
                    )}
                    <div className="s-form s-form--2">
                      <Field label="Email" htmlFor="alta-email" required className="s-form__ancho">
                        <Input
                          ref={emailInputRef}
                          id="alta-email"
                          name="email"
                          data-testid="alta-email"
                          type="email"
                          inputMode="email"
                          autoCapitalize="none"
                          autoCorrect="off"
                          required
                          value={email}
                          onChange={(ev) => setEmail(ev.target.value)}
                          placeholder="alumno@email.com"
                        />
                      </Field>

                      <Field label="Nombre completo" htmlFor="alta-nombre" optional>
                        <Input
                          id="alta-nombre"
                          name="nombre_completo"
                          data-testid="alta-nombre"
                          type="text"
                          value={nombreCompleto}
                          onChange={(ev) => setNombreCompleto(ev.target.value)}
                          placeholder="Ej. Juan Pérez"
                        />
                      </Field>

                      <Field
                        label="Teléfono"
                        htmlFor="alta-telefono"
                        optional
                        optionalLabel="(opcional, para WhatsApp)"
                      >
                        <Input
                          id="alta-telefono"
                          name="telefono"
                          data-testid="alta-telefono"
                          type="tel"
                          inputMode="tel"
                          value={telefono}
                          onChange={(ev) => setTelefono(ev.target.value)}
                          placeholder="+54 9 11 ..."
                        />
                      </Field>

                      {/* Sexo Biológico y Peso Corporal Aproximado */}
                      <Field label="Sexo biológico" htmlFor="alta-sexo" required>
                        <Select
                          id="alta-sexo"
                          name="sexo"
                          data-testid="alta-sexo"
                          required
                          value={sexo}
                          onChange={(ev) => setSexo(ev.target.value as "F" | "M")}
                        >
                          <option value="F">Femenino</option>
                          <option value="M">Masculino</option>
                        </Select>
                      </Field>

                      <Field label="Peso Corporal Aproximado (kg)" htmlFor="alta-peso">
                        <Input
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
                        />
                      </Field>
                    </div>
                  </section>

                  {!esAuxiliar && (
                  <>
                  {/* GOZS-1495: cuestionario inicial obligatorio en la Athlete App */}
                  <div className="s-opciones">
                    <OptionCard
                      type="checkbox"
                      checked={pedirCuestionario}
                      onChange={(ev) => setPedirCuestionario(ev.target.checked)}
                      data-testid="alta-pedir-cuestionario"
                      title="Pedir cuestionario inicial"
                      description="Al entrar a la app, el alumno completa objetivo, disponibilidad, lesiones y lugar antes de poder usarla. Lo ves en su ficha."
                    />
                  </div>

                  {/* 2. Actividades y frecuencia semanal */}
                  <section id={SECCION_ACTIVIDADES} className="s-bloque s-bloque--borde grid gap-3">
                    <div>
                      <h3 className="s-bloque__tit">
                        <Target className="s-ic s-ic-20" aria-hidden="true" /> Actividades y Frecuencia Semanal
                      </h3>
                      <p className="s-t-sec text-muted-foreground">
                        Elegí las disciplinas que realizará el alumno y definí su frecuencia o pase libre.
                      </p>
                    </div>

                    <div className="grid gap-2">
                      {ACTIVIDADES_ALTA.map((def) => {
                        const cfg = actividades[def.tipo];
                        return (
                          <div key={def.tipo} data-testid={def.cardTestId} className="s-opciones">
                            <OptionCard
                              type="checkbox"
                              checked={cfg.habilitada}
                              onChange={() => toggleActividad(def.tipo)}
                              data-testid={def.testId}
                              title={
                                <span className="inline-flex items-center gap-2">
                                  <def.Icono className="s-ic s-ic-16" aria-hidden="true" />
                                  {def.nombre}
                                </span>
                              }
                              description={
                                cfg.habilitada
                                  ? detalleFrecuenciaActividad({ actividad: def.tipo, ...cfg }, "x/semana")
                                  : undefined
                              }
                            >
                              {def.tipo === "RUTINAS" ? null : (
                              <div className="grid gap-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <ChipButton
                                  pressed={cfg.pase_libre}
                                  icon={
                                    cfg.pase_libre ? (
                                      <Check className="s-ic s-ic-16" aria-hidden="true" />
                                    ) : undefined
                                  }
                                  onClick={() => setFrecuenciaPaseLibre(def.tipo, !cfg.pase_libre)}
                                  data-testid={def.paseLibreTestId}
                                >
                                  Pase libre
                                </ChipButton>
                                <span className="s-t-sec text-muted-foreground">o</span>
                                {Array.from({ length: def.maxVeces }, (_, i) => i + 1).map((veces) => (
                                  <ChipButton
                                    key={veces}
                                    pressed={!cfg.pase_libre && cfg.veces_por_semana === veces}
                                    onClick={() => setFrecuenciaVeces(def.tipo, veces)}
                                    data-testid={`${def.vecesTestId}${veces}`}
                                  >
                                    {veces}x
                                  </ChipButton>
                                ))}
                              </div>
                              {!cfg.pase_libre && (
                                <div className="flex flex-wrap items-center gap-2">
                                  <ChipButton
                                    pressed={cfg.sin_dias_fijos}
                                    icon={cfg.sin_dias_fijos ? <Check className="s-ic s-ic-16" aria-hidden="true" /> : undefined}
                                    onClick={() => setSinDiasFijos(def.tipo, !cfg.sin_dias_fijos)}
                                    data-testid={`alta-sin-dias-fijos-${def.tipo}`}
                                  >
                                    Sin días fijos
                                  </ChipButton>
                                  {cfg.sin_dias_fijos && (
                                    <span className="s-t-sec text-muted-foreground" data-testid={`alta-cupo-mensual-${def.tipo}`}>
                                      {cupoMensualPorFrecuencia(cfg.veces_por_semana)} clases por mes, se descuentan con cada asistencia
                                    </span>
                                  )}
                                </div>
                              )}
                              </div>
                              )}
                            </OptionCard>
                          </div>
                        );
                      })}
                    </div>
                  </section>

                  {/* 3. Clases Fijas Semanales */}
                  {horariosFiltrados.length > 0 && (
                    <section id={SECCION_CLASES} className="s-bloque s-bloque--borde grid gap-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h3 className="s-bloque__tit">
                            <Calendar className="s-ic s-ic-20" aria-hidden="true" /> Clases Fijas Semanales
                          </h3>
                          <p className="s-t-sec text-muted-foreground">
                            Vinculá las clases recurrentes que el alumno tendrá fijas con acceso inmediato.
                          </p>
                        </div>
                        <Badge variant="neutral" className="shrink-0 tabular-nums">
                          {clasesFijasSeleccionadas.length} seleccionada(s)
                        </Badge>
                      </div>

                      <OptionCardGroup type="checkbox" columns={2} aria-label="Clases fijas semanales">
                        {horariosFiltrados.map((h) => {
                          const elegida = clasesFijasSeleccionadas.includes(h.id);
                          const topeAlcanzado =
                            fijasDeActividad(clasesFijasSeleccionadas, h.actividad) >=
                            topeClasesFijas(actividades[h.actividad]);
                          return (
                          <OptionCard
                            key={h.id}
                            type="checkbox"
                            checked={elegida}
                            disabled={!elegida && topeAlcanzado}
                            onChange={() => toggleClaseFija(h.id)}
                            data-testid={`alta-clase-fija-${h.id}`}
                            title={`${h.dia_nombre} ${h.hora_inicio} hs`}
                            description={h.actividad === "FUNCIONAL" ? "Funcional" : "Boxeo"}
                          />
                          );
                        })}
                      </OptionCardGroup>
                      {(["FUNCIONAL", "BOXEO"] as const)
                        .filter((act) => horariosFiltrados.some((h) => h.actividad === act) && !actividades[act].pase_libre)
                        .map((act) => (
                          <p key={act} className="s-t-sec m-0 text-muted-foreground" data-testid={`alta-clases-fijas-tope-${act}`}>
                            {act === "FUNCIONAL" ? "Funcional" : "Boxeo"} {actividades[act].veces_por_semana}x: hasta{" "}
                            {actividades[act].veces_por_semana} clase(s) fija(s) por semana.
                          </p>
                        ))}
                    </section>
                  )}

                  {/* 4. Cobro Inicial & Suscripción (GOZS-351); sin acceso financiero, solo un aviso (GOZS-1575) */}
                  {!conCobro ? (
                    <p className="s-t-sec m-0 text-muted-foreground" data-testid="alta-cobro-sin-permiso">
                      El cobro inicial lo registra quien tiene acceso financiero.
                    </p>
                  ) : (
                  <section
                    id={SECCION_COBRO}
                    className="s-bloque s-bloque--borde grid gap-4"
                    data-testid="seccion-cobro-inicial"
                  >
                    <div>
                      <h3 className="s-bloque__tit">
                        <CreditCard className="s-ic s-ic-20" aria-hidden="true" /> Cobro Inicial & Suscripción
                      </h3>
                      <p className="s-t-sec text-muted-foreground">
                        Definí el arancel de suscripción y si el alumno ingresa con su cuota liquidada o pendiente.
                      </p>
                    </div>

                    <div className="s-form s-form--2">
                      <div className="grid content-start gap-2" data-testid="alta-aranceles">
                        {suscripcionesAlta.length === 0 && (
                          <p className="s-t-sec text-muted-foreground">
                            Elegí al menos una actividad para definir su arancel.
                          </p>
                        )}
                        {suscripcionesAlta.map((s, i) => {
                          // El primer campo conserva el id/testid de siempre (E2E); los demás llevan la actividad.
                          const sufijo = i === 0 ? "" : `-${s.actividad}`;
                          const inputId = `alta-monto-suscripcion${sufijo}`;
                          const valido = esMontoSuscripcionValido(s.monto);
                          const nombre = ACTIVIDADES_ALTA.find((a) => a.tipo === s.actividad)?.nombre ?? s.actividad;
                          return (
                            <div key={s.actividad} className="grid content-start gap-2">
                              <Field
                                label={`Arancel mensual · ${nombre} ($)`}
                                htmlFor={inputId}
                                required
                                pending={!valido}
                              >
                                <Input
                                  ref={i === 0 ? montoInputRef : undefined}
                                  id={inputId}
                                  name={`monto_suscripcion_${s.actividad}`}
                                  data-testid={inputId}
                                  type="number"
                                  variant="numeric"
                                  inputMode="numeric"
                                  enterKeyHint="done"
                                  min="0"
                                  step="100"
                                  required
                                  aria-required="true"
                                  aria-invalid={!valido}
                                  aria-describedby={!valido ? "alta-monto-suscripcion-ayuda" : undefined}
                                  value={s.monto}
                                  onChange={(ev) =>
                                    setMontosEditados((prev) => ({ ...prev, [s.actividad]: ev.target.value }))
                                  }
                                  placeholder="Ingresá un monto"
                                />
                              </Field>
                              <div className="flex flex-wrap gap-2" data-testid={`alta-monto-chips${sufijo}`}>
                                {CHIPS_ARANCEL_RAPIDO.map((chip) => (
                                  <ChipButton
                                    key={chip.valor}
                                    data-testid={`${chip.testId}${sufijo}`}
                                    pressed={s.monto.trim() === chip.valor}
                                    onClick={() =>
                                      setMontosEditados((prev) => ({ ...prev, [s.actividad]: chip.valor }))
                                    }
                                  >
                                    {chip.etiqueta}
                                  </ChipButton>
                                ))}
                              </div>
                              <p className="s-t-sec text-subtle-foreground" data-testid={`alta-plan-sugerido-${s.actividad}`}>
                                {s.plan && s.precioSugerido !== null
                                  ? `Plan sugerido: ${s.plan.nombre} · $${s.precioSugerido.toLocaleString("es-AR")} (editable)`
                                  : "Sin plan cargado para esta frecuencia: ingresá el arancel."}
                              </p>
                            </div>
                          );
                        })}
                        {!montoValido && (
                          <p
                            id="alta-monto-suscripcion-ayuda"
                            data-testid="alta-monto-obligatorio-hint"
                            className="s-msj s-msj--aviso"
                          >
                            El arancel es obligatorio para habilitar Dar de alta (ingresá 0 si es sin cargo; una beca se marca con «Beca»).
                          </p>
                        )}
                        <Switch
                          data-testid="alta-beca"
                          checked={beca}
                          onChange={(ev) => setBeca(ev.target.checked)}
                          label="Beca"
                        />
                        {beca && (
                          <p className="s-t-sec text-muted-foreground" data-testid="alta-beca-ayuda">
                            La suscripción queda por el arancel indicado y solo la primera cuota se bonifica al 100 %
                            (nota «Beca» en Cobros). Las siguientes se cobran normalmente.
                          </p>
                        )}
                      </div>

                      {!beca && (
                      <div className="s-field">
                        <span id="alta-estado-pago-rotulo" className="s-field__rotulo">
                          Estado de cuota inicial
                        </span>
                        <StudioTabs
                          size="lg"
                          aria-label="Estado de cuota inicial"
                          value={pagoInicialRealizado ? "pagado" : "pendiente"}
                          onChange={(v) => setPagoInicialRealizado(v === "pagado")}
                          options={[
                            {
                              value: "pendiente",
                              label: "Pendiente de cobro",
                              testId: "alta-pago-pendiente",
                            },
                            {
                              value: "pagado",
                              label: (
                                <>
                                  Pagó<span className="s-sr"> Liquidado</span>
                                </>
                              ),
                              testId: "alta-pago-realizado",
                            },
                          ]}
                        />
                      </div>
                      )}

                      <Field label="Fecha de pago" htmlFor="alta-fecha-pago">
                        <Input
                          ref={fechaPagoInputRef}
                          id="alta-fecha-pago"
                          name="fecha_pago"
                          data-testid="alta-fecha-pago"
                          type="date"
                          required
                          aria-required="true"
                          max={hoyFecha}
                          aria-invalid={!fechaPagoValida}
                          aria-describedby="alta-fecha-pago-ayuda"
                          value={fechaPagoInicial}
                          onChange={(ev) => setFechaPagoInicial(ev.target.value)}
                        />
                      </Field>
                      <p
                        id="alta-fecha-pago-ayuda"
                        data-testid="alta-fecha-pago-ayuda"
                        className={fechaPagoValida ? "s-t-sec text-subtle-foreground" : "s-msj s-msj--aviso"}
                      >
                        {fechaPagoValida
                          ? "El vencimiento se cuenta desde esta fecha. Puede ser pasada."
                          : "La fecha de pago es obligatoria y no puede ser futura."}
                      </p>

                      <Field label="Medio de pago" htmlFor="alta-medio-pago">
                        <Select
                          id="alta-medio-pago"
                          name="medio_pago"
                          data-testid="alta-medio-pago"
                          value={medioPagoInicial}
                          onChange={(ev) =>
                            setMedioPagoInicial(ev.target.value as "TRANSFERENCIA" | "EFECTIVO")
                          }
                        >
                          <option value="TRANSFERENCIA">Transferencia Bancaria</option>
                          <option value="EFECTIVO">Efectivo</option>
                        </Select>
                      </Field>

                      <Field label="Nota o acuerdo de pago" htmlFor="alta-nota-pago" optional>
                        <Input
                          id="alta-nota-pago"
                          name="nota_pago"
                          data-testid="alta-nota-pago"
                          type="text"
                          value={notaPagoInicial}
                          onChange={(ev) => setNotaPagoInicial(ev.target.value)}
                          placeholder="Ej. Promoción inicio / Pagó en recepción"
                        />
                      </Field>
                    </div>
                  </section>
                  )}
                  </>
                  )}
                </DialogBody>

                {/* Pie fijo fuera del scroll: aviso accionable, error del envío y acciones */}
                <DialogFooter data-testid="alta-modal-footer" className="flex-wrap">
                  {error && (
                    <Alert
                      variant="destructive"
                      icon={<AlertTriangle className="s-ic s-ic-16" aria-hidden="true" />}
                      className="w-full"
                    >
                      {error}
                    </Alert>
                  )}
                  {primerCampoFaltante && (
                    <Alert
                      variant="warning"
                      role="status"
                      icon={<AlertTriangle className="s-ic s-ic-16" aria-hidden="true" />}
                      className="w-full"
                    >
                      <span className="block min-w-0">
                        <StudioButton
                          type="button"
                          variant="link"
                          data-testid="alta-footer-faltantes-btn"
                          data-target-field={primerCampoFaltante.id}
                          onClick={() => enfocarCampoFaltante(primerCampoFaltante.id)}
                        >
                          Falta completar:{" "}
                          <strong>{camposFaltantes.map((c) => c.label).join(", ")}</strong>
                        </StudioButton>
                      </span>
                    </Alert>
                  )}
                  <StudioButton type="button" variant="outline" onClick={handleClose} disabled={loading}>
                    Cancelar
                  </StudioButton>
                  <StudioButton
                    type="submit"
                    loading={loading}
                    disabled={loading || !esValido || (conCobro && (!montoValido || !fechaPagoValida))}
                    data-testid="invite-student-submit"
                  >
                    <Check className="s-ic s-ic-16" aria-hidden="true" />
                    {loading ? "Dando de alta..." : "Dar de alta"}
                  </StudioButton>
                </DialogFooter>
              </form>
            </>
          )}
        </div>
        </ViewTransition>
      </DialogContent>
    </Dialog>
  );
}
