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
import { crearSeccionesVisibles, SeccionVisibleContext, type SeccionesVisibles } from "@/lib/seccion-visible";
import { tituloSeccionStudio } from "@/lib/secciones-studio";
import { ArmazonCargando } from "./armazon-cargando";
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
    <React.Suspense
      fallback={
        ruta === "/studio" || ruta === "/studio/agenda" ? (
          <StudioCargando />
        ) : (
          <ArmazonCargando titulo={tituloSeccionStudio(ruta)} />
        )
      }
    >
      <Seccion />
    </React.Suspense>
  );
  // Igual que su página: la agenda no espera el dataset (GOZS-1403).
  return ruta === "/studio/agenda" ? <ConDatosServidor>{contenido}</ConDatosServidor> : contenido;
});

const SIN_SECCIONES: readonly RutaSeccionCliente[] = [];

/** Secciones que se montan ocultas en ocio: su primera visita es un armazón que no lee nada oculta. */
const PREMONTADAS: readonly RutaSeccionCliente[] = ["/studio/cobros", "/studio/auditoria"];

function enOcio(fn: () => void): () => void {
  if (typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(fn, { timeout: 4_000 });
    return () => window.cancelIdleCallback(id);
  }
  const id = window.setTimeout(fn, 1_000);
  return () => window.clearTimeout(id);
}

/**
 * GOZS-1581 (ADR-007 T10g): la sección oculta queda en el DOM con `content-visibility: hidden`. Con
 * `<Activity mode="hidden">` (`display: none`) el navegador tiraba su estilo y su layout, y cada vez que
 * volvía a mostrarse los rehacía enteros dentro del clic: 500 elementos de estilo y 50–120 ms de layout
 * (las tarjetas con `container-type`) con la CPU a un cuarto. Así los conserva, no se pinta, no ocupa
 * alto, no recibe foco ni clics y no entra en el árbol de accesibilidad.
 */
const OCULTA: React.CSSProperties = { contentVisibility: "hidden" };

/**
 * Sección con su visibilidad para `useSeccionVisible` (el valor del contexto no cambia). `memo`: montar otra
 * sección (el premontado en ocio) no vuelve a renderizar esta; si la página todavía estaba llegando por
 * streaming (Agenda), ese render hacía que React la renderizara en el cliente y el tramo del servidor quedaba
 * oculto para siempre.
 */
const Panel = React.memo(function Panel({
  secciones,
  ruta,
  visible,
  children,
}: {
  secciones: SeccionesVisibles;
  ruta: RutaSeccionCliente;
  visible: boolean;
  children: React.ReactNode;
}) {
  const valor = React.useMemo(() => ({ secciones, ruta }), [secciones, ruta]);
  return (
    <div style={visible ? undefined : OCULTA}>
      <SeccionVisibleContext.Provider value={valor}>{children}</SeccionVisibleContext.Provider>
    </div>
  );
});

const conRuta = (lista: readonly RutaSeccionCliente[], ruta: RutaSeccionCliente) =>
  lista.includes(ruta) ? lista : [...lista, ruta];

/**
 * GOZS-1559 (ADR-007 T10a): página de una sección que el armazón puede cambiar sin el servidor.
 * Con la URL de su ruta pinta lo de siempre (`children`, prerenderizado). Si el armazón cambió la
 * URL con `pushState` a otra sección cliente, el árbol de Next sigue siendo esta página y acá se
 * pinta la sección de la URL nueva, desde su módulo ya cargado: 0 `_rsc`.
 *
 * GOZS-1567 (ADR-007 T10d): las secciones visitadas quedan montadas y ocultas (conservan estado, scroll,
 * filtros y datos; desde GOZS-1581 con `content-visibility: hidden` y `useSeccionVisible`, ver `OCULTA`). Volver a una es solo cambiar
 * cuál está visible, con la ruta urgente del clic (`useRutaStudio`), no con la transición de
 * `usePathname`. La primera visita monta la sección en el mismo render del clic; Cobros y Auditoría
 * pintan su armazón (h1 y estructura) mientras leen sus datos. T10d descartó el pre-render oculto en idle
 * (ids y `data-testid` repetidos, trabajo en el arranque); GOZS-1581 lo hace solo para el armazón de Cobros
 * y Auditoría (`PREMONTADAS`), que no lee nada mientras está oculto, porque montarlo dentro del clic no
 * entraba en 30 ms con la CPU a un cuarto. Pendiente de confirmar con el PM.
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

  // La página propia (`children`) se monta recién cuando se vio una vez: si el armazón ya había cambiado la URL
  // a otra sección, no se pinta oculta (como hacía `<Activity mode="hidden">` en el servidor).
  const [paginaVista, setPaginaVista] = React.useState(visible === ruta);
  if (!paginaVista && visible === ruta) setPaginaVista(true);

  if (activa && visible !== ruta && !montadas.includes(visible)) {
    // En el mismo render: la sección nueva se pinta en este commit, no en uno posterior.
    setMontadas(conRuta(montadas, visible));
  }

  // GOZS-1581: con el navegador ocioso, Cobros y Auditoría quedan montadas y ocultas. Su primera visita pinta
  // el armazón (no leen nada mientras están ocultas, ver `useSeccionCacheada`): montarlo dentro del clic eran
  // 20 ms del manejador con la CPU a un cuarto; así la primera visita es solo mostrarla.
  React.useEffect(() => {
    if (!activa) return;
    const cancelar: (() => void)[] = [];
    for (const r of PREMONTADAS) {
      if (r === ruta) continue;
      let vigente = true;
      cancelar.push(() => {
        vigente = false;
      });
      void cargarSeccionCliente(r)
        .then(() => {
          if (!vigente) return;
          cancelar.push(enOcio(() => React.startTransition(() => setMontadas((m) => conRuta(m, r)))));
        })
        .catch(() => {});
    }
    return () => cancelar.forEach((c) => c());
  }, [activa, ruta]);

  // Quien dependía de que `<Activity>` pausara los efectos de la oculta lo lee de acá. Después del pintado:
  // revalidar o cerrar un menú no entra en el clic.
  const [secciones] = React.useState(() => crearSeccionesVisibles(visible));
  React.useLayoutEffect(() => secciones.fijar(visible), [secciones, visible]);
  React.useEffect(() => secciones.avisar(), [secciones, visible]);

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
      {/* `<Activity>` siempre visible: solo como límite de hidratación (la página se hidrata en un paso aparte). */}
      {paginaVista && (
        <Panel secciones={secciones} ruta={ruta} visible={visible === ruta}>
          <React.Activity mode="visible">{children}</React.Activity>
        </Panel>
      )}
      {montadas.map((r) => (
        <Panel key={r} secciones={secciones} ruta={r} visible={visible === r}>
          <SeccionPorRuta ruta={r} />
        </Panel>
      ))}
    </>
  );
}
