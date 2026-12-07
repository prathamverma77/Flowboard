import React, { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import Navbar from "../components/Navbar";
import IssueModal from "../components/IssueModal";
import { useAuth } from "../context/AuthContext";
import { useBoardSocket } from "../hooks/useBoardSocket";
import { apiFetch } from "../lib/api";
import type { Board, BoardMutationEventType, Issue, Section } from "../types";

export default function BoardPage() {
  const { orgId, boardId } = useParams<{ orgId: string; boardId: string }>();
  const { token } = useAuth();

  const [board, setBoard] = useState<Board | null>(null);
  const [sections, setSections] = useState<Section[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [newSectionTitle, setNewSectionTitle] = useState("");
  const [newIssueTitles, setNewIssueTitles] = useState<Record<string, string>>({});
  const [editingSectionId, setEditingSectionId] = useState<string | null>(null);
  const [editingSectionTitle, setEditingSectionTitle] = useState("");

  const [draggedIssue, setDraggedIssue] = useState<{
    issueId: string;
    fromSectionId: string;
  } | null>(null);
  const [selectedIssueId, setSelectedIssueId] = useState<string | null>(null);
  const [commentEvent, setCommentEvent] = useState<{
    type: string;
    data: any;
    seq: number;
  } | null>(null);

  const applyIssueMoved = useCallback(
    (fromSectionId: string, toSectionId: string, movedIssue: Issue) => {
      setSections((prev) =>
        prev.map((sec) => {
          if (sec.id === fromSectionId && fromSectionId !== toSectionId) {
            return {
              ...sec,
              issues: sec.issues.filter((i) => i.id !== movedIssue.id),
            };
          }
          if (sec.id === toSectionId) {
            const without = sec.issues.filter((i) => i.id !== movedIssue.id);
            return { ...sec, issues: [...without, movedIssue] };
          }
          return sec;
        })
      );
    },
    []
  );

  const handleIncomingWsMutation = useCallback(
    (type: BoardMutationEventType, data: any) => {
      switch (type) {
        case "board:updated":
          if (data?.title) {
            setBoard((prev) => (prev ? { ...prev, title: data.title } : prev));
          }
          break;

        case "section:created":
          if (data?.id) {
            setSections((prev) =>
              prev.some((s) => s.id === data.id)
                ? prev
                : [...prev, { ...data, issues: data.issues || [] }]
            );
          }
          break;

        case "section:updated":
          if (data?.id) {
            setSections((prev) =>
              prev.map((s) => (s.id === data.id ? { ...s, title: data.title } : s))
            );
          }
          break;

        case "section:deleted":
          if (data?.sectionId) {
            setSections((prev) => prev.filter((s) => s.id !== data.sectionId));
          }
          break;

        case "issue:created":
          if (data?.id && data?.sectionId) {
            setSections((prev) =>
              prev.map((s) =>
                s.id === data.sectionId && !s.issues.some((i) => i.id === data.id)
                  ? { ...s, issues: [...s.issues, data] }
                  : s
              )
            );
          }
          break;

        case "issue:updated":
          if (data?.id) {
            setSections((prev) =>
              prev.map((s) => ({
                ...s,
                issues: s.issues.map((i) => (i.id === data.id ? data : i)),
              }))
            );
          }
          break;

        case "issue:moved":
          if (data?.fromSectionId && data?.toSectionId && data?.issue) {
            applyIssueMoved(data.fromSectionId, data.toSectionId, data.issue);
          }
          break;

        case "issue:deleted":
          if (data?.issueId) {
            setSections((prev) =>
              prev.map((s) => ({
                ...s,
                issues: s.issues.filter((i) => i.id !== data.issueId),
              }))
            );
            setSelectedIssueId((curr) => (curr === data.issueId ? null : curr));
          }
          break;

        case "comment:created":
        case "comment:updated":
        case "comment:deleted":
          setCommentEvent((prev) => ({ type, data, seq: (prev?.seq ?? 0) + 1 }));
          break;
      }
    },
    [applyIssueMoved]
  );

  const { status, onlineUsers, wsError, emitBoardEvent } = useBoardSocket({
    boardId,
    token,
    onMutationEvent: handleIncomingWsMutation,
  });

  useEffect(() => {
    if (!orgId || !boardId) return;
    let active = true;
    setLoading(true);
    setError(null);

    apiFetch<{ boards: Board[] }>(`/boards?orgId=${orgId}`)
      .then((res) => {
        if (!active) return;
        const found = res.boards.find((b) => b.id === boardId);
        if (!found) {
          setError("Board not found");
          return;
        }
        setBoard(found);
        setSections(found.sections || []);
      })
      .catch((err) => {
        if (active) setError(err.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [orgId, boardId]);

  const handleAddSection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!boardId || !newSectionTitle.trim()) return;
    setError(null);
    try {
      const res = await apiFetch<{ section: Section }>("/section", {
        method: "POST",
        body: JSON.stringify({ title: newSectionTitle.trim(), boardId }),
      });
      const created: Section = { ...res.section, issues: [] };
      setSections((prev) => [...prev, created]);
      setNewSectionTitle("");
      emitBoardEvent("section:created", created);
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleRenameSection = async (sectionId: string) => {
    if (!editingSectionTitle.trim()) return;
    try {
      const res = await apiFetch<{ section: Section }>("/section", {
        method: "PUT",
        body: JSON.stringify({ sectionId, title: editingSectionTitle.trim() }),
      });
      setSections((prev) =>
        prev.map((s) => (s.id === sectionId ? { ...s, title: res.section.title } : s))
      );
      setEditingSectionId(null);
      emitBoardEvent("section:updated", res.section);
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleDeleteSection = async (sectionId: string) => {
    try {
      await apiFetch("/section", {
        method: "DELETE",
        body: JSON.stringify({ sectionId }),
      });
      setSections((prev) => prev.filter((s) => s.id !== sectionId));
      emitBoardEvent("section:deleted", { sectionId });
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleAddIssue = async (e: React.FormEvent, sectionId: string) => {
    e.preventDefault();
    const title = (newIssueTitles[sectionId] || "").trim();
    if (!boardId || !title) return;
    setError(null);
    try {
      const res = await apiFetch<{ issue: Issue }>("/issue", {
        method: "POST",
        body: JSON.stringify({ title, boardId, sectionId }),
      });
      setSections((prev) =>
        prev.map((s) =>
          s.id === sectionId ? { ...s, issues: [...s.issues, res.issue] } : s
        )
      );
      setNewIssueTitles((prev) => ({ ...prev, [sectionId]: "" }));
      emitBoardEvent("issue:created", res.issue);
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleDropOnSection = async (toSectionId: string) => {
    if (!draggedIssue) return;
    const { issueId, fromSectionId } = draggedIssue;
    setDraggedIssue(null);

    if (fromSectionId === toSectionId) return;

    try {
      const res = await apiFetch<{ issue: Issue }>("/issue/move", {
        method: "PUT",
        body: JSON.stringify({ issueId, toSectionId }),
      });
      applyIssueMoved(fromSectionId, toSectionId, res.issue);
      emitBoardEvent("issue:moved", {
        issueId,
        fromSectionId,
        toSectionId,
        issue: res.issue,
      });
    } catch (err: any) {
      setError(err.message);
    }
  };

  return (
    <div className="min-h-screen">
      <Navbar />
      <main className="p-4">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <Link
              to={`/orgs/${orgId}/boards`}
              className="text-xs text-slate-600 hover:underline"
            >
              ← Back to Boards
            </Link>
            <h2 className="text-xl font-bold">{board?.title || "Board"}</h2>
          </div>

          <div className="text-xs text-slate-600">
            WS:{" "}
            <strong
              className={
                status === "connected" ? "text-emerald-700" : "text-amber-700"
              }
            >
              {status.toUpperCase()}
            </strong>{" "}
            | Online Users: <strong>{onlineUsers.length}</strong>{" "}
            {onlineUsers.length > 0 && `(${onlineUsers.join(", ")})`}
          </div>
        </div>

        {(error || wsError) && (
          <p className="mb-3 text-sm text-red-600">{error || wsError}</p>
        )}

        <form onSubmit={handleAddSection} className="mb-4 flex gap-2">
          <input
            placeholder="New column title..."
            value={newSectionTitle}
            onChange={(e) => setNewSectionTitle(e.target.value)}
            className="rounded border border-slate-300 bg-white px-3 py-1.5 text-sm"
          />
          <button
            type="submit"
            className="rounded bg-slate-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-800"
          >
            Add Column
          </button>
        </form>

        {loading ? (
          <p className="text-sm text-slate-500">Loading board...</p>
        ) : (
          <div className="flex items-start gap-4 overflow-x-auto pb-4">
            {sections.map((section) => (
              <div
                key={section.id}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => void handleDropOnSection(section.id)}
                className="w-72 shrink-0 rounded-md border border-slate-200 bg-slate-100 p-3"
              >
                <div className="mb-3 flex items-center justify-between gap-2">
                  {editingSectionId === section.id ? (
                    <div className="flex flex-1 gap-1">
                      <input
                        value={editingSectionTitle}
                        onChange={(e) => setEditingSectionTitle(e.target.value)}
                        className="w-full rounded border border-slate-300 bg-white px-2 py-0.5 text-sm"
                      />
                      <button
                        onClick={() => handleRenameSection(section.id)}
                        className="rounded bg-slate-900 px-2 py-0.5 text-xs text-white"
                      >
                        Ok
                      </button>
                    </div>
                  ) : (
                    <strong
                      onDoubleClick={() => {
                        setEditingSectionId(section.id);
                        setEditingSectionTitle(section.title);
                      }}
                      title="Double-click to rename"
                      className="cursor-pointer text-sm font-semibold"
                    >
                      {section.title} ({section.issues.length})
                    </strong>
                  )}

                  <button
                    onClick={() => handleDeleteSection(section.id)}
                    className="px-1 text-sm text-red-600 hover:bg-red-50"
                  >
                    ×
                  </button>
                </div>

                <div className="mb-3 space-y-2">
                  {section.issues.map((issue) => (
                    <div
                      key={issue.id}
                      draggable
                      onDragStart={() =>
                        setDraggedIssue({ issueId: issue.id, fromSectionId: section.id })
                      }
                      onClick={() => setSelectedIssueId(issue.id)}
                      className="cursor-grab rounded border border-slate-300 bg-white p-2.5 shadow-xs hover:border-slate-400"
                    >
                      <div className="text-sm font-medium">{issue.title}</div>
                      {issue.description && (
                        <div className="mt-1 text-xs text-slate-500">
                          {issue.description}
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                <form
                  onSubmit={(e) => handleAddIssue(e, section.id)}
                  className="flex gap-1.5"
                >
                  <input
                    placeholder="Add issue..."
                    value={newIssueTitles[section.id] || ""}
                    onChange={(e) =>
                      setNewIssueTitles((prev) => ({
                        ...prev,
                        [section.id]: e.target.value,
                      }))
                    }
                    className="flex-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-sm"
                  />
                  <button
                    type="submit"
                    className="rounded border border-slate-300 bg-white px-2.5 py-1 text-sm font-semibold hover:bg-slate-50"
                  >
                    +
                  </button>
                </form>
              </div>
            ))}
          </div>
        )}
      </main>

      {selectedIssueId && (
        <IssueModal
          issueId={selectedIssueId}
          sections={sections}
          incomingCommentEvent={commentEvent}
          onClose={() => setSelectedIssueId(null)}
          onIssueUpdated={(updated) => {
            setSections((prev) =>
              prev.map((s) => ({
                ...s,
                issues: s.issues.map((i) => (i.id === updated.id ? updated : i)),
              }))
            );
          }}
          onIssueMoved={applyIssueMoved}
          onIssueDeleted={(deletedId) => {
            setSections((prev) =>
              prev.map((s) => ({
                ...s,
                issues: s.issues.filter((i) => i.id !== deletedId),
              }))
            );
          }}
          emitBoardEvent={emitBoardEvent}
        />
      )}
    </div>
  );
}
