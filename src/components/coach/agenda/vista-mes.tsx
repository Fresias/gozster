"use client";

import { Calendar } from "@/components/ui/icons";
import { AgendaMesDia } from "@/components/ui/agenda";
import { Card } from "@/components/ui/card";
import { NOMBRE_ACTIVIDAD } from "@/components/ui/days-strip";
import { useVidrio } from "@/components/coach/glass";
import { claveDia, horaLocal } from "@/lib/clases";
import { LeyendaActividades } from "./leyenda-actividades";
import { NavegacionAgenda } from "./navegacion-agenda";
import type { Agenda } from "./use-agenda";

/** Vista Mes: elegir un día lleva a su semana. */
export function VistaMes({ agenda }: { agenda: Agenda }) {
  const vidrio = useVidrio();
  const { vista, setVista, hoy, dia, setDia, setClaseId, diasMes, clasesMes, feriados, navegarFecha, irAHoy } = agenda;
  const navegacion = <NavegacionAgenda vista={vista} navegarFecha={navegarFecha} irAHoy={irAHoy} />;

  return (
    <div className="space-y-3">
    {navegacion}
    <Card className="s-agenda-mes space-y-4 p-5" data-testid="month-calendar-grid">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="s-t-bs m-0">Calendario mensual</h2>
        <span className="s-t-sec text-subtle-foreground">
          Elegí un día para ver sus clases.
        </span>
        {vidrio && <LeyendaActividades />}
      </div>

      <div className="s-mes grid grid-cols-7">
        {["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"].map((rot) => (
          <span key={rot} className="s-mes__rot">
            {rot}
          </span>
        ))}
        {diasMes.map((d) => {
          const clasesDia = clasesMes.filter((c) => claveDia(c.inicio) === d.clave);
          const esSeleccionado = dia === d.clave;
          const feriado = feriados[d.clave];
          const esHoy = d.clave === hoy;
          return (
            <AgendaMesDia
              key={d.clave}
              onClick={() => {
                setDia(d.clave);
                setClaseId(null);
                setVista("semana");
              }}
              hoy={esHoy}
              seleccionado={esSeleccionado}
              feriado={Boolean(feriado)}
              fueraDelMes={!d.esMesActual}
              className="min-h-20 text-left"
              data-testid="month-day-cell"
            >
              <span className="flex items-center justify-between gap-1">
                <b
                  className={
                    esHoy
                      ? "inline-flex h-6 w-6 items-center justify-center rounded-full bg-primary text-primary-foreground tabular-nums"
                      : "tabular-nums"
                  }
                >
                  {d.numero}
                </b>
                {esHoy && <span className="s-t-sec text-muted-foreground">Hoy</span>}
              </span>

              {feriado && (
                <span className="s-mes__ev text-muted-foreground">
                  <Calendar className="s-ic s-ic-16 h-4 w-4 shrink-0" aria-hidden="true" />
                  {feriado.nombre}
                </span>
              )}

              {clasesDia.slice(0, 2).map((c) => (
                <span
                  key={c.id}
                  className={`s-mes__ev${c.estado === "CANCELADA" ? " line-through" : ""}`}
                  data-actividad={c.actividad === "FUNCIONAL" ? "funcional" : "boxeo"}
                  data-estado={c.estado === "CANCELADA" ? "cancelada" : undefined}
                >
                  <i
                    className={c.actividad === "FUNCIONAL" ? "s-dot s-dot--funcional" : "s-dot s-dot--boxeo"}
                    aria-hidden="true"
                  />
                  <span className="tabular-nums">{horaLocal(c.inicio)}</span>{" "}
                  {vidrio ? NOMBRE_ACTIVIDAD[c.actividad] : c.actividad}
                </span>
              ))}
              {clasesDia.length > 2 && (
                <span className="s-t-sec text-subtle-foreground">+{clasesDia.length - 2} más</span>
              )}
            </AgendaMesDia>
          );
        })}
      </div>
    </Card>
    </div>
  );
}
