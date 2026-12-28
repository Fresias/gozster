import * as React from "react";
import { IslaCardShell } from "./isla-card-shell";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Field } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { AlertTriangle, ArrowRightLeft, Check } from "@/components/ui/icons";
import { StudioButton, StudioTabs } from "@/components/coach/glass";
import {
  actualizarEstadoDolor,
  derivarSeveridadDesdeEva,
  nivelDesdeEva,
  etiquetaNivelDolor,
  type DolorActivo,
  type EstadoDolor,
  type NivelDolor,
  type SeveridadDolor,
} from "@/lib/dolor";
import { cn } from "@/lib/utils";
import { tiempoRelativoAr } from "@/lib/fechas-ar";
import { mensajeDeError } from "@/lib/mensaje-error";

export interface AnamnesisData {
  objetivo?: string;
  frecuencia?: string;
  molestiaPrevia?: string;
  cirugias?: string;
}

export interface IslaSaludAnamnesisProps {
  isCollapsed: boolean;
  onToggleCollapse: () => void;
  isCanvasMode?: boolean;
  isDragTarget?: boolean;
  onDragStart?: (e: React.DragEvent) => void;
  onDragOver?: (e: React.DragEvent) => void;
  onDragLeave?: (e: React.DragEvent) => void;
  onDrop?: (e: React.DragEvent) => void;
  cuestionarioNode?: React.ReactNode;
  painAlertsNode?: React.ReactNode;
  evaDolorActual?: number;
  zonaDolorActual?: string;
  ejercicioNombre?: string;
  fechaReporte?: string;
  reporteId?: string;
  dolorActivo?: (Partial<DolorActivo> & { notaCoach?: string | null }) | null;
  notaCoach?: string | null;
  estadoInicial?: EstadoDolor;
  onQuickSwap?: () => void;
  alumnoId?: string;
  anamnesisData?: AnamnesisData;
  /** Una línea con el estado del cuestionario («Cuestionario inicial sin respuestas») cuando no hay datos sueltos. */
  estadoCuestionario?: string;
  onEstadoChange?: (nuevoEstado: EstadoDolor) => Promise<boolean | void> | void;
  onSaveNota?: (nota: string) => Promise<void> | void;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  onMoveLeft?: () => void;
  onMoveRight?: () => void;
  onSeparateRow?: () => void;
  onResizeWidth?: (delta: number) => void;
  currentWidth?: number;
  isSharedRow?: boolean;
  onHide?: () => void;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  canMoveLeft?: boolean;
  canMoveRight?: boolean;
}

const SEGMENTED_OPTIONS = [
  { value: "PENDIENTE" as EstadoDolor, label: "Pendiente" },
  { value: "ATENDIDO" as EstadoDolor, label: <span title="Atendido">Atendida</span> },
  { value: "RESUELTO" as EstadoDolor, label: "Resuelta" },
];

