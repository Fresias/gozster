import { CuotaBadge } from "@/components/coach/cuota-badge";
import { StudioButton } from "@/components/coach/glass";
import type { FichaFinanzas } from "@/components/coach/student-detail/use-ficha-finanzas";
import { Alert } from "@/components/ui/alert";
import { Card, CardContent } from "@/components/ui/card";
import { Check, CreditCard } from "@/components/ui/icons";
import { estadoCuotaDe } from "@/lib/estado-cuota";
import { fechaCorta } from "@/lib/fechas-ar";
import type { Perfil } from "@/types/database.types";

export function SuscripcionCard({ alumno, finanzas }: { alumno: Perfil; finanzas: FichaFinanzas }) {
  const {
    actividadFrecuencia,
    contratacion,
    estadoPagoInfo,
    montoSuscripcion,
    pago: { abrir: handleAbrirDialogoPago, aviso: avisoPago },
  } = finanzas;

  return (
    /* Resumen Comercial y Estado de la cuota (GOZS-247) */
    <Card data-testid="ficha-suscripcion-resumen" className="border-primary bg-card ">
        <CardContent className="p-4 sm:p-5">
          <div className="s-cuota">
            <div className="s-cuota__datos">
              {/* 1. Actividad y frecuencia */}
              <div className="s-bloque.5 space-y-1">
                <p className="s-t-label">
                  Actividad y frecuencia
                </p>
                <div className="flex items-center gap-2">
                  <span
                    className="text-sm font-bold text-foreground"
                    data-testid="ficha-actividad-frecuencia"
                  >
                    {actividadFrecuencia.etiqueta}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground" data-testid="ficha-actividad-detalle">
                  {actividadFrecuencia.detalle}
                </p>
              </div>

              {/* 2. Estado de pago (si pagó o no) */}
              <div className="s-bloque.5 space-y-1">
                <p className="s-t-label">
                  Estado de la cuota
                </p>
                <div className="flex items-center gap-2">
                  <CuotaBadge
                    estado={estadoPagoInfo.pago ? "AL_DIA" : estadoCuotaDe(estadoPagoInfo.estado)}
                    data-testid="ficha-estado-pago"
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  {estadoPagoInfo.etiquetaPrincipal}
                </p>
              </div>

              {/* 3. Monto de la suscripción */}
              <div className="s-bloque.5 space-y-1">
                <p className="s-t-label">
                  Monto de la suscripción
                </p>
                <div className="flex items-baseline gap-1.5">
                  <span
                    className="s-t-metric-sm"
                    data-testid="ficha-monto-sub"
                  >
                    {montoSuscripcion.formateado}
                  </span>
                  <span className="text-xs text-muted-foreground font-semibold">/mes</span>
                </div>
                <p className="text-xs text-muted-foreground">
                  Día {contratacion.dia_vencimiento} anclado • Vence {fechaCorta(contratacion.fecha_fin)}
                </p>
              </div>
            </div>

            {/* 4. Botón para registrar el pago */}
            <div className="s-cuota__accion">
              <StudioButton
                variant={estadoPagoInfo.pago ? "outline" : "default"}
                onClick={handleAbrirDialogoPago}
                className="gap-2"
                data-testid="btn-registrar-pago"
                aria-label={`Registrar pago para ${alumno.nombre_completo}`}
              >
                <CreditCard className="s-ic s-ic-16" aria-hidden="true" />
                Registrar pago
              </StudioButton>
            </div>
          </div>

          {avisoPago && (
            <Alert
              variant="success"
              role="status"
              icon={<Check className="s-ic s-ic-16" aria-hidden="true" />}
              className="mt-3"
              data-testid="aviso-pago-exitoso"
            >
              {avisoPago}
            </Alert>
          )}
        </CardContent>
      </Card>
  );
}
