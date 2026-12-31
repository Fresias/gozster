"use client";

import * as React from "react";
import { Alert } from "@/components/ui/alert";
import { Input } from "@/components/ui/input";
import { StudioButton } from "@/components/coach/glass";
import { AlertTriangle, Check, CloudOff, Copy, RotateCcw, Timer } from "@/components/ui/icons";
import { fechaHora } from "@/lib/fechas-ar";

export interface EnlaceAccesoProps {
  /** El enlace completo que se comparte. */
  url: string;
  /** Rótulo accesible de la caja del enlace. */
  rotulo?: string;
  /** Vencimiento (ISO). Sin él no se muestra la caducidad. */
  caducaEl?: string | null;
  /** Para comparar con el vencimiento; por defecto, ahora. */
  ahora?: Date;
  /** Texto bajo la caja cuando no hay vencimiento exacto («Sirve una sola vez y vence en 7 días.»). */
  ayuda?: React.ReactNode;
  onRenovar?: () => void;
  renovando?: boolean;
  onEnviarCorreo?: () => void;
  sinConexion?: boolean;
  /** `data-testid` propio del botón «Copiar» cuando ya existía uno (los E2E dependen de él). */
  testIdCopiar?: string;
  /** Prefijo de los `data-testid`: `<id>` en la caja, `<id>-copiar`, `<id>-copiado`… */
  "data-testid"?: string;
}

type Copia = "reposo" | "copiado" | "error";

/**
 * GOZS-1850 · v10 pieza 18 «Alumnos · enlace»: el enlace en una caja monoespaciada y seleccionable, «Copiar» táctil
 * (2,75 rem) que confirma si funcionó, y la caducidad con fecha y hora. Estados: copiado, error al copiar (queda el
 * texto seleccionado), caducado (con «Renovar») y sin conexión (no se puede renovar).
 */
export function EnlaceAcceso({
  url,
  rotulo = "Enlace",
  caducaEl,
  ahora,
  ayuda,
  onRenovar,
  renovando = false,
  onEnviarCorreo,
  sinConexion = false,
  testIdCopiar,
  "data-testid": id = "enlace-acceso",
}: EnlaceAccesoProps) {
  const [copia, setCopia] = React.useState<Copia>("reposo");
  const cajaRef = React.useRef<HTMLInputElement>(null);
  const caducado = caducaEl ? Date.parse(caducaEl) <= (ahora ?? new Date()).getTime() : false;
  const fecha = caducaEl ? fechaHora(caducaEl) : null;

  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopia("copiado");
    } catch {
      setCopia("error");
      cajaRef.current?.select();
    }
  };

  return (
    <div className="s-enlace" data-testid={`${id}-bloque`}>
      <div className="s-enlace__url">
        <Input
          ref={cajaRef}
          size="lg"
          readOnly
          aria-label={rotulo}
          className="s-enlace__caja"
          value={url}
          onFocus={(e) => e.currentTarget.select()}
          data-testid={id}
        />
        <StudioButton
          type="button"
          variant="outline"
          size="touch"
          onClick={() => void copiar()}
          disabled={caducado}
          data-testid={testIdCopiar ?? `${id}-copiar`}
        >
          {copia === "copiado" ? (
            <Check className="s-ic s-ic-16" aria-hidden="true" />
          ) : (
            <Copy className="s-ic s-ic-16" aria-hidden="true" />
          )}
          {copia === "copiado" ? "Copiado" : "Copiar"}
        </StudioButton>
      </div>
      {fecha && !caducado ? (
        <span className="s-t-sec" data-testid={`${id}-caduca`}>
          Caduca el {fecha}.
        </span>
      ) : null}
      {!fecha && ayuda ? <span className="s-t-sec">{ayuda}</span> : null}

      {copia === "copiado" ? (
        <Alert
          variant="success"
          role="status"
          icon={<Check className="s-ic s-ic-16" aria-hidden="true" />}
          data-testid={`${id}-copiado`}
        >
          <p className="s-t-strong">Enlace copiado</p>
          <p>Pegalo en WhatsApp.</p>
        </Alert>
      ) : null}
      {copia === "error" ? (
        <Alert
          variant="destructive"
          role="alert"
          icon={<AlertTriangle className="s-ic s-ic-16" aria-hidden="true" />}
          data-testid={`${id}-error-copia`}
        >
          <p className="s-t-strong">No pudimos copiar</p>
          <p>Seleccioná el texto.</p>
        </Alert>
      ) : null}
      {caducado && fecha ? (
        <Alert
          variant="warning"
          role="status"
          icon={<Timer className="s-ic s-ic-16" aria-hidden="true" />}
          data-testid={`${id}-caducado`}
        >
          <p className="s-t-strong">Caducó el {fecha}</p>
          <p>Renová para volver a usarlo.</p>
          {onRenovar ? (
            <StudioButton
              type="button"
              size="touch"
              className="mt-2"
              onClick={onRenovar}
              disabled={renovando || sinConexion}
              data-testid={`${id}-renovar-caducado`}
            >
              Renovar
            </StudioButton>
          ) : null}
        </Alert>
      ) : null}
      {sinConexion ? (
        <Alert
          variant="warning"
          role="status"
          icon={<CloudOff className="s-ic s-ic-16" aria-hidden="true" />}
          data-testid={`${id}-sin-conexion`}
        >
          <p className="s-t-strong">Sin conexión</p>
          <p>No podés renovar sin conexión.</p>
        </Alert>
      ) : null}

      {(onRenovar && !caducado) || onEnviarCorreo ? (
        <div className="s-enlace__acciones">
          {onRenovar && !caducado ? (
            <StudioButton
              type="button"
              variant="outline"
              size="touch"
              onClick={onRenovar}
              disabled={renovando || sinConexion}
              aria-busy={renovando || undefined}
              data-testid={`${id}-renovar`}
            >
              <RotateCcw className="s-ic s-ic-16" aria-hidden="true" />
              {renovando ? "Renovando…" : "Renovar enlace"}
            </StudioButton>
          ) : null}
          {onEnviarCorreo ? (
            <StudioButton type="button" size="touch" onClick={onEnviarCorreo} data-testid={`${id}-correo`}>
              Enviar por correo
            </StudioButton>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
