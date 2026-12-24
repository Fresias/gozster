# Etapa 5b · Barrido de controles de vidrio

Rama `feat/studio-ux-etapa-5b`, tres commits de código (más este documento) sobre `feat/studio-ux-etapa-3` (9c3df6e0). Sin PR ni merge.

| Commit | Qué trae |
| :-- | :-- |
| `66d98c9` | Los controles salen de un solo envoltorio; regla que lo traba; aviso legible |
| `b194ff6` | E2E del filtro de Ejercicios en los dos modos |
| `4492f25` | Riel de vidrio con 44 px por destino al tacto |

## Actualización: arreglos posteriores (rama `fix/studio-vidrio-y-pruebas`)

El vidrio sigue apagado. Medido en Chromium con GPU simulada; falta mirarlo en Safari, iPad y un equipo con GPU.

| Qué | Antes | Ahora |
| :-- | :-- | :-- |
| Texto del botón presionado, el peor de los cinco tipos | 1,15:1 (peligro suave, de noche); contorno 2,4:1 | 4,8:1 o más en todos, en los dos temas |
| Borde de campo, buscador y selector | casi sin borde de día | 3:1 o más en los lados rectos, a densidad 1 y 2 |
| Buscador del encabezado | 48 px | 36 px con mouse, 48 con dedo |
| Clic en un botón antes de que baje la librería | se perdía | se repite solo cuando la página responde |
| Controles importados directo | cuatro archivos | uno: el menú de cuenta, deliberado |

- A densidad 1, las puntas curvas de los campos bajan de 3:1 (hasta 1,7:1 en el selector) por el suavizado del trazo de 1 px. Los lados rectos cumplen.
- Las pestañas de «Más gestión de la membresía» usan el envoltorio con `plano`: sus cuatro rótulos no entran en la columna como pestañas de vidrio.
- Prueba: `tests/e2e/studio-vidrio-gpu.e2e.ts`. Necesita la app compilada con `NEXT_PUBLIC_STUDIO_GLASS=on`.

### Suite E2E de Studio, con y sin vidrio

Todos los archivos menos los de Athlete, en Chromium (desktop, desktop-1366, mobile y tablet): 655 pruebas sin vidrio y 659 con vidrio.

| Resultado | Cantidad | Qué son |
| :-- | :-: | :-- |
| Rojos iguales en los dos modos | 28 | Ver la tabla de abajo |
| Solo sin vidrio | 1 | `studio-instant-nav:156`, 31 ms de 30 con cuatro corridas a la vez; sola, pasa |
| Solo con vidrio | 2 | Pruebas atadas al dibujo clásico: `studio-diferidos:52` y `studio-remedicion:157`. Corregidas |

Las pruebas corregidas después se repitieron en los dos modos y pasan. La suite completa no se volvió a correr entera.

### Rojos: causa y arreglo

Ninguno pidió tocar el producto: lo desactualizado era la prueba.

