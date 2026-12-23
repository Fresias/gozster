import * as React from "react";
import { Alert } from "@/components/ui/alert";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogForm,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { AlertCircle } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { StudioButton } from "@/components/coach/glass";
import {
  ACTIVIDADES_ALTA,
  ActividadesFrecuenciaSelector,
  type ActividadSelector,
  type ConfigActividadSelector,
} from "@/components/coach/actividades-frecuencia-selector";
import type { PlanMembresiaConVigencia } from "@/lib/planes";
import { sugerirPlanActividad } from "@/lib/plan-sugerido";
import { formatearDinero } from "@/lib/formato";
import { mensajeDeError } from "@/lib/mensaje-error";

/** Una suscripción nueva por actividad (no hay combos). */
export interface ActividadAgregada {
  actividad: ActividadSelector;
  planId: string | null;
  planNombre: string | null;
  monto: number;
  vecesPorSemana: number | null;
  paseLibre: boolean;
}

export interface AgregarActividadModalProps {
  abierto: boolean;
  onCerrar: () => void;
  alumnoNombre: string;
  planes: readonly PlanMembresiaConVigencia[];
  /** Actividades que el alumno ya tiene: no se ofrecen. */
  actividadesActuales: readonly ActividadSelector[];
  onConfirmar: (actividades: ActividadAgregada[]) => Promise<void>;
}

const CONFIG_INICIAL: Record<ActividadSelector, ConfigActividadSelector> = {
  FUNCIONAL: { habilitada: false, veces_por_semana: 2, pase_libre: false, sin_dias_fijos: false },
  BOXEO: { habilitada: false, veces_por_semana: 2, pase_libre: false, sin_dias_fijos: false },
  RUTINAS: { habilitada: false, veces_por_semana: 3, pase_libre: false, sin_dias_fijos: false },
};

const esMontoValido = (valor: string) => valor.trim() !== "" && Number.isFinite(Number(valor)) && Number(valor) >= 0;

/**
 * GOZS-1586: suma una actividad en paralelo desde la ficha, con el mismo selector de actividades y el
 * mismo plan sugerido del alta (`sugerirPlanActividad`). Cada actividad elegida es una suscripción nueva.
 */
