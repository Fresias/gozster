import { describe, it, expect, vi } from "vitest";
import {
  clasificarRutinas,
  filtrarRutinas,
  filtrarRutinasPorBusqueda,
  filtrarRutinasPorTag,
  getTagBadgeStyles,
  getTagChipFilterStyles,
  heredarTagsDePlantilla,
  nombreUnico,
  separarBorradores,
} from "@/lib/rutinas-biblioteca";
import {
  activarRutina,
  archivarRutina,
  asignarRutinaAAlumno,
  compartirPlantillaConEntrenador,
  duplicarPlantillaAMisPlantillas,
  eliminarPlantillaPropia,
  listarEntrenadoresStaff,
  revocarPlantillaCompartida,
} from "@/services/rutinas-service";
import type { PlanEntrenamiento } from "@/types/database.types";

const plan = (over: Partial<PlanEntrenamiento>): PlanEntrenamiento => ({
  id: "p",
  profesor_id: "c",
  alumno_id: null,
  nombre: "n",
  estado: "ACTIVO",
  comentarios: null,
  fecha_inicio: "2026-10-01T00:00:00Z",
  fecha_fin: null,
  created_at: "2026-10-01T00:00:00Z",
  updated_at: "2026-10-01T00:00:00Z",
  ...over,
});

describe("GOZS-296: biblioteca de rutinas", () => {
  it("reparte plantillas, rutinas de alumnos y archivadas", () => {
    const r = clasificarRutinas([
      plan({ id: "t", tipo: "PLANTILLA", etiqueta: "STANDARD" }),
      plan({ id: "a", tipo: "DE_ALUMNO", alumno_id: "al", estado: "BORRADOR" }),
      plan({ id: "v", tipo: "DE_ALUMNO", alumno_id: "al", estado: "INACTIVO", fecha_fin: "2026-10-20T00:00:00Z" }),
      plan({ id: "legacy", alumno_id: "al" }),
    ]);
    expect(r.plantillas.map((p) => p.id)).toEqual(["t"]);
    expect(r.deAlumnos.map((p) => p.id)).toEqual(["a", "legacy"]);
    expect(r.archivadas.map((p) => p.id)).toEqual(["v"]);
  });

  const cliente = (rpc: unknown) => {
    const insert = vi.fn().mockResolvedValue({});
    return {
      insert,
      client: {
        rpc: vi.fn().mockResolvedValue(rpc),
        auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "coach" } } }) },
        from: vi.fn(() => ({ insert })),
      } as never,
    };
  };

  it("devuelve el id del clon cuando la RPC funciona", async () => {
    const { client } = cliente({ data: "nuevo", error: null });
    await expect(asignarRutinaAAlumno("p", "a", client)).resolves.toBe("nuevo");
  });

  it("muestra el mensaje de negocio GZ010 y registra en errores_app", async () => {
    const { client, insert } = cliente({ data: null, error: { code: "GZ010", message: "La rutina ya no existe" } });
    await expect(asignarRutinaAAlumno("p", "a", client)).rejects.toThrow("La rutina ya no existe");
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ usuario_id: "coach", contexto: "asignar_rutina" }));
  });

  it("oculta el error técnico en cualquier otro caso", async () => {
    const { client } = cliente({ data: null, error: { code: "42501", message: "permission denied for table x" } });
    await expect(asignarRutinaAAlumno("p", "a", client)).rejects.toThrow("No pudimos asignar la rutina. Intenta de nuevo.");
  });
});

describe("GOZS-319: nombres y estados en la biblioteca", () => {
  it("nombreUnico agrega (copia) y (copia N) sin repetir", () => {
    expect(nombreUnico("X", ["Y"])).toBe("X");
    expect(nombreUnico("X", ["X"])).toBe("X (copia)");
    expect(nombreUnico("X", ["X", "X (copia)"])).toBe("X (copia 2)");
    expect(nombreUnico("X (copia)", ["X", "X (copia)"])).toBe("X (copia 2)");
  });

  it("separarBorradores aparta los BORRADOR de lo vigente", () => {
    const r = separarBorradores([
      plan({ id: "act", alumno_id: "al", estado: "ACTIVO" }),
      plan({ id: "bor", alumno_id: "al", estado: "BORRADOR" }),
    ]);
    expect(r.vigentes.map((p) => p.id)).toEqual(["act"]);
    expect(r.borradores.map((p) => p.id)).toEqual(["bor"]);
  });
});

