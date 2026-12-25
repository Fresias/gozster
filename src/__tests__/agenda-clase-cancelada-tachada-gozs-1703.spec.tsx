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
import { ClaseBlock } from "@/components/coach/class-agenda";
import { ClasesHoyAtajosChat } from "@/components/coach/clases-hoy-atajos-chat";
import { clasesUsadas } from "@/lib/clases";
import { supabase } from "@/lib/supabase/client";
import { useClasesStore, type ReservaAgenda } from "@/store/use-clases-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { render } from "@/test-utils/no-demo-literals";
import type { Clase, Reserva } from "@/types/database.types";

const COACH_ID = "11111111-1111-4111-8111-111111111703";
const CLASE_VACIA = "22222222-2222-4222-8222-222222221703";
const CLASE_CON_ALUMNO = "22222222-2222-4222-8222-222222221704";
const ALUMNO_ID = "44444444-4444-4444-8444-444444441703";

function clase(over: Partial<Clase> = {}): Clase {
  return {
    id: CLASE_VACIA,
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

function reserva(over: Partial<ReservaAgenda> = {}): ReservaAgenda {
  return {
    id: "33333333-3333-4333-8333-333333331703",
    clase_id: CLASE_CON_ALUMNO,
    alumno_id: ALUMNO_ID,
    alumno_nombre: "Ana Pérez",
    estado: "ANOTADO",
    created_at: "2026-12-01T10:00:00Z",
    updated_at: "2026-12-01T10:00:00Z",
    ...over,
  };
}

describe("GOZS-1703: clase cancelada o suspendida se ve tachada, no desaparece", () => {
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

  it("GIVEN una clase sin inscriptos WHEN el entrenador la cancela THEN se cancela (no se elimina) y queda en la agenda como CANCELADA", async () => {
    useClasesStore.setState({ clases: [clase()] });
    const rpcSpy = vi.spyOn(supabase, "rpc").mockResolvedValue({ data: { id: CLASE_VACIA }, error: null } as any);

    const ok = await useClasesStore.getState().cancelarClase(CLASE_VACIA, "Feriado");

    expect(ok).toBe(true);
    expect(rpcSpy).toHaveBeenCalledWith("cancelar_clase_con_aviso", {
      p_clase_id: CLASE_VACIA,
      p_motivo: "Feriado",
      p_pushear_inicio: true,
    });
    expect(rpcSpy).not.toHaveBeenCalledWith("eliminar_clase_vacia", expect.anything());
    const enAgenda = useClasesStore.getState().clases.find((c) => c.id === CLASE_VACIA);
    expect(enAgenda?.estado).toBe("CANCELADA");
    expect(enAgenda?.motivo_cancelacion).toBe("Feriado");
  });

  it("GIVEN alumnos que habían reservado WHEN se cancela la clase THEN la reserva pasa a ANULADO, se les devuelve el crédito de la semana y se los avisa (RPC con aviso)", async () => {
    const c = clase({ id: CLASE_CON_ALUMNO });
    const r = reserva();
    useClasesStore.setState({ clases: [c], agendaReservas: [r], misReservas: [r as Reserva] });
    const rpcSpy = vi.spyOn(supabase, "rpc").mockResolvedValue({ data: { id: CLASE_CON_ALUMNO }, error: null } as any);

    expect(clasesUsadas(useClasesStore.getState().misReservas, [c])).toBe(1);

    const ok = await useClasesStore.getState().cancelarClase(CLASE_CON_ALUMNO, "Indisposición del entrenador");

    expect(ok).toBe(true);
    // El aviso lo manda `cancelar_clase_con_aviso` (mensaje de chat por alumno afectado).
    expect(rpcSpy).toHaveBeenCalledWith("cancelar_clase_con_aviso", expect.objectContaining({ p_clase_id: CLASE_CON_ALUMNO }));
    const estado = useClasesStore.getState();
    expect(estado.misReservas[0]?.estado).toBe("ANULADO");
    expect(estado.agendaReservas[0]?.estado).toBe("ANULADO");
    expect(clasesUsadas(estado.misReservas, [c])).toBe(0);
  });

  it("GIVEN una clase cancelada hoy WHEN el Studio recarga las clases de hoy THEN la clase sigue en el store (no se filtra)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-22T12:00:00-03:00"));
    const cancelada = clase({ id: CLASE_VACIA, estado: "CANCELADA", motivo_cancelacion: "Lluvia" });
    const programada = clase({ id: CLASE_CON_ALUMNO, inicio: "2026-12-22T19:00:00-03:00" });
    const filas = [cancelada, programada].map((x) => ({ ...x, reservas: [] }));

    // Constructor que respeta los filtros que se le piden: si la consulta excluye CANCELADA, la saca.
    const builder = (() => {
      let datos = filas;
      const q: any = {
        select: () => q,
        gte: () => q,
        lt: () => q,
        neq: (col: string, val: unknown) => {
          datos = datos.filter((f: any) => f[col] !== val);
          return q;
        },
        order: () => Promise.resolve({ data: datos, error: null }),
      };
      return q;
    })();
    vi.spyOn(supabase, "from").mockReturnValue(builder);

    await useClasesStore.getState().cargarClasesHoyStudio("2026-12-22T12:00:00-03:00");

    const ids = useClasesStore.getState().clases.map((c) => c.id);
    expect(ids).toContain(CLASE_VACIA);
    expect(useClasesStore.getState().clases.find((c) => c.id === CLASE_VACIA)?.estado).toBe("CANCELADA");
  });

  it("GIVEN una clase cancelada WHEN se ve la agenda del Studio THEN el bloque aparece tachado y dice Cancelada", () => {
    const html = renderToStaticMarkup(
      <ClaseBlock
        clase={clase({ estado: "CANCELADA" })}
        ocupados={0}
        activa={false}
        ahoraMs={new Date("2026-12-21T12:00:00-03:00").getTime()}
        vista="semana"
        top={0}
        height={56}
        onSelect={() => {}}
      />,
    );
    expect(html).toContain('data-estado="cancelada"');
    expect(html).toMatch(/s-agenda-bloque__tit[^"]*line-through/);
    expect(html).toContain("Cancelada");
  });

  it("GIVEN esa clase WHEN el atleta ve su agenda THEN la tarjeta aparece tachada y con el aviso de cancelada", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-22T12:00:00-03:00"));
    useClasesStore.setState({
      testAhora: "2026-12-22T12:00:00-03:00",
      clases: [clase({ estado: "CANCELADA", motivo_cancelacion: "Feriado" })],
      misReservas: [],
      agendaReservas: [],
      actividadesHabilitadas: ["FUNCIONAL"],
      membresia: null,
      plan: null,
      actualizadoAt: "2026-12-22T11:00:00-03:00",
    } as any);

    const html = renderToStaticMarkup(<AthleteClasses />);

    expect(html).toContain('data-testid="class-booking-card"');
    expect(html).toContain('data-cancelada="true"');
    expect(html).toMatch(/class="a-m line-through/);
    expect(html).toContain("Clase cancelada: Feriado");
  });

  it("GIVEN la clase cancelada THEN no cuenta en las clases de hoy del Inicio del Studio", () => {
    const { getAllByTestId } = render(
      <ClasesHoyAtajosChat
        clases={[
          clase({ id: CLASE_VACIA, estado: "CANCELADA", inicio: "2026-12-15T21:00:00Z" }),
          clase({ id: CLASE_CON_ALUMNO, actividad: "BOXEO", inicio: "2026-12-15T22:00:00Z" }),
        ]}
        reservas={[{ clase_id: CLASE_VACIA, estado: "ANULADO" }]}
        fechaReferencia="2026-12-15T12:00:00Z"
      />,
    );
    const filas = getAllByTestId("clase-hoy-card");
    expect(filas).toHaveLength(1);
    expect(filas[0]?.textContent).toContain("Boxeo");
  });
});
