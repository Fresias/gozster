/**
 * ADR-007 T10b (GOZS-1560): pintura del Inicio de `/studio` ANTES de hidratar.
 *
 * El documento de `/studio` es un armazón estático (lo sirve el service worker desde caché); el
 * snapshot de datos (`gozs-studio-snapshot-v1`) solo se puede aplicar cuando React hidrata, después
 * de evaluar todo el JS. Para que la recarga muestre datos en el primer cuadro:
 *
 * 1. Al salir de la página (`pagehide` / pestaña oculta) se guarda el HTML de `<main>` tal como se
 *    veía, solo si estaba completo (sin esqueletos ni marcadores de carga), con el `userId` de la
 *    cookie y la ruta. Va en `localStorage` porque el script previo a hidratar necesita leerlo de
 *    forma sincrónica (la Cache API es asíncrona). Una sola entrada, con tope de tamaño.
 * 2. Un script inline al final de `<main>` (corre al parsear el HTML, antes del JS) lo pinta en el
 *    contenedor `#gozs-prepintado` si la cuenta de la cookie y la ruta coinciden. Si no coinciden,
 *    lo borra (R-01). El contenido real queda oculto por CSS mientras el contenedor no está vacío.
 * 3. Después de hidratar, `useRetirarPrepintado` vacía el contenedor en el mismo cuadro en que el
 *    contenido real ya no tiene esqueletos (MutationObserver), con un tope de seguridad.
 *
 * R-01: `purgarPrepintadoStudio()` corre dentro de `purgarSnapshotStudio()` (cierre de sesión,
 * SIGNED_OUT, cambio de cuenta y `resetStores()`), antes del redirect de `cerrarSesion()`.
 */

export const CLAVE_PREPINTADO_STUDIO = "gozs:studio-prepintado";
export const ID_PREPINTADO_STUDIO = "gozs-prepintado";
/** Tope de la entrada (caracteres UTF-16): `localStorage` también guarda la cola offline de Athlete. */
export const TOPE_PREPINTADO_CARACTERES = 400_000;
/** Rutas cuyo `<main>` se pinta antes de hidratar. */
const RUTAS_PREPINTADO = new Set(["/studio"]);

/** Algo de esto en el contenido real = todavía no está completo (no se guarda ni se retira la pintura). */
export const SELECTOR_CARGA_PENDIENTE =
  '[data-testid="studio-carga-local"], .animate-pulse, [aria-busy="true"], [data-carga-diferida]';

/**
 * GOZS-1567 (ADR-007 T10d): secciones ocultas por `<Activity mode="hidden">` (React les pone
 * `display: none !important` en línea) o, desde GOZS-1581, por `SeccionCliente` con
 * `content-visibility: hidden`. No se ven: ni se guardan en la pintura ni la retrasan.
 */
export const SELECTOR_OCULTO = '[style*="display: none"], [style*="content-visibility: hidden"]';

/** true si `el` (o un descendiente visible) tiene un marcador de carga que se ve. */
export function cargaPendienteVisible(el: Element): boolean {
  if (el.closest(SELECTOR_OCULTO)) return false;
  if (el.matches(SELECTOR_CARGA_PENDIENTE)) return true;
  for (const marcador of el.querySelectorAll(SELECTOR_CARGA_PENDIENTE)) {
    if (!marcador.closest(SELECTOR_OCULTO)) return true;
  }
  return false;
}

interface EntradaPrepintado {
  /** userId de la cookie de Supabase al guardar. */
  u: string;
  /** pathname + search. */
  r: string;
  /** HTML de `<main>` sin el contenedor, scripts, ids ni data-testid. */
  h: string;
  /** Día de Buenos Aires (YYYY-MM-DD): otro día no se pinta (las «Clases de hoy» serían de ayer). */
  f: string;
}

const FORMATO_DIA = "new Intl.DateTimeFormat(\"en-CA\",{timeZone:\"America/Argentina/Buenos_Aires\"}).format(new Date())";

/** Día de Buenos Aires de hoy, con la misma expresión que usa el script inline. */
export function diaPrepintado(ahora: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }).format(ahora);
}

