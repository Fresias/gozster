import { describe, expect, it } from "vitest";
import type { EstadoDolor } from "@/lib/dolor";
import { CUOTA, type EstadoCuota } from "@/lib/estado-cuota";
import { molestiasPendientes } from "@/lib/pendientes-hoy";
import {
  TEXTO_ESTADO_PUESTA,
  comprobarPuestaAPunto,
  hayLineaDeCuota,
  type EntradaPuestaAPunto,
  type IdLineaPuesta,
} from "@/lib/puesta-a-punto";
import { superaDiasSinEntrenar } from "@/lib/sin-entrenar";

/**
 * «Puesta a punto» de la ficha: función pura sobre lo que la ficha ya cargó. Cada regla sale de una que ya
 * existe («Para revisar hoy», «Sin entrenar», el vocabulario de la cuota, la vigencia que muestra el panel Rutina).
 */

// Martes 29 dic 2026, 15:00 en Buenos Aires.
const HOY = new Date("2026-12-29T18:00:00Z");
const DIA_MS = 86_400_000;
const hace = (dias: number) => new Date(HOY.getTime() - dias * DIA_MS).toISOString();
const en = (dias: number) => hace(-dias).slice(0, 10);

/** Un alumno con todo en orden; cada caso cambia solo lo que prueba. */
const enOrden: EntradaPuestaAPunto = {
  cuota: { estado: "AL_DIA", vencimiento: "2027-01-10" },
  rutina: { fechaFin: en(50) },
  entreno: { sesionesSemana: 2, objetivoSemanal: 3, diasSinEntrenar: 1, nuncaEntreno: false, alta: hace(140) },
  cuestionario: { respondido: "2026-08-12T14:00:00Z", requerido: true },
  dolor: null,
  hoy: HOY,
};

const comprobar = (cambios: Partial<EntradaPuestaAPunto> = {}) => comprobarPuestaAPunto({ ...enOrden, ...cambios });
const linea = (cambios: Partial<EntradaPuestaAPunto>, id: IdLineaPuesta) => {
  const l = comprobar(cambios).lineas.find((x) => x.id === id);
  if (!l) throw new Error(`falta la línea ${id}`);
  return l;
};
const entreno = (cambios: Partial<EntradaPuestaAPunto["entreno"]>) => ({ entreno: { ...enOrden.entreno, ...cambios } });
const dolor = (estado: EstadoDolor, eva: number, alarma = false) => ({
  dolor: { estado, eva, zona_articular: "HOMBRO", es_sintoma_alarma: alarma, severidad: "MODERADO" as const },
});

