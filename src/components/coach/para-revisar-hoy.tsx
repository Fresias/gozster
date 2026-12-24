"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { ListRow } from "@/components/ui/list-row";
import { StatusBadge } from "@/components/ui/status-badge";
import { FilterBar } from "@/components/ui/toolbar";
import { AlertTriangle } from "@/components/ui/icons-iniciales";
import { type DolorActivo } from "@/lib/dolor";
import { useCobrosStore } from "@/store/use-cobros-store";
import { getDemoCriticalAlerts } from "@/components/coach/critical-alerts-data";
import { useDemoAlertEstados } from "@/components/coach/critical-alerts-store";
import { StudioButton } from "@/components/coach/glass";
import { PersonaFila } from "@/components/coach/persona-fila";
import {
  armarPendientes,
  ROTULO_PENDIENTE,
  TIPOS_PENDIENTE,
  type AlumnoPendiente,
  type CuotaPendiente,
  type MolestiaPendiente,
  type Pendiente,
  type TipoPendiente,
} from "@/lib/pendientes-hoy";

export interface ParaRevisarHoyProps {
  molestias?: DolorActivo[];
  cuotasVencidas?: CuotaPendiente[];
  sinRutina?: AlumnoPendiente[];
  /** null = todavía no se sabe: el filtro va sin cuenta. */
  sinEntrenar?: AlumnoPendiente[] | null;
  /** Sin permiso de montos no hay filtro de cuota. */
  veCuotas?: boolean;
  onSelectAlumno?: (alumnoId: string) => void;
  onGestionarCobro?: (alumnoId: string) => void;
  onAsignarRutina?: (alumnoId: string) => void;
  onEscribirle?: (alumnoId: string) => void;
  isLiveMode?: boolean;
  /** Faltan alumnos por leer: las listas son de los ya leídos y las cuentas salen del servidor. */
  parcial?: PendientesParciales | null;
  /** Informa cuántos alumnos hay para revisar (para el subtítulo del saludo). */
  onTotalChange?: (total: number) => void;
  className?: string;
}

export interface PendientesParciales {
  revisados: number;
  total?: number;
  /** Cuenta real por motivo; el que falta no se sabe y se muestra como mínimo («3+»). */
  totales: Partial<Record<TipoPendiente, number>>;
  cargando: boolean;
  onRevisarTodos: () => void;
}

const SIN_ALUMNOS: AlumnoPendiente[] = [];
/** Filas a la vista antes de «Ver los N pendientes»; en celular entran menos. */
const FILAS = 6;
const FILAS_CELULAR = 4;

const TESTID_FILA: Readonly<Record<TipoPendiente, string>> = {
  dolor: "revisar-item-molestia",
  cuota: "revisar-item-cuota",
  sin_rutina: "revisar-item-sin-rutina",
  sin_entrenar: "revisar-item-sin-entrenar",
};

const ACCION: Readonly<Record<TipoPendiente, string>> = {
  dolor: "Ver ficha",
  cuota: "Renovar",
  sin_rutina: "Asignar",
  sin_entrenar: "Escribirle",
};

const NOMBRE_ACCION: Readonly<Record<TipoPendiente, (nombre: string) => string>> = {
  dolor: (n) => `Ver ficha de ${n}`,
  cuota: (n) => `Renovar la cuota de ${n}`,
  sin_rutina: (n) => `Asignar rutina a ${n}`,
  sin_entrenar: (n) => `Escribirle a ${n}`,
};

/**
 * «Para revisar hoy» de Inicio: dolor, cuotas vencidas, alumnos sin rutina y sin entrenar en una lista,
 * con un filtro por motivo y una acción por fila. El criterio y el orden están en `lib/pendientes-hoy.ts`.
 * Tocar a la persona abre su ficha; el botón hace lo que pide ese motivo.
 */