| Prueba | Causa | Arreglo |
| :-- | :-- | :-- |
| `coherencia-datos` 941 y 1071 | Textos viejos de Inicio y ficha | Ya venía corregida en `5d47363`; 6 de 6 en cada modo |
| `studio-v3-base:21` | El minificado escribe `#FFF` | `tokenStudio` devuelve el color entero |
| `studio-plantillas-genericas` | Interceptaba la tabla; la app relee con `vista_planes_rutinas` | Intercepta la RPC y busca el aviso por `data-testid` |
| `a11y-wcag:343` | Tocaba Escape antes de que React tomara la página: el menú cerraba sin devolver el foco (9 de 30; con la página lista, 0 de 30) | Espera la página lista |
| `studio-ficha-cascada` 231 y 296 | La adherencia llega en `ficha_alumno` | Retiene esa RPC |
| `studio-ficha-ejercicio-pie:98` | La siembra corría dentro del marco del video, sin red | Siembra solo en la app |
| `studio-ficha-volver:21` | La página que se deja tiene un Cobros montado y oculto, que suelta al salir | Mira el filtro visible y exige que al final quede uno |
| `studio-tactil-alta:10` | Esperaba animaciones de una sección oculta, que no terminan; después medía el interruptor «Beca» (40 × 24) y no su etiqueta | Espera las del diálogo; mide la etiqueta y prueba que tocarla en los bordes lo cambia |
| `studio-v3-movimiento:134` | Mobile: Ranking está en «Más». Tablet: se presenta como iPad, donde Studio no anima (GOZS-1384) | Va por «Más»; en iPad afirma que no anima |
| `studio-v3-movimiento:172` | Tablet: igual | Afirma que la transición está desactivada |
| `studio-datos-una-vez` 93 y 121 | Títulos viejos; la lista de rutinas se pide al entrar a Rutinas | Exige que se pida una sola vez y suma las RPC nuevas al control |
| `regresion-visual-viewports:151` | Datos sin clases, `data-testid` que ya no existen, y el stub no atiende Realtime | Usa los datos comunes de Studio y la barra que corresponde a cada ancho |

**Siguen en rojo**

| Prueba | Por qué |
| :-- | :-- |
| `constructor-reps-tablero`, `qa-constructor-*`, `rutinas-un-viaje-opt07` (11 rojos) | De la sesión de rutinas |
| `agenda-feriados-gozs-1247` (2) | De la sesión de Agenda |
| `qa-prelaunch-dev-badge` (5) | Hay que correrla con `E2E_EXPECT_APP_ENV=production` contra este build: así pasan las 5 |
| `studio-recarga-caliente:61` | **Para revisar.** El directorio de React aparece a los ~341 ms (límite: 150 desde que carga React). Da lo mismo antes de los mockups. Es probable que sea la espera de 300 ms que React pone entre dos revelados. La pintura previa muestra los datos antes: `studio-recarga-prepintado`, que pide 80 ms, pasa sola |
| `studio-recarga-prepintado:220` | Solo con la máquina cargada; sola, pasa |
| `qa-prelaunch-flujos-criticos:262` | Inestable, de Athlete: 1 de 16 al recargar (`ERR_ABORTED`). Sin investigar |

### Inicio → Rutinas

**Sin vidrio no hay regresión.** La prueba del repo, en la misma máquina y con las versiones intercaladas:

| Versión | Tandas 1 y 2 (24 clics) | Tanda 3, orden invertido (16 clics) | CPU a un cuarto, medidor aparte |
| :-- | :-: | :-: | :-: |
| Antes de los mockups (`9035153`) | 17,9 ms | 19,1 ms | 93,9 ms |
| Con los mockups (`ab0cf36`) | 18,5 ms | 26,9 ms | 85,8 ms |
| `1efd71f0` | 19,6 ms | 19,2 ms | 88,2 ms |
| Esta rama | 19,3 ms | 19,4 ms | 89,4 ms |
| Esta rama, **con vidrio** | **30,3 ms** | — | 149,1 ms |

- El mismo código (`ab0cf36`) dio 18,5 y 26,9 ms en dos tandas: la diferencia de 26 a 28,5 entra en ese ruido. Estilo y layout son iguales en todas (unos 4,5 y 1 ms).
- **Con vidrio no cumple los 30 ms** (13 de 24 clics los pasan). El perfil muestra unos 40 ms más de JS dentro del clic con la CPU a un cuarto, repartidos en montar las piezas de la librería en Rutinas. Hay que resolverlo antes de prender el vidrio; lo más directo es montar Rutinas oculta en ocio, como Cobros (`PREMONTADAS` en `seccion-cliente.tsx`).

Lo que sigue describe la Etapa 5b como se entregó. En «Qué mirar para decidir D1», los dos primeros puntos de «Equipo con GPU» ya están corregidos.

## Qué tiene que hacer el PM

