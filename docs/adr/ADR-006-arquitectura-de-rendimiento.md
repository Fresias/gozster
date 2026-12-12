# ADR-006 · Arquitectura de rendimiento: región única, Studio con shell estático y caché por vista, Athlete local-first por versión

- **Estado:** aceptado (Gabriel, 2026-12-12; épica GOZS-1433)
- **Fecha:** 2026-12-12
- **Base:** `develop` en `05b6fb4`
- **Reemplaza:** el `decision_marco` del informe de rendimiento v1 («Studio = server-first + PPR + RPCs por vista; Athlete = local-first + SWR»)

## Contexto

GOZSter tiene dos superficies con necesidades opuestas: Coach Studio (web, un entrenador con muchas pantallas de gestión) y Athlete App (PWA que se usa en el gimnasio, con mala señal). Los usuarios están en Argentina; Supabase y las funciones de Vercel están en EE. UU.

Lo medido hasta acá (GOZS-1400, GOZS-1415 y la revisión del 2026-12-12):

- El tiempo de datos es sobre todo viaje: 16–109 ms en la base contra ~300 ms vistos desde el navegador.
- Studio ya carga su dataset en 1 viaje y lo entrega al navegador sin bloquear el layout. Todas las escrituras salen del navegador a Supabase por RPC con RLS; no hay Server Actions.
- Athlete guarda el plan en el teléfono, pero no lo muestra hasta que responde Auth, y el service worker espera a la red para el documento.
- Con 500 mil series, la RLS con funciones por fila y dos lecturas que recorren todo el historial son los únicos puntos de la base que no escalan.

## Decisiones del dueño (2026-12-12)

- **DEC-1:** se muda todo (Supabase dev y prod y las funciones de Vercel) a una región más cercana a los usuarios (GOZS-1434).
- **DEC-2:** el modo local de Athlete es una feature obligatoria por la intermitencia de señal en el gimnasio. Se acepta mostrar lo guardado durante el viaje a Auth aunque la sesión esté revocada (GOZS-1440).
- **DEC-3:** se adopta este marco en lugar del `decision_marco` del informe v1.
- **DEC-4:** los Web Vitals se guardan en un registro propio (tabla sin datos personales), no en Speed Insights (GOZS-1436).

## Decisión

1. **Una sola región.** Supabase (dev y prod) y las funciones de Vercel quedan en la misma región, la más cercana a los usuarios. La región de las funciones se versiona en `vercel.json`.

2. **Studio: shell estático, datos en streaming, caché de cliente por vista.**
   - El armazón se prerenderiza (`cacheComponents`) y no contiene datos de ningún usuario.
   - Los datos llegan por streaming dentro de `<Suspense>`; el dataset compartido sigue viniendo del layout en 1 viaje.
   - El store de cada sección es la caché de navegación, con marcas de frescura. Volver a una sección no vuelve al servidor si el dato es fresco.
   - Se crea una RPC por vista, con paginación por keyset, **solo** para los datos que crecen con la cantidad de alumnos o con el tiempo.
   - Las escrituras siguen yendo del navegador a Supabase por RPC con RLS. Después de escribir se actualiza el store con la respuesta o se recarga por la RPC de 1 viaje.

3. **Athlete: local-first por versión.**
   - Lo guardado en el teléfono se muestra con la identidad local; el servidor valida en paralelo y, si la sesión no vale, lo mostrado sale de pantalla y se va a `/login`.
   - El service worker sirve el shell de `/athlete` desde caché y lo reemplaza de forma atómica cuando hay un build nuevo.
   - Una RPC `sync_alumno` recibe la versión de cada bloque (plan, sesiones, clases, racha) y devuelve cada bloque entero solo si cambió.
   - Las escrituras siguen por la cola offline existente.
   - Realtime avisa que algo cambió; no transporta datos.
   - La persistencia sigue en localStorage mientras lo guardado sea chico.

