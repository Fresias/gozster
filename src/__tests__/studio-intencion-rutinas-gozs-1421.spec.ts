import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * GOZS-1421 · la intención de Rutinas no le ahorraba el viaje al clic.
 *
 * Con el router de Next 16, `prefetch(ruta, { kind: "full" })` de una ruta cuyo árbol no está en la caché
 * hace dos viajes en fila (`_tree` y la página); un clic en el medio pide la página otra vez (el «tercer RSC
 * sin prefetch») y la URL espera a la precarga. El armazón precalienta una vez el árbol de Rutinas con el
 * navegador ocioso: la intención pasa a ser un viaje y el clic la reusa (lo mide
 * `tests/e2e/studio-rutinas-intencion-gozs-1421.e2e.ts` contra el router real).
 */

vi.mock("@/store/use-coach-studio", () => ({
  useCoachStudioStore: { getState: () => ({ asegurarArbolRutinas: async () => {} }) },
}));

import { olvidarIntencionStudio, pedirEnLaIntencion, precalentarArbolIntencion } from "@/lib/intencion-studio";

type Ocioso = { cb: () => void; opciones?: { timeout?: number } };
let ociosos: Map<number, Ocioso>;
const ventanaPrevia = (globalThis as { window?: unknown }).window;

function vaciarOciosos() {
  for (const [id, o] of [...ociosos]) {
    ociosos.delete(id);
    o.cb();
  }
}

beforeEach(() => {
  olvidarIntencionStudio();
  ociosos = new Map();
  let siguiente = 1;
  (globalThis as { window?: unknown }).window = {
    requestIdleCallback: (cb: () => void, opciones?: { timeout?: number }) => {
      const id = siguiente++;
      ociosos.set(id, { cb, opciones });
      return id;
    },
    cancelIdleCallback: (id: number) => ociosos.delete(id),
  };
});

afterEach(() => {
  (globalThis as { window?: unknown }).window = ventanaPrevia;
  olvidarIntencionStudio();
});

describe("GOZS-1421 · árbol de Rutinas precalentado para que el clic reuse la intención", () => {
  it("GIVEN Studio abierto en Inicio WHEN el navegador queda ocioso THEN pide una vez el árbol de Rutinas con la precarga por defecto", () => {
    const router = { prefetch: vi.fn() };
    precalentarArbolIntencion("/studio", router);
    expect(router.prefetch).not.toHaveBeenCalled();
    expect([...ociosos.values()][0]!.opciones?.timeout).toBeGreaterThan(0);

    vaciarOciosos();

    expect(router.prefetch).toHaveBeenCalledTimes(1);
    // Sin `kind`: árbol + cáscara, no la página completa (esa la pide la intención).
    expect(router.prefetch).toHaveBeenCalledWith("/studio/rutinas");
  });

  it("GIVEN el árbol ya se precalentó WHEN el armazón vuelve a montarse en la sesión THEN no se repite", () => {
    const router = { prefetch: vi.fn() };
    precalentarArbolIntencion("/studio", router);
    vaciarOciosos();
    precalentarArbolIntencion("/studio/agenda", router);
    vaciarOciosos();

    expect(ociosos.size).toBe(0);
    expect(router.prefetch).toHaveBeenCalledTimes(1);
  });

  it("GIVEN Studio abierto en Rutinas THEN no se precalienta su propio árbol", () => {
    const router = { prefetch: vi.fn() };
    precalentarArbolIntencion("/studio/rutinas", router);
    vaciarOciosos();

    expect(router.prefetch).not.toHaveBeenCalled();
  });

  it("GIVEN el armazón se desmonta antes del ocio THEN no se pide nada y se puede precalentar en el próximo montaje", () => {
    const router = { prefetch: vi.fn() };
    const cancelar = precalentarArbolIntencion("/studio", router);
    cancelar();
    vaciarOciosos();
    expect(router.prefetch).not.toHaveBeenCalled();

    precalentarArbolIntencion("/studio", router);
    vaciarOciosos();
    expect(router.prefetch).toHaveBeenCalledWith("/studio/rutinas");
  });

  it("GIVEN el árbol precalentado WHEN el coach señala Rutinas THEN la intención pide la página completa una sola vez", () => {
    const router = { prefetch: vi.fn() };
    precalentarArbolIntencion("/studio", router);
    vaciarOciosos();
    router.prefetch.mockClear();

    pedirEnLaIntencion("/studio/rutinas", "/studio", router);
    pedirEnLaIntencion("/studio/rutinas", "/studio", router);

    expect(router.prefetch).toHaveBeenCalledTimes(1);
    expect(router.prefetch).toHaveBeenCalledWith("/studio/rutinas", { kind: "full" });
  });
});
