"use client";

import * as React from "react";
import { CloudOff, Check, ChevronRight } from "@/components/ui/icons-iniciales";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { StudioButton } from "@/components/coach/glass";
import { horaLocal } from "@/lib/clases";
import { mesAnio, mesCortoAr } from "@/lib/fechas-ar";
import { iniciales } from "@/lib/formato";
import {
  armarPendientes,
  type AlumnoPendiente,
  type CuotaPendiente,
  type MolestiaPendiente,
  type Pendiente,
  type TipoPendiente,
} from "@/lib/pendientes-hoy";
import {
  armarFichasInicio,
  avanceCobroMes,
  contarAlumnosPendientes,
  FICHAS_INICIO,
  formatearAlDia,
  formatearConteoFicha,
  formatearDineroInicio,
  motivosPorAlumno,
  ROTULO_FICHA,
  textoConteoLista,
  textoVerTodos,
  type AlumnoFicha,
  type FichaInicio,
} from "@/lib/inicio-fichas";
import { FranjaCuotas, type CuotasPorEstado } from "./franja-cuotas";

/** Filas a la vista antes de «Ver todos». */
const FILAS = 4;

export interface CobroHojaInicio {
  id: string;
  alumnoId: string;
  alumnoNombre: string;
  monto: number;
  /** ISO: vencimiento (por cobrar) o fecha de pago (cobrado). */
  fecha: string | null;
  vencida?: boolean;
}

export interface InicioMovilProps {
  /** Todavía no hay datos de la primera carga: esqueleto con la forma del contenido. */
  cargando: boolean;
  enLinea: boolean;
  molestias: MolestiaPendiente[];
  cuotas: CuotaPendiente[];
  sinRutina: AlumnoPendiente[];
  sinEntrenar: AlumnoPendiente[];
  alDia: AlumnoFicha[];
  /** Base del porcentaje («Al día» y conteos desde 1.000). */
  activos: number;
  /** Cuenta del servidor cuando el directorio no terminó de leerse. */
  totalesServidor?: Partial<Record<FichaInicio, number>>;
  veCuotas: boolean;
  /** null: sin permiso de montos (no hay bloque de dinero). */
  cobrado: number | null;
  porCobrar: number | null;
  cobrosPorCobrar: CobroHojaInicio[];
  cobrosCobrados: CobroHojaInicio[];
  /** GOZS-1848: alumnos por estado de cuota para la franja «Cuotas». Sin dato o sin permiso, no hay franja. */
  cuotasPorEstado?: CuotasPorEstado;
  onSelectAlumno: (alumnoId: string) => void;
  onRenovar: (alumnoId: string) => void;
  onAsignarRutina: (alumnoId: string) => void;
  onEscribirle: (alumnoId: string) => void;
  onVerAlumnos: () => void;
  /** GOZS-1887: alumnos para revisar, para el saludo de Inicio («N pendientes»). Se informa con los datos cargados. */
  onTotalPendientes?: (total: number) => void;
}

const ACCION: Readonly<Record<TipoPendiente, string>> = {
  dolor: "Ver ficha",
  cuota: "Renovar",
  sin_rutina: "Asignar",
  sin_entrenar: "Escribir",
};

/** La acción de la fila escribe algo (cobro, rutina, mensaje): sin conexión queda inerte. */
const ESCRIBE: Readonly<Record<TipoPendiente, boolean>> = {
  dolor: false,
  cuota: true,
  sin_rutina: true,
  sin_entrenar: true,
};

/** Motivo de la fila («Vencida», «Sin entrenar · 9 días»). */
function motivo(p: Pendiente): string {
  if (p.tipo === "cuota") return "Vencida";
  if (p.tipo === "sin_rutina") return "Sin rutina";
  if (p.tipo === "sin_entrenar")
    return typeof p.dias === "number" ? `Sin entrenar · ${p.dias} ${p.dias === 1 ? "día" : "días"}` : "Nunca entrenó";
  return p.insignia;
}

/** «+1» junto al motivo más grave cuando el alumno tiene otros; para el lector, «y un motivo más». */
function OtrosMotivos({ cantidad }: { cantidad: number }) {
  if (cantidad <= 0) return null;
  return (
    <>
      <span className="s-inicio-mas" aria-hidden="true" data-testid="inicio-fila-mas">
        +{cantidad}
      </span>
      <span className="sr-only">{cantidad === 1 ? ", y un motivo más" : `, y ${cantidad} motivos más`}</span>
    </>
  );
}

