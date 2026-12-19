import { Logger } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';

export type MatchWsEventName =
  | 'match:score_updated'
  | 'match:delivery'
  | 'match:boundary'
  | 'match:wicket'
  | 'match:innings_updated'
  | 'match:scorecard_updated'
  | 'match:player_updated'
  | 'match:over_completed'
  | 'match:status_changed'
  | 'match:completed';

export interface MatchWsEnvelope {
  matchId: number;
  sequenceId: number;
  eventName: MatchWsEventName;
  updatedAt: string;
  payload: Record<string, unknown>;
}

@WebSocketGateway({
  namespace: '/live',
  cors: { origin: '*' },
})
export class LiveMatchesGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server!: Server;

  private readonly logger = new Logger(LiveMatchesGateway.name);
  private readonly eventLog = new Map<number, MatchWsEnvelope[]>();
  private seqCounter = Date.now();
  private connectedClients = 0;

  handleConnection(client: Socket) {
    this.connectedClients += 1;
    this.logger.debug(`WS client connected: ${client.id} (total=${this.connectedClients})`);
  }

  handleDisconnect(client: Socket) {
    this.connectedClients = Math.max(0, this.connectedClients - 1);
    this.logger.debug(`WS client disconnected: ${client.id} (total=${this.connectedClients})`);
  }

  getConnectedCount(): number {
    return this.connectedClients;
  }

  @SubscribeMessage('subscribe_match')
  handleSubscribeMatch(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { matchId: number; lastSequenceId?: number },
  ) {
    const matchId = Number(body?.matchId);
    if (!Number.isFinite(matchId) || matchId <= 0) {
      return { ok: false, error: 'Invalid matchId' };
    }
    const room = `match:${matchId}`;
    client.join(room);

    // Missed-event recovery from bounded ring buffer
    const lastSeq = Number(body?.lastSequenceId ?? 0);
    const history = this.eventLog.get(matchId) ?? [];
    const missed = lastSeq > 0 ? history.filter((e) => e.sequenceId > lastSeq) : [];
    for (const ev of missed) {
      client.emit(ev.eventName, ev);
    }

    return {
      ok: true,
      room,
      replayedCount: missed.length,
      latestSequenceId: history.length > 0 ? history[history.length - 1].sequenceId : this.seqCounter,
    };
  }

  @SubscribeMessage('unsubscribe_match')
  handleUnsubscribeMatch(@ConnectedSocket() client: Socket, @MessageBody() body: { matchId: number }) {
    const matchId = Number(body?.matchId);
    if (Number.isFinite(matchId) && matchId > 0) {
      client.leave(`match:${matchId}`);
    }
    return { ok: true };
  }

  emitMatchEvent(matchId: number, eventName: MatchWsEventName, payload: Record<string, unknown>, sequenceId?: number) {
    if (!this.server) return null;
    this.seqCounter = Math.max(this.seqCounter + 1, sequenceId ?? 0);
    const envelope: MatchWsEnvelope = {
      matchId,
      sequenceId: this.seqCounter,
      eventName,
      updatedAt: new Date().toISOString(),
      payload,
    };

    const buf = this.eventLog.get(matchId) ?? [];
    buf.push(envelope);
    if (buf.length > 100) buf.shift();
    this.eventLog.set(matchId, buf);

    this.server.to(`match:${matchId}`).emit(eventName, envelope);
    this.server.emit('live:global_update', envelope);
    return envelope;
  }
}
