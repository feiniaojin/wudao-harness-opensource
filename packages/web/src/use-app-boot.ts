// 145 下弧③（App 三壳拆分，纯搬家）：App 的连接期接线族自 App.tsx 外提
// ——slash 命令表拉取/主题出厂章/settingsStatus 双门（向导门 + 简洁·高级
// 壳解析 + 主题三态重应用）/refreshGateStatus 就地重读缝/输入历史 seed/
// 主题翻转钮。状态本尊留 App（共享 state 留装配层纪律），本钩子经 setter
// 缝回写；效应声明序随原位（commands → theme stamp → settingsStatus →
// promptHistory——首上 wire 的 op[0] 恒为 listSlashCommands 的测试缝），
// 行为与注释零变。
import { useCallback, useEffect } from "react";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import type { SettingsStatus, SlashCommandInfo, UiClient, UiSnapshot } from "./protocol.js";
import { applyAccent, applyTheme, readAccent, readTheme, type ThemeName } from "./theme.js";
import { wizardShouldShow } from "./wizard.js";
import type { InputHistory } from "./input-state.js";
import { mergeLoadedHistory } from "./input-state.js";
import type { NotifyFn } from "./notice-variant.js";

export interface AppBootInput {
  readonly client: UiClient;
  readonly connection: UiSnapshot["connection"];
  readonly notify: NotifyFn;
  readonly setCommands: Dispatch<SetStateAction<readonly SlashCommandInfo[]>>;
  readonly setGateStatus: Dispatch<SetStateAction<SettingsStatus | null>>;
  readonly setWizardGate: Dispatch<SetStateAction<"checking" | "show" | "done">>;
  readonly setUiMode: Dispatch<SetStateAction<"simple" | "buddy" | "advanced">>;
  readonly setInputHistory: Dispatch<SetStateAction<InputHistory>>;
  /** F5/ui-review-r4 I2 的陈旧回复卫兵 ref（App 创建、翻转钮与本族共享）。 */
  readonly themeTouched: MutableRefObject<boolean>;
  readonly accentTouched: MutableRefObject<boolean>;
}

