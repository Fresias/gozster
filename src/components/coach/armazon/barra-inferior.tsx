"use client";

import * as React from "react";
import Link from "next/link";
import { cancelarIntencionPendiente } from "@/lib/intencion-studio";
import { SECCIONES_STUDIO, type SeccionStudio, type IdSeccionStudio } from "@/lib/secciones-studio";
import { BottomNavButton } from "@/components/ui/bottom-nav-button";
import { MessageSquare, Menu } from "@/components/ui/icons-iniciales";
import { ConFichaUrl } from "./ficha-url";
import { StudioNavLinkIcon } from "./piezas";
import { cargarHojaMas } from "./cargas-diferidas";

interface PropsBarraInferior {
  dependeDeFicha: (s: SeccionStudio) => boolean;
  irAInicio: (e: Pick<React.MouseEvent, "preventDefault">) => void;
  esActiva: (id: IdSeccionStudio, idAlumnoUrl: string | null) => boolean;
  setChatOpen: (open: boolean) => void;
  isChatOpen: boolean;
  abrirMas: () => void;
  isMobileMenuOpen: boolean;
}

/** Barra inferior del celular. */
export function BarraInferior({
  dependeDeFicha,
  irAInicio,
  esActiva,
  setChatOpen,
  isChatOpen,
  abrirMas,
  isMobileMenuOpen,
}: PropsBarraInferior) {
  "use no memo"; // Igual que el armazón antes de partirlo: sin React Compiler.
  return (
    <nav
      aria-label="Navegación inferior móvil"
      data-testid="studio-mobile-bottom-nav"
      className="s-abajo md:hidden"
    >
      <div className="grid h-[52px] grid-cols-5">
        {SECCIONES_STUDIO.filter((s) => s.enBarraInferior).map((s) => (
          <ConFichaUrl key={s.id} enStudio={dependeDeFicha(s)}>
            {(idAlumnoUrl) => (
              <Link
                href={s.ruta}
                prefetch={false}
                onClick={s.id === "inicio" ? irAInicio : undefined}
                onPointerLeave={() => cancelarIntencionPendiente(s.ruta)}
                aria-current={esActiva(s.id, idAlumnoUrl) ? "page" : undefined}
                className="s-abajo__item relative flex h-full flex-col items-center justify-center touch-manipulation"
                aria-label={s.rotulo}
              >
                <span className="s-abajo__pastilla">
                  <StudioNavLinkIcon icon={s.icono} className="size-5 s-ic s-ic-20" />
                </span>
                <span>{s.rotulo}</span>
              </Link>
            )}
          </ConFichaUrl>
        ))}

        {/* 4. Mensajes */}
        <BottomNavButton
          onClick={() => setChatOpen(true)}
          aria-current={isChatOpen ? "page" : undefined}
          className="relative flex h-full flex-col items-center justify-center touch-manipulation"
          aria-label="Mensajes"
        >
          <span className="s-abajo__pastilla">
            <MessageSquare className="size-5 s-ic s-ic-20" aria-hidden="true" />
          </span>
          <span>Mensajes</span>
        </BottomNavButton>

        {/* 5. Más */}
        <BottomNavButton
          onClick={abrirMas}
          onPointerDown={() => void cargarHojaMas().catch(() => {})}
          onFocus={() => void cargarHojaMas().catch(() => {})}
          aria-current={isMobileMenuOpen ? "page" : undefined}
          className="relative flex h-full flex-col items-center justify-center touch-manipulation"
          aria-label="Más"
        >
          <span className="s-abajo__pastilla">
            <Menu className="size-5 s-ic s-ic-20" aria-hidden="true" />
          </span>
          <span>Más</span>
        </BottomNavButton>
      </div>
    </nav>
  );
}
