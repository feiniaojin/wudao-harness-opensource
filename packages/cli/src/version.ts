// P4 engine 迁包 shim：VERSION 字面量留在 cli（check-version-positions
// 版本位门读此处字面量——门本身钉死与 engine/package.json 等十位一致）；
// 其余成员 re-export engine。
export const VERSION = "0.5.72";
export { maxTurns, defaultMaxSlices } from "@wudao-org/engine/services/version";
