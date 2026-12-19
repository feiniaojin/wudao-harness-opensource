// P0-5 用户裁定 12-19（护盾会话级）——setMode 的全局 permissions.defaultMode
// 即时 read-modify-write **退役**。总原则（用户原话）：「消息发送框这里的所有
// 设置，都是只影响当前会话」——0.3.75 引入的「切换即持久化到全局层」会让
// A 会话翻护盾污染他会话的启动默认（B 会话下次 boot 继承 A 的选择），与
// 工作区串道同族。改后语义：
//   - setMode 只写内存档（本 driver=本会话，getMode 立即可见）；
//   - 全局默认档的唯一写入口收归设置页（settingsSet "permissions.defaultMode"
//     ——PermissionsTab 权限档面，显式动作+回执「新会话以此档起步」）；
//   - 0.3.75 的「重启保持」需求由设置页承接：想改默认档去设置页，输入框
//     chip/shift+tab 只管当前会话。
// 本件钉四点（0.3.75 钉的反转——原 (a)-(d) 钉「写全局」，现钉「不写」）：
//   (a) setMode('auto') → 内存档生效（getMode）且全局层零写入（无键仍无键）
//   (b) 预置全局 defaultMode 后 A 会话切换 → 全局原值/同节他键原样不动
//   (c) 全局层任何字节不被切换触碰（切换前后整档 deep-equal）
//   (d) 新会话启动默认档（boot 的读取路径 readGlobalDefaultPermissionMode）
//       不受 A 会话切换影响
// ★红线（09-09 用户令，逐字）：「注意，开发、测试过程禁止删除用户文件/文件夹。」
// 本件零删除；全局层读写全部落在 tests/setup-global-home.ts 预设的
// WUDAO_GLOBAL_HOME tempdir 沙箱（每个 cli 测试进程都过这道 setup），绝不
// 触碰用户真实 ~/.wudao/。
import { describe, it, expect } from "vitest";
import type { ModelClient, ModelInput } from "@wudao-org/core";
import { createAgentDriver, type AgentDriver } from "../src/driver/agent-driver.js";
import { summarizeToolCall } from "../src/log.js";
import {
  readGlobalSettings,
  readGlobalDefaultPermissionMode,
  saveGlobalSettings,
} from "../src/settings-layer.js";

const wait = (ms = 10) => new Promise((r) => setTimeout(r, ms));

/** 全内存驱动夹具（沿 0.3.75 钉原形）：mock 模型、无工具轮。旧实现的持久化
 * IIFE 是 fire-and-forget 异步——「零写入」断言前 wait 一段（旧代码 10ms 内
 * 必落盘，200ms 仍无键才是真零写入）。 */
function makeDriver(): AgentDriver {
  const model: ModelClient = {
    async generate(_input: ModelInput): Promise<{ role: "assistant"; content: string }> {
      return { role: "assistant", content: "ok" };
    },
  };
  return createAgentDriver({
    systemPrompt: "s",
    summarize: summarizeToolCall,
    model,
    tools: [],
    gates: { todo: false, verify: false },
  });
}

describe("P0-5 用户裁定 12-19 — setMode 会话级（全局 defaultMode 即时写退役）", () => {
  it("(a) setMode('auto') → 本会话档生效（getMode）；全局层零写入（无键仍无键）", async () => {
    const driver = makeDriver();
    driver.setMode("auto");
    expect(driver.getMode()).toBe("auto"); // 会话级内存档立即生效
    await wait(200); // 旧实现的 fire-and-forget 写早已落盘——仍无键即零写入
    const record = await readGlobalSettings();
    expect(record["permissions"]).toBeUndefined();
  });

  it("(b) 预置 defaultMode='plan' → A 会话 setMode('auto') 后全局仍 'plan'（RMW 退役）", async () => {
    await saveGlobalSettings({ permissions: { defaultMode: "plan", askOnWrite: true } });
    const driver = makeDriver();
    driver.setMode("auto");
    expect(driver.getMode()).toBe("auto"); // 本会话照常翻档
    await wait(200);
    const record = await readGlobalSettings();
    expect((record["permissions"] as Record<string, unknown>)["defaultMode"]).toBe("plan"); // 全局默认档不被会话切换改写
    expect((record["permissions"] as Record<string, unknown>)["askOnWrite"]).toBe(true); // 同节他键不动
  });

  it("(c) 全局层任何字节不被切换触碰（切换前后整档同形）", async () => {
    await saveGlobalSettings({ model: { id: "deepseek-chat" }, ui: { theme: "dark" } });
    const before = JSON.stringify(await readGlobalSettings());
    const driver = makeDriver();
    driver.setMode("plan");
    await wait(200);
    expect(JSON.stringify(await readGlobalSettings())).toBe(before);
  });

  it("(d) 新会话启动默认档（boot 读取路径）不受 A 会话切换影响", async () => {
    await saveGlobalSettings({ permissions: { defaultMode: "plan" } });
    const driverA = makeDriver();
    driverA.setMode("auto"); // A 会话翻护盾
    expect(driverA.getMode()).toBe("auto");
    await wait(200);
    // 新会话 boot 走的就是这个读取（session.ts 的 ui boot 链）——拿到的是
    // 全局预置档 plan，不是 A 会话刚翻的 auto。
    expect(readGlobalDefaultPermissionMode(await readGlobalSettings())).toBe("plan");
  });
});
