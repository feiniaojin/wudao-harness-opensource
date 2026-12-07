// engine/viewmodel/composer-view —— 输入框 chips（权限档/模型/强度/语言）的
// 投影纯函数（spec §5、P5 T5.1）。输入 = web 状态树的 DriverStatus 模型面切片；
// 产出 = InputBox/SimpleComposer 的 chips 只读视图。无 IO、确定性、表驱动可测。
//
// 档位词汇（modeLabel/cycleMode）当前与 web protocol-core.ts 的同名函数
// 逐字对齐（twin 纪律）；T5.2 协议类型下沉 engine/protocol 后，protocol/core
// 是唯一事实源，本模块改 import（见 TODO 注）。

/** 权限档值（PROTOCOL "setMode" 的四值域；结构兼容 protocol Mode）。 */
export type ComposerMode = "workspace" | "ask" | "auto" | "plan";

/** 档位的显示词（0.3.13：workspace 显示为 accept——与 CLI modeLabel 同规则；
 *  档位 VALUE 持久化与 wire 协议不动）。 */
export function composerModeLabel(mode: ComposerMode): string {
  return mode === "workspace" ? "accept" : mode;
}

/** shift+tab 的四档循环序（workspace → ask → auto → plan → workspace，
 *  与 CLI 同停序）。 */
export function cycleComposerMode(mode: ComposerMode): ComposerMode {
  return mode === "workspace" ? "ask" : mode === "ask" ? "auto" : mode === "auto" ? "plan" : "workspace";
}

/** 模型块的 chips 切片（结构兼容 DriverStatus["model"]）。 */
export interface ComposerModelSlice {
  readonly label: string;
  readonly provider?: string;
  /** 会话生效的推理档（缺省 = 无绑定，chip 走占位）。 */
  readonly effort?: string;
  readonly choices: readonly {
    readonly provider: string;
    readonly model: string;
    readonly source: string;
    readonly contextLength?: number;
  }[];
}

/** 语言档的 chips 切片（结构兼容 DriverStatus["language"]）。 */
export interface ComposerLanguageSlice {
  readonly reply: "auto" | "on" | "off";
  readonly reasoning: "auto" | "zh" | "en" | "off";
}

/** projectComposerView 的 status 输入切片（DriverStatus 的 chips 相关面）。 */
export interface ComposerViewStatusSlice {
  readonly mode?: ComposerMode;
  readonly model?: ComposerModelSlice | null;
  readonly language?: ComposerLanguageSlice;
}

/** chips 一次投影出的只读视图。 */
export interface ComposerView {
  /** 权限档：值 + 显示词 + 下一档（shift+tab 的循环序）。 */
  readonly mode: { readonly value: ComposerMode; readonly label: string; readonly next: ComposerMode };
  /** 模型 chip：null = 无模型面（老 server/未上报——chip 隐藏）。 */
  readonly model: {
    readonly label: string;
    readonly provider: string | undefined;
    readonly effort: string | undefined;
    readonly choices: ComposerModelSlice["choices"] | undefined;
  } | null;
  /** 语言 chip：undefined = 老 server 无 language 面（chip 隐藏）。 */
  readonly language: ComposerLanguageSlice | undefined;
}

/** 输入框 chips 的投影器（spec §5 契约第二器）。
 *  status = 状态帧切片；model = 生效模型块（车道视图的调用方先解好
 *  「车道 model ?? 主车道 model」的回落——0.5.11 报障修的既有规则），
 *  缺省回落 status.model（主车道视图的常态路径）。 */
export function projectComposerView(
  status: ComposerViewStatusSlice,
  model?: ComposerModelSlice | null,
): ComposerView {
  const value = status.mode ?? "workspace";
  const effective = model ?? status.model ?? null;
  return {
    mode: { value, label: composerModeLabel(value), next: cycleComposerMode(value) },
    model:
      effective === null
        ? null
        : {
            label: effective.label,
            provider: effective.provider,
            effort: effective.effort,
            choices: effective.choices,
          },
    language: status.language,
  };
}
