"use client";

import * as React from "react";
import { Card, CardTitle } from "@/components/ui/card";
import { AlertTriangle } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { NumberField } from "@/components/ui/number-field";
import { Select } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "@/components/ui/table";
import { StudioButton } from "@/components/coach/glass";
import type { ResultadoRanking } from "@/store/use-ranking-store";
import { formatearNumero } from "@/lib/formato";

interface PropsSinClasificarRanking {
  ranking: ResultadoRanking;
  perfilInputs: Record<string, { peso_corporal_kg: string; sexo: "M" | "F" }>;
  setPerfilInputs: React.Dispatch<React.SetStateAction<Record<string, { peso_corporal_kg: string; sexo: "M" | "F" }>>>;
  actualizarPerfilAlumno: (alumnoId: string, peso_corporal_kg: number, sexo: "M" | "F") => Promise<{ ok: boolean; error?: string; }>;
}

/** Alumnos con marca a los que les falta un dato para entrar al ranking. */
export function SinClasificarRanking({
  ranking,
  perfilInputs,
  setPerfilInputs,
  actualizarPerfilAlumno,
}: PropsSinClasificarRanking) {
  return (
    <Card className="overflow-hidden">
      <div className="s-aviso s-aviso--aviso rounded-none border-0 border-b">
        <AlertTriangle className="s-ic s-ic-20" aria-hidden="true" />
        <div>
          <CardTitle className="s-t-bs text-warning-soft-foreground">
            Alumnos con PR registrado pero sin clasificar ({ranking.sinClasificar.length})
          </CardTitle>
          <p className="s-t-sec text-muted-foreground">
            Tienen marca, pero les falta cargar sexo y/o peso corporal: el ranking se calcula como carga ÷
            peso corporal y separa por sexo. Completalos en la ficha del alumno o pedile que los cargue en su
            onboarding.
          </p>
        </div>
      </div>
      <Table compact stacked embedded>
        <TableHeader>
          <TableRow>
            <TableHead>Alumno</TableHead>
            <TableHead className="text-right">PR (kg)</TableHead>
            <TableHead>Motivo</TableHead>
            <TableHead>Cargar datos</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {ranking.sinClasificar.map((sc) => {
            const perfilInput = perfilInputs[sc.alumno_id] ?? {
              peso_corporal_kg: sc.peso_corporal_kg ? String(sc.peso_corporal_kg) : "",
              sexo: sc.sexo ?? "M",
            };

            return (
              <TableRow key={sc.alumno_id}>
                <TableCell className="s-tabla__principal s-t-strong">{sc.nombre_completo}</TableCell>
                <TableCell data-rot="PR (kg)" className="s-t-num text-right">
                  {formatearNumero(sc.peso_kg ?? 0)} kg
                </TableCell>
                <TableCell data-rot="Motivo">
                  <StatusBadge variant="warning">
                    {sc.motivo_exclusion === "SIN_PESO_CORPORAL"
                      ? "Falta peso"
                      : sc.motivo_exclusion === "SIN_SEXO"
                      ? "Falta sexo"
                      : "Faltan peso y sexo"}
                  </StatusBadge>
                </TableCell>
                <TableCell data-rot="Cargar datos">
                  <div className="flex flex-wrap items-center gap-2">
                    <NumberField
                      align="end"
                      unit="kg"
                      control={
                        <Input
                          type="number"
                          step="0.5"
                          min="1"
                          placeholder="Peso kg"
                          value={perfilInput.peso_corporal_kg}
                          onChange={(e) =>
                            setPerfilInputs((prev) => ({
                              ...prev,
                              [sc.alumno_id]: {
                                ...perfilInput,
                                peso_corporal_kg: e.target.value,
                              },
                            }))
                          }
                        />
                      }
                    />
                    <Select
                      size="sm"
                      value={perfilInput.sexo}
                      onChange={(e) =>
                        setPerfilInputs((prev) => ({
                          ...prev,
                          [sc.alumno_id]: {
                            ...perfilInput,
                            sexo: e.target.value as "M" | "F",
                          },
                        }))
                      }
                    >
                      <option value="M">Masculino</option>
                      <option value="F">Femenino</option>
                    </Select>
                    <StudioButton
                      plano
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        const peso = parseFloat(perfilInput.peso_corporal_kg);
                        if (peso > 0) {
                          await actualizarPerfilAlumno(sc.alumno_id, peso, perfilInput.sexo);
                        }
                      }}
                    >
                      Clasificar
                    </StudioButton>
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </Card>
  );
}
