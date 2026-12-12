import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  degradarVidrioSinGpu,
  reiniciarVidrioSinGpuParaPruebas,
  vidrioSinGpu,
  webgl2PorSoftware,
} from "@/components/coach/glass/sin-gpu";

// GOZS-1408 · Vidrio seguro sin GPU: con WebGL2 por software el vidrio cae a su aspecto CSS y el motor
// no compila shaders en la CPU (los 3–4 s de hilo principal bloqueado). Con GPU real no cambia nada.

const UNMASKED = 0x9246;

/** Navegador de mentira: qué devuelve getContext("webgl2") con y sin «major performance caveat». */
function navegador(opciones: { acelerado: boolean; renderer: string; hayWebgl2?: boolean }) {
  const perdidos = vi.fn();
  const gl = {
    RENDERER: 0x1f01,
    getExtension: (n: string) =>
      n === "WEBGL_debug_renderer_info" ? { UNMASKED_RENDERER_WEBGL: UNMASKED } : n === "WEBGL_lose_context" ? { loseContext: perdidos } : null,
    getParameter: (p: number) => (p === UNMASKED ? opciones.renderer : "WebKit WebGL"),
  };
  const getContext = vi.fn((tipo: string, attrs?: { failIfMajorPerformanceCaveat?: boolean }) => {
    if (tipo !== "webgl2") return { tipo };
    if (opciones.hayWebgl2 === false) return null;
    if (attrs?.failIfMajorPerformanceCaveat && !opciones.acelerado) return null;
    return gl;
  });
  const prototipo = { getContext };
  const crearLienzo = () => ({ getContext: (t: string, a?: Record<string, unknown>) => prototipo.getContext(t, a) });
  return { prototipo, crearLienzo, getContext, perdidos, raiz: { dataset: {} as Record<string, string | undefined> } };
}

describe("GOZS-1408 · Liquid Glass sin GPU", () => {
  beforeEach(() => reiniciarVidrioSinGpuParaPruebas());

  it.each([
    ["SwiftShader (el navegador niega el contexto acelerado)", { acelerado: false, renderer: "" }],
    ["SwiftShader declarado en el renderer", { acelerado: true, renderer: "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)" }],
    ["llvmpipe de Mesa", { acelerado: true, renderer: "llvmpipe (LLVM 15.0.7, 256 bits)" }],
    ["Microsoft Basic Render Driver", { acelerado: true, renderer: "ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11)" }],
  ])("GIVEN WebGL2 por software (%s) THEN se detecta", (_n, op) => {
    expect(webgl2PorSoftware(navegador(op).crearLienzo)).toBe(true);
  });

  it("GIVEN GPU real THEN no se detecta software", () => {
    const nav = navegador({ acelerado: true, renderer: "ANGLE (AMD, AMD Radeon RX 6800 Direct3D11 vs_5_0 ps_5_0)" });
    expect(webgl2PorSoftware(nav.crearLienzo)).toBe(false);
    expect(nav.perdidos).toHaveBeenCalled();
  });

  it("GIVEN WebGL2 por software WHEN se carga el vidrio THEN getContext('webgl2') devuelve null (el motor usa el aspecto CSS) y el resto de los contextos sigue igual", () => {
    const nav = navegador({ acelerado: false, renderer: "" });

    expect(degradarVidrioSinGpu(nav)).toBe(true);
    expect(vidrioSinGpu()).toBe(true);
    expect(nav.raiz.dataset.vidrioGpu).toBe("no");
    expect(nav.prototipo.getContext.call({}, "webgl2")).toBeNull();
    expect(nav.prototipo.getContext.call({}, "2d")).toEqual({ tipo: "2d" });
  });

  it("GIVEN GPU real WHEN se carga el vidrio THEN no se toca getContext", () => {
    const nav = navegador({ acelerado: true, renderer: "NVIDIA GeForce RTX 4070" });
    const original = nav.prototipo.getContext;

    expect(degradarVidrioSinGpu(nav)).toBe(false);
    expect(nav.prototipo.getContext).toBe(original);
    expect(nav.raiz.dataset.vidrioGpu).toBeUndefined();
  });
});
