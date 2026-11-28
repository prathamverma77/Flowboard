import React, { useState, useEffect, useRef } from "react";

interface LogEntry {
  id: string;
  time: string;
  type: "in" | "out" | "info" | "error";
  text: string;
}

export default function App() {
  const [status, setStatus] = useState<"connecting" | "connected" | "disconnected">("disconnected");
  const [boardId, setBoardId] = useState("board-123");
  const [currentBoard, setCurrentBoard] = useState<string | null>(null);
  const [activeUsers, setActiveUsers] = useState<number[]>([]);
  const [logs, setLogs] = useState<LogEntry[]>([]);

  const socketRef = useRef<WebSocket | null>(null);

  const addLog = (type: LogEntry["type"], text: string) => {
    const time = new Date().toLocaleTimeString();
    setLogs((prev) => [{ id: Math.random().toString(), time, type, text }, ...prev]);
  };

  const connect = () => {
    if (socketRef.current && socketRef.current.readyState === WebSocket.OPEN) {
      addLog("info", "Already connected to ws://localhost:3002");
      return;
    }

    setStatus("connecting");
    addLog("info", "Connecting to ws://localhost:3002...");

    const ws = new WebSocket("ws://localhost:3002");
    socketRef.current = ws;

    ws.onopen = () => {
      setStatus("connected");
      addLog("info", "Connected successfully to WebSocket server!");
    };

    ws.onmessage = (event) => {
      try {
        const message = JSON.parse(event.data);
        addLog("in", `Received: ${JSON.stringify(message, null, 2)}`);

        if (message.type === "initial_state") {
          setActiveUsers(message.users || []);
        } else if (message.type === "join") {
          setActiveUsers((prev) => {
            if (prev.includes(message.userId)) return prev;
            return [...prev, message.userId];
          });
        } else if (message.type === "leave") {
          setActiveUsers((prev) => prev.filter((id) => id !== message.userId));
        }
      } catch (err) {
        addLog("in", `Raw: ${event.data}`);
      }
    };

    ws.onerror = (err) => {
      setStatus("disconnected");
      addLog("error", "WebSocket error! Is `apps/websockets` running on port 3002?");
    };

    ws.onclose = () => {
      setStatus("disconnected");
      setCurrentBoard(null);
      setActiveUsers([]);
      addLog("info", "Disconnected from server.");
    };
  };

  const disconnect = () => {
    if (socketRef.current) {
      socketRef.current.close();
      socketRef.current = null;
    }
  };

  const joinBoard = (e: React.FormEvent) => {
    e.preventDefault();
    if (!socketRef.current || socketRef.current.readyState !== WebSocket.OPEN) {
      addLog("error", "Please connect to WebSocket server first!");
      return;
    }

    const payload = {
      type: "join",
      data: {
        boardId: boardId.trim(),
      },
    };

    socketRef.current.send(JSON.stringify(payload));
    setCurrentBoard(boardId.trim());
    addLog("out", `Sent: ${JSON.stringify(payload)}`);
  };

  useEffect(() => {
    // Auto-connect on initial load
    connect();
    return () => {
      if (socketRef.current) {
        socketRef.current.close();
      }
    };
  }, []);

  return (
    <div style={{ maxWidth: 900, margin: "40px auto", padding: "0 20px" }}>
      {/* Header */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderBottom: "1px solid #334155", paddingBottom: 16 }}>
        <div>
          <h1 style={{ margin: "0 0 6px 0", fontSize: 26, fontWeight: 700, color: "#38bdf8" }}>FlowBoard WebSocket Tester</h1>
          <p style={{ margin: 0, fontSize: 14, color: "#94a3b8" }}>Target Server: <code>ws://localhost:3002</code></p>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <span
            style={{
              padding: "6px 14px",
              borderRadius: 20,
              fontSize: 13,
              fontWeight: 600,
              backgroundColor: status === "connected" ? "#064e3b" : status === "connecting" ? "#78350f" : "#450a0a",
              color: status === "connected" ? "#34d399" : status === "connecting" ? "#fbbf24" : "#f87171",
              border: `1px solid ${status === "connected" ? "#059669" : status === "connecting" ? "#d97706" : "#dc2626"}`,
            }}
          >
            ● {status.toUpperCase()}
          </span>

          {status === "connected" ? (
            <button
              onClick={disconnect}
              style={{
                backgroundColor: "#dc2626",
                color: "#fff",
                border: "none",
                padding: "8px 16px",
                borderRadius: 8,
                cursor: "pointer",
                fontWeight: 600,
              }}
            >
              Disconnect
            </button>
          ) : (
            <button
              onClick={connect}
              style={{
                backgroundColor: "#2563eb",
                color: "#fff",
                border: "none",
                padding: "8px 16px",
                borderRadius: 8,
                cursor: "pointer",
                fontWeight: 600,
              }}
            >
              Reconnect
            </button>
          )}
        </div>
      </div>

      {/* Control Panel */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20, marginTop: 24 }}>
        {/* Join Board Form */}
        <div style={{ backgroundColor: "#1e293b", padding: 20, borderRadius: 12, border: "1px solid #334155" }}>
          <h2 style={{ fontSize: 18, marginTop: 0, marginBottom: 12, color: "#f1f5f9" }}>1. Join Board Room</h2>
          <form onSubmit={joinBoard} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <label style={{ fontSize: 13, color: "#94a3b8" }}>
              Board ID:
              <input
                type="text"
                value={boardId}
                onChange={(e) => setBoardId(e.target.value)}
                placeholder="e.g. board-123"
                style={{
                  width: "100%",
                  marginTop: 6,
                  padding: "10px 12px",
                  borderRadius: 6,
                  backgroundColor: "#0f172a",
                  border: "1px solid #475569",
                  color: "#f8fafc",
                  boxSizing: "border-box",
                  fontSize: 14,
                }}
              />
            </label>
            <button
              type="submit"
              disabled={status !== "connected"}
              style={{
                backgroundColor: status === "connected" ? "#059669" : "#475569",
                color: "#fff",
                border: "none",
                padding: "10px 14px",
                borderRadius: 6,
                fontWeight: 600,
                cursor: status === "connected" ? "pointer" : "not-allowed",
              }}
            >
              Send "join" Event
            </button>
          </form>

          {currentBoard && (
            <p style={{ marginTop: 12, marginBottom: 0, fontSize: 13, color: "#34d399" }}>
              Currently in Board: <strong>{currentBoard}</strong>
            </p>
          )}
        </div>

        {/* Active Presence */}
        <div style={{ backgroundColor: "#1e293b", padding: 20, borderRadius: 12, border: "1px solid #334155" }}>
          <h2 style={{ fontSize: 18, marginTop: 0, marginBottom: 12, color: "#f1f5f9" }}>2. Active Users in Room</h2>
          {activeUsers.length === 0 ? (
            <p style={{ color: "#64748b", fontSize: 14 }}>No other users yet. Open this page in another browser tab or incognito window to see multi-user presence!</p>
          ) : (
            <ul style={{ margin: 0, paddingLeft: 20 }}>
              {activeUsers.map((uid) => (
                <li key={uid} style={{ color: "#38bdf8", fontSize: 14, marginBottom: 6 }}>
                  User ID: <code>{uid}</code>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Logs Feed */}
      <div style={{ marginTop: 24, backgroundColor: "#1e293b", padding: 20, borderRadius: 12, border: "1px solid #334155" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
          <h2 style={{ fontSize: 18, margin: 0, color: "#f1f5f9" }}>Live WebSocket Event Feed</h2>
          <button
            onClick={() => setLogs([])}
            style={{
              backgroundColor: "transparent",
              border: "1px solid #475569",
              color: "#94a3b8",
              padding: "4px 10px",
              borderRadius: 6,
              fontSize: 12,
              cursor: "pointer",
            }}
          >
            Clear Logs
          </button>
        </div>

        <div style={{ maxHeight: 320, overflowY: "auto", display: "flex", flexDirection: "column", gap: 8 }}>
          {logs.length === 0 ? (
            <p style={{ color: "#64748b", fontSize: 13 }}>Waiting for WebSocket traffic...</p>
          ) : (
            logs.map((log) => {
              const bg =
                log.type === "in"
                  ? "rgba(56, 189, 248, 0.1)"
                  : log.type === "out"
                  ? "rgba(52, 211, 153, 0.1)"
                  : log.type === "error"
                  ? "rgba(239, 68, 68, 0.15)"
                  : "rgba(148, 163, 184, 0.1)";

              const border =
                log.type === "in"
                  ? "#0284c7"
                  : log.type === "out"
                  ? "#059669"
                  : log.type === "error"
                  ? "#dc2626"
                  : "#475569";

              return (
                <div
                  key={log.id}
                  style={{
                    backgroundColor: bg,
                    borderLeft: `3px solid ${border}`,
                    padding: "8px 12px",
                    borderRadius: 4,
                    fontSize: 13,
                    fontFamily: "monospace",
                    whiteSpace: "pre-wrap",
                    wordBreak: "break-word",
                  }}
                >
                  <span style={{ color: "#64748b", marginRight: 8 }}>[{log.time}]</span>
                  <span>{log.text}</span>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
