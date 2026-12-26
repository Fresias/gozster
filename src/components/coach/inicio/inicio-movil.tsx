"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { CloudOff, Check, ChevronRight, X } from "@/components/ui/icons-iniciales";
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
  FICHAS_INICIO,
  formatearAlDia,
  formatearConteoFicha,
  formatearDineroInicio,
  ROTULO_FICHA,
  VER_MAS_FICHA,
  type AlumnoFicha,
  type FichaInicio,
} from "@/lib/inicio-fichas";
import { usePublicarResumenSeccion, usePublicarTituloSeccion } from "@/lib/resumen-cabecera-movil";

/** Filas a la vista: la próxima clase cuenta como una (G1: 4 filas y «Ver todos»). */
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
  /** null: sin permiso de montos (la cabecera queda con el nombre de la sección). */
  cobrado: number | null;
  porCobrar: number | null;
  cobrosPorCobrar: CobroHojaInicio[];
  cobrosCobrados: CobroHojaInicio[];
  /** Primera fila de la lista (la próxima clase); va solo sin ficha activa. */
  filaClase?: React.ReactNode;
  /** La fila de la clase está dibujada (ocupa uno de los 4 lugares). */
  conClase?: boolean;
  onSelectAlumno: (alumnoId: string) => void;
  onRenovar: (alumnoId: string) => void;
  onAsignarRutina: (alumnoId: string) => void;
  onEscribirle: (alumnoId: string) => void;
  onVerAlumnos: () => void;
}

