// M-Within/M-Remember P6 Plan6 T3 —— /journal 日记命令确定性验收（docs/
// superpowers/plans/2026-11-18-companion-surface-plan.md Task 3）。覆盖三层
// （沿 pulse-command / companion-wish-command 范式）：
//   · 纯决策面 —— parseJournalCommand（bare/序号/坏参）+ collectJournalEntries
//     （近 7 日窗、防御解析、稳定排序）+ formatJournalList（多条/空）+
//     formatJournalEntry（单条全文/越界序号）；
//   · runner 面 —— 真 store 集成（journal.jsonl 落行→列表/全文回执；文件缺省→
//     友好空回执；**只读零写入**——夹具前后无任何新行、源码钉面无 append 调用）；
//   · 注册源码钉 —— repl-commands.ts 解析块 / repl.ts 联合+分发块 / slash-commands.ts
//     菜单条目 / plugin-loaders 内建名册 / agent-driver driver 臂（store-only 与
//     /wish 同款真 runner——driver 有 workspaceRoot 即可读，无 runtime 依赖）。
// 时钟字面量注入；夹具只写 tmpdir（never-delete 红线）。
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createCompanionStore, type CompanionJournalRow } from "@wudao-org/companion-wiring/store";
import {
  parseJournalCommand,
  collectJournalEntries,
  formatJournalList,
  formatJournalEntry,
  runJournalCommand,
  JOURNAL_LIST_WINDOW_DAYS,
} from "../src/commands/journal.js";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "mwithin-p6-t3-journal-cmd-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {});
});

const NOW = Date.UTC(2026, 10, 18, 10, 0, 0); // 2026-11-18T10:00:00Z（固定钟）
const DAY = 86_400_000;

/** 夹具行（dayUtc 字面量锚——测试窗判定与本地时区无关）。 */
const row = (dayUtc: string, topic: string, merged: number, headline: string, importance: number): CompanionJournalRow => ({
  dayUtc,
  topic,
  merged,
  headline,
  importance,
});

const EMPTY_RECEIPT = "它还没有日记——安静时段过后第一次整理会写下第一篇。";

describe("M-Within/M-Remember Plan6 T3 — 纯决策面：parseJournalCommand", () => {
  it("bare（空/纯空白）→ list", () => {
    expect(parseJournalCommand("")).toEqual({ kind: "list" });
    expect(parseJournalCommand("   ")).toEqual({ kind: "list" });
  });

  it("正整数序号 → entry（1 基；两侧空白容忍）", () => {
    expect(parseJournalCommand("1")).toEqual({ kind: "entry", n: 1 });
    expect(parseJournalCommand(" 7 ")).toEqual({ kind: "entry", n: 7 });
  });

  it("坏参 → usage（0/负数/小数/非数字/多词——1 基序号无 0，多词不是本命令语法）", () => {
    for (const bad of ["0", "-1", "1.5", "abc", "2 3"]) {
      const parsed = parseJournalCommand(bad);
      expect(parsed.kind).toBe("usage");
      expect((parsed as { message: string }).message).toContain("用法：/journal");
    }
  });
});

describe("M-Within/M-Remember Plan6 T3 — 纯决策面：collectJournalEntries（窗/防御/排序）", () => {
  it("近 7 日窗：当日与前 6 日在场；第 7 日前剔除（dayUtc 字符串序=日历序）", () => {
    const rows = [
      row("2026-11-12", "旧窗边", 1, "第 7 日前——剔", 0.5), // today-6=11-12 → 场内
      row("2026-11-11", "更旧", 1, "第 8 日——剔", 0.5), // today-7 → 剔
      row("2026-11-18", "今日", 3, "今天整理的", 0.8),
      row("2026-11-15", "周中", 2, "周中整理的", 0.6),
    ];
    const got = collectJournalEntries(rows, NOW);
    expect(got.map((r) => r.dayUtc)).toEqual(["2026-11-18", "2026-11-15", "2026-11-12"]);
  });

  it("稳定排序：新日在前；同日内落盘序保留（夜间蒸馏已按重要度定序——命令面不再改写）", () => {
    const rows = [
      row("2026-11-16", "b 主题", 2, "同日第二行（重要度较低但先落盘）", 0.4),
      row("2026-11-16", "a 主题", 3, "同日第一行", 0.7),
      row("2026-11-17", "昨日", 1, "昨日的", 0.5),
    ];
    const got = collectJournalEntries(rows, NOW);
    expect(got.map((r) => r.topic)).toEqual(["昨日", "b 主题", "a 主题"]);
  });

  it("防御解析：字段缺失/类型不合的行跳过不炸（磁盘行/手工行的诚实收窄）", () => {
    const rows = [
      { dayUtc: "2026-11-18" }, // 缺字段
      { dayUtc: 20261118, topic: "数字日", merged: 1, headline: "x", importance: 0.5 }, // 类型不合
      { dayUtc: "2026-11-18", topic: "NaN 计数", merged: Number.NaN, headline: "x", importance: 0.5 },
      row("2026-11-18", "好行", 2, "只有这行在场", 0.6),
    ] as unknown as CompanionJournalRow[];
    const got = collectJournalEntries(rows, NOW);
    expect(got).toHaveLength(1);
    expect(got[0]!.topic).toBe("好行");
  });

  it("窗宽常量 = 7（计划钦定近 7 日）", () => {
    expect(JOURNAL_LIST_WINDOW_DAYS).toBe(7);
  });
});

