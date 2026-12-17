import { expect, test } from "@playwright/test";
import { gotoFloor } from "./topbar.ts";

// The free part of the lobby (#31) against the mock: a clock and a reception desk with BUG and IDEA signs, centred
// between the west wall and the cafeteria, each only where it fits.
test.describe("Lobby", () => {
  test("a clock with the date, the desk with its bell to the website and the two signs linking to GitHub", async ({ page }) => {
    await page.goto("/?fixture=sample&talking=0");
    await gotoFloor(page, "Lobby: Cafeteria");
    await expect(page.getByRole("img", { name: /^Clock: \d\d:\d\d, \w+day \d+ \w+$/ })).toBeVisible();
    await expect(page.getByRole("link", { name: "Ruumble's website" })).toHaveAttribute("href", "https://ruumble-project.github.io");
    await expect(page.getByRole("link", { name: "BUG: report a bug (on GitHub)" })).toHaveAttribute("href", /template=bug_report\.yml$/);
    await expect(page.getByRole("link", { name: "IDEA: suggest an idea (on GitHub)" })).toHaveAttribute("target", "_blank");
    // nothing reaches into the cafeteria
    const cafe = (await page.getByRole("button", { name: /^Cafeteria/ }).boundingBox())!;
    for (const name of [/^Clock/, "BUG: report a bug (on GitHub)", "IDEA: suggest an idea (on GitHub)"]) {
      const box = (await page.getByRole(name instanceof RegExp ? "img" : "link", { name }).boundingBox())!;
      expect(box.x + box.width).toBeLessThan(cafe.x);
    }
  });

  test("a narrow window: the desk goes first, then the clock", async ({ page }) => {
    await page.setViewportSize({ width: 1130, height: 900 }); // the tabs of the sidebar (#37) take their share of the width
    await page.goto("/?fixture=sample&talking=0");
    await gotoFloor(page, "Lobby: Cafeteria");
    await expect(page.getByRole("img", { name: /^Clock/ })).toBeVisible();
    await expect(page.getByRole("link", { name: /^BUG/ })).toHaveCount(0);
    await page.setViewportSize({ width: 1000, height: 900 });
    await expect(page.getByRole("img", { name: /^Clock/ })).toHaveCount(0);
  });
});

test("the cafeteria is a quiet room: no sidebar and no keys for it, and what was open stays closed (#37)", async ({ page }) => {
  await page.goto("/?fixture=sample&talking=0");
  const sidebar = page.getByRole("navigation", { name: "Sidebar" });
  await expect(sidebar).toBeVisible();
  await page.keyboard.press("t");
  await expect(page.locator(".sidebar .pane")).toBeVisible();
  await gotoFloor(page, "Lobby: Cafeteria");
  await expect(sidebar).toHaveCount(0);
  await expect(page.locator(".sidebar")).toHaveCount(0);
  for (const key of ["b", "h", "t"]) await page.keyboard.press(key);
  await expect(page.locator(".sidebar")).toHaveCount(0);
  // back upstairs: the tabs are there again, the box did not come back by itself
  await gotoFloor(page, /^1st floor: Development/);
  await expect(sidebar).toBeVisible();
  await expect(page.locator(".sidebar .pane")).toHaveCount(0);
});
