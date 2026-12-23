"use client";

import * as React from "react";
import { ChipButton } from "@/components/ui/chip";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";
import { AlertCircle, Check, Pencil, Trash2 } from "@/components/ui/icons";
import { ConfirmacionStudio } from "@/components/coach/confirmaciones";
import { StudioButton } from "@/components/coach/glass";
import {
  MAX_LARGO_MENSAJE_PREDETERMINADO,
  MENSAJES_PREDETERMINADOS_INICIALES,
  actualizarMensajePredeterminado,
  borrarMensajePredeterminado,
  cargarMensajesPredeterminados,
  crearMensajePredeterminado,
  normalizarTextoPredeterminado,
  type MensajePredeterminado,
} from "@/lib/mensajes-predeterminados";

export interface ChatMensajesPredeterminadosProps {
  /** Modo real: lee y escribe en `mensajes_predeterminados`. Demo: lista local, sin red. */
  isLive: boolean;
  /** Envía el texto elegido al hilo abierto (un toque). */
  onEnviar: (texto: string) => void;
}

const demoInicial = (): MensajePredeterminado[] =>
  MENSAJES_PREDETERMINADOS_INICIALES.map((texto, orden) => ({ id: `demo-${orden}`, texto, orden }));

/**
 * GOZS-1706: fila de mensajes predeterminados del entrenador sobre el redactor del chat.
 * Un toque envía; «Editar» permite agregar, cambiar y borrar los propios.
 */
