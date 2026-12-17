import { useEffect, useMemo, useState } from "react";
import {
  Search,
  Star,
  Clock,
  ShoppingBag,
  Plus,
  Minus,
  Trash2,
  MapPin,
  ArrowLeft,
  RefreshCw,
  CheckCircle2,
  Sparkles,
  Store,
  Utensils,
} from "lucide-react";
import {
  apiRequest,
  FOOD_CATEGORIES,
  STATUS_META,
  formatMoney,
  formatTime,
} from "../api";
import OrderTimeline from "./OrderTimeline";

const DELIVERY_FEE = 29;
const FALLBACK_IMAGE = "/images/food/masala-dosa.jpg";

export default function CustomerView({ user, onRequireAuth, onOrderChanged }) {
  const [activeTab, setActiveTab] = useState("browse"); // "browse" | "restaurants" | "orders"
  const [restaurants, setRestaurants] = useState([]);
  const [menuItems, setMenuItems] = useState([]);
  const [categories, setCategories] = useState(FOOD_CATEGORIES);
  const [loadingMenu, setLoadingMenu] = useState(true);

  const [search, setSearch] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("All");
  const [vegOnly, setVegOnly] = useState(false);
  const [selectedRestaurant, setSelectedRestaurant] = useState(null);
  const [restaurantMenu, setRestaurantMenu] = useState([]);

  // Cart state: { restaurantId, restaurantName, items: [{ item_id, name, price, image_url, quantity }] }
  const [cart, setCart] = useState({
    restaurantId: null,
    restaurantName: "",
    items: [],
  });
  const [deliveryAddress, setDeliveryAddress] = useState(user?.address || "");
  const [orderNotes, setOrderNotes] = useState("");
  const [placingOrder, setPlacingOrder] = useState(false);

  const [orders, setOrders] = useState([]);
  const [loadingOrders, setLoadingOrders] = useState(false);
  const [banner, setBanner] = useState({ type: "", text: "" });

  useEffect(() => {
    if (user?.address && !deliveryAddress) {
      setDeliveryAddress(user.address);
    }
  }, [user, deliveryAddress]);

  async function loadCatalog() {
    setLoadingMenu(true);
    try {
      const [restRes, menuRes] = await Promise.all([
        apiRequest("/api/restaurants"),
        apiRequest("/api/menu"),
      ]);
      setRestaurants(restRes.restaurants || []);
      setMenuItems(menuRes.items || []);
      if (Array.isArray(menuRes.categories) && menuRes.categories.length > 0) {
        setCategories(menuRes.categories);
      }
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setLoadingMenu(false);
    }
  }

  async function loadMyOrders() {
    if (!user || user.role !== "customer") return;
    setLoadingOrders(true);
    try {
      const data = await apiRequest("/api/orders");
      setOrders(data.orders || []);
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setLoadingOrders(false);
    }
  }

  useEffect(() => {
    loadCatalog();
  }, []);

  useEffect(() => {
    if (user?.role === "customer") {
      loadMyOrders();
    } else {
      setOrders([]);
    }
  }, [user]);

  async function openRestaurant(rest) {
    setSelectedRestaurant(rest);
    setActiveTab("restaurants");
    setBanner({ type: "", text: "" });
    try {
      const data = await apiRequest(`/api/restaurants/${rest.restaurant_id}`);
      setSelectedRestaurant(data.restaurant);
      setRestaurantMenu(data.menu || []);
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    }
  }

  const filteredMenuItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return menuItems.filter((item) => {
      if (selectedCategory !== "All" && item.category !== selectedCategory) {
        return false;
      }
      if (vegOnly && !item.is_veg) {
        return false;
      }
      if (q) {
        const hay = `${item.name} ${item.description || ""} ${item.category || ""} ${
          item.restaurant_name || ""
        }`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [menuItems, selectedCategory, vegOnly, search]);

  const categoryCounts = useMemo(() => {
    const counts = { All: menuItems.length };
    for (const item of menuItems) {
      counts[item.category] = (counts[item.category] || 0) + 1;
    }
    return counts;
  }, [menuItems]);

  function getCartQuantity(itemId) {
    return cart.items.find((i) => i.item_id === itemId)?.quantity || 0;
  }

  function addToCart(item, restaurantNameOverride) {
    setBanner({ type: "", text: "" });
    const restId = item.restaurant_id;
    const restName = restaurantNameOverride || item.restaurant_name || "Kitchen";

    setCart((prev) => {
      if (prev.restaurantId && prev.restaurantId !== restId) {
        return {
          restaurantId: restId,
          restaurantName: restName,
          items: [
            {
              item_id: item.item_id,
              name: item.name,
              price: item.price,
              image_url: item.image_url,
              quantity: 1,
            },
          ],
        };
      }
      const existing = prev.items.find((i) => i.item_id === item.item_id);
      const nextItems = existing
        ? prev.items.map((i) =>
            i.item_id === item.item_id ? { ...i, quantity: i.quantity + 1 } : i
          )
        : [
            ...prev.items,
            {
              item_id: item.item_id,
              name: item.name,
              price: item.price,
              image_url: item.image_url,
              quantity: 1,
            },
          ];
      return {
        restaurantId: restId,
        restaurantName: restName,
        items: nextItems,
      };
    });
  }

  function updateCartQty(itemId, delta) {
    setCart((prev) => {
      const nextItems = prev.items
        .map((i) =>
          i.item_id === itemId ? { ...i, quantity: i.quantity + delta } : i
        )
        .filter((i) => i.quantity > 0);
      if (nextItems.length === 0) {
        return { restaurantId: null, restaurantName: "", items: [] };
      }
      return { ...prev, items: nextItems };
    });
  }

  const cartSubtotal = cart.items.reduce(
    (sum, item) => sum + item.price * item.quantity,
    0
  );
  const cartTotal = cart.items.length > 0 ? cartSubtotal + DELIVERY_FEE : 0;
  const totalCartItems = cart.items.reduce((s, i) => s + i.quantity, 0);

  async function placeOrder(e) {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    if (user.role !== "customer") {
      setBanner({
        type: "error",
        text: "Please sign in with a Customer account to place orders.",
      });
      return;
    }
    if (cart.items.length === 0) return;

    setPlacingOrder(true);
    setBanner({ type: "", text: "" });
    try {
      const data = await apiRequest("/api/orders", {
        method: "POST",
        body: JSON.stringify({
          restaurant_id: cart.restaurantId,
          delivery_address: deliveryAddress,
          notes: orderNotes,
          items: cart.items.map((i) => ({
            item_id: i.item_id,
            quantity: i.quantity,
          })),
        }),
      });
      setCart({ restaurantId: null, restaurantName: "", items: [] });
      setOrderNotes("");
      setBanner({
        type: "success",
        text: `Order ${data.order.order_id} placed! Notification dispatched via SNS.`,
      });
      await loadMyOrders();
      onOrderChanged?.();
      setActiveTab("orders");
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setPlacingOrder(false);
    }
  }

  async function cancelOrder(orderId) {
    try {
      await apiRequest(`/api/orders/${orderId}/status`, {
        method: "PATCH",
        body: JSON.stringify({
          status: "CANCELLED",
          note: "Cancelled by customer",
        }),
      });
      await loadMyOrders();
      onOrderChanged?.();
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    }
  }

  function renderFoodCard(item, restaurantNameOverride) {
    const qtyInCart = getCartQuantity(item.item_id);
    const isDisabled = !item.available || item.restaurant_is_open === false;
    return (
      <div
        key={item.item_id}
        className="group flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition duration-200 hover:-translate-y-1 hover:border-orange-300 hover:shadow-lg"
      >
        <div className="relative aspect-[16/10] w-full overflow-hidden bg-slate-100">
          <img
            src={item.image_url || FALLBACK_IMAGE}
            alt={item.name}
            loading="lazy"
            onError={(e) => {
              if (!e.currentTarget.dataset.fallback) {
                e.currentTarget.dataset.fallback = "1";
                e.currentTarget.src = FALLBACK_IMAGE;
              }
            }}
            className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
          />
          <div className="absolute left-3 top-3 flex items-center gap-1.5">
            <span className="rounded-full bg-white/95 px-2.5 py-0.5 text-[11px] font-semibold text-slate-800 shadow-sm backdrop-blur">
              {item.category}
            </span>
          </div>
          <div
            className="absolute right-3 top-3 flex h-6 w-6 items-center justify-center rounded-md bg-white/95 shadow-sm"
            title={item.is_veg ? "Vegetarian" : "Non-Vegetarian"}
          >
            <span
              className={`h-2.5 w-2.5 rounded-full ${
                item.is_veg ? "bg-emerald-600" : "bg-rose-600"
              }`}
            />
          </div>
          {!item.available && (
            <div className="absolute inset-0 flex items-center justify-center bg-slate-900/55 text-xs font-bold uppercase tracking-wider text-white">
              Out of Stock
            </div>
          )}
        </div>

        <div className="flex flex-1 flex-col justify-between p-4">
          <div>
            <div className="flex items-start justify-between gap-2">
              <h3 className="text-base font-bold text-slate-900 group-hover:text-orange-600">
                {item.name}
              </h3>
              <span className="shrink-0 rounded-lg bg-orange-50 px-2 py-0.5 text-sm font-extrabold text-orange-700">
                {formatMoney(item.price)}
              </span>
            </div>
            {(item.restaurant_name || restaurantNameOverride) && (
              <p className="mt-0.5 text-[11px] font-medium text-slate-400">
                {restaurantNameOverride || item.restaurant_name}
              </p>
            )}
            <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-slate-600">
              {item.description || "Freshly prepared to order with authentic spices."}
            </p>
          </div>

          <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3">
            <span className="text-xs font-semibold text-slate-500">
              {item.is_veg ? "Pure Veg" : "Non-Veg"}
            </span>

            {qtyInCart > 0 ? (
              <div className="inline-flex items-center gap-2 rounded-xl border border-orange-200 bg-orange-50 px-2 py-1">
                <button
                  type="button"
                  onClick={() => updateCartQty(item.item_id, -1)}
                  className="rounded-lg p-1 text-orange-700 hover:bg-orange-100"
                  aria-label={`Decrease ${item.name}`}
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <span className="min-w-[18px] text-center text-xs font-bold text-orange-900">
                  {qtyInCart}
                </span>
                <button
                  type="button"
                  onClick={() => updateCartQty(item.item_id, 1)}
                  className="rounded-lg p-1 text-orange-700 hover:bg-orange-100"
                  aria-label={`Increase ${item.name}`}
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={isDisabled}
                onClick={() => addToCart(item, restaurantNameOverride)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-orange-500 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-orange-600 disabled:cursor-not-allowed disabled:bg-slate-300"
              >
                <Plus className="h-3.5 w-3.5" />
                Add to Cart
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Hero & Navigation Bar */}
      <div className="overflow-hidden rounded-3xl bg-gradient-to-r from-orange-600 via-orange-500 to-amber-500 p-6 text-white shadow-md sm:p-8">
        <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
          <div className="max-w-2xl space-y-2">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-white/20 px-3 py-1 text-xs font-semibold backdrop-blur">
              <Sparkles className="h-3.5 w-3.5" />
              Hot & Fresh · Delivered in Minutes
            </div>
            <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
              Craving South Indian Dosas, Dum Biryani, or Crispy Fast Food?
            </h1>
            <p className="text-sm text-orange-50">
              Explore {menuItems.length}+ freshly prepared dishes across 7 curated
              categories with live order tracking and instant SNS notifications.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-2xl bg-white/15 p-1 backdrop-blur">
              <button
                type="button"
                onClick={() => {
                  setActiveTab("browse");
                  setSelectedRestaurant(null);
                }}
                className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold transition ${
                  activeTab === "browse"
                    ? "bg-white text-orange-600 shadow-sm"
                    : "text-white hover:bg-white/10"
                }`}
              >
                <Utensils className="h-3.5 w-3.5" />
                Explore Menu
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab("restaurants");
                  setSelectedRestaurant(null);
                }}
                className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold transition ${
                  activeTab === "restaurants"
                    ? "bg-white text-orange-600 shadow-sm"
                    : "text-white hover:bg-white/10"
                }`}
              >
                <Store className="h-3.5 w-3.5" />
                Restaurants ({restaurants.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!user) {
                    onRequireAuth();
                    return;
                  }
                  setActiveTab("orders");
                  loadMyOrders();
                }}
                className={`rounded-xl px-4 py-2 text-xs font-bold transition ${
                  activeTab === "orders"
                    ? "bg-white text-orange-600 shadow-sm"
                    : "text-white hover:bg-white/10"
                }`}
              >
                My Orders {orders.length > 0 ? `(${orders.length})` : ""}
              </button>
            </div>
          </div>
        </div>
      </div>

      {banner.text && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-sm ${
            banner.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-rose-200 bg-rose-50 text-rose-700"
          }`}
        >
          {banner.type === "success" && <CheckCircle2 className="h-4 w-4 shrink-0" />}
          <span>{banner.text}</span>
        </div>
      )}

      {(activeTab === "browse" || activeTab === "restaurants") && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-4">
          <div className="space-y-5 lg:col-span-3">
            {activeTab === "browse" && (
              <>
                {/* Search + Veg Toggle + Category Filter Bar */}
                <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                    <div className="relative flex-1">
                      <Search className="absolute left-3.5 top-2.5 h-4 w-4 text-slate-400" />
                      <input
                        type="text"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="Search Masala Dosa, Paneer Butter Masala, Biryani, Pizza..."
                        className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-10 pr-3 text-sm focus:border-orange-500 focus:bg-white focus:outline-none"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => setVegOnly((v) => !v)}
                      className={`inline-flex items-center justify-center gap-2 rounded-xl border px-4 py-2 text-xs font-semibold transition ${
                        vegOnly
                          ? "border-emerald-500 bg-emerald-50 text-emerald-800"
                          : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                      }`}
                    >
                      <span className="h-2.5 w-2.5 rounded-full bg-emerald-600" />
                      Pure Veg Only
                    </button>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {["All", ...categories].map((cat) => {
                      const active = selectedCategory === cat;
                      const count = categoryCounts[cat] || 0;
                      return (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setSelectedCategory(cat)}
                          className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                            active
                              ? "bg-orange-500 text-white shadow-sm"
                              : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                          }`}
                        >
                          {cat} ({count})
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Dish Grid */}
                {loadingMenu ? (
                  <div className="rounded-2xl bg-white p-12 text-center text-sm text-slate-500">
                    Loading delicious menu items...
                  </div>
                ) : filteredMenuItems.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
                    No dishes match your filters. Try clearing search or choosing "All".
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3">
                    {filteredMenuItems.map((item) => renderFoodCard(item))}
                  </div>
                )}
              </>
            )}

            {activeTab === "restaurants" && !selectedRestaurant && (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {restaurants.map((rest) => (
                  <div
                    key={rest.restaurant_id}
                    onClick={() => openRestaurant(rest)}
                    className="group cursor-pointer rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:-translate-y-0.5 hover:border-orange-300 hover:shadow-md"
                  >
                    <div className="mb-3 flex items-start justify-between gap-2">
                      <div>
                        <span className="inline-block rounded-md bg-orange-50 px-2 py-0.5 text-[11px] font-semibold text-orange-700">
                          {rest.cuisine}
                        </span>
                        <h3 className="mt-1.5 text-lg font-bold text-slate-900 group-hover:text-orange-600">
                          {rest.name}
                        </h3>
                      </div>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                          rest.is_open
                            ? "bg-emerald-50 text-emerald-700"
                            : "bg-slate-100 text-slate-500"
                        }`}
                      >
                        {rest.is_open ? "Open" : "Closed"}
                      </span>
                    </div>
                    <p className="line-clamp-2 text-xs text-slate-500">
                      {rest.description || rest.address}
                    </p>
                    <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 text-xs text-slate-600">
                      <span className="inline-flex items-center gap-1 font-medium">
                        <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                        {rest.rating || "4.6"}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3.5 w-3.5 text-slate-400" />
                        {rest.delivery_time_mins || 30} mins
                      </span>
                      <span className="font-semibold text-orange-600">
                        {rest.available_items_count ?? 0} dishes →
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {activeTab === "restaurants" && selectedRestaurant && (
              <div className="space-y-4">
                <button
                  type="button"
                  onClick={() => setSelectedRestaurant(null)}
                  className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-orange-600"
                >
                  <ArrowLeft className="h-4 w-4" />
                  Back to all restaurants
                </button>

                <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <span className="rounded-md bg-orange-50 px-2 py-0.5 text-xs font-semibold text-orange-700">
                        {selectedRestaurant.cuisine}
                      </span>
                      <h2 className="mt-1 text-2xl font-bold text-slate-900">
                        {selectedRestaurant.name}
                      </h2>
                      <p className="mt-1 text-sm text-slate-500">
                        {selectedRestaurant.description}
                      </p>
                      <p className="mt-2 inline-flex items-center gap-1 text-xs text-slate-500">
                        <MapPin className="h-3.5 w-3.5" />
                        {selectedRestaurant.address}
                      </p>
                    </div>
                    <span
                      className={`rounded-full px-3 py-1 text-xs font-semibold ${
                        selectedRestaurant.is_open
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-rose-100 text-rose-700"
                      }`}
                    >
                      {selectedRestaurant.is_open
                        ? "Accepting Orders"
                        : "Currently Closed"}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3">
                  {restaurantMenu.map((item) =>
                    renderFoodCard(item, selectedRestaurant.name)
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Sticky Cart & Checkout Panel */}
          <div className="lg:col-span-1">
            <div className="sticky top-24 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="mb-4 flex items-center justify-between">
                <h3 className="flex items-center gap-2 text-base font-bold text-slate-900">
                  <ShoppingBag className="h-5 w-5 text-orange-500" />
                  Your Cart {totalCartItems > 0 ? `(${totalCartItems})` : ""}
                </h3>
                {cart.items.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setCart({ restaurantId: null, restaurantName: "", items: [] })
                    }
                    className="text-xs font-medium text-slate-400 hover:text-rose-600"
                  >
                    Clear
                  </button>
                )}
              </div>

              {cart.items.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500">
                  Add delicious dishes from the menu to start your order.
                </div>
              ) : (
                <form onSubmit={placeOrder} className="space-y-4">
                  <p className="rounded-lg bg-orange-50 px-3 py-1.5 text-xs font-semibold text-orange-800">
                    Ordering from: {cart.restaurantName}
                  </p>

                  <div className="max-h-64 divide-y divide-slate-100 overflow-y-auto pr-1">
                    {cart.items.map((item) => (
                      <div
                        key={item.item_id}
                        className="flex items-center justify-between gap-2 py-2.5 text-sm"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <img
                            src={item.image_url || FALLBACK_IMAGE}
                            alt={item.name}
                            className="h-9 w-9 shrink-0 rounded-lg object-cover"
                          />
                          <div className="min-w-0">
                            <p className="truncate text-xs font-semibold text-slate-900">
                              {item.name}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              {formatMoney(item.price)} each
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => updateCartQty(item.item_id, -1)}
                            className="rounded-lg border border-slate-200 p-1 text-slate-600 hover:bg-slate-100"
                          >
                            {item.quantity === 1 ? (
                              <Trash2 className="h-3 w-3 text-rose-500" />
                            ) : (
                              <Minus className="h-3 w-3" />
                            )}
                          </button>
                          <span className="w-5 text-center text-xs font-bold">
                            {item.quantity}
                          </span>
                          <button
                            type="button"
                            onClick={() => updateCartQty(item.item_id, 1)}
                            className="rounded-lg border border-slate-200 p-1 text-slate-600 hover:bg-slate-100"
                          >
                            <Plus className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="space-y-2 border-t border-slate-100 pt-3 text-xs">
                    <div className="flex justify-between text-slate-600">
                      <span>Subtotal</span>
                      <span>{formatMoney(cartSubtotal)}</span>
                    </div>
                    <div className="flex justify-between text-slate-600">
                      <span>Delivery Fee</span>
                      <span>{formatMoney(DELIVERY_FEE)}</span>
                    </div>
                    <div className="flex justify-between text-sm font-bold text-slate-900">
                      <span>Total</span>
                      <span>{formatMoney(cartTotal)}</span>
                    </div>
                  </div>

                  <div className="space-y-2.5 border-t border-slate-100 pt-3">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-600">
                        Delivery Address
                      </label>
                      <input
                        type="text"
                        required
                        value={deliveryAddress}
                        onChange={(e) => setDeliveryAddress(e.target.value)}
                        placeholder="Flat no, street & landmark"
                        className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-orange-500 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-600">
                        Delivery Instructions (optional)
                      </label>
                      <input
                        type="text"
                        value={orderNotes}
                        onChange={(e) => setOrderNotes(e.target.value)}
                        placeholder="Extra chutney, ring bell..."
                        className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-orange-500 focus:outline-none"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={placingOrder}
                    className="w-full rounded-xl bg-orange-500 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-orange-600 disabled:opacity-60"
                  >
                    {placingOrder
                      ? "Placing Order..."
                      : user
                      ? `Place Order · ${formatMoney(cartTotal)}`
                      : "Sign In to Place Order"}
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {activeTab === "orders" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-slate-900">
              Order History & Live Tracking
            </h2>
            <button
              type="button"
              onClick={loadMyOrders}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh Status
            </button>
          </div>

          {loadingOrders ? (
            <div className="rounded-2xl bg-white p-8 text-center text-sm text-slate-500">
              Loading your orders...
            </div>
          ) : orders.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
              You have not placed any orders yet.
            </div>
          ) : (
            orders.map((order) => (
              <div
                key={order.order_id}
                className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2.5">
                      <span className="text-base font-bold text-slate-900">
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
                    <p className="mt-1 text-sm font-medium text-slate-700">
                      {order.restaurant_name} · Placed {formatTime(order.created_at)}
                    </p>
                    <p className="text-xs text-slate-500">
                      Deliver to: {order.delivery_address}
                      {order.delivery_partner_name &&
                        ` · Driver: ${order.delivery_partner_name} (${
                          order.delivery_partner_phone || "No phone"
                        })`}
                    </p>
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="text-base font-bold text-slate-900">
                      {formatMoney(order.total_amount)}
                    </span>
                    {order.status === "PLACED" && (
                      <button
                        type="button"
                        onClick={() => cancelOrder(order.order_id)}
                        className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                      >
                        Cancel Order
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap gap-2 text-xs text-slate-600">
                  {order.items?.map((i) => (
                    <span
                      key={i.item_id}
                      className="rounded-lg bg-slate-100 px-2.5 py-1 font-medium"
                    >
                      {i.quantity}× {i.name} ({formatMoney(i.subtotal)})
                    </span>
                  ))}
                </div>

                <OrderTimeline status={order.status} history={order.status_history} />
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
