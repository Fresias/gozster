import { seedClasesStore } from "@/__tests__/fixtures/store-seeders";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, beforeEach } from "vitest";
import {
  generarDemoClasesSemana,
  generarDemoReservasIniciales,
} from "@/__tests__/fixtures/coach-demo-dataset";
import { useClasesStore } from "@/store/use-clases-store";

const coachStudioViewCode = fs.readFileSync(
  path.resolve(__dirname, "../components/coach/coach-studio-view.tsx"),
  "utf-8"
);
const ingresosPageCode = fs.readFileSync(
  path.resolve(__dirname, "../app/(coach)/studio/ingresos/page.tsx"),
  "utf-8"
);
const classAgendaCode = fs.readFileSync(
  path.resolve(__dirname, "../components/coach/class-agenda.tsx"),
  "utf-8"
);

describe("GOZS-356: Auditoría Integral QA - Clases sin Cupo por Defecto y Vista Dedicada de Ingresos", () => {
  beforeEach(() => {
    seedClasesStore();
  });

  describe("A. Verificación de Clases sin Cupo por Defecto (GOZS-354)", () => {
    it("GIVEN el catálogo de horarios demo WHEN se generan las clases de la semana THEN todas las clases base inician con capacidad = null", () => {
      const clases = generarDemoClasesSemana(new Date());
      expect(clases.length).toBeGreaterThan(0);
      for (const clase of clases) {
        expect(clase.capacidad).toBeNull();
      }
    });

    it("GIVEN la clase de Funcional del miércoles 4 de noviembre WHEN se consulta en el store THEN tiene capacidad = null y ningún alumno forzado a EN_ESPERA", () => {
      const clases = useClasesStore.getState().clases;
      const claseMiercoles = clases.find((c) => c.id === "demo-clase-func-miercoles");
      expect(claseMiercoles).toBeDefined();
      expect(claseMiercoles?.capacidad).toBeNull();

      const reservasMiercoles = useClasesStore
        .getState()
        .agendaReservas.filter((r) => r.clase_id === "demo-clase-func-miercoles");
      expect(reservasMiercoles.length).toBe(5);
      // Ningún alumno relegado a espera obligatoria por un cupo default ficticio
      expect(reservasMiercoles.every((r) => r.estado === "ANOTADO")).toBe(true);
    });

    it("GIVEN el componente ClassAgenda WHEN una clase no tiene cupo definido (capacidad = null) THEN renderiza '${ocupados} anot.' sin franja de límite ni barra de saturación", () => {
      // Verificación en el código de ClassAgenda del renderizado condicional correcto
      expect(classAgendaCode).toContain(
        'capacidad !== null ? `${ocupados}/${capacidad}` : `${ocupados} anotados`'
      );
      // La barra de saturación solo se dibuja cuando la capacidad NO es nula
      expect(classAgendaCode).toContain("vista === \"dia\" && capacidad !== null && !cancelada");
    });

    it("GIVEN un alumno inscribiéndose en una clase sin límite WHEN reserva plaza THEN no es rechazado por falta de cupos", async () => {
      useClasesStore.getState().setDemoAlumnoId("demo-alumno-sofia");
      await useClasesStore.getState().cargarClasesAlumno();

      await useClasesStore.getState().reservar("demo-clase-func-miercoles");
      expect(useClasesStore.getState().error).toBeNull();
      expect(useClasesStore.getState().sinCupo).not.toContain("demo-clase-func-miercoles");
    });

    it("GIVEN una clase donde el entrenador define un límite explícito con 'Editar cupo' THEN adopta el nuevo cupo numérico", async () => {
      await useClasesStore.getState().actualizarCupoClase("demo-clase-func-miercoles", 10);
      const claseActualizada = useClasesStore
        .getState()
        .clases.find((c) => c.id === "demo-clase-func-miercoles");
      expect(claseActualizada?.capacidad).toBe(10);
    });
  });

  describe("B. Verificación de Vista Dedicada /studio/ingresos (GOZS-355)", () => {
    it("GIVEN la ruta /studio/ingresos/page.tsx WHEN se inspecciona THEN es Server Component sin datos del usuario que renderiza la vista Ingresos de Cobros", () => {
      // GOZS-1444: sin `force-dynamic` (cacheComponents). La página no lee sesión ni base: los KPIs los
      // pide el navegador, así que su armazón prerenderizado no trae datos de nadie.
      expect(ingresosPageCode).not.toMatch(/export const dynamic\b/);
      expect(ingresosPageCode).not.toMatch(/createClient|cookies\(|getClaims|getUser|obtenerKpisNegocio/);
      // GOZS-1408: la página delega en la sección cliente, que lee los KPIs y renderiza la vista Ingresos de Cobros.
      expect(ingresosPageCode).toContain("<IngresosStudio");
      expect(
        fs.readFileSync(path.resolve(__dirname, "../components/coach/secciones/ingresos-studio.tsx"), "utf-8"),
      ).toContain("<IngresosPanel");
      expect(ingresosPageCode).toContain("Flujo de facturación y cobranza");
    });

    it("GIVEN CoachStudioView WHEN el entrenador hace clic en el KPI de Ingresos THEN redirige a /studio/ingresos", () => {
      // GOZS-1572: `push` del router llega como `navegar`.
      expect(coachStudioViewCode).toContain('navegar("/studio/ingresos")');
      expect(coachStudioViewCode).toContain("onIngresosClick");
    });
  });
});