export function AgregarActividadModal({
  abierto,
  onCerrar,
  alumnoNombre,
  planes,
  actividadesActuales,
  onConfirmar,
}: AgregarActividadModalProps) {
  const [actividades, setActividades] = React.useState(CONFIG_INICIAL);
  const [montosEditados, setMontosEditados] = React.useState<Partial<Record<ActividadSelector, string>>>({});
  const [guardando, setGuardando] = React.useState(false);
  const submittingRef = React.useRef(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!abierto) {
      setActividades(CONFIG_INICIAL);
      setMontosEditados({});
      setError(null);
    }
  }, [abierto]);

  const elegidas = React.useMemo(
    () =>
      (Object.keys(actividades) as ActividadSelector[])
        .filter((act) => actividades[act].habilitada && !actividadesActuales.includes(act))
        .map((act) => {
          const cfg = actividades[act];
          const plan = sugerirPlanActividad(planes, act, {
            vecesPorSemana: act === "RUTINAS" ? null : cfg.veces_por_semana,
            paseLibre: act !== "RUTINAS" && cfg.pase_libre,
          });
          const precioSugerido = plan && plan.precio != null ? plan.precio : null;
          return {
            actividad: act,
            cfg,
            plan,
            precioSugerido,
            monto: montosEditados[act] ?? (precioSugerido !== null ? String(precioSugerido) : ""),
          };
        }),
    [actividades, actividadesActuales, planes, montosEditados],
  );

  const puedeConfirmar = elegidas.length > 0 && elegidas.every((e) => esMontoValido(e.monto));

  const actualizar = (act: ActividadSelector, cambio: Partial<ConfigActividadSelector>) =>
    setActividades((prev) => ({ ...prev, [act]: { ...prev[act], ...cambio } }));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (guardando || submittingRef.current || !puedeConfirmar) return;
    submittingRef.current = true;
    setGuardando(true);
    setError(null);
    try {
      await onConfirmar(
        elegidas.map((el) => ({
          actividad: el.actividad,
          planId: el.plan?.id ?? null,
          planNombre: el.plan?.nombre ?? null,
          monto: Number(el.monto),
          vecesPorSemana: el.actividad === "RUTINAS" || el.cfg.pase_libre ? null : el.cfg.veces_por_semana,
          paseLibre: el.actividad !== "RUTINAS" && el.cfg.pase_libre,
        })),
      );
      onCerrar();
    } catch (err: unknown) {
      setError(mensajeDeError(err, "No pudimos agregar la actividad.", "coach.ficha.agregar_actividad"));
    } finally {
      submittingRef.current = false;
      setGuardando(false);
    }
  };

  const todasContratadas = ACTIVIDADES_ALTA.every((a) => actividadesActuales.includes(a.tipo));

  return (
    <Dialog open={abierto} onOpenChange={(siguiente) => !siguiente && !guardando && onCerrar()}>
      <DialogContent
        layout="sections"
        size="md"
        fullOnMobile
        data-testid="modal-agregar-actividad"
        aria-labelledby="modal-agregar-actividad-titulo"
        closeLabel="Cerrar modal"
      >
        <DialogHeader>
          <DialogTitle id="modal-agregar-actividad-titulo">Agregar actividad</DialogTitle>
          <DialogDescription className="s-t-sec">
            Alumno: <strong className="s-t-strong text-foreground">{alumnoNombre}</strong>. Cada actividad
            suma su propia suscripción y vencimiento.
          </DialogDescription>
        </DialogHeader>

        <DialogForm onSubmit={handleSubmit}>
          <DialogBody className="space-y-4">
            {todasContratadas ? (
              <p className="s-t-sec m-0 text-muted-foreground" data-testid="agregar-actividad-sin-opciones">
                El alumno ya tiene todas las actividades.
              </p>
            ) : (
              <ActividadesFrecuenciaSelector
                actividades={actividades}
                excluir={actividadesActuales}
                onToggle={(act) => actualizar(act, { habilitada: !actividades[act].habilitada })}
                onPaseLibre={(act, paseLibre) => actualizar(act, { pase_libre: paseLibre })}
                onVeces={(act, veces) => actualizar(act, { veces_por_semana: veces, pase_libre: false })}
              />
            )}

            {elegidas.map((el) => {
              const nombre = ACTIVIDADES_ALTA.find((a) => a.tipo === el.actividad)?.nombre ?? el.actividad;
              const inputId = `agregar-actividad-monto-${el.actividad}`;
              const valido = esMontoValido(el.monto);
              return (
                <div key={el.actividad} className="grid gap-2">
                  <Field label={`Arancel mensual · ${nombre} ($)`} htmlFor={inputId} required pending={!valido}>
                    <Input
                      id={inputId}
                      data-testid={inputId}
                      type="number"
                      variant="numeric"
                      inputMode="numeric"
                      enterKeyHint="done"
                      min="0"
                      step="100"
                      required
                      aria-invalid={!valido}
                      value={el.monto}
                      onChange={(ev) => setMontosEditados((prev) => ({ ...prev, [el.actividad]: ev.target.value }))}
                      placeholder="Ingresá un monto"
                    />
                  </Field>
                  <p className="s-t-sec text-subtle-foreground" data-testid={`agregar-actividad-plan-sugerido-${el.actividad}`}>
                    {el.plan && el.precioSugerido !== null
                      ? `Plan sugerido: ${el.plan.nombre} · ${formatearDinero(el.precioSugerido)} (editable)`
                      : "Sin plan cargado para esta frecuencia: ingresá el arancel."}
                  </p>
                </div>
              );
            })}

            {error && (
              <Alert variant="destructive" icon={<AlertCircle className="s-ic s-ic-16" aria-hidden="true" />} data-testid="error-agregar-actividad">
                {error}
              </Alert>
            )}
          </DialogBody>

          <DialogFooter>
            <StudioButton type="button" variant="outline" onClick={onCerrar} disabled={guardando}>
              Cancelar
            </StudioButton>
            <StudioButton
              type="submit"
              loading={guardando}
              disabled={guardando || !puedeConfirmar}
              data-testid="btn-confirmar-agregar-actividad"
            >
              {guardando ? "Agregando…" : "Agregar actividad"}
            </StudioButton>
          </DialogFooter>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
}
