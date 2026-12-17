import { CheckCircle2, Circle, XCircle } from "lucide-react";
import { STATUS_META, formatTime } from "../api";

const ORDERED_STEPS = [
  "PLACED",
  "CONFIRMED",
  "PREPARING",
  "READY_FOR_PICKUP",
  "ASSIGNED",
  "PICKED_UP",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
];

export default function OrderTimeline({ status, history = [] }) {
  if (status === "CANCELLED") {
    return (
      <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
        <div className="flex items-center gap-2 font-medium">
          <XCircle className="h-4 w-4" />
          Order Cancelled
        </div>
        {history.length > 0 && (
          <p className="mt-1 text-xs text-rose-700">
            Last update: {formatTime(history[history.length - 1]?.timestamp)} —{" "}
            {history[history.length - 1]?.note}
          </p>
        )}
      </div>
    );
  }

  const currentIdx = ORDERED_STEPS.indexOf(status);

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
        {ORDERED_STEPS.map((step, idx) => {
          const completed = idx <= currentIdx;
          const isCurrent = idx === currentIdx;
          return (
            <div
              key={step}
              className={`flex flex-col items-start rounded-lg border p-2 text-xs transition ${
                isCurrent
                  ? "border-orange-400 bg-orange-50 text-orange-900 shadow-sm"
                  : completed
                  ? "border-emerald-200 bg-emerald-50/70 text-emerald-800"
                  : "border-slate-200 bg-slate-50 text-slate-400"
              }`}
            >
              <div className="flex items-center gap-1 font-medium">
                {completed ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <Circle className="h-3.5 w-3.5 shrink-0" />
                )}
                <span className="truncate">{STATUS_META[step]?.label || step}</span>
              </div>
            </div>
          );
        })}
      </div>

      {history.length > 0 && (
        <div className="rounded-lg bg-slate-50 p-3">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
            Activity Log
          </p>
          <ul className="space-y-1.5 text-xs text-slate-600">
            {history.map((entry, index) => (
              <li key={`${entry.status}-${index}`} className="flex flex-wrap justify-between gap-2">
                <span>
                  <strong className="text-slate-800">
                    {STATUS_META[entry.status]?.label || entry.status}
                  </strong>
                  {entry.note ? ` — ${entry.note}` : ""}
                </span>
                <span className="text-slate-400">{formatTime(entry.timestamp)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
