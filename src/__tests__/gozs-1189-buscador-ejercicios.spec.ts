import { describe, expect, it } from "vitest";
import { coincideBusquedaEjercicio } from "@/lib/buscar-ejercicio";

const catalogo = [
  { nombre: "Press de Banca Plano", musculos_principales: ["Pectoral"] },
  { nombre: "Press Militar", musculos_principales: ["Deltoides"] },
  { nombre: "Fondos en Paralelas", musculos_principales: ["Pectoral", "Tríceps"] },
];
const buscar = (q: string) => catalogo.filter((e) => coincideBusquedaEjercicio(e, q)).map((e) => e.nombre);

describe("GOZS-1189 buscador de ejercicios", () => {
  it("busca por músculo", () => {
    expect(buscar("pectoral")).toEqual(["Press de Banca Plano", "Fondos en Paralelas"]);
  });
  it.each(["press de banca", "Press de Banca", "press banca plano", "PRESS  BANCA"])(
    "encuentra Press de Banca Plano con %s",
    (q) => expect(buscar(q)).toContain("Press de Banca Plano")
  );
  it("ignora tildes", () => {
    expect(buscar("triceps")).toEqual(["Fondos en Paralelas"]);
    expect(buscar("tríceps")).toEqual(["Fondos en Paralelas"]);
  });
  it("sin coincidencias devuelve vacío; búsqueda vacía devuelve todo", () => {
    expect(buscar("zzz")).toEqual([]);
    expect(buscar("  ")).toHaveLength(3);
  });
});
