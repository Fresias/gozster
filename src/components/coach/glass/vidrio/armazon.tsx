"use client";

import * as React from "react";
import Link from "next/link";
import { GlassButton } from "@/components/liquid-glass/glass-button";
import { GlassButtonGroup, GlassButtonGroupItem } from "@/components/liquid-glass/glass-button-group";
import {
  GlassDropdownMenu,
  GlassDropdownMenuContent,
  GlassDropdownMenuItem,
  GlassDropdownMenuSeparator,
  GlassDropdownMenuTrigger,
} from "@/components/liquid-glass/glass-dropdown-menu";
import { GlassSwap } from "@/components/liquid-glass/glass-layer";
import { ChevronsLeft, ChevronsRight, Dumbbell, LogOut, Moon, Sun } from "@/components/ui/icons";
import { useTheme } from "@/components/ui/theme-toggle";
import { cn } from "@/lib/utils";
import { repetirClicTemprano } from "../clic-temprano";
import { AMBITO_VIDRIO } from "../interruptor";
import { HojaVidrio } from "./estilo";
import { SUPERFICIE } from "./piezas";
import type {
  StudioIconButtonProps,
  StudioRailDestino,
  StudioRailProps,
  StudioThemeToggleProps,
} from "../tipos";

/* El cuerpo de cada grupo del riel: vidrio teñido de superficie, con los ítems pegados al canto. */
const CUERPO = "bg-[var(--s-surface)] p-[3px]! text-[var(--s-fg)]";
/* Con los nombres fijos, cada grupo ocupa el ancho del riel. */
const ANCHO = "flex! w-full";
const ITEM = "h-10! min-w-10! text-sm! font-medium!";

function Destino({
  destino,
  abierto,
  espera,
  onElegir,
}: {
  destino: StudioRailDestino;
  abierto: boolean;
  espera: boolean;
  onElegir: () => void;
}) {
  const nombre = destino["aria-label"];
  // El ítem de la librería pasa sus propiedades a la pieza de la barra, que dibuja lo que diga `render`:
  // así es un enlace y conserva la palabra que aparece al señalarlo (con `asChild` se pierde).
  const href = destino.href;
  const enlace = href
    ? {
        render: ({ type: _tipo, ...props }: React.ComponentProps<"a">) => <Link {...props} href={href} prefetch={false} />,
      }
    : null;
  const alClic = (e: React.MouseEvent) => {
    if (href) {
      // Ya resuelto por el armazón (cambio de sección en el cliente), o es del navegador (otra pestaña).
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
    }
    onElegir();
  };
  return (
    <GlassButtonGroupItem
      {...enlace}
      reveal={destino.etiqueta}
      // La librería usa la palabra como nombre accesible; solo se pisa si hay algo más que decir.
      {...(nombre ? { "aria-label": nombre } : null)}
      aria-current={destino.activo ? "page" : undefined}
      aria-busy={espera || undefined}
      data-testid={destino["data-testid"]}
      data-intencion-propia={destino.onIntencion ? "" : undefined}
      onClick={alClic}
      onMouseEnter={destino.onIntencion}
      onPointerEnter={destino.onIntencion}
      onPointerLeave={destino.onCancelarIntencion}
      onFocus={destino.onIntencion}
      onPointerDown={destino.onIntencion}
      className={cn(
        ITEM,
        abierto ? "self-stretch justify-start!" : "self-start",
        destino.activo
          ? "bg-[var(--s-primary)] font-semibold! text-[var(--s-on-primary)]"
          : "text-[var(--s-fg-2)] hover:text-[var(--s-fg)]",
      )}
    >
      <span className="s-rielv__icono">
        {espera ? (
          <span className="s-nav__espera" data-testid="studio-nav-pending-spinner" aria-hidden="true" />
        ) : (
          destino.icono
        )}
        {destino.cuenta !== undefined && destino.cuenta > 0 ? (
          <span className={cn("s-rielv__n", destino.alerta && "s-rielv__n--alerta")} aria-hidden="true">
            {destino.cuenta}
          </span>
        ) : null}
      </span>
    </GlassButtonGroupItem>
  );
}

/**
 * Riel de navegación: íconos que muestran su palabra al señalarlos, al tocarlos o con el foco del
 * teclado. Con los nombres fijos se ensancha y cada destino queda con su palabra a la vista.
 */
