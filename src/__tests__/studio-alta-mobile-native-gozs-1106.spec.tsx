import * as fs from "node:fs";
import * as path from "node:path";
import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

// SSR (React 19): leer el estado vigente del store en vez del snapshot inicial.
vi.mock("@/store/use-cobros-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/store/use-cobros-store")>();
  const real = actual.useCobrosStore;
  const hook = Object.assign(
    (selector?: (s: ReturnType<typeof real.getState>) => unknown) =>
      selector ? selector(real.getState()) : real.getState(),
    real,
  );
  return { ...actual, useCobrosStore: hook };
});

import {
  AltaExitosaResumen,
  CHIPS_ARANCEL_RAPIDO,
  InviteStudentModal,
  enfocarElementoFormulario,
  esMontoSuscripcionValido,
  obtenerCamposFaltantesAlta,
  type AltaExitosa,
} from "@/components/coach/invite-student-modal";
import { RegistrarPagoHoja } from "@/components/coach/registrar-pago-hoja";
import { StudentDetail, type StudentDetailProps } from "@/components/coach/student-detail";
import { useCobrosStore } from "@/store/use-cobros-store";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useChatStore } from "@/store/use-chat-store";
import { MOCK_ALUMNOS } from "@/__tests__/fixtures/coach-mock-data";
import type { Perfil } from "@/types/database.types";

const EMOJI_RE = /\p{Extended_Pictographic}/u;

const ALTA_COMPLETA: AltaExitosa = {
  alumno_id: "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b",
  email: "atleta@gozster.test",
  password_temporal: "Temp-1106",
  email_enviado: false,
  mensaje: "Alumno creado. Ingresá en https://gozster.vercel.app/login.",
  actividades: [
    { actividad: "FUNCIONAL", veces_por_semana: 3, pase_libre: false },
    { actividad: "BOXEO", veces_por_semana: 2, pase_libre: false },
    { actividad: "RUTINAS", veces_por_semana: null, pase_libre: true },
  ],
  cobro_inicial: {
    monto: 50000,
    pagado: false,
    medio_pago: "TRANSFERENCIA",
  },
};

function extractElementTag(html: string, testId: string): string {
  const re = new RegExp(`<[a-z]+[^>]*data-testid="${testId}"[^>]*>`, "i");
  const match = html.match(re);
  expect(match, `debe renderizar elemento con data-testid="${testId}"`).not.toBeNull();
  return match![0];
}

