import { Switch } from "@/components/ui/switch";
import { RotateCcw } from "@/components/ui/icons";

export const AYUDA_DIA_REPETIBLE = "El alumno puede hacerlo cuando quiera, las veces que quiera";

/** GOZS-1711: ↻ que marca un día repetible en las pestañas del constructor y del tablero. */
export function MarcaRepetible() {
  return (
    <>
      <RotateCcw className="s-ic s-ic-16" aria-hidden="true" data-testid="dia-repetible-icono" />
      <span className="sr-only">Repetible: </span>
    </>
  );
}

/** GOZS-1711: interruptor «Repetible» del día elegido, con su ayuda a la vista. */
export function InterruptorRepetible({
  repetible,
  onChange,
  disabled = false,
}: {
  repetible: boolean;
  onChange: (repetible: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3">
      <Switch
        label="Repetible"
        checked={repetible}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        aria-describedby="dia-repetible-ayuda"
        data-testid="dia-repetible-switch"
      />
      <p id="dia-repetible-ayuda" className="s-t-sec text-muted-foreground">
        {AYUDA_DIA_REPETIBLE}
      </p>
    </div>
  );
}
