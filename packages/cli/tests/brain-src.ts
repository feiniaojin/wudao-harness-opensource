// 2026-12-03 大脑私有化：接线族已迁到仓外私有仓（@wudao-org/companion-wiring）。
// 源码钉测试改走本助手：从包解析入口（dist/index.js）反推包根，再读私有仓的
// src——不假设仓内路径，也不把私有仓路径写死进公开测试。
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { readFileSync } from "node:fs";

const req = createRequire(import.meta.url);

export function brainPkgRoot(): string {
  const pkgJson = req.resolve("@wudao-org/companion-wiring/package.json");
  return dirname(pkgJson);
}

export function brainSrcPath(rel: string): string {
  return join(brainPkgRoot(), "src", rel);
}

export function readBrainSrc(rel: string): string {
  return readFileSync(brainSrcPath(rel), "utf8");
}
