// P4 engine 迁包 shim：companion 保面 re-export（LESSON_*/extract*
// 单源在私有接线包——engine 不得 import 私有仓，缝 6；本面由 cli 保）。
// 开源断连弧：私有包 import 改经 companion-bridge（在场=真面直通 /
// 缺席=降级镜像——常量为逐字冻结协议值，加载期漂移断言兜底）。
import "./kernel-bindings.js";
export * from "@wudao-org/engine/services/longterm-memory";
export {
  LESSON_IMPERATIVE_MARKERS, LESSON_CORRECTIVE_MARKERS, LESSON_MIN_CHARS, LESSON_MAX_CHARS,
  LTS_MEMORY_CAPTURE_MAX_PER_SESSION, extractLessonCandidates,
} from "./companion-bridge.js";
