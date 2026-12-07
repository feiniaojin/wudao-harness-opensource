// P4 engine 迁包 shim（kernel-architecture T4.1）：实体已迁
// packages/engine/src/commands/wish.ts；本文件保旧路径与旧导出面（cli 内部与
// tests 的既有 import 零改动），并在加载时确保端口装配（kernel-bindings）。
// 开源断连弧：手势行 kind 常量改经 companion-bridge 镜像（逐字冻结协议值，
// 开发树加载期漂移断言兜底——与私有仓 runtime 面等价）。
import "../kernel-bindings.js";
export * from "@wudao-org/engine/commands/wish";
export { WISH_ADOPTED_EVENT_KIND, WISH_IGNORED_EVENT_KIND } from "../companion-bridge.js";
