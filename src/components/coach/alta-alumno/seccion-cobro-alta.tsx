"use client";

import * as React from "react";
import { CreditCard } from "@/components/ui/icons";
import { ChipButton } from "@/components/ui/chip";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { StudioTabs } from "@/components/coach/glass";
import { ACTIVIDADES_ALTA } from "@/components/coach/actividades-frecuencia-selector";
import { formatearDinero } from "@/lib/formato";
import type { PlanMembresiaConVigencia } from "@/lib/planes";
import { SECCION_COBRO, esMontoSuscripcionValido, CHIPS_ARANCEL_RAPIDO, type ActividadTipo } from "./datos-alta";

interface PropsSeccionCobroAlta {
  suscripcionesAlta: { actividad: ActividadTipo; plan: PlanMembresiaConVigencia | null; precioSugerido: number | null; monto: string; }[];
  montoInputRef: React.RefObject<HTMLInputElement | null>;
  setMontosEditados: React.Dispatch<React.SetStateAction<Partial<Record<ActividadTipo, string>>>>;
  montoValido: boolean;
  beca: boolean;
  setBeca: React.Dispatch<React.SetStateAction<boolean>>;
  pagoInicialRealizado: boolean;
  setPagoInicialRealizado: React.Dispatch<React.SetStateAction<boolean>>;
  fechaPagoInputRef: React.RefObject<HTMLInputElement | null>;
  hoyFecha: string;
  fechaPagoValida: boolean;
  fechaPagoInicial: string;
  setFechaPagoInicial: React.Dispatch<React.SetStateAction<string>>;
  medioPagoInicial: "TRANSFERENCIA" | "EFECTIVO";
  setMedioPagoInicial: React.Dispatch<React.SetStateAction<"TRANSFERENCIA" | "EFECTIVO">>;
  notaPagoInicial: string;
  setNotaPagoInicial: React.Dispatch<React.SetStateAction<string>>;
}

