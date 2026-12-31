"use client";

import * as React from "react";
import { CargarMas } from "@/components/coach/cargar-mas";
import { ErrorSeccion } from "@/components/coach/error-seccion";
import { useEsMovil } from "@/components/coach/glass/studio-button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { CloudOff } from "@/components/ui/icons";
import { Skeleton } from "@/components/ui/skeleton";
import { FilterBar } from "@/components/ui/toolbar";
import {
  filasPendientes,
  pendientesCompletas,
  personas,
  zonaMasRepetida,
  type AlcanceSalud,
  type PaginaMatrizSalud,
} from "@/lib/metricas-salud";
import { zonaCuerpo } from "@/lib/zonas-cuerpo";
import { DetalleZonas } from "./detalle-zonas";
import { ListaZonasMovil } from "./lista-zonas-movil";
import { LeyendaZonas } from "./marca-zona";
import { MatrizZonas } from "./matriz-zonas";
import { useMatrizSalud } from "./use-matriz-salud";

export interface MetricasSaludCardProps {
  /** Usuario de la sesión: lo leído queda atado a él. */
  userId: string | null;
  /** Sin conexión (el mismo dato que usa el resto de Métricas). */
  sinConexion?: boolean;
  /** Abre la ficha del alumno. Sin ella no hay botón «Ver ficha». */
  onVerFicha?: (alumnoId: string) => void;
  /** Fuerza la variante (para pruebas y la galería). Sin definir, la decide el ancho: celular bajo 768 px. */
  celular?: boolean;
  className?: string;
}

type Filtro = "todos" | "pendientes";

const ALCANCE: Readonly<Record<AlcanceSalud, string>> = {
  ORGANIZACION: "Toda la organización",
  ASIGNADOS: "Tus alumnos asignados",
};

/**
 * Métricas · «Lesiones y molestias»: cruza, por alumno y zona del cuerpo, lo declarado en el cuestionario
 * inicial con el dolor activo.
 *
 * - Quién aparece lo decide la base (`metricas_salud_matriz`): el head coach ve su organización y el coach,
 *   sus asignados. Quien no aceptó los datos de salud no aparece: solo cuenta en «sin datos de salud».
 * - No muestra texto escrito por el alumno: zonas, grado y fechas. Tampoco en un `title`.
 * - Es de lectura: lleva a la ficha y desde acá no se marca nada como atendido.
 */
