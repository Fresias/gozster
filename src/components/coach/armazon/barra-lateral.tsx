"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import Link from "next/link";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { cancelarIntencionPendiente } from "@/lib/intencion-studio";
import { cerrarSesion } from "@/lib/session-scope";
import { GRUPOS_STUDIO, type IdSeccionStudio, type SeccionStudio } from "@/lib/secciones-studio";
import { useSeccionesVisibles } from "@/components/coach/organizacion/use-secciones-visibles";
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";
import {
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuItem,
  DropdownMenu,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { IconButton } from "@/components/ui/icon-button";
import {
  Dumbbell,
  LogOut,
  ChevronsRight,
  ChevronsLeft,
  ChevronUp,
  type IconProps,
} from "@/components/ui/icons-iniciales";
import { cn } from "@/lib/utils";
import { EstadoConexion, StudioNavLinkIcon } from "./piezas";
import { ConFichaUrl } from "./ficha-url";
import { usePermisosStudio } from "@/store/use-organizacion";

// GOZS-1773: el selector de organización solo se ve con contexto multi-org (cargado después del arranque):
// fuera del JS inicial de /studio.
const SelectorOrganizacion = dynamic(
  () => import("@/components/coach/organizacion/selector-organizacion").then((m) => m.SelectorOrganizacion),
  { ssr: false },
);

// GOZS-1841: el acceso a «Plataforma» es solo del superadmin: se carga con `import()` recién cuando
// `verPlataforma` es true, fuera del JS inicial de /studio (presupuesto de `check-bundle-budget`).
const EnlacePlataformaLateral = dynamic(
  () => import("@/components/coach/plataforma/acceso-plataforma").then((m) => m.EnlacePlataformaLateral),
  { ssr: false },
);

interface PropsMenuCuenta {
  posCuenta: { left: number; top: number; width: number } | null;
  esRiel: boolean;
  userName: string | undefined;
  userEmail: string | null;
  isOnline: boolean;
  ofrecerTambienEntreno: boolean;
  setTambienEntrenaOpen: React.Dispatch<React.SetStateAction<boolean>>;
}

/** Contenido del menú de cuenta: queda montado aunque esté cerrado. */
export function MenuCuenta({
  posCuenta,
  esRiel,
  userName,
  userEmail,
  isOnline,
  ofrecerTambienEntreno,
  setTambienEntrenaOpen,
}: PropsMenuCuenta) {
  "use no memo"; // Igual que el armazón antes de partirlo: sin React Compiler.
  return (
    <DropdownMenuContent
      forceMount
      align="start"
      sideOffset={0}
      aria-label="Opciones de cuenta"
      style={
        {
          top: "auto",
          bottom: 0,
          width: posCuenta?.width ?? 256,
          "--s-origen": esRiel ? "bottom left" : "bottom center",
        } as React.CSSProperties
      }
    >
      <div className="s-cuenta__id">
        <p className="s-t-strong truncate">{userName}</p>
        {userEmail && <p className="s-t-sec text-muted-foreground truncate">{userEmail}</p>}
        <EstadoConexion isOnline={isOnline} />
      </div>
      <DropdownMenuSeparator />
      <div className="s-cuenta__tema">
        <span className="s-t-body">Tema</span>
        <ThemeToggle />
      </div>
      <DropdownMenuSeparator />
      {ofrecerTambienEntreno && (
        <DropdownMenuItem onClick={() => setTambienEntrenaOpen(true)} data-testid="menu-tambien-entrena">
          <Dumbbell className="s-ic s-ic-16" aria-hidden="true" />
          <span>También entreno…</span>
        </DropdownMenuItem>
      )}
      <DropdownMenuItem
        variant="destructive"
        onClick={() => void cerrarSesion()}
        aria-label="Cerrar sesión"
      >
        <LogOut className="s-ic s-ic-16" aria-hidden="true" />
        <span>Cerrar sesión</span>
      </DropdownMenuItem>
    </DropdownMenuContent>
  );
}

interface PropsBarraLateral {
  isSidebarCollapsed: boolean;
  toggleSidebar: () => void;
  cuentas: Partial<Record<IdSeccionStudio, { n: number | string; alerta?: boolean; etiqueta: string }>>;
  dependeDeFicha: (s: SeccionStudio) => boolean;
  irAInicio: (e: Pick<React.MouseEvent, "preventDefault">) => void;
  esActiva: (id: IdSeccionStudio, idAlumnoUrl: string | null) => boolean;
  navClase: "s-nav justify-center px-0" | "s-nav justify-center lg:justify-start";
  conTooltip: boolean;
  etiquetaAthlete: "Mi entrenamiento" | "Vista del alumno";
  isAthleteActive: boolean;
  tambienEntrena: boolean;
  iconoAthlete: (props: IconProps) => React.JSX.Element;
  isAccountMenuOpen: boolean;
  setIsAccountMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
  accountTriggerRef: React.RefObject<HTMLButtonElement | null>;
  userInitials: string;
  userName: string | undefined;
  isOnline: boolean;
  capas: HTMLElement | null;
  posCuenta: { left: number; top: number; width: number } | null;
  menuCuenta: React.JSX.Element;
}

/** Barra lateral de escritorio: marca, secciones y cuenta. */
export function BarraLateral({
  isSidebarCollapsed,
  toggleSidebar,
  cuentas,
  dependeDeFicha,
  irAInicio,
  esActiva,
  navClase,
  conTooltip,
  etiquetaAthlete,
  isAthleteActive,
  tambienEntrena,
  iconoAthlete,
  isAccountMenuOpen,
  setIsAccountMenuOpen,
  accountTriggerRef,
  userInitials,
  userName,
  isOnline,
  capas,
  posCuenta,
  menuCuenta,
}: PropsBarraLateral) {
  const secciones = useSeccionesVisibles();
  const verPlataforma = usePermisosStudio().verPlataforma;
  "use no memo"; // Igual que el armazón antes de partirlo: sin React Compiler.
  return (
    <aside className="s-lado hidden md:flex flex-col">
      <div className="s-lado__marca">
        <Link
          href="/"
          prefetch={false}
          className="flex items-center gap-3 min-w-0"
          title="GOZSter Coach Studio"
        >
          <span className="s-lado__logo">G</span>
          {!isSidebarCollapsed && (
            <span className="s-lado__nombre">
              <b>GOZSter</b>
              <span>Coach Studio</span>
            </span>
          )}
        </Link>

        {/* Plegar / desplegar: solo desde 1 024 px */}
        <span className="hidden lg:contents">
          <IconButton
            size="sm"
            onClick={toggleSidebar}
            data-testid="sidebar-toggle-btn"
            className="ml-auto"
            title={
              isSidebarCollapsed
                ? "Expandir menú de navegación"
                : "Colapsar menú a la izquierda"
            }
            aria-label={
              isSidebarCollapsed
                ? "Expandir menú de navegación"
                : "Colapsar menú a la izquierda"
            }
          >
            {isSidebarCollapsed ? (
              <ChevronsRight className="s-ic s-ic-20" aria-hidden="true" />
            ) : (
              <ChevronsLeft className="s-ic s-ic-20" aria-hidden="true" />
            )}
          </IconButton>
        </span>
      </div>

      {/* GOZS-1769: organización activa (selector del superadmin o nombre de la org). */}
      {!isSidebarCollapsed ? (
        <div className="hidden lg:block px-3 pb-2">
          <SelectorOrganizacion className="w-full text-left" />
        </div>
      ) : null}

      {/* Navegación agrupada por secciones */}
      <nav
        aria-label="Navegación Coach Studio"
        className="flex-1 overflow-y-auto w-full"
      >
        {GRUPOS_STUDIO.map((grupo) => (
          <div key={grupo} className="s-lado__grupo">
            {!isSidebarCollapsed && <p className="hidden lg:block s-lado__rotulo">{grupo}</p>}
            {secciones.filter((s) => s.grupo === grupo).map((s) => {
              const cuenta = cuentas[s.id];
              return (
                <ConFichaUrl key={s.id} enStudio={dependeDeFicha(s)}>
                  {(idAlumnoUrl) => (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Link
                          href={s.ruta}
                          prefetch={false}
                          onClick={s.id === "inicio" ? irAInicio : undefined}
                          onPointerLeave={() => cancelarIntencionPendiente(s.ruta)}
                          data-testid={s.testId}
                          aria-label={s.rotulo}
                          aria-current={esActiva(s.id, idAlumnoUrl) ? "page" : undefined}
                          className={navClase}
                        >
                          <StudioNavLinkIcon icon={s.icono} className="s-ic s-ic-20" />
                          {!isSidebarCollapsed && <span className="hidden lg:inline">{s.rotulo}</span>}
                          {!isSidebarCollapsed && cuenta?.n ? (
                            cuenta.alerta ? (
                              <span className="hidden lg:inline-flex ml-auto">
                                <Badge variant="destructive" aria-label={`${cuenta.n} cuotas vencidas`}>
                                  <span className="tabular-nums">{cuenta.n}</span>
                                </Badge>
                              </span>
                            ) : (
                              <span className="hidden lg:inline ml-auto s-nav__n tabular-nums">{cuenta.n}</span>
                            )
                          ) : null}
                        </Link>
                      </TooltipTrigger>
                      {conTooltip && (
                        <TooltipContent side="right" align="center">
                          {s.rotulo}
                        </TooltipContent>
                      )}
                    </Tooltip>
                  )}
                </ConFichaUrl>
              );
            })}
          </div>
        ))}
      </nav>

      {/* GOZS-1841: bloque «Plataforma» (solo superadmin), entre la navegación y el pie de cuenta. */}
      {verPlataforma && (
        <EnlacePlataformaLateral navClase={navClase} conTooltip={conTooltip} plegada={isSidebarCollapsed} />
      )}

      {/* Pie: Vista del alumno + menú de cuenta */}
      <div className="s-lado__pie">
        <Tooltip>
          <TooltipTrigger asChild>
            <Link
              href="/athlete"
              prefetch={false}
              aria-label={etiquetaAthlete}
              aria-current={isAthleteActive ? "page" : undefined}
              className={navClase}
              data-testid={tambienEntrena ? "studio-mi-entrenamiento" : undefined}
            >
              <StudioNavLinkIcon icon={iconoAthlete} className="s-ic s-ic-20" />
              {!isSidebarCollapsed && <span className="hidden lg:inline">{etiquetaAthlete}</span>}
            </Link>
          </TooltipTrigger>
          {conTooltip && (
            <TooltipContent side="right" align="center">
              {etiquetaAthlete}
            </TooltipContent>
          )}
        </Tooltip>

        {/* MENÚ DE CUENTA CON UN ÚNICO CONTROL ACCESIBLE 'Cerrar sesión' (K11, montado aunque esté cerrado) */}
        <div
          data-testid="studio-account-menu"
          aria-label="Menú de cuenta"
          className="s-lado__cuenta relative w-full"
        >
          <DropdownMenu open={isAccountMenuOpen} onOpenChange={setIsAccountMenuOpen}>
            <DropdownMenuTrigger
              ref={accountTriggerRef}
              aria-label="Menú de cuenta"
              // El cierre por clic afuera lo resuelve el menú; el disparador no cuenta como «afuera».
              onMouseDown={(e) => e.stopPropagation()}
              className={cn(
                "s-nav s-nav--cuenta",
                isSidebarCollapsed ? "justify-center px-0" : "justify-center lg:justify-start"
              )}
            >
              <Avatar size="md" className="shrink-0">
                <AvatarFallback>{userInitials}</AvatarFallback>
              </Avatar>
              {!isSidebarCollapsed && (
                <span className="hidden lg:grid min-w-0 flex-1 text-left">
                  <span className="s-t-strong text-foreground truncate" title={userName}>
                    {userName}
                  </span>
                  <EstadoConexion isOnline={isOnline} />
                </span>
              )}
              {!isSidebarCollapsed && (
                <ChevronUp className="hidden lg:block s-ic s-ic-16" aria-hidden="true" />
              )}
            </DropdownMenuTrigger>

            {capas
              ? createPortal(
                  <div className="s-capa" style={{ left: posCuenta?.left ?? 0, top: posCuenta?.top ?? 0 }}>
                    {menuCuenta}
                  </div>,
                  capas,
                )
              : menuCuenta}
          </DropdownMenu>
        </div>
      </div>
    </aside>
  );
}
