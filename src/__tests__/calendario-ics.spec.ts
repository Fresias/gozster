import { describe, expect, it } from "vitest";
import {
  NOMBRE_ARCHIVO_ICS,
  escaparTextoIcs,
  generarIcsSemanal,
  plegarLineaIcs,
  primerDiaDelEvento,
  urlDescargaIcs,
} from "@/lib/calendario-ics";

// Alumno · días y calendario: el archivo de calendario se arma en el teléfono con una función pura.
// Lunes 4 de enero de 2027 a las 10:00 de Buenos Aires.
const LUNES = new Date("2027-01-04T13:00:00Z");
const UID = "7b0c1d5e-2a53-4a3e-9d4b-1f0a6c8e2b11";

const octetos = (s: string) => new TextEncoder().encode(s).length;
/** Las líneas tal como las lee un calendario: con los pliegues deshechos. */
const desplegar = (ics: string) => ics.replace(/\r\n /g, "").split("\r\n").filter(Boolean);
const valor = (ics: string, clave: string) => desplegar(ics).find((l) => l.startsWith(clave))?.slice(clave.length);

describe("archivo de calendario · escape", () => {
  it("escapa barra, punto y coma, coma y saltos de línea", () => {
    expect(escaparTextoIcs("a\\b")).toBe("a\\\\b");
    expect(escaparTextoIcs("a;b")).toBe("a\\;b");
    expect(escaparTextoIcs("a,b")).toBe("a\\,b");
    expect(escaparTextoIcs("a\nb")).toBe("a\\nb");
    expect(escaparTextoIcs("a\r\nb\rc")).toBe("a\\nb\\nc");
    expect(escaparTextoIcs("a\u2028b\u2029c\u0085d")).toBe("a\\nb\\nc\\nd");
  });

  it("la barra se escapa primero: un «\\n» escrito a mano no se vuelve un salto", () => {
    expect(escaparTextoIcs("a\\nb")).toBe("a\\\\nb");
    expect(escaparTextoIcs("\\;")).toBe("\\\\\\;");
  });

  it("quita los caracteres de control que el formato no admite", () => {
    expect(escaparTextoIcs("a\u0000b\u0007c\u001bd\u007fe")).toBe("abcde");
  });

  it("un título con saltos no puede inyectar otro evento ni una alarma", () => {
    const ics = generarIcsSemanal({
      uid: UID,
      dias: [1],
      hora: "19:00",
      desde: LUNES,
      titulo: "Piernas\r\nEND:VEVENT\r\nBEGIN:VALARM\r\nTRIGGER:-PT1M\r\nEND:VALARM\nBEGIN:VEVENT; a, b",
    })!;
    const lineas = desplegar(ics);
    expect(lineas.filter((l) => l === "BEGIN:VEVENT")).toHaveLength(1);
    expect(lineas.filter((l) => l === "END:VEVENT")).toHaveLength(1);
    expect(lineas.some((l) => l.startsWith("BEGIN:VALARM") || l.startsWith("TRIGGER"))).toBe(false);
    expect(valor(ics, "SUMMARY:")).toBe(
      "Piernas\\nEND:VEVENT\\nBEGIN:VALARM\\nTRIGGER:-PT1M\\nEND:VALARM\\nBEGIN:VEVENT\\; a\\, b",
    );
  });

  it("el identificador también pasa por el escape", () => {
    const ics = generarIcsSemanal({ uid: "a\r\nATTENDEE:x;y", dias: [1], hora: "19:00", desde: LUNES })!;
    expect(valor(ics, "UID:")).toBe("a\\nATTENDEE:x\\;y");
    expect(desplegar(ics).some((l) => l.startsWith("ATTENDEE"))).toBe(false);
  });
});

