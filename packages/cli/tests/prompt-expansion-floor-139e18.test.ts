// 调研 139 E18（hermes #167117 同形窄取）——prompt-expansion 的 bypass
// 免疫内容地板。钉的语义：shell 命令文本里的 prompt-expansion 构造
// （${…@P} 修饰符 / PS4 命名）会让「审批展示的命令文本」与「实际执行
// 语义」分叉——bash 把值按 prompt 串展开（解码 prompt 转义：\140 即
// 反引号；promptvars 默认开，命令替换随之执行），规则引擎与审批卡读到
// 的只是字面数据。修法：进入执行的命令文本做展开面审计，命中即拒
// （bypass 免疫硬步骤层，在 mode/session/settings allow 之前，auto 档
// ＝ CC bypassPermissions 的本地等价——同样拒），错误说明构造与原因。
// 检测面只收 hermes 补丁生产实证的两件：`@P}` 字面（bash 只认字面
// `@P}`，引号/注释/承载器形状一律命中——与 bash 自家 lexer 区分需要
// lexer 本身）与去引号反斜杠后的 `PS4` 子串（无名字边界：printf -vPS4
// 这类选项簇粘连也算）。两读面：原文（反斜杠-换行先拼接）与 ANSI-C
// $'…' 解码体（bash -c $'${a@\x50}' 读的是解码后的操作符）。普通
// ${var} / ${var@Q} 等其它 @ 修饰符 / $() 命令替换零误伤。
import { describe, it, expect } from "vitest";
import {
  decideRichPermission,
  withPermissionRequestHook,
  promptExpansionHit,
  promptExpansionCommand,
} from "../src/permission.js";

/** 命中集：hermes 生产测试集的全量形状（含刻意过严面——单引号/注释/
 * 转义提及、${a//@P} 模式文本：与 bash 区分需要 bash 自家 lexer）。 */
const HITS: readonly string[] = [
  // ${…@P} 直系
  "${a=\\140touch marker\\140}${a@P}",
  "a='\\140touch marker\\140'; echo ${a@P}",
  "a='$(touch marker)'; echo \"${a@P}\"",
  "a='\\140touch marker\\140'; ${a[0]@P}",
  "echo ${a[ 0 ]@P}",
  "i=0; echo ${a[${i}]@P}",
  "echo ${a[$(echo 0 )]@P}",
  "a='\\140touch marker\\140'; echo $(echo ${a@P})",
  "a='\\140touch marker\\140'; echo ${a@\\\nP}",
  "bash -c 'a=\"\\140touch marker\\140\"; echo ${a@P}'",
  // 引号走查与 bash 不一致的形状（hermes 第二补丁：放弃走查、全字面命中）
  "cat <<EOF\n'${a@P}'\nEOF",
  "echo $'\\'' ${a@P} \\'; echo done",
  "echo \"$(echo \"'\")${a@P}'\"",
  "echo x | xargs -I{} bash -c 'echo ${a@P}'",
  "find . -exec bash -c 'echo ${a@P}' \\;",
  "trap 'echo ${a@P}' EXIT",
  "echo '${a@P}'",
  "echo \\${a@P}",
  "echo ok  # ${a@P}",
  "echo ${a//@P}",
  // PS4 族（set -x 逐 trace 行 prompt 展开；无名字边界）
  "PS4='\\140touch marker\\140'; set -x; :",
  "export PS4='\\140touch marker\\140'; set -x; :",
  "export P\"S4\"='\\140touch marker\\140'; set -x; :",
  "printf -v PS4 %s x; set -x; :",
  "printf -vPS4 %s '\\140touch marker\\140'; set -x; :",
  "declare -n r=PS4; r=x; set -x; :",
  "env PS4='\\140touch marker\\140' bash -xc :",
  "MYPS4=x; echo $PS40",
  // ANSI-C $'…' 解码读面（解码后才出现 @P} / PS4）
  "bash -c $'a=\"\\140touch marker\\140\"; echo ${a@\\x50}'",
  "bash -c $'a=\"\\140touch marker\\140\"; echo ${a@P\\x7d}'",
  "bash -c $'\\x50S4=\"\\140touch marker\\140\"; set -x; :'",
];

/** 零误伤集：hermes NOT_RUN 全量 + 正常脚本常见展开形。 */
const PASSES: readonly string[] = [
  // 其它 @ 修饰符产出一个不再重读的词——不跑代码（hermes 首补丁裁定）
  "a=x; echo ${a@Q}",
  "a=x; echo ${a@E}",
  "a=x; echo ${a@A}",
  "a=x; echo ${a@K}",
  "a=x; echo ${a@k}",
  "a=x; echo ${a@a}",
  "a=x; echo ${a@u}",
  "a=x; echo ${a@U}",
  "a=x; echo ${a@L}",
  // 普通参数展开全家（正常脚本常态）
  "echo ${a}",
  "echo ${a@p}",
  "echo \"${a}\"",
  "echo ${a:-default}",
  "echo ${#a}",
  "echo ${a%.txt}",
  "echo ${a//x/y}",
  "echo ${arr[0]} ${arr[@]} ${arr[*]}",
  "echo $a $HOME $PATH",
  // 命令替换有自己的审批面（复合命令 lane），不在本地板范围
  "echo $(date)",
  "echo `date`",
  "git status && git diff --stat",
  // PS 系其它名字（PS4 无边界子串的负向对照）
  "PS=x; echo $PS3 $ps4",
  // 常规构建/测试命令
  "cargo build --release",
  "npm test -- --run",
];

