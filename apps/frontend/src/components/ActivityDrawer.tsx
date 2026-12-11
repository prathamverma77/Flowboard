import { useEffect, useState } from "react";
import { History, X } from "lucide-react";
import { apiFetch } from "../lib/api";
import type { ActivityLog } from "../types";
import { UserAvatar } from "./Navbar";

export function formatActivityMessage(item: ActivityLog): string {
  const actor = item.user.name || item.user.email;
  const meta = item.metadata || {};
  const issueTitle = item.issue?.title || (meta.title as string) || "an issue";

  switch (item.action) {
    case "ISSUE_CREATED":
      return `${actor} created "${issueTitle}" in ${String(meta.sectionTitle || "column")}`;
    case "ISSUE_MOVED":
      return `${actor} moved "${issueTitle}" to ${String(meta.toSectionTitle || "another column")}`;
    case "ISSUE_ASSIGNED":
      return `${actor} updated assignee on "${issueTitle}"`;
    case "ISSUE_UPDATED":
      return `${actor} updated "${issueTitle}"`;
    case "COMMENT_ADDED":
      return `${actor} commented on "${issueTitle}"`;
    case "SECTION_CREATED":
      return `${actor} added column "${String(meta.title || "")}"`;
    case "SECTION_DELETED":
      return `${actor} deleted column "${String(meta.title || "")}"`;
    default:
      return `${actor} performed ${item.action}`;
  }
}

export default function ActivityDrawer({
  boardId,
  onClose,
}: {
  boardId: string;
  onClose: () => void;
}) {
  const [activities, setActivities] = useState<ActivityLog[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    apiFetch<{ activities: ActivityLog[] }>(`/board/${boardId}/activity`)
      .then((res) => setActivities(res.activities))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [boardId]);

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end bg-slate-900/30 backdrop-blur-xs"
      onClick={onClose}
    >
      <aside
        className="flex h-full w-full max-w-md flex-col bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-indigo-600" />
            <h2 className="text-sm font-semibold text-slate-900">
              Board Activity
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {loading ? (
            <p className="text-sm text-slate-400">Loading activity...</p>
          ) : activities.length === 0 ? (
            <p className="text-sm text-slate-400">No activity recorded yet.</p>
          ) : (
            <div className="space-y-4">
              {activities.map((a) => (
                <div key={a.id} className="flex items-start gap-3">
                  <UserAvatar
                    name={a.user.name}
                    email={a.user.email}
                    avatarUrl={a.user.avatarUrl}
                    size="xs"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs leading-relaxed text-slate-700">
                      {formatActivityMessage(a)}
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      {new Date(a.createdAt).toLocaleString()}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
