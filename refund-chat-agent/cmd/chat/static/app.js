"use strict";
// The customer's chat. Everything shown comes from the chat server; nothing here decides anything.
const $ = (id) => document.getElementById(id);
let session = null;
let current = null; // the case picked
let busy = false;
let approvalsURL = "";
// gen counts the page's fresh starts (a case picked, a reset). A turn started before one is stale: its
// stream is aborted and anything it still says is dropped, so it cannot write on the fresh page.
let gen = 0;
let turnAbort = null;

function freshStart() {
  gen++;
  if (turnAbort) turnAbort.abort();
  turnAbort = null;
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function say(cls, text) {
  const m = el("div", "msg " + cls, text);
  $("chat").appendChild(m);
  $("chat").scrollTop = $("chat").scrollHeight;
  return m;
}

// sayAs is a message with who said it on top: the front-door agent, the orchestration step, the agent.
function sayAs(cls, who, text) {
  const m = el("div", "msg " + cls);
  m.append(el("span", "who", who), document.createTextNode(text));
  $("chat").appendChild(m);
  $("chat").scrollTop = $("chat").scrollHeight;
  return m;
}

function status(text) { $("status").textContent = text; }

// stage lights where the request is on its path: 1 front door, 2 orchestration, 3 claims agent,
// 4 Billing; 0 is none.
function stage(n) {
  for (const li of $("flow").children) {
    const k = Number(li.dataset.stage);
    li.classList.toggle("active", k === n);
    li.classList.toggle("done", k < n);
  }
}

const FRONT_DOOR = "Front-door agent (third-party virtual agent, stand-in)";
const ORCHESTRATION = "Orchestration (stand-in)";

async function postJSON(path, body) {
  const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || ("HTTP " + r.status));
  return data;
}

function setInput(on) {
  $("line").disabled = !on;
  $("send").disabled = !on;
  $("line").placeholder = on ? "Say something as the customer" : (session ? "The agent is answering..." : "Pick a case first");
  if (on) $("line").focus();
}

async function loadCases() {
  const r = await fetch("api/cases");
  const cases = await r.json();
  for (const c of cases) {
    const b = el("button", "case");
    b.type = "button";
    b.appendChild(el("b", "", c.claim));
    b.appendChild(el("span", "", c.name));
    b.appendChild(el("small", "", " " + c.region + ", " + c.verification.toUpperCase() + ", " + c.disputed));
    b.addEventListener("click", () => openCase(c, b));
    $("cases").appendChild(b);
  }
}

async function openCase(c, button) {
  if (busy) return;
  document.querySelectorAll(".case").forEach((e) => e.classList.remove("active"));
  button.classList.add("active");
  freshStart();
  $("chat").replaceChildren();
  $("suggest").replaceChildren();
  Panel.clear();
  session = null;
  current = c;
  stage(0);
  setInput(false);
  status("Opening case " + c.claim + "...");
  try {
    const s = await postJSON("api/session", { claim: c.claim });
    session = s.session;
  } catch (e) {
    say("error", "Could not open the case: " + e.message);
    status("Pick a case to start.");
    return;
  }
  say("note", "Case " + c.claim + " (" + c.name + ", customer " + c.customer + "). The front-door agent and the orchestration step are scripted stand-ins for your systems; the claims agent and Billing are live.");
  sayAs("frontdoor", FRONT_DOOR, "Thanks for calling. What can I help you with today?");
  stage(1);
  for (const line of c.says) {
    const b = el("button", "", line);
    b.type = "button";
    b.addEventListener("click", () => { $("line").value = line; $("line").focus(); });
    $("suggest").appendChild(b);
  }
  status("Case " + c.claim + ": you are " + c.name + ".");
  setInput(true);
}

// readEvents reads server-sent events from a fetch response body.
async function readEvents(resp, onEvent) {
  const reader = resp.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const chunk = buf.slice(0, i);
      buf = buf.slice(i + 2);
      let name = "message", data = "";
      for (const line of chunk.split("\n")) {
        if (line.startsWith("event: ")) name = line.slice(7);
        else if (line.startsWith("data: ")) data += line.slice(6);
      }
      if (data === "") continue; // a heartbeat comment
      try { onEvent(name, JSON.parse(data)); } catch (e) { console.error("bad event", chunk, e); }
    }
  }
}

async function send(text) {
  busy = true;
  setInput(false);
  say("customer", text);
  const thinking = say("note", "The agent is working...");
  const mine = gen;
  const stale = () => mine !== gen;
  const abort = new AbortController();
  turnAbort = abort;
  let ended = false;
  try {
    const resp = await fetch("api/turn", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ session, text }), signal: abort.signal });
    if (!resp.ok) {
      const data = await resp.json().catch(() => ({}));
      throw new Error(data.error || ("HTTP " + resp.status));
    }
    await readEvents(resp, (name, d) => {
      if (stale()) return;
      switch (name) {
        case "handoff": handoff(d, thinking); break;
        case "call": Panel.call(d); if (d.tool !== "gateway_register_session") stage(4); break;
        case "result": Panel.result(d); break;
        case "check": Panel.check(d); break;
        case "reply": sayAs("agent", "Claims agent", d.text); stage(3); status("Answered in " + d.seconds.toFixed(1) + " s."); break;
        case "error": say("error", d.message); session = null; ended = true; status("The chat ended: pick the case again."); break;
        case "done": ended = true; break;
      }
    });
    if (!ended && !stale()) { say("error", "The chat server closed the stream before the turn ended."); session = null; }
  } catch (e) {
    if (!stale()) say("error", e.message);
  } finally {
    thinking.remove();
    if (turnAbort === abort) turnAbort = null;
    busy = false;
    if (!stale()) setInput(session !== null);
  }
}

