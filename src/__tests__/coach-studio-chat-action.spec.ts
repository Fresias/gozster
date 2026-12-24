import { describe, it, expect, beforeEach, vi } from "vitest";
import { menuDeFila } from "@/__tests__/helpers/menu-fila";
import { fireEvent } from "@/test-utils/no-demo-literals";
import { fuenteInicio } from "@/__tests__/helpers/fuente-inicio";
import * as fs from "node:fs";
import * as path from "node:path";
import {
  useChatStore,
  STAFF_COACH_PRINCIPAL,
  DEFAULT_ATHLETE_SENDER,
} from "@/store/use-chat-store";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { MOCK_ALUMNOS } from "@/__tests__/fixtures/coach-mock-data";

describe("GOZS-244: FE Studio - Botón de mensaje por la app (chat) en acciones del alumno", () => {
  const studentCardPath = path.resolve(
    __dirname,
    "../components/coach/student-card.tsx"
  );
  const studentDetailPath = path.resolve(
    __dirname,
    "../components/coach/student-detail.tsx"
  );
  const chatFabPath = path.resolve(
    __dirname,
    "../components/coach/chat-fab.tsx"
  );

  const viewContent = fuenteInicio();
  const cardContent = fs.readFileSync(studentCardPath, "utf-8");
  const detailContent = fs.readFileSync(studentDetailPath, "utf-8");
  const chatFabContent = fs.readFileSync(chatFabPath, "utf-8");

  beforeEach(() => {
    useChatStore.getState().resetToDefaults();
    useOfflineQueueStore.getState().clearQueue();
    useOfflineQueueStore.getState().setOnlineStatus(true);
    useCoachStudioStore.setState({
      chatAlumnoId: null,
      isChatOpen: false,
      isWhatsAppEnabled: false,
    });
  });

  describe("1. Criterio de Aceptación: Botón 'Enviar mensaje' en lista de acciones", () => {
    it("GIVEN un alumno en la lista de acciones, CoachStudioView expone el botón 'Enviar mensaje' con data-testid accesible", () => {
      const abrirChat = vi.fn();
      const opcion = menuDeFila({ id: "a1", nombre_completo: "Ana Prueba" } as any, { abrirChat }).getByTestId("btn-enviar-mensaje-a1");
      expect(opcion.getAttribute("title")).toBe("Enviar mensaje");
      expect(opcion.getAttribute("aria-label")).toBe("Enviar mensaje a Ana Prueba");
      fireEvent.click(opcion);
      expect(abrirChat).toHaveBeenCalledWith("a1");
    });

    it("WHEN el coach toca 'Enviar mensaje', THEN se abre el chat en la app para ese alumno específico", () => {
      const alumnoId = MOCK_ALUMNOS[0]!.id;

      expect(useCoachStudioStore.getState().isChatOpen).toBe(false);
      expect(useCoachStudioStore.getState().chatAlumnoId).toBeNull();

      // Coach toca 'Enviar mensaje'
      useCoachStudioStore.getState().openChatForAlumno(alumnoId);

      expect(useCoachStudioStore.getState().isChatOpen).toBe(true);
      expect(useCoachStudioStore.getState().chatAlumnoId).toBe(alumnoId);
      expect(useChatStore.getState().alumnoConversacionId).toBe(alumnoId);
    });

    it("THEN el mensaje enviado por el coach llega reactivamente al alumno en su app", () => {
      const alumno = MOCK_ALUMNOS[0]!;
      const alumnoId = alumno.id;

      // El coach abre el chat y envía un mensaje
      useCoachStudioStore.getState().openChatForAlumno(alumnoId);

      useChatStore.getState().sendMessage({
        alumnoId,
        remitente: STAFF_COACH_PRINCIPAL,
        contenido: "Hola Lucas, acordate de calentar bien los hombros hoy.",
      });

      // El alumno abre su conversación en Athlete App y encuentra el mensaje
      const conv = useChatStore.getState().getConversation(alumnoId);
      const ultimoMensaje = conv.mensajes[conv.mensajes.length - 1];

      expect(ultimoMensaje).toBeDefined();
      expect(ultimoMensaje?.contenido).toBe("Hola Lucas, acordate de calentar bien los hombros hoy.");
      expect(ultimoMensaje?.es_staff).toBe(true);
      expect(ultimoMensaje?.remitente_nombre).toBe("Coach Principal");
    });
  });

  describe("2. Criterio de Aceptación: WhatsApp solo visible si está habilitado en config (apagado por defecto)", () => {
    it("el toggle de WhatsApp está apagado por defecto en useCoachStudioStore", () => {
      expect(useCoachStudioStore.getState().isWhatsAppEnabled).toBe(false);
    });

    it("CoachStudioView expone el toggle de configuración con data-testid='toggle-whatsapp-config'", () => {
      expect(viewContent).toContain('data-testid="toggle-whatsapp-config"');
      expect(viewContent).toContain("WhatsApp en acciones");
    });

    it("en la lista de acciones de la tabla, el botón de WhatsApp está condicionado a isWhatsAppEnabled", () => {
      // La tabla solo muestra la acción si recibe `enviarWhatsApp`, y Inicio lo pasa solo con el toggle prendido.
      expect(viewContent).toContain("enviarWhatsApp: isWhatsAppEnabled ? (alumno) => handleOpenWhatsAppModal(alumno) : undefined");
      const alumno = { id: "a1", nombre_completo: "Ana Prueba" } as any;
      const sin = menuDeFila(alumno);
      expect(sin.queryByTestId("btn-whatsapp-a1")).toBeNull();
      sin.unmount();
      const enviarWhatsApp = vi.fn();
      fireEvent.click(menuDeFila(alumno, { enviarWhatsApp }).getByTestId("btn-whatsapp-a1"));
      expect(enviarWhatsApp).toHaveBeenCalledWith(alumno);
    });

    it("permite al coach activar y desactivar WhatsApp opcional mediante el store", () => {
      const store = useCoachStudioStore.getState();

      store.setWhatsAppEnabled(true);
      expect(useCoachStudioStore.getState().isWhatsAppEnabled).toBe(true);

      store.toggleWhatsAppEnabled();
      expect(useCoachStudioStore.getState().isWhatsAppEnabled).toBe(false);

      store.toggleWhatsAppEnabled();
      expect(useCoachStudioStore.getState().isWhatsAppEnabled).toBe(true);
    });
  });

  describe("3. Ergonomía Táctil M3 (Fat-Finger Friendly ≥ 48px y separación ≥ 8px)", () => {
    it("el menú ⋯ que contiene 'Enviar mensaje' usa el botón de ícono del diseño (32 px) dentro de una fila de 56 px", () => {
      expect(viewContent).toMatch(/<DropdownMenuTrigger\s+className="s-icon-btn"/); // K2 (GOZS-1222): IconButton del sistema, 44 px con dedo
      expect(viewContent).toContain('const rowPaddingClass = "h-14 py-2";');
    });

    it("mantiene la separación táctil mínima entre botones de al menos 8px (gap-2)", () => {
      expect(viewContent).toContain("gap-2");
    });
  });

  describe("4. Integración en StudentCard y StudentDetail", () => {
    it("StudentCard incorpora botón de mensaje en app y condiciona WhatsApp a config", () => {
      expect(cardContent).toContain("btn-enviar-mensaje-${alumno.id}");
      expect(cardContent).toContain("isWhatsAppEnabled && (");
    });

    it("StudentDetail incorpora botón de mensaje por app con data-testid='enviar-mensaje-btn'", () => {
      expect(detailContent).toContain('data-testid="enviar-mensaje-btn"');
      expect(detailContent).toContain("openChatForAlumno(alumno.id)");
    });
  });

  describe("5. Soporte Offline-First en el envío de mensajes", () => {
    it("GIVEN conexión caída, WHEN el coach envía un mensaje, THEN se encola en useOfflineQueueStore", () => {
      const offlineQueue = useOfflineQueueStore.getState();
      offlineQueue.setOnlineStatus(false);

      const alumnoId = MOCK_ALUMNOS[1]!.id;
      useCoachStudioStore.getState().openChatForAlumno(alumnoId);

      const msg = useChatStore.getState().sendMessage({
        alumnoId,
        remitente: STAFF_COACH_PRINCIPAL,
        contenido: "Mensaje en modo avión desde el gimnasio.",
      });

      expect(msg.estado_envio).toBe("pendiente");
      const queueState = useOfflineQueueStore.getState();
      expect(queueState.pendingEvents.length).toBeGreaterThan(0);
      expect(queueState.pendingEvents[0]?.action).toBe("ENVIAR_MENSAJE_CHAT");
    });
  });
});
