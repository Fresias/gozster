"use client";

import * as React from "react";
import { Combobox } from "@/components/ui/combobox";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { StudioButton } from "@/components/coach/glass";
import { claveDia, horaLocal } from "@/lib/clases";
import type { ReservaAgenda } from "@/store/use-clases-store";
import type { Clase, Ejercicio, Perfil } from "@/types/database.types";
import { capitalizar } from "@/lib/formato";
import { fechaConDia } from "@/lib/fechas-ar";

interface PropsSelectoresRanking {
  activeClaseId: string | null;
  setClaseId: (id: string | null) => void;
  listaClases: Clase[];
  reservasClase: ReservaAgenda[];
  comboboxRef: React.RefObject<HTMLDivElement | null>;
  opcionesEjercicio: { value: string; label: string; secondary: React.JSX.Element | undefined; }[];
  ejercicioActivo: Ejercicio | null;
  setEjercicioId: (id: string | null) => void;
  comboboxAbierto: boolean;
  setComboboxAbierto: React.Dispatch<React.SetStateAction<boolean>>;
  alumnosNoParticipantes: Perfil[];
  alumnoAnotarId: string;
  setAlumnoAnotarId: React.Dispatch<React.SetStateAction<string>>;
  agregandoAlumno: boolean;
  handleAgregarParticipante: () => Promise<void>;
}

/** Clase, ejercicio y alumno a anotar. */
export function SelectoresRanking({
  activeClaseId,
  setClaseId,
  listaClases,
  reservasClase,
  comboboxRef,
  opcionesEjercicio,
  ejercicioActivo,
  setEjercicioId,
  comboboxAbierto,
  setComboboxAbierto,
  alumnosNoParticipantes,
  alumnoAnotarId,
  setAlumnoAnotarId,
  agregandoAlumno,
  handleAgregarParticipante,
}: PropsSelectoresRanking) {
  return (
    <div className="grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-12">
      {/* Selector de Clase */}
      <Field label="Clase" htmlFor="select-clase" className="lg:col-span-5">
        <Select
          id="select-clase"
          data-testid="clase-select"
          value={activeClaseId ?? ""}
          onChange={(e) => setClaseId(e.target.value || null)}
        >
          <option value="">Elegí una clase</option>
          {listaClases.map((c) => {
            const fecha = claveDia(c.inicio);
            const hora = horaLocal(c.inicio);
            const insc = reservasClase.filter((r) => r.clase_id === c.id && r.estado === "ANOTADO").length;
            return (
              <option key={c.id} value={c.id}>
                {`${fechaConDia(c.inicio)} · ${hora} · ${capitalizar(c.actividad.toLowerCase())} (${insc})`}
              </option>
            );
          })}
        </Select>
      </Field>

      {/* Selector de Ejercicio */}
      <Field label="Ejercicio" htmlFor="select-ejercicio" className="lg:col-span-4">
        <div ref={comboboxRef} data-testid="ejercicio-combobox">
          <Combobox
            id="select-ejercicio"
            data-testid="ejercicio-select"
            panelTestId="ejercicio-combobox-dropdown"
            searchTestId="ejercicio-combobox-input"
            options={opcionesEjercicio}
            value={ejercicioActivo?.id ?? null}
            onValueChange={(id) => setEjercicioId(id)}
            open={comboboxAbierto}
            onOpenChange={setComboboxAbierto}
            placeholder="-- Seleccionar ejercicio --"
            searchPlaceholder="Buscar ejercicio…"
            searchLabel="Buscar ejercicio"
            emptyText="No se encontraron ejercicios"
            allowNone
            noneLabel="-- Ninguno / Deseleccionar --"
          />
        </div>
      </Field>

      {/* Selector Sumar Alumno */}
      <div className="flex justify-end lg:col-span-3">
        {alumnosNoParticipantes.length > 0 ? (
          <div className="flex w-full items-center gap-2">
            <Select
              data-testid="add-student-select"
              aria-label="Sumar alumno"
              value={alumnoAnotarId}
              onChange={(e) => setAlumnoAnotarId(e.target.value)}
              className="min-w-0 flex-1"
            >
              <option value="">Sumar alumno</option>
              {alumnosNoParticipantes.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.nombre_completo}
                </option>
              ))}
            </Select>
            <StudioButton
              variant="outline"
              disabled={!alumnoAnotarId}
              loading={agregandoAlumno}
              onClick={handleAgregarParticipante}
              data-testid="add-student-btn"
            >
              {agregandoAlumno ? "Sumando…" : "Sumar"}
            </StudioButton>
          </div>
        ) : (
          <StudioButton variant="outline" block disabled data-testid="add-student-btn">
            Sumar alumno
          </StudioButton>
        )}
      </div>
    </div>
  );
}
