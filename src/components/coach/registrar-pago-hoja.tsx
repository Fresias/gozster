"use client";

import * as React from "react";
import { StudioButton } from "@/components/coach/glass";
import { Alert } from "@/components/ui/alert";
import { Field } from "@/components/ui/field";
import { AlertCircle, RotateCcw, Tag } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { OptionCard, OptionCardGroup } from "@/components/ui/option-card";
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetForm,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { fechaCorta } from "@/lib/fechas-ar";
import { claveDia } from "@/lib/hora-gimnasio";

export type MedioPagoManual = "TRANSFERENCIA" | "EFECTIVO";

/** De quién y de qué es la cuota que se cobra, con lo que trae cargado el formulario. */
export interface DatosPago {
  alumnoNombre: string;
  /** Plan o actividad que se paga. */
  concepto: string;
  /** Vencimiento de la cuota que se paga (`YYYY-MM-DD`). */
  vence?: string;
  /** Aclaración sobre esa cuota: es un adelanto, quedan otras sin pagar… */
  detalle?: string | null;
  /** Todavía no hay una cuota para pagar: no deja confirmar y muestra el motivo. */
  sinCuota?: string;
  diaVencimiento: number;
  monto: number;
  /** Precio de lista: si el monto es menor, se avisa el descuento. */
  montoLista?: number;
  nota?: string | null;
}

export interface ValoresPago {
  monto: number;
  medio: MedioPagoManual;
  /** `YYYY-MM-DD`. */
  fecha: string;
  nota?: string;
}

type ParteConTestId = "monto" | "transferencia" | "efectivo" | "nota" | "cancelar" | "confirmar";

export interface RegistrarPagoHojaProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Sin datos la hoja no dibuja el formulario. */
  pago: DatosPago | null;
  guardando: boolean;
  error?: string | null;
  /** Si devuelve una promesa, la hoja queda ocupada hasta que termine (sin doble envío). */
  onConfirmar: (valores: ValoresPago) => void | Promise<unknown>;
  formatearDinero: (monto: number) => string;
  /** Muestra la fecha de cobro. Va solo donde el guardado la registra. */
  conFecha?: boolean;
  /** Muestra la nota. Va solo donde el guardado la registra. */
  conNota?: boolean;
  forceMount?: boolean;
  tituloId: string;
  testIds: Readonly<Record<ParteConTestId, string>>;
  "data-testid": string;
}

function ErrorCampo({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <p id={id} role="alert" aria-live="polite" className="s-field__error" data-testid={id}>
      <AlertCircle className="s-ic s-ic-16" />
      <span>{children}</span>
    </p>
  );
}

