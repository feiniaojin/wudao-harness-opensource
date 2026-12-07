// P4 engine 迁包 shim（kernel-architecture T4.1）：实体已迁
// packages/engine/src/services/persistent-shell-tools.ts；本文件保旧路径与旧导出面（cli 内部与
// tests 的既有 import 零改动），并在加载时确保端口装配（kernel-bindings）。
import "./kernel-bindings.js";
export * from "@wudao-org/engine/services/persistent-shell-tools";
