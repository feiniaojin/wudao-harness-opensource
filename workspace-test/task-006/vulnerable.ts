import { readFileSync, writeFileSync } from "fs";
import { execSync } from "child_process";

export function readFile(path: string): string {
  return readFileSync(path, "utf-8");
}

export function runCommand(cmd: string): string {
  return execSync(cmd, { encoding: "utf-8" });
}

export function saveData(path: string, data: string): void {
  writeFileSync(path, data);
}
