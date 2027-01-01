import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { MONTO_OCULTO } from "@/components/coach/monto-oculto";
import {
  alumnosQueVe,
  cuentaNivel,
  DIAS_VE_FINANZAS,
  dibujoAcceso,
  fraseAcceso,
  MOTIVO_MAYORIA,
  MOTIVO_PISO,
  MOTIVO_PROPIO,
  MOTIVO_SOLO_COACH,
  motivoBloqueo,
  NIVELES,
  nivelDe,
  nombreCorto,
  ROTULO_PASTILLA,
  TOPE_MARCAS,
  ultimoDiaVeFinanzas,
  type NivelAcceso,
} from "@/lib/acceso-equipo";
import { ENTIDADES_AUDITADAS, nombreCampoLegible, normalizarFiltroAuditoria, resumirCambio } from "@/services/auditoria-service";
import { fijarVeFinanzas, leerEquipo, listarMiembros, type ClienteOrg } from "@/services/organizacion-service";

/**
 * Equipo · acceso por persona (K40): las reglas puras del panel, la lectura del equipo en un viaje y el
 * contrato de la hoja de estilos nueva. La pantalla se prueba en `equipo-acceso-por-persona.spec.tsx` y la
 * base en `equipo-finanzas-vencimiento.db.spec.ts`.
 */

const COACH = { perfilId: "c", nombre: "Nico G.", rol: "COACH" as const, veFinanzas: false, alumnos: 12, alumnosAsignados: 14 };
const HEAD = { perfilId: "h", nombre: "Marcos R.", rol: "HEAD_COACH" as const, veFinanzas: false, alumnos: 0, alumnosAsignados: 0 };

describe("acceso por persona · niveles", () => {
  it("el nivel sale del rol y de las finanzas vigentes; un head coach es head coach aunque arrastre el permiso", () => {
    expect(nivelDe({ rol: "COACH", veFinanzas: false })).toBe("coach");
    expect(nivelDe({ rol: "COACH", veFinanzas: true })).toBe("finanzas");
    expect(nivelDe({ rol: "HEAD_COACH", veFinanzas: false })).toBe("head");
    expect(nivelDe({ rol: "HEAD_COACH", veFinanzas: true })).toBe("head");
  });

  it("tres niveles en orden, con el rótulo de la pastilla y la línea que dice qué alcanza cada uno", () => {
    expect(NIVELES.map((n) => n.id)).toEqual(["coach", "finanzas", "head"]);
    expect(NIVELES.map((n) => n.nombre)).toEqual(["Coach", "Coach con finanzas", "Head coach"]);
    expect(ROTULO_PASTILLA).toEqual({ coach: "Sin finanzas", finanzas: "Ve finanzas", head: "Head coach" });
    for (const n of NIVELES) expect(n.linea).not.toMatch(/\.$/);
  });

  it("la lista de vencimientos es cerrada: días enteros, sin fechas", () => {
    expect([...DIAS_VE_FINANZAS]).toEqual([30]);
  });
});

