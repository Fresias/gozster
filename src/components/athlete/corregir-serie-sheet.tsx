"use client";

import * as React from "react";
import { useCerrarConAtras } from "@/components/athlete/use-cerrar-con-atras";
import { Info, TriangleAlert, X } from "@/components/athlete/icons";
import type { ZonaPlausibilidad } from "@/lib/plausibilidad-series";

/**
 * Hoja "Corregir serie" compartida (GOZS-957): una sola fuente de verdad para
 * corregir una serie desde Historial, Registro de sesión y Registradas.
 * Se monta solo mientras está abierta (el padre la renderiza con `key={serie.id}`).
 */

const numero = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 });
const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]';

/** Devuelve los elementos tabulables dentro de la hoja en orden DOM. */
function obtenerEnfocables(raiz: HTMLElement): HTMLElement[] {
  return Array.from(raiz.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) =>
      el.getAttribute("tabindex") !== "-1" &&
      !el.hasAttribute("disabled") &&
      el.getAttribute("aria-hidden") !== "true",
  );
}

export interface SerieACorregir {
  /** Identificador estable: se usa en los `data-testid` de la hoja. */
  id: string;
  ejercicioNombre: string;
  numeroSerie: number;
  /** Texto extra del subtítulo (ej. fecha legible en Historial). */
  contexto?: string;
  peso: number;
  /** Repeticiones, o segundos si `porTiempo`. */
  reps: number;
  /** Ejercicio por tiempo: se editan segundos (persistidos en `reps_hechas`) y no se pide peso. */
  porTiempo?: boolean;
}

export type ValidacionCorreccion =
  | { estado: "valido" }
  | { estado: "bloqueado"; error: string }
  | {
      estado: "requiere_confirmacion";
      mensaje: string;
      peso: number;
      reps: number;
      encabezado?: string;
      zona?: ZonaPlausibilidad;
      esAtipicaAlConfirmar?: boolean;
    };

export interface CorregirSerieSheetProps {
  serie: SerieACorregir;
  onClose: () => void;
  /** Validación síncrona de plausibilidad (se omite al confirmar una carga atípica). */
  validar: (peso: number, reps: number) => ValidacionCorreccion;
  /** Persiste la corrección; la hoja se cierra al terminar. */
  onGuardar: (peso: number, reps: number, atipica: boolean) => void | Promise<void>;
  /** Prefijo de `data-testid` del error y del diálogo de carga atípica. */
  ambito?: string;
  tituloId?: string;
  aviso?: string;
}

