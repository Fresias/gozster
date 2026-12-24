"use client";

import * as React from "react";
import { Alert } from "@/components/ui/alert";
import { Card, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { AlertCircle, Users, Check } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { NumberField } from "@/components/ui/number-field";
import { Select } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "@/components/ui/table";
import { StudioButton } from "@/components/coach/glass";
import type { ReservaAgenda } from "@/store/use-clases-store";
import type { Perfil, RankingPR, Clase, Ejercicio } from "@/types/database.types";

interface PropsParticipantesRanking {
  participantesConRecord: number;
  participantes: ReservaAgenda[];
  errorFila: {
    alumnoId: string;
    campo: "carga" | "peso";
    mensaje: string;
  } | null;
  todosAlumnos: Perfil[];
  prs: RankingPR[];
  claseActiva: Clase;
  ejercicioActivo: Ejercicio;
  prInputs: Record<string, { peso_kg: string; reps: string }>;
  perfilInputs: Record<string, { peso_corporal_kg: string; sexo: "M" | "F" }>;
  filasGuardadasLocal: Record<string, boolean>;
  guardandoPrId: string | null;
  setPerfilInputs: React.Dispatch<React.SetStateAction<Record<string, { peso_corporal_kg: string; sexo: "M" | "F" }>>>;
  marcarFilaSinGuardar: (alumnoId: string) => void;
  conError: (alumnoId: string, campo: "carga" | "peso") => { invalid: boolean; "aria-describedby": string; } | undefined;
  setPrInputs: React.Dispatch<React.SetStateAction<Record<string, { peso_kg: string; reps: string }>>>;
  handleGuardarFila: (alumnoId: string) => Promise<void>;
}

/** Participantes de la clase: peso corporal y carga de cada uno. */
export function ParticipantesRanking({
  participantesConRecord,
  participantes,
  errorFila,
  todosAlumnos,
  prs,
  claseActiva,
  ejercicioActivo,
  prInputs,
  perfilInputs,
  filasGuardadasLocal,
  guardandoPrId,
  setPerfilInputs,
  marcarFilaSinGuardar,
  conError,
  setPrInputs,
  handleGuardarFila,
}: PropsParticipantesRanking) {
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-baseline gap-2 border-b border-border p-4 lg:px-5">
        <CardTitle className="s-t-bs">Participantes</CardTitle>
        <p className="s-t-sec m-0 tabular-nums text-subtle-foreground">
          {participantesConRecord} de {participantes.length} con récord cargado
        </p>
      </div>

      {errorFila && (
        <div className="p-4 pb-0 lg:px-5">
          <Alert
            id="ranking-error-fila"
            variant="destructive"
            icon={<AlertCircle className="s-ic s-ic-16" aria-hidden="true" />}
            data-testid="ranking-error-fila"
          >
            {errorFila.mensaje}
          </Alert>
        </div>
      )}

      {participantes.length === 0 ? (
        <EmptyState
          bordered={false}
          icon={<Users className="s-ic s-ic-24" />}
          title="Todavía no hay alumnos anotados en esta clase."
          description="Usá el selector superior para sumar alumnos y registrar sus marcas."
        />
      ) : (
        <Table stacked embedded data-testid="participants-table">
          <TableHeader>
            <TableRow>
              <TableHead>Alumno</TableHead>
              <TableHead>Categoría</TableHead>
              <TableHead>Peso corporal</TableHead>
              <TableHead>Carga</TableHead>
              <TableHead>Reps</TableHead>
              <TableHead className="text-right">Acción</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {participantes.map((part) => {
              const alumno = todosAlumnos.find((a) => a.id === part.alumno_id);
              const prExistente = prs.find(
                (p) =>
                  p.clase_id === claseActiva.id &&
                  p.alumno_id === part.alumno_id &&
                  p.ejercicio_id === ejercicioActivo.id,
              );

              const inputVal = prInputs[part.alumno_id] ?? {
                peso_kg: prExistente ? String(prExistente.peso_kg) : "",
                reps: prExistente ? String(prExistente.reps) : "1",
              };

              const perfilInput = perfilInputs[part.alumno_id] ?? {
                peso_corporal_kg: alumno?.peso_corporal_kg ? String(alumno.peso_corporal_kg) : "",
                sexo: alumno?.sexo ?? "M",
              };

              const estaGuardado =
                filasGuardadasLocal[part.alumno_id] ||
                Boolean(
                  prExistente &&
                    String(prExistente.peso_kg) === inputVal.peso_kg &&
                    String(prExistente.reps) === inputVal.reps,
                );

              const isSaving = guardandoPrId === part.alumno_id;

              return (
                <TableRow key={part.id} data-testid={`student-row-${part.alumno_id}`}>
                  {/* Alumno */}
                  <TableCell className="s-tabla__principal">
                    <span className="s-t-strong block text-foreground">{part.alumno_nombre}</span>
                    {part.estado !== "ANOTADO" && (
                      <StatusBadge variant="neutral">
                        {part.estado === "AUSENTE" ? "Ausente" : part.estado}
                      </StatusBadge>
                    )}
                  </TableCell>

                  {/* Categoría (Select neutro de Masculino / Femenino) */}
                  <TableCell data-rot="Categoría">
                    <Select
                      size="sm"
                      aria-label={`Categoría de ${part.alumno_nombre}`}
                      data-testid={`select-categoria-${part.alumno_id}`}
                      value={perfilInput.sexo}
                      onChange={(e) => {
                        const nuevoSexo = e.target.value as "M" | "F";
                        setPerfilInputs((prev) => ({
                          ...prev,
                          [part.alumno_id]: {
                            ...perfilInput,
                            sexo: nuevoSexo,
                          },
                        }));
                        marcarFilaSinGuardar(part.alumno_id);
                      }}
                    >
                      <option value="M">Masculino</option>
                      <option value="F">Femenino</option>
                    </Select>
                  </TableCell>

                  {/* Peso Corporal */}
                  <TableCell data-rot="Peso corporal">
                    <NumberField
                      align="end"
                      unit="kg"
                      invalid={Boolean(conError(part.alumno_id, "peso"))}
                      control={
                        <Input
                          type="number"
                          step="0.5"
                          min="1"
                          placeholder="65"
                          aria-label={`Peso corporal de ${part.alumno_nombre}`}
                          data-testid={`input-peso-corporal-${part.alumno_id}`}
                          {...conError(part.alumno_id, "peso")}
                          value={perfilInput.peso_corporal_kg}
                          onChange={(e) => {
                            const nuevoVal = e.target.value;
                            setPerfilInputs((prev) => ({
                              ...prev,
                              [part.alumno_id]: {
                                ...perfilInput,
                                peso_corporal_kg: nuevoVal,
                              },
                            }));
                            marcarFilaSinGuardar(part.alumno_id);
                          }}
                        />
                      }
                    />
                  </TableCell>

                  {/* Carga (PR peso en kg) */}
                  <TableCell data-rot="Carga">
                    <NumberField
                      align="end"
                      unit="kg"
                      invalid={Boolean(conError(part.alumno_id, "carga"))}
                      control={
                        <Input
                          type="number"
                          step="0.5"
                          min="0"
                          placeholder="0"
                          aria-label={`Carga de ${part.alumno_nombre} en kg`}
                          data-testid={`input-pr-peso-${part.alumno_id}`}
                          {...conError(part.alumno_id, "carga")}
                          value={inputVal.peso_kg}
                          onChange={(e) => {
                            const nuevoVal = e.target.value;
                            setPrInputs((prev) => ({
                              ...prev,
                              [part.alumno_id]: {
                                ...inputVal,
                                peso_kg: nuevoVal,
                              },
                            }));
                            marcarFilaSinGuardar(part.alumno_id);
                          }}
                        />
                      }
                    />
                  </TableCell>

                  {/* Reps */}
                  <TableCell data-rot="Reps">
                    <NumberField
                      control={
                        <Input
                          type="number"
                          step="1"
                          min="1"
                          placeholder="1"
                          aria-label={`Reps de ${part.alumno_nombre}`}
                          data-testid={`input-pr-reps-${part.alumno_id}`}
                          value={inputVal.reps}
                          onChange={(e) => {
                            const nuevoVal = e.target.value;
                            setPrInputs((prev) => ({
                              ...prev,
                              [part.alumno_id]: {
                                ...inputVal,
                                reps: nuevoVal,
                              },
                            }));
                            marcarFilaSinGuardar(part.alumno_id);
                          }}
                        />
                      }
                    />
                  </TableCell>

                  {/* Botón Único de Guardado / Guardado (Página 9) */}
                  <TableCell className="s-tabla__accion text-right">
                    {estaGuardado ? (
                      <StudioButton
                        plano
                        size="sm"
                        variant="outline"
                        done
                        data-testid={`save-pr-btn-${part.alumno_id}`}
                        data-state="guardado"
                        disabled={isSaving}
                        onClick={() => handleGuardarFila(part.alumno_id)}
                      >
                        <Check className="s-ic s-ic-16" aria-hidden="true" />
                        {isSaving ? "Guardando…" : "Guardado"}
                      </StudioButton>
                    ) : (
                      <StudioButton
                        plano
                        size="sm"
                        variant="default"
                        disabled={isSaving || !inputVal.peso_kg}
                        onClick={() => handleGuardarFila(part.alumno_id)}
                        data-testid={`save-pr-btn-${part.alumno_id}`}
                        data-state="guardar"
                      >
                        {isSaving ? "Guardando…" : "Guardar"}
                      </StudioButton>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </Card>
  );
}
