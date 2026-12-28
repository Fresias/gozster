"use client";

import * as React from "react";
import { Alert } from "@/components/ui/alert";
import { StudioButton } from "@/components/coach/glass";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { puedeDarDeBajaHeadCoach, type PermisosStudio } from "@/lib/permisos-org";
import type { MiembroEquipo, PedidoBajaHeadCoach, ResultadoOrg } from "@/services/organizacion-service";
import { EstadoPedidoBaja } from "./baja-head-coach";

export interface AccionesMiembro {
  fijarFinanzas: (perfilId: string, habilitado: boolean) => Promise<ResultadoOrg<unknown>>;
  cambiarRol: (perfilId: string, rol: "HEAD_COACH" | "COACH") => Promise<ResultadoOrg<unknown>>;
  darDeBaja: (perfilId: string, reasignarA: string | null) => Promise<ResultadoOrg<unknown>>;
  pedirBaja: (perfilId: string) => Promise<ResultadoOrg<unknown>>;
  bajaDirecta: (perfilId: string) => Promise<ResultadoOrg<unknown>>;
  votar: (pedidoId: string, aprueba: boolean) => Promise<ResultadoOrg<unknown>>;
  cancelarPedido: (pedidoId: string) => Promise<ResultadoOrg<unknown>>;
}

export interface OpcionesMiembroProps {
  miembro: MiembroEquipo;
  miembros: readonly MiembroEquipo[];
  pedido: PedidoBajaHeadCoach | null;
  permisos: PermisosStudio;
  yoId: string | null;
  sinConexion: boolean;
  ahora: number;
  acciones: AccionesMiembro;
}

type Confirmacion = "rol" | "baja" | "pedir" | "directa" | null;

/**
 * GOZS-1769 (spec §2-§3): opciones de una persona del equipo (hoja en móvil, panel en desktop).
 * Solo se renderiza lo que el rol puede hacer; la baja de un head coach nunca se ofrece si la org
 * quedaría sin head coach.
 */
