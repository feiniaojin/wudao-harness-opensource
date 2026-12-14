// 调研 139 A2（hermes #166271 同形修复）——deny/settings 读取 fail-closed。
// 钉的语义：一个「可能声明了 deny 规则」的 settings 层读不出/解析坏时，
// 丢失的 deny 名单绝不能读成空名单——权限判定收到显式 degraded 信号，
// 非只读命令一律 ask（绝不 auto 放行），错误指路坏文件路径；文件修复后
// 经 watcher 热重载自动恢复（不粘死）。显示面消费方（loadLayeredSettings
// 的 warnings/effective、readGlobalSettingsSync）对坏文件的既有降级行为
// 逐字节不变。
import { describe, it, expect, afterEach } from "vitest";
import { mkdtemp, mkdir, rm, writeFile, utimes, chmod } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decideRichPermission,
  loadPermissionSettings,
  loadPermissionTiers,
  createPermissionSettingsWatcher,
  immuneAskCeiling,
} from "../src/permission.js";
import { loadLayeredSettings, readGlobalSettingsSync } from "../src/settings-layer.js";

const GLOBAL_ENV_KEY = "WUDAO_GLOBAL_HOME";

let savedEnv: string | undefined;
function setGlobalHome(path: string): void {
  savedEnv = process.env[GLOBAL_ENV_KEY];
  process.env[GLOBAL_ENV_KEY] = path;
}
function clearGlobalHome(): void {
  if (savedEnv === undefined) delete process.env[GLOBAL_ENV_KEY];
  else process.env[GLOBAL_ENV_KEY] = savedEnv;
}

async function tmpProject(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "wudao-a2-proj-"));
  await mkdir(join(dir, ".wudao"), { recursive: true });
  return dir;
}

async function tmpGlobal(): Promise<string> {
  return mkdtemp(join(tmpdir(), "wudao-a2-glob-"));
}

/** 曾声明过 deny 的坏 JSON（截断在 deny 名单中间——raw 文本里 deny 键在场）。 */
const CORRUPT_WITH_DENY = `{
  "permissions": {
    "deny": [
      "shell:rm -rf"
`;
/** 坏 JSON 但内容不含任何 deny 形状的键——hermes 裁定：这种文件保持可用。 */
const CORRUPT_WITHOUT_DENY = `{
  "display": {
    "skin": "default"
`;
const GOOD_WITH_DENY = {
  permissions: {
    deny: ["shell:rm -rf"],
    allow: [],
    ask: [],
  },
};

afterEach(() => {
  clearGlobalHome();
});

