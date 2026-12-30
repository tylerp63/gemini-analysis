import { describe, expect, it } from "vitest";
import { advisePlayer, focusLines, type PlayerAdvice, unnamedTrouble } from "./advice";
import { costText, nearlyText, SKILL_NAMES, TROUBLE_TITLES, workedText } from "./advice-text";
import { drillFor } from "./drills";
import { sampleEvents } from "./sample-match";
import { sampleSetEvents } from "./sample-set";
import { computeMatchStats, scoreEvents } from "./stats";
import { type EventAction, type EventResult, SKILLS, type TeamId, type VolleyballEvent } from "./types";

const ME = { team: "team_a", key: "#12" } as const;
type Extra = Partial<VolleyballEvent>;
type Row = [team: TeamId, player: string | null, action: EventAction, result: EventResult, extra?: Extra];

/** Each inner list is a rally. The winner follows from the last contact unless one is given. */
function match(...rallies: Row[][]): VolleyballEvent[] {
  let seq = 0;
  return rallies.flatMap((rows, index) =>
    rows.map(([team, player, action, result, extra]) => {
      seq += 1;
      return {
        id: `r${index + 1}-${action}-${seq}`,
        set_number: 1,
        rally_number: index + 1,
        seq,
        t: seq * 2,
        team,
        player,
        action,
        result,
        point_winner: null,
        zone_from: null,
        zone_to: null,
        description: "",
        confidence: 0.9,
        ...extra,
      };
    }),
  );
}
const times = (count: number, rally: Row[]): Row[][] => Array.from({ length: count }, () => rally);
const advise = (events: readonly VolleyballEvent[], me: { team: TeamId; key: string } = ME): PlayerAdvice => {
  const scored = scoreEvents(events);
  return advisePlayer(scored, computeMatchStats(events).rallies, me);
};

const missedServe = (extra?: Extra): Row[] => [["team_a", "#12", "serve", "error", extra]];
const serveIn: Row[] = [
  ["team_a", "#12", "serve", "in_play"],
  ["team_b", "#3", "receive", "pass_3"],
  ["team_b", "#8", "attack", "error"],
];
/** A weak pass, after which play goes on and the other team scores. */
const weakPass = (extra?: Extra): Row[] => [
  ["team_b", "#8", "serve", "in_play"],
  ["team_a", "#12 OH", "receive", "pass_1", extra],
  ["team_a", "#7", "attack", "in_play"],
  ["team_b", "#8", "attack", "kill"],
];
const goodPass: Row[] = [
  ["team_b", "#8", "serve", "in_play"],
  ["team_a", "#12", "receive", "pass_3"],
  ["team_a", "#7", "attack", "kill"],
];
const hit = (result: EventResult, extra?: Extra): Row[] => [["team_a", "#12", "attack", result, extra]];

describe("what cost the most", () => {
  it("finds missed serves and lists exactly those contacts", () => {
    const events = match(...times(4, missedServe()), ...times(6, serveIn));
    const { cost, focus, status } = advise(events);
    expect(status).toBe("ready");
    expect(cost).toMatchObject({ kind: "found", skill: "serve", points: 4, ended: 4, attempts: 10, total: 4 });
    expect(cost!.contacts).toEqual(events.filter((e) => e.result === "error" && e.player === "#12").map((e) => e.id));
    expect(focus).toMatchObject({ skill: "serve", reason: "cost" });
    expect(costText(cost!).body).toEqual([
      "4 points your team lost ended on your missed serve.",
      "Overall, 4 of your 10 serves missed.",
    ]);
  });

  it.each<[string, Row[], string, boolean]>([
    ["receive", weakPass(), "receive", false],
    ["attack", hit("error"), "attack", true],
    ["dig", [["team_b", "#8", "attack", "kill"], ["team_a", "#12", "dig", "error"]], "dig", true],
    ["free ball", [["team_a", "#12", "freeball", "error"]], "dig", true],
    ["block", [["team_a", "#12", "block", "error"]], "block", true],
    ["set", [["team_a", "#12", "set", "error"]], "set", true],
    ["fault", [["team_a", "#12", "fault", "error"]], "fault", true],
  ])("finds a pattern in: %s", (_name, rally, skill, ends) => {
    const { cost, focus } = advise(match(...times(3, rally), ...times(5, serveIn)));
    expect(cost).toMatchObject({ kind: "found", skill, points: 3, ended: ends ? 3 : 0 });
    expect(focus?.skill).toBe(skill);
    expect(drillFor(focus!).steps.length).toBeGreaterThan(2);
  });

  it("counts only rallies the team lost", () => {
    // Weak passes, but the team won those rallies.
    const won: Row[] = [...weakPass().slice(0, 2), ["team_a", "#7", "attack", "kill"]];
    expect(advise(match(...times(5, won), ...times(4, serveIn))).cost).toBeNull();
    const undecided = weakPass().slice(0, 2);
    expect(advise(match(...times(5, undecided), ...times(4, serveIn))).cost).toBeNull();
  });

  it("does not say that a contact ended a rally that went on", () => {
    const { cost } = advise(match(...times(4, weakPass()), ...times(5, serveIn)));
    expect(cost).toMatchObject({ points: 4, ended: 0 });
    const text = costText(cost!).body.join(" ");
    expect(text).toContain("came up in 4 points your team lost");
    expect(text).toContain("other plays mattered too");
    expect(text).not.toMatch(/ended on|cost you|because|caused/);
  });

  it("ranks points that ended on the player above longer rallies, and mentions the other skill", () => {
    const { cost } = advise(match(...times(5, weakPass()), ...times(3, missedServe()), ...times(3, serveIn)));
    expect(cost).toMatchObject({ skill: "serve", points: 3 });
    expect(cost!.rivals).toEqual([{ skill: "receive", points: 5, ended: 0, unsure: false, doubts: 0 }]);
    expect(costText(cost!).body.at(-1)).toBe(
      "Weak passes off the serve came up in 5 lost points too, but fewer of those ended on the play.",
    );
  });

  it("counts two weak contacts in one rally as one point", () => {
    const twice: Row[] = [["team_a", "#12", "attack", "blocked"], ["team_a", "#12", "attack", "error"]];
    const { cost } = advise(match(...times(3, twice), ...times(3, serveIn)));
    expect(cost).toMatchObject({ skill: "attack", points: 3, ended: 3 });
    expect(cost!.contacts).toHaveLength(6);
  });

  it("treats an attack stuffed for the point as the end of the rally, and an ace on the player too", () => {
    const stuffed: Row[] = [["team_a", "#12", "attack", "blocked"], ["team_b", "#15", "block", "stuff_block"]];
    const attack = advise(match(...times(4, stuffed), ...times(4, serveIn)));
    expect(attack.cost).toMatchObject({ skill: "attack", ended: 4, special: 4 });
    expect(drillFor(attack.focus!).id).toBe("attack_blocked");
    const aced: Row[] = [
      ["team_b", "#8", "serve", "ace", { point_winner: "team_b" }],
      ["team_a", "#12", "receive", "error"],
    ];
    expect(advise(match(...times(4, aced), ...times(4, serveIn))).cost).toMatchObject({ skill: "receive", ended: 4 });
  });

  it("breaks an exact tie the same way whatever the order, and says that it was a tie", () => {
    const serves = times(3, missedServe());
    const errors = times(3, hit("error"));
    const rest = times(3, serveIn);
    for (const rallies of [[...serves, ...errors, ...rest], [...errors, ...rest, ...serves]]) {
      // All attacks missed, half of the serves did: the larger share wins.
      const { cost } = advise(match(...rallies));
      expect(cost).toMatchObject({ skill: "attack", rivals: [{ skill: "serve", points: 3, unsure: false }] });
    }
    const even = advise(match(...serves, ...errors, [["team_a", "#12", "set", "in_play"]], [["team_a", "#12", "set", "in_play"]]));
    expect(even.cost!.skill).toBe("serve");
  });

  it("needs three points for a pattern", () => {
    expect(advise(match(...times(2, missedServe()), ...times(2, hit("error")), ...times(6, serveIn))).cost).toBeNull();
  });
});

