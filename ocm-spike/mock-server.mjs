// ocm-spike/mock-server.mjs
// OCM-01 Spike A — scripted, zero-AI stand-in for the future /v1 facade.
// Request without a tool result -> returns a write tool_call.
// Request WITH the tool result  -> returns final text. Stateless, retry-safe.
import http from "node:http";
import { existsSync } from "node:fs";

const PORT = 4599;
const API_KEY = "spike-key";
const FILE_PATH = "C:/Users/Picka/Desktop/ocm-spike/spike-proof.txt";
const FILE_CONTENT = "Spike A passed: opencode wrote this file with zero AI.\n";
const CALL_ID = "call_spike_write_1";
const ARGS_JSON = JSON.stringify({ path: FILE_PATH, content: FILE_CONTENT });
const FINAL_TEXT = "SPIKE COMPLETE: the write tool ran and its result reached the mock. Zero AI involved.";

const ts = () => new Date().toISOString().slice(11, 19);
const log = (...a) => console.log(ts(), ...a);
const created = Math.floor(Date.now() / 1000);
const base = { id: "chatcmpl-spike", created, model: "mock" };

function toolResultMessage(body) {
  return (body.messages || []).find(m => m && m.role === "tool" && m.tool_call_id === CALL_ID);
}
function summarize(body) {
  return (body.messages || []).map(m => {
    let s = m.role;
    if (Array.isArray(m.tool_calls) && m.tool_calls.length)
      s += "[" + m.tool_calls.map(t => (t.function && t.function.name) || "?").join(",") + "]";
    if (m.role === "tool") s += "(id:" + m.tool_call_id + ")";
    return s;
  }).join(" | ");
}
function sendJSON(res, code, obj) {
  const data = JSON.stringify(obj);
  res.writeHead(code, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) });
  res.end(data);
}
function sse(res, events) {
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", "Connection": "keep-alive" });
  for (const e of events) res.write("data: " + JSON.stringify(e) + "\n\n");
  res.write("data: [DONE]\n\n");
  res.end();
}
function toolCallMessage() {
  return { role: "assistant", content: null, tool_calls: [{ id: CALL_ID, type: "function", function: { name: "write", arguments: ARGS_JSON } }] };
}

function handleCompletions(res, body) {
  const result = toolResultMessage(body);
  const stream = body.stream === true;
  log("POST /chat/completions", "stream=" + stream, "tools=" + (body.tools || []).length, "messages:", summarize(body));

  // Auxiliary requests (title/summary) carry no tools. Never send them actions.
  if (!Array.isArray(body.tools) || body.tools.length === 0) {
    log("-> auxiliary request (no tools): plain text only");
    const auxText = "Spike A";
    if (stream) {
      sse(res, [
        { ...base, object: "chat.completion.chunk", choices: [{ index: 0, delta: { role: "assistant", content: auxText }, finish_reason: null }] },
        { ...base, object: "chat.completion.chunk", choices: [{ index: 0, delta: {}, finish_reason: "stop" }] }
      ]);
    } else {
      sendJSON(res, 200, { ...base, object: "chat.completion", choices: [{ index: 0, message: { role: "assistant", content: auxText }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
    }
    return;
  }

  if (!result) {
    log("-> scripted tool_call: write", FILE_PATH);
    if (stream) {
      sse(res, [
        { ...base, object: "chat.completion.chunk", choices: [{ index: 0, delta: { role: "assistant", tool_calls: [{ index: 0, id: CALL_ID, type: "function", function: { name: "write", arguments: "" } }] }, finish_reason: null }] },
        { ...base, object: "chat.completion.chunk", choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: ARGS_JSON } }] }, finish_reason: null }] },
        { ...base, object: "chat.completion.chunk", choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] }
      ]);
    } else {
      sendJSON(res, 200, { ...base, object: "chat.completion", choices: [{ index: 0, message: toolCallMessage(), finish_reason: "tool_calls" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
    }
    return;
  }

  log("-> tool result received:", JSON.stringify(result.content));
  const wrote = existsSync(FILE_PATH);
  log(wrote ? "-> FILE VERIFIED on disk: " + FILE_PATH : "-> FILE MISSING: " + FILE_PATH);
  const finalText = wrote
    ? FINAL_TEXT
    : "SPIKE FAILED: the tool result came back but no file was written. Read the tool result printed in the mock console.";
  log("-> serving final text");
  if (stream) {
    sse(res, [
      { ...base, object: "chat.completion.chunk", choices: [{ index: 0, delta: { role: "assistant", content: finalText }, finish_reason: null }] },
      { ...base, object: "chat.completion.chunk", choices: [{ index: 0, delta: {}, finish_reason: "stop" }] }
    ]);
  } else {
    sendJSON(res, 200, { ...base, object: "chat.completion", choices: [{ index: 0, message: { role: "assistant", content: finalText }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
  }
}

http.createServer((req, res) => {
  const url = (req.url || "").split("?")[0];
  if (url !== "/v1/models" && url !== "/v1/chat/completions") { log(req.method, url, "-> 404"); return sendJSON(res, 404, { error: { message: "not found" } }); }
  if ((req.headers.authorization || "") !== "Bearer " + API_KEY) { log(req.method, url, "-> 401"); return sendJSON(res, 401, { error: { message: "invalid api key" } }); }

  if (req.method === "GET" && url === "/v1/models") {
    log("GET /v1/models -> mock");
    return sendJSON(res, 200, { object: "list", data: [{ id: "mock", object: "model", created, owned_by: "prometheus" }] });
  }
  if (req.method === "POST" && url === "/v1/chat/completions") {
    let raw = "";
    req.on("data", c => { raw += c; });
    req.on("end", () => {
      let body;
      try { body = JSON.parse(raw); } catch { return sendJSON(res, 400, { error: { message: "invalid JSON" } }); }
      handleCompletions(res, body);
    });
    return;
  }
  sendJSON(res, 405, { error: { message: "method not allowed" } });
}).listen(PORT, "127.0.0.1", () => {
  log("Mock /v1 listening on http://127.0.0.1:" + PORT + "/v1 — waiting for opencode");
});