describe("调研 139 A2 — deny/settings 读取 fail-closed", () => {
  it("漏洞复现（修后转绿）：坏 JSON 的全局层曾声明 deny rm -rf，auto 档命中命令不得放行", async () => {
    const global = await tmpGlobal();
    const project = await tmpProject();
    setGlobalHome(global);
    await writeFile(join(global, "settings.json"), CORRUPT_WITH_DENY, "utf8");
    const settings = await loadPermissionSettings(project);
    // deny 名单本身确实蒸发了（tier 整层掉落）——这正是漏洞的输入形态。
    expect(settings.deny).toEqual([]);
    const decision = decideRichPermission({
      mode: "auto",
      toolName: "shell",
      input: { command: "rm -rf /tmp/important" },
      settings,
    });
    // 修复前：auto 档一路落到 mode 默认 → allow（deny 面失守）。修复后：ask。
    expect(decision).toBe("ask");
    await rm(global, { recursive: true, force: true });
    await rm(project, { recursive: true, force: true });
  });

  it("degraded 态非命中命令 → ask 而非 auto 放行", async () => {
    const global = await tmpGlobal();
    const project = await tmpProject();
    setGlobalHome(global);
    await writeFile(join(global, "settings.json"), CORRUPT_WITH_DENY, "utf8");
    const settings = await loadPermissionSettings(project);
    expect(
      decideRichPermission({ mode: "auto", toolName: "shell", input: { command: "cargo build --release" }, settings }),
    ).toBe("ask");
    await rm(global, { recursive: true, force: true });
    await rm(project, { recursive: true, force: true });
  });

  it("degraded 信号指路坏文件路径（全局层）", async () => {
    const global = await tmpGlobal();
    const project = await tmpProject();
    setGlobalHome(global);
    const brokenPath = join(global, "settings.json");
    await writeFile(brokenPath, CORRUPT_WITH_DENY, "utf8");
    const tiers = await loadPermissionTiers(project);
    expect(tiers.degraded.length).toBe(1);
    expect(tiers.degraded[0]?.path).toBe(brokenPath);
    expect(tiers.degraded[0]?.message).toContain(brokenPath);
    await rm(global, { recursive: true, force: true });
    await rm(project, { recursive: true, force: true });
  });

  it("项目层坏读同样 degraded（tier 标注 project）", async () => {
    const global = await tmpGlobal();
    const project = await tmpProject();
    setGlobalHome(global);
    await writeFile(join(project, ".wudao", "settings.json"), CORRUPT_WITH_DENY, "utf8");
    const tiers = await loadPermissionTiers(project);
    expect(tiers.degraded.map((d) => d.tier)).toEqual(["project"]);
    expect(
      decideRichPermission({ mode: "auto", toolName: "shell", input: { command: "rm -rf x" }, settings: (await loadPermissionSettings(project)) }),
    ).toBe("ask");
    await rm(global, { recursive: true, force: true });
    await rm(project, { recursive: true, force: true });
  });

  it("只读命令 degraded 态不受影响（read 工具照常放行）", async () => {
    const global = await tmpGlobal();
    const project = await tmpProject();
    setGlobalHome(global);
    await writeFile(join(global, "settings.json"), CORRUPT_WITH_DENY, "utf8");
    const settings = await loadPermissionSettings(project);
    expect(
      decideRichPermission({ mode: "workspace", toolName: "read_file", input: { path: join(project, "a.txt") }, settings }),
    ).toEqual({ behavior: "allow" });
    // 只读 shell（safeWorkspaceCommand 类）同不受影响——agent 还能读/修坏文件。
    expect(
      decideRichPermission({ mode: "workspace", toolName: "shell", input: { command: "cat .wudao/settings.json" }, settings }),
    ).toEqual({ behavior: "allow" });
    await rm(global, { recursive: true, force: true });
    await rm(project, { recursive: true, force: true });
  });

  it("文件修复后经 watcher 自动恢复：ask → settings deny 硬拒（不粘死）", async () => {
    const global = await tmpGlobal();
    const project = await tmpProject();
    setGlobalHome(global);
    await writeFile(join(global, "settings.json"), CORRUPT_WITH_DENY, "utf8");
    const watcher = createPermissionSettingsWatcher(project, () => {}, { revalidateMs: 0 });
    const broken = await watcher.get();
    expect(
      decideRichPermission({ mode: "auto", toolName: "shell", input: { command: "rm -rf /tmp/x" }, settings: broken }),
    ).toBe("ask");
    // 修复文件（写入完整 deny 名单；mtime 显式后移，规避同毫秒 stat 抖动）。
    const goodPath = join(global, "settings.json");
    await writeFile(goodPath, `${JSON.stringify(GOOD_WITH_DENY, null, 2)}\n`, "utf8");
    const later = new Date(Date.now() + 10_000);
    await utimes(goodPath, later, later);
    const healed = await watcher.get();
    expect(healed.deny).toEqual(["shell:rm -rf"]);
    expect(healed.degraded).toBeUndefined();
    expect(
      decideRichPermission({ mode: "auto", toolName: "shell", input: { command: "rm -rf /tmp/x" }, settings: healed }),
    ).toEqual({ behavior: "deny", reason: 'settings deny rule "shell:rm -rf"' });
    await rm(global, { recursive: true, force: true });
    await rm(project, { recursive: true, force: true });
  });

  it("坏 JSON 但不含 deny 形状的键 → 不 degraded（hermes：不能声明规则者保持可用）", async () => {
    const global = await tmpGlobal();
    const project = await tmpProject();
    setGlobalHome(global);
    await writeFile(join(global, "settings.json"), CORRUPT_WITHOUT_DENY, "utf8");
    const settings = await loadPermissionSettings(project);
    expect(settings.degraded).toBeUndefined();
    expect(
      decideRichPermission({ mode: "auto", toolName: "shell", input: { command: "cargo build" }, settings }),
    ).toEqual({ behavior: "allow" });
    await rm(global, { recursive: true, force: true });
    await rm(project, { recursive: true, force: true });
  });

  it("NUL 字节（UTF-16/二进制写坏）→ 无法排除 deny 声明 → degraded", async () => {
    const global = await tmpGlobal();
    const project = await tmpProject();
    setGlobalHome(global);
    // "deny" 的 UTF-16LE 拼写：d\0e\0n\0y\0 ——Node 按 utf8 读出 NUL 存活。
    await writeFile(join(global, "settings.json"), `{"permissions": {"d\0e\0n\0y\0": ["shell:rm -rf"]}}`, "utf8");
    const settings = await loadPermissionSettings(project);
    expect(settings.degraded?.length).toBe(1);
    expect(
      decideRichPermission({ mode: "auto", toolName: "shell", input: { command: "rm -rf x" }, settings }),
    ).toBe("ask");
    await rm(global, { recursive: true, force: true });
    await rm(project, { recursive: true, force: true });
  });

  it("文件在场但读不出（EACCES）→ degraded（root 下跳过——root 无视模式位）", async () => {
    if (process.getuid?.() === 0) return;
    const global = await tmpGlobal();
    const project = await tmpProject();
    setGlobalHome(global);
    const brokenPath = join(global, "settings.json");
    await writeFile(brokenPath, `${JSON.stringify(GOOD_WITH_DENY)}\n`, "utf8");
    await chmod(brokenPath, 0o000);
    try {
      const settings = await loadPermissionSettings(project);
      expect(settings.degraded?.length).toBe(1);
      expect(
        decideRichPermission({ mode: "auto", toolName: "shell", input: { command: "rm -rf x" }, settings }),
      ).toBe("ask");
    } finally {
      await chmod(brokenPath, 0o600).catch(() => {});
      await rm(global, { recursive: true, force: true });
      await rm(project, { recursive: true, force: true });
    }
  });

  it("degraded 态压过 session `a` 与 settings allow（文件被改坏＝规则可能已变）", async () => {
    const global = await tmpGlobal();
    const project = await tmpProject();
    setGlobalHome(global);
    await writeFile(join(global, "settings.json"), CORRUPT_WITH_DENY, "utf8");
    await writeFile(join(project, ".wudao", "settings.json"), `${JSON.stringify({ permissions: { allow: ["shell:cargo build"] } })}\n`, "utf8");
    const settings = await loadPermissionSettings(project);
    expect(
      decideRichPermission({
        mode: "workspace",
        toolName: "shell",
        input: { command: "cargo build" },
        session: ["shell:cargo build"],
        settings,
      }),
    ).toBe("ask");
    await rm(global, { recursive: true, force: true });
    await rm(project, { recursive: true, force: true });
  });

  it("degraded 态入 immune-ask 天花板：hook allow 清不掉（只读车道豁免同形）", async () => {
    const global = await tmpGlobal();
    const project = await tmpProject();
    setGlobalHome(global);
    await writeFile(join(global, "settings.json"), CORRUPT_WITH_DENY, "utf8");
    const settings = await loadPermissionSettings(project);
    const ceiling = immuneAskCeiling(async () => settings);
    expect(await ceiling("shell", { command: "cargo build --release" })).toBe(true);
    expect(await ceiling("write_file", { path: join(project, "x.ts") })).toBe(true);
    // 只读车道与层 2.7 同形豁免。
    expect(await ceiling("read_file", { path: join(project, "x.ts") })).toBe(false);
    await rm(global, { recursive: true, force: true });
    await rm(project, { recursive: true, force: true });
  });

  it("watcher 在降级出现时回执指路坏文件（错误指引可见）", async () => {
    const global = await tmpGlobal();
    const project = await tmpProject();
    setGlobalHome(global);
    const brokenPath = join(global, "settings.json");
    await writeFile(brokenPath, `${JSON.stringify({ display: { skin: "default" } })}\n`, "utf8");
    const lines: string[] = [];
    const watcher = createPermissionSettingsWatcher(project, (line) => lines.push(line), { revalidateMs: 0 });
    await watcher.get(); // 干净首载（静默——启动不是 reload）
    await writeFile(brokenPath, CORRUPT_WITH_DENY, "utf8");
    const later = new Date(Date.now() + 10_000);
    await utimes(brokenPath, later, later);
    await watcher.get();
    // 降级指路回执：路径与 deny 提示同线（旧解析警告只含路径，不算指路）。
    const guidance = lines.find((l) => l.includes(brokenPath) && l.includes("deny"));
    expect(guidance).toBeDefined();
    await rm(global, { recursive: true, force: true });
    await rm(project, { recursive: true, force: true });
  });

  it("显示面回归：loadLayeredSettings 对坏 JSON 的 warnings/effective 逐字节不变，degradedTiers 为纯增量", async () => {
    const global = await tmpGlobal();
    const project = await tmpProject();
    setGlobalHome(global);
    await writeFile(join(project, ".wudao", "settings.json"), CORRUPT_WITH_DENY, "utf8");
    const messages: string[] = [];
    const layered = await loadLayeredSettings(project, (m) => messages.push(m));
    // 旧语义（显示面依赖）不变：坏层整体掉落 + 一条指名警告。
    expect(layered.effective).toEqual({});
    expect(layered.warnings.length).toBe(1);
    expect(layered.warnings[0]).toContain(join(project, ".wudao", "settings.json"));
    expect(layered.warnings[0]).toContain("不是合法的 JSON");
    // 新增：结构化 degraded（含路径与 mayDeclareDeny 判定）。
    expect(layered.degradedTiers.length).toBe(1);
    expect(layered.degradedTiers[0]?.tier).toBe("project");
    expect(layered.degradedTiers[0]?.mayDeclareDeny).toBe(true);
    // 好文件但顶层非对象（无 deny 文本）：失败被记录、但不构成 deny 威胁。
    await writeFile(join(project, ".wudao", "settings.json"), `[1, 2, 3]`, "utf8");
    const notObject = await loadLayeredSettings(project);
    expect(notObject.effective).toEqual({});
    expect(notObject.degradedTiers.length).toBe(1);
    expect(notObject.degradedTiers[0]?.mayDeclareDeny).toBe(false);
    // 合法 JSON 数组但文本里有 deny 键：无法排除规则声明 → 威胁成立。
    await writeFile(join(project, ".wudao", "settings.json"), `[{"deny": ["shell:rm"]}]`, "utf8");
    const arrayWithDeny = await loadLayeredSettings(project);
    expect(arrayWithDeny.degradedTiers.length).toBe(1);
    expect(arrayWithDeny.degradedTiers[0]?.mayDeclareDeny).toBe(true);
    // 同步全局读取的容错语义不变。
    await writeFile(join(global, "settings.json"), CORRUPT_WITH_DENY, "utf8");
    expect(readGlobalSettingsSync()).toEqual({});
    await rm(global, { recursive: true, force: true });
    await rm(project, { recursive: true, force: true });
  });
});
