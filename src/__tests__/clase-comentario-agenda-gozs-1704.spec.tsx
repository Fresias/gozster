import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/store/use-clases-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-clases-store")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) =>
      typeof sel === "function" ? sel(mod.useClasesStore.getState()) : mod.useClasesStore.getState(),
    mod.useClasesStore,
  );
  return { ...mod, useClasesStore: hook };
});

vi.mock("@/store/use-offline-queue", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-offline-queue")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) =>
      typeof sel === "function" ? sel(mod.useOfflineQueueStore.getState()) : mod.useOfflineQueueStore.getState(),
    mod.useOfflineQueueStore,
  );
  return { ...mod, useOfflineQueueStore: hook };
});

vi.mock("@/store/use-athlete-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-athlete-store")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) => (sel ? sel(mod.useAthleteStore.getState()) : mod.useAthleteStore.getState()),
    mod.useAthleteStore,
  );
  return { ...mod, useAthleteStore: hook };
});

import { AthleteClasses } from "@/components/athlete/athlete-classes";
import { ClaseBlock, ClassAgenda } from "@/components/coach/class-agenda";
import { supabase } from "@/lib/supabase/client";
import { useClasesStore } from "@/store/use-clases-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import type { Clase } from "@/types/database.types";

const COACH_ID = "11111111-1111-4111-8111-111111111704";
const CLASE_ID = "22222222-2222-4222-8222-222222221704";
const COMENTARIO = "Traer vendas y soga";

function clase(over: Partial<Clase> = {}): Clase {
  return {
    id: CLASE_ID,
    horario_id: null,
    actividad: "FUNCIONAL",
    inicio: "2026-12-22T18:00:00-03:00",
    duracion_minutos: 60,
    capacidad: 10,
    estado: "PROGRAMADA",
    motivo_cancelacion: null,
    nota: null,
    created_at: "2026-12-01T10:00:00Z",
    updated_at: "2026-12-01T10:00:00Z",
    ...over,
  } as Clase;
}

/** Constructor de `supabase.from("clases").update(...)` que guarda el payload y devuelve la fila. */
function espiarUpdate() {
  const payloads: Record<string, unknown>[] = [];
  const q: any = {
    update: (p: Record<string, unknown>) => {
      payloads.push(p);
      return q;
    },
    eq: () => q,
    select: () => q,
    maybeSingle: () =>
      Promise.resolve({ data: { ...clase(), ...payloads.at(-1) }, error: null }),
  };
  const fromSpy = vi.spyOn(supabase, "from").mockReturnValue(q);
  return { payloads, fromSpy };
}

function renderAgendaAtleta(c: Clase) {
  useClasesStore.setState({
    testAhora: "2026-12-22T12:00:00-03:00",
    clases: [c],
    misReservas: [],
    agendaReservas: [],
    actividadesHabilitadas: ["FUNCIONAL"],
    membresia: null,
    plan: null,
    actualizadoAt: "2026-12-22T11:00:00-03:00",
  } as any);
  return renderToStaticMarkup(<AthleteClasses />);
}

