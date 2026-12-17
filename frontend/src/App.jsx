import { useEffect, useState } from "react";
import {
  UtensilsCrossed,
  Bell,
  LogOut,
  UserCircle2,
  Cloud,
  HardDrive,
} from "lucide-react";
import { apiRequest, getStoredToken, setStoredToken } from "./api";
import AuthModal from "./components/AuthModal";
import NotificationDrawer from "./components/NotificationDrawer";
import CustomerView from "./components/CustomerView";
import RestaurantDashboard from "./components/RestaurantDashboard";
import DeliveryDashboard from "./components/DeliveryDashboard";
import AdminDashboard from "./components/AdminDashboard";

export default function App() {
  const [health, setHealth] = useState({
    mode: "local",
    storage_backend: "local_json",
    sns_enabled: false,
  });
  const [user, setUser] = useState(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [viewMode, setViewMode] = useState("role"); // "role" | "browse"

  async function loadHealth() {
    try {
      const data = await apiRequest("/api/health");
      setHealth(data);
    } catch {
      // Backend might still be starting up during local dev
    }
  }

  async function loadSession() {
    const token = getStoredToken();
    if (!token) return;
    try {
      const data = await apiRequest("/api/auth/me");
      setUser(data.user);
    } catch {
      setStoredToken("");
      setUser(null);
    }
  }

  async function loadNotifications() {
    if (!getStoredToken()) {
      setNotifications([]);
      return;
    }
    try {
      const data = await apiRequest("/api/notifications");
      setNotifications(data.notifications || []);
    } catch {
      // Ignore notification fetch errors silently
    }
  }

  useEffect(() => {
    loadHealth();
    loadSession().then(loadNotifications);
  }, []);

  function handleAuthSuccess(data) {
    setStoredToken(data.token);
    setUser(data.user);
    setViewMode("role");
    loadNotifications();
  }

  function handleLogout() {
    setStoredToken("");
    setUser(null);
    setNotifications([]);
    setViewMode("role");
  }

  const showRoleDashboard =
    user && user.role !== "customer" && viewMode === "role";

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-orange-500 text-white shadow-sm">
              <UtensilsCrossed className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-lg font-extrabold tracking-tight text-slate-900">
                  FoodCloud
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                    health.mode === "aws"
                      ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                      : "bg-amber-50 text-amber-800 border border-amber-200"
                  }`}
                >
                  {health.mode === "aws" ? (
                    <>
                      <Cloud className="h-3 w-3" /> AWS DynamoDB + SNS
                    </>
                  ) : (
                    <>
                      <HardDrive className="h-3 w-3" /> Local Fallback Mode
                    </>
                  )}
                </span>
              </div>
              <p className="text-xs text-slate-500">
                AWS-Powered Online Food Delivery Platform
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {user && user.role !== "customer" && (
              <div className="inline-flex rounded-xl bg-slate-100 p-1 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setViewMode("role")}
                  className={`rounded-lg px-3 py-1.5 capitalize transition ${
                    viewMode === "role"
                      ? "bg-white text-slate-900 shadow-sm"
                      : "text-slate-600"
                  }`}
                >
                  {user.role} Portal
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("browse")}
                  className={`rounded-lg px-3 py-1.5 transition ${
                    viewMode === "browse"
                      ? "bg-white text-slate-900 shadow-sm"
                      : "text-slate-600"
                  }`}
                >
                  Browse Storefront
                </button>
              </div>
            )}

            {user && (
              <button
                type="button"
                onClick={() => {
                  loadNotifications();
                  setNotifOpen(true);
                }}
                className="relative inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <Bell className="h-4 w-4 text-orange-500" />
                <span>SNS Alerts</span>
                {notifications.length > 0 && (
                  <span className="rounded-full bg-orange-500 px-1.5 py-0.5 text-[10px] text-white">
                    {notifications.length}
                  </span>
                )}
              </button>
            )}

            {user ? (
              <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5">
                <UserCircle2 className="h-4 w-4 text-slate-500" />
                <div className="text-xs">
                  <p className="font-semibold text-slate-900">{user.name}</p>
                  <p className="capitalize text-[11px] text-slate-500">{user.role}</p>
                </div>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="ml-1 rounded-lg p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
                  title="Sign out"
                >
                  <LogOut className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="rounded-xl bg-orange-500 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-orange-600"
              >
                Sign In / Register
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {!showRoleDashboard ? (
          <CustomerView
            user={user}
            onRequireAuth={() => setAuthModalOpen(true)}
            onOrderChanged={loadNotifications}
          />
        ) : user.role === "restaurant" ? (
          <RestaurantDashboard user={user} onOrderChanged={loadNotifications} />
        ) : user.role === "delivery" ? (
          <DeliveryDashboard user={user} onOrderChanged={loadNotifications} />
        ) : (
          <AdminDashboard />
        )}
      </main>

      <AuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onAuthSuccess={handleAuthSuccess}
        appMode={health.mode}
      />

      <NotificationDrawer
        open={notifOpen}
        onClose={() => setNotifOpen(false)}
        notifications={notifications}
        onRefresh={loadNotifications}
      />
    </div>
  );
}