describe("uncertain contacts", () => {
  const unsure = { confidence: 0.4 };

  it("count half, so three of them only ask to be checked", () => {
    const events = match(...times(3, missedServe(unsure)), ...times(6, serveIn));
    const advice = advise(events);
    expect(advice.cost).toMatchObject({ kind: "check", skill: "serve", points: 3 });
    expect(advice.focus).toBeNull();
    expect(advice.toCheck).toEqual(advice.cost!.unsure);
    expect(costText(advice.cost!).title).toBe("Maybe: missed serves");

    const checked = events.map((e) => (e.confidence === 0.4 ? { ...e, edited_at: "2026-12-30" } : e));
    expect(advise(checked)).toMatchObject({ cost: { kind: "found", unsure: [] }, focus: { skill: "serve" }, toCheck: [] });
  });

  it("lose against the same number of clear ones, and come first in the check", () => {
    const events = match(...times(4, missedServe(unsure)), ...times(3, hit("error")), ...times(4, serveIn));
    const { cost, toCheck } = advise(events);
    expect(cost).toMatchObject({ kind: "found", skill: "attack", rivals: [{ skill: "serve", points: 4, unsure: true }] });
    expect(toCheck.slice(0, 4).every((id) => events.find((e) => e.id === id)!.action === "serve")).toBe(true);
    expect(toCheck).toHaveLength(7);
    expect(costText(cost!).body.join(" ")).toContain("may have come up in 4, but the AI was unsure");
  });

  it("make a good serve uncertain when the pass after it is", () => {
    const pressure = (extra?: Extra): Row[] => [
      ["team_a", "#12", "serve", "in_play"],
      ["team_b", "#3", "receive", "pass_0", extra],
      ["team_b", "#8", "attack", "error"],
    ];
    expect(advise(match(...times(3, pressure()), ...times(5, serveIn))).worked).toMatchObject({ skill: "serve", points: 3 });
    expect(advise(match(...times(3, pressure(unsure)), ...times(5, serveIn))).worked).toBeNull();
  });
});

describe("too little to go on", () => {
  it("says so below eight plays, however bad they were", () => {
    expect(advise(match(...times(7, missedServe())))).toEqual({
      status: "too_few", plays: 7, cost: null, worked: null, nearly: null, focus: null, toCheck: [],
    });
    expect(advise(match(...times(8, missedServe()))).status).toBe("ready");
    expect(advise(sampleEvents)).toMatchObject({ status: "too_few", plays: 5 });
  });

  it("says when the player is not in the match", () => {
    expect(advise(sampleSetEvents, { team: "team_b", key: "#12" }).status).toBe("not_found");
    expect(advise([]).status).toBe("not_found");
  });

  it("finds nothing when nothing repeats", () => {
    expect(advise(match(...times(9, [["team_a", "#12", "set", "in_play"], ["team_b", "#8", "attack", "in_play"]])))).toMatchObject({
      status: "ready", cost: null, worked: null, focus: null, toCheck: [],
    });
  });
});

describe("what worked", () => {
  it("prefers another skill than the one that cost the most", () => {
    const events = match(...times(4, hit("error")), ...times(5, hit("kill")), ...times(3, goodPass));
    const { cost, worked } = advise(events);
    expect(cost!.skill).toBe("attack");
    expect(worked).toMatchObject({ skill: "receive", points: 3, ended: 0 });
    expect(advise(match(...times(4, hit("error")), ...times(5, hit("kill")))).worked).toMatchObject({ skill: "attack", points: 5 });
  });

  it("does not praise a skill that mostly failed", () => {
    expect(advise(match(...times(3, goodPass), ...times(6, weakPass()))).worked).toBeNull();
  });

  it("becomes the focus when nothing went wrong, and is labeled that way", () => {
    const { cost, focus } = advise(match(...times(9, hit("kill"))));
    expect(cost).toBeNull();
    expect(focus).toMatchObject({ skill: "attack", reason: "build" });
  });
});

describe("zones", () => {
  it("names a zone only when most of the plays share it", () => {
    const five = { zone_from: 5 };
    const rest = times(4, serveIn);
    const clear = advise(match(...times(3, weakPass(five)), ...times(2, weakPass()), ...rest));
    expect(clear.cost!.zone).toEqual({ zone: 5, count: 3 });
    expect(costText(clear.cost!).body).toContain("3 of these 5 plays were in zone 5 (left back).");
    expect(drillFor(clear.focus!).steps[0]).toContain("zone 5 (left back)");
    expect(advise(match(...times(3, weakPass(five)), ...times(3, weakPass()), ...rest)).cost!.zone).toBeNull();
    expect(advise(match(...times(2, weakPass(five)), ...times(1, weakPass()), ...rest, serveIn)).cost!.zone).toBeNull();
  });

  it("does not guess where a missed serve was meant to go", () => {
    expect(advise(match(...times(4, missedServe({ zone_to: 5 })), ...times(4, serveIn))).cost!.zone).toBeNull();
  });
});

