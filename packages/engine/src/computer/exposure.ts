// 调研 143 #2（dsh-computer-use exposure.ts 同源）—— 工具渐进暴露 + shell
// OCR/截屏旁路封堵。
//   · 渐进暴露：computer 工具按会话授权渐进挂载——observe-only 先行，用户
//     授权后开操作面（locked→observe→act 单调不放回；dsh 形=执行工具在
//     Skill 加载前不出现，我方形=同一工具集内 typed 拒绝+授权缝，避免改
//     工具列表字节——prompt-cache 前缀稳定是 M24 不变量）。
//   · OCR 旁路封堵：正则族识别 shell 侧 ad-hoc OCR/截屏栈（sudo/env 包装的
//     tesseract/screencapture、brew/pip 装 OCR、python/swift 脚本 OCR），
//     拒因强制走受控 computer 观察面——「能力通道收口」：屏幕内容只能经
//     computer 审批面进上下文，不能绕开审批用 shell 拿。

/** 读面（渐进暴露的 observe 相位可用员；app_list 只露应用名不露内容——
 *  与 screen_observe/screen_capture/computer_wait 同归读面，但其信息量
 *  （进程名清单）不涉屏内容，租约面也不拦它）。 */
export const COMPUTER_READ_TOOL_NAMES: ReadonlySet<string> = new Set([
  "screen_observe",
  "screen_capture",
  "computer_wait",
  "app_list",
]);

/** 操作面（授权后才可用员）。 */
export const COMPUTER_ACTION_TOOL_NAMES: ReadonlySet<string> = new Set([
  "computer_type",
  "computer_key",
  "computer_click",
  "app_activate",
  "computer_scroll",
  "computer_drag",
]);

/** 暴露相位（单调：locked→observe→act，不放回）。 */
export type ComputerExposurePhase = "locked" | "observe" | "act";

export interface ComputerExposureGate {
  phase(): ComputerExposurePhase;
  /** observe→act 一次性授权（用户批准）；其它相位 false（locked 需宿主重建，
   *  act 幂等不放回）。 */
  authorizeAct(): boolean;
  /** 本相位下该工具不可用 → 拒因文案；可用 → undefined。 */
  refusalFor(toolName: string): string | undefined;
}

/** 渐进暴露门（随工具集闭包生命周期走）。 */
export function createComputerExposureGate(initial: ComputerExposurePhase = "act"): ComputerExposureGate {
  let phase: ComputerExposurePhase = initial;
  return {
    phase: () => phase,
    authorizeAct: () => {
      if (phase !== "observe") return false;
      phase = "act";
      return true;
    },
    refusalFor: (toolName: string): string | undefined => {
      if (phase === "act") return undefined;
      if (phase === "locked") {
        return `computer 面当前锁定（locked）——观察与操作均未开放；请用户解锁后再使用 ${toolName}`;
      }
      if (COMPUTER_ACTION_TOOL_NAMES.has(toolName)) {
        return `${toolName}: computer 操作面尚未授权（当前为仅观察相位）——涉及真实键鼠动作，需用户授权后开放；请先完成观察（screen_observe/screen_capture），并请用户授权操作面`;
      }
      return undefined;
    },
  };
}

// ---------------------------------------------------------------------------
// OCR/截屏旁路封堵（dsh exposure.ts 正则族直取 + macOS 我方命令面适配）。
// ---------------------------------------------------------------------------

/** 命令前缀装饰（env 赋值串 × sudo/env/nohup/time/command/exec × 短旗标）。 */
const COMMAND_PREFIX = /^(?:(?:[A-Za-z_][A-Za-z0-9_]*=\S+)\s+)*(?:(?:\S*\/)?(?:sudo|env|nohup|time|command|exec)\s+(?:(?:-\S+|[A-Za-z_][A-Za-z0-9_]*=\S+)\s+)*)/iu;
/** 探针形：which/type/command -v tesseract|screencapture。 */
const OCR_COMMAND_PROBE = /^(?:which|type|command\s+-v)\b[^\n;&|]*\b(?:tesseract|screencapture)\b/iu;
/** 直跑形：tesseract / screencapture（可带路径前缀）。 */
const OCR_EXECUTABLE = /^(?:\S*\/)?(?:tesseract|screencapture)(?:\s|$)/iu;
/** 装栈形：brew/port/apt/dnf/yum/pacman install tesseract(-ocr)；pip 系装
 *  pytesseract/easyocr/ocrmypdf。 */
const OCR_STACK_SETUP = /^(?:(?:\S*\/)?(?:brew|port|apt(?:-get)?|dnf|yum|pacman)\b[^\n]*(?:install|add)\b[^\n]*\btesseract(?:-ocr)?\b|(?:\S*\/)?(?:pip(?:3(?:\.\d+)*)?|uv\s+pip|poetry\s+add|pdm\s+add)\b[^\n]*(?:install|add)?[^\n]*\b(?:pytesseract|easyocr|ocrmypdf)\b)/iu;
/** 脚本执行器形：python(3.x)/swift。 */
const SCRIPTED_OCR_EXECUTABLE = /^(?:\S*\/)?(?:python(?:3(?:\.\d+)*)?|swift)(?:\s|$)/iu;
/** 脚本内 OCR 标记（库 import / Vision API）。 */
const SCRIPTED_OCR_MARKER = /(?:\bpytesseract\b|\beasyocr\b|\bocrmypdf\b|VNRecognizeTextRequest|\bimport\s+Vision\b)/iu;
/** shell 元字符（复合命令切分）。 */
const SHELL_META = /(?:&&|\|\||[;|\n])/u;

/** 受 shell 门控的工具名（同步 shell 与持久 shell——两者都执行命令文本）。 */
const SHELL_TOOL_NAMES: ReadonlySet<string> = new Set(["shell", "shell_start"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** ad-hoc OCR 旁路判定（纯）：复合命令逐段评估（剥前缀装饰后逐段匹配直跑/
 *  探针/装栈形；脚本形需执行器段与全文 OCR 标记同时在场）。 */
export function adHocOcrCommand(command: string): boolean {
  const commands = command.split(SHELL_META)
    .map((c) => c.trimStart().replace(COMMAND_PREFIX, ""));
  if (commands.some((c) => OCR_COMMAND_PROBE.test(c) || OCR_EXECUTABLE.test(c) || OCR_STACK_SETUP.test(c))) {
    return true;
  }
  return SCRIPTED_OCR_MARKER.test(command) && commands.some((c) => SCRIPTED_OCR_EXECUTABLE.test(c));
}

/** OCR 旁路拒因（权限管线的 deny 规则族联动消费——bypass 免疫层）。 */
export const OCR_BYPASS_DENY_REASON =
  "computer 读控旁路：屏幕内容须经受控 computer 面（screen_observe 元素表 / screen_capture 截屏）获取，不能用 shell 自建 OCR/截屏栈绕开审批";

/** 权限门缝：该调用是否 shell 侧 OCR/截屏旁路？命中 → 拒因文案；未命中 →
 *  undefined（含非 shell 工具名、无 command 参数——零误伤）。宿主在装配
 *  computer 控制时把它接进 decideRichPermission 的 computerOcrGuard 缝。 */
export function ocrBypassDenyReason(toolName: string, input: Record<string, unknown>): string | undefined {
  if (!SHELL_TOOL_NAMES.has(toolName)) return undefined;
  const command = isRecord(input) && typeof input.command === "string" ? input.command : undefined;
  if (command === undefined) return undefined;
  return adHocOcrCommand(command) ? OCR_BYPASS_DENY_REASON : undefined;
}
