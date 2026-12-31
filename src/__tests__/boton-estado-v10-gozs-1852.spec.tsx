import fs from "node:fs";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { BotonEstado, type EstadoBoton } from "@/components/ui/boton-estado";
import { AMBITO, partesCssStudioV3, reglasCss } from "./helpers/studio-v3-css";

/**
 * GOZS-1852 · v10, pieza 19 (Microinteracciones): un componente, cinco estados (reposo, en curso, hecho, error y
 * deshabilitado), cada uno con texto (y el resultado, con ícono): nunca solo color. Cada animación de la pieza tiene
 * su par `prefers-reduced-motion` en la misma hoja, y la pieza solo usa tokens `--s-*`.
 */
const ROTULOS = { reposo: "Guardar", curso: "Guardando…", hecho: "Guardado" };
const html = (nodo: React.ReactElement) => renderToStaticMarkup(nodo);
const etiqueta = (marcado: string) => marcado.match(/<button[^>]*>/)![0];
const textoDe = (marcado: string) => (marcado.match(/<button[^>]*>([\s\S]*?)<\/button>/)?.[1] ?? "").replace(/<[^>]+>/g, "");

describe("BotonEstado · los cinco estados de la v10", () => {
  const casos: { nombre: string; nodo: React.ReactElement; texto: string; icono: boolean; habilitado: boolean }[] = [
    { nombre: "reposo", nodo: <BotonEstado estado="reposo" rotulos={ROTULOS} />, texto: "Guardar", icono: false, habilitado: true },
    { nombre: "en curso", nodo: <BotonEstado estado="curso" rotulos={ROTULOS} />, texto: "Guardando…", icono: false, habilitado: false },
    { nombre: "hecho", nodo: <BotonEstado estado="hecho" rotulos={ROTULOS} />, texto: "Guardado", icono: true, habilitado: false },
    { nombre: "error", nodo: <BotonEstado estado="error" rotulos={ROTULOS} />, texto: "Reintentar", icono: true, habilitado: true },
    { nombre: "deshabilitado", nodo: <BotonEstado estado="reposo" disabled rotulos={ROTULOS} />, texto: "Guardar", icono: false, habilitado: false },
  ];

  for (const c of casos) {
    it(`${c.nombre}: se lee «${c.texto}»${c.icono ? " con su ícono" : ""}`, () => {
      const marcado = html(c.nodo);
      expect(textoDe(marcado)).toBe(c.texto);
      expect(/<svg/.test(marcado)).toBe(c.icono);
      expect(/\sdisabled=""/.test(etiqueta(marcado))).toBe(!c.habilitado);
    });
  }

  it("los cinco se distinguen por lo que dicen o por su marca, no solo por el color", () => {
    const marcas = (estado: EstadoBoton, disabled = false) => {
      const marcado = html(<BotonEstado estado={estado} disabled={disabled} rotulos={ROTULOS} />);
      const e = etiqueta(marcado);
      return [textoDe(marcado), /aria-busy="true"/.test(e), /\sdisabled=""/.test(e)].join("|");
    };
    const firmas = [marcas("reposo"), marcas("curso"), marcas("hecho"), marcas("error"), marcas("reposo", true)];
    expect(new Set(firmas).size).toBe(5);
  });
});

describe("BotonEstado · movimiento reducido y tokens (03-controles.css)", () => {
  const hoja = fs.readFileSync(partesCssStudioV3().find((p) => /[\\/]03-controles\.css$/.test(p))!, "utf8");
  const reglas = reglasCss(hoja);
  const reducidas = reglas.filter((r) => r.contexto.some((c) => /prefers-reduced-motion:\s*reduce/.test(c)));
  const cuerpoReducido = (sel: string) => reducidas.find((r) => r.selectores.includes(`${AMBITO} ${sel}`))?.cuerpo ?? "";

  it("cada animación de la pieza tiene su par reducido en la misma hoja", () => {
    const animadas = reglas.filter(
      (r) => r.contexto.length === 0 && /s-btn-estado|data-error|data-hecho|aria-busy/.test(r.selectores.join(",")) && /animation:\s*s-/.test(r.cuerpo),
    );
    expect(animadas.length).toBeGreaterThanOrEqual(3);
    expect(cuerpoReducido(".s-btn-estado[data-antes] > .s-btn-estado__rotulo")).toMatch(/animation:\s*none/);
    expect(cuerpoReducido(".s-btn-estado > .s-ic")).toMatch(/animation:\s*none/);
  });

  it("en curso, el anillo queda quieto y entero (estático, no desaparece)", () => {
    const anillo = cuerpoReducido('.s-btn-estado[aria-busy="true"]::before');
    expect(anillo).toMatch(/animation:\s*none/);
    expect(anillo).toMatch(/border-right-color:\s*currentColor/);
    expect(anillo).not.toMatch(/display:\s*none/);
  });

  it("las reglas propias de la pieza usan tokens: sin hex, rgba ni px literales", () => {
    const propias = reglas.filter((r) => /s-btn-estado|data-error/.test(r.selectores.join(",")));
    expect(propias.length).toBeGreaterThanOrEqual(8);
    for (const r of propias) {
      expect(r.cuerpo, r.selectores.join(", ")).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|\d+px/i);
    }
  });
});