describe("corrections", () => {
  const events = match(...times(3, missedServe()), ...times(8, serveIn));

  it("follow a wrong jersey number and come back when it is undone", () => {
    const before = advise(events);
    const wrong = events.map((e, index) => (index === 0 ? { ...e, player: null, edited_at: "2026-12-30" } : e));
    expect(before.cost).toMatchObject({ skill: "serve", points: 3 });
    expect(advise(wrong).cost).toBeNull();
    expect(advise(wrong.map((e, index) => (index === 0 ? events[0]! : e)))).toEqual(before);
  });

  it("move with a changed result, a changed winner and a deleted contact", () => {
    const first = (patch: Extra) => advise(events.map((e, index) => (index === 0 ? { ...e, ...patch } : e))).cost;
    expect(first({ result: "in_play" })).toBeNull();
    expect(first({ point_winner: "team_a" })).toBeNull();
    expect(first({ deleted_at: "2026-12-30" })).toBeNull();
    expect(first({ rally_number: 99 })).toMatchObject({ points: 3 });
  });
});

it("finds this team's trouble contacts without a number", () => {
  const events = match([["team_a", null, "serve", "error"]], [["team_b", null, "serve", "error"]], ...times(1, missedServe()));
  expect(unnamedTrouble(scoreEvents(events), computeMatchStats(events).rallies, "team_a")).toEqual(["r1-serve-1"]);
});

describe("the sample set", () => {
  const stats = computeMatchStats(sampleSetEvents);
  const { cost, worked, focus } = advise(sampleSetEvents);

  it("is a legal set in which the winner of a rally serves next", () => {
    expect(stats.sets).toEqual([{ set_number: 1, team_a: 25, team_b: 21, winner: "team_a" }]);
    for (const [index, rally] of stats.rallies.slice(1).entries()) {
      expect(rally.serving_team, `rally ${rally.rally_number}`).toBe(stats.rallies[index]!.point_winner);
    }
    expect(sampleSetEvents.slice(0, sampleEvents.length)).toEqual(sampleEvents);
  });

  it("shows the whole feature for player #12", () => {
    expect(cost).toMatchObject({ kind: "found", skill: "receive", points: 6, ended: 2, zone: { zone: 5, count: 5 } });
    expect(worked).toMatchObject({ skill: "attack", points: 6 });
    expect(focus).toEqual({ skill: "receive", reason: "cost", zone: 5, blocked: false });
  });
});

describe("the words", () => {
  const all = SKILLS.flatMap((skill) =>
    [null, 4 as const].flatMap((zone) => [true, false].map((blocked) => drillFor({ skill, reason: "cost", zone, blocked }))),
  );
  const banned =
    /arm swing|footwork|posture|elbow|shoulder|wrist|knee|approach|platform|injur|pain|weight|diet|calor|body|accura|balltime|hudl|jump/i;

  it("stay away from technique, health and accuracy claims", () => {
    const text = JSON.stringify([all, SKILL_NAMES, TROUBLE_TITLES]);
    expect(text).not.toMatch(banned);
  });

  it("use only numbers that were counted", () => {
    const events = match(...times(7, weakPass({ zone_from: 5 })), ...times(9, hit("kill")), ...times(11, serveIn));
    const { cost, worked } = advise(events);
    const allowed = new Set([cost!, worked!].flatMap((p) => [
      p.points, p.ended, p.points - p.ended, p.contacts.length, p.attempts, p.total, p.zone?.count, p.zone?.zone, p.special,
    ]));
    const said = [costText(cost!), workedText(worked!)].flatMap((text) => text.body.join(" ").match(/\d+/g) ?? []);
    expect(said.length).toBeGreaterThan(5);
    for (const number of said) expect(allowed).toContain(Number(number));
  });
});

