"use client";

import * as React from "react";
import { ErrorSeccion } from "@/components/coach/error-seccion";
import { StudioButton } from "@/components/coach/glass";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { fechaCorta, fechaHora } from "@/lib/fechas-ar";
import { formatearDinero } from "@/lib/formato";
import { mensajeDeError } from "@/lib/mensaje-error";
import {
  MAX_MOTIVO_RECHAZO,
  MAX_NOTA_CONFIRMACION,
  confirmarPagoInformado,
  listarPagosPorConfirmar,
  quitarAvisoDePagoDeInicio,
  rechazarPagoInformado,
  type PagoPorConfirmar,
} from "@/services/pagos-informados-service";

export interface CobrosPorConfirmarProps {
  userId: string | null;
  /** Un pedido se resolvió: la cuota cambió (confirmado) y Cobros tiene que releerla. */
  onResuelto?: () => void;
}

type Carga = { fase: "cargando" } | { fase: "error" } | { fase: "listo"; pagos: PagoPorConfirmar[] };

const idTitulo = "cobros-por-confirmar-t";

/**
 * Cobros · «Cobros por confirmar» (GOZS-1885): los pagos que informaron los alumnos con su comprobante y que
 * el head coach confirma o rechaza. Solo la monta quien opera finanzas (head coach); la RLS y las RPC de
 * 20261231274000 lo vuelven a exigir, con la organización activa.
 */
export function CobrosPorConfirmar({ userId, onResuelto }: CobrosPorConfirmarProps) {
  const [carga, setCarga] = React.useState<Carga>({ fase: "cargando" });
  const [reintentando, setReintentando] = React.useState(false);
  const tituloRef = React.useRef<HTMLHeadingElement>(null);
  const vivo = React.useRef(true);

  const cargar = React.useCallback(async () => {
    try {
      const pagos = await listarPagosPorConfirmar();
      if (vivo.current) setCarga({ fase: "listo", pagos });
    } catch {
      if (vivo.current) setCarga((previa) => (previa.fase === "listo" ? previa : { fase: "error" }));
      throw new Error("carga");
    }
  }, []);

  React.useEffect(() => {
    vivo.current = true;
    void cargar().catch(() => undefined);
    return () => {
      vivo.current = false;
    };
  }, [cargar]);

  const reintentar = () => {
    setReintentando(true);
    void cargar()
      .catch(() => undefined)
      .finally(() => vivo.current && setReintentando(false));
  };

  const resuelto = (pagoId: string) => {
    setCarga((previa) =>
      previa.fase === "listo" ? { fase: "listo", pagos: previa.pagos.filter((p) => p.id !== pagoId) } : previa,
    );
    void quitarAvisoDePagoDeInicio(userId, pagoId);
    tituloRef.current?.focus();
    onResuelto?.();
  };

  const pagos = carga.fase === "listo" ? carga.pagos : [];

  return (
    <Card role="region" aria-labelledby={idTitulo} data-testid="cobros-por-confirmar">
      <div className="s-card__cab flex flex-wrap items-baseline gap-x-3 border-b border-border">
        <h2 id={idTitulo} ref={tituloRef} tabIndex={-1} className="s-t-bs text-base font-semibold text-foreground m-0">
          Cobros por confirmar
        </h2>
        {carga.fase === "listo" && pagos.length > 0 && (
          <span className="s-t-sec text-xs text-subtle-foreground tabular-nums" data-testid="cobros-por-confirmar-cuenta">
            {pagos.length === 1 ? "1 pago informado" : `${pagos.length} pagos informados`}
          </span>
        )}
      </div>

      {carga.fase === "cargando" ? (
        // Texto y no esqueleto: Cobros no muestra esqueletos una vez pintado (GOZS-1609).
        <p className="s-t-sec text-sm p-4 m-0" role="status" data-testid="cobros-por-confirmar-cargando">
          Buscando pagos informados…
        </p>
      ) : carga.fase === "error" ? (
        <ErrorSeccion
          forma="bloque"
          titulo="No pudimos cargar los cobros por confirmar."
          onReintentar={reintentar}
          reintentando={reintentando}
          data-testid="cobros-por-confirmar-error"
          testIdReintentar="cobros-por-confirmar-reintentar"
        />
      ) : pagos.length === 0 ? (
        <EmptyState
          data-testid="cobros-por-confirmar-vacio"
          title="No hay pagos por confirmar."
          description="Cuando un alumno informe una transferencia con su comprobante, aparece acá para que la confirmes o la rechaces."
          bordered={false}
          size="compact"
        />
      ) : (
        <ul className="divide-y divide-border" data-testid="cobros-por-confirmar-lista">
          {pagos.map((p) => (
            <FilaPagoPorConfirmar key={p.id} pago={p} onResuelto={resuelto} onRecargar={reintentar} />
          ))}
        </ul>
      )}
    </Card>
  );
}

interface FilaProps {
  pago: PagoPorConfirmar;
  onResuelto: (pagoId: string) => void;
  /** La cuota cambió o el pedido ya no está: se relee la lista. */
  onRecargar: () => void;
}

