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

/** Lo que hace cada destino, por id. No cambia nunca: adentro llama siempre a la última función recibida. */
interface AccionesRiel {
  elegir: (id: string) => void;
  intencion: (id: string, e?: React.SyntheticEvent) => void;
  cancelar: (id: string) => void;
}

interface DestinoProps {
  destino: StudioRailDestino;
  abierto: boolean;
  espera: boolean;
  acciones: AccionesRiel;
}

const tipoIcono = (icono: React.ReactNode) => (React.isValidElement(icono) ? icono.type : icono);

/** Mismo dibujo. Las funciones quedan afuera a propósito: llegan nuevas en cada render y se leen por `acciones`. */
function mismoDestino(x: StudioRailDestino, y: StudioRailDestino): boolean {
  return (
    x.id === y.id &&
    x.etiqueta === y.etiqueta &&
    x.activo === y.activo &&
    x.cuenta === y.cuenta &&
    x.alerta === y.alerta &&
    x["aria-label"] === y["aria-label"] &&
    x.href === y.href &&
    x["data-testid"] === y["data-testid"] &&
    Boolean(x.onIntencion) === Boolean(y.onIntencion) &&
    tipoIcono(x.icono) === tipoIcono(y.icono)
  );
}

/** Memorizado: el armazón se dibuja dos veces por cambio de sección y solo cambian el destino que se deja y el nuevo. */
const Destino = React.memo(function Destino({ destino, abierto, espera, acciones }: DestinoProps) {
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
    acciones.elegir(destino.id);
  };
  const alSenalar = destino.onIntencion ? (e: React.SyntheticEvent) => acciones.intencion(destino.id, e) : undefined;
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
      onMouseEnter={alSenalar}
      onPointerEnter={alSenalar}
      onPointerLeave={() => acciones.cancelar(destino.id)}
      onFocus={alSenalar}
      onPointerDown={alSenalar}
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
}, (a, b) => a.abierto === b.abierto && a.espera === b.espera && a.acciones === b.acciones && mismoDestino(a.destino, b.destino));

interface GrupoProps {
  rotulo: string;
  destinos: readonly StudioRailDestino[];
  abierto: boolean;
  /** Destino elegido cuya página todavía no llegó. */
  enEspera: string | null;
  acciones: AccionesRiel;
}

/** Cada grupo es una barra de botones con su nombre. Memorizado: solo se dibuja el grupo donde cambió un destino. */
const Grupo = React.memo(
  function Grupo({ rotulo, destinos, abierto, enEspera, acciones }: GrupoProps) {
    return (
      <GlassButtonGroup
        aria-label={rotulo}
        orientation="vertical"
        size="lg"
        material="tinted"
        className={cn(CUERPO, abierto && ANCHO)}
      >
        {destinos.map((destino) => (
          <Destino
            key={destino.id}
            destino={destino}
            abierto={abierto}
            espera={enEspera === destino.id && !destino.activo}
            acciones={acciones}
          />
        ))}
      </GlassButtonGroup>
    );
  },
  (a, b) =>
    a.rotulo === b.rotulo &&
    a.abierto === b.abierto &&
    a.enEspera === b.enEspera &&
    a.acciones === b.acciones &&
    a.destinos.length === b.destinos.length &&
    a.destinos.every((d, i) => mismoDestino(d, b.destinos[i]!)),
);

type CuentaRiel = StudioRailProps["cuenta"];

/** Menú de cuenta del riel. Memorizado como los grupos: las funciones se leen de `ultima` al usarlas. */
const Cuenta = React.memo(
  function Cuenta({ cuenta, abierto, ultima }: { cuenta: CuentaRiel; abierto: boolean; ultima: React.RefObject<CuentaRiel> }) {
    return (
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
              <GlassDropdownMenuItem onSelect={() => ultima.current.onTambienEntrena?.()} data-testid="menu-tambien-entrena">
                <Dumbbell />
                También entreno…
              </GlassDropdownMenuItem>
            ) : null}
            <GlassDropdownMenuItem destructive aria-label="Cerrar sesión" onSelect={() => ultima.current.onCerrarSesion()}>
              <LogOut />
              Cerrar Sesión
            </GlassDropdownMenuItem>
          </GlassDropdownMenuContent>
        </GlassDropdownMenu>
      </div>
    );
  },
  (a, b) =>
    a.abierto === b.abierto &&
    a.cuenta.iniciales === b.cuenta.iniciales &&
    a.cuenta.nombre === b.cuenta.nombre &&
    a.cuenta.detalle === b.cuenta.detalle &&
    a.cuenta.estado === b.cuenta.estado &&
    Boolean(a.cuenta.onTambienEntrena) === Boolean(b.cuenta.onTambienEntrena),
);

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
  const ultimos = React.useRef(new Map<string, StudioRailDestino>());
  const ultimaCuenta = React.useRef(cuenta);
  React.useLayoutEffect(() => {
    ultimaCuenta.current = cuenta;
    ultimos.current = new Map([...grupos.flatMap((g) => g.destinos), ...(pie ?? [])].map((d) => [d.id, d]));
  }, [grupos, pie, cuenta]);
  const [acciones] = React.useState<AccionesRiel>(() => ({
    elegir: (id) => {
      setEnCurso(id);
      iniciar(() => ultimos.current.get(id)?.onSelect());
    },
    intencion: (id, e) => ultimos.current.get(id)?.onIntencion?.(e),
    cancelar: (id) => ultimos.current.get(id)?.onCancelarIntencion?.(),
  }));
  const enEspera = pendiente ? enCurso : null;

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
          <Grupo key={grupo.rotulo} {...grupo} abierto={abierto} enEspera={enEspera} acciones={acciones} />
        ))}

        <div className="s-rielv__aire" />

        {pie && pie.length > 0 ? (
          <Grupo rotulo="Otras vistas" destinos={pie} abierto={abierto} enEspera={enEspera} acciones={acciones} />
        ) : null}
      </nav>

      <Cuenta cuenta={cuenta} abierto={abierto} ultima={ultimaCuenta} />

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
