import { useEffect, useState } from "react";
import { ShieldCheck, CheckCircle, XCircle, RefreshCw } from "lucide-react";
import { apiRequest, STATUS_META, formatMoney, formatTime } from "../api";

export default function AdminDashboard() {
  const [partners, setPartners] = useState([]);
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function loadData() {
    setLoading(true);
    setError("");
    try {
      const [pRes, oRes] = await Promise.all([
        apiRequest("/api/admin/partners"),
        apiRequest("/api/orders"),
      ]);
      setPartners(pRes.partners || []);
      setOrders(oRes.orders || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, []);

  async function toggleApproval(userId, nextApproved) {
    try {
      await apiRequest(`/api/admin/partners/${userId}/approval`, {
        method: "PATCH",
        body: JSON.stringify({ approved: nextApproved }),
      });
      await loadData();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 text-white">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900">
              Platform Admin Console
            </h1>
            <p className="text-xs text-slate-500">
              Manage restaurant & delivery partner approvals and monitor all orders
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={loadData}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="mb-4 text-base font-bold text-slate-900">
          Partner Accounts ({partners.length})
        </h2>
        {loading ? (
          <p className="text-sm text-slate-500">Loading partners...</p>
        ) : partners.length === 0 ? (
          <p className="text-sm text-slate-500">No restaurant or delivery partners registered yet.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {partners.map((partner) => (
              <div
                key={partner.user_id}
                className="flex flex-wrap items-center justify-between gap-4 py-3"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-slate-900">
                      {partner.role === "restaurant" && partner.restaurant
                        ? `${partner.restaurant.name} (${partner.name})`
                        : partner.name}
                    </span>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium capitalize text-slate-700">
                      {partner.role}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                        partner.approved
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-amber-100 text-amber-800"
                      }`}
                    >
                      {partner.approved ? "Approved" : "Pending Approval"}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500">
                    {partner.email} · {partner.phone || "No phone"}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  {partner.approved ? (
                    <button
                      type="button"
                      onClick={() => toggleApproval(partner.user_id, false)}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      Suspend
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => toggleApproval(partner.user_id, true)}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      <CheckCircle className="h-3.5 w-3.5" />
                      Approve
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="mb-4 text-base font-bold text-slate-900">
          All Platform Orders ({orders.length})
        </h2>
        {orders.length === 0 ? (
          <p className="text-sm text-slate-500">No orders placed yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                <tr>
                  <th className="py-2 pr-4">Order</th>
                  <th className="py-2 pr-4">Customer</th>
                  <th className="py-2 pr-4">Restaurant</th>
                  <th className="py-2 pr-4">Driver</th>
                  <th className="py-2 pr-4">Total</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2">Placed</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {orders.map((order) => (
                  <tr key={order.order_id}>
                    <td className="py-2.5 pr-4 font-semibold text-slate-900">
                      {order.order_id}
                    </td>
                    <td className="py-2.5 pr-4 text-slate-600">{order.customer_name}</td>
                    <td className="py-2.5 pr-4 text-slate-600">{order.restaurant_name}</td>
                    <td className="py-2.5 pr-4 text-slate-600">
                      {order.delivery_partner_name || "Unassigned"}
                    </td>
                    <td className="py-2.5 pr-4 font-medium text-slate-900">
                      {formatMoney(order.total_amount)}
                    </td>
                    <td className="py-2.5 pr-4">
                      <span
                        className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                          STATUS_META[order.status]?.badge || ""
                        }`}
                      >
                        {STATUS_META[order.status]?.label || order.status}
                      </span>
                    </td>
                    <td className="py-2.5 text-xs text-slate-500">
                      {formatTime(order.created_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
