import { Chip } from "@/components/ui/chip";
import { AlertCircle } from "@/components/ui/icons";
import { TEXTO_EJERCICIO_PROPIO } from "@/lib/catalogo-ejercicios-v12";

/** Ficha de un ejercicio creado por el entrenador: a la vista va corta para que entre en la tarjeta. */
export function ChipEjercicioPropio({ "data-testid": testId }: { "data-testid": string }) {
  return (
    <Chip
      variant="warning"
      icon={<AlertCircle className="s-ic s-ic-16" aria-hidden="true" />}
      className="relative"
      title={TEXTO_EJERCICIO_PROPIO}
      data-testid={testId}
    >
      <span aria-hidden="true">(!) Propio</span>
      <span className="sr-only">{TEXTO_EJERCICIO_PROPIO}</span>
    </Chip>
  );
}
