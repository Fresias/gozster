import { describe, expect, it } from "vitest";
import {
  alFallar,
  alLlegar,
  alPedir,
  ALTO_TIPICO_POR_DEFECTO,
  altoTipicoDe,
  AVISO_FICHA_CARGADA,
  AVISO_FICHA_CON_FALLA,
  AVISO_FICHA_SIN_ACCESO,
  avisoDeCarga,
  faltaAlgunaFuente,
  FUENTE_PENDIENTE,
  FUENTES_FICHA,
  fuentesDePanel,
  mismosEstados,
  textoDeFalla,
  vistaDePanel,
  type EstadosFuentes,
  type FuenteFicha,
} from "@/lib/ficha-carga";
import { PANELES_FICHA } from "@/lib/ficha-paneles-registro";

/**
 * «Ficha · carga por paneles» · la parte pura (`src/lib/ficha-carga.ts`).
 *
 * La ficha no tiene un tiempo por panel: tiene, como mucho, tres fuentes de datos (`ficha_alumno`, la parte
 * comercial del store de cobros y las molestias). Cada panel muestra su silueta mientras alguna de SUS fuentes
 * no llegó por primera vez; desde que llegó, al reabrir o releer se ve lo que había.
 */

const LISTO = alLlegar();
/** Todas las fuentes como en la primera apertura: pedidas y sin llegar. */
const primeraApertura = (): EstadosFuentes => ({
  ficha: alPedir(),
  cobros: alPedir(),
  molestias: alPedir(),
});

describe("estado de una fuente (pedir, llegar, fallar)", () => {
  it("la primera lectura está «cargando» y todavía no llegó nada", () => {
    expect(alPedir()).toEqual({ fase: "cargando", llego: false, sinAcceso: false, reintentando: false });
    expect(alPedir()).toEqual(FUENTE_PENDIENTE);
  });

  it("al llegar queda marcada para siempre: una relectura no vuelve a «no llegó»", () => {
    const releyendo = alPedir(alLlegar());
    expect(releyendo).toEqual({ fase: "cargando", llego: true, sinAcceso: false, reintentando: false });
  });

  it("una falla sin haber llegado no inventa un dato; volver a pedir después de ella es un reintento", () => {
    const fallo = alFallar(alPedir());
    expect(fallo).toEqual({ fase: "error", llego: false, sinAcceso: false, reintentando: false });
    const reintento = alPedir(fallo);
    expect(reintento).toEqual({ fase: "cargando", llego: false, sinAcceso: false, reintentando: true });
    // Si el reintento también se vuelve a pedir (doble clic, relectura encadenada) sigue siendo un reintento.
    expect(alPedir(reintento).reintentando).toBe(true);
    // Y cuando llega, se terminó el reintento.
    expect(alLlegar()).toEqual({ fase: "listo", llego: true, sinAcceso: false, reintentando: false });
  });

  it("la falla de una relectura conserva que ya había llegado", () => {
    expect(alFallar(alPedir(alLlegar()))).toMatchObject({ fase: "error", llego: true });
  });

  it("«sin acceso» (42501) queda anotado en la falla y sigue valiendo mientras se vuelve a leer", () => {
    const sinAcceso = alFallar(alPedir(), true);
    expect(sinAcceso.sinAcceso).toBe(true);
    // Una relectura no pasa por «no pudimos» en el medio: hasta la respuesta, lo último que se supo.
    expect(alPedir(sinAcceso)).toEqual({ fase: "cargando", llego: false, sinAcceso: true, reintentando: true });
    // Se limpia con la respuesta: llegó, o falló por otra causa.
    expect(alLlegar().sinAcceso).toBe(false);
    expect(alFallar(alPedir(sinAcceso)).sinAcceso).toBe(false);
    // Una lectura que no viene de una falla nunca nace «sin acceso».
    expect(alPedir({ fase: "listo", llego: true, sinAcceso: true, reintentando: false }).sinAcceso).toBe(false);
  });

  it("FUENTE_PENDIENTE no se puede pisar (es la misma para todas las fichas)", () => {
    expect(Object.isFrozen(FUENTE_PENDIENTE)).toBe(true);
  });
});

