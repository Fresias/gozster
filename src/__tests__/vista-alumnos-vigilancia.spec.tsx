import * as React from "react";
import { describe, expect, it, vi } from "vitest";

// GOZS-1445 (QA ronda 1, R-06): la vigilancia de cobros y altas se engancha cuando llegan los datos
// del layout de Studio, en cualquier sección. Un pago registrado en Cobros antes de visitar Inicio
// deja vieja la semilla del directorio: al entrar a Inicio no se muestra ni cuenta como fresca.

vi.mock("@/lib/supabase/client", () => ({
  supabase: {
    auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
    from: () => ({ select: () => Promise.resolve({ data: [], error: null }) }),
    rpc: () => Promise.resolve({ data: [], error: null }),
  },
}));
vi.mock("@/lib/catalogo-ejercicios-cache", () => ({ vigilarSesionCatalogo: () => {} }));
vi.mock("@/lib/identidad-alumno", () => ({ publicarIdentidadValidada: () => {} }));

import { render } from "@/test-utils/no-demo-literals";
import { StudioDatosProvider, type DatosStudio } from "@/components/coach/studio-datos";
import { semillaConsumida, useVistaAlumnos } from "@/store/use-vista-alumnos";
import { useCobrosStore } from "@/store/use-cobros-store";
import type { LiveSupabaseDataset } from "@/services/alumnos-service";

(globalThis as any).React = React;

async function vaciar() {
  for (let i = 0; i < 50; i++) await Promise.resolve();
}

describe("GOZS-1445 · la semilla del directorio queda vieja con un cobro hecho en otra sección", () => {
  it("GIVEN Studio abierto en Cobros WHEN se registra un pago antes de ir a Inicio THEN la semilla ya no vale", async () => {
    const semilla = {
      userId: "coach-vigilancia",
      filtro: { pestana: "activos" as const },
      pagina: { filas: [], siguiente: null },
      conteo: { todos: 0, al_dia: 0, pendiente: 0, nuevos: 0, activos: 0, baja: 0 },
    };
    const datos: DatosStudio = {
      coachName: "Coach",
      userRole: "ENTRENADOR",
      userId: "coach-vigilancia",
      dataset: { alumnos: [], planes: [], dias: [], ejerciciosEnRutina: [], ejercicios: [] } as unknown as LiveSupabaseDataset,
      semillaDirectorio: semilla,
    };
    // El layout monta con cualquier sección (acá, sin Inicio).
    const vista = render(
      <StudioDatosProvider datos={datos}>
        <div>Cobros</div>
      </StudioDatosProvider>,
    );
    await vaciar();
    expect(semillaConsumida(semilla)).toBe(false);
    const v0 = useVistaAlumnos.getState().version;

    // Pago registrado en Cobros: cambia el store de cobros.
    useCobrosStore.setState({ cobros: [...useCobrosStore.getState().cobros] });

    expect(useVistaAlumnos.getState().version).toBe(v0 + 1);
    expect(semillaConsumida(semilla)).toBe(true);
    vista.unmount();
  });
});
