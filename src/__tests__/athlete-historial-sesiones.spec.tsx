import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, beforeEach, vi } from "vitest";
import { HistorialSesiones } from "@/components/athlete/historial-sesiones";
import { useAthleteStore } from "@/store/use-athlete-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { SINT_HISTORIAL_CARGAS } from "@/__tests__/helpers/datos-sinteticos";
import { fireEvent, render, TestHTMLElement } from "@/test-utils/no-demo-literals";
import { sembrarPlanAlumno } from "./helpers/plan-alumno-seed";

// renderToStaticMarkup lee el snapshot de servidor (estado inicial): el hook lee el estado vivo sembrado en beforeEach.
vi.mock("@/store/use-athlete-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-athlete-store")>();
  const hook = Object.assign((sel: (s: any) => unknown) => sel(mod.useAthleteStore.getState()), mod.useAthleteStore);
  return { ...mod, useAthleteStore: hook };
});

describe("HistorialSesiones Componente y Flujo de Usuario (GH #181, GOZS-175)", () => {
  beforeEach(() => {
    sembrarPlanAlumno("Alumno Sintetico 1");
    useAthleteStore.setState({
      historialSesiones: SINT_HISTORIAL_CARGAS["00000000-0000-4000-8000-000000000001"] || [],
    });
    useOfflineQueueStore.setState({
      isOnline: true,
      pendingEvents: [],
      syncError: null,
    });
  });

  const renderComponent = () => renderToStaticMarkup(<HistorialSesiones />);

  // GOZS-848: las sesiones arrancan colapsadas; se despliegan con un toque.
  const expandirPrimeraSesion = (ui: ReturnType<typeof render>) => {
    const btn = Array.from(ui.container.querySelectorAll<HTMLElement>("button")).find((b) =>
      b.getAttribute("data-testid")?.startsWith("btn-expand-sesion-"),
    )!;
    fireEvent.click(btn);
  };

  describe("1. Criterio de Aceptación: Visualización de Sesiones Cronológicas", () => {
    it("GIVEN un atleta con entrenamientos completados WHEN ingresa a la sección THEN visualiza el contenedor y el título de Historial", () => {
      const html = renderComponent();
      expect(html).toContain('data-testid="historial-sesiones-container"');
      // v7 (02-pantallas §5): cabecera invertida "Historial" con su bajada
      expect(html).toContain("a-hhero");
      expect(html).toContain(">Historial<");
      expect(html).toContain("Tus sesiones y series. Si cargaste algo mal, lo podés corregir.");
    });

    it("THEN visualiza la lista cronológica con fecha, nombre del día y métricas (Poda de Volumen Total según GOZS-359)", () => {
      const html = renderComponent();
      expect(html).toContain('data-testid="tab-sesiones"');
      expect(html).toContain('data-testid="tab-dashboard"');
      expect(html).toContain("Por sesión");
      expect(html).toContain("Por ejercicio");
      expect(html).toContain("Sesiones</small>");
      expect(html).toContain("Series</small>");
      expect(html).toContain("a-hcard");
      // GOZS-964: sin link de texto; la cabecera completa es el disparador (el texto queda solo en aria-label).
      expect(html).not.toContain(">Ver series y corregir<");
      expect(html).not.toContain("Ver menos");
      expect(html).not.toContain("Volumen Total");
    });

    it("GOZS-848: todas las sesiones arrancan colapsadas (sin detalle ni botones de edición)", () => {
      const html = renderComponent();
      expect(html).toContain('aria-expanded="false"');
      expect(html).not.toContain('aria-expanded="true"');
      expect(html).not.toContain("detalle-sesion-");
      expect(html).not.toContain("btn-editar-serie-");
    });

    it("AND al expandir una sesión (1 toque) se visualiza el detalle con ejercicios y series (kg × reps y tipo)", () => {
      const ui = render(<HistorialSesiones />);
      expandirPrimeraSesion(ui);
      const html = ui.container.innerHTML;
      expect(html).toContain("series");
      expect(html).toContain("kg");
      // GOZS-957: "reps" aparecía solo por el diálogo atípico siempre montado; se valida el "kg × N" real de la fila.
      expect(html).toMatch(/\d kg × \d+/);
      expect(html).toContain("btn-editar-serie-");
    });
  });

  describe("GOZS-964: cabecera tocable con chevron y acordeón fluido", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    const primeraCabecera = (ui: ReturnType<typeof render>) =>
      Array.from(ui.container.querySelectorAll<HTMLElement>("button")).find((b) =>
        b.getAttribute("data-testid")?.startsWith("btn-expand-sesion-"),
      )!;

    it("cada tarjeta muestra la cabecera botón (a-hhead) con fecha, resumen y ChevronDown, sin texto de link", () => {
      const ui = render(<HistorialSesiones />);
      const btn = primeraCabecera(ui);
      const sesionId = btn.getAttribute("data-testid")!.replace("btn-expand-sesion-", "");
      expect(btn.className).toContain("a-hhead");
      expect(btn.getAttribute("type")).toBe("button");
      expect(btn.getAttribute("aria-expanded")).toBe("false");
      expect(btn.getAttribute("aria-controls")).toBe(`panel-sesion-${sesionId}`);
      expect(btn.getAttribute("aria-label")).toMatch(/1 ejercicio, 1 serie\. Ver series y corregir$/);
      expect(btn.querySelector(".a-date")).not.toBeNull();
      expect(btn.querySelector(".a-hsum .a-ht")).not.toBeNull();
      const chev = btn.querySelector(".a-hchev");
      expect(chev).not.toBeNull();
      expect(chev!.getAttribute("aria-hidden")).toBe("true");
      expect(chev!.querySelector("svg")).not.toBeNull();
      expect(btn.textContent).not.toContain("Ver series y corregir");
      expect(btn.querySelector("button")).toBeNull();
    });

    it("tocar la cabecera despliega el panel hermano (montado al instante) y el lápiz no pliega la tarjeta", () => {
      const ui = render(<HistorialSesiones />);
      const btn = primeraCabecera(ui);
      const sesionId = btn.getAttribute("data-testid")!.replace("btn-expand-sesion-", "");
      fireEvent.click(btn);

      const cabecera = ui.getByTestId(`btn-expand-sesion-${sesionId}`);
      expect(cabecera.getAttribute("aria-expanded")).toBe("true");
      expect(cabecera.getAttribute("aria-label")).toMatch(/Ocultar series$/);
      const panel = ui.container.querySelector<HTMLElement>(`#panel-sesion-${sesionId}`);
      expect(panel).not.toBeNull();
      expect(panel!.className).toContain("a-hdet-wrap");
      expect(ui.getByTestId(`detalle-sesion-${sesionId}`).className).toContain("a-hdet");
      // El panel es hermano de la cabecera, no hijo: tocar una serie jamás dispara el toggle.
      expect(cabecera.querySelector(".a-hdet-wrap")).toBeNull();

      const lapiz = Array.from(panel!.querySelectorAll<HTMLElement>("button")).find((b) =>
        b.getAttribute("data-testid")?.startsWith("btn-editar-serie-"),
      )!;
      fireEvent.click(lapiz);
      expect(ui.getByRole("dialog").className).toContain("a-sheet");
      expect(ui.getByTestId(`btn-expand-sesion-${sesionId}`).getAttribute("aria-expanded")).toBe("true");
      expect(ui.queryByTestId(`detalle-sesion-${sesionId}`)).not.toBeNull();
    });

    it("al plegar anima (data-open=false) y desmonta el detalle tras la transición", () => {
      vi.useFakeTimers();
      const ui = render(<HistorialSesiones />);
      const btn = primeraCabecera(ui);
      const sesionId = btn.getAttribute("data-testid")!.replace("btn-expand-sesion-", "");
      fireEvent.click(btn);
      vi.advanceTimersByTime(100);
      expect(ui.container.querySelector(`#panel-sesion-${sesionId}`)!.getAttribute("data-open")).toBe("true");

      fireEvent.click(ui.getByTestId(`btn-expand-sesion-${sesionId}`));
      expect(ui.getByTestId(`btn-expand-sesion-${sesionId}`).getAttribute("aria-expanded")).toBe("false");
      // Durante el pliegue el contenido sigue montado para animar 1fr → 0fr.
      const plegando = ui.container.querySelector(`#panel-sesion-${sesionId}`);
      expect(plegando).not.toBeNull();
      expect(plegando!.getAttribute("data-open")).toBe("false");

      vi.advanceTimersByTime(400);
      expect(ui.queryByTestId(`detalle-sesion-${sesionId}`)).toBeNull();
      expect(ui.container.innerHTML).not.toContain("btn-editar-serie-");
    });

    it("bajo prefers-reduced-motion: reduce abre y cierra de inmediato sin esperar timers", () => {
      const prevMatchMedia = globalThis.matchMedia;
      globalThis.matchMedia = ((query: string) => ({
        matches: query.includes("prefers-reduced-motion"),
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      })) as typeof globalThis.matchMedia;
      try {
        const ui = render(<HistorialSesiones />);
        const btn = primeraCabecera(ui);
        const sesionId = btn.getAttribute("data-testid")!.replace("btn-expand-sesion-", "");
        fireEvent.click(btn);
        expect(ui.container.querySelector(`#panel-sesion-${sesionId}`)!.getAttribute("data-open")).toBe("true");

        fireEvent.click(ui.getByTestId(`btn-expand-sesion-${sesionId}`));
        expect(ui.queryByTestId(`detalle-sesion-${sesionId}`)).toBeNull();
        expect(ui.container.innerHTML).not.toContain("btn-editar-serie-");
      } finally {
        globalThis.matchMedia = prevMatchMedia;
      }
    });
  });

  describe("2. Criterio de Aceptación: Edición en Línea y Guardado Optimista", () => {
    it("actualiza de forma optimista el peso y repeticiones en el store de atleta", async () => {
      const store = useAthleteStore.getState();
      const sesiones = store.historialSesiones;
      expect(sesiones.length).toBeGreaterThan(0);

      const targetSesion = sesiones[0]!;
      expect(targetSesion.series.length).toBeGreaterThan(0);
      const targetSerie = targetSesion.series[0]!;

      const nuevoPeso = 115.5;
      const nuevasReps = 7;

      // Ejecutar edición en línea
      await store.actualizarSerieHistorial(
        targetSesion.sesion.id,
        targetSerie.id,
        nuevoPeso,
        nuevasReps,
      );

      // Verificar actualización optimista instantánea
      const storeActualizado = useAthleteStore.getState();
      const sesionActualizada = storeActualizado.historialSesiones.find(
        (s) => s.sesion.id === targetSesion.sesion.id,
      )!;
      const serieActualizada = sesionActualizada.series.find((s) => s.id === targetSerie.id)!;

      expect(serieActualizada.peso_kg).toBe(nuevoPeso);
      expect(serieActualizada.reps_hechas).toBe(nuevasReps);
    });

    it("encola un evento en useOfflineQueueStore para sincronización silenciosa", async () => {
      const offlineStore = useOfflineQueueStore.getState();
      offlineStore.clearQueue();

      const store = useAthleteStore.getState();
      const targetSesion = store.historialSesiones[0]!;
      const targetSerie = targetSesion.series[0]!;

      await store.actualizarSerieHistorial(
        targetSesion.sesion.id,
        targetSerie.id,
        95,
        8,
      );

      const pending = useOfflineQueueStore.getState().pendingEvents;
      expect(pending.length).toBeGreaterThan(0);
      const evento = pending.find((e) => e.action === "HISTORIAL_SERIE_UPDATED");
      expect(evento).toBeDefined();
      expect(evento?.payload.pesoKg).toBe(95);
      expect(evento?.payload.repsHechas).toBe(8);
    });
  });

  describe("GOZS-1616: tope sin historial al corregir una serie", () => {
    // Deja una única serie (sin historial comparable) y devuelve el error de la hoja al corregirla a 62,5 kg.
    const errorAlCorregir = (nombre: string, musculosEnPlan: string[] | null) => {
      const base = SINT_HISTORIAL_CARGAS["00000000-0000-4000-8000-000000000001"]![0]!;
      const serie = { ...base.series[0]!, ejercicioNombre: nombre };
      const plan = useAthleteStore.getState().planAlumno!;
      useAthleteStore.setState({
        historialSesiones: [{ ...base, series: [serie] }],
        planAlumno: {
          ...plan,
          ejercicios: musculosEnPlan
            ? [{ ...plan.ejercicios[0]!, id: serie.ejercicio_id, nombre, musculos_principales: musculosEnPlan }]
            : [],
        },
      });
      const ui = render(<HistorialSesiones />);
      expandirPrimeraSesion(ui);
      fireEvent.click(ui.getByTestId(`btn-editar-serie-${serie.id}`));
      fireEvent.change(ui.getByTestId(`input-peso-${serie.id}`), { target: { value: "62,5" } });
      fireEvent.click(ui.getByTestId(`btn-guardar-serie-${serie.id}`));
      return ui.queryByTestId("historial-edit-error")?.textContent ?? null;
    };
    const ERROR_BICEPS = "El peso (62,5 kg) supera el tope de 60 kg para bíceps.";

    it("usa los músculos del plan vigente", () => {
      expect(errorAlCorregir("Predicador", ["Bíceps braquial", "braquial"])).toContain(ERROR_BICEPS);
      expect(errorAlCorregir("Press de banca", ["Pectoral mayor", "tríceps", "deltoides anterior"])).toBeNull();
    });

    it("si el ejercicio ya no está en el plan, decide el nombre", () => {
      expect(errorAlCorregir("Curl de Bíceps en Banco Scott", null)).toContain(ERROR_BICEPS);
    });
  });

  describe("GOZS-884 · Ola B: merge seguro con sesiones que todavía suben", () => {
    const ALUMNO = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const SES_SUBIENDO = "11111111-1111-4111-8111-111111111111";
    const SES_REMOTA = "22222222-2222-4222-8222-222222222222";
    const local = (id: string, nSeries: number) =>
      ({
        sesion: { id, alumno_id: ALUMNO, fecha: "2026-11-26T18:00:00.000Z", duracion_minutos: 47 },
        series: Array.from({ length: nSeries }, (_, i) => ({ id: `ser-${id}-${i}`, sesion_id: id, numero_serie: i + 1 })),
      }) as any;

    const mockSupabaseHistorial = async () => {
      const { supabase } = await import("@/lib/supabase/client");
      // Lectura parcial (OPT-13, una página de historial_sesiones_alumno): la cabecera ya llegó pero
      // solo 1 de sus 5 series.
      const pagina = {
        sesiones: [
          {
            id: SES_SUBIENDO, alumno_id: ALUMNO, fecha: "2026-11-26T18:00:00.000Z", duracion_minutos: null, records: 0,
            series: [{ id: "r1", sesion_id: SES_SUBIENDO, numero_serie: 1, ejercicio_nombre: "Sentadilla" }],
          },
          { id: SES_REMOTA, alumno_id: ALUMNO, fecha: "2026-11-20T18:00:00.000Z", duracion_minutos: 30, records: 0, series: [] },
        ],
        siguiente: null,
      };
      return vi.spyOn(supabase, "rpc").mockImplementation(((fn: string) =>
        Promise.resolve(
          fn === "historial_sesiones_alumno" ? { data: pagina, error: null } : { data: null, error: null },
        )) as any);
    };

    afterEach(() => vi.restoreAllMocks());

    it("GIVEN la sesión recién finalizada sigue en la cola WHEN cargarHistorialSesiones recibe datos parciales THEN conserva la entrada local completa", async () => {
      await mockSupabaseHistorial();
      useAthleteStore.setState((s) => ({
        currentSession: { ...s.currentSession, studentId: ALUMNO },
        historialSesiones: [local(SES_SUBIENDO, 5)],
        syncingSessionId: null,
      }));
      useOfflineQueueStore.setState({
        pendingEvents: [
          { id: "e1", action: "WORKOUT_SESSION_COMPLETED", payload: { sessionId: SES_SUBIENDO }, createdAt: "" },
        ],
      });

      await useAthleteStore.getState().cargarHistorialSesiones();

      const hist = useAthleteStore.getState().historialSesiones;
      const subiendo = hist.find((h) => h.sesion.id === SES_SUBIENDO)!;
      expect(subiendo.series).toHaveLength(5);
      expect(subiendo.sesion.duracion_minutos).toBe(47);
      // Las demás sesiones remotas sí se incorporan.
      expect(hist.some((h) => h.sesion.id === SES_REMOTA)).toBe(true);
    });

    it("también protege la sesión en vuelo (syncingSessionId) aunque la cola ya esté vacía", async () => {
      await mockSupabaseHistorial();
      useAthleteStore.setState((s) => ({
        currentSession: { ...s.currentSession, studentId: ALUMNO },
        historialSesiones: [local(SES_SUBIENDO, 5)],
        syncingSessionId: SES_SUBIENDO,
      }));
      useOfflineQueueStore.setState({ pendingEvents: [] });

      await useAthleteStore.getState().cargarHistorialSesiones();

      expect(
        useAthleteStore.getState().historialSesiones.find((h) => h.sesion.id === SES_SUBIENDO)!.series,
      ).toHaveLength(5);
      useAthleteStore.setState({ syncingSessionId: null });
    });

    it("sin eventos pendientes ni subida en curso, la versión remota reemplaza a la local", async () => {
      await mockSupabaseHistorial();
      useAthleteStore.setState((s) => ({
        currentSession: { ...s.currentSession, studentId: ALUMNO },
        historialSesiones: [local(SES_SUBIENDO, 5)],
        syncingSessionId: null,
      }));
      useOfflineQueueStore.setState({ pendingEvents: [] });

      await useAthleteStore.getState().cargarHistorialSesiones();

      expect(
        useAthleteStore.getState().historialSesiones.find((h) => h.sesion.id === SES_SUBIENDO)!.series,
      ).toHaveLength(1);
    });
  });

  describe("3. Criterio de Aceptación: Base Estructurada para Mini-Dashboard", () => {
    it("los registros alimentan el mini-dashboard de progresión por ejercicio", () => {
      const store = useAthleteStore.getState();
      expect(store.historialSesiones.length).toBeGreaterThan(0);

      const html = renderComponent();
      // v7: el segmentado se llama "Por ejercicio" (02-pantallas §5)
      expect(html).toContain("Por ejercicio");
    });
  });

  describe("4. Soporte Offline-First y Ergonomía Ponytail", () => {
    it("muestra indicador de modo avión cuando no hay conexión", () => {
      const html = renderToStaticMarkup(<HistorialSesiones offline={true} />);
      // v7: "Modo Avión" pasa a "Sin conexión · datos del …" (02-pantallas §5, brecha)
      expect(html).toContain("Sin conexión");
      expect(html).toContain("datos del");
      expect(html).not.toContain("Modo Avión");
    });

    it("usa los controles v7 con botón de corrección de 36 px y etiqueta accesible (a-ed)", () => {
      const ui = render(<HistorialSesiones />);
      expandirPrimeraSesion(ui);
      const html = ui.container.innerHTML;
      expect(html).toContain('class="a-ed"');
      expect(html).toMatch(/aria-label="Corregir serie \d+ de /);
    });
  });

  describe("5. Accesibilidad de la hoja \"Corregir serie\" (focus trap y Escape)", () => {
    const origWindow = globalThis.window;
    const origDocument = globalThis.document;

    afterEach(() => {
      vi.restoreAllMocks();
      if (origWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        globalThis.window = origWindow;
      }
      if (origDocument === undefined) {
        delete (globalThis as Record<string, unknown>).document;
      } else {
        globalThis.document = origDocument;
      }
    });

    function instalarDomTeclado() {
      const listeners = new Map<string, Set<(e: unknown) => void>>();
      const mockDoc = { activeElement: null as unknown };
      const mockWin = {
        addEventListener(type: string, fn: (e: unknown) => void) {
          if (!listeners.has(type)) listeners.set(type, new Set());
          listeners.get(type)!.add(fn);
        },
        removeEventListener(type: string, fn: (e: unknown) => void) {
          listeners.get(type)?.delete(fn);
        },
        dispatchKeyDown(key: string, shiftKey = false) {
          const ev = {
            key,
            shiftKey,
            defaultPrevented: false,
            preventDefault() {
              this.defaultPrevented = true;
            },
          };
          for (const fn of [...(listeners.get("keydown") ?? [])]) {
            fn(ev);
          }
          return ev;
        },
      };

      globalThis.document = mockDoc as unknown as Document;
      globalThis.window = mockWin as unknown as Window & typeof globalThis;

      const origFocus = TestHTMLElement.prototype.focus;
      vi.spyOn(TestHTMLElement.prototype, "focus").mockImplementation(function (this: TestHTMLElement) {
        mockDoc.activeElement = this;
        origFocus.call(this);
      });

      return { mockDoc, mockWin };
    }

    it("atrapa Tab y Shift+Tab dentro de .a-sheet y cierra con Escape en window devolviendo el foco", () => {
      const { mockDoc, mockWin } = instalarDomTeclado();
      const ui = render(<HistorialSesiones />);
      expandirPrimeraSesion(ui);

      const disparador =
        Array.from(ui.container.querySelectorAll<HTMLElement>(".a-ed")).find((b) =>
          b.getAttribute("data-testid")?.startsWith("btn-editar-serie-"),
        ) ?? null;
      expect(disparador).not.toBeNull();
      const serieId = disparador!.getAttribute("data-testid")!.replace("btn-editar-serie-", "");

      mockDoc.activeElement = disparador;
      fireEvent.click(disparador!);

      const dialog = ui.getByRole("dialog");
      expect(dialog.className).toContain("a-sheet");
      expect((mockDoc.activeElement as HTMLElement | null)?.id).toBe("hist-fix-titulo");

      const btnCerrar = ui.getByTestId(`btn-cancelar-serie-${serieId}`);
      const inputPeso = ui.getByTestId(`input-peso-${serieId}`);
      const btnGuardar = ui.getByTestId(`btn-guardar-serie-${serieId}`);

      // Shift+Tab al abrir (foco en #hist-fix-titulo) cicla al último enfocable ("Guardar corrección")
      const evShiftOpen = mockWin.dispatchKeyDown("Tab", true);
      expect(evShiftOpen.defaultPrevented).toBe(true);
      expect(mockDoc.activeElement).toBe(btnGuardar);

      // Tab desde el último enfocable ("Guardar corrección") cicla al primero ("Cerrar")
      const evTabLast = mockWin.dispatchKeyDown("Tab", false);
      expect(evTabLast.defaultPrevented).toBe(true);
      expect(mockDoc.activeElement).toBe(btnCerrar);

      // Shift+Tab desde el primero ("Cerrar") cicla al último ("Guardar corrección")
      const evShiftFirst = mockWin.dispatchKeyDown("Tab", true);
      expect(evShiftFirst.defaultPrevented).toBe(true);
      expect(mockDoc.activeElement).toBe(btnGuardar);

      // Tab desde un campo intermedio no queda bloqueado
      mockDoc.activeElement = inputPeso;
      const evTabMiddle = mockWin.dispatchKeyDown("Tab", false);
      expect(evTabMiddle.defaultPrevented).toBe(false);

      // Escape escuchado en window cierra la hoja y devuelve el foco al botón disparador
      const evEsc = mockWin.dispatchKeyDown("Escape", false);
      expect(evEsc.defaultPrevented).toBe(true);
      expect(ui.queryByTestId(`form-editar-serie-${serieId}`)).toBeNull();
      expect(mockDoc.activeElement).toBe(disparador);
    });

    it("no cierra la hoja con Escape en window mientras el diálogo de carga atípica está abierto", () => {
      const { mockWin } = instalarDomTeclado();
      const ui = render(<HistorialSesiones />);
      expandirPrimeraSesion(ui);

      const disparador = Array.from(ui.container.querySelectorAll<HTMLElement>(".a-ed")).find((b) =>
        b.getAttribute("data-testid")?.startsWith("btn-editar-serie-"),
      )!;
      const serieId = disparador.getAttribute("data-testid")!.replace("btn-editar-serie-", "");
      fireEvent.click(disparador);

      const inputPeso = ui.getByTestId(`input-peso-${serieId}`);
      fireEvent.change(inputPeso, { target: { value: "450" } });
      fireEvent.click(ui.getByTestId(`btn-guardar-serie-${serieId}`));

      const atypical = ui.getByTestId("historial-atypical-dialog");
      expect(atypical.textContent).toContain("Ingresaste 450 kg");

      const evEsc = mockWin.dispatchKeyDown("Escape", false);
      expect(evEsc.defaultPrevented).toBe(false);
      expect(ui.queryByTestId(`form-editar-serie-${serieId}`)).not.toBeNull();
    });
  });
});