describe("GOZS-319: activarRutina / archivarRutina", () => {
  type Fila = { id: string; alumno_id: string | null; estado: string; fecha_fin: string | null };
  const fila = (id: string, alumno_id: string | null, estado: string): Fila => ({ id, alumno_id, estado, fecha_fin: null });

  /** Cliente en memoria: cada update() aplica filtros eq/neq/in y puede fallar en el n-ésimo llamado. */
  const fake = (filas: Fila[], fallaEnUpdate = 0) => {
    let llamadas = 0;
    const client = {
      from: () => ({
        update: (valores: Partial<Fila>) => {
          llamadas++;
          const falla = llamadas === fallaEnUpdate;
          const filtros: Array<(f: Fila) => boolean> = [];
          const q: any = {
            eq: (c: keyof Fila, v: unknown) => (filtros.push((f) => f[c] === v), q),
            neq: (c: keyof Fila, v: unknown) => (filtros.push((f) => f[c] !== v), q),
            in: (c: keyof Fila, vs: unknown[]) => (filtros.push((f) => vs.includes(f[c])), q),
            select: () => q,
            then: (ok: (r: unknown) => unknown) => {
              if (falla) return Promise.resolve({ data: null, error: { message: "x" } }).then(ok);
              const tocadas = filas.filter((f) => filtros.every((fn) => fn(f)));
              tocadas.forEach((f) => Object.assign(f, valores));
              return Promise.resolve({ data: tocadas.map((f) => ({ id: f.id })), error: null }).then(ok);
            },
          };
          return q;
        },
      }),
    } as never;
    return { client, filas };
  };
  const estados = (filas: Fila[]) => Object.fromEntries(filas.map((f) => [f.id, f.estado]));

  // OPT-07 (GOZS-1655): la regla (1 sola ACTIVA, fecha_fin, atomicidad, permisos) vive en la RPC
  // `activar_rutina` y se prueba contra la base en activar-rutina-atomica.db.spec.ts. Acá, el contrato del cliente.
  const rpcCliente = (respuesta: unknown) => {
    const rpc = vi.fn().mockResolvedValue(respuesta);
    const from = vi.fn();
    return { rpc, from, client: { rpc, from } as never };
  };

  it("activa en 1 pedido (rpc activar_rutina), sin UPDATE directos, y devuelve las filas que cambiaron", async () => {
    const cambiadas = [
      { ...plan({ id: "a", alumno_id: "al" }), estado: "INACTIVO", fecha_fin: "2026-12-19T00:00:00Z" },
      { ...plan({ id: "b", alumno_id: "al" }), estado: "ACTIVO" },
    ];
    const { rpc, from, client } = rpcCliente({ data: { plan_id: "b", planes: cambiadas }, error: null });
    await expect(activarRutina({ id: "b", alumno_id: "al" }, client)).resolves.toEqual(cambiadas);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("activar_rutina", { p_plan_id: "b" });
    expect(from).not.toHaveBeenCalled();
  });

  it("activar la que ya está activa devuelve [] (la RPC no tocó filas)", async () => {
    const { client } = rpcCliente({ data: { plan_id: "a", planes: [] }, error: null });
    await expect(activarRutina({ id: "a", alumno_id: "al" }, client)).resolves.toEqual([]);
  });

  it("muestra el mensaje de GZ010 y de 42501 (sin el alumno) y oculta cualquier otro error", async () => {
    const negocio = rpcCliente({ data: null, error: { code: "GZ010", message: "No tienes permiso para activar rutinas" } });
    await expect(activarRutina({ id: "b", alumno_id: "al" }, negocio.client)).rejects.toThrow("No tienes permiso para activar rutinas");
    const sinAlumno = rpcCliente({
      data: null,
      error: { code: "42501", message: "No podés activar esta rutina: ese alumno no está asignado a tu cuenta" },
    });
    await expect(activarRutina({ id: "b", alumno_id: "al" }, sinAlumno.client)).rejects.toThrow(
      "No podés activar esta rutina: ese alumno no está asignado a tu cuenta",
    );
    const tecnico = rpcCliente({ data: null, error: { code: "23505", message: "duplicate key uq_planes_un_activo_por_alumno" } });
    await expect(activarRutina({ id: "b", alumno_id: "al" }, tecnico.client)).rejects.toThrow("No pudimos activar la rutina. Intenta de nuevo.");
  });

  it("rechaza una plantilla sin alumno sin llamar a la RPC", async () => {
    const { rpc, client } = rpcCliente({ data: null, error: null });
    await expect(activarRutina({ id: "t", alumno_id: null }, client)).rejects.toThrow("Solo se puede activar");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("archivarRutina cierra con fecha_fin y falla con mensaje humano", async () => {
    const { client, filas } = fake([fila("a", "al", "ACTIVO")]);
    await archivarRutina("a", client);
    expect(filas[0]!.estado).toBe("INACTIVO");
    expect(filas[0]!.fecha_fin).not.toBeNull();
    const malo = fake([fila("a", "al", "ACTIVO")], 1);
    await expect(archivarRutina("a", malo.client)).rejects.toThrow("No pudimos archivar la rutina");
  });

  it("asignarRutinaAAlumno envía p_nombre solo si se indica", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: "n", error: null });
    const client = { rpc } as never;
    await asignarRutinaAAlumno("p", "a", client);
    expect(rpc).toHaveBeenLastCalledWith("asignar_rutina_a_alumno", { p_plan_id: "p", p_alumno_id: "a" });
    await asignarRutinaAAlumno("p", "a", client, "X (copia)");
    expect(rpc).toHaveBeenLastCalledWith("asignar_rutina_a_alumno", { p_plan_id: "p", p_alumno_id: "a", p_nombre: "X (copia)" });
  });
});

