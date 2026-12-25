import type { ActivityFeedItem } from "@/components/coach/student-detail/islas";
import type { CriticalAlert } from "@/components/coach/critical-alerts-data";
import { claveDia, horaLocal } from "@/lib/clases";
import { diaSemanaCorto, diasCalendarioAr, fechaCorta, fechaDiaMes } from "@/lib/fechas-ar";
import type { HistoricalLoadEntry } from "@/types/historial";

// Feed de actividad con datos del alumno (sin eventos de ejemplo): sesiones registradas + dolor reportado
export function armarActividadFicha(
  effectiveHistorialCargas: HistoricalLoadEntry[],
  chatActivePainAlert: CriticalAlert | undefined,
): ActivityFeedItem[] {
  const ahora = new Date();
  const etiqueta = (d: Date): Pick<ActivityFeedItem, "fechaGrupo" | "horaOFecha"> => {
    const dias = diasCalendarioAr(d, ahora) ?? 0;
    if (dias <= 0) return { fechaGrupo: "HOY", horaOFecha: `Hoy, ${horaLocal(d)}` };
    if (dias === 1) return { fechaGrupo: "AYER", horaOFecha: "Ayer" };
    if (dias < 7) return { fechaGrupo: "ESTA SEMANA", horaOFecha: diaSemanaCorto(d) };
    // El año solo hace falta cuando no es el de hoy.
    const mismoAnio = claveDia(d).slice(0, 4) === claveDia(ahora).slice(0, 4);
    return { fechaGrupo: "ANTERIORES", horaOFecha: mismoAnio ? fechaDiaMes(d) : fechaCorta(d) };
  };
  const eventos: Array<ActivityFeedItem & { ts: number }> = [];
  (effectiveHistorialCargas ?? []).forEach((entry, idx) => {
    const f = entry?.sesion?.fecha ? new Date(entry.sesion.fecha) : null;
    if (!f || Number.isNaN(f.getTime())) return;
    const top = entry.series?.length ? [...entry.series].sort((a, b) => b.peso_kg - a.peso_kg)[0] : null;
    eventos.push({
      id: `ses-${entry.sesion.id || idx}`,
      tipo: "sesion",
      titulo: "Sesión registrada",
      detalle: top
        ? `${top.ejercicioNombre} ${String(top.peso_kg).replace(".", ",")} kg × ${top.reps_hechas}`
        : `${entry.series?.length ?? 0} series`,
      ...etiqueta(f),
      ts: f.getTime(),
    });
  });
  if (chatActivePainAlert) {
    const f = new Date(chatActivePainAlert.fecha);
    const valida = !Number.isNaN(f.getTime());
    eventos.push({
      id: `dolor-${chatActivePainAlert.id}`,
      tipo: "molestia",
      titulo: "Reportó dolor",
      detalle: [chatActivePainAlert.zona, chatActivePainAlert.ejercicioNombre].filter(Boolean).join(" · "),
      ...(valida ? etiqueta(f) : { fechaGrupo: "HOY" as const, horaOFecha: chatActivePainAlert.fecha }),
      ts: valida ? f.getTime() : ahora.getTime(),
    });
  }
  return eventos
    .sort((a, b) => b.ts - a.ts)
    .map(({ ts: _ts, ...e }) => e);
}
