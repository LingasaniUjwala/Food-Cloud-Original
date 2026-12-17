import { Bell, X, Radio } from "lucide-react";
import { formatTime } from "../api";

export default function NotificationDrawer({
  open,
  onClose,
  notifications = [],
  onRefresh,
}) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/50 backdrop-blur-sm">
      <div className="flex h-full w-full max-w-md flex-col bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-2">
            <Bell className="h-5 w-5 text-orange-500" />
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Order & Delivery Notifications
              </h2>
              <p className="text-xs text-slate-500">
                Powered by AWS SNS (or local simulator)
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onRefresh}
              className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50"
            >
              Refresh
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          {notifications.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 p-8 text-center text-sm text-slate-500">
              No notifications yet. Place or update an order to trigger an SNS alert.
            </div>
          ) : (
            notifications.map((n) => (
              <div
                key={n.notification_id}
                className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 text-sm"
              >
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">{n.subject}</span>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                      n.channel === "aws_sns"
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-amber-100 text-amber-800"
                    }`}
                  >
                    <Radio className="h-3 w-3" />
                    {n.channel === "aws_sns" ? "AWS SNS" : "Local Log"}
                  </span>
                </div>
                <p className="text-xs text-slate-600">{n.message}</p>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                  <span>Order: {n.order_id}</span>
                  <span>{formatTime(n.timestamp)}</span>
                </div>
                {n.sns_message_id && (
                  <p className="mt-1 truncate text-[11px] text-emerald-700">
                    SNS MessageId: {n.sns_message_id}
                  </p>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
