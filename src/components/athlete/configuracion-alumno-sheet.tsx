"use client";

import * as React from "react";
import { useAthleteStore } from "@/store/use-athlete-store";
import {
  NOMBRE_PREFERIDO_MAX_LEN,
  nombreParaSaludo,
  normalizarNombrePreferido,
} from "@/lib/athlete/nombre";
import { useAtraparFocoEnHoja } from "@/components/athlete/athlete-sheet";
import { DiasEntrenoEntrada } from "@/components/athlete/dias-entreno-entrada";
import { useCerrarConAtras } from "@/components/athlete/use-cerrar-con-atras";
import { Check, ChevronRight, LogOut, X } from "@/components/athlete/icons";

const formatAr = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 });

export interface ConfiguracionAlumnoSheetProps {
  isOpen: boolean;
  onClose: () => void;
  /** Cierra la hoja y pide confirmar el cierre de sesión (GOZS-1593). */
  onCerrarSesion: () => void;
  /** Solo dentro de la rutina del día, que es donde vive el cuestionario. */
  onAbrirCuestionario?: () => void;
  /** Cierra esta hoja y abre «¿Qué días vas a entrenar?» (nunca una hoja sobre otra). */
  onAbrirDiasEntreno?: () => void;
}

/**
 * Hoja de Configuración del alumno. GOZS-1593: sale de la rutina del día para abrirse también
 * desde el encabezado de cualquier vista de /athlete.
 */
