import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Bell, CheckCheck, Kanban, LogOut, User as UserIcon } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useRealtime } from "../context/RealtimeContext";
import ProfileModal from "./ProfileModal";

export function UserAvatar({
  name,
  email,
  avatarUrl,
  size = "sm",
}: {
  name?: string | null;
  email: string;
  avatarUrl?: string | null;
  size?: "xs" | "sm" | "md";
}) {
  const dims =
    size === "xs"
      ? "h-6 w-6 text-[11px]"
      : size === "md"
        ? "h-9 w-9 text-sm"
        : "h-7 w-7 text-xs";
  const initial = (name || email).charAt(0).toUpperCase();

  if (avatarUrl) {
    return (
      <img
        src={avatarUrl}
        alt={name || email}
        className={`${dims} rounded-full object-cover ring-2 ring-white`}
      />
    );
  }

  return (
    <span
      className={`${dims} inline-flex items-center justify-center rounded-full bg-indigo-600 font-semibold text-white ring-2 ring-white`}
    >
      {initial}
    </span>
  );
}

export default function Navbar({ subtitle }: { subtitle?: string }) {
  const { user, signout } = useAuth();
  const { notifications, unreadCount, markNotificationRead } = useRealtime();
  const navigate = useNavigate();

  const [bellOpen, setBellOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);

  const handleNotificationClick = async (
    id: string,
    isRead: boolean,
    link: string | null
  ) => {
    if (!isRead) {
      await markNotificationRead(id);
    }
    setBellOpen(false);
    if (link) {
      navigate(link);
    }
  };

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <Link
              to="/orgs"
              className="flex items-center gap-2 text-base font-bold tracking-tight text-slate-900 hover:text-indigo-600"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-white shadow-sm">
                <Kanban className="h-4 w-4" />
              </span>
              FlowBoard
            </Link>
            {subtitle && (
              <>
                <span className="text-slate-300">/</span>
                <span className="truncate text-sm font-medium text-slate-600">
                  {subtitle}
                </span>
              </>
            )}
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            {/* Live Notification Bell */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setBellOpen((o) => !o)}
                className="relative rounded-lg p-2 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                title="Notifications"
              >
                <Bell className="h-5 w-5" />
                {unreadCount > 0 && (
                  <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white">
                    {unreadCount > 9 ? "9+" : unreadCount}
                  </span>
                )}
              </button>

              {bellOpen && (
                <div className="absolute right-0 mt-2 w-80 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
                  <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5">
                    <span className="text-sm font-semibold text-slate-800">
                      Notifications
                    </span>
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={() => void markNotificationRead()}
                        className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-700"
                      >
                        <CheckCheck className="h-3.5 w-3.5" />
                        Mark all read
                      </button>
                    )}
                  </div>

                  <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
                    {notifications.length === 0 ? (
                      <p className="px-4 py-8 text-center text-sm text-slate-400">
                        You're all caught up.
                      </p>
                    ) : (
                      notifications.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() =>
                            void handleNotificationClick(n.id, n.isRead, n.link)
                          }
                          className={`w-full px-4 py-3 text-left transition hover:bg-slate-50 ${
                            n.isRead ? "bg-white" : "bg-indigo-50/60"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-xs font-semibold text-slate-900">
                              {n.title}
                            </p>
                            {!n.isRead && (
                              <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-indigo-600" />
                            )}
                          </div>
                          <p className="mt-0.5 text-xs text-slate-600">
                            {n.message}
                          </p>
                          <p className="mt-1 text-[10px] text-slate-400">
                            {new Date(n.createdAt).toLocaleString()}
                          </p>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Profile Button */}
            {user && (
              <button
                type="button"
                onClick={() => setProfileOpen(true)}
                className="flex items-center gap-2 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <UserAvatar
                  name={user.name}
                  email={user.email}
                  avatarUrl={user.avatarUrl}
                  size="xs"
                />
                <span className="hidden max-w-32 truncate sm:inline">
                  {user.name || user.email}
                </span>
                <UserIcon className="h-3.5 w-3.5 text-slate-400 sm:hidden" />
              </button>
            )}

            <button
              type="button"
              onClick={() => void signout()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Sign out</span>
            </button>
          </div>
        </div>
      </header>

      {profileOpen && (
        <ProfileModal onClose={() => setProfileOpen(false)} />
      )}
    </>
  );
}
