import { useCallback, useEffect, useRef, useState } from "react";
import type { BoardMutationEventType, IncomingWsMessage } from "../types";



const WS_URL = import.meta.env.VITE_WS_URL || "ws://localhost:3002";


interface UseBoardSocketOptions {
    boardId: string | undefined;
    token: string | null;
    onMutationEvent: (type: BoardMutationEventType, data: any) => void;
}

export function useBoardSocket ({
    boardId,
    token,
    onMutationEvent,
}: UseBoardSocketOptions) {
    const [status, setStatus] = useState<"connecting" | "connected" | "disconnected">(
        "disconnected"
    );
    const [onlineUsers, setOnlineUsers] = useState<string[]>([]);
    const [wsError, setWsError] = useState<string | null>(null);

    const socketRef = useRef<WebSocket | null>(null);
    //keep latest callback in a ref so Ws effect doesn't reconnect on every render
    const eventHandlerRef = useRef(onMutationEvent);
    eventHandlerRef.current = onMutationEvent;

    useEffect(() => {
        if(!boardId || !token) return;

        let isUnmounted = false;
        let reconnectTimer: number | undefined;

        const connect = () => {
            if(isUnmounted) return;
            setStatus("connecting");
            setWsError(null);

            const ws = new WebSocket(`${WS_URL}?token=${encodeURIComponent(token)}`);
            socketRef.current = ws;

            ws.onopen = () => {
                if(isUnmounted) return ;
                setStatus("connected");
                ws.send(JSON.stringify({type: "join_board", boardId}));
            };

            ws.onmessage = (event) => {
                try {
          const msg = JSON.parse(event.data) as IncomingWsMessage;

          if (msg.type === "room_state") {
            setOnlineUsers(msg.users);
          } else if (msg.type === "user_joined") {
            setOnlineUsers((prev) =>
              prev.includes(msg.userId) ? prev : [...prev, msg.userId]
            );
          } else if (msg.type === "user_left") {
            setOnlineUsers((prev) => prev.filter((id) => id !== msg.userId));
          } else if (msg.type === "error") {
            setWsError(msg.message);
          } else {
            eventHandlerRef.current(msg.type, msg.data);
          }
        } catch {
          // Ignore non-JSON frames
        }
      };

      ws.onclose = () => {
        if (isUnmounted) return;
        setStatus("disconnected");
        setOnlineUsers([]);
        reconnectTimer = window.setTimeout(connect, 2000);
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
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "leave_board", boardId }));
        }
        ws.close();
      }
      socketRef.current = null;
    };
  }, [boardId, token]);

  const emitBoardEvent = useCallback(
    (type: BoardMutationEventType, data: unknown) => {
      const ws = socketRef.current;
      if (!boardId || !ws || ws.readyState !== WebSocket.OPEN) return;
      ws.send(JSON.stringify({ type, boardId, data }));
    },
    [boardId]
  );

  return { status, onlineUsers, wsError, emitBoardEvent };
}