/** «Registrar pago»: la misma hoja en Cobros y en la ficha del alumno. */
export function RegistrarPagoHoja({
  open,
  onOpenChange,
  pago,
  guardando,
  error,
  onConfirmar,
  formatearDinero,
  conFecha = false,
  conNota = false,
  forceMount,
  tituloId,
  testIds,
  "data-testid": dataTestId,
}: RegistrarPagoHojaProps) {
  // `null`: el coach no lo tocó y se ve el de la cuota, aunque llegue o cambie con la hoja abierta.
  const [montoEscrito, setMontoEscrito] = React.useState<number | "" | null>(null);
  const sinCuota = pago?.sinCuota;
  const monto = montoEscrito ?? (sinCuota ? "" : (pago?.monto ?? ""));
  const [medio, setMedio] = React.useState<MedioPagoManual>("TRANSFERENCIA");
  const [fecha, setFecha] = React.useState(() => claveDia(new Date()));
  const [nota, setNota] = React.useState(pago?.nota ?? "");

  // Cada apertura arranca con los datos de esa cuota.
  const [estabaAbierta, setEstabaAbierta] = React.useState(open);
  if (open !== estabaAbierta) {
    setEstabaAbierta(open);
    if (open) {
      setMontoEscrito(null);
      setMedio("TRANSFERENCIA");
      setFecha(claveDia(new Date()));
      setNota(pago?.nota ?? "");
    }
  }

  const montoValido = monto !== "" && monto > 0;
  const montoConError = !montoValido && !sinCuota;
  const hoy = claveDia(new Date());
  const fechaFutura = fecha > hoy;
  // Mismo piso que la base: un año. Un año mal tipeado dejaba el pago fuera de todos los totales.
  const haceUnAnio = `${Number(hoy.slice(0, 4)) - 1}${hoy.slice(4)}`;
  const fechaMuyVieja = fecha !== "" && fecha < haceUnAnio;
  const fechaValida = !conFecha || (fecha !== "" && !fechaFutura && !fechaMuyVieja);
  const montoLista = pago?.montoLista ?? pago?.monto ?? 0;
  const descuento = monto !== "" && monto > 0 ? montoLista - monto : 0;

  // Guardado atómico: el ref corta el segundo envío en el mismo tick (doble clic, Enter repetido)
  // antes de que llegue el `guardando` de quien llama; `isSaving` lo refleja en la hoja.
  const enviandoRef = React.useRef(false);
  const [isSaving, setIsSaving] = React.useState(false);
  const ocupado = guardando || isSaving;

  const enviar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (enviandoRef.current || guardando || sinCuota || !montoValido || !fechaValida) return;
    enviandoRef.current = true;
    setIsSaving(true);
    try {
      // Sin el campo a la vista el pago es de hoy, aunque la hoja haya quedado abierta de un día para el otro.
      await onConfirmar({ monto: Number(monto), medio, fecha: conFecha ? fecha : hoy, nota: nota.trim() || undefined });
    } finally {
      // Falle o no, el botón vuelve a quedar usable: el error lo muestra quien llama con `error`.
      enviandoRef.current = false;
      setIsSaving(false);
    }
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange} busy={ocupado}>
      <SheetContent
        side="right"
        layout="sections"
        forceMount={forceMount}
        aria-labelledby={tituloId}
        className="s-pago-hoja"
        data-testid={dataTestId}
      >
        {pago && (
          <SheetForm onSubmit={enviar} noValidate data-testid="sheet-registrar-pago-form">
            <SheetHeader>
              <SheetTitle id={tituloId}>Registrar pago</SheetTitle>
              <SheetDescription data-testid="pago-alumno-resumen">
                {pago.alumnoNombre} · {pago.concepto}
              </SheetDescription>
            </SheetHeader>

            <SheetBody>
              {error ? (
                <div className="s-pago-error" role="alert" data-testid="registrar-pago-error">
                  <AlertCircle className="s-ic s-ic-16" />
                  <div className="s-pago-error__texto">
                    <p className="s-t-strong">No se registró el pago de {pago.alumnoNombre}</p>
                    <p>{error}</p>
                    <p>La cuota sigue pendiente.</p>
                    <StudioButton
                      type="submit"
                      variant="outline"
                      className="s-pago-error__reintentar"
                      disabled={ocupado || Boolean(sinCuota) || !montoValido || !fechaValida}
                      data-testid="registrar-pago-reintentar"
                    >
                      <RotateCcw className="s-ic s-ic-16" />
                      Reintentar
                    </StudioButton>
                  </div>
                </div>
              ) : null}

              {(sinCuota || pago.vence) && (
                <div className="s-pago-cuota" data-testid="pago-cuota">
                  <div className="s-pago-cuota__texto">
                    <p className="s-t-strong text-foreground">
                      {sinCuota ? "Sin cuota para pagar" : `Cuota que vence el ${fechaCorta(pago.vence)}`}
                    </p>
                    {(sinCuota || pago.detalle) && (
                      <p className="s-t-sec text-muted-foreground">{sinCuota ?? pago.detalle}</p>
                    )}
                  </div>
                  {!sinCuota && pago.monto > 0 && (
                    <span className="s-pago-cuota__monto" data-testid="pago-cuota-monto">
                      {formatearDinero(pago.monto)}
                    </span>
                  )}
                </div>
              )}

              <Field label="Monto" htmlFor={testIds.monto}>
                {() => (
                  <>
                    <Input
                      id={testIds.monto}
                      type="number"
                      variant="numeric"
                      inputMode="decimal"
                      required
                      min="1"
                      step="100"
                      value={monto}
                      onChange={(e) => setMontoEscrito(e.target.value === "" ? "" : Number(e.target.value))}
                      invalid={montoConError}
                      aria-invalid={montoConError}
                      aria-describedby={montoConError ? "error-pago-monto" : undefined}
                      data-testid={testIds.monto}
                    />
                    {montoConError && <ErrorCampo id="error-pago-monto">El monto debe ser mayor a 0</ErrorCampo>}
                  </>
                )}
              </Field>

              {descuento > 0 && (
                <Alert role="status" icon={<Tag className="s-ic s-ic-16" />} data-testid="aviso-descuento-detectado">
                  <p className="s-aviso__titulo">Descuento de {formatearDinero(descuento)}</p>
                  <p className="s-aviso__desc">
                    El precio de lista es {formatearDinero(montoLista)}. El pago queda marcado con descuento.
                  </p>
                </Alert>
              )}

              <OptionCardGroup type="radio" columns={2} aria-label="Medio de pago">
                <OptionCard
                  name={`${tituloId}-medio`}
                  title="Transferencia"
                  description="CBU, alias o MP"
                  checked={medio === "TRANSFERENCIA"}
                  onChange={() => setMedio("TRANSFERENCIA")}
                  data-testid={testIds.transferencia}
                />
                <OptionCard
                  name={`${tituloId}-medio`}
                  title="Efectivo"
                  description="En el gimnasio"
                  checked={medio === "EFECTIVO"}
                  onChange={() => setMedio("EFECTIVO")}
                  data-testid={testIds.efectivo}
                />
              </OptionCardGroup>

              {conFecha && (
                <Field label="Fecha de cobro" htmlFor="input-pago-fecha">
                  {() => (
                    <>
                      <Input
                        id="input-pago-fecha"
                        type="date"
                        required
                        min={haceUnAnio}
                        max={hoy}
                        value={fecha}
                        onChange={(e) => setFecha(e.target.value)}
                        invalid={!fechaValida}
                        aria-invalid={!fechaValida}
                        aria-describedby={fechaValida ? undefined : "error-pago-fecha"}
                        data-testid="input-pago-fecha"
                      />
                      {!fechaValida && (
                        <ErrorCampo id="error-pago-fecha">
                          {fechaFutura
                            ? "La fecha de cobro no puede ser futura"
                            : fechaMuyVieja
                              ? "La fecha de cobro no puede ser de hace más de un año"
                              : "Elegí la fecha de cobro"}
                        </ErrorCampo>
                      )}
                    </>
                  )}
                </Field>
              )}

              {conNota && (
                <Field label="Nota" htmlFor={testIds.nota} optional>
                  <Input
                    id={testIds.nota}
                    type="text"
                    value={nota}
                    onChange={(e) => setNota(e.target.value)}
                    placeholder="Ej.: descuento del 20 % acordado"
                    data-testid={testIds.nota}
                  />
                </Field>
              )}

              {!sinCuota && (
                <p className="s-t-sec text-muted-foreground">
                  Las cuotas siguen venciendo el día {pago.diaVencimiento} de cada mes.
                </p>
              )}
            </SheetBody>

            <SheetFooter>
              <StudioButton
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={ocupado}
                data-testid={testIds.cancelar}
              >
                Cancelar
              </StudioButton>
              <StudioButton
                type="submit"
                loading={ocupado}
                disabled={ocupado || Boolean(sinCuota) || !montoValido || !fechaValida}
                aria-busy={ocupado || undefined}
                data-testid={testIds.confirmar}
              >
                {ocupado ? "Guardando…" : "Registrar pago"}
              </StudioButton>
            </SheetFooter>
          </SheetForm>
        )}
      </SheetContent>
    </Sheet>
  );
}
