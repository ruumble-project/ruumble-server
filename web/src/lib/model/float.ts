/**
 * Side of the floating sidebar (board, task board, Ruumble in a box): it floats over the floor plan, on the side where
 * it leaves the own room fully visible, and its tabs stand in the outer wall on that side.
 * Measured in the browser (the rooms' sizes come from the layout); this is the pure decision.
 */
export type BoardSide = "left" | "right";

/** horizontal extent in px, e.g. from getBoundingClientRect() */
export interface Span {
  left: number;
  right: number;
}

/**
 * `room`: the own room on the shown floor, `null` when it is not on it (other floor, corridor, entrance).
 * On the right, unless the room leaves room for the board only on its left (a room on the right side). A room in the
 * middle, with room on both sides or on neither, keeps the board on the right: the side never depends on how much
 * of the room stays free, so it does not jump while the window or the rooms resize.
 */
export function floatSide(room: Span | null, plan: Span, boardWidth: number): BoardSide {
  if (!room) return "right";
  const fitsLeft = room.left - plan.left >= boardWidth;
  const fitsRight = plan.right - room.right >= boardWidth;
  return fitsLeft && !fitsRight ? "left" : "right";
}
