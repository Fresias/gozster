import * as React from "react";

/** `useLayoutEffect` avisa en el servidor; ahí no hay nada que medir ni enfocar. */
const useEfectoTemprano = typeof document === "undefined" ? React.useEffect : React.useLayoutEffect;

/**
 * Retorno de foco de las ventanas (`Dialog` y `Sheet`): al cerrar, el foco vuelve a lo que lo tenía
 * al abrir, se haya usado o no un disparador propio. Es el único lugar que lo resuelve.
 *
 * `abierto` es lo pedido por quien la usa; `visible` incluye la animación de salida: mientras dura,
 * el <dialog> modal sigue abierto y lo de afuera es inerte, así que el foco vuelve recién después.
 */
export function useRetornoFoco(
  abierto: boolean,
  visible: boolean,
  ventana: React.RefObject<HTMLDialogElement | null>,
): void {
  const previo = React.useRef<HTMLElement | null>(null);
  const estabaAbierto = React.useRef(false);

  // Se lee al dibujar: un `autoFocus` de adentro mueve el foco antes de que corra cualquier efecto.
  if (abierto && !estabaAbierto.current && typeof document !== "undefined") {
    const activo = document.activeElement;
    if (activo instanceof HTMLElement && activo !== document.body && !ventana.current?.contains(activo)) {
      previo.current = activo;
    }
  }
  useEfectoTemprano(() => {
    estabaAbierto.current = abierto;
  }, [abierto]);

  React.useEffect(() => {
    if (visible) return;
    const el = previo.current;
    previo.current = null;
    if (!el || !el.isConnected) return;
    const activo = document.activeElement;
    // Si alguien ya movió el foco a otro lado de la página, se respeta.
    if (!activo || activo === document.body || ventana.current?.contains(activo)) el.focus();
  }, [visible, ventana]);

  // Si quien la usa la desmonta estando abierta (`if (!isOpen) return null`), el foco vuelve igual.
  React.useEffect(
    () => () => {
      // No se borra: en StrictMode esta limpieza corre con la ventana aún montada.
      const el = previo.current;
      if (!el || !el.isConnected) return;
      const activo = document.activeElement;
      if (!activo || activo === document.body) el.focus();
    },
    [],
  );
}

export interface VentanaContextValue {
  /** Guardando: la ventana no se cierra y su formulario no se envía. */
  ocupado: boolean;
  /** Id que toma el título si no trae uno propio: la ventana ya se nombra con él. */
  tituloId: string;
  /** Un título con id propio lo avisa, salvo que la ventana ya tenga su nombre. */
  registrarTitulo?: (id: string | null) => void;
}

/** Lo que una ventana (`Dialog` o `Sheet`) comparte con sus partes. */
export const VentanaContext = React.createContext<VentanaContextValue | null>(null);

/**
 * Nombre accesible automático: el del título de adentro. Con `nombrePropio` (la ventana trae su
 * `aria-label` o `aria-labelledby`) no hace falta que el título avise nada ni redibujar la ventana.
 */
export function useNombreVentana(ocupado: boolean, nombrePropio: boolean): { valor: VentanaContextValue; tituloId: string } {
  const tituloId = `${React.useId()}-titulo`;
  const [registrado, setRegistrado] = React.useState<string | null>(null);
  const valor = React.useMemo(
    () => ({ ocupado, tituloId, registrarTitulo: nombrePropio ? undefined : setRegistrado }),
    [ocupado, tituloId, nombrePropio],
  );
  return { valor, tituloId: registrado ?? tituloId };
}

/** Id del título: el propio o el que le da la ventana. */
export function useTituloVentana(idPropio?: string): string | undefined {
  const ventana = React.useContext(VentanaContext);
  const id = idPropio ?? ventana?.tituloId;
  const registrar = ventana?.registrarTitulo;
  useEfectoTemprano(() => {
    if (!registrar || !idPropio) return;
    registrar(idPropio);
    return () => registrar(null);
  }, [registrar, idPropio]);
  return id;
}

export type FormularioVentanaProps = React.FormHTMLAttributes<HTMLFormElement>;

/**
 * Envío de un formulario dentro de una ventana ocupada: se descarta (doble clic, Enter repetido).
 * El botón de enviar se deshabilita con el `ocupado` de quien lo dibuja.
 */
export function useEnvioVentana(onSubmit?: React.FormEventHandler<HTMLFormElement>) {
  const ocupado = React.useContext(VentanaContext)?.ocupado ?? false;
  const enviar = (e: Parameters<React.FormEventHandler<HTMLFormElement>>[0]): void => {
    if (ocupado) {
      e.preventDefault();
      return;
    }
    // Se devuelve lo que devuelva el manejador (suele ser una promesa) para poder esperarlo.
    return onSubmit?.(e);
  };
  return { ocupado, enviar };
}