function FilaPagoPorConfirmar({ pago, onResuelto, onRecargar }: FilaProps) {
  const [rechazando, setRechazando] = React.useState(false);
  const [motivo, setMotivo] = React.useState("");
  const [nota, setNota] = React.useState("");
  const [guardando, setGuardando] = React.useState<null | "confirmar" | "rechazar">(null);
  const [error, setError] = React.useState<string | null>(null);
  const enviando = React.useRef(false);
  const motivoRef = React.useRef<HTMLInputElement>(null);

  const montoDistinto = pago.arancel !== null && pago.arancel !== pago.monto;
  const faltaNota = montoDistinto && nota.trim() === "";
  const motivoLimpio = motivo.trim();
  const idBase = `pago-por-confirmar-${pago.id}`;

  const guardar = async (accion: "confirmar" | "rechazar") => {
    // Un solo envío a la vez, aunque el botón reciba dos toques antes del próximo render.
    if (enviando.current) return;
    enviando.current = true;
    setGuardando(accion);
    setError(null);
    try {
      if (accion === "confirmar") await confirmarPagoInformado(pago, nota);
      else await rechazarPagoInformado(pago.id, motivoLimpio);
      onResuelto(pago.id);
    } catch (e) {
      const code = (e as { code?: string }).code;
      setError(
        mensajeDeError(
          e,
          accion === "confirmar" ? "No pudimos confirmar el pago. Probá de nuevo." : "No pudimos rechazar el pago. Probá de nuevo.",
          `cobros-por-confirmar-${accion}`,
        ),
      );
      // La cuota cambió, ya se pagó por otro camino o el pedido ya no está: la lista vieja engaña.
      if (code === "GZ020" || code === "GZ021" || code === "P0002") onRecargar();
    } finally {
      enviando.current = false;
      setGuardando(null);
    }
  };

  React.useEffect(() => {
    if (rechazando) motivoRef.current?.focus();
  }, [rechazando]);

  return (
    <li className="p-4 space-y-3" data-testid={`cobro-por-confirmar-${pago.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <p className="m-0">
            <span className="s-t-strong">{pago.alumnoNombre}</span> informó{" "}
            <span className="tabular-nums font-semibold" data-testid="cobro-por-confirmar-monto">
              {formatearDinero(pago.monto)}
            </span>{" "}
            por transferencia
          </p>
          <p className="s-t-sec m-0 text-sm">
            {pago.concepto ?? "Cuota"}
            {pago.vencimiento ? ` · vence ${fechaCorta(pago.vencimiento)}` : ""}
            {pago.arancel !== null ? ` · arancel ${formatearDinero(pago.arancel)}` : ""} · informado{" "}
            {fechaHora(pago.informadoAt)}
          </p>
        </div>
        {pago.comprobanteUrl ? (
          <a
            href={pago.comprobanteUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="s-btn s-btn--contorno"
            data-testid="cobro-por-confirmar-comprobante"
          >
            Ver comprobante
          </a>
        ) : (
          <span className="s-t-sec text-sm" data-testid="cobro-por-confirmar-sin-comprobante">
            No pudimos abrir el comprobante
          </span>
        )}
      </div>

      {montoDistinto && !rechazando && (
        <div className="space-y-1">
          <label htmlFor={`${idBase}-nota`} className="s-t-sec text-sm block">
            El monto informado no coincide con el arancel. Para confirmarlo, anotá el motivo (por ejemplo, un descuento).
          </label>
          <Input
            id={`${idBase}-nota`}
            value={nota}
            maxLength={MAX_NOTA_CONFIRMACION}
            onChange={(e) => setNota(e.target.value)}
            disabled={guardando !== null}
            data-testid="cobro-por-confirmar-nota"
          />
        </div>
      )}

      {rechazando && (
        <div className="space-y-1">
          <label htmlFor={`${idBase}-motivo`} className="s-t-sec text-sm block">
            Motivo del rechazo (lo ve el alumno)
          </label>
          <Input
            id={`${idBase}-motivo`}
            ref={motivoRef}
            value={motivo}
            maxLength={MAX_MOTIVO_RECHAZO}
            onChange={(e) => setMotivo(e.target.value)}
            disabled={guardando !== null}
            data-testid="cobro-por-confirmar-motivo"
          />
          <p className="s-t-sec text-xs tabular-nums m-0">
            {motivo.length}/{MAX_MOTIVO_RECHAZO}
          </p>
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm text-destructive m-0" data-testid="cobro-por-confirmar-error-guardado">
          {error}
        </p>
      )}

      <div className="flex flex-wrap justify-end gap-2">
        {rechazando ? (
          <>
            <StudioButton
              type="button"
              variant="ghost"
              disabled={guardando !== null}
              onClick={() => {
                setRechazando(false);
                setError(null);
              }}
              data-testid="cobro-por-confirmar-cancelar"
            >
              Cancelar
            </StudioButton>
            <StudioButton
              type="button"
              variant="destructive"
              disabled={guardando !== null || motivoLimpio === ""}
              onClick={() => void guardar("rechazar")}
              data-testid="cobro-por-confirmar-rechazar-enviar"
            >
              {guardando === "rechazar" ? "Rechazando…" : "Rechazar pago"}
            </StudioButton>
          </>
        ) : (
          <>
            <StudioButton
              type="button"
              variant="outline"
              disabled={guardando !== null}
              onClick={() => {
                setRechazando(true);
                setError(null);
              }}
              aria-label={`Rechazar el pago de ${pago.alumnoNombre}`}
              data-testid="cobro-por-confirmar-rechazar"
            >
              Rechazar
            </StudioButton>
            <StudioButton
              type="button"
              disabled={guardando !== null || faltaNota}
              onClick={() => void guardar("confirmar")}
              aria-label={`Confirmar el pago de ${pago.alumnoNombre}`}
              data-testid="cobro-por-confirmar-confirmar"
            >
              {guardando === "confirmar" ? "Confirmando…" : "Confirmar"}
            </StudioButton>
          </>
        )}
      </div>
    </li>
  );
}
