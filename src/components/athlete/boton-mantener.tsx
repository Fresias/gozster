"use client";

// GOZS-1846 (v10 · pieza 03): botón «mantené para confirmar».
// - Puntero: pointerdown arranca un temporizador de MANTENER_MS; soltar, salir o cancelar antes lo corta.
// - Teclado: Enter o Espacio mantenidos hacen lo mismo (keydown arranca, keyup corta).
// - Tecnologías de asistencia (click sin puntero, `detail === 0`): doble confirmación; la primera
//   activación arma el botón y la segunda confirma.
import * as React from "react";

/** Mismo valor que la animación `a-mantener-llena` (1,2 s). */
export const MANTENER_MS = 1200;

export interface BotonMantenerProps {
  onCompletar: () => void;
  disabled?: boolean;
  className?: string;
  testId?: string;
  children: React.ReactNode;
  /** Texto mientras está armado por la doble confirmación. */
  textoArmado?: string;
}

export function BotonMantener({
  onCompletar,
  disabled = false,
  className = "",
  testId,
  children,
  textoArmado = "Confirmá otra vez",
}: BotonMantenerProps) {
  const [manteniendo, setManteniendo] = React.useState(false);
  const [armado, setArmado] = React.useState(false);
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const completarRef = React.useRef(onCompletar);
  completarRef.current = onCompletar;

  const cortar = React.useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setManteniendo(false);
  }, []);

  const empezar = () => {
    if (disabled || timerRef.current !== null) return;
    setManteniendo(true);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      setManteniendo(false);
      setArmado(false);
      completarRef.current();
    }, MANTENER_MS);
  };

  React.useEffect(() => cortar, [cortar]);
  React.useEffect(() => {
    if (disabled) cortar();
  }, [disabled, cortar]);

  const esTeclaHold = (key: string) => key === "Enter" || key === " ";

  return (
    <>
    <button
      type="button"
      className={`a-mantener ${className}`.trim()}
      data-testid={testId}
      data-manteniendo={manteniendo ? "true" : "false"}
      data-armado={armado ? "true" : undefined}
      disabled={disabled}
      aria-describedby={testId ? `${testId}-ayuda` : undefined}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        empezar();
      }}
      onPointerUp={cortar}
      onPointerLeave={cortar}
      onPointerCancel={cortar}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (!esTeclaHold(e.key)) return;
        // Sin click nativo: el teclado confirma solo manteniendo.
        e.preventDefault();
        if (!e.repeat) empezar();
      }}
      onKeyUp={(e) => {
        if (!esTeclaHold(e.key)) return;
        e.preventDefault();
        cortar();
      }}
      onBlur={cortar}
      onClick={(e) => {
        // Click con puntero (detail ≥ 1): lo resuelve el hold. Activación sin puntero: doble confirmación.
        if (e.detail !== 0 || disabled) return;
        if (armado) {
          setArmado(false);
          completarRef.current();
        } else {
          setArmado(true);
        }
      }}
    >
      <span className="a-mantener-llena" aria-hidden="true" />
      <span>{armado ? textoArmado : children}</span>
    </button>
    {testId && (
      <span id={`${testId}-ayuda`} className="sr-only">
        Mantené presionado 1,2 segundos, o activalo dos veces seguidas.
      </span>
    )}
    </>
  );
}
