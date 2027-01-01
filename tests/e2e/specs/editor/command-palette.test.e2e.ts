import { test, expect } from "@playwright/test";
import { loginRobust, createBlankProject } from "../../helpers/auth";
import { USER } from "../../fixtures/credentials";
import { killProject } from "../../parity/harness";

test.describe.configure({ mode: "serial" });

test("command palette shortcuts initialize and focus the query", async ({
  page,
}) => {
  let projectId: string | undefined;
  try {
    await page.addInitScript(() => {
      const cache = window.metaAttributesCache || new Map();
      cache.set("ol-splitTestVariants", {
        "command-palette": "enabled",
      });
      window.metaAttributesCache = cache;
    });
    await loginRobust(page, USER.email, USER.password);
    projectId = await createBlankProject(page);
    await page.goto(`/project/${projectId}`, { waitUntil: "load" });
    await expect(page.locator(".cm-editor").first()).toBeVisible({
      timeout: 90_000,
    });

    const input = page.locator('.command-palette input[type="text"]');
    await page.keyboard.press("Control+Shift+P");
    await expect(input).toBeVisible({ timeout: 30_000 });
    await expect(input).toHaveValue(">");
    await expect(input).toBeFocused();
    expect(
      await input.evaluate((element: HTMLInputElement) => ({
        start: element.selectionStart,
        end: element.selectionEnd,
        length: element.value.length,
      })),
    ).toEqual({ start: 1, end: 1, length: 1 });

    await page.keyboard.press("Escape");
    await expect(input).not.toBeVisible();
    await page.keyboard.press("Control+P");
    await expect(input).toBeVisible({ timeout: 30_000 });
    await expect(input).toHaveValue("");
    await expect(input).toBeFocused();
    expect(
      await input.evaluate((element: HTMLInputElement) => ({
        start: element.selectionStart,
        end: element.selectionEnd,
      })),
    ).toEqual({ start: 0, end: 0 });
  } finally {
    if (projectId) await killProject(page, projectId).catch(() => {});
  }
});
