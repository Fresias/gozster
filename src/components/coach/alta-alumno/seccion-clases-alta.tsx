"use client";

import { Calendar } from "@/components/ui/icons";
import { Badge } from "@/components/ui/badge";
import { OptionCardGroup, OptionCard } from "@/components/ui/option-card";
import type { ConfigActividadSelector } from "@/components/coach/actividades-frecuencia-selector";
import { SECCION_CLASES, topeClasesFijas, type HorarioClaseDisponible, type ActividadTipo } from "./datos-alta";

interface PropsSeccionClasesAlta {
  clasesFijasSeleccionadas: string[];
  horariosFiltrados: HorarioClaseDisponible[];
  fijasDeActividad: (ids: string[], act: ActividadTipo) => number;
  actividades: Record<ActividadTipo, ConfigActividadSelector>;
  toggleClaseFija: (horarioId: string) => void;
}

/** Alta, paso «Clases fijas»: horarios de las actividades elegidas. */
export function SeccionClasesAlta({
  clasesFijasSeleccionadas,
  horariosFiltrados,
  fijasDeActividad,
  actividades,
  toggleClaseFija,
}: PropsSeccionClasesAlta) {
  "use no memo"; // Igual que el alta antes de partirla: sin React Compiler.
  return (
    <section id={SECCION_CLASES} className="s-bloque s-bloque--borde grid gap-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="s-bloque__tit">
            <Calendar className="s-ic s-ic-20" aria-hidden="true" /> Clases fijas semanales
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
  );
}