1. Integrar la rama junto con las etapas 1 a 5a (base: `feat/studio-ux-etapa-3`, `9c3df6e0`).
2. Si entra también `feat/studio-ux-mockups`, quitar de `CONTROL_DIRECTO_PERMITIDO` las líneas que la prueba señale.
3. No prender el vidrio: D1 se decide con la lista de «Qué mirar para decidir D1», en Safari, iPad y un equipo con GPU.
4. El merge a `develop` necesita la aprobación de Gabriel y CI en verde.

Las capturas (antes y después, claro y oscuro) no están en el repo por su peso, unos 26 MB: las tiene Gabriel en `etapa-5b-pm.zip`.

## Qué cambió
1. **Un solo origen.** Botones, pestañas y menús pasan por `@/components/coach/glass`. Lo que se repite por fila o tarjeta lleva `plano`: sin vidrio en los dos modos, para no montar decenas de lentes.
2. **Sin controles duplicados.** Los 15 campos de la Agenda, las dos tiras y el filtro de Rutinas, y las acciones de fila de Cobros ya no llevan el control clásico adentro. `VidrioAlAbrir` vive en `coach/glass`; `StudioAviso` se quitó.
3. **Regla.** `studio-v3-deuda-visual.spec.ts` falla si una pantalla importa `ui/button`, `ui/tabs` o `ui/dropdown-menu`. También falla si queda un permiso que ya no se usa.
4. **Aviso.** Tapa el 88 % de lo que tiene detrás (antes 60 %). El texto pasa 4,5:1 sobre negro y sobre blanco, en claro y oscuro.
5. **Repaso visual con vidrio.** Borde en selectores y acciones de fila sin GPU, buscar redondo en el celular como su vecino, aire entre texto y flecha del selector, y 44 px en el riel con dedo.

Con el vidrio apagado: 44 de 44 capturas idénticas, píxel a píxel. El vidrio sigue apagado por defecto.

## Para integrar con `feat/studio-ux-mockups`
En `src/__tests__/helpers/studio-v3-deuda.ts`, `CONTROL_DIRECTO_PERMITIDO` lista como temporales `coach-studio-view.tsx`, `isla-administrativa.tsx` e `isla-routine-workbench.tsx`. Si esa rama deja de importar un control directo, la prueba pide quitar su línea: es lo esperado.

## Pruebas adaptadas a la estructura nueva
- `studio-glass-agenda`: los campos de los diálogos se exigen planos, y los dos botones, de vidrio.
- `studio-glass-barrido`: cada envoltorio en los dos modos; dentro de una fila todo `Studio*` tiene que ser `plano`.
- `studio-glass-secciones`: pestañas de Rutinas con `StudioTabsSeccion`; se agrega el contraste del aviso.
- `studio-glass-envoltorios`: el selector mide 40 px por defecto en los dos modos (con vidrio medía 36).
- `coach-studio-v2`, `coach-studio-v2-ui` y `student-pain-alerts-testeo`: buscan `StudioButton` y `StudioTabs` en vez de `Button` y `Segmented`.
- E2E `studio-ejercicios-gozs-1501`: elige la opción con `elegirEnFiltro`.

## Gate
En verde sobre `4492f25`, contra `origin/develop`: typecheck, build y 8956 de 8956 pruebas. Sello `918591301e945ffd`. La capa `e2e-smoke` del gate se omitió; los E2E se corrieron aparte (ver «Rojos conocidos de E2E»).

## Respuestas para el PM

**¿Cambia algo para los usuarios hoy?** No. El vidrio sigue apagado y apagado se ve igual que antes.

**¿Por qué los formularios de la Agenda perdieron el vidrio?** Por D2: ventanas y formularios planos, salvo el botón.

**¿Por qué quedan tres envoltorios con contenido clásico adentro?** El riel y el buscador del encabezado reciben la barra y el buscador enteros, que no tienen un control equivalente. Alumnos es de la otra sesión.

