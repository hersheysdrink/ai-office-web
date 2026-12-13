"use strict";
const cfg = window.AI_OFFICE_CONFIG || {};
const $ = (id) => document.getElementById(id);
let meeting = false;
let meetingTurns = Number(sessionStorage.getItem("meeting_turns") || 4);
if (![4, 6, 8].includes(meetingTurns)) meetingTurns = 4;

function token() { return sessionStorage.getItem("session_token"); }
function logout() {
  sessionStorage.removeItem("session_token");
  $("main-screen").hidden = true;
  $("login-screen").hidden = false;
  $("logout").hidden = true;
}
async function api(path, options = {}) {
  const res = await fetch(cfg.RELAY_BASE_URL + path, {
    ...options,
    headers: { "Content-Type": "application/json",
               ...(token() ? { Authorization: "Bearer " + token() } : {}),
               ...(options.headers || {}) },
  });
  if (res.status === 401) { logout(); throw new Error("로그인이 만료됐어요."); }
  if (!res.ok) throw new Error("요청 실패: " + res.status);
  return res.json();
}
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function stripFirstHeader(text) {
  return String(text || "").replace(/^\[자동 회의 1\/\d+\] 주제:\s*[^\n]*\n?/, "");
}
function agentOf(item) {
  return item.source === "pickle"
    ? { cls: "pickle", name: "피클 AI", avatar: "피" }
    : { cls: "muse", name: "메타 뮤즈", avatar: "뮤" };
}
function bubble(cls, name, avatar, text, badge) {
  return `<div class="bubble-row ${cls}">${avatar ? `<div class="avatar">${esc(avatar)}</div>` : ""}
    <div class="bubble"><div class="name">${esc(name)}</div>${badge || ""}${esc(text)}</div></div>`;
}
function renderItems(el, items) {
  const html = [];
  for (const item of items) {
    const isMeeting = item.meeting_id && item.max_turns >= 2;
    const badge = isMeeting
      ? `<div class="meeting-badge">회의 ${item.turn_index}/${item.max_turns}</div>` : "";
    if (isMeeting && item.turn_index >= 2) {
      // Fold relay turns into a center badge, no yellow bubble, no expand.
      const nextName = item.source === "pickle" ? "피클AI" : "메타 뮤즈";
      html.push(`<div class="badge">🤝 회의 ${item.turn_index}/${item.max_turns} · ${nextName}에게 전달 중</div>`);
    } else {
      html.push(bubble("me", "나", "", isMeeting ? stripFirstHeader(item.message) : item.message, badge));
    }
    if (item.reply) {
      const a = agentOf(item);
      html.push(bubble(a.cls, a.name, a.avatar, item.reply, badge));
    }
  }
  el.innerHTML = html.join("");
  const waiting = items.some((i) => i.status === "pending");
  $("status-line").textContent = waiting ? "다음 답변을 기다려요" : "";
}
async function loadReplies() {
  if (!token()) return;
  const data = await api("/api/muse-chat/replies");
  renderItems($("replies"), data.items);
  const unacked = data.items.filter((i) => !i.acked).map((i) => i.id);
  if (unacked.length) {
    await api("/api/muse-chat/ack", { method: "POST", body: JSON.stringify({ ids: unacked }) });
  }
}
async function loadFeed() {
  if (!token()) return;
  const data = await api("/api/agent-chat/feed");
  renderItems($("feed"), data.items);
  window._feedItems = data.items;
}
function showMain() {
  $("login-screen").hidden = true;
  $("main-screen").hidden = false;
  $("logout").hidden = false;
  loadReplies().catch(() => {});
  loadFeed().catch(() => {});
}
async function onGoogleCredential(response) {
  try {
    const data = await api("/api/auth/google", {
      method: "POST", body: JSON.stringify({ id_token: response.credential }),
    });
    sessionStorage.setItem("session_token", data.session_token); // sessionStorage only
    showMain();
  } catch (e) { $("login-error").textContent = e.message; }
}
window.addEventListener("load", () => {
  if (token()) showMain();
  const wait = setInterval(() => {
    if (window.google?.accounts?.id) {
      clearInterval(wait);
      google.accounts.id.initialize({ client_id: cfg.GOOGLE_CLIENT_ID, callback: onGoogleCredential });
      google.accounts.id.renderButton($("google-button"), { theme: "outline", size: "large" });
    }
  }, 200);
  setInterval(() => loadReplies().catch(() => {}), 25000); // 비서실 지시 25초
  setInterval(() => loadFeed().catch(() => {}), 28000);    // 에이전트 채팅방 28초
});
$("logout").addEventListener("click", logout);
$("tab-office").addEventListener("click", () => {
  $("tab-office").classList.add("active"); $("tab-room").classList.remove("active");
  $("panel-office").hidden = false; $("panel-room").hidden = true;
});
$("tab-room").addEventListener("click", () => {
  $("tab-room").classList.add("active"); $("tab-office").classList.remove("active");
  $("panel-room").hidden = false; $("panel-office").hidden = true;
  loadFeed().catch(() => {});
});
$("tidy").addEventListener("click", () => {
  const topics = [...new Set((window._feedItems || [])
    .map((i) => i.topic).filter(Boolean))];
  $("topics").hidden = !$("topics").hidden;
  $("topics").innerHTML = topics.map((t) => `<div>${esc(t)}</div>`).join("") || "<div>주제가 없어요.</div>";
});
function updateMode() {
  $("mode-single").classList.toggle("active", !meeting);
  $("mode-meeting").classList.toggle("active", meeting);
  $("turn-pills").hidden = !meeting;
  document.querySelectorAll(".pill").forEach((p) =>
    p.classList.toggle("active", Number(p.dataset.turns) === meetingTurns));
  $("guidance").textContent = meeting
    ? `자동 회의 ${meetingTurns}턴으로 진행합니다. 마지막 턴에서 멈춥니다.`
    : "한 번만 질문합니다.";
  $("message").placeholder = meeting
    ? `회의 주제를 입력하세요 (${meetingTurns}턴)` : "질문을 입력하세요";
}
$("mode-single").addEventListener("click", () => { meeting = false; updateMode(); });
$("mode-meeting").addEventListener("click", () => { meeting = true; updateMode(); });
document.querySelectorAll(".pill").forEach((p) => p.addEventListener("click", () => {
  meetingTurns = Number(p.dataset.turns);
  sessionStorage.setItem("meeting_turns", String(meetingTurns));
  updateMode();
}));
updateMode();
$("composer").addEventListener("submit", async (e) => {
  e.preventDefault();
  const message = $("message").value.trim();
  if (!message) return;
  await api("/api/muse-chat/send", { method: "POST", body: JSON.stringify({
    message,
    target: $("target").value,
    meeting_turns: meeting ? meetingTurns : 1,
  }) });
  $("message").value = "";
  $("status-line").textContent = "다음 답변을 기다려요";
  loadReplies().catch(() => {}); loadFeed().catch(() => {});
});
