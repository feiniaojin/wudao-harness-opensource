// M-Pulse P3 Plan6 T1 —— /pulse 命令族（状态卡 + mode 开关）；T5 补
// always 别名 + mode 真源统一落盘；Plan8 T1 车道化——mode 拆 main/pet 两道，默认
// 动词改走小精灵车道。设计出自 docs/superpowers/plans/2026-11-18-companion-surface-plan.md
// Task 1 / Task 5 与 2026-11-18-companion-lanes-plan.md Task 1。
//
// 语法（prefix-neighbor 纪律沿 /wish /mission；"/pulsex" 保持普通 prompt）：
//   /pulse                     → 状态卡：两车道行（小精灵 mode+接入 / 主窗口 mode+纯净）+
//                                今日心跳/预算余量/六驱动饱足条/心情/愿望冷却
//                                （runtime.snapshot() 只读面）
//   /pulse on | /pulse signal  → 小精灵道 signal（默认车道——小精灵开启陪伴；主窗不动）
//   /pulse always              → 小精灵道 always（每个空闲节拍都反思，贵，显式开）
//   /pulse off                 → 两道全 off（完全静默：不留文件不跳心跳）
//   /pulse main on|off|signal  → 主窗口道（高级——默认纯净，想要再开；不提供 always）
//   /pulse pet on|off|signal|always → 小精灵道显式
//   （Plan8.9 起没有 /pulse quiet——不存在"安静时段"这个概念了；见 decideBeat 注释）
//
// 纪律（沿 commands/*.ts 命令面范式）：
// - **状态卡零写侧**：snapshot 只读（off 亦可读——读最后落盘状态；从未启动 →
//   everStarted=false 出提示行）；mode 开关走 runtime.setMode（Plan6 T5 起 = 内存
//   立即生效 + settings.json 落盘真源统一，await 收口——写失败回执告警）。
// - 时间不入模块：nowMs 全由调用方注入（逐字节可重放）；命令自身不触发 tick。
// - 坏输入 typed discriminated result（不 throw——命令面渲染回执文本）。
// - 文案红线：面向用户的输出写收益不写实现术语（pulse_thought/affect_state/
//   circuits/modes/lanes 类词汇不出现在回执；驱动名是设计已对用户暴露的词汇面，保留）。




import { companionPort } from "../ports/companion-port.js";
import type { BeatMode, CompanionLane, CompanionSettings, CompanionSnapshot } from "../ports/companion-port.js";
/** 状态卡条形格宽（5 格 ■/□——计划文本钦定 `■■■□□ 0.62` 形）。 */
export const SATIETY_BAR_CELLS = 5;

const PULSE_USAGE =
  "用法：/pulse —— 状态卡 · /pulse on —— 小精灵开启陪伴（主动在场）· /pulse signal —— 只在有真实信号时开口 · /pulse off —— 全部静默 · /pulse main on|off —— 主窗口 · /pulse pet on|off|signal|always —— 小精灵";

/** HH:MM-HH:MM（两端各零填充 24 小时制；9:00/25:00/23:0 均非法）。 */
const QUIET_RANGE_RE = /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)$/;

/** /pulse 的解析态（bare 状态卡 / 默认道开关 / 车道显式开关 / quiet / 用法回执）。 */
export type PulseCommand =
  | { readonly kind: "status" }
  /** "on" 与 "signal" 同义——默认车道=小精灵（Plan8 T1 拍板 on=pet signal）。 */
  | { readonly kind: "signal" }
  /** Plan6 T5 别名补齐：always = 每个空闲节拍都反思（贵，显式开）——默认走小精灵道。 */
  | { readonly kind: "always" }
  /** 两道全 off（完全静默）。 */
  | { readonly kind: "off" }
  /** Plan8 T1 — 车道显式开关：main 支持 on|off|signal；pet 支持 on|off|signal|always。 */
  | { readonly kind: "lane"; readonly lane: CompanionLane; readonly mode: BeatMode }
  | { readonly kind: "usage"; readonly message: string };

/** 档位动词 → BeatMode（on=signal 同义——v1 拍板沿用）。 */
function laneModeWord(word: string): BeatMode | undefined {
  if (word === "on" || word === "signal") return "signal";
  if (word === "off") return "off";
  if (word === "always") return "always";
  return undefined;
}

