"use client";

import * as React from "react";
import { StudioButton } from "@/components/coach/glass";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { puedeDarDeBajaHeadCoach, type PermisosStudio } from "@/lib/permisos-org";
import type { MiembroEquipo, PedidoBajaHeadCoach, ResultadoOrg } from "@/services/organizacion-service";
import type { AccionesAcceso } from "./acceso-miembro";
import { ConfirmarPedirBaja, EstadoPedidoBaja } from "./baja-head-coach";

/** Lo que Equipo puede hacer sobre una persona. El acceso (finanzas y rol) lo usa el panel de la fila. */
export interface AccionesMiembro extends AccionesAcceso {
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

type Confirmacion = "baja" | "pedir" | "directa" | null;

/**
 * GOZS-1769 (spec §2-§3): «Más opciones» de una persona del equipo (hoja en móvil, panel en desktop): baja
 * de un coach con reasignación y baja de un head coach (pedido, votos, cancelación, baja directa).
 * Solo se renderiza lo que el rol puede hacer; la baja de un head coach nunca se ofrece si la org
 * quedaría sin head coach. El nivel de acceso (finanzas y rol) se cambia desde la pastilla de la fila
 * (`AccesoMiembro`).
 */
export function OpcionesMiembro({ miembro, miembros, pedido, permisos, yoId, sinConexion, ahora, acciones }: OpcionesMiembroProps) {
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
  // La propia fila de un head coach sin pedido en curso: nada de lo de abajo aplica.
  const sinOpciones = esYo && !ultimoHead && !(pedido && esHead) && !(esHead && permisos.bajaDirectaHeadCoach);

  return (
    <div className="flex flex-col gap-3" data-testid={`opciones-miembro-${miembro.perfilId}`}>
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

      {sinOpciones ? (
        <p className="text-xs text-subtle-foreground" data-testid="miembro-sin-opciones">
          Sobre tu propia cuenta no hay nada para hacer acá: tu baja la piden los demás head coaches.
        </p>
      ) : null}

      {sinConexion ? <p className="text-xs text-subtle-foreground">Sin conexión: los cambios del equipo se hacen con señal.</p> : null}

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
      <ConfirmarPedirBaja
        open={confirmar === "pedir"}
        onOpenChange={(o) => !o && setConfirmar(null)}
        nombre={miembro.nombre}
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
