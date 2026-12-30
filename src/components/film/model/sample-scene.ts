import { type CourtZone, otherTeam, type ScoredEvent, type TeamId } from "@/lib/volleyball";

/**
 * Where everyone and the ball are at a moment of the sample. Everything is worked out from the contacts, so
 * the picture always agrees with the report beside it.
 *
 * World units are meters: x runs along the court from the near end line (0) to the far one (18), y runs left
 * to right across it (0 to 9), z is up. Team A plays on the near side.
 */
export interface Point {
  x: number;
  y: number;
  z: number;
}

export interface SamplePlayer {
  id: string;
  team: TeamId;
  number: string;
  libero: boolean;
  home: { x: number; y: number };
}

const NEAR_ZONES: Record<CourtZone, { x: number; y: number }> = {
  1: { x: 2.2, y: 7.4 },
  2: { x: 7.4, y: 7.4 },
  3: { x: 7.6, y: 4.5 },
  4: { x: 7.4, y: 1.6 },
  5: { x: 2.2, y: 1.6 },
  6: { x: 1.4, y: 4.5 },
};

function zonePoint(team: TeamId, zone: number | null): { x: number; y: number } {
  const near = NEAR_ZONES[(zone ?? 6) as CourtZone] ?? NEAR_ZONES[6];
  return team === "team_a" ? near : { x: 18 - near.x, y: 9 - near.y };
}

const HOMES: [TeamId, string, CourtZone][] = [
  ["team_a", "12", 4],
  ["team_a", "14", 3],
  ["team_a", "7", 2],
  ["team_a", "6", 5],
  ["team_a", "2", 6],
  ["team_a", "9", 1],
  ["team_b", "8", 4],
  ["team_b", "15", 3],
  ["team_b", "11", 2],
  ["team_b", "3", 5],
  ["team_b", "5", 6],
  ["team_b", "10", 1],
];

export const SAMPLE_PLAYERS: SamplePlayer[] = HOMES.map(([team, number, zone]) => ({
  id: `${team}-${number}`,
  team,
  number,
  libero: number === "2" || number === "3",
  home: zonePoint(team, zone),
}));

const CONTACT_HEIGHT: Record<ScoredEvent["action"], number> = {
  serve: 2.5,
  receive: 0.8,
  set: 2.2,
  attack: 2.9,
  block: 2.8,
  dig: 0.6,
  freeball: 1.6,
  fault: 1,
};
/** Extra height in the middle of the flight that follows each action. */
const ARC: Record<ScoredEvent["action"], number> = {
  serve: 1.7,
  receive: 2.1,
  set: 1.4,
  attack: 0.7,
  block: 0.6,
  dig: 2.4,
  freeball: 2.4,
  fault: 0,
};
const JUMP_SECONDS = 0.32;
const MOVE_SECONDS = 1;

function jersey(event: ScoredEvent): string {
  return /\d+/.exec(event.player ?? "")?.[0] ?? "";
}

function contactPoint(event: ScoredEvent): Point {
  const spot = zonePoint(event.team, event.zone_from);
  const z = CONTACT_HEIGHT[event.action];
  if (event.action === "serve") {
    return { x: event.team === "team_a" ? -0.7 : 18.7, y: spot.y, z };
  }
  if (event.action === "block") {
    return { x: event.team === "team_a" ? 8.6 : 9.4, y: spot.y, z };
  }
  return { ...spot, z };
}

/** Where the ball comes down when nobody plays it again. */
function landingPoint(event: ScoredEvent): Point {
  const target = zonePoint(otherTeam(event.team), event.zone_to);
  if (event.result === "error") {
    return event.action === "serve"
      ? { x: event.team === "team_a" ? 19 : -1, y: target.y, z: 0 }
      : { ...target, y: target.y > 4.5 ? 9.9 : -0.9, z: 0 };
  }
  return { ...target, z: 0 };
}

export interface Scene {
  players: { player: SamplePlayer; x: number; y: number; z: number; active: boolean }[];
  ball: Point | null;
  /** The contact being shown, for a short time after it happens. */
  contact: ScoredEvent | null;
}

