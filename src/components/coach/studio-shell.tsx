"use client";

import * as React from "react";
import { ViewTransition } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { desactivarTransicionesSinSoporte } from "@/lib/transicion-soporte";
import { abrirFichaEnUrl, anotarOrigenFicha, cerrarFichaEnUrl, PARAM_ALUMNO, rutaFichaAlumno, TIPO_FICHA_ENTRA } from "@/lib/ficha-en-url";
import { obtenerClienteNavegador } from "@/lib/supabase/perezoso";
import { useTambienEntrenaPropio } from "@/components/coach/use-tambien-entrena-propio";
import {
  cancelarIntencionPendiente,
  pedirEnLaIntencion,
  programarIntencionHover,
  seAdelanta,
} from "@/lib/intencion-studio";
import { emailDeLaSesion } from "@/lib/email-sesion";
import { cerrarSesion } from "@/lib/session-scope";
import { ID_PREPINTADO_STUDIO } from "@/lib/studio-prepintado";
import { useResumenSeccion } from "@/lib/resumen-cabecera-movil";
import {
  GRUPOS_STUDIO,
  seccionDeRuta,
  tituloPestanaStudio,
  tituloSeccionStudio,
  type IdSeccionStudio,
  type SeccionStudio,
} from "@/lib/secciones-studio";
import { usePrepintadoStudio } from "@/components/coach/use-prepintado-studio";
import {
  destinoEnCliente,
  esRutaSeccionCliente,
  navegarDesdeClic,
  navegarEnCliente,
  precargarSeccionesCliente,
} from "@/lib/navegacion-studio";
import { useRutaStudio } from "@/components/coach/secciones/use-ruta-studio";
import {
  StudioIconButton,
  StudioRail,
  type StudioRailGrupo,
  type StudioSearchItem,
  type StudioSearchLayer,
  useVidrio,
} from "@/components/coach/glass";
import { useDatosStudioSinSuspender } from "@/components/coach/studio-datos";
import { VISTA_ALUMNOS_LIMITE } from "@/services/vista-alumnos-service";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { claveConteoAlumnos, useVistaAlumnos } from "@/store/use-vista-alumnos";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { contarCuotasVencidas, useCobrosStore } from "@/store/use-cobros-store";
import { claveDia } from "@/lib/hora-gimnasio";
import { IconButton } from "@/components/ui/icon-button";
import { toast } from "@/components/ui/toast";
import { AvisosStudio } from "@/components/coach/avisos-studio";
import { useCargarContextoOrg } from "@/components/coach/organizacion/use-cargar-contexto-org";
import { useSeccionesVisibles } from "@/components/coach/organizacion/use-secciones-visibles";

/** Avisos del armazón que quedan hasta reintentar: el `id` evita que se apilen. */
const AVISO_MAS = "studio-mas-error";
const AVISO_BUSCAR = "studio-buscar-error";

import { Users, Dumbbell, Search, Smartphone } from "@/components/ui/icons-iniciales";
import { cn } from "@/lib/utils";
import { limpiarTransicionesVistaSiReduce } from "@/lib/transicion-vista-reducida";
import type { Perfil } from "@/types/database.types";
import { ConFichaUrl, ConFichaUrlMontado } from "@/components/coach/armazon/ficha-url";
import {
  cargarHojaMas,
  type HojaMasComponente,
  cargarHojaBuscar,
  type HojaBuscarComponente,
  cargarChatSincronizacion,
  type ModuloChatSincronizacion,
  cargarNovedades,
  type NovedadesComponente,
  huecoNovedades,
  olvidarConversacionChat,
} from "@/components/coach/armazon/cargas-diferidas";
import { MenuCuenta, BarraLateral } from "@/components/coach/armazon/barra-lateral";
import { CabeceraEscritorio } from "@/components/coach/armazon/cabecera-escritorio";
import { BarraInferior } from "@/components/coach/armazon/barra-inferior";

export { StudioNavLinkIcon } from "@/components/coach/armazon/piezas";

const ChatFab = dynamic(() =>
  import("@/components/coach/chat-fab").then((m) => m.ChatFab),
);
const TambienEntrenaDialog = dynamic(
  () => import("@/components/coach/tambien-entrena-dialog").then((m) => m.TambienEntrenaDialog),
  { ssr: false },
);
// GOZS-1770: el diagnóstico de zona segura (GOZS-1745) solo se usa en dev con `?debug=zona-segura`:
// fuera del JS inicial de /studio.
const DiagnosticoZonaSegura = dynamic(
  () => import("@/components/coach/armazon/diagnostico-zona-segura").then((m) => m.DiagnosticoZonaSegura),
  { ssr: false },
);

// GOZS-1773: el selector de organización solo se ve con contexto multi-org (cargado después del arranque):
// fuera del JS inicial de /studio.
const SelectorOrganizacion = dynamic(
  () => import("@/components/coach/organizacion/selector-organizacion").then((m) => m.SelectorOrganizacion),
  { ssr: false },
);

