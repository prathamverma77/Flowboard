import React, {useEffect, useRef, useState} from "react";
import { apiFetch } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import type { BoardMutationEventType, Comment, Issue, Section } from "../types";


interface IssueModalProps {
    issueId: string;
    sections: Section[];
    incomingCommentEvent: {type: string; data: any; seq: number} | null;
    onClose: () => void;
    onIssueUpdated: (updated: Issue) => void;
    onIssueMoved: (fromsectionId: string, toSectionId: string, moved: Issue) => void;
    onIssueDeleted: (issueId: string) => void;
    emitBoardEvent: (type: BoardMutationEventType, data: unknown) => void;
}

export default function IssueModal ({
    issueId,
    sections,
    incomingCommentEvent,
    onClose,
    onIssueUpdated,
    onIssueMoved,
    onIssueDeleted,
    emitBoardEvent,
}: IssueModalProps) {
    const {user} = useAuth();
    const [issue, setIssue] = useState<Issue | null>(null);
    const [title, setTitle] = useState("");
    const [description, setDescription] = useState("");
    const [comments, setComments] = useState<Comment[]>([]);
    const [newComment, setNewComment] = useState("");
    const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
    const [editingContent, setEditingContent] = useState("");
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);


    useEffect(() => {
        let active = true;
        setLoading(true);
        apiFetch<{issue: Issue}>(`/issue/${issueId}`)
            .then((res) =>{
                if(!active) return;
                setIssue(res.issue);
                setTitle(res.issue.title);
                setDescription(res.issue.description || "");
                setComments(res.issue.comments || []);
            })
            .catch((err) => {
                if(active) setError(err.message);
            })
            .finally(() => {
                if(active) setLoading(false);
            });
        return () => {
            active = false;
        };
    }, [issueId]);

    //Apply the real time comment events arriving from peers
    useEffect(() => {
        if(!incomingCommentEvent) return;
        const {type, data} = incomingCommentEvent;
        if(data?.issueId !== issueId) return;

        if(type === "comment:created" && data.comment){
            setComments((prev) => 
                prev.some((c) => c.id === data.comment.id) ? prev : [...prev, data.comment]
            );
        } else if(type === "comment:updated" && data.comment) {
            setComments((prev) =>
                prev.map((c) => (c.id === data.comment.id ? data.comment : c))
            );
        } else if(type === "comment:deleted" && data.commentId) {
            setComments((prev) => prev.filter((c) => c.id !== data.commentId));
        }
    }, [incomingCommentEvent, issueId]);

    const handleSaveIssue = async(e: React.FormEvent) =>{
        e.preventDefault();
        if(!issue || !title.trim()) return;
        setError(null);
        try {
            const res = await apiFetch<{issue: Issue}>("/issue", {
                method: "PUT",
                body: JSON.stringify({
                    issueId: issue.id,
                    title: title.trim(),
                    description,
                }),
            });
            setIssue(res.issue);
            onIssueUpdated(res.issue);
            emitBoardEvent("issue:updated", res.issue);
        } catch(err: any) {
            setError(err.message);
        }
    };

    const handleMoveSection = async (toSectionId: string) => {
    if (!issue || toSectionId === issue.sectionId) return;
    const fromSectionId = issue.sectionId;
    try {
      const res = await apiFetch<{ issue: Issue }>("/issue/move", {
        method: "PUT",
        body: JSON.stringify({ issueId: issue.id, toSectionId }),
      });
      setIssue(res.issue);
      onIssueMoved(fromSectionId, toSectionId, res.issue);
      emitBoardEvent("issue:moved", {
        issueId: issue.id,
        fromSectionId,
        toSectionId,
        issue: res.issue,
      });
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleDeleteIssue = async () => {
    if (!issue) return;
    try {
      await apiFetch(`/issue/${issue.id}`, { method: "DELETE" });
      onIssueDeleted(issue.id);
      emitBoardEvent("issue:deleted", { issueId: issue.id });
      onClose();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newComment.trim()) return;
    setError(null);
    try {
      const res = await apiFetch<{ comment: Comment }>("/comment", {
        method: "POST",
        body: JSON.stringify({ issueId, content: newComment.trim() }),
      });
      setComments((prev) => [...prev, res.comment]);
      setNewComment("");
      emitBoardEvent("comment:created", { issueId, comment: res.comment });
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleSaveCommentEdit = async (commentId: string) => {
    if (!editingContent.trim()) return;
    try {
      const res = await apiFetch<{ comment: Comment }>("/comment", {
        method: "PUT",
        body: JSON.stringify({ commentId, content: editingContent.trim() }),
      });
      setComments((prev) =>
        prev.map((c) => (c.id === commentId ? res.comment : c))
      );
      setEditingCommentId(null);
      setEditingContent("");
      emitBoardEvent("comment:updated", { issueId, comment: res.comment });
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleDeleteComment = async (commentId: string) => {
    try {
      await apiFetch(`/comment/${commentId}`, { method: "DELETE" });
      setComments((prev) => prev.filter((c) => c.id !== commentId));
      emitBoardEvent("comment:deleted", { issueId, commentId });
    } catch (err: any) {
      setError(err.message);
    }
  };

    return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-lg bg-white p-5 shadow-lg"
      >
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-lg font-semibold">Issue Details</h3>
          <button
            onClick={onClose}
            className="rounded border border-slate-300 px-2.5 py-1 text-sm hover:bg-slate-100"
          >
            Close
          </button>
        </div>

        {error && <p className="mb-3 text-sm text-red-600">{error}</p>}

        {loading || !issue ? (
          <p className="text-sm text-slate-500">Loading issue...</p>
        ) : (
          <>
            <form onSubmit={handleSaveIssue} className="space-y-3">
              <div>
                <label className="mb-1 block text-sm font-medium">Title</label>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>

              <div>
                <label className="mb-1 block text-sm font-medium">Description</label>
                <textarea
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>

              <div className="flex items-center gap-2">
                <label className="text-sm font-medium">Column:</label>
                <select
                  value={issue.sectionId}
                  onChange={(e) => handleMoveSection(e.target.value)}
                  className="rounded border border-slate-300 px-2 py-1 text-sm"
                >
                  {sections.map((sec) => (
                    <option key={sec.id} value={sec.id}>
                      {sec.title}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center justify-between pt-1">
                <button
                  type="submit"
                  className="rounded bg-slate-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-800"
                >
                  Save Changes
                </button>
                <button
                  type="button"
                  onClick={handleDeleteIssue}
                  className="rounded border border-red-300 px-3 py-1.5 text-sm text-red-600 hover:bg-red-50"
                >
                  Delete Issue
                </button>
              </div>
            </form>

            <hr className="my-5 border-slate-200" />

            <h4 className="mb-3 text-sm font-semibold">
              Comments ({comments.length})
            </h4>

            <div className="mb-3 space-y-2">
              {comments.map((c) => (
                <div
                  key={c.id}
                  className="rounded border border-slate-200 bg-slate-50 p-2.5 text-sm"
                >
                  <div className="mb-1 text-xs font-medium text-slate-500">
                    {c.user?.email || c.userId}
                  </div>

                  {editingCommentId === c.id ? (
                    <div className="flex gap-2">
                      <input
                        value={editingContent}
                        onChange={(e) => setEditingContent(e.target.value)}
                        className="flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-sm"
                      />
                      <button
                        onClick={() => handleSaveCommentEdit(c.id)}
                        className="rounded bg-slate-900 px-2.5 py-1 text-xs text-white"
                      >
                        Save
                      </button>
                      <button
                        onClick={() => setEditingCommentId(null)}
                        className="rounded border border-slate-300 px-2 py-1 text-xs"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-start justify-between gap-2">
                      <span>{c.content}</span>
                      {user?.id === c.userId && (
                        <div className="flex shrink-0 gap-2 text-xs">
                          <button
                            onClick={() => {
                              setEditingCommentId(c.id);
                              setEditingContent(c.content);
                            }}
                            className="text-slate-600 hover:underline"
                          >
                            Edit
                          </button>
                          <button
                            onClick={() => handleDeleteComment(c.id)}
                            className="text-red-600 hover:underline"
                          >
                            Delete
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>

            <form onSubmit={handleAddComment} className="flex gap-2">
              <input
                value={newComment}
                onChange={(e) => setNewComment(e.target.value)}
                placeholder="Write a comment..."
                className="flex-1 rounded border border-slate-300 px-3 py-1.5 text-sm"
              />
              <button
                type="submit"
                className="rounded bg-slate-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-800"
              >
                Post
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}