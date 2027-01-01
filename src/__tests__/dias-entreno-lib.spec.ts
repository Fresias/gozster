import { describe, expect, it } from "vitest";
import {
  DIAS_SEMANA,
  HORAS_FRECUENTES,
  HORA_POR_DEFECTO,
  alternarDia,
  compararConRutina,
  diasDeRutinaActiva,
  fraseDiasEntrenoCoach,
  juntarDias,
  mismosDiasEntreno,
  moverHora,
  normalizarDias,
  normalizarDiasEntreno,
  normalizarHora,
  renglonDiasEntreno,
  resumenCortoDiasEntreno,
  resumenDiasEntreno,
} from "@/lib/dias-entreno";

// Alumno · días y calendario: la regla de días y de hora, sin reloj ni red.

describe("días de entrenamiento · días", () => {
  it("la semana es ISO (1 = lunes … 7 = domingo), con su código de calendario", () => {
    expect(DIAS_SEMANA.map((d) => d.iso)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(DIAS_SEMANA.map((d) => d.ics)).toEqual(["MO", "TU", "WE", "TH", "FR", "SA", "SU"]);
    expect(DIAS_SEMANA.map((d) => d.corto)).toEqual(["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"]);
  });

  it("normaliza: sin repetir, en orden y solo días que existen", () => {
    expect(normalizarDias([5, 1, 3, 3, 1])).toEqual([1, 3, 5]);
    expect(normalizarDias([0, 8, -1, 2.5, "4", " ", null, undefined, {}, 7])).toEqual([4, 7]);
    expect(normalizarDias("135")).toEqual([]);
    expect(normalizarDias(null)).toEqual([]);
  });

  it("alternar marca y desmarca un día, y no toca nada con un día que no existe", () => {
    expect(alternarDia([1, 5], 3)).toEqual([1, 3, 5]);
    expect(alternarDia([1, 3, 5], 3)).toEqual([1, 5]);
    expect(alternarDia([1], 1)).toEqual([]);
    expect(alternarDia([1, 5], 9)).toEqual([1, 5]);
  });

  it("dice los días como se leen", () => {
    expect(juntarDias([1])).toBe("lunes");
    expect(juntarDias([1, 3])).toBe("lunes y miércoles");
    expect(juntarDias([5, 1, 3])).toBe("lunes, miércoles y viernes");
    expect(juntarDias([1, 2, 3, 4, 5, 6, 7])).toBe("todos los días");
  });
});

describe("días de entrenamiento · hora", () => {
  it("acepta en punto o y media, con o sin segundos (como una columna time)", () => {
    expect(normalizarHora("19:00")).toBe("19:00");
    expect(normalizarHora("07:30:00")).toBe("07:30");
    expect(normalizarHora(" 23:30 ")).toBe("23:30");
    for (const mala of ["19:15", "24:00", "7:00", "19:00:30", "", "19", null, 1900]) {
      expect(normalizarHora(mala), String(mala)).toBeNull();
    }
  });

  it("mueve de a media hora y da la vuelta a medianoche", () => {
    expect(moverHora("19:00", 1)).toBe("19:30");
    expect(moverHora("19:00", -1)).toBe("18:30");
    expect(moverHora("23:30", 1)).toBe("00:00");
    expect(moverHora("00:00", -1)).toBe("23:30");
    expect(moverHora("19:15", 1)).toBe("19:15");
  });

  it("las horas de un toque y la de arranque son válidas", () => {
    for (const h of [...HORAS_FRECUENTES, HORA_POR_DEFECTO]) expect(normalizarHora(h)).toBe(h);
    expect(HORAS_FRECUENTES).toContain(HORA_POR_DEFECTO);
  });
});

describe("días de entrenamiento · lo que llega y lo que se dice", () => {
  it("valida lo que llega del servidor o del teléfono", () => {
    expect(normalizarDiasEntreno({ dias: [5, 1, 3], hora: "19:00:00" })).toEqual({ dias: [1, 3, 5], hora: "19:00" });
    expect(normalizarDiasEntreno({ dias: [], hora: "19:00" })).toBeNull();
    expect(normalizarDiasEntreno({ dias: [1], hora: "19:10" })).toBeNull();
    expect(normalizarDiasEntreno(null)).toBeNull();
    expect(normalizarDiasEntreno("lunes")).toBeNull();
  });

  it("compara dos elecciones", () => {
    const a = { dias: [1, 3], hora: "19:00" };
    expect(mismosDiasEntreno(a, { dias: [1, 3], hora: "19:00" })).toBe(true);
    expect(mismosDiasEntreno(a, { dias: [1, 3], hora: "19:30" })).toBe(false);
    expect(mismosDiasEntreno(a, { dias: [1, 5], hora: "19:00" })).toBe(false);
    expect(mismosDiasEntreno(a, null)).toBe(false);
    expect(mismosDiasEntreno(null, null)).toBe(true);
  });

  it("el resumen dice el evento antes de guardarlo, o por qué no se puede guardar", () => {
    expect(resumenDiasEntreno([1, 3, 5], "19:00")).toBe("Lunes, miércoles y viernes a las 19:00");
    expect(resumenDiasEntreno([1, 2, 3, 4, 5, 6, 7], "07:30")).toBe("Todos los días a las 07:30");
    expect(resumenDiasEntreno([], "19:00")).toBe("Elegí al menos un día");
  });

  it("la forma corta para un renglón y la frase que lee el coach", () => {
    expect(resumenCortoDiasEntreno({ dias: [1, 3, 5], hora: "19:00" })).toBe("Lun, mié y vie · 19:00");
    expect(resumenCortoDiasEntreno({ dias: [1, 2, 3, 4, 5, 6, 7], hora: "07:00" })).toBe("Todos los días · 07:00");
    expect(fraseDiasEntrenoCoach({ dias: [1, 3, 5], hora: "19:00" })).toBe("entrena lun, mié y vie a las 19:00");
    expect(fraseDiasEntrenoCoach({ dias: [6], hora: "10:30" })).toBe("entrena sáb a las 10:30");
    expect(fraseDiasEntrenoCoach({ dias: [1, 2, 3, 4, 5, 6, 7], hora: "07:00" })).toBe("entrena todos los días a las 07:00");
  });
});

describe("días de entrenamiento · contra la rutina activa", () => {
  const rutina = (estado: string, repetibles = 0, dias = 3) => ({
    planes: [{ id: "plan-1", estado }, { id: "plan-viejo", estado: "INACTIVO" }],
    dias: [
      ...Array.from({ length: dias }, () => ({ plan_id: "plan-1", repetible: false })),
      ...Array.from({ length: repetibles }, () => ({ plan_id: "plan-1", repetible: true })),
      { plan_id: "plan-viejo", repetible: false },
    ],
  });

  it("la cantidad de días sale de la rutina activa: solo su secuencia, sin los repetibles ni otros planes", () => {
    expect(diasDeRutinaActiva(rutina("ACTIVO"))).toBe(3);
    expect(diasDeRutinaActiva(rutina("ACTIVO", 2, 4))).toBe(4);
    expect(diasDeRutinaActiva(rutina("ACTIVO", 2, 0))).toBe(0);
  });

  it("sin rutina, o con una que no está activa, no hay días que comparar", () => {
    expect(diasDeRutinaActiva(null)).toBe(0);
    expect(diasDeRutinaActiva({ planes: [], dias: [] })).toBe(0);
    expect(diasDeRutinaActiva(rutina("INACTIVO"))).toBe(0);
    expect(diasDeRutinaActiva(rutina("BORRADOR"))).toBe(0);
  });

  it("dice cuántos de los días de la rutina eligió", () => {
    expect(compararConRutina(0, 3)).toBe("Tu rutina tiene 3 días por semana.");
    expect(compararConRutina(0, 1)).toBe("Tu rutina tiene 1 día por semana.");
    expect(compararConRutina(2, 3)).toBe("2 de los 3 días de tu rutina · cada semana");
    expect(compararConRutina(3, 3)).toBe("Los 3 días de tu rutina · cada semana");
    expect(compararConRutina(1, 1)).toBe("El día de tu rutina · cada semana");
    expect(compararConRutina(5, 3)).toBe("Los 3 días de tu rutina y 2 más · cada semana");
    expect(compararConRutina(3, 1)).toBe("El día de tu rutina y 2 más · cada semana");
  });

  it("sin rutina activa no nombra la rutina", () => {
    expect(compararConRutina(0, 0)).toBe("Elegí los días que quieras.");
    expect(compararConRutina(2, 0)).toBe("Cada semana");
  });

  it("si la rutina cambia de cantidad de días, el texto cambia solo y lo elegido no se toca", () => {
    const elegidos = { dias: [1, 3, 5], hora: "19:00" };
    expect(compararConRutina(elegidos.dias.length, 3)).toBe("Los 3 días de tu rutina · cada semana");
    expect(compararConRutina(elegidos.dias.length, 4)).toBe("3 de los 4 días de tu rutina · cada semana");
    expect(compararConRutina(elegidos.dias.length, 2)).toBe("Los 2 días de tu rutina y 1 más · cada semana");
    // El renglón de Inicio solo avisa cuando la rutina pide más días que los elegidos.
    expect(renglonDiasEntreno(elegidos, 3)).toBe("Lun, mié y vie · 19:00");
    expect(renglonDiasEntreno(elegidos, 4)).toBe("Lun, mié y vie · 19:00 · tu rutina tiene 4 días");
    expect(renglonDiasEntreno(elegidos, 2)).toBe("Lun, mié y vie · 19:00");
    expect(renglonDiasEntreno(elegidos, 0)).toBe("Lun, mié y vie · 19:00");
    expect(elegidos).toEqual({ dias: [1, 3, 5], hora: "19:00" });
  });
});