describe("acceso por persona · qué nivel queda bloqueado y por qué", () => {
  const caso = (extra: Partial<Parameters<typeof motivoBloqueo>[0]>) =>
    motivoBloqueo({ miembro: HEAD, destino: "coach", esYo: false, sinVotacion: false, headCoaches: 2, ...extra });

  it("a un coach, un head coach lo pasa a cualquier nivel", () => {
    for (const destino of ["coach", "finanzas", "head"] as NivelAcceso[]) {
      expect(caso({ miembro: COACH, destino })).toBeNull();
      expect(caso({ miembro: { ...COACH, veFinanzas: true }, destino })).toBeNull();
    }
  });

  it("el nivel que la persona ya tiene nunca está bloqueado", () => {
    expect(caso({ destino: "head" })).toBeNull();
    expect(caso({ destino: "head", esYo: true })).toBeNull();
    expect(caso({ destino: "head", sinVotacion: true, headCoaches: 1 })).toBeNull();
  });

  it("sacarle el rol a un head coach necesita la mayoría: «Cambiar a Coach» sale bloqueado con ese motivo", () => {
    expect(caso({ destino: "coach" })).toBe(MOTIVO_MAYORIA);
    expect(caso({ destino: "finanzas" })).toBe(MOTIVO_MAYORIA);
    expect(MOTIVO_MAYORIA).toContain("pedí su baja");
  });

  it("la propia fila explica que decide la mayoría, sin mandar a pedir la propia baja", () => {
    expect(caso({ destino: "coach", esYo: true })).toBe(MOTIVO_PROPIO);
    expect(caso({ destino: "finanzas", esYo: true })).toBe(MOTIVO_PROPIO);
    expect(MOTIVO_PROPIO).not.toContain("pedí su baja");
  });

  it("el superadmin degrada sin votación: «Coach» libre, finanzas recién como coach, y nunca al único head coach", () => {
    expect(caso({ destino: "coach", sinVotacion: true })).toBeNull();
    expect(caso({ destino: "finanzas", sinVotacion: true })).toBe(MOTIVO_SOLO_COACH);
    expect(caso({ destino: "coach", sinVotacion: true, headCoaches: 1 })).toBe(MOTIVO_PISO);
    expect(caso({ destino: "finanzas", sinVotacion: true, headCoaches: 1 })).toBe(MOTIVO_PISO);
  });

  it("los motivos se escriben sin punto final (la pantalla lo pone) y en voseo", () => {
    for (const m of [MOTIVO_MAYORIA, MOTIVO_SOLO_COACH, MOTIVO_PISO, MOTIVO_PROPIO]) expect(m).not.toMatch(/[.!]$/);
  });
});

describe("acceso por persona · la frase y las cifras", () => {
  it("un coach ve a sus asignados (titular o apoyo); un head coach, a todos", () => {
    expect(alumnosQueVe(COACH, "coach", 52)).toBe(14);
    expect(alumnosQueVe(COACH, "finanzas", 52)).toBe(14);
    expect(alumnosQueVe(COACH, "head", 52)).toBe(52);
    // Sin el dato nuevo, cae al de siempre (titular).
    expect(alumnosQueVe({ alumnos: 12 }, "coach", 52)).toBe(12);
    expect(alumnosQueVe(COACH, "head", null)).toBeNull();
  });

  it("la cifra de cada nivel", () => {
    expect(cuentaNivel(COACH, "coach", 52)).toBe("14 alumnos");
    expect(cuentaNivel(COACH, "finanzas", 52)).toBe("14 con cuota");
    expect(cuentaNivel(COACH, "head", 52)).toBe("52 alumnos");
    expect(cuentaNivel({ alumnos: 1 }, "coach", 52)).toBe("1 alumno");
    expect(cuentaNivel(COACH, "head", null)).toBe("Todos los alumnos");
  });

  it("«Nico ve 14 de los 52 alumnos de GOZS», con el alcance de cada nivel", () => {
    expect(fraseAcceso(COACH, "coach", 52, "GOZS")).toEqual({
      fuerte: "Nico ve 14 de los 52 alumnos de GOZS.",
      resto: `Los montos se le muestran como ${MONTO_OCULTO}.`,
    });
    expect(fraseAcceso(COACH, "finanzas", 52, "GOZS")).toEqual({
      fuerte: "Nico ve 14 de los 52 alumnos de GOZS.",
      resto: "Sus cuotas, en solo lectura.",
    });
    expect(fraseAcceso(COACH, "head", 52, "GOZS")).toEqual({
      fuerte: "Nico ve los 52 alumnos de GOZS.",
      resto: "Registra pagos, cambia precios y gestiona el equipo.",
    });
  });

  it("casos de borde: sin alumnos, uno solo, sin total y sin nombre de organización", () => {
    expect(fraseAcceso(COACH, "coach", 0, "GOZS").fuerte).toBe("GOZS todavía no tiene alumnos.");
    expect(fraseAcceso(COACH, "coach", 0, "").fuerte).toBe("Todavía no hay alumnos.");
    expect(fraseAcceso({ nombre: "Nico G.", alumnos: 1 }, "coach", 1, "GOZS").fuerte).toBe("Nico ve 1 de 1 alumno de GOZS.");
    expect(fraseAcceso(COACH, "head", 1, "GOZS").fuerte).toBe("Nico ve al único alumno de GOZS.");
    expect(fraseAcceso(COACH, "coach", null, "GOZS").fuerte).toBe("Nico ve 14 alumnos de GOZS.");
    expect(fraseAcceso(COACH, "head", null, "GOZS").fuerte).toBe("Nico ve a todos los alumnos de GOZS.");
    expect(fraseAcceso(COACH, "coach", 52, "").fuerte).toBe("Nico ve 14 de los 52 alumnos.");
  });

  it("el nombre corto es el primer nombre", () => {
    expect(nombreCorto("  Nico  G. ")).toBe("Nico");
    expect(nombreCorto("Nico")).toBe("Nico");
    expect(nombreCorto("")).toBe("");
  });
});

