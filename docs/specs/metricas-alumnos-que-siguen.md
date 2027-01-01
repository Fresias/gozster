# Métricas: «Alumnos que siguen» (permanencia de una cohorte)

Tarjeta de Métricas (`/studio/dashboard`) que sigue a las altas de un mes durante los 6 meses siguientes.
Componente `CurvaPermanencia` (`src/components/coach/curva-permanencia.tsx`), reglas en
`src/lib/permanencia-cohorte.ts`, dato de `public.obtener_permanencia_cohortes`
(`supabase/migrations/20261231268000_metricas_permanencia_cohorte.sql`).

## Definiciones

| Concepto | Regla | Fuente |
|---|---|---|
| **Cohorte** | Los alumnos (`es_alumno`) cuyo alta cae en un mes del calendario del gimnasio (Buenos Aires). | `perfiles.created_at` |
| **Cohortes elegibles** | Los 12 últimos meses **cerrados**. El mes en curso todavía suma altas y no entra. | `now()` en la base |
| **Sigue en el mes k** | No estaba dado de baja al cierre del mes k después del alta. Dado de baja = membresía `INACTIVA` o `BAJA` con `fecha_baja`, como en `obtener_kpis_negocio`. | `perfiles.estado_membresia`, `perfiles.fecha_baja` |
| **Meses cumplidos** | Meses ya cerrados después del alta, de 0 a 6. Con menos de 6 la cohorte está **en curso**: se dibuja hasta el último mes cerrado y la tarjeta lo dice. | RPC |
| **Tramo firme** | Desde el primer mes a partir del cual ningún mes pierde más de un alumno. Si el último mes cerrado todavía perdió más de uno, o ya no sigue nadie, no hay tramo firme. | `pasoFirme` |
| **Cohorte que se abre** | La más nueva que ya cumplió los 6 meses y tiene altas. | `cohortePorDefecto` |

Ejemplo: 20 altas en mayo; siguen 17, 15, 14, 14, 13 y 13. Entre el alta y el mes 2 se fueron de a 3 y de a 2;
desde el mes 2 ningún mes perdió más de uno: «13 de 20 siguen después de 6 meses», firme desde el mes 2.

## Límites del dato

No hay una foto mensual de las membresías. `fecha_baja` es el estado **de hoy** y la reactivación la borra:

- quien se fue y volvió cuenta como que siguió todos los meses;
- la actividad del filtro es la que el alumno tiene hoy, no la que tenía en el alta;
- una persona movida a otra organización deja de contar en la cohorte de la anterior.

Si hiciera falta la historia real, la salida es una tabla de resumen mensual mantenida por `pg_cron`
(como `private.directorio_alumnos_resumen`), que empieza a valer desde el día en que se crea.

## Quién ve qué

La función es `SECURITY INVOKER`: lee `perfiles` con la RLS de quien llama (ADR-008), y además filtra la
cartera de forma explícita.

| Rol | Cuenta |
|---|---|
| HEAD_COACH | Todos los alumnos de su organización. |
| COACH | Solo sus alumnos asignados (titular o apoyo), con o sin «ve finanzas». Él mismo no cuenta aunque también entrene. |
| ALUMNO | Nada: la base responde `42501`. |

Nunca se ven alumnos de otra organización. La tarjeta no muestra nombres ni montos: son conteos.

## Filtro y números

- La tarjeta **obedece el filtro de actividad de la página** (Todas, Funcional, Boxeo, Rutina online) y no trae
  un segundo filtro. La actividad sale de la misma proyección que usa el directorio de alumnos.
- **Regla de números de Inicio** (`inicio-fichas-definiciones.md`): personas hasta 999 altas; desde 1.000,
  porcentajes de las altas del mes (`formatearPorcentaje`, sin decimales). Decide la cohorte entera: una misma
  curva no mezcla personas y porcentajes. La nota al pie dice lo mismo que se muestra.

## Carga

Se lee al entrar a Métricas, nunca en el arranque de Studio (ADR-007): si la página se abre directo, espera a
`sync_studio`. Un solo pedido trae las 12 cohortes; cambiar de mes no vuelve a pedir. Caché de 30 s por coach y
actividad (`permanenciaCohortesCache`).

Estados: carga (esqueleto), error con «Reintentar», sin conexión, sin altas en 12 meses, cohorte sin altas,
cohorte del mes pasado (todavía no cerró ningún mes) y cohorte en curso.

## Lectura sin mouse

- Tabla alternativa con los 7 puntos para el lector de pantalla.
- La zona del gráfico se enfoca con Tab y se recorre con las flechas, Inicio y Fin; anuncia «Mes 3: 14 alumnos».
- En el celular, un toque sobre el gráfico muestra el mes más cercano y la lectura queda a la vista.
- El texto es HTML (12 px o más): no se achica con la tarjeta.
