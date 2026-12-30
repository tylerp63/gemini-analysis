import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clockDriver } from "./clock";
import { html5Driver } from "./html5";
import { type DriverEvents, MatchPlayer, type MediaDriver } from "./match-player";
import { youTubeDriver, youTubeErrorMessage } from "./youtube";

const flush = () => new Promise<void>((resolve) => queueMicrotask(resolve));

function fakeDriver() {
  const driver = {
    play: vi.fn(),
    pause: vi.fn(),
    seek: vi.fn(),
    setRate: vi.fn(),
    setMuted: vi.fn(),
    destroy: vi.fn(),
  } satisfies MediaDriver;
  let events!: DriverEvents;
  return {
    driver,
    create: (given: DriverEvents) => {
      events = given;
      return driver;
    },
    get events() {
      return events;
    },
  };
}

describe("MatchPlayer", () => {
  it("converts between match time and media time", async () => {
    const player = new MatchPlayer({ offset: 600 });
    const fake = fakeDriver();
    player.attach(fake.create);
    fake.events.onReady(1200);
    await flush();
    expect(player.getSnapshot()).toMatchObject({ status: "ready", time: 600, end: 1800 });

    player.seek(700);
    expect(fake.driver.seek).toHaveBeenLastCalledWith(100);
    fake.events.onTime(101);
    expect(player.getSnapshot().time).toBe(701);
  });

  it("keeps a seek and play made before the video is ready", async () => {
    const player = new MatchPlayer({ offset: 10 });
    const fake = fakeDriver();
    player.attach(fake.create);
    player.seek(42, { play: true });
    expect(fake.driver.seek).not.toHaveBeenCalled();
    fake.events.onReady(100);
    await flush();
    expect(fake.driver.seek).toHaveBeenCalledWith(32);
    expect(fake.driver.play).toHaveBeenCalledOnce();
  });

  it("stays inside the media", async () => {
    const player = new MatchPlayer({ offset: 10 });
    const fake = fakeDriver();
    player.attach(fake.create);
    fake.events.onReady(50);
    await flush();
    player.seek(0);
    expect(player.getSnapshot().time).toBe(10);
    player.seek(500);
    expect(player.getSnapshot().time).toBe(60);
  });

  it("ignores the old position reported just after a seek", async () => {
    vi.useFakeTimers();
    try {
      const player = new MatchPlayer();
      const fake = fakeDriver();
      player.attach(fake.create);
      fake.events.onReady(100);
      player.seek(50);
      fake.events.onTime(5);
      expect(player.getSnapshot().time).toBe(50);
      fake.events.onTime(50.2);
      expect(player.getSnapshot().time).toBe(50.2);
      // A driver that never gets there is believed after a while.
      player.seek(90);
      vi.advanceTimersByTime(2000);
      fake.events.onTime(51);
      expect(player.getSnapshot().time).toBe(51);
    } finally {
      vi.useRealTimers();
    }
  });

  it("resumes position, speed and play when a video link is renewed", async () => {
    const player = new MatchPlayer();
    const first = fakeDriver();
    player.attach(first.create);
    first.events.onReady(100);
    await flush();
    player.setRate(1.5);
    player.seek(40, { play: true });
    first.events.onPlaying(true);
    first.events.onError("expired");
    expect(player.getSnapshot()).toMatchObject({ status: "error", error: "expired", playing: false });

    const second = fakeDriver();
    player.attach(second.create);
    expect(first.driver.destroy).toHaveBeenCalledOnce();
    second.events.onReady(100);
    await flush();
    expect(second.driver.seek).toHaveBeenCalledWith(40);
    expect(second.driver.setRate).toHaveBeenCalledWith(1.5);
    expect(second.driver.play).toHaveBeenCalledOnce();

    first.events.onTime(99);
    expect(player.getSnapshot().time).toBe(40);
  });

  it("tells listeners only about changes", () => {
    const player = new MatchPlayer();
    const listener = vi.fn();
    const stop = player.subscribe(listener);
    player.setRate(1);
    expect(listener).not.toHaveBeenCalled();
    player.setRate(2);
    expect(listener).toHaveBeenCalledOnce();
    stop();
    player.setRate(1);
    expect(listener).toHaveBeenCalledOnce();
  });
});