export function MetricasSaludCard({ userId, sinConexion = false, onVerFicha, celular, className }: MetricasSaludCardProps) {
  const tituloId = React.useId();
  const esAnchoCelular = useEsMovil();
  const enCelular = celular ?? esAnchoCelular;
  const { estado, reintentar, cargarMas, rutinas, pedirRutina } = useMatrizSalud(userId, sinConexion);
  const [filtro, setFiltro] = React.useState<Filtro>("todos");
  const [elegidaId, setElegidaId] = React.useState<string | null>(null);

  const pagina = estado.fase === "lista" ? estado.pagina : null;
  const visibles = pagina ? (filtro === "pendientes" ? filasPendientes(pagina.filas) : pagina.filas) : [];
  // La fila elegida es siempre una de las que se ven: al abrir, la primera (la más urgente).
  const elegida = visibles.find((f) => f.alumnoId === elegidaId) ?? visibles[0] ?? null;
  const idParaRutina = !enCelular && elegida ? elegida.alumnoId : null;

  // La rutina se pide solo para la fila elegida (una vez por alumno); en el celular, al abrir su detalle.
  React.useEffect(() => {
    if (idParaRutina) pedirRutina(idParaRutina);
  }, [idParaRutina, pedirRutina]);

  return (
    <Card role="region" aria-labelledby={tituloId} data-testid="metricas-salud" className={className ? `s-zonas ${className}` : "s-zonas"}>
      <div className="s-card__cab s-card__cab--pila border-b border-border">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h2 id={tituloId} className="s-t-bs m-0">
            Lesiones y molestias
          </h2>
          <span className="s-t-sec">
            Cuestionario inicial y dolor activo
            {pagina?.alcance ? ` · ${ALCANCE[pagina.alcance]}` : ""}
          </span>
        </div>
        {pagina && pagina.resumen.conAlgo > 0 ? <LeyendaZonas /> : null}
      </div>

      {estado.fase === "cargando" ? (
        <div className="s-zonas__cuerpo" role="status" aria-label="Cargando lesiones y molestias" data-testid="salud-cargando">
          <Skeleton shape="metric" />
          <Skeleton style={{ height: 160 }} />
          <Skeleton style={{ height: 88 }} />
        </div>
      ) : null}

      {estado.fase === "sin-conexion" ? (
        <EmptyState
          data-testid="salud-sin-conexion"
          icon={<CloudOff className="s-ic s-ic-24" aria-hidden="true" />}
          title="Sin conexión."
          description="Los datos de salud no se guardan en este dispositivo: se cargan cuando vuelva la conexión."
          bordered={false}
          size="compact"
        />
      ) : null}

      {estado.fase === "error" ? (
        <ErrorSeccion
          forma="bloque"
          titulo={estado.sinAcceso ? "No tenés acceso a esta vista." : "No pudimos cargar las lesiones y molestias."}
          detalle={estado.sinAcceso ? "La ven el head coach y cada coach con sus alumnos asignados." : undefined}
          onReintentar={estado.sinAcceso ? undefined : reintentar}
          data-testid="salud-error"
          testIdReintentar="salud-reintentar"
        />
      ) : null}

      {estado.fase === "lista" && pagina ? (
        <div className="s-zonas__cuerpo">
          {pagina.resumen.conAlgo > 0 ? <Titular pagina={pagina} /> : null}

          {sinConexion ? (
            <p className="s-zonas__aviso" data-testid="salud-desactualizado">
              <CloudOff className="s-ic s-ic-16" aria-hidden="true" />
              Sin conexión: esto es lo último que se leyó.
            </p>
          ) : null}

          {pagina.resumen.conAlgo === 0 ? (
            <SinNada pagina={pagina} />
          ) : (
            <>
              <FilterBar<Filtro>
                aria-label="Filtrar alumnos"
                data-testid="salud-filtro"
                value={filtro}
                onChange={setFiltro}
                options={[
                  { value: "todos", label: "Todos", count: pagina.resumen.conAlgo },
                  { value: "pendientes", label: "Dolor sin atender", count: pagina.resumen.conDolorPendiente },
                ]}
              />

              {visibles.length === 0 ? (
                <EmptyState
                  data-testid="salud-filtro-vacio"
                  title={pagina.resumen.conDolorPendiente === 0 ? "Nadie con dolor sin atender." : "Todavía no se leyó a quien tiene dolor sin atender."}
                  description={pagina.resumen.conDolorPendiente === 0 ? "Probá con «Todos»." : "Cargá más alumnos."}
                  bordered={false}
                  size="compact"
                />
              ) : enCelular ? (
                <ListaZonasMovil
                  filas={visibles}
                  ahora={estado.leidoEn}
                  rutinas={rutinas}
                  onPedirRutina={pedirRutina}
                  sinConexion={sinConexion}
                  onVerFicha={onVerFicha}
                />
              ) : (
                <>
                  <MatrizZonas
                    filas={visibles}
                    elegidaId={elegida?.alumnoId ?? null}
                    onElegir={setElegidaId}
                    completa={pagina.siguiente === null && filtro === "todos"}
                  />
                  {elegida ? (
                    <DetalleZonas
                      fila={elegida}
                      ahora={estado.leidoEn}
                      rutina={rutinas[elegida.alumnoId]}
                      sinConexion={sinConexion}
                      onReintentarRutina={() => pedirRutina(elegida.alumnoId)}
                      onVerFicha={onVerFicha}
                    />
                  ) : null}
                </>
              )}

              {estado.mas === "error" ? (
                <ErrorSeccion
                  titulo="No pudimos cargar más alumnos."
                  onReintentar={cargarMas}
                  data-testid="salud-error-mas"
                  testIdReintentar="salud-reintentar-mas"
                />
              ) : null}

              {pagina.siguiente !== null && !(filtro === "pendientes" && pendientesCompletas(pagina.filas, pagina.siguiente)) ? (
                <CargarMas
                  que="alumnos"
                  onCargar={cargarMas}
                  cargando={estado.mas === "cargando"}
                  deshabilitado={sinConexion}
                  mostrando={
                    filtro === "pendientes"
                      ? { visibles: visibles.length, total: pagina.resumen.conDolorPendiente }
                      : { visibles: pagina.filas.length, total: pagina.resumen.conAlgo }
                  }
                  className="s-zonas__pie"
                  data-testid="salud-cargar-mas"
                  testIdBoton="salud-cargar-mas-boton"
                />
              ) : null}
            </>
          )}
        </div>
      ) : null}
    </Card>
  );
}

