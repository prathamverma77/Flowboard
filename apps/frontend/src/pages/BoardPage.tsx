import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft,
  Calendar,
  Check,
  History,
  MessageSquare,
  Pencil,
  Plus,
  Search,
  Trash2,
  Wifi,
  X,
} from "lucide-react";
import ActivityDrawer from "../components/ActivityDrawer";
import ConfirmDialog from "../components/ConfirmDialog";
import IssueModal from "../components/IssueModal";
import Navbar, { UserAvatar } from "../components/Navbar";
import { useAuth } from "../context/AuthContext";
import { useRealtime } from "../context/RealtimeContext";
import { apiFetch } from "../lib/api";
import type {
  Board,
  Issue,
  Label,
  OrgMember,
  PresenceUser,
  Priority,
  Section,
} from "../types";

const PRIORITY_BADGE: Record<Priority, string> = {
  LOW: "bg-slate-100 text-slate-600",
  MEDIUM: "bg-sky-100 text-sky-700",
  HIGH: "bg-amber-100 text-amber-800",
  URGENT: "bg-rose-100 text-rose-700",
};

const BOARD_RELOAD_EVENTS = new Set<string>([
  "board:updated",
  "section:created",
  "section:updated",
  "section:reordered",
  "section:deleted",
  "issue:created",
  "issue:updated",
  "issue:moved",
  "issue:deleted",
  "comment:created",
  "comment:updated",
  "comment:deleted",
]);

