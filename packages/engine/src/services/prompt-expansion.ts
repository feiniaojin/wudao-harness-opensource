// 调研 139 E18（hermes #167117 同形窄取，2026-12-15）——prompt-expansion
// 的 bypass 免疫内容地板：纯检测函数。
//
// 威胁：shell 的 prompt-expansion 形态在「权限审批展示的命令文本」与
// 「实际执行语义」间制造分叉。bash 把 `${name@P}` 的值当 prompt 串展开：
// prompt 转义先解码（\140 是反引号），promptvars（默认开）之下命令替换
// 随之执行——`a='\140reboot\140'; echo ${a@P}` 会 reboot，而规则引擎与
// 审批卡读到的只是字面数据。PS4 同形：set -x 对每条 trace 行先把 PS4
// 按 prompt 串展开，`PS4='\140cmd\140'; set -x; :` 即执行 cmd。
//
// 检测面（只收 hermes 补丁生产实证的两件，误伤为零是硬约束）：
//   1. `@P}` 字面——bash 只认字面 `@P}`（反斜杠-换行拼接后），文本测试
//      对「什么会跑」是精确的；「在哪跑」不判：heredoc 体、ANSI-C 引号、
//      $(…) 内嵌引号、xargs/find/trap 承载器都会让引号走查与 bash 不一致，
//      所以单引号/注释/转义提及、${a//@P} 模式文本同样命中（hermes 第二
//      补丁的终局裁定：区分需要 bash 自家 lexer）。其它 @ 修饰符（Q K k
//      A a E u U L）产出一个不再重读的词——不跑代码，不命中。
//   2. 去引号反斜杠后的 `PS4` 子串，无名字边界——`export P"S4"=` 赋值、
//      `printf -vPS4` 选项簇粘连都算；MYPS4/$PS40 这类更长名字同样命中
//      （hermes 第四补丁：前置边界漏掉选项簇形状，索性无边界）。
// 两读面：原文与 ANSI-C $'…' 解码体——`bash -c $'${a@\x50}'` 的 shell
// 读的是解码后的操作符，$'\x50S4=' 同理（hermes 第五补丁）。解码体按
// span 收集：本文件不做 hermes 的全上下文状态机，$'…' 走无条件 span 扫
// 描（含双引号内的字面 $' 文本）——整个检测面本就刻意过严，多解码一段
// 字面文本只加检测读面、不放宽任何命中，姿势与「全字面命中」一致。
//
// 挂点：decideRichPermission 的 bypass 免疫硬步骤层（settings deny 之后、
// plan 栅栏之前——层 1.5 的 safeWorkspaceCommand echo 类否则会放行
// `echo ${a@P}`），命中即拒（干净错误说明构造与原因），session/settings
// allow、mode 默认（auto = CC bypassPermissions 的本地等价）与
// PermissionRequest hook 的 allow 都盖不住（静态 deny 先于 hook，与
// 「deny rules outrank the hook」的 mandated order 同族）。
//
// 不入 v1 的构造（拿不准不入）：PROMPT_COMMAND（hermes 只在 dashboard
// env-writer 黑名单处理过，与审批门无关）、${...@A} 等其余修饰符（hermes
// 明确裁定不跑代码、保持不命中）。
import type { PermissionDecision } from "@wudao-org/core";

/** 命中种类：`@P}` 字面（${…@P} 全拼写）或 PS4 命名。 */
export type PromptExpansionKind = "at-P" | "PS4";

export interface PromptExpansionHit {
  readonly kind: PromptExpansionKind;
  /** 命中点附近的有界证据片段（错误信息指位用；非回显全文）。 */
  readonly evidence: string;
}

/** shell 的两件 sh -c 命令面（core 的 shell 与 engine 的持久 shell_start）。 */
const COMMAND_TOOLS: ReadonlySet<string> = new Set(["shell", "shell_start"]);

/** ANSI-C 转义解码表（hermes ansi_c.py 的 _NAMED 同形）。 */
const ANSI_C_NAMED: Readonly<Record<string, string>> = {
  a: "\x07", b: "\b", e: "\x1b", E: "\x1b", f: "\x0c", n: "\n",
  r: "\r", t: "\t", v: "\x0b", "\\": "\\", "'": "'", '"': '"', "?": "?",
};

/** ANSI-C 转义：\xHH / \NNN（八进制）/ \uHHHH / \UHHHHHHHH / \cX / 具名；
 *  未识别的转义保持原样（hermes 同形）。 */
const ANSI_C_ESCAPE = /\\(?:x([0-9A-Fa-f]{1,2})|([0-7]{1,3})|u([0-9A-Fa-f]{1,4})|U([0-9A-Fa-f]{1,8})|c([\s\S])|([\s\S]))/g;

