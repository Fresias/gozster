import * as React from "react";
import { StudioButton } from "@/components/coach/glass";
import { Alert } from "@/components/ui/alert";
import { HelpCircle } from "@/components/ui/icons";
import { IconButton } from "@/components/ui/icon-button";
import { esUuid } from "@/lib/athlete/uuid";
import { fechaCorta } from "@/lib/fechas-ar";
import { formatearDinero } from "@/lib/formato";
import type { PlanMembresiaConVigencia } from "@/lib/planes";
import type { CuentaArancel, ImpactoPrecioPlan } from "@/services/planes-membresia-service";

/** Espera a que el coach termine de escribir el precio. */
const ESPERA_MS = 400;

export type EstadoImpacto =
  | { tipo: "no_aplica" }
  | { tipo: "cargando" }
  | { tipo: "error"; reintentar: () => void }
  | { tipo: "listo"; impacto: ImpactoPrecioPlan | null };

/** A quiénes les cambia el arancel. Solo al editar el precio de un plan guardado. */
export function useImpactoPrecioPlan(
  plan: PlanMembresiaConVigencia | null,
  precio: number,
  desde: string,
  abierto: boolean,
): EstadoImpacto {
  const clave =
    abierto && plan && esUuid(plan.id) && desde && precio !== plan.precio && Number.isFinite(precio) && precio >= 0
      ? `${plan.id}|${precio}|${desde}`
      : null;
  const [intento, setIntento] = React.useState(0);
  const [leido, setLeido] = React.useState<{ clave: string; impacto: ImpactoPrecioPlan | null | "error" } | null>(null);

  React.useEffect(() => {
    if (!clave) return;
    let vigente = true;
    const [id, monto, fecha] = clave.split("|") as [string, string, string];
    const espera = setTimeout(async () => {
      let impacto: ImpactoPrecioPlan | null | "error" = "error";
      try {
        const { leerImpactoPrecioPlan } = await import("@/services/planes-membresia-service");
        impacto = await leerImpactoPrecioPlan(id, Number(monto), fecha);
      } catch {
        // Sin saber a quiénes les cambia no se guarda: se ofrece reintentar.
      }
      if (vigente) setLeido({ clave, impacto });
    }, ESPERA_MS);
    return () => {
      vigente = false;
      clearTimeout(espera);
    };
  }, [clave, intento]);

  if (!clave) return { tipo: "no_aplica" };
  // Lo leído para otro precio u otra fecha no vale para este.
  if (leido?.clave !== clave) return { tipo: "cargando" };
  if (leido.impacto === "error") {
    return {
      tipo: "error",
      reintentar: () => {
        setLeido(null);
        setIntento((n) => n + 1);
      },
    };
  }
  return { tipo: "listo", impacto: leido.impacto };
}

/** Mismo texto que la regla de la base (`rechazar_precio_cero_con_alumnos`). */
export const MOTIVO_PRECIO_CERO =
  "Este plan tiene alumnos que pagan: si pasa a $0 quedan todos becados y un aumento posterior ya no los alcanza. Para becar a alguien cambiá su arancel, o creá un plan aparte de $0.";

/**
 * GOZS-1724 C-3: la base rechaza llevar a $0 un plan con alumnos que pagan. Si lo leído ya lo muestra, no se
 * anuncia el impacto como si fuera a aplicarse ni se deja guardar: se explica el motivo.
 */
export function rechazaPrecioCero(estado: EstadoImpacto, precio: number): boolean {
  if (precio !== 0 || estado.tipo !== "listo" || !estado.impacto) return false;
  const { cambian, de_otros, especiales } = estado.impacto;
  return cambian > 0 || de_otros > 0 || especiales.some((e) => (e.arancel ?? 0) > 0);
}

const alumnos = (n: number) => `${n} ${n === 1 ? "alumno" : "alumnos"}`;

type Especial = ImpactoPrecioPlan["especiales"][number];

function textoEspecial({ arancel, nuevo, calculado }: Especial): string {
  const hoy = arancel === null ? "Sin arancel" : formatearDinero(arancel);
  if (!calculado) return `${hoy}, no cambia: falta el precio anterior`;
  return nuevo === arancel || nuevo === null ? `${hoy}, sigue igual` : `De ${hoy} a ${formatearDinero(nuevo)}`;
}

function textoCuenta({ arancel, lista_antes, lista_despues, exacto, queda }: CuentaArancel): string {
  const cuenta = `${formatearDinero(arancel)} × ${formatearDinero(lista_despues)} ÷ ${formatearDinero(lista_antes)} = ${formatearDinero(exacto)}`;
  if (exacto === queda) return `${cuenta}.`;
  return queda === arancel
    ? `${cuenta}. Redondeado a $100 no cambia: queda en ${formatearDinero(queda)}.`
    : `${cuenta}. Redondeado a $100: ${formatearDinero(queda)}.`;
}

