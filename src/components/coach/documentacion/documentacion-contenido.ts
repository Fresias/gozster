// Contenido de la guía Documentación (GOZS-142). Texto para el dueño/entrenador: sin jerga técnica.
// Cada afirmación está verificada contra supabase/migrations/ y docs/GLOSSARY.md.
import type { EjemplosDocumentacion } from "@/lib/documentacion-ejemplos";
import { fechaCorta } from "@/lib/fechas-ar";
import { CUOTA, estadoCuotaDe } from "@/lib/estado-cuota";

export const SECCIONES = [
  { id: "para-que-sirve", titulo: "Para qué sirve" },
  { id: "glosario", titulo: "Glosario" },
  { id: "mapa", titulo: "Mapa" },
  { id: "fichas", titulo: "Fichas" },
  { id: "recorridos", titulo: "Recorridos" },
  { id: "metricas", titulo: "Métricas" },
  { id: "quien-ve-que", titulo: "Quién ve qué" },
  { id: "preguntas", titulo: "Preguntas" },
] as const;

export const GLOSARIO: ReadonlyArray<readonly [string, string]> = [
  ["Alumno", "Persona que entrena con GOZS. Ve su rutina, registra sus entrenamientos y reserva clases."],
  ["Entrenador", "Arma rutinas, sigue a sus alumnos y atiende las alertas de dolor."],
  ["Dueño (Admin)", "Ve todo, incluido el dinero, y decide qué entrenadores también pueden verlo."],
  ["Plan de membresía", "Lo que el alumno contrata. Ej.: \"Funcional 2x semana\" ($25.000) o \"Pase libre\" ($40.000)."],
  ["Membresía", "El plan de un alumno con su fecha de inicio y su día de vencimiento. En el historial de cambios figura como «Contratación»."],
  ["Cuota", "Lo que corresponde cobrar por mes de una membresía."],
  ["Pago", "Un cobro registrado: monto, medio (transferencia, efectivo, Mercado Pago u otro) y fecha."],
  ["Arancel", "El precio mensual pactado con un alumno. Puede ser distinto del precio del plan."],
  ["Rutina", "El entrenamiento que el entrenador arma para un alumno."],
  ["Día de rutina", "Cada jornada de la rutina. Ej.: \"Día A · Piernas\"."],
  ["Ejercicio", "Un movimiento del catálogo, con su video. Ej.: Sentadilla Trasera con Barra."],
  ["Sesión de entrenamiento", "Un entrenamiento que el alumno hizo de verdad, con fecha."],
  ["Serie", "Cada tanda dentro de la sesión: peso, repeticiones y esfuerzo."],
  ["Clase", "Actividad grupal con día, hora y cupo."],
  ["Reserva", "El lugar que un alumno toma en una clase."],
  ["Alerta de dolor", "Aviso al equipo cuando un alumno reporta una molestia."],
  ["Chat GOZS", "Conversación del alumno con el equipo. Siempre ve \"GOZS\", sin nombre propio."],
];

interface Grupo { tema: string; cajas: string[]; frases: string[] }

export const MAPA: Grupo[] = [
  { tema: "Personas", cajas: ["Perfil", "Entrenador–alumno"], frases: ["Cada persona tiene un perfil con su rol y su estado.", "Un alumno tiene un entrenador titular y, si hace falta, uno de apoyo."] },
  { tema: "Membresías y pagos", cajas: ["Plan", "Precios históricos", "Membresía", "Pagos"], frases: ["Un plan guarda todos sus precios, cada uno con la fecha desde la que rige.", "Un alumno tiene una membresía por actividad → cada membresía tiene sus cuotas y pagos."] },
  { tema: "Rutinas", cajas: ["Rutina", "Días", "Ejercicios en la rutina", "Catálogo"], frases: ["Una rutina tiene días → cada día tiene ejercicios con series y repeticiones.", "Cada ejercicio de la rutina apunta a un ejercicio del catálogo."] },
  { tema: "Entrenamientos registrados", cajas: ["Sesión", "Series"], frases: ["Cada vez que el alumno entrena se guarda una sesión → la sesión tiene sus series."] },
  { tema: "Clases", cajas: ["Horarios", "Clases", "Reservas"], frases: ["Un horario genera clases → los alumnos reservan lugar en cada clase."] },
  { tema: "Salud", cajas: ["Cuestionario inicial", "Historial de dolor", "Alertas", "Sustituciones"], frases: ["Un reporte de dolor queda en el historial → avisa al entrenador → el entrenador puede reemplazar el ejercicio."] },
  { tema: "Comunicación", cajas: ["Conversación", "Mensajes"], frases: ["Cada alumno tiene una conversación → la conversación tiene mensajes; queda registrado quién escribió cada uno."] },
  { tema: "Auditoría", cajas: ["Registro de cambios"], frases: ["Los cambios importantes (extensiones, traspasos, cambios de rutina) dejan un registro con quién y cuándo. Las extensiones y los cambios de precio guardan además el motivo."] },
];

