import { expect, test, type Page } from "@playwright/test";

const board = (page: Page) => page.getByRole("complementary", { name: "Board" });
/** picks an entry of the board's view menu */
async function view(page: Page, name: string): Promise<void> {
  const button = board(page).getByRole("button", { name: "View" });
  if ((await button.getAttribute("aria-expanded")) !== "true") await button.click();
  await board(page).getByRole("menuitemradio", { name }).click();
  await page.keyboard.press("Escape"); // the menu stays open after a choice
}
const checked = async (page: Page, name: string) => {
  const button = board(page).getByRole("button", { name: "View" });
  if ((await button.getAttribute("aria-expanded")) !== "true") await button.click();
  const value = await board(page).getByRole("menuitemradio", { name }).getAttribute("aria-checked");
  await page.keyboard.press("Escape");
  return value;
};
const box = async (page: Page, name: RegExp) => (await page.getByRole("button", { name }).boundingBox())!;
/** the sidebar: its pane (board, task board or Ruumble in a box) and the row of tabs in the outer wall */
const sidebar = (page: Page) => page.locator(".sidebar");

test("floating sidebar: over the floor plan beside the own room, its tabs in the outer wall there, the choice is remembered", async ({ page }) => {
  await page.goto("/?fixture=sample&talking=0");
  await page.getByRole("button", { name: "Show board" }).click();
  const docked = (await box(page, /^Let's talk/)).width;

  await view(page, "Floating");
  expect(await checked(page, "Floating")).toBe("true");
  await expect(sidebar(page)).toHaveClass(/floating/);
  // the floor plan gets the full width back, the board floats on the right, the own room at the top left stays free
  await expect.poll(async () => (await box(page, /^Let's talk/)).width).toBeGreaterThan(docked);
  await expect(sidebar(page)).not.toHaveClass(/left/);
  // the tabs float with it: the rooms reach the outer wall underneath (#37)
  const whole = (await page.locator(".plan").boundingBox())!;
  const floor = (await page.locator(".floorplan").boundingBox())!;
  expect(whole.x + whole.width - (floor.x + floor.width)).toBeLessThan(8);
  const room = await box(page, /^Let's talk/);
  const panel = (await board(page).boundingBox())!;
  expect(panel.x).toBeGreaterThanOrEqual(room.x + room.width);
  const tabs = (await page.getByRole("navigation", { name: "Sidebar" }).boundingBox())!;
  expect(tabs.x).toBeGreaterThanOrEqual(panel.x + panel.width - 1); // the tabs at the outer wall, on the pane's edge

  // own room at the bottom right: the board and its tabs move to the left
  await page.getByRole("button", { name: /^Clara's office/ }).dispatchEvent("dblclick");
  await expect(page.getByRole("button", { name: /^Clara's office – you are here/ })).toBeVisible();
  await expect(sidebar(page)).toHaveClass(/left/);
  await expect(board(page).getByRole("button", { name: "Hide board" })).toBeVisible();
  const leftTabs = (await page.getByRole("navigation", { name: "Sidebar" }).boundingBox())!;
  expect(leftTabs.x + leftTabs.width).toBeLessThanOrEqual((await board(page).boundingBox())!.x + 1);

  await page.reload();
  await page.getByRole("button", { name: "Show board" }).click();
  await expect(sidebar(page)).toHaveClass(/floating/); // remembered
  await view(page, "Integrated");
  await expect(sidebar(page)).not.toHaveClass(/floating/);
  await page.reload();
  await page.getByRole("button", { name: "Show board" }).click();
  expect(await checked(page, "Integrated")).toBe("true"); // remembered
});

test("own room in the middle: the floating sidebar stays on the right, whichever tab is in view, however the window resizes", async ({ page }) => {
  await page.goto("/?fixture=sample&talking=0");
  await page.getByRole("button", { name: /^Ben's office/ }).dispatchEvent("dblclick"); // the middle of the bottom row
  await expect(page.getByRole("button", { name: /^Ben's office – you are here/ })).toBeVisible();
  await page.getByRole("button", { name: "Show board" }).click();
  await view(page, "Floating");
  for (const width of [1600, 1440, 1280, 1180, 1100, 1000, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const key of ["t", "b"]) {
      await page.keyboard.press(key);
      await expect(sidebar(page)).not.toHaveClass(/left/);
    }
  }
});

test("closed, the sidebar is a small toolbar inside the building at the corridor's end, with only what the own room has (#37)", async ({ page }) => {
  await page.goto("/?fixture=sample&talking=0");
  const plan = (await page.locator(".plan").boundingBox())!;
  const floor = (await page.locator(".floorplan").boundingBox())!;
  const corridor = (await page.locator(".floorplan .wrap-corridor").boundingBox())!;
  const rail = page.getByRole("navigation", { name: "Sidebar" });
  const box = (await rail.boundingBox())!;
  expect(plan.x + plan.width - (floor.x + floor.width)).toBeLessThan(8); // the rooms keep their width
  expect(box.x + box.width).toBeLessThanOrEqual(floor.x + floor.width + 1); // inside the building, at the corridor's end
  expect(box.x + box.width).toBeGreaterThan(floor.x + floor.width - 2);
  expect(Math.abs(box.y - corridor.y)).toBeLessThan(2);
  expect(Math.abs(box.height - corridor.height)).toBeLessThan(2);
  // what is in the corridor keeps its distance from the tabs
  const plant = (await page.locator(".floorplan .plant-corridor").boundingBox())!;
  expect(plant.x + plant.width).toBeLessThan(box.x - 8);
  await expect(rail.locator(".title")).toHaveCount(0); // icons only, the names in the tooltip
  await expect(rail.getByRole("button", { name: "Task board" })).toHaveAttribute("title", "Task board · key H");
  // open: the tabs line the whole wall, with their titles
  await page.keyboard.press("b");
  await expect(rail.locator(".title")).toHaveCount(3);
  expect((await rail.boundingBox())!.height).toBeGreaterThan(corridor.height * 2);
  await page.keyboard.press("b");
  // a room without a task board: no Tasks tab
  await page.goto("/?fixture=edge-cases&talking=0");
  const tabs = await page.getByRole("navigation", { name: "Sidebar" }).getByRole("button").evaluateAll((bs) => bs.map((b) => b.getAttribute("aria-label")));
  expect(tabs.length).toBeGreaterThan(0);
  expect(tabs.some((l) => l?.startsWith("Task board"))).toBe(false);
});