/** 车道动词解析：main 三档（无 always——任务窗口克制）/ pet 四档；非法 → usage。 */
function parseLaneVerb(lane: CompanionLane, rest: string): PulseCommand {
  const word = rest.toLowerCase();
  const mode = laneModeWord(word);
  if (mode !== undefined && !(lane === "main" && mode === "always")) {
    return { kind: "lane", lane, mode };
  }
  const laneName = lane === "main" ? "主窗口" : "小精灵";
  const grammar =
    lane === "main"
      ? "主窗口车道的档位是 on / off / signal（如 /pulse main on）——主窗口不提供 always，保持任务窗口克制"
      : "小精灵车道的档位是 on / off / signal / always（如 /pulse pet signal）";
  const got = rest === "" ? "（缺档位）" : `，收到 "${rest}"`;
  return {
    kind: "usage",
    message: `⚠️ ${grammar}${got}，未生效。\n${PULSE_USAGE}`,
  };
}

export function parsePulseCommand(args: string): PulseCommand {
  const trimmed = args.trim();
  if (trimmed === "") return { kind: "status" };
  const ws = trimmed.search(/\s+/);
  const verb = (ws === -1 ? trimmed : trimmed.slice(0, ws)).toLowerCase();
  const rest = ws === -1 ? "" : trimmed.slice(ws).trim();
  // Plan8.9 —— "on" = 开启陪伴（活跃档 always）；"signal" 独立保留为克制档
  // （只在真有信号时开口）。此前 on 与 signal 同义、且 signal 是缺省档——
  // 缺省档换成 always 后，"on" 必须回到"恢复活跃"的含义，否则用户按 /pulse on
  // 反而把它调安静了。
  if (verb === "on") return { kind: "always" };
  if (verb === "signal") return { kind: "signal" };
  if (verb === "always") return { kind: "always" };
  if (verb === "off") return { kind: "off" };
  if (verb === "main" || verb === "pet") return parseLaneVerb(verb, rest);
  if (verb === "quiet") {
    // Plan8.9 —— 退役动词给专属人话（不是干巴巴的用法行）：用户令「不应该有静默期
    // 啊，我都运行它了，怎么能静默呢」——它不按钟点睡觉。
    return {
      kind: "usage",
      message: `⚠️ 没有"安静时段"这个概念了——它不会按钟点睡觉（你运行它，它就活着）。\n${PULSE_USAGE}`,
    };
  }
  return { kind: "usage", message: PULSE_USAGE };
}

/** 饱足度条形：`■■■□□ 0.62`（5 格，填充数 = round(satiety×5)）。 */
export function formatSatietyBar(satiety: number): string {
  const filled = Math.max(0, Math.min(SATIETY_BAR_CELLS, Math.round(satiety * SATIETY_BAR_CELLS)));
  return `${"■".repeat(filled)}${"□".repeat(SATIETY_BAR_CELLS - filled)} ${satiety.toFixed(2)}`;
}

/** 愿望冷却剩余的人话渲染：已就绪 / 剩余 N 分钟 / 剩余 X.Y 小时。 */
export function formatCooldown(remainingMs: number): string {
  if (remainingMs <= 0) return "已就绪";
  const minutes = Math.ceil(remainingMs / 60_000);
  if (minutes < 60) return `剩余 ${minutes} 分钟`;
  const hours = remainingMs / 3_600_000;
  return `剩余 ${hours.toFixed(1)} 小时`;
}

const MODE_LABEL: Readonly<Record<BeatMode, string>> = {
  off: "off（完全静默——不留文件不跳心跳）",
  signal: "signal（只在有真实信号时开口）",
  always: "always（主动在场——自己会想事会开口）",
};

/** 小精灵道接入态：lanes 门是真实装配门——enabled 即真源（true → 已接入）。 */
function petWiredLabel(enabled: boolean): string {
  return enabled ? "已接入" : "未接入";
}

