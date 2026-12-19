import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useAuth } from "./AuthContext";
import { apiFetch, refreshAccessToken } from "../lib/api";
import type {
  AppNotification,
  IncomingWsMessage,
  PresenceUser,
} from "../types";

const WS_URL = import.meta.env.VITE_WS_URL || "ws://localhost:3002";

type WsStatus = "connecting" | "connected" | "disconnected";
type MessageListener = (msg: IncomingWsMessage) => void;

interface RealtimeContextValue {
  wsStatus: WsStatus;
  wsError: string | null;
  onlineUsers: PresenceUser[];
  notifications: AppNotification[];
  unreadCount: number;
  joinBoard: (boardId: string) => void;
  leaveBoard: (boardId: string) => void;
  clearWsError: () => void;
  emitDragging: (boardId: string, issueId: string, isDragging: boolean) => void;
  emitTyping: (boardId: string, issueId: string, isTyping: boolean) => void;
  subscribe: (listener: MessageListener) => () => void;
  markNotificationRead: (notificationId?: string) => Promise<void>;
  refreshNotifications: () => Promise<void>;
}

const RealtimeContext = createContext<RealtimeContextValue | null>(null);

export function RealtimeProvider({ children }: { children: ReactNode }) {
  const { token } = useAuth();
  const [wsStatus, setWsStatus] = useState<WsStatus>("disconnected");
  const [wsError, setWsError] = useState<string | null>(null);
  const [onlineUsers, setOnlineUsers] = useState<PresenceUser[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);

  const socketRef = useRef<WebSocket | null>(null);
  const activeBoardRef = useRef<string | null>(null);
  const listenersRef = useRef<Set<MessageListener>>(new Set());

  const refreshNotifications = useCallback(async () => {
    if (!token) return;
    try {
      const data = await apiFetch<{
        notifications: AppNotification[];
        unreadCount: number;
      }>("/notifications");
      setNotifications(data.notifications);
      setUnreadCount(data.unreadCount);
    } catch {
      // Ignore transient errors
    }
  }, [token]);

  useEffect(() => {
    if (!token) {
      setNotifications([]);
      setUnreadCount(0);
      setOnlineUsers([]);
      setWsStatus("disconnected");
      return;
    }

    void refreshNotifications();

    let isUnmounted = false;
    let reconnectTimer: number | undefined;
    let attempt = 0;

    const connect = () => {
      if (isUnmounted) return;
      setWsStatus("connecting");
      setWsError(null);

      const ws = new WebSocket(`${WS_URL}?token=${encodeURIComponent(token)}`);
      socketRef.current = ws;

      ws.onopen = () => {
        if (isUnmounted) return;
        attempt = 0;
        setWsStatus("connected");
        setWsError(null);
        // Auto-rejoin active board room after reconnect
        if (activeBoardRef.current) {
          ws.send(
            JSON.stringify({
              type: "join_board",
              boardId: activeBoardRef.current,
            })
          );
        }
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data) as IncomingWsMessage;

          if (msg.type === "room_state") {
            setOnlineUsers(msg.users);
          } else if (msg.type === "user_joined") {
            setOnlineUsers((prev) =>
              prev.some((u) => u.id === msg.user.id)
                ? prev
                : [...prev, msg.user]
            );
          } else if (msg.type === "user_left") {
            setOnlineUsers((prev) => prev.filter((u) => u.id !== msg.userId));
          } else if (msg.type === "notification:new") {
            setNotifications((prev) => [msg.notification, ...prev].slice(0, 30));
            setUnreadCount((c) => c + 1);
          } else if (msg.type === "error") {
            setWsError(msg.message);
          }

          for (const listener of listenersRef.current) {
            listener(msg);
          }
        } catch {
          // Ignore invalid JSON frames
        }
      };

      ws.onclose = () => {
        if (isUnmounted) return;
        setWsStatus("disconnected");
        setOnlineUsers([]);
        const delayMs = Math.min(2500 * Math.pow(2, attempt), 30_000);
        attempt += 1;

        const scheduleReconnect = async () => {
          // If reconnect keeps failing, refresh the 15m JWT before retrying
          if (attempt >= 2) {
            const refreshed = await refreshAccessToken(true);
            if (isUnmounted || refreshed) return;
          }
          if (!isUnmounted) {
            reconnectTimer = window.setTimeout(connect, delayMs);
          }
        };

        void scheduleReconnect();
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    connect();

    return () => {
      isUnmounted = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      const ws = socketRef.current;
      if (ws) {
        if (ws.readyState === WebSocket.OPEN && activeBoardRef.current) {
          ws.send(
            JSON.stringify({
              type: "leave_board",
              boardId: activeBoardRef.current,
            })
          );
        }
        ws.close();
      }
      socketRef.current = null;
    };
  }, [token, refreshNotifications]);

  const sendSafe = useCallback((payload: unknown) => {
    const ws = socketRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }, []);

  const joinBoard = useCallback(
    (boardId: string) => {
      activeBoardRef.current = boardId;
      setOnlineUsers([]);
      sendSafe({ type: "join_board", boardId });
    },
    [sendSafe]
  );

  const leaveBoard = useCallback(
    (boardId: string) => {
      if (activeBoardRef.current === boardId) {
        activeBoardRef.current = null;
      }
      setOnlineUsers([]);
      sendSafe({ type: "leave_board", boardId });
    },
    [sendSafe]
  );

  const emitDragging = useCallback(
    (boardId: string, issueId: string, isDragging: boolean) => {
      sendSafe({ type: "issue:dragging", boardId, issueId, isDragging });
    },
    [sendSafe]
  );

  const emitTyping = useCallback(
    (boardId: string, issueId: string, isTyping: boolean) => {
      sendSafe({ type: "comment:typing", boardId, issueId, isTyping });
    },
    [sendSafe]
  );

  const subscribe = useCallback((listener: MessageListener) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  const clearWsError = useCallback(() => {
    setWsError(null);
  }, []);

  const markNotificationRead = useCallback(async (notificationId?: string) => {
    await apiFetch("/notifications/read", {
      method: "PATCH",
      body: JSON.stringify(notificationId ? { notificationId } : {}),
    });

    if (notificationId) {
      setNotifications((prev) =>
        prev.map((n) => (n.id === notificationId ? { ...n, isRead: true } : n))
      );
      setUnreadCount((c) => Math.max(0, c - 1));
    } else {
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
      setUnreadCount(0);
    }
  }, []);

  return (
    <RealtimeContext.Provider
      value={{
        wsStatus,
        wsError,
        onlineUsers,
        notifications,
        unreadCount,
        joinBoard,
        leaveBoard,
        clearWsError,
        emitDragging,
        emitTyping,
        subscribe,
        markNotificationRead,
        refreshNotifications,
      }}
    >
      {children}
    </RealtimeContext.Provider>
  );
}

export function useRealtime(): RealtimeContextValue {
  const ctx = useContext(RealtimeContext);
  if (!ctx) {
    throw new Error("useRealtime must be used inside <RealtimeProvider>");
  }
  return ctx;
}
