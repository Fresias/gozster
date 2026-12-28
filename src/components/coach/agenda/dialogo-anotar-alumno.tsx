"use client";

import { AlertTriangle } from "@/components/ui/icons";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { StudioButton, VidrioAlAbrir } from "@/components/coach/glass";
import type { AlumnosAgenda } from "./use-alumnos-agenda";
import type { AnotarAlumno } from "./use-anotar-alumno";

interface DialogoAnotarAlumnoProps {
  anotar: AnotarAlumno;
  listaAlumnos: AlumnosAgenda["listaAlumnos"];
}

/** Diálogo «Anotar alumno en la clase» (montado siempre; el vidrio de adentro recién al abrirlo). */
export function DialogoAnotarAlumno({ anotar, listaAlumnos }: DialogoAnotarAlumnoProps) {
  const {
    anotarAbierto,
    setAnotarAbierto,
    anotando,
    alumnoSeleccionado,
    advertenciaAnotacion,
    requiereConfirmacion,
    elegirAlumnoParaAnotar,
    handleVerificarAnotar,
  } = anotar;

  return (
    <Dialog open={anotarAbierto} onOpenChange={setAnotarAbierto} busy={anotando}>
      <DialogContent
        forceMount
        layout="sections"
        size="sm"
        aria-labelledby="anotar-alumno-titulo"
        data-testid="enroll-student-dialog"
      >
      <VidrioAlAbrir abierto={anotarAbierto}>
      <DialogHeader>
        <DialogTitle id="anotar-alumno-titulo">Anotar alumno en la clase</DialogTitle>
      </DialogHeader>

      <DialogBody>
        <Field label="Alumno">
          <Select
            id="seleccionar-alumno"
            value={alumnoSeleccionado}
            onChange={(e) => elegirAlumnoParaAnotar(e.target.value)}
            data-testid="enroll-student-select"
          >
            {listaAlumnos.map((a) => (
              <option key={a.id} value={a.id}>
                {a.nombre_completo}
              </option>
            ))}
          </Select>
        </Field>

        {advertenciaAnotacion && (
          <Alert
            role="status"
            variant="warning"
            icon={<AlertTriangle className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />}
            data-testid="enroll-warning-banner"
          >
            <AlertTitle>Revisá la cuota o el cupo</AlertTitle>
            <AlertDescription>{advertenciaAnotacion}</AlertDescription>
          </Alert>
        )}
      </DialogBody>

      <DialogFooter>
        <StudioButton
          type="button"
          variant="outline"
          disabled={anotando}
          onClick={() => setAnotarAbierto(false)}
        >
          Cancelar
        </StudioButton>
        {requiereConfirmacion ? (
          <StudioButton
            type="button"
            variant="destructive"
            loading={anotando}
            onClick={() => void handleVerificarAnotar(true)}
            data-testid="confirm-enroll-student-btn"
          >
            {anotando ? "Anotando…" : "Anotar igual"}
          </StudioButton>
        ) : (
          <StudioButton
            type="button"
            loading={anotando}
            onClick={() => void handleVerificarAnotar(false)}
            data-testid="confirm-enroll-student-btn"
          >
            {anotando ? "Anotando…" : "Anotar alumno"}
          </StudioButton>
        )}
      </DialogFooter>
      </VidrioAlAbrir>
      </DialogContent>
    </Dialog>
  );
}
