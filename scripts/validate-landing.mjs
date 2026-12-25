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
    // Entrance animations move the title. Let them finish before measuring.
    const settle = () => hero.evaluate(node => Promise.all([...node.children].flatMap(child => child.getAnimations()).map(animation => animation.finished)));
    await settle();
    const title = await hero.locator("h1").boundingBox();
    const reading = hero.locator(".reading");
    const move = x => page.mouse.move(x, bounds.y + bounds.height / 2);
    const active = () => reading.evaluate(node => node.classList.contains("active"));
    await move(16);
    if (mobile) assert(!await active());
    else await page.waitForSelector(".reading.active", { state: "attached" });
    if (!mobile) {
      const canvas = hero.locator(".hero-chart canvas");
      const chart = await canvas.boundingBox();
      const line = () => canvas.evaluate(node => node.toDataURL());
      const start = await line();
      for (const x of [60, 230, 1210, 1390]) {
        await move(x);
        await page.waitForTimeout(1500);
        assert(await active());
        const marker = await reading.locator(".marker").boundingBox();
        const center = { x: marker.x + marker.width / 2, y: marker.y + marker.height / 2 };
        assert(Math.abs(center.x - x) <= 29, `marker ${center.x} is not the nearest day to ${x}`);
        assert(center.y > chart.y && center.y < chart.y + chart.height);
        // The marker sits on the drawn line.
        const alpha = await canvas.evaluate((node, [left, top]) => {
          const scale = node.width / node.clientWidth;
          return node.getContext("2d").getImageData(left * scale, top * scale, 1, 1).data[3];
        }, [center.x - chart.x, center.y - chart.y]);
        assert(alpha > 200, `marker is off the line (${alpha})`);
        const [, day, price] = (await reading.innerText()).match(/^(\d+) dez · Saldo\s+R\$\s([\d.]+),00$/);
        const y = await hero.locator(".balance").evaluate((node, left) => [...node.points].find(point => point.x === left).y, day * 56);
        assert.equal(Number(price.replace(".", "")), (540 - y) * 20);
      }
      assert.notEqual(await line(), start);
      await move(width / 2);
      await page.waitForSelector(".reading:not(.active)", { state: "attached" });
      await move(16);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.waitForSelector(".reading:not(.active)", { state: "attached" });
      assert(await hero.locator(".hero-chart svg").isVisible());
      assert(await canvas.isHidden());
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await settle();
    }
    assert.deepEqual(await hero.locator("h1").boundingBox(), title);
    if (mobile) assert(await hero.locator(".hero-chart svg").isVisible());
    await page.mouse.move(10, 10);
    await page.waitForSelector(".reading:not(.active)", { state: "attached" });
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
