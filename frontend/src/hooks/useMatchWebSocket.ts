import { useEffect, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';

export interface WsEnvelope {
  matchId: number;
  sequenceId: number;
  eventName: string;
  updatedAt: string;
  payload: Record<string, unknown>;
}

export function useMatchWebSocket(
  matchId: number | null | undefined,
  enabled: boolean,
  onEvent: (env: WsEnvelope) => void,
) {
  const [connected, setConnected] = useState(false);
  const lastSeqRef = useRef<number>(0);
  const seenSeqsRef = useRef<Set<number>>(new Set());
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  useEffect(() => {
    if (!enabled || !matchId) {
      setConnected(false);
      return;
    }

    const baseUrl = import.meta.env.VITE_API_BASE_URL || '';
    const wsUrl = baseUrl ? `${baseUrl.replace(/\/api\/?$/, '')}/live` : '/live';
    const socket: Socket = io(wsUrl, {
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 10000,
    });

    const handleIncoming = (env: WsEnvelope) => {
      if (!env || typeof env.sequenceId !== 'number') return;
      // Reject stale or duplicate events
      if (env.sequenceId <= lastSeqRef.current || seenSeqsRef.current.has(env.sequenceId)) {
        return;
      }
      seenSeqsRef.current.add(env.sequenceId);
      if (seenSeqsRef.current.size > 200) {
        const first = seenSeqsRef.current.values().next().value;
        if (first !== undefined) seenSeqsRef.current.delete(first);
      }
      lastSeqRef.current = env.sequenceId;
      onEventRef.current(env);
    };

    const events = [
      'match:score_updated',
      'match:delivery',
      'match:boundary',
      'match:wicket',
      'match:innings_updated',
      'match:scorecard_updated',
      'match:player_updated',
      'match:over_completed',
      'match:status_changed',
      'match:completed',
    ];

    socket.on('connect', () => {
      setConnected(true);
      socket.emit('subscribe_match', { matchId, lastSequenceId: lastSeqRef.current });
    });
    socket.on('disconnect', () => setConnected(false));
    for (const ev of events) {
      socket.on(ev, handleIncoming);
    }

    return () => {
      socket.emit('unsubscribe_match', { matchId });
      socket.disconnect();
      setConnected(false);
    };
  }, [matchId, enabled]);

  return { wsConnected: connected, lastSequenceId: lastSeqRef.current };
}
