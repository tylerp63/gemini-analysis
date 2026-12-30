/** Minimum samples for advice. The reasons are in docs/SPEC.md, "Minimum samples". */

/** Tagged plays a player needs before there is any advice. */
export const MIN_PLAYS = 8;
/** Rallies behind a pattern. An uncertain one counts half. */
export const MIN_EVIDENCE = 3;
/** Clear attempts each match needs before two of them can be compared. */
export const MIN_ATTEMPTS = 8;
/** Smallest change in the share of trouble that counts as better or worse. */
export const MIN_CHANGE = 0.1;