const ACCION: Partial<Record<TipoPendiente, string>> = {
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

function insignia(p: Pendiente): string {
  if (p.tipo === "cuota") return typeof p.dias === "number" ? `Vencida ${p.dias} d` : "Vencida";
  if (p.tipo === "sin_entrenar") return typeof p.dias === "number" ? `Sin entrenar ${p.dias} d` : "Nunca entrenó";
  return p.insignia;
}

function Avatar({ nombre }: { nombre: string }) {
  return (
    <span className="s-inicio-fila__avatar" aria-hidden="true">
      {iniciales(nombre).slice(0, 1)}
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

/**
 * GOZS-1742 · Inicio en el celular, variante G1 «los números son el filtro» (diseño de GOZS-1739:
 * `inicio4-G1`, `inicio4-G1a`, `inicio3-FE/FL/FO/FC`). Cuatro fichas que filtran la lista; la ficha
 * activa es el título de la lista y tocarla otra vez la limpia. El título de la cabecera es el dinero
 * cobrado del mes y abre la hoja de Cobrado.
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
    filaClase,
    conClase = false,
    onSelectAlumno,
    onRenovar,
    onAsignarRutina,
    onEscribirle,
    onVerAlumnos,
  } = props;

  const pendientes = React.useMemo(
    () => armarPendientes({ molestias, cuotas: veCuotas ? cuotas : [], sinRutina, sinEntrenar }),
    [molestias, cuotas, veCuotas, sinRutina, sinEntrenar],
  );
  const fichas = React.useMemo(
    () => armarFichasInicio(pendientes, veCuotas ? alDia : [], totalesServidor),
    [pendientes, alDia, veCuotas, totalesServidor],
  );

  const [activa, setActiva] = React.useState<FichaInicio | null>(null);
  const [abierta, setAbierta] = React.useState(false);
  const [hojaCobrado, setHojaCobrado] = React.useState(false);
  const horaDatos = useHoraDatos(fichas, enLinea);

  // Cabecera: el cobrado del mes es el título; debajo, cuánto falta.
  const mes = mesCortoAr();
  const mesLargo = (mesAnio(new Date()).split(" ")[0] ?? mes).toLowerCase();
  const total = (cobrado ?? 0) + (porCobrar ?? 0);
  const titulo = React.useMemo(
    () =>
      cobrado === null || cargando
        ? null
        : {
            titulo: formatearDineroInicio(cobrado),
            etiqueta: `Cobrado en ${mesLargo}: ${formatearDineroInicio(cobrado)}. Ver por cobrar y cobrado`,
            avance: total > 0 ? cobrado / total : 1,
            onTocar: () => setHojaCobrado(true),
          },
    [cobrado, cargando, mesLargo, total],
  );
  usePublicarTituloSeccion("inicio", titulo);
  usePublicarResumenSeccion(
    "inicio",
    titulo ? `${mes} · ${porCobrar && porCobrar > 0 ? `faltan ${formatearDineroInicio(porCobrar)}` : "nada por cobrar"}` : null,
  );

  const vacio = !cargando && pendientes.todo.length === 0;
  const filasActivas: Array<Pendiente | (AlumnoFicha & { tipo: "al_dia" })> =
    activa === null
      ? pendientes.todo
      : activa === "al_dia"
        ? fichas.filas.al_dia.map((a) => ({ ...a, tipo: "al_dia" as const }))
        : fichas.filas[activa];
  // Sin ficha activa, la próxima clase ocupa la primera de las 4 filas.
  const lugares = activa === null && conClase ? FILAS - 1 : FILAS;
  const visibles = abierta ? filasActivas : filasActivas.slice(0, lugares);
  const hayMas = filasActivas.length > lugares;

  const alTocar: Record<TipoPendiente, (id: string) => void> = {
    dolor: onSelectAlumno,
    cuota: onRenovar,
    sin_rutina: onAsignarRutina,
    sin_entrenar: onEscribirle,
  };

  if (cargando) {
    return (
      <div className="s-inicio-movil" data-testid="inicio-movil" aria-busy="true">
        <div className="s-inicio-fichas">
          {FICHAS_INICIO.map((f) => (
            <span key={f} className="s-inicio-ficha s-inicio-esqueleto" aria-hidden="true" />
          ))}
        </div>
        <div className="s-inicio-lista" role="status" data-testid="inicio-movil-cargando">
          {Array.from({ length: FILAS }, (_, i) => (
            <span key={i} className="s-inicio-fila s-inicio-fila--esqueleto" aria-hidden="true">
              <span className="s-inicio-fila__avatar s-inicio-esqueleto" />
              <span className="s-inicio-fila__textos">
                <span className="s-inicio-esqueleto s-inicio-esqueleto--linea" />
                <span className="s-inicio-esqueleto s-inicio-esqueleto--corta" />
              </span>
            </span>
          ))}
          <span className="sr-only">Cargando Inicio…</span>
        </div>
      </div>
    );
  }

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

      <div className="s-inicio-fichas" role="group" aria-label="Filtrar por estado">
        {FICHAS_INICIO.filter((f) => veCuotas || (f !== "cuota" && f !== "al_dia")).map((f) => {
          const presionada = activa === f;
          const valor = f === "al_dia" ? formatearAlDia(fichas.conteo.al_dia, activos) : formatearConteoFicha(fichas.conteo[f], activos);
          return (
            <StudioButton plano
              key={f}
              variant="ghost"
              className="s-inicio-ficha"
              aria-pressed={presionada}
              data-testid={`inicio-ficha-${f}`}
              data-conteo={fichas.conteo[f]}
              aria-label={`${ROTULO_FICHA[f]}: ${valor}${presionada ? ". Tocá para quitar el filtro" : ""}`}
              onClick={() => {
                setActiva(presionada ? null : f);
                setAbierta(false);
              }}
            >
              {presionada ? <X className="s-inicio-ficha__quitar s-ic s-ic-16" aria-hidden="true" /> : null}
              <span className="s-inicio-ficha__valor s-t-num">{valor}</span>
              <span className="s-inicio-ficha__rotulo">{ROTULO_FICHA[f]}</span>
            </StudioButton>
          );
        })}
      </div>

      {vacio && activa === null ? (
        <section className="s-inicio-lista s-inicio-vacio" data-testid="inicio-movil-vacio" aria-label="Pendientes">
          <span className="s-inicio-vacio__icono" aria-hidden="true">
            <Check className="s-ic s-ic-24" />
          </span>
          <p className="s-t-title">Todo al día</p>
          <p className="s-inicio-vacio__texto">No hay nada para revisar hoy.</p>
          <StudioButton plano variant="secondary" className="s-inicio-fila__accion" onClick={onVerAlumnos}>
            Ver alumnos
          </StudioButton>
        </section>
      ) : (
        <ul
          className="s-inicio-lista"
          data-testid="inicio-movil-lista"
          aria-label={activa ? ROTULO_FICHA[activa] : "Pendientes"}
        >
          {activa === null ? filaClase : null}
          {visibles.map((fila) => {
            if (fila.tipo === "al_dia") {
              return (
                <li key={`al_dia-${fila.alumnoId}`} className="s-inicio-fila" data-testid="inicio-fila-al_dia">
                  <StudioButton plano variant="ghost" className="s-inicio-fila__persona" onClick={() => onSelectAlumno(fila.alumnoId)}>
                    <Avatar nombre={fila.alumnoNombre} />
                    <span className="s-inicio-fila__textos">
                      <span className="s-t-strong s-inicio-fila__nombre">{fila.alumnoNombre}</span>
                      <span className="s-inicio-insignia" data-tono="ok">Al día</span>
                    </span>
                  </StudioButton>
                </li>
              );
            }
            const accion = ACCION[fila.tipo];
            const inerte = !enLinea && ESCRIBE[fila.tipo];
            return (
              <li key={fila.clave} className="s-inicio-fila" data-testid={`inicio-fila-${fila.tipo}`}>
                <StudioButton plano variant="ghost" className="s-inicio-fila__persona" onClick={() => onSelectAlumno(fila.alumnoId)}>
                  <Avatar nombre={fila.alumnoNombre} />
                  <span className="s-inicio-fila__textos">
                    <span className="s-t-strong s-inicio-fila__nombre">{fila.alumnoNombre}</span>
                    <span className="s-inicio-insignia" data-tono={fila.tono}>{insignia(fila)}</span>
                  </span>
                </StudioButton>
                {accion ? (
                  <StudioButton plano
                    variant="secondary"
                    className="s-inicio-fila__accion"
                    disabled={inerte}
                    data-testid={`inicio-accion-${fila.tipo}`}
                    aria-label={`${accion}: ${fila.alumnoNombre}`}
                    onClick={() => alTocar[fila.tipo](fila.alumnoId)}
                  >
                    {accion}
                  </StudioButton>
                ) : null}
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
              <StudioButton plano
                variant="ghost"
                className="s-inicio-fila s-inicio-fila--mas"
                data-testid="inicio-ver-mas"
                aria-expanded={abierta}
                onClick={() => setAbierta((v) => !v)}
              >
                <span>{abierta ? "Ver menos" : VER_MAS_FICHA[activa ?? "todo"]}</span>
                <ChevronRight className={cn("s-ic s-ic-20", abierta && "rotate-90")} aria-hidden="true" />
              </StudioButton>
            </li>
          ) : null}
        </ul>
      )}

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
            Cobrado en {mesLargo}
          </SheetTitle>
        </SheetHeader>
        <div className="s-inicio-hoja">
          <p className="s-inicio-hoja__total">
            <span className="s-t-num">{formatearDineroInicio(cobrado)}</span>
            <span className="s-inicio-hoja__de">de {formatearDineroInicio(total)}</span>
          </p>
          <span className="s-cab__avance s-cab__avance--hoja" aria-hidden="true">
            <span style={{ inlineSize: `${total > 0 ? Math.round((cobrado / total) * 100) : 100}%` }} />
          </span>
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
