"use client";

import { ChevronsUpDown } from "@/components/ui/icons";
import { AgendaHueco } from "@/components/ui/agenda";
import type { GapInfo } from "./use-grilla-horaria";

interface HuecoAgendaProps {
  gap: GapInfo;
  abierto: boolean;
  toggleGap: (inicio: number) => void;
}

/** Banda de un tramo de 3 h o más sin clases: lo expande o lo vuelve a colapsar. */
export function HuecoAgenda({ gap, abierto, toggleGap }: HuecoAgendaProps) {
  return (
    <AgendaHueco
      onClick={() => toggleGap(gap.inicio)}
      aria-expanded={abierto}
      className="col-span-full flex h-[36px] items-center justify-center border-y border-dashed border-border [background-image:var(--s-trama)] text-xs text-muted-foreground"
    >
      <ChevronsUpDown className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />
      <span className="s-t-code ml-2 tabular-nums">
        {abierto
          ? `− ${gap.count} h / sin clases (clic para colapsar)`
          : `+ ${gap.count} h / sin clases (clic para expandir)`}
      </span>
    </AgendaHueco>
  );
}
