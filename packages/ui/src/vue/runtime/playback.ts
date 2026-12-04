import type { SurfacePort, SurfaceSnapshot } from '../model/protocol';

export type PlaybackTransport = 'stopped' | 'counting-in' | 'playing' | 'paused' | 'ended';

export interface PlaybackControlState {
  readonly transport: PlaybackTransport;
  readonly playing: boolean;
  readonly countingIn: boolean;
  readonly available: boolean;
  readonly overlayVisible: boolean;
  readonly occurrenceIndex?: number;
  readonly seekRevision: number;
  readonly reprojectionRevision: number;
  readonly busy?: boolean;
  readonly locked?: boolean;
  readonly label: string;
  readonly position: number;
  readonly duration: number;
}

/** Playback commands stay host-owned; the shared UI only expresses user intent. */
export function requestPlayback(port: SurfacePort, snapshot: SurfaceSnapshot, command: 'play' | 'pause' | 'stop'): void {
  void port.send({
    type: 'action',
    surface: snapshot.surface,
    surfaceEpoch: snapshot.surfaceEpoch,
    attemptId: snapshot.attemptId,
    identity: snapshot.identity,
    action: { command: `playback.${command}` }
  });
}
