"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { IconButton } from "./icon-button";
import { AlertCircle, CheckCircle, Info, X } from "./icons-iniciales";
import { duracionSalida } from "./use-presencia";

export type ToastVariant = "neutral" | "success" | "error";

export interface ToastAction {
  label: React.ReactNode;
  onClick: () => void;
  "data-testid"?: string;
}

export interface ToastOptions {
  variant?: ToastVariant;
  /** Acción opcional, por ejemplo «Deshacer». Al usarla, el aviso se cierra. */
  action?: ToastAction;
  /** Milisegundos hasta el cierre automático. `0` lo deja abierto hasta que se cierre a mano. */
  duration?: number;
  /** Reutilizar un `id` reemplaza el aviso anterior en lugar de apilar otro. */
  id?: string;
  "data-testid"?: string;
}

export interface ToastRecord {
  id: string;
  message: React.ReactNode;
  variant: ToastVariant;
  action?: ToastAction;
  duration: number;
  /** El aviso está saliendo: se dibuja con `data-saliendo` hasta que termina la animación. */
  leaving: boolean;
  "data-testid"?: string;
}

export const TOAST_DEFAULT_DURATION = 5000;

/** Margen sobre lo que dura la salida (`--s-d-ventana-sale`): cubre «reducir movimiento», que no anima. */
const EXIT_MARGIN_MS = 60;

const EMPTY: readonly ToastRecord[] = [];

let records: readonly ToastRecord[] = EMPTY;
let sequence = 0;
const listeners = new Set<() => void>();

