// P4 engine 迁包 shim（kernel-architecture T4.1）：实体在
// packages/engine/src/outline/tool.ts（tree-sitter 依赖只进 engine，core 保持
// 零依赖）；evals 的 live 套件经本 shim 挂 outline 工具，不走 engine 深径
// （spec §5.5 入口/薄面边界），与 prompt/tools 等既有 shim 同形。
import "./kernel-bindings.js";
export * from "@wudao-org/engine/outline/tool";
