import { cpSync, mkdirSync, renameSync } from "node:fs";

// Next cleans .next on every build. Only ship the export and public landing assets.
mkdirSync(".next/site");
renameSync("out", ".next/site/demo");
for (const name of ["index.html", "404.html", "style.css", "script.js", "assets", "geist.woff2", "favicon.svg", "marvin.webp"]) {
  cpSync("../../landing/" + name, ".next/site/" + name, { recursive: true });
}