export function RielVidrio({
  grupos,
  pie,
  cuenta,
  fijo,
  onFijoChange,
  puedeFijar,
}: Omit<StudioRailProps, "children">) {
  const abierto = fijo && puedeFijar;
  // El riel es parte del armazón: si está montado, los botones de la página ya responden.
  React.useLayoutEffect(() => repetirClicTemprano(), []);
  // El destino elegido muestra un anillo de espera hasta que su página llega (M22).
  const [enCurso, setEnCurso] = React.useState<string | null>(null);
  const [pendiente, iniciar] = React.useTransition();
  const elegir = (destino: StudioRailDestino) => () => {
    setEnCurso(destino.id);
    iniciar(() => destino.onSelect());
  };
  const dibujar = (destino: StudioRailDestino) => (
    <Destino
      key={destino.id}
      destino={destino}
      abierto={abierto}
      espera={pendiente && enCurso === destino.id && !destino.activo}
      onElegir={elegir(destino)}
    />
  );

  return (
    <aside
      data-fijo={abierto ? "true" : "false"}
      className={cn(AMBITO_VIDRIO, "s-lado s-rielv")}
      style={abierto ? ({ "--glass-open": 1 } as React.CSSProperties) : undefined}
    >
      <HojaVidrio />
      <Link href="/" prefetch={false} title="GOZSter Coach Studio" aria-label="GOZSter Coach Studio" className="s-rielv__marca">
        <span className="s-lado__logo">G</span>
      </Link>

      {/* Una sola navegación, como la barra de siempre: cada grupo es una barra de botones con su nombre. */}
      <nav aria-label="Navegación Coach Studio" className="s-rielv__nav">
        {grupos.map((grupo) => (
          <GlassButtonGroup
            key={grupo.rotulo}
            aria-label={grupo.rotulo}
            orientation="vertical"
            size="lg"
            material="tinted"
            className={cn(CUERPO, abierto && ANCHO)}
          >
            {grupo.destinos.map(dibujar)}
          </GlassButtonGroup>
        ))}

        <div className="s-rielv__aire" />

        {pie && pie.length > 0 ? (
          <GlassButtonGroup
            aria-label="Otras vistas"
            orientation="vertical"
            size="lg"
            material="tinted"
            className={cn(CUERPO, abierto && ANCHO)}
          >
            {pie.map(dibujar)}
          </GlassButtonGroup>
        ) : null}
      </nav>

      <div data-testid="studio-account-menu" className="s-rielv__cuenta">
        <GlassDropdownMenu modal={false}>
          <GlassButtonGroup orientation="vertical" size="lg" material="tinted" className={cn(CUERPO, abierto && ANCHO)}>
            <GlassDropdownMenuTrigger asChild>
              <GlassButtonGroupItem
                aria-label="Menú de cuenta"
                className={cn(ITEM, "px-1! text-[var(--s-fg)]", abierto ? "self-stretch justify-start!" : "self-start")}
              >
                <span className="s-rielv__avatar" aria-hidden="true">
                  {cuenta.iniciales}
                </span>
                {abierto ? <span className="s-rielv__quien">{cuenta.nombre}</span> : null}
              </GlassButtonGroupItem>
            </GlassDropdownMenuTrigger>
          </GlassButtonGroup>
          <GlassDropdownMenuContent align="start" className="min-w-56 text-[var(--s-fg)]">
            <div className="s-rielv__id">
              <b>{cuenta.nombre}</b>
              {cuenta.detalle ? <span>{cuenta.detalle}</span> : null}
              <span>{cuenta.estado}</span>
            </div>
            <GlassDropdownMenuSeparator />
            {cuenta.onTambienEntrena ? (
              <GlassDropdownMenuItem onSelect={() => cuenta.onTambienEntrena?.()} data-testid="menu-tambien-entrena">
                <Dumbbell />
                También entreno…
              </GlassDropdownMenuItem>
            ) : null}
            <GlassDropdownMenuItem destructive aria-label="Cerrar sesión" onSelect={() => cuenta.onCerrarSesion()}>
              <LogOut />
              Cerrar Sesión
            </GlassDropdownMenuItem>
          </GlassDropdownMenuContent>
        </GlassDropdownMenu>
      </div>

      {puedeFijar ? (
        <GlassButton
          size="sm"
          material="tinted"
          aria-pressed={fijo}
          aria-label={fijo ? "Ocultar nombres" : "Fijar nombres"}
          title={fijo ? "Ocultar nombres" : "Fijar nombres"}
          data-testid="sidebar-toggle-btn"
          onClick={() => onFijoChange(!fijo)}
          data-alto="sm"
          data-cuadrado=""
          className="s-vidrio-boton s-rielv__fijar px-0 bg-[var(--s-surface)] text-[var(--s-fg-2)]"
        >
          {fijo ? <ChevronsLeft className="size-4" /> : <ChevronsRight className="size-4" />}
        </GlassButton>
      ) : null}
    </aside>
  );
}

/** Botón de solo ícono con contorno: en vidrio, un botón cuadrado teñido de superficie. */
export function BotonIconoVidrio({
  size = "md",
  shape: _forma,
  variant: _variante,
  className,
  children,
  type = "button",
  ...resto
}: StudioIconButtonProps & { ref?: React.Ref<HTMLButtonElement> }) {
  const chico = size === "sm";
  return (
    <>
      <HojaVidrio />
      <GlassButton
        {...(resto as Record<string, unknown>)}
        type={type}
        material="tinted"
        size={chico ? "sm" : "md"}
        data-alto={chico ? "sm" : "md"}
        data-cuadrado=""
        className={cn(AMBITO_VIDRIO, "s-vidrio-boton px-0", SUPERFICIE, className)}
      >
        {children}
      </GlassButton>
    </>
  );
}

/** Cambio de tema: el mismo botón de siempre (nombre, `data-testid`, `data-theme`), en vidrio. */
export function TemaVidrio({ className }: StudioThemeToggleProps) {
  const { theme, toggleTheme, mounted } = useTheme();
  const noche = mounted ? theme === "dark" : true;
  return (
    <>
      <HojaVidrio />
      <GlassButton
        type="button"
        material="tinted"
        size="md"
        onClick={toggleTheme}
        aria-label={noche ? "Cambiar a Modo Día" : "Cambiar a Modo Noche"}
        title={noche ? "Cambiar a Modo Día" : "Cambiar a Modo Noche"}
        data-testid="theme-toggle"
        data-theme={noche ? "dark" : "light"}
        data-alto="md"
        data-cuadrado=""
        className={cn(AMBITO_VIDRIO, "s-vidrio-boton px-0", SUPERFICIE, className)}
      >
        <GlassSwap>{noche ? <Moon key="noche" /> : <Sun key="dia" />}</GlassSwap>
      </GlassButton>
    </>
  );
}
