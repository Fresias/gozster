"use client";

import * as React from "react";
import Link from "next/link";
import { cerrarSesion } from "@/lib/session-scope";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { BarChart3, BookOpen, CreditCard, Dumbbell, FileText, History, LogOut, Plus, Smartphone, Trophy } from "@/components/ui/icons";
import { StudioNavLinkIcon } from "@/components/coach/studio-shell";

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
  const actual = (href: string) => (pathname === href ? "page" : undefined);
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" aria-labelledby="studio-mas-titulo">
        <SheetHeader>
          <SheetTitle id="studio-mas-titulo">Menú de Coach Studio</SheetTitle>
        </SheetHeader>

        <div className="s-mas">
          {/* Sección Operación */}
          <div className="s-mas__grupo">
            <p className="s-t-label">Operación</p>
            <Link
              href="/studio/rutinas"
              prefetch={false}
              onClick={cerrar}
              aria-current={actual("/studio/rutinas")}
              className="s-nav"
            >
              <StudioNavLinkIcon icon={Dumbbell} className="s-ic s-ic-20" />
              <span>Rutinas</span>
            </Link>
            <Link
              href="/studio/ejercicios"
              prefetch={false}
              onClick={cerrar}
              aria-current={actual("/studio/ejercicios")}
              className="s-nav"
              data-testid="mas-ejercicios-link"
            >
              <StudioNavLinkIcon icon={BookOpen} className="s-ic s-ic-20" />
              <span>Ejercicios</span>
            </Link>
            <Link
              href="/studio/ranking-funcional"
              prefetch={false}
              onClick={cerrar}
              aria-current={actual("/studio/ranking-funcional")}
              className="s-nav"
            >
              <StudioNavLinkIcon icon={Trophy} className="s-ic s-ic-20" />
              <span>Ranking</span>
            </Link>
          </div>

          {/* Sección Negocio */}
          <div className="s-mas__grupo">
            <p className="s-t-label">Negocio</p>
            <Link
              href="/studio/cobros"
              prefetch={false}
              onClick={cerrar}
              aria-current={actual("/studio/cobros")}
              className="s-nav"
            >
              <StudioNavLinkIcon icon={CreditCard} className="s-ic s-ic-20" />
              <span>Cobros</span>
            </Link>
            <Link
              href="/studio/dashboard"
              prefetch={false}
              onClick={cerrar}
              aria-current={actual("/studio/dashboard") ?? actual("/studio/metricas")}
              className="s-nav"
            >
              <StudioNavLinkIcon icon={BarChart3} className="s-ic s-ic-20" />
              <span>Métricas</span>
            </Link>
            <Link
              href="/studio/documentacion"
              prefetch={false}
              onClick={cerrar}
              aria-current={actual("/studio/documentacion")}
              className="s-nav"
            >
              <StudioNavLinkIcon icon={FileText} className="s-ic s-ic-20" />
              <span>Documentación</span>
            </Link>
            <Link
              href="/studio/auditoria"
              prefetch={false}
              onClick={cerrar}
              aria-current={actual("/studio/auditoria")}
              className="s-nav"
            >
              <StudioNavLinkIcon icon={History} className="s-ic s-ic-20" />
              <span>Historial de cambios</span>
            </Link>
          </div>

          {/* Accesos rápidos */}
          <div className="s-mas__acciones">
            <Button
              size="lg"
              block
              onClick={() => {
                cerrar();
                onAltaAlumno();
              }}
            >
              <Plus className="s-ic s-ic-16" aria-hidden="true" />
              <span>Alta de alumno</span>
            </Button>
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
              <Button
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
              </Button>
            )}
            <Button
              variant="destructive-soft"
              size="lg"
              block
              onClick={() => void cerrarSesion()}
              aria-label="Cerrar sesión"
            >
              <LogOut className="s-ic s-ic-16" aria-hidden="true" />
              <span>Cerrar Sesión</span>
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
