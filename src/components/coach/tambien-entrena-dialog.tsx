"use client";

import * as React from "react";
import { Alert } from "@/components/ui/alert";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { StudioButton } from "@/components/coach/glass";
import type { EntrenadorStaff } from "@/types/database.types";
import {
  configurarTambienEntrena,
  leerTambienEntrena,
  type EstadoTambienEntrena,
} from "@/services/tambien-entrena-service";
import { listarEntrenadoresStaff } from "@/services/rutinas-service";
import { invalidarVistaAlumnos } from "@/store/use-vista-alumnos";
import { invalidarKpisNegocio } from "@/store/use-kpis-negocio-cache";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { mensajeDeError } from "@/lib/mensaje-error";

/**
 * Invalida cachés de directorio/KPIs y sincroniza Studio tras guardar «También entrena».
 * GOZS-1656 (OPT-08): delta de `sync_studio` (sin `forzar`). Las versiones de `perfil` y `directorio`
 * incluyen `perfiles.updated_at`, así que solo baja lo que cambió, no el dataset entero.
 */
export function refrescarStoresTambienEntrena(): Promise<void> {
  invalidarVistaAlumnos();
  invalidarKpisNegocio();
  // GOZS-1664: `fresco`: un sync en vuelo o reciente no trae lo que se acaba de guardar.
  return useCoachStudioStore.getState().sincronizarStudio({ fresco: true }).catch(() => {});
}

export interface TambienEntrenaDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Usuario de la sesión: por defecto se configura su propio perfil. */
  currentUserId: string;
  /** Un ADMIN puede elegir a cualquier entrenador; el resto, solo a sí mismo. */
  esAdmin: boolean;
  /** Avisa el estado guardado del propio usuario (para «Mi entrenamiento»). */
  onGuardadoPropio?: (tambienEntrena: boolean) => void;
  /** Avisa tras guardar cualquier cambio (propio o desde ADMIN) para refrescar listados y KPIs. */
  onGuardado?: () => void | Promise<unknown>;
  /** Inyectables para tests. */
  cargarStaff?: () => Promise<EntrenadorStaff[]>;
  leerEstado?: (perfilId: string) => Promise<EstadoTambienEntrena>;
  guardar?: typeof configurarTambienEntrena;
}

const MISMO = "__mismo__";

/**
 * GOZS-1530: ficha de entrenador · «También entrena». Interruptor + entrenador titular (él mismo u
 * otro entrenador). Solo un ADMIN o el propio entrenador lo cambia (la base lo hace cumplir).
 */
