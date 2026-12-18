import type { HorarioClaseDisponible } from "@/components/coach/invite-student-modal";

/** GOZS-1585: horarios de prueba para el alta. En producción salen de `clases_horario` (agenda). */
export const HORARIOS_FIXTURE: HorarioClaseDisponible[] = [
  { id: "horario-func-lun-18", actividad: "FUNCIONAL", dia_semana: 1, dia_nombre: "Lunes", hora_inicio: "18:00", duracion_minutos: 60, capacidad: 8 },
  { id: "horario-func-mar-17", actividad: "FUNCIONAL", dia_semana: 2, dia_nombre: "Martes", hora_inicio: "17:00", duracion_minutos: 60, capacidad: 6 },
  { id: "horario-func-mar-18", actividad: "FUNCIONAL", dia_semana: 2, dia_nombre: "Martes", hora_inicio: "18:00", duracion_minutos: 60, capacidad: 8 },
  { id: "horario-func-mie-18", actividad: "FUNCIONAL", dia_semana: 3, dia_nombre: "Miércoles", hora_inicio: "18:00", duracion_minutos: 60, capacidad: 8 },
  { id: "horario-func-jue-17", actividad: "FUNCIONAL", dia_semana: 4, dia_nombre: "Jueves", hora_inicio: "17:00", duracion_minutos: 60, capacidad: 6 },
  { id: "horario-func-jue-18", actividad: "FUNCIONAL", dia_semana: 4, dia_nombre: "Jueves", hora_inicio: "18:00", duracion_minutos: 60, capacidad: 8 },
  { id: "horario-func-vie-18", actividad: "FUNCIONAL", dia_semana: 5, dia_nombre: "Viernes", hora_inicio: "18:00", duracion_minutos: 60, capacidad: 8 },
  { id: "horario-box-lun-1930", actividad: "BOXEO", dia_semana: 1, dia_nombre: "Lunes", hora_inicio: "19:30", duracion_minutos: 60, capacidad: 10 },
  { id: "horario-box-mie-1930", actividad: "BOXEO", dia_semana: 3, dia_nombre: "Miércoles", hora_inicio: "19:30", duracion_minutos: 60, capacidad: 10 },
  { id: "horario-box-vie-1930", actividad: "BOXEO", dia_semana: 5, dia_nombre: "Viernes", hora_inicio: "19:30", duracion_minutos: 60, capacidad: 10 },
];