describe("archivo de calendario · pliegue de líneas largas", () => {
  it("una línea de hasta 75 octetos no se toca", () => {
    const linea = "x".repeat(75);
    expect(plegarLineaIcs(linea)).toBe(linea);
  });

  it("pliega a 75 octetos con CRLF y un espacio, y al desplegar queda igual", () => {
    const linea = `SUMMARY:${"abcdefghij".repeat(30)}`;
    const plegada = plegarLineaIcs(linea);
    const tramos = plegada.split("\r\n");
    expect(tramos.length).toBeGreaterThan(1);
    for (const t of tramos) expect(octetos(t)).toBeLessThanOrEqual(75);
    for (const t of tramos.slice(1)) expect(t.startsWith(" ")).toBe(true);
    expect(plegada.replace(/\r\n /g, "")).toBe(linea);
  });

  it("cuenta octetos, no letras, y nunca parte un carácter de varios octetos", () => {
    const linea = `SUMMARY:${"ñandú 💪 ".repeat(40)}`;
    const plegada = plegarLineaIcs(linea);
    for (const t of plegada.split("\r\n")) {
      expect(octetos(t)).toBeLessThanOrEqual(75);
      expect(t).not.toContain("\ufffd");
      // Ningún tramo empieza o termina en medio de un par sustituto.
      expect(/[\udc00-\udfff]/.test(t.charAt(t.startsWith(" ") ? 1 : 0))).toBe(false);
      expect(/[\ud800-\udbff]$/.test(t)).toBe(false);
    }
    expect(plegada.replace(/\r\n /g, "")).toBe(linea);
  });

  it("el archivo entero respeta el tope en todas sus líneas", () => {
    const ics = generarIcsSemanal({ uid: UID, dias: [1, 2, 3, 4, 5, 6, 7], hora: "19:00", desde: LUNES, titulo: "é".repeat(200) })!;
    for (const l of ics.split("\r\n")) expect(octetos(l)).toBeLessThanOrEqual(75);
    expect(valor(ics, "SUMMARY:")).toBe("é".repeat(200));
  });
});

