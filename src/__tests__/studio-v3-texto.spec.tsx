import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CuotaBadge } from "@/components/coach/cuota-badge";
import { PersonaFila } from "@/components/coach/persona-fila";
import { CUOTA, estadoCuotaDe, estadoDeCobro } from "@/lib/estado-cuota";
import {
  diasRelativosAr,
  fechaConDia,
  fechaCorta,
  fechaDiaMes,
  fechaHora,
  fechaLarga,
  mesAnio,
  mesAnioCorto,
  textoHaceDias,
} from "@/lib/fechas-ar";
import { formatearDinero, formatearNumero, formatearPorcentaje, formatearRatio, iniciales } from "@/lib/formato";
import { mensajeDeError } from "@/lib/mensaje-error";
import { REGLAS_DE_TEXTO, clasesDeTextoInexistentes, medirTexto } from "./helpers/studio-v3-deuda";
import { leerCssStudioV3 } from "./helpers/studio-v3-css";

const { reportar } = vi.hoisted(() => ({ reportar: vi.fn(async () => true) }));
vi.mock("@/lib/reportar-error-app-diferido", () => ({ reportarErrorAppDiferido: reportar }));

/** Etapa 3 de consolidación · vocabulario y formato únicos de Coach Studio (docs/GLOSSARY.md §6). */
describe("Studio · contrato de texto", () => {
  it("las reglas encuentran lo que prohíben y dejan pasar el código", () => {
    const contar = (r: keyof typeof REGLAS_DE_TEXTO, s: string) => s.match(REGLAS_DE_TEXTO[r])?.length ?? 0;
    expect(contar("formatoLocal", 'new Intl.NumberFormat("es-AR"); n.toLocaleString(); d.toLocaleDateString("es-AR")')).toBe(3);
    expect(contar("tresPuntos", '"Guardando..." <p>Buscar por nombre...</p>')).toBe(2);
    expect(contar("tresPuntos", "f(...args); [...a, ...b]; ({ ...x })")).toBe(0);
    expect(contar("tuteo", "Haz clic · Intenta de nuevo · Añadir otro · la verás aquí")).toBe(4);
    expect(contar("tuteo", "Hacé clic · Intentá de nuevo · Agregar otro · acá")).toBe(0);
    expect(contar("atleta", '"Atleta" · del atleta. · <b>Atletas</b>')).toBe(3);
    expect(contar("atleta", 'col="atleta" id: "atleta" AthleteApp')).toBe(0);
    expect(contar("noSePudo", "No se pudo guardar; no se pudieron leer")).toBe(2);
    expect(contar("porcentajePegado", "<b>{pct}%</b> <i>100% real</i>")).toBe(2);
    expect(contar("porcentajePegado", 'style={{ width: `${pct}%` }} offset="100%"')).toBe(0);
    expect(contar("cuotaConOtroNombre", '"Vencido" >Debe< "VENCIDO" "Vencida"')).toBe(2);
  });

  it("ningún archivo de Studio las rompe", () => {
    expect(medirTexto()).toEqual([]);
  });

  it("toda clase s-t-* que se usa existe en la hoja de Studio", () => {
    expect(clasesDeTextoInexistentes(leerCssStudioV3())).toEqual([]);
  });
});

describe("Studio · formatos", () => {
  it("dinero sin espacio ni decimales; porcentaje con coma y espacio", () => {
    expect(formatearDinero(25000)).toBe("$25.000");
    expect(formatearDinero(1234567.6)).toBe("$1.234.568");
    expect(formatearDinero(0)).toBe("$0");
    expect(formatearDinero(-3000)).toBe("-$3.000");
    expect(formatearPorcentaje(80.4)).toBe("80,4 %");
    expect(formatearPorcentaje(100)).toBe("100 %");
    expect(formatearPorcentaje(80.4, 0)).toBe("80 %");
    expect(formatearNumero(82.5)).toBe("82,5");
    expect(formatearRatio(1.5)).toBe("1,50");
  });

  it("las fechas salen en el día del gimnasio, no en el de UTC", () => {
    const noche = "2027-01-05T01:30:00Z"; // 4 de enero, 22:30 en Buenos Aires
    expect(fechaCorta(noche)).toBe("4 ene 2027");
    expect(fechaCorta("2027-01-04")).toBe("4 ene 2027");
    expect(fechaDiaMes(noche)).toBe("4 ene");
    expect(fechaHora(noche)).toBe("4 ene 2027, 22:30");
    expect(fechaHora("2027-01-04")).toBe("4 ene 2027");
    expect(fechaConDia(noche)).toBe("Lun 4 ene");
    expect(fechaLarga(noche)).toBe("Lunes 4 de enero");
    expect(mesAnio(noche)).toBe("Enero de 2027");
    expect(mesAnioCorto(noche)).toBe("ene 2027");
    expect(fechaCorta("2026-09-10")).toBe("10 sep 2026");
  });

  it("sin fecha, o con una que no existe, no se escribe «Invalid Date»", () => {
    for (const f of [fechaCorta, fechaDiaMes, fechaHora, fechaConDia, fechaLarga, mesAnioCorto]) {
      expect(f(null)).toBe("—");
      expect(f("no es una fecha")).toBe("—");
    }
    expect(fechaCorta(null, "")).toBe("");
  });

  it("fechas relativas", () => {
    expect([0, 1, 8].map(textoHaceDias)).toEqual(["Hoy", "Ayer", "Hace 8 días"]);
    expect(diasRelativosAr("2027-01-04", "2027-01-04")).toBe("hoy");
    expect(diasRelativosAr("2027-01-05", "2027-01-04")).toBe("mañana");
    expect(diasRelativosAr("2027-01-07", "2027-01-04")).toBe("en 3 días");
    expect(diasRelativosAr("2026-12-22", "2027-01-04")).toBe("hace 13 días");
    expect(diasRelativosAr("", "2027-01-04")).toBe("");
  });

  it("iniciales: primera letra de los dos primeros nombres", () => {
    expect(iniciales("Abril Figueroa")).toBe("AF");
    expect(iniciales("  ángel   de la Cruz ")).toBe("ÁD");
    expect(iniciales("Lucía")).toBe("L");
    expect(iniciales("")).toBe("");
    expect(iniciales(null)).toBe("");
  });
});