describe("M-Within/M-Remember Plan6 T3 — 纯决策面：formatJournalList / formatJournalEntry", () => {
  const entries = [
    row("2026-11-18", "任务红线", 3, "今天两次任务被红线拦下——它在日记里记下了这个模式。", 0.8),
    row("2026-11-16", "纠正回退", 1, "用户回退了一次大改动。", 0.45),
  ];

  it("列表：四列（日期/主题/合并数/重要度）+ 序号 + 全文指引", () => {
    const text = formatJournalList(entries);
    expect(text.split("\n")).toEqual([
      "📔 近 7 日日记（2 篇）：",
      "  1. 2026-11-18 · 任务红线 · 合并 3 条 · 重要度 0.80",
      "  2. 2026-11-16 · 纠正回退 · 合并 1 条 · 重要度 0.45",
      "看某篇全文：/journal <序号>",
    ]);
  });

  it("空列表 → 计划钦定友好提示（原文钉）", () => {
    expect(formatJournalList([])).toBe(EMPTY_RECEIPT);
  });

  it("单条全文：headline 是主行 + 日期/主题/合并/重要度行", () => {
    const text = formatJournalEntry(entries, 1);
    expect(text.split("\n")).toEqual([
      "📔 日记 2026-11-18 · 任务红线",
      "  合并 3 条 · 重要度 0.80",
      "  今天两次任务被红线拦下——它在日记里记下了这个模式。",
    ]);
  });

  it("越界序号（>总数 / 越过空列表）→ 友好回执，不炸", () => {
    expect(formatJournalEntry(entries, 3)).toBe("没有第 3 篇——近 7 日共 2 篇（/journal 看列表）。");
    expect(formatJournalEntry([], 1)).toBe(EMPTY_RECEIPT);
  });
});

