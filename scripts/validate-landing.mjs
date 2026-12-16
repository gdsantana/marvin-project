import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const { chromium } = createRequire(resolve(process.env.PLAYWRIGHT_MODULE))("playwright");
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE });
try {
  for (const width of [390, 1440]) {
    const mobile = width === 390;
    const page = await browser.newPage({
      viewport: { width, height: 900 },
      reducedMotion: mobile ? "reduce" : "no-preference",
    });
    await page.clock.install();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(new URL("../apps/landing/index.html", import.meta.url).href);
    const hero = page.locator(".hero");
    const bounds = await hero.boundingBox();
    const title = await hero.locator("h1").boundingBox();
    const reading = hero.locator(".reading");
    const move = x => page.mouse.move(x, bounds.y + bounds.height / 2);
    const active = () => reading.evaluate(node => node.classList.contains("active"));
    await move(16);
    assert.equal(await active(), !mobile);
    if (!mobile) {
      const chart = await hero.locator(".hero-chart svg").boundingBox();
      for (const [x, y, price] of [[55, 278, "5.240,00"], [279, 214, "6.520,00"], [1175, 227, "6.260,00"], [1399, 109, "8.620,00"]]) {
        await move(x);
        const marker = await reading.locator(".marker").boundingBox();
        assert(Math.abs(marker.x + marker.width / 2 - x) < 1);
        assert(Math.abs(marker.y + marker.height / 2 - chart.y - chart.height * y / 540) < 1);
        assert((await reading.innerText()).includes(price));
      }
      await move(width / 2);
      assert(!await active());
      await move(16);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.waitForSelector(".reading:not(.active)", { state: "attached" });
      await page.emulateMedia({ reducedMotion: "no-preference" });
    }
    assert.deepEqual(await hero.locator("h1").boundingBox(), title);
    await page.mouse.move(10, 10);
    assert(!await active());
    const screens = page.locator("[data-screen]");
    assert.equal(await screens.count(), 7);
    for (let index = 0; index < 7; index++) {
      if (mobile) await page.locator(".picker select").selectOption({ index });
      else await screens.nth(index).click();
      const screen = screens.nth(index);
      assert.equal(await screen.getAttribute("aria-pressed"), "true");
      const key = await screen.getAttribute("data-screen");
      const src = await page.locator(".preview img").evaluate(async img => {
        await img.decode();
        return img.currentSrc;
      });
      assert(src.endsWith('/' + key + (mobile ? "-mobile.webp" : ".webp")));
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    await page.locator(".preview").press("Enter");
    const image = await page.locator("dialog img").boundingBox();
    assert(Math.abs(image.width / image.height - (mobile ? 390 / 844 : 1360 / 760)) < 0.001);
    await page.keyboard.press("Escape");
    assert(await page.locator(".preview:focus").isVisible());
    const chat = page.locator(".chat");
    await chat.scrollIntoViewIfNeeded();
    assert.deepEqual(await chat.locator(".channels span").allInnerTexts(), ["geral", "homelab", "finanças"]);
    assert.equal(await chat.locator(".channels [aria-current]").innerText(), "finanças");
    assert.equal(await chat.locator('img.avatar[src$="hermesagent.svg"]').count(), 2);
    if (mobile) assert(await page.locator("#replay").isHidden());
    else await page.getByRole("button", { name: "Mostrar tudo" }).click({ timeout: 3000 });
    const flow = page.locator(".flow");
    await flow.scrollIntoViewIfNeeded();
    await flow.locator("img").evaluateAll(images => Promise.all(images.map(img => img.decode())));
    const angles = () => flow.locator(".cube").evaluateAll(cubes => cubes.map(cube => cube.style.getPropertyValue("--turn")));
    await page.clock.fastForward(4500);
    assert.equal(await page.locator("#rotation").count(), 0);
    if (mobile) {
      assert.deepEqual(await angles(), ["", ""]);
      assert.equal(await flow.locator(".cube span:visible").count(), 8);
    } else {
      assert.deepEqual(await angles(), ["90deg", "90deg"]);
      const faces = flow.locator(".cube span");
      await faces.evaluateAll(items => items.forEach(item => item.getAnimations().forEach(animation => animation.finish())));
      assert.deepEqual(await faces.evaluateAll(items => items.filter(item => getComputedStyle(item).opacity === "1").map(item => item.textContent)), ["Telegram", "Claude"]);
      await page.clock.fastForward(4500);
      assert.deepEqual(await angles(), ["180deg", "180deg"]);
    }
    await page.locator("#show-entry").click();
    assert.equal(await page.locator('[aria-pressed="true"]').getAttribute("data-screen"), "entries");
    assert.deepEqual(errors, []);
    await page.close();
  }
} finally {
  await browser.close();
}