/** Alta, paso «Cobro»: aranceles, beca y primer pago. */
export function SeccionCobroAlta({
  suscripcionesAlta,
  montoInputRef,
  setMontosEditados,
  montoValido,
  beca,
  setBeca,
  pagoInicialRealizado,
  setPagoInicialRealizado,
  fechaPagoInputRef,
  hoyFecha,
  fechaPagoValida,
  fechaPagoInicial,
  setFechaPagoInicial,
  medioPagoInicial,
  setMedioPagoInicial,
  notaPagoInicial,
  setNotaPagoInicial,
}: PropsSeccionCobroAlta) {
  "use no memo"; // Igual que el alta antes de partirla: sin React Compiler.
  return (
    <section
      id={SECCION_COBRO}
      className="s-bloque s-bloque--borde grid gap-4"
      data-testid="seccion-cobro-inicial"
    >
      <div>
        <h3 className="s-bloque__tit">
          <CreditCard className="s-ic s-ic-20" aria-hidden="true" /> Cobro inicial y suscripción
        </h3>
        <p className="s-t-sec text-muted-foreground">
          Definí el arancel de suscripción y si el alumno ingresa con su cuota pagada o por vencer.
        </p>
      </div>

      <div className="s-form s-form--2">
        <div className="grid content-start gap-2" data-testid="alta-aranceles">
          {suscripcionesAlta.length === 0 && (
            <p className="s-t-sec text-muted-foreground">
              Elegí al menos una actividad para definir su arancel.
            </p>
          )}
          {suscripcionesAlta.map((s, i) => {
            // El primer campo conserva el id/testid de siempre (E2E); los demás llevan la actividad.
            const sufijo = i === 0 ? "" : `-${s.actividad}`;
            const inputId = `alta-monto-suscripcion${sufijo}`;
            const valido = esMontoSuscripcionValido(s.monto);
            const nombre = ACTIVIDADES_ALTA.find((a) => a.tipo === s.actividad)?.nombre ?? s.actividad;
            return (
              <div key={s.actividad} className="grid content-start gap-2">
                <Field
                  label={`Arancel mensual · ${nombre} ($)`}
                  htmlFor={inputId}
                  required
                  pending={!valido}
                >
                  <Input
                    ref={i === 0 ? montoInputRef : undefined}
                    id={inputId}
                    name={`monto_suscripcion_${s.actividad}`}
                    data-testid={inputId}
                    type="number"
                    variant="numeric"
                    inputMode="numeric"
                    enterKeyHint="done"
                    min="0"
                    step="100"
                    required
                    aria-required="true"
                    aria-invalid={!valido}
                    aria-describedby={!valido ? "alta-monto-suscripcion-ayuda" : undefined}
                    value={s.monto}
                    onChange={(ev) =>
                      setMontosEditados((prev) => ({ ...prev, [s.actividad]: ev.target.value }))
                    }
                    placeholder="Ingresá un monto"
                  />
                </Field>
                <div className="flex flex-wrap gap-2" data-testid={`alta-monto-chips${sufijo}`}>
                  {CHIPS_ARANCEL_RAPIDO.map((chip) => (
                    <ChipButton
                      key={chip.valor}
                      data-testid={`${chip.testId}${sufijo}`}
                      pressed={s.monto.trim() === chip.valor}
                      onClick={() =>
                        setMontosEditados((prev) => ({ ...prev, [s.actividad]: chip.valor }))
                      }
                    >
                      {chip.etiqueta}
                    </ChipButton>
                  ))}
                </div>
                <p className="s-t-sec text-subtle-foreground" data-testid={`alta-plan-sugerido-${s.actividad}`}>
                  {s.plan && s.precioSugerido !== null
                    ? `Plan sugerido: ${s.plan.nombre} · ${formatearDinero(s.precioSugerido)} (editable)`
                    : "Sin plan cargado para esta frecuencia: ingresá el arancel."}
                </p>
              </div>
            );
          })}
          {!montoValido && (
            <p
              id="alta-monto-suscripcion-ayuda"
              data-testid="alta-monto-obligatorio-hint"
              className="s-msj s-msj--aviso"
            >
              El arancel es obligatorio para habilitar Dar de alta (ingresá 0 si es sin cargo; una beca se marca con «Beca»).
            </p>
          )}
          <Switch
            data-testid="alta-beca"
            checked={beca}
            onChange={(ev) => setBeca(ev.target.checked)}
            label="Beca"
          />
          {beca && (
            <p className="s-t-sec text-muted-foreground" data-testid="alta-beca-ayuda">
              La suscripción queda por el arancel indicado y solo la primera cuota se bonifica al 100 %
              (nota «Beca» en Cobros). Las siguientes se cobran normalmente.
            </p>
          )}
        </div>

        {!beca && (
        <div className="s-field">
          <span id="alta-estado-pago-rotulo" className="s-field__rotulo">
            Estado de cuota inicial
          </span>
          <StudioTabs
            size="lg"
            aria-label="Estado de cuota inicial"
            value={pagoInicialRealizado ? "pagado" : "pendiente"}
            onChange={(v) => setPagoInicialRealizado(v === "pagado")}
            options={[
              {
                value: "pendiente",
                label: "Por cobrar",
                testId: "alta-pago-pendiente",
              },
              {
                value: "pagado",
                label: (
                  <>
                    Pagó<span className="s-sr"> Pagada</span>
                  </>
                ),
                testId: "alta-pago-realizado",
              },
            ]}
          />
        </div>
        )}

        <Field label="Fecha de pago" htmlFor="alta-fecha-pago">
          <Input
            ref={fechaPagoInputRef}
            id="alta-fecha-pago"
            name="fecha_pago"
            data-testid="alta-fecha-pago"
            type="date"
            required
            aria-required="true"
            max={hoyFecha}
            aria-invalid={!fechaPagoValida}
            aria-describedby="alta-fecha-pago-ayuda"
            value={fechaPagoInicial}
            onChange={(ev) => setFechaPagoInicial(ev.target.value)}
          />
        </Field>
        <p
          id="alta-fecha-pago-ayuda"
          data-testid="alta-fecha-pago-ayuda"
          className={fechaPagoValida ? "s-t-sec text-subtle-foreground" : "s-msj s-msj--aviso"}
        >
          {fechaPagoValida
            ? "El vencimiento se cuenta desde esta fecha. Puede ser pasada."
            : "La fecha de pago es obligatoria y no puede ser futura."}
        </p>

        <Field label="Medio de pago" htmlFor="alta-medio-pago">
          <Select
            id="alta-medio-pago"
            name="medio_pago"
            data-testid="alta-medio-pago"
            value={medioPagoInicial}
            onChange={(ev) =>
              setMedioPagoInicial(ev.target.value as "TRANSFERENCIA" | "EFECTIVO")
            }
          >
            <option value="TRANSFERENCIA">Transferencia bancaria</option>
            <option value="EFECTIVO">Efectivo</option>
          </Select>
        </Field>

        <Field label="Nota o acuerdo de pago" htmlFor="alta-nota-pago" optional>
          <Input
            id="alta-nota-pago"
            name="nota_pago"
            data-testid="alta-nota-pago"
            type="text"
            value={notaPagoInicial}
            onChange={(ev) => setNotaPagoInicial(ev.target.value)}
            placeholder="Ej.: Promoción inicio / Pagó en recepción"
          />
        </Field>
      </div>
    </section>
  );
}