export function ParaRevisarHoy({
  molestias: molestiasProp,
  cuotasVencidas: cuotasProp,
  sinRutina = SIN_ALUMNOS,
  sinEntrenar = SIN_ALUMNOS,
  veCuotas = true,
  onSelectAlumno,
  onGestionarCobro,
  onAsignarRutina,
  onEscribirle,
  isLiveMode = false,
  parcial,
  onTotalChange,
  className,
}: ParaRevisarHoyProps) {
  const cobrosStore = useCobrosStore((s) => s.cobros);
  const demoEstados = useDemoAlertEstados((s) => s.estados);

  const molestias = React.useMemo<MolestiaPendiente[]>(() => {
    if (molestiasProp !== undefined) {
      return molestiasProp
        .filter((m) => !m.estado || String(m.estado).toUpperCase() === "PENDIENTE")
        .map((m) => ({
          id: m.id,
          // Sin alumno, cada reporte cuenta por separado.
          alumnoId: m.alumno_id || m.id,
          alumnoNombre: m.alumno_nombre || "Alumno",
          zona: m.zona_articular || "Articular",
          eva: typeof m.eva === "number" ? m.eva : 5,
          esAlarma: Boolean((m as { es_sintoma_alarma?: boolean }).es_sintoma_alarma || m.severidad === "CRITICA"),
          fecha: m.fecha_reporte ?? undefined,
        }));
    }
    if (isLiveMode) return [];
    // Sin modo real: las alertas de ejemplo.
    return getDemoCriticalAlerts()
      .filter((a) => a.type === "DOLOR" && (demoEstados[a.id] || a.estado || "PENDIENTE") === "PENDIENTE")
      .map((a, idx) => ({
        id: a.id,
        alumnoId: a.alumnoId,
        alumnoNombre: a.alumnoNombre,
        zona: a.zona || "Articular",
        eva: a.severidad === "CRITICA" || a.esSintomaAlarma ? 8 : idx === 1 ? 7 : 5,
        esAlarma: a.severidad === "CRITICA" || Boolean(a.esSintomaAlarma),
        fecha: a.fecha,
      }));
  }, [molestiasProp, demoEstados, isLiveMode]);

  const cuotas = React.useMemo<CuotaPendiente[]>(() => {
    if (!veCuotas) return [];
    if (cuotasProp !== undefined) return cuotasProp;
    return isLiveMode ? [] : cobrosStore.filter((c) => c.estado === "VENCIDO");
  }, [veCuotas, cuotasProp, cobrosStore, isLiveMode]);

  const { todo, porTipo } = React.useMemo(
    () => armarPendientes({ molestias, cuotas, sinRutina, sinEntrenar: sinEntrenar ?? SIN_ALUMNOS }),
    [molestias, cuotas, sinRutina, sinEntrenar],
  );

  const [filtro, setFiltro] = React.useState<TipoPendiente | "todo">("todo");
  const [abierto, setAbierto] = React.useState(false);
  const filas = filtro === "todo" ? todo : porTipo[filtro];
  const visibles = abierto ? filas : filas.slice(0, FILAS);

  // Con la lista parcial, «Todo» es al menos el motivo más numeroso.
  const total = Math.max(todo.length, ...Object.values(parcial?.totales ?? {}));
  const mas = parcial ? "+" : "";
  React.useEffect(() => {
    onTotalChange?.(total);
  }, [onTotalChange, total]);

  const alTocar: Record<TipoPendiente, ((id: string) => void) | undefined> = {
    dolor: onSelectAlumno,
    cuota: onGestionarCobro,
    sin_rutina: onAsignarRutina ?? onSelectAlumno,
    sin_entrenar: onEscribirle,
  };

  return (
    <Card
      role="region"
      aria-labelledby="hoy-t"
      data-testid="para-revisar-hoy-container"
      className={cn("flex flex-col", className)}
    >
      <div className="s-card__cab s-card__cab--pila border-b border-border">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h2 id="hoy-t" className="s-t-bs text-base font-semibold text-foreground m-0">
            Para revisar hoy
          </h2>
          <span className="s-t-sec hidden sm:inline text-xs text-subtle-foreground">Ordenado por prioridad · una fila por alumno</span>
        </div>
        {(total > 0 || parcial) && (
          <FilterBar<TipoPendiente | "todo">
            aria-label="Filtrar pendientes por motivo"
            data-testid="revisar-filtro"
            value={filtro}
            onChange={(v) => {
              setFiltro(v);
              setAbierto(false);
            }}
            options={[
              { value: "todo", label: "Todo", count: `${total}${mas}` },
              ...TIPOS_PENDIENTE.filter((t) => t !== "cuota" || veCuotas).map((t) => ({
                value: t,
                label: ROTULO_PENDIENTE[t],
                count: t === "sin_entrenar" && sinEntrenar === null ? undefined : (parcial?.totales[t] ?? `${porTipo[t].length}${t === "dolor" ? "" : mas}`),
              })),
            ]}
          />
        )}
      </div>

      {filas.length === 0 ? (
        <EmptyState
          data-testid="para-revisar-hoy-empty"
          title={parcial ? "Nadie entre los alumnos leídos." : total === 0 ? "Nada urgente por hoy." : "Nadie con este motivo."}
          description={
            parcial
              ? "Falta revisar al resto."
              : total === 0
              ? "No hay dolores sin atender, cuotas vencidas ni alumnos sin rutina o sin entrenar."
              : "Probá con otro filtro."
          }
          bordered={false}
          size="compact"
          className="flex-1 justify-center"
        />
      ) : (
        <ul data-testid="para-revisar-hoy-list" className="m-0 flex list-none flex-col divide-y divide-border p-0">
          {visibles.map((item, i) => (
            <FilaPendiente
              key={item.clave}
              item={item}
              className={!abierto && i >= FILAS_CELULAR ? "hidden sm:flex" : "flex"}
              onAbrir={onSelectAlumno}
              onAccion={alTocar[item.tipo]}
            />
          ))}
        </ul>
      )}

      {filas.length > FILAS_CELULAR && (
        <div className={cn("s-card__pie border-t border-border", filas.length <= FILAS && "sm:hidden")}>
          <StudioButton
            type="button"
            variant="link"
            size="sm"
            onClick={() => setAbierto((v) => !v)}
            aria-expanded={abierto}
            data-testid="revisar-ver-todos"
          >
            {abierto ? "Ver menos" : `Ver los ${filas.length} pendientes`}
          </StudioButton>
        </div>
      )}
      {parcial && (
        <div className="s-card__pie flex flex-wrap items-center gap-x-3 border-t border-border" data-testid="revisar-parcial">
          <span className="s-t-sec text-xs text-muted-foreground">
            Lista de los primeros {parcial.revisados}
            {parcial.total ? ` de ${parcial.total}` : ""} alumnos.
          </span>
          <StudioButton type="button" variant="link" size="sm" disabled={parcial.cargando} onClick={parcial.onRevisarTodos}>
            {parcial.cargando ? "Revisando…" : "Revisar a todos"}
          </StudioButton>
        </div>
      )}
    </Card>
  );
}