describe("acceso por persona · la tira", () => {
  it("hasta 60 alumnos, una marca por alumno; por encima, una barra de dos tramos", () => {
    expect(TOPE_MARCAS).toBe(60);
    expect(dibujoAcceso(14, 52)).toEqual({ modo: "marcas", ve: 14, total: 52 });
    expect(dibujoAcceso(60, 60)).toEqual({ modo: "marcas", ve: 60, total: 60 });
    expect(dibujoAcceso(14, 61)).toMatchObject({ modo: "barra", ve: 14, total: 61 });
    expect(dibujoAcceso(50, 200)).toEqual({ modo: "barra", ve: 50, total: 200, porcentaje: 25 });
  });

  it("nunca dibuja más de lo que hay, y sin total o sin alumnos no dibuja", () => {
    expect(dibujoAcceso(70, 52)).toEqual({ modo: "marcas", ve: 52, total: 52 });
    expect(dibujoAcceso(-3, 52)).toEqual({ modo: "marcas", ve: 0, total: 52 });
    expect(dibujoAcceso(14, null)).toBeNull();
    expect(dibujoAcceso(null, 52)).toBeNull();
    expect(dibujoAcceso(0, 0)).toBeNull();
  });
});

describe("acceso por persona · la fecha que muestra el botón", () => {
  it("cuenta días civiles de Buenos Aires, igual que la base", () => {
    // 29 dic 2026 12:00 en Buenos Aires.
    expect(ultimoDiaVeFinanzas(Date.parse("2026-12-29T15:00:00Z"), 30)).toBe("2027-01-28");
    // 23:30 del 29 en Buenos Aires ya es el 30 en UTC: sigue contando desde el 29.
    expect(ultimoDiaVeFinanzas(Date.parse("2026-12-30T02:30:00Z"), 30)).toBe("2027-01-28");
    // 00:10 del 30 en Buenos Aires.
    expect(ultimoDiaVeFinanzas(Date.parse("2026-12-30T03:10:00Z"), 30)).toBe("2027-01-29");
  });
});

