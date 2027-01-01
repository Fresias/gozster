"use client";

import * as React from "react";
import { Calendar } from "@/components/athlete/icons";
import { diasDeRutinaActiva, renglonDiasEntreno } from "@/lib/dias-entreno";
import { useAthleteStore } from "@/store/use-athlete-store";
import { diasEntrenoDe, diasEntrenoSinEnviar, useDiasEntrenoStore } from "@/store/use-dias-entreno-store";

export interface DiasEntrenoEntradaProps {
  /** Se llama en vez de abrir la hoja en el acto (Configuración se cierra primero: sin hoja sobre hoja). */
  onAbrir?: () => void;
  testId?: string;
}

/**
 * Entrada a la hoja «¿Qué días vas a entrenar?»: un renglón en Inicio y otro en Configuración.
 * Dice lo elegido (o invita a elegir) y, si la rutina activa hoy pide más días, lo avisa.
 * No se dibuja hasta que el servidor mandó el bloque de días de este alumno: sin la migración
 * desplegada no se ofrece algo que no se puede guardar.
 */
export function DiasEntrenoEntrada({ onAbrir, testId = "dias-entreno-entrada" }: DiasEntrenoEntradaProps) {
  const alumnoId = useAthleteStore((s) => s.planAlumno?.alumnos[0]?.id ?? null);
  const diasRutina = useAthleteStore((s) => diasDeRutinaActiva(s.planAlumno));
  const disponible = useDiasEntrenoStore((s) => alumnoId !== null && s.usuario === alumnoId);
  const elegidos = useDiasEntrenoStore((s) => diasEntrenoDe(s, alumnoId));
  const sinEnviar = useDiasEntrenoStore((s) => diasEntrenoSinEnviar(s));
  const abrirHoja = useDiasEntrenoStore((s) => s.abrirHoja);

  if (!disponible) return null;

  return (
    <button
      type="button"
      className="a-card a-row"
      aria-haspopup="dialog"
      onClick={onAbrir ?? abrirHoja}
      data-testid={testId}
    >
      <span className="a-rt">
        <b className="a-t-bs">{elegidos ? "Tus días de entrenamiento" : "¿Qué días vas a entrenar?"}</b>
        <small className="a-t-sec">
          {elegidos
            ? `${renglonDiasEntreno(elegidos, diasRutina)}${sinEnviar ? " · se envía cuando vuelva la señal" : ""}`
            : "Elegilos y tu coach los ve"}
        </small>
      </span>
      <Calendar width={18} height={18} className="a-i" />
    </button>
  );
}
