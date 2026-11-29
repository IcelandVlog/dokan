/* ============================================================
   DOKAN — product-messages-panel.js
   Shows customer messages (sent from product pages) to staff:
   admins see every product's conversations, sellers see the ones
   for their own products. Staff can reply and delete messages.
   Used by the Admin "Messages" tab and the seller "My shop" page.
   Row-level security decides what each person gets back.
   ============================================================ */

const pmp = {
  root: null,
  messages: [],
  openKey: null, // "productId|customerId" of the conversation on screen
  drawnKey: "",
  loading: false,
};

function pmpThreadKey(m) {
  return m.productId + "|" + m.customerId;
}

function pmpTime(iso) {
  return new Date(iso).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

function pmpProductName(id) {
  const product = ProductsDB.find(id);
  return product ? product.name : "Deleted product";
}

/* One entry per (product, customer), newest first. */
function pmpThreads() {
  const map = new Map();
  for (const m of pmp.messages) {
    const key = pmpThreadKey(m);
    const t = map.get(key) || { key, productId: m.productId, customerId: m.customerId, customerName: "Customer", last: null };
    t.customerName = m.customerName || t.customerName;
    t.last = m; // messages arrive oldest first
    map.set(key, t);
  }
  return [...map.values()].sort((a, b) => new Date(b.last.createdAt) - new Date(a.last.createdAt));
}

function pmpStatus(text, isError = false) {
  const el = document.getElementById("pmpStatus");
  if (!el) return;
  el.textContent = text;
  el.style.color = isError ? "#C0533E" : "";
}

async function pmpLoad() {
  if (pmp.loading || !pmp.root) return;
  pmp.loading = true;
  try {
    pmp.messages = await ProductMessagesDB.all();
    pmpStatus("");
  } catch (err) {
    pmpStatus("Couldn't load messages: " + err.message, true);
  } finally {
    pmp.loading = false;
  }
  pmpDraw();
}

function pmpDraw() {
  const threadsEl = document.getElementById("pmpThreads");
  const chat = document.getElementById("pmpChat");
  const list = document.getElementById("pmpList");
  if (!threadsEl || !chat || !list) return;
  const threads = pmpThreads();

  // Conversation list
  if (!pmp.openKey || !threads.some((t) => t.key === pmp.openKey)) {
    pmp.openKey = null;
    chat.hidden = true;
    threadsEl.hidden = false;
    threadsEl.innerHTML = threads.length
      ? threads
          .map(
            (t) => `
        <button type="button" class="pmp-thread" data-key="${escapeHtml(t.key)}">
          <span class="pmp-thread-top">
            <strong>${escapeHtml(t.customerName)}</strong>
            <span class="muted">${escapeHtml(pmpTime(t.last.createdAt))}</span>
          </span>
          <span class="muted">${escapeHtml(pmpProductName(t.productId))}</span>
          <span class="pmp-preview">${escapeHtml(t.last.deleted ? "🚫 Deleted message" : t.last.body)}</span>
        </button>`
          )
          .join("")
      : `<p class="muted">No customer has messaged about a product yet.</p>`;
    threadsEl.querySelectorAll("[data-key]").forEach((btn) =>
      btn.addEventListener("click", () => {
        pmp.openKey = btn.dataset.key;
        pmp.drawnKey = "";
        pmpDraw();
      })
    );
    return;
  }

  // Open conversation
  const thread = threads.find((t) => t.key === pmp.openKey);
  threadsEl.hidden = true;
  chat.hidden = false;
  document.getElementById("pmpTitle").textContent = `${thread.customerName} · ${pmpProductName(thread.productId)}`;

  const items = pmp.messages.filter((m) => pmpThreadKey(m) === pmp.openKey);
  const key = items.map((m) => m.id + (m.deleted ? "x" : "")).join(",");
  if (key === pmp.drawnKey) return;
  const wasAtBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 60;
  const firstDraw = !pmp.drawnKey;
  pmp.drawnKey = key;

  list.innerHTML = items.length
    ? items
        .map((m) => {
          const fromCustomer = m.senderId === m.customerId;
          const who = fromCustomer ? m.customerName || "Customer" : m.senderName || "Seller/Admin";
          return `
          <div class="pdc-row ${fromCustomer ? "" : "is-mine"}">
            <div class="pdc-bubble ${m.deleted ? "is-deleted" : ""}">
              <div class="pdc-who">${escapeHtml(who)}</div>
              <div class="pdc-text">${m.deleted ? "🚫 This message was deleted" : escapeHtml(m.body)}</div>
              <div class="pdc-meta">
                <span>${escapeHtml(pmpTime(m.createdAt))}</span>
                <button type="button" class="pdc-del" data-del="${escapeHtml(m.id)}">Delete</button>
              </div>
            </div>
          </div>`;
        })
        .join("")
    : `<p class="muted pdc-empty">No messages.</p>`;

  list.querySelectorAll("[data-del]").forEach((btn) =>
    btn.addEventListener("click", () => pmpDelete(btn.dataset.del))
  );
  if (firstDraw || wasAtBottom) list.scrollTop = list.scrollHeight;
}

async function pmpSend(e) {
  e.preventDefault();
  const input = document.getElementById("pmpInput");
  const body = input.value.trim();
  const thread = pmpThreads().find((t) => t.key === pmp.openKey);
  if (!body || !thread) return;

  const btn = document.getElementById("pmpSend");
  btn.disabled = true;
  try {
    await ProductMessagesDB.send({
      productId: thread.productId,
      customerId: thread.customerId,
      customerName: thread.customerName,
      body,
    });
    input.value = "";
    await pmpLoad();
  } catch (err) {
    await messageDialog("Couldn't send your reply: " + err.message);
  } finally {
    btn.disabled = false;
    input.focus();
  }
}

async function pmpDelete(id) {
  const m = pmp.messages.find((x) => x.id === id);
  if (!m) return;
  // Staff can delete for everyone in the conversations they manage.
  try {
    if (await deleteProductMessage(m, { canEveryone: true })) await pmpLoad();
  } catch (err) {
    await messageDialog("Couldn't delete the message: " + err.message);
  }
}

/* Builds the panel inside `root` (once) and refreshes it. Safe to call on
   every tab switch. Polls every few seconds while the panel is visible. */
function mountProductMessages(root) {
  if (!root) return;
  if (!pmp.root) {
    pmp.root = root;
    root.innerHTML = `
      <div class="pmp">
        <div class="pmp-threads" id="pmpThreads"></div>
        <div class="pmp-chat" id="pmpChat" hidden>
          <div class="pmp-chat-head">
            <button type="button" class="btn btn-outline btn-sm" id="pmpBack">← All conversations</button>
            <strong id="pmpTitle"></strong>
          </div>
          <div class="pdc-list" id="pmpList" aria-live="polite"></div>
          <form class="pdc-form" id="pmpForm" autocomplete="off">
            <input type="text" id="pmpInput" maxlength="1000" placeholder="Reply to the customer…" aria-label="Reply" />
            <button class="btn btn-primary" type="submit" id="pmpSend">Send</button>
          </form>
        </div>
        <p class="muted" id="pmpStatus"></p>
      </div>`;
    document.getElementById("pmpBack").addEventListener("click", () => {
      pmp.openKey = null;
      pmp.drawnKey = "";
      pmpDraw();
    });
    document.getElementById("pmpForm").addEventListener("submit", pmpSend);
    setInterval(() => {
      if (!document.hidden && pmp.root.offsetParent !== null) pmpLoad();
    }, 4000);
  }
  pmpLoad();
}
