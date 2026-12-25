import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { ClasesHoyAtajosChat } from "@/components/coach/clases-hoy-atajos-chat";
import { ParaRevisarHoy } from "@/components/coach/para-revisar-hoy";
import { fireEvent, render } from "@/test-utils/no-demo-literals";
import { useClasesStore } from "@/store/use-clases-store";
import { useChatStore } from "@/store/use-chat-store";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import type { Clase } from "@/types/database.types";

describe("GOZS-393: Coach Studio: Vista Inicio - Bloque 'Clases de hoy' y Atajos de Chat", () => {
  const mockClases: Clase[] = [
    {
      id: "clase-1",
      horario_id: "horario-1",
      actividad: "FUNCIONAL",
      inicio: "2026-11-06T09:00:00Z",
      duracion_minutos: 60,
      capacidad: 15,
      estado: "PROGRAMADA",
      motivo_cancelacion: null,
      created_at: "2026-11-01T00:00:00Z",
      updated_at: "2026-11-01T00:00:00Z",
    },
    {
      id: "clase-2",
      horario_id: "horario-2",
      actividad: "BOXEO",
      inicio: "2026-11-06T18:00:00Z",
      duracion_minutos: 60,
      capacidad: 12,
      estado: "PROGRAMADA",
      motivo_cancelacion: null,
      created_at: "2026-11-01T00:00:00Z",
      updated_at: "2026-11-01T00:00:00Z",
    },
  ];

  const mockReservas = [
    { clase_id: "clase-2", estado: "ANOTADO" },
    { clase_id: "clase-2", estado: "ANOTADO" },
    { clase_id: "clase-2", estado: "ANOTADO" },
    { clase_id: "clase-2", estado: "CANCELADO" }, // No debe sumar
  ];

  beforeEach(() => {
    useClasesStore.setState({
      clases: [],
      agendaReservas: [],
      testAhora: "2026-11-06T12:00:00Z",
    });
    useChatStore.setState({
    });
    useCoachStudioStore.setState({
      chatAlumnoId: null,
      isChatOpen: false,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("GIVEN clases programadas para el día actual WHEN se visualiza la sección 'Clases de hoy' en /studio THEN cada tarjeta muestra horario de inicio, disciplina y cupos ocupados/totales", () => {
    const html = renderToString(
      <ClasesHoyAtajosChat
        clases={mockClases}
        reservas={mockReservas}
        fechaReferencia="2026-11-06T12:00:00Z"
      />
    );

    // Contenedor principal y título
    expect(html).toContain('data-testid="clases-hoy-container"');
    expect(html).toContain("Clases de hoy");
    // Objetivo Inicio.html: sin contador junto al título
    expect(html).not.toContain('data-testid="clases-hoy-badge-count"');

    // Tarjetas y detalles
    expect(html).toContain('data-testid="clases-hoy-list"');
    expect(html).toContain("Funcional");
    expect(html).toContain("0/15");

    expect(html).toContain("Boxeo");
    expect(html).toContain("3/12");

    // Link hacia agenda completa
    expect(html).toContain("/studio/agenda");
    expect(html).toContain(">Ver agenda<");
    expect(html).toContain('data-testid="clases-hoy-nueva"');
    expect(html).toContain("Nueva clase");
  });

  it("GIVEN 0 clases programadas para la jornada THEN muestra EmptyState específico 'Sin clases programadas para hoy.'", () => {
    const html = renderToString(
      <ClasesHoyAtajosChat
        clases={[]}
        fechaReferencia="2026-11-06T12:00:00Z"
      />
    );

    expect(html).toContain('data-testid="clases-hoy-empty"');
    expect(html).toContain("Sin clases programadas para hoy.");
    expect(html).toContain("No hay actividades pautadas en la agenda de la jornada.");
    // Los alumnos sin entrenar están en «Para revisar hoy», no acá
    expect(html).not.toContain('data-testid="seccion-sin-entrenar"');
  });

  it("GIVEN alumnos identificados como 'Sin entrenar +7 días' WHEN se renderiza «Para revisar hoy» THEN lista a cada uno con sus días y su botón de contacto rápido", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-06T12:00:00Z"));
    const onEscribirle = vi.fn();
    const { getByTestId, getAllByTestId } = render(
      <ParaRevisarHoy
        molestias={[]}
        cuotasVencidas={[]}
        sinEntrenar={[
          { alumnoId: "alumno-lucia", alumnoNombre: "Lucía Méndez", ultimoEntreno: "2026-10-29T12:00:00Z" },
          { alumnoId: "alumno-martin", alumnoNombre: "Martín Fierro", ultimoEntreno: "2026-10-27T12:00:00Z" },
        ]}
        onEscribirle={onEscribirle}
      />
    );

    expect(getByTestId("revisar-filtro-sin_entrenar").textContent).toMatch(/^Sin entrenar\s*2$/);
    // Primero quien lleva más días.
    const filas = getAllByTestId("revisar-item-sin-entrenar").map((f) => f.textContent ?? "");
    expect(filas).toHaveLength(2);
    expect(filas[0]).toContain("MF");
    expect(filas[0]).toContain("Martín Fierro");
    expect(filas[0]).toContain("Último entreno hace 10 días");
    expect(filas[1]).toContain("LM");
    expect(filas[1]).toContain("Lucía Méndez");
    expect(filas[1]).toContain("Último entreno hace 8 días");

    const botones = getAllByTestId("revisar-accion-sin_entrenar");
    expect(botones.map((b) => b.getAttribute("aria-label"))).toEqual(["Escribirle a Martín Fierro", "Escribirle a Lucía Méndez"]);
    expect(botones[0]!.textContent).toBe("Escribirle");
    fireEvent.click(botones[1]!);
    expect(onEscribirle).toHaveBeenCalledWith("alumno-lucia");
  });

  it("GIVEN la acción de contacto rápido en openChatForAlumno WHEN se dispara THEN actualiza los stores de chat y studio sin alterar la vista principal", () => {
    // Verificar que openChatForAlumno preselecciona el alumno en useChatStore y abre el chat en useCoachStudioStore
    const targetAlumnoId = "demo-alumno-07-bautista";

    useCoachStudioStore.getState().openChatForAlumno(targetAlumnoId);

    expect(useChatStore.getState().alumnoConversacionId).toBe(targetAlumnoId);
    expect(useCoachStudioStore.getState().chatAlumnoId).toBe(targetAlumnoId);
    expect(useCoachStudioStore.getState().isChatOpen).toBe(true);
  });
});
