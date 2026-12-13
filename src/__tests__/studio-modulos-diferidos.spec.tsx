import * as React from "react";
import { renderToReadableStream, renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StudentDetailProps } from "@/components/coach/student-detail";
import { MOCK_ALUMNOS } from "@/__tests__/fixtures/coach-mock-data";
import type { Perfil } from "@/types/database.types";

/**
 * GOZS-1449 (T-25) · Módulos de Studio fuera del camino inicial.
 *
 * `next/dynamic` se resuelve como en el build de App Router (`app-dynamic`): en Vitest el paquete
 * apunta a la variante de Pages, que no hace SSR del módulo diferido sin `preloadAll`.
 */
vi.mock("next/dynamic", async () => {
  const mod = (await import("next/dist/shared/lib/app-dynamic")) as unknown as { default: unknown };
  return { default: mod.default };
});

const FICHA = "@/components/coach/student-detail";
const DIFERIDA = "@/components/coach/student-detail-diferida";

const alumno: Perfil = {
  ...MOCK_ALUMNOS[0]!,
  id: "00000000-0000-4000-8000-0000000a1449",
  nombre_completo: "Valentina Ocampo",
  email: "valentina.ocampo@ficticio.ar",
  estado_membresia: "ACTIVA",
  rol: "ALUMNO",
  fecha_baja: null,
};

const props: StudentDetailProps = {
  alumno,
  activeTab: "rutina_actual",
  onTabChange: () => {},
  onBack: () => {},
  rutinaActiva: null,
  historialPlanes: [],
  dias: [],
  ejerciciosEnRutina: [],
  ejerciciosCatalogo: [],
  onOpenHistoricalLoads: () => {},
  onClonarUltimaRutina: async () => null,
  isOffline: false,
};

async function leerTodo(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  const dec = new TextDecoder();
  let html = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return html;
    html += dec.decode(value, { stream: true });
  }
}

/** Primer tramo que el servidor manda (antes de que se resuelva lo suspendido). */
async function leerPrimerTramo(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader();
  const { value } = await reader.read();
  return { html: new TextDecoder().decode(value), reader };
}

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  vi.doUnmock(FICHA);
  vi.restoreAllMocks();
});

describe("GOZS-1449 · Escenario trampa: la ficha diferida por URL directa en frío", () => {
  it("GIVEN /studio?alumno=<id> en una carga en frío WHEN el servidor renderiza la ficha diferida THEN la ficha sale en el HTML (no queda solo el esqueleto)", async () => {
    const { StudentDetailDiferida } = await import(DIFERIDA);
    const errores: unknown[] = [];
    const stream = await renderToReadableStream(<StudentDetailDiferida {...props} />, {
      onError: (e) => void errores.push(e),
    });
    await stream.allReady;
    const html = await leerTodo(stream);

    // Un `dynamic(..., { ssr: false })` deja acá el esqueleto y un error de bailout: la URL directa en blanco.
    expect(errores).toEqual([]);
    expect(html).toContain('data-testid="student-detail-header"');
    expect(html).toContain("Valentina Ocampo");
  });
});

describe("GOZS-1449 · Un módulo diferido muestra su esqueleto mientras carga", () => {
  it("GIVEN el chunk de la ficha todavía bajando WHEN se abre la ficha THEN se ve el esqueleto y después la ficha, sin error", async () => {
    let soltar!: () => void;
    const bajando = new Promise<void>((r) => (soltar = r));
    vi.doMock(FICHA, async () => {
      const real = await vi.importActual<typeof import("@/components/coach/student-detail")>(FICHA);
      await bajando;
      return real;
    });
    const { StudentDetailDiferida } = await import(DIFERIDA);
    const errores: unknown[] = [];
    // Dentro de la página, como en Inicio: el servidor manda primero el armazón con el esqueleto.
    const stream = await renderToReadableStream(
      <main>
        <h1>Inicio</h1>
        <StudentDetailDiferida {...props} />
      </main>,
      { onError: (e) => void errores.push(e) },
    );

    const { html: primero, reader } = await leerPrimerTramo(stream);
    expect(primero).toContain('data-testid="ficha-alumno-esqueleto"');
    expect(primero).toContain('aria-busy="true"');
    expect(primero).not.toContain('data-testid="student-detail-header"');

    soltar();
    let resto = "";
    const dec = new TextDecoder();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      resto += dec.decode(value, { stream: true });
    }
    expect(errores).toEqual([]);
    expect(resto).toContain('data-testid="student-detail-header"');
    expect(resto).toContain("Valentina Ocampo");
  });
});

