"use client";

import * as React from "react";
import StudioCargando from "@/app/(coach)/studio/cargando";
import {
  cargarSeccionCliente,
  esRutaSeccionCliente,
  marcarSeccionClienteMontada,
  scrollGuardado,
  seccionCargada,
  type RutaSeccionCliente,
} from "@/lib/navegacion-studio";
import { ConDatosServidor } from "./base";
import { useRutaStudio } from "./use-ruta-studio";

const perezosas = new Map<RutaSeccionCliente, React.LazyExoticComponent<React.ComponentType>>();

function perezosa(ruta: RutaSeccionCliente) {
  let componente = perezosas.get(ruta);
  if (!componente) {
    componente = React.lazy(() => cargarSeccionCliente(ruta).then((seccion) => ({ default: seccion })));
    perezosas.set(ruta, componente);
  }
  return componente;
}

// GOZS-1572 (ADR-007 T10e): `memo`. `SeccionCliente` se vuelve a renderizar con cada cambio de ruta
// (el del clic y, después, el de `usePathname` cuando Next alcanza el `pushState`). Sin `memo`, cada uno
// re-renderizaba todas las secciones montadas, visibles y ocultas, ya con la sección nueva pintada.
const SeccionPorRuta = React.memo(function SeccionPorRuta({ ruta }: { ruta: RutaSeccionCliente }) {
  const Seccion = seccionCargada(ruta) ?? perezosa(ruta);
  const contenido = (
    <React.Suspense fallback={<StudioCargando />}>
      <Seccion />
    </React.Suspense>
  );
  // Igual que su página: la agenda no espera el dataset (GOZS-1403).
  return ruta === "/studio/agenda" ? <ConDatosServidor>{contenido}</ConDatosServidor> : contenido;
});

const SIN_SECCIONES: readonly RutaSeccionCliente[] = [];

const conRuta = (lista: readonly RutaSeccionCliente[], ruta: RutaSeccionCliente) =>
  lista.includes(ruta) ? lista : [...lista, ruta];

/**
 * GOZS-1559 (ADR-007 T10a): página de una sección que el armazón puede cambiar sin el servidor.
 * Con la URL de su ruta pinta lo de siempre (`children`, prerenderizado). Si el armazón cambió la
 * URL con `pushState` a otra sección cliente, el árbol de Next sigue siendo esta página y acá se
 * pinta la sección de la URL nueva, desde su módulo ya cargado: 0 `_rsc`.
 *
 * GOZS-1567 (ADR-007 T10d): las secciones visitadas quedan montadas en `<Activity mode="hidden">`
 * (conservan estado, scroll, filtros y datos; sus efectos se pausan). Volver a una es solo cambiar
 * cuál está visible, con la ruta urgente del clic (`useRutaStudio`), no con la transición de
 * `usePathname`. La primera visita monta la sección en el mismo render del clic; Cobros y Auditoría
 * pintan su armazón (h1 y estructura) mientras leen sus datos. Sin pre-render oculto en idle: dejaría
 * en el DOM secciones que nadie abrió (ids y `data-testid` repetidos) y trabajo en el arranque.
 */
export function SeccionCliente({ ruta, children }: { ruta: RutaSeccionCliente; children: React.ReactNode }) {
  const actual = useRutaStudio();
  // Otras secciones montadas sobre esta página, en el orden en que entraron (la `key` las sostiene).
  const [montadas, setMontadas] = React.useState<readonly RutaSeccionCliente[]>(SIN_SECCIONES);
  // Con `cacheComponents`, Next deja la página anterior montada y oculta al navegar a otra ruta. Esa
  // página suelta sus secciones extra: si no, quedarían duplicadas (ids, `data-testid`) junto a las de
  // la página activa. Al volver a mostrarse, se rearma desde la URL.
  const [activa, setActiva] = React.useState(true);
  React.useLayoutEffect(() => {
    const desmarcar = marcarSeccionClienteMontada();
    setActiva(true);
    return () => {
      desmarcar();
      setActiva(false);
      setMontadas(SIN_SECCIONES);
    };
  }, []);
  const visible: RutaSeccionCliente = activa && esRutaSeccionCliente(actual) ? actual : ruta;

  if (activa && visible !== ruta && !montadas.includes(visible)) {
    // En el mismo render: la sección nueva se pinta en este commit, no en uno posterior.
    setMontadas(conRuta(montadas, visible));
  }

  // Scroll: cada sección vuelve a donde quedó (la primera vez, arriba). `scrollTo` fuerza un layout
  // dentro del clic (~20 ms con el Inicio recién visible): si el scroll de destino es el mismo con el
  // que se dejó la sección anterior (guardado en el clic), no hace falta moverlo.
  const previa = React.useRef(visible);
  React.useLayoutEffect(() => {
    if (previa.current === visible) return;
    const salida = scrollGuardado(previa.current);
    previa.current = visible;
    const destino = scrollGuardado(visible);
    if (destino !== salida) window.scrollTo({ top: destino });
  }, [visible]);

  return (
    <>
      <React.Activity mode={visible === ruta ? "visible" : "hidden"}>{children}</React.Activity>
      {montadas.map((r) => (
        <React.Activity key={r} mode={visible === r ? "visible" : "hidden"}>
          <SeccionPorRuta ruta={r} />
        </React.Activity>
      ))}
    </>
  );
}
