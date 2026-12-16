"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { StudioButton } from "@/components/coach/glass";
import { IconButton } from "@/components/ui/icon-button";
import { Archive, Check, HelpCircle, Loader2 } from "@/components/ui/icons";
import { formatearFechaBaja } from "@/lib/baja-alumno";
import type { ResultadoMutacionAlumno } from "@/store/use-coach-studio";

/** Las 4 implicancias de la baja: solo viven en el «?», nunca en el cuerpo del diálogo. */
export const IMPLICANCIAS_BAJA = [
  "Sale de tu lista de alumnos activos.",
  "No puede entrar a la app.",
  "Se guarda todo su historial (rutinas, sesiones, pagos y mensajes).",
  "Lo podés reactivar cuando quieras.",
] as const;

const MARGEN = 16;
const SEPARACION = 6;
const ANCHO_PANEL = 352; // 22rem

/**
 * Ubica el panel del «?» dentro del viewport (detección de colisiones): debajo del botón y
 * alineado a su borde izquierdo; si no entra a la derecha se corre a la izquierda, y si no entra
 * abajo se abre arriba. Nunca queda a menos de 16 px del borde.
 */
export function ubicarPanelAyuda(
  boton: { top: number; bottom: number; left: number },
  alto: number,
  viewport: { ancho: number; alto: number },
): { top: number; left: number; width: number } {
  const width = Math.min(ANCHO_PANEL, viewport.ancho - MARGEN * 2);
  const left = Math.max(MARGEN, Math.min(boton.left, viewport.ancho - width - MARGEN));
  const abajo = boton.bottom + SEPARACION;
  const arriba = boton.top - SEPARACION - alto;
  const top =
    abajo + alto <= viewport.alto - MARGEN || arriba < MARGEN
      ? Math.min(abajo, Math.max(MARGEN, viewport.alto - MARGEN - alto))
      : arriba;
  return { top, left, width };
}

/**
 * «?» con la ayuda de la baja. Abre con hover (modo tooltip), con foco de teclado y con
 * clic/toque (queda fijado, modo popover). Esc cierra solo el panel. Local al diálogo: `Tooltip`
 * no abre con toque y `Popover` no abre con hover/foco (spec GOZS-1374 §2).
 */