describe("Puesta a punto · el conjunto", () => {
  it("con todo en orden son cinco líneas, en un orden fijo, y el contador las cuenta todas", () => {
    const p = comprobar();
    expect(p.lineas.map((l) => l.id)).toEqual(["cuota", "rutina", "semana", "cuestionario", "dolor"]);
    expect(p.lineas.every((l) => l.estado === "orden")).toBe(true);
    expect(p).toMatchObject({ enOrden: 5, total: 5, peor: "orden", contador: "5 de 5 en orden" });
    expect(p.resumen).toBe("Todo en orden: no hay nada para revisar.");
  });

  it("no existe la línea «entró a la app»: ese dato no se registra", () => {
    expect(comprobar().lineas).toHaveLength(5);
    expect(JSON.stringify(comprobar())).not.toMatch(/entr[óo] a la app/i);
  });

  it("sin finanzas (la base no mandó la cuota) son cuatro líneas y el contador cuenta solo las presentes", () => {
    const p = comprobar({ cuota: null });
    expect(p.lineas.map((l) => l.id)).toEqual(["rutina", "semana", "cuestionario", "dolor"]);
    expect(p).toMatchObject({ enOrden: 4, total: 4, contador: "4 de 4 en orden" });
    // Y lo que haya pendiente se cuenta sobre cuatro, no sobre cinco.
    expect(comprobar({ cuota: null, rutina: null }).contador).toBe("3 de 4 en orden");
  });

  it("una sola cosa pendiente se nombra; varias, se cuentan; «falta» pesa más que «para mirar»", () => {
    const una = comprobar({ rutina: null });
    expect(una).toMatchObject({ enOrden: 4, total: 5, peor: "falta", contador: "4 de 5 en orden" });
    expect(una.resumen).toBe("Lo único para revisar: sin rutina asignada.");

    const soloMirar = comprobar(dolor("PENDIENTE", 4));
    expect(soloMirar.peor).toBe("mirar");
    expect(soloMirar.resumen).toBe("Lo único para revisar: dolor moderado sin atender.");

    const varias = comprobar({ rutina: null, cuota: { estado: "POR_VENCER", vencimiento: "2027-01-02" }, ...dolor("PENDIENTE", 8) });
    expect(varias).toMatchObject({ enOrden: 2, total: 5, peor: "falta", contador: "2 de 5 en orden" });
    expect(varias.resumen).toBe("Hay 3 cosas para revisar.");
  });

  it("alumno nuevo sin sesiones: el alta reciente no cuenta como «sin entrenar»; falta lo que falta de verdad", () => {
    const p = comprobar({
      rutina: null,
      entreno: { sesionesSemana: 0, objetivoSemanal: null, diasSinEntrenar: null, nuncaEntreno: true, alta: hace(2) },
      cuestionario: { respondido: null, requerido: true },
    });
    expect(p.lineas.map((l) => [l.id, l.estado, l.rotulo, l.evidencia])).toEqual([
      ["cuota", "orden", "Cuota al día", "Vence 10 ene 2027"],
      ["rutina", "falta", "Sin rutina asignada", null],
      ["semana", "orden", "Alta reciente", "Todavía no entrenó"],
      ["cuestionario", "falta", "Cuestionario sin responder", "Pedido en el alta"],
      ["dolor", "orden", "Sin dolor pendiente", null],
    ]);
    expect(p).toMatchObject({ enOrden: 3, total: 5, peor: "falta" });
    expect(p.resumen).toBe("Hay 2 cosas para revisar.");
  });

  it("cada línea dice a qué panel lleva y cómo se llama su botón", () => {
    expect(comprobar().lineas.map((l) => [l.id, l.panel, l.accion])).toEqual([
      ["cuota", "administracion", "Ver membresía"],
      ["rutina", "routine_workbench", "Ver rutina"],
      ["semana", "routine_workbench", "Ver registros"],
      ["cuestionario", "salud_anamnesis", "Ver salud"],
      ["dolor", "salud_anamnesis", "Ver salud"],
    ]);
  });

  it("los tres estados tienen su texto para el lector de pantalla", () => {
    expect(TEXTO_ESTADO_PUESTA).toEqual({ orden: "en orden", mirar: "para mirar", falta: "falta" });
  });

  it("es pura: no cambia la entrada y con la misma entrada da lo mismo", () => {
    const antes = JSON.stringify(enOrden);
    expect(comprobarPuestaAPunto(enOrden)).toEqual(comprobarPuestaAPunto(enOrden));
    expect(JSON.stringify(enOrden)).toBe(antes);
  });
});

