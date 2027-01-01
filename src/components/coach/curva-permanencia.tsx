"use client";

import * as React from "react";
import { StudioSelect } from "@/components/coach/glass";
import { ErrorSeccion } from "@/components/coach/error-seccion";
import { usePermanenciaCohortes } from "@/components/coach/use-permanencia-cohortes";
import { EmptyState } from "@/components/ui/empty-state";
import { CloudOff } from "@/components/ui/icons";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ETIQUETAS_ACTIVIDAD, type FiltroActividad } from "@/lib/alumno-actividades";
import {
  calcularCurva,
  cohortePorDefecto,
  mesEnFrase,
  mesSiguiente,
  opcionesCohorte,
  pasoMasCercano,
  textoSinAltas,
  textosCurva,
  type CurvaCalculada,
  type TextosCurva,
} from "@/lib/permanencia-cohorte";
import { ERROR_PERMANENCIA } from "@/services/permanencia-service";

export interface CurvaPermanenciaProps {
  /** Coach de la sesión: clave de la última lectura guardada. */
  userId: string | null;
  /** Filtro de actividad de la página. La tarjeta lo obedece: no trae un segundo filtro. */
  actividad: FiltroActividad;
  /** Con datos reales. Sin ellos la tarjeta no se dibuja: no hay cohortes de muestra. */
  activa: boolean;
  sinConexion: boolean;
}

/** Posición horizontal en % que nunca saca al rótulo de la tarjeta: en 0 % apoya a la izquierda y en 100 %, a la derecha. */
const enX = (x: number) => ({ "--s-curva-x": `${x}%` }) as React.CSSProperties;
const enPunto = (x: number, y: number) => ({ left: `${x}%`, top: `${y}%` }) as React.CSSProperties;

/**
 * Métricas · «Alumnos que siguen» (K43): de las altas de un mes, cuántas siguen al cierre de cada uno de los
 * 6 meses siguientes. La línea va en gris mientras baja y en tinta desde el mes en que deja de perder
 * alumnos; ese mes también está escrito en la frase, así que nada depende del color.
 *
 * Los números, los trazos y los textos salen de `@/lib/permanencia-cohorte` (funciones puras): acá no se
 * calcula. El gráfico no lleva texto adentro del SVG, así el texto no se achica con la tarjeta.
 */
export function CurvaPermanencia({ userId, actividad, activa, sinConexion }: CurvaPermanenciaProps) {
  const lectura = usePermanenciaCohortes({ userId, actividad, activa, sinConexion });
  const [elegida, setElegida] = React.useState<string | null>(null);
  const idTitulo = React.useId();
  if (!activa) return null;

  const cohortes = lectura.cohortes;
  const porDefecto = cohortes ? cohortePorDefecto(cohortes) : null;
  const cohorte =
    cohortes?.find((c) => c.cohorte === elegida) ?? cohortes?.find((c) => c.cohorte === porDefecto) ?? null;
  const curva = cohorte ? calcularCurva(cohorte) : null;
  const textos = cohorte && curva ? textosCurva(cohorte, curva, actividad) : null;
  const sinNingunaAlta = cohortes !== null && cohortes.every((c) => (c.conteos[0] ?? 0) === 0);

  return (
    <section className="s-card" aria-labelledby={idTitulo} data-testid="curva-permanencia">
      <div className="s-isla-cab">
        <div className="s-isla-cab__tit flex min-w-0 flex-wrap items-baseline gap-2">
          <h2 className="s-t-bs" id={idTitulo}>
            Alumnos que siguen
          </h2>
          {textos && !sinNingunaAlta ? (
            <span className="s-t-sec" data-testid="curva-permanencia-subtitulo">
              {textos.subtitulo}
            </span>
          ) : null}
        </div>
        {cohortes && cohorte && !sinNingunaAlta ? (
          <StudioSelect
            aria-label="Mes de alta"
            size="sm"
            value={cohorte.cohorte}
            onValueChange={setElegida}
            options={opcionesCohorte(cohortes)}
            data-testid="curva-permanencia-cohorte"
          />
        ) : null}
      </div>
      <div className="s-isla-cuerpo s-curva__cuerpo">
        {cohortes === null ? (
          <SinLectura error={lectura.error} pidiendo={lectura.pidiendo} sinConexion={sinConexion} onReintentar={lectura.reintentar} />
        ) : (
          <>
            {lectura.error ? (
              <ErrorSeccion
                titulo="No pudimos actualizar los alumnos que siguen."
                detalle="Se muestra la última lectura."
                onReintentar={lectura.reintentar}
                reintentando={lectura.pidiendo}
                data-testid="curva-permanencia-error-aviso"
              />
            ) : null}
            {sinConexion ? (
              <p className="s-t-sec s-curva__nota" data-testid="curva-permanencia-ultima-lectura">
                Sin conexión: se muestra la última lectura.
              </p>
            ) : null}
            {sinNingunaAlta || !cohorte || !curva || !textos ? (
              <EmptyState
                size="compact"
                title="Todavía no hay altas para seguir"
                description={
                  actividad === "TODAS"
                    ? "No hay altas en los últimos 12 meses cerrados. Las de este mes aparecen cuando el mes termine."
                    : `No hay altas de ${ETIQUETAS_ACTIVIDAD[actividad]} en los últimos 12 meses cerrados. Probá con otra actividad.`
                }
                data-testid="curva-permanencia-sin-altas"
              />
            ) : curva.altas === 0 ? (
              <EmptyState
                size="compact"
                title={textoSinAltas(cohorte.cohorte, actividad)}
                description="Elegí otro mes de alta para ver cuántos alumnos siguen."
                data-testid="curva-permanencia-vacia"
              />
            ) : curva.mesesCumplidos === 0 ? (
              <EmptyState
                size="compact"
                title="Todavía no cerró el primer mes"
                description={`Las altas de ${mesEnFrase(cohorte.cohorte)} se empiezan a seguir cuando termine ${mesEnFrase(mesSiguiente(cohorte.cohorte))}.`}
                data-testid="curva-permanencia-sin-meses"
              />
            ) : (
              <Grafico key={`${cohorte.cohorte}|${actividad}`} curva={curva} textos={textos} />
            )}
          </>
        )}
      </div>
    </section>
  );
}