describe("de qué fuentes sale cada panel", () => {
  it("son tres fuentes, no una por panel", () => {
    expect(FUENTES_FICHA).toEqual(["ficha", "cobros", "molestias"]);
  });

  it("cada panel registrado sale de fuentes conocidas (y de al menos una)", () => {
    for (const panel of PANELES_FICHA) {
      const fuentes = fuentesDePanel(panel);
      expect(fuentes.length, panel).toBeGreaterThan(0);
      for (const fuente of fuentes) expect(FUENTES_FICHA, `${panel}: ${fuente}`).toContain(fuente);
    }
  });

  it("Membresía sale de cobros; Salud, de la ficha y las molestias; Puesta a punto cruza las tres", () => {
    expect(fuentesDePanel("administracion")).toEqual(["cobros"]);
    expect(fuentesDePanel("salud_anamnesis")).toEqual(["ficha", "molestias"]);
    expect(fuentesDePanel("puesta_a_punto")).toEqual(["ficha", "cobros", "molestias"]);
    expect(fuentesDePanel("routine_workbench")).toEqual(["ficha"]);
    expect(fuentesDePanel("metricas_1rm")).toEqual(["ficha"]);
  });

  it("un panel que no está en la tabla (uno que sume otra pieza) sale de `ficha_alumno`: no hay que registrarlo", () => {
    expect(fuentesDePanel("panel_que_todavia_no_existe")).toEqual(["ficha"]);
    expect(altoTipicoDe("panel_que_todavia_no_existe")).toBe(ALTO_TIPICO_POR_DEFECTO);
  });

  it("el alto típico de cada panel registrado es un número de píxeles razonable", () => {
    for (const panel of PANELES_FICHA) {
      expect(altoTipicoDe(panel), panel).toBeGreaterThanOrEqual(120);
      expect(altoTipicoDe(panel), panel).toBeLessThanOrEqual(600);
    }
  });
});

