(() => { let n = 0; const cbs = {}; const listens = {};
  window.__petShim = { emit(event, payload) { const id = listens[event]; if (id && cbs[id]) cbs[id]({ event, payload, id }); } };
  window.__TAURI_INTERNALS__ = {
    transformCallback(cb) { cbs[++n] = cb; return n; },
    invoke: async (cmd, args) => { if (cmd === "plugin:event|listen") { listens[args.event] = args.handler; return 1; }
      if (cmd === "plugin:event|unlisten") return null; if (cmd === "get_pet_skin") return "default"; return null; },
  }; })();
