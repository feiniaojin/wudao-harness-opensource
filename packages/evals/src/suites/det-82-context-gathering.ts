// det-82-context-gathering — 2026-12-28 上下文收集弧的确定性验收。
// 夹具把"相关事实"藏在不同角落（同名干扰文件、dot 目录配置、超过 100 命中的
// 搜索、>200 命中的 glob、2400 行大文件），scripted model 走一遍真实工具链：
// grep(files_with_matches)→grep(path)→grep(content+context)→grep(截断)→
// grep(dot path)→glob(path)→glob(截断)→list_dir→list_dir(截断)→read_file(行号)
// →作答；断言每一步的输出面与最终事实。整条链路走 core 默认（JS 走查器）；
// 机器上有 rg 时再跑一遍 preferRipgrep:true 并要求逐字节一致（无 rg 则跳过）。
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  runAgentLoop,
  createReadFileTool,
  createGlobTool,
  createGrepTool,
  createListDirTool,
  type AgentState,
  type AssistantMessage,
  type LoopEvent,
  type ModelClient,
  type ModelInput,
  type Terminal,
  type Tool,
} from "@wudao-org/core";
import { buildSystemPrompt } from "wudao-harness/prompt";
import { BUILTIN_ROLES, createAgentsTaskTool, createSessionRegistry } from "wudao-harness/agents";
import { execFileSync } from "node:child_process";
import type { EvalDefinition } from "../runner.js";

function createRecordingModel(responses: readonly AssistantMessage[]): ModelClient & { inputs: ModelInput[] } {
  const inputs: ModelInput[] = [];
  let i = 0;
  return {
    inputs,
    async generate(input: ModelInput): Promise<AssistantMessage> {
      inputs.push(input);
      const r = responses[i];
      i += 1;
      if (!r) throw new Error("scripted responses exhausted");
      return r;
    },
  };
}
function toolCallTurn(id: string, name: string, args: Record<string, unknown>): AssistantMessage {
  return { role: "assistant", content: "", toolCalls: [{ id, name, arguments: args }] };
}
async function drain(gen: AsyncGenerator<LoopEvent, Terminal>): Promise<{ events: LoopEvent[]; terminal: Terminal }> {
  const events: LoopEvent[] = [];
  for (;;) {
    const { done, value } = await gen.next();
    if (done) return { events, terminal: value };
    events.push(value);
  }
}

const SYSTEM_PROMPT = "You are a deterministic test agent.";

interface ResultRow { readonly name: string; readonly content: string; }

function contextTools(workspaceRoot: string, preferRipgrep: boolean): Tool[] {
  return [
    createReadFileTool({ workspaceRoot }),
    createGlobTool({ workspaceRoot }),
    createGrepTool({ workspaceRoot, preferRipgrep }),
    createListDirTool({ workspaceRoot }),
  ];
}

async function runChain(tools: readonly Tool[], finalLine: string): Promise<{ results: ResultRow[]; final: string; lastModelToolTexts: string[] }> {
  const model = createRecordingModel([
    toolCallTurn("c1", "grep", { pattern: "parseHeader" }),                                         // 1 files_with_matches
    toolCallTurn("c2", "grep", { pattern: "分隔符", path: "docs", output_mode: "content" }),          // 2 path scoping (path:line: text)
    toolCallTurn("c3", "grep", { pattern: "HDR::v2", glob: "*.ts", output_mode: "content", context: 1 }), // 3 context
    toolCallTurn("c4", "grep", { pattern: "needle" }),                                               // 4 head_limit truncation
    toolCallTurn("c5", "grep", { pattern: "CI_RUNNER_FACT", path: ".github" }),                      // 5 dot path
    toolCallTurn("c6", "glob", { pattern: "**/*.ts", path: "src" }),                                 // 6 glob path
    toolCallTurn("c7", "glob", { pattern: "**/*.txt" }),                                             // 7 glob truncation
    toolCallTurn("c8", "list_dir", {}),                                                              // 8 list_dir
    toolCallTurn("c9", "list_dir", { limit: 3 }),                                                    // 9 list_dir truncation
    toolCallTurn("c10", "read_file", { path: "src/large.ts", offset: 2300, limit: 5 }),              // 10 read line numbers
    { role: "assistant", content: finalLine },
  ]);
  const state: AgentState = {
    systemPrompt: SYSTEM_PROMPT,
    messages: [{ role: "user", content: "Gather the context and answer." }],
    tools: [...tools],
    status: "idle",
  };
  const { events, terminal } = await drain(runAgentLoop(state, model, { maxTurns: 20 }));
  const idToName = new Map<string, string>();
  for (const e of events) if (e.type === "tool_call_started") idToName.set(e.toolCallId, e.toolName);
  const results: ResultRow[] = [];
  for (const e of events) {
    if (e.type !== "tool_call_finished") continue;
    results.push({ name: idToName.get(e.toolCallId) ?? "?", content: e.result });
  }
  // I3: the LAST model input's tool messages are what the model actually saw
  // before answering — the source for a non-vacuous "the fact came from a
  // tool result" assertion (the final scripted line is a constant).
  const last = model.inputs[model.inputs.length - 1];
  const lastModelToolTexts: string[] = [];
  for (const m of last?.messages ?? []) {
    if (m.role === "tool") lastModelToolTexts.push(m.content);
  }
  return { results, final: terminal.finalMessage?.content ?? "", lastModelToolTexts };
}