function Avatar({ nombre }: { nombre: string }) {
  return (
    <span className="s-inicio-fila__avatar" aria-hidden="true">
      {iniciales(nombre).slice(0, 1)}
    </span>
  );
}

/** Barra de avance del cobro (héroe y hoja de Cobrado). */
function BarraCobro({ fraccion }: { fraccion: number }) {
  return (
    <span className="s-inicio-barra" aria-hidden="true">
      <span style={{ inlineSize: `${Math.round(fraccion * 100)}%` }} />
    </span>
  );
}

/** Hora de los datos a la vista: la de la última vez que cambiaron con conexión. */
function useHoraDatos(datos: unknown, enLinea: boolean): string {
  const [hora, setHora] = React.useState(() => horaLocal(new Date().toISOString()));
  React.useEffect(() => {
    if (enLinea) setHora(horaLocal(new Date().toISOString()));
  }, [datos, enLinea]);
  return hora;
}

type FilaLista = Pendiente | (AlumnoFicha & { tipo: "al_dia" });

/**
 * GOZS-1746 · Inicio en el celular, disposición de la imagen de Gabriel (GOZS-1744: `lamina7` y `lamina8`).
 * La cabecera del armazón queda solo con G, 💡 y 🔍. Debajo: el cobrado del mes como héroe (abre la hoja de
 * Cobrado), una sola barra con las 4 fichas-filtro (Vencida, Sin rutina, Sin entrenar y Al día en %) y
 * «Para hoy» con hasta 4 filas. La ficha activa solo se ilumina: tocarla otra vez quita el filtro. Sin
 * lista de alumnos ni alta (viven en la pestaña Alumnos).
 */