const ease = (value: number) => {
  const t = Math.min(1, Math.max(0, value));
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** `events` must be in time order. */
export function sceneAt(events: readonly ScoredEvent[], time: number): Scene {
  let index = -1;
  while (index + 1 < events.length && events[index + 1]!.t <= time) index += 1;
  const last = events[index] ?? null;
  const next = events[index + 1] ?? null;

  const players = SAMPLE_PLAYERS.map((player) => {
    // The nearest contacts pull a player from their usual place and let them drift back.
    let x = player.home.x;
    let y = player.home.y;
    let z = 0;
    let weight = 0;
    let active = false;
    for (const event of events) {
      // A server is behind the line early, holding the ball.
      const early = event.action === "serve" && time < event.t ? 0.9 : 0;
      const distance = Math.max(0, Math.abs(event.t - time) - early);
      if (distance > MOVE_SECONDS || event.team !== player.team || jersey(event) !== player.number) continue;
      const pull = 1 - ease(distance / MOVE_SECONDS);
      if (pull > weight) {
        weight = pull;
        const spot = contactPoint(event);
        // A step behind the ball, so it does not hide the number.
        const behind = player.team === "team_a" ? -0.35 : 0.35;
        x = mix(player.home.x, spot.x + behind, pull);
        y = mix(player.home.y, spot.y, pull);
        const near = Math.abs(event.t - time);
        const jumps = event.action === "attack" || event.action === "block" || event.action === "serve";
        z = jumps && near < JUMP_SECONDS ? 0.6 * Math.cos((near / JUMP_SECONDS) * (Math.PI / 2)) : 0;
        active = time >= event.t - 0.15 && time - event.t < 0.6;
      }
    }
    return { player, x, y, z, active, weight };
  });
  makeRoom(players);

  return {
    players: players.map(({ player, x, y, z, active }) => ({ player, x, y, z, active })),
    ball: ballAt(last, next, time),
    contact: last && time - last.t < 1.6 ? last : null,
  };
}

const ROOM = 1.2;

/** Teammates step aside for the player who is moving to the ball. */
function makeRoom(players: { player: SamplePlayer; x: number; y: number; weight: number }[]) {
  for (const mover of players) {
    if (mover.weight === 0) continue;
    for (const mate of players) {
      if (mate === mover || mate.player.team !== mover.player.team || mate.weight >= mover.weight) continue;
      const gap = mate.y - mover.y;
      if (Math.abs(mate.x - mover.x) > 1.6 || Math.abs(gap) >= ROOM) continue;
      const side = gap === 0 ? (mover.y < 4.5 ? 1 : -1) : Math.sign(gap);
      mate.y += side * (ROOM - Math.abs(gap)) * mover.weight;
    }
  }
}

function ballAt(last: ScoredEvent | null, next: ScoredEvent | null, time: number): Point | null {
  if (last && next && last.rally_number === next.rally_number) {
    const from = contactPoint(last);
    const to = contactPoint(next);
    const u = (time - last.t) / Math.max(0.05, next.t - last.t);
    return {
      x: mix(from.x, to.x, u),
      y: mix(from.y, to.y, u),
      z: mix(from.z, to.z, u) + 4 * ARC[last.action] * u * (1 - u),
    };
  }
  // The rally is over: the ball lands, bounces once and is gone.
  if (last && time - last.t < 1.5) {
    const from = contactPoint(last);
    const to = landingPoint(last);
    const flight = last.action === "serve" ? 1 : 0.45;
    const u = (time - last.t) / flight;
    if (u <= 1) {
      const arc = last.action === "serve" ? ARC.serve : last.action === "attack" ? 0.5 : 0;
      return {
        x: mix(from.x, to.x, u),
        y: mix(from.y, to.y, u),
        z: mix(from.z, to.z, u) + 4 * arc * u * (1 - u),
      };
    }
    const bounce = Math.min(1, (u - 1) / 1.2);
    return {
      x: to.x + (to.x - from.x) * 0.16 * bounce,
      y: to.y + (to.y - from.y) * 0.16 * bounce,
      z: 4 * 0.8 * bounce * (1 - bounce),
    };
  }
  // Before a serve the server holds the ball, then tosses it.
  if (next?.action === "serve" && next.t - time < 1.1) {
    const spot = contactPoint(next);
    const wait = next.t - time;
    const toss = wait < 0.5 ? 1 - wait / 0.5 : 0;
    // Held at the side, so the number stays readable.
    return { x: spot.x, y: spot.y - 0.5 * (1 - toss), z: mix(1, spot.z, toss) + 4 * 0.5 * toss * (1 - toss) };
  }
  return null;
}

// --- Camera ------------------------------------------------------------------------------------------------

export const VIEW = { width: 1600, height: 900 };
const CAMERA = { x: -13, z: 9.6 };
const TARGET = { x: 5.9, z: 0.5 };
const FOCAL = 1760;

const length = Math.hypot(TARGET.x - CAMERA.x, TARGET.z - CAMERA.z);
const forward = { x: (TARGET.x - CAMERA.x) / length, z: (TARGET.z - CAMERA.z) / length };
const up = { x: -forward.z, z: forward.x };

/** Projects a point from a camera behind the near end line. `scale` is pixels per meter there. */
export function project(x: number, y: number, z = 0): { x: number; y: number; scale: number } {
  const dx = x - CAMERA.x;
  const dz = z - CAMERA.z;
  const depth = dx * forward.x + dz * forward.z;
  const scale = FOCAL / depth;
  return {
    x: VIEW.width / 2 + (y - 4.5) * scale,
    y: VIEW.height / 2 - (dx * up.x + dz * up.z) * scale,
    scale,
  };
}
