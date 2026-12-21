"use client";

import * as React from "react";
import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { Calendar, Dumbbell, History, TrendingUp } from "@/components/athlete/icons";
import { Loader2 } from "@/components/ui/icons";
import { crearEntradaDePestana } from "@/lib/athlete/historial-pestanas";

export const SECCIONES_ATHLETE = [
  { href: "/athlete", label: "Entrenar", Icon: Dumbbell },
  { href: "/athlete/historial", label: "Historial", Icon: History },
  { href: "/athlete/progreso", label: "Progreso", Icon: TrendingUp },
  { href: "/athlete/clases", label: "Clases", Icon: Calendar },
] as const;

type AthleteNavIcon = (typeof SECCIONES_ATHLETE)[number]["Icon"];

function AthleteNavLinkContent({
  Icon,
  label,
}: {
  Icon: AthleteNavIcon;
  label: string;
}) {
  const { pending } = useLinkStatus();

  return (
    <>
      <span
        className="a-ni"
        data-link-status=""
        data-pending={pending ? "true" : undefined}
        aria-busy={pending ? "true" : undefined}
        style={
          pending
            ? {
                backgroundColor: "var(--a-sel)",
                color: "var(--a-on-sel)",
              }
            : undefined
        }
      >
        {pending ? (
          <Loader2
            width={20}
            height={20}
            className="a-i"
            data-testid="athlete-nav-pending-spinner"
            aria-hidden="true"
          />
        ) : (
          <Icon width={20} height={20} className="a-i" />
        )}
      </span>
      {label}
    </>
  );
}

/**
 * Barra de navegación inferior v7 de Athlete App.
 * Fija al pie, 4 ítems con pastilla de tinta en el activo (`aria-current="page"`).
 */
export function AthleteBottomNav() {
  const pathname = usePathname() ?? "/athlete";

  return (
    <nav className="a-bnav" aria-label="Secciones" data-testid="nav-inferior">
      {SECCIONES_ATHLETE.map(({ href, label, Icon }) => {
        const activo =
          href === "/athlete" ? pathname === "/athlete" : pathname.startsWith(href);
        return (
          <Link
            key={href}
            href={href}
            aria-current={activo ? "page" : undefined}
            onClick={(e) => {
              // GOZS-1701: la entrada de la pestaña nace en el toque (WebKit saltea las tardías al retroceder).
              if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
              crearEntradaDePestana(href);
            }}
          >
            <AthleteNavLinkContent Icon={Icon} label={label} />
          </Link>
        );
      })}
    </nav>
  );
}
