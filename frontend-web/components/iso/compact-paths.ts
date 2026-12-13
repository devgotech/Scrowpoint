/**
 * Shorter path data for a finished figure, drawing the same shapes.
 *
 * iso-kit writes every point as an absolute "L x y" rounded to a tenth. Here
 * each subpath keeps its absolute "M" (so concatenated paths stay correct)
 * and the rest become relative moves ("l", or "h"/"v" when one axis does not
 * change), with repeated commands and leading zeros dropped. The differences
 * are worked out from the rounded absolutes, so every point lands where it did. That makes the figures about a third smaller.
 *
 * Only paths made of M, L and Z are touched; anything else is left as it is.
 * Run it on the server, on the figure's SVG string, once.
 */

const tenth = (value: number) => {
  const text = (Math.round(value * 10) / 10).toFixed(1).replace(/\.0$/, "");
  if (text === "-0") return "0";
  return text.replace(/^(-?)0\./, "$1.");
};

export function compactPathData(d: string): string {
  if (!/^[MLZ\d\s.,-]+$/.test(d) || !d.startsWith("M")) return d;
  let out = "";
  let command = "";
  /** Whether the last thing written is a number with a decimal point (then ".5" can follow with no space). */
  let lastDot = false;
  /** Appends a number, with a space only where it would otherwise merge into the one before. */
  const put = (number: string) => {
    const afterNumber = /[\d.]/.test(out[out.length - 1] ?? "");
    const merges = afterNumber && !(number[0] === "-" || (number[0] === "." && lastDot));
    out += merges ? ` ${number}` : number;
    lastDot = number.includes(".");
  };
  let x = 0;
  let y = 0;
  let startX = 0;
  let startY = 0;
  for (const [, letter, args] of d.matchAll(/([MLZ])([^MLZ]*)/g)) {
    if (letter === "Z") {
      out += "z";
      command = "z";
      x = startX;
      y = startY;
      continue;
    }
    const numbers = args!.trim().split(/[\s,]+/).map(Number);
    if (numbers.length !== 2 || numbers.some((n) => !Number.isFinite(n))) return d;
    const [nx, ny] = numbers as [number, number];
    if (letter === "M") {
      out += "M";
      put(tenth(nx));
      put(tenth(ny));
      command = "M";
      x = startX = nx;
      y = startY = ny;
      continue;
    }
    const dx = Math.round((nx - x) * 10) / 10;
    const dy = Math.round((ny - y) * 10) / 10;
    x = nx;
    y = ny;
    // After M, further pairs are implicit line-tos, but only in M's own (absolute) terms, so name "l".
    const next = dy === 0 ? "h" : dx === 0 ? "v" : "l";
    if (next !== command) out += next;
    command = next;
    if (next === "h") put(tenth(dx));
    else if (next === "v") put(tenth(dy));
    else {
      put(tenth(dx));
      put(tenth(dy));
    }
  }
  return out;
}

/** Every d="…" in an SVG string, made shorter (see compactPathData). */
export const compactPaths = (svg: string) => svg.replace(/ d="([^"]*)"/g, (_, d: string) => ` d="${compactPathData(d)}"`);
