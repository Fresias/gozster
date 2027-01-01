import * as React from "react";
import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

/**
 * Alta · próximos pasos, sin navegador: la regla pura de los pasos, la variante vertical de `Stepper`, la hoja
 * `20-alta-proximos-pasos.css`, lo que responde la Edge Function sobre el aviso al head coach y cómo conectan
 * los pasos las dos pantallas que abren el alta.
 */

const capturado = vi.hoisted(() => ({ alta: null as Record<string, unknown> | null, fichas: [] as string[] }));

vi.mock("@/lib/reportar-error-app", () => ({ reportarErrorApp: vi.fn(async () => true) }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/studio",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock("@/lib/ficha-en-url", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ficha-en-url")>()),
  abrirFichaEnUrl: (id: string) => void capturado.fichas.push(id),
}));
// El alta de Inicio se reemplaza por una pieza que solo anota lo que recibe.
vi.mock("@/components/coach/inicio/diferidos", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/coach/inicio/diferidos")>()),
  InviteStudentModal: (props: Record<string, unknown>) => {
    capturado.alta = props;
    return null;
  },
}));

import { AltaExitosaResumen } from "@/components/coach/alta-alumno/alta-exitosa-resumen";
import type { AltaExitosa } from "@/components/coach/alta-alumno/datos-alta";
import {
  INTERACCION_INICIAL,
  alternarPasoAlta,
  cobroDelAlta,
  derivarPasosAlta,
  seguirPasoAlta,
  type InteraccionPasosAlta,
} from "@/components/coach/alta-alumno/pasos-alta";
import { aplicarResultadoPostAlta, type DatosPostAlta } from "@/components/coach/alta-alumno/persistir-alta";
import { ModalesInicio } from "@/components/coach/inicio/modales-inicio";
import { Stepper } from "@/components/ui/stepper";
import { crearHandler, type AltaAlumnoDeps } from "../../supabase/functions/alta-alumno-directa/handler";
import { reglasCss } from "./helpers/studio-v3-css";

const ALTA: AltaExitosa = {
  alumno_id: "20b1b2c3-d4e5-4f60-8a7b-9c0d1e2f3a4b",
  email: "persona@ficticio.test",
  password_temporal: "Temp-4hQz8Lm2",
  email_enviado: false,
  mensaje: "Alumno creado.",
};
const HEAD_COACH = { esAuxiliar: false, conCobro: true };
const COACH = { esAuxiliar: false, conCobro: false };
const con = (cambios: Partial<InteraccionPasosAlta>): InteraccionPasosAlta => ({ ...INTERACCION_INICIAL, ...cambios });
const estados = (alta: AltaExitosa, opciones = HEAD_COACH, interaccion = INTERACCION_INICIAL) =>
  Object.fromEntries(derivarPasosAlta(alta, opciones, interaccion).pasos.map((p) => [p.id, p.estado]));
const dato = (alta: AltaExitosa, id: string, opciones = HEAD_COACH, interaccion = INTERACCION_INICIAL) =>
  derivarPasosAlta(alta, opciones, interaccion).pasos.find((p) => p.id === id)?.dato;