describe("GOZS-1449 · Escenario trampa: sin señal, un panel diferido que nunca cargó", () => {
  it("GIVEN el chunk de la ficha no se puede bajar (sin red) WHEN se abre la ficha THEN el error sube al límite de error de Studio (no se traga ni deja la pantalla vacía)", async () => {
    const sinRed = new TypeError("Failed to fetch dynamically imported module");
    vi.doMock(FICHA, () => {
      throw sinRed;
    });
    const { StudentDetailDiferida } = await import(DIFERIDA);
    const errores: unknown[] = [];
    const stream = await renderToReadableStream(<StudentDetailDiferida {...props} />, {
      onError: (e) => void errores.push(e),
    });
    await stream.allReady;
    const html = await leerTodo(stream);

    // El error no se convierte en un componente vacío: React lo reporta y, en el cliente, lo lanza al
    // límite de error de la sección (`studio/error.tsx`). Mientras tanto queda el esqueleto, no un hueco.
    expect(errores).toHaveLength(1);
    const error = errores[0] as Error & { cause?: unknown };
    expect(`${error.message} ${String(error.cause ?? "")}`).toContain("dynamically imported module");
    expect(html).toContain('data-testid="ficha-alumno-esqueleto"');
    expect(html).not.toContain('data-testid="student-detail-header"');

    const { default: StudioError } = await import("@/app/(coach)/studio/error");
    const pantalla = renderToStaticMarkup(<StudioError error={sinRed} reset={() => {}} />);
    expect(pantalla).toContain('data-testid="studio-error-boundary"');
    expect(pantalla).toContain("No pudimos cargar la vista");
    expect(pantalla).toContain('data-testid="studio-error-retry-btn"');
  });
});

describe("GOZS-1449 · «Reintentar» recupera la ficha cuando vuelve la red", () => {
  it("GIVEN la ficha falló sin red (límite de error de Studio) WHEN vuelve la red y se toca «Reintentar» THEN la ficha se vuelve a pedir y aparece", async () => {
    const red = { sinRed: true, pedidos: 0 };
    vi.doMock(FICHA, async () => {
      red.pedidos++;
      if (red.sinRed) throw new TypeError("Failed to fetch dynamically imported module");
      return vi.importActual<typeof import("@/components/coach/student-detail")>(FICHA);
    });
    const { StudentDetailDiferida } = await import(DIFERIDA);

    const renderFicha = async () => {
      const errores: unknown[] = [];
      const stream = await renderToReadableStream(
        <main>
          <h1>Inicio</h1>
          <StudentDetailDiferida {...props} />
        </main>,
        { onError: (e) => void errores.push(e) },
      );
      await stream.allReady;
      return { html: await leerTodo(stream), errores };
    };

    const sinRed = await renderFicha();
    expect(sinRed.errores).toHaveLength(1);
    expect(sinRed.html).not.toContain('data-testid="student-detail-header"');
    const pedidosSinRed = red.pedidos;

    // «Reintentar» (`reset()` del límite de error) vuelve a montar la ficha: un render nuevo del mismo
    // componente. `React.lazy` guarda el rechazo; si no se rearma, este render repite el error sin pedir nada.
    red.sinRed = false;
    const conRed = await renderFicha();
    expect(red.pedidos).toBeGreaterThan(pedidosSinRed);
    expect(conRed.errores).toEqual([]);
    expect(conRed.html).toContain('data-testid="student-detail-header"');
    expect(conRed.html).toContain("Valentina Ocampo");
  });
});

describe("GOZS-1449 · Pedir en la intención adelanta el módulo diferido de la sección", () => {
  it("GIVEN otra sección WHEN se señala Inicio THEN además de la ruta se pide el chunk de la ficha", async () => {
    const cargada = vi.fn();
    vi.doMock(FICHA, async () => {
      const real = await vi.importActual<typeof import("@/components/coach/student-detail")>(FICHA);
      cargada();
      return real;
    });
    const { pedirEnLaIntencion, olvidarIntencionStudio } = await import("@/lib/intencion-studio");
    olvidarIntencionStudio();
    const prefetch = vi.fn();

    pedirEnLaIntencion("/studio", "/studio/agenda", { prefetch });

    expect(prefetch).toHaveBeenCalledWith("/studio", { kind: "full" });
    await vi.waitFor(() => expect(cargada).toHaveBeenCalledTimes(1));
  });

  it("GIVEN la ficha ya está en Inicio WHEN se señala Rutinas THEN no se pide el chunk de la ficha", async () => {
    const cargada = vi.fn();
    vi.doMock(FICHA, async () => {
      const real = await vi.importActual<typeof import("@/components/coach/student-detail")>(FICHA);
      cargada();
      return real;
    });
    const { pedirEnLaIntencion, olvidarIntencionStudio } = await import("@/lib/intencion-studio");
    olvidarIntencionStudio();

    pedirEnLaIntencion("/studio/rutinas", "/studio", { prefetch: vi.fn() });
    await vi.dynamicImportSettled();
    expect(cargada).not.toHaveBeenCalled();
  });

  it("GIVEN sin red WHEN se señala Inicio y el chunk falla THEN la intención no rompe (la sección lo vuelve a pedir al abrirse)", async () => {
    const intentos = vi.fn();
    vi.doMock(FICHA, () => {
      intentos();
      throw new TypeError("Failed to fetch dynamically imported module");
    });
    const rechazos: unknown[] = [];
    const alRechazo = (e: unknown) => void rechazos.push(e);
    process.on("unhandledRejection", alRechazo);
    try {
      const { pedirEnLaIntencion, olvidarIntencionStudio } = await import("@/lib/intencion-studio");
      olvidarIntencionStudio();
      expect(() => pedirEnLaIntencion("/studio", "/studio/cobros", { prefetch: vi.fn() })).not.toThrow();
      await vi.waitFor(() => expect(intentos).toHaveBeenCalledTimes(1));
      await vi.dynamicImportSettled();
      expect(rechazos).toEqual([]);
    } finally {
      process.off("unhandledRejection", alRechazo);
    }
  });
});
