import { describe, expect, it } from "vitest";

import { directionForKey } from "@/shared/lib";

import { pickInDirection, type Box } from "./spatialFocus";

const box = (left: number, top: number, width = 100, height = 30): Box => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
});

// A two-column grid like the theme cards:
//   0 1
//   2 3
const grid = [box(0, 0), box(110, 0), box(0, 40), box(110, 40)];

describe("pickInDirection", () => {
  it("moves within a grid in all four directions", () => {
    expect(pickInDirection(grid[0], grid, "right")).toBe(1);
    expect(pickInDirection(grid[0], grid, "down")).toBe(2);
    expect(pickInDirection(grid[3], grid, "left")).toBe(2);
    expect(pickInDirection(grid[3], grid, "up")).toBe(1);
  });

  it("returns -1 at an edge", () => {
    expect(pickInDirection(grid[0], grid, "up")).toBe(-1);
    expect(pickInDirection(grid[0], grid, "left")).toBe(-1);
    expect(pickInDirection(grid[3], grid, "right")).toBe(-1);
  });

  it("prefers the control underneath over a nearer one off to the side", () => {
    // From a left-hand button, down: a full-width row 60px below beats a
    // small button 10px below on the far right.
    const from = box(0, 0, 80);
    const candidates = [box(400, 40, 40), box(0, 90, 500)];
    expect(pickInDirection(from, candidates, "down")).toBe(1);
  });

  it("does not slide sideways onto another row", () => {
    // Alert presence row: [level ........][Preview]; the next row's level
    // button is not "right" of this Preview.
    const preview = box(400, 0, 60);
    const nextRowLevel = box(0, 50, 380);
    expect(pickInDirection(preview, [nextRowLevel], "right")).toBe(-1);
    expect(pickInDirection(preview, [nextRowLevel], "left")).toBe(-1);
  });

  it("goes from a wide control down to the nearest of a row of buttons", () => {
    const status = box(0, 0, 500, 50);
    const buttons = [box(0, 60, 120), box(130, 60, 120)];
    expect(pickInDirection(status, buttons, "down")).toBe(0);
  });
});

describe("directionForKey", () => {
  it("maps arrows and WASD in either case", () => {
    expect(directionForKey("ArrowUp")).toBe("up");
    expect(directionForKey("w")).toBe("up");
    expect(directionForKey("S")).toBe("down");
    expect(directionForKey("a")).toBe("left");
    expect(directionForKey("D")).toBe("right");
    expect(directionForKey("q")).toBeNull();
    expect(directionForKey("Enter")).toBeNull();
  });
});
