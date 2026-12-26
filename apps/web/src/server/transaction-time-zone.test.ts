import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";

test("dates and times on screen name their time zone, since the server also renders them", async () => {
  const folder = new URL("../components/", import.meta.url);
  for (const name of (await readdir(folder)).filter(file => /\.tsx?$/.test(file))) {
    const source = await readFile(new URL(name, folder), "utf8");
    for (const [call] of source.matchAll(/new Intl\.DateTimeFormat\([^)]*\)|new Date\([^)]*\)\.toLocale\w*String\([^)]*\)/g)) assert.match(call, /timeZone/, `${name}: ${call}`);
  }
});
