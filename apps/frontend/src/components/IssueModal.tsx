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
    const [newcomment, setNewComment] = useState("");
    const [editingcommentId, setEditingCommentId] = useState<string | null>(null);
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
        } else if(type === "comment:update" && data.comment) {
            setComments((prev) =>
                prev.map((c) => (c.id === data.comment.id ? data.comment : c))
            );
        } else if(type === "comment:deleted" && data.commentId) {
            setComments((prev) => prev.filter((c) => c.id !== data.commentId));
        }
    }, [incomingCommentEvent, issueId]);

    const handleSasveIssue = async(e: React.FormEvent) =>{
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
            emitBoardEvent("issue: updated", res.issue);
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

    
}