export function IslaSaludAnamnesis({
  isCollapsed,
  onToggleCollapse,
  isCanvasMode = false,
  isDragTarget = false,
  onDragStart,
  onDragOver,
  onDragLeave,
  onDrop,
  cuestionarioNode,
  painAlertsNode: _painAlertsNode,
  evaDolorActual = 3,
  zonaDolorActual = "Hombro derecho",
  ejercicioNombre,
  fechaReporte,
  reporteId,
  dolorActivo,
  notaCoach,
  estadoInicial,
  onQuickSwap,
  alumnoId = "",
  anamnesisData,
  estadoCuestionario = "Cuestionario inicial",
  onEstadoChange,
  onSaveNota,
  onMoveUp,
  onMoveDown,
  onMoveLeft,
  onMoveRight,
  onSeparateRow,
  onResizeWidth,
  currentWidth,
  isSharedRow,
  onHide,
  canMoveUp,
  canMoveDown,
  canMoveLeft,
  canMoveRight,
}: IslaSaludAnamnesisProps) {
  const [anamnesisCollapsed, setAnamnesisCollapsed] = React.useState(true);

  const initialNota = React.useMemo(() => {
    const raw =
      dolorActivo?.notas_profesor ??
      dolorActivo?.notaCoach ??
      notaCoach ??
      "";
    return typeof raw === "string" ? raw : "";
  }, [dolorActivo?.notas_profesor, dolorActivo?.notaCoach, notaCoach]);

  const [coachLog, setCoachLog] = React.useState<string>(() => initialNota);
  const coachLogRef = React.useRef<string>(initialNota);
  const lastSavedNotaRef = React.useRef<string>(initialNota.trim());
  const saveTimeoutRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const [saveSuccess, setSaveSuccess] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [isUpdating, setIsUpdating] = React.useState(false);

  const initialEstado: EstadoDolor = React.useMemo(() => {
    if (dolorActivo?.estado) return dolorActivo.estado;
    if (estadoInicial) return estadoInicial;
    return "PENDIENTE";
  }, [dolorActivo?.estado, estadoInicial]);

  const [estado, setEstado] = React.useState<EstadoDolor>(() => initialEstado);
  const estadoRef = React.useRef<EstadoDolor>(initialEstado);

  React.useEffect(() => {
    coachLogRef.current = initialNota;
    lastSavedNotaRef.current = initialNota.trim();
    setCoachLog(initialNota);
  }, [dolorActivo?.id, initialNota]);

  React.useEffect(() => {
    if (dolorActivo?.estado) {
      estadoRef.current = dolorActivo.estado;
      setEstado(dolorActivo.estado);
    } else if (estadoInicial) {
      estadoRef.current = estadoInicial;
      setEstado(estadoInicial);
    }
  }, [dolorActivo?.id, dolorActivo?.estado, estadoInicial]);

  React.useEffect(() => {
    if (dolorActivo !== undefined) return;
    if (typeof window !== "undefined" && window.localStorage) {
      try {
        const savedEstado = localStorage.getItem(`gozster_coach_pain_estado_${alumnoId}`);
        if (savedEstado && ["PENDIENTE", "ATENDIDO", "RESUELTO"].includes(savedEstado)) {
          estadoRef.current = savedEstado as EstadoDolor;
          setEstado(savedEstado as EstadoDolor);
        } else {
          const savedStatus = localStorage.getItem(`gozster_coach_pain_status_${alumnoId}`);
          if (savedStatus === "true") {
            estadoRef.current = "ATENDIDO";
            setEstado("ATENDIDO");
          }
        }
      } catch {}
    }
  }, [alumnoId, dolorActivo]);

  React.useEffect(() => {
    return () => {
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
      }
    };
  }, []);

  const hasActiveDolor = React.useMemo(() => {
    if (dolorActivo === null) return false;
    if (dolorActivo && dolorActivo.eva !== undefined) return dolorActivo.eva > 0;
    if (evaDolorActual !== undefined) {
      return (
        evaDolorActual > 0 &&
        Boolean(zonaDolorActual) &&
        zonaDolorActual.toLowerCase() !== "ninguna"
      );
    }
    return Boolean(zonaDolorActual && zonaDolorActual.toLowerCase() !== "ninguna");
  }, [dolorActivo, evaDolorActual, zonaDolorActual]);

  const effectiveEva = React.useMemo(() => {
    if (dolorActivo?.eva !== undefined) return dolorActivo.eva;
    if (evaDolorActual !== undefined) return evaDolorActual;
    return 5;
  }, [dolorActivo?.eva, evaDolorActual]);

  const effectiveZona = React.useMemo(() => {
    if (dolorActivo?.zona_articular) return dolorActivo.zona_articular;
    if (zonaDolorActual && zonaDolorActual !== "Ninguna") return zonaDolorActual;
    return "Hombro anterior";
  }, [dolorActivo?.zona_articular, zonaDolorActual]);

  const effectiveEjercicio = React.useMemo(() => {
    if (dolorActivo) {
      return dolorActivo.ejercicio_nombre || ejercicioNombre || "";
    }
    return ejercicioNombre || "Press de banca plano, serie 2";
  }, [dolorActivo, ejercicioNombre]);

  const effectiveFecha = React.useMemo(() => {
    if (dolorActivo) {
      const raw = dolorActivo.fecha_reporte || dolorActivo.created_at || fechaReporte || "";
      return raw ? tiempoRelativoAr(raw) : "";
    }
    return fechaReporte || "ayer 18:30";
  }, [dolorActivo, fechaReporte]);

  // Solo un reporte real (uuid de la base) puede recibir la nota: sin dolor activo no hay dónde
  // persistirla, así que no se inventa un id (GOZS-1551).
  const activeReporteId: string | null = dolorActivo?.id || reporteId || null;
  const notaEditable = hasActiveDolor && activeReporteId !== null;

  const esAlarma = Boolean(dolorActivo?.es_sintoma_alarma) || dolorActivo?.severidad === "CRITICA";
  const _nivel: NivelDolor = nivelDesdeEva(effectiveEva, esAlarma);
  const severidad: SeveridadDolor = derivarSeveridadDesdeEva(effectiveEva, esAlarma);
  const severidadLabel =
    severidad === "AGUDO" || severidad === "CRITICA"
      ? "Agudo"
      : severidad === "MODERADO"
      ? "Moderado"
      : "Leve";
  // Vocabulario único P07 (leve / moderado / alto) derivado de la EVA
  const nivelTexto = etiquetaNivelDolor(
    nivelDesdeEva(effectiveEva, esAlarma || (severidad === "AGUDO" && effectiveEva >= 7))
  );
  const zonaCapitalizada = React.useMemo(() => {
    if (!effectiveZona) return "";
    const resto =
      effectiveZona === effectiveZona.toUpperCase()
        ? effectiveZona.slice(1).toLowerCase()
        : effectiveZona.slice(1);
    return effectiveZona.charAt(0).toUpperCase() + resto;
  }, [effectiveZona]);

  const alertVariant: "destructive" | "warning" | "default" | "info" = React.useMemo(() => {
    if (!hasActiveDolor) return "default";
    if (effectiveEva >= 7 || esAlarma) return "destructive";
    if (effectiveEva >= 4) return "warning";
    return "info";
  }, [hasActiveDolor, effectiveEva, esAlarma]);

  const handleEstadoChange = async (nextVal: EstadoDolor) => {
    if (nextVal === estadoRef.current || activeReporteId === null) return;

    const prevEstado = estadoRef.current;
    estadoRef.current = nextVal;
    setEstado(nextVal);
    setErrorMsg(null);
    setIsUpdating(true);

    const trimmedNota = coachLogRef.current.trim();
    const hasNewUnsavedNota =
      trimmedNota !== "" && trimmedNota !== lastSavedNotaRef.current;
    const notaToSend: string | null = hasNewUnsavedNota ? trimmedNota : null;
    const prevSavedNota = lastSavedNotaRef.current;

    if (hasNewUnsavedNota) {
      lastSavedNotaRef.current = trimmedNota;
    }

    try {
      let success = true;
      let errMessage = "";

      const res = await actualizarEstadoDolor({
        reporteId: activeReporteId,
        nuevoEstado: nextVal,
        nota: notaToSend,
      });
      if (!res.ok) {
        success = false;
        errMessage = res.error || "No pudimos guardar. Reintentá.";
      } else if (onEstadoChange) {
        const cbRes = await onEstadoChange(nextVal);
        if (cbRes === false) {
          success = false;
          errMessage = "No pudimos actualizar el estado. Revisá tu conexión.";
        }
      }

      if (!success) {
        estadoRef.current = prevEstado;
        setEstado(prevEstado);
        if (hasNewUnsavedNota) {
          lastSavedNotaRef.current = prevSavedNota;
        }
        setErrorMsg(errMessage || "No pudimos actualizar la molestia. Revisá tu conexión.");
      } else {
        if (typeof window !== "undefined" && window.localStorage) {
          try {
            localStorage.setItem(`gozster_coach_pain_estado_${alumnoId}`, nextVal);
            localStorage.setItem(
              `gozster_coach_pain_status_${alumnoId}`,
              String(nextVal === "RESUELTO")
            );
          } catch {}
        }
      }
    } catch (err: any) {
      estadoRef.current = prevEstado;
      setEstado(prevEstado);
      if (hasNewUnsavedNota) {
        lastSavedNotaRef.current = prevSavedNota;
      }
      setErrorMsg(mensajeDeError(err, "No pudimos actualizar la molestia. Revisá tu conexión.", "coach.ficha.molestia"));
    } finally {
      setIsUpdating(false);
    }
  };

  const handleCoachLogChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value;
    coachLogRef.current = val;
    setCoachLog(val);
  };

  const handleSaveCoachLog = async () => {
    const trimmedNota = coachLogRef.current.trim();
    if (!notaEditable || activeReporteId === null) return;
    if (!trimmedNota || trimmedNota === lastSavedNotaRef.current) {
      return;
    }

    const prevSavedNota = lastSavedNotaRef.current;
    lastSavedNotaRef.current = trimmedNota;
    setErrorMsg(null);

    try {
      if (onSaveNota) {
        await onSaveNota(trimmedNota);
      } else {
        const res = await actualizarEstadoDolor({
          reporteId: activeReporteId,
          nuevoEstado: estadoRef.current,
          nota: trimmedNota,
        });
        if (!res.ok) {
          lastSavedNotaRef.current = prevSavedNota;
          setErrorMsg(res.error || "No pudimos guardar. Reintentá.");
          return;
        }
      }

      setSaveSuccess(true);
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
      }
      saveTimeoutRef.current = setTimeout(() => {
        setSaveSuccess(false);
      }, 2000);
    } catch (err: any) {
      lastSavedNotaRef.current = prevSavedNota;
      setErrorMsg(mensajeDeError(err, "No pudimos guardar. Reintentá.", "coach.ficha.molestia"));
    }
  };

  const hayAnamnesis = Boolean(
    anamnesisData?.objetivo || anamnesisData?.frecuencia || anamnesisData?.molestiaPrevia || anamnesisData?.cirugias,
  );
  const isPainResolved = estado === "RESUELTO";

  return (
    <IslaCardShell
      id="salud_anamnesis"
      dataTestId="isla-salud-anamnesis"
      title="Salud"
      badge={
        hasActiveDolor ? (
          <Badge
            variant={estado === "RESUELTO" ? "success" : estado === "ATENDIDO" ? "secondary" : "warning"}
            data-testid="red-flags-alert"
          >
            {estado === "PENDIENTE" && <AlertTriangle className="s-ic s-ic-16" aria-hidden="true" />}
            {estado === "RESUELTO" ? "Resuelta" : estado === "ATENDIDO" ? "Atendida" : `Dolor en ${effectiveZona.toLowerCase()}`}
          </Badge>
        ) : null
      }
      isCollapsed={isCollapsed}
      onToggleCollapse={onToggleCollapse}
      isCanvasMode={isCanvasMode}
      isDragTarget={isDragTarget}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      onMoveUp={onMoveUp}
      onMoveDown={onMoveDown}
      onMoveLeft={onMoveLeft}
      onMoveRight={onMoveRight}
      onSeparateRow={onSeparateRow}
      onResizeWidth={onResizeWidth}
      currentWidth={currentWidth}
      isSharedRow={isSharedRow}
      onHide={onHide}
      canMoveUp={canMoveUp}
      canMoveDown={canMoveDown}
      canMoveLeft={canMoveLeft}
      canMoveRight={canMoveRight}
      compactSummary={
        <div className="flex items-center justify-between">
          <span>
            Clínica: {hasActiveDolor ? effectiveZona : "Sin dolor activo"} ·{" "}
            {estado === "RESUELTO"
              ? "Resuelta"
              : estado === "ATENDIDO"
              ? "Atendida"
              : "Pendiente"}{" "}
            · Anamnesis revisada
          </span>
        </div>
      }
    >
      <div className="s-isla-cuerpo space-y-3">
        {/* Alert de Salud (P07): "Dolor {nivel} · {zona} · EVA {n}" + estado + Cambiar ejercicio */}
        {hasActiveDolor ? (
          <Alert
            variant={alertVariant}
            data-testid="alert-salud"
            className="space-y-3"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle
                className={cn("s-ic s-ic-20 mt-0.5 shrink-0", effectiveEva >= 7 ? "text-danger-soft-foreground" : "text-warning-soft-foreground")}
                aria-hidden="true"
              />
              <div className="min-w-0">
                <AlertTitle className="m-0">
                  Dolor {nivelTexto} · {effectiveZona.toLowerCase()} · EVA {effectiveEva}
                </AlertTitle>
                <AlertDescription>
                  {[effectiveEjercicio, effectiveFecha].filter(Boolean).join(" · ") || "Molestia reportada"}
                  <span className="sr-only">
                    {" "}
                    · Zona {zonaCapitalizada} · Severidad {severidadLabel} · Estado{" "}
                    {estado === "RESUELTO" ? "Resuelta" : estado === "ATENDIDO" ? "Atendida" : "Pendiente"}
                  </span>
                </AlertDescription>
              </div>
            </div>

            <StudioTabs<EstadoDolor>
              value={estado}
              onChange={handleEstadoChange}
              options={SEGMENTED_OPTIONS}
              size="sm"
              aria-label="Estado de intervención"
              disabled={isUpdating}
              className="s-salud-estado w-full [&>button]:flex-1"
            />

            {onQuickSwap && !isPainResolved && (
              <StudioButton
                type="button"
                variant="default"
                size="sm"
                block
                onClick={onQuickSwap}
                className="gap-2"
              >
                <ArrowRightLeft className="s-ic s-ic-16" aria-hidden="true" />
                Cambiar ejercicio
              </StudioButton>
            )}
          </Alert>
        ) : (
          <Alert
            variant="default"
            data-testid="alert-salud-empty"
          >
            <AlertDescription className="flex items-center gap-2">
              <Check className="s-ic s-ic-16 shrink-0 text-success-soft-foreground" aria-hidden="true" />
              <span>Sin dolores activos.</span>
            </AlertDescription>
          </Alert>
        )}

        {/* El error de guardado se ve con o sin dolor activo (GOZS-1551) */}
        {errorMsg && (
          <div
            role="alert"
            data-testid="salud-error-alert"
            className="s-t-sec flex items-center justify-between gap-2 text-danger-soft-foreground"
          >
            <span>{errorMsg}</span>
            <StudioButton variant="link" size="sm" onClick={() => setErrorMsg(null)}>
              Descartar
            </StudioButton>
          </div>
        )}

        {/* Nota de intervención: un único guardado al salir del campo (onBlur) */}
        <Field
          data-testid="nota-intervencion-block"
          htmlFor={`nota-intervencion-${alumnoId}`}
          label={
            <>
              Nota de intervención
              <span className="sr-only"> (bitácora de intervención del entrenador)</span>
            </>
          }
          labelAccessory={
            saveSuccess ? (
              <span
                data-testid="nota-intervencion-guardado"
                className="s-t-sec inline-flex items-center gap-1 text-success-soft-foreground"
              >
                <Check className="s-ic s-ic-16" aria-hidden="true" /> Guardado
              </span>
            ) : (
              <span className="s-t-sec text-subtle-foreground">Se guarda al salir del campo.</span>
            )
          }
        >
          <Textarea
            id={`nota-intervencion-${alumnoId}`}
            data-testid="nota-intervencion-textarea"
            value={coachLog}
            onChange={handleCoachLogChange}
            onBlur={handleSaveCoachLog}
            disabled={!notaEditable}
            rows={2}
            className="!min-h-16"
            placeholder="Pauta o ajuste indicado para este caso"
            aria-label="Nota de intervención"
          />
        </Field>

        {/* Resumen de anamnesis (cuestionario inicial) */}
        <div data-testid="anamnesis-summary-collapsible" className="space-y-3">
          {hayAnamnesis && (
          <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-3">
            {[
              { k: "Objetivo", v: anamnesisData?.objetivo },
              { k: "Frecuencia", v: anamnesisData?.frecuencia },
              { k: "Molestia previa", v: anamnesisData?.molestiaPrevia },
              { k: "Cirugías", v: anamnesisData?.cirugias },
            ].map((item) => (
              <div key={item.k} className="min-w-0">
                <dt className="s-t-sec text-subtle-foreground">{item.k}</dt>
                <dd className="s-t-strong m-0 truncate text-foreground">{item.v || "—"}</dd>
              </div>
            ))}
          </dl>
          )}

          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <span className="s-t-sec text-muted-foreground">{estadoCuestionario}</span>
            {cuestionarioNode && (
              <StudioButton
                variant="link"
                size="sm"
                onClick={() => setAnamnesisCollapsed((prev) => !prev)}
                aria-expanded={!anamnesisCollapsed}
                aria-label={anamnesisCollapsed ? "Ver cuestionario inicial completo" : undefined}
              >
                {anamnesisCollapsed ? "Ver cuestionario" : "Ocultar cuestionario"}
              </StudioButton>
            )}
          </div>

          {!anamnesisCollapsed && cuestionarioNode && (
            <div className="pt-2 border-t border-border">{cuestionarioNode}</div>
          )}
        </div>
      </div>
    </IslaCardShell>
  );
}
