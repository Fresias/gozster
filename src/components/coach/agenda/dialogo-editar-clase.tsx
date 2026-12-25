"use client";

import { AlertCircle } from "@/components/ui/icons";
import { Alert } from "@/components/ui/alert";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogForm,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { StudioButton, VidrioAlAbrir } from "@/components/coach/glass";
import { MAX_LARGO_NOTA_CLASE } from "@/lib/clases";
import type { ActividadClase } from "@/types/database.types";
import type { EditarClase } from "./use-editar-clase";

/** Diálogo accesible «Editar clase» (GOZS-419 / GOZS-638). */
export function DialogoEditarClase({ form }: { form: EditarClase }) {
  const {
    editDialogAbierto,
    setEditDialogAbierto,
    guardandoEdicion,
    editarErrorLocal,
    editActividad,
    setEditActividad,
    editFecha,
    setEditFecha,
    editHora,
    setEditHora,
    editDuracion,
    setEditDuracion,
    editSinLimite,
    setEditSinLimite,
    editCapacidad,
    setEditCapacidad,
    editNota,
    setEditNota,
    handleGuardarEdicion,
  } = form;

  return (
    <Dialog open={editDialogAbierto} onOpenChange={setEditDialogAbierto} busy={guardandoEdicion}>
      <DialogContent
        forceMount
        layout="sections"
        fullOnMobile
        data-testid="edit-class-dialog"
        aria-labelledby="editar-clase-titulo"
        aria-describedby="editar-clase-descripcion"
      >
        <VidrioAlAbrir abierto={editDialogAbierto}>
        <DialogForm onSubmit={handleGuardarEdicion}>
          <DialogHeader>
            <DialogTitle id="editar-clase-titulo">
              Editar clase
            </DialogTitle>
            <DialogDescription id="editar-clase-descripcion">
              Modificá la actividad, fecha, horario, duración, cupo y comentario de la clase.
            </DialogDescription>
          </DialogHeader>

          <DialogBody>
            {editarErrorLocal && (
              <Alert
                variant="destructive"
                icon={<AlertCircle className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />}
                data-testid="edit-class-error"
              >
                {editarErrorLocal}
              </Alert>
            )}

            <Field label="Actividad">
              <Select
                id="edit-actividad"
                value={editActividad}
                onChange={(e) => setEditActividad(e.target.value as ActividadClase)}
                data-testid="edit-class-activity"
              >
                <option value="FUNCIONAL">Funcional</option>
                <option value="BOXEO">Boxeo</option>
              </Select>
            </Field>

            <div className="s-form s-form--2">
              <Field label="Fecha">
                <Input
                  id="edit-fecha"
                  type="date"
                  value={editFecha}
                  onChange={(e) => setEditFecha(e.target.value)}
                  data-testid="edit-class-date"
                  required
                />
              </Field>
              <Field label="Hora de inicio">
                <Input
                  id="edit-hora"
                  type="time"
                  value={editHora}
                  onChange={(e) => setEditHora(e.target.value)}
                  data-testid="edit-class-time"
                  required
                />
              </Field>
            </div>

            <Field label="Duración">
              <Select
                id="edit-duracion"
                value={editDuracion}
                onChange={(e) => setEditDuracion(Number(e.target.value))}
                data-testid="edit-class-duration"
              >
                <option value={45}>45 minutos</option>
                <option value={60}>60 minutos (estándar)</option>
                <option value={90}>90 minutos</option>
              </Select>
            </Field>

            <Field
              label="Cupo flexible"
              htmlFor="edit-capacidad"
              labelAccessory={
                <Checkbox
                  label="Sin límite"
                  checked={editSinLimite}
                  onChange={(e) => {
                    const sinLimite = e.target.checked;
                    setEditSinLimite(sinLimite);
                    if (!sinLimite && !editCapacidad) {
                      setEditCapacidad(6);
                    }
                  }}
                  data-testid="edit-class-unlimited-checkbox"
                />
              }
            >
              {(control) =>
                !editSinLimite ? (
                  <Input
                    {...control}
                    type="number"
                    variant="numeric"
                    min="1"
                    max="50"
                    value={editCapacidad ?? 6}
                    onChange={(e) => setEditCapacidad(Number(e.target.value))}
                    data-testid="edit-class-capacity"
                    required
                  />
                ) : null
              }
            </Field>

            <Field
              label="Comentario para los alumnos (opcional)"
              htmlFor="edit-nota"
              counter={`${editNota.length}/${MAX_LARGO_NOTA_CLASE}`}
            >
              <Textarea
                id="edit-nota"
                rows={2}
                maxLength={MAX_LARGO_NOTA_CLASE}
                value={editNota}
                onChange={(e) => setEditNota(e.target.value)}
                placeholder="Ej.: Hoy trabajamos circuito de piernas"
                data-testid="edit-class-note"
              />
            </Field>
          </DialogBody>

          <DialogFooter>
            <StudioButton
              type="button"
              variant="outline"
              onClick={() => setEditDialogAbierto(false)}
              disabled={guardandoEdicion}
              data-testid="edit-class-cancel-btn"
            >
              Cancelar
            </StudioButton>
            <StudioButton type="submit" loading={guardandoEdicion} data-testid="edit-class-submit">
              {guardandoEdicion ? "Guardando…" : "Guardar cambios"}
            </StudioButton>
          </DialogFooter>
        </DialogForm>
        </VidrioAlAbrir>
      </DialogContent>
    </Dialog>
  );
}
