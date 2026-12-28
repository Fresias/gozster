import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { FichaFinanzas } from "@/components/coach/student-detail/use-ficha-finanzas";
import { CUOTA, estadoCuotaDe } from "@/lib/estado-cuota";
import { fechaCorta } from "@/lib/fechas-ar";
import { formatearDinero } from "@/lib/formato";

export function HistorialPagosCard({ historialCobros }: Pick<FichaFinanzas, "historialCobros">) {
  return (
    <Card data-testid="historial-pagos-card">
        <CardHeader className="pb-3">
          <CardTitle>Historial de pagos</CardTitle>
        </CardHeader>
        <CardContent>
          {historialCobros.length === 0 ? (
            <p className="text-xs text-muted-foreground">Sin cuotas registradas.</p>
          ) : (
            <ul className="divide-y divide-border text-xs">
              {historialCobros.map((c) => (
                <li
                  key={c.id}
                  className="flex items-center justify-between gap-3 py-2"
                  data-testid="historial-pago-item"
                >
                  <span className="font-semibold">
                    {c.servicioNombre} · vence {fechaCorta(c.fechaVencimiento)}
                  </span>
                  <span className="tabular-nums">
                    {formatearDinero(c.ultimoPago?.monto ?? c.monto)} · {CUOTA[estadoCuotaDe(c.estado)].rotulo}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
  );
}