function commit(next: readonly ToastRecord[]) {
  records = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot() {
  return records;
}

function getServerSnapshot() {
  return EMPTY;
}

function show(message: React.ReactNode, options: ToastOptions = {}): string {
  sequence += 1;
  const id = options.id ?? `aviso-${sequence}`;
  const record: ToastRecord = {
    id,
    message,
    variant: options.variant ?? "neutral",
    action: options.action,
    duration: options.duration ?? TOAST_DEFAULT_DURATION,
    leaving: false,
    "data-testid": options["data-testid"],
  };
  commit([...records.filter((item) => item.id !== id), record]);
  return id;
}

/** Empieza la salida de un aviso (o de todos si no se pasa `id`). */
export function dismissToast(id?: string) {
  if (!records.some((item) => (id === undefined || item.id === id) && !item.leaving)) return;
  commit(
    records.map((item) =>
      (id === undefined || item.id === id) && !item.leaving ? { ...item, leaving: true } : item,
    ),
  );
}

/** Quita un aviso de la lista sin animación (o todos si no se pasa `id`). */
export function removeToast(id?: string) {
  if (id === undefined) {
    if (records.length > 0) commit(EMPTY);
    return;
  }
  if (!records.some((item) => item.id === id)) return;
  commit(records.filter((item) => item.id !== id));
}

/** Almacén de avisos del módulo. Lo lee `Toaster`; sirve también para pruebas. */
export const toastStore = { subscribe, getSnapshot, getServerSnapshot };

type ToastVariantOptions = Omit<ToastOptions, "variant">;

/**
 * Lanza un aviso flotante desde cualquier parte: `toast("Texto")`, `toast.success("Guardado")`,
 * `toast.error("No se pudo guardar")`. Devuelve el `id` para cerrarlo con `toast.dismiss(id)`.
 */
export const toast = Object.assign(show, {
  success: (message: React.ReactNode, options?: ToastVariantOptions) =>
    show(message, { ...options, variant: "success" }),
  error: (message: React.ReactNode, options?: ToastVariantOptions) =>
    show(message, { ...options, variant: "error" }),
  dismiss: dismissToast,
});

const toastApi = { toast, dismiss: dismissToast };

/** Gancho para lanzar y cerrar avisos desde un componente. */
export function useToast() {
  return toastApi;
}

const variantClasses: Record<ToastVariant, string | false> = {
  neutral: false,
  success: "s-toast--ok",
  error: "s-toast--error",
};

const variantIcons: Record<ToastVariant, (props: { className?: string }) => React.ReactElement> = {
  neutral: Info,
  success: CheckCircle,
  error: AlertCircle,
};

export interface ToastProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, "children"> {
  variant?: ToastVariant;
  action?: ToastAction;
  /** Con `onClose` se dibuja el botón de cerrar. */
  onClose?: () => void;
  closeLabel?: string;
  /** Dibuja el estado de salida (`data-saliendo`). */
  leaving?: boolean;
  children: React.ReactNode;
}

/** K13 · Un aviso: ícono del rol, texto, acción opcional y cerrar. `Toaster` los apila. */
export const Toast = React.forwardRef<HTMLDivElement, ToastProps>(
  (
    {
      className,
      variant = "neutral",
      action,
      onClose,
      closeLabel = "Cerrar aviso",
      leaving = false,
      children,
      ...props
    },
    ref,
  ) => {
    const Icon = variantIcons[variant];
    return (
      <div
        ref={ref}
        role={variant === "error" ? "alert" : "status"}
        data-saliendo={leaving ? "" : undefined}
        className={cn("s-toast", variantClasses[variant], className)}
        {...props}
      >
        <Icon className="s-ic s-ic-20" />
        <span>{children}</span>
        {action ? (
          <button
            type="button"
            className="s-toast__accion"
            onClick={action.onClick}
            data-testid={action["data-testid"]}
          >
            {action.label}
          </button>
        ) : null}
        {onClose ? (
          <IconButton
            size="sm"
            shape="round"
            aria-label={closeLabel}
            onClick={onClose}
            className="s-toast__cerrar"
          >
            <X className="s-ic s-ic-16" />
          </IconButton>
        ) : null}
      </div>
    );
  },
);

Toast.displayName = "Toast";

function ToastItem({ record, closeLabel }: { record: ToastRecord; closeLabel?: string }) {
  const { id, duration, leaving, action } = record;
  const [hovered, setHovered] = React.useState(false);
  const [focused, setFocused] = React.useState(false);
  const paused = hovered || focused;

  // Cierre automático: se detiene con el puntero encima o con el foco adentro.
  React.useEffect(() => {
    if (leaving || paused || !Number.isFinite(duration) || duration <= 0) return;
    const timer = setTimeout(() => dismissToast(id), duration);
    return () => clearTimeout(timer);
  }, [id, duration, leaving, paused]);

  // Si la animación de salida no corre (movimiento reducido), el aviso se quita igual.
  React.useEffect(() => {
    if (!leaving) return;
    const timer = setTimeout(() => removeToast(id), duracionSalida("--s-d-ventana-sale") + EXIT_MARGIN_MS);
    return () => clearTimeout(timer);
  }, [id, leaving]);

  return (
    <Toast
      variant={record.variant}
      leaving={leaving}
      closeLabel={closeLabel}
      data-testid={record["data-testid"]}
      action={
        action
          ? {
              ...action,
              onClick: () => {
                action.onClick();
                dismissToast(id);
              },
            }
          : undefined
      }
      onClose={() => dismissToast(id)}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
      }}
      onAnimationEnd={(event) => {
        if (leaving && event.target === event.currentTarget) removeToast(id);
      }}
    >
      {record.message}
    </Toast>
  );
}

export interface ToasterProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Cantidad máxima de avisos visibles a la vez; se muestran los últimos. */
  max?: number;
  /** Nombre accesible de la región. */
  label?: string;
  closeLabel?: string;
}

/**
 * K13 · Región de avisos (`s-toasts`, `aria-live`). No usa portal: se dibuja donde se la pone,
 * y tiene que quedar dentro de `.theme-studio[data-v3]` (la capa `#s-capas`) para tomar estilo.
 */
export function Toaster({
  className,
  max = 3,
  label = "Avisos",
  closeLabel,
  ...props
}: ToasterProps) {
  const all = React.useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const visible = max > 0 ? all.slice(-max) : all;
  return (
    <div
      role="region"
      aria-label={label}
      aria-live="polite"
      className={cn("s-toasts", className)}
      {...props}
    >
      {visible.map((record) => (
        <ToastItem key={record.id} record={record} closeLabel={closeLabel} />
      ))}
    </div>
  );
}

Toaster.displayName = "Toaster";

export interface ToastProviderProps extends ToasterProps {
  children?: React.ReactNode;
}

/** Proveedor: dibuja a sus hijos y, después, la región de avisos. */
export function ToastProvider({ children, ...toasterProps }: ToastProviderProps) {
  return (
    <>
      {children}
      <Toaster {...toasterProps} />
    </>
  );
}

ToastProvider.displayName = "ToastProvider";
