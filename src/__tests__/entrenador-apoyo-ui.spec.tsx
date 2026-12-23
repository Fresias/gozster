import { seedCobrosStore } from "@/__tests__/fixtures/store-seeders";
import * as React from "react";
import * as fs from "node:fs";
import * as path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EntrenadorApoyoPanel } from "@/components/coach/student-detail/entrenador-apoyo-panel";
import { PermisoMontosPanel } from "@/components/coach/student-detail/permiso-montos-panel";
import { StudentDetail, type StudentDetailProps } from "@/components/coach/student-detail";
import { CoachStudioView } from "@/components/coach/coach-studio-view";
import { semillaDirectorio } from "@/__tests__/fixtures/semilla-directorio";
import { CobrosPanel } from "@/components/coach/cobros-panel";
import {
  esEntrenadorDeApoyo,
  esEntrenadorTitular,
  filtrarCandidatosEntrenadorApoyo,
  puedeGestionarEntrenadorApoyo,
  puedeVerFinanzas,
  type CoachCandidato,
} from "@/lib/entrenador-apoyo";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useChatStore } from "@/store/use-chat-store";
import { useCobrosStore } from "@/store/use-cobros-store";
import { MOCK_ALUMNOS } from "@/__tests__/fixtures/coach-mock-data";
import type { LiveSupabaseDataset } from "@/services/alumnos-service";
import type { Perfil } from "@/types/database.types";

const mockSupabaseState = vi.hoisted(() => ({
  updateCalls: [] as Array<{ table: string; payload: Record<string, unknown>; eqCol: string; eqVal: string }>,
  updateError: null as { code?: string; message: string } | null,
  authUserId: "00000000-0000-4000-8000-0000000000c1",
  serverAuthUser: { id: "00000000-0000-4000-8000-0000000000c1" } as { id: string } | null,
  serverUserRol: "ENTRENADOR" as string | null,
  serverStaffRows: [] as Array<Record<string, unknown>>,
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(globalThis.location?.search ?? ""),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    auth: {
      getUser: vi.fn(async () => ({
        data: { user: mockSupabaseState.serverAuthUser },
        error: null,
      })),
    },
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          maybeSingle: vi.fn(async () => ({
            data: mockSupabaseState.serverUserRol ? { rol: mockSupabaseState.serverUserRol } : null,
            error: null,
          })),
        })),
        in: vi.fn(() => ({
          order: vi.fn(async () => ({
            data: mockSupabaseState.serverStaffRows,
            error: null,
          })),
        })),
      })),
    })),
  })),
}));

vi.mock("@/lib/supabase/client", () => ({
  supabase: {
    auth: {
      getUser: vi.fn(async () => ({
        data: { user: { id: mockSupabaseState.authUserId } },
        error: null,
      })),
    },
    from: vi.fn((table: string) => ({
      update: vi.fn((payload: Record<string, unknown>) => ({
        eq: vi.fn(async (eqCol: string, eqVal: string) => {
          mockSupabaseState.updateCalls.push({ table, payload, eqCol, eqVal });
          return { data: null, error: mockSupabaseState.updateError };
        }),
      })),
      select: vi.fn(() => ({
        in: vi.fn(async () => ({ data: [], error: null })),
        eq: vi.fn(() => ({
          maybeSingle: vi.fn(async () => ({ data: null, error: null })),
        })),
      })),
    })),
  },
}));

const TITULAR_ID = "00000000-0000-4000-8000-0000000000c1";
const APOYO_ID = "00000000-0000-4000-8000-0000000000c2";
const ADMIN_ID = "00000000-0000-4000-8000-0000000000c9";
const OTRO_COACH_ID = "00000000-0000-4000-8000-0000000000c3";
const ALUMNO_ID = "00000000-0000-4000-8000-0000000000a1";

const COACHES_STAFF: CoachCandidato[] = [
  { id: TITULAR_ID, nombre: "Gonzalo Titular", rol: "ENTRENADOR" },
  { id: APOYO_ID, nombre: "Lucía Apoyo", rol: "ENTRENADOR" },
  { id: ADMIN_ID, nombre: "Admin GOZS", rol: "ADMIN" },
];