4. **Base: RLS por conjuntos y resúmenes solo donde hay un recorrido completo.**
   - Los helpers de RLS que no dependen de la fila van envueltos en `(SELECT …)`.
   - Los que dependen de la fila se reemplazan por pertenencia a un conjunto calculado una vez por consulta, y las tablas hijas que más crecen llevan el dueño desnormalizado.
   - Se mantiene de forma incremental solo lo que hoy recorre todo el historial (frontera de marcas, que sirve a estancados y a `v_prs`).

5. **Reglas transversales.**
   - Ninguna lectura con la sesión del usuario se guarda en una caché compartida del servidor.
   - Dinero: siempre lectura de la propia escritura.
   - `service_role` nunca se usa para saltear RLS en lecturas de producto.
   - Toda migración de RLS trae un test que compara el aislamiento antes y después.
   - No se agrega una dependencia para algo que el framework ya trae.

## Alternativas descartadas

| Alternativa | Por qué no |
|---|---|
| **Studio server-first con Server Actions y store solo de UI** (informe v1) | Reescribe el camino de escritura sin ganancia medida; con `staleTimes.dynamic: 0` cada cambio de sección sería un viaje al servidor; la variante con caché por usuario no existe, porque `"use cache: private"` no persiste entre requests en Next 16.5 |
| **Dataset monolítico con caché de servidor por usuario** | Misma razón: no hay caché de servidor por usuario compatible con RLS |
| **Delta sync por cursor con tombstones** (informe v1) | Los datos del alumno son chicos y de un solo dueño. La versión por bloque da 1 viaje y ~150 bytes sin cambios sin `deleted_at`, índices ni el riesgo de huecos |
| **IndexedDB para el store de Athlete** (informe v1) | Lo persistido está acotado; la hidratación síncrona es la que permite pintar el plan en el primer render. Se reconsidera si supera 2 MB |
| **Motor de sincronización gestionado** | Un servicio, un costo y otra superficie de RLS para un problema que no lo necesita |
| **Rol desde el JWT en las policies** | Después de envolver los helpers el rol se resuelve una vez por consulta; lo que queda por ganar no paga el riesgo de un rol vigente hasta el refresco del token |
| **No mudar la base y compensar con caché** | El techo queda fijado por la distancia, y el login y las lecturas del navegador no mejoran |

## Consecuencias

**A favor**
- El mayor cambio de latencia (la región) se hace una vez y beneficia a las dos superficies.
- Studio conserva el modelo que ya funciona y gana primer pintado desde el CDN.
- Athlete abre con lo que tiene en el teléfono, con o sin señal.
- La base deja de depender del tamaño del historial en las lecturas de todos los días.

**En contra y riesgos**
- Mudar la base invalida sesiones y obliga a actualizar variables, secretos y respaldos.
- Mostrar datos locales antes de validar la sesión cambia una decisión previa (GOZS-1110) y requiere aceptación explícita.
- El dueño desnormalizado y la tabla de marcas agregan triggers que hay que mantener y reconciliar.
- El shell estático exige que nada del armazón dependa del usuario; se fija con un test.
- Si `proxy.ts` agrega un viaje lejano, el shell estático no baja el TTFB hasta que la región esté resuelta (medición M-08).

## Cómo se valida

Cada meta tiene un ID `E-nn` en el roadmap, con su medición. El cierre es con datos de usuarios reales (p75 de LCP, INP y TTFB por ruta durante 7 días) y con el benchmark de volumen de RLS repetido antes y después de cada migración de policies.

## Cuándo se revisa

- Si aparece edición colaborativa o conflictos de escritura sin señal: reconsiderar un motor de sincronización.
- Si un bloque de `sync_alumno` pasa de unos cientos de KB o cambia varias veces por minuto: reconsiderar deltas.
- Si una escritura nueva necesita un secreto de servidor: Server Action para esa escritura.
