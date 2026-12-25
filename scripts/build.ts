import { copyFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const vendorDir = path.join(root, "node_modules", "basecoat-css", "dist");
const outDir = path.join(root, "public", "vendor", "basecoat");

const assets = [
  {
    label: "Basecoat CSS",
    from: path.join(vendorDir, "basecoat.cdn.min.css"),
    to: path.join(outDir, "basecoat.css"),
  },
  {
    label: "Basecoat JS",
    from: path.join(vendorDir, "js", "all.min.js"),
    to: path.join(outDir, "all.min.js"),
  },
];

const missing = assets.filter((asset) => !existsSync(asset.from));
if (missing.length > 0) {
  for (const asset of missing) {
    console.error(`Missing ${asset.label} source: ${asset.from}`);
  }
  console.error("Run `bun install` before `bun run build`.");
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });
for (const asset of assets) {
  copyFileSync(asset.from, asset.to);
  const { size } = statSync(asset.to);
  const relative = path.relative(root, asset.to);
  console.log(`copied ${asset.label} -> ${relative} (${size} bytes)`);
}
console.log(`Basecoat assets ready in ${path.relative(root, outDir)}/`);
