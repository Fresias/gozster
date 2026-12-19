"use client";

import * as React from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { AlertCircle } from "@/components/ui/icons";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { StudioButton } from "@/components/coach/glass";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import {
  asignarClaseFijaRpc,
  listarHorariosActivosCacheados,
  obtenerClasesFijasAlumno,
  quitarClaseFijaRpc,
  type ClaseFijaAlumno,
  type CupoClasesAlumno,
  type HorarioFijo,
} from "@/services/clases-fijas-service";

const DIAS = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
const etiqueta = (h: { actividad: string; dia_semana: number; hora_inicio: string }) =>
  `${DIAS[h.dia_semana] ?? "?"} ${h.hora_inicio.slice(0, 5)} · ${h.actividad}`;

/**
 * Clases fijas del alumno: lista, alta (RPC asignar_clase_fija) y baja (RPC quitar_clase_fija), con el cupo del
 * ciclo arriba. OPT-03: fijas y cupo llegan en 1 RPC (`clases_fijas_alumno`); los horarios activos se piden una
 * vez por sesión. `claveCupo` cambia cuando cambian las actividades del alumno y fuerza a releer.
 */
export function ClasesFijasPanel({ alumnoId, claveCupo }: { alumnoId: string; claveCupo?: string }) {
  const userId = useCoachStudioStore((s) => s.currentUserId);
  const [fijas, setFijas] = React.useState<ClaseFijaAlumno[]>([]);
  const [cupo, setCupo] = React.useState<CupoClasesAlumno[] | null>(null);
  const [horarios, setHorarios] = React.useState<HorarioFijo[]>([]);
  const [elegido, setElegido] = React.useState("");
  const [cargando, setCargando] = React.useState(true);
  const [ocupado, setOcupado] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const recargar = React.useCallback(async () => {
    try {
      const [datos, h] = await Promise.all([obtenerClasesFijasAlumno(alumnoId), listarHorariosActivosCacheados(userId)]);
      setFijas(datos.fijas);
      setCupo(datos.cupo);
      setHorarios(h);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No pudimos cargar las clases fijas.");
    } finally {
      setCargando(false);
    }
  }, [alumnoId, userId]);

  React.useEffect(() => {
    void recargar();
  }, [recargar, claveCupo]);

  const ejecutar = async (accion: () => Promise<unknown>) => {
    setOcupado(true);
    try {
      await accion();
      setElegido("");
      await recargar();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No pudimos completar la acción.");
    } finally {
      setOcupado(false);
    }
  };

  const disponibles = horarios.filter((h) => !fijas.some((f) => f.horario_id === h.id));

  return (
    <>
      <CupoClasesPanel filas={cupo} />
      <Card data-testid="clases-fijas-panel">
        <CardHeader>
          <CardTitle>Clases fijas</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {cargando ? (
            <div role="status" aria-label="Cargando…" className="space-y-2">
              <Skeleton shape="text" />
              <Skeleton shape="text" />
            </div>
          ) : fijas.length === 0 ? (
            <EmptyState title="Sin clases fijas asignadas." size="inline" bordered={false} />
          ) : (
            <ul className="divide-y divide-border">
              {fijas.map((f) => (
                <li key={f.id} className="flex items-center justify-between gap-2 py-2">
                  <span className="s-t-body">{etiqueta(f)}</span>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={ocupado}
                    aria-label={`Quitar clase fija ${etiqueta(f)}`}
                    onClick={() => ejecutar(() => quitarClaseFijaRpc(f.id))}
                  >
                    Quitar
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex gap-2">
            <Select
              aria-label="Horario a fijar"
              value={elegido}
              onChange={(e) => setElegido(e.target.value)}
              className="min-w-0 flex-1"
              placeholder="Elegí un horario…"
              options={disponibles.map((h) => ({ value: h.id, label: etiqueta(h) }))}
            />
            <StudioButton
              disabled={!elegido || ocupado}
              onClick={() => ejecutar(() => asignarClaseFijaRpc(elegido, alumnoId))}
            >
              Fijar
            </StudioButton>
          </div>
          {error && (
            <p role="alert" className="s-field__error s-c-error s-t-body m-0 text-danger-soft-foreground">
              <AlertCircle className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />
              {error}
            </p>
          )}
        </CardContent>
      </Card>
    </>
  );
}

const NOMBRE_ACTIVIDAD: Record<CupoClasesAlumno["actividad"], string> = { FUNCIONAL: "Funcional", BOXEO: "Boxeo" };
const fechaCorta = (iso: string) => {
  const [, m, d] = iso.split("-");
  return `${d}/${m}`;
};
const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

/**
 * GOZS-1494: clases del ciclo de cobro vigente para quien no tiene días fijos.
 * Con cupo (2x = 8, 4x = 16) muestra las restantes y avisa al llegar a 0 (no bloquea);
 * en pase libre no hay contador, solo asistencias. Sin filas (días fijos o rutinas) no renderiza.
 * OPT-03: es solo vista; las filas llegan con `clases_fijas_alumno` desde `ClasesFijasPanel`.
 */
export function CupoClasesPanel({ filas }: { filas: CupoClasesAlumno[] | null }) {
  if (!filas || filas.length === 0) return null;

  return (
    <Card data-testid="cupo-clases-panel">
      <CardHeader>
        <CardTitle>Clases del ciclo</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {filas.map((f) => {
          const ciclo = `Ciclo ${fechaCorta(f.ciclo_inicio)} al ${fechaCorta(f.ciclo_fin)}`;
          if (f.cupo_mensual === null || f.clases_restantes === null) {
            return (
              <div key={f.actividad} data-testid={`cupo-clases-${f.actividad}`} className="space-y-1">
                <p className="s-t-strong m-0">{NOMBRE_ACTIVIDAD[f.actividad]} · Pase libre</p>
                <p className="s-t-body m-0" data-testid={`cupo-asistencias-${f.actividad}`}>
                  {plural(f.clases_usadas, "asistencia", "asistencias")} en el ciclo
                </p>
                <p className="s-t-sec m-0 text-muted-foreground">{ciclo}</p>
              </div>
            );
          }
          const agotado = f.clases_restantes <= 0;
          const restantes = Math.max(f.clases_restantes, 0);
          return (
            <div key={f.actividad} data-testid={`cupo-clases-${f.actividad}`} className="space-y-1">
              <p className="s-t-strong m-0">{NOMBRE_ACTIVIDAD[f.actividad]} · sin días fijos</p>
              <p className="s-t-body m-0" data-testid={`cupo-restantes-${f.actividad}`}>
                {plural(restantes, "clase restante", "clases restantes")} de {f.cupo_mensual}
              </p>
              <p className="s-t-sec m-0 text-muted-foreground">
                {plural(f.clases_usadas, "asistencia", "asistencias")} · {ciclo}
              </p>
              {agotado && (
                <Alert variant="warning" data-testid={`cupo-agotado-${f.actividad}`}>
                  <AlertTitle>Cupo agotado</AlertTitle>
                  <AlertDescription>
                    {f.clases_usadas > f.cupo_mensual
                      ? `Usó ${f.clases_usadas} de ${f.cupo_mensual} clases: ${plural(f.clases_usadas - f.cupo_mensual, "clase", "clases")} por encima del cupo.`
                      : `Usó las ${f.cupo_mensual} clases del ciclo.`}{" "}
                    Las asistencias se siguen registrando.
                  </AlertDescription>
                </Alert>
              )}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
