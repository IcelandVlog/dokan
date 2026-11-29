/* ============================================================
   DOKAN — admin-sellers.js
   The "Seller requests" tab: review applications, then approve
   (creates the seller account and emails the login, via the
   approve-seller Edge Function) or reject.
   ============================================================ */

let sellerApplications = [];
let sellerBusy = false;

async function loadSellerApplications() {
  const { data, error } = await sb
    .from("seller_applications")
    .select("*")
    .order("created_at", { ascending: false });
  if (error) throw error;
  sellerApplications = data;
}

/* Re-reads all profiles so ban status shown here is current. */
async function refreshProfilesForAdmin() {
  const { data, error } = await sb.from("profiles").select("*").order("created_at", { ascending: true });
  if (error) throw error;
  cache.users = data.map(toUser);
}

function sellerBanStatusText(user) {
  if (user.banPermanent) return "Banned permanently";
  const until = new Date(user.bannedUntil).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
  return `Banned until ${until}`;
}

/* Ban / unban controls for an approved seller. */
function sellerBanControlsHtml(a) {
  if (a.status !== "approved" || !a.seller_id) return "";
  const user = cache.users.find((u) => u.id === a.seller_id);
  if (!user) return "";
  const banned = isBannedUser(user);
  return `
    <div class="seller-req-actions">
      ${banned ? `<span class="status-pill">${escapeHtml(sellerBanStatusText(user))}</span>` : ""}
      ${
        banned
          ? `<button class="btn btn-outline btn-sm" data-unban="${escapeHtml(a.seller_id)}">Unban</button>`
          : `<button class="btn btn-danger btn-sm" data-ban="${escapeHtml(a.seller_id)}" data-shop="${escapeHtml(a.shop_name)}">Ban seller…</button>`
      }
    </div>`;
}

function sellerRequestHtml(a) {
  const labels = { pending: "Pending", approved: "Approved", rejected: "Rejected" };
  return `
    <div class="admin-user-card seller-req">
      <div class="seller-req-head">
        <div>
          <strong>${escapeHtml(a.shop_name)}</strong>
          <p class="muted">${escapeHtml(a.full_name)} · ${escapeHtml(a.email)} · ${escapeHtml(a.phone)}</p>
        </div>
        <span class="status-pill">${escapeHtml(labels[a.status] || a.status)}</span>
      </div>
      <p class="seller-req-meta"><strong>Category:</strong> ${escapeHtml(a.category)}</p>
      <p class="seller-req-meta"><strong>Address:</strong> ${escapeHtml(a.address)}</p>
      <p class="seller-req-meta"><strong>About the products:</strong><br>${escapeHtml(a.about).replace(/\n/g, "<br>")}</p>
      ${a.login_email ? `<p class="seller-req-meta"><strong>Login ID:</strong> ${escapeHtml(a.login_email)}</p>` : ""}
      ${sellerBanControlsHtml(a)}
      ${
        a.status === "pending"
          ? `<div class="seller-req-actions">
               <button class="btn btn-outline btn-sm" data-reject="${escapeHtml(a.id)}">Reject</button>
               <button class="btn btn-primary btn-sm" data-approve="${escapeHtml(a.id)}">Approve &amp; send login</button>
             </div>`
          : ""
      }
    </div>`;
}

async function renderSellerRequests() {
  const list = document.getElementById("sellerRequestList");
  list.innerHTML = `<p class="muted">Loading requests…</p>`;
  try {
    await loadSellerApplications();
  } catch (err) {
    list.innerHTML = `<p class="form-error">Could not load requests: ${escapeHtml(err.message)}</p>`;
    return;
  }
  if (!sellerApplications.length) {
    list.innerHTML = `<p class="muted">No seller requests yet.</p>`;
    return;
  }
  try {
    await refreshProfilesForAdmin();
  } catch (err) {
    list.innerHTML = `<p class="form-error">Could not load seller accounts: ${escapeHtml(err.message)}</p>`;
    return;
  }
  list.innerHTML = sellerApplications.map(sellerRequestHtml).join("");
  list.querySelectorAll("[data-ban]").forEach((btn) =>
    btn.addEventListener("click", () => banSeller(btn.dataset.ban, btn.dataset.shop))
  );
  list.querySelectorAll("[data-unban]").forEach((btn) =>
    btn.addEventListener("click", () => setSellerBan(btn.dataset.unban, "unban"))
  );
  list.querySelectorAll("[data-approve]").forEach((btn) =>
    btn.addEventListener("click", () => approveSeller(btn.dataset.approve))
  );
  list.querySelectorAll("[data-reject]").forEach((btn) =>
    btn.addEventListener("click", () => rejectSeller(btn.dataset.reject))
  );
}