describe("GOZS-1704: comentario de la clase editable por el entrenador y visible en la agenda", () => {
  beforeEach(() => {
    useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
    useClasesStore.setState({
      clases: [],
      agendaReservas: [],
      misReservas: [],
      sinCupo: [],
      testAhora: null,
      error: null,
      aviso: null,
    });
    vi.spyOn(supabase.auth, "getUser").mockResolvedValue({
      data: { user: { id: COACH_ID } as any },
      error: null,
    } as any);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe("1. El entrenador escribe o cambia el comentario al editar la clase", () => {
    it("GIVEN una clase con comentario WHEN el entrenador abre «Editar clase» THEN ve el campo de comentario con el texto actual y su contador", () => {
      const c = clase({ nota: COMENTARIO });
      useClasesStore.setState({ clases: [c] });

      const html = renderToStaticMarkup(
        <ClassAgenda clases={[c]} testAhora="2026-12-22T12:00:00-03:00" initialClaseId={c.id} initialEditDialogOpen />,
      );

      const dialogo = html.slice(html.indexOf('data-testid="edit-class-dialog"'));
      expect(dialogo).toContain('data-testid="edit-class-note"');
      expect(dialogo).toContain("Comentario para los alumnos (opcional)");
      expect(dialogo).toMatch(/<textarea[^>]*data-testid="edit-class-note"[^>]*>Traer vendas y soga<\/textarea>/);
      expect(dialogo).toContain(`${COMENTARIO.length}/280`);
    });

    it("GIVEN la clase WHEN guarda la edición con un comentario THEN se escribe en la misma actualización, recortado, y queda en el store", async () => {
      useClasesStore.setState({ clases: [clase()] });
      const { payloads, fromSpy } = espiarUpdate();

      const ok = await useClasesStore.getState().actualizarClase(CLASE_ID, {
        capacidad: 12,
        nota: `  ${COMENTARIO}  `,
      });

      expect(ok).toBe(true);
      expect(fromSpy).toHaveBeenCalledWith("clases");
      expect(payloads).toHaveLength(1);
      expect(payloads[0]).toMatchObject({ capacidad: 12, nota: COMENTARIO });
      expect(useClasesStore.getState().clases[0]?.nota).toBe(COMENTARIO);
    });

    it("GIVEN un comentario guardado WHEN el entrenador lo cambia o lo vacía THEN se reemplaza o se borra (vacío es null, no texto en blanco)", async () => {
      useClasesStore.setState({ clases: [clase({ nota: COMENTARIO })] });
      const { payloads } = espiarUpdate();

      await useClasesStore.getState().actualizarClase(CLASE_ID, { nota: "Hoy: circuito" });
      expect(payloads.at(-1)).toMatchObject({ nota: "Hoy: circuito" });

      await useClasesStore.getState().actualizarClase(CLASE_ID, { nota: "   " });
      expect(payloads.at(-1)).toMatchObject({ nota: null });
      expect(useClasesStore.getState().clases[0]?.nota).toBeNull();
    });

    it("GIVEN una edición sin el campo comentario THEN no se toca el comentario existente", async () => {
      useClasesStore.setState({ clases: [clase({ nota: COMENTARIO })] });
      const { payloads } = espiarUpdate();

      await useClasesStore.getState().actualizarClase(CLASE_ID, { capacidad: 8 });

      expect(payloads[0]).not.toHaveProperty("nota");
    });

    it("GIVEN un comentario de más de 280 caracteres THEN no se envía y se muestra el error", async () => {
      useClasesStore.setState({ clases: [clase()] });
      const { payloads } = espiarUpdate();

      const ok = await useClasesStore.getState().actualizarClase(CLASE_ID, { nota: "x".repeat(281) });

      expect(ok).toBe(false);
      expect(payloads).toHaveLength(0);
      expect(useClasesStore.getState().error).toContain("280");
    });
  });

  describe("2. El comentario guardado se ve en la agenda del entrenador y de los alumnos", () => {
    it("GIVEN una clase con comentario WHEN el entrenador ve la agenda del Studio THEN el bloque de la clase muestra el comentario", () => {
      const html = renderToStaticMarkup(
        <ClaseBlock
          clase={clase({ nota: COMENTARIO })}
          ocupados={2}
          activa={false}
          ahoraMs={new Date("2026-12-22T12:00:00-03:00").getTime()}
          vista="dia"
          top={0}
          height={80}
          onSelect={() => {}}
        />,
      );
      expect(html).toContain('data-testid="class-block-note"');
      expect(html).toContain(COMENTARIO);
    });

    it("GIVEN una clase sin comentario THEN el bloque del Studio no muestra la línea de comentario", () => {
      const html = renderToStaticMarkup(
        <ClaseBlock
          clase={clase()}
          ocupados={2}
          activa={false}
          ahoraMs={new Date("2026-12-22T12:00:00-03:00").getTime()}
          vista="dia"
          top={0}
          height={80}
          onSelect={() => {}}
        />,
      );
      expect(html).not.toContain('data-testid="class-block-note"');
    });

    it("GIVEN una clase con comentario que el alumno todavía NO reservó WHEN ve su agenda THEN lee el comentario", () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-12-22T12:00:00-03:00"));

      const html = renderAgendaAtleta(clase({ nota: COMENTARIO }));

      expect(html).toContain('data-testid="class-booking-card"');
      expect(html).toContain('data-testid="clase-reservada-nota"');
      expect(html).toContain(COMENTARIO);
    });

    it("GIVEN una clase cancelada con comentario WHEN el alumno ve su agenda THEN no muestra el comentario (solo el aviso de cancelada)", () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-12-22T12:00:00-03:00"));

      const html = renderAgendaAtleta(clase({ nota: COMENTARIO, estado: "CANCELADA", motivo_cancelacion: "Feriado" }));

      expect(html).toContain('data-cancelada="true"');
      expect(html).not.toContain(COMENTARIO);
    });
  });
});
