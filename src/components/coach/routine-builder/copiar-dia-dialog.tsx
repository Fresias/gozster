"use client";

import * as React from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { AlertCircle, CheckCircle } from "@/components/ui/icons";
import { StudioButton } from "@/components/coach/glass";
import type { BuilderDay } from "./constructor-tipos";
import type { CopiarDia } from "./use-copiar-dia";

/** GOZS-1498: copiar el día actual al final de otra rutina del coach */
export function CopiarDiaDialog({ currentDay, copia }: { currentDay: BuilderDay | undefined; copia: CopiarDia }) {
  const { copiaDia, setCopiaDia, rutinasDestino, handleCopyDayToRoutine } = copia;
  return (
    <Dialog open={copiaDia !== null} onOpenChange={(abierto) => !abierto && !copiaDia?.copiando && setCopiaDia(null)}>
      <DialogContent layout="sections" size="sm" aria-labelledby="copiar-dia-titulo" data-testid="copy-day-dialog">
        <DialogHeader>
          <DialogTitle id="copiar-dia-titulo">
            Copiar “{currentDay?.nombre.trim() || "Sin nombre"}” a otra rutina
          </DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-3">
          {rutinasDestino.length === 0 ? (
            <p className="s-t-sec text-muted-foreground" data-testid="copy-day-sin-destinos">
              No tenés otras rutinas activas o en borrador donde copiar este día.
            </p>
          ) : (
            <Field label="Rutina destino">
              <Select
                value={copiaDia?.destino ?? ""}
                onChange={(e) => copiaDia && setCopiaDia({ ...copiaDia, destino: e.target.value, error: null, hecho: null })}
                disabled={copiaDia?.copiando}
                placeholder="Elegí una rutina"
                options={rutinasDestino}
                data-testid="copy-day-target-select"
              />
            </Field>
          )}
          <p className="s-t-sec text-muted-foreground">
            Se agrega al final con sus ejercicios, series, reps, superseries y notas, tal como se ve ahora.
          </p>
          {copiaDia?.error && (
            <Alert variant="destructive" icon={<AlertCircle className="s-ic s-ic-16" aria-hidden="true" />} data-testid="copy-day-error">
              <AlertDescription>{copiaDia.error}</AlertDescription>
            </Alert>
          )}
          {copiaDia?.hecho && (
            <Alert variant="success" icon={<CheckCircle className="s-ic s-ic-16" aria-hidden="true" />} data-testid="copy-day-success">
              <AlertDescription>Día copiado al final de “{copiaDia.hecho}”.</AlertDescription>
            </Alert>
          )}
        </DialogBody>
        <DialogFooter>
          <StudioButton variant="outline" onClick={() => setCopiaDia(null)} disabled={copiaDia?.copiando}>
            {copiaDia?.hecho ? "Cerrar" : "Cancelar"}
          </StudioButton>
          <StudioButton
            loading={copiaDia?.copiando}
            onClick={() => void handleCopyDayToRoutine()}
            disabled={!copiaDia?.destino || copiaDia.copiando || Boolean(copiaDia.hecho)}
            data-testid="copy-day-confirm"
          >
            Copiar día
          </StudioButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
