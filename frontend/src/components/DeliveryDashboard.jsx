import { useEffect, useState } from "react";
import { Bike, MapPin, RefreshCw, AlertTriangle, CheckCircle2 } from "lucide-react";
import { apiRequest, STATUS_META, formatMoney, formatTime } from "../api";

export default function DeliveryDashboard({ user, onOrderChanged }) {
  const [available, setAvailable] = useState([]);
  const [myDeliveries, setMyDeliveries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function loadDeliveries() {
    if (!user.approved) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const [availRes, myRes] = await Promise.all([
        apiRequest("/api/delivery/available"),
        apiRequest("/api/orders"),
      ]);
      setAvailable(availRes.orders || []);
      setMyDeliveries(myRes.orders || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadDeliveries();
  }, []);

  async function acceptDelivery(orderId) {
    setError("");
    try {
      await apiRequest(`/api/delivery/orders/${orderId}/accept`, {
        method: "POST",
      });
      await loadDeliveries();
      onOrderChanged?.();
    } catch (err) {
      setError(err.message);
    }
  }

  async function advanceStatus(orderId, status) {
    setError("");
    try {
      await apiRequest(`/api/orders/${orderId}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      await loadDeliveries();
      onOrderChanged?.();
    } catch (err) {
      setError(err.message);
    }
  }

  if (!user.approved) {
    return (
      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-amber-900">
        <div className="flex items-center gap-2 font-bold">
          <AlertTriangle className="h-5 w-5" />
          Account Pending Approval
        </div>
        <p className="mt-2 text-sm">
          Your delivery partner account is waiting for administrator approval before you can
          accept deliveries.
        </p>
      </div>
    );
  }

  const activeDeliveries = myDeliveries.filter(
    (o) => !["DELIVERED", "CANCELLED"].includes(o.status)
  );
  const completedDeliveries = myDeliveries.filter((o) =>
    ["DELIVERED", "CANCELLED"].includes(o.status)
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-600 text-white">
            <Bike className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900">
              Delivery Partner Dashboard
            </h1>
            <p className="text-xs text-slate-500">
              {user.name} · {user.vehicle_type || "Courier"} · Ready Orders:{" "}
              {available.length}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={loadDeliveries}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh Queue
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {loading ? (
        <div className="rounded-2xl bg-white p-8 text-center text-sm text-slate-500">
          Loading delivery queue...
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Available Pickups */}
          <div className="space-y-4">
            <h2 className="text-base font-bold text-slate-900">
              Available for Pickup ({available.length})
            </h2>
            {available.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
                No orders currently waiting for pickup. When a restaurant marks an order as
                Ready for Pickup, it appears here.
              </div>
            ) : (
              available.map((order) => (
                <div
                  key={order.order_id}
                  className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="font-bold text-slate-900">{order.order_id}</span>
                      <p className="mt-1 text-sm font-semibold text-orange-600">
                        Pickup: {order.restaurant_name}
                      </p>
                      <p className="text-xs text-slate-500">
                        {order.restaurant_address || "Restaurant address"}
                      </p>
                    </div>
                    <span className="font-bold text-slate-900">
                      {formatMoney(order.total_amount)}
                    </span>
                  </div>

                  <div className="mt-3 rounded-xl bg-slate-50 p-3 text-xs text-slate-600">
                    <p className="flex items-center gap-1 font-medium text-slate-800">
                      <MapPin className="h-3.5 w-3.5 text-orange-500" />
                      Dropoff: {order.delivery_address}
                    </p>
                    <p className="mt-1">
                      Customer: {order.customer_name}{" "}
                      {order.customer_phone ? `(${order.customer_phone})` : ""}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => acceptDelivery(order.order_id)}
                    className="mt-4 w-full rounded-xl bg-indigo-600 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
                  >
                    Accept Delivery Assignment
                  </button>
                </div>
              ))
            )}
          </div>

          {/* Assigned / Active & Completed */}
          <div className="space-y-6">
            <div className="space-y-4">
              <h2 className="text-base font-bold text-slate-900">
                My Active Deliveries ({activeDeliveries.length})
              </h2>
              {activeDeliveries.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
                  Accept an available pickup on the left to start delivering.
                </div>
              ) : (
                activeDeliveries.map((order) => (
                  <div
                    key={order.order_id}
                    className="rounded-2xl border border-indigo-200 bg-white p-5 shadow-sm"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-slate-900">
                            {order.order_id}
                          </span>
                          <span
                            className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                              STATUS_META[order.status]?.badge || ""
                            }`}
                          >
                            {STATUS_META[order.status]?.label || order.status}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-slate-600">
                          From <strong>{order.restaurant_name}</strong> →{" "}
                          <strong>{order.delivery_address}</strong>
                        </p>
                        <p className="text-xs text-slate-500">
                          Customer: {order.customer_name}{" "}
                          {order.customer_phone ? `(${order.customer_phone})` : ""}
                        </p>
                      </div>
                      <span className="font-bold text-slate-900">
                        {formatMoney(order.total_amount)}
                      </span>
                    </div>

                    <div className="mt-4 flex flex-wrap gap-2">
                      {order.status === "ASSIGNED" && (
                        <button
                          type="button"
                          onClick={() => advanceStatus(order.order_id, "PICKED_UP")}
                          className="rounded-xl bg-cyan-600 px-4 py-2 text-xs font-semibold text-white hover:bg-cyan-700"
                        >
                          Confirm Pickup
                        </button>
                      )}
                      {order.status === "PICKED_UP" && (
                        <button
                          type="button"
                          onClick={() =>
                            advanceStatus(order.order_id, "OUT_FOR_DELIVERY")
                          }
                          className="rounded-xl bg-orange-500 px-4 py-2 text-xs font-semibold text-white hover:bg-orange-600"
                        >
                          Out for Delivery
                        </button>
                      )}
                      {order.status === "OUT_FOR_DELIVERY" && (
                        <button
                          type="button"
                          onClick={() => advanceStatus(order.order_id, "DELIVERED")}
                          className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Mark Delivered
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>

            {completedDeliveries.length > 0 && (
              <div className="space-y-3">
                <h2 className="text-base font-bold text-slate-900">
                  Completed History ({completedDeliveries.length})
                </h2>
                {completedDeliveries.map((order) => (
                  <div
                    key={order.order_id}
                    className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs"
                  >
                    <div>
                      <span className="font-bold text-slate-900">{order.order_id}</span>{" "}
                      · {order.restaurant_name} → {order.customer_name}
                      <p className="text-slate-400">{formatTime(order.updated_at)}</p>
                    </div>
                    <span
                      className={`rounded-full border px-2.5 py-0.5 font-semibold ${
                        STATUS_META[order.status]?.badge || ""
                      }`}
                    >
                      {STATUS_META[order.status]?.label || order.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