export function ChatMensajesPredeterminados({ isLive, onEnviar }: ChatMensajesPredeterminadosProps) {
  const [mensajes, setMensajes] = React.useState<MensajePredeterminado[]>(() =>
    isLive ? [] : demoInicial(),
  );
  const [cargando, setCargando] = React.useState(isLive);
  const [error, setError] = React.useState<string | null>(null);
  const [editando, setEditando] = React.useState(false);
  const [borradores, setBorradores] = React.useState<Record<string, string>>({});
  const [nuevo, setNuevo] = React.useState("");
  const [isSaving, setIsSaving] = React.useState(false);
  const guardandoRef = React.useRef(false);
  /** Mensaje por borrar. El texto queda guardado para que no se vacíe durante la animación de salida. */
  const [porBorrar, setPorBorrar] = React.useState<MensajePredeterminado | null>(null);
  const [borrarAbierto, setBorrarAbierto] = React.useState(false);

  const cargar = React.useCallback(async () => {
    if (!isLive) return;
    setCargando(true);
    setError(null);
    try {
      setMensajes(await cargarMensajesPredeterminados());
    } catch {
      setError("No pudimos cargar tus mensajes predeterminados.");
    } finally {
      setCargando(false);
    }
  }, [isLive]);

  React.useEffect(() => {
    void cargar();
  }, [cargar]);

  /** `isSaving` atómico: una sola escritura a la vez, sin envíos dobles. */
  const conGuardado = async (accion: () => Promise<void>, mensajeError: string) => {
    if (guardandoRef.current) return;
    guardandoRef.current = true;
    setIsSaving(true);
    setError(null);
    try {
      await accion();
    } catch {
      setError(mensajeError);
    } finally {
      guardandoRef.current = false;
      setIsSaving(false);
    }
  };

  const agregar = () => {
    const texto = normalizarTextoPredeterminado(nuevo);
    if (!texto) return;
    const orden = mensajes.reduce((max, m) => Math.max(max, m.orden + 1), 0);
    void conGuardado(async () => {
      const creado = isLive
        ? await crearMensajePredeterminado(texto, orden)
        : { id: `demo-${Date.now()}`, texto, orden };
      setMensajes((prev) => [...prev, creado]);
      setNuevo("");
    }, "No pudimos agregar el mensaje.");
  };

  const guardarCambio = (id: string) => {
    const texto = normalizarTextoPredeterminado(borradores[id] ?? "");
    if (!texto) return;
    void conGuardado(async () => {
      if (isLive) await actualizarMensajePredeterminado(id, texto);
      setMensajes((prev) => prev.map((m) => (m.id === id ? { ...m, texto } : m)));
      setBorradores(({ [id]: _descartado, ...resto }) => resto);
    }, "No pudimos guardar el cambio.");
  };

  const borrar = (id: string) => {
    void conGuardado(async () => {
      if (isLive) await borrarMensajePredeterminado(id);
      setMensajes((prev) => prev.filter((m) => m.id !== id));
      setBorradores(({ [id]: _descartado, ...resto }) => resto);
      setBorrarAbierto(false);
    }, "No pudimos borrar el mensaje.");
  };

  const errorMsg = error ? (
    <p className="s-msj s-msj--error" role="alert" data-testid="chat-predeterminados-error">
      <AlertCircle className="s-ic s-ic-16" aria-hidden="true" />
      {error}
      {mensajes.length === 0 && !editando && (
        <StudioButton type="button" variant="link" size="sm" onClick={() => void cargar()}>
          Reintentar
        </StudioButton>
      )}
    </p>
  ) : null;

  if (editando) {
    return (
      <div className="flex min-w-0 flex-col gap-2 self-stretch" data-testid="chat-predeterminados-editor">
        <div className="flex items-center justify-between gap-2">
          <span className="s-t-sec text-muted-foreground">Tus mensajes predeterminados</span>
          <StudioButton
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setEditando(false);
              setBorradores({});
              setError(null);
            }}
            data-testid="chat-predeterminados-listo"
          >
            Listo
          </StudioButton>
        </div>
        <ul className="flex max-h-48 flex-col gap-2 overflow-y-auto">
          {mensajes.map((m) => {
            const borrador = borradores[m.id];
            const cambiado = borrador !== undefined && borrador.trim() !== m.texto;
            const valido = normalizarTextoPredeterminado(borrador ?? "") !== null;
            return (
              <li key={m.id} className="flex items-center gap-2">
                <Input
                  type="text"
                  value={borrador ?? m.texto}
                  maxLength={MAX_LARGO_MENSAJE_PREDETERMINADO}
                  onChange={(e) => setBorradores((prev) => ({ ...prev, [m.id]: e.target.value }))}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter") return;
                    e.preventDefault();
                    if (cambiado) guardarCambio(m.id);
                  }}
                  aria-label={`Editar «${m.texto}»`}
                  className="min-w-0 flex-1"
                  data-testid="chat-predeterminado-input"
                />
                {cambiado && (
                  <IconButton
                    aria-label={`Guardar «${borrador?.trim()}»`}
                    variant="outline"
                    onClick={() => guardarCambio(m.id)}
                    disabled={isSaving || !valido}
                    data-testid="chat-predeterminado-guardar"
                  >
                    <Check className="s-ic s-ic-16" aria-hidden="true" />
                  </IconButton>
                )}
                <IconButton
                  aria-label={`Borrar «${m.texto}»`}
                  onClick={() => {
                    setError(null);
                    setPorBorrar(m);
                    setBorrarAbierto(true);
                  }}
                  disabled={isSaving}
                  data-testid="chat-predeterminado-borrar"
                >
                  <Trash2 className="s-ic s-ic-16" aria-hidden="true" />
                </IconButton>
              </li>
            );
          })}
        </ul>
        {/* Vive dentro del formulario del redactor: sin <form> anidado, Enter se resuelve acá. */}
        <div className="flex gap-2">
          <Input
            type="text"
            value={nuevo}
            maxLength={MAX_LARGO_MENSAJE_PREDETERMINADO}
            onChange={(e) => setNuevo(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              agregar();
            }}
            placeholder="Nuevo mensaje predeterminado"
            aria-label="Nuevo mensaje predeterminado"
            className="min-w-0 flex-1"
            data-testid="chat-predeterminado-nuevo"
          />
          <StudioButton
            type="button"
            variant="outline"
            onClick={agregar}
            disabled={isSaving || normalizarTextoPredeterminado(nuevo) === null}
            data-testid="chat-predeterminado-agregar"
          >
            Agregar
          </StudioButton>
        </div>
        {borrarAbierto ? null : errorMsg}
        <ConfirmacionStudio
          open={borrarAbierto}
          onOpenChange={setBorrarAbierto}
          title="¿Borrar este mensaje?"
          description={`«${porBorrar?.texto ?? ""}» deja de estar en tus mensajes predeterminados.`}
          confirmLabel="Borrar mensaje"
          busyLabel="Borrando…"
          destructive
          busy={isSaving}
          error={error}
          onConfirm={() => porBorrar && borrar(porBorrar.id)}
          data-testid="chat-predeterminado-confirmar-borrado"
        />
      </div>
    );
  }

  return (
    // `.s-chat-redacta` fija `align-items: flex-end`: `self-stretch` hace que la fila ocupe el ancho
    // del redactor y los chips scrolleen dentro del cajón en vez de salirse por la izquierda.
    <div className="flex min-w-0 flex-col gap-1 self-stretch" data-testid="chat-predeterminados">
      <div className="flex items-center gap-2">
        <div
          className="flex min-w-0 flex-1 gap-2 overflow-x-auto"
          role="group"
          aria-label="Mensajes predeterminados"
        >
          {cargando ? (
            <span className="s-t-sec text-subtle-foreground">Cargando mensajes…</span>
          ) : mensajes.length === 0 ? (
            <span className="s-t-sec text-subtle-foreground">Sin mensajes predeterminados</span>
          ) : (
            mensajes.map((m) => (
              <ChipButton
                key={m.id}
                onClick={() => onEnviar(m.texto)}
                className="shrink-0"
                data-testid="chat-predeterminado"
              >
                {m.texto}
              </ChipButton>
            ))
          )}
        </div>
        <IconButton
          aria-label="Editar mensajes predeterminados"
          onClick={() => setEditando(true)}
          disabled={cargando}
          data-testid="chat-predeterminados-editar"
        >
          <Pencil className="s-ic s-ic-16" aria-hidden="true" />
        </IconButton>
      </div>
      {errorMsg}
    </div>
  );
}
