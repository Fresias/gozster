import { StudioButton } from "@/components/coach/glass";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Check, ClipboardList } from "@/components/ui/icons";
import { resumenCuestionario } from "@/lib/cuestionario-inicial";
import { fechaCorta } from "@/lib/fechas-ar";
import type { AlumnoCuestionarioInicial } from "@/types/database.types";

interface CuestionarioCardProps {
  cuestionario: AlumnoCuestionarioInicial | null;
  cuestionarioError: string | null;
  cuestionarioRequerido: boolean;
  reintentarFicha: () => void;
}

/** Cuestionario inicial: respuestas, pendiente o error de lectura. */
export function CuestionarioCard({
  cuestionario,
  cuestionarioError,
  cuestionarioRequerido,
  reintentarFicha,
}: CuestionarioCardProps) {
  return (
    <Card data-testid="coach-cuestionario-card">
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ClipboardList className="s-ic s-ic-16" aria-hidden="true" />
              <CardTitle>
                Cuestionario inicial del alumno
              </CardTitle>
            </div>
            {cuestionarioError ? null : cuestionario?.completado_at ? (
              <Badge
                variant="success"
                className="text-xs font-bold inline-flex items-center gap-1"
                data-testid="coach-cuestionario-badge-completado"
              >
                <Check className="s-ic s-ic-16" aria-hidden="true" /> Completado ({fechaCorta(cuestionario.completado_at)})
              </Badge>
            ) : (
              <Badge
                variant="outline"
                className="text-xs font-bold text-muted-foreground"
                data-testid="coach-cuestionario-badge-pendiente"
              >
                {cuestionarioRequerido ? "Pendiente (pedido en el alta)" : "Pendiente (opcional)"}
              </Badge>
            )}
          </div>
          <CardDescription className="text-xs">
            {cuestionarioError
              ? "No pudimos verificar el estado del cuestionario."
              : cuestionario?.completado_at
                ? "Respuestas registradas por el alumno en su app."
                : cuestionarioRequerido
                  ? "Lo pediste en el alta: el alumno lo completa al entrar a su app."
                  : "El alumno aún no ha completado el cuestionario inicial opcional."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 p-4 pt-0 sm:p-6 sm:pt-0">
          {cuestionarioError ? (
            <div
              role="alert"
              data-testid="coach-cuestionario-error"
              className="flex flex-col gap-2 rounded-lg border border-danger-soft-border bg-danger-soft p-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <p className="text-xs font-medium s-c-error">
                {cuestionarioError} Revisá tu conexión e intentá de nuevo.
              </p>
              <StudioButton
                type="button"
                variant="outline"
                size="sm"
                className="shrink-0"
                onClick={reintentarFicha}
                data-testid="btn-reintentar-cuestionario"
              >
                Reintentar
              </StudioButton>
            </div>
          ) : cuestionario?.completado_at ? (
            (() => {
              const res = resumenCuestionario(cuestionario);
              const comentarios =
                cuestionario.respuestas_extra && typeof cuestionario.respuestas_extra === "object"
                  ? String((cuestionario.respuestas_extra as Record<string, unknown>).comentarios || "")
                  : "";
              const conLesiones =
                cuestionario.tiene_lesiones === true ||
                (cuestionario.tiene_lesiones === null &&
                  Boolean(cuestionario.molestias_o_lesiones_previas) &&
                  cuestionario.molestias_o_lesiones_previas !== "Ninguna reportada");
              const filas: Array<[string, string | null, string, boolean?]> = [
                ["Objetivo", res.objetivo, "objetivo"],
                ["Experiencia", res.experiencia ?? "Sin dato", "experiencia-entrenando"],
                ["Disponibilidad", res.disponibilidad, "dias"],
                ["Lesiones o molestias", res.lesiones, "molestias", conLesiones],
                ["Lugar", res.lugar, "lugar"],
              ];
              // Cuestionario opcional anterior (sin las preguntas de GOZS-1495).
              if (cuestionario.experiencia_previa) filas.push(["Experiencia previa", cuestionario.experiencia_previa, "experiencia"]);
              if (comentarios) filas.push(["Comentarios", comentarios, "comentarios"]);
              return (
                <div className="s-mosaico s-mosaico--3">
                  {filas.map(([titulo, valor, clave, alerta]) => (
                    <div key={clave} className="s-bloque">
                      <span className="s-t-label block">{titulo}</span>
                      <p
                        className={`mt-1 text-xs font-semibold ${alerta ? "text-warning-soft-foreground" : "text-foreground"}`}
                        data-testid={`coach-cuestionario-${clave}`}
                      >
                        {valor || "No especificado"}
                      </p>
                    </div>
                  ))}
                </div>
              );
            })()
          ) : (
            <div className="border border-dashed border-border p-4 text-center" data-testid="coach-cuestionario-empty">
              <p className="text-xs text-muted-foreground">
                {cuestionarioRequerido
                  ? "Todavía no lo envió. La app no lo deja avanzar hasta completarlo."
                  : "El alumno puede acceder a su rutina normalmente sin necesidad de completar este cuestionario."}
              </p>
            </div>
          )}
        </CardContent>
      </Card>
  );
}
