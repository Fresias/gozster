/**
 * Reexportación de compatibilidad (Studio v3, I1).
 *
 * El juego único de íconos vive en `@/components/ui/icons`. Este archivo solo
 * reexporta para no tocar todas las importaciones de `coach/icons` de una vez.
 * Los íconos nuevos se agregan en `ui/icons.tsx`, nunca acá.
 */
export type { IconProps } from "@/components/ui/icons";
export {
  Activity,
  AlertTriangle as TriangleAlert,
  ArrowRightLeft,
  Calendar,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ClipboardList,
  CloudOff,
  Copy,
  CreditCard,
  Dumbbell,
  Eye,
  FileText,
  Flame,
  History,
  LayoutGrid,
  Lightbulb,
  LinkIcon,
  Lock,
  MessageSquare,
  Minus,
  Plus,
  RotateCcw,
  Save,
  Search,
  Settings,
  Smartphone,
  Square,
  Tag,
  Target,
  Timer,
  TrendingUp,
  UserPlus,
  Users,
  X,
} from "@/components/ui/icons";