function crearAlumno(overrides: Partial<Perfil> = {}): Perfil {
  return {
    ...MOCK_ALUMNOS[0]!,
    id: ALUMNO_ID,
    nombre_completo: "Lucas Giménez",
    email: "lucas.gimenez@ejemplo.test",
    rol: "ALUMNO",
    estado_membresia: "ACTIVA",
    estado_cuenta: "ACTIVO",
    profesor_asignado_id: TITULAR_ID,
    profesor_apoyo_id: null,
    apoyo_acceso_financiero: false,
    fecha_baja: null,
    created_at: "2026-07-01T10:00:00Z",
    updated_at: "2026-07-01T10:00:00Z",
    ...overrides,
  };
}

function crearPropsStudentDetail(
  alumno: Perfil,
  overrides: Partial<StudentDetailProps> = {},
): StudentDetailProps {
  return {
    alumno,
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
    ...overrides,
  };
}

describe("GOZS-760: UI de Entrenador de apoyo, cartel de permiso financiero ($) y texto RLS", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    // GOZS-1134: the route must take the SSR/RLS path even if the host exports a real key.
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    mockSupabaseState.updateCalls = [];
    mockSupabaseState.updateError = null;
    mockSupabaseState.authUserId = TITULAR_ID;
    mockSupabaseState.serverAuthUser = { id: TITULAR_ID };
    mockSupabaseState.serverUserRol = "ENTRENADOR";
    mockSupabaseState.serverStaffRows = [];
    useChatStore.getState().resetToDefaults();
    useChatStore.setState({
      staffCoaches: COACHES_STAFF.map((c) => ({ ...c, esStaff: true })),
    });
    seedCobrosStore();
  });

  describe("1. Reglas de permisos y filtrado de candidatos (src/lib/entrenador-apoyo.ts)", () => {
    it("identifica correctamente titular, apoyo, permisos de gestión y acceso financiero ($)", () => {
      const alumnoSinFinanzas = crearAlumno({ profesor_apoyo_id: APOYO_ID });
      const alumnoConFinanzas = alumnoSinFinanzas;

      // Titular
      expect(esEntrenadorTitular(alumnoSinFinanzas, { userId: TITULAR_ID, rol: "ENTRENADOR" })).toBe(true);
      expect(esEntrenadorDeApoyo(alumnoSinFinanzas, { userId: TITULAR_ID, rol: "ENTRENADOR" })).toBe(false);
      expect(puedeGestionarEntrenadorApoyo(alumnoSinFinanzas, { userId: TITULAR_ID, rol: "ENTRENADOR" })).toBe(true);
      // GOZS-1412: el titular tampoco ve montos sin el permiso de su perfil.
      expect(puedeVerFinanzas({ userId: TITULAR_ID, rol: "ENTRENADOR" })).toBe(false);
      expect(puedeVerFinanzas({ userId: TITULAR_ID, rol: "ENTRENADOR", accesoFinanciero: true })).toBe(true);

      // ADMIN
      expect(puedeGestionarEntrenadorApoyo(alumnoSinFinanzas, { userId: ADMIN_ID, rol: "ADMIN" })).toBe(true);
      expect(puedeVerFinanzas({ userId: ADMIN_ID, rol: "ADMIN" })).toBe(true);

      // Apoyo sin permiso financiero ($)
      expect(esEntrenadorDeApoyo(alumnoSinFinanzas, { userId: APOYO_ID, rol: "ENTRENADOR" })).toBe(true);
      expect(puedeGestionarEntrenadorApoyo(alumnoSinFinanzas, { userId: APOYO_ID, rol: "ENTRENADOR" })).toBe(false);
      expect(puedeVerFinanzas({ userId: APOYO_ID, rol: "ENTRENADOR", accesoFinanciero: false })).toBe(false);

      // Apoyo con permiso financiero ($) habilitado
      expect(puedeGestionarEntrenadorApoyo(alumnoConFinanzas, { userId: APOYO_ID, rol: "ENTRENADOR" })).toBe(false);
      expect(puedeVerFinanzas({ userId: APOYO_ID, rol: "ENTRENADOR", accesoFinanciero: true })).toBe(true);
    });

    it("filtra al titular y al propio alumno de los candidatos a entrenador de apoyo", () => {
      const alumno = crearAlumno();
      const candidatos = filtrarCandidatosEntrenadorApoyo(
        [...COACHES_STAFF, { id: ALUMNO_ID, nombre: "Lucas Giménez", rol: "ENTRENADOR" }],
        alumno,
      );

      expect(candidatos.map((c) => c.id)).toEqual([APOYO_ID, ADMIN_ID]);
    });
  });

  describe("2. Persistencia en Zustand + Supabase (asignación, baja manual y permiso $)", () => {
    it("GIVEN un titular o ADMIN WHEN asigna un entrenador de apoyo THEN persiste profesor_apoyo_id con apoyo_acceso_financiero=false por defecto y permite dar de baja manualmente", async () => {
      const alumno = crearAlumno();
      useCoachStudioStore.setState({ alumnos: [alumno], isLiveDatabase: true });

      const resAsignar = await useCoachStudioStore
        .getState()
        .actualizarEntrenadorApoyo(ALUMNO_ID, APOYO_ID);

      expect(resAsignar.ok).toBe(true);
      expect(mockSupabaseState.updateCalls[0]).toEqual({
        table: "perfiles",
        payload: {
          profesor_apoyo_id: APOYO_ID,
          apoyo_acceso_financiero: false,
        },
        eqCol: "id",
        eqVal: ALUMNO_ID,
      });

      const actualizado = useCoachStudioStore.getState().alumnos.find((a) => a.id === ALUMNO_ID)!;
      expect(actualizado.profesor_apoyo_id).toBe(APOYO_ID);
      expect(actualizado.apoyo_acceso_financiero).toBe(false);

      // Baja manual
      const resBaja = await useCoachStudioStore
        .getState()
        .actualizarEntrenadorApoyo(ALUMNO_ID, null);

      expect(resBaja.ok).toBe(true);
      expect(mockSupabaseState.updateCalls[1]).toEqual({
        table: "perfiles",
        payload: {
          profesor_apoyo_id: null,
          apoyo_acceso_financiero: false,
        },
        eqCol: "id",
        eqVal: ALUMNO_ID,
      });
      const trasBaja = useCoachStudioStore.getState().alumnos.find((a) => a.id === ALUMNO_ID)!;
      expect(trasBaja.profesor_apoyo_id).toBeNull();
      expect(trasBaja.apoyo_acceso_financiero).toBe(false);
    });

    it("GIVEN el perfil de un entrenador auxiliar WHEN el ADMIN habilita «Puede ver montos» THEN persiste perfiles.acceso_financiero=true y revierte si falla Supabase (GOZS-1412)", async () => {
      const auxiliar = crearAlumno({ id: APOYO_ID, rol: "ENTRENADOR", acceso_financiero: false });
      useCoachStudioStore.setState({ alumnos: [auxiliar], isLiveDatabase: true });

      const resOk = await useCoachStudioStore.getState().actualizarPermisoFinanciero(APOYO_ID, true);

      expect(resOk.ok).toBe(true);
      expect(mockSupabaseState.updateCalls[0]).toEqual({
        table: "perfiles",
        payload: { acceso_financiero: true },
        eqCol: "id",
        eqVal: APOYO_ID,
      });
      expect(useCoachStudioStore.getState().alumnos.find((a) => a.id === APOYO_ID)?.acceso_financiero).toBe(true);

      // Error en Supabase (p. ej. 42501 del trigger si no es ADMIN) revierte el estado local
      mockSupabaseState.updateError = { code: "42501", message: "Solo un administrador puede cambiar este permiso." };
      const resErr = await useCoachStudioStore.getState().actualizarPermisoFinanciero(APOYO_ID, false);

      expect(resErr.ok).toBe(false);
      expect(resErr.error).toBe("Solo un administrador puede cambiar este permiso.");
      expect(useCoachStudioStore.getState().alumnos.find((a) => a.id === APOYO_ID)?.acceso_financiero).toBe(true);
    });

    it("GET /api/coach/entrenadores exige rol ENTRENADOR/ADMIN y devuelve solo id, nombre_completo y rol (sin email ni PII)", async () => {
      const { GET } = await import("@/app/api/coach/entrenadores/route");

      // Sin sesión -> 401
      mockSupabaseState.serverAuthUser = null;
      const res401 = await GET();
      expect(res401.status).toBe(401);

      // ALUMNO -> 403
      mockSupabaseState.serverAuthUser = { id: ALUMNO_ID };
      mockSupabaseState.serverUserRol = "ALUMNO";
      const res403 = await GET();
      expect(res403.status).toBe(403);

      // ENTRENADOR -> 200 con proyección mínima (sin email ni teléfono)
      mockSupabaseState.serverAuthUser = { id: TITULAR_ID };
      mockSupabaseState.serverUserRol = "ENTRENADOR";
      mockSupabaseState.serverStaffRows = [
        {
          id: TITULAR_ID,
          nombre_completo: "Gonzalo Titular",
          rol: "ENTRENADOR",
          email: "oculto@ejemplo.test",
          telefono: "1155550000",
        },
        {
          id: APOYO_ID,
          nombre_completo: "Lucía Apoyo",
          rol: "ENTRENADOR",
          email: "lucia@ejemplo.test",
        },
      ];
      const res200 = await GET();
      expect(res200.status).toBe(200);
      const body = (await res200.json()) as { entrenadores: Array<Record<string, unknown>> };
      expect(body.entrenadores).toEqual([
        { id: TITULAR_ID, nombre_completo: "Gonzalo Titular", rol: "ENTRENADOR" },
        { id: APOYO_ID, nombre_completo: "Lucía Apoyo", rol: "ENTRENADOR" },
      ]);
      expect(JSON.stringify(body)).not.toContain("oculto@ejemplo.test");
      expect(JSON.stringify(body)).not.toContain("1155550000");
    });

    it("loadStaffCoaches consume /api/coach/entrenadores para hidratar el selector de entrenadores", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          entrenadores: [
            { id: TITULAR_ID, nombre_completo: "Gonzalo Titular", rol: "ENTRENADOR" },
            { id: APOYO_ID, nombre_completo: "Lucía Apoyo", rol: "ENTRENADOR" },
          ],
        }),
      } as Response);
      useChatStore.setState({ staffCoaches: [] });

      await useChatStore.getState().loadStaffCoaches();

      expect(fetchSpy).toHaveBeenCalledWith(
        "/api/coach/entrenadores",
        expect.objectContaining({ method: "GET" }),
      );
      expect(useChatStore.getState().staffCoaches.map((c) => c.id)).toEqual([TITULAR_ID, APOYO_ID]);
      fetchSpy.mockRestore();
    });
  });

  describe("3. UI de Entrenador de apoyo y cartel de confirmación Acceso financiero ($)", () => {
    it("GIVEN un titular sin apoyo asignado THEN muestra selector sin el titular, sin input de vencimiento, y botón de asignar", () => {
      const alumno = crearAlumno();
      const html = renderToStaticMarkup(
        <EntrenadorApoyoPanel
          alumno={alumno}
          coaches={COACHES_STAFF}
          puedeGestionar={true}
          onAsignarApoyo={vi.fn().mockResolvedValue({ ok: true })}
          onQuitarApoyo={vi.fn().mockResolvedValue({ ok: true })}
        />,
      );

      expect(html).toContain('data-testid="entrenador-apoyo-panel"');
      expect(html).toContain('data-testid="select-entrenador-apoyo"');
      expect(html).toContain('data-testid="btn-asignar-entrenador-apoyo"');
      expect(html).toContain("Lucía Apoyo");
      expect(html).toContain("Admin GOZS");
      // No debe ofrecer al titular como candidato a apoyo ni pedir fecha de vencimiento
      expect(html).not.toContain("Gonzalo Titular");
      expect(html).not.toContain('type="date"');
      expect(html).toContain("sin fecha de vencimiento");
    });

    it("GIVEN un alumno con apoyo asignado WHEN el titular/ADMIN abre el panel THEN ve baja manual directa y ya no la casilla de acceso financiero por alumno (GOZS-1412)", () => {
      const alumno = crearAlumno({ profesor_apoyo_id: APOYO_ID });
      const html = renderToStaticMarkup(
        <EntrenadorApoyoPanel
          alumno={alumno}
          coaches={COACHES_STAFF}
          puedeGestionar={true}
          onAsignarApoyo={vi.fn().mockResolvedValue({ ok: true })}
          onQuitarApoyo={vi.fn().mockResolvedValue({ ok: true })}
        />,
      );

      expect(html).toContain('data-testid="entrenador-apoyo-nombre"');
      expect(html).toContain("Lucía Apoyo");
      expect(html).toContain('data-testid="badge-apoyo-solo-entrenamiento"');
      expect(html).toContain('data-testid="btn-quitar-entrenador-apoyo"');
      expect(html).toContain("Dar de baja apoyo");
      expect(html).not.toContain('data-testid="toggle-acceso-financiero-apoyo"');
      expect(html).not.toContain("Acceso financiero ($)");
    });

    it("GIVEN la confirmación de «Puede ver montos ($)» WHEN el ADMIN la abre THEN explica qué va a ver el auxiliar con Cancelar y Confirmar (GOZS-1412)", () => {
      const html = renderToStaticMarkup(
        <PermisoMontosPanel
          nombre="Lucía Apoyo"
          permitido={false}
          onCambiar={vi.fn().mockResolvedValue({ ok: true })}
          initialConfirmDialogOpen={true}
        />,
      );

      expect(html).toContain('data-testid="toggle-puede-ver-montos"');
      expect(html).toContain('aria-checked="false"');
      expect(html).toContain('data-testid="dialog-confirmar-permiso-montos"');
      expect(html).toContain('role="alertdialog"');
      expect(html).toContain("Lucía Apoyo");
      expect(html).toContain("cobros, cuotas y pagos");
      expect(html).toContain('data-testid="btn-cancelar-permiso-montos"');
      expect(html).toContain('data-testid="btn-confirmar-permiso-montos"');
    });
  });

  describe("4. Montos enmascarados sin permiso financiero del perfil (GOZS-1412)", () => {
    it("GIVEN un entrenador sin permiso financiero WHEN abre StudentDetail THEN gestiona entrenamiento y ve *** en la membresía, sin acciones de dinero", () => {
      const alumno = crearAlumno({ profesor_apoyo_id: APOYO_ID });
      const html = renderToStaticMarkup(
        <StudentDetail
          {...crearPropsStudentDetail(alumno, {
            currentUserId: APOYO_ID,
            currentUserRole: "ENTRENADOR",
            currentUserAccesoFinanciero: false,
            headerMenuOpen: true,
          })}
        />,
      );

      // Puede gestionar entrenamiento, rutinas, chat y seguimiento
      expect(html).toContain('data-testid="btn-asignar-rutina"');
      expect(html).toContain('data-testid="enviar-mensaje-btn"');
      expect(html).toContain('data-testid="isla-routine-workbench"');
      expect(html).toContain('data-testid="coach-nivel-vista-card"');
      expect(html).toContain('data-testid="badge-entrenador-apoyo"');
      expect(html).toContain('data-testid="aviso-rol-entrenador-apoyo"');

      // Cada monto, como ***
      expect(html).toContain('data-testid="membresia-monto-oculto"');
      expect(html).toContain("***");

      // NO ve controles de gestión ni de permiso, ni acciones de dinero
      expect(html).not.toContain('data-testid="btn-quitar-entrenador-apoyo"');
      expect(html).not.toContain('data-testid="toggle-puede-ver-montos"');
      expect(html).not.toContain('data-testid="student-menu-registrar-pago"');
      expect(html).not.toContain('data-testid="isla-membresia-resumen"');
      expect(html).not.toContain('data-testid="btn-registrar-pago"');
      expect(html).not.toContain('data-testid="historial-pagos-card"');
      expect(html).not.toContain('data-testid="contratacion-panel"');
      expect(html).not.toContain('data-testid="dialog-registrar-pago"');
    });

    it("GIVEN el titular sin permiso financiero WHEN abre la ficha de su alumno THEN ve *** y no se lo rotula como entrenador de apoyo", () => {
      const html = renderToStaticMarkup(
        <StudentDetail
          {...crearPropsStudentDetail(crearAlumno(), {
            currentUserId: TITULAR_ID,
            currentUserRole: "ENTRENADOR",
            currentUserAccesoFinanciero: false,
          })}
        />,
      );
      expect(html).toContain('data-testid="membresia-monto-oculto"');
      expect(html).not.toContain('data-testid="badge-entrenador-apoyo"');
      expect(html).toContain('data-testid="btn-asignar-rutina"');
    });

    it("GIVEN un entrenador con permiso financiero WHEN abre StudentDetail THEN ve y opera finanzas igual que el ADMIN, sin gestionar la asignación del apoyo", () => {
      const alumno = crearAlumno({ profesor_apoyo_id: APOYO_ID });
      const html = renderToStaticMarkup(
        <StudentDetail
          {...crearPropsStudentDetail(alumno, {
            currentUserId: APOYO_ID,
            currentUserRole: "ENTRENADOR",
            currentUserAccesoFinanciero: true,
            headerMenuOpen: true,
          })}
        />,
      );

      expect(html).toContain('data-testid="student-menu-registrar-pago"');
      expect(html).toContain('data-testid="isla-membresia-resumen"');
      expect(html).toContain('data-testid="dialog-registrar-pago"');
      expect(html).not.toContain('data-testid="membresia-monto-oculto"');
      expect(html).not.toContain('data-testid="btn-quitar-entrenador-apoyo"');
    });

    it("GIVEN el perfil de un entrenador auxiliar THEN solo el ADMIN ve el interruptor «Puede ver montos ($)»", () => {
      const auxiliar = crearAlumno({
        id: APOYO_ID,
        nombre_completo: "Lucía Apoyo",
        rol: "ENTRENADOR",
        profesor_asignado_id: ADMIN_ID,
        acceso_financiero: true,
      });
      const comoAdmin = renderToStaticMarkup(
        <StudentDetail {...crearPropsStudentDetail(auxiliar, { currentUserId: ADMIN_ID, currentUserRole: "ADMIN" })} />,
      );
      expect(comoAdmin).toContain('data-testid="permiso-montos-panel"');
      expect(comoAdmin).toContain('data-testid="toggle-puede-ver-montos"');
      expect(comoAdmin).toContain('aria-checked="true"');

      const comoEntrenador = renderToStaticMarkup(
        <StudentDetail
          {...crearPropsStudentDetail(auxiliar, {
            currentUserId: TITULAR_ID,
            currentUserRole: "ENTRENADOR",
            currentUserAccesoFinanciero: true,
          })}
        />,
      );
      expect(comoEntrenador).not.toContain('data-testid="toggle-puede-ver-montos"');

      // Sobre un alumno, el ADMIN no ve el interruptor (el permiso es de entrenadores).
      const sobreAlumno = renderToStaticMarkup(
        <StudentDetail {...crearPropsStudentDetail(crearAlumno(), { currentUserId: ADMIN_ID, currentUserRole: "ADMIN" })} />,
      );
      expect(sobreAlumno).not.toContain('data-testid="toggle-puede-ver-montos"');
    });

    it("GIVEN un entrenador sin permiso en CoachStudioView y CobrosPanel THEN la cuota y los KPIs se ven como *** y ningún monto llega al DOM", () => {
      const alumnoApoyo = crearAlumno({
        id: ALUMNO_ID,
        nombre_completo: "Lucas Apoyo",
        profesor_asignado_id: TITULAR_ID,
        profesor_apoyo_id: APOYO_ID,
      });
      const alumnoPropio = crearAlumno({
        id: "00000000-0000-4000-8000-0000000000a2",
        nombre_completo: "Ana Propia",
        profesor_asignado_id: APOYO_ID,
        profesor_apoyo_id: null,
      });

      const dataset: LiveSupabaseDataset = {
        alumnos: [alumnoApoyo, alumnoPropio],
        planes: [],
        dias: [],
        ejerciciosEnRutina: [],
        ejercicios: [],
        accesoFinanciero: false,
      };

      const htmlStudio = renderToStaticMarkup(
        <CoachStudioView
          initialDataset={dataset}
          coachName="Lucía Apoyo"
          userRole="ENTRENADOR"
          userId={APOYO_ID}
          semillaDirectorio={semillaDirectorio(APOYO_ID, dataset.alumnos)}
        />,
      );

      // El directorio sigue operable y la cuota de cada alumno se ve como ***.
      expect(htmlStudio).toContain("Ana Propia");
      expect(htmlStudio).toContain(`data-testid="badge-apoyo-tabla-${alumnoApoyo.id}"`);
      expect(htmlStudio).toContain(`data-testid="cuota-oculta-apoyo-${alumnoApoyo.id}"`);
      expect(htmlStudio).toContain(`data-testid="cuota-oculta-apoyo-${alumnoPropio.id}"`);
      expect(htmlStudio).toContain('data-testid="monto-oculto"');

      const cobros = [
        {
          id: "cb-1",
          alumno_id: alumnoPropio.id,
          contratacion_id: "ct-1",
          periodo: "2026-12-01",
          monto: 43517,
          fecha_vencimiento: "2026-12-10",
          estado: "PENDIENTE" as const,
          concepto: "Cuota",
          notas: null,
          created_at: "2026-11-01T00:00:00Z",
          updated_at: "2026-11-01T00:00:00Z",
        },
      ];
      const renderCobros = (accesoFinanciero: boolean) =>
        renderToStaticMarkup(
          <CobrosPanel
            isLiveMode={true}
            currentUserId={APOYO_ID}
            userRole="ENTRENADOR"
            accesoFinanciero={accesoFinanciero}
            initialPerfiles={[alumnoApoyo, alumnoPropio]}
            initialDataset={{ cobros, contrataciones: [], planesMembresia: [], pagos: [], alumnoActividades: [] }}
          />,
        );

      // Aun si un monto llegara al cliente, sin permiso no se pinta: ni en KPIs ni en la lista.
      const sinPermiso = renderCobros(false);
      expect(sinPermiso).toContain('data-testid="cobros-cobrado-oculto"');
      expect(sinPermiso).toContain('data-testid="cobros-por-cobrar-oculto"');
      expect(sinPermiso).not.toContain("43.517");
      // Ningún monto ($ seguido de dígitos) en todo el DOM, ni un "$0" falso. Se excluyen solo los dos
      // textos de ayuda del formulario de planes, que mencionan "$0" como ejemplo.
      expect(sinPermiso.replace(/Permite \$0|acuerdo \$0/g, "")).not.toMatch(/\$\d/);

      const conPermiso = renderCobros(true);
      expect(conPermiso).toContain("43.517");
      expect(conPermiso).not.toContain('data-testid="cobros-cobrado-oculto"');
    });

    it("GIVEN un entrenador ajeno (ni titular ni ADMIN) THEN tampoco ve los controles de gestión de apoyo", () => {
      const alumno = crearAlumno();
      const html = renderToStaticMarkup(
        <StudentDetail
          {...crearPropsStudentDetail(alumno, {
            currentUserId: OTRO_COACH_ID,
            currentUserRole: "ENTRENADOR",
          })}
        />,
      );

      expect(html).not.toContain('data-testid="select-entrenador-apoyo"');
      expect(html).not.toContain('data-testid="btn-asignar-entrenador-apoyo"');
    });
  });

  describe("5. Texto RLS obsoleto actualizado en student-detail.tsx", () => {
    it("GIVEN src/components/coach/student-detail.tsx THEN ya no menciona entrenador_alumnos, refleja responsable / entrenador de apoyo y no muestra nombres internos", () => {
      const sourcePath = path.resolve(
        process.cwd(),
        "src/components/coach/student-detail.tsx",
      );
      const source = fs.readFileSync(sourcePath, "utf8");
      expect(source).not.toContain("entrenador_alumnos");

      const htmlSinApoyo = renderToStaticMarkup(
        <StudentDetail {...crearPropsStudentDetail(crearAlumno())} />,
      );
      expect(htmlSinApoyo).not.toContain("entrenador_alumnos");
      expect(htmlSinApoyo).toContain('data-testid="student-vinculo-rls"');
      expect(htmlSinApoyo).toContain("Responsable asignado");
      expect(htmlSinApoyo).not.toContain("profesor_asignado_id");

      const htmlConApoyo = renderToStaticMarkup(
        <StudentDetail
          {...crearPropsStudentDetail(crearAlumno({ profesor_apoyo_id: APOYO_ID }))}
        />,
      );
      expect(htmlConApoyo).toContain("Responsable y entrenador de apoyo asignados");
      expect(htmlConApoyo).not.toContain("profesor_asignado_id");
    });
  });
});