describe("M-Within/M-Remember Plan6 T3 — runner 面：runJournalCommand（真 store 集成）", () => {
  it("bare：journal.jsonl 近 7 日行 → 列表回执（夜间跨日多行都渲染）", async () => {
    const store = createCompanionStore(root);
    await store.journal.append(row("2026-11-18", "任务红线", 3, "headline-A", 0.8));
    await store.journal.append(row("2026-11-17", "纠正回退", 2, "headline-B", 0.5));
    await store.journal.append(row("2026-11-01", "远旧", 1, "headline-旧", 0.9)); // 窗外
    const text = await runJournalCommand({ store, args: "", nowMs: NOW });
    expect(text).toContain("近 7 日日记（2 篇）");
    expect(text).toContain("1. 2026-11-18 · 任务红线 · 合并 3 条 · 重要度 0.80");
    expect(text).toContain("2. 2026-11-17 · 纠正回退 · 合并 2 条 · 重要度 0.50");
    expect(text).not.toContain("远旧");
  });

  it("序号：第 n 篇全文（headline 主行；列表序=展示序）", async () => {
    const store = createCompanionStore(root);
    await store.journal.append(row("2026-11-18", "任务红线", 3, "headline-A", 0.8));
    await store.journal.append(row("2026-11-17", "纠正回退", 2, "headline-B", 0.5));
    const text = await runJournalCommand({ store, args: "2", nowMs: NOW });
    expect(text).toContain("📔 日记 2026-11-17 · 纠正回退");
    expect(text).toContain("headline-B");
    expect(text).not.toContain("任务红线");
  });

  it("空（journal.jsonl 尚不存在）→ 友好提示，且**不创建任何文件**（零写入）", async () => {
    const store = createCompanionStore(root);
    expect(await runJournalCommand({ store, args: "", nowMs: NOW })).toBe(EMPTY_RECEIPT);
    const after = await readFile(join(root, ".wudao", "companion"), "utf8").catch(
      (err) => (err as NodeJS.ErrnoException).code,
    );
    expect(after).toBe("ENOENT"); // 连 .wudao/companion 目录都没被创建
  });

  it("坏参 → usage 回执（usage 路径不读盘）", async () => {
    const store = createCompanionStore(root);
    const text = await runJournalCommand({ store, args: "abc", nowMs: NOW });
    expect(text).toContain("用法：/journal");
  });

  it("只读零写入：夹具行在场时跑完两态，journal.jsonl 字节不变", async () => {
    const dir = join(root, ".wudao", "companion");
    const { mkdir } = await import("node:fs/promises");
    await mkdir(dir, { recursive: true });
    const bytes = `${JSON.stringify(row("2026-11-18", "任务红线", 3, "headline-A", 0.8))}\n`;
    await writeFile(join(dir, "journal.jsonl"), bytes, "utf8");
    const store = createCompanionStore(root);
    await runJournalCommand({ store, args: "", nowMs: NOW });
    await runJournalCommand({ store, args: "1", nowMs: NOW });
    await runJournalCommand({ store, args: "9", nowMs: NOW });
    expect(await readFile(join(dir, "journal.jsonl"), "utf8")).toBe(bytes);
  });
});

describe("M-Within/M-Remember Plan6 T3 — 命令注册源码钉（repl-commands/repl/slash-commands/plugin-loaders/agent-driver）", () => {
  const read = (rel: string): string =>
    readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

  it("repl-commands.ts：/journal 解析块（prefix-neighbor 纪律）", () => {
    const src = read("../../engine/src/services/repl-commands.ts");
    expect(src).toContain(`if (trimmed === "/journal" || trimmed.startsWith("/journal ")) {`);
    expect(src).toContain(`return { kind: "journal", args: trimmed.slice("/journal".length).trim() };`);
  });

  it("repl.ts：ReplCommand 联合含 journal 态 + 主循环分发块（store 注入同 /wish）", () => {
    const src = read("../src/repl.ts");
    expect(read("../../engine/src/protocol/repl-command.ts")).toContain(`| { kind: "journal"; args: string }`); // P4：联合单源迁 engine/protocol
    expect(src).toContain(`if (cmd.kind === "journal") {`);
    expect(src).toContain("runJournalCommand({ store: companionEventsStore");
  });

  it("slash-commands.ts：内置菜单条目（名字/描述/args 模板）", () => {
    const src = read("../../engine/src/services/slash-commands.ts");
    expect(src).toContain(`{ name: "journal",`);
    expect(src).toContain("近 7 日");
  });

  it("plugin-loaders.ts：内建名册含 journal（插件不得遮蔽，防御纵深）", () => {
    const src = read("../../engine/src/services/plugin-loaders.ts");
    expect(src).toMatch(/BUILTIN_COMMAND_NAMES[^=]*=.*"wish", "pulse", "journal"\]/);
  });

  it("agent-driver.ts：driver 通道 journal 臂 = 同款真 runner（store-only 无 runtime 依赖——/wish 范式）", () => {
    const src = read("../../engine/src/driver/agent-driver.ts");
    expect(src).toContain(`case "journal":`); // P3 外提后无块括号；P4 迁包随注
    expect(read("../../engine/src/driver/lanes.ts")).toContain("runJournalCommand({"); // P3 外提 driver/lanes；P4 迁包随注
  });

  it("只读纪律：commands/journal.ts 零写入零 tick（不 append、不 rewrite、不 tick）", () => {
    const src = read("../../engine/src/commands/journal.ts");
    expect(src).not.toMatch(/\.append\(/);
    expect(src).not.toMatch(/\.rewrite\(/);
    expect(src).not.toMatch(/\.tick\(/);
    expect(src).toContain("journal.list");
  });
});
