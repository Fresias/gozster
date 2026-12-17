/**
 * ADR-007 T10g (GOZS-1581) · Contratos de las secciones ocultas de Studio.
 *
 * `SeccionCliente` dejó de ocultar con `<Activity mode="hidden">` (que pausaba los efectos) y oculta con
 * `content-visibility: hidden`: los efectos de la sección oculta siguen vivos. Lo que antes garantizaba
 * `<Activity>` ahora lo garantizan `useEstaVisible` / `useAlCambiarVisibilidad` y estos tests:
 *   (a) oculta, `useSeccionCacheada` no lee;
 *   (b) al volver a mostrarse revalida si la lectura no está fresca, y no si lo está;
 *   (c) los atajos de teclado de la Agenda no actúan con la Agenda oculta;
 *   (d) un `DropdownMenu` abierto se cierra cuando su sección se oculta;
 *   (e) `despuesDelPintado` corre después del cuadro (o del tope), una sola vez, y se puede cancelar.
 */

import * as React from "react";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/client", () => ({
  supabase: {
    rpc: async () => ({ data: [], error: null }),
    channel: () => ({ on: () => ({ subscribe: () => ({}) }), subscribe: () => ({}) }),
    removeChannel: () => {},
  },
}));

import { render } from "@/test-utils/no-demo-literals";
import { ClassAgenda } from "@/components/coach/class-agenda";
import { olvidarSeccionesCacheadas, useSeccionCacheada } from "@/components/coach/secciones/use-seccion-cacheada";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { despuesDelPintado } from "@/lib/despues-del-pintado";
import { SECCION_STUDIO_FRESCURA_MS } from "@/lib/frescura";
import { limpiarCacheFeriados } from "@/lib/feriados";
import { crearSeccionesVisibles, SeccionVisibleContext, type SeccionesVisibles } from "@/lib/seccion-visible";
import { useClasesStore } from "@/store/use-clases-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";

/** Envuelve `children` como la sección `ruta` de un `SeccionCliente` cuya sección visible es `secciones.actual()`. */
function EnSeccion({ secciones, ruta, children }: { secciones: SeccionesVisibles; ruta: string; children: React.ReactNode }) {
  const valor = React.useMemo(() => ({ secciones, ruta }), [secciones, ruta]);
  return <SeccionVisibleContext.Provider value={valor}>{children}</SeccionVisibleContext.Provider>;
}

/** Cambia la sección visible como `SeccionCliente`: fija en el commit y avisa después. */
function mostrar(secciones: SeccionesVisibles, ruta: string) {
  act(() => {
    secciones.fijar(ruta);
    secciones.avisar();
  });
}

async function pasarDelPintado() {
  // `despuesDelPintado` tiene un tope de 50 ms si no hay cuadro.
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60);
  });
}

describe("GOZS-1581 · (a)(b) useSeccionCacheada con la sección oculta", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "requestAnimationFrame", "cancelAnimationFrame"] });
    olvidarSeccionesCacheadas();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function Lector({ cargar }: { cargar: () => Promise<string> }) {
    const valor = useSeccionCacheada("cobros:ADMIN", "coach-1", cargar);
    return <p data-testid="valor">{valor ?? "sin datos"}</p>;
  }

  it("(a) GIVEN la sección montada y oculta THEN no llama a cargar", async () => {
    const secciones = crearSeccionesVisibles("/studio");
    const cargar = vi.fn(async () => "pagos");
    render(
      <EnSeccion secciones={secciones} ruta="/studio/cobros">
        <Lector cargar={cargar} />
      </EnSeccion>,
    );
    await pasarDelPintado();
    expect(cargar).not.toHaveBeenCalled();
  });

  it("(a)(b) GIVEN oculta WHEN se muestra sin lectura previa THEN lee una vez, después del pintado", async () => {
    const secciones = crearSeccionesVisibles("/studio");
    const cargar = vi.fn(async () => "pagos");
    const { getByTestId } = render(
      <EnSeccion secciones={secciones} ruta="/studio/cobros">
        <Lector cargar={cargar} />
      </EnSeccion>,
    );
    await pasarDelPintado();
    mostrar(secciones, "/studio/cobros");
    expect(cargar).not.toHaveBeenCalled();
    await pasarDelPintado();
    expect(cargar).toHaveBeenCalledTimes(1);
    expect(getByTestId("valor").textContent).toBe("pagos");
  });

  it("(b) GIVEN una lectura fresca WHEN se oculta y vuelve a mostrarse THEN no relee", async () => {
    const secciones = crearSeccionesVisibles("/studio/cobros");
    const cargar = vi.fn(async () => "pagos");
    render(
      <EnSeccion secciones={secciones} ruta="/studio/cobros">
        <Lector cargar={cargar} />
      </EnSeccion>,
    );
    await pasarDelPintado();
    expect(cargar).toHaveBeenCalledTimes(1);
    mostrar(secciones, "/studio");
    mostrar(secciones, "/studio/cobros");
    await pasarDelPintado();
    expect(cargar).toHaveBeenCalledTimes(1);
  });

  it("(b) GIVEN una lectura vieja (fuera de la ventana de frescura) WHEN vuelve a mostrarse THEN revalida", async () => {
    const secciones = crearSeccionesVisibles("/studio/cobros");
    const cargar = vi.fn(async () => "pagos");
    render(
      <EnSeccion secciones={secciones} ruta="/studio/cobros">
        <Lector cargar={cargar} />
      </EnSeccion>,
    );
    await pasarDelPintado();
    expect(cargar).toHaveBeenCalledTimes(1);
    mostrar(secciones, "/studio");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SECCION_STUDIO_FRESCURA_MS + 1_000);
    });
    // Oculta, aunque la lectura venza, no relee.
    expect(cargar).toHaveBeenCalledTimes(1);
    mostrar(secciones, "/studio/cobros");
    await pasarDelPintado();
    expect(cargar).toHaveBeenCalledTimes(2);
  });
});