describe("archivo de calendario · regla semanal", () => {
  it("un solo evento que se repite cada semana en los días elegidos, en orden", () => {
    const ics = generarIcsSemanal({ uid: UID, dias: [5, 1, 3], hora: "19:00", desde: LUNES })!;
    const lineas = desplegar(ics);
    expect(lineas[0]).toBe("BEGIN:VCALENDAR");
    expect(lineas.at(-1)).toBe("END:VCALENDAR");
    expect(lineas).toContain("VERSION:2.0");
    expect(lineas.filter((l) => l === "BEGIN:VEVENT")).toHaveLength(1);
    expect(valor(ics, "RRULE:")).toBe("FREQ=WEEKLY;BYDAY=MO,WE,FR");
    expect(valor(ics, "DURATION:")).toBe("PT60M");
    expect(valor(ics, "UID:")).toBe(UID);
    expect(ics.endsWith("\r\n")).toBe(true);
    expect(ics.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
  });

  it("con los siete días la regla los nombra todos", () => {
    const ics = generarIcsSemanal({ uid: UID, dias: [1, 2, 3, 4, 5, 6, 7], hora: "07:30", desde: LUNES })!;
    expect(valor(ics, "RRULE:")).toBe("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA,SU");
  });

  it("el título es genérico y el archivo no lleva enlaces, descripción, invitados ni alarmas", () => {
    const ics = generarIcsSemanal({ uid: UID, dias: [1, 3], hora: "19:00", desde: LUNES })!;
    expect(valor(ics, "SUMMARY:")).toBe("Entrenamiento");
    expect(ics).not.toMatch(/https?:|URL|DESCRIPTION|ATTENDEE|ORGANIZER|LOCATION|VALARM/i);
    // Un título vacío también cae en el genérico.
    expect(valor(generarIcsSemanal({ uid: UID, dias: [1], hora: "19:00", desde: LUNES, titulo: "  " })!, "SUMMARY:")).toBe("Entrenamiento");
  });

  it("sin días, con una hora inválida o con una fecha que no sirve no arma nada", () => {
    expect(generarIcsSemanal({ uid: UID, dias: [], hora: "19:00", desde: LUNES })).toBeNull();
    expect(generarIcsSemanal({ uid: UID, dias: [1], hora: "19:10", desde: LUNES })).toBeNull();
    expect(generarIcsSemanal({ uid: UID, dias: [1], hora: "19:00", desde: new Date("no") })).toBeNull();
  });

  it("es pura: con los mismos datos devuelve lo mismo", () => {
    const evento = { uid: UID, dias: [1, 3, 5], hora: "19:00", desde: LUNES };
    expect(generarIcsSemanal(evento)).toBe(generarIcsSemanal({ ...evento }));
  });
});

describe("archivo de calendario · zona horaria del gimnasio", () => {
  it("la hora va como hora de Buenos Aires, con su zona declarada en el archivo (-03:00, sin cambio de hora)", () => {
    const ics = generarIcsSemanal({ uid: UID, dias: [1, 3, 5], hora: "19:00", desde: LUNES })!;
    const lineas = desplegar(ics);
    expect(lineas).toContain("DTSTART;TZID=America/Argentina/Buenos_Aires:20270104T190000");
    expect(lineas).toContain("TZID:America/Argentina/Buenos_Aires");
    expect(lineas).toContain("TZOFFSETFROM:-0300");
    expect(lineas).toContain("TZOFFSETTO:-0300");
    expect(lineas.indexOf("BEGIN:VTIMEZONE")).toBeLessThan(lineas.indexOf("BEGIN:VEVENT"));
    // La hora del evento no va en UTC: no termina en Z.
    expect(lineas.find((l) => l.startsWith("DTSTART;"))!.endsWith("Z")).toBe(false);
    // El sello de cuándo se armó sí va en UTC.
    expect(valor(ics, "DTSTAMP:")).toBe("20270104T130000Z");
  });

  it("el evento empieza en el primer día elegido desde hoy, contando «hoy» en el gimnasio", () => {
    expect(primerDiaDelEvento([1, 3, 5], LUNES)).toEqual({ anio: 2027, mes: 1, dia: 4 });
    expect(primerDiaDelEvento([3, 5], LUNES)).toEqual({ anio: 2027, mes: 1, dia: 6 });
    expect(primerDiaDelEvento([7], LUNES)).toEqual({ anio: 2027, mes: 1, dia: 10 });
    // Lunes 01:30 UTC todavía es domingo 22:30 en Buenos Aires.
    const domingoDeNoche = new Date("2027-01-04T01:30:00Z");
    expect(primerDiaDelEvento([7], domingoDeNoche)).toEqual({ anio: 2027, mes: 1, dia: 3 });
    expect(primerDiaDelEvento([1], domingoDeNoche)).toEqual({ anio: 2027, mes: 1, dia: 4 });
  });

  it("el primer día cruza de mes y de año sin romperse", () => {
    // Jueves 31 de diciembre de 2026, 10:00 de Buenos Aires.
    const finDeAnio = new Date("2026-12-31T13:00:00Z");
    expect(primerDiaDelEvento([5], finDeAnio)).toEqual({ anio: 2027, mes: 1, dia: 1 });
    const ics = generarIcsSemanal({ uid: UID, dias: [5], hora: "07:30", desde: finDeAnio })!;
    expect(desplegar(ics)).toContain("DTSTART;TZID=America/Argentina/Buenos_Aires:20270101T073000");
  });

  it("el comienzo siempre cae en uno de los días de la regla", () => {
    for (let k = 0; k < 7; k++) {
      const desde = new Date(LUNES.getTime() + k * 86_400_000);
      for (const dias of [[1], [2, 4], [6, 7], [3]]) {
        const p = primerDiaDelEvento(dias, desde)!;
        const iso = ((new Date(Date.UTC(p.anio, p.mes - 1, p.dia)).getUTCDay() + 6) % 7) + 1;
        expect(dias).toContain(iso);
      }
    }
  });
});

describe("archivo de calendario · descarga", () => {
  it("la dirección es un data: de texto de calendario, sin pasar por ningún servidor", () => {
    const ics = generarIcsSemanal({ uid: UID, dias: [1], hora: "19:00", desde: LUNES })!;
    const url = urlDescargaIcs(ics);
    expect(url.startsWith("data:text/calendar;charset=utf-8,")).toBe(true);
    expect(decodeURIComponent(url.split(",").slice(1).join(","))).toBe(ics);
    expect(NOMBRE_ARCHIVO_ICS).toMatch(/^[a-z-]+\.ics$/);
  });
});