/** App 的连接期接线族（自 App.tsx 外提，行为零变）。 */
export function useAppBoot(input: AppBootInput) {
  const { client, connection, notify, setCommands, setGateStatus, setWizardGate, setUiMode, setInputHistory, themeTouched, accentTouched } = input;

  // The slash-command registry (the menu + /help data) — fetched from the
  // driver on every (re)connect (skills may have loaded since last time).
  useEffect(() => {
    if (connection !== "connected") return;
    let cancelled = false;
    client
      .listSlashCommands()
      .then((rows) => {
        if (!cancelled) setCommands(rows);
      })
      .catch(() => { /* the menu simply stays empty; submits still work */ });
    return () => {
      cancelled = true;
    };
  }, [client, connection]);

  // M64-visual §4: the factory theme stamp at mount (main.tsx does the same
  // at first paint); a runtime toggle from a previous mount stays (readTheme
  // resolves the live attribute). 弧 T1 用户裁定 12-17 官网视觉语言：工厂
  // 缺省主题=浅色（readTheme 缺省翻 light，本处随源）。The accent's factory
  // default is green (spec §1).
  useEffect(() => {
    applyTheme(readTheme());
    applyAccent(readAccent());
  }, []);

  // M63 §C+§D: one settingsStatus fetch feeds BOTH the wizard gate (resolved
  // once per mount — a ready matrix never re-checks, so the wizard cannot pop
  // back up mid-session) and the 简洁/高级 shell resolution (every
  // reconnect). Declared AFTER the slash-commands effect so the first op on
  // the wire stays listSlashCommands (the tests' op[0] seam);
  // a failure keeps the advanced default and closes the gate (enhancement,
  // not a blocker).
  useEffect(() => {
    if (connection !== "connected") return;
    let cancelled = false;
    client
      .settingsStatus()
      .then((s) => {
        if (cancelled) return;
        setGateStatus(s);
        setWizardGate((gate) =>
          gate === "checking"
            ? wizardShouldShow({ providers: s.providers, wizardCompletedVersion: s.settings.wizardCompletedVersion })
              ? "show"
              : "done"
            : gate,
        );
        setUiMode(s.settings.uiDefaultMode ?? "advanced");
        // M64-visual §4: the theme/accent tri-state — null resolves the
        // factory default; an explicit value wins. 弧 T1 用户裁定 12-17
        // 官网视觉语言：null 缺省由 dark 翻为 light（与 readTheme/
        // storedTheme 同源——三缝一致，浅色=出厂主题）。The theme toggle
        // PERSISTS every flip, so a reconnect reply cannot stomp a live
        // choice (only a failed write reverts, below). F5: a flip BEFORE
        // this reply lands (themeTouched) skips the re-apply entirely — the
        // click owns the session, exactly like the uiMode guard above it.
        // ui-review-r4 I2: the accent pick gets the same guard
        // (accentTouched) — it ran unconditionally, so a blue pick raced by
        // a stale reply reverted to green.
        if (!themeTouched.current) applyTheme(s.settings.uiTheme ?? "light");
        if (!accentTouched.current) applyAccent(s.settings.uiAccent ?? "green");
      })
      .catch(() => {
        if (!cancelled) {
          setWizardGate((gate) => (gate === "checking" ? "done" : gate));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [client, connection, setGateStatus, setWizardGate, setUiMode, themeTouched, accentTouched]);

  const refreshGateStatus = useCallback((): void => {
    client
      .settingsStatus()
      .then((s) => {
        setGateStatus(s);
        // 144 P4 §1（模式切换去重载）：uiMode 的重应用不再只住挂载/重连效应
        //——向导完成（ui.defaultMode=simple 的落盘点）也走本缝，壳随读到的
        // 持久真值就地翻面，不再「下次打开才生效」（审计 144 根因 1 的残留
        // 半口）。回执先落盘后重读，读到的一定是刚写的值——chip 流同值幂等。
        setUiMode(s.settings.uiDefaultMode ?? "advanced");
      })
      .catch(() => { /* the banner decision keeps the last known matrix */ });
  }, [client, setGateStatus, setUiMode]);

  // doc-138 — the submitted-prompt history lives in App (not inside InputBox):
  // an ask/modal takeover, a session switch, or a mode swap each REMOUNTS the
  // composer, and a fresh mount reset the in-memory history every time (the
  // TUI's "held HERE not inside TextInput so it survives unmounts" precedent,
  // tui/app.tsx). Seeded from the server's project history at (re)connect —
  // the SAME <WUDAO_GLOBAL_HOME>/history.jsonl every web submit now appends
  // into server-side — so a reopened session recalls its earlier prompts.
  // mergeLoadedHistory merges UNDER whatever this mount already holds (a
  // submit that raced the fetch wins; a mid-recall pointer is never yanked).
  useEffect(() => {
    if (connection !== "connected") return;
    let cancelled = false;
    client
      .promptHistory()
      .then((texts) => {
        if (!cancelled && texts.length > 0) setInputHistory((cur) => mergeLoadedHistory(cur, texts));
      })
      .catch(() => { /* an old server / a failed read: recall stays session-local */ });
    return () => {
      cancelled = true;
    };
  }, [client, connection]);

  // M64-visual §4: the theme topbar button — optimistic flip persisted through
  // the ui.theme allowlist; a failed write reverts (the flip and its
  // persistence are one gesture).
  const onToggleTheme = useCallback((): void => {
    themeTouched.current = true; // F5: the reply still in flight must not stomp this flip
    const prev = readTheme();
    const next: ThemeName = prev === "dark" ? "light" : "dark";
    applyTheme(next);
    void client
      .settingsSet("ui.theme", next)
      .then(() => notify(`主题 → ${next === "dark" ? "暗色" : "浅色"}`))
      .catch((e: unknown) => {
        applyTheme(prev);
        notify(`主题切换未保存：${e instanceof Error ? e.message : String(e)}`, "warn");
      });
  }, [client, notify, themeTouched]);

  return { refreshGateStatus, onToggleTheme };
}
