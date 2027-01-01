"use client";

import * as React from "react";
import { Check, AlertTriangle, Dumbbell, Flame, Smartphone, Timer } from "@/components/ui/icons";
import { Alert } from "@/components/ui/alert";
import { Chip } from "@/components/ui/chip";
import { CopyField } from "@/components/ui/copy-field";
import { detalleFrecuenciaActividad } from "@/lib/alumno-actividades";
import { formatearDinero } from "@/lib/formato";
import { estadoDeCobro } from "@/lib/estado-cuota";
import { CuotaBadge } from "@/components/coach/cuota-badge";
import { type AltaExitosa, resolverMensajeAlta } from "./datos-alta";

/**
 * Próximos pasos después del alta (GOZS-1850, v10 pieza 11): la cuenta ya existe; falta compartir el
 * acceso (las credenciales de abajo) y asignarle una rutina. Cada paso dice su estado con marca y texto.
 */
export const PASOS_ALTA = [
  { id: "crear", titulo: "Crear alumno", estado: "hecho" },
  { id: "acceso", titulo: "Compartir el acceso", estado: "actual" },
  { id: "rutina", titulo: "Asignar rutina", estado: "pendiente" },
] as const;

function ProximosPasos({ nombre }: { nombre?: string }) {
  const quedan = PASOS_ALTA.filter((p) => p.estado !== "hecho").length;
  return (
    <section className="s-alta-pasos" aria-labelledby="alta-pasos-titulo" data-testid="alta-proximos-pasos">
      <p className="s-t-label text-subtle-foreground">Alta</p>
      <h3 id="alta-pasos-titulo" className="s-alta-pasos__titulo">
        {nombre ? `¡${nombre} ya está en tu equipo!` : "¡Ya está en tu equipo!"}
      </h3>
      <p className="s-t-sec text-muted-foreground">Quedan {quedan} pasos para que pueda entrenar.</p>
      <ol className="s-alta-pasos__lista">
        {PASOS_ALTA.map((p) => (
          <li
            key={p.id}
            className="s-alta-paso"
            data-estado={p.estado}
            aria-current={p.estado === "actual" ? "step" : undefined}
            data-testid={`alta-paso-${p.id}`}
          >
            <span className="s-alta-paso__marca" aria-hidden="true">
              {p.estado === "hecho" ? <Check className="s-ic s-ic-16" /> : null}
            </span>
            <span className="s-t-strong">{p.titulo}</span>
            {p.estado === "hecho" ? (
              <Chip variant="success" icon={<Check className="s-ic s-ic-16" aria-hidden="true" />}>
                Hecho
              </Chip>
            ) : p.estado === "actual" ? (
              <span className="s-sr">(paso actual)</span>
            ) : (
              <span className="s-sr">(pendiente)</span>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Resumen del alta exitosa: credenciales, avisos de persistencia parcial y lo confirmado (K49 · resultado). */
export function AltaExitosaResumen({
  alta,
  nombre,
  children,
}: {
  alta: AltaExitosa;
  /** Nombre del alumno, para el título en voz del coach. */
  nombre?: string;
  children?: React.ReactNode;
}) {
  const advertencias = alta.advertencias ?? [];
  const mensaje = resolverMensajeAlta(alta.mensaje);
  return (
    <div className="s-resultado" data-testid="alta-alumno-success">
      <ProximosPasos nombre={nombre?.trim() || undefined} />
      <Alert
        variant="success"
        role="status"
        icon={<Check className="s-ic s-ic-16" aria-hidden="true" />}
        className="w-full text-left"
      >
        {mensaje}
      </Alert>

      {/* Credenciales temporales */}
      <div className="s-bloque grid gap-3">
        <div className="grid gap-1">
          <p className="s-t-label text-subtle-foreground">Email</p>
          <CopyField value={alta.email} copyLabel="Copiar email" data-testid="alta-copiar-email" />
        </div>
        <div className="grid gap-1">
          <p className="s-t-label text-subtle-foreground">Contraseña temporal</p>
          <CopyField
            value={alta.password_temporal}
            copyLabel="Copiar contraseña temporal"
            data-testid="alta-copiar-password"
          />
        </div>
      </div>

      {/* Persistencia parcial (G12): la cuenta existe, pero algunos datos no se guardaron */}
      {advertencias.length > 0 && (
        <Alert
          variant="warning"
          data-testid="alta-alumno-advertencias"
          icon={<AlertTriangle className="s-ic s-ic-16" aria-hidden="true" />}
          className="w-full text-left"
        >
          <p className="s-t-strong">La cuenta se creó, pero quedaron datos sin guardar:</p>
          <ul className="list-disc space-y-1 pl-4">
            {advertencias.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
          <p>Podés completarlos desde la ficha del alumno.</p>
        </Alert>
      )}

      {/* Resumen de Actividades Configuradas */}
      {alta.actividades && alta.actividades.length > 0 && (
        <div className="s-bloque grid gap-2" data-testid="alta-success-actividades">
          <p className="s-t-label text-subtle-foreground">Actividades habilitadas</p>
          <div className="flex flex-wrap gap-2">
            {alta.actividades.map((a) => (
              <Chip
                key={a.actividad}
                variant="neutral"
                icon={
                  a.actividad === "FUNCIONAL" ? (
                    <Dumbbell className="s-ic s-ic-16" aria-hidden="true" />
                  ) : a.actividad === "BOXEO" ? (
                    <Flame className="s-ic s-ic-16" aria-hidden="true" />
                  ) : (
                    <Smartphone className="s-ic s-ic-16" aria-hidden="true" />
                  )
                }
              >
                {a.actividad === "FUNCIONAL"
                  ? "Funcional"
                  : a.actividad === "BOXEO"
                  ? "Boxeo"
                  : "Rutina online"}
                {" · "}
                {detalleFrecuenciaActividad(a, "x/sem")}
              </Chip>
            ))}
          </div>
        </div>
      )}

      {/* Resumen de Clases Fijas Asignadas */}
      {alta.clases_fijas && alta.clases_fijas.length > 0 && (
        <div className="s-bloque grid gap-2" data-testid="alta-success-clases-fijas">
          <p className="s-t-label text-subtle-foreground">Clases fijas vinculadas</p>
          <div className="flex flex-wrap gap-2">
            {alta.clases_fijas.map((cf) => (
              <Chip key={cf.id} variant="neutral">
                {cf.dia_nombre} {cf.hora_inicio} hs · {cf.actividad === "FUNCIONAL" ? "Funcional" : "Boxeo"}
              </Chip>
            ))}
          </div>
        </div>
      )}

      {/* Resumen de Cobro Inicial (GOZS-351) */}
      {alta.cobro_inicial && (
        <div className="s-bloque grid gap-2" data-testid="alta-success-cobro">
          <p className="s-t-label text-subtle-foreground">Cobro inicial registrado</p>
          <div className="flex items-center justify-between gap-2">
            <p className="s-t-num-lg text-foreground">
              {formatearDinero(alta.cobro_inicial.monto)}
              <span className="s-t-sec text-muted-foreground">
                {" "}· {alta.cobro_inicial.medio_pago === "EFECTIVO" ? "Efectivo" : "Transferencia"}
              </span>
            </p>
            <CuotaBadge
              estado={estadoDeCobro(alta.cobro_inicial.pagado, false)}
              icon={
                alta.cobro_inicial.pagado ? (
                  <Check className="s-ic s-ic-16" aria-hidden="true" />
                ) : (
                  <Timer className="s-ic s-ic-16" aria-hidden="true" />
                )
              }
            />
          </div>
          {alta.cobro_inicial.nota && (
            <p className="s-t-sec text-muted-foreground">
              &quot;{alta.cobro_inicial.nota}&quot;
            </p>
          )}
        </div>
      )}

      {children}
    </div>
  );
}
