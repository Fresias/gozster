"use client";

import * as React from "react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { StudioButton } from "@/components/coach/glass";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import type { PedidoBajaHeadCoach, ResultadoOrg } from "@/services/organizacion-service";

const DIA_MS = 86_400_000;

export function diasParaVencer(venceEl: string, ahora: number): number {
  return Math.max(0, Math.ceil((Date.parse(venceEl) - ahora) / DIA_MS));
}

export interface ConfirmarPedirBajaProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Nombre del head coach cuya baja se pide. */
  nombre: string;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  "data-testid"?: string;
}

/**
 * La pregunta para pedir la baja de un head coach. Es una sola: la abren «Más opciones» y el panel de
 * acceso de la fila («Pedir baja», junto al motivo de un nivel bloqueado).
 */
export function ConfirmarPedirBaja({ open, onOpenChange, nombre, busy, error, onConfirm, "data-testid": dataTestId }: ConfirmarPedirBajaProps) {
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`¿Pedir la baja de ${nombre}?`}
      description="Con 2 head coaches, deben aprobar ambos; con más, la mayoría de los demás. El pedido vence a los 7 días."
      confirmLabel="Pedir baja"
      destructive
      busy={busy}
      error={error}
      onConfirm={onConfirm}
      data-testid={dataTestId}
    />
  );
}

export interface EstadoPedidoBajaProps {
  pedido: PedidoBajaHeadCoach;
  afectadoNombre: string;
  yoId: string | null;
  sinConexion: boolean;
  ahora: number;
  onVotar: (aprueba: boolean) => Promise<ResultadoOrg<unknown>>;
  onCancelar: () => Promise<ResultadoOrg<unknown>>;
  onPedirDeNuevo: () => Promise<ResultadoOrg<unknown>>;
}

/**
 * GOZS-1769 (spec §3): estado de la baja de un head coach por mayoría. El afectado no vota y la barra
 * cuenta solo votantes; los números (`votos`, `necesarias`, `venceEl`) los decide la base (GOZS-1767).
 */
export function EstadoPedidoBaja({
  pedido,
  afectadoNombre,
  yoId,
  sinConexion,
  ahora,
  onVotar,
  onCancelar,
  onPedirDeNuevo,
}: EstadoPedidoBajaProps) {
  const [votando, setVotando] = React.useState(false);
  const [ocupado, setOcupado] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const ultimoVoto = React.useRef<boolean | null>(null);

  const correr = async (accion: () => Promise<ResultadoOrg<unknown>>, mensajeError: string) => {
    if (ocupado) return;
    setOcupado(true);
    setError(null);
    try {
      const r = await accion();
      if (!r.ok) setError(r.error.codigo === "no_disponible" ? r.error.mensaje : mensajeError);
      else setVotando(false);
    } finally {
      setOcupado(false);
    }
  };
  const votar = (aprueba: boolean) => {
    ultimoVoto.current = aprueba;
    void correr(() => onVotar(aprueba), "No pudimos registrar tu voto");
  };

  if (pedido.estado === "VENCIDO") {
    return (
      <div className="space-y-2" data-testid="pedido-baja-vencido">
        <Alert variant="default">El pedido venció sin mayoría.</Alert>
        {pedido.solicitanteId === yoId ? (
          <StudioButton
            variant="outline"
            disabled={sinConexion || ocupado}
            onClick={() => void correr(onPedirDeNuevo, "No pudimos pedir la baja")}
            data-testid="pedido-baja-pedir-de-nuevo"
          >
            Pedir de nuevo
          </StudioButton>
        ) : null}
        {error ? <Alert variant="destructive">{error}</Alert> : null}
      </div>
    );
  }

  const aprobados = pedido.votos.filter((v) => v.aprobo).length;
  const faltan = Math.max(0, pedido.necesarias - aprobados);
  const dias = diasParaVencer(pedido.venceEl, ahora);
  const miVoto = pedido.votos.find((v) => v.perfilId === yoId);
  const puedoVotar = miVoto !== undefined && !miVoto.aprobo;

  return (
    <div className="space-y-3" data-testid="pedido-baja">
      <Alert variant="warning" data-testid="pedido-baja-faltan">
        Falta {faltan} de {pedido.necesarias} aprobaciones
      </Alert>
      <Progress
        value={pedido.necesarias > 0 ? Math.min(100, (aprobados / pedido.necesarias) * 100) : 0}
        aria-label={`${aprobados} de ${pedido.necesarias} aprobaciones`}
        data-testid="pedido-baja-progreso"
      />
      {dias <= 1 ? (
        <Badge variant="warning" data-testid="pedido-baja-vence">Vence en {dias} {dias === 1 ? "día" : "días"}</Badge>
      ) : (
        <p className="text-xs text-subtle-foreground" data-testid="pedido-baja-vence">Vence en {dias} días</p>
      )}
      <ul className="divide-y" data-testid="pedido-baja-votos">
        {pedido.votos.map((v) => (
          <li key={v.perfilId} className="flex min-h-12 items-center justify-between gap-2">
            <span>{v.nombre}</span>
            {v.aprobo ? <Badge variant="success">Aprobó</Badge> : <Badge variant="neutral">Pendiente</Badge>}
          </li>
        ))}
        <li className="flex min-h-12 items-center justify-between gap-2">
          <span>{afectadoNombre}</span>
          <Badge variant="neutral">No vota</Badge>
        </li>
      </ul>
      {sinConexion ? <p className="text-xs text-subtle-foreground">Disponible al volver la señal.</p> : null}
      {error ? (
        <Alert variant="destructive" data-testid="pedido-baja-error">
          <span>{error}</span>{" "}
          {ultimoVoto.current !== null ? (
            <StudioButton variant="link" onClick={() => votar(ultimoVoto.current!)} data-testid="pedido-baja-reintentar">
              Reintentar
            </StudioButton>
          ) : null}
        </Alert>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {pedido.solicitanteId === yoId ? (
          <StudioButton
            variant="outline"
            disabled={sinConexion || ocupado}
            onClick={() => void correr(onCancelar, "No pudimos cancelar el pedido")}
            data-testid="pedido-baja-cancelar"
          >
            Cancelar el pedido
          </StudioButton>
        ) : null}
        {puedoVotar ? (
          <StudioButton disabled={sinConexion || ocupado} onClick={() => setVotando(true)} data-testid="pedido-baja-votar">
            Votar
          </StudioButton>
        ) : null}
      </div>
      <Dialog open={votando} onOpenChange={setVotando} busy={ocupado}>
        <DialogContent size="sm" aria-labelledby="votar-baja-titulo" data-testid="votar-baja-dialog">
          <DialogHeader>
            <DialogTitle id="votar-baja-titulo">¿Aprobar la baja de {afectadoNombre}?</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <p>
              Con 2 head coaches, deben aprobar ambos; con más, la mayoría de los demás. Si se completa,{" "}
              {afectadoNombre} pierde el acceso. Su historial se conserva.
            </p>
          </DialogBody>
          <DialogFooter>
            <StudioButton variant="outline" disabled={ocupado} onClick={() => votar(false)} data-testid="votar-baja-rechazar">
              Rechazar
            </StudioButton>
            <StudioButton variant="destructive" disabled={ocupado} onClick={() => votar(true)} data-testid="votar-baja-aprobar">
              Aprobar baja
            </StudioButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
