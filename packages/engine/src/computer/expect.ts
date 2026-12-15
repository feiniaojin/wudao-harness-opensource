// 调研 143 #4（Reasonix-computer-use SKILL「验证（expect）」同形）—— 动作后
// 可选 expect 断言 + 防循环熔断。分工裁定：settle 引擎判「停」（界面不再变
// 化），expect 判「成」（期望的状态变化真的发生了）——互补不重叠；Reasonix
// 三纪律直取：①操作后必须验证状态变化，不可凭截图猜测；②重试有界（我方
// 形=连续失败熔断计数）；③已生效即结束（expect 通过即收工，不为「再确认
// 一次」反复操作）。
// 防循环（防 GUI 死循环点击）：连续 N 次 expect 失败**或观察无变化** → 熔断
// 报「疑似无进展循环已熔断」带最后观察摘要。计数只挂在带 expect 的动作上——
// 无 expect 的动作零采样零计数（缺省路径字节纪律；无断言即无「无进展」的
// 证据面，诚实边界）。
import { observeElementDetail, type ObserveTable } from "./exec.js";

/** 断言形（Reasonix SKILL 同形：text_present 全部出现才算过；text_absent 全部
 *  不出现才算过；contains=true 改子串匹配——宽容 UIA 文本的首尾空白）。 */
export interface ComputerExpectInput {
  readonly text_present?: string | readonly string[];
  readonly text_absent?: string | readonly string[];
  readonly contains?: boolean;
}

/** 连续失败熔断阈（缺省 3——任务书「连续 N 次（如 3）」取中值）。 */
export const EXPECT_FUSE_MAX_CONSECUTIVE_FAILURES = 3;

const asArray = (v: string | readonly string[] | undefined): readonly string[] | undefined => {
  if (v === undefined) return undefined;
  return Array.isArray(v) ? v : [v];
};

/** expect 参数的 typed 校验（先于一切副作用——含被包裹动作本身）：对象形 +
 *  至少一条断言 + 字符串/字符串数组 + contains 布尔 + 零未知键。 */
export function parseExpectArg(raw: unknown): { readonly ok: true; readonly expect: ComputerExpectInput } | { readonly ok: false; readonly error: string } {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: `"expect" must be an object like { text_present, text_absent, contains }（收到 ${JSON.stringify(raw)}）` };
  }
  const record = raw as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (key !== "text_present" && key !== "text_absent" && key !== "contains") {
      return { ok: false, error: `"expect" has an unknown key "${key}"（合法键：text_present / text_absent / contains）` };
    }
  }
  let present: readonly string[] | undefined;
  let absent: readonly string[] | undefined;
  for (const [key, value] of [["text_present", record["text_present"]], ["text_absent", record["text_absent"]]] as const) {
    if (value === undefined) continue;
    const list = asArray(value as string | readonly string[]);
    if (list === undefined || list.some((s) => typeof s !== "string")) {
      return { ok: false, error: `"expect"."${key}" must be a string or a string array（收到 ${JSON.stringify(value)}）` };
    }
    if (key === "text_present") present = list;
    else absent = list;
  }
  const contains = record["contains"];
  if (contains !== undefined && typeof contains !== "boolean") {
    return { ok: false, error: `"expect"."contains" must be a boolean（收到 ${JSON.stringify(contains)}）` };
  }
  if ((present === undefined || present.length === 0) && (absent === undefined || absent.length === 0)) {
    return { ok: false, error: `"expect" needs at least one assertion — "text_present" and/or "text_absent"` };
  }
  return { ok: true, expect: { ...(present !== undefined ? { text_present: present } : {}), ...(absent !== undefined ? { text_absent: absent } : {}), ...(contains === true ? { contains: true } : {}) } };
}

/** 等值语料：元素标题 + 元素值 + 窗口标题（用户可见文本的结构化面）。 */
function equalityCorpus(table: ObserveTable): readonly string[] {
  const out: string[] = [table.window.trim()];
  for (const line of table.elementLines) {
    const d = observeElementDetail(line);
    if (d === undefined) continue;
    if (d.title !== "") out.push(d.title.trim());
    if (d.value !== undefined) out.push(d.value.trim());
  }
  return out;
}

/** 子串语料：原始元素行 + 窗口标题（contains=true 的宽容面）。 */
function substringCorpus(table: ObserveTable): readonly string[] {
  return [table.window, ...table.elementLines].map((s) => s.trim());
}

/** 验证断言（纯）：present 全部在场 + absent 全部不在场才通过。 */
export function verifyExpectation(
  expect: ComputerExpectInput,
  table: ObserveTable,
): { readonly ok: true; readonly note: string } | { readonly ok: false; readonly reason: string } {
  const corpus = expect.contains === true ? substringCorpus(table) : equalityCorpus(table);
  const match = (text: string): boolean =>
    corpus.some((c) => (expect.contains === true ? c.includes(text) : c === text.trim()));
  const present = asArray(expect.text_present) ?? [];
  const absent = asArray(expect.text_absent) ?? [];
  const missing = present.filter((p) => !match(p));
  const lingering = absent.filter((a) => match(a));
  if (missing.length > 0 || lingering.length > 0) {
    const parts: string[] = [];
    if (missing.length > 0) parts.push(`期望在场但未见：${missing.map((m) => `「${m}」`).join("")}`);
    if (lingering.length > 0) parts.push(`期望消失但仍在：${lingering.map((l) => `「${l}」`).join("")}`);
    return { ok: false, reason: parts.join("；") };
  }
  const said: string[] = [];
  if (present.length > 0) said.push(`text_present ${present.map((p) => `「${p}」`).join("")}已在场`);
  if (absent.length > 0) said.push(`text_absent ${absent.map((a) => `「${a}」`).join("")}已不在场`);
  return { ok: true, note: `expect 已验证通过：${said.join("；")}（已生效即结束——不要为再确认一次重复操作）` };
}

/** 观察摘要（熔断回执的「最后观察」段）：app/窗口/规模 + 首几行元素。 */
export function renderObservationSummary(table: ObserveTable, maxLines = 5): string {
  const lines = table.elementLines.slice(0, maxLines).map((l) => l.trim());
  const more = table.elementLines.length > maxLines ? `…（共 ${table.elementLines.length} 行）` : "";
  return `最后观察：${table.app} 窗口「${table.window}」（${table.elementLines.length} 个元素，sha256 ${table.sha256.slice(0, 8)}…）：\n${lines.join("\n")}${more}`;
}

/** 熔断文案（连续失败/观察无变化达阈）：报「疑似无进展循环已熔断」+ 摘要 +
 *  出路（换路径/换目标/问用户——不是「再试一次」）。 */
export function renderExpectFuse(failures: number, table: ObserveTable): string {
  return `疑似无进展循环已熔断——连续 ${failures} 次 expect 验证失败/观察无变化，重复同一族动作已不会带来进展。${renderObservationSummary(table)}\n出路：换一条动作路径（不同目标/不同工具面）、重新 screen_observe 确认界面现实，或询问用户是否继续；不要原样重试本动作。`;
}
