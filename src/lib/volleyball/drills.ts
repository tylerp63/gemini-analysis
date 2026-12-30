import { ZONE_NAMES } from "./advice-text";
import type { PracticeFocus } from "./advice";

/**
 * The drill library. Plain ball drills a player can do at normal practice or with a friend. They say what to do with
 * the ball and never how to move, because the video cannot show that. No jump counts, no conditioning.
 */
export interface Drill {
  id: string;
  title: string;
  /** Who and what is needed. */
  needs: string;
  steps: readonly string[];
  /** How to tell that it is going well. */
  goal: string;
}

type DrillId = "serve" | "receive" | "attack_missed" | "attack_blocked" | "dig" | "block" | "set" | "fault";

const DRILLS: Record<DrillId, (spot: string | null) => Drill> = {
  serve: () => ({
    id: "serve",
    title: "Ten in a row",
    needs: "A ball and a net",
    steps: [
      "Pick a big target: the back half of the court.",
      "Serve 10 balls and count how many land in.",
      "At 8 or more, move to a smaller target. Below 8, keep the big one.",
      "Do three rounds, with a short break between them.",
    ],
    goal: "8 of 10 in, two rounds in a row.",
  }),
  receive: (spot) => ({
    id: "receive",
    title: "Pass to the target",
    needs: "Someone to serve or toss, and a target such as a chair where your setter stands",
    steps: [
      spot ? `Stand in ${spot}, where most of these passes happened.` : "Stand where you usually pass from.",
      "Take 10 easy serves or tosses. Count the passes your setter could reach without running.",
      "At 7 or more, make the serves harder or have them land to either side of you.",
      "Do three rounds.",
    ],
    goal: "7 of 10 on target from real serves.",
  }),
  attack_missed: (spot) => ({
    id: "attack_missed",
    title: "Pick a corner",
    needs: "Someone to toss or set, and two targets on the far side",
    steps: [
      "Put one target deep in each corner of the other side.",
      `Hit 10 sets${spot ? ` from ${spot}` : ""}. Say which corner before each one.`,
      "Count every ball that lands in, even if it misses the target.",
      "Do two rounds. Pick the harder corner more often once 8 of 10 land in.",
    ],
    goal: "8 of 10 in the court, 4 of them near the target you called.",
  }),
  attack_blocked: (spot) => ({
    id: "attack_blocked",
    title: "Hit around the hands",
    needs: "Someone to set and one or two blockers",
    steps: [
      `Take 10 sets${spot ? ` from ${spot}` : ""} against a real block.`,
      "Mix three shots: down the line, across the court, and a soft one over the block.",
      "Count the balls that get past the block and land in.",
      "Do two rounds and use each shot at least three times.",
    ],
    goal: "7 of 10 past the block and in.",
  }),
  dig: (spot) => ({
    id: "dig",
    title: "Keep it on our side",
    needs: "Someone to hit or throw balls at you",
    steps: [
      spot ? `Start in ${spot}, where most of these happened.` : "Start in your usual defense spot.",
      "Have your partner hit 10 controlled balls, some at you and some a step away.",
      "Count every ball that goes up high enough for a teammate to play.",
      "At 7 or more, ask for faster balls. Do three rounds.",
    ],
    goal: "7 of 10 playable.",
  }),
  block: () => ({
    id: "block",
    title: "Clean at the net",
    needs: "A net, a partner on the other side and a ball",
    steps: [
      "Your partner holds or tosses a ball just above the net on their side.",
      "Block it 5 times without touching the net.",
      "Then have them hit controlled balls. Count the blocks with no net touch.",
      "Do two rounds of 5, with a break between them.",
    ],
    goal: "5 of 5 without touching the net.",
  }),
  set: () => ({
    id: "set",
    title: "Same spot, ten times",
    needs: "Someone to toss, and a target at the outside pin",
    steps: [
      "Have your partner toss from where your passes usually come.",
      "Set 10 balls to the target. Count the ones a hitter could swing at.",
      "At 8 or more, have the tosses land a few steps away from you.",
      "Do three rounds.",
    ],
    goal: "8 of 10 hittable.",
  }),
  fault: () => ({
    id: "fault",
    title: "Clean rallies",
    needs: "A few teammates and someone to watch the lines and the net",
    steps: [
      "Ask a coach or teammate which fault it was. Watching the plays first helps.",
      "Play short rallies at half speed.",
      "The watcher calls every net touch, line fault and double contact.",
      "Play until your side has 5 rallies in a row with no call, then speed up.",
    ],
    goal: "5 clean rallies in a row at full speed.",
  }),
};

export function drillFor({ skill, zone, blocked }: PracticeFocus): Drill {
  const id = skill === "attack" ? (blocked ? "attack_blocked" : "attack_missed") : skill;
  return DRILLS[id](zone ? `zone ${zone} (${ZONE_NAMES[zone]})` : null);
}
