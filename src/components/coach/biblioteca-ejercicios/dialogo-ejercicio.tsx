"use client";

import * as React from "react";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert";
import { ChipButton } from "@/components/ui/chip";
import {
  Dialog,
  DialogContent,
  DialogForm,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogBody,
  DialogFooter,
} from "@/components/ui/dialog";
import { GRUPOS_MUSCULARES_CATALOGO, tagToSlug } from "@/lib/rutinas-biblioteca";
import { TEXTO_EJERCICIO_PROPIO } from "@/lib/catalogo-ejercicios-v12";
import { extractYouTubeVideoId } from "@/lib/youtube";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { AlertCircle } from "@/components/ui/icons";
import { StudioButton } from "@/components/coach/glass";
import type { Ejercicio } from "@/types/database.types";

interface PropsDialogoEjercicio {
  dialogOpen: boolean;
  setDialogOpen: React.Dispatch<React.SetStateAction<boolean>>;
  isSubmitting: boolean;
  handleSaveEjercicio: (e?: React.SyntheticEvent) => Promise<void>;
  editingEjercicio: Ejercicio | null;
  nombre: string;
  setNombre: React.Dispatch<React.SetStateAction<string>>;
  sugerenciasOficiales: Ejercicio[];
  abrirVisor: (ej: Ejercicio) => void;
  musculos: string[];
  setMusculos: React.Dispatch<React.SetStateAction<string[]>>;
  usaBarra: boolean;
  setUsaBarra: React.Dispatch<React.SetStateAction<boolean>>;
  musculosSecundarios: string;
  setMusculosSecundarios: React.Dispatch<React.SetStateAction<string>>;
  urlVideo: string;
  setUrlVideo: React.Dispatch<React.SetStateAction<string>>;
  urlVideo2: string;
  setUrlVideo2: React.Dispatch<React.SetStateAction<string>>;
  comentario: string;
  setComentario: React.Dispatch<React.SetStateAction<string>>;
  formError: string | null;
}