describe("Próximos pasos del alta · regla pura", () => {
  it("head coach: cinco pasos en orden; la cuenta hecha y el acceso es el paso abierto", () => {
    const r = derivarPasosAlta(ALTA, HEAD_COACH, INTERACCION_INICIAL);
    expect(r.pasos.map((p) => p.id)).toEqual(["cuenta", "acceso", "rutina", "cobro", "cuestionario"]);
    expect(r.pasos.map((p) => p.titulo)).toEqual([
      "Cuenta creada",
      "Compartir el acceso",
      "Asignar una rutina",
      "Registrar el cobro inicial",
      "Pedir el cuestionario inicial",
    ]);
    expect(estados(ALTA)).toEqual({ cuenta: "hecho", acceso: "actual", rutina: "pendiente", cobro: "pendiente", cuestionario: "pendiente" });
    expect(r.actual).toBe("acceso");
    expect(r.tituloLista).toBe("Paso 2 de 5");
    expect(dato(ALTA, "cuenta")).toBe("persona@ficticio.test");
  });

  it("Coach (ADR-008): el paso de cobro no existe ni se cuenta, aunque el alta trajera un cobro", () => {
    const conCobroColado: AltaExitosa = { ...ALTA, cobro_inicial: { monto: 99000, pagado: false }, suscripcion_registrada: true };
    const r = derivarPasosAlta(conCobroColado, COACH, INTERACCION_INICIAL);
    expect(r.pasos.map((p) => p.id)).toEqual(["cuenta", "acceso", "rutina", "cuestionario"]);
    expect(r.total).toBe(4);
    expect(JSON.stringify(r)).not.toContain("$");
    expect(JSON.stringify(r)).not.toContain("99");
  });

  it("entrenador auxiliar: solo cuenta y acceso", () => {
    const r = derivarPasosAlta(ALTA, { esAuxiliar: true, conCobro: false }, INTERACCION_INICIAL);
    expect(r.pasos.map((p) => p.id)).toEqual(["cuenta", "acceso"]);
    expect(r.tituloLista).toBe("Paso 2 de 2");
  });

  it("el cobro refleja lo que registró el formulario, con el vocabulario de la cuota", () => {
    const pagado: AltaExitosa = { ...ALTA, suscripcion_registrada: true, cobro_inicial: { monto: 25000, pagado: true, medio_pago: "EFECTIVO" } };
    const porCobrar: AltaExitosa = { ...ALTA, suscripcion_registrada: true, cobro_inicial: { monto: 25000, pagado: false, medio_pago: "TRANSFERENCIA" } };
    const beca: AltaExitosa = { ...ALTA, suscripcion_registrada: true, beca: true };
    const sinCargo: AltaExitosa = { ...ALTA, suscripcion_registrada: true };

    expect([pagado, porCobrar, beca, sinCargo, ALTA].map(cobroDelAlta)).toEqual([
      "pagado",
      "por_cobrar",
      "bonificado",
      "sin_cargo",
      "sin_registrar",
    ]);
    expect([estados(pagado).cobro, dato(pagado, "cobro")]).toEqual(["hecho", "$25.000 · Efectivo · Pagada"]);
    // Sin pagar, el medio todavía no dice nada: no se muestra.
    expect([estados(porCobrar).cobro, dato(porCobrar, "cobro")]).toEqual(["pendiente", "$25.000 · Por vencer"]);
    expect([estados(beca).cobro, dato(beca, "cobro")]).toEqual(["hecho", "Beca · primera cuota bonificada"]);
    expect([estados(sinCargo).cobro, dato(sinCargo, "cobro")]).toEqual(["hecho", "Sin cargo"]);
    expect([estados(ALTA).cobro, dato(ALTA, "cobro")]).toEqual(["pendiente", "Sin registrar"]);
  });

  it("el resultado del guardado llega a los pasos: suscripción, beca y pedido de cuestionario confirmados", () => {
    const datos: Pick<DatosPostAlta, "actividades" | "monto" | "pagado" | "medioPago" | "nota" | "beca"> = {
      actividades: [],
      monto: 0,
      pagado: true,
      medioPago: "TRANSFERENCIA",
      nota: null,
      beca: true,
    };
    const guardado = { advertencias: [], actividadesGuardadas: true, clasesFijasGuardadas: [], cobroRegistrado: true, cuestionarioPedido: true };
    expect(aplicarResultadoPostAlta(ALTA, datos, guardado)).toMatchObject({ suscripcion_registrada: true, beca: true, cuestionario_pedido: true });
    // Si la suscripción no se registró, la beca tampoco cuenta como hecha.
    expect(aplicarResultadoPostAlta(ALTA, datos, { ...guardado, cobroRegistrado: false, cuestionarioPedido: false })).toMatchObject({
      suscripcion_registrada: false,
      beca: false,
      cuestionario_pedido: false,
    });
  });

  it("el cuestionario pedido sale hecho y dice que bloquea la app; sin pedir, no frena nada y es opcional", () => {
    const pedido: AltaExitosa = { ...ALTA, cuestionario_pedido: true };
    expect([estados(pedido).cuestionario, dato(pedido, "cuestionario")]).toEqual(["hecho", "Pedido · bloquea la app hasta que responda"]);
    expect(estados(ALTA, HEAD_COACH, con({ cuestionarioPedido: true })).cuestionario).toBe("hecho");
    const sinPedir = derivarPasosAlta(ALTA, HEAD_COACH, INTERACCION_INICIAL).pasos.find((p) => p.id === "cuestionario")!;
    expect([sinPedir.estado, sinPedir.dato, sinPedir.opcional]).toEqual(["pendiente", "Sin pedir", true]);
  });

  it("el acceso compartido queda hecho pero abierto; el rótulo dice lo que se hizo, no que se envió", () => {
    expect(dato(ALTA, "acceso")).toBe("WhatsApp o copiar");
    const copiado = derivarPasosAlta(ALTA, HEAD_COACH, con({ acceso: "copiado" }));
    expect([copiado.actual, copiado.pasos[1]!.estado, copiado.pasos[1]!.dato]).toEqual(["acceso", "hecho", "Credenciales copiadas"]);
    expect(dato(ALTA, "acceso", HEAD_COACH, con({ acceso: "whatsapp" }))).toBe("WhatsApp abierto");
    // El mail lo manda el servidor: es el único caso en que el paso nace compartido.
    const conMail = derivarPasosAlta({ ...ALTA, email_enviado: true }, HEAD_COACH, INTERACCION_INICIAL);
    expect([conMail.actual, conMail.pasos[1]!.estado, conMail.pasos[1]!.dato]).toEqual(["acceso", "hecho", "Enviadas por mail"]);
    // Al avanzar se cierra: compartido queda hecho; sin compartir, queda dicho.
    const cerrado = derivarPasosAlta(ALTA, HEAD_COACH, con({ acceso: "copiado", accesoCerrado: true }));
    expect([cerrado.actual, cerrado.pasos[1]!.estado]).toEqual(["rutina", "hecho"]);
    const perdido = derivarPasosAlta(ALTA, HEAD_COACH, con({ accesoCerrado: true }));
    expect([perdido.pasos[1]!.estado, perdido.pasos[1]!.dato]).toEqual(["omitido", "Sin compartir"]);
  });

  it("«Seguir» cierra el acceso o deja para después el paso abierto; la casilla lo saca y lo vuelve a traer", () => {
    expect(seguirPasoAlta(INTERACCION_INICIAL, "acceso")).toMatchObject({ accesoCerrado: true, despues: {} });
    const sinRutina = seguirPasoAlta(con({ accesoCerrado: true }), "rutina");
    expect(sinRutina.despues).toEqual({ rutina: true });
    expect(seguirPasoAlta(sinRutina, null)).toBe(sinRutina);
    expect(estados(ALTA, HEAD_COACH, sinRutina)).toMatchObject({ rutina: "omitido", cobro: "actual" });
    expect(dato(ALTA, "rutina", HEAD_COACH, sinRutina)).toBe("Para después");
    expect(alternarPasoAlta(sinRutina, "rutina", true).despues).toEqual({ rutina: false });
    expect(alternarPasoAlta(INTERACCION_INICIAL, "cobro", false).despues).toEqual({ cobro: true });
  });

  it("se pueden omitir los pasos que faltan, menos la cuenta, el acceso, los hechos y el último que queda", () => {
    const pagado: AltaExitosa = { ...ALTA, suscripcion_registrada: true, cobro_inicial: { monto: 25000, pagado: true } };
    const inicio = derivarPasosAlta(pagado, HEAD_COACH, INTERACCION_INICIAL);
    expect(inicio.pasos.filter((p) => p.omitible).map((p) => p.id)).toEqual(["rutina", "cuestionario"]);
    expect(inicio.pasos.some((p) => p.fijo)).toBe(false);

    const unoSolo = derivarPasosAlta(pagado, HEAD_COACH, con({ accesoCerrado: true, acceso: "copiado", despues: { rutina: true } }));
    expect(unoSolo.pasos.filter((p) => p.fijo).map((p) => p.id)).toEqual(["cuestionario"]);
    // Con el acceso todavía abierto, el último «omitible» no es el último que queda.
    const conAcceso = derivarPasosAlta(pagado, HEAD_COACH, con({ despues: { rutina: true } }));
    expect(conAcceso.pasos.some((p) => p.fijo)).toBe(false);
  });

  it("el título de la lista cuenta el paso abierto y, al terminar, lo hecho y lo que quedó para después", () => {
    const todo = con({ acceso: "copiado", accesoCerrado: true, despues: { rutina: true, cobro: true }, cuestionarioPedido: true });
    const fin = derivarPasosAlta(ALTA, HEAD_COACH, todo);
    expect([fin.actual, fin.hechos, fin.omitidos, fin.total]).toEqual([null, 3, 2, 5]);
    expect(fin.tituloLista).toBe("3 de 5 hechos · 2 para después");
    const completo = derivarPasosAlta({ ...ALTA, email_enviado: true }, { esAuxiliar: true, conCobro: false }, con({ accesoCerrado: true }));
    expect(completo.tituloLista).toBe("2 de 2 hechos");
    // Ningún texto de la regla habla de «poder entrenar» ni estima minutos.
    expect(JSON.stringify([fin, completo])).not.toMatch(/entrenar|min\b|~/i);
  });
});

