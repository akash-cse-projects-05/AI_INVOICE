import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Loader2,
  XCircle,
  AlertOctagon,
} from "lucide-react";
import type { InvoiceStatus } from "@/types/invoice";
import { cn } from "@/lib/utils";

const STATUS_CONFIG: Record<
  InvoiceStatus,
  { label: string; classes: string; Icon: typeof Clock }
> = {
  pending_review: {
    label: "Pending review",
    classes: "bg-blue-50 text-blue-700 border-blue-200/80",
    Icon: Clock,
  },
  needs_review: {
    label: "Needs review",
    classes: "bg-amber-50 text-amber-800 border-amber-200/80",
    Icon: AlertTriangle,
  },
  approved: {
    label: "Approved",
    classes: "bg-emerald-50 text-emerald-700 border-emerald-200/80",
    Icon: CheckCircle2,
  },
  rejected: {
    label: "Rejected",
    classes: "bg-rose-50 text-rose-700 border-rose-200/80",
    Icon: XCircle,
  },
  processing: {
    label: "Processing",
    classes: "bg-slate-100 text-slate-700 border-slate-200",
    Icon: Loader2,
  },
  failed: {
    label: "Failed",
    classes: "bg-rose-100 text-rose-800 border-rose-300",
    Icon: AlertOctagon,
  },
};

export function StatusBadge({
  status,
  className,
}: {
  status: InvoiceStatus;
  className?: string;
}) {
  const cfg = STATUS_CONFIG[status] ?? STATUS_CONFIG.pending_review;
  const { Icon } = cfg;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium whitespace-nowrap",
        cfg.classes,
        className
      )}
    >
      <Icon
        className={cn("h-3.5 w-3.5 shrink-0", status === "processing" && "animate-spin")}
        aria-hidden="true"
      />
      {cfg.label}
    </span>
  );
}
