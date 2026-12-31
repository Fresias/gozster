"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { Button, type ButtonProps } from "./button";
import { RotateCcw } from "./icons";
import { Check } from "./icons-iniciales";

/** Lo que el botón cuenta: todavía no pasó nada, está pasando, salió bien o falló. */
export type EstadoBoton = "reposo" | "curso" | "hecho" | "error";

export interface RotulosBotonEstado {
  /** La acción («Enviar invitación»). Es también el nombre accesible del botón (en error, detrás del rótulo de error). */
  reposo: string;
  /** El verbo en curso («Enviando…»). */
  curso: string;
  /** El resultado («Enviada»). */
  hecho: string;
  /** Por defecto, «Reintentar». En error abre el nombre accesible: «Reintentar: Enviar invitación». */
  error?: string;
}

/** Lo que escucha quien usa lector de pantalla al cambiar el estado. Sin texto propio se lee el rótulo. */
export interface AnunciosBotonEstado {
  curso?: string;
  hecho?: string;
  /** Qué falló, con la voz de siempre: «No pudimos enviar la invitación.» */
  error?: string;
}

export interface BotonEstadoProps
  extends Omit<ButtonProps, "loading" | "done" | "error" | "children" | "aria-label"> {
  /** Lo decide quien lo usa: la pieza no tiene relojes ni vuelve sola al reposo. */
  estado: EstadoBoton;
  rotulos: RotulosBotonEstado;
  anuncios?: AnunciosBotonEstado;
  /** Ícono del reposo. El de hecho (tilde) y el de error (reintentar) los pone la pieza. */
  icono?: React.ReactNode;
  /**
   * Nombre de la acción, si tiene que decir más que el rótulo de reposo («Enviar invitación a Nora»). Es el nombre
   * accesible en reposo, en curso y hecho; en error va detrás del rótulo de error («Reintentar: Enviar invitación a Nora»).
   */
  "aria-label"?: string;
  /** Con qué botón se dibuja. Por defecto `Button`; en Studio lo pone `StudioBotonEstado`. */
  boton?: React.ComponentType<ButtonProps & React.RefAttributes<HTMLButtonElement>>;
}

const REINTENTAR = "Reintentar";
const ANUNCIO_DE_ERROR = "No pudimos completar la acción. Probá de nuevo.";

/**
 * K1 · Botón con estado: el mismo botón cuenta lo que pasó (reposo, en curso, hecho o error).
 *
 * - En curso es `loading` (anillo, `aria-busy`, deshabilitado): no se envía dos veces.
 * - Hecho es `done` con el tilde, y queda deshabilitado: la acción no se repite.
 * - Error muestra «Reintentar» con su ícono y sigue habilitado: un clic vuelve a intentar.
 * - El nombre accesible es la acción. En error, que es cuando el botón se puede volver a apretar con otro texto a
 *   la vista, el nombre empieza por ese texto: «Reintentar: Enviar invitación» (WCAG 2.5.3: quien usa control por
 *   voz dice lo que lee). En curso y hecho el botón está deshabilitado y el nombre sigue siendo la acción.
 * - El estado se anuncia una vez, en la región `role="status"` que va al lado del botón; el motivo del error lo
 *   sigue mostrando quien usa la pieza.
 * - El rótulo que llega se remonta (`key`): la hoja lo anima solo con `transform` y `opacity`, y `data-antes`
 *   (el estado del que viene) aparece recién con el primer cambio, así que al montar no se mueve nada.
 *
 * Es una pieza de Studio: la región usa `s-sr`, que solo oculta dentro de `.theme-studio[data-v3]`.
 * No reemplaza una hoja que pide datos (un pago) ni una confirmación: es para la acción de un clic.
 */
export const BotonEstado = React.forwardRef<HTMLButtonElement, BotonEstadoProps>(
  (
    {
      estado,
      rotulos,
      anuncios,
      icono,
      boton: Boton = Button,
      disabled,
      className,
      "aria-label": nombre,
      ...resto
    },
    ref,
  ) => {
    // El estado anterior se deriva en el render (sin relojes ni efectos): React vuelve a dibujar en el acto.
    const [paso, setPaso] = React.useState<{ estado: EstadoBoton; antes?: EstadoBoton }>({ estado });
    if (paso.estado !== estado) setPaso({ estado, antes: paso.estado });
    const antes = paso.estado === estado ? paso.antes : paso.estado;

    const rotuloDeError = rotulos.error ?? REINTENTAR;
    const rotulo =
      estado === "curso" ? rotulos.curso : estado === "hecho" ? rotulos.hecho : estado === "error" ? rotuloDeError : rotulos.reposo;
    const anuncio =
      estado === "curso"
        ? (anuncios?.curso ?? rotulos.curso)
        : estado === "hecho"
          ? (anuncios?.hecho ?? rotulos.hecho)
          : estado === "error"
            ? (anuncios?.error ?? ANUNCIO_DE_ERROR)
            : "";
    const accion = nombre ?? rotulos.reposo;

    return (
      <>
        <Boton
          ref={ref}
          {...resto}
          className={cn("s-btn-estado", className)}
          loading={estado === "curso"}
          done={estado === "hecho"}
          error={estado === "error"}
          disabled={disabled || estado === "hecho"}
          aria-label={estado === "error" ? `${rotuloDeError}: ${accion}` : accion}
          data-estado={estado}
          data-antes={antes}
        >
          {/* Las claves del ícono y del rótulo son hermanas: no pueden repetirse. Con la misma («hecho», «error»)
              React perdía de vista el ícono al cambiar de estado y lo dejaba en el botón, uno más por reintento. */}
          {estado === "hecho" ? (
            <Check key="icono-hecho" className="s-ic s-ic-16" />
          ) : estado === "error" ? (
            <RotateCcw key="icono-error" className="s-ic s-ic-16" />
          ) : estado === "reposo" ? (
            icono
          ) : null}
          <span key={`rotulo-${estado}`} className="s-btn-estado__rotulo">
            {rotulo}
          </span>
        </Boton>
        <span className="s-sr" role="status">
          {anuncio}
        </span>
      </>
    );
  },
);

BotonEstado.displayName = "BotonEstado";