/** 主窗道接入态：Plan8 终审拍板从 mode 派生——mode≠off 即「已接入」、off 即「纯净
 *  （保障任务质量）」。此前读 lanes.main 位，但 /pulse main on 后 mode=signal 而
 *  位仍 false，状态卡会写出「signal · 纯净」的自相矛盾；主窗装配本就由 mode 驱
 *  动，lanes 门仅小精灵道继续使用。用户语，不写 lanes 一类实现词；off 的收益注明
 *  「保障任务质量」（Plan8 T5），与状态卡两行对照读得出默认分工。 */
function mainWiredLabel(mode: BeatMode): string {
  return mode === "off" ? "纯净（保障任务质量）" : "已接入";
}

/** 状态卡渲染（纯函数——快照字段全量落卡；未启动 → 提示行收尾）。Plan8 T1 起单
 *  「模式」行升为两车道行：小精灵 mode+接入、主窗口 mode+纯净。 */
export function formatPulseStatus(snap: CompanionSnapshot): string {
  const lines = [
    "💓 宠物状态卡",
    `  小精灵：${MODE_LABEL[snap.laneModes.pet]} · ${petWiredLabel(snap.laneEnabled.pet)}`,
    `  主窗口：${MODE_LABEL[snap.laneModes.main]} · ${mainWiredLabel(snap.laneModes.main)}`,
    `  今日心跳：${snap.beatsToday}/${snap.maxBeatsPerDay}`,
    `  预算余量：${snap.budgetRemainingPermil}/${snap.dailyCapPermil}`,
    "  驱动饱足度：",
  ];
  for (const d of snap.drives) {
    // 列宽 9：六驱动后最长 id=understand（9 字符）——原 7 会顶歪条形对齐。
    lines.push(`    ${d.drive.padEnd(9)}${formatSatietyBar(d.satiety)}`);
  }
  lines.push(
    `  心情：${snap.moodLabels.length > 0 ? snap.moodLabels.join("+") : "平静"}`,
    `  愿望冷却：${formatCooldown(snap.wishCooldownRemainingMs)}`,
  );
  // 宽判（!= null）：tests 夹具/旧档快照可缺 brainWaves 面（undefined≠null
  // 的窄判会炸卡——与 web 侧 BrainStatusLive 方法缺场守卫同类的健壮性面）。
  if (snap.brainWaves != null && snap.brainWaves.edgesTouched > 0) {
    // M-Fly L3 —— 脑波行（本拍流过的真实突触数——「每次心动真的过了一些突触」
    // 的读出面；resonance 人话不带机制词）。
    lines.push(
      `  脑波：${snap.brainWaves.resonance !== "" ? snap.brainWaves.resonance : "低低地响着"}`
      + `（${snap.brainWaves.edgesTouched} 个真实突触参与）`,
    );
    // M-Fly L72 —— 全脑走向行（空串=静息不硬凑）。
    if ((snap.brainWaves.regionLine ?? "") !== "") {
      lines.push(`  全脑：${snap.brainWaves.regionLine}`);
    }
    // 悟道脑 W1-W7 读出行（全部宽判：夹具/旧档缺场不渲染——0.5.52 炸卡
    //  教训：新字段可选、读取必宽判）。
    const extraLines: readonly [string, string | undefined][] = [
      ["想起", snap.brainWaves.recallLine],
      ["咀嚼", snap.brainWaves.chewLine],
      ["心结", snap.brainWaves.complexLine],
      ["全脑场", snap.brainWaves.fieldLine],
      ["世界", snap.brainWaves.worldSurpriseLine],
    ];
    for (const [label, line] of extraLines) {
      if (line !== undefined && line !== "") lines.push(`  ${label}：${line}`);
    }
  }
  if (snap.brain != null) {
    // 文案只写事实（用户可见「果蝇大脑打进去了」的判定面）；缺席不渲染
    // ——回落 literature 表是内部纪律不上用户面。
    lines.push(
      `  果蝇大脑：${snap.brain.datasets.join("+")} · ${snap.brain.neurons} 神经元 · ${snap.brain.edges} 连接`
      + (snap.brain.danDopamineVerified ? " · 多巴胺神经元 100% 交叉验证" : ""),
    );
  }
  if (!snap.everStarted) {
    lines.push("  它还没有开始记录——/pulse on 开启后，从第一次心跳起开始留下痕迹。");
  }
  return lines.join("\n");
}

