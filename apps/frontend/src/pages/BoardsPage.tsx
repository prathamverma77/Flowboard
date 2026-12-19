import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import {
  ArrowLeft,
  Check,
  FolderKanban,
  Pencil,
  Plus,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import ConfirmDialog from "../components/ConfirmDialog";
import Navbar from "../components/Navbar";
import { apiFetch } from "../lib/api";
import type { Board, Label } from "../types";

const PRESET_COLORS = [
  "#6366f1",
  "#ef4444",
  "#f59e0b",
  "#10b981",
  "#0ea5e9",
  "#ec4899",
];

export default function BoardsPage() {
  const { orgId } = useParams<{ orgId: string }>();
  const [boards, setBoards] = useState<Board[]>([]);
  const [labels, setLabels] = useState<Label[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [boardTitle, setBoardTitle] = useState("");
  const [creatingBoard, setCreatingBoard] = useState(false);
  const [labelName, setLabelName] = useState("");
  const [labelColor, setLabelColor] = useState("#6366f1");
  const [creatingLabel, setCreatingLabel] = useState(false);
  const [editingBoardId, setEditingBoardId] = useState<string | null>(null);
  const [editingBoardTitle, setEditingBoardTitle] = useState("");
  const [savingRename, setSavingRename] = useState(false);
  const [confirmDeleteBoard, setConfirmDeleteBoard] = useState<Board | null>(
    null
  );
  const [deletingBoard, setDeletingBoard] = useState(false);

  const loadData = useCallback(async () => {
    if (!orgId) return;
    try {
      const [boardsRes, labelsRes] = await Promise.all([
        apiFetch<{ boards: Board[] }>(`/boards?orgId=${orgId}`),
        apiFetch<{ labels: Label[] }>(`/labels?orgId=${orgId}`),
      ]);
      setBoards(boardsRes.boards);
      setLabels(labelsRes.labels);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load boards");
    } finally {
      setLoading(false);
    }
  }, [orgId]);

  useEffect(() => {
    setBoards([]);
    setLabels([]);
    setError(null);
    setLoading(true);
    setEditingBoardId(null);
    setConfirmDeleteBoard(null);
    void loadData();
  }, [loadData, orgId]);

  const handleCreateBoard = async (e: FormEvent) => {
    e.preventDefault();
    if (!orgId || !boardTitle.trim() || creatingBoard) return;
    setError(null);
    setCreatingBoard(true);
    try {
      await apiFetch("/board", {
        method: "POST",
        body: JSON.stringify({ title: boardTitle.trim(), orgId }),
      });
      setBoardTitle("");
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create board");
    } finally {
      setCreatingBoard(false);
    }
  };

  const handleRenameBoard = async (boardId: string) => {
    const trimmed = editingBoardTitle.trim();
    if (!trimmed || savingRename) return;
    setError(null);
    setSavingRename(true);
    try {
      await apiFetch("/board", {
        method: "PUT",
        body: JSON.stringify({ boardId, title: trimmed }),
      });
      setEditingBoardId(null);
      setEditingBoardTitle("");
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to rename board");
    } finally {
      setSavingRename(false);
    }
  };

  const handleDeleteBoard = async () => {
    if (!confirmDeleteBoard) return;
    setDeletingBoard(true);
    try {
      await apiFetch("/board", {
        method: "DELETE",
        body: JSON.stringify({ boardId: confirmDeleteBoard.id }),
      });
      setConfirmDeleteBoard(null);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete board");
      setConfirmDeleteBoard(null);
    } finally {
      setDeletingBoard(false);
    }
  };

  const handleCreateLabel = async (e: FormEvent) => {
    e.preventDefault();
    if (!orgId || !labelName.trim() || creatingLabel) return;
    setError(null);
    setCreatingLabel(true);
    try {
      await apiFetch("/label", {
        method: "POST",
        body: JSON.stringify({
          orgId,
          name: labelName.trim(),
          color: labelColor,
        }),
      });
      setLabelName("");
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create label");
    } finally {
      setCreatingLabel(false);
    }
  };

  const handleDeleteLabel = async (labelId: string) => {
    try {
      await apiFetch(`/label/${labelId}`, { method: "DELETE" });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete label");
    }
  };

  return (
    <div className="min-h-screen bg-slate-50">
      <Navbar subtitle="Boards" />

      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
        <Link
          to="/orgs"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Organizations
        </Link>

        <div className="mt-4 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <h1 className="text-2xl font-bold text-slate-900">Project Boards</h1>

          <form onSubmit={handleCreateBoard} className="flex gap-2">
            <input
              type="text"
              value={boardTitle}
              onChange={(e) => setBoardTitle(e.target.value)}
              placeholder="New board title..."
              required
              className="w-56 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={creatingBoard}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              <Plus className="h-4 w-4" />
              {creatingBoard ? "Creating..." : "New Board"}
            </button>
          </form>
        </div>

        {error && (
          <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-700">
            {error}
          </div>
        )}

        {/* Boards Grid */}
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {loading ? (
            <p className="text-sm text-slate-500">Loading boards...</p>
          ) : boards.length === 0 ? (
            <div className="col-span-full rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
              <FolderKanban className="mx-auto h-8 w-8 text-slate-300" />
              <p className="mt-2 text-sm font-medium text-slate-700">
                No boards yet
              </p>
            </div>
          ) : (
            boards.map((b) => {
              const totalIssues = b.sections.reduce(
                (acc, s) => acc + s.issues.length,
                0
              );
              return (
                <div
                  key={b.id}
                  className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-xs transition hover:border-indigo-300"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      {editingBoardId === b.id ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            void handleRenameBoard(b.id);
                          }}
                          className="flex flex-1 items-center gap-1.5"
                        >
                          <input
                            type="text"
                            value={editingBoardTitle}
                            onChange={(e) =>
                              setEditingBoardTitle(e.target.value)
                            }
                            onKeyDown={(e) => {
                              if (e.key === "Escape") {
                                setEditingBoardId(null);
                              }
                            }}
                            autoFocus
                            required
                            className="w-full rounded-lg border border-indigo-300 px-2.5 py-1 text-sm font-medium focus:outline-none"
                          />
                          <button
                            type="submit"
                            disabled={savingRename}
                            title="Save title"
                            className="rounded p-1 text-emerald-600 hover:bg-emerald-50"
                          >
                            <Check className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingBoardId(null)}
                            title="Cancel"
                            className="rounded p-1 text-slate-400 hover:bg-slate-100"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </form>
                      ) : (
                        <>
                          <Link
                            to={`/orgs/${orgId}/boards/${b.id}`}
                            className="text-base font-semibold text-slate-900 hover:text-indigo-600"
                          >
                            {b.title}
                          </Link>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingBoardId(b.id);
                                setEditingBoardTitle(b.title);
                              }}
                              className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                              title="Rename board"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteBoard(b)}
                              className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                              title="Delete board"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                    <p className="mt-2 text-xs text-slate-500">
                      {b.sections.length} columns • {totalIssues} issues
                    </p>
                  </div>

                  <Link
                    to={`/orgs/${orgId}/boards/${b.id}`}
                    className="mt-5 inline-flex items-center justify-center rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    Open Kanban Board
                  </Link>
                </div>
              );
            })
          )}
        </div>

        {/* Organization Labels Manager */}
        <section className="mt-10 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center gap-2">
            <Tag className="h-4 w-4 text-indigo-600" />
            <h2 className="text-base font-semibold text-slate-900">
              Organization Labels
            </h2>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Create shared tags (Bug, Feature, Backend) usable on any board in
            this organization.
          </p>

          <form
            onSubmit={handleCreateLabel}
            className="mt-4 flex flex-wrap items-center gap-3"
          >
            <input
              type="text"
              value={labelName}
              onChange={(e) => setLabelName(e.target.value)}
              placeholder="Label name (e.g. Bug)"
              required
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm focus:border-indigo-500 focus:outline-none"
            />
            <div className="flex items-center gap-1.5">
              {PRESET_COLORS.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setLabelColor(hex)}
                  className={`h-6 w-6 rounded-full border-2 transition ${
                    labelColor === hex
                      ? "scale-110 border-slate-900"
                      : "border-transparent"
                  }`}
                  style={{ backgroundColor: hex }}
                />
              ))}
            </div>
            <button
              type="submit"
              disabled={creatingLabel}
              className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {creatingLabel ? "Adding..." : "Add Label"}
            </button>
          </form>

          <div className="mt-4 flex flex-wrap gap-2">
            {labels.map((lbl) => (
              <span
                key={lbl.id}
                className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-700"
              >
                <span
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: lbl.color }}
                />
                {lbl.name}
                <button
                  type="button"
                  onClick={() => void handleDeleteLabel(lbl.id)}
                  className="ml-1 text-slate-400 hover:text-rose-600"
                  title="Delete label (Admin/Owner)"
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        </section>
      </main>

      <ConfirmDialog
        open={Boolean(confirmDeleteBoard)}
        title="Delete board?"
        description={`"${confirmDeleteBoard?.title || "This board"}" and all of its columns and issues will be permanently deleted.`}
        confirmLabel="Delete Board"
        busy={deletingBoard}
        onCancel={() => setConfirmDeleteBoard(null)}
        onConfirm={() => void handleDeleteBoard()}
      />
    </div>
  );
}