function SinLectura({
  error,
  pidiendo,
  sinConexion,
  onReintentar,
}: {
  error: boolean;
  pidiendo: boolean;
  sinConexion: boolean;
  onReintentar: () => void;
}) {
  if (error) {
    return (
      <ErrorSeccion
        forma="bloque"
        titulo={ERROR_PERMANENCIA}
        onReintentar={onReintentar}
        reintentando={pidiendo}
        data-testid="curva-permanencia-error"
        testIdReintentar="curva-permanencia-reintentar"
      />
    );
  }
  if (sinConexion) {
    return (
      <EmptyState
        size="compact"
        icon={<CloudOff className="s-ic s-ic-24" aria-hidden="true" />}
        title="Sin conexión"
        description="Los alumnos que siguen se cargan cuando vuelva la conexión."
        data-testid="curva-permanencia-sin-conexion"
      />
    );
  }
  return (
    <div className="s-curva__carga" role="status" aria-label="Cargando alumnos que siguen" data-testid="curva-permanencia-cargando">
      <Skeleton shape="metric" />
      <Skeleton shape="text" className="w-64 max-w-full" />
      <Skeleton className="h-44 w-full" />
    </div>
  );
}

/** El titular, el gráfico con su lectura, la tabla alternativa y la nota de una cohorte con meses cerrados. */
function Grafico({ curva, textos }: { curva: CurvaCalculada; textos: TextosCurva }) {
  // Paso que se está leyendo (mouse, dedo o flechas); `null` = ninguno.
  const [paso, setPaso] = React.useState<number | null>(null);
  const ultimo = curva.puntos.length - 1;
  const inicio = curva.puntos[0]!;
  const fin = curva.puntos[ultimo]!;
  const quiebre = curva.firme ? curva.puntos[curva.corte]! : null;
  const leido = paso === null ? null : (curva.puntos[Math.min(paso, ultimo)] ?? null);

  const alApuntar = (e: React.PointerEvent<HTMLDivElement>) => {
    const caja = e.currentTarget.getBoundingClientRect();
    if (caja.width <= 0) return;
    setPaso(pasoMasCercano((e.clientX - caja.left) / caja.width, ultimo));
  };
  const alTeclear = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const actual = leido?.paso ?? ultimo;
    let nuevo: number;
    if (e.key === "ArrowLeft" || e.key === "ArrowDown") nuevo = Math.max(0, actual - 1);
    else if (e.key === "ArrowRight" || e.key === "ArrowUp") nuevo = Math.min(ultimo, actual + 1);
    else if (e.key === "Home") nuevo = 0;
    else if (e.key === "End") nuevo = ultimo;
    else if (e.key === "Escape") {
      setPaso(null);
      return;
    } else return;
    e.preventDefault();
    setPaso(nuevo);
  };

  return (
    <>
      <div className="s-curva__titular">
        <p>
          <span className="s-t-metric-lg" data-testid="curva-permanencia-cifra">
            {textos.cifra}
          </span>{" "}
          <span className="s-curva__detalle" data-testid="curva-permanencia-detalle">
            {textos.detalle}
          </span>
        </p>
        <p className="s-t-body" aria-live="polite" data-testid="curva-permanencia-frase">
          {textos.frase}
        </p>
      </div>

      <div className="s-curva__lienzo">
        {quiebre && textos.rotuloCorte ? (
          <span className="s-chip s-curva__etq" style={enX(quiebre.x)} aria-hidden="true" data-testid="curva-permanencia-corte">
            {textos.rotuloCorte}
          </span>
        ) : null}
        {leido ? (
          <span className="s-curva__lectura" style={enX(leido.x)} aria-hidden="true" data-testid="curva-permanencia-lectura">
            {leido.lectura}
          </span>
        ) : null}
        <div className="s-curva__plano">
          {curva.completa ? null : (
            <span className="s-curva__pendiente" style={{ left: `${fin.x}%` }} aria-hidden="true" data-testid="curva-permanencia-pendiente" />
          )}
          <svg
            className="s-curva__graf"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            role="img"
            aria-label={textos.resumen}
            data-testid="curva-permanencia-grafico"
          >
            {curva.areaBaja ? <path className="s-curva__area-baja" d={curva.areaBaja} /> : null}
            {curva.areaFirme ? <path className="s-curva__area-firme" d={curva.areaFirme} /> : null}
            {quiebre ? <line className="s-curva__corte" x1={quiebre.x} y1={0} x2={quiebre.x} y2={100} /> : null}
            {curva.lineaBaja ? <path className="s-curva__linea-baja" d={curva.lineaBaja} /> : null}
            {curva.lineaFirme ? <path className="s-curva__linea-firme" d={curva.lineaFirme} /> : null}
          </svg>
          <span className="s-curva__valor s-curva__valor--inicio" style={enPunto(inicio.x, inicio.y)} aria-hidden="true">
            {textos.valorInicio}
          </span>
          <span className="s-curva__valor s-curva__valor--fin" style={enPunto(fin.x, fin.y)} aria-hidden="true">
            {textos.valorFin}
          </span>
          {quiebre ? <span className="s-curva__punto s-curva__punto--quiebre" style={enPunto(quiebre.x, quiebre.y)} aria-hidden="true" /> : null}
          <span className="s-curva__punto s-curva__punto--fin" style={enPunto(fin.x, fin.y)} aria-hidden="true" />
          {leido ? <span className="s-curva__punto s-curva__punto--lee" style={enPunto(leido.x, leido.y)} aria-hidden="true" /> : null}
          <div
            className="s-curva__pista"
            role="slider"
            tabIndex={0}
            aria-label="Recorrer la curva mes a mes"
            aria-orientation="horizontal"
            aria-valuemin={0}
            aria-valuemax={ultimo}
            aria-valuenow={leido?.paso ?? ultimo}
            aria-valuetext={(leido ?? fin).lectura}
            onPointerDown={alApuntar}
            onPointerMove={alApuntar}
            onPointerLeave={(e) => {
              // El dedo deja la lectura a la vista al levantarse; el mouse la suelta al salir.
              if (e.pointerType !== "touch" && e.pointerType !== "pen") setPaso(null);
            }}
            onFocus={() => setPaso((p) => p ?? ultimo)}
            onBlur={() => setPaso(null)}
            onKeyDown={alTeclear}
            data-testid="curva-permanencia-pista"
          />
        </div>
        <div className="s-curva__eje" aria-hidden="true">
          <span className="s-t-sec">Alta</span>
          <span className="s-t-sec">Mes 3</span>
          <span className="s-t-sec">Mes 6</span>
        </div>
      </div>

      <div className="s-sr">
        <Table data-testid="curva-permanencia-tabla">
          <TableCaption>{textos.tituloTabla}</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">Mes</TableHead>
              <TableHead scope="col">Siguen</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {textos.tabla.map((fila) => (
              <TableRow key={fila.rotulo}>
                <TableHead scope="row">{fila.rotulo}</TableHead>
                <TableCell>{fila.texto}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <p className="s-t-sec s-curva__nota" data-testid="curva-permanencia-nota">
        {textos.nota}
      </p>
    </>
  );
}
