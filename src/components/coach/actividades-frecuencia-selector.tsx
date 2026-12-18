import * as React from "react";
import { ChipButton } from "@/components/ui/chip";
import { Check, Dumbbell, Flame, Smartphone } from "@/components/ui/icons";
import { OptionCard } from "@/components/ui/option-card";
import { cupoMensualPorFrecuencia, detalleFrecuenciaActividad } from "@/lib/alumno-actividades";

export type ActividadSelector = "FUNCIONAL" | "BOXEO" | "RUTINAS";

export type ConfigActividadSelector = {
  habilitada: boolean;
  veces_por_semana: number;
  pase_libre: boolean;
  sin_dias_fijos: boolean;
};

/** Actividades del alta: datos de presentación; los `data-testid` son los de siempre. */
export const ACTIVIDADES_ALTA = [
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

export interface ActividadesFrecuenciaSelectorProps {
  actividades: Record<ActividadSelector, ConfigActividadSelector>;
  onToggle: (act: ActividadSelector) => void;
  onPaseLibre: (act: ActividadSelector, paseLibre: boolean) => void;
  onVeces: (act: ActividadSelector, veces: number) => void;
  onSinDiasFijos?: (act: ActividadSelector, sinDiasFijos: boolean) => void;
  /** GOZS-1586: actividades que no se ofrecen (p. ej. las que el alumno ya tiene contratadas). */
  excluir?: readonly ActividadSelector[];
}

/**
 * Tarjetas de actividad + frecuencia semanal del alta (GOZS-224 / GOZS-246 / GOZS-1494).
 * GOZS-1586: compartidas con «Agregar actividad» de la ficha del alumno.
 */
export function ActividadesFrecuenciaSelector({
  actividades,
  onToggle,
  onPaseLibre,
  onVeces,
  onSinDiasFijos,
  excluir = [],
}: ActividadesFrecuenciaSelectorProps) {
  return (
    <div className="grid gap-2">
      {ACTIVIDADES_ALTA.filter((def) => !excluir.includes(def.tipo)).map((def) => {
        const cfg = actividades[def.tipo];
        return (
          <div key={def.tipo} data-testid={def.cardTestId} className="s-opciones">
            <OptionCard
              type="checkbox"
              checked={cfg.habilitada}
              onChange={() => onToggle(def.tipo)}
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
                  onClick={() => onPaseLibre(def.tipo, !cfg.pase_libre)}
                  data-testid={def.paseLibreTestId}
                >
                  Pase libre
                </ChipButton>
                <span className="s-t-sec text-muted-foreground">o</span>
                {Array.from({ length: def.maxVeces }, (_, i) => i + 1).map((veces) => (
                  <ChipButton
                    key={veces}
                    pressed={!cfg.pase_libre && cfg.veces_por_semana === veces}
                    onClick={() => onVeces(def.tipo, veces)}
                    data-testid={`${def.vecesTestId}${veces}`}
                  >
                    {veces}x
                  </ChipButton>
                ))}
              </div>
              {!cfg.pase_libre && onSinDiasFijos && (
                <div className="flex flex-wrap items-center gap-2">
                  <ChipButton
                    pressed={cfg.sin_dias_fijos}
                    icon={cfg.sin_dias_fijos ? <Check className="s-ic s-ic-16" aria-hidden="true" /> : undefined}
                    onClick={() => onSinDiasFijos(def.tipo, !cfg.sin_dias_fijos)}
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
  );
}
