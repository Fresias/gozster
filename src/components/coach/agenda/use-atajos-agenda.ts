"use client";

import * as React from "react";
import { useEstaVisible } from "@/lib/seccion-visible";
import type { Agenda } from "./use-agenda";

interface AtajosAgenda extends Pick<Agenda, "setVista" | "irAHoy" | "navegarFecha"> {
  crearAbierto: boolean;
  anotarAbierto: boolean;
  cancelDialogAbierto: boolean;
  editDialogAbierto: boolean;
}

/** T, D, S, M y flechas en toda la página, salvo escribiendo o con un diálogo abierto. */
export function useAtajosAgenda({
  setVista,
  irAHoy,
  navegarFecha,
  crearAbierto,
  anotarAbierto,
  cancelDialogAbierto,
  editDialogAbierto,
}: AtajosAgenda) {
  // Atajos de teclado (Sección 4). GOZS-1581: solo con la Agenda a la vista (oculta sigue montada).
  const estaVisible = useEstaVisible();
  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!estaVisible()) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (
        crearAbierto ||
        anotarAbierto ||
        cancelDialogAbierto ||
        editDialogAbierto
      ) {
        return;
      }

      const key = e.key.toUpperCase();
      if (key === "T") {
        e.preventDefault();
        irAHoy();
      } else if (key === "D") {
        e.preventDefault();
        setVista("dia");
      } else if (key === "S") {
        e.preventDefault();
        setVista("semana");
      } else if (key === "M") {
        e.preventDefault();
        setVista("mes");
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        navegarFecha(-1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        navegarFecha(1);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [estaVisible, irAHoy, navegarFecha, setVista, cancelDialogAbierto, editDialogAbierto]);
}