export function TambienEntrenaDialog({
  open,
  onOpenChange,
  currentUserId,
  esAdmin,
  onGuardadoPropio,
  onGuardado = refrescarStoresTambienEntrena,
  cargarStaff = () => listarEntrenadoresStaff(),
  leerEstado = (id) => leerTambienEntrena(id),
  guardar = (p) => configurarTambienEntrena(p),
}: TambienEntrenaDialogProps) {
  const [staff, setStaff] = React.useState<EntrenadorStaff[]>([]);
  const [perfilId, setPerfilId] = React.useState(currentUserId);
  const [activo, setActivo] = React.useState(false);
  const [titular, setTitular] = React.useState(MISMO);
  const [cargando, setCargando] = React.useState(false);
  const [isSaving, setIsSaving] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [statusMsg, setStatusMsg] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    let vivo = true;
    cargarStaff()
      .then((s) => vivo && setStaff(s))
      .catch(() => vivo && setStaff([]));
    return () => {
      vivo = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  React.useEffect(() => {
    if (!open) return;
    let vivo = true;
    setCargando(true);
    setErrorMsg(null);
    setStatusMsg(null);
    leerEstado(perfilId)
      .then((e) => {
        if (!vivo) return;
        setActivo(e.tambienEntrena);
        setTitular(!e.titularId || e.titularId === perfilId ? MISMO : e.titularId);
      })
      .catch((err: unknown) => vivo && setErrorMsg(mensajeDeError(err, "No pudimos leer el perfil.", "coach.tambien_entrena.leer")))
      .finally(() => vivo && setCargando(false));
    return () => {
      vivo = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, perfilId]);

  const esPropio = perfilId === currentUserId;
  const otrosEntrenadores = staff.filter((s) => s.id !== perfilId);

  const handleGuardar = async () => {
    if (isSaving) return;
    setIsSaving(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await guardar({ perfilId, activo, titularId: titular === MISMO ? perfilId : titular });
      if (!res.ok) {
        setErrorMsg(res.error ?? "No pudimos guardar.");
        return;
      }
      setStatusMsg(activo ? "Listo: también entrena." : "Listo: ya no figura como alumno.");
      if (esPropio) onGuardadoPropio?.(activo);
      void Promise.resolve(onGuardado()).catch(() => {});
      // GOZS-1592: guardado con éxito, la ficha se cierra (el error sí queda a la vista).
      onOpenChange(false);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !isSaving && onOpenChange(next)}>
      <DialogContent size="sm" aria-labelledby="dialog-tambien-entrena-titulo" data-testid="dialog-tambien-entrena">
        <DialogHeader>
          <DialogTitle id="dialog-tambien-entrena-titulo">También entrena</DialogTitle>
          <DialogDescription>
            Aparece como alumno de su entrenador titular, que le asigna rutinas. Sigue entrando a Studio.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {esAdmin && (
            <Field label="Entrenador">
              <Select
                value={perfilId}
                onChange={(e) => setPerfilId(e.target.value)}
                disabled={isSaving}
                data-testid="select-perfil-tambien-entrena"
              >
                <option value={currentUserId}>Yo</option>
                {staff
                  .filter((s) => s.id !== currentUserId)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.nombre_completo}
                    </option>
                  ))}
              </Select>
            </Field>
          )}

          <div className="flex items-center justify-between gap-3 s-bloque s-bloque--borde">
            <div className="min-w-0 flex-1">
              <p className="s-t-strong text-foreground" id="label-tambien-entrena">
                También entrena
              </p>
              <p className="s-t-sec text-muted-foreground">
                {activo ? "Figura como alumno y ve su rutina en «Mi entrenamiento»." : "No figura como alumno."}
              </p>
            </div>
            <StudioButton
              type="button"
              size="sm"
              role="switch"
              aria-checked={activo}
              aria-labelledby="label-tambien-entrena"
              variant={activo ? "default" : "secondary"}
              onClick={() => setActivo((v) => !v)}
              disabled={isSaving || cargando}
              data-testid="toggle-tambien-entrena"
              className="min-h-11"
            >
              {activo ? "Activo" : "Inactivo"}
            </StudioButton>
          </div>

          {activo && (
            <Field label="Entrenador titular">
              <Select
                value={titular}
                onChange={(e) => setTitular(e.target.value)}
                disabled={isSaving || cargando}
                data-testid="select-titular-tambien-entrena"
              >
                <option value={MISMO}>{esPropio ? "Yo mismo" : "Él mismo"}</option>
                {otrosEntrenadores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.nombre_completo}
                  </option>
                ))}
              </Select>
            </Field>
          )}

          {errorMsg && (
            <Alert variant="destructive" role="alert" data-testid="error-tambien-entrena">
              {errorMsg}
            </Alert>
          )}
          {statusMsg && (
            <Alert variant="success" role="status" data-testid="aviso-tambien-entrena">
              {statusMsg}
            </Alert>
          )}
        </DialogBody>
        <DialogFooter>
          <StudioButton variant="outline" onClick={() => onOpenChange(false)} disabled={isSaving}>
            Cerrar
          </StudioButton>
          <StudioButton
            variant="default"
            onClick={() => void handleGuardar()}
            disabled={isSaving || cargando}
            data-testid="btn-guardar-tambien-entrena"
          >
            {isSaving ? "Guardando…" : "Guardar"}
          </StudioButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