describe("Próximos pasos del alta · variante para Coach en la pieza", () => {
  const html = (props: Partial<React.ComponentProps<typeof AltaExitosaResumen>>) =>
    renderToStaticMarkup(<AltaExitosaResumen alta={ALTA} {...props} />);

  it("TRAMPA: sin permiso de cobro no se dibuja el paso ni el monto, aunque el dato venga en el alta", () => {
    const colado: AltaExitosa = { ...ALTA, suscripcion_registrada: true, cobro_inicial: { monto: 99000, pagado: false } };
    const coach = renderToStaticMarkup(<AltaExitosaResumen alta={colado} conCobro={false} />);
    expect(coach).not.toContain('data-testid="alta-success-cobro"');
    expect(coach).not.toContain("alta-proximos-pasos-cobro");
    expect(coach).not.toContain("99.000");
    expect(coach).not.toContain("$");
    expect(coach).toContain("El cobro inicial lo registra quien tiene acceso financiero.");
    // Con permiso, el mismo dato sí se ve.
    const headCoach = renderToStaticMarkup(<AltaExitosaResumen alta={colado} />);
    expect(headCoach).toContain('data-testid="alta-success-cobro"');
    expect(headCoach).toContain("$99.000 · Por vencer");
  });

  it("el aviso al head coach se promete solo si la base lo registró, y nunca en el alta de un auxiliar", () => {
    expect(html({ conCobro: false })).not.toContain("Le avisamos al head coach");
    expect(renderToStaticMarkup(<AltaExitosaResumen alta={{ ...ALTA, aviso_head_coach: true }} conCobro={false} />)).toContain(
      "Le avisamos al head coach de esta alta para que registre el cobro inicial.",
    );
    expect(renderToStaticMarkup(<AltaExitosaResumen alta={{ ...ALTA, aviso_head_coach: true }} conCobro={false} esAuxiliar />)).not.toContain(
      'data-testid="alta-cobro-head-coach"',
    );
  });

  it("la contraseña temporal se dibuja solo con el paso de acceso abierto", () => {
    expect(html({})).toContain(ALTA.password_temporal);
    expect(html({ acceso: "copiado" })).toContain(ALTA.password_temporal);
    expect(html({ acceso: "copiado", accesoCerrado: true })).not.toContain(ALTA.password_temporal);
    expect(html({ accesoCerrado: true })).not.toContain(ALTA.password_temporal);
  });

  it("sin el alumno identificado no ofrece acciones que lo necesiten", () => {
    const sinId = renderToStaticMarkup(
      <AltaExitosaResumen
        alta={{ ...ALTA, alumno_id: "" }}
        acceso="copiado"
        accesoCerrado
        onAsignarRutina={() => {}}
        onAbrirFicha={() => {}}
        onPedirCuestionario={async () => true}
      />,
    );
    expect(sinId).not.toContain('data-testid="alta-paso-asignar-rutina"');
    expect(sinId).not.toContain('data-testid="alta-paso-ir-a-ficha"');
    expect(sinId).toContain("Se asigna desde su ficha.");
  });

  it("usa las piezas del sistema: nada de tipografía de indicador, `sr-only` ni minutos estimados", () => {
    const fuente = ["alta-exitosa-resumen.tsx", "pasos-alta.ts"]
      .map((f) => fs.readFileSync(path.resolve(process.cwd(), "src/components/coach/alta-alumno", f), "utf8"))
      .join("\n");
    expect(fuente).not.toMatch(/s-t-metric|sr-only|~\s?\d|\d\s?min\b/);
    expect(fuente).toContain('orientation="vertical"');
    expect(fuente).toContain("CopyField");
    expect(fuente).not.toMatch(/alumna|a otro"|a otro</);
  });
});

describe("Stepper · lista vertical (K21)", () => {
  const pasos = [
    { id: "uno", label: "Primero", status: "done" as const, detail: "Dato 1" },
    { id: "dos", label: "Segundo", detail: "Dato 2", content: <p>Abierto</p> },
    { id: "tres", label: "Tercero", status: "skipped" as const, marker: <input type="checkbox" aria-label="Tercero" readOnly /> },
    { id: "cuatro", label: "Cuarto" },
  ];
  const vertical = renderToStaticMarkup(
    <Stepper orientation="vertical" aria-label="Pasos" current="dos" steps={pasos} data-testid="lista" />,
  );

  it("es una lista ordenada con el paso actual marcado y el estado dicho con palabras", () => {
    expect(vertical).toMatch(/^<ol class="s-pasos s-pasos--vertical" aria-label="Pasos" data-modo="pasos" data-testid="lista">/);
    expect(vertical.match(/<li /g)).toHaveLength(4);
    expect(vertical).not.toContain("s-paso__linea");
    expect(vertical.match(/aria-current="step"/g)).toHaveLength(1);
    expect(vertical).toMatch(/<li class="s-paso" aria-current="step" data-estado="actual" data-testid="lista-dos">/);
    expect(vertical).toMatch(/<li class="s-paso" data-hecho="true" data-estado="hecho" data-testid="lista-uno">/);
    expect(vertical).toContain('<span class="s-sr"> (hecho)</span>');
    expect(vertical).toContain('<span class="s-sr"> (omitido)</span>');
  });

  it("cada paso lleva su dato; lo que se abre va debajo del paso que lo trae; la marca reemplaza al número", () => {
    expect(vertical).toContain('<span class="s-paso__dato">Dato 1</span>');
    expect(vertical).toContain('<div class="s-paso__abre"><p>Abierto</p></div>');
    expect(vertical.match(/s-paso__abre/g)).toHaveLength(1);
    expect(vertical).toContain('<span class="s-paso__marca"><input type="checkbox" aria-label="Tercero" readOnly=""/></span>');
    // El que lleva marca no dibuja número; el resto, sí.
    expect(vertical.match(/class="s-paso__n"/g)).toHaveLength(3);
    expect(vertical).toContain('<span class="s-paso__n">4</span>');
  });

  it("un paso puede estar hecho y seguir siendo el actual", () => {
    const hechoYAbierto = renderToStaticMarkup(
      <Stepper orientation="vertical" current="uno" steps={[{ id: "uno", label: "Primero", status: "done" }, { id: "dos", label: "Segundo" }]} />,
    );
    expect(hechoYAbierto).toContain('<li class="s-paso" aria-current="step" data-hecho="true" data-estado="hecho">');
  });

  it("la tira horizontal no cambia", () => {
    const horizontal = renderToStaticMarkup(<Stepper current="dos" steps={[{ id: "uno", label: "Primero" }, { id: "dos", label: "Segundo" }]} />);
    expect(horizontal.replace(/<svg[\s\S]*?<\/svg>/g, "<svg/>")).toBe(
      '<ol class="s-pasos" data-modo="pasos">' +
        '<li class="s-paso" data-hecho="true" data-estado="hecho"><span class="s-paso__n"><svg/></span>' +
        '<span class="s-paso__txt">Primero</span><span class="s-sr"> (hecho)</span></li>' +
        '<li class="s-paso__linea" aria-hidden="true"></li>' +
        '<li class="s-paso" aria-current="step" data-estado="actual"><span class="s-paso__n">2</span><span class="s-paso__txt">Segundo</span></li>' +
        "</ol>",
    );
  });
});

describe("Hoja 20 · alta, próximos pasos", () => {
  const dir = path.resolve(process.cwd(), "src/app/(coach)/studio");
  const entrada = fs.readFileSync(path.join(dir, "studio-v3.css"), "utf8");
  const hoja = fs.readFileSync(path.join(dir, "v3/20-alta-proximos-pasos.css"), "utf8");
  const reglas = reglasCss(hoja);

  it("está importada después de las hojas de pantalla y antes de la de movimiento reducido", () => {
    const orden = [...entrada.matchAll(/@import "\.\/v3\/([\w-]+)\.css";/g)].map((m) => m[1]!);
    expect(orden).toContain("20-alta-proximos-pasos");
    expect(orden.indexOf("20-alta-proximos-pasos")).toBeGreaterThan(orden.indexOf("19-inicio-movil"));
    expect(orden.indexOf("20-alta-proximos-pasos")).toBeLessThan(orden.indexOf("09-movimiento-reducido"));
  });

  it("en el celular nada desborda: ni altos fijos en los pasos ni textos en un solo renglón", () => {
    expect(hoja).not.toMatch(/white-space:\s*nowrap/);
    const conAltoFijo = reglas
      .filter((r) => /(^|[;\s])height\s*:/.test(r.cuerpo))
      .map((r) => r.selectores.join(", "));
    // Solo miden un alto fijo las marcas chicas: la casilla, el sello y los tramos.
    expect(conAltoFijo.map((s) => s.replace(".theme-studio[data-v3] ", "")).sort()).toEqual([
      ".s-paso__marca",
      ".s-proximos__sello",
      ".s-proximos__tramo",
    ]);
    // Los renglones crecen con su contenido: alto mínimo de fila (56 px con el dedo), nunca fijo.
    expect(reglas.find((r) => r.selectores.some((s) => s.endsWith(" .s-paso__fila")))?.cuerpo).toMatch(/min-height: var\(--s-h-fila\)/);
    expect(reglas.find((r) => r.selectores.some((s) => s.endsWith(" .s-paso__fila")))?.cuerpo).toMatch(/flex-wrap: wrap/);
    expect(reglas.find((r) => r.selectores.some((s) => s.endsWith(" .s-paso__dato")) && r.contexto.length === 0)?.cuerpo).toMatch(/overflow-wrap: anywhere/);
    // En una caja angosta el dato baja de renglón.
    expect(reglas.some((r) => r.contexto.some((c) => c.startsWith("@container")) && /flex-basis: 100%/.test(r.cuerpo))).toBe(true);
  });

  it("radios de la escala, sin colores ni tiempos literales, sin capas con número y sin tokens propios", () => {
    const radios = [...hoja.matchAll(/border-radius:\s*([^;}]+)/g)].map((m) => m[1]!.trim());
    expect(radios.length).toBeGreaterThan(3);
    expect(radios.filter((r) => !/^(var\(--s-r-(xs|sm|md|lg|full)\)|inherit|50%)$/.test(r))).toEqual([]);
    const sinComentarios = hoja.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(sinComentarios).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|\b(white|black)\b/);
    expect(sinComentarios).not.toMatch(/\d(ms|s)\b/);
    expect(sinComentarios).not.toMatch(/z-index:\s*-?\d/);
    expect(sinComentarios).not.toMatch(/--s-proximos-/);
    expect(sinComentarios).not.toMatch(/prefers-reduced-motion|:active/);
    expect(sinComentarios).not.toMatch(/transition\s*:/);
  });

  it("no trae las reglas del lienzo del prototipo", () => {
    expect(hoja).not.toMatch(/s-proximos\.s-dialogo|max-height:\s*none|animation:\s*none/);
    expect(hoja).not.toMatch(/s-proximos__(resalte|estimado|clave|abre)/);
  });
});