describe("Puesta a punto · cuota", () => {
  it.each<[EstadoCuota, string, string, string | null]>([
    ["AL_DIA", "orden", "Cuota al día", "Vence 10 ene 2027"],
    ["PAGADA", "orden", "Cuota al día", "Vence 10 ene 2027"],
    ["POR_VENCER", "mirar", "Cuota por vencer", "Vence 10 ene 2027"],
    ["VENCIDA", "falta", "Cuota vencida", "Venció 10 ene 2027"],
    ["EN_PAUSA", "mirar", "Membresía en pausa", null],
    ["SIN_PLAN", "mirar", "Sin membresía activa", null],
    ["INACTIVA", "mirar", "Membresía inactiva", null],
    ["BAJA", "mirar", "De baja", null],
  ])("%s → %s · «%s»", (estado, esperado, rotulo, evidencia) => {
    expect(linea({ cuota: { estado, vencimiento: "2027-01-10" } }, "cuota")).toMatchObject({ estado: esperado, rotulo, evidencia });
  });

  it("el estado sigue el tono que la cuota ya tiene en Studio: verde en orden, rojo falta, el resto para mirar", () => {
    for (const estado of Object.keys(CUOTA) as EstadoCuota[]) {
      const tono = CUOTA[estado].tono;
      const esperado = tono === "success" ? "orden" : tono === "destructive" ? "falta" : "mirar";
      expect(linea({ cuota: { estado } }, "cuota").estado, estado).toBe(esperado);
    }
  });

  it("sin fecha de vencimiento (o con una que no es fecha) no se inventa la evidencia", () => {
    expect(linea({ cuota: { estado: "AL_DIA" } }, "cuota").evidencia).toBeNull();
    expect(linea({ cuota: { estado: "VENCIDA", vencimiento: null } }, "cuota").evidencia).toBeNull();
    expect(linea({ cuota: { estado: "AL_DIA", vencimiento: "no-es-fecha" } }, "cuota").evidencia).toBeNull();
  });

  it("la línea existe solo si la base mandó la cuota: su NULL gana sobre el permiso del cliente", () => {
    // `vista_alumnos` proyecta cuota = NULL a quien no ve las finanzas de ese alumno (GOZS-1412).
    expect(hayLineaDeCuota(null, true)).toBe(false);
    expect(hayLineaDeCuota(null, false)).toBe(false);
    expect(hayLineaDeCuota("AL_DIA", true)).toBe(true);
    // El permiso de la ficha solo puede ocultar más, nunca mostrar lo que la base ocultó.
    expect(hayLineaDeCuota("AL_DIA", false)).toBe(false);
    // Fila sin la columna (demo, alta recién hecha): no hay NULL que leer y decide el permiso de la ficha.
    expect(hayLineaDeCuota(undefined, true)).toBe(true);
    expect(hayLineaDeCuota(undefined, false)).toBe(false);
  });
});

describe("Puesta a punto · rutina (una sola vigencia: la fecha de fin de la rutina activa)", () => {
  it("sin rutina activa, falta", () => {
    expect(linea({ rutina: null }, "rutina")).toMatchObject({ estado: "falta", rotulo: "Sin rutina asignada", evidencia: null });
  });

  it("con fecha de fin por delante está vigente y dice cuánto le queda", () => {
    expect(linea({ rutina: { fechaFin: en(50) } }, "rutina")).toMatchObject({ estado: "orden", rotulo: "Rutina vigente", evidencia: "Vence en 50 días" });
    expect(linea({ rutina: { fechaFin: en(1) } }, "rutina").evidencia).toBe("Vence mañana");
    expect(linea({ rutina: { fechaFin: en(0) } }, "rutina")).toMatchObject({ estado: "orden", evidencia: "Vence hoy" });
  });

  it("con la fecha pasada queda para mirar y dice hace cuánto", () => {
    expect(linea({ rutina: { fechaFin: hace(1).slice(0, 10) } }, "rutina")).toMatchObject({ estado: "mirar", rotulo: "Rutina vencida", evidencia: "Venció ayer" });
    expect(linea({ rutina: { fechaFin: hace(5).slice(0, 10) } }, "rutina").evidencia).toBe("Venció hace 5 días");
  });

  it("sin fecha de fin (o todavía sin leer) está vigente, sin evidencia", () => {
    for (const fechaFin of [null, undefined, "no-es-fecha"]) {
      expect(linea({ rutina: { fechaFin } }, "rutina")).toMatchObject({ estado: "orden", rotulo: "Rutina vigente", evidencia: null });
    }
  });

  it("los días se cuentan en el calendario del gimnasio, no en UTC", () => {
    // 02:00 UTC del 29 todavía es 28 de diciembre (23:00) en Buenos Aires.
    const noche = new Date("2026-12-29T02:00:00Z");
    expect(linea({ hoy: noche, rutina: { fechaFin: "2026-12-28" } }, "rutina").evidencia).toBe("Vence hoy");
    expect(linea({ hoy: noche, rutina: { fechaFin: "2026-12-27" } }, "rutina")).toMatchObject({ estado: "mirar", evidencia: "Venció ayer" });
  });

  it("no usa el semáforo por días desde la asignación: una rutina asignada hace meses sigue vigente si no venció", () => {
    // `rutina-vigencia.ts` (directorio) la daría por vencida a los 22 días; acá manda `fecha_fin`.
    expect(linea({ rutina: { fechaFin: en(10) } }, "rutina").estado).toBe("orden");
  });
});