describe("Studio · estado de la cuota", () => {
  it("cada fuente llega a un solo rótulo", () => {
    const rotulo = (f: string | null) => CUOTA[estadoCuotaDe(f)].rotulo;
    expect(["VENCIDO", "VENCIDA", "MOROSO"].map(rotulo)).toEqual(["Vencida", "Vencida", "Vencida"]);
    expect(["PENDIENTE", "POR_VENCER", "PENDIENTE_RENOVACION"].map(rotulo)).toEqual(["Por vencer", "Por vencer", "Por vencer"]);
    expect(["PAGADO", "AL_DIA", "ACTIVA"].map(rotulo)).toEqual(["Pagada", "Al día", "Al día"]);
    expect([null, "CUALQUIERA"].map(rotulo)).toEqual(["Sin plan", "Sin plan"]);
    expect([estadoDeCobro(true, false), estadoDeCobro(false, true), estadoDeCobro(false, false)]).toEqual(["PAGADA", "VENCIDA", "POR_VENCER"]);
  });

  it("CuotaBadge y PersonaFila escriben lo compartido", () => {
    const badge = renderToStaticMarkup(<CuotaBadge estado="VENCIDA" data-testid="x" />);
    expect(badge).toContain("Vencida");
    expect(badge).toContain("s-chip--error");
    expect(badge).toContain('data-testid="x"');
    const fila = renderToStaticMarkup(<PersonaFila nombre="Abril Figueroa" subtitulo="Boxeo" />);
    expect(fila).toContain(">AF<");
    expect(fila).toContain("Abril Figueroa");
    expect(fila).toContain("Boxeo");
  });
});

describe("Studio · errores para personas", () => {
  it("lo técnico no se muestra y queda reportado; lo de negocio pasa", () => {
    reportar.mockClear();
    expect(mensajeDeError(new TypeError("Failed to fetch"), "No pudimos guardar.", "t")).toBe("No pudimos guardar.");
    expect(mensajeDeError({ code: "23505", message: "duplicate key value violates unique constraint" }, "No pudimos guardar.", "t")).toBe("No pudimos guardar.");
    expect(reportar).toHaveBeenCalledTimes(2);
    expect(mensajeDeError({ code: "GZ003", message: "La clase ya empezó." }, "No pudimos guardar.", "t")).toBe("La clase ya empezó.");
    // Un RAISE EXCEPTION sin ERRCODE llega como P0001; el mismo código de Postgres en inglés no pasa.
    expect(mensajeDeError({ code: "P0001", message: "No autorizado para este alumno." }, "Otro.", "t")).toBe("No autorizado para este alumno.");
    expect(reportar).toHaveBeenCalledTimes(2);
    expect(mensajeDeError({ code: "42501", message: "permission denied for table cobros" }, "Otro.", "t")).toBe("Otro.");
    reportar.mockClear();
    expect(mensajeDeError(new Error("No podés eliminar el plan."), "No pudimos guardar.", "t")).toBe("No podés eliminar el plan.");
    expect(reportar).not.toHaveBeenCalled();
  });

  it("con causa muestra el texto y reporta la causa", () => {
    reportar.mockClear();
    const causa = { message: "relation does not exist" };
    expect(mensajeDeError(new Error("No pudimos cargar los cobros.", { cause: causa }), "Otro.", "t")).toBe("No pudimos cargar los cobros.");
    expect(reportar).toHaveBeenCalledWith({ contexto: "t", mensajeHumano: "No pudimos cargar los cobros.", error: causa });
  });
});
