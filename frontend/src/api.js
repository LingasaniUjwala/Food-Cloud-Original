const TOKEN_KEY = "foodcloud_token";

export function getStoredToken() {
  return localStorage.getItem(TOKEN_KEY) || "";
}

export function setStoredToken(token) {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

export async function apiRequest(path, options = {}) {
  const token = getStoredToken();
  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const response = await fetch(path, {
    ...options,
    headers,
  });

  const contentType = response.headers.get("content-type") || "";
  const data = contentType.includes("application/json")
    ? await response.json()
    : { error: await response.text() };

  if (!response.ok) {
    throw new Error(data.error || `Request failed (${response.status})`);
  }
  return data;
}

export const STATUS_META = {
  PLACED: {
    label: "Placed",
    badge: "bg-slate-100 text-slate-700 border-slate-200",
  },
  CONFIRMED: {
    label: "Confirmed",
    badge: "bg-blue-50 text-blue-700 border-blue-200",
  },
  PREPARING: {
    label: "Preparing",
    badge: "bg-amber-50 text-amber-700 border-amber-200",
  },
  READY_FOR_PICKUP: {
    label: "Ready for Pickup",
    badge: "bg-purple-50 text-purple-700 border-purple-200",
  },
  ASSIGNED: {
    label: "Driver Assigned",
    badge: "bg-indigo-50 text-indigo-700 border-indigo-200",
  },
  PICKED_UP: {
    label: "Picked Up",
    badge: "bg-cyan-50 text-cyan-700 border-cyan-200",
  },
  OUT_FOR_DELIVERY: {
    label: "Out for Delivery",
    badge: "bg-orange-50 text-orange-700 border-orange-200",
  },
  DELIVERED: {
    label: "Delivered",
    badge: "bg-emerald-50 text-emerald-700 border-emerald-200",
  },
  CANCELLED: {
    label: "Cancelled",
    badge: "bg-rose-50 text-rose-700 border-rose-200",
  },
};

export const FOOD_CATEGORIES = [
  "South Indian",
  "North Indian",
  "Biryanis",
  "Chinese",
  "Fast Food",
  "Desserts",
  "Beverages",
];

export function formatMoney(amount) {
  const num = Number(amount || 0);
  if (Number.isInteger(num)) {
    return `₹${num.toLocaleString("en-IN")}`;
  }
  return `₹${num.toFixed(2)}`;
}

export function formatTime(iso) {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleString([], {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}
