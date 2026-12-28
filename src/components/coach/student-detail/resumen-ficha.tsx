import * as React from "react";
import { StudioKpi } from "@/components/coach/glass";
import { MontoOculto } from "@/components/coach/monto-oculto";
import type { HistoricalLoadEntry } from "@/types/historial";
import type { FilaMarca } from "@/lib/ficha-marcas";
import { etiquetaNivelDolor, nivelDesdeEva, type DolorActivo } from "@/lib/dolor";
import { CUOTA, type EstadoCuota } from "@/lib/estado-cuota";
import { fechaCorta, fechaDiaMes, tiempoRelativoAr } from "@/lib/fechas-ar";
import { formatearNumero, formatearPorcentaje } from "@/lib/formato";
import { frecuenciaSemanal, ordenarSesiones, resumenUnRM } from "./calculos-ficha";

export interface ResumenFichaProps {
  /** null = quien mira no tiene permiso para ver montos: la tarjeta no dice nada de la cuota. */
  cuota: { estado: EstadoCuota; plan?: string; vencimiento?: string | null; monto?: string } | null;
  historialCargas: HistoricalLoadEntry[];
  totalSesiones?: number;
  primeraSesionFecha?: string | null;
  mejoresServidor?: FilaMarca[];
  dolor: DolorActivo | null;
}

const ESTADO_DOLOR = { PENDIENTE: "pendiente", ATENDIDO: "atendida", RESUELTO: "resuelta" } as const;

function pieCuota({ estado, vencimiento, monto }: NonNullable<ResumenFichaProps["cuota"]>): string {
  if (estado === "SIN_PLAN") return "Sin membresía activa";
  const corre = estado === "AL_DIA" || estado === "POR_VENCER" || estado === "VENCIDA";
  const fecha = corre && vencimiento ? `${estado === "VENCIDA" ? "Venció" : "Vence"} el ${fechaCorta(vencimiento)}` : null;
  return [fecha, monto].filter(Boolean).join(" · ");
}

/** Resumen de la ficha: cuota, última sesión, 1RM y salud, con los mismos datos que ya leen las islas. */
export function ResumenFicha({
  cuota,
  historialCargas,
  totalSesiones,
  primeraSesionFecha,
  mejoresServidor,
  dolor,
}: ResumenFichaProps) {
  const sesiones = React.useMemo(() => ordenarSesiones(historialCargas), [historialCargas]);
  const unRM = React.useMemo(() => resumenUnRM(historialCargas, mejoresServidor), [historialCargas, mejoresServidor]);
  const ultima = sesiones[sesiones.length - 1];
  const total = totalSesiones ?? sesiones.length;
  const frecuencia = frecuenciaSemanal(sesiones, totalSesiones, primeraSesionFecha);

  const activo = dolor && dolor.estado !== "RESUELTO" && dolor.eva > 0 ? dolor : null;
  const nivel = activo ? nivelDesdeEva(activo.eva, activo.es_sintoma_alarma || activo.severidad === "CRITICA") : null;
  const textoNivel = nivel ? etiquetaNivelDolor(nivel).toLowerCase() : "";
  const zona = activo?.zona_articular ?? "";

  return (
    <div className="s-ficha-resumen" data-testid="ficha-resumen">
      {cuota ? (
        <StudioKpi
          testId="ficha-resumen-cuota"
          label="Cuota"
          periodo={cuota.plan}
          value={CUOTA[cuota.estado].rotulo}
          tone={cuota.estado === "VENCIDA" ? "danger" : "default"}
          subtitle={pieCuota(cuota)}
        />
      ) : (
        <StudioKpi
          testId="ficha-resumen-cuota"
          label="Cuota"
          value={<MontoOculto testId="ficha-resumen-cuota-oculta" />}
          tone="muted"
          subtitle="Sin permiso para ver montos"
        />
      )}
      <StudioKpi
        testId="ficha-resumen-sesion"
        label="Última sesión"
        periodo={`${total} en total`}
        value={ultima ? fechaDiaMes(ultima.sesion.fecha) : "—"}
        tone={ultima ? "default" : "muted"}
        subtitle={ultima ? (frecuencia ? `${frecuencia} sesiones por semana` : "Primera sesión") : "Todavía no registró sesiones"}
      />
      <StudioKpi
        testId="ficha-resumen-1rm"
        label="1RM estimado"
        periodo={unRM?.ejercicio}
        value={unRM ? `${formatearNumero(unRM.kg)} kg` : "—"}
        tone={unRM ? "default" : "muted"}
        subtitle={
          !unRM
            ? "Sin series registradas"
            : unRM.cambioPct === null
              ? "Sin comparación en los últimos 2 meses"
              : `${unRM.cambioPct > 0 ? "+" : unRM.cambioPct < 0 ? "−" : ""}${formatearPorcentaje(Math.abs(unRM.cambioPct), 0)} en los últimos 2 meses`
        }
      />
      <StudioKpi
        testId="ficha-resumen-salud"
        label="Salud"
        periodo={activo?.fecha_reporte ? tiempoRelativoAr(activo.fecha_reporte) : undefined}
        value={
          !activo ? (
            "Sin dolor"
          ) : textoNivel === "alto" ? (
            `Dolor ${textoNivel}`
          ) : (
            <span className="text-warning-soft-foreground">Dolor {textoNivel}</span>
          )
        }
        tone={textoNivel === "alto" ? "danger" : "default"}
        subtitle={
          activo
            ? [zona && zona.charAt(0).toUpperCase() + zona.slice(1).toLowerCase(), `EVA ${activo.eva}`, ESTADO_DOLOR[activo.estado]]
                .filter(Boolean)
                .join(" · ")
            : "Sin molestias activas"
        }
      />
    </div>
  );
}
