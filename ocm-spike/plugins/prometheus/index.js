// ocm-spike/plugins/prometheus/index.js
// OCM-06 slice. Scoped to the prometheus provider only.
const textOf = (m) => typeof m?.content === "string" ? m.content
  : (m?.content ?? []).filter((p) => p?.type === "text").map((p) => p.text).join(" ");

export default {
  id: "prometheus",
  async setup(ctx) {
    const only = { providerID: "prometheus" };

    await ctx.session.hook("http.request", (event) => {
      event.request.headers.set("X-Prometheus-Session", event.sessionID);
      event.request.headers.set("X-Prometheus-Kind", event.kind);
      // Project name for Qwen docking. ONLY a real string is ever sent: ctx.worktree
      // is an API object, and String() on it produced "[object Object]" as a name.
      const loc = (ctx.location && typeof ctx.location === "object") ? ctx.location : {};
      const proj = (loc.project && typeof loc.project === "object") ? loc.project : {};
      const pick = (...vals) => vals.find((v) => typeof v === "string" && v.trim()) || "";
      // Verified (opencode v2.6.6): ctx.location = { directory, project: { id, directory, canonical } }.
      // Prefer the project root over the session cwd, so a subfolder session still docks to the project.
      const name = pick(proj.directory, proj.canonical, loc.directory);
      if (name) event.request.headers.set("X-Prometheus-Project", name);

    }, only);

    // A retried request could submit the same prompt to the tab twice.
    await ctx.session.hook("retry", (event) => {
      event.decision = { retry: false };
    }, only);

    // Name the session locally: no model call, no browser traffic.
    await ctx.session.hook("title", (event) => {
      const first = (event.messages ?? []).find((m) => m.role === "user");
      event.result = textOf(first).replace(/\s+/g, " ").trim().slice(0, 50) || "Prometheus session";
    }, only);
  },
};