describe("html5Driver", () => {
  function video() {
    const element = document.createElement("video");
    let time = 0;
    Object.defineProperty(element, "duration", { value: 90 });
    Object.defineProperty(element, "currentTime", {
      get: () => time,
      set: (value: number) => {
        time = value;
        element.dispatchEvent(new Event("seeked"));
      },
    });
    element.play = vi.fn(async () => void element.dispatchEvent(new Event("play")));
    element.pause = vi.fn(() => void element.dispatchEvent(new Event("pause")));
    return element;
  }

  it("follows the element", async () => {
    const element = video();
    const player = new MatchPlayer({ offset: 300 });
    player.attach(html5Driver(element));
    expect(player.getSnapshot().status).toBe("loading");
    element.dispatchEvent(new Event("loadedmetadata"));
    await flush();
    expect(player.getSnapshot()).toMatchObject({ status: "ready", end: 390 });

    player.seek(330, { play: true });
    expect(element.currentTime).toBe(30);
    expect(player.getSnapshot()).toMatchObject({ time: 330, playing: true });
    player.toggle();
    expect(player.getSnapshot().playing).toBe(false);

    element.dispatchEvent(new Event("error"));
    expect(player.getSnapshot().status).toBe("error");
  });

  it("shows paused when the browser refuses to play", async () => {
    const element = video();
    element.play = vi.fn(() => Promise.reject(new DOMException("no", "NotAllowedError")));
    const player = new MatchPlayer();
    player.attach(html5Driver(element));
    element.dispatchEvent(new Event("loadedmetadata"));
    await flush();
    player.play();
    await flush();
    await flush();
    expect(player.getSnapshot().playing).toBe(false);
  });

  it("stops listening when detached", async () => {
    const element = video();
    const player = new MatchPlayer();
    const detach = player.attach(html5Driver(element));
    element.dispatchEvent(new Event("loadedmetadata"));
    detach();
    element.dispatchEvent(new Event("play"));
    expect(player.getSnapshot()).toMatchObject({ status: "idle", playing: false });
  });
});

describe("youTubeDriver", () => {
  let options: YT.PlayerOptions;
  let time = 0;
  const instance = {
    playVideo: vi.fn(),
    pauseVideo: vi.fn(),
    seekTo: vi.fn(),
    cueVideoById: vi.fn(),
    setPlaybackRate: vi.fn(),
    mute: vi.fn(),
    unMute: vi.fn(),
    isMuted: () => false,
    getCurrentTime: () => time,
    getDuration: () => 200,
    getIframe: () => document.createElement("iframe"),
    destroy: vi.fn(),
  };
  const fire = (name: "onReady" | "onStateChange" | "onError", data = 0) =>
    (options.events![name] as (event: unknown) => void)({ data, target: instance });

  beforeEach(() => {
    vi.useFakeTimers();
    time = 0;
    vi.clearAllMocks();
    window.YT = {
      Player: function Player(_: unknown, given: YT.PlayerOptions) {
        options = given;
        return instance;
      },
    } as unknown as typeof YT;
  });
  afterEach(() => {
    vi.useRealTimers();
    delete (window as Partial<typeof window>).YT;
  });

  it("moves without playing before the first play, then seeks", async () => {
    const player = new MatchPlayer({ start: 60 });
    player.attach(youTubeDriver(document.createElement("div"), "abcdefghijk", "Match"));
    await vi.advanceTimersByTimeAsync(0);
    fire("onReady");
    await vi.advanceTimersByTimeAsync(0);
    expect(options.host).toBe("https://www.youtube-nocookie.com");
    expect(instance.cueVideoById).toHaveBeenCalledWith({ videoId: "abcdefghijk", startSeconds: 60 });
    expect(instance.playVideo).not.toHaveBeenCalled();

    player.play();
    expect(instance.playVideo).toHaveBeenCalledOnce();
    fire("onStateChange", 1);
    expect(player.getSnapshot().playing).toBe(true);
    player.seek(80);
    expect(instance.seekTo).toHaveBeenCalledWith(80, true);
  });

  it("reads the position on a timer and stops when removed", async () => {
    const player = new MatchPlayer();
    const detach = player.attach(youTubeDriver(document.createElement("div"), "abcdefghijk", "Match"));
    await vi.advanceTimersByTimeAsync(0);
    fire("onReady");
    time = 12.5;
    await vi.advanceTimersByTimeAsync(300);
    expect(player.getSnapshot().time).toBe(12.5);
    detach();
    expect(instance.destroy).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("reports an error when the player frame never answers", async () => {
    const player = new MatchPlayer();
    player.attach(youTubeDriver(document.createElement("div"), "abcdefghijk", "Match"));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(player.getSnapshot().status).toBe("error");
    fire("onReady");
    expect(player.getSnapshot()).toMatchObject({ status: "ready", error: null });
  });

  it("explains errors", async () => {
    const player = new MatchPlayer();
    player.attach(youTubeDriver(document.createElement("div"), "abcdefghijk", "Match"));
    await vi.advanceTimersByTimeAsync(0);
    fire("onError", 101);
    expect(player.getSnapshot().error).toBe(youTubeErrorMessage(101));
    expect(youTubeErrorMessage(100)).toMatch(/removed or made private/);
  });
});

describe("clockDriver", () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance", "Date"] }));
  afterEach(() => void vi.useRealTimers());

  it("keeps time, respects speed and stops at the end", async () => {
    const player = new MatchPlayer();
    player.attach(clockDriver(3));
    await flush();
    await flush();
    player.play();
    vi.advanceTimersByTime(1000);
    expect(player.getSnapshot().time).toBeGreaterThan(0.9);
    expect(player.getSnapshot().time).toBeLessThan(1.05);
    player.setRate(2);
    vi.advanceTimersByTime(500);
    expect(player.getSnapshot().time).toBeGreaterThan(1.8);
    vi.advanceTimersByTime(2000);
    expect(player.getSnapshot()).toMatchObject({ time: 3, playing: false });
    player.play();
    vi.advanceTimersByTime(100);
    expect(player.getSnapshot().time).toBeLessThan(0.2);
  });
});
