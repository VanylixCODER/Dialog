export function microphones(o: { audioCtx: () => AudioContext | null; desktop: boolean; android: boolean }): {
  openMic(id: string, extra?: MediaTrackConstraints): Promise<MediaStream>;
  micError(e: unknown): "mic_none" | "mic_busy" | "mic_denied" | "mic_denied_app";
  micName(t: MediaStreamTrack): string;
  picked(id: string): Promise<void>;
  wanted(id: string): Promise<MediaDeviceInfo | undefined>;
  watchMic(track: MediaStreamTrack, chosen: string, on: { found(st: MediaStream, id: string, other: boolean): void; silent(): void; others?(): boolean }): () => void;
};
