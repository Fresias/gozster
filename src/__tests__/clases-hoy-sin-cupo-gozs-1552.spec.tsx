import * as React from "react";
import { describe, expect, it } from "vitest";
import { render } from "@/test-utils/no-demo-literals";
import { ClasesHoyAtajosChat } from "@/components/coach/clases-hoy-atajos-chat";
import type { Clase } from "@/types/database.types";

const clase = (id: string, actividad: string, inicio: string, capacidad: number | null): Clase =>
  ({
    id,
    horario_id: null,
    actividad,
    inicio,
    duracion_minutos: 60,
    capacidad,
    estado: "PROGRAMADA",
    motivo_cancelacion: null,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
  }) as unknown as Clase;

function filas(clases: Clase[], reservas: { clase_id: string; estado: string }[]) {
  const { getAllByTestId } = render(
    <ClasesHoyAtajosChat clases={clases} reservas={reservas} fechaReferencia="2026-12-15T12:00:00Z" />
  );
  return getAllByTestId("clase-hoy-card").map((el) => el.textContent ?? "");
}

describe("GOZS-1552: Clases de hoy con capacidad nula", () => {
  it("GIVEN una clase de hoy con capacidad nula WHEN el coach abre Inicio THEN la fila muestra solo los ocupados, sin null/undefined/NaN", () => {
    const [sinCupo, conCupo] = filas(
      [
        clase("clase-sin-cupo", "FUNCIONAL", "2026-12-15T21:00:00Z", null),
        clase("clase-con-cupo", "BOXEO", "2026-12-15T22:30:00Z", 12),
      ],
      [
        { clase_id: "clase-sin-cupo", estado: "ANOTADO" },
        { clase_id: "clase-sin-cupo", estado: "ANOTADO" },
        { clase_id: "clase-con-cupo", estado: "ANOTADO" },
      ]
    );

    expect(sinCupo).toContain("Funcional");
    expect(sinCupo).toContain("2 inscriptos");
    expect(sinCupo).not.toMatch(/null|undefined|NaN/);
    expect(sinCupo).not.toContain("/");
    // La clase con cupo conserva el formato "ocupados / capacidad".
    expect(conCupo).toContain("1 / 12");
  });

  it("usa singular con un inscripto y muestra 0 inscriptos sin reservas", () => {
    const [uno, cero] = filas(
      [
        clase("c1", "FUNCIONAL", "2026-12-15T21:00:00Z", null),
        clase("c2", "BOXEO", "2026-12-15T22:30:00Z", null),
      ],
      [{ clase_id: "c1", estado: "ANOTADO" }]
    );

    expect(uno).toContain("1 inscripto");
    expect(uno).not.toContain("1 inscriptos");
    expect(cero).toContain("0 inscriptos");
    expect(`${uno}${cero}`).not.toMatch(/null|undefined|NaN/);
  });
});