export default function BoardPage() {
  const { orgId, boardId } = useParams<{ orgId: string; boardId: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const {
    wsStatus,
    wsError,
    clearWsError,
    onlineUsers,
    joinBoard,
    leaveBoard,
    emitDragging,
    subscribe,
  } = useRealtime();

  const [board, setBoard] = useState<Board | null>(null);
  const [members, setMembers] = useState<OrgMember[]>([]);
  const [labels, setLabels] = useState<Label[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState("");
  const [filterPriority, setFilterPriority] = useState("");
  const [filterAssigneeId, setFilterAssigneeId] = useState("");
  const [filterLabelId, setFilterLabelId] = useState("");

  // UI state
  const [newSectionTitle, setNewSectionTitle] = useState("");
  const [addingSection, setAddingSection] = useState(false);
  const [newIssueTitles, setNewIssueTitles] = useState<Record<string, string>>(
    {}
  );
  const [addingIssueBySection, setAddingIssueBySection] = useState<
    Record<string, boolean>
  >({});
  const [editingSectionId, setEditingSectionId] = useState<string | null>(null);
  const [editingSectionTitle, setEditingSectionTitle] = useState("");
  const [savingSectionRename, setSavingSectionRename] = useState(false);
  const [confirmDeleteSection, setConfirmDeleteSection] =
    useState<Section | null>(null);
  const [deletingSection, setDeletingSection] = useState(false);
  const [selectedIssueId, setSelectedIssueId] = useState<string | null>(null);
  const [activityOpen, setActivityOpen] = useState(false);

  // Drag state
  const [draggedIssueId, setDraggedIssueId] = useState<string | null>(null);
  const [draggedSectionId, setDraggedSectionId] = useState<string | null>(null);
  const [peerDragging, setPeerDragging] = useState<
    Record<string, PresenceUser>
  >({});

  const loadBoard = useCallback(async () => {
    if (!orgId || !boardId) return;
    try {
      const params = new URLSearchParams({ orgId });
      if (search.trim()) params.set("search", search.trim());
      if (filterPriority) params.set("priority", filterPriority);
      if (filterAssigneeId) params.set("assigneeId", filterAssigneeId);
      if (filterLabelId) params.set("labelId", filterLabelId);

      const data = await apiFetch<{ boards: Board[] }>(
        `/boards?${params.toString()}`
      );
      const found = data.boards.find((b) => b.id === boardId) || null;
      setBoard(found);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load board");
    } finally {
      setLoading(false);
    }
  }, [boardId, filterAssigneeId, filterLabelId, filterPriority, orgId, search]);

  // Reset stale board state when switching org or board routes
  useEffect(() => {
    setBoard(null);
    setMembers([]);
    setLabels([]);
    setError(null);
    setLoading(true);
    setSelectedIssueId(null);
    setActivityOpen(false);
    setEditingSectionId(null);
    setConfirmDeleteSection(null);
  }, [orgId, boardId]);

  // Load org metadata (members & labels) once
  useEffect(() => {
    if (!orgId) return;
    let active = true;
    Promise.all([
      apiFetch<{ members: OrgMember[] }>(`/organization/${orgId}/members`),
      apiFetch<{ labels: Label[] }>(`/labels?orgId=${orgId}`),
    ])
      .then(([mRes, lRes]) => {
        if (!active) return;
        setMembers(mRes.members);
        setLabels(lRes.labels);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [orgId]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadBoard();
    }, 150);
    return () => clearTimeout(timer);
  }, [loadBoard]);

  // Join WS board room and react to server-authoritative pushes
  useEffect(() => {
    if (!boardId) return;
    joinBoard(boardId);

    const unsubscribe = subscribe((msg) => {
      if (msg.type === "user_left") {
        setPeerDragging((prev) => {
          const next: Record<string, PresenceUser> = {};
          for (const [issId, u] of Object.entries(prev)) {
            if (u.id !== msg.userId) next[issId] = u;
          }
          return next;
        });
        return;
      }

      if (msg.type === "issue:dragging" && msg.boardId === boardId) {
        setPeerDragging((prev) => {
          const next = { ...prev };
          if (msg.isDragging) {
            next[msg.issueId] = msg.user;
          } else {
            delete next[msg.issueId];
          }
          return next;
        });
        return;
      }

      if (msg.type === "board:deleted" && msg.boardId === boardId) {
        setSelectedIssueId(null);
        setActivityOpen(false);
        if (orgId) {
          navigate(`/orgs/${orgId}/boards`, { replace: true });
        } else {
          setBoard(null);
          setError("This board was deleted.");
        }
        return;
      }

      if (
        BOARD_RELOAD_EVENTS.has(msg.type) &&
        "boardId" in msg &&
        msg.boardId === boardId
      ) {
        void loadBoard();
      }
    });

    return () => {
      unsubscribe();
      leaveBoard(boardId);
    };
  }, [boardId, joinBoard, leaveBoard, loadBoard, navigate, orgId, subscribe]);

  const handleAddSection = async (e: FormEvent) => {
    e.preventDefault();
    if (!boardId || !newSectionTitle.trim() || addingSection) return;
    setAddingSection(true);
    try {
      await apiFetch("/section", {
        method: "POST",
        body: JSON.stringify({ title: newSectionTitle.trim(), boardId }),
      });
      setNewSectionTitle("");
      await loadBoard();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add column");
    } finally {
      setAddingSection(false);
    }
  };

  const handleRenameSection = async (sectionId: string) => {
    const trimmed = editingSectionTitle.trim();
    if (!trimmed || savingSectionRename) return;
    setSavingSectionRename(true);
    try {
      await apiFetch("/section", {
        method: "PUT",
        body: JSON.stringify({ sectionId, title: trimmed }),
      });
      setEditingSectionId(null);
      setEditingSectionTitle("");
      await loadBoard();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to rename column");
    } finally {
      setSavingSectionRename(false);
    }
  };

  const handleDeleteSection = async () => {
    if (!confirmDeleteSection) return;
    setDeletingSection(true);
    try {
      await apiFetch("/section", {
        method: "DELETE",
        body: JSON.stringify({ sectionId: confirmDeleteSection.id }),
      });
      setConfirmDeleteSection(null);
      await loadBoard();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete column");
      setConfirmDeleteSection(null);
    } finally {
      setDeletingSection(false);
    }
  };

  const handleAddIssue = async (e: FormEvent, sectionId: string) => {
    e.preventDefault();
    const title = (newIssueTitles[sectionId] || "").trim();
    if (!boardId || !title || addingIssueBySection[sectionId]) return;
    setAddingIssueBySection((prev) => ({ ...prev, [sectionId]: true }));
    try {
      await apiFetch("/issue", {
        method: "POST",
        body: JSON.stringify({ title, boardId, sectionId }),
      });
      setNewIssueTitles((prev) => ({ ...prev, [sectionId]: "" }));
      await loadBoard();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create issue");
    } finally {
      setAddingIssueBySection((prev) => ({ ...prev, [sectionId]: false }));
    }
  };

  // Drag-and-drop card placement
  const handleDropIssue = async (toSection: Section, targetIndex?: number) => {
    if (!draggedIssueId || !board) return;
    const issueId = draggedIssueId;
    setDraggedIssueId(null);
    emitDragging(board.id, issueId, false);

    const siblings = toSection.issues.filter((i) => i.id !== issueId);
    const insertAt =
      targetIndex === undefined
        ? siblings.length
        : Math.min(targetIndex, siblings.length);

    const prevIssueId = insertAt > 0 ? siblings[insertAt - 1]?.id ?? null : null;
    const nextIssueId =
      insertAt < siblings.length ? siblings[insertAt]?.id ?? null : null;

    try {
      await apiFetch("/issue/move", {
        method: "PUT",
        body: JSON.stringify({
          issueId,
          toSectionId: toSection.id,
          prevIssueId,
          nextIssueId,
        }),
      });
      await loadBoard();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to move issue");
    }
  };

  // Drag-and-drop column reordering
  const handleDropSection = async (targetIndex: number) => {
    if (!draggedSectionId || !board) return;
    const sectionId = draggedSectionId;
    setDraggedSectionId(null);

    const siblings = board.sections.filter((s) => s.id !== sectionId);
    const prevSectionId =
      targetIndex > 0 ? siblings[targetIndex - 1]?.id ?? null : null;
    const nextSectionId =
      targetIndex < siblings.length ? siblings[targetIndex]?.id ?? null : null;

    try {
      await apiFetch("/section/reorder", {
        method: "PUT",
        body: JSON.stringify({ sectionId, prevSectionId, nextSectionId }),
      });
      await loadBoard();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reorder column");
    }
  };

  const currentMemberRole = members.find((m) => m.userId === user?.id)?.role;
  const canAdmin =
    currentMemberRole === "OWNER" || currentMemberRole === "ADMIN";

  return (
    <div className="flex min-h-screen flex-col bg-slate-100">
      <Navbar subtitle={board?.title || "Board"} />

      {/* Sub-header: Presence, Filters, Activity */}
      <div className="border-b border-slate-200 bg-white px-4 py-3 sm:px-6">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link
              to={`/orgs/${orgId}/boards`}
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-900"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Boards
            </Link>
            <span className="text-slate-300">|</span>
            <h1 className="text-base font-bold text-slate-900">
              {board?.title || "Loading..."}
            </h1>
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                wsStatus === "connected"
                  ? "bg-emerald-50 text-emerald-700"
                  : "bg-amber-50 text-amber-700"
              }`}
            >
              <Wifi className="h-3 w-3" />
              {wsStatus === "connected" ? "Live" : wsStatus}
            </span>
          </div>

          <div className="flex items-center gap-3">
            {/* Rich Presence Avatar Stack */}
            <div className="flex items-center -space-x-2">
              {onlineUsers.map((u) => (
                <div key={u.id} title={`${u.name || u.email} (online)`}>
                  <UserAvatar
                    name={u.name}
                    email={u.email}
                    avatarUrl={u.avatarUrl}
                    size="sm"
                  />
                </div>
              ))}
            </div>

            {boardId && (
              <button
                type="button"
                onClick={() => setActivityOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <History className="h-3.5 w-3.5" />
                Activity
              </button>
            )}
          </div>
        </div>

        {/* Search & Filters */}
        <div className="mx-auto mt-3 flex max-w-7xl flex-wrap items-center gap-2">
          <div className="relative min-w-48 max-w-xs flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search issues..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs focus:border-indigo-500 focus:bg-white focus:outline-none"
            />
          </div>

          <select
            value={filterPriority}
            onChange={(e) => setFilterPriority(e.target.value)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs"
          >
            <option value="">All Priorities</option>
            <option value="URGENT">URGENT</option>
            <option value="HIGH">HIGH</option>
            <option value="MEDIUM">MEDIUM</option>
            <option value="LOW">LOW</option>
          </select>

          <select
            value={filterAssigneeId}
            onChange={(e) => setFilterAssigneeId(e.target.value)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs"
          >
            <option value="">All Assignees</option>
            {members.map((m) => (
              <option key={m.userId} value={m.userId}>
                {m.name || m.email}
              </option>
            ))}
          </select>

          <select
            value={filterLabelId}
            onChange={(e) => setFilterLabelId(e.target.value)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs"
          >
            <option value="">All Labels</option>
            {labels.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>

          {(search || filterPriority || filterAssigneeId || filterLabelId) && (
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setFilterPriority("");
                setFilterAssigneeId("");
                setFilterLabelId("");
              }}
              className="text-xs font-medium text-indigo-600 hover:text-indigo-700"
            >
              Reset
            </button>
          )}
        </div>
      </div>

      {wsError && (
        <div className="mx-auto mt-4 flex w-full max-w-7xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex w-full items-center justify-between rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-800">
            <span>{wsError}</span>
            <button
              type="button"
              onClick={clearWsError}
              className="ml-4 text-amber-700 underline hover:text-amber-900"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className="mx-auto mt-3 w-full max-w-7xl px-4">
          <div className="rounded-xl bg-rose-50 px-4 py-2 text-xs text-rose-700">
            {error}
          </div>
        </div>
      )}

      {/* Kanban Columns */}
      <div className="flex flex-1 gap-4 overflow-x-auto p-4 sm:p-6">
        {loading ? (
          <p className="text-sm text-slate-500">Loading board...</p>
        ) : (
          board?.sections.map((section, colIdx) => (
            <div
              key={section.id}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (draggedSectionId && draggedSectionId !== section.id) {
                  void handleDropSection(colIdx);
                } else if (draggedIssueId) {
                  void handleDropIssue(section);
                }
              }}
              className="flex w-80 shrink-0 flex-col rounded-2xl border border-slate-200/80 bg-slate-200/60 p-3"
            >
              <div
                draggable={editingSectionId !== section.id}
                onDragStart={() => setDraggedSectionId(section.id)}
                onDragEnd={() => setDraggedSectionId(null)}
                className="mb-3 flex cursor-grab items-center justify-between gap-2 px-1"
              >
                {editingSectionId === section.id ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleRenameSection(section.id);
                    }}
                    className="flex flex-1 items-center gap-1"
                  >
                    <input
                      type="text"
                      value={editingSectionTitle}
                      onChange={(e) => setEditingSectionTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") setEditingSectionId(null);
                      }}
                      autoFocus
                      required
                      className="w-full rounded-lg border border-indigo-300 bg-white px-2 py-1 text-xs font-semibold focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={savingSectionRename}
                      title="Save column name"
                      className="rounded p-1 text-emerald-600 hover:bg-white"
                    >
                      <Check className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingSectionId(null)}
                      title="Cancel"
                      className="rounded p-1 text-slate-400 hover:bg-white"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </form>
                ) : (
                  <>
                    <div className="flex items-center gap-2">
                      <h2 className="text-sm font-semibold text-slate-800">
                        {section.title}
                      </h2>
                      <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-500">
                        {section.issues.length}
                      </span>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingSectionId(section.id);
                          setEditingSectionTitle(section.title);
                        }}
                        className="rounded p-1 text-slate-400 hover:bg-white hover:text-slate-700"
                        title="Rename column"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteSection(section)}
                        className="rounded p-1 text-slate-400 hover:bg-white hover:text-rose-600"
                        title="Delete column"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </>
                )}
              </div>

              {/* Cards */}
              <div className="flex-1 space-y-2.5 overflow-y-auto">
                {section.issues.map((issue: Issue, cardIdx) => {
                  const dragger = peerDragging[issue.id];
                  const isOverdue =
                    issue.dueDate && new Date(issue.dueDate) < new Date();

                  return (
                    <div
                      key={issue.id}
                      draggable
                      onDragStart={(e) => {
                        e.stopPropagation();
                        setDraggedIssueId(issue.id);
                        emitDragging(board.id, issue.id, true);
                      }}
                      onDragEnd={() => {
                        setDraggedIssueId(null);
                        emitDragging(board.id, issue.id, false);
                      }}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (draggedIssueId) {
                          void handleDropIssue(section, cardIdx);
                        }
                      }}
                      onClick={() => setSelectedIssueId(issue.id)}
                      className="cursor-pointer rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs transition hover:border-indigo-300 hover:shadow-sm"
                    >
                      {dragger && (
                        <div className="mb-2 inline-flex animate-pulse items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-medium text-indigo-700">
                          {dragger.name || dragger.email} is moving...
                        </div>
                      )}

                      {/* Labels */}
                      {issue.labels && issue.labels.length > 0 && (
                        <div className="mb-2 flex flex-wrap gap-1">
                          {issue.labels.map((entry) => (
                            <span
                              key={entry.labelId}
                              className="rounded-full px-2 py-0.5 text-[10px] font-semibold text-white"
                              style={{ backgroundColor: entry.label.color }}
                            >
                              {entry.label.name}
                            </span>
                          ))}
                        </div>
                      )}

                      <p className="text-sm font-medium text-slate-900">
                        {issue.title}
                      </p>

                      <div className="mt-3 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span
                            className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                              PRIORITY_BADGE[issue.priority]
                            }`}
                          >
                            {issue.priority}
                          </span>
                          {issue.dueDate && (
                            <span
                              className={`inline-flex items-center gap-1 text-[11px] ${
                                isOverdue
                                  ? "font-semibold text-rose-600"
                                  : "text-slate-400"
                              }`}
                            >
                              <Calendar className="h-3 w-3" />
                              {new Date(issue.dueDate).toLocaleDateString()}
                            </span>
                          )}
                          {(issue._count?.comments ?? 0) > 0 && (
                            <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                              <MessageSquare className="h-3 w-3" />
                              {issue._count?.comments}
                            </span>
                          )}
                        </div>

                        {issue.assignee && (
                          <div
                            title={`Assigned to ${issue.assignee.name || issue.assignee.email}`}
                          >
                            <UserAvatar
                              name={issue.assignee.name}
                              email={issue.assignee.email}
                              avatarUrl={issue.assignee.avatarUrl}
                              size="xs"
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Add Card Input */}
              <form
                onSubmit={(e) => void handleAddIssue(e, section.id)}
                className="mt-3 flex gap-1.5"
              >
                <input
                  type="text"
                  value={newIssueTitles[section.id] || ""}
                  onChange={(e) =>
                    setNewIssueTitles((prev) => ({
                      ...prev,
                      [section.id]: e.target.value,
                    }))
                  }
                  placeholder="+ Add issue..."
                  className="flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={Boolean(addingIssueBySection[section.id])}
                  className="rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {addingIssueBySection[section.id] ? "..." : "Add"}
                </button>
              </form>
            </div>
          ))
        )}

        {/* Add Column Card */}
        <form
          onSubmit={handleAddSection}
          className="flex h-fit w-72 shrink-0 flex-col gap-2 rounded-2xl border border-dashed border-slate-300 bg-white/60 p-3"
        >
          <input
            type="text"
            value={newSectionTitle}
            onChange={(e) => setNewSectionTitle(e.target.value)}
            placeholder="New column title..."
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={addingSection}
            className="inline-flex items-center justify-center gap-1 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            {addingSection ? "Adding..." : "Add Column"}
          </button>
        </form>
      </div>

      {selectedIssueId && boardId && (
        <IssueModal
          issueId={selectedIssueId}
          boardId={boardId}
          members={members}
          orgLabels={labels}
          canAdminDeleteComment={canAdmin}
          onClose={() => setSelectedIssueId(null)}
          onChanged={() => void loadBoard()}
        />
      )}

      {activityOpen && boardId && (
        <ActivityDrawer
          boardId={boardId}
          onClose={() => setActivityOpen(false)}
        />
      )}

      <ConfirmDialog
        open={Boolean(confirmDeleteSection)}
        title="Delete column?"
        description={`"${confirmDeleteSection?.title || "This column"}" and all ${confirmDeleteSection?.issues.length ?? 0} issue(s) inside it will be permanently deleted.`}
        confirmLabel="Delete Column"
        busy={deletingSection}
        onCancel={() => setConfirmDeleteSection(null)}
        onConfirm={() => void handleDeleteSection()}
      />
    </div>
  );
}
