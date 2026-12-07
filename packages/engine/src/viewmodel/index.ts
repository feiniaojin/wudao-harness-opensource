// engine/viewmodel —— 终端/浏览器 View 的共享投影面（spec §5、§5.5）。
// P5 落三个投影纯函数（projectSessionView/ComposerView/PetView）+ web 瘦身；
// P4 先收 View 与 engine 共享的纯模块（theme 常量、输入框状态常量、文件卡
// 纯函数——原长在 cli/src/tui/，engine 侧消费迫使下沉，§2.5 Q1 的纯面例外）。
//
// 投影位置铁律（spec §5 定谳）：web/cli 终端 View 引用本包、在渲染进程本地
// 对状态流跑投影——线上跑的仍是增量帧，engine 侧不做投影下发。
export * from "./theme.js";
export * from "./input-state.js";
export * from "./file-icons.js";
export * from "./session-view.js";
export * from "./composer-view.js";
export * from "./pet-view.js";
