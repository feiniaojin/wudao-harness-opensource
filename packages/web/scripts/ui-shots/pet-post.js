(() => {
  const st = new URLSearchParams(location.search).get("st") || "idle";
  const idle = { busy: false, pendingPermission: false, reasoningActive: false, answerTail: "", busyToolCount: 0, busyNarration: null, workKind: null, ask: null, model: "deepseek-v4-flash", effort: "medium", workspaceName: "wudao-harness", workspacePath: null, modelChoices: null, recentWorkspaces: null };
  if (st === "ask") window.__petShim.emit("wudao-pet-state", { ...idle, pendingPermission: true, ask: { toolName: "bash", summary: "pnpm -C packages/web vitest run tokens", canAlways: true } });
  if (st === "ans") window.__petShim.emit("wudao-pet-state", { ...idle, busy: true, answerTail: "圆角收口好了。旧断言已改成规则本身，184 个测试文件全绿。下一处值得看的是 chip 的字重，要我顺手收了吗？" });
  // 探针底：真实宠物窗透明露桌面；这里垫一张「桌面壁纸」渐变在精灵之下（z=-1）
  const wall = document.createElement("div");
  wall.setAttribute("style", "position:fixed;inset:0;z-index:-1;background:radial-gradient(80% 60% at 20% 10%,rgba(240,170,110,.6),transparent 60%),radial-gradient(90% 70% at 85% 30%,rgba(70,120,200,.65),transparent 62%),linear-gradient(160deg,#2a3644,#14201c)");
  document.body.appendChild(wall);
  const el = document.querySelector(".pet-sprite-img"); const root = document.querySelector("[data-pet-root]");
  const cs = el ? getComputedStyle(el) : null; const b = el ? el.getBoundingClientRect() : null;
  return JSON.stringify({ st, ua: navigator.userAgent.replace(/^.*AppleWebKit\//, "WebKit/"), filter: cs && cs.filter, sprite: b && [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)], root: root && Math.round(root.getBoundingClientRect().width) });
})();