export function OpcionesMiembro({ miembro, miembros, pedido, permisos, yoId, sinConexion, ahora, acciones }: OpcionesMiembroProps) {
  const [veFinanzas, setVeFinanzas] = React.useState(miembro.veFinanzas);
  const [errorFinanzas, setErrorFinanzas] = React.useState<string | null>(null);
  const [confirmar, setConfirmar] = React.useState<Confirmacion>(null);
  const [ocupado, setOcupado] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [reasignarA, setReasignarA] = React.useState("");

  if (!permisos.gestionarEquipo) return null;

  const headCoaches = miembros.filter((m) => m.rol === "HEAD_COACH").length;
  const esHead = miembro.rol === "HEAD_COACH";
  const esYo = miembro.perfilId === yoId;
  const ultimoHead = esHead && !puedeDarDeBajaHeadCoach(headCoaches);
  const destinos = miembros.filter((m) => m.perfilId !== miembro.perfilId);
  const necesitaReasignar = !esHead && miembro.alumnos > 0;

  const alternarFinanzas = async (siguiente: boolean) => {
    setVeFinanzas(siguiente);
    setErrorFinanzas(null);
    const r = await acciones.fijarFinanzas(miembro.perfilId, siguiente);
    if (!r.ok) {
      setVeFinanzas(!siguiente);
      setErrorFinanzas(r.error.mensaje);
    }
  };

  const correr = async (accion: () => Promise<ResultadoOrg<unknown>>) => {
    if (ocupado) return;
    setOcupado(true);
    setError(null);
    try {
      const r = await accion();
      if (r.ok) setConfirmar(null);
      else setError(r.error.mensaje);
    } finally {
      setOcupado(false);
    }
  };

  const deshabilitado = sinConexion || ocupado;

  return (
    <div className="flex flex-col gap-3" data-testid={`opciones-miembro-${miembro.perfilId}`}>
      {miembro.rol === "COACH" ? (
        <div className="flex flex-col gap-1">
          <Switch
            label="Ve finanzas"
            checked={veFinanzas}
            disabled={sinConexion}
            onChange={(e) => void alternarFinanzas(e.target.checked)}
            data-testid="miembro-ve-finanzas"
          />
          <p className="text-xs text-subtle-foreground">Solo lectura, solo sus alumnos.</p>
          {errorFinanzas ? (
            <Alert variant="destructive" data-testid="miembro-ve-finanzas-error">
              {errorFinanzas}
            </Alert>
          ) : null}
        </div>
      ) : null}

      {pedido && esHead ? (
        <EstadoPedidoBaja
          pedido={pedido}
          afectadoNombre={miembro.nombre}
          yoId={yoId}
          sinConexion={sinConexion}
          ahora={ahora}
          onVotar={(aprueba) => acciones.votar(pedido.id, aprueba)}
          onCancelar={() => acciones.cancelarPedido(pedido.id)}
          onPedirDeNuevo={() => acciones.pedirBaja(miembro.perfilId)}
        />
      ) : null}

      {!ultimoHead && !esYo ? (
        <StudioButton variant="outline" size="touch" disabled={deshabilitado} onClick={() => setConfirmar("rol")} data-testid="miembro-cambiar-rol">
          {esHead ? "Cambiar a Coach" : "Cambiar a Head coach"}
        </StudioButton>
      ) : null}

      {!esHead && !esYo ? (
        <>
          {necesitaReasignar ? (
            <Field label={`Reasignar sus ${miembro.alumnos} alumnos a…`}>
              <Select value={reasignarA} onChange={(e) => setReasignarA(e.target.value)} data-testid="miembro-reasignar-a">
                <option value="">Elegí un coach o head coach</option>
                {destinos.map((d) => (
                  <option key={d.perfilId} value={d.perfilId}>
                    {d.nombre}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
          <StudioButton
            variant="destructive-soft"
            size="touch"
            className="mt-2"
            disabled={deshabilitado || (necesitaReasignar && !reasignarA)}
            onClick={() => setConfirmar("baja")}
            data-testid="miembro-dar-de-baja"
          >
            Dar de baja
          </StudioButton>
        </>
      ) : null}

      {esHead && !esYo && !ultimoHead && !pedido ? (
        <StudioButton variant="destructive-soft" size="touch" className="mt-2" disabled={deshabilitado} onClick={() => setConfirmar("pedir")} data-testid="miembro-pedir-baja">
          Pedir baja
        </StudioButton>
      ) : null}

      {esHead && permisos.bajaDirectaHeadCoach && !ultimoHead ? (
        <StudioButton variant="destructive-soft" size="touch" disabled={deshabilitado} onClick={() => setConfirmar("directa")} data-testid="miembro-baja-directa">
          Dar de baja directamente
        </StudioButton>
      ) : null}

      {ultimoHead ? (
        <p className="text-xs text-subtle-foreground" data-testid="miembro-ultimo-head">
          La organización necesita al menos un head coach.
        </p>
      ) : null}

      {sinConexion ? <p className="text-xs text-subtle-foreground">Sin conexión: los cambios del equipo se hacen con señal.</p> : null}

      <ConfirmDialog
        open={confirmar === "rol"}
        onOpenChange={(o) => !o && setConfirmar(null)}
        title={`¿Cambiar el rol de ${miembro.nombre}?`}
        description={esHead ? "Pasa a ver solo sus alumnos asignados." : "Pasa a gestionar el equipo y ver las finanzas de la organización."}
        confirmLabel="Cambiar rol"
        busy={ocupado}
        error={confirmar === "rol" ? error : null}
        onConfirm={() => void correr(() => acciones.cambiarRol(miembro.perfilId, esHead ? "COACH" : "HEAD_COACH"))}
        data-testid="confirmar-cambiar-rol"
      />
      <ConfirmDialog
        open={confirmar === "baja"}
        onOpenChange={(o) => !o && setConfirmar(null)}
        title={`¿Dar de baja a ${miembro.nombre}?`}
        description={`Dar de baja a ${miembro.nombre}. Su historial se conserva.`}
        confirmLabel="Dar de baja"
        destructive
        busy={ocupado}
        error={confirmar === "baja" ? error : null}
        onConfirm={() => void correr(() => acciones.darDeBaja(miembro.perfilId, reasignarA || null))}
        data-testid="confirmar-baja-miembro"
      />
      <ConfirmDialog
        open={confirmar === "pedir"}
        onOpenChange={(o) => !o && setConfirmar(null)}
        title={`¿Pedir la baja de ${miembro.nombre}?`}
        description="Con 2 head coaches, deben aprobar ambos; con más, la mayoría de los demás. El pedido vence a los 7 días."
        confirmLabel="Pedir baja"
        destructive
        busy={ocupado}
        error={confirmar === "pedir" ? error : null}
        onConfirm={() => void correr(() => acciones.pedirBaja(miembro.perfilId))}
        data-testid="confirmar-pedir-baja"
      />
      <ConfirmDialog
        open={confirmar === "directa"}
        onOpenChange={(o) => !o && setConfirmar(null)}
        title={`¿Dar de baja a ${miembro.nombre}?`}
        description={`Das de baja a ${miembro.nombre} sin votación. Su historial se conserva.`}
        confirmLabel="Dar de baja"
        destructive
        busy={ocupado}
        error={confirmar === "directa" ? error : null}
        onConfirm={() => void correr(() => acciones.bajaDirecta(miembro.perfilId))}
        data-testid="confirmar-baja-directa"
      />
    </div>
  );
}
