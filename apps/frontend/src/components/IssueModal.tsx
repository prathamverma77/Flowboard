import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Calendar, Check, Pencil, Trash2, X } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useRealtime } from "../context/RealtimeContext";
import { apiFetch } from "../lib/api";
import type {
  Comment,
  Issue,
  Label,
  OrgMember,
  PresenceUser,
  Priority,
} from "../types";
import { formatActivityMessage } from "./ActivityDrawer";
import ConfirmDialog from "./ConfirmDialog";
import { UserAvatar } from "./Navbar";

interface IssueModalProps {
  issueId: string;
  boardId: string;
  members: OrgMember[];
  orgLabels: Label[];
  canAdminDeleteComment: boolean;
  onClose: () => void;
  onChanged: () => void;
}

const PRIORITIES: Priority[] = ["LOW", "MEDIUM", "HIGH", "URGENT"];

export default function IssueModal({
  issueId,
  boardId,
  members,
  orgLabels,
  canAdminDeleteComment,
  onClose,
  onChanged,
}: IssueModalProps) {
  const { user } = useAuth();
  const { subscribe, emitTyping } = useRealtime();

  const [issue, setIssue] = useState<Issue | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Editable fields
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState<Priority>("MEDIUM");
  const [dueDate, setDueDate] = useState("");
  const [assigneeId, setAssigneeId] = useState<string>("");
  const [selectedLabelIds, setSelectedLabelIds] = useState<string[]>([]);

  // Comments & typing state
  const [newComment, setNewComment] = useState("");
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editingCommentText, setEditingCommentText] = useState("");
  const [typingUsers, setTypingUsers] = useState<Record<string, PresenceUser>>({});
  const typingTimerRef = useRef<number | null>(null);

  const loadIssue = useCallback(async () => {
    try {
      const data = await apiFetch<{ issue: Issue }>(`/issue/${issueId}`);
      setIssue(data.issue);
      setTitle(data.issue.title);
      setDescription(data.issue.description || "");
      setPriority(data.issue.priority);
      setDueDate(data.issue.dueDate ? data.issue.dueDate.slice(0, 10) : "");
      setAssigneeId(data.issue.assigneeId || "");
      setSelectedLabelIds(
        (data.issue.labels || []).map((entry) => entry.labelId)
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load issue");
    } finally {
      setLoading(false);
    }
  }, [issueId]);

  useEffect(() => {
    void loadIssue();
  }, [loadIssue]);

  // Listen for live comment updates, issue edits, and typing indicators
  useEffect(() => {
    return subscribe((msg) => {
      if (msg.type === "comment:typing" && msg.issueId === issueId) {
        setTypingUsers((prev) => {
          const next = { ...prev };
          if (msg.isTyping) {
            next[msg.user.id] = msg.user;
          } else {
            delete next[msg.user.id];
          }
          return next;
        });
        return;
      }

      if (msg.type === "user_left") {
        setTypingUsers((prev) => {
          if (!prev[msg.userId]) return prev;
          const next = { ...prev };
          delete next[msg.userId];
          return next;
        });
        return;
      }

      if (
        (msg.type === "comment:created" ||
          msg.type === "comment:updated" ||
          msg.type === "comment:deleted") &&
        msg.data?.issueId === issueId
      ) {
        void loadIssue();
        return;
      }

      if (msg.type === "issue:updated" && msg.data?.issue?.id === issueId) {
        void loadIssue();
      }
    });
  }, [issueId, loadIssue, subscribe]);

  // Stop typing signal on unmount
  useEffect(() => {
    return () => {
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
      emitTyping(boardId, issueId, false);
    };
  }, [boardId, emitTyping, issueId]);

  const handleSaveIssue = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setSaving(true);
    setError(null);

    try {
      await apiFetch("/issue", {
        method: "PUT",
        body: JSON.stringify({
          issueId,
          title: title.trim(),
          description: description.trim() ? description.trim() : null,
          priority,
          dueDate: dueDate
            ? new Date(`${dueDate}T12:00:00.000Z`).toISOString()
            : null,
          assigneeId: assigneeId || null,
          labelIds: selectedLabelIds,
        }),
      });
      await loadIssue();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save issue");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteIssue = async () => {
    setDeleting(true);
    try {
      await apiFetch(`/issue/${issueId}`, { method: "DELETE" });
      setConfirmDeleteOpen(false);
      onChanged();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete issue");
      setConfirmDeleteOpen(false);
    } finally {
      setDeleting(false);
    }
  };

  const toggleLabel = (labelId: string) => {
    setSelectedLabelIds((prev) =>
      prev.includes(labelId)
        ? prev.filter((id) => id !== labelId)
        : [...prev, labelId]
    );
  };

  const handleCommentInput = (value: string) => {
    setNewComment(value);
    emitTyping(boardId, issueId, value.trim().length > 0);
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    typingTimerRef.current = window.setTimeout(() => {
      emitTyping(boardId, issueId, false);
    }, 2000);
  };

  const handleAddComment = async (e: FormEvent) => {
    e.preventDefault();
    if (!newComment.trim()) return;
    try {
      await apiFetch("/comment", {
        method: "POST",
        body: JSON.stringify({ issueId, content: newComment.trim() }),
      });
      setNewComment("");
      emitTyping(boardId, issueId, false);
      await loadIssue();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to post comment");
    }
  };

  const handleSaveCommentEdit = async (commentId: string) => {
    if (!editingCommentText.trim()) return;
    try {
      await apiFetch("/comment", {
        method: "PUT",
        body: JSON.stringify({
          commentId,
          content: editingCommentText.trim(),
        }),
      });
      setEditingCommentId(null);
      setEditingCommentText("");
      await loadIssue();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update comment");
    }
  };

  const handleDeleteComment = async (commentId: string) => {
    try {
      await apiFetch(`/comment/${commentId}`, { method: "DELETE" });
      await loadIssue();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete comment");
    }
  };

  const activeTypers = Object.values(typingUsers);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-600">
            ISSUE #{issueId.slice(-6).toUpperCase()}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setConfirmDeleteOpen(true)}
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-6">
          {loading ? (
            <p className="text-sm text-slate-500">Loading issue details...</p>
          ) : (
            <div className="space-y-6">
              {error && (
                <div className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">
                  {error}
                </div>
              )}

              {/* Edit Form */}
              <form onSubmit={handleSaveIssue} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-600">
                    Title
                  </label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium focus:border-indigo-500 focus:outline-none"
                    required
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600">
                    Description
                  </label>
                  <textarea
                    rows={3}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Add context, acceptance criteria, or notes..."
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600">
                      Priority
                    </label>
                    <select
                      value={priority}
                      onChange={(e) => setPriority(e.target.value as Priority)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                    >
                      {PRIORITIES.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-600">
                      Assignee
                    </label>
                    <select
                      value={assigneeId}
                      onChange={(e) => setAssigneeId(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                    >
                      <option value="">Unassigned</option>
                      {members.map((m) => (
                        <option key={m.userId} value={m.userId}>
                          {m.name || m.email}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-600">
                      Due Date
                    </label>
                    <div className="relative mt-1">
                      <Calendar className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
                      <input
                        type="date"
                        value={dueDate}
                        onChange={(e) => setDueDate(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 py-1.5 pl-8 pr-2 text-sm focus:border-indigo-500 focus:outline-none"
                      />
                    </div>
                  </div>
                </div>

                {/* Labels selector */}
                {orgLabels.length > 0 && (
                  <div>
                    <label className="block text-xs font-medium text-slate-600">
                      Labels
                    </label>
                    <div className="mt-1.5 flex flex-wrap gap-2">
                      {orgLabels.map((lbl) => {
                        const active = selectedLabelIds.includes(lbl.id);
                        return (
                          <button
                            key={lbl.id}
                            type="button"
                            onClick={() => toggleLabel(lbl.id)}
                            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition ${
                              active
                                ? "border-slate-900 bg-slate-900 text-white"
                                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                            }`}
                          >
                            <span
                              className="h-2 w-2 rounded-full"
                              style={{ backgroundColor: lbl.color }}
                            />
                            {lbl.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-between pt-1">
                  <span className="text-xs text-slate-400">
                    {issue?.reporter
                      ? `Reported by ${issue.reporter.name || issue.reporter.email}`
                      : ""}
                  </span>
                  <button
                    type="submit"
                    disabled={saving}
                    className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                  >
                    {saving ? "Saving..." : "Save Changes"}
                  </button>
                </div>
              </form>

              {/* Comments Section */}
              <div className="border-t border-slate-200 pt-5">
                <h3 className="text-sm font-semibold text-slate-900">
                  Comments ({issue?.comments?.length || 0})
                </h3>

                <div className="mt-3 space-y-3">
                  {(issue?.comments || []).map((c: Comment) => {
                    const isAuthor = c.userId === user?.id;
                    const canDelete = isAuthor || canAdminDeleteComment;
                    const isEditing = editingCommentId === c.id;

                    return (
                      <div
                        key={c.id}
                        className="rounded-xl border border-slate-200 bg-slate-50/70 p-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <UserAvatar
                              name={c.user?.name}
                              email={c.user?.email || "?"}
                              avatarUrl={c.user?.avatarUrl}
                              size="xs"
                            />
                            <span className="text-xs font-semibold text-slate-800">
                              {c.user?.name || c.user?.email || "User"}
                            </span>
                            <span className="text-[11px] text-slate-400">
                              {new Date(c.createdAt).toLocaleString()}
                            </span>
                          </div>

                          <div className="flex items-center gap-1">
                            {isAuthor && !isEditing && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingCommentId(c.id);
                                  setEditingCommentText(c.content);
                                }}
                                className="rounded p-1 text-slate-400 hover:bg-white hover:text-slate-700"
                                title="Edit comment"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {canDelete && (
                              <button
                                type="button"
                                onClick={() => void handleDeleteComment(c.id)}
                                className="rounded p-1 text-slate-400 hover:bg-white hover:text-rose-600"
                                title="Delete comment"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        {isEditing ? (
                          <div className="mt-2 flex gap-2">
                            <input
                              type="text"
                              value={editingCommentText}
                              onChange={(e) =>
                                setEditingCommentText(e.target.value)
                              }
                              className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => void handleSaveCommentEdit(c.id)}
                              className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-xs font-medium text-white"
                            >
                              <Check className="h-3.5 w-3.5" />
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingCommentId(null)}
                              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-600"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <p className="mt-1.5 text-sm text-slate-700">
                            {c.content}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>

                {activeTypers.length > 0 && (
                  <p className="mt-2 text-xs italic text-indigo-600">
                    {activeTypers
                      .map((u) => u.name || u.email)
                      .join(", ")}{" "}
                    {activeTypers.length === 1 ? "is" : "are"} typing...
                  </p>
                )}

                <form onSubmit={handleAddComment} className="mt-3 flex gap-2">
                  <input
                    type="text"
                    value={newComment}
                    onChange={(e) => handleCommentInput(e.target.value)}
                    placeholder="Write a comment..."
                    className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    Comment
                  </button>
                </form>
              </div>

              {/* Issue Activity Timeline */}
              {issue?.activities && issue.activities.length > 0 && (
                <div className="border-t border-slate-200 pt-5">
                  <h3 className="text-sm font-semibold text-slate-900">
                    History
                  </h3>
                  <div className="mt-2.5 space-y-2">
                    {issue.activities.map((a) => (
                      <div
                        key={a.id}
                        className="flex items-center justify-between text-xs text-slate-500"
                      >
                        <span>{formatActivityMessage(a)}</span>
                        <span className="shrink-0 text-[11px] text-slate-400">
                          {new Date(a.createdAt).toLocaleDateString()}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={confirmDeleteOpen}
        title="Delete issue?"
        description={`"${issue?.title || "This issue"}" and all of its comments will be permanently deleted.`}
        confirmLabel="Delete Issue"
        busy={deleting}
        onCancel={() => setConfirmDeleteOpen(false)}
        onConfirm={() => void handleDeleteIssue()}
      />
    </div>
  );
}