describe("GOZS-1581 · (c) atajos de teclado de la Agenda", () => {
  // El DOM de prueba no trae `window`: la Agenda escucha `keydown` ahí, así que se usa un EventTarget.
  let ventana: EventTarget;
  const tecla = (key: string) => {
    const e = Object.assign(new Event("keydown", { cancelable: true }), { key });
    act(() => {
      ventana.dispatchEvent(e);
    });
  };
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  beforeEach(() => {
    ventana = new EventTarget();
    vi.stubGlobal("window", ventana);
    limpiarCacheFeriados();
    useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
    useClasesStore.setState({
      vista: "semana",
      clases: [],
      agendaReservas: [],
      profesoresPorClase: {},
      feedbacksPorReserva: {},
      testAhora: null,
      cargando: false,
      error: null,
      cargarAgenda: vi.fn().mockResolvedValue(undefined),
      subscribeToRealtime: () => () => {},
    });
  });

  function agenda(secciones: SeccionesVisibles) {
    return render(
      <EnSeccion secciones={secciones} ruta="/studio/agenda">
        <ClassAgenda isLiveMode testAhora="2026-12-22T12:00:00-03:00" initialClases={[]} initialReservas={[]} />
      </EnSeccion>,
    );
  }

  it("GIVEN la Agenda oculta (otra sección a la vista) WHEN el coach aprieta M THEN la vista no cambia", () => {
    const { unmount } = agenda(crearSeccionesVisibles("/studio/cobros"));
    tecla("m");
    expect(useClasesStore.getState().vista).toBe("semana");
    unmount();
  });

  it("GIVEN la Agenda a la vista WHEN el coach aprieta M THEN pasa a la vista mes (control)", () => {
    const { unmount } = agenda(crearSeccionesVisibles("/studio/agenda"));
    tecla("m");
    expect(useClasesStore.getState().vista).toBe("mes");
    unmount();
  });
});

describe("GOZS-1581 · (d) DropdownMenu al ocultarse su sección", () => {
  it("GIVEN un menú abierto WHEN su sección se oculta THEN se cierra (onOpenChange(false))", () => {
    const secciones = crearSeccionesVisibles("/studio/cobros");
    const onOpenChange = vi.fn();
    render(
      <EnSeccion secciones={secciones} ruta="/studio/cobros">
        <DropdownMenu open onOpenChange={onOpenChange}>
          <DropdownMenuTrigger>Acciones</DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem>Editar</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </EnSeccion>,
    );
    expect(onOpenChange).not.toHaveBeenCalled();
    mostrar(secciones, "/studio");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("GIVEN un menú cerrado WHEN su sección se oculta THEN no hace nada", () => {
    const secciones = crearSeccionesVisibles("/studio/cobros");
    const onOpenChange = vi.fn();
    render(
      <EnSeccion secciones={secciones} ruta="/studio/cobros">
        <DropdownMenu open={false} onOpenChange={onOpenChange}>
          <DropdownMenuTrigger>Acciones</DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem>Editar</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </EnSeccion>,
    );
    mostrar(secciones, "/studio");
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});

describe("GOZS-1581 · (e) despuesDelPintado", () => {
  let cuadros: FrameRequestCallback[];
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    cuadros = [];
    vi.stubGlobal("window", {
      requestAnimationFrame: (cb: FrameRequestCallback) => cuadros.push(cb),
      cancelAnimationFrame: (id: number) => {
        cuadros[id - 1] = () => {};
      },
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("GIVEN un cuadro WHEN corre su callback THEN fn corre en la tarea siguiente, no dentro del cuadro, y una sola vez", () => {
    const fn = vi.fn();
    despuesDelPintado(fn);
    expect(fn).not.toHaveBeenCalled();
    cuadros[0]!(0);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(0);
    expect(fn).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(100);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("GIVEN que no hay cuadro WHEN pasa el tope de 50 ms THEN fn corre igual, una sola vez", () => {
    const fn = vi.fn();
    despuesDelPintado(fn);
    vi.advanceTimersByTime(49);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fn).toHaveBeenCalledTimes(1);
    cuadros[0]!(0);
    vi.advanceTimersByTime(100);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("GIVEN cancelado WHEN llegan el cuadro y el tope THEN fn no corre", () => {
    const fn = vi.fn();
    const cancelar = despuesDelPintado(fn);
    cancelar();
    cuadros[0]?.(0);
    vi.advanceTimersByTime(100);
    expect(fn).not.toHaveBeenCalled();
  });
});