/** Alta y edición de un ejercicio. */
export function DialogoEjercicio({
  dialogOpen,
  setDialogOpen,
  isSubmitting,
  handleSaveEjercicio,
  editingEjercicio,
  nombre,
  setNombre,
  sugerenciasOficiales,
  abrirVisor,
  musculos,
  setMusculos,
  usaBarra,
  setUsaBarra,
  musculosSecundarios,
  setMusculosSecundarios,
  urlVideo,
  setUrlVideo,
  urlVideo2,
  setUrlVideo2,
  comentario,
  setComentario,
  formError,
}: PropsDialogoEjercicio) {
  "use no memo"; // Igual que la biblioteca antes de partirla: sin React Compiler.
  return (
    <Dialog open={dialogOpen} onOpenChange={setDialogOpen} busy={isSubmitting}>
      <DialogContent layout="sections" aria-labelledby="dialog-ejercicio-titulo" data-testid="dialog-ejercicio">
        <DialogForm onSubmit={handleSaveEjercicio}>
          <DialogHeader>
            <DialogTitle id="dialog-ejercicio-titulo" data-testid="dialog-ejercicio-title">
              {editingEjercicio ? "Editar ejercicio" : "Nuevo ejercicio"}
            </DialogTitle>
            <DialogDescription>
              Completá los datos del ejercicio para el catálogo maestro de rutinas.
            </DialogDescription>
          </DialogHeader>

          <DialogBody className="space-y-4">
            <Field label="Nombre del ejercicio *" htmlFor="ejercicio-nombre">
              <Input
                id="ejercicio-nombre"
                type="text"
                required
                value={nombre}
                onChange={(e) => setNombre(e.target.value)}
                placeholder="Ej.: Press banca plano, Sentadilla con barra…"
                data-testid="input-ejercicio-nombre"
              />
            </Field>

            {!editingEjercicio && (
              <p className="s-t-sec text-muted-foreground" data-testid="aviso-crear-ejercicio-propio">
                (!) {TEXTO_EJERCICIO_PROPIO}
              </p>
            )}

            {sugerenciasOficiales.length > 0 && (
              <Alert
                variant="warning"
                icon={<AlertCircle className="s-ic s-ic-16" aria-hidden="true" />}
                data-testid="sugerencias-biblioteca-oficial"
              >
                <AlertTitle>Coincidencias en la biblioteca oficial</AlertTitle>
                <AlertDescription>
                  <p className="mb-2">
                    Ya existen ejercicios oficiales similares. Te sugerimos usarlos en lugar de crear uno propio:
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {sugerenciasOficiales.map((sug) => (
                      <ChipButton
                        key={sug.id}
                        onClick={() => {
                          setDialogOpen(false);
                          abrirVisor(sug);
                        }}
                        data-testid={`sugerencia-oficial-${sug.codigo ?? sug.id}`}
                      >
                        {sug.codigo ? `${sug.codigo} · ` : ""}
                        {sug.nombre}
                      </ChipButton>
                    ))}
                  </div>
                </AlertDescription>
              </Alert>
            )}

            <div className="s-field">
              <span id="ejercicio-musculos-label" className="s-field__rotulo">
                Músculos principales
              </span>
              <div
                role="group"
                aria-labelledby="ejercicio-musculos-label"
                data-testid="input-ejercicio-musculos"
                className="flex flex-wrap gap-2"
              >
                {GRUPOS_MUSCULARES_CATALOGO.filter((g) => g !== "Todos").map((grupo) => {
                  const activo = musculos.includes(grupo);
                  return (
                    <ChipButton
                      key={grupo}
                      pressed={activo}
                      data-testid={`chip-musculo-${tagToSlug(grupo)}`}
                      onClick={() =>
                        setMusculos((prev) =>
                          prev.includes(grupo) ? prev.filter((m) => m !== grupo) : [...prev, grupo],
                        )
                      }
                    >
                      {grupo}
                    </ChipButton>
                  );
                })}
                <ChipButton
                  pressed={usaBarra}
                  aria-label="Usa barra libre"
                  data-testid="chip-usa-barra"
                  onClick={() => setUsaBarra((v) => !v)}
                >
                  Barra
                </ChipButton>
              </div>
            </div>

            <Field label="Músculos secundarios (opcional)" htmlFor="ejercicio-musculos-sec">
              <Input
                id="ejercicio-musculos-sec"
                type="text"
                value={musculosSecundarios}
                onChange={(e) => setMusculosSecundarios(e.target.value)}
                placeholder="Ej.: Core, Serrato anterior"
                data-testid="input-ejercicio-musculos-secundarios"
              />
            </Field>

            <Field
              label="URL del video (YouTube)"
              htmlFor="ejercicio-video"
              success={
                urlVideo && extractYouTubeVideoId(urlVideo)
                  ? "Video válido de YouTube detectado"
                  : undefined
              }
            >
              <Input
                id="ejercicio-video"
                type="url"
                value={urlVideo}
                onChange={(e) => setUrlVideo(e.target.value)}
                placeholder="https://www.youtube.com/watch?v=..."
                data-testid="input-ejercicio-video"
              />
            </Field>

            <Field
              label="URL de un segundo video (opcional)"
              htmlFor="ejercicio-video-2"
              success={
                urlVideo2 && extractYouTubeVideoId(urlVideo2)
                  ? "Segundo video válido de YouTube detectado"
                  : undefined
              }
            >
              <Input
                id="ejercicio-video-2"
                type="url"
                value={urlVideo2}
                onChange={(e) => setUrlVideo2(e.target.value)}
                placeholder="https://www.youtube.com/watch?v=..."
                data-testid="input-ejercicio-video-2"
              />
            </Field>

            <Field label="Comentarios / Indicaciones técnicas" htmlFor="ejercicio-comentarios">
              <Textarea
                id="ejercicio-comentarios"
                rows={3}
                value={comentario}
                onChange={(e) => setComentario(e.target.value)}
                placeholder="Recomendaciones de ejecución, rango de movimiento, postura…"
                data-testid="input-ejercicio-comentarios"
              />
            </Field>

            {formError && <Alert variant="destructive">{formError}</Alert>}
          </DialogBody>

          <DialogFooter>
            <StudioButton
              type="button"
              variant="outline"
              onClick={() => setDialogOpen(false)}
              disabled={isSubmitting}
            >
              Cancelar
            </StudioButton>
            <StudioButton
              type="submit"
              // `handleSaveEjercicio` cancela el evento: el clic guarda y no dispara además el envío del formulario.
              onClick={handleSaveEjercicio}
              disabled={!nombre.trim()}
              loading={isSubmitting}
              data-testid="btn-guardar-ejercicio"
            >
              {isSubmitting ? "Guardando…" : "Guardar ejercicio"}
            </StudioButton>
          </DialogFooter>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
}