interface Ficha { nombre: string; guarda: string; ejemplo: string; quien: string }

export const FICHAS: Ficha[] = [
  { nombre: "Perfil", guarda: "Nombre, contacto, rol, estado (activo, suspendido, baja) y nivel de vista del alumno.", ejemplo: "Cecilia Godoy: alumna activa, entrena con el profe de la demo.", quien: "Cada persona ve el suyo; el entrenador ve el de sus alumnos; el dueño ve todos. Solo el dueño puede borrar un perfil." },
  { nombre: "Plan de membresía", guarda: "Nombre, cuántas clases por semana, duración, precio y si está activo.", ejemplo: "\"Funcional 2x semana\" (hasta 2 clases por semana) y \"Pase libre\" (sin límite).", quien: "Lo ven todos los que tienen cuenta. Lo crean y modifican el dueño y los entrenadores con permiso para ver dinero; sin permiso, el entrenador no ve el precio." },
  { nombre: "Membresía", guarda: "El plan del alumno, desde cuándo, hasta cuándo y el día de vencimiento.", ejemplo: "Cecilia contrata \"Funcional 2x semana\" y su cuota vence el 10 de cada mes.", quien: "La ven el alumno, el dueño y su entrenador si tiene permiso para ver dinero. La modifican el dueño y ese entrenador." },
  { nombre: "Pago", guarda: "Monto, medio de pago, fecha y quién lo registró.", ejemplo: "Transferencia de $25.000 registrada por el profe.", quien: "Lo ven el alumno (los suyos), el dueño y su entrenador si tiene permiso para ver dinero." },
  { nombre: "Rutina", guarda: "Los días, los ejercicios, las series, repeticiones y descansos de cada alumno.", ejemplo: "Rutina de Cecilia: 3 días por semana con sentadilla, press y remo.", quien: "La ven el alumno, su entrenador y el dueño; la arman y modifican el entrenador y el dueño." },
  { nombre: "Ejercicio", guarda: "Nombre, grupo muscular y video de demostración.", ejemplo: "Sentadilla Trasera con Barra, con su video de YouTube.", quien: "El catálogo general lo ven todos y lo edita solo el dueño. Cada entrenador crea y edita los suyos." },
  { nombre: "Sesión y series", guarda: "Qué hizo el alumno, cuándo, con qué peso, repeticiones y esfuerzo.", ejemplo: "Cecilia hizo 3 series de sentadilla con 60 kg.", quien: "Las registra el alumno; el entrenador y el dueño también pueden cargar marcas desde Ranking. Las ven los tres." },
  { nombre: "Clase y reserva", guarda: "Día, hora, cupo, actividad y quién reservó.", ejemplo: "Funcional del martes 19 h, cupo 12.", quien: "Las clases las ven todos; la reserva la ven el alumno y el equipo." },
  { nombre: "Salud", guarda: "Cuestionario inicial, reportes de dolor, alertas y reemplazos de ejercicios.", ejemplo: "Cecilia avisa dolor de rodilla en la sentadilla: queda la zona, la intensidad y el ejercicio.", quien: "Lo carga el alumno; lo atiende el entrenador. El reemplazo lo eligen el entrenador o el dueño, nunca el alumno." },
  { nombre: "Chat e historial de cambios", guarda: "Mensajes con el equipo GOZS y el historial de cambios importantes.", ejemplo: "Cecilia escribe a \"GOZS\"; adentro queda qué profe respondió.", quien: "El chat lo ven el alumno y el equipo asignado. El historial de cambios lo ve entero el dueño; el entrenador ve los de rutinas y chats de sus alumnos y los que hizo él, y los de membresías si tiene permiso para ver dinero." },
];