function decodeAnsiCEscapes(body: string): string {
  return body.replace(ANSI_C_ESCAPE, (match, hex: string, octal: string, shortU: string, longU: string, control: string, named: string) => {
    if (hex !== undefined || shortU !== undefined || longU !== undefined) {
      const code = Number.parseInt(hex ?? shortU ?? longU, 16);
      // 代理对区间/超平面外保持编码原样（bash 按原始字节发，不出真字符）。
      if (Number.isNaN(code) || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return match;
      return String.fromCodePoint(code);
    }
    if (octal !== undefined) return String.fromCharCode(Number.parseInt(octal, 8) & 0xff);
    if (control !== undefined) return String.fromCharCode(control.charCodeAt(0) & 0x1f);
    return ANSI_C_NAMED[named] ?? match;
  });
}

/** $'…' span 体收集：找 `$'`，闭引号识别 `\'` 转义；未闭合的 span 不产体
 *  （保持原样读面）。返回的每个体都是解码后的文本。 */
function ansiCDecodedBodies(text: string): string[] {
  const bodies: string[] = [];
  let at = text.indexOf("$'");
  while (at !== -1) {
    let i = at + 2;
    let closed = -1;
    while (i < text.length) {
      const c = text[i];
      if (c === "\\") {
        i += 2; // 转义吞掉下一字符（含 \'）
        continue;
      }
      if (c === "'") {
        closed = i;
        break;
      }
      i += 1;
    }
    if (closed === -1) break; // 未闭合：bash 语义下保持原样，无解码体
    bodies.push(decodeAnsiCEscapes(text.slice(at + 2, closed)));
    at = text.indexOf("$'", closed + 1);
  }
  return bodies;
}

/** PS4 匹配前剥掉的字符：引号与反斜杠（`export P"S4"=` / `PS\4` 形状）。 */
const QUOTE_AND_BACKSLASH = /['"\\]/g;

/** 证据片段：命中针前后各取 ~16 字符，单行化，总长有界。 */
function evidenceAround(text: string, at: number, needle: string): string {
  const start = Math.max(0, at - 16);
  const end = Math.min(text.length, at + needle.length + 16);
  return text.slice(start, end).replace(/\s+/g, " ").trim();
}

/** 命中点（含证据）或 undefined。纯函数、线性于命令长度、绝不执行命令。 */
export function promptExpansionHit(command: string): PromptExpansionHit | undefined {
  // bash 先拼反斜杠-换行再读 `${`（hermes 同形）。
  const joined = command.replace(/\\\n/g, "");
  // 两读面：拼接原文 + 每个 ANSI-C 解码体（解码后才出现 @P}/PS4 的形状）。
  for (const text of [joined, ...ansiCDecodedBodies(joined)]) {
    const atP = text.indexOf("@P}");
    if (atP !== -1) return { kind: "at-P", evidence: evidenceAround(text, atP, "@P}") };
    const stripped = text.replace(QUOTE_AND_BACKSLASH, "");
    const ps4 = stripped.indexOf("PS4");
    if (ps4 !== -1) return { kind: "PS4", evidence: evidenceAround(stripped, ps4, "PS4") };
  }
  return undefined;
}

/** (toolName, input) 探针——unsplittableCommand/protectedSettingsFile 家族
 *  同形：仅 shell/shell_start 的 `command` 键进门，其它工具一律 undefined。 */
export function promptExpansionCommand(
  toolName: string,
  input: Record<string, unknown>,
): PromptExpansionHit | undefined {
  if (!COMMAND_TOOLS.has(toolName)) return undefined;
  const cmd = input["command"];
  if (typeof cmd !== "string" || cmd.trim() === "") return undefined;
  return promptExpansionHit(cmd);
}

/** 命中即拒的干净错误：说明构造与原因，并指路改写（拒绝回执回填模型，
 *  PLAN_DENY_REASON 的 self-teaching 同款姿势）。 */
export function promptExpansionDeny(hit: PromptExpansionHit): PermissionDecision {
  const reason = hit.kind === "at-P"
    ? `prompt expansion floor: the command contains ${"${…@P}"} (${JSON.stringify(hit.evidence)}) — bash expands it as a prompt string, decoding prompt escapes (\\140 is a backtick) and running the command substitution inside, so what executes differs from the approved text. Rewrite the command without the ${"${…@P}"} construct.`
    : `prompt expansion floor: the command names PS4 (${JSON.stringify(hit.evidence)}) — under set -x bash expands PS4 as a prompt string for every trace line, running command substitution the approval never saw. Rewrite the command without assigning or referencing PS4.`;
  return { behavior: "deny", reason };
}