/** El «?» despliega la cuenta debajo de la fila: un globo quedaría cortado por la lista y no sirve con el dedo. */
function FilaEspecial({ especial }: { especial: Especial }) {
  const [abierta, setAbierta] = React.useState(false);
  const idCuenta = React.useId();
  return (
    <li className="py-1">
      <div className="flex items-center justify-between gap-2">
        <span className="s-t-strong min-w-0 break-words">{especial.alumno}</span>
        <span className="flex shrink-0 items-center gap-1">
          <span className="s-t-num">{textoEspecial(especial)}</span>
          {especial.cuenta.length > 0 && (
            <IconButton
              type="button"
              variant="ghost"
              size="sm"
              aria-label={`De dónde sale el arancel de ${especial.alumno}`}
              aria-expanded={abierta}
              aria-controls={idCuenta}
              onClick={() => setAbierta((v) => !v)}
              data-testid="impacto-precio-cuenta-btn"
            >
              <HelpCircle className="s-ic s-ic-16" aria-hidden="true" />
            </IconButton>
          )}
        </span>
      </div>
      <div id={idCuenta} hidden={!abierta} data-testid="impacto-precio-cuenta">
        {abierta &&
          especial.cuenta.map((c) => (
            <p key={c.lista_despues} className="s-t-sec m-0 tabular-nums">
              {textoCuenta(c)}
            </p>
          ))}
      </div>
    </li>
  );
}

/** Aviso antes de guardar: desde cuándo rige, a cuántos les cambia y cuánto pasa a pagar cada arancel especial. */
export function AvisoImpactoPrecio({ estado, precio, desde }: { estado: EstadoImpacto; precio: number; desde: string }) {
  if (estado.tipo === "no_aplica") return null;
  if (estado.tipo === "cargando") {
    return (
      <p role="status" className="s-t-sec text-muted-foreground" data-testid="impacto-precio-cargando">
        Buscando a quiénes les cambia…
      </p>
    );
  }
  if (estado.tipo === "error") {
    return (
      <Alert variant="destructive" data-testid="impacto-precio-error">
        <p className="s-aviso__desc">No pudimos ver a quiénes les cambia el arancel. Sin eso no se guarda el precio.</p>
        <StudioButton type="button" variant="outline" size="sm" onClick={estado.reintentar}>
          Reintentar
        </StudioButton>
      </Alert>
    );
  }
  if (rechazaPrecioCero(estado, precio)) {
    return (
      <Alert variant="destructive" data-testid="impacto-precio-cero-rechazo">
        <p className="s-aviso__titulo">Este plan no puede pasar a $0</p>
        <p className="s-aviso__desc">{MOTIVO_PRECIO_CERO}</p>
      </Alert>
    );
  }
  const { impacto } = estado;
  if (!impacto) {
    return (
      <p className="s-t-sec text-muted-foreground" data-testid="impacto-precio-sin-aplicar">
        El arancel de quienes ya tienen el plan no cambia solo: se edita en la ficha de cada uno.
      </p>
    );
  }
  const nuevo = formatearDinero(precio);
  const inactivos =
    impacto.inactivos > 0
      ? ` Si ${impacto.inactivos === 1 ? "vuelve" : "vuelven"} ${alumnos(impacto.inactivos)} en pausa o de baja, es con el precio de ese momento.`
      : "";
  return (
    <Alert variant="warning" role="status" data-testid="impacto-precio">
      <p className="s-aviso__titulo">
        {impacto.cambian === 0
          ? "A ningún alumno le cambia el arancel"
          : `Desde el ${fechaCorta(desde)} ${impacto.cambian === 1 ? "cambia" : "cambian"} de arancel ${alumnos(impacto.cambian)}`}
      </p>
      {impacto.cambian > 0 && (
        <p className="s-aviso__desc">
          Quien paga el precio de lista pasa a {nuevo}. Los aranceles especiales cambian en la misma proporción. Las
          becas de $0 siguen en $0.
        </p>
      )}
      {impacto.especiales.length > 0 && (
        <>
          <p className="s-aviso__desc">Hoy tienen un arancel especial:</p>
          <ul className="m-0 max-h-48 list-none overflow-y-auto p-0" data-testid="impacto-precio-especiales">
            {impacto.especiales.map((e, i) => (
              <FilaEspecial key={`${e.alumno}-${i}`} especial={e} />
            ))}
          </ul>
        </>
      )}
      {impacto.de_otros + impacto.especiales_de_otros > 0 && (
        <p className="s-aviso__desc">
          De otros entrenadores: cambian {alumnos(impacto.de_otros)}; con arancel especial hay {impacto.especiales_de_otros}.
        </p>
      )}
      <p className="s-aviso__desc">
        Las cuotas ya generadas no cambian.{inactivos}
        {impacto.cambian > 0 ? " Después de esa fecha podés cambiar el arancel de un alumno desde su ficha, en «Editar perfil»." : ""}
      </p>
    </Alert>
  );
}