describe("Puesta a punto · entrenó esta semana", () => {
  it("con sesiones en la semana está en orden y las cuenta contra el objetivo si lo hay", () => {
    expect(linea(entreno({ sesionesSemana: 2, objetivoSemanal: 3 }), "semana")).toMatchObject({ estado: "orden", rotulo: "Entrenó esta semana", evidencia: "2 de 3 sesiones" });
    expect(linea(entreno({ sesionesSemana: 1, objetivoSemanal: null }), "semana").evidencia).toBe("1 sesión");
    expect(linea(entreno({ sesionesSemana: 4, objetivoSemanal: null }), "semana").evidencia).toBe("4 sesiones");
  });

  it("sin sesiones esta semana pero dentro de los 7 días no es un pendiente (un lunes a la mañana no avisa)", () => {
    expect(linea(entreno({ sesionesSemana: 0, diasSinEntrenar: 5 }), "semana")).toMatchObject({
      estado: "orden",
      rotulo: "Entrenó en los últimos 7 días",
      evidencia: "Último entreno hace 5 días",
    });
    expect(linea(entreno({ sesionesSemana: 0, diasSinEntrenar: 1 }), "semana").evidencia).toBe("Último entreno ayer");
    expect(linea(entreno({ sesionesSemana: 0, diasSinEntrenar: 7 }), "semana").estado).toBe("orden");
  });

  it("más de 7 días sin entrenar queda para mirar, con las palabras de «Para revisar hoy»", () => {
    expect(linea(entreno({ sesionesSemana: 0, diasSinEntrenar: 8 }), "semana")).toMatchObject({ estado: "mirar", rotulo: "Sin entrenar", evidencia: "Último entreno hace 8 días" });
  });

  it("quien nunca entrenó: alta reciente en orden; alta vieja o desconocida, para mirar", () => {
    const nunca = { sesionesSemana: 0, diasSinEntrenar: null, nuncaEntreno: true };
    expect(linea(entreno({ ...nunca, alta: hace(7) }), "semana")).toMatchObject({ estado: "orden", rotulo: "Alta reciente", evidencia: "Todavía no entrenó" });
    expect(linea(entreno({ ...nunca, alta: hace(8) }), "semana")).toMatchObject({ estado: "mirar", rotulo: "Sin entrenar", evidencia: "Nunca entrenó" });
    expect(linea(entreno({ ...nunca, alta: null }), "semana")).toMatchObject({ estado: "mirar", evidencia: "Nunca entrenó" });
  });

  it("con sesiones viejas fuera de la ventana no dice «nunca entrenó»", () => {
    expect(linea(entreno({ sesionesSemana: 0, diasSinEntrenar: null, nuncaEntreno: false }), "semana")).toMatchObject({
      estado: "mirar",
      rotulo: "Sin entrenar",
      evidencia: "Último entreno hace más de un año",
    });
  });

  it("queda para mirar exactamente cuando «Sin entrenar» de Inicio lo cuenta (`superaDiasSinEntrenar`)", () => {
    for (const [diasUltima, diasAlta] of [[3, 60], [7, 60], [8, 60], [20, 60], [null, 2], [null, 7], [null, 8], [null, 90]] as const) {
      const deInicio = superaDiasSinEntrenar(
        { ultimo_entreno_at: diasUltima === null ? null : hace(diasUltima), created_at: hace(diasAlta) },
        HOY.getTime(),
      );
      const deLaFicha = linea(
        entreno({ sesionesSemana: 0, diasSinEntrenar: diasUltima, nuncaEntreno: diasUltima === null, alta: hace(diasAlta) }),
        "semana",
      ).estado;
      expect(deLaFicha === "mirar", `última ${diasUltima}, alta ${diasAlta}`).toBe(deInicio);
    }
  });
});

