// Aparte de `critical-alerts-data` porque solo la usa la ficha del alumno: Inicio no la carga al arrancar.
import { normalizarZona, type CriticalAlert } from "@/components/coach/critical-alerts-data";
import {
  derivarEvaDesdeSeveridad,
  derivarSeveridadAlerta,
  derivarSeveridadDesdeEva,
  type DolorActivo,
} from "@/lib/dolor";

/** Convierte un registro en vivo de `v_dolor_activo` en una `CriticalAlert` para la ficha y Quick Swap. */
export function dolorActivoToCriticalAlert(
  dolor: DolorActivo,
  alumnoNombreFallback = "Alumno"
): CriticalAlert {
  const eva =
    typeof dolor.eva === "number"
      ? dolor.eva
      : derivarEvaDesdeSeveridad(dolor.severidad || "MODERADO");
  const esAlarma = Boolean(dolor.es_sintoma_alarma) || dolor.severidad === "CRITICA";
  const severidad = derivarSeveridadAlerta(eva, esAlarma);
  const zona = normalizarZona(dolor.zona_articular);
  const sintomas = Array.isArray(dolor.sintomas_alarma) ? dolor.sintomas_alarma : [];
  const severidadTexto = dolor.severidad || derivarSeveridadDesdeEva(eva, esAlarma);
  const detalle = `[Dolor: ${severidadTexto}] ${zona}${
    sintomas.length > 0 ? ` (Síntomas: ${sintomas.join(", ")})` : ""
  }${dolor.notas_alumno ? ` - ${dolor.notas_alumno}` : ""}`;

  return {
    id: dolor.id,
    type: "DOLOR",
    alumnoId: dolor.alumno_id,
    alumnoNombre: dolor.alumno_nombre || alumnoNombreFallback,
    ejercicioNombre: dolor.ejercicio_nombre || "Ejercicio",
    ejercicioId: dolor.ejercicio_id || undefined,
    setNumber: 1,
    detalle,
    fecha: dolor.fecha_reporte || dolor.created_at || "",
    resolved: dolor.estado === "RESUELTO",
    zona,
    severidad,
    estado: dolor.estado,
    sintomasAlarma: sintomas,
    esSintomaAlarma: esAlarma,
    reporteDolorId: dolor.id,
    momentoAparicion: dolor.momento_aparicion || undefined,
  };
}