describe("alta-alumno-directa · la respuesta dice si la base registró el aviso al head coach", () => {
  const deps = (over: Partial<AltaAlumnoDeps> = {}) =>
    ({
      usuarioDesdeToken: vi.fn(async () => "coach-1"),
      rolDePerfil: vi.fn(async () => "ENTRENADOR"),
      organizacionDe: vi.fn(async () => "org-1"),
      crearUsuario: vi.fn(async () => ({ id: "alumno-nuevo" })),
      upsertPerfil: vi.fn(async () => true),
      eliminarUsuario: vi.fn(async () => {}),
      enviarCredenciales: vi.fn(async () => false),
      registrarAvisoAlta: vi.fn(async () => 1),
      ...over,
    }) satisfies AltaAlumnoDeps;
  const alta = async (d: AltaAlumnoDeps, cuerpo: Record<string, unknown> = { email: "nuevo@ficticio.test" }) => {
    const res = await crearHandler(d, "https://gozster.vercel.app")(
      new Request("https://x/functions/v1/alta-alumno-directa", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer tok" },
        body: JSON.stringify(cuerpo),
      }),
    );
    return { status: res.status, cuerpo: (await res.json()) as Record<string, unknown>, cache: res.headers.get("Cache-Control") };
  };

  it("`aviso_head_coach: true` solo cuando se creó al menos un aviso", async () => {
    const r = await alta(deps());
    expect(r.status).toBe(201);
    expect(r.cuerpo.aviso_head_coach).toBe(true);
    // La respuesta lleva la contraseña temporal: sigue sin cachearse.
    expect(r.cache).toContain("no-store");
  });

  it("`false` si la base no avisó a nadie, si el aviso falló o si no hay con qué avisar", async () => {
    expect((await alta(deps({ registrarAvisoAlta: vi.fn(async () => 0) }))).cuerpo.aviso_head_coach).toBe(false);
    expect((await alta(deps({ registrarAvisoAlta: vi.fn(async () => Promise.reject(new Error("caída"))) }))).cuerpo).toMatchObject({
      aviso_head_coach: false,
      email: "nuevo@ficticio.test",
    });
    expect((await alta(deps({ registrarAvisoAlta: undefined }))).cuerpo.aviso_head_coach).toBe(false);
  });
});