let hojaMasCargada: HojaMasComponente | null = null;

let hojaBuscarCargada: HojaBuscarComponente | null = null;

/** Ancho de escritorio (≥ 1 024 px): entre 768 y 1 023 la barra es riel aunque el estado diga «expandida». */
// GOZS-1581: una sola `MediaQueryList`. El armazón se renderiza en cada cambio de pestaña y crear una en cada
// lectura del snapshot salía en el perfil del clic.
let anchoEscritorio: MediaQueryList | null = null;
const consultaAncho = () => (anchoEscritorio ??= window.matchMedia("(min-width: 1024px)"));
function suscribirAncho(cambio: () => void) {
  const mq = consultaAncho();
  mq.addEventListener("change", cambio);
  return () => mq.removeEventListener("change", cambio);
}
function useEsEscritorioAncho() {
  return React.useSyncExternalStore(
    suscribirAncho,
    () => consultaAncho().matches,
    () => true,
  );
}

export function StudioShell({
  children,
  isLiveMode = false,
}: {
  children: React.ReactNode;
  isLiveMode?: boolean;
}) {
  // GOZS-1567 (ADR-007 T10d): entre secciones cliente, la ruta del clic (urgente); si no, la de Next.
  const pathname = useRutaStudio();
  const router = useRouter();
  // GOZS-1560 (T10b): pintura del Inicio antes de hidratar (`#gozs-prepintado`) y su retiro.
  const mainRef = React.useRef<HTMLElement | null>(null);
  usePrepintadoStudio(mainRef, pathname);
  // GOZS-1581: marca de Studio en <html> para las reglas de la raíz (13-transiciones-vista.css), en lugar de
  // `:root:has(.theme-studio[data-v3])`, que cada inserción en el documento invalidaba.
  React.useLayoutEffect(() => {
    const raiz = document.documentElement;
    raiz.setAttribute("data-studio-v3", "");
    return () => raiz.removeAttribute("data-studio-v3");
  }, []);

  const seccionActual = seccionDeRuta(pathname)?.id;
  const resumenSeccion = useResumenSeccion(seccionActual);
  const isStudioActive = seccionActual === "inicio";
  /** Con la ficha de un alumno abierta (`/studio?alumno=`), el destino activo es Alumnos y no Inicio. */
  const esActiva = (id: IdSeccionStudio, idAlumnoUrl: string | null) =>
    isStudioActive && idAlumnoUrl ? id === "alumnos" : id === seccionActual;
  const isAthleteActive = pathname?.startsWith("/athlete");

  const store = useCoachStudioStore();
  const { isOnline, setOnlineStatus } = useOfflineQueueStore();
  // GOZS-1297: la ficha abierta sale de la URL (`/studio?alumno=<id>`). Se lee con <ConFichaUrl> solo en
  // /studio; al hacer clic, de window.location.
  const fichaAbierta = () => isStudioActive && new URLSearchParams(window.location.search).has(PARAM_ALUMNO);
  const setChatOpen = store.setChatOpen;
  const isChatOpen = store.isChatOpen;
  const chatAlumnoId = store.chatAlumnoId;

  const [unreadMessagesCount, setUnreadMessagesCount] = React.useState(0);
  const [chatSincronizacion, setChatSincronizacion] = React.useState<ModuloChatSincronizacion | null>(null);
  const [Novedades, setNovedades] = React.useState<NovedadesComponente | null>(null);
  React.useEffect(() => {
    let vigente = true;
    void cargarChatSincronizacion().then(
      (m) => {
        if (vigente) setChatSincronizacion(m);
      },
      () => {},
    );
    void cargarNovedades().then(
      (m) => vigente && setNovedades(() => m.NovedadesStudio),
      () => {},
    );
    return () => {
      vigente = false;
    };
  }, []);

  // GOZS-1380: con «reducir movimiento», las transiciones de vista no dejan animaciones residuales en <html>.
  React.useEffect(() => limpiarTransicionesVistaSiReduce(document, window), []);

  React.useEffect(() => {
    setOnlineStatus(navigator.onLine);
    const handleOnline = () => setOnlineStatus(true);
    const handleOffline = () => setOnlineStatus(false);

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [setOnlineStatus]);


  const [userEmail, setUserEmail] = React.useState<string | null>(null);
  // GOZS-1530: con «También entrena», el acceso a la Athlete App es «Mi entrenamiento».
  const { sesionStaff, tambienEntrena, setTambienEntrena } = useTambienEntrenaPropio();
  // GOZS-1769: rol de organización (después del arranque) y secciones que ese rol ve.
  useCargarContextoOrg();
  const seccionesVisibles = useSeccionesVisibles();
  const [tambienEntrenaOpen, setTambienEntrenaOpen] = React.useState(false);
  // GOZS-1592: ya habilitado como alumno, «También entreno…» no se ofrece más (revertir es vía SQL).
  const ofrecerTambienEntreno = Boolean(sesionStaff) && !tambienEntrena;
  const [isSidebarCollapsed, setIsSidebarCollapsed] = React.useState(false);
  // Vidrio (fase 2): el riel de íconos reemplaza a la barra lateral; «fijo» deja los nombres a la vista.
  const vidrio = useVidrio();
  const [rielFijo, setRielFijo] = React.useState(false);
  const [isAccountMenuOpen, setIsAccountMenuOpen] = React.useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = React.useState(false);
  // GOZS-1449: la hoja «Más» se monta cuando su chunk bajó y queda montada (cierra con su animación).
  const [HojaMas, setHojaMas] = React.useState<HojaMasComponente | null>(() => hojaMasCargada);
  const abrirMas = () => {
    toast.dismiss(AVISO_MAS);
    setIsMobileMenuOpen(true);
    if (HojaMas) return;
    cargarHojaMas().then(
      (m) => {
        hojaMasCargada = m.HojaMasStudio;
        setHojaMas(() => m.HojaMasStudio);
      },
      () => {
        setIsMobileMenuOpen(false);
        // GOZS-1449: sin red y sin el chunk de «Más», el armazón queda y avisa; «Reintentar» lo vuelve a pedir.
        toast.error("Sin conexión: no pudimos abrir el menú.", {
          id: AVISO_MAS,
          duration: 0,
          action: { label: "Reintentar", onClick: abrirMas, "data-testid": "studio-mas-reintentar" },
          "data-testid": "studio-mas-error",
        });
      },
    );
  };

  const [isMobileSearchOpen, setIsMobileSearchOpen] = React.useState(false);
  const [HojaBuscar, setHojaBuscar] = React.useState<HojaBuscarComponente | null>(() => hojaBuscarCargada);
  const abrirBuscar = () => {
    toast.dismiss(AVISO_BUSCAR);
    setIsMobileSearchOpen(true);
    if (HojaBuscar) return;
    cargarHojaBuscar().then(
      (m) => {
        hojaBuscarCargada = m.HojaBuscarStudio;
        setHojaBuscar(() => m.HojaBuscarStudio);
      },
      () => {
        setIsMobileSearchOpen(false);
        toast.error("Sin conexión: no pudimos abrir el buscador.", {
          id: AVISO_BUSCAR,
          duration: 0,
          action: { label: "Reintentar", onClick: abrirBuscar },
          "data-testid": "studio-buscar-error",
        });
      },
    );
  };

  // Quick search ⌘K state
  const [searchQuery, setSearchQuery] = React.useState("");
  const [isSearchOpen, setIsSearchOpen] = React.useState(false);
  const searchInputRef = React.useRef<HTMLInputElement | null>(null);
  const accountTriggerRef = React.useRef<HTMLButtonElement | null>(null);

  // K0 i · contenedor de capas: lo que se dibuja fuera del flujo (menú de cuenta, tooltips del riel)
  // va ahí, así no lo recorta el `overflow` de la barra lateral.
  const [capas, setCapas] = React.useState<HTMLElement | null>(null);
  React.useEffect(() => {
    setCapas(document.getElementById("s-capas"));
    // GOZS-1384: sin clases o tipos de transición, o en WebKit, mejor cambiar sin animar que mezclar las dos páginas.
    desactivarTransicionesSinSoporte(document, CSS, navigator.userAgent);
  }, []);

  // Riel: plegada por el usuario (≥ 1 024) o siempre entre 768 y 1 023.
  const esEscritorioAncho = useEsEscritorioAncho();
  const esRiel = isSidebarCollapsed || !esEscritorioAncho;

  // M16 · el encabezado toma elevación cuando el contenido pasa por debajo.
  const [conScroll, setConScroll] = React.useState(false);
  React.useEffect(() => {
    const medir = () => setConScroll(window.scrollY > 0);
    medir();
    window.addEventListener("scroll", medir, { passive: true });
    return () => window.removeEventListener("scroll", medir);
  }, []);

  // Menú de cuenta en la capa: arriba del disparador con la barra abierta, a la derecha en el riel (P05).
  const [posCuenta, setPosCuenta] = React.useState<{ left: number; top: number; width: number } | null>(null);
  React.useLayoutEffect(() => {
    if (!isAccountMenuOpen) return;
    const ubicar = () => {
      const r = accountTriggerRef.current?.getBoundingClientRect();
      if (!r) return;
      setPosCuenta(
        esRiel
          ? { left: r.right + 8, top: r.bottom, width: 256 }
          : { left: r.left, top: r.top - 8, width: r.width },
      );
    };
    ubicar();
    window.addEventListener("resize", ubicar);
    return () => window.removeEventListener("resize", ubicar);
  }, [isAccountMenuOpen, esRiel]);

  React.useEffect(() => {
    if (typeof window !== "undefined" && window.localStorage) {
      try {
        const saved = localStorage.getItem("gozster_coach_sidebar_collapsed");
        if (saved !== null) {
          setIsSidebarCollapsed(saved === "true");
        }
        setRielFijo(localStorage.getItem("gozster_coach_riel_fijo") === "true");
      } catch {}
    }
  }, []);

  const toggleSidebar = () => {
    setIsSidebarCollapsed((prev) => {
      const next = !prev;
      if (typeof window !== "undefined" && window.localStorage) {
        try {
          localStorage.setItem("gozster_coach_sidebar_collapsed", String(next));
        } catch {}
      }
      return next;
    });
  };

  const fijarRiel = (fijo: boolean) => {
    setRielFijo(fijo);
    try {
      localStorage.setItem("gozster_coach_riel_fijo", String(fijo));
    } catch {}
  };

  React.useEffect(() => {
    let active = true;
    // El email es solo un rótulo del menú de cuenta: sale de la sesión local, sin viaje a Auth.
    void obtenerClienteNavegador()
      .then((cliente) => emailDeLaSesion(cliente.auth))
      .then((email) => {
        if (active && email) setUserEmail(email);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, []);

  const etiquetaAthlete = tambienEntrena ? "Mi entrenamiento" : "Vista del alumno";
  const iconoAthlete = tambienEntrena ? Dumbbell : Smartphone;

  // Alumnos para buscador rápido
  // Badge de Cobros: cuotas vencidas del mismo store que usa la vista Cobros (sin números fijos).
  // GOZS-1423: solo con cuotas del servidor de esta carga; nunca con las de otra visita guardadas en el navegador.
  const cuotasVencidasCount = useCobrosStore((s) =>
    s.cuotasFrescas ? contarCuotasVencidas(s.cobros, claveDia(new Date())) : 0,
  );

  const alumnosList = React.useMemo(() => {
    return store.alumnos ?? [];
  }, [store.alumnos]);

  const searchResults = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return alumnosList
      .filter(
        (a) =>
          a.nombre_completo.toLowerCase().includes(q) ||
          (a.email && a.email.toLowerCase().includes(q)),
      )
      .slice(0, 8);
  }, [searchQuery, alumnosList]);

  // Manejo de atajo ⌘K / Ctrl+K
  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        // Con el vidrio prendido el campo es el del buscador en capas, que no expone una referencia.
        if (!searchInputRef.current) {
          const campo = document.querySelector<HTMLInputElement>(".s-cab--vidrio .s-cab__busca input");
          campo?.focus();
          campo?.select();
        }
        setIsSearchOpen(true);
      }
      if (e.key === "Escape") {
        setIsSearchOpen(false);
        setIsAccountMenuOpen(false);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const handleSelectAlumno = (alumno: Perfil) => {
    // En /studio la ficha se abre sin ir al servidor; desde otra sección se navega con el tipo de transición.
    if (isStudioActive) {
      abrirFichaEnUrl(alumno.id);
    } else {
      anotarOrigenFicha();
      router.push(rutaFichaAlumno(alumno.id), { transitionTypes: [TIPO_FICHA_ENTRA] });
    }
    setSearchQuery("");
    setIsSearchOpen(false);
    setIsMobileSearchOpen(false);
    searchInputRef.current?.blur();
  };

  /** Inicio: con la ficha abierta en /studio se cierra en el lugar (sin ir al servidor y con la transición de salida). */
  const irAInicio = (e: Pick<React.MouseEvent, "preventDefault">) => {
    if (fichaAbierta()) {
      e.preventDefault();
      cerrarFichaEnUrl();
    }
  };

  const handleOpenAltaAlumno = () => {
    store.setInviteModalOpen(true);
    if (pathname !== "/studio") {
      router.push("/studio");
    }
  };

  // La barra y la pestaña del navegador dicen lo mismo. `metadata` cubre la carga y las navegaciones de
  // Next; los cambios de sección en el cliente no pasan por el servidor y se escriben acá.
  const sectionTitle = tituloSeccionStudio(pathname);
  React.useEffect(() => {
    document.title = tituloPestanaStudio(pathname);
  }, [pathname]);

  const userName = userEmail ? userEmail.split("@")[0] : "Entrenador";
  const userInitials = (userName || "GO").slice(0, 2).toUpperCase();
  const activeChatAlumno = React.useMemo(
    () => alumnosList.find((a) => a.id === chatAlumnoId) || null,
    [alumnosList, chatAlumnoId]
  );

  /** Clases de un destino de la barra lateral: pastilla de tinta en el activo (M7), ícono centrado en el riel. */
  const navClase = isSidebarCollapsed ? "s-nav justify-center px-0" : "s-nav justify-center lg:justify-start";
  /** Tooltip de destino: solo en el riel, donde el texto no está a la vista (P04). */
  const conTooltip = esRiel;

  /**
   * Clic simple en un destino del riel de vidrio que `navegarDesdeEnlace` no resolvió antes: navega desde
   * acá para que el riel muestre la espera. `alClic` es el mismo manejador del enlace de siempre:
   * si resuelve el clic en el lugar (cerrar la ficha, ir al directorio), no se navega.
   */
  const irDesdeRiel = (href: string, alClic?: (e: Pick<React.MouseEvent, "preventDefault">) => void) => () => {
    let resuelto = false;
    alClic?.({
      preventDefault: () => {
        resuelto = true;
      },
    });
    if (resuelto) return;
    const enCliente = destinoEnCliente(href, pathname);
    if (enCliente) navegarEnCliente(enCliente);
    else router.push(href);
  };

  /**
   * GOZS-1559 (ADR-007 T10a): un clic en un enlace a otra sección cliente (Inicio, Agenda, Rutinas,
   * Cobros, Auditoría) desde una de ellas cambia la URL acá, sin navegación RSC: el `onClick` del
   * enlace (cerrar la hoja «Más», etc.) corre igual y `next/link` ve el `preventDefault`.
   */
  const navegarDesdeEnlace = (e: React.MouseEvent) => {
    if (navegarDesdeClic(e, pathname)) cancelarIntencionPendiente();
  };

  /**
   * Pedir en la intención: al señalar, enfocar o presionar un destino se precarga su ruta y, en
   * Agenda, arranca la lectura de la grilla (`pedirEnLaIntencion` decide qué destinos lo admiten).
   * En hover sobre Agenda se aplica un micro-delay (~80 ms) cancelable en `pointerleave`/`pointerout`;
   * en `focus` y `pointerdown` se dispara a 0 ms.
   * Los enlaces se atienden desde la raíz del armazón; los del riel de vidrio, además, uno por uno.
   */
  React.useEffect(() => () => cancelarIntencionPendiente(), []);
  // GOZS-1559: en vez del precalentado `_rsc` de Rutinas (GOZS-1421), con el navegador ocioso quedan
  // listos los módulos de las secciones cliente; el cambio de pestaña no pide nada al servidor.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  React.useEffect(() => precargarSeccionesCliente(), []);
  const adelantar = (href: string) => (e?: React.SyntheticEvent) => {
    if (e?.type === "pointerenter" || e?.type === "pointerover" || e?.type === "mouseenter") {
      programarIntencionHover(href, pathname, router);
      return;
    }
    cancelarIntencionPendiente(href);
    pedirEnLaIntencion(href, pathname, router);
  };
  const adelantarDesdeEnlace = (e: React.SyntheticEvent) => {
    const objetivo = e.target instanceof Element ? e.target : null;
    const enlace = objetivo ? objetivo.closest("a[href]") : null;
    if (!enlace) {
      if (
        (e.type === "pointerover" || e.type === "pointerenter") &&
        !objetivo?.closest("[data-intencion-propia]")
      ) {
        cancelarIntencionPendiente();
      }
      return;
    }
    const href = enlace.getAttribute("href");
    if (e.type === "pointerover" || e.type === "pointerenter") {
      programarIntencionHover(href, pathname, router);
      return;
    }
    cancelarIntencionPendiente(href);
    pedirEnLaIntencion(href, pathname, router);
  };
  const cancelarIntencionDesdeEnlace = (e: React.PointerEvent) => {
    const enlace = e.target instanceof Element ? e.target.closest("a[href]") : null;
    if (!enlace) return;
    if (e.relatedTarget instanceof Node && enlace.contains(e.relatedTarget)) return;
    cancelarIntencionPendiente(enlace.getAttribute("href"));
  };

  /** Buscador en capas (vidrio): alumnos por nombre o correo, y rutinas por nombre. */
  const capasBusqueda: StudioSearchLayer[] = [
    {
      value: "alumnos",
      label: "Alumnos",
      icon: <Users aria-hidden="true" />,
      items: alumnosList.map((a) => ({
        value: a.id,
        label: a.nombre_completo,
        description: a.email || "Alumno",
        keywords: a.email ? [a.email] : undefined,
      })),
    },
    {
      value: "rutinas",
      label: "Rutinas",
      icon: <Dumbbell aria-hidden="true" />,
      items: Array.from(new Map((store.planes ?? []).map((plan) => [plan.nombre, plan])).values()).map((plan) => ({
        value: plan.id,
        label: plan.nombre,
        description: "Rutina",
      })),
    },
  ];
  const alElegirResultado = (item: StudioSearchItem, capa: StudioSearchLayer) => {
    if (capa.value === "rutinas") {
      router.push("/studio/rutinas");
      return;
    }
    const alumno = alumnosList.find((a) => a.id === item.value);
    if (alumno) handleSelectAlumno(alumno);
  };

  // `alumnosList` son los leídos (de a páginas). El total sale de los contadores del arranque, o de una lectura
  // posterior del directorio; sin contadores, una página llena se escribe «50+».
  const semilla = useDatosStudioSinSuspender().datos?.semillaDirectorio;
  const totalAlumnos = useVistaAlumnos((s) =>
    semilla ? (s.conteos[claveConteoAlumnos(semilla.userId, semilla.filtro)] ?? semilla.conteo).todos : undefined,
  );
  const nAlumnos =
    totalAlumnos ?? (alumnosList.length < VISTA_ALUMNOS_LIMITE ? alumnosList.length : `${alumnosList.length}+`);

  /** Cuenta junto al destino: alumnos y cuotas vencidas. */
  const cuentas: Partial<Record<IdSeccionStudio, { n: number | string; alerta?: boolean; etiqueta: string }>> = {
    alumnos: { n: nAlumnos, etiqueta: `Alumnos, ${nAlumnos}` },
    cobros: { n: cuotasVencidasCount, alerta: true, etiqueta: `Cobros, ${cuotasVencidasCount} cuotas vencidas` },
  };
  const gruposRiel = (idAlumnoUrl: string | null): StudioRailGrupo[] =>
    GRUPOS_STUDIO.map((grupo) => ({
      rotulo: grupo,
      destinos: seccionesVisibles.filter((s) => s.grupo === grupo).map((s) => {
        const cuenta = cuentas[s.id];
        const Icono = s.icono;
        return {
          id: s.id,
          etiqueta: s.rotulo,
          icono: <Icono aria-hidden="true" />,
          activo: esActiva(s.id, idAlumnoUrl),
          cuenta: cuenta?.n,
          alerta: cuenta?.alerta,
          "aria-label": cuenta?.n ? cuenta.etiqueta : undefined,
          href: s.ruta,
          onSelect: irDesdeRiel(s.ruta, s.id === "inicio" ? irAInicio : undefined),
          // Sin nada para adelantar no lleva intención propia: así, al pasar por él, se cancela la de Agenda.
          onIntencion: seAdelanta(s.ruta) ? adelantar(s.ruta) : undefined,
          onCancelarIntencion: () => cancelarIntencionPendiente(s.ruta),
          "data-testid": s.testId,
        };
      }),
    }));

  /** Inicio y Alumnos dependen de la ficha abierta en la URL; el resto de los destinos, no. */
  const dependeDeFicha = (s: SeccionStudio) => isStudioActive && (s.id === "inicio" || s.id === "alumnos");

  const menuCuenta = (
    <MenuCuenta
      posCuenta={posCuenta}
      esRiel={esRiel}
      userName={userName}
      userEmail={userEmail}
      isOnline={isOnline}
      ofrecerTambienEntreno={ofrecerTambienEntreno}
      setTambienEntrenaOpen={setTambienEntrenaOpen}
    />
  );

  return (
    <div
      className={cn(
        "s-app grid min-h-dvh grid-cols-1 md:grid-cols-[56px_1fr] bg-background text-foreground",
        isSidebarCollapsed ? "lg:grid-cols-[56px_1fr]" : "lg:grid-cols-[240px_1fr]"
      )}
      data-plegada={isSidebarCollapsed ? "true" : "false"}
      onPointerOver={adelantarDesdeEnlace}
      onPointerOut={cancelarIntencionDesdeEnlace}
      onFocus={adelantarDesdeEnlace}
      onPointerDown={adelantarDesdeEnlace}
      onClickCapture={navegarDesdeEnlace}
      data-riel={vidrio ? "vidrio" : undefined}
      data-fijo={vidrio ? String(rielFijo && esEscritorioAncho) : undefined}
    >
      {/* Vidrio prendido: riel de íconos. Apagado: la barra lateral de siempre, que va como hijo. */}
      <ConFichaUrlMontado enStudio={vidrio && isStudioActive}>
        {(idAlumnoUrl) => (
      <StudioRail
        grupos={vidrio ? gruposRiel(idAlumnoUrl) : []}
        pie={[
          {
            id: "alumno",
            etiqueta: etiquetaAthlete,
            icono: tambienEntrena ? <Dumbbell aria-hidden="true" /> : <Smartphone aria-hidden="true" />,
            activo: Boolean(isAthleteActive),
            href: "/athlete",
            onSelect: irDesdeRiel("/athlete"),
            "data-testid": tambienEntrena ? "studio-mi-entrenamiento" : undefined,
          },
        ]}
        cuenta={{
          iniciales: userInitials,
          nombre: userName ?? "Entrenador",
          detalle: userEmail ?? undefined,
          estado: isOnline ? "Sincronizado" : "Sin conexión · reintentando",
          onCerrarSesion: () => void cerrarSesion(),
          onTambienEntrena: ofrecerTambienEntreno ? () => setTambienEntrenaOpen(true) : undefined,
        }}
        fijo={rielFijo}
        onFijoChange={fijarRiel}
        puedeFijar={esEscritorioAncho}
      >
      {/* K59 · Barra lateral (240 px desde 1 024, plegable a 56) y riel (56 px entre 768 y 1 023) */}
      <BarraLateral
        isSidebarCollapsed={isSidebarCollapsed}
        toggleSidebar={toggleSidebar}
        cuentas={cuentas}
        dependeDeFicha={dependeDeFicha}
        irAInicio={irAInicio}
        esActiva={esActiva}
        navClase={navClase}
        conTooltip={conTooltip}
        etiquetaAthlete={etiquetaAthlete}
        isAthleteActive={isAthleteActive}
        tambienEntrena={tambienEntrena}
        iconoAthlete={iconoAthlete}
        isAccountMenuOpen={isAccountMenuOpen}
        setIsAccountMenuOpen={setIsAccountMenuOpen}
        accountTriggerRef={accountTriggerRef}
        userInitials={userInitials}
        userName={userName}
        isOnline={isOnline}
        capas={capas}
        posCuenta={posCuenta}
        menuCuenta={menuCuenta}
      />
      </StudioRail>
        )}
      </ConFichaUrlMontado>

      {/* Columna de contenido: encabezado + página */}
      <div className="s-main flex flex-col min-w-0">
        {/* Encabezado de escritorio (≥ 768): nombre de sección o migas (no es h1) · ⌘K · Mensajes · Tema */}
        <CabeceraEscritorio
          vidrio={vidrio}
          conScroll={conScroll}
          isStudioActive={isStudioActive}
          alumnosList={alumnosList}
          router={router}
          sectionTitle={sectionTitle}
          capasBusqueda={capasBusqueda}
          alElegirResultado={alElegirResultado}
          searchInputRef={searchInputRef}
          searchQuery={searchQuery}
          setSearchQuery={setSearchQuery}
          setIsSearchOpen={setIsSearchOpen}
          searchResults={searchResults}
          handleSelectAlumno={handleSelectAlumno}
          isSearchOpen={isSearchOpen}
          isChatOpen={isChatOpen}
          store={store}
          setChatOpen={setChatOpen}
          unreadMessagesCount={unreadMessagesCount}
          Novedades={Novedades}
        />

        {/* Encabezado de celular (< 768). GOZS-1740: 48 pt más la zona segura; el título lleva debajo el
            resumen de una línea que publica la sección, en lugar del H1 y el subtítulo de la página. */}
        <header
          className="s-cab s-cab--movil sticky top-0 md:hidden flex items-center justify-between"
          data-scroll={conScroll ? "true" : undefined}
          data-testid="studio-mobile-header"
        >
          <div className="s-cab__titulo">
            <span className="s-lado__logo">G</span>
            <ConFichaUrl enStudio={isStudioActive}>
              {(idAlumnoUrl) =>
                // GOZS-1746: en Inicio la fila de arriba es solo G, 💡 y 🔍 (el cobrado va en la página, sin título).
                isStudioActive && !idAlumnoUrl ? null : (
                  <span className="s-cab__textos">
                    <span className="s-t-strong s-cab__nombre">{idAlumnoUrl ? "Alumnos" : sectionTitle}</span>
                    {!idAlumnoUrl && resumenSeccion ? (
                      <span className="s-cab__resumen" data-testid="studio-mobile-header-resumen">
                        {resumenSeccion}
                      </span>
                    ) : null}
                  </span>
                )
              }
            </ConFichaUrl>
          </div>

          <div className="s-cab__fin">
            <SelectorOrganizacion className="s-cab__org max-w-[40vw]" />
            {Novedades ? <Novedades testIdPrefijo="mobile-novedades" /> : huecoNovedades}

            {/* Buscador rápido móvil: abre su hoja */}
            <StudioIconButton
              variant="outline"
              onClick={abrirBuscar}
              onPointerDown={() => void cargarHojaBuscar().catch(() => {})}
              onFocus={() => void cargarHojaBuscar().catch(() => {})}
              data-testid="mobile-search-btn"
              aria-label="Buscar alumno"
            >
              <Search className="s-ic s-ic-20" aria-hidden="true" />
            </StudioIconButton>

            {/* Iniciales: abre la hoja «Más». GOZS-1746: no van en Inicio (la pestaña «Más» de abajo abre lo mismo). */}
            <ConFichaUrl enStudio={isStudioActive}>
              {(idAlumnoUrl) =>
                isStudioActive && !idAlumnoUrl ? null : (
                  <IconButton
                    shape="round"
                    onClick={abrirMas}
                    aria-label="Menú de navegación y cuenta"
                    className="s-t-strong"
                  >
                    {userInitials}
                  </IconButton>
                )
              }
            </ConFichaUrl>
          </div>
        </header>
        {/* GOZS-1745: diagnóstico temporal de la zona segura (solo dev, con ?debug=zona-segura). */}
        <DiagnosticoZonaSegura />

        {/* M5 · cambio de página: `key` remonta el contenido y sus bloques entran con `s-sube` en cascada (M6) */}
        {/* GOZS-1567: entre secciones cliente la `key` no cambia: `SeccionCliente` las mantiene montadas
            (`<Activity>`) y el cambio de pestaña es solo de visibilidad, sin remontar `<main>`. */}
        <ViewTransition
          key={esRutaSeccionCliente(pathname) ? "secciones-cliente" : pathname}
          enter="s-vt-pagina"
          exit="s-vt-pagina"
          // Solo anima el cambio de sección (enter/exit). Dentro de una misma sección el límite de afuera no
          // anima: la ficha, `revela` (GOZS-1375), `filtro`/`visor` (GOZS-1377) y `alta-ok` (GOZS-1379) los
          // animan sus propios límites. GOZS-1444: con cacheComponents la respuesta RSC de la sección llega
          // después de la transición y vuelve a renderizarla; un `update` acá era un segundo fundido. El
          // esqueleto → contenido de la primera carga lo anima `ConDatosStudio`.
          default="none"
        >
          <main ref={mainRef} className="s-pagina flex-1 w-full max-w-[1280px] overflow-x-hidden">
            {/* GOZS-1560: lo llena el script inline del layout antes de hidratar; React no toca su
                contenido (innerHTML vacío en servidor y cliente) y `usePrepintadoStudio` lo vacía. */}
            <div
              id={ID_PREPINTADO_STUDIO}
              className="s-prepintado"
              aria-hidden="true"
              inert
              suppressHydrationWarning
              dangerouslySetInnerHTML={{ __html: "" }}
            />
            {children}
          </main>
        </ViewTransition>
      </div>

      {chatSincronizacion ? (
        <chatSincronizacion.ChatSincronizacion
          isChatOpen={isChatOpen}
          isOnline={isOnline}
          onNoLeidos={setUnreadMessagesCount}
        />
      ) : null}
      {/* Sheet de Mensajes en rutas secundarias donde CoachStudioView/CoachDashboardView no montan ChatFab */}
      {!isStudioActive && seccionActual !== "metricas" && isChatOpen && (
        <ChatFab
          alumno={activeChatAlumno}
          isLiveMode={isLiveMode || store.isLiveDatabase}
          isOpen={isChatOpen}
          onToggle={() => {
            if (isChatOpen) {
              store.setChatAlumnoId(null);
              olvidarConversacionChat();
            }
            setChatOpen(!isChatOpen);
          }}
        />
      )}

      {/* BARRA INFERIOR (< 768): 5 destinos, pastilla de tinta de 56 × 32 en el activo (M7) */}
      <BarraInferior
        dependeDeFicha={dependeDeFicha}
        irAInicio={irAInicio}
        esActiva={esActiva}
        setChatOpen={setChatOpen}
        isChatOpen={isChatOpen}
        abrirMas={abrirMas}
        isMobileMenuOpen={isMobileMenuOpen}
      />

      {/* Hoja «Más» (K10: hoja inferior bajo 768). GOZS-1449: diferida; mientras baja, un estado de carga. */}
      {HojaMas ? (
        <HojaMas
          open={isMobileMenuOpen}
          onOpenChange={setIsMobileMenuOpen}
          pathname={pathname}
          onAltaAlumno={handleOpenAltaAlumno}
          tambienEntrena={tambienEntrena}
          onTambienEntrena={ofrecerTambienEntreno ? () => setTambienEntrenaOpen(true) : undefined}
        />
      ) : isMobileMenuOpen ? (
        <span role="status" aria-busy="true" className="sr-only" data-testid="studio-mas-cargando">
          Cargando menú
        </span>
      ) : null}
      {HojaBuscar ? (
        <HojaBuscar
          open={isMobileSearchOpen}
          onOpenChange={(abierta) => {
            setIsMobileSearchOpen(abierta);
            if (!abierta) setSearchQuery("");
          }}
          consulta={searchQuery}
          onConsulta={setSearchQuery}
          resultados={searchResults}
          onElegir={handleSelectAlumno}
        />
      ) : null}
      {/* Avisos pasajeros de todo Studio: una sola región, con o sin vidrio. */}
      <AvisosStudio />

      {sesionStaff && tambienEntrenaOpen ? (
        <TambienEntrenaDialog
          open={tambienEntrenaOpen}
          onOpenChange={setTambienEntrenaOpen}
          currentUserId={sesionStaff.id}
          esAdmin={sesionStaff.esAdmin}
          onGuardadoPropio={setTambienEntrena}
          onGuardado={() => {
            void import("@/components/coach/tambien-entrena-dialog").then((m) => m.refrescarStoresTambienEntrena());
          }}
        />
      ) : null}

      {/* K0 i · Contenedor de capas con el ámbito, al final del armazón */}
      <div id="s-capas" className="theme-studio s-capas" data-v3="" data-motion="base" />
    </div>
  );
}