function FilaPendiente({
  item,
  className,
  onAbrir,
  onAccion,
}: {
  item: Pendiente;
  className: string;
  onAbrir?: (alumnoId: string) => void;
  onAccion?: (alumnoId: string) => void;
}) {
  return (
    <li className={cn("s-revisar items-center gap-3", className)} data-tipo={item.tipo}>
      <ListRow
        className="s-revisar__persona"
        onClick={() => onAbrir?.(item.alumnoId)}
        data-testid={TESTID_FILA[item.tipo]}
        title={<PersonaFila nombre={item.alumnoNombre} subtitulo={item.detalle} />}
        trailing={
          <StatusBadge
            variant={item.tono}
            size="sm"
            className="s-revisar__motivo whitespace-nowrap"
            icon={item.tipo === "dolor" && item.tono !== "neutral" ? <AlertTriangle className="s-ic" aria-hidden="true" /> : undefined}
          >
            {item.insignia}
          </StatusBadge>
        }
      />
      {onAccion && (
        <span className="s-revisar__accion">
          {/* Uno por fila: `plano`, sin una lente de vidrio por fila. */}
          <StudioButton
            plano
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onAccion(item.alumnoId)}
            aria-label={NOMBRE_ACCION[item.tipo](item.alumnoNombre)}
            data-testid={`revisar-accion-${item.tipo}`}
          >
            {ACCION[item.tipo]}
          </StudioButton>
        </span>
      )}
    </li>
  );
}
