import type { Response } from 'express';
import type { RealtimeEventPayload } from '../../shared/types';

class RealtimeEventHub {
  private userStreams = new Map<number, Set<Response>>();

  subscribe(userId: number, res: Response): () => void {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof res.flushHeaders === 'function') {
      res.flushHeaders();
    }

    let set = this.userStreams.get(userId);
    if (!set) {
      set = new Set<Response>();
      this.userStreams.set(userId, set);
    }
    set.add(res);

    const welcome: RealtimeEventPayload = {
      type: 'connected',
      timestamp: new Date().toISOString(),
    };
    this.writeEvent(res, welcome);

    const heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        cleanup();
      }
    }, 25000);

    const cleanup = () => {
      clearInterval(heartbeat);
      const current = this.userStreams.get(userId);
      if (current) {
        current.delete(res);
        if (current.size === 0) {
          this.userStreams.delete(userId);
        }
      }
    };

    res.on('close', cleanup);
    res.on('error', cleanup);
    return cleanup;
  }

  private writeEvent(res: Response, payload: RealtimeEventPayload): void {
    try {
      res.write(`event: ${payload.type}\n`);
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    } catch {
      // Closed stream handled by close/error listeners
    }
  }

  emitToUser(userId: number, type: RealtimeEventPayload['type'], data?: Record<string, unknown>): void {
    const streams = this.userStreams.get(userId);
    if (!streams || streams.size === 0) return;
    const payload: RealtimeEventPayload = {
      type,
      timestamp: new Date().toISOString(),
      data,
    };
    for (const res of streams) {
      this.writeEvent(res, payload);
    }
  }

  broadcast(type: RealtimeEventPayload['type'], data?: Record<string, unknown>): void {
    const payload: RealtimeEventPayload = {
      type,
      timestamp: new Date().toISOString(),
      data,
    };
    for (const streams of this.userStreams.values()) {
      for (const res of streams) {
        this.writeEvent(res, payload);
      }
    }
  }

  getConnectedUserCount(): number {
    return this.userStreams.size;
  }
}

export const realtimeHub = new RealtimeEventHub();