describe("GOZS-365: filtros por tags, badges semánticos y herencia en asignación", () => {
  it("filtrarRutinasPorTag filtra exactamente por el tag especificado", () => {
    const planes = [
      plan({ id: "p1", nombre: "Fuerza 5x5", tags: ["Fuerza", "Potencia"] }),
      plan({ id: "p2", nombre: "Hipertrofia Piernas", tags: ["Hipertrofia"] }),
      plan({ id: "p3", nombre: "Sin tags", tags: [] }),
    ];
    expect(filtrarRutinasPorTag(planes, "Hipertrofia").map((p) => p.id)).toEqual(["p2"]);
    expect(filtrarRutinasPorTag(planes, "Fuerza").map((p) => p.id)).toEqual(["p1"]);
    expect(filtrarRutinasPorTag(planes, "Todos").map((p) => p.id)).toEqual(["p1", "p2", "p3"]);
    expect(filtrarRutinasPorTag(planes, null).map((p) => p.id)).toEqual(["p1", "p2", "p3"]);
  });

  it("filtrarRutinasPorBusqueda filtra por nombre o comentarios", () => {
    const planes = [
      plan({ id: "p1", nombre: "Torso Fuerza", comentarios: "Enfoque banca" }),
      plan({ id: "p2", nombre: "Pierna Bombeo", comentarios: "Sentadilla libre" }),
    ];
    expect(filtrarRutinasPorBusqueda(planes, "torso").map((p) => p.id)).toEqual(["p1"]);
    expect(filtrarRutinasPorBusqueda(planes, "banca").map((p) => p.id)).toEqual(["p1"]);
    expect(filtrarRutinasPorBusqueda(planes, "libre").map((p) => p.id)).toEqual(["p2"]);
    expect(filtrarRutinasPorBusqueda(planes, "").map((p) => p.id)).toEqual(["p1", "p2"]);
  });

  it("filtrarRutinas combina reactivamente tag y búsqueda", () => {
    const planes = [
      plan({ id: "p1", nombre: "Fuerza Torso", tags: ["Fuerza"] }),
      plan({ id: "p2", nombre: "Fuerza Pierna", tags: ["Fuerza"] }),
      plan({ id: "p3", nombre: "Hipertrofia Torso", tags: ["Hipertrofia"] }),
    ];
    expect(filtrarRutinas(planes, "Fuerza", "Pierna").map((p) => p.id)).toEqual(["p2"]);
    expect(filtrarRutinas(planes, "Hipertrofia", "Torso").map((p) => p.id)).toEqual(["p3"]);
    expect(filtrarRutinas(planes, "Fuerza", "Glúteo").map((p) => p.id)).toEqual([]);
  });

  it("heredarTagsDePlantilla preserva fielmente los tags de la plantilla", () => {
    const plantilla = plan({ id: "pt", tags: ["Fuerza", "Potencia"] });
    const clon = heredarTagsDePlantilla(plantilla);
    expect(clon).toEqual(["Fuerza", "Potencia"]);
    expect(clon).not.toBe(plantilla.tags); // copia inmutable
  });

  it("getTagBadgeStyles entrega clases y dots semánticos contrastantes para cada tag del catálogo", () => {
    expect(getTagBadgeStyles("Fuerza").className).toContain("border-amber-500");
    expect(getTagBadgeStyles("Hipertrofia").className).toContain("border-emerald-500");
    expect(getTagBadgeStyles("Rehabilitación").className).toContain("border-sky-500");
    expect(getTagBadgeStyles("Potencia").className).toContain("border-purple-500");
    expect(getTagBadgeStyles("Peso Corporal").className).toContain("border-slate-500");
  });

  it("getTagChipFilterStyles entrega estilos diferenciados para estado activo/inactivo", () => {
    const inactivo = getTagChipFilterStyles("Hipertrofia", false);
    const activo = getTagChipFilterStyles("Hipertrofia", true);
    expect(inactivo).toContain("text-muted-foreground");
    expect(activo).toContain("border-emerald-500");
  });
});

