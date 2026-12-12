"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { AlertCircle } from "@/components/ui/icons";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { StudioButton } from "@/components/coach/glass";
import {
  asignarClaseFijaRpc,
  listarClasesFijasAlumno,
  listarHorariosActivos,
  quitarClaseFijaRpc,
  type ClaseFijaAlumno,
  type HorarioFijo,
} from "@/services/clases-fijas-service";

const DIAS = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
const etiqueta = (h: { actividad: string; dia_semana: number; hora_inicio: string }) =>
  `${DIAS[h.dia_semana] ?? "?"} ${h.hora_inicio.slice(0, 5)} · ${h.actividad}`;

/** Clases fijas del alumno: lista, alta (RPC asignar_clase_fija) y baja (RPC quitar_clase_fija). */
export function ClasesFijasPanel({ alumnoId }: { alumnoId: string }) {
  const [fijas, setFijas] = React.useState<ClaseFijaAlumno[]>([]);
  const [horarios, setHorarios] = React.useState<HorarioFijo[]>([]);
  const [elegido, setElegido] = React.useState("");
  const [cargando, setCargando] = React.useState(true);
  const [ocupado, setOcupado] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const recargar = React.useCallback(async () => {
    try {
      const [f, h] = await Promise.all([listarClasesFijasAlumno(alumnoId), listarHorariosActivos()]);
      setFijas(f);
      setHorarios(h);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No pudimos cargar las clases fijas.");
    } finally {
      setCargando(false);
    }
  }, [alumnoId]);

  React.useEffect(() => {
    void recargar();
  }, [recargar]);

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
  );
}