interface Recorrido { titulo: string; pasos: string[]; ejemplo: string }

export const RECORRIDOS = (e: EjemplosDocumentacion): Recorrido[] => [
  { titulo: "Alta de un alumno y primer ingreso", pasos: ["El entrenador da de alta al alumno con una contraseña temporal.", "El alumno entra por primera vez y la app le pide elegir su propia contraseña.", "Desde ahí accede a su rutina; el cuestionario inicial es opcional, salvo que lo pidas en el alta: ahí tiene que completarlo para entrar."], ejemplo: "Cecilia recibe su usuario, entra, cambia la contraseña y ya ve su rutina." },
  { titulo: "Asignar una rutina", pasos: ["El entrenador elige una plantilla o arma una desde cero.", "Si usa una plantilla, el sistema la copia: la del alumno es independiente.", "Cada cambio posterior en la rutina queda en el historial de cambios."], ejemplo: "Se copia \"Fuerza base 3 días\" para Cecilia y se le baja la carga de sentadilla sin tocar la plantilla." },
  { titulo: "El alumno entrena, incluso sin señal", pasos: ["El alumno abre el entrenamiento y marca cada serie con peso, repeticiones y esfuerzo.", "Sin internet, todo se guarda en el teléfono y la app sigue funcionando.", "Cuando vuelve la conexión, se sincroniza solo con GOZS."], ejemplo: "Cecilia entrena en un sótano sin señal: 12 series quedan en su teléfono y se suben al salir." },
  { titulo: "Pago y renovación con ciclo fijo", pasos: ["La cuota vence el día 10.", "El alumno paga el 18 y registrás el pago.", `La próxima fecha de vencimiento es el 10 del mes siguiente (${fechaCorta(e.ciclo.proximoVencimiento)}), no el 18.`, "Si se repite la misma operación de pago, no se cobra dos veces ni se corre la fecha dos veces."], ejemplo: `Vence el 10/10, paga el 18/10 → vuelve a vencer el ${e.ciclo.proximoVencimiento.split("-").reverse().join("/")}.` },
  { titulo: "Estados de la cuota", pasos: [`${CUOTA.AL_DIA.rotulo}: no debe ninguna cuota.`, `${CUOTA.POR_VENCER.rotulo}: tiene una cuota sin pagar que todavía no venció. Se genera sola 5 días antes del vencimiento.`, `${CUOTA.VENCIDA.rotulo}: pasó el día de vencimiento y sigue sin pagar.`, `${CUOTA.EN_PAUSA.rotulo} o ${CUOTA.SIN_PLAN.rotulo}: la membresía está frenada o todavía no tiene una.`, "El alumno con la cuota vencida sigue entrando a la app y al Chat GOZS, pero no puede reservar clases hasta renovar."], ejemplo: `Con vencimiento el 10/10: el 20/9 está ${etiqueta(e.estados.vigente)}; el 5/10, ${etiqueta(e.estados.porVencer)}; el 11/10, ${etiqueta(e.estados.vencida)}.` },
  { titulo: "Cambio de precio", pasos: ["Se carga el precio nuevo con la fecha desde la que rige; el anterior queda guardado.", "Ese día el precio nuevo pasa al plan y al arancel de quienes ya lo tienen.", "Quien paga otro monto cambia en la misma proporción, redondeado a $100. Una beca de $0 sigue en $0.", "También cambia el de quien está en pausa o de baja: mientras tanto no se le cobra y, si vuelve, vuelve al precio de ese momento.", "Las cuotas ya generadas, pagadas o vencidas quedan como estaban."], ejemplo: "\"Funcional 2x semana\" pasa de $25.000 a $27.500 desde el 15/11. Cecilia, que paga $25.000, pasa a $27.500. Lucas, que tiene un descuento y paga $20.000, pasa a $22.000. Lo ven en la primera cuota que se genere desde ese día." },
  { titulo: "Reserva de clase y límite semanal", pasos: ["El alumno reserva solo clases de la semana en curso que todavía no empezaron.", "Se revisa que la membresía esté al día, que el plan incluya la actividad y que haya cupo.", "Si el plan tiene límite semanal y ya lo usó, no puede reservar más."], ejemplo: "Con \"Funcional 2x semana\", Cecilia reserva martes y jueves; el viernes ve \"Ya usaste tus clases de esta semana\". Con \"Pase libre\" no hay límite." },
  { titulo: "Dolor → alerta → cambio de ejercicio", pasos: ["El alumno toca \"Tengo una molestia\" y cuenta zona, intensidad y cuándo apareció.", "El equipo recibe una alerta. Si hay señales de alarma, la alerta es crítica y se le recomienda frenar por hoy.", "La molestia pasa de pendiente a atendida y después a resuelta.", "El entrenador puede reemplazar el ejercicio para toda la rutina vigente; las sesiones ya hechas no se tocan."], ejemplo: "Cecilia avisa dolor moderado de rodilla en la sentadilla. El profe la atiende y cambia la sentadilla por otra variante." },
  { titulo: "Baja administrativa", pasos: ["El equipo da de baja al alumno: su estado pasa a baja administrativa.", "Rutinas, sesiones, evaluaciones, mensajes y reportes de dolor se conservan.", "El alumno deja de poder entrar a la app. Podés reactivarlo cuando vuelva."], ejemplo: "Si Cecilia se va, sus 90 días de entrenamientos siguen guardados y se cuentan como una baja en las métricas." },
];

