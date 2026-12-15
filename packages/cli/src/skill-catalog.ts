// P4 engine 迁包 shim（kernel-architecture T4.1）+ 调研 141 #2：实体在
// packages/engine/src/services/skill-catalog.ts；本文件保旧路径习惯
// （evals/测试经 wudao-harness/skill-catalog 引用）。
import "./kernel-bindings.js";
export * from "@wudao-org/engine/services/skill-catalog";
