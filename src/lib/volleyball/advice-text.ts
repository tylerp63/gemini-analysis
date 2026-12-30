import type { CostFinding, Pattern, Rival } from "./advice";
import type { FollowUp } from "./follow-up";
import { MIN_ATTEMPTS, MIN_EVIDENCE } from "./limits";
import type { CourtZone, Skill, SkillCounts } from "./types";

/** Every sentence of the advice. The numbers come only from the counts passed in. */

export const SKILL_NAMES: Record<Skill, string> = {
  serve: "Serving",
  receive: "Passing serves",
  attack: "Attacking",
  dig: "Defense",
  block: "Blocking",
  set: "Setting",
  fault: "Faults",
};

export const ZONE_NAMES: Record<CourtZone, string> = {
  1: "right back",
  2: "right front",
  3: "middle front",
  4: "left front",
  5: "left back",
  6: "middle back",
};

/** What went wrong, as a heading. */
export const TROUBLE_TITLES: Record<Skill, string> = {
  serve: "Missed serves",
  receive: "Weak passes off the serve",
  attack: "Attacks that missed or got blocked",
  dig: "Balls you touched but couldn’t keep up",
  block: "Blocking errors",
  set: "Setting errors",
  fault: "Faults, such as a net touch",
};

const GOOD_TITLES: Record<Skill, string> = {
  serve: "Your serve made it hard for them",
  receive: "Good passes off the serve",
  attack: "Your attacks scored",
  dig: "You kept their attacks alive",
  block: "Your block got in the way",
  set: "Your sets turned into kills",
  fault: "",
};

const TROUBLE_ONE: Record<Skill, string> = {
  serve: "a serve you missed",
  receive: "a weak pass from you",
  attack: "an attack of yours that missed or was blocked",
  dig: "a ball you touched but couldn’t keep up",
  block: "a blocking error from you",
  set: "a setting error from you",
  fault: "a fault from you",
};

const ENDED_ON: Record<Skill, string> = {
  serve: "your missed serve",
  receive: "your pass",
  attack: "your attack",
  dig: "a ball you touched",
  block: "your blocking error",
  set: "your setting error",
  fault: "your fault",
};

const GOOD_ONE: Record<Skill, string> = {
  serve: "a serve of yours they couldn’t pass well",
  receive: "a good pass from you",
  attack: "a kill from you",
  dig: "a ball you dug and kept in play",
  block: "a block or block touch from you",
  set: "a set of yours that led straight to a kill",
  fault: "",
};

const points = (count: number) => `${count} ${count === 1 ? "point" : "points"}`;
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** "8 of your 20 passes off the serve were weak or missed." */
function troubleRate(skill: Skill, total: number, attempts: number): string {
  const of = `${total} of your ${attempts}`;
  switch (skill) {
    case "serve":
      return `${of} serves missed`;
    case "receive":
      return `${of} passes off the serve were weak or missed`;
    case "attack":
      return `${of} attacks missed or were blocked`;
    case "dig":
      return `${of} digs and free balls got away`;
    case "block":
      return `${of} blocks were errors`;
    case "set":
      return `${of} sets were errors`;
    case "fault":
      return `${of} plays were faults`;
  }
}

function goodRate({ skill, total, attempts }: Pattern): string {
  const of = `${total} of your ${attempts}`;
  switch (skill) {
    case "serve":
      return `${of} serves were aces or led to a weak pass`;
    case "receive":
      return `${of} passes off the serve were good`;
    case "attack":
      return `${of} attacks were kills`;
    case "dig":
      return `${of} digs stayed in play`;
    case "block":
      return `${of} blocks stopped or slowed the ball`;
    case "set":
      return `${of} sets led straight to a kill`;
    case "fault":
      return "";
  }
}

const zoneText = ({ zone, contacts, skill }: Pattern): string | null =>
  zone &&
  `${zone.count === contacts.length ? `All ${zone.count}` : `${zone.count} of these ${contacts.length} plays`} ${
    skill === "serve" ? "went to" : "were in"
  } zone ${zone.zone} (${ZONE_NAMES[zone.zone]}).`;

export interface FindingText {
  title: string;
  /** Short sentences, in reading order. */
  body: string[];
}

export function costText(cost: CostFinding): FindingText {
  const { skill, points: count, ended, wentOn, unsure, attempts, total } = cost;
  const body: string[] = [];
  if (cost.kind === "check") {
    body.push(
      `${capital(TROUBLE_ONE[skill])} may have come up in ${points(count)} your team lost. The AI was unsure about too many of these plays to say so.`,
      "Answer the quick check and this will update.",
    );
    return { title: `Maybe: ${lower(TROUBLE_TITLES[skill])}`, body };
  }
  if (ended === count) body.push(`${points(count)} your team lost ended on ${ENDED_ON[skill]}.`);
  else {
    body.push(`${capital(TROUBLE_ONE[skill])} came up in ${points(count)} your team lost.`);
    body.push(afterText(count, ended, wentOn));
  }
  if (skill === "receive") body.push("Weak means your setter had one option or none.");
  const zone = zoneText(cost);
  if (zone) body.push(zone);
  body.push(`Overall, ${troubleRate(skill, total, attempts)}.`);
  for (const rival of cost.rivals) {
    body.push(
      rival.unsure
        ? `${TROUBLE_TITLES[rival.skill]} may have come up in ${rival.points}, but the AI was unsure about those plays.`
        : `${TROUBLE_TITLES[rival.skill]} came up in ${rival.points} lost points too${whySecond(rival, cost)}.`,
    );
  }
  if (unsure.length > 0) {
    body.push(
      `The AI was unsure about ${unsure.length === contactsOf(cost) ? "these plays" : `${unsure.length} of these plays`}. Look at ${unsure.length === 1 ? "it" : "them"} in the quick check.`,
    );
  }
  return { title: TROUBLE_TITLES[skill], body };
}