function etiqueta(estado: string): string {
  return CUOTA[estadoCuotaDe(estado)].rotulo.toLowerCase();
}

interface Metrica { nombre: string; significa: string; calculo: string; ejemplo: string }

export const metricasDocumentacion = (e: EjemplosDocumentacion): Metrica[] => [
  { nombre: "Cobrado", significa: "Lo que realmente entró en el mes.", calculo: "Suma de los pagos registrados del mes. Lo ven el dueño y los entrenadores con permiso para ver dinero.", ejemplo: `Cinco pagos este mes → ${e.ingresos.mes}.` },
  { nombre: "Por cobrar", significa: "Cuánto falta que entre sin que nadie se haya atrasado.", calculo: "Suma de las cuotas sin pagar que todavía no vencieron, de alumnos activos.", ejemplo: `Dos cuotas por vencer, de $25.000 y $40.000 → ${e.cobranza.pendiente}.` },
  { nombre: "Cuotas vencidas", significa: "Lo que ya se tendría que haber cobrado.", calculo: "Cuotas sin pagar con la fecha de vencimiento pasada, de alumnos activos. Un alumno puede deber más de una.", ejemplo: `Vencimientos del 10, el 15 y el 28; hoy es 20 → ${e.cobranza.vencidas} cuotas vencidas.` },
  { nombre: "Facturado", significa: "Todo lo que corresponde cobrar en el mes.", calculo: "Cobrado + por cobrar + vencido.", ejemplo: `${e.ingresos.mes} + ${e.cobranza.pendiente} + ${e.cobranza.vencido} → ${e.cobranza.facturado}.` },
  { nombre: "Alumnos activos, altas y bajas", significa: "Cuánta gente entrena hoy y cuánta entró o salió.", calculo: "Activos = alumnos con membresía activa. Altas = alumnos que contrataron por primera vez en el período. Bajas = los que se dieron de baja en el período.", ejemplo: "Empezás el mes con 38 activos, entran 4 y salen 2: terminás con 40." },
  { nombre: "Sin entrenar 7 días", significa: "Alumnos activos que se están alejando.", calculo: "Membresía activa y más de 7 días desde el último entrenamiento, o desde el alta si todavía no entrenó.", ejemplo: `Cecilia entrenó hace 3 horas: ${e.actividad.ceciliaSinEntrenar ? "figura" : "no figura"}. Facundo hace 9 días: ${e.actividad.facundoSinEntrenar ? "figura" : "no figura"}.` },
  { nombre: "Alumno nuevo (90 días)", significa: "Quién se sumó hace poco.", calculo: "Alumno dado de alta en los últimos 90 días.", ejemplo: `Alta hace 30 días: ${e.actividad.nuevo ? "es nuevo" : "no es nuevo"}. Alta hace 120 días: ${e.actividad.noNuevo ? "es nuevo" : "no es nuevo"}.` },
  { nombre: "Fuerza máxima estimada (1RM)", significa: "El peso máximo que el alumno podría levantar una sola vez.", calculo: "Epley: peso × (1 + repeticiones ÷ 30). Brzycki: peso ÷ (1,0278 − 0,0278 × repeticiones).", ejemplo: `80 kg × 5 repeticiones → Epley ${e.fuerza.epley} kg; Brzycki ${e.fuerza.brzycki} kg.` },
  { nombre: "Volumen", significa: "Cuánto trabajo total hizo el alumno.", calculo: "Repeticiones × peso, sumando las series.", ejemplo: `3×10 con 60 kg y 4×8 con 80 kg → ${e.fuerza.volumen}.` },
  { nombre: "Sobrecarga progresiva", significa: "El alumno está levantando más que antes en un ejercicio.", calculo: "Hay sobrecarga cuando el peso máximo o el volumen del ejercicio superan a los de la sesión anterior.", ejemplo: `Press de banca: 70 kg la semana pasada y 75 kg hoy → ${e.fuerza.sobrecargaDelta}.` },
];

