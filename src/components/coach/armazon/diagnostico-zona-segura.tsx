"use client";

import * as React from "react";
import { resolverEtiquetaEntorno } from "@/components/dev-env-badge";

/**
 * GOZS-1745 · Diagnóstico temporal de la zona segura en el celular. Solo fuera de producción y con
 * `?debug=zona-segura` en la URL: mide lo que el navegador entrega (insets, viewport, modo de pantalla,
 * navegador) y dónde quedan la cabecera móvil y la etiqueta DEV, para decidir el arreglo con evidencia de
 * un iPhone real. No pide datos ni toca el arranque: lee el DOM después de montar.
 */

export const PARAMETRO_DIAGNOSTICO = "zona-segura";

/** true solo fuera de producción y con `debug=zona-segura` en la búsqueda de la URL. */
export function diagnosticoActivo(appEnv: string | undefined, busqueda: string): boolean {
  if (!resolverEtiquetaEntorno(appEnv)) return false;
  return new URLSearchParams(busqueda).getAll("debug").includes(PARAMETRO_DIAGNOSTICO);
}

export type Navegador = "Chrome iOS" | "Safari iOS" | "Firefox iOS" | "Edge iOS" | "otro";

export function navegadorDe(ua: string): Navegador {
  if (/CriOS\//.test(ua)) return "Chrome iOS";
  if (/FxiOS\//.test(ua)) return "Firefox iOS";
  if (/EdgiOS\//.test(ua)) return "Edge iOS";
  if (/(iPhone|iPad|iPod)/.test(ua) && /Safari\//.test(ua)) return "Safari iOS";
  return "otro";
}

export type Medicion = {
  navegador: Navegador;
  ua: string;
  insetArriba: number;
  insetAbajo: number;
  innerHeight: number;
  clientHeight: number;
  vvHeight: number | null;
  vvOffsetTop: number | null;
  standalone: boolean;
  dpr: number;
  cabTop: number | null;
  cabAlto: number | null;
  cabPaddingTop: string | null;
  /** Primer elemento de la cabecera hacia arriba (incluida) con `filter` o `backdrop-filter`. */
  desenfoque: string;
  etiquetaDev: string | null;
};

const px = (n: number) => Math.round(n * 10) / 10;

/** Lee el inset con una sonda: `env()` no se puede leer desde JS de otra forma. */
function inset(doc: Document, lado: "top" | "bottom"): number {
  const sonda = doc.createElement("div");
  sonda.style.cssText = `position:fixed;left:0;top:0;width:0;visibility:hidden;pointer-events:none;padding-${lado}:env(safe-area-inset-${lado}, 0px)`;
  doc.body.appendChild(sonda);
  const valor = parseFloat(getComputedStyle(sonda).getPropertyValue(`padding-${lado}`)) || 0;
  sonda.remove();
  return px(valor);
}

function desenfoqueDe(el: Element | null): string {
  for (let n: Element | null = el; n && n !== n.ownerDocument.documentElement; n = n.parentElement) {
    const s = getComputedStyle(n);
    const fondo = s.getPropertyValue("backdrop-filter") || s.getPropertyValue("-webkit-backdrop-filter");
    const filtro = s.getPropertyValue("filter");
    const partes = [fondo && fondo !== "none" ? `backdrop ${fondo}` : "", filtro && filtro !== "none" ? `filter ${filtro}` : ""].filter(Boolean);
    if (partes.length) return `${n.tagName.toLowerCase()}.${(n.getAttribute("class") ?? "").split(/\s+/).slice(0, 2).join(".")}: ${partes.join(", ")}`;
  }
  return "ninguno";
}

export function medir(win: Window, doc: Document): Medicion {
  const cab = doc.querySelector<HTMLElement>(".s-cab--movil");
  const rect = cab?.getBoundingClientRect() ?? null;
  const badge = doc.querySelector('[data-testid="dev-env-badge"]')?.getBoundingClientRect() ?? null;
  const vv = win.visualViewport;
  return {
    navegador: navegadorDe(win.navigator.userAgent),
    ua: win.navigator.userAgent,
    insetArriba: inset(doc, "top"),
    insetAbajo: inset(doc, "bottom"),
    innerHeight: win.innerHeight,
    clientHeight: doc.documentElement.clientHeight,
    vvHeight: vv ? px(vv.height) : null,
    vvOffsetTop: vv ? px(vv.offsetTop) : null,
    standalone: win.matchMedia?.("(display-mode: standalone)").matches ?? false,
    dpr: win.devicePixelRatio || 1,
    cabTop: rect ? px(rect.top) : null,
    cabAlto: rect ? px(rect.height) : null,
    cabPaddingTop: cab ? getComputedStyle(cab).paddingTop : null,
    desenfoque: cab ? desenfoqueDe(cab.querySelector(".s-cab__nombre") ?? cab) : "sin cabecera",
    etiquetaDev: badge ? `top ${px(badge.top)} · alto ${px(badge.height)}` : null,
  };
}

export function DiagnosticoZonaSegura({ appEnv = process.env.NEXT_PUBLIC_APP_ENV }: { appEnv?: string }) {
  const [m, setM] = React.useState<Medicion | null>(null);

  React.useEffect(() => {
    if (!diagnosticoActivo(appEnv, window.location.search)) return;
    let cuadro = 0;
    const actualizar = () => {
      cancelAnimationFrame(cuadro);
      cuadro = requestAnimationFrame(() => setM(medir(window, document)));
    };
    setM(medir(window, document));
    const vv = window.visualViewport;
    window.addEventListener("resize", actualizar);
    window.addEventListener("scroll", actualizar, { passive: true });
    vv?.addEventListener("resize", actualizar);
    vv?.addEventListener("scroll", actualizar);
    return () => {
      cancelAnimationFrame(cuadro);
      window.removeEventListener("resize", actualizar);
      window.removeEventListener("scroll", actualizar);
      vv?.removeEventListener("resize", actualizar);
      vv?.removeEventListener("scroll", actualizar);
    };
  }, [appEnv]);

  if (!m) return null;
  const filas: Array<[string, string]> = [
    ["navegador", m.navegador],
    ["safe-area-inset-top", `${m.insetArriba}`],
    ["safe-area-inset-bottom", `${m.insetAbajo}`],
    ["innerHeight", `${m.innerHeight}`],
    ["clientHeight", `${m.clientHeight}`],
    ["visualViewport.height", `${m.vvHeight ?? "—"}`],
    ["visualViewport.offsetTop", `${m.vvOffsetTop ?? "—"}`],
    ["display-mode: standalone", m.standalone ? "sí" : "no"],
    ["devicePixelRatio", `${m.dpr}`],
    [".s-cab--movil top", `${m.cabTop ?? "—"}`],
    [".s-cab--movil alto", `${m.cabAlto ?? "—"}`],
    [".s-cab--movil padding-top", m.cabPaddingTop ?? "—"],
    ["desenfoque CSS", m.desenfoque],
    ["etiqueta DEV", m.etiquetaDev ?? "no está"],
  ];
  return (
    <div
      data-testid="diagnostico-zona-segura"
      role="status"
      style={{
        position: "fixed", left: 8, right: 8, top: "40%", zIndex: "var(--s-z-avisos)",
        padding: "8px 10px", borderRadius: 8, background: "var(--s-fg)", color: "var(--s-bg)",
        font: "11px/1.35 ui-monospace, SFMono-Regular, Menlo, monospace", pointerEvents: "none",
      }}
    >
      <dl style={{ margin: 0, display: "grid", gridTemplateColumns: "auto 1fr", gap: "1px 8px" }}>
        {filas.map(([k, v]) => (
          <React.Fragment key={k}>
            <dt style={{ opacity: 0.7 }}>{k}</dt>
            <dd style={{ margin: 0, wordBreak: "break-word" }} data-dato={k}>{v}</dd>
          </React.Fragment>
        ))}
      </dl>
      <div style={{ marginTop: 4, opacity: 0.7, wordBreak: "break-all" }}>{m.ua}</div>
    </div>
  );
}