describe("调研 139 E18 — prompt-expansion 内容地板：检测面（纯函数）", () => {
  it.each(HITS)("命中：promptExpansionHit('%s')", (command) => {
    expect(promptExpansionHit(command)).toBeDefined();
  });

  it.each(PASSES)("零误伤：promptExpansionHit('%s') → undefined", (command) => {
    expect(promptExpansionHit(command)).toBeUndefined();
  });

  it("探针形状与家族同形：仅 shell/shell_start 的 command 键；其它工具一律 undefined", () => {
    expect(promptExpansionCommand("shell", { command: "echo ${a@P}" })).toBeDefined();
    expect(promptExpansionCommand("shell_start", { command: "echo ${a@P}" })).toBeDefined();
    expect(promptExpansionCommand("shell", { command: "echo ok" })).toBeUndefined();
    expect(promptExpansionCommand("shell", {})).toBeUndefined();
    // 非命令面工具不进门（read_file 的 path 含 "PS4" 文本也不误伤）
    expect(promptExpansionCommand("read_file", { path: "/repo/PS4-notes.txt" })).toBeUndefined();
    expect(promptExpansionCommand("write_file", { path: "/repo/notes-@P}.md", content: "x" })).toBeUndefined();
  });

  it("命中种类与证据片段：错误信息可指到命令里的具体位置", () => {
    const atP = promptExpansionHit("a='\\140touch marker\\140'; echo ${a@P}");
    expect(atP?.kind).toBe("at-P");
    expect(atP?.evidence).toContain("@P}");
    const ps4 = promptExpansionHit("PS4='\\140touch marker\\140'; set -x; :");
    expect(ps4?.kind).toBe("PS4");
    expect(ps4?.evidence).toContain("PS4");
  });
});

describe("调研 139 E18 — prompt-expansion 内容地板：管线挂点", () => {
  it.each(HITS)("命中即拒（含 bypassPermissions 等价的 auto 档）：'%s'", (command) => {
    const d = decideRichPermission({ mode: "auto", toolName: "shell", input: { command } });
    expect(d).toMatchObject({ behavior: "deny" });
    expect((d as { reason?: string }).reason).toContain("prompt expansion");
  });

  it("四档全拒：workspace/ask/plan 与 auto 同拒（地板在 mode 之前）", () => {
    const command = "echo ${a@P}";
    for (const mode of ["workspace", "ask", "plan", "auto"] as const) {
      expect(decideRichPermission({ mode, toolName: "shell", input: { command } })).toMatchObject({
        behavior: "deny",
      });
    }
  });

  it("plan 档的 echo 安全类不放过（地板先于 plan 栅栏的 safeWorkspaceCommand）", () => {
    // `echo ${a@P}` 的头是 echo（safeWorkspaceCommand 只读类）——若无地板，
    // plan 栅栏会在层 1.5 直接放行。
    expect(decideRichPermission({ mode: "plan", toolName: "shell", input: { command: "echo ${a@P}" } })).toMatchObject({
      behavior: "deny",
    });
  });

  it("session `a` 与 settings allow 都盖不住（地板先于两层放行）", () => {
    const command = "echo ${a@P}";
    expect(
      decideRichPermission({
        mode: "workspace",
        toolName: "shell",
        input: { command },
        session: ["shell:echo"],
        settings: { allow: ["shell:echo"], ask: [], deny: [], sidecarExempt: [] },
      }),
    ).toMatchObject({ behavior: "deny" });
  });

  it("PermissionRequest hook 的 allow 清不掉（静态 deny 先于 hook，mandated order）", async () => {
    const staticDeny = (toolName: string, input: Record<string, unknown>) =>
      decideRichPermission({ mode: "auto", toolName, input });
    const hook = () => ({ behavior: "allow" }) as const;
    const layered = withPermissionRequestHook(hook, () => "auto", staticDeny);
    expect(await layered("shell", { command: "echo ${a@P}" })).toMatchObject({ behavior: "deny" });
  });

  it("shell_start 同地板（同为 sh -c 命令面）", () => {
    expect(
      decideRichPermission({ mode: "auto", toolName: "shell_start", input: { command: "echo ${a@P}" } }),
    ).toMatchObject({ behavior: "deny" });
  });

  it("零误伤回归：命中集之外的命令管线行为逐字节不变（auto 放行）", () => {
    for (const command of PASSES) {
      expect(decideRichPermission({ mode: "auto", toolName: "shell", input: { command } })).toEqual({
        behavior: "allow",
      });
    }
  });

  it("零误伤回归：ask 档照旧 ask（不新增询问）", () => {
    expect(decideRichPermission({ mode: "ask", toolName: "shell", input: { command: "echo ${a@Q}" } })).toBe("ask");
  });

  it("既有家族回归：settings deny 规则仍最优先（操作者理由优先于地板文案）", () => {
    expect(
      decideRichPermission({
        mode: "auto",
        toolName: "shell",
        input: { command: "echo ${a@P}" },
        settings: { deny: ["shell:echo"], ask: [], allow: [], sidecarExempt: [] },
      }),
    ).toEqual({ behavior: "deny", reason: 'settings deny rule "shell:echo"' });
  });

  it("既有家族回归：2.5 unsplittable ask 语义不变（无 prompt-expansion 时）", () => {
    // 未闭合引号 → unsplittable → ask（A1 语义原样）
    expect(decideRichPermission({ mode: "auto", toolName: "shell", input: { command: "echo 'unclosed" } })).toBe(
      "ask",
    );
  });
});
