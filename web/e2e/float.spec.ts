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
  const room = await box(page, /^Let's talk/);
  const panel = (await board(page).boundingBox())!;
  expect(panel.x).toBeGreaterThanOrEqual(room.x + room.width);
  const tabs = (await page.getByRole("navigation", { name: "Sidebar" }).boundingBox())!;
  expect(tabs.x).toBeGreaterThan(panel.x + panel.width); // the tabs at the outer wall, beyond the pane

  // own room at the bottom right: the board and its tabs move to the left
  await page.getByRole("button", { name: /^Clara's office/ }).dispatchEvent("dblclick");
  await expect(page.getByRole("button", { name: /^Clara's office – you are here/ })).toBeVisible();
  await expect(sidebar(page)).toHaveClass(/left/);
  await expect(board(page).getByRole("button", { name: "Hide board" })).toBeVisible();
  const leftTabs = (await page.getByRole("navigation", { name: "Sidebar" }).boundingBox())!;
  expect(leftTabs.x + leftTabs.width).toBeLessThan((await board(page).boundingBox())!.x);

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