describe("GOZS-761: servicios de plantillas compartidas y staff", () => {
  it("listarEntrenadoresStaff consulta la RPC y devuelve id y nombre_completo", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: [{ id: "c1", nombre_completo: "Coach Uno" }],
      error: null,
    });
    const res = await listarEntrenadoresStaff({ rpc } as never);
    expect(rpc).toHaveBeenCalledWith("listar_entrenadores_staff");
    expect(res).toEqual([{ id: "c1", nombre_completo: "Coach Uno" }]);
  });

  it("compartirPlantillaConEntrenador impide compartir consigo mismo e inserta en planes_compartidos", async () => {
    await expect(
      compartirPlantillaConEntrenador("p1", "c1", "c1", {} as never),
    ).rejects.toThrow(/contigo mismo/);

    const row = {
      id: "pc1",
      plan_id: "p1",
      profesor_id: "c2",
      compartido_por: "c1",
      created_at: "2026-11-24T00:00:00Z",
    };
    const single = vi.fn().mockResolvedValue({ data: row, error: null });
    const select = vi.fn(() => ({ single }));
    const insert = vi.fn(() => ({ select }));
    const client = { from: vi.fn(() => ({ insert })) } as never;

    const saved = await compartirPlantillaConEntrenador("p1", "c2", "c1", client);
    expect(insert).toHaveBeenCalledWith({
      plan_id: "p1",
      profesor_id: "c2",
      compartido_por: "c1",
    });
    expect(saved).toEqual(row);
  });

  it("revocarPlantillaCompartida borra por (plan_id, profesor_id)", async () => {
    const eq2 = vi.fn().mockResolvedValue({ error: null });
    const eq1 = vi.fn(() => ({ eq: eq2 }));
    const del = vi.fn(() => ({ eq: eq1 }));
    const client = { from: vi.fn(() => ({ delete: del })) } as never;

    await revocarPlantillaCompartida("p1", "c2", client);
    expect(eq1).toHaveBeenCalledWith("plan_id", "p1");
    expect(eq2).toHaveBeenCalledWith("profesor_id", "c2");
  });

  it("duplicarPlantillaAMisPlantillas invoca clonar_plan_entrenamiento y eliminarPlantillaPropia borra por id", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: "nuevo-plan-id", error: null });
    await expect(duplicarPlantillaAMisPlantillas("p1", "Copia", { rpc } as never)).resolves.toBe(
      "nuevo-plan-id",
    );
    expect(rpc).toHaveBeenCalledWith("clonar_plan_entrenamiento", {
      p_plan_id: "p1",
      p_nuevo_nombre: "Copia",
    });

    const eq = vi.fn().mockResolvedValue({ error: null });
    const del = vi.fn(() => ({ eq }));
    await eliminarPlantillaPropia("p1", { from: vi.fn(() => ({ delete: del })) } as never);
    expect(eq).toHaveBeenCalledWith("id", "p1");
  });
});