export function InicioMovil(props: InicioMovilProps) {
  const {
    cargando,
    enLinea,
    molestias,
    cuotas,
    sinRutina,
    sinEntrenar,
    alDia,
    activos,
    totalesServidor,
    veCuotas,
    cobrado,
    porCobrar,
    cobrosPorCobrar,
    cobrosCobrados,
    cuotasPorEstado,
    onSelectAlumno,
    onRenovar,
    onAsignarRutina,
    onEscribirle,
    onVerAlumnos,
    onTotalPendientes,
  } = props;

  const pendientes = React.useMemo(
    () => armarPendientes({ molestias, cuotas: veCuotas ? cuotas : [], sinRutina, sinEntrenar }),
    [molestias, cuotas, veCuotas, sinRutina, sinEntrenar],
  );
  const fichas = React.useMemo(
    () => armarFichasInicio(pendientes, veCuotas ? alDia : [], totalesServidor),
    [pendientes, alDia, veCuotas, totalesServidor],
  );
  const motivos = React.useMemo(() => motivosPorAlumno(pendientes), [pendientes]);
  const alumnosPendientes = contarAlumnosPendientes(pendientes, fichas.conteo);
  React.useEffect(() => {
    if (!cargando) onTotalPendientes?.(alumnosPendientes);
  }, [cargando, alumnosPendientes, onTotalPendientes]);

  const [activa, setActiva] = React.useState<FichaInicio | null>(null);
  const [abierta, setAbierta] = React.useState(false);
  const [hojaCobrado, setHojaCobrado] = React.useState(false);
  const horaDatos = useHoraDatos(fichas, enLinea);

  const mes = mesCortoAr();
  const mesLargo = (mesAnio(new Date()).split(" ")[0] ?? mes).toLowerCase();
  const total = (cobrado ?? 0) + (porCobrar ?? 0);

  if (cargando) {
    return (
      <div className="s-inicio-movil" data-testid="inicio-movil" aria-busy="true">
        <div className="s-inicio-dinero s-inicio-dinero--esqueleto" aria-hidden="true">
          <span className="s-inicio-esqueleto s-inicio-esqueleto--rotulo" />
          <span className="s-inicio-esqueleto s-inicio-esqueleto--monto" />
          <span className="s-inicio-esqueleto s-inicio-esqueleto--barra" />
          <span className="s-inicio-esqueleto s-inicio-esqueleto--barra" />
        </div>
        <span className="s-inicio-esqueleto s-inicio-esqueleto--fichas" aria-hidden="true" />
        <span className="s-inicio-esqueleto s-inicio-esqueleto--titulo" aria-hidden="true" />
        <div className="s-inicio-lista" role="status" data-testid="inicio-movil-cargando">
          {Array.from({ length: FILAS }, (_, i) => (
            <span key={i} className="s-inicio-fila s-inicio-fila--esqueleto" aria-hidden="true">
              <span className="s-inicio-fila__avatar s-inicio-esqueleto" />
              <span className="s-inicio-fila__textos">
                <span className="s-inicio-esqueleto s-inicio-esqueleto--linea" />
                <span className="s-inicio-esqueleto s-inicio-esqueleto--corta" />
              </span>
              <span className="s-inicio-esqueleto s-inicio-esqueleto--boton" />
            </span>
          ))}
          <span className="sr-only">Cargando Inicio…</span>
        </div>
        {veCuotas ? (
          <span className="s-inicio-esqueleto s-inicio-esqueleto--cuotas" aria-hidden="true" data-testid="inicio-cuotas-cargando" />
        ) : null}
      </div>
    );
  }

  const vacio = pendientes.todo.length === 0;
  const filasActivas: FilaLista[] =
    activa === null
      ? pendientes.todo
      : activa === "al_dia"
        ? fichas.filas.al_dia.map((a) => ({ ...a, tipo: "al_dia" as const }))
        : fichas.filas[activa];
  const visibles = abierta ? filasActivas : filasActivas.slice(0, FILAS);
  const hayMas = filasActivas.length > FILAS;
  const totalLista = Math.max(filasActivas.length, activa === null ? alumnosPendientes : fichas.conteo[activa]);
  const conteoLista = textoConteoLista(totalLista);
  const tituloLista = activa ? ROTULO_FICHA[activa] : "Para hoy";

  const alTocar: Record<TipoPendiente, (id: string) => void> = {
    dolor: onSelectAlumno,
    cuota: onRenovar,
    sin_rutina: onAsignarRutina,
    sin_entrenar: onEscribirle,
  };
  const elegir = (f: FichaInicio) => {
    setActiva((previa) => (previa === f ? null : f));
    setAbierta(false);
  };

  const avance = avanceCobroMes(cobrado ?? 0, porCobrar ?? 0);
  const falta = porCobrar && porCobrar > 0 ? `faltan ${formatearDineroInicio(porCobrar)}` : "nada por cobrar";

  return (
    <div
      className="s-inicio-movil"
      data-testid="inicio-movil"
      data-inicio-vacio={vacio ? "" : undefined}
      data-sin-conexion={enLinea ? undefined : ""}
    >
      {!enLinea && (
        <div role="status" className="s-inicio-offline" data-testid="inicio-movil-offline">
          <CloudOff className="s-ic s-ic-20" aria-hidden="true" />
          <span>Sin conexión · datos de las {horaDatos}</span>
        </div>
      )}

      {cobrado !== null ? (
        <StudioButton
          plano
          variant="ghost"
          className="s-inicio-dinero"
          data-testid="inicio-dinero"
          aria-label={`Cobrado en ${mesLargo}: ${formatearDineroInicio(cobrado)}, ${avance.porcentaje} del mes, ${falta}. Ver por cobrar y cobrado`}
          onClick={() => setHojaCobrado(true)}
        >
          <span className="s-inicio-dinero__rotulo">Cobrado en {mesLargo}</span>
          <span className="s-inicio-dinero__monto s-t-num" data-testid="inicio-dinero-monto">
            {formatearDineroInicio(cobrado)}
          </span>
          <BarraCobro fraccion={avance.fraccion} />
          <span className="s-inicio-dinero__pie">
            <span data-testid="inicio-dinero-avance">{avance.porcentaje} del mes</span>
            <span data-testid="inicio-dinero-falta">{falta}</span>
          </span>
        </StudioButton>
      ) : null}

      <div className="s-inicio-fichas" role="group" aria-label="Filtrar por motivo" data-testid="inicio-fichas">
        {FICHAS_INICIO.filter((f) => veCuotas || (f !== "cuota" && f !== "al_dia")).map((f) => {
          const presionada = activa === f;
          const conteo = fichas.conteo[f];
          const valor = f === "al_dia" ? formatearAlDia(conteo, activos) : formatearConteoFicha(conteo, activos);
          return (
            <StudioButton
              plano
              key={f}
              variant="ghost"
              className="s-inicio-ficha"
              aria-pressed={presionada}
              data-testid={`inicio-ficha-${f}`}
              data-conteo={conteo}
              data-tono={f}
              aria-label={`${ROTULO_FICHA[f]}: ${valor}${presionada ? ". Tocá de nuevo para quitar el filtro" : ""}`}
              onClick={() => elegir(f)}
            >
              <span className="s-inicio-ficha__valor s-t-num">{valor}</span>
              <span className="s-inicio-ficha__rotulo">{ROTULO_FICHA[f]}</span>
            </StudioButton>
          );
        })}
      </div>

      {vacio && activa === null ? (
        <section className="s-inicio-vacio" data-testid="inicio-movil-vacio" aria-label="Para hoy">
          <span className="s-inicio-vacio__icono" aria-hidden="true">
            <Check className="s-ic s-ic-24" />
          </span>
          <h2 className="s-inicio-vacio__titulo">Todo al día</h2>
          <p className="s-inicio-vacio__texto">Nadie necesita nada hoy. Buen momento para armar rutinas.</p>
          <StudioButton plano variant="secondary" className="s-inicio-vacio__boton" onClick={onVerAlumnos}>
            Ver alumnos
          </StudioButton>
        </section>
      ) : (
        <section className="s-inicio-para-hoy" aria-labelledby="inicio-titulo">
          <div className="s-inicio-encabezado">
            <h2 className="s-inicio-titulo" id="inicio-titulo" data-testid="inicio-titulo">
              {tituloLista}
            </h2>
            {conteoLista ? (
              <span className="s-inicio-encabezado__conteo" data-testid="inicio-titulo-conteo">
                {conteoLista}
              </span>
            ) : null}
          </div>
          <ul className="s-inicio-lista" data-testid="inicio-movil-lista" aria-label={tituloLista}>
            {visibles.map((fila, i) => {
              if (fila.tipo === "al_dia") {
                return (
                  <li key={`al_dia-${fila.alumnoId}`} className="s-inicio-fila" data-testid="inicio-fila-al_dia">
                    <StudioButton plano variant="ghost" className="s-inicio-fila__persona" onClick={() => onSelectAlumno(fila.alumnoId)}>
                      <Avatar nombre={fila.alumnoNombre} />
                      <span className="s-inicio-fila__textos">
                        <span className="s-inicio-fila__nombre">{fila.alumnoNombre}</span>
                        <span className="s-inicio-insignia" data-tipo="al_dia">
                          Cuota al día
                        </span>
                      </span>
                    </StudioButton>
                    <StudioButton
                      plano
                      variant="secondary"
                      className="s-inicio-fila__accion"
                      data-testid="inicio-accion-al_dia"
                      aria-label={`Ver: ${fila.alumnoNombre}`}
                      onClick={() => onSelectAlumno(fila.alumnoId)}
                    >
                      Ver
                    </StudioButton>
                  </li>
                );
              }
              const accion = ACCION[fila.tipo];
              const inerte = !enLinea && ESCRIBE[fila.tipo];
              const otros = (motivos.get(fila.alumnoId) ?? []).filter((t) => t !== fila.tipo).length;
              const principal = i === 0;
              return (
                <li
                  key={fila.clave}
                  className="s-inicio-fila"
                  data-testid={`inicio-fila-${fila.tipo}`}
                  data-principal={principal ? "" : undefined}
                >
                  <StudioButton plano variant="ghost" className="s-inicio-fila__persona" onClick={() => onSelectAlumno(fila.alumnoId)}>
                    <Avatar nombre={fila.alumnoNombre} />
                    <span className="s-inicio-fila__textos">
                      <span className="s-inicio-fila__nombre">{fila.alumnoNombre}</span>
                      <span className="s-inicio-fila__motivos">
                        <span className="s-inicio-insignia" data-tipo={fila.tipo} data-tono={fila.tono} data-testid="inicio-fila-motivo">
                          {motivo(fila)}
                        </span>
                        <OtrosMotivos cantidad={otros} />
                      </span>
                    </span>
                  </StudioButton>
                  <StudioButton
                    plano
                    variant={principal ? "default" : "secondary"}
                    className="s-inicio-fila__accion"
                    disabled={inerte}
                    data-testid={`inicio-accion-${fila.tipo}`}
                    aria-label={`${accion}: ${fila.alumnoNombre}`}
                    onClick={() => alTocar[fila.tipo](fila.alumnoId)}
                  >
                    {accion}
                  </StudioButton>
                </li>
              );
            })}
            {visibles.length === 0 && activa !== null ? (
              <li className="s-inicio-fila s-inicio-fila--nada" data-testid="inicio-fila-nada">
                Nadie en «{ROTULO_FICHA[activa]}».
              </li>
            ) : null}
            {hayMas ? (
              <li>
                <StudioButton
                  plano
                  variant="ghost"
                  className="s-inicio-fila s-inicio-fila--mas"
                  data-testid="inicio-ver-mas"
                  aria-expanded={abierta}
                  onClick={() => setAbierta((v) => !v)}
                >
                  <span>{abierta ? "Ver menos" : textoVerTodos(totalLista)}</span>
                  <ChevronRight className={abierta ? "s-ic s-ic-20 rotate-90" : "s-ic s-ic-20"} aria-hidden="true" />
                </StudioButton>
              </li>
            ) : null}
          </ul>
        </section>
      )}

      {veCuotas && cuotasPorEstado ? <FranjaCuotas cuotas={cuotasPorEstado} onSelectAlumno={onSelectAlumno} /> : null}

      <HojaCobrado
        abierta={hojaCobrado}
        onAbiertaChange={setHojaCobrado}
        mesLargo={mesLargo}
        cobrado={cobrado ?? 0}
        total={total}
        porCobrar={cobrosPorCobrar}
        cobrados={cobrosCobrados}
        enLinea={enLinea}
        onRenovar={onRenovar}
      />
    </div>
  );
}

