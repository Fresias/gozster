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
- La suite completa en los dos modos y la demora de Inicio → Rutinas están en la sección siguiente.

## Suite completa y rendimiento (rama `fix/studio-pruebas-rojas`)

Suite de Studio en Chromium contra el doble de Supabase, unas 620 pruebas, antes de los arreglos: 50 rojos sin vidrio y 29 con vidrio. La segunda corrida ya tomó algunos arreglos de pruebas, así que los totales no se restan entre sí.

| Prueba | Causa | Arreglo |
| :-- | :-- | :-- |
| `studio-v3-base:21` | El build acorta `#FFFFFF` a `#FFF` | La prueba compara en seis cifras |
| `studio-plantillas-genericas` | La lista de planes sale de `vista_planes_rutinas`; la prueba simulaba la tabla. Con vidrio no existe `.s-toasts` | Simula la función y busca `studio-avisos` |
| `studio-v3-movimiento:134` y `:172` | En el celular Ranking está en la hoja «Más»; `tablet` se presenta como iPad y ahí Studio no anima | La prueba abre «Más» y en iPad exige cero animaciones |
| `studio-datos-una-vez` | El arranque ya no lee tabla por tabla y entre secciones cliente no hay transición | Dos vueltas completas: ninguna lectura se repite |
| `studio-ficha-cascada:231` y `:296` | La adherencia llega en `ficha_alumno` | La prueba retiene ese pedido |
| `studio-ficha-volver:24` | Queda un instante la copia anterior de Cobros, oculta | Mira la que se ve |
| `studio-biblioteca-v12`, `studio-ficha-ejercicio-pie` | La preparación escribía `localStorage` también en el marco de YouTube, bloqueado en este equipo | Solo escribe en la app |
| `regresion-visual-viewports` | El doble no tiene Realtime ni clases sembradas; en 768 hay riel, no barra inferior | Se siembran clases y se corrige el corte |
| `studio-tactil-alta` | **Producto:** el interruptor «Beca» medía 40 × 24 con el dedo. Además la prueba se colgaba esperando todas las animaciones de la página | 44 × 44 de área tocable, mismo dibujo; la prueba espera solo las del diálogo |
| `studio-remedicion-fase4:157` (solo con vidrio) | Buscaba el menú de cuenta clásico | Usa el ayudante de los dos modos |
| `studio-diferidos-sin-red:52` (solo con vidrio) | Los avisos de vidrio no llevan `data-testid`; el aviso y «Reintentar» sí se ven | La prueba los busca por texto y rol |
| `studio-instant-nav:347` (solo con vidrio) | **Producto:** el riel redibujaba todos sus botones dos veces por cambio de sección | Destinos, grupos y cuenta memorizados |
| `qa-prelaunch-dev-badge` | Espera un build de desarrollo | Ninguno: con `E2E_EXPECT_APP_ENV=production` pasa |

`coherencia-datos` y `a11y-wcag` ya pasaban en los dos modos.

### Rojos que quedan

- **Constructor de rutinas** (`qa-constructor-*`, `constructor-reps-tablero`, `rutinas-un-viaje`): son de `fix/studio-constructor-rutinas`.
- **`studio-recarga-caliente:61`** (unos 285 ms, tope 150), igual en la Etapa 3 (302 ms). React no muestra un `Suspense` antes de los 300 ms de empezada la navegación; con React cargado a los 80 ms, esa espera domina. No depende de la red: con `sync_studio` demorado 2 s da lo mismo. El entrenador ve la copia guardada desde el principio, pero todavía no puede usarla.
- **Tiempos al límite en este equipo:** `studio-recarga-prepintado:220` (DCL de 43 a 44 ms, tope 40) y `studio-instant-nav:229` y `:573`.
- **`studio-instant-nav:347` con vidrio** pasa 6 de 8 (antes 0 de 6; en la Etapa 3, 0 de 6). Sin vidrio, 6 de 6.

Con los arreglos, la suite con vidrio, sin las pruebas del constructor, da 585 en verde y 5 en rojo: cuatro de tiempo (`instant-nav:229` y `:573`, `recarga-caliente:61`, `recarga-prepintado:220`) y `diferidos-sin-red:52`, que se arregló después y pasa 4 de 4 en cada modo. Sin vidrio se repitieron los archivos tocados, no la suite entera.

Sin corregir: con vidrio, la región de avisos y su botón de cerrar se anuncian en inglés («Notifications», «Close»). Está en `components/liquid-glass/glass-toast.tsx`.

### Inicio → Rutinas con vidrio

Medianas del clic al título nuevo, versiones alternadas en la misma máquina. Este equipo es más lento que el de la medición anterior: valen las diferencias, no los valores.

| Tanda | Etapa 3 (`9c3df6e0`) | Mockups (`e353ae07`) | Rama antes del riel | Rama con el riel |
| :-- | :-: | :-: | :-: | :-: |
| 1 (n = 25) | 38,3 | 41,8 | 42,5 | |
| 2 (n = 50) | 45,6 | 46,6 | 50,8 y 49,9 (dos copias iguales) | |
| 3 (n = 45) | 44,3 | | 45,2 | 44,0 |

- Mockups contra Etapa 3, tanda 2: +1,0 ms (IC 95 % de −2,9 a +5,0). React dibuja lo mismo en las dos: 273 componentes, 116 nuevos.
- Rama final contra Etapa 3: −0,3 ms (IC 95 % de −5,0 a +3,0). La tanda 2 había dado +5,2 (de +1,8 a +9,1) y no se repitió en la 3.
- La misma versión varió de 38 a 46 ms entre tandas: más que la diferencia buscada.
- **Para decidir D1:** acá el vidrio cuesta unos 14 ms por clic (38,3 contra 24,9 en la Etapa 3) y supera el límite de 30 en todas las muestras. Hay que medirlo en un equipo real antes de prenderlo.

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