export function ConfiguracionAlumnoSheet({
  isOpen,
  onClose,
  onCerrarSesion,
  onAbrirCuestionario,
  onAbrirDiasEntreno,
}: ConfiguracionAlumnoSheetProps) {
  const nivelVistaAlumno = useAthleteStore((s) => s.nivelVistaAlumno);
  const setNivelVistaAlumno = useAthleteStore((s) => s.setNivelVistaAlumno);
  const vistaElegidaPorAlumno = useAthleteStore((s) => s.vistaElegidaPorAlumno);
  const vistaRecomendadaCoach = useAthleteStore((s) => s.vistaRecomendadaCoach);
  const usarVistaRecomendada = useAthleteStore((s) => s.usarVistaRecomendada);
  const pasoIncrementoPeso = useAthleteStore((s) => s.pasoIncrementoPeso);
  const setPasoIncrementoPeso = useAthleteStore((s) => s.setPasoIncrementoPeso);
  const mostrarTimerDescanso = useAthleteStore((s) => s.mostrarTimerDescanso);
  const setMostrarTimerDescanso = useAthleteStore((s) => s.setMostrarTimerDescanso);
  const cuestionarioInicial = useAthleteStore((s) => s.cuestionarioInicial);
  const nombrePreferido = useAthleteStore((s) => s.nombrePreferido);
  const guardarNombrePreferido = useAthleteStore((s) => s.guardarNombrePreferido);
  const fullNameForGreeting = useAthleteStore(
    (s) => s.currentSession.studentName || s.planAlumno?.alumnos[0]?.nombre_completo || "",
  );

  const isSimpleView = (nivelVistaAlumno ?? "SIMPLE") === "SIMPLE";
  const recomendadaTexto = (vistaRecomendadaCoach || "SIMPLE") === "TECNICA" ? "Técnica" : "Simple";
  const tieneVistaDistinta = Boolean(
    vistaElegidaPorAlumno && vistaElegidaPorAlumno !== (vistaRecomendadaCoach || "SIMPLE"),
  );
  const pasoPeso = pasoIncrementoPeso || 2.5;

  const settingsTitleRef = React.useRef<HTMLHeadingElement>(null);
  const settingsSheetRef = React.useRef<HTMLDivElement>(null);
  const [draftName, setDraftName] = React.useState<string>("");
  const initialDraftNameRef = React.useRef<string>("");
  const [nameToast, setNameToast] = React.useState<string | null>(null);
  const toastTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    if (!isOpen) return;
    const greeting = nombreParaSaludo({
      nombre_preferido: nombrePreferido,
      nombre_completo: fullNameForGreeting,
    });
    setDraftName(greeting);
    initialDraftNameRef.current = greeting;
    settingsTitleRef.current?.focus({ preventScroll: true });
  }, [isOpen, nombrePreferido, fullNameForGreeting]);

  useAtraparFocoEnHoja(isOpen, settingsSheetRef, settingsTitleRef, onClose);
  useCerrarConAtras(isOpen, onClose);

  React.useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const handleSaveNameOnBlur = async () => {
    const trimmed = draftName.trim();
    if (trimmed === initialDraftNameRef.current.trim()) return;
    const normalized = normalizarNombrePreferido(trimmed);
    initialDraftNameRef.current =
      normalized ??
      nombreParaSaludo({
        nombre_preferido: null,
        nombre_completo: fullNameForGreeting,
      });
    await guardarNombrePreferido(normalized);
    const msg = normalized
      ? `Listo, te llamamos ${normalized}`
      : "Listo, usamos tu nombre completo";
    setNameToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setNameToast(null), 3200);
  };

  return (
    <>
      {isOpen && (
        <div
          className="a-sheet-wrap justify-center"
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <div
            ref={settingsSheetRef}
            className="a-sheet max-w-[28rem]"
            role="dialog"
            aria-modal="true"
            aria-labelledby="settings-dialog-title"
          >
            <div className="a-sh-h">
              <div>
                <h2
                  id="settings-dialog-title"
                  ref={settingsTitleRef}
                  className="a-t-h"
                  tabIndex={-1}
                >
                  Configuración
                </h2>
              </div>
              <button
                type="button"
                className="a-icon-btn"
                onClick={onClose}
                aria-label="Cerrar configuración"
              >
                <X width={18} height={18} className="a-i" />
              </button>
            </div>

            <label className="a-t-label a-muted" htmlFor="cfgName">
              Cómo te llamamos
            </label>
            <input
              id="cfgName"
              className="a-fin a-t-body"
              autoComplete="nickname"
              maxLength={NOMBRE_PREFERIDO_MAX_LEN}
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
              onBlur={() => void handleSaveNameOnBlur()}
              data-testid="config-nombre-input"
            />

            <span className="a-t-label a-muted">Modo de visualización</span>
            <div
              className="a-seg"
              role="group"
              aria-label="Modo de visualización"
              data-testid="athlete-view-mode-container"
            >
              <button
                type="button"
                aria-pressed={isSimpleView}
                onClick={() => setNivelVistaAlumno("SIMPLE")}
                data-testid="athlete-toggle-vista-simple"
              >
                Simple
              </button>
              <button
                type="button"
                aria-pressed={!isSimpleView}
                onClick={() => setNivelVistaAlumno("TECNICA")}
                data-testid="athlete-toggle-vista-tecnica"
              >
                Técnica
              </button>
            </div>
            <div
              className="flex items-center justify-between gap-2"
              data-testid="athlete-vista-recomendada-info"
            >
              <span
                className="a-t-sec a-muted"
                data-testid="athlete-vista-recomendada-texto"
              >
                Tu coach te recomienda: {recomendadaTexto}
              </span>
              {tieneVistaDistinta && (
                <button
                  type="button"
                  className="a-link"
                  onClick={usarVistaRecomendada}
                  data-testid="athlete-usar-vista-recomendada-btn"
                >
                  Usar la recomendada
                </button>
              )}
            </div>

            <span className="a-t-label a-muted mt-1.5">
              Cuánto suman los botones de peso
            </span>
            <div className="a-chips" role="group" aria-label="Paso de incremento">
              {[1.25, 2.5, 5, 10].map((step) => (
                <button
                  key={step}
                  type="button"
                  aria-pressed={pasoPeso === step}
                  onClick={() => setPasoIncrementoPeso(step)}
                >
                  ±{formatAr.format(step)} kg
                </button>
              ))}
            </div>

            <div className="a-toggle">
              <span className="a-rt">
                <b className="a-t-bs">Mostrar el descanso</b>
                <small className="a-t-sec a-muted">Reloj después de cada serie</small>
              </span>
              <button
                type="button"
                className="a-sw2"
                role="switch"
                aria-checked={mostrarTimerDescanso}
                aria-label="Mostrar el descanso"
                onClick={() => setMostrarTimerDescanso(!mostrarTimerDescanso)}
                data-testid="toggle-mostrar-descanso"
              />
            </div>

            {onAbrirCuestionario && (
              <button
                type="button"
                className="a-card a-row"
                onClick={onAbrirCuestionario}
                data-testid="tab-cuestionario"
              >
                <span className="a-rt">
                  <b className="a-t-bs">Cuestionario inicial</b>
                  <small className="a-t-sec">
                    {cuestionarioInicial?.completado_at ? "Completado" : "Opcional"}
                  </small>
                </span>
                <ChevronRight width={18} height={18} className="a-i" />
              </button>
            )}
            {onAbrirDiasEntreno && <DiasEntrenoEntrada onAbrir={onAbrirDiasEntreno} testId="config-dias-entreno-btn" />}

            <button
              type="button"
              className="a-card a-row"
              onClick={onCerrarSesion}
              data-testid="config-cerrar-sesion-btn"
            >
              <span className="a-rt">
                <b className="a-t-bs">Cerrar sesión</b>
                <small className="a-t-sec">Salís de tu cuenta en este teléfono</small>
              </span>
              <LogOut width={18} height={18} className="a-i" />
            </button>

            <button
              type="button"
              className="a-btn a-soft"
              onClick={onClose}
              data-testid="config-cerrar-btn"
            >
              Cerrar
            </button>
          </div>
        </div>
      )}

      {nameToast && (
        <div
          className="a-toast a-ok a-show"
          role="status"
          aria-live="polite"
          data-testid="config-nombre-toast"
        >
          <span className="a-tic">
            <Check width={16} height={16} className="a-i" />
          </span>
          <span className="a-t-bs">{nameToast}</span>
        </div>
      )}
    </>
  );
}
