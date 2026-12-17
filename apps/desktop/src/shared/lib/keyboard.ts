/**
 * Arrow keys and WASD as directions, for the keyboard-driven surfaces
 * (Settings, the confirm pop-up). WASD is there for 60% / TKL keyboards.
 */

export type Direction = "up" | "down" | "left" | "right";

/** Arrow keys and WASD (any case) as directions; anything else is null. */
export function directionForKey(key: string): Direction | null {
  switch (key) {
    case "ArrowUp":
    case "w":
    case "W":
      return "up";
    case "ArrowDown":
    case "s":
    case "S":
      return "down";
    case "ArrowLeft":
    case "a":
    case "A":
      return "left";
    case "ArrowRight":
    case "d":
    case "D":
      return "right";
    default:
      return null;
  }
}

/** Whether the key is one of the WASD letters (as opposed to an arrow). */
export function isLetterKey(key: string): boolean {
  return key.length === 1;
}
