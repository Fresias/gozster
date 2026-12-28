import { Badge } from "@/components/ui/badge";
import { ESTADO_CONTRATACION_LABEL } from "@/lib/contrataciones";
import type { EstadoContratacion, EstadoCuenta, PlanEntrenamiento } from "@/types/database.types";

export const getPlanBadge = (
  estado: PlanEntrenamiento["estado"],
  fechaFin?: string | null,
) => {
  if (fechaFin && new Date(fechaFin).getTime() < Date.now()) {
    return <Badge variant="destructive">Vencida</Badge>;
  }
  switch (estado) {
    case "ACTIVO":
      return <Badge variant="success">Activa</Badge>;
    case "INACTIVO":
      return <Badge variant="secondary">Inactiva</Badge>;
    case "BORRADOR":
      return <Badge variant="warning">Borrador</Badge>;
    default:
      return <Badge variant="outline">{estado}</Badge>;
  }
};

export const getContratacionBadge = (estado: EstadoContratacion) => {
  const label = ESTADO_CONTRATACION_LABEL[estado];
  switch (estado) {
    case "VIGENTE":
      return <Badge variant="success">{label}</Badge>;
    case "POR_VENCER":
      return <Badge variant="warning">{label}</Badge>;
    case "VENCIDA":
      return <Badge variant="destructive">{label}</Badge>;
    case "EN_PAUSA":
      return <Badge variant="secondary">{label}</Badge>;
    case "PENDIENTE_RENOVACION":
      return <Badge variant="warning">{label}</Badge>;
    default:
      return <Badge variant="outline">{estado}</Badge>;
  }
};

export const getCuentaBadge = (estado: EstadoCuenta) => {
  switch (estado) {
    case "ACTIVO":
      return <Badge variant="success">Activo</Badge>;
    case "SUSPENDIDO":
      return <Badge variant="warning">Suspendido</Badge>;
    case "BAJA_ADMINISTRATIVA":
      return <Badge variant="destructive">Baja administrativa</Badge>;
    default:
      return <Badge variant="outline">{estado}</Badge>;
  }
};