/** What is known about the rest of those rallies. */
function afterText(count: number, ended: number, wentOn: number): string {
  const unknown = count - ended - wentOn;
  if (wentOn === count) return "Play went on after it each time, so other plays mattered too.";
  if (unknown === count) return "The AI tagged nothing after it, so how those points ended is not clear.";
  return [
    ended > 0 && `${ended} ended right there.`,
    wentOn > 0 && `In ${unknown > 0 ? wentOn : `the other ${wentOn}`}, play went on, so other plays mattered too.`,
    unknown > 0 && `In the other ${unknown}, the AI tagged nothing after it.`,
  ]
    .filter(Boolean)
    .join(" ");
}

/** Why a skill that came up more often is not the first one. */
function whySecond(rival: Rival, cost: CostFinding): string {
  if (rival.points <= cost.points) return "";
  if (rival.ended < cost.ended) return ", but fewer of those ended on the play";
  return rival.doubts > 0 ? ", but the AI was unsure about some of those plays" : "";
}

const contactsOf = (pattern: Pattern) => pattern.contacts.length;
const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

export function workedText(worked: Pattern): FindingText {
  const { skill, points: count, special, unsure } = worked;
  const body = [
    skill === "attack" || (skill === "block" && special === worked.contacts.length)
      ? `You ended ${points(count)} with ${skill === "attack" ? "a kill" : "a stuff block"}.`
      : `${capital(GOOD_ONE[skill])} came up in ${points(count)} your team won.`,
  ];
  if (skill === "serve" && special > 0) body.push(`${special} ${special === 1 ? "was an ace" : "were aces"}.`);
  const zone = zoneText(worked);
  if (zone) body.push(zone);
  body.push(`Overall, ${goodRate(worked)}.`);
  if (unsure.length > 0) {
    body.push(`The AI was unsure about ${skill === "serve" ? "your serve or their pass in " : ""}${unsure.length} of these plays.`);
  }
  return { title: GOOD_TITLES[skill], body };
}

/** Something that came up often enough to matter, but failed more often than it worked. */
export function nearlyText(nearly: Pattern): FindingText {
  return {
    title: "Not a clear strength yet",
    body: [
      `${capital(GOOD_ONE[nearly.skill])} came up in ${points(nearly.points)} your team won.`,
      `But only ${goodRate(nearly)}, which is too small a share to call it a strength.`,
    ],
  };
}

/** Said when nothing had enough plays behind it. */
export const NO_COST_TEXT =
  `No kind of mistake came up in ${MIN_EVIDENCE} or more points your team lost, so there is no pattern to point at.`;
export const NO_WORKED_TEXT = "Nothing came up often enough in the points your team won to call it a pattern.";

export const BUILD_TEXT = "Nothing stood out as a problem, so keep building on what worked.";

export const FOCUS_NAMES: Record<Skill, string> = {
  serve: "getting serves in",
  receive: "passing serves to your setter",
  attack: "getting attacks past the block and into the court",
  dig: "keeping balls playable on defense",
  block: "blocking without errors",
  set: "clean sets",
  fault: "playing without faults",
};

export const VERDICT_TITLES = {
  better: "Better than last time",
  same: "About the same as last time",
  worse: "Harder than last time",
  unclear: "Not enough to tell yet",
} as const;

/** "6 of your 12 serves missed". Works for zero attempts too. */
export function countsText(skill: Skill, { attempts, trouble }: SkillCounts): string {
  if (attempts === 0) return "no clear plays of this kind";
  if (attempts === 1) return `only one clear play of this kind, and it ${trouble === 1 ? "went wrong" : "went fine"}`;
  return troubleRate(skill, trouble, attempts);
}

export function followUpText({ last, now, verdict }: FollowUp): string[] {
  const lines = [
    `Last time: ${countsText(last.skill, last.counts)}.`,
    `This match: ${countsText(last.skill, now)}.`,
  ];
  if (verdict === "unclear") {
    lines.push(
      Math.min(last.counts.attempts, now.attempts) < MIN_ATTEMPTS
        ? `It takes at least ${MIN_ATTEMPTS} clear plays in both matches to compare them.`
        : "The plays the AI was unsure about could change the answer.",
    );
  }
  if (verdict === "same") lines.push("The difference is too small to read anything into.");
  const leftOut = now.left_out + last.counts.left_out;
  if (leftOut > 0) lines.push(`${leftOut} uncertain ${leftOut === 1 ? "play is" : "plays are"} not counted here.`);
  return lines;
}
