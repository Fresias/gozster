"use client";

import * as React from "react";
import { flushSync } from "react-dom";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { IconButton } from "@/components/ui/icon-button";
import { MoreHorizontal } from "@/components/ui/icons-iniciales";
import { cn } from "@/lib/utils";
import { useModuloVidrio } from "./contexto";
import { AMBITO_VIDRIO } from "./interruptor";
import type { StudioRowActionsProps, StudioRowMenuItem } from "./tipos";

/** Fila que contiene a las acciones: la que se señala o enfoca para montarlas. */
const SELECTOR_FILA = "tr, li, [data-fila]";

/** Ventanas que se abren por encima de la página: mientras el foco está en una, la fila no se desmonta. */
const SELECTOR_CAPA = '[role="dialog"], [role="alertdialog"]';

function AccionesClasicas({
  "aria-label": ariaLabel,
  acciones,
  menu,
  etiquetaMenu = "Más acciones",
  menuTestId,
  menuAbierto,
  nombres = false,
  className,
  "data-testid": dataTestId,
}: StudioRowActionsProps) {
  const destructivas = menu?.filter((m) => m.destructiva) ?? [];
  const comunes = menu?.filter((m) => !m.destructiva) ?? [];
  const item = (m: StudioRowMenuItem) => (
    <DropdownMenuItem
      key={m.id}
      variant={m.destructiva ? "destructive" : undefined}
      disabled={m.deshabilitada}
      aria-label={m["aria-label"]}
      data-testid={m["data-testid"]}
      onClick={m.onSelect}
    >
      {m.icono}
      {m.etiqueta}
    </DropdownMenuItem>
  );
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      data-testid={dataTestId}
      className={cn("s-acciones-fila", nombres && "s-acciones-fila--nombres", className)}
    >
      {acciones.map((a) =>
        nombres ? (
          <Button
            key={a.id}
            size="sm"
            variant={a.principal ? "default" : "outline"}
            disabled={a.deshabilitada}
            aria-label={a["aria-label"]}
            data-accion={a["data-accion"]}
            data-testid={a["data-testid"]}
            onClick={a.onSelect}
          >
            {a.etiqueta}
          </Button>
        ) : (
          <IconButton
            key={a.id}
            size="sm"
            disabled={a.deshabilitada}
            aria-label={a["aria-label"] ?? a.etiqueta}
            title={a.etiqueta}
            data-testid={a["data-testid"]}
            onClick={a.onSelect}
          >
            {a.icono}
          </IconButton>
        ),
      )}
      {menu && menu.length > 0 ? (
        <DropdownMenu open={menuAbierto}>
          <DropdownMenuTrigger
            aria-label={etiquetaMenu}
            data-testid={menuTestId}
            className={nombres ? "s-icon-btn" : "s-icon-btn s-icon-btn--sm"}
          >
            <MoreHorizontal className={nombres ? "s-ic s-ic-20" : "s-ic s-ic-16"} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {comunes.map(item)}
            {comunes.length > 0 && destructivas.length > 0 ? <DropdownMenuSeparator /> : null}
            {destructivas.map(item)}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  );
}

/**
 * Acciones de una fila (Resolver / Posponer / ⋯).
 *
 * Con el vidrio apagado son botones de ícono y un `DropdownMenu`. Con el vidrio prendido es un
 * `GlassButtonGroup`, pero no se monta uno por fila (regla de rendimiento): se monta en la fila que
 * se señala con el mouse o que recibe el foco del teclado, y en la que pide `siempre`. Mientras no
 * está montado queda un botón de tres puntos en su lugar: con Tab se llega a él, y al enfocarlo
 * aparece el grupo con el foco en su primera acción, así que el teclado alcanza todas las filas.
 * Con un toque la fila no cambia: se usan las acciones en reposo, que responden al primer toque.
 *
 * Con `nombres` las acciones llevan su palabra, así que en reposo quedan a la vista (sin vidrio) en vez del
 * botón de tres puntos. Con `children` (solo Alumnos, que en reposo pone todo en «⋯») en reposo se dibuja eso.
 */
export function StudioRowActions(props: StudioRowActionsProps) {
  const vidrio = useModuloVidrio();
  const { siempre = false, className, "data-testid": dataTestId, children, ...resto } = props;
  const caja = React.useRef<HTMLDivElement>(null);
  const [activa, setActiva] = React.useState(false);
  const [menuAbierto, setMenuAbierto] = React.useState(false);
  const enfocarAlMontar = React.useRef(false);
  const menuAbiertoRef = React.useRef(false);
  menuAbiertoRef.current = menuAbierto;

  React.useEffect(() => {
    if (!vidrio || siempre) return;
    const nodo = caja.current;
    const fila = nodo?.closest<HTMLElement>(SELECTOR_FILA) ?? nodo?.parentElement;
    if (!nodo || !fila) return;
    let cuadro = 0;
    const revisar = () => {
      cancelAnimationFrame(cuadro);
      // Un cuadro después: el foco ya está donde va a quedar.
      cuadro = requestAnimationFrame(() => {
        const foco = document.activeElement;
        if (menuAbiertoRef.current || fila.matches(":hover") || fila.contains(foco)) return;
        // Se abrió una ventana desde esta fila: el grupo se queda para que el foco pueda volver a él.
        if (foco?.closest(SELECTOR_CAPA)) {
          document.addEventListener("focusin", alSalirDeLaCapa);
          return;
        }
        setActiva(false);
      });
    };
    const alSalirDeLaCapa = (e: FocusEvent) => {
      if (e.target instanceof Element && e.target.closest(SELECTOR_CAPA)) return;
      document.removeEventListener("focusin", alSalirDeLaCapa);
      revisar();
    };
    // Solo el mouse señala. Con un toque no hay «señalar»: la fila cambiaría bajo el dedo y el toque se perdería.
    const entrar = (e: PointerEvent) => {
      // Se monta en el acto: si el cambio llegara entre presionar y soltar, el botón se iría y el clic se perdería.
      if (e.pointerType === "mouse") flushSync(() => setActiva(true));
    };
    // Solo el foco de teclado monta el grupo. El foco que deja un clic o un toque no: la acción se iría antes del clic.
    const enfocar = (e: FocusEvent) => {
      const destino = e.target;
      if (!(destino instanceof Element) || !destino.matches(":focus-visible")) return;
      if (nodo.contains(destino)) enfocarAlMontar.current = true;
      setActiva(true);
    };
    fila.addEventListener("pointerenter", entrar);
    fila.addEventListener("pointerleave", revisar);
    fila.addEventListener("focusin", enfocar);
    fila.addEventListener("focusout", revisar);
    return () => {
      cancelAnimationFrame(cuadro);
      document.removeEventListener("focusin", alSalirDeLaCapa);
      fila.removeEventListener("pointerenter", entrar);
      fila.removeEventListener("pointerleave", revisar);
      fila.removeEventListener("focusin", enfocar);
      fila.removeEventListener("focusout", revisar);
    };
  }, [vidrio, siempre]);

  const montado = siempre || activa || menuAbierto;

  // El foco estaba en el botón de reemplazo, que acaba de irse: pasa a la primera acción del grupo.
  React.useLayoutEffect(() => {
    if (!montado || !enfocarAlMontar.current) return;
    enfocarAlMontar.current = false;
    caja.current?.querySelector<HTMLElement>("button:not([disabled])")?.focus();
  }, [montado]);

  if (!vidrio) return children !== undefined ? <>{children}</> : <AccionesClasicas {...props} />;

  const cantidad = resto.acciones.length + (resto.menu && resto.menu.length > 0 ? 1 : 0);
  return (
    <div
      ref={caja}
      data-testid={dataTestId}
      data-montado={montado || undefined}
      className={cn(AMBITO_VIDRIO, "s-vidrio-caja s-vidrio-acciones", className)}
      // Reserva el ancho del grupo en reposo para que la fila no salte al montarlo.
      style={children === undefined && !resto.nombres ? ({ "--s-vidrio-n": cantidad } as React.CSSProperties) : undefined}
    >
      {montado ? (
        <vidrio.AccionesFilaVidrio {...resto} onMenuAbierto={setMenuAbierto} />
      ) : children !== undefined ? (
        children
      ) : resto.nombres ? (
        <AccionesClasicas {...resto} />
      ) : (
        <IconButton
          size="sm"
          aria-label={resto["aria-label"]}
          // Con un toque no hay señalar ni foco de teclado: el botón de reemplazo abre el grupo.
          onClick={() => {
            enfocarAlMontar.current = true;
            setActiva(true);
          }}
        >
          <MoreHorizontal className="s-ic s-ic-16" />
        </IconButton>
      )}
    </div>
  );
}