describe("qué muestra el cuerpo de un panel", () => {
  const vista = (panel: string, estados: EstadosFuentes) => vistaDePanel(fuentesDePanel(panel), estados);

  it("primera apertura: todos los paneles muestran su silueta", () => {
    for (const panel of PANELES_FICHA) {
      expect(vista(panel, primeraApertura()), panel).toEqual({ tipo: "silueta" });
    }
  });

  it("es por fuente: al llegar cobros se ve Membresía y el resto sigue en silueta", () => {
    const estados: EstadosFuentes = { ...primeraApertura(), cobros: LISTO };
    expect(vista("administracion", estados)).toEqual({ tipo: "contenido" });
    for (const panel of ["routine_workbench", "metricas_1rm", "salud_anamnesis", "activity_feed", "puesta_a_punto"]) {
      expect(vista(panel, estados), panel).toEqual({ tipo: "silueta" });
    }
  });

  it("al llegar `ficha_alumno` se ven todos los que salen solo de ella; Salud espera también a las molestias", () => {
    const estados: EstadosFuentes = { ...primeraApertura(), ficha: LISTO };
    for (const panel of ["routine_workbench", "metricas_1rm", "activity_feed", "timeline"]) {
      expect(vista(panel, estados), panel).toEqual({ tipo: "contenido" });
    }
    expect(vista("salud_anamnesis", estados)).toEqual({ tipo: "silueta" });
    expect(vista("salud_anamnesis", { ...estados, molestias: LISTO })).toEqual({ tipo: "contenido" });
  });

  it("reapertura: mientras se relee se ve lo que había, sin silueta", () => {
    const releyendo: EstadosFuentes = { ficha: alPedir(LISTO), cobros: alPedir(LISTO), molestias: alPedir(LISTO) };
    for (const panel of PANELES_FICHA) {
      expect(vista(panel, releyendo), panel).toEqual({ tipo: "contenido" });
    }
  });

  it("si la relectura falla, también se sigue viendo lo que había (el aviso es del bloque que releía)", () => {
    const estados: EstadosFuentes = { ficha: alFallar(alPedir(LISTO)), cobros: LISTO, molestias: LISTO };
    expect(vista("routine_workbench", estados)).toEqual({ tipo: "contenido" });
  });

  it("la falla de una fuente que nunca llegó es de sus paneles, y el resto de la ficha se puede usar", () => {
    const estados: EstadosFuentes = { ficha: LISTO, cobros: alFallar(alPedir()), molestias: LISTO };
    expect(vista("administracion", estados)).toEqual({
      tipo: "falla",
      fuente: "cobros",
      sinAcceso: false,
      reintentando: false,
    });
    for (const panel of ["routine_workbench", "metricas_1rm", "salud_anamnesis", "activity_feed"]) {
      expect(vista(panel, estados), panel).toEqual({ tipo: "contenido" });
    }
  });

  it("mientras se reintenta, la falla sigue a la vista (no vuelve la silueta) y dice que se está reintentando", () => {
    const estados: EstadosFuentes = { ficha: alPedir(alFallar(alPedir())), cobros: LISTO, molestias: LISTO };
    expect(vista("routine_workbench", estados)).toEqual({
      tipo: "falla",
      fuente: "ficha",
      sinAcceso: false,
      reintentando: true,
    });
  });

  it("sin acceso (42501): la falla lo dice, y manda sobre otra falla del mismo panel", () => {
    const estados: EstadosFuentes = {
      ficha: alFallar(alPedir(), true),
      cobros: LISTO,
      molestias: alFallar(alPedir()),
    };
    expect(vista("routine_workbench", estados)).toMatchObject({ tipo: "falla", fuente: "ficha", sinAcceso: true });
    // Salud sale de las dos: gana «sin acceso», donde reintentar no sirve.
    expect(vista("salud_anamnesis", estados)).toMatchObject({ tipo: "falla", fuente: "ficha", sinAcceso: true });
    const alReves: EstadosFuentes = { ...estados, ficha: alFallar(alPedir()), molestias: alFallar(alPedir(), true) };
    expect(vista("salud_anamnesis", alReves)).toMatchObject({ tipo: "falla", fuente: "molestias", sinAcceso: true });
  });

  it("mientras se vuelve a leer una ficha sin acceso sigue diciendo «sin acceso», no «no pudimos»", () => {
    const estados: EstadosFuentes = { ficha: alPedir(alFallar(alPedir(), true)), cobros: LISTO, molestias: LISTO };
    expect(vista("routine_workbench", estados)).toEqual({
      tipo: "falla",
      fuente: "ficha",
      sinAcceso: true,
      reintentando: true,
    });
  });

  it("una falla manda sobre la espera de otra fuente: no se tapa con una silueta", () => {
    const estados: EstadosFuentes = { ficha: alPedir(), cobros: LISTO, molestias: alFallar(alPedir()) };
    expect(vista("salud_anamnesis", estados)).toMatchObject({ tipo: "falla", fuente: "molestias" });
  });

  it("una fuente que no corre en esta ficha (sin estado) no se espera ni falla", () => {
    expect(vista("routine_workbench", {})).toEqual({ tipo: "contenido" });
    expect(vista("salud_anamnesis", { ficha: LISTO })).toEqual({ tipo: "contenido" });
  });

  it("un panel sin fuentes de la ficha (lee por su cuenta) muestra siempre su contenido", () => {
    expect(vistaDePanel([], primeraApertura())).toEqual({ tipo: "contenido" });
  });
});

