/**
 * One player for every kind of video. The report talks only to `MatchPlayer`, in seconds on the full match
 * timeline. A driver wraps the real element (HTML5 video, YouTube, or the sample clock) and works in media
 * seconds. The offset between the two is applied here and nowhere else.
 */

export interface PlayerSnapshot {
  status: "idle" | "loading" | "ready" | "error";
  /** Seconds on the full match timeline. */
  time: number;
  /** End of the media on the match timeline, once known. */
  end: number | null;
  playing: boolean;
  buffering: boolean;
  rate: number;
  muted: boolean;
  /** A plain message for the person watching. */
  error: string | null;
}

/** What a driver can do. Times are media seconds. */
export interface MediaDriver {
  play(): void;
  pause(): void;
  seek(time: number): void;
  setRate(rate: number): void;
  setMuted(muted: boolean): void;
  destroy(): void;
}

/** What a driver reports back. Times are media seconds. */
export interface DriverEvents {
  onReady(duration: number | null): void;
  onDuration(duration: number): void;
  onTime(time: number): void;
  onPlaying(playing: boolean): void;
  onBuffering(buffering: boolean): void;
  onRate(rate: number): void;
  onMuted(muted: boolean): void;
  onError(message: string): void;
}

export type DriverFactory = (events: DriverEvents) => MediaDriver;

export const PLAYBACK_RATES = [0.5, 0.75, 1, 1.5, 2] as const;

/** After a seek, players can report the old position for a moment. Reports this far off are ignored. */
const SEEK_TOLERANCE_SECONDS = 1.5;
const SEEK_SETTLE_MS = 1500;

export interface MatchPlayerOptions {
  /** Media time 0 on the match timeline. See `playbackOffset` in the contracts. */
  offset?: number;
  /** Where to start, on the match timeline. */
  start?: number;
}

export class MatchPlayer {
  private snapshot: PlayerSnapshot;
  private readonly listeners = new Set<() => void>();
  private readonly offset: number;
  private driver: MediaDriver | null = null;
  /** Marks which attach call is current, so callbacks of a removed driver do nothing. */
  private generation = 0;
  private wantsPlay = false;
  private seekTarget: { time: number; until: number } | null = null;

  constructor({ offset = 0, start = offset }: MatchPlayerOptions = {}) {
    this.offset = offset;
    this.snapshot = {
      status: "idle",
      time: start,
      end: null,
      playing: false,
      buffering: false,
      rate: 1,
      muted: false,
      error: null,
    };
  }

  getSnapshot = (): PlayerSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Connects a video. Position, speed and sound carry over, so a renewed link resumes where it stopped. */
  attach(create: DriverFactory): () => void {
    this.detach();
    const generation = ++this.generation;
    const current = () => generation === this.generation;
    this.update({ status: "loading", error: null, buffering: false });

    const driver = create({
      onReady: (duration) => {
        if (!current()) return;
        const { time, rate, muted } = this.snapshot;
        const end = duration === null ? null : duration + this.offset;
        this.update({ status: "ready", error: null, end });
        // The driver variable may not be assigned yet if it was ready at once.
        queueMicrotask(() => {
          if (!current() || !this.driver) return;
          if (rate !== 1) this.driver.setRate(rate);
          if (muted) this.driver.setMuted(true);
          if (Math.abs(time - this.offset) > 0.01) this.seek(time);
          if (this.wantsPlay) this.driver.play();
        });
      },
      onDuration: (duration) => {
        if (current()) this.update({ end: duration + this.offset });
      },
      onTime: (mediaTime) => {
        if (!current()) return;
        const time = mediaTime + this.offset;
        if (this.seekTarget) {
          const settled = Math.abs(time - this.seekTarget.time) <= SEEK_TOLERANCE_SECONDS;
          if (!settled && Date.now() < this.seekTarget.until) return;
          this.seekTarget = null;
        }
        this.update({ time });
      },
      onPlaying: (playing) => {
        if (!current()) return;
        this.wantsPlay = playing;
        this.update({ playing, ...(playing ? { buffering: false } : null) });
      },
      onBuffering: (buffering) => {
        if (current()) this.update({ buffering });
      },
      onRate: (rate) => {
        if (current()) this.update({ rate });
      },
      onMuted: (muted) => {
        if (current()) this.update({ muted });
      },
      onError: (message) => {
        if (!current()) return;
        this.update({ status: "error", error: message, playing: false, buffering: false });
      },
    });
    this.driver = driver;
    return () => {
      if (current()) this.detach();
    };
  }

  detach(): void {
    if (!this.driver) return;
    this.generation += 1;
    this.driver.destroy();
    this.driver = null;
    this.seekTarget = null;
    this.update({ status: "idle", playing: false, buffering: false });
  }

  play = (): void => {
    this.wantsPlay = true;
    if (this.snapshot.status === "ready") this.driver?.play();
  };

  pause = (): void => {
    this.wantsPlay = false;
    if (this.snapshot.status === "ready") this.driver?.pause();
  };

  toggle = (): void => {
    if (this.snapshot.playing) this.pause();
    else this.play();
  };

  /** Moves to a time on the match timeline. Before the video is ready it is remembered. */
  seek = (time: number, options: { play?: boolean } = {}): void => {
    const { end, status } = this.snapshot;
    const target = Math.max(this.offset, end === null ? time : Math.min(time, end));
    if (status === "ready" && this.driver) {
      this.seekTarget = { time: target, until: Date.now() + SEEK_SETTLE_MS };
      this.driver.seek(target - this.offset);
    }
    this.update({ time: target });
    if (options.play) this.play();
  };

  skip = (seconds: number): void => this.seek(this.snapshot.time + seconds);

  setRate = (rate: number): void => {
    this.update({ rate });
    if (this.snapshot.status === "ready") this.driver?.setRate(rate);
  };

  setMuted = (muted: boolean): void => {
    this.update({ muted });
    if (this.snapshot.status === "ready") this.driver?.setMuted(muted);
  };

  private update(patch: Partial<PlayerSnapshot>): void {
    const keys = Object.keys(patch) as (keyof PlayerSnapshot)[];
    if (keys.every((key) => Object.is(this.snapshot[key], patch[key]))) return;
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of [...this.listeners]) listener();
  }
}
