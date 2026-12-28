import { StudioButton } from "@/components/coach/glass";
import type { NivelVistaFicha } from "@/components/coach/student-detail/use-nivel-vista-ficha";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";

export function NivelVistaCard({
  nivelVista,
  isUpdatingNivel,
  errorNivelVista,
  handleToggleNivelVista,
}: NivelVistaFicha) {
  return (
    /* Configuración de Modo de Vista del Alumno (ADR-004: SIMPLE vs TECNICA) */
    <Card data-testid="coach-nivel-vista-card">
        <CardContent className="p-4 sm:p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-foreground">
                  Vista recomendada
                </h3>
                <Badge
                  variant={nivelVista === "SIMPLE" ? "secondary" : "default"}
                  className="text-xs font-bold"
                  data-testid="coach-nivel-vista-badge"
                >
                  {nivelVista === "SIMPLE" ? "SIMPLE (Minimalista)" : "TÉCNICA (Avanzada)"}
                </Badge>
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {nivelVista === "SIMPLE"
                  ? "Vista simple: el alumno ve solo Series × Reps × Peso + Video + Descanso (sin RPE ni 1RM)."
                  : "Vista técnica: muestra RPE objetivo y real, %1RM y fórmulas, para alumnos avanzados."}
              </p>
              {errorNivelVista && (
                <p
                  className="mt-1 text-xs font-semibold s-c-error"
                  data-testid="coach-nivel-vista-error"
                >
                  {errorNivelVista}
                </p>
              )}
            </div>

            <div
              role="group"
              aria-label="Vista recomendada"
              className="flex items-center gap-2"
              data-testid="coach-nivel-vista-switcher"
            >
              <StudioButton
                variant={nivelVista === "SIMPLE" ? "default" : "outline"}
                size="sm"
                aria-pressed={nivelVista === "SIMPLE"}
                onClick={() => handleToggleNivelVista("SIMPLE")}
                disabled={isUpdatingNivel}
                data-testid="coach-toggle-vista-simple"
              >
                Vista simple
              </StudioButton>
              <StudioButton
                variant={nivelVista === "TECNICA" ? "default" : "outline"}
                size="sm"
                aria-pressed={nivelVista === "TECNICA"}
                onClick={() => handleToggleNivelVista("TECNICA")}
                disabled={isUpdatingNivel}
                data-testid="coach-toggle-vista-tecnica"
              >
                Vista técnica
              </StudioButton>
            </div>
          </div>
        </CardContent>
      </Card>
  );
}
