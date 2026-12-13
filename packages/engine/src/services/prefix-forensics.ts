// 前缀账本 L3 — 法证落盘（spec §1.3 / §2-2）。未声明 diverged 时把 canonical
// body 对写进 `.wudao/debug/<session>/prefix/<seq>.json`（含两侧 + 指针 +
// 声明状态），保留最近 8 对（与账本内存保留同帽）。会话级 scratch：`.wudao/`
// 天然不入 git，可丢——账本本体仍在内存。观察者纪律：任何写失败静默吞
// （返回 undefined），绝不影响模型调用与通知面。
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { RetainedPrefixPair } from "@wudao-org/core";

/** 落盘保留对数（spec：保留最近 8 对；与 PREFIX_RETAINED_PAIRS 同帽）。 */
export const PREFIX_FORENSIC_KEEP = 8;

function safeParse(canonical: string): unknown {
  try {
    return JSON.parse(canonical);
  } catch {
    return { unparsable: canonical.slice(0, 200) };
  }
}

function seqOf(file: string): number {
  const m = /^(\d+)\.json$/.exec(file);
  return m === null ? -1 : Number(m[1]);
}

/**
 * Spill one retained (undeclared-diverged) pair. Fire-and-forget semantics:
 * resolves to the written path on success, undefined on any failure. Prunes
 * the session's prefix dir to the newest PREFIX_FORENSIC_KEEP files.
 */
export async function spillPrefixForensic(
  workspaceRoot: string,
  sessionId: string,
  pair: RetainedPrefixPair,
): Promise<string | undefined> {
  try {
    const dir = join(workspaceRoot, ".wudao", "debug", sessionId, "prefix");
    await mkdir(dir, { recursive: true });
    const doc = {
      seq: pair.callSeq,
      at: pair.at,
      streamKey: pair.streamKey,
      pointer: pair.pointer,
      declaredCauses: pair.declaredCauses,
      prev: safeParse(pair.prev),
      curr: safeParse(pair.curr),
    };
    const path = join(dir, `${pair.callSeq}.json`);
    await writeFile(path, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
    // 只保留最近 PREFIX_FORENSIC_KEEP 对（按 seq 新旧；孤儿/异名文件不动）。
    const files = (await readdir(dir)).filter((f) => seqOf(f) >= 0).sort((a, b) => seqOf(a) - seqOf(b));
    for (const stale of files.slice(0, Math.max(0, files.length - PREFIX_FORENSIC_KEEP))) {
      await rm(join(dir, stale), { force: true });
    }
    return path;
  } catch {
    return undefined; // 观察者纪律：法证失败绝不打扰主流程。
  }
}

/** 读回一个法证对（测试/诊断面；缺失或损坏 → undefined）。 */
export async function readPrefixForensic(
  workspaceRoot: string,
  sessionId: string,
  seq: number,
): Promise<unknown> {
  try {
    return JSON.parse(
      await readFile(join(workspaceRoot, ".wudao", "debug", sessionId, "prefix", `${seq}.json`), "utf8"),
    );
  } catch {
    return undefined;
  }
}
