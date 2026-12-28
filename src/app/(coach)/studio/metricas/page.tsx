import { redirect } from "next/navigation";

/** Métricas vive en `/studio/dashboard`. Esta ruta queda para los enlaces guardados. */
export default function StudioMetricasPage() {
  redirect("/studio/dashboard");
}
