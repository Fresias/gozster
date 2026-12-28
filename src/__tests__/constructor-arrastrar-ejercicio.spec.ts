import { describe, expect, it } from "vitest";
import { llevarEjercicioA } from "@/components/coach/routine-builder/edicion-dias";
import { normalizarSuperseries } from "@/lib/superseries";

type E = { id: string; es_superserie: boolean; grupo_superserie: number | null };
const e = (id: string, g: number | null = null): E => ({ id, es_superserie: g !== null, grupo_superserie: g });
const ids = (l: { id: string }[]) => l.map((x) => x.id).join("");

describe("llevarEjercicioA: el ejercicio queda donde se suelta", () => {
  const sueltos = [e("a"), e("b"), e("c"), e("d"), e("f")];

  it.each([
    ["a", "f", "bcdfa"],
    ["a", "c", "bcadf"],
    ["f", "a", "fabcd"],
    ["d", "b", "adbcf"],
    ["b", "c", "acbdf"],
    ["b", "b", "abcdf"],
    ["b", "no-existe", "abcdf"],
  ])("%s sobre %s → %s", (id, destino, esperado) => {
    expect(ids(llevarEjercicioA(sueltos, id, destino))).toBe(esperado);
  });

  it("un suelto soltado sobre una superserie ajena no la parte: queda del otro lado del bloque", () => {
    const lista = [e("x"), e("a", 1), e("b", 1), e("c", 1), e("y")];
    expect(ids(llevarEjercicioA(lista, "x", "a"))).toBe("abcxy");
    expect(ids(llevarEjercicioA(lista, "y", "c"))).toBe("xyabc");
  });

  it("dentro de su superserie se reordena; fuera, la superserie viaja entera", () => {
    const lista = [e("a", 1), e("b", 1), e("c", 1), e("x"), e("y")];
    expect(ids(llevarEjercicioA(lista, "a", "c"))).toBe("bcaxy");
    expect(ids(llevarEjercicioA(lista, "b", "y"))).toBe("xyabc");
    expect(ids(llevarEjercicioA([e("x"), e("y"), e("a", 1), e("b", 1)], "b", "x"))).toBe("abxy");
    expect(ids(llevarEjercicioA([e("a", 1), e("b", 1), e("c", 2), e("d", 2)], "a", "c"))).toBe("cdab");
  });

  it("TRAMPA · el orden que se ve al soltar es el que se guarda (guardar junta los bloques)", () => {
    const lista = [e("a", 1), e("b", 1), e("x"), e("c", 2), e("d", 2), e("y")];
    for (const { id } of lista) {
      for (const { id: destino } of lista) {
        const movida = llevarEjercicioA(lista, id, destino);
        expect(movida).toHaveLength(lista.length);
        expect(ids(normalizarSuperseries([{ ejercicios: movida }], null, true)[0]!.ejercicios)).toBe(ids(movida));
      }
    }
  });
});
