"use client";

import { useEffect, useMemo } from "react";
import { SAMPLE_DURATION_SECONDS } from "@/lib/volleyball";
import { clockDriver } from "./player/clock";
import { usePlayer, usePlayerValue } from "./player/context";
import { project, sceneAt, VIEW } from "./model/sample-scene";
import { useReport } from "./report-context";

const point = (x: number, y: number, z = 0) => {
  const p = project(x, y, z);
  return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
};
const polygon = (...points: [number, number, number?][]) => points.map((p) => point(...p)).join(" ");

const FLOOR = polygon([-2.6, -3], [-2.6, 12], [21, 12], [21, -3]);
const COURT = polygon([0, 0], [0, 9], [18, 9], [18, 0]);
const LINES: [number, number, number, number][] = [
  [0, 0, 18, 0],
  [0, 9, 18, 9],
  [0, 0, 0, 9],
  [18, 0, 18, 9],
  [6, 0, 6, 9],
  [12, 0, 12, 9],
];
const NET_TOP = 2.43;
const NET_BOTTOM = 1.43;

const TEAM_FILL = { team_a: "var(--color-team-a)", team_b: "var(--color-team-b)" } as const;

/** The sample's picture: an animated court drawn from the contacts. It is not footage. */
export function SampleCourt() {
  const player = usePlayer();
  const { events } = useReport();
  // 30 pictures a second are plenty for a drawing.
  const time = usePlayerValue((state) => Math.round(state.time * 30) / 30);
  useEffect(() => player.attach(clockDriver(SAMPLE_DURATION_SECONDS)), [player]);

  const ordered = useMemo(() => [...events].sort((a, b) => a.t - b.t || a.seq - b.seq), [events]);
  const scene = useMemo(() => sceneAt(ordered, time), [ordered, time]);
  const far = scene.players.filter(({ x }) => x > 9).sort((a, b) => b.x - a.x);
  const near = scene.players.filter(({ x }) => x <= 9).sort((a, b) => b.x - a.x);
  const ballIsFar = scene.ball !== null && scene.ball.x > 9;

  return (
    <svg
      viewBox={`0 0 ${VIEW.width} ${VIEW.height}`}
      preserveAspectRatio="xMidYMid slice"
      role="img"
      aria-label="Animated court showing the sample rallies"
      className="block size-full bg-[#e4e7e2]"
    >
      <polygon points={FLOOR} fill="#d3dad3" />
      <polygon points={COURT} fill="#ecdcc2" />
      {LINES.map(([x1, y1, x2, y2]) => {
        const a = project(x1, y1);
        const b = project(x2, y2);
        return (
          <line
            key={`${x1}-${y1}-${x2}-${y2}`}
            x1={a.x}
            y1={a.y}
            x2={b.x}
            y2={b.y}
            stroke="#fff"
            strokeWidth={(a.scale + b.scale) * 0.03}
          />
        );
      })}

      {far.map((item) => (
        <Athlete key={item.player.id} {...item} />
      ))}
      {ballIsFar && scene.ball && <Ball {...scene.ball} />}
      <Net />
      {near.map((item) => (
        <Athlete key={item.player.id} {...item} />
      ))}
      {!ballIsFar && scene.ball && <Ball {...scene.ball} />}
    </svg>
  );
}

function Net() {
  const mesh = [];
  for (let y = 0.5; y < 9; y += 0.5) mesh.push(polygon([9, y, NET_BOTTOM], [9, y, NET_TOP]));
  for (let z = NET_BOTTOM + 0.25; z < NET_TOP; z += 0.25) mesh.push(polygon([9, 0, z], [9, 9, z]));
  return (
    <g>
      {[-0.7, 9.7].map((y) => {
        const base = project(9, y);
        const top = project(9, y, 2.55);
        return (
          <line
            key={y}
            x1={base.x}
            y1={base.y}
            x2={top.x}
            y2={top.y}
            stroke="#5c605a"
            strokeWidth={base.scale * 0.1}
            strokeLinecap="round"
          />
        );
      })}
      <polygon
        points={polygon([9, 0, NET_BOTTOM], [9, 0, NET_TOP], [9, 9, NET_TOP], [9, 9, NET_BOTTOM])}
        fill="#fff"
        fillOpacity={0.35}
      />
      {mesh.map((points) => (
        <polyline key={points} points={points} stroke="#161815" strokeOpacity={0.18} strokeWidth={1} />
      ))}
      <polyline points={polygon([9, -0.7, NET_TOP], [9, 9.7, NET_TOP])} stroke="#fff" strokeWidth={9} />
      <polyline points={polygon([9, 0, NET_BOTTOM], [9, 9, NET_BOTTOM])} stroke="#fff" strokeWidth={4} />
    </g>
  );
}

type AthleteProps = ReturnType<typeof sceneAt>["players"][number];

function Athlete({ player, x, y, z, active }: AthleteProps) {
  const feet = project(x, y, z);
  const floor = project(x, y);
  const m = feet.scale;
  const fill = TEAM_FILL[player.team];
  // The libero wears the reverse of the team's colors.
  const body = player.libero ? "#fff" : fill;
  return (
    <g>
      <ellipse cx={floor.x} cy={floor.y} rx={m * 0.42} ry={m * 0.15} fill="#161815" fillOpacity={0.16} />
      {active && (
        <ellipse
          cx={floor.x}
          cy={floor.y}
          rx={m * 0.68}
          ry={m * 0.26}
          fill="none"
          stroke={fill}
          strokeWidth={m * 0.06}
        />
      )}
      <rect x={feet.x - m * 0.2} y={feet.y - m * 0.8} width={m * 0.15} height={m * 0.8} rx={m * 0.07} fill="#3b403a" />
      <rect x={feet.x + m * 0.05} y={feet.y - m * 0.8} width={m * 0.15} height={m * 0.8} rx={m * 0.07} fill="#3b403a" />
      <rect
        x={feet.x - m * 0.33}
        y={feet.y - m * 1.48}
        width={m * 0.66}
        height={m * 0.82}
        rx={m * 0.2}
        fill={body}
        stroke={fill}
        strokeWidth={m * 0.05}
      />
      <circle cx={feet.x} cy={feet.y - m * 1.7} r={m * 0.19} fill="#8b6b52" />
      <text
        x={feet.x}
        y={feet.y - m * 0.93}
        textAnchor="middle"
        fontSize={m * 0.42}
        fontWeight={700}
        fill={player.libero ? fill : "#fff"}
      >
        {player.number}
      </text>
    </g>
  );
}

function Ball({ x, y, z }: { x: number; y: number; z: number }) {
  const ball = project(x, y, z + 0.12);
  const floor = project(x, y);
  // Larger than life, so it can be followed on a phone.
  const radius = ball.scale * 0.17;
  return (
    <g>
      <ellipse cx={floor.x} cy={floor.y} rx={radius} ry={radius * 0.4} fill="#161815" fillOpacity={0.25} />
      <circle cx={ball.x} cy={ball.y} r={radius} fill="#ffd44a" stroke="#161815" strokeWidth={3} />
    </g>
  );
}
