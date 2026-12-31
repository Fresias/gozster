"use client";

import * as React from "react";
import Link from "next/link";
import { cerrarSesion } from "@/lib/session-scope";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { StudioButton } from "@/components/coach/glass";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Dumbbell, LogOut, Plus, Smartphone } from "@/components/ui/icons";
import { GRUPOS_STUDIO, seccionDeRuta } from "@/lib/secciones-studio";
import { useSeccionesVisibles } from "@/components/coach/organizacion/use-secciones-visibles";
import { StudioNavLinkIcon } from "@/components/coach/studio-shell";
import { FilaPlataformaMas } from "@/components/coach/plataforma/acceso-plataforma";

/**
 * GOZS-1449 (T-25) · Hoja «Más» del armazón (K10: hoja inferior bajo 768). Sale del JS inicial de
 * Studio: el armazón la carga al tocar «Más» (o al señalarlo) y la deja montada para que cierre con
 * su animación.
 */
export function HojaMasStudio({
  open,
  onOpenChange,
  pathname,
  onAltaAlumno,
  tambienEntrena = false,
  onTambienEntrena,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pathname: string | null;
  onAltaAlumno: () => void;
  /** GOZS-1530: el usuario también entrena; el acceso a la Athlete App es «Mi entrenamiento». */
  tambienEntrena?: boolean;
  /** GOZS-1530: abre la ficha «También entrena» desde la sección de cuenta en móvil. */
  onTambienEntrena?: () => void;
}) {
  const cerrar = () => onOpenChange(false);
  const secciones = useSeccionesVisibles();
  const actual = seccionDeRuta(pathname)?.id;
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" aria-labelledby="studio-mas-titulo">
        <SheetHeader>
          <SheetTitle id="studio-mas-titulo">Menú de Coach Studio</SheetTitle>
        </SheetHeader>

        <div className="s-mas">
          {GRUPOS_STUDIO.map((grupo) => (
            <div key={grupo} className="s-mas__grupo">
              <p className="s-t-label">{grupo}</p>
              {secciones.filter((s) => s.grupo === grupo && !s.enBarraInferior).map((s) => (
                <Link
                  key={s.id}
                  href={s.ruta}
                  prefetch={false}
                  onClick={cerrar}
                  aria-current={actual === s.id ? "page" : undefined}
                  className="s-nav"
                  data-testid={`mas-${s.id}-link`}
                >
                  <StudioNavLinkIcon icon={s.icono} className="s-ic s-ic-20" />
                  <span>{s.rotulo}</span>
                </Link>
              ))}
            </div>
          ))}
          {/* GOZS-1841: zona del superadmin, separada de la navegación de la org. */}
          <FilaPlataformaMas onElegir={cerrar} pathname={pathname} />

          {/* Accesos rápidos */}
          <div className="s-mas__acciones">
            <StudioButton
              size="lg"
              block
              onClick={() => {
                cerrar();
                onAltaAlumno();
              }}
            >
              <Plus className="s-ic s-ic-16" aria-hidden="true" />
              <span>Alta de alumno</span>
            </StudioButton>
            <Link href="/athlete" prefetch={false} onClick={cerrar} className="s-btn s-btn--contorno s-btn--lg s-btn--bloque">
              <StudioNavLinkIcon icon={tambienEntrena ? Dumbbell : Smartphone} className="s-ic s-ic-16" />
              <span>{tambienEntrena ? "Mi entrenamiento" : "Vista del alumno"}</span>
            </Link>
          </div>

          {/* Cuenta: tema y cierre de sesión (bajo 768 no hay otro lugar para salir, 06-PLAN §6) */}
          <div className="s-mas__acciones">
            <div className="s-mas__fila">
              <span className="s-t-body">Tema visual</span>
              <ThemeToggle />
            </div>
            {onTambienEntrena && (
              <StudioButton
                variant="outline"
                size="lg"
                block
                onClick={() => {
                  cerrar();
                  onTambienEntrena();
                }}
                data-testid="mas-tambien-entrena"
              >
                <Dumbbell className="s-ic s-ic-16" aria-hidden="true" />
                <span>También entreno…</span>
              </StudioButton>
            )}
            <StudioButton
              variant="destructive-soft"
              size="lg"
              block
              onClick={() => void cerrarSesion()}
              aria-label="Cerrar sesión"
            >
              <LogOut className="s-ic s-ic-16" aria-hidden="true" />
              <span>Cerrar sesión</span>
            </StudioButton>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
