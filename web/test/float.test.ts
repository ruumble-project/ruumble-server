import { describe, expect, it } from "vitest";
import { floatSide } from "../src/lib/model/float.ts";

const plan = { left: 0, right: 1000 };

describe("side of the floating board", () => {
  it("own room on the left: the board floats on the right; on the right: on the left", () => {
    expect(floatSide({ left: 0, right: 500 }, plan, 340)).toBe("right");
    expect(floatSide({ left: 600, right: 1000 }, plan, 340)).toBe("left");
  });

  it("a room in the middle keeps the board on the right, however much stays free on either side (no jumping)", () => {
    expect(floatSide({ left: 400, right: 600 }, plan, 340)).toBe("right"); // room on both sides
    expect(floatSide({ left: 100, right: 900 }, plan, 340)).toBe("right"); // room on neither side
    expect(floatSide({ left: 50, right: 800 }, plan, 340)).toBe("right");
    expect(floatSide({ left: 200, right: 950 }, plan, 340)).toBe("right");
  });

  it("own room not on the shown floor: on the right", () => {
    expect(floatSide(null, plan, 340)).toBe("right");
  });
});