describe("Pantallas que abren el alta · a dónde llevan los pasos", () => {
  const perfil = { id: "al-1", nombre_completo: "Persona Uno" };
  const montar = (extra: Record<string, unknown> = {}) => {
    capturado.alta = null;
    capturado.fichas = [];
    const props = {
      quickSwapData: { isOpen: false },
      whatsappData: { isOpen: false },
      isAssignModalOpen: false,
      assignRoutineTarget: null,
      isInviteModalOpen: true,
      setIsInviteModalOpen: vi.fn(),
      altaPendienteRef: { current: null },
      setAlumnoNuevoId: vi.fn(),
      setAssignRoutineTarget: vi.fn(),
      activeRole: "ADMIN",
      veFinanzas: true,
      sincronizarStudio: vi.fn(async () => {}),
      isBuilderModalVisible: false,
      nuevaRutinaPara: null,
      selectedAlumno: null,
      previewAlumno: null,
      alumnos: [perfil],
      planes: [],
      isHistoricalLoadsOpen: false,
      historialCargas: [],
      isChatOpen: false,
      chatAlumno: null,
      isLiveInicio: false,
      ...extra,
    };
    renderToStaticMarkup(<ModalesInicio {...(props as unknown as React.ComponentProps<typeof ModalesInicio>)} />);
    return props;
  };

  it("Inicio: «Asignar rutina» abre la asignación de siempre para el alumno nuevo; si todavía no está en la lista, su ficha", () => {
    const props = montar();
    const alta = capturado.alta as { onAsignarRutina: (id: string) => void; onAbrirFicha: (id: string) => void };
    alta.onAsignarRutina("al-1");
    expect(props.setAssignRoutineTarget).toHaveBeenCalledWith(perfil);
    expect(capturado.fichas).toEqual([]);

    alta.onAsignarRutina("al-desconocido");
    expect(props.setAssignRoutineTarget).toHaveBeenCalledTimes(1);
    expect(capturado.fichas).toEqual(["al-desconocido"]);

    alta.onAbrirFicha("al-1");
    expect(capturado.fichas).toEqual(["al-desconocido", "al-1"]);
  });

  it("Alumnos: no tiene asignación de rutinas; los pasos llevan a la ficha", () => {
    const fuente = fs.readFileSync(path.resolve(process.cwd(), "src/components/coach/gestion-alumnos.tsx"), "utf8");
    expect(fuente).toMatch(/onAbrirFicha=\{\(alumnoId\) => \{\s*anotarOrigenFicha\(\);\s*router\.push\(rutaFichaAlumno\(alumnoId\)/);
    expect(fuente).not.toContain("onAsignarRutina");
  });
});