/** Cuántos tienen algo, sobre cuántos hay datos. Las cifras salen de la base, no de las filas a la vista. */
function Titular({ pagina }: { pagina: PaginaMatrizSalud }) {
  const { resumen, filas, siguiente } = pagina;
  const repetida = siguiente === null ? zonaMasRepetida(filas) : null;
  return (
    <div className="s-zonas__titular" data-testid="salud-titular">
      <p>
        <span className="s-t-metric-lg">{resumen.conAlgo}</span>{" "}
        <span className="s-zonas__bajada">
          de {personas(resumen.conDatosSalud)} con datos de salud {resumen.conAlgo === 1 ? "declaró" : "declararon"} una lesión o{" "}
          {resumen.conAlgo === 1 ? "tiene" : "tienen"} dolor activo
        </span>
      </p>
      <p className="s-t-body">
        {resumen.conDolorActivo === 0
          ? "Nadie con dolor activo."
          : `${personas(resumen.conDolorActivo)} con dolor activo, ${resumen.conDolorPendiente} sin atender.`}
        {repetida && repetida.alumnos > 1 ? ` La zona que más se repite: ${zonaCuerpo(repetida.zona).nombre.toLowerCase()}, ${personas(repetida.alumnos)}.` : ""}
      </p>
      {resumen.sinDatosSalud > 0 ? (
        <p className="s-t-sec" data-testid="salud-sin-datos">
          {personas(resumen.sinDatosSalud)} sin datos de salud.
        </p>
      ) : null}
    </div>
  );
}

/** Nadie con nada: se dice por qué, sin nombrar a nadie. */
function SinNada({ pagina }: { pagina: PaginaMatrizSalud }) {
  const { alumnos, conDatosSalud, sinDatosSalud } = pagina.resumen;
  if (alumnos === 0) {
    return (
      <EmptyState
        data-testid="salud-vacio"
        title="Sin alumnos para mostrar."
        description={
          pagina.alcance === "ASIGNADOS"
            ? "Cuando tengas alumnos asignados, vas a ver acá sus lesiones declaradas y su dolor activo."
            : "Cuando haya alumnos activos, vas a ver acá sus lesiones declaradas y su dolor activo."
        }
        bordered={false}
        size="compact"
      />
    );
  }
  if (conDatosSalud === 0) {
    return (
      <EmptyState
        data-testid="salud-vacio"
        title="Ningún alumno con datos de salud."
        description="Los datos de salud son voluntarios: aparecen acá cuando el alumno los acepta en su app."
        bordered={false}
        size="compact"
      />
    );
  }
  return (
    <EmptyState
      data-testid="salud-vacio"
      title="Nadie declaró lesiones ni tiene dolor activo."
      description={
        `De ${personas(conDatosSalud)} con datos de salud, ninguno declaró una lesión ni tiene dolor activo.` +
        (sinDatosSalud > 0 ? ` ${personas(sinDatosSalud)} sin datos de salud.` : "")
      }
      bordered={false}
      size="compact"
    />
  );
}