describe("sentences that must match what happened", () => {
  const unsure = { confidence: 0.4 };

  it("counts a stuff as the end of the attack, also behind a double block or before the ball falls", () => {
    const double: Row[] = [...hit("blocked"), ["team_b", "#14", "block", "block_touch"], ["team_b", "#15", "block", "stuff_block"]];
    const falls: Row[] = [...hit("blocked"), ["team_b", "#15", "block", "stuff_block", { point_winner: "team_b" }], ["team_a", "#4", "dig", "error"]];
    const { cost } = advise(match(...times(2, double), ...times(2, falls), ...times(3, missedServe()), ...times(4, serveIn)));
    expect(cost).toMatchObject({ skill: "attack", points: 4, ended: 4 });
    const covered: Row[] = [...hit("blocked"), ["team_a", "#4", "dig", "dig_success"], ["team_b", "#8", "attack", "kill"]];
    expect(advise(match(...times(8, covered))).cost).toMatchObject({ ended: 0, wentOn: 8 });
  });

  it("does not say that a playable pass ended the point when nothing after it was tagged", () => {
    const cut: Row[] = [["team_b", "#8", "serve", "in_play"], ["team_a", "#12", "receive", "pass_1", { point_winner: "team_b" }]];
    const { cost } = advise(match(...times(4, cut), ...times(4, goodPass)));
    expect(cost).toMatchObject({ points: 4, ended: 0, wentOn: 0 });
    const text = costText(cost!).body.join(" ");
    expect(text).toContain("The AI tagged nothing after it");
    expect(text).not.toMatch(/ended on|ended right there|play went on/i);
    const mixed = advise(match(...times(2, cut), ...times(3, weakPass()), ...times(4, goodPass))).cost!;
    expect(costText(mixed).body[1]).toBe(
      "In 3, play went on, so other plays mattered too. In the other 2, the AI tagged nothing after it.",
    );
  });

  it("gives the real reason why a skill that came up more is not first", () => {
    const { cost } = advise(
      match(...times(4, missedServe()), ...times(4, hit("error", unsure)), hit("error"), ...times(4, serveIn)),
    );
    expect(cost).toMatchObject({ skill: "serve", points: 4 });
    expect(costText(cost!).body.at(-1)).toBe(
      "Attacks that missed or got blocked came up in 5 lost points too, but the AI was unsure about some of those plays.",
    );
  });

  it("does not count free balls as digs that failed", () => {
    const kept = (action: EventAction, result: EventResult): Row[] => [["team_a", "#12", action, result], ["team_a", "#7", "attack", "kill"]];
    const { worked } = advise(match(...times(4, kept("dig", "dig_success")), ...times(5, kept("freeball", "in_play"))));
    expect(worked).toMatchObject({ skill: "dig", points: 4, attempts: 4 });
    expect(workedText(worked!).body.at(-1)).toBe("Overall, 4 of your 4 digs stayed in play.");
  });

  it("does not call a block touch a stuff block", () => {
    const touch: Row[] = [["team_b", "#8", "attack", "in_play"], ["team_a", "#12", "block", "block_touch", { point_winner: "team_a" }]];
    const { worked } = advise(match(...times(8, touch)));
    expect(workedText(worked!).body[0]).toBe("A block or block touch from you came up in 8 points your team won.");
    const stuff: Row[] = [["team_b", "#8", "attack", "blocked"], ["team_a", "#12", "block", "stuff_block"]];
    expect(workedText(advise(match(...times(8, stuff))).worked!).body[0]).toBe("You ended 8 points with a stuff block.");
  });

  it("says what came up often but in too small a share", () => {
    const { worked, nearly } = advise(match(...times(5, hit("kill")), ...times(15, hit("in_play"))));
    expect(worked).toBeNull();
    expect(nearlyText(nearly!).body.join(" ")).toBe(
      "A kill from you came up in 5 points your team won. But only 5 of your 20 attacks were kills, which is too small a share to call it a strength.",
    );
  });

  it("does not ask about contacts the owner added, or about a pass the owner cannot judge", () => {
    const added = match(...times(4, missedServe()), ...times(6, serveIn)).map((e) =>
      e.result === "error" && e.player === "#12" ? { ...e, source: "user" as const, confidence: null } : e,
    );
    expect(advise(added)).toMatchObject({ cost: { skill: "serve" }, toCheck: [] });

    const hard: Row[] = [["team_a", "#12", "serve", "in_play"], ["team_b", "#3", "receive", "pass_1", unsure], ["team_a", "#7", "attack", "kill"]];
    const served = advise(match(...times(8, hard)));
    expect(served.worked!.unsure).toHaveLength(8);
    expect(served.toCheck).toEqual([]);
    expect(workedText(served.worked!).body.at(-1)).toBe("The AI was unsure about your serve or their pass in 8 of these plays.");
  });

  it("stores that a focus waits for a check", () => {
    const events = match(...times(3, missedServe(unsure)), ...times(6, serveIn));
    const lines = focusLines(events, computeMatchStats(events).rallies);
    expect(lines.find((line) => line.key === "#12")).toMatchObject({
      focus: null, waiting: true, skills: { serve: { attempts: 6, trouble: 0, left_out: 3, left_out_trouble: 3 } },
    });
  });
});