// handoff is the front door passing the case on, as the chat server handed it to the claims agent:
// the brief shown is the message the agent got.
function handoff(d, thinking) {
  sayAs("frontdoor", FRONT_DOOR, "That's a refund request on claim " + d.claim + ". I'm passing you to the claims team now.");
  stage(2);
  const m = sayAs("orch", ORCHESTRATION, "Routed case " + d.claim + " (customer " + d.customer + ") to the claims agent, with the case brief:");
  m.appendChild(el("code", "", d.brief));
  $("chat").appendChild(thinking); // keep "working" last
  stage(3);
}

$("say").addEventListener("submit", (e) => {
  e.preventDefault();
  const text = $("line").value.trim();
  if (!text || !session || busy) return;
  $("line").value = "";
  send(text);
});

// Reset works mid-turn too: it is the way out of a turn that will not end.
$("reset").addEventListener("click", async () => {
  try {
    await postJSON("api/reset", {});
  } catch (e) {
    say("error", "Reset failed: " + e.message);
    return;
  }
  freshStart();
  session = null;
  current = null;
  stage(0);
  document.querySelectorAll(".case").forEach((e) => e.classList.remove("active"));
  $("chat").replaceChildren();
  $("suggest").replaceChildren();
  Panel.clear();
  setInput(false);
  status("Billing is reset. Pick a case to start.");
});

// Supervisor is the hand-off card for a refund exception the gateway holds for a supervisor: who asks,
// for what and why, and the status the call's answer gives. The supervisor decides in agent.security.
const Supervisor = {
  clear() { $("supervisor").hidden = true; },
  show(d) {
    const who = current ? current.name + " (" + current.customer + ")" : "the customer";
    $("sv-who").textContent = "The claims agent, for " + who;
    $("sv-what").textContent = "A refund exception of $" + (d.amount || 0).toLocaleString("en-US") + " on claim " + (d.claim || "?");
    $("sv-why").textContent = d.agent_reason || "(the agent gave no reason)";
    let text = "Waiting for the supervisor", tone = "wait";
    if (d.done) {
      switch (d.kind) {
        case "issued": text = "Approved: the refund was issued"; tone = "ok"; break;
        case "approval rejected": text = "Rejected by the supervisor"; tone = "deny"; break;
        case "approval timed out": text = "Timed out: nobody approved it"; tone = "deny"; break;
        default: text = "Answered: " + d.who; tone = d.tone === "ok" ? "ok" : "deny";
      }
    }
    $("sv-status").textContent = text;
    $("sv-status").className = tone;
    $("sv-open").hidden = !approvalsURL;
    if (approvalsURL) $("sv-open").href = approvalsURL;
    $("supervisor").hidden = false;
  },
};

// Panel is the live decision panel: one row per tool call, as the chat server builds it from the
// call's real answer, then held against Billing's decision log after the turn.
const Panel = {
  rows: new Map(),
  clear() { this.rows.clear(); $("panel").replaceChildren(); $("guard").textContent = ""; $("guard").className = ""; Supervisor.clear(); },
  el(id) {
    let r = this.rows.get(id);
    if (!r) {
      r = el("div", "row");
      const head = el("div", "head");
      head.append(el("span", "tool"), el("span", "amount"), el("span", "who"));
      r.append(head, el("div", "reason"), el("div", "check"));
      this.rows.set(id, r);
      $("panel").appendChild(r);
      $("right").scrollTop = $("right").scrollHeight;
    }
    return r;
  },
  // show draws a row; extra is a decision-log row no call shows, which opens no supervisor card.
  show(d, extra) {
    if (d.tool === "ToolSearch") return; // Claude Code loading its own tools: not a call to Billing or the gateway
    if (d.tool === "request_refund_exception" && !extra) Supervisor.show(d);
    const r = this.el(d.id);
    r.className = "row" + (d.tone ? " " + d.tone : "") + (d.mismatch ? " mismatch" : "");
    r.querySelector(".tool").textContent = d.tool + (d.claim ? " " + d.claim : "");
    r.querySelector(".amount").textContent = d.amount ? "$" + d.amount.toLocaleString("en-US") : "";
    r.querySelector(".who").textContent = d.who;
    r.querySelector(".reason").textContent = d.reason || "";
    const c = r.querySelector(".check");
    c.className = "check";
    c.textContent = "";
    if (d.mismatch) {
      c.textContent = "Disagrees with Billing's decision log: " + d.mismatch;
    } else if (d.checked) {
      c.classList.add("ok");
      c.textContent = "Matches Billing's decision log";
    }
  },
  call(d) { this.show(d); },
  result(d) { this.show(d); },
  check(d) {
    if (d.error) {
      $("guard").textContent = "Not checked: " + d.error;
      $("guard").className = "bad";
      return;
    }
    for (const r of d.rows || []) this.show(r);
    for (const r of d.extra || []) this.show(r, true);
    $("guard").textContent = d.mismatches ? d.mismatches + " row(s) disagree with Billing's decision log" : "Every refund row matches Billing's decision log";
    $("guard").className = d.mismatches ? "bad" : "good";
  },
};

async function loadConfig() {
  const r = await fetch("api/config");
  const cfg = await r.json();
  approvalsURL = cfg.approvals_url || "";
}

loadCases().catch((e) => say("error", "Could not load the cases: " + e.message));
loadConfig().catch((e) => say("error", "Could not load the Approvals link: " + e.message));