export function CorregirSerieSheet({
  serie,
  onClose,
  validar,
  onGuardar,
  ambito = "historial",
  tituloId = "hist-fix-titulo",
  aviso = "La serie queda marcada como corregida y tu coach ve el valor original.",
}: CorregirSerieSheetProps) {
  const porTiempo = Boolean(serie.porTiempo);
  const [valores, setValores] = React.useState(() => ({
    peso: porTiempo ? 0 : serie.peso,
    reps: serie.reps,
  }));
  // Texto crudo del peso mientras se edita: acepta coma decimal ("147,5").
  const [pesoDraft, setPesoDraft] = React.useState<string | null>(null);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [atypicalPrompt, setAtypicalPrompt] = React.useState<{
    encabezado?: string;
    mensaje: string;
    peso: number;
    reps: number;
    zona?: ZonaPlausibilidad;
    esAtipicaAlConfirmar: boolean;
  } | null>(null);
  const atypicalDialogRef = React.useRef<HTMLDialogElement>(null);
  const hojaRef = React.useRef<HTMLDivElement>(null);
  const tituloHojaRef = React.useRef<HTMLHeadingElement>(null);
  const disparadorRef = React.useRef<HTMLElement | null>(null);

  const pesoTexto = pesoDraft ?? numero.format(valores.peso);
  const atypicalAbierto = atypicalPrompt !== null;

  // Al abrir: recordar el disparador (si no está dentro de la hoja, por StrictMode) y enfocar el título.
  React.useEffect(() => {
    const activo = typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null;
    if (activo && !hojaRef.current?.contains?.(activo)) disparadorRef.current = activo;
    tituloHojaRef.current?.focus({ preventScroll: true });
  }, []);

  React.useEffect(() => {
    if (atypicalPrompt) {
      if (!atypicalDialogRef.current?.open) atypicalDialogRef.current?.showModal();
    } else {
      if (atypicalDialogRef.current?.open) atypicalDialogRef.current?.close();
    }
  }, [atypicalPrompt]);

  const cerrarHoja = React.useCallback(() => {
    onClose();
    disparadorRef.current?.focus();
  }, [onClose]);

  useCerrarConAtras(true, cerrarHoja);

  const manejarTeclaHoja = React.useCallback(
    (e: Pick<KeyboardEvent, "key" | "shiftKey" | "defaultPrevented" | "preventDefault">) => {
      if (e.defaultPrevented) return;
      if (e.key === "Escape") {
        e.preventDefault();
        cerrarHoja();
        return;
      }
      if (e.key !== "Tab" || !hojaRef.current) return;

      const focos = obtenerEnfocables(hojaRef.current);
      if (focos.length === 0) {
        e.preventDefault();
        return;
      }

      const primero = focos[0]!;
      const ultimo = focos[focos.length - 1]!;
      const activo = typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null;

      if (e.shiftKey) {
        if (!activo || activo === primero || !focos.includes(activo)) {
          e.preventDefault();
          ultimo.focus();
        }
        return;
      }

      if (!activo || activo === ultimo || !focos.includes(activo)) {
        e.preventDefault();
        primero.focus();
      }
    },
    [cerrarHoja],
  );

  React.useEffect(() => {
    if (atypicalAbierto || typeof window === "undefined") return;
    const onKeyDown = (e: KeyboardEvent) => manejarTeclaHoja(e);
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [atypicalAbierto, manejarTeclaHoja]);

  const ajustar = (campo: "peso" | "reps", delta: number) => {
    setValores((prev) => ({ ...prev, [campo]: Math.max(0, Number((prev[campo] + delta).toFixed(2))) }));
  };

  const guardar = async (confirmar = false) => {
    setErrorMessage(null);
    const { peso, reps } = valores;

    if (!confirmar) {
      const evalRes = validar(peso, reps);
      if (evalRes.estado === "bloqueado") {
        setErrorMessage(evalRes.error);
        return;
      }
      if (evalRes.estado === "requiere_confirmacion") {
        setAtypicalPrompt({
          encabezado: evalRes.encabezado,
          mensaje: evalRes.mensaje,
          peso: evalRes.peso,
          reps: evalRes.reps,
          zona: evalRes.zona,
          esAtipicaAlConfirmar: evalRes.esAtipicaAlConfirmar ?? true,
        });
        return;
      }
    }

    const marcarAtipica = confirmar ? (atypicalPrompt?.esAtipicaAlConfirmar ?? true) : false;
    await onGuardar(peso, reps, marcarAtipica);
    setAtypicalPrompt(null);
    cerrarHoja();
  };

  const repsLabel = porTiempo ? "Segundos" : "Repeticiones";
  const repsUnidad = porTiempo ? "s" : "reps";
  const repsPaso = porTiempo ? 5 : 1;

  return (
    <>
      <div
        className="a-sheet-wrap"
        onClick={(e) => {
          if (e.target === e.currentTarget) cerrarHoja();
        }}
        onKeyDown={(e) => {
          if (!atypicalPrompt) manejarTeclaHoja(e);
        }}
      >
        <div
          ref={hojaRef}
          className="a-sheet"
          role="dialog"
          aria-modal="true"
          aria-labelledby={tituloId}
          data-testid={`form-editar-serie-${serie.id}`}
        >
          <div className="a-sh-h">
            <div>
              <h2 id={tituloId} ref={tituloHojaRef} className="a-t-h" tabIndex={-1}>
                Corregir serie
              </h2>
              <span className="a-t-sec a-muted">
                {serie.ejercicioNombre} · serie {serie.numeroSerie}
                {serie.contexto ? ` · ${serie.contexto}` : ""}
              </span>
            </div>
            <button
              type="button"
              className="a-icon-btn"
              onClick={cerrarHoja}
              aria-label="Cerrar"
              data-testid={`btn-cancelar-serie-${serie.id}`}
            >
              <X width={18} height={18} aria-hidden="true" />
            </button>
          </div>

          {!porTiempo && (
            <>
              <span className="a-t-label a-muted">Peso</span>
              <div className="a-stepper">
                <button type="button" onClick={() => ajustar("peso", -2.5)} aria-label="Restar 2,5 kg">
                  −2,5
                </button>
                <div className="a-val">
                  <input
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    className={`a-t-mi${pesoTexto.length >= 5 ? " a-long" : ""}`}
                    style={{ ["--n" as string]: String(Math.max(1, pesoTexto.length)) }}
                    value={pesoTexto}
                    onFocus={() => setPesoDraft(numero.format(valores.peso))}
                    onChange={(e) => {
                      const next = e.target.value;
                      setPesoDraft(next);
                      const v = parseFloat(next.trim().replace(",", "."));
                      setValores((prev) => ({ ...prev, peso: Number.isFinite(v) && v >= 0 ? v : 0 }));
                    }}
                    onBlur={() => setPesoDraft(null)}
                    aria-label="Peso en kilogramos"
                    data-testid={`input-peso-${serie.id}`}
                  />
                  <span className="a-t-sec">kg</span>
                </div>
                <button type="button" onClick={() => ajustar("peso", 2.5)} aria-label="Sumar 2,5 kg">
                  +2,5
                </button>
              </div>
            </>
          )}

          <span className="a-t-label a-muted">{repsLabel}</span>
          <div className="a-stepper a-sm">
            <button
              type="button"
              onClick={() => ajustar("reps", -repsPaso)}
              aria-label={porTiempo ? `Restar ${repsPaso} segundos` : "Restar una repetición"}
            >
              −{repsPaso}
            </button>
            <div className="a-val">
              <input
                type="number"
                step="1"
                min="0"
                max={porTiempo ? undefined : "100"}
                inputMode="numeric"
                autoComplete="off"
                className="a-t-mi"
                style={{ ["--n" as string]: String(valores.reps).length }}
                value={valores.reps}
                onChange={(e) => {
                  const val = parseInt(e.target.value, 10);
                  setValores((prev) => ({ ...prev, reps: Number.isNaN(val) ? 0 : val }));
                }}
                aria-label={porTiempo ? "Segundos realizados" : "Repeticiones realizadas"}
                data-testid={porTiempo ? `input-segundos-${serie.id}` : `input-reps-${serie.id}`}
              />
              <span className="a-t-sec">{repsUnidad}</span>
            </div>
            <button
              type="button"
              onClick={() => ajustar("reps", repsPaso)}
              aria-label={porTiempo ? `Sumar ${repsPaso} segundos` : "Sumar una repetición"}
            >
              +{repsPaso}
            </button>
          </div>

          {errorMessage && (
            <p role="alert" className="a-info a-t-sec" data-testid={`${ambito}-edit-error`}>
              <TriangleAlert width={18} height={18} aria-hidden="true" />
              <span>{errorMessage}</span>
            </p>
          )}
          <p className="a-info a-t-sec">
            <Info width={18} height={18} aria-hidden="true" />
            <span>{aviso}</span>
          </p>
          <button
            type="button"
            className="a-btn a-gym"
            onClick={() => void guardar(false)}
            data-testid={`btn-guardar-serie-${serie.id}`}
          >
            Guardar corrección
          </button>
        </div>
      </div>

      {/* Diálogo HTML5 nativo para confirmación de plausibilidad en 3 zonas (GOZS-200 / GH #794) */}
      <dialog
        ref={atypicalDialogRef}
        className="fixed inset-0 m-auto z-50 rounded-2xl bg-card p-6 text-card-foreground shadow-2xl backdrop:bg-black/60 max-w-sm w-[90%] max-h-[calc(100dvh_-_2rem_-_2_*_env(safe-area-inset-top,0px))] border border-border space-y-4"
        data-testid={`${ambito}-atypical-dialog`}
        data-zona={atypicalPrompt?.zona}
        onClose={() => setAtypicalPrompt(null)}
      >
        <div className="space-y-2">
          {atypicalPrompt?.encabezado && (
            <div className="flex items-center gap-2 font-bold text-base">
              <TriangleAlert className="h-5 w-5" />
              <span>{atypicalPrompt.encabezado}</span>
            </div>
          )}
          <p className="text-sm font-semibold text-foreground flex items-center gap-2">
            {!atypicalPrompt?.encabezado && <TriangleAlert className="h-5 w-5 shrink-0" />}
            <span>{atypicalPrompt?.mensaje}</span>
          </p>
          <p className="text-xs text-muted-foreground">
            Ingresaste {atypicalPrompt?.peso} kg ({atypicalPrompt?.reps} reps).{" "}
            {atypicalPrompt?.esAtipicaAlConfirmar === false
              ? "¿Querés confirmar esta marca real o corregir el valor?"
              : "¿Querés confirmarlo como serie atípica o corregir el valor?"}
          </p>
        </div>
        <div className="flex items-center justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={() => setAtypicalPrompt(null)}
            className="min-h-[44px] px-4 py-2 text-xs font-bold rounded-xl border border-border bg-secondary hover:bg-secondary/80 text-foreground transition-all touch-manipulation cursor-pointer"
            data-testid={`${ambito}-atypical-corregir-btn`}
          >
            Corregir
          </button>
          <button
            type="button"
            onClick={() => void guardar(true)}
            className="min-h-[44px] px-4 py-2 text-xs font-bold rounded-xl bg-primary text-primary-foreground hover:brightness-105 active:scale-95 transition-all touch-manipulation cursor-pointer"
            data-testid={`${ambito}-atypical-confirmar-btn`}
          >
            Confirmar
          </button>
        </div>
      </dialog>
    </>
  );
}
