import { describe, expect, it } from "vitest";
import { SAMPLE_DURATION_SECONDS, sampleEvents, scoreEvents } from "@/lib/volleyball";
import { project, SAMPLE_PLAYERS, sceneAt, VIEW } from "./sample-scene";

const events = scoreEvents(sampleEvents);

describe("sceneAt", () => {
  it("keeps every player and the ball inside the picture for the whole sample", () => {
    for (let time = 0; time <= SAMPLE_DURATION_SECONDS; time += 0.1) {
      const { players, ball } = sceneAt(events, time);
      expect(players).toHaveLength(SAMPLE_PLAYERS.length);
      for (const spot of [...players, ...(ball ? [ball] : [])]) {
        const { x, y } = project(spot.x, spot.y, spot.z);
        expect(Number.isFinite(x) && x > 0 && x < VIEW.width, `x at ${time}`).toBe(true);
        expect(Number.isFinite(y) && y > 0 && y < VIEW.height, `y at ${time}`).toBe(true);
      }
    }
  });

  it("puts the player who touches the ball next to it", () => {
    for (const event of events) {
      const { players, ball, contact } = sceneAt(events, event.t);
      const number = /\d+/.exec(event.player ?? "")?.[0];
      const player = players.find((item) => item.player.team === event.team && item.player.number === number);
      if (!player || !ball || contact !== event) continue;
      expect(player.active).toBe(true);
      expect(Math.hypot(player.x - ball.x, player.y - ball.y)).toBeLessThan(1);
    }
  });
});
