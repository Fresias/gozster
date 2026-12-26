import { describe, expect, it } from "vitest";
import { nombreCampoLegible, resumirCambio } from "@/services/auditoria-service";

// GOZS-1724 (dogfood GOZS-1723): el Historial mostraba campos crudos («Created at», «Updated at», «Tags: []»,
// «Nombre no disponible» para el plan, «32000» sin formato).
const PLAN = "33333333-3333-4333-8333-333333333331";

describe("GOZS-1724 · Historial legible", () => {
  it("un alta no muestra metadatos ni listas vacías, y la plata va con formato", () => {
    const campos = resumirCambio(null, {
      id: PLAN,
      nombre: "Funcional x2",
      precio: 32000,
      tags: [],
      created_at: "2026-12-25T12:00:00Z",
      updated_at: "2026-12-25T12:00:00Z",
    });
    expect(campos.map((c) => c.campo)).toEqual(["nombre", "precio"]);
    expect(campos.find((c) => c.campo === "precio")).toEqual({ campo: "precio", antes: "—", despues: "$32.000" });
    expect(campos.map((c) => nombreCampoLegible(c.campo)).join(" ")).not.toMatch(/Created at|Updated at|Tags/);
  });

  it("la cancelación de un precio programado se lee con monto y fecha formateados", () => {
    const campos = resumirCambio(
      { precio_programado: 32000, vigente_desde: "2027-02-01", precio_id: PLAN },
      { precio_programado: null },
    );
    expect(campos).toEqual([
      { campo: "precio_programado", antes: "$32.000", despues: "—" },
      { campo: "vigente_desde", antes: "1 feb 2027", despues: "—" },
    ]);
    expect(nombreCampoLegible("vigente_desde")).toBe("Vigente desde");
  });

  it("el plan de membresía se nombra si Studio lo tiene cargado", () => {
    const campos = resumirCambio(null, { plan_membresia_id: PLAN }, new Map([[PLAN, "Funcional x2"]]));
    expect(campos).toEqual([{ campo: "plan_membresia_id", antes: "—", despues: "Funcional x2" }]);
    expect(nombreCampoLegible("plan_membresia_id")).toBe("Plan");
  });
});
