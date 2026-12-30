import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = readFileSync(new URL("../../app/globals.css", import.meta.url), "utf8");
const tokens = Object.fromEntries(
  [...css.matchAll(/--color-([\w-]+):\s*(#[0-9a-f]{6})/g)].map((m) => [m[1]!, m[2]!]),
);

function luminance(name: string): number {
  const hex = tokens[name];
  if (!hex) throw new Error(`No token ${name}`);
  const [r, g, b] = [1, 3, 5]
    .map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

it.each([
  ["ink", "canvas"],
  ["ink", "sunken"],
  ["muted", "canvas"],
  ["muted", "sunken"],
  ["white", "accent"],
  ["white", "danger"],
  ["accent", "canvas"],
  ["accent", "accent-soft"],
  ["danger", "canvas"],
  ["danger", "danger-soft"],
  ["warning", "warning-soft"],
  ["team-a", "canvas"],
  ["team-a", "team-a-soft"],
  ["team-b", "canvas"],
  ["team-b", "team-b-soft"],
])("%s on %s is readable (4.5:1)", (text, background) => {
  expect(contrast(text, background)).toBeGreaterThanOrEqual(4.5);
});

it("control outlines are visible (3:1)", () => {
  expect(contrast("control", "surface")).toBeGreaterThanOrEqual(3);
  expect(contrast("control", "canvas")).toBeGreaterThanOrEqual(3);
});
