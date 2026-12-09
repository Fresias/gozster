/**
 * Texto del consentimiento (borrador v1, `CONSENT_VERSION = "2026-12-v1"`).
 *
 * Fuente para la UI; `docs/legal/consentimiento-datos.md` es la versión legible del mismo
 * texto y un test verifica que ambos coincidan. Los placeholders `{{...}}` se completan
 * antes de promover a `main`. Cambiar el contenido exige subir `CONSENT_VERSION`.
 */
export const CONSENTIMIENTO_TITULO = "Consentimiento para el tratamiento de datos personales — GOZSter";

export interface SeccionConsentimiento {
  titulo: string | null;
  texto: string;
}

export const CONSENTIMIENTO_SECCIONES: readonly SeccionConsentimiento[] = [
  {
    titulo: "Responsable",
    texto:
      "{{RESPONSABLE_NOMBRE}} (CUIT {{CUIT}}), con domicilio en {{DOMICILIO}}. Contacto: {{EMAIL_PRIVACIDAD}}.",
  },
  {
    titulo: "Qué datos tratamos",
    texto:
      "(a) datos de cuenta: nombre, email y teléfono; (b) datos de entrenamiento: rutinas, series, cargas, repeticiones, RPE, asistencia y duración de sesiones; (c) datos de salud (sensibles): molestias o dolores informados, peso corporal, sexo y respuestas del cuestionario inicial; (d) datos de membresía y cobros.",
  },
  {
    titulo: "Para qué",
    texto:
      "prescribir y ajustar tu entrenamiento, que tu entrenador vea tu progreso y tus molestias para adaptar la carga, calcular métricas (1RM estimado, volumen) y gestionar tu membresía. No vendemos tus datos ni los usamos para publicidad de terceros.",
  },
  {
    titulo: "Quién accede",
    texto:
      "tu entrenador asignado y el responsable de la plataforma. Los datos se alojan en proveedores de infraestructura (Supabase y Vercel) con servidores fuera de Argentina. Al aceptar, consentís esa transferencia internacional.",
  },
  {
    titulo: "Carácter de los datos",
    texto:
      "los datos de cuenta y de entrenamiento son necesarios para prestar el servicio. Los datos de salud son voluntarios: nadie está obligado a proporcionarlos. Si no los aceptás, tu entrenador no podrá ver molestias ni ajustar la carga en base a ellas.",
  },
  {
    titulo: "Conservación",
    texto: "mientras tu cuenta esté activa y hasta {{PLAZO}} después de la baja, salvo obligación legal.",
  },
  {
    titulo: "Tus derechos",
    texto:
      "podés pedir acceso, rectificación, actualización o supresión de tus datos, y revocar este consentimiento, escribiendo a {{EMAIL_PRIVACIDAD}}. El acceso se responde en 10 días corridos y la rectificación o supresión en 5 días hábiles.",
  },
  {
    titulo: "Actividad física",
    texto:
      "GOZSter es una herramienta de registro y no reemplaza la evaluación médica. Antes de entrenar debés contar con tu apto físico vigente.",
  },
  {
    // Leyenda obligatoria (Disposición AAIP 10/2008).
    titulo: null,
    texto:
      "El titular de los datos personales tiene la facultad de ejercer el derecho de acceso a los mismos en forma gratuita a intervalos no inferiores a seis meses, salvo que se acredite un interés legítimo al efecto conforme lo establecido en el artículo 14, inciso 3 de la Ley N° 25.326. La AGENCIA DE ACCESO A LA INFORMACIÓN PÚBLICA, en su carácter de Órgano de Control de la Ley N° 25.326, tiene la atribución de atender las denuncias y reclamos que interpongan quienes resulten afectados en sus derechos por incumplimiento de las normas vigentes en materia de protección de datos personales.",
  },
];