describe("organizacion-service · el equipo en un viaje", () => {
  const fila = (extra: Record<string, unknown>) => ({
    perfil_id: "x",
    nombre_completo: "Persona",
    email: "p@ficticio.ar",
    rol: "COACH",
    tambien_entrena: false,
    ve_finanzas: false,
    ve_finanzas_hasta: null,
    alumnos: 0,
    alumnos_asignados: 0,
    alumnos_visibles: 0,
    ...extra,
  });

  it("una sola RPC trae personas, acceso, vencimiento, total y cuántos ve cada una", async () => {
    const rpc = vi.fn(async () => ({
      data: {
        total_alumnos: 52,
        miembros: [
          fila({ perfil_id: "co-n", nombre_completo: " Nico G. ", ve_finanzas: true, ve_finanzas_hasta: "2027-01-12", alumnos: 12, alumnos_asignados: 14, alumnos_visibles: 14 }),
          fila({ perfil_id: "hc-b", nombre_completo: "Marcos R.", rol: "HEAD_COACH", alumnos_visibles: 52 }),
          fila({ perfil_id: "co-a", nombre_completo: null, email: "ana@ficticio.ar", ve_finanzas: false, ve_finanzas_hasta: "2026-01-01" }),
        ],
      },
      error: null,
    }));
    const from = vi.fn();
    const r = await leerEquipo("org-1", { rpc, from } as unknown as ClienteOrg);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("listar_equipo_org", { p_organizacion_id: "org-1" });
    expect(from).not.toHaveBeenCalled();
    if (!r.ok) throw new Error("debía leer");
    expect(r.data.totalAlumnos).toBe(52);
    // Head coaches primero; después por nombre.
    expect(r.data.miembros.map((m) => m.perfilId)).toEqual(["hc-b", "co-a", "co-n"]);
    expect(r.data.miembros[2]).toEqual({
      perfilId: "co-n",
      nombre: "Nico G.",
      email: "p@ficticio.ar",
      rol: "COACH",
      veFinanzas: true,
      veFinanzasHasta: "2027-01-12",
      tambienEntrena: false,
      alumnos: 12,
      alumnosAsignados: 14,
      alumnosVisibles: 14,
    });
    // Sin nombre cae al mail, y una fecha sin permiso vigente no se muestra.
    expect(r.data.miembros[1]).toMatchObject({ nombre: "ana@ficticio.ar", veFinanzas: false, veFinanzasHasta: null });
    expect((await listarMiembros("org-1", { rpc, from } as unknown as ClienteOrg))).toMatchObject({ ok: true, data: r.data.miembros });
  });

  it("si la base rechaza la lectura (no es head coach de esa organización), no cae a la lectura anterior", async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { code: "42501", message: "Solo un head coach ve el equipo de su organización" } }));
    const from = vi.fn();
    const r = await leerEquipo("org-1", { rpc, from } as unknown as ClienteOrg);
    expect(r).toMatchObject({ ok: false, error: { codigo: "sin_permiso" } });
    expect(from).not.toHaveBeenCalled();
  });

  it("con una base que todavía no tiene la RPC, lee como antes: sin total ni fecha, y el panel no inventa cifras", async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { code: "PGRST202", message: "no existe" } }));
    const miembros = [
      { perfil_id: "co-n", rol: "COACH", ve_finanzas: true, perfiles: { nombre_completo: "Nico G.", email: "n@ficticio.ar", tambien_entrena: false } },
    ];
    const asignados = [{ profesor_asignado_id: "co-n" }, { profesor_asignado_id: "co-n" }];
    const consulta = (data: unknown) => {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "eq", "in", "is"]) q[m] = () => q;
      q.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data, error: null }).then(ok);
      return q;
    };
    const from = vi.fn((tabla: string) => consulta(tabla === "organizacion_miembros" ? miembros : asignados));
    const r = await leerEquipo("org-1", { rpc, from } as unknown as ClienteOrg);
    if (!r.ok) throw new Error("debía leer");
    expect(r.data.totalAlumnos).toBeNull();
    expect(r.data.miembros).toEqual([
      { perfilId: "co-n", nombre: "Nico G.", email: "n@ficticio.ar", rol: "COACH", veFinanzas: true, tambienEntrena: false, alumnos: 2 },
    ]);
  });

  it("habilitar manda los días solo cuando hay; quitar nunca manda días; la fecha no viaja", async () => {
    const rpc = vi.fn(async () => ({ data: null, error: null }));
    const c = { rpc, from: vi.fn() } as unknown as ClienteOrg;
    await fijarVeFinanzas("co-n", true, 30, c);
    await fijarVeFinanzas("co-n", true, null, c);
    await fijarVeFinanzas("co-n", true, undefined, c);
    await fijarVeFinanzas("co-n", false, 30, c);
    expect(rpc.mock.calls).toEqual([
      ["fijar_ve_finanzas_coach", { p_perfil_id: "co-n", p_habilitado: true, p_dias: 30 }],
      ["fijar_ve_finanzas_coach", { p_perfil_id: "co-n", p_habilitado: true }],
      ["fijar_ve_finanzas_coach", { p_perfil_id: "co-n", p_habilitado: true }],
      ["fijar_ve_finanzas_coach", { p_perfil_id: "co-n", p_habilitado: false }],
    ]);
  });

  it("el rechazo de una opción fuera de lista llega con el texto de la base", async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { code: "22023", message: "Elegí una de las opciones de vencimiento" } }));
    const r = await fijarVeFinanzas("co-n", true, 30, { rpc, from: vi.fn() } as unknown as ClienteOrg);
    expect(r).toEqual({ ok: false, error: { codigo: "invalido", mensaje: "Elegí una de las opciones de vencimiento" } });
  });
});

describe("registro de cambios · el rastro del acceso se lee", () => {
  it("la entidad tiene nombre («Equipo»), se puede filtrar y sus campos se leen sin jerga", () => {
    expect(ENTIDADES_AUDITADAS.organizacion_miembros).toBe("Equipo");
    expect(normalizarFiltroAuditoria({ entidad: "organizacion_miembros" }).entidad).toBe("organizacion_miembros");
    expect(nombreCampoLegible("perfil_id")).toBe("Persona");
    expect(nombreCampoLegible("ve_finanzas")).toBe("Ve finanzas");
    expect(nombreCampoLegible("ve_finanzas_hasta")).toBe("Ve finanzas hasta");
    expect(nombreCampoLegible("rol")).toBe("Rol");
  });

  it("el resumen dice a quién, qué cambió y hasta cuándo, con la fecha en el formato de la casa", () => {
    const antes = { perfil_id: "11111111-1111-4111-8111-111111111111", rol: "COACH", ve_finanzas: false, ve_finanzas_hasta: null };
    const despues = { ...antes, ve_finanzas: true, ve_finanzas_hasta: "2027-01-28" };
    const nombres = new Map([[antes.perfil_id, "Nico G."]]);
    const resumen = JSON.stringify(resumirCambio(antes, despues, nombres));
    expect(resumen).toContain("28 ene 2027");
    expect(resumen).toContain("Sí");
    expect(resumen).not.toContain(antes.perfil_id);
  });
});

describe("Studio v3 · hoja 21 (Equipo: acceso por persona)", () => {
  const raiz = resolve(__dirname, "../..");
  const leer = (ruta: string) => readFileSync(resolve(raiz, ruta), "utf8");
  const hoja = leer("src/app/(coach)/studio/v3/21-equipo-acceso.css");
  const sinComentarios = hoja.replace(/\/\*[\s\S]*?\*\//g, "");

  it("se importa antes de 09-movimiento-reducido, que va última", () => {
    const indice = leer("src/app/(coach)/studio/studio-v3.css");
    const importadas = [...indice.matchAll(/@import\s+"\.\/v3\/([^"]+)"/g)].map((m) => m[1]);
    expect(importadas).toContain("21-equipo-acceso.css");
    expect(importadas.at(-1)).toBe("09-movimiento-reducido.css");
    expect(importadas.indexOf("21-equipo-acceso.css")).toBeLessThan(importadas.indexOf("09-movimiento-reducido.css"));
  });

  it("todo selector cuelga de `.theme-studio[data-v3]`", () => {
    const selectores = [...sinComentarios.matchAll(/(^|[{};])\s*([^{}@;]+)\{/g)].map((m) => m[2]!.trim()).filter((s) => s.startsWith("."));
    expect(selectores.length).toBeGreaterThan(20);
    for (const s of selectores) expect(s, s).toMatch(/^\.theme-studio\[data-v3\] /);
  });

  it("la pastilla presionada cede la forma y tiene su par, letra por letra, en 09", () => {
    expect(sinComentarios).toContain(".theme-studio[data-v3] .s-acceso__pastilla:active { border-radius: var(--s-r-boton-press);");
    const reducido = leer("src/app/(coach)/studio/v3/09-movimiento-reducido.css");
    expect(reducido).toContain(".theme-studio[data-v3] .s-acceso__pastilla:active { border-radius: var(--s-r-full); }");
  });

  it("sin capas con número, sin sombras animadas, sin radio de 2 px y sin colores de gráfico", () => {
    expect(sinComentarios).not.toMatch(/z-index/);
    expect(sinComentarios).not.toMatch(/--s-graf-/);
    expect(sinComentarios).not.toMatch(/border-radius:\s*2px/);
    expect(sinComentarios).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(/);
    for (const m of sinComentarios.matchAll(/(?:transition|animation)[a-z-]*:\s*([^;}]+)/g)) expect(m[1], m[0]).not.toMatch(/box-shadow|(?:^|[\s,])all(?:[\s,]|$)/);
    // Las marcas de la tira no llevan transición propia (hasta 60 por panel).
    const marca = [...sinComentarios.matchAll(/\.s-acceso__marca[^{]*\{([^}]*)\}/g)].map((m) => m[1]).join(" ");
    expect(marca).not.toMatch(/transition|animation/);
  });

  it("la fila abierta sube de capa con el token, desde la pantalla", () => {
    const fila = leer("src/components/coach/organizacion/equipo-studio.tsx");
    expect(fila).toContain("has-[[aria-expanded=true]]:z-[var(--s-z-abierta)]");
    expect(sinComentarios).not.toContain("--s-z-abierta");
  });
});
