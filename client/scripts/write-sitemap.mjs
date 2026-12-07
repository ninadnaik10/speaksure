#!/usr/bin/env node
/**
 * Write public/sitemap.xml with a real git lastmod for the client source.
 * Omits lastmod if git is unavailable rather than inventing a timestamp.
 */
import { execSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const paths = [
  "/",
  "/login",
  "/signup",
  "/interview",
  "/interview-result",
];

let lastmod = "";
try {
  lastmod = execSync("git log -1 --format=%cI -- .", {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    encoding: "utf8",
  }).trim();
} catch {
  lastmod = "";
}

const urls = paths
  .map((path) => {
    const loc = `https://speaksure.ninadnaik.me${path === "/" ? "/" : path}`;
    // Only the homepage has its own content timestamp. Stamping every SPA
    // route with the same commit time is noise, so the others omit lastmod.
    const stamp = path === "/" && lastmod ? `\n    <lastmod>${lastmod}</lastmod>` : "";
    return `  <url>\n    <loc>${loc}</loc>${stamp}\n  </url>`;
  })
  .join("\n");

const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>
`;

writeFileSync(new URL("../public/sitemap.xml", import.meta.url), xml);
console.log(lastmod ? `sitemap lastmod ${lastmod}` : "sitemap written without lastmod");
