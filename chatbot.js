(() => {
  const script = document.currentScript;
  const college = script.dataset.college || "My College";
  const api = new URL("api/chat", script.src);
  const KEY = "college-chats";
  const QUICK = ["What courses are offered?", "How do I apply?", "Fee structure?", "Hostel details"];

  // Shadow DOM keeps your website's CSS and the chatbot's CSS apart.
  const host = document.body.appendChild(document.createElement("div"));
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `
    <link rel="stylesheet" href="${new URL("chatbot.css", script.src)}">
    <button class="launcher" aria-label="Open chat">💬</button>
    <section class="window" role="dialog" aria-label="Student help desk" hidden>
      <header>
        <button class="menu" aria-label="Chat history" title="Chat history">☰</button>
        <div class="title">🎓 Student Help Desk<small></small></div>
        <button class="new" aria-label="New chat" title="New chat">＋</button>
        <button class="close" aria-label="Close" title="Close">✕</button>
      </header>
      <div class="body">
        <div class="messages" aria-live="polite"></div>
        <nav class="history" hidden></nav>
      </div>
      <form>
        <input maxlength="500" placeholder="Ask your question..." aria-label="Your question">
        <button class="send" aria-label="Send">➤</button>
      </form>
      <div class="note">AI can make mistakes. Confirm important details with the office.</div>
    </section>`;

  const $ = (s) => root.querySelector(s);
  const win = $(".window"), box = $(".messages"), panel = $(".history"), input = $("input");
  $("small").textContent = college;

  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text) node.textContent = text;
    return node;
  };

  function load() {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY));
      return Array.isArray(saved) ? saved : [];
    } catch { return []; }
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(chats.slice(0, 30))); } catch { /* storage blocked */ }
  }

  let chats = load();
  let current = chats[0] || null; // null means a new, empty chat
  let busy = false;

  // Text is set safely (no HTML from the AI is run); only **bold** and bullets are styled.
  function format(node, text) {
    const parts = text.replace(/^\s*[*-] /gm, "• ").split(/\*\*(.+?)\*\*/g);
    node.replaceChildren(...parts.map((p, i) => i % 2 ? el("strong", "", p) : document.createTextNode(p)));
  }
  const bubble = (role, text) => {
    const node = box.appendChild(el("div", "msg " + role));
    format(node, text);
    return node;
  };
  const scrollDown = () => (box.scrollTop = box.scrollHeight);

  function render() {
    box.replaceChildren();
    if (!current) {
      const welcome = box.appendChild(el("div", "welcome"));
      welcome.append(el("h3", "", "Hi there! 👋"), el("p", "", "Ask me anything about " + college + "."));
      const chips = welcome.appendChild(el("div", "chips"));
      QUICK.forEach((q) => (chips.appendChild(el("button", "", q)).onclick = () => send(q)));
      return;
    }
    current.messages.forEach((m) => (m.node = null, bubble(m.role, m.content)));
    if (current.pending) current.node = bubble("assistant", current.partial || "Typing...");
    scrollDown();
  }

  function renderHistory() {
    panel.replaceChildren();
    panel.appendChild(el("button", "new-chat", "＋ New chat")).onclick = newChat;
    if (!chats.length) panel.appendChild(el("p", "welcome", "No previous chats yet."));
    chats.forEach((chat) => {
      const row = panel.appendChild(el("div", "row" + (chat === current ? " active" : "")));
      row.appendChild(el("button", "open", chat.title)).onclick = () => {
        current = chat;
        panel.hidden = true;
        render();
      };
      const del = row.appendChild(el("button", "delete", "🗑️"));
      del.setAttribute("aria-label", "Delete chat");
      del.onclick = () => {
        chats = chats.filter((c) => c !== chat);
        if (current === chat) { current = null; render(); }
        save();
        renderHistory();
      };
    });
  }

  function newChat() {
    current = null;
    panel.hidden = true;
    render();
    input.focus();
  }

  async function send(text) {
    text = text.trim();
    if (!text || busy) return;
    busy = true;
    $(".send").disabled = true;
    input.value = "";

    if (!current) current = { title: text.slice(0, 40), messages: [] };
    const chat = current; // the reply belongs here even if the student switches chats
    chats = [chat, ...chats.filter((c) => c !== chat)];
    chat.messages.push({ role: "user", content: text });
    chat.pending = true;
    chat.partial = "";
    render();
    let failure = "";

    try {
      const res = await fetch(api, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: chat.messages.slice(-10).map(({ role, content }) => ({ role, content })) }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error);
      const reader = res.body.getReader(), decoder = new TextDecoder();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chat.partial += decoder.decode(value, { stream: true });
        if (current === chat) { format(chat.node, chat.partial); scrollDown(); }
      }
      chat.messages.push({ role: "assistant", content: chat.partial });
    } catch (e) {
      failure = (e.name === "Error" && e.message) || "Couldn't get an answer. Please try again.";
      chat.messages.pop();
      if (!chat.messages.length) chats = chats.filter((c) => c !== chat);
      if (current === chat) input.value = text; // let the student retry
    }

    delete chat.pending; delete chat.partial; delete chat.node;
    chat.messages.forEach((m) => delete m.node);
    save();
    busy = false;
    $(".send").disabled = false;
    if (current === chat) {
      if (!chat.messages.length) current = null;
      render();
      if (failure) { bubble("error", failure); scrollDown(); }
    }
    if (!panel.hidden) renderHistory();
  }

  const toggle = (open) => {
    win.hidden = !open;
    $(".launcher").textContent = open ? "✕" : "💬";
    $(".launcher").setAttribute("aria-label", open ? "Close chat" : "Open chat");
    if (open) { input.focus(); scrollDown(); } else $(".launcher").focus();
  };
  $(".launcher").onclick = () => toggle(win.hidden);
  $(".close").onclick = () => toggle(false);
  $(".new").onclick = newChat;
  $(".menu").onclick = () => { panel.hidden = !panel.hidden; if (!panel.hidden) renderHistory(); };
  win.onkeydown = (e) => { if (e.key === "Escape") toggle(false); };
  $("form").onsubmit = (e) => { e.preventDefault(); panel.hidden = true; send(input.value); };

  render();
})();