export function HojaCobrado({
  abierta,
  onAbiertaChange,
  mesLargo,
  cobrado,
  total,
  porCobrar,
  cobrados,
  enLinea,
  onRenovar,
}: {
  abierta: boolean;
  onAbiertaChange: (v: boolean) => void;
  mesLargo: string;
  cobrado: number;
  total: number;
  porCobrar: CobroHojaInicio[];
  cobrados: CobroHojaInicio[];
  enLinea: boolean;
  onRenovar: (alumnoId: string) => void;
}) {
  return (
    <Sheet open={abierta} onOpenChange={onAbiertaChange}>
      <SheetContent side="right" data-testid="inicio-hoja-cobrado" aria-labelledby="inicio-hoja-cobrado-t">
        <SheetHeader>
          <SheetTitle id="inicio-hoja-cobrado-t" className="s-t-title">
            Cobrado<span className="sr-only"> en {mesLargo}</span>
          </SheetTitle>
        </SheetHeader>
        <div className="s-inicio-hoja">
          <p className="s-inicio-hoja__total">
            <span className="s-t-num">{formatearDineroInicio(cobrado)}</span>
            <span className="s-inicio-hoja__de">de {formatearDineroInicio(total)}</span>
          </p>
          <BarraCobro fraccion={avanceCobroMes(cobrado, total - cobrado).fraccion} />
          <h3 className="s-inicio-hoja__rotulo">Por cobrar</h3>
          {porCobrar.length === 0 ? (
            <p className="s-inicio-hoja__nada">Nada por cobrar.</p>
          ) : (
            <ul className="s-inicio-hoja__lista" data-testid="inicio-hoja-por-cobrar">
              {porCobrar.map((c) => (
                <li key={c.id} className="s-inicio-fila">
                  <Avatar nombre={c.alumnoNombre} />
                  <span className="s-inicio-fila__textos">
                    <span className="s-t-strong s-inicio-fila__nombre">{c.alumnoNombre}</span>
                    {c.vencida ? <span className="s-inicio-insignia" data-tono="danger">Vencida</span> : null}
                  </span>
                  <span className="s-t-num s-inicio-hoja__monto">{formatearDineroInicio(c.monto)}</span>
                  <StudioButton plano
                    variant="secondary"
                    className="s-inicio-fila__accion"
                    disabled={!enLinea}
                    aria-label={`Renovar: ${c.alumnoNombre}`}
                    onClick={() => onRenovar(c.alumnoId)}
                  >
                    Renovar
                  </StudioButton>
                </li>
              ))}
            </ul>
          )}
          <h3 className="s-inicio-hoja__rotulo">Cobrado</h3>
          {cobrados.length === 0 ? (
            <p className="s-inicio-hoja__nada">Todavía no hay pagos este mes.</p>
          ) : (
            <ul className="s-inicio-hoja__lista" data-testid="inicio-hoja-cobrados">
              {cobrados.map((c) => (
                <li key={c.id} className="s-inicio-fila">
                  <Avatar nombre={c.alumnoNombre} />
                  <span className="s-inicio-fila__textos">
                    <span className="s-t-strong s-inicio-fila__nombre">{c.alumnoNombre}</span>
                    {c.fecha ? <span className="s-inicio-fila__detalle">{c.fecha}</span> : null}
                  </span>
                  <span className="s-t-num s-inicio-hoja__monto">{formatearDineroInicio(c.monto)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