/** runPulseCommand 的依赖面（repl 分发注入真 runtime；测试可注桩）。Plan8 T1 起
 *  setMode/getMode 车道化（单参面 = 本车道别名，缺省 main）。 */
export interface PulseRuntimeFace {
  setMode(lane: CompanionLane, mode: BeatMode): Promise<void>;
  setMode(mode: BeatMode): Promise<void>;
  getMode(): BeatMode;
  getMode(lane: CompanionLane): BeatMode;
  snapshot(): Promise<CompanionSnapshot>;
}

/** /pulse 命令面（repl 分发调用）：解析→状态卡/开关/quiet→回执文本（不 throw；
 *  底层 store/fs 异常由调用方回执，本函数只渲染 typed result）。时间不入本函数——
 *  状态卡读的是 runtime 自带注入钟的快照面（命令不另立第二时钟）。mode 开关 await
 *  runtime.setMode 的写盘承诺（Plan6 T5 真源统一：内存 + settings.json 一致落定
 *  后才出回执；写失败上抛由 repl 告警）。 */
export async function runPulseCommand(args: {
  readonly runtime: PulseRuntimeFace;
  /** 工作区根（settings 落盘路径 = rootDir/.wudao/companion——与 runtime 同点）。 */
  readonly rootDir: string;
  readonly args: string;
}): Promise<string> {
  const parsed = parsePulseCommand(args.args);
  if (parsed.kind === "usage") return parsed.message;
  if (parsed.kind === "status") {
    return formatPulseStatus(await args.runtime.snapshot());
  }
  if (parsed.kind === "always") {
    await args.runtime.setMode("pet", "always");
    return `✅ 小精灵开启陪伴（默认车道）——它自己会想事、会开口（每次开口都算数：任务红线、纠正回退、情绪起伏、它自己的好奇心），主窗口保持纯净不受打扰。想让它只在真有信号时开口：/pulse signal。查看现状：/pulse`;
  }
  if (parsed.kind === "signal") {
    await args.runtime.setMode("pet", "signal");
    return `✅ 小精灵切换到 signal（只在有真实信号时开口）——任务红线、纠正回退、情绪起伏、愿望亏欠，这些时刻它才会说话；其余时间安静。恢复活跃：/pulse on。查看现状：/pulse`;
  }
  if (parsed.kind === "off") {
    // 两道全 off：小精灵与主窗口一起完全静默。
    await args.runtime.setMode("main", "off");
    await args.runtime.setMode("pet", "off");
    return `✅ 陪伴已全部安静——小精灵和主窗口都完全静默：不留文件、不跳心跳、零痕迹（已有历史保留不动）。随时 /pulse on 唤醒小精灵。`;
  }
  if (parsed.kind === "lane") {
    if (parsed.lane === "main") {
      if (parsed.mode === "off") {
        await args.runtime.setMode("main", "off");
        return `✅ 主窗口恢复纯净——不再有它的念头注入（小精灵不受影响，照常陪伴）。查看现状：/pulse`;
      }
      await args.runtime.setMode("main", parsed.mode);
      return `✅ 主窗口也有它了——有真实信号才开口（想恢复纯净用 /pulse main off）。查看现状：/pulse`;
    }
    if (parsed.mode === "off") {
      await args.runtime.setMode("pet", "off");
      return `✅ 小精灵安静下来——完全静默（主窗口不受影响）。随时 /pulse on 唤醒。`;
    }
    if (parsed.mode === "always") {
      await args.runtime.setMode("pet", "always");
      return `✅ 小精灵切换到 always（始终在场）——每个空闲节拍都反思——贵，显式开。查看现状：/pulse`;
    }
    await args.runtime.setMode("pet", "signal");
    return `✅ 小精灵开启陪伴——它在有真实信号时才开口说话。查看现状：/pulse`;
  }
  // Plan8.9 —— 安静时段命令整个退役（用户令「不应该有静默期啊」）。到这里的分支
  // 只可能是 usage（解析面已把其余动词全收走）——给一句人话而不是落到"什么都没发生"。
  return `⚠️ 没有"安静时段"这个概念了——它不会按钟点睡觉。\n${PULSE_USAGE}`;
}