function InfoTipBaja() {
  const [hover, setHover] = React.useState(false);
  const [foco, setFoco] = React.useState(false);
  const [fijado, setFijado] = React.useState(false);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const contenedor = React.useRef<HTMLSpanElement | null>(null);
  const botonRef = React.useRef<HTMLButtonElement | null>(null);
  const panelRef = React.useRef<HTMLSpanElement | null>(null);
  /**
   * Capa del panel: el propio <dialog> (top layer, fuera del `overflow: hidden` del contenido) con
   * posición fija calculada. Sin <dialog> (servidor, pruebas) el panel queda en línea.
   */
  const [capa, setCapa] = React.useState<{ el: HTMLElement; style: React.CSSProperties } | null>(null);
  /** Hubo puntero (mouse o dedo) recién: el foco que sigue no es de teclado. */
  const punteroRef = React.useRef(false);
  /** Hubo toque recién: el `mouseenter` emulado que lo sigue no abre en modo tooltip. */
  const toqueRef = React.useRef(false);
  const abierto = hover || foco || fijado;

  React.useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  React.useLayoutEffect(() => {
    const boton = botonRef.current;
    const host = abierto && typeof boton?.closest === "function" ? boton.closest("dialog") : null;
    if (!host || !boton) {
      setCapa(null);
      return;
    }
    const ubicar = () => {
      const r = boton.getBoundingClientRect();
      const alto = panelRef.current?.offsetHeight ?? 0;
      const { top, left, width } = ubicarPanelAyuda(r, alto, {
        ancho: document.documentElement.clientWidth,
        alto: window.innerHeight,
      });
      // El <dialog> ocupa todo el viewport (fixed inset-0): sus coordenadas son las del viewport.
      setCapa({ el: host, style: { position: "fixed", top, left, width } });
    };
    ubicar();
    // Segunda pasada con el alto real del panel ya montado en la capa.
    const raf = requestAnimationFrame(ubicar);
    window.addEventListener("resize", ubicar);
    host.addEventListener("scroll", ubicar, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", ubicar);
      host.removeEventListener("scroll", ubicar, true);
    };
  }, [abierto]);

  React.useEffect(() => {
    if (!fijado) return;
    const fuera = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!contenedor.current?.contains(t) && !panelRef.current?.contains(t)) setFijado(false);
    };
    document.addEventListener("pointerdown", fuera);
    return () => document.removeEventListener("pointerdown", fuera);
  }, [fijado]);

  const cerrar = () => {
    setHover(false);
    setFoco(false);
    setFijado(false);
  };

  return (
    <span
      ref={contenedor}
      className="relative inline-flex"
      onMouseEnter={() => {
        if (toqueRef.current) return;
        timer.current = setTimeout(() => setHover(true), 200);
      }}
      onMouseLeave={() => {
        if (timer.current) clearTimeout(timer.current);
        setHover(false);
      }}
    >
      <IconButton
        ref={botonRef}
        shape="round"
        aria-label="Qué implica dar de baja"
        aria-expanded={abierto}
        aria-controls="dar-baja-ayuda"
        aria-describedby={abierto ? "dar-baja-ayuda" : undefined}
        data-testid="dar-baja-info"
        onTouchStart={() => {
          toqueRef.current = true;
          punteroRef.current = true;
        }}
        onMouseDown={() => {
          punteroRef.current = true;
        }}
        onFocus={() => {
          // Foco de teclado abre; el del clic/toque lo maneja `fijado`.
          if (!punteroRef.current) setFoco(true);
          punteroRef.current = false;
        }}
        onBlur={() => {
          setFoco(false);
          setFijado(false);
          toqueRef.current = false;
        }}
        onClick={() => setFijado((f) => !f)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && abierto) {
            e.preventDefault();
            e.stopPropagation();
            cerrar();
          }
        }}
        className={`-my-2 inline-flex h-11 w-11 touch-manipulation items-center justify-center rounded-full text-muted-foreground [-webkit-tap-highlight-color:transparent] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(hover:hover)_and_(pointer:fine)]:hover:bg-muted [@media(hover:hover)_and_(pointer:fine)]:hover:text-foreground [@media(pointer:coarse)]:h-12 [@media(pointer:coarse)]:w-12 ${abierto ? "bg-muted text-foreground" : ""}`}
      >
        <HelpCircle className="s-ic s-ic-20" aria-hidden="true" />
      </IconButton>
      {abierto &&
        (() => {
          const panel = (
            <span
              ref={panelRef}
              id="dar-baja-ayuda"
              role="tooltip"
              data-testid="dar-baja-ayuda"
              style={capa?.style}
              onMouseEnter={() => {
                if (timer.current) clearTimeout(timer.current);
                if (!toqueRef.current) setHover(true);
              }}
              onMouseLeave={() => setHover(false)}
              className={`z-50 block rounded-xl border border-border bg-popover p-3.5 text-left text-sm font-normal text-popover-foreground shadow-m3-2 ${
                capa ? "" : "absolute left-0 top-full mt-1.5 w-[min(22rem,calc(100vw-2rem))]"
              }`}
            >
              <ul className="space-y-1.5">
                {IMPLICANCIAS_BAJA.map((t) => (
                  <li key={t} className="flex gap-2">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <span className="text-sm leading-snug">{t}</span>
                  </li>
                ))}
              </ul>
            </span>
          );
          return capa ? createPortal(panel, capa.el) : panel;
        })()}
    </span>
  );
}

export interface DarDeBajaDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  nombre: string;
  onConfirmar: () => Promise<ResultadoMutacionAlumno>;
}

