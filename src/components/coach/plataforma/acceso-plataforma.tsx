"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ShieldCheck } from "@/components/ui/icons-iniciales";
import { RUTA_PLATAFORMA } from "@/lib/plataforma";
import { cn } from "@/lib/utils";
import { usePermisosStudio } from "@/store/use-organizacion";

/**
 * GOZS-1841 (spec §1): acceso a «Plataforma» en un bloque propio, separado de la navegación de la org.
 * Solo se dibuja para el superadmin; para el resto no existe en el DOM (la ruta y la base igual rechazan).
 */
export function EnlacePlataformaLateral({
  navClase,
  conTooltip,
  plegada,
}: {
  navClase: string;
  conTooltip: boolean;
  plegada: boolean;
}) {
  const permisos = usePermisosStudio();
  const pathname = usePathname();
  if (!permisos.verPlataforma) return null;
  const activa = pathname?.startsWith(RUTA_PLATAFORMA) ?? false;
  return (
    <div className="s-lado__grupo border-t border-[var(--s-line)]" data-testid="sidebar-plataforma">
      {!plegada && <p className="hidden lg:block s-lado__rotulo">Plataforma</p>}
      <Tooltip>
        <TooltipTrigger asChild>
          <Link
            href={RUTA_PLATAFORMA}
            prefetch={false}
            aria-label="Plataforma"
            aria-current={activa ? "page" : undefined}
            className={cn(navClase, "min-h-10", activa && "bg-[var(--s-primary)] text-[var(--s-on-primary)]")}
            data-testid="sidebar-plataforma-link"
          >
            <ShieldCheck className="s-ic s-ic-20" aria-hidden="true" />
            <span className={cn(plegada ? "sr-only" : "hidden lg:inline")}>Plataforma</span>
          </Link>
        </TooltipTrigger>
        {conTooltip && (
          <TooltipContent side="right" align="center">
            Plataforma
          </TooltipContent>
        )}
      </Tooltip>
    </div>
  );
}

/** GOZS-1841 (spec §1): en celular, última fila de la hoja «Más», bajo su propio rótulo. */
export function FilaPlataformaMas({ onElegir, pathname }: { onElegir?: () => void; pathname: string | null }) {
  const permisos = usePermisosStudio();
  if (!permisos.verPlataforma) return null;
  const activa = pathname?.startsWith(RUTA_PLATAFORMA) ?? false;
  return (
    <div className="s-mas__grupo border-t border-[var(--s-line)] pt-2" data-testid="mas-plataforma">
      <p className="s-t-label">Plataforma</p>
      <Link
        href={RUTA_PLATAFORMA}
        prefetch={false}
        onClick={onElegir}
        aria-current={activa ? "page" : undefined}
        className={cn("s-nav min-h-12 touch-manipulation", activa && "bg-[var(--s-primary)] text-[var(--s-on-primary)]")}
        data-testid="mas-plataforma-link"
      >
        <ShieldCheck className="s-ic s-ic-20" aria-hidden="true" />
        <span>Plataforma</span>
      </Link>
    </div>
  );
}
