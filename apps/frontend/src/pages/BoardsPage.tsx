import React, { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import Navbar from "../components/Navbar";
import { apiFetch } from "../lib/api";
import type { Board } from "../types";

export default function BoardsPage() {
  const { orgId } = useParams<{ orgId: string }>();
  const [boards, setBoards] = useState<Board[]>([]);
  const [title, setTitle] = useState("");
  const [editingBoardId, setEditingBoardId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadBoards = async () => {
    if (!orgId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ boards: Board[] }>(`/boards?orgId=${orgId}`);
      setBoards(res.boards);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadBoards();
  }, [orgId]);

  const handleCreateBoard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orgId || !title.trim()) return;
    setError(null);
    try {
      const res = await apiFetch<{ board: Board }>("/board", {
        method: "POST",
        body: JSON.stringify({ title: title.trim(), orgId }),
      });
      setBoards((prev) => [res.board, ...prev]);
      setTitle("");
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleRenameBoard = async (boardId: string) => {
    if (!editingTitle.trim()) return;
    setError(null);
    try {
      const res = await apiFetch<{ board: Board }>("/board", {
        method: "PUT",
        body: JSON.stringify({ boardId, title: editingTitle.trim() }),
      });
      setBoards((prev) =>
        prev.map((b) => (b.id === boardId ? { ...b, title: res.board.title } : b))
      );
      setEditingBoardId(null);
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleDeleteBoard = async (boardId: string) => {
    setError(null);
    try {
      await apiFetch("/board", {
        method: "DELETE",
        body: JSON.stringify({ boardId }),
      });
      setBoards((prev) => prev.filter((b) => b.id !== boardId));
    } catch (err: any) {
      setError(err.message);
    }
  };

  return (
    <div className="min-h-screen">
      <Navbar />
      <main className="mx-auto max-w-4xl px-4 py-6">
        <div className="mb-3">
          <Link to="/orgs" className="text-sm text-slate-600 hover:underline">
            ← Back to Organizations
          </Link>
        </div>

        <h2 className="mb-4 text-xl font-bold">Boards</h2>
        {error && <p className="mb-3 text-sm text-red-600">{error}</p>}

        <form onSubmit={handleCreateBoard} className="mb-5 flex gap-2">
          <input
            placeholder="New board title..."
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
            className="flex-1 rounded border border-slate-300 bg-white px-3 py-2 text-sm"
          />
          <button
            type="submit"
            className="rounded bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
          >
            Create Board
          </button>
        </form>

        {loading ? (
          <p className="text-sm text-slate-500">Loading boards...</p>
        ) : boards.length === 0 ? (
          <p className="text-sm text-slate-500">
            No boards yet. Create your first board above!
          </p>
        ) : (
          <div className="space-y-3">
            {boards.map((board) => (
              <div
                key={board.id}
                className="flex items-center justify-between gap-3 rounded border border-slate-200 bg-white p-4"
              >
                {editingBoardId === board.id ? (
                  <div className="flex flex-1 gap-2">
                    <input
                      value={editingTitle}
                      onChange={(e) => setEditingTitle(e.target.value)}
                      className="flex-1 rounded border border-slate-300 px-2 py-1 text-sm"
                    />
                    <button
                      onClick={() => handleRenameBoard(board.id)}
                      className="rounded bg-slate-900 px-3 py-1 text-sm text-white"
                    >
                      Save
                    </button>
                    <button
                      onClick={() => setEditingBoardId(null)}
                      className="rounded border border-slate-300 px-3 py-1 text-sm"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <div>
                    <Link
                      to={`/orgs/${orgId}/boards/${board.id}`}
                      className="text-lg font-semibold text-slate-900 hover:underline"
                    >
                      {board.title}
                    </Link>
                    <div className="text-xs text-slate-500">
                      Columns: {board.sections?.length ?? 0}
                    </div>
                  </div>
                )}

                <div className="flex gap-2">
                  <Link
                    to={`/orgs/${orgId}/boards/${board.id}`}
                    className="rounded border border-slate-300 px-3 py-1 text-sm hover:bg-slate-100"
                  >
                    Open
                  </Link>
                  <button
                    onClick={() => {
                      setEditingBoardId(board.id);
                      setEditingTitle(board.title);
                    }}
                    className="rounded border border-slate-300 px-3 py-1 text-sm hover:bg-slate-100"
                  >
                    Rename
                  </button>
                  <button
                    onClick={() => handleDeleteBoard(board.id)}
                    className="rounded border border-red-300 px-3 py-1 text-sm text-red-600 hover:bg-red-50"
                  >
                    Delete
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