export const QUIEN_VE_QUE: ReadonlyArray<readonly [string, string, string, string]> = [
  ["Su propio perfil, rutina y entrenamientos", "Sí", "Los de sus alumnos", "Todos"],
  ["Montos de ingresos", "No", "Con permiso, los de todo el gimnasio", "Sí"],
  ["Pagos", "Los suyos", "Con permiso, los de sus alumnos", "Todos"],
  ["Membresía y vencimiento", "La suya", "Con permiso, las de sus alumnos", "Todas"],
  ["Armar y cambiar rutinas", "No", "Sí", "Sí"],
  ["Elegir el ejercicio de reemplazo por dolor", "No", "Sí", "Sí"],
  ["Catálogo de ejercicios", "Ver", "Ver; editar los suyos", "Ver y editar"],
  ["Planes de membresía", "Ver", "Ver; con permiso, editar", "Ver y editar"],
  ["Historial de cambios", "No", "Los de sus alumnos; los de membresías, con permiso", "Todo"],
  ["Borrar un perfil", "No", "No", "Sí"],
];

export const FAQ: ReadonlyArray<readonly [string, string]> = [
  ["¿Si subo el precio, cambia lo que ya me pagaron?", "No. Lo cobrado queda como estaba. El precio nuevo rige desde la fecha que cargues, para el plan y para quienes ya lo tienen. Las cuotas ya generadas no cambian."],
  ["¿Si doy de baja a un alumno pierdo su historial?", "No. La baja administrativa nunca borra rutinas, entrenamientos, evaluaciones, mensajes ni reportes de dolor."],
  ["¿Qué pasa si el alumno entrena sin internet?", "Puede entrenar completo. Todo se guarda en su teléfono y se sincroniza cuando vuelve la conexión."],
  ["¿Por qué un alumno figura vencido si pagó?", "Revisá en Cobros que el pago esté registrado en la cuota que venció: si pagó una anterior, la última sigue impaga."],
  ["¿Por qué la próxima cuota no vence 30 días después del pago?", "Porque el ciclo es fijo: si vence el 10 y paga el 18, la siguiente vence el 10 del mes que viene."],
  ["¿Puede el alumno elegir otro ejercicio si le duele algo?", "No. Reporta la molestia y el equipo decide el reemplazo."],
];