**¿Y el menú de cuenta?** `studio-shell.tsx` sigue importando `ui/dropdown-menu`: es el menú de la barra lateral clásica, que solo existe con el vidrio apagado.

**¿Los chips?** No tienen envoltorio y siguen planos. No se creó uno.

**¿Los campos de Ranking en escritorio?** Siguen planos: llevan rótulo visible, como un formulario. En el celular, Ranking ya usaba selectores de vidrio y no se tocó.

**¿Performance?** JS inicial: 847,5 KB de 851 KB (la Etapa 3 medía 846,8 KB). El vidrio sigue diferido. No se midió la fluidez en un equipo con GPU.

**¿Algo visto y no tocado?** En Ejercicios, en el celular, la etiqueta «Ejercicio propio: te sugerimos usar la biblioteca oficial» se sale de la tarjeta. Pasa con y sin vidrio y viene de antes.

## Qué mirar para decidir D1

**Safari (Mac)**
- Aviso sobre un botón negro y sobre una tabla: se lee en claro y en oscuro.
- Selector de Rutinas y de Ejercicios: abre, elige y vuelve a «Todos».
- Foco con Tab: el anillo se ve en campo, selector y botón.

**iPad**
- Riel: cada destino se toca sin errar (44 px) y el dibujo del vidrio acompaña ese alto.
- Cobros: el primer toque en «Renovar» abre el pago, sin que la fila cambie bajo el dedo.
- Agenda: abrir y cerrar «Nueva clase» varias veces, sin halo en los botones ni demora.

**Equipo con GPU**
- Botón de contorno presionado, en oscuro: en la GPU simulada el fondo se aclara y el texto blanco pierde contraste. Si se nota, corregirlo antes de prender el vidrio.
- Buscadores en claro: con GPU casi no tienen borde. Decidir si alcanza.
- Desplazar Cobros y Ejercicios: sin saltos.

## Rojos conocidos de E2E (Etapa 5b)

Corrida: 494 pruebas de las pantallas tocadas, proyectos desktop, desktop-1366, mobile y tablet, en Chromium.
La comparación es contra un clon limpio de `feat/studio-ux-etapa-3` (9c3df6e0), con las mismas pruebas y el mismo equipo.

**No hay ningún rojo atribuible a esta rama.** Cada rojo de la tabla también falla en la Etapa 3, salvo los inestables que se explican abajo.

La corrida completa es de `b194ff6`. Después entró `4492f25` (una regla de CSS del riel): con él se repitieron solo la prueba de 44 px y las del riel, con vidrio, y pasaron las 44.