function almacen(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function purgarPrepintadoStudio(): void {
  try {
    almacen()?.removeItem(CLAVE_PREPINTADO_STUDIO);
  } catch {
    // Sin permiso de almacenamiento: no hay nada guardado.
  }
}

export function rutaConPrepintado(pathname: string): boolean {
  return RUTAS_PREPINTADO.has(pathname);
}

/**
 * Copia de `<main>` lista para pintarse sin React: sin el contenedor de la pintura previa, sin
 * scripts, y sin `id`/`data-testid` (no duplica anclas ni selectores de los E2E mientras convive con
 * el contenido real recién hidratado). `null` si el contenido no está completo.
 */
export function serializarMainStudio(main: HTMLElement): string | null {
  const copia = main.cloneNode(true) as HTMLElement;
  copia.querySelector(`#${ID_PREPINTADO_STUDIO}`)?.remove();
  for (const el of copia.querySelectorAll(`script, template, dialog, ${SELECTOR_OCULTO}`)) el.remove();
  if (copia.querySelector(SELECTOR_CARGA_PENDIENTE)) return null;
  for (const el of copia.querySelectorAll("[id], [data-testid]")) {
    el.removeAttribute("id");
    el.removeAttribute("data-testid");
  }
  const html = copia.innerHTML.trim();
  if (!html || html.length > TOPE_PREPINTADO_CARACTERES) return null;
  return html;
}

/** Guarda la vista actual de `<main>` para la próxima carga de esta cuenta en esta ruta. */
export function guardarPrepintadoStudio(
  userId: string | null,
  main: HTMLElement | null,
  ruta: { pathname: string; search: string },
): boolean {
  const store = almacen();
  if (!store) return false;
  if (!userId || !main || !rutaConPrepintado(ruta.pathname)) return false;
  const html = serializarMainStudio(main);
  if (!html) return false;
  const entrada: EntradaPrepintado = { u: userId, r: ruta.pathname + ruta.search, h: html, f: diaPrepintado() };
  try {
    store.setItem(CLAVE_PREPINTADO_STUDIO, JSON.stringify(entrada));
    return true;
  } catch {
    // Cuota llena: mejor sin pintura previa que desplazar la cola offline.
    purgarPrepintadoStudio();
    return false;
  }
}

/**
 * Script inline (sin dependencias, sin módulo) que corre al parsear el final de `<main>`, antes del
 * JS de la página. Lee el `userId` de la cookie de `@supabase/ssr` con la misma regla que
 * `leerUsuarioIdDesdeCookieSupabase()` (cookie `sb-<ref>-auth-token`, partida en `.0`, `.1`…, con
 * prefijo `base64-` o JSON plano; `user.id` o el `sub` del JWT).
 */
export const SCRIPT_PREPINTADO_STUDIO = `(function(){try{
var K=${JSON.stringify(CLAVE_PREPINTADO_STUDIO)},ls=window.localStorage,raw=ls.getItem(K);if(!raw)return;
var d=JSON.parse(raw);if(!d||typeof d.h!=="string")return;
function b64(v){try{v=v.replace(/-/g,"+").replace(/_/g,"/");while(v.length%4)v+="=";var s=atob(v),a=new Uint8Array(s.length);for(var i=0;i<s.length;i++)a[i]=s.charCodeAt(i);return new TextDecoder().decode(a)}catch(e){return null}}
function sub(t){if(typeof t!=="string")return null;var p=t.split(".");if(p.length<2)return null;try{var j=JSON.parse(b64(p[1])||"");return typeof j.sub==="string"&&j.sub.trim()?j.sub.trim():null}catch(e){return null}}
function uid(){var g={},re=/^(sb-[a-z0-9-]+-auth-token)(?:\\.(\\d+))?$/i;document.cookie.split(";").forEach(function(c){var i=c.indexOf("=");if(i<0)return;var m=re.exec(c.slice(0,i).trim());if(!m)return;var v=c.slice(i+1).trim();try{v=decodeURIComponent(v)}catch(e){}(g[m[1]]=g[m[1]]||[])[m[2]?+m[2]:0]=v});
for(var k in g){var u=g[k].join("");if(!u)continue;var t=u.indexOf("base64-")===0?b64(u.slice(7)):u;if(!t)continue;try{var o=JSON.parse(t);if(Array.isArray(o)){var s0=sub(o[0]);if(s0)return s0}else if(o){if(o.user&&typeof o.user.id==="string"&&o.user.id.trim())return o.user.id.trim();var s1=sub(o.access_token);if(s1)return s1}}catch(e){}}return null}
var u=uid();if(!u||u!==d.u){ls.removeItem(K);return}
if(d.r!==location.pathname+location.search||window.__gozsHidratado)return;
if(d.f!==${FORMATO_DIA}){ls.removeItem(K);return}
var h=document.getElementById(${JSON.stringify(ID_PREPINTADO_STUDIO)});if(!h||h.firstChild)return;
h.innerHTML=d.h;
}catch(e){}})();`;
