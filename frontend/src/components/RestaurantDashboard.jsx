import { useEffect, useState } from "react";
import {
  Store,
  Plus,
  Pencil,
  Trash2,
  RefreshCw,
  AlertTriangle,
} from "lucide-react";
import {
  apiRequest,
  FOOD_CATEGORIES,
  STATUS_META,
  formatMoney,
  formatTime,
} from "../api";

const EMPTY_ITEM = {
  name: "",
  description: "",
  category: "South Indian",
  price: "",
  image_url: "",
  is_veg: true,
  available: true,
};

export default function RestaurantDashboard({ user, onOrderChanged }) {
  const [tab, setTab] = useState("orders");
  const [restaurant, setRestaurant] = useState(null);
  const [menu, setMenu] = useState([]);
  const [orders, setOrders] = useState([]);
  const [itemForm, setItemForm] = useState(EMPTY_ITEM);
  const [editingItemId, setEditingItemId] = useState(null);
  const [profileForm, setProfileForm] = useState({
    name: "",
    cuisine: "",
    description: "",
    address: "",
    phone: "",
    delivery_time_mins: 30,
    is_open: true,
  });
  const [message, setMessage] = useState({ type: "", text: "" });
  const [loading, setLoading] = useState(true);

  async function loadAll() {
    setLoading(true);
    setMessage({ type: "", text: "" });
    try {
      const myRes = await apiRequest("/api/restaurant/my");
      setRestaurant(myRes.restaurant);
      setMenu(myRes.menu || []);
      setProfileForm({
        name: myRes.restaurant.name || "",
        cuisine: myRes.restaurant.cuisine || "",
        description: myRes.restaurant.description || "",
        address: myRes.restaurant.address || "",
        phone: myRes.restaurant.phone || "",
        delivery_time_mins: myRes.restaurant.delivery_time_mins || 30,
        is_open: Boolean(myRes.restaurant.is_open),
      });
      if (user.approved) {
        const ordRes = await apiRequest("/api/orders");
        setOrders(ordRes.orders || []);
      }
    } catch (err) {
      setMessage({ type: "error", text: err.message });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  async function handleSaveItem(e) {
    e.preventDefault();
    setMessage({ type: "", text: "" });
    try {
      if (editingItemId) {
        await apiRequest(`/api/restaurant/menu/${editingItemId}`, {
          method: "PUT",
          body: JSON.stringify({
            ...itemForm,
            price: parseFloat(itemForm.price),
          }),
        });
        setMessage({ type: "success", text: "Menu item updated." });
      } else {
        await apiRequest("/api/restaurant/menu", {
          method: "POST",
          body: JSON.stringify({
            ...itemForm,
            price: parseFloat(itemForm.price),
          }),
        });
        setMessage({ type: "success", text: "Menu item added." });
      }
      setItemForm(EMPTY_ITEM);
      setEditingItemId(null);
      await loadAll();
    } catch (err) {
      setMessage({ type: "error", text: err.message });
    }
  }

  async function toggleItemAvailability(item) {
    try {
      await apiRequest(`/api/restaurant/menu/${item.item_id}`, {
        method: "PUT",
        body: JSON.stringify({ available: !item.available }),
      });
      await loadAll();
    } catch (err) {
      setMessage({ type: "error", text: err.message });
    }
  }

  async function deleteItem(itemId) {
    try {
      await apiRequest(`/api/restaurant/menu/${itemId}`, { method: "DELETE" });
      await loadAll();
    } catch (err) {
      setMessage({ type: "error", text: err.message });
    }
  }

  async function updateOrderStatus(orderId, status) {
    try {
      await apiRequest(`/api/orders/${orderId}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      await loadAll();
      onOrderChanged?.();
    } catch (err) {
      setMessage({ type: "error", text: err.message });
    }
  }

  async function saveProfile(e) {
    e.preventDefault();
    try {
      const res = await apiRequest("/api/restaurant/my", {
        method: "PUT",
        body: JSON.stringify(profileForm),
      });
      setRestaurant(res.restaurant);
      setMessage({ type: "success", text: "Restaurant settings saved." });
    } catch (err) {
      setMessage({ type: "error", text: err.message });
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
          Your restaurant partner account is waiting for administrator approval before you can
          manage menus or accept orders.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-orange-500 text-white">
            <Store className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900">
              {restaurant?.name || "Restaurant Dashboard"}
            </h1>
            <p className="text-xs text-slate-500">
              {restaurant?.cuisine} · {restaurant?.address} ·{" "}
              <span
                className={
                  restaurant?.is_open
                    ? "font-semibold text-emerald-600"
                    : "font-semibold text-rose-600"
                }
              >
                {restaurant?.is_open ? "Open for Orders" : "Closed"}
              </span>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {["orders", "menu", "settings"].map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`rounded-xl px-4 py-2 text-xs font-semibold capitalize transition ${
                tab === t
                  ? "bg-slate-900 text-white"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              }`}
            >
              {t === "orders"
                ? `Orders (${orders.length})`
                : t === "menu"
                ? `Menu (${menu.length})`
                : "Settings"}
            </button>
          ))}
          <button
            type="button"
            onClick={loadAll}
            className="rounded-xl border border-slate-200 p-2 text-slate-600 hover:bg-slate-50"
            title="Refresh"
          >
            <RefreshCw className="h-4 w-4" />
          </button>
        </div>
      </div>

      {message.text && (
        <div
          className={`rounded-xl border px-4 py-3 text-sm ${
            message.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-rose-200 bg-rose-50 text-rose-700"
          }`}
        >
          {message.text}
        </div>
      )}

      {loading ? (
        <div className="rounded-2xl bg-white p-8 text-center text-sm text-slate-500">
          Loading restaurant dashboard...
        </div>
      ) : tab === "orders" ? (
        <div className="space-y-4">
          {orders.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
              No incoming orders yet. Customers can browse your menu and place orders.
            </div>
          ) : (
            orders.map((order) => (
              <div
                key={order.order_id}
                className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2.5">
                      <span className="font-bold text-slate-900">{order.order_id}</span>
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                          STATUS_META[order.status]?.badge || ""
                        }`}
                      >
                        {STATUS_META[order.status]?.label || order.status}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      Customer: <strong>{order.customer_name}</strong> ·{" "}
                      {order.delivery_address} · {formatTime(order.created_at)}
                    </p>
                    {order.notes && (
                      <p className="mt-1 text-xs text-amber-700">Note: {order.notes}</p>
                    )}
                  </div>
                  <div className="text-right">
                    <p className="text-base font-bold text-slate-900">
                      {formatMoney(order.total_amount)}
                    </p>
                    {order.delivery_partner_name && (
                      <p className="text-xs text-indigo-600">
                        Driver: {order.delivery_partner_name}
                      </p>
                    )}
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap gap-2">
                  {order.items?.map((i) => (
                    <span
                      key={i.item_id}
                      className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700"
                    >
                      {i.quantity}× {i.name}
                    </span>
                  ))}
                </div>

                <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-3">
                  {order.status === "PLACED" && (
                    <button
                      type="button"
                      onClick={() => updateOrderStatus(order.order_id, "CONFIRMED")}
                      className="rounded-xl bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
                    >
                      Confirm Order
                    </button>
                  )}
                  {order.status === "CONFIRMED" && (
                    <button
                      type="button"
                      onClick={() => updateOrderStatus(order.order_id, "PREPARING")}
                      className="rounded-xl bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-600"
                    >
                      Start Preparing
                    </button>
                  )}
                  {order.status === "PREPARING" && (
                    <button
                      type="button"
                      onClick={() => updateOrderStatus(order.order_id, "READY_FOR_PICKUP")}
                      className="rounded-xl bg-purple-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-purple-700"
                    >
                      Mark Ready for Pickup
                    </button>
                  )}
                  {["PLACED", "CONFIRMED", "PREPARING"].includes(order.status) && (
                    <button
                      type="button"
                      onClick={() => updateOrderStatus(order.order_id, "CANCELLED")}
                      className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      ) : tab === "menu" ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <form
            onSubmit={handleSaveItem}
            className="h-fit space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
          >
            <h3 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <Plus className="h-4 w-4 text-orange-500" />
              {editingItemId ? "Edit Menu Item" : "Add Menu Item"}
            </h3>
            <input
              type="text"
              required
              value={itemForm.name}
              onChange={(e) => setItemForm({ ...itemForm, name: e.target.value })}
              placeholder="Dish Name"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-orange-500 focus:outline-none"
            />
            <textarea
              rows={2}
              value={itemForm.description}
              onChange={(e) =>
                setItemForm({ ...itemForm, description: e.target.value })
              }
              placeholder="Short description"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-orange-500 focus:outline-none"
            />
            <div className="grid grid-cols-2 gap-3">
              <select
                value={itemForm.category}
                onChange={(e) =>
                  setItemForm({ ...itemForm, category: e.target.value })
                }
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-orange-500 focus:outline-none"
              >
                {FOOD_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
              <input
                type="number"
                step="1"
                min="1"
                required
                value={itemForm.price}
                onChange={(e) => setItemForm({ ...itemForm, price: e.target.value })}
                placeholder="Price (₹)"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-orange-500 focus:outline-none"
              />
            </div>

            <input
              type="text"
              value={itemForm.image_url}
              onChange={(e) =>
                setItemForm({ ...itemForm, image_url: e.target.value })
              }
              placeholder="Image URL (optional, e.g. /images/food/masala-dosa.jpg)"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-orange-500 focus:outline-none"
            />

            <div className="flex items-center gap-4 text-xs font-medium text-slate-700">
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={itemForm.is_veg}
                  onChange={(e) =>
                    setItemForm({ ...itemForm, is_veg: e.target.checked })
                  }
                />
                Vegetarian
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={itemForm.available}
                  onChange={(e) =>
                    setItemForm({ ...itemForm, available: e.target.checked })
                  }
                />
                Available
              </label>
            </div>

            <div className="flex gap-2">
              <button
                type="submit"
                className="flex-1 rounded-xl bg-orange-500 py-2 text-sm font-semibold text-white hover:bg-orange-600"
              >
                {editingItemId ? "Save Changes" : "Add Dish"}
              </button>
              {editingItemId && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingItemId(null);
                    setItemForm(EMPTY_ITEM);
                  }}
                  className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600"
                >
                  Cancel
                </button>
              )}
            </div>
          </form>

          <div className="space-y-3 lg:col-span-2">
            {menu.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
                No dishes yet. Add your first menu item on the left.
              </div>
            ) : (
              menu.map((item) => (
                <div
                  key={item.item_id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
                >
                  <div className="flex items-center gap-3">
                    {item.image_url && (
                      <img
                        src={item.image_url}
                        alt={item.name}
                        className="h-14 w-14 shrink-0 rounded-xl object-cover"
                      />
                    )}
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`h-2.5 w-2.5 rounded-full ${
                            item.is_veg ? "bg-emerald-500" : "bg-rose-500"
                          }`}
                        />
                        <span className="font-bold text-slate-900">{item.name}</span>
                        <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                          {item.category}
                        </span>
                        <span className="font-semibold text-orange-600">
                          {formatMoney(item.price)}
                        </span>
                      </div>
                      {item.description && (
                        <p className="mt-1 text-xs text-slate-500">{item.description}</p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => toggleItemAvailability(item)}
                      className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${
                        item.available
                          ? "bg-emerald-50 text-emerald-700"
                          : "bg-slate-100 text-slate-500"
                      }`}
                    >
                      {item.available ? "Available" : "Out of Stock"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingItemId(item.item_id);
                        setItemForm({
                          name: item.name,
                          description: item.description || "",
                          category: item.category || "South Indian",
                          price: String(item.price),
                          image_url: item.image_url || "",
                          is_veg: Boolean(item.is_veg),
                          available: Boolean(item.available),
                        });
                      }}
                      className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteItem(item.item_id)}
                      className="rounded-lg border border-rose-200 p-1.5 text-rose-600 hover:bg-rose-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      ) : (
        <form
          onSubmit={saveProfile}
          className="max-w-xl space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm"
        >
          <h3 className="text-base font-bold text-slate-900">Restaurant Profile</h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">
                Restaurant Name
              </label>
              <input
                type="text"
                required
                value={profileForm.name}
                onChange={(e) =>
                  setProfileForm({ ...profileForm, name: e.target.value })
                }
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">
                Cuisine Type
              </label>
              <input
                type="text"
                value={profileForm.cuisine}
                onChange={(e) =>
                  setProfileForm({ ...profileForm, cuisine: e.target.value })
                }
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">
              Description
            </label>
            <textarea
              rows={2}
              value={profileForm.description}
              onChange={(e) =>
                setProfileForm({ ...profileForm, description: e.target.value })
              }
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-semibold text-slate-600">
                Address
              </label>
              <input
                type="text"
                required
                value={profileForm.address}
                onChange={(e) =>
                  setProfileForm({ ...profileForm, address: e.target.value })
                }
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">
                Est. Delivery (mins)
              </label>
              <input
                type="number"
                min={10}
                value={profileForm.delivery_time_mins}
                onChange={(e) =>
                  setProfileForm({
                    ...profileForm,
                    delivery_time_mins: Number(e.target.value),
                  })
                }
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
            <input
              type="checkbox"
              checked={profileForm.is_open}
              onChange={(e) =>
                setProfileForm({ ...profileForm, is_open: e.target.checked })
              }
            />
            Restaurant is currently open and accepting orders
          </label>

          <button
            type="submit"
            className="rounded-xl bg-orange-500 px-5 py-2.5 text-sm font-semibold text-white hover:bg-orange-600"
          >
            Save Profile
          </button>
        </form>
      )}
    </div>
  );
}