| Prueba | Proyecto | Apagado | Prendido | Etapa 3 |
| :-- | :-- | :-: | :-: | :-: |
| `agenda-feriados-gozs-1247.e2e.ts:115:7` GIVEN la agenda en diciembre WHEN el coach navega a enero del año siguiente THEN carga los feriados del año nu | desktop | rojo | rojo | igual |
| `agenda-feriados-gozs-1247.e2e.ts:81:7` GIVEN /studio/agenda con fixtures.feriados WHEN llega a networkidle y pasan 10 s sin interacción THEN muestra  | desktop | rojo | rojo | igual |
| `coherencia-datos.e2e.ts:1071:7` C8: Alumno sin dolores no muestra badges espurios en Bandeja, Directorio ni Ficha (1.5m) | desktop | rojo | rojo | igual |
| `coherencia-datos.e2e.ts:941:7` C5: Mismo nivel de dolor (alto) y estado (Pendiente) en Bandeja, Directorio y Ficha (1.5m) | desktop | rojo | rojo | igual |
| `constructor-reps-tablero-gozs-1488.e2e.ts:106:5` GOZS-1488 (trampa): unilateral desde el tablero persiste al volver a la diaria y guardar | desktop | rojo | rojo | igual |
| `qa-constructor-ciclo-vida.e2e.ts:210:7` desktop 1440×900: editar una rutina sin sesiones se guarda en el lugar | desktop | rojo | rojo | igual |
| `qa-constructor-ciclo-vida.e2e.ts:215:9` @mobile editar una rutina sin sesiones se guarda en el lugar | mobile | rojo | rojo | igual |
| `qa-constructor-ciclo-vida.e2e.ts:267:7` desktop 1440×900: clonar una plantilla no toca la original y asigna nombres únicos | desktop | rojo | rojo | igual |
| `qa-constructor-ciclo-vida.e2e.ts:392:7` desktop 1440×900: guardar la misma rutina en dos pestañas avisa conflicto (GZ011) y no pisa cambios | desktop | rojo | rojo | igual |
| `qa-constructor-crear-rutina.e2e.ts:416:9` @mobile coach arma Hipertrofia 4 días, guarda, recarga, asigna y la alumna la ve igual (5.0m) | mobile | rojo | rojo | igual |
| `qa-constructor-errores-humanos.e2e.ts:427:7` desktop 1440×900: valores absurdos campo por campo — qué valida la UI, qué rechaza la BD y qué pasa en silenci | desktop | rojo | rojo | igual |
| `qa-constructor-modificar-ejercicios.e2e.ts:109:7` desktop 1440×900: coach agrega, borra, edita y reordena la rutina; persiste y la alumna la ve igual | desktop | rojo | rojo | igual |
| `qa-constructor-modificar-ejercicios.e2e.ts:115:9` @mobile coach agrega, borra, edita y reordena la rutina; persiste y la alumna la ve igual (5.0m) | mobile | rojo | rojo | igual |
| `qa-stage4-isla-salud-cobros-agenda.e2e.ts:142:7` UX-F: Alumno sin dolor activo (Ezequiel Paredes) muestra alert-salud-empty 'Sin dolores activos' (1.5m) | desktop | rojo | rojo | igual |
| `qa-stage4-isla-salud-cobros-agenda.e2e.ts:166:7` UX-F (GOZS-1244 trampa): Molestias ya ATENDIDO o RESUELTO no figuran como pendientes en Inicio ni inventan dat | desktop | rojo | rojo | igual |
| `qa-stage4-isla-salud-cobros-agenda.e2e.ts:235:7` UX-C: DataTable paginada con 15 contratos por página, orden por vencimiento y registro reactivo de pago | desktop | rojo | rojo | igual |
| `qa-stage4-isla-salud-cobros-agenda.e2e.ts:325:7` UX-A: Grilla horaria adaptativa (17:00-21:00), detalle de clase y diálogo modal de cancelación | desktop | rojo | rojo | igual |
| `qa-stage4-isla-salud-cobros-agenda.e2e.ts:76:7` UX-F: Isla de Salud con EVA, alternancia en tiempo real de Segmented y autoguardado de notas (1.5m) | desktop | rojo | rojo | igual |
| `regresion-visual-viewports.e2e.ts:151:7` @multi-viewport Auditoría visual completa de las 8 vistas críticas | desktop | rojo | rojo | igual |
| `regresion-visual-viewports.e2e.ts:151:7` @multi-viewport Auditoría visual completa de las 8 vistas críticas | desktop-1366 | rojo | rojo | igual |
| `regresion-visual-viewports.e2e.ts:151:7` @multi-viewport Auditoría visual completa de las 8 vistas críticas | mobile | rojo | rojo | igual |
| `regresion-visual-viewports.e2e.ts:151:7` @multi-viewport Auditoría visual completa de las 8 vistas críticas | tablet | rojo | rojo | igual |
| `rutinas-un-viaje-opt07.e2e.ts:19:5` OPT-07: guardar una rutina desde el constructor hace 1 pedido (rpc/guardar_rutina_con_arbol) y ninguno a plane | desktop | rojo | rojo | igual |
| `studio-biblioteca-v12-fix-gozs-1395.e2e.ts:246:7` Hallazgos 2, 3 y 4: VideoFrame 16:9 sin solape, chips de código v1.2 legibles y contador móvil consistente en  | desktop | rojo | rojo | igual |
| `studio-datos-una-vez-gozs-1299.e2e.ts:121:7` las secciones con datos propios (Ranking, Cobros, Documentación, Historial) también cambian con 1 ViewTransiti | desktop | rojo | rojo | igual |
| `studio-datos-una-vez-gozs-1299.e2e.ts:93:7` Inicio → Rutinas → Métricas → Agenda → Inicio: 1 ViewTransition y 0 pedidos del dataset por cambio | desktop | rojo | rojo | igual |
| `studio-ficha-ejercicio-pie-gozs-1491.e2e.ts:98:7` Cerrar y Añadir/Sustituir quedan fijos, completos y sin superponerse con descripción larga y video | desktop | rojo | rojo | igual |
| `studio-ficha-volver-gozs-1490.e2e.ts:21:7` desde Cobros con el filtro «Vencidos»: Volver regresa a Cobros con el filtro activo | desktop | rojo | verde | igual |
| `studio-recarga-prepintado-gozs-1560.e2e.ts:216:7` presupuesto: mediana de DCL ≤ 40 ms y de UI útil ≤ 80 ms en 17 reaperturas, sin esqueletos | desktop | rojo | rojo | igual |
| `studio-remedicion-fase4-gozs-1380.e2e.ts:153:7` getAnimations() = 0 en /studio (también con un menú abierto), ranking funcional y dashboard | desktop | verde | rojo | igual |
| `studio-v3-armazon.e2e.ts:77:9` 1 · un solo h1 por pantalla en las 10 rutas a 390 px | desktop | rojo | verde | igual |
| `studio-v3-base.e2e.ts:21:9` tokens del ámbito (light) | desktop | rojo | rojo | igual |
| `studio-v3-base.e2e.ts:21:9` tokens del ámbito (light) | desktop-1366 | rojo | rojo | igual |
| `studio-v3-base.e2e.ts:21:9` tokens del ámbito (light) | mobile | rojo | rojo | igual |
| `studio-v3-base.e2e.ts:21:9` tokens del ámbito (light) | tablet | rojo | rojo | igual |
| `studio-v3-contrato.e2e.ts:62:9` /studio/ingresos (L09): un solo h1 visible | desktop-1366 | rojo | verde | igual |
| `studio-v3-contrato.e2e.ts:62:9` /studio/cobros (L05): un solo h1 visible | tablet | rojo | verde | inestable |
| `studio-v3-movimiento.e2e.ts:134:7` cambio de sección: lo viejo sale en 150 ms y lo nuevo entra en 450 ms cuando lo viejo ya se fue (150 ms de ret | mobile | rojo | rojo | igual |
| `studio-v3-movimiento.e2e.ts:134:7` cambio de sección: lo viejo sale en 150 ms y lo nuevo entra en 450 ms cuando lo viejo ya se fue (150 ms de ret | tablet | rojo | rojo | igual |
| `studio-v3-movimiento.e2e.ts:172:7` animacionesVivas ignora solo lo finished de ::view-transition*; una finished suelta o una de ::view-transition | tablet | rojo | rojo | igual |

### Arreglados en esta rama

`studio-v3-contrato.e2e.ts:47` en tablet con vidrio («con dedo, ningún control por debajo de 44 px»): 10 rojos en la Etapa 3, 0 acá.

### Inestables

«Un solo h1 visible» (`studio-v3-contrato:62` y `studio-v3-armazon:77`) falla en una ruta distinta en cada corrida. Repetido tres veces con el vidrio apagado: 10 de 126 en esta rama y 7 de 126 en la Etapa 3.

### Sin correr

WebKit y Safari (no están instalados en este equipo) y el resto de la suite, fuera de las pantallas tocadas.