function hasRg(): boolean {
  try { execFileSync("rg", ["--version"], { stdio: "ignore" }); return true; } catch { return false; }
}

export interface ContextGatheringEvidence {
  readonly results: readonly ResultRow[];
  readonly final: string;
  /** I3: the tool messages in the LAST model input — the actual tool-result
   *  text the model saw (the source of the non-vacuous fact assertion). */
  readonly lastModelToolTexts: readonly string[];
  readonly prompt: string;
  readonly rolePrompt: string;
  readonly taskGuidelines: string;
  readonly rgRan: boolean;
  readonly rgMismatch: readonly string[];
}

export const det82Eval: EvalDefinition<{ workspaceRoot: string }, ContextGatheringEvidence> = {
  name: "det-82-context-gathering",
  kind: "deterministic",
  async setup(dir) {
    await mkdir(join(dir, "src"), { recursive: true });
    await mkdir(join(dir, "packages", "ui"), { recursive: true });
    await mkdir(join(dir, "docs", "adr"), { recursive: true });
    await mkdir(join(dir, "tests"), { recursive: true });
    await mkdir(join(dir, ".github", "workflows"), { recursive: true });
    await mkdir(join(dir, "fixtures", "many"), { recursive: true });
    await mkdir(join(dir, "bulk"), { recursive: true });
    await writeFile(join(dir, "src", "parser.ts"), "export function parseHeader(input: string) {\n  const magic = \"HDR::v2\";\n  return input.startsWith(magic);\n}\n\n// The legacy wire format keeps the same version tag.\n// Older peers still send it; keep the constant for the decoder.\n// See docs/adr/0007-header.md for the separator rule.\nexport const LEGACY_MAGIC = \"HDR::v2\";\n", "utf8");
    await writeFile(join(dir, "packages", "ui", "parser.ts"), "export function render() { return \"ui\"; }\n", "utf8");
    await writeFile(join(dir, "docs", "adr", "0007-header.md"), "# ADR 0007\n\n分隔符必须是 ::，不能是 :\n", "utf8");
    await writeFile(join(dir, "tests", "header.test.ts"), "import { parseHeader } from \"../src/parser\";\nif (!parseHeader(\"HDR::v2 x\")) throw new Error(\"bad\");\n", "utf8");
    await writeFile(join(dir, ".github", "workflows", "ci.yml"), "env:\n  CI_RUNNER_FACT: ubuntu-24\n", "utf8");
    for (let i = 1; i <= 140; i++) await writeFile(join(dir, "fixtures", "many", `m-${String(i).padStart(3, "0")}.txt`), "needle\n", "utf8");
    for (let i = 1; i <= 260; i++) await writeFile(join(dir, "bulk", `b-${String(i).padStart(3, "0")}.txt`), "plain\n", "utf8");
    const large = Array.from({ length: 2400 }, (_, i) => `line-${i + 1}`).join("\n") + "\n";
    await writeFile(join(dir, "src", "large.ts"), large, "utf8");
    return { workspaceRoot: dir };
  },
  async run(ctx) {
    const jsTools = contextTools(ctx.workspaceRoot, false);
    const js = await runChain(jsTools, "The header constant is HDR::v2.");
    const rgRan = hasRg();
    const mismatch: string[] = [];
    if (rgRan) {
      const rg = await runChain(contextTools(ctx.workspaceRoot, true), "The header constant is HDR::v2.");
      if (rg.results.length !== js.results.length) {
        mismatch.push(`result count: JS ${js.results.length} vs rg ${rg.results.length}`);
      }
      for (let i = 0; i < js.results.length; i++) {
        const a = js.results[i];
        const b = rg.results[i];
        if (!a || !b || a.name !== b.name || a.content !== b.content) mismatch.push(`call ${i + 1}: JS [${a?.name} ${a?.content?.slice(0, 200)}] vs rg [${b?.name} ${b?.content?.slice(0, 200)}]`);
      }
    }
    const task = createAgentsTaskTool({
      model: { async generate() { throw new Error("unused"); } },
      allTools: [],
      registry: createSessionRegistry(),
      workspaceRoot: ctx.workspaceRoot,
      runId: "det-82",
    });
    return {
      results: js.results,
      final: js.final,
      lastModelToolTexts: js.lastModelToolTexts,
      prompt: buildSystemPrompt(ctx.workspaceRoot, false, [], false, false, jsTools),
      rolePrompt: BUILTIN_ROLES.get("general-purpose")?.systemPrompt ?? "",
      taskGuidelines: (task.promptGuidelines ?? []).join("\n"),
      rgRan,
      rgMismatch: mismatch,
    };
  },
  assertions(evidence) {
    const errors: string[] = [];
    const r = (i: number): string => evidence.results[i]?.content ?? "";
    if (r(0) !== "src/parser.ts\ntests/header.test.ts") errors.push(`1 files_with_matches: expected src/parser.ts + tests/header.test.ts (one path per line), got ${JSON.stringify(r(0))}`);
    if (!r(1).includes("docs/adr/0007-header.md") || r(1).includes("src/")) errors.push(`2 path scoping: ${JSON.stringify(r(1).slice(0, 200))}`);
    if (!/^docs\/adr\/0007-header\.md:\d+: /m.test(r(1))) errors.push(`2 path scoping: missing path:line: text format in content mode: ${JSON.stringify(r(1).slice(0, 200))}`);
    if (!/^src\/parser\.ts:\d+: /m.test(r(2))) errors.push(`3 content match format missing: ${JSON.stringify(r(2).slice(0, 200))}`);
    if (!/^src\/parser\.ts-\d+- /m.test(r(2)) || !r(2).includes("\n--\n")) errors.push(`3 context format missing: ${JSON.stringify(r(2).slice(0, 200))}`);
    if (!r(3).includes("truncated at head_limit=100")) errors.push(`4 head_limit note missing: ${JSON.stringify(r(3).slice(0, 200))}`);
    if (r(4) !== ".github/workflows/ci.yml") errors.push(`5 dot path: expected .github/workflows/ci.yml, got ${JSON.stringify(r(4))}`);
    if (!r(5).includes("src/parser.ts") || !r(5).includes("src/large.ts") || r(5).includes("packages/ui")) errors.push(`6 glob path: ${JSON.stringify(r(5).slice(0, 200))}`);
    if (!r(6).includes("truncated at 200 matches")) errors.push(`7 glob truncation note missing: ${JSON.stringify(r(6).slice(0, 200))}`);
    if (!r(7).includes("src/") || !r(7).includes("docs/")) errors.push(`8 list_dir entries: ${JSON.stringify(r(7).slice(0, 200))}`);
    if (!r(8).includes("truncated at limit=3")) errors.push(`9 list_dir truncation: ${JSON.stringify(r(8).slice(0, 200))}`);
    if (!r(9).startsWith("2300\t") || !r(9).includes("\n2304\t") || !r(9).includes("more lines")) errors.push(`10 read numbering: ${JSON.stringify(r(9).slice(0, 200))}`);
    if (!evidence.final.includes("HDR::v2")) errors.push("10 final answer does not carry the fact HDR::v2");
    // I3: the fact must come from a TOOL RESULT the model actually saw (the
    // scripted final line is a constant, so the final assertion alone is
    // vacuous). Assert the last model input's tool messages carry HDR::v2.
    if (!evidence.lastModelToolTexts.some((t) => t.includes("HDR::v2"))) errors.push("10 tool-result evidence: HDR::v2 not present in the last model input's tool messages");
    if (!evidence.lastModelToolTexts.some((t) => t.includes("parseHeader"))) errors.push("10 tool-result evidence: parseHeader not present in the last model input's tool messages");
    const p = evidence.prompt;
    for (const needle of ["understand before you act", "Read what the change depends on", "map, not the territory"]) {
      if (!p.toLowerCase().includes(needle.toLowerCase())) errors.push(`prompt missing discipline phrase: ${needle}`);
    }
    for (const needle of ["First pass: output_mode 'files_with_matches'", "parallel calls"]) {
      if (!p.includes(needle)) errors.push(`tool guide missing guideline: ${needle}`);
    }
    for (const needle of ["path:line", "quotes the exact snippet", "could NOT check"]) {
      if (!evidence.rolePrompt.includes(needle)) errors.push(`general-purpose prompt missing: ${needle}`);
    }
    if (!evidence.taskGuidelines.includes("map, not evidence")) errors.push("task guidelines missing map-not-evidence");
    if (evidence.rgRan && evidence.rgMismatch.length > 0) errors.push(`rg parity mismatch: ${evidence.rgMismatch.join(" | ")}`);
    return errors;
  },
};