/* Asks how long to ban, then bans. */
async function banSeller(sellerId, shopName) {
  const pick = await choiceDialog(`Ban ${shopName}? Their products will be hidden and they cannot sign in.`, [
    { label: "Ban for 7 days", value: "7" },
    { label: "Ban for 30 days", value: "30" },
    { label: "Ban permanently", value: "permanent", danger: true },
  ]);
  if (!pick) return;
  if (pick === "permanent") await setSellerBan(sellerId, "permanent");
  else await setSellerBan(sellerId, "temp", Number(pick));
}

async function setSellerBan(sellerId, mode, days = null) {
  if (sellerBusy) return;
  sellerBusy = true;
  try {
    const { error } = await sb.rpc("admin_set_ban", { target: sellerId, mode, days });
    if (error) throw error;
  } catch (err) {
    await messageDialog("Could not update the ban: " + err.message);
  } finally {
    sellerBusy = false;
    renderSellerRequests();
  }
}

/* Pulls the readable error out of a failed Edge Function call. */
async function edgeFunctionErrorMessage(error) {
  try {
    const body = await error.context.json();
    if (body && body.error) return body.error;
  } catch (e) {
    /* fall through */
  }
  return error.message;
}

async function approveSeller(id) {
  const app = sellerApplications.find((a) => a.id === id);
  if (!app || sellerBusy) return;

  // Approval needs the admin's sign-in to be stored in this browser.
  // Opening admin.html from disk (file://) blocks that storage, so check first.
  if (location.protocol === "file:") {
    await messageDialog(
      "Open the admin panel from the website or a local server, not by double-clicking the file. " +
        "Approving a seller needs your admin sign-in, which the browser doesn't keep for files opened from disk."
    );
    return;
  }
  const { data: sessionData } = await sb.auth.getSession();
  if (!sessionData.session) {
    await messageDialog("You are not signed in as admin on this computer. Sign in again, then approve.");
    return;
  }

  const ok = await confirmDialog(
    `Create a seller account for ${app.shop_name} and email the login details to ${app.email}?`,
    { okText: "Approve" }
  );
  if (!ok) return;

  sellerBusy = true;
  try {
    const { data, error } = await sb.functions.invoke("approve-seller", { body: { applicationId: id } });
    if (error) {
      await messageDialog("Could not approve: " + (await edgeFunctionErrorMessage(error)));
      return;
    }
    if (data.emailSent) {
      await messageDialog(`Approved. The login details were emailed to ${app.email}.\nUsername: ${data.email}`);
    } else {
      await messageDialog(
        `Approved, but the email could not be sent (${data.emailError}).\n` +
          `Pass these on yourself:\nUsername: ${data.email}\nPassword: ${data.password}`
      );
    }
  } finally {
    sellerBusy = false;
    renderSellerRequests();
  }
}

async function rejectSeller(id) {
  const app = sellerApplications.find((a) => a.id === id);
  if (!app || sellerBusy) return;
  const ok = await confirmDialog(`Reject ${app.shop_name}'s request?`, { okText: "Reject", danger: true });
  if (!ok) return;

  sellerBusy = true;
  const { error } = await sb
    .from("seller_applications")
    .update({ status: "rejected", decided_at: new Date().toISOString() })
    .eq("id", id);
  sellerBusy = false;
  if (error) alert("Could not reject: " + error.message);
  renderSellerRequests();
}
