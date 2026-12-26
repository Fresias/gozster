// @vitest-environment jsdom
// GOZS-1745 · Diagnóstico temporal de la zona segura: solo fuera de producción y con `?debug=zona-segura`
// muestra en pantalla lo que mide el navegador (inset, viewport, navegador) y dónde queda la cabecera móvil.
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DiagnosticoZonaSegura,
  diagnosticoActivo,
  navegadorDe,
} from "@/components/coach/armazon/diagnostico-zona-segura";

const UA_CHROME_IOS =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1";
const UA_SAFARI_IOS =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
  window.history.replaceState(null, "", "/");
});

async function montar(appEnv: string | undefined, busqueda: string) {
  window.history.replaceState(null, "", `/studio${busqueda}`);
  await act(async () => {
    root.render(<DiagnosticoZonaSegura appEnv={appEnv} />);
    await new Promise((r) => requestAnimationFrame(() => r(null)));
  });
}

const dato = (k: string) => document.querySelector(`[data-dato="${k}"]`)?.textContent;

describe("diagnóstico de zona segura (GOZS-1745)", () => {
  it("se activa solo fuera de producción y con debug=zona-segura", () => {
    expect(diagnosticoActivo("preview", "?debug=zona-segura")).toBe(true);
    expect(diagnosticoActivo("development", "?a=1&debug=zona-segura")).toBe(true);
    expect(diagnosticoActivo("production", "?debug=zona-segura")).toBe(false);
    expect(diagnosticoActivo(undefined, "?debug=zona-segura")).toBe(false);
    expect(diagnosticoActivo("preview", "")).toBe(false);
    expect(diagnosticoActivo("preview", "?debug=otra")).toBe(false);
  });

  it("distingue Chrome iOS (CriOS) de Safari", () => {
    expect(navegadorDe(UA_CHROME_IOS)).toBe("Chrome iOS");
    expect(navegadorDe(UA_SAFARI_IOS)).toBe("Safari iOS");
    expect(navegadorDe("Mozilla/5.0 (X11; Linux x86_64) Chrome/131 Safari/537.36")).toBe("otro");
  });

  it("sin el parámetro no se ve nada, aunque sea dev", async () => {
    await montar("preview", "");
    expect(document.querySelector('[data-testid="diagnostico-zona-segura"]')).toBeNull();
  });

  it("en producción no se ve nada, aunque esté el parámetro", async () => {
    await montar("production", "?debug=zona-segura");
    expect(document.querySelector('[data-testid="diagnostico-zona-segura"]')).toBeNull();
  });

  it("con el parámetro en dev muestra las medidas y la posición de la cabecera móvil", async () => {
    const cab = document.createElement("header");
    cab.className = "s-cab s-cab--movil";
    cab.style.paddingTop = "59px";
    cab.getBoundingClientRect = () => ({ top: 0, height: 107, left: 0, right: 0, bottom: 107, width: 0, x: 0, y: 0, toJSON: () => ({}) });
    document.body.appendChild(cab);
    await montar("preview", "?debug=zona-segura");

    const panel = document.querySelector('[data-testid="diagnostico-zona-segura"]');
    expect(panel).not.toBeNull();
    expect(dato(".s-cab--movil top")).toBe("0");
    expect(dato(".s-cab--movil alto")).toBe("107");
    expect(dato(".s-cab--movil padding-top")).toBe("59px");
    expect(dato("innerHeight")).toBe(String(window.innerHeight));
    expect(dato("safe-area-inset-top")).toBe("0");
    expect(dato("desenfoque CSS")).toBe("ninguno");
    expect(dato("etiqueta DEV")).toBe("no está");
    expect(panel?.textContent).toContain(window.navigator.userAgent);
  });

  it("señala el desenfoque CSS cuando la cabecera lo tiene", async () => {
    const cab = document.createElement("header");
    cab.className = "s-cab s-cab--movil";
    cab.style.setProperty("backdrop-filter", "blur(8px)");
    document.body.appendChild(cab);
    await montar("preview", "?debug=zona-segura");
    expect(dato("desenfoque CSS")).toContain("blur(8px)");
  });
});