describe("el único aviso de la carga (sin banda)", () => {
  it("mientras algo sigue llegando no dice nada", () => {
    expect(avisoDeCarga(primeraApertura(), true)).toBe("");
    expect(avisoDeCarga({ ficha: LISTO, cobros: alPedir(), molestias: LISTO }, true)).toBe("");
  });

  it("al terminar dice una sola frase, sin cantidad de paneles ni segundos", () => {
    const aviso = avisoDeCarga({ ficha: LISTO, cobros: LISTO, molestias: LISTO }, true);
    expect(aviso).toBe(AVISO_FICHA_CARGADA);
    expect(aviso).not.toMatch(/\d/);
    expect(aviso).not.toMatch(/panel/i);
  });

  it("en una reapertura (no hubo silueta) no anuncia nada, ni al terminar la relectura", () => {
    expect(avisoDeCarga({ ficha: alPedir(LISTO), cobros: LISTO, molestias: LISTO }, false)).toBe("");
    expect(avisoDeCarga({ ficha: LISTO, cobros: LISTO, molestias: LISTO }, false)).toBe("");
  });

  it("si algo falló lo dice cuando ya no queda nada en camino, y avisa que el resto se puede usar", () => {
    const conFalla: EstadosFuentes = { ficha: LISTO, cobros: alFallar(alPedir()), molestias: LISTO };
    expect(avisoDeCarga(conFalla, true)).toBe(AVISO_FICHA_CON_FALLA);
    expect(AVISO_FICHA_CON_FALLA).toMatch(/^No pudimos /);
    // Con otra fuente todavía en camino espera: un solo aviso, al final.
    expect(avisoDeCarga({ ...conFalla, ficha: alPedir() }, true)).toBe("");
    // Mientras se reintenta calla; si el reintento llega, anuncia el final.
    expect(avisoDeCarga({ ...conFalla, cobros: alPedir(conFalla.cobros) }, true)).toBe("");
    expect(avisoDeCarga({ ...conFalla, cobros: LISTO }, true)).toBe(AVISO_FICHA_CARGADA);
  });

  it("sin acceso tiene su propia frase", () => {
    expect(avisoDeCarga({ ficha: alFallar(alPedir(), true), cobros: LISTO }, true)).toBe(AVISO_FICHA_SIN_ACCESO);
  });

  it("la falla de una relectura no se anuncia acá: el panel sigue mostrando lo que había", () => {
    expect(avisoDeCarga({ ficha: alFallar(alPedir(LISTO)), cobros: LISTO }, false)).toBe("");
  });

  it("faltaAlgunaFuente: hay silueta o falla a la vista mientras alguna fuente no llegó nunca", () => {
    expect(faltaAlgunaFuente(primeraApertura())).toBe(true);
    expect(faltaAlgunaFuente({ ficha: LISTO, cobros: alFallar(alPedir()) })).toBe(true);
    expect(faltaAlgunaFuente({ ficha: alPedir(LISTO), cobros: LISTO, molestias: LISTO })).toBe(false);
    expect(faltaAlgunaFuente({})).toBe(false);
  });
});

describe("lo que dice un panel cuando su fuente falló", () => {
  const FUENTES: FuenteFicha[] = ["ficha", "cobros", "molestias"];

  it("voz «No pudimos…» y la aclaración de que el resto de la ficha se puede usar", () => {
    for (const fuente of FUENTES) {
      const texto = textoDeFalla(fuente, false, "Rutina");
      expect(texto.titulo, fuente).toMatch(/^No pudimos cargar /);
      expect(texto.titulo, fuente).not.toMatch(/No se pudo/);
      expect(texto.detalle, fuente).toBe("El resto de la ficha se puede usar.");
    }
    expect(textoDeFalla("ficha", false, "Cargas y 1RM").titulo).toBe("No pudimos cargar el panel Cargas y 1RM.");
  });

  it("sin acceso no promete que reintentar sirva: dice quién la ve", () => {
    for (const fuente of FUENTES) {
      const texto = textoDeFalla(fuente, true, "Rutina");
      expect(texto.titulo, fuente).toBe("No tenés acceso a la ficha de este alumno.");
      expect(texto.detalle, fuente).toMatch(/head coach/);
      expect(`${texto.titulo} ${texto.detalle}`).not.toMatch(/reintent/i);
    }
  });

  it("no lleva detalle técnico (códigos, nombres de RPC o de tabla)", () => {
    for (const fuente of FUENTES) {
      for (const sinAcceso of [true, false]) {
        const { titulo, detalle } = textoDeFalla(fuente, sinAcceso, "Rutina");
        expect(`${titulo} ${detalle}`).not.toMatch(/42501|ficha_alumno|v_dolor_activo|rpc|sql|contrataciones/i);
      }
    }
  });
});

describe("comparación de estados (para no volver a dibujar sin cambios)", () => {
  it("iguales por valor, distintos si cambia cualquier fuente", () => {
    expect(mismosEstados(primeraApertura(), primeraApertura())).toBe(true);
    expect(mismosEstados(primeraApertura(), { ...primeraApertura(), cobros: LISTO })).toBe(false);
    expect(mismosEstados({}, {})).toBe(true);
    expect(mismosEstados({ ficha: LISTO }, {})).toBe(false);
  });
});