describe("GOZS-1106: Coach Studio mobile-native — modal Alta de alumno", () => {
  beforeEach(() => {
    useCobrosStore.setState({ planes: [], isLiveMode: true });
  });

  it("GIVEN arancel vacío WHEN consulto campos faltantes THEN reporta Arancel mensual ($) y enfocarElementoFormulario enfoca el input", () => {
    const soloArancel = obtenerCamposFaltantesAlta(true, false);
    expect(soloArancel).toEqual([
      { id: "alta-monto-suscripcion", label: "Arancel mensual ($)" },
    ]);

    expect(obtenerCamposFaltantesAlta(false, false)).toEqual([
      { id: "alta-email", label: "Email" },
      { id: "alta-monto-suscripcion", label: "Arancel mensual ($)" },
    ]);
    expect(obtenerCamposFaltantesAlta(true, true)).toEqual([]);

    const focusSpy = vi.fn();
    const scrollSpy = vi.fn();
    expect(enfocarElementoFormulario({ focus: focusSpy, scrollIntoView: scrollSpy })).toBe(true);
    expect(scrollSpy).toHaveBeenCalledWith({ behavior: "smooth", block: "center" });
    expect(focusSpy).toHaveBeenCalledTimes(1);
    expect(enfocarElementoFormulario(null)).toBe(false);
  });

  it("GIVEN modal abierto sin arancel THEN muestra el chip $50.000 · Estándar (GOZS-1584: sin chip $0, la beca es un toggle) sin relajar validación", () => {
    const html = renderToStaticMarkup(
      <InviteStudentModal isOpen={true} onClose={vi.fn()} onInvited={vi.fn()} />,
    );

    expect(CHIPS_ARANCEL_RAPIDO.map((c) => [c.valor, c.etiqueta])).toEqual([["50000", "$50.000 · Estándar"]]);

    expect(html).toContain('data-testid="alta-monto-chip-estandar"');
    expect(html).toContain("$50.000 · Estándar");
    expect(html).not.toContain('data-testid="alta-monto-chip-beca"');
    expect(html).not.toContain("$0 · Beca o prueba");

    // Validación de negocio intacta: vacío o negativo sigue inválido, 50000 y 0 son válidos
    expect(esMontoSuscripcionValido("")).toBe(false);
    expect(esMontoSuscripcionValido("-1")).toBe(false);
    expect(esMontoSuscripcionValido("50000")).toBe(true);
    expect(esMontoSuscripcionValido("0")).toBe(true);

    // Footer sticky muestra aviso accionable con Arancel mensual ($)
    const footerHtml = html.slice(html.indexOf('data-testid="alta-modal-footer"'));
    expect(footerHtml).toContain('data-testid="alta-footer-faltantes-btn"');
    expect(footerHtml).toContain("Falta completar:");
    expect(footerHtml).toContain("Arancel mensual ($)");
  });

  it("GIVEN modal en móvil (390 px) THEN usa la hoja inferior de K9 con manija, cuerpo con scroll propio, pie fijo con margen seguro, campos de 16 px y opciones de pago de 44 px", () => {
    const html = renderToStaticMarkup(
      <InviteStudentModal isOpen={true} onClose={vi.fn()} onInvited={vi.fn()} />,
    );
    const css = fs.readFileSync(
      path.resolve(__dirname, "../app/(coach)/studio/v3/05-ventanas.css"),
      "utf8",
    );
    const controles = fs.readFileSync(
      path.resolve(__dirname, "../app/(coach)/studio/v3/03-controles.css"),
      "utf8",
    );

    // Studio v3 (L10 §9): la ventana es K9 en su variante de proceso; el corte a hoja inferior es 768 (R2)
    const dialogTag = extractElementTag(html, "alta-alumno-dialog");
    expect(dialogTag).toContain("s-dialogo");
    expect(dialogTag).toContain("s-dialogo--proceso");
    expect(css).toMatch(/@media \(max-width: 767px\)[\s\S]*?max-height: 92dvh/);
    expect(css).toMatch(/border-radius: var\(--s-r-lg\) var\(--s-r-lg\) 0 0/);

    extractElementTag(html, "alta-alumno-sheet");
    // La manija la dibuja el diálogo (`.s-dialogo::before`); el elemento con su data-testid sigue en el marcado
    extractElementTag(html, "alta-sheet-handle");
    expect(css).toMatch(/\.s-dialogo::before[\s\S]*?content: ""/);

    const bodyTag = extractElementTag(html, "alta-modal-body");
    expect(bodyTag).toContain("s-dialogo__cuerpo");
    expect(css).toMatch(/\.s-dialogo__cuerpo \{[\s\S]*?overscroll-behavior: contain/);
    expect(css).toMatch(/\.s-dialogo--proceso \.s-dialogo__cuerpo \{[^}]*overflow-y: auto/);

    // Pie fijo fuera del cuerpo con scroll y con margen seguro inferior
    const footerTag = extractElementTag(html, "alta-modal-footer");
    expect(footerTag).toContain("s-dialogo__pie");
    expect(css).toMatch(/\.s-dialogo--proceso \.s-dialogo__pie \{[^}]*env\(safe-area-inset-bottom\)/);

    // Campos nativos: el componente da los 16 px bajo 768 (T7), ya no una clase por instancia
    expect(controles).toMatch(/max-width: 767px[\s\S]*?\.s-input,[\s\S]*?\.s-select[\s\S]*?font-size: 1rem/);
    for (const [testId, tag] of [
      ["alta-email", "input"],
      ["alta-nombre", "input"],
      ["alta-telefono", "input"],
      ["alta-sexo", "select"],
      ["alta-peso", "input"],
      ["alta-monto-suscripcion", "input"],
      ["alta-medio-pago", "select"],
      ["alta-nota-pago", "input"],
    ] as const) {
      const el = extractElementTag(html, testId);
      expect(el, `${testId} debe ser un <${tag}> nativo`).toMatch(new RegExp(`^<${tag}\\b`));
      expect(el, `${testId} debe usar el campo del catálogo`).toContain(tag === "input" ? "s-input" : "s-select");
    }

    // Opciones de cuota inicial: el segmentado grande da los 44 px con dedo (S2)
    const pendienteTag = extractElementTag(html, "alta-pago-pendiente");
    const pagadoTag = extractElementTag(html, "alta-pago-realizado");
    expect(pendienteTag).toContain("s-seg__op");
    expect(pagadoTag).toContain("s-seg__op");
  });

  it("GIVEN modal de alta y resumen exitoso THEN no contienen emojis Unicode en títulos, etiquetas ni botones", () => {
    const formHtml = renderToStaticMarkup(
      <InviteStudentModal isOpen={true} onClose={vi.fn()} onInvited={vi.fn()} />,
    );
    const successHtml = renderToStaticMarkup(<AltaExitosaResumen alta={ALTA_COMPLETA} />);
    const source = fs.readFileSync(
      path.resolve(__dirname, "../components/coach/invite-student-modal.tsx"),
      "utf8",
    );

    expect(EMOJI_RE.test(formHtml), "El formulario no debe renderizar emojis Unicode").toBe(false);
    expect(EMOJI_RE.test(successHtml), "AltaExitosaResumen no debe renderizar emojis Unicode").toBe(false);
    expect(EMOJI_RE.test(source), "invite-student-modal.tsx no debe contener emojis Unicode").toBe(false);

    // Verifica que usa iconos SVG inline (Lucide sin dependencia externa)
    expect(formHtml).toContain("<svg");
    expect(successHtml).toContain("<svg");
  });
});

describe("GOZS-1106: Ficha del alumno (student-detail.tsx) — inputs 16px y botones 48px solo en móvil", () => {
  const alumnoMock: Perfil = {
    ...MOCK_ALUMNOS[0]!,
    id: "alumno-test-1106",
    nombre_completo: "Sofía Morales",
    email: "sofia.morales@gozster.test",
    estado_membresia: "ACTIVA",
    created_at: "2026-07-01T10:00:00Z",
    updated_at: "2026-07-01T10:00:00Z",
    profesor_asignado_id: "coach-1",
    rol: "ALUMNO",
    fecha_baja: null,
  };

  const defaultProps: StudentDetailProps = {
    alumno: alumnoMock,
    activeTab: "rutina_actual",
    onTabChange: vi.fn(),
    onBack: vi.fn(),
    rutinaActiva: null,
    historialPlanes: [],
    dias: [],
    ejerciciosEnRutina: [],
    ejerciciosCatalogo: [],
    onOpenHistoricalLoads: vi.fn(),
    onClonarUltimaRutina: vi.fn().mockResolvedValue(null),
    isOffline: false,
    onOpenChat: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    useChatStore.getState().resetToDefaults();
    useCoachStudioStore.setState({
      chatAlumnoId: null,
      isChatOpen: false,
    });
  });

  it("GIVEN la ficha del alumno THEN campos y botones usan los componentes de ui/ (el tamaño y el alto táctil los resuelve el componente, v3 T7/S2)", () => {
    const html = renderToStaticMarkup(<StudentDetail {...defaultProps} />);
    // La nota va solo cuando hay una cuota impaga (la renovación no la guarda): se mira en la hoja.
    const hoja = renderToStaticMarkup(
      <RegistrarPagoHoja
        open
        conNota
        onOpenChange={vi.fn()}
        pago={{ alumnoNombre: "Sofía Morales", concepto: "Funcional", diaVencimiento: 10, monto: 1000 }}
        guardando={false}
        onConfirmar={vi.fn()}
        formatearDinero={String}
        tituloId="t"
        testIds={{ monto: "m", transferencia: "tr", efectivo: "ef", nota: "input-nota-pago", cancelar: "ca", confirmar: "co" }}
        data-testid="hoja"
      />,
    );
    const nota = extractElementTag(hoja, "input-nota-pago");
    expect(nota).toContain("s-input");
    expect(nota).not.toMatch(/text-(?:base|xs|sm)|min-h-\d+/);

    // Campos de membresía/cuotas y transferencia: K3 resuelve 16 px bajo 768, 14 por encima y 48 px con dedo.
    for (const [testId, clase] of [
      ["extension-fecha", "s-input"],
      ["extension-motivo", "s-textarea"],
      ["input-monto-pago", "s-input"],
      ["student-transfer-target-select", "s-select"],
      ["student-transfer-motivo-input", "s-input"],
    ] as const) {
      const tag = extractElementTag(html, testId);
      expect(tag, `${testId} debe ser un componente de ui/ (${clase})`).toContain(clase);
      expect(tag, `${testId} no fuerza tamaño de texto por clase`).not.toMatch(/text-(?:base|xs|sm)/);
      expect(tag, `${testId} no fuerza alto por clase`).not.toMatch(/min-h-\d+/);
    }

    // Botones: K1 resuelve el alto (36 con mouse, 48 con dedo); la ficha no lo fuerza.
    for (const testId of [
      "btn-registrar-pago",
      "btn-asignar-nuevo-plan",
      "renovacion-confirmar",
      "extension-confirmar",
      "btn-cancelar-pago",
      "btn-confirmar-pago",
      "open-student-chat-btn",
      "student-transfer-confirm-btn",
    ]) {
      const tag = extractElementTag(html, testId);
      expect(tag, `${testId} debe ser un Button de ui/`).toContain("s-btn");
      expect(tag, `${testId} no fuerza alto ni tamaño de texto por clase`).not.toMatch(
        /(?:sm:)?(?:min-h-\d+|h-\d+|text-xs)/,
      );
    }
  });
});
