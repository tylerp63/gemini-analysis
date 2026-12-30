/**
 * Object keys. They are built only from our own ids, never from a file name or anything else a person sent,
 * and everything a match owns sits under one prefix so it can be deleted together.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function id(value: string): string {
  const lower = value.toLowerCase();
  // An empty or odd id here could widen a delete to other people's files.
  if (!UUID.test(lower)) throw new Error("Object keys need a valid id.");
  return lower;
}

export const userPrefix = (userId: string) => `users/${id(userId)}/`;
export const matchPrefix = (userId: string, matchId: string) =>
  `${userPrefix(userId)}matches/${id(matchId)}/`;
export const sourceKey = (userId: string, matchId: string) => `${matchPrefix(userId, matchId)}source`;
export const playbackKey = (userId: string, matchId: string) =>
  `${matchPrefix(userId, matchId)}playback.mp4`;
export const highlightKey = (userId: string, matchId: string, highlightId: string) =>
  `${matchPrefix(userId, matchId)}highlights/${id(highlightId)}.mp4`;

/** The ids inside one of our keys, or null when the text is not such a key. */
export function parseKey(key: string): { userId: string; matchId: string } | null {
  const [users, userId, matches, matchId, ...rest] = key.split("/");
  if (users !== "users" || matches !== "matches" || rest.length === 0) return null;
  if (!userId || !matchId || !UUID.test(userId) || !UUID.test(matchId)) return null;
  return { userId, matchId };
}