export function DarDeBajaDialog({ open, onOpenChange, nombre, onConfirmar }: DarDeBajaDialogProps) {
  const [isSaving, setIsSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const guardandoRef = React.useRef(false);

  React.useEffect(() => {
    if (open) setError(null);
  }, [open]);

  const confirmar = async () => {
    if (guardandoRef.current) return;
    guardandoRef.current = true;
    setIsSaving(true);
    setError(null);
    try {
      const r = await onConfirmar();
      if (r.ok) onOpenChange(false);
      else
        setError(
          r.error === "offline"
            ? `Sin conexión. No se dio de baja a ${nombre}.`
            : `No pudimos dar de baja a ${nombre}. Intentá de nuevo.`,
        );
    } finally {
      guardandoRef.current = false;
      setIsSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(abrir) => (abrir || !isSaving) && onOpenChange(abrir)}>
      <DialogContent
        size="sm"
        hideClose
        dismissible={!isSaving}
        aria-labelledby="dar-baja-titulo"
        data-testid="dar-baja-dialog"
        className="max-w-md"
      >
        <div className="flex items-start gap-1">
          <h2
            id="dar-baja-titulo"
            className="min-w-0 break-words text-lg font-bold tracking-tight text-foreground"
          >
            ¿Dar de baja a {nombre}?
          </h2>
          <InfoTipBaja />
        </div>
        {error && (
          <p role="alert" className="mt-3 text-sm text-danger-soft-foreground" data-testid="dar-baja-error">
            {error}
          </p>
        )}
        <DialogFooter>
          <StudioButton
            type="button"
            variant="outline"
            autoFocus
            disabled={isSaving}
            onClick={() => onOpenChange(false)}
            data-testid="dar-baja-cancelar"
          >
            Cancelar
          </StudioButton>
          <StudioButton
            type="button"
            variant="destructive"
            disabled={isSaving}
            onClick={confirmar}
            data-testid="dar-baja-confirmar"
          >
            {isSaving ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Dando de baja…
              </>
            ) : (
              "Dar de baja"
            )}
          </StudioButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export interface AvisoBajaProps {
  nombre: string;
  fechaBaja: string | null;
  /** Sin `onReactivar` (p. ej. lo ve el propio alumno) queda solo el texto. */
  onReactivar?: () => Promise<ResultadoMutacionAlumno>;
}

export function AvisoBaja({ nombre, fechaBaja, onReactivar }: AvisoBajaProps) {
  const [reactivando, setReactivando] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const enCursoRef = React.useRef(false);
  const fecha = fechaBaja ? formatearFechaBaja(fechaBaja) : "";

  const reactivar = async () => {
    if (!onReactivar || enCursoRef.current) return;
    enCursoRef.current = true;
    setReactivando(true);
    setError(null);
    try {
      const r = await onReactivar();
      if (!r.ok) setError(`No pudimos reactivar a ${nombre}. Intentá de nuevo.`);
    } finally {
      enCursoRef.current = false;
      setReactivando(false);
    }
  };

  return (
    <div>
      <div
        role="status"
        data-testid="aviso-baja"
        className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-warning-soft-border bg-warning-soft px-4 py-2.5 text-sm text-warning-soft-foreground"
      >
        <Archive className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="font-semibold">{fecha ? `De baja desde ${fecha}` : "De baja"}</span>
        <span className="hidden sm:inline">· Su historial se conserva.</span>
        {onReactivar && (
          <StudioButton
            type="button"
            variant="outline"
            size="sm"
            onClick={reactivar}
            disabled={reactivando}
            data-testid="btn-reactivar"
            className="ml-auto h-9 touch-manipulation border-warning-soft-border bg-background text-foreground"
          >
            {reactivando ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Reactivando…
              </>
            ) : (
              "Reactivar"
            )}
          </StudioButton>
        )}
      </div>
      {error && (
        <p role="alert" className="mt-1 text-xs text-danger-soft-foreground">
          {error}
        </p>
      )}
    </div>
  );
}
