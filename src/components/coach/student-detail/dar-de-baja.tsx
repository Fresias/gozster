"use client";

import * as React from "react";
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
  /** Hubo puntero (mouse o dedo) recién: el foco que sigue no es de teclado. */
  const punteroRef = React.useRef(false);
  /** Hubo toque recién: el `mouseenter` emulado que lo sigue no abre en modo tooltip. */
  const toqueRef = React.useRef(false);
  const abierto = hover || foco || fijado;

  React.useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  React.useEffect(() => {
    if (!fijado) return;
    const fuera = (e: PointerEvent) => {
      if (!contenedor.current?.contains(e.target as Node)) setFijado(false);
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
      {abierto && (
        <span
          id="dar-baja-ayuda"
          role="tooltip"
          data-testid="dar-baja-ayuda"
          className="absolute left-0 top-full z-50 mt-1.5 block w-[min(22rem,calc(100vw-2rem))] rounded-xl border border-border bg-popover p-3.5 text-sm text-popover-foreground shadow-m3-2"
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
      )}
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
  /** Sin permiso financiero no se puede reactivar: queda solo el texto. */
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