describe("Puesta a punto · cuestionario", () => {
  it("respondido, en orden y con su fecha", () => {
    expect(linea({}, "cuestionario")).toMatchObject({ estado: "orden", rotulo: "Cuestionario respondido", evidencia: "Respondido 12 ago 2026" });
  });

  it("sin responder: falta si se pidió en el alta, para mirar si es opcional", () => {
    expect(linea({ cuestionario: { respondido: null, requerido: true } }, "cuestionario")).toMatchObject({ estado: "falta", rotulo: "Cuestionario sin responder", evidencia: "Pedido en el alta" });
    expect(linea({ cuestionario: { respondido: null, requerido: false } }, "cuestionario")).toMatchObject({ estado: "mirar", rotulo: "Cuestionario sin responder", evidencia: "Opcional" });
  });
});

describe("Puesta a punto · dolor", () => {
  it("sin dolor o con el dolor resuelto, en orden", () => {
    expect(linea({ dolor: null }, "dolor")).toMatchObject({ estado: "orden", rotulo: "Sin dolor pendiente", evidencia: null });
    expect(linea(dolor("RESUELTO", 6), "dolor")).toMatchObject({ estado: "orden", rotulo: "Sin dolor pendiente", evidencia: null });
  });

  it("pendiente queda para mirar y el rótulo lo dice, con el nivel y la evidencia", () => {
    expect(linea(dolor("PENDIENTE", 4), "dolor")).toMatchObject({ estado: "mirar", rotulo: "Dolor moderado sin atender", evidencia: "Hombro · EVA 4" });
    expect(linea(dolor("PENDIENTE", 8), "dolor").rotulo).toBe("Dolor alto sin atender");
    expect(linea(dolor("PENDIENTE", 2), "dolor").rotulo).toBe("Dolor leve sin atender");
    // Un síntoma de alarma es alto aunque el EVA sea bajo.
    expect(linea(dolor("PENDIENTE", 2, true), "dolor").rotulo).toBe("Dolor alto sin atender");
  });

  it("atendido ya no es un pendiente, pero sigue a la vista", () => {
    expect(linea(dolor("ATENDIDO", 4), "dolor")).toMatchObject({ estado: "orden", rotulo: "Dolor atendido", evidencia: "Hombro · EVA 4" });
  });

  it("el rótulo nunca contradice al estado: «Sin dolor pendiente» solo va con «en orden»", () => {
    for (const estado of ["PENDIENTE", "ATENDIDO", "RESUELTO"] as const) {
      for (const eva of [0, 3, 5, 9]) {
        const l = linea(dolor(estado, eva), "dolor");
        if (l.rotulo === "Sin dolor pendiente") expect(l.estado).toBe("orden");
        if (l.estado !== "orden") expect(l.rotulo).toMatch(/sin atender$/);
      }
    }
  });

  it("es un pendiente exactamente cuando lo es en «Para revisar hoy» (`molestiasPendientes`)", () => {
    for (const estado of ["PENDIENTE", "ATENDIDO", "RESUELTO"] as const) {
      const enInicio = molestiasPendientes([{ id: "r1", alumno_id: "a1", eva: 5, estado }]).length > 0;
      expect(linea(dolor(estado, 5), "dolor").estado === "mirar", estado).toBe(enInicio);
    }
  });

  it("la zona se escribe con mayúscula inicial y sin zona queda solo el EVA", () => {
    expect(linea({ dolor: { estado: "PENDIENTE", eva: 6, zona_articular: "rodilla derecha", es_sintoma_alarma: false, severidad: "MODERADO" } }, "dolor").evidencia).toBe("Rodilla derecha · EVA 6");
    expect(linea({ dolor: { estado: "PENDIENTE", eva: 6, zona_articular: "", es_sintoma_alarma: false, severidad: "MODERADO" } }, "dolor").evidencia).toBe("EVA 6");
  });
});
