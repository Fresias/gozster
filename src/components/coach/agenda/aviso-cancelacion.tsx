"use client";

import { Check, Copy, WhatsApp } from "@/components/ui/icons";
import { StudioButton } from "@/components/coach/glass";
import { buildCancelacionAvisoTexto, buildWhatsAppCancelacionUrl } from "@/lib/clases";
import type { ReservaAgenda } from "@/store/use-clases-store";
import type { Clase } from "@/types/database.types";
import type { AlumnosAgenda } from "./use-alumnos-agenda";
import type { CancelarClase } from "./use-cancelar-clase";

interface AvisoCancelacionProps {
  seleccionada: Clase;
  anotados: ReservaAgenda[];
  alumnos: AlumnosAgenda;
  cancelacion: CancelarClase;
}

/** Aviso por WhatsApp a los alumnos de una clase cancelada, uno por uno o para copiar. */
export function AvisoCancelacion({ seleccionada, anotados, alumnos, cancelacion }: AvisoCancelacionProps) {
  const { studioAlumnos, listaAlumnos } = alumnos;
  const { cancelacionResultado, avisoCopiado, setAvisoCopiado } = cancelacion;
  const alumnosAfectados =
    cancelacionResultado?.claseId === seleccionada.id
      ? cancelacionResultado.alumnos
      : Array.from(
          new Map(
            anotados
              .filter((r) => r.estado === "ANULADO")
              .map((r) => {
                const perfil =
                  studioAlumnos.find((a) => a.id === r.alumno_id) ||
                  listaAlumnos.find((a) => a.id === r.alumno_id);
                return [
                  r.alumno_id,
                  {
                    id: r.alumno_id,
                    nombre: r.alumno_nombre || perfil?.nombre_completo || "Alumno",
                    telefono: perfil?.telefono ?? null,
                  },
                ] as const;
              }),
          ).values(),
        );
  if (alumnosAfectados.length === 0) return null;
  const mensajeAviso =
    cancelacionResultado?.claseId === seleccionada.id
      ? cancelacionResultado.mensajeAviso
      : buildCancelacionAvisoTexto({
          actividad: seleccionada.actividad,
          inicio: seleccionada.inicio,
          motivo: seleccionada.motivo_cancelacion,
        });
  const handleCopiarAviso = () => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(mensajeAviso);
    }
    setAvisoCopiado(true);
    setTimeout(() => setAvisoCopiado(false), 2000);
  };

  return (
    <div className="s-bloque space-y-3 rounded-lg bg-muted p-3" data-testid="cancel-whatsapp-panel">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="s-t-strong m-0 text-foreground">
            Avisar por WhatsApp
          </h3>
          <p className="s-t-sec m-0 text-muted-foreground">
            {alumnosAfectados.length}{" "}
            {alumnosAfectados.length === 1
              ? "alumno afectado"
              : "alumnos afectados"}{" "}
            · enviá el aviso individual o copialo.
          </p>
        </div>
        <StudioButton
          type="button"
          variant="outline"
          size="sm"
          onClick={handleCopiarAviso}
          data-testid="copy-cancel-notice-btn"
          className="shrink-0"
        >
          {avisoCopiado ? (
            <Check className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />
          ) : (
            <Copy className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />
          )}
          {avisoCopiado ? "¡Aviso copiado!" : "Copiar aviso"}
        </StudioButton>
      </div>

      <p
        className="s-t-sec m-0 rounded-lg border border-border bg-card p-3 text-muted-foreground"
        data-testid="cancel-notice-preview"
      >
        {mensajeAviso}
      </p>

      <ul className="divide-y divide-border" aria-label="Alumnos afectados por cancelación">
        {alumnosAfectados.map((al) => {
          const waUrl = buildWhatsAppCancelacionUrl({
            telefono: al.telefono,
            mensaje: mensajeAviso,
          });
          return (
            <li
              key={al.id}
              className="flex items-center justify-between gap-2 py-2"
              data-testid={`cancel-affected-row-${al.id}`}
            >
              <div className="min-w-0">
                <span className="s-t-strong block truncate text-foreground">
                  {al.nombre}
                </span>
                <span className="s-t-sec block text-subtle-foreground">
                  {al.telefono || "Sin teléfono (abrir WhatsApp para elegir contacto)"}
                </span>
              </div>
              <a
                href={waUrl}
                target="_blank"
                rel="noopener noreferrer"
                data-testid={`whatsapp-cancel-btn-${al.id}`}
                className="s-btn s-btn--contorno s-btn--sm inline-flex min-h-9 shrink-0 items-center justify-center gap-2 rounded-full border border-input px-3 text-xs font-semibold text-foreground"
              >
                <WhatsApp className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />
                WhatsApp
              </a>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
