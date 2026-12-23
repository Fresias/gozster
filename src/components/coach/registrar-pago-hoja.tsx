"use client";

import * as React from "react";
import { StudioButton } from "@/components/coach/glass";
import { Alert } from "@/components/ui/alert";
import { Field } from "@/components/ui/field";
import { AlertCircle, Tag } from "@/components/ui/icons";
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
import { claveDia } from "@/lib/hora-gimnasio";

export type MedioPagoManual = "TRANSFERENCIA" | "EFECTIVO";

/** De quién y de qué es la cuota que se cobra, con lo que trae cargado el formulario. */
export interface DatosPago {
  alumnoNombre: string;
  /** Plan o actividad que se paga. */
  concepto: string;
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
  onConfirmar: (valores: ValoresPago) => void;
  formatearDinero: (monto: number) => string;
  /** Muestra la fecha de cobro. Va solo donde el guardado la registra. */
  conFecha?: boolean;
  /** Muestra la nota. Va solo donde el guardado la registra. */
  conNota?: boolean;
  /** Acepta cuotas de $0 (bonificadas). */
  permiteCero?: boolean;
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
  permiteCero = false,
  forceMount,
  tituloId,
  testIds,
  "data-testid": dataTestId,
}: RegistrarPagoHojaProps) {
  const [monto, setMonto] = React.useState<number | "">(pago?.monto ?? "");
  const [medio, setMedio] = React.useState<MedioPagoManual>("TRANSFERENCIA");
  const [fecha, setFecha] = React.useState(() => claveDia(new Date()));
  const [nota, setNota] = React.useState(pago?.nota ?? "");

  // Cada apertura arranca con los datos de esa cuota.
  const [estabaAbierta, setEstabaAbierta] = React.useState(open);
  if (open !== estabaAbierta) {
    setEstabaAbierta(open);
    if (open) {
      setMonto(pago?.monto ?? "");
      setMedio("TRANSFERENCIA");
      setFecha(claveDia(new Date()));
      setNota(pago?.nota ?? "");
    }
  }

  const montoValido = monto !== "" && (permiteCero ? monto >= 0 : monto > 0);
  const hoy = claveDia(new Date());
  const fechaFutura = fecha > hoy;
  const fechaValida = !conFecha || (fecha !== "" && !fechaFutura);
  const montoLista = pago?.montoLista ?? pago?.monto ?? 0;
  const descuento = monto !== "" && monto > 0 ? montoLista - monto : 0;

  const enviar = (e: React.FormEvent) => {
    e.preventDefault();
    if (guardando || !montoValido || !fechaValida) return;
    onConfirmar({ monto: Number(monto), medio, fecha, nota: nota.trim() || undefined });
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange} busy={guardando}>
      <SheetContent
        side="right"
        layout="sections"
        forceMount={forceMount}
        aria-labelledby={tituloId}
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
              {error ? <Alert variant="destructive">{error}</Alert> : null}

              <Field label="Monto" htmlFor={testIds.monto}>
                {() => (
                  <>
                    <Input
                      id={testIds.monto}
                      type="number"
                      variant="numeric"
                      inputMode="decimal"
                      required
                      min={permiteCero ? "0" : "1"}
                      step="100"
                      value={monto}
                      onChange={(e) => setMonto(e.target.value === "" ? "" : Number(e.target.value))}
                      invalid={!montoValido}
                      aria-invalid={!montoValido}
                      aria-describedby={montoValido ? undefined : "error-pago-monto"}
                      data-testid={testIds.monto}
                    />
                    {!montoValido && (
                      <ErrorCampo id="error-pago-monto">
                        {permiteCero ? "Ingresá el monto (0 si está bonificado)" : "El monto debe ser mayor a 0"}
                      </ErrorCampo>
                    )}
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
                          {fechaFutura ? "La fecha de cobro no puede ser futura" : "Elegí la fecha de cobro"}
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

              <p className="s-t-sec text-muted-foreground">
                La cuota se renueva y sigue venciendo el día {pago.diaVencimiento} de cada mes.
              </p>
            </SheetBody>

            <SheetFooter>
              <StudioButton
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={guardando}
                data-testid={testIds.cancelar}
              >
                Cancelar
              </StudioButton>
              <StudioButton
                type="submit"
                loading={guardando}
                disabled={!montoValido || !fechaValida}
                data-testid={testIds.confirmar}
              >
                {guardando ? "Guardando…" : "Registrar pago"}
              </StudioButton>
            </SheetFooter>
          </SheetForm>
        )}
      </SheetContent>
    </Sheet>
  );
}
