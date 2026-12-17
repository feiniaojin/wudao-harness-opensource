// ω99-200 receipts — provider 词族尾面收口（ProviderTab 应用回显前缀 +
// /provider 裸列表头 + App 切换失败 error 尾）：3 面，199 池矿尾环。
// 值侧/尾语/token 原样：${c.provider} 插值、半角括号现状、「下一轮起切换
// 端点,历史将全部重新处理(缓存全冷)」尾、profile 矩阵 token、`← current`
// 标记、e.message 插值全不动；#2 的「下一轮边界」语义保留——provider 切换
// 在轮界生效，与 model 的下一轮有别（199 #7 同胞形）。
// A 形态正钉（199 receipts 同法源钉，readFileSync 定位）；B 反向旧形逐面
// 文件归零（199 B1 同法，error 面取本面独有的插值定形）。运行时宿主钉
// （provider-tab.test 与 m63 两处）已随源演进，不在本文件。
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const webSrcOf = (rel: string): string =>
  readFileSync(fileURLToPath(new URL(`../src/${rel}`, import.meta.url)), "utf8");
const cliSrcOf = (rel: string): string =>
  // P4 迁包后 cli/src/commands/* 是 re-export shim；实体在 engine（源钉随搬家跟随）。
  readFileSync(fileURLToPath(new URL(`../../engine/src/${rel}`, import.meta.url)), "utf8");

describe("ω99-200 — provider 词族尾面：A 形态正钉", () => {
  it("A1 ProviderDetail 切换回执：随「切换到该供应商」钮退役（弧 G ④ 追加裁定）——文件归零；词族存活面=会话面 use-model-defaults", () => {
    const detail = webSrcOf("components/ProviderDetail.tsx");
    // 2026-12-01 §2.5: the 应用 actuator moved from the list row into the
    // detail. 弧 G ④ 追加（2026-12-17）：用户裁定「不能决定是否使用是否替换
    // 当前」——该钮整体退役，回执随之消失；使用/切换唯一入口=会话面输入框
    // 模型选择器。
    expect(detail).not.toContain("供应商 → ${card.provider}");
    expect(detail).not.toContain("——下一轮起切换端点，历史将全部重新处理（缓存全冷）");
    // 词族存活钉（跨文件）：会话面 pickModel 的跨供应商回执仍在（ω99-310 B
    // 同站正钉；Wizard 面自有一形）。中文前缀「供应商 → 」族不因本面退场失锚。
    const umd = webSrcOf("use-model-defaults.ts");
    expect(umd).toContain("供应商 → ${provider}");
  });

  it("A2 provider.ts 裸列表头：中文头串 + `← current` 标记存活（m659 同族断言法，源钉文件面）", () => {
    const p = cliSrcOf("commands/provider.ts");
    // ω99-311: CLI 列表头称谓产品级统一（随 web 310）。
    expect(p).toContain("供应商（profile 矩阵；/provider <名称> 在下一轮边界切换）：");
    expect(p).toContain("← current");
  });

  it("A3 App 切换失败 error 尾：中文失败形在场，195 #8 邻行同锁", () => {
    // P5 T5.3 续（F2）随源演进：pickModel 随模型/持久化小族外提
    // use-model-defaults.ts（词面与插值形原样，仅持有人文件换）。
    // 2026-12-13 泊车显示律：#8 回执改口「已切换 — 下一条消息起使用」
    // （「下一轮生效」退役——状态面即切显示后，旧文案误导「界面不切」）。
    const app = webSrcOf("use-model-defaults.ts");
    expect(app).toContain("} 失败：${");
    expect(app).toContain("模型 → ${model} 已切换 — 下一条消息起使用");
    expect(app).not.toContain("下一轮生效");
  });
});

describe("ω99-200 — B 反向：旧形逐面文件归零", () => {
  it("B1 三面文件旧形归零（回显英文前缀/裸列表英文头/error 英文尾——尾取本面插值定形）", () => {
    const tab = webSrcOf("components/ProviderTab.tsx");
    expect(tab).not.toContain("provider → ");
    const p = cliSrcOf("commands/provider.ts");
    expect(p).not.toContain("providers (profile matrix");
    const app = webSrcOf("components/App.tsx");
    expect(app).not.toContain("} failed: ${");
  });
});
