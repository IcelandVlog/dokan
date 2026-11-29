/* ============================================================
   DOKAN — checkout.js
   ============================================================ */

whenReady(() => {
  // Signing in is optional: a visitor who isn't signed in checks out as a guest
  // and types their email here.
  const user = SessionDB.currentUser();

  renderHeader({ showSearch: false });
  renderFooter();

  const items = CartDB.detailedItems();
  if (!items.length) {
    window.location.href = "cart.html";
    return;
  }

  document.getElementById("checkoutName").value = user ? user.name : "";
  if (!user) {
    const phoneField = document.getElementById("checkoutPhone").closest(".field");
    phoneField.insertAdjacentHTML(
      "beforebegin",
      `<div class="field">
         <label for="checkoutEmail">Email</label>
         <input type="email" id="checkoutEmail" required placeholder="you@example.com" />
       </div>`
    );
    const note = document.createElement("p");
    note.className = "form-note";
    note.innerHTML = `Checking out as a guest. <a href="login.html?redirect=checkout.html" style="color:var(--color-primary); font-weight:600;">Sign in</a> to see your orders later.`;
    document.getElementById("checkoutForm").prepend(note);
  }

  const summaryList = document.getElementById("summaryList");
  summaryList.innerHTML = items
    .map(
      (i) => `
      <div class="summary-row">
        <span>${escapeHtml(i.product.name)} <span class="muted">× ${i.qty}</span></span>
        <span>${formatPrice(i.lineTotal)}</span>
      </div>`
    )
    .join("");

  const total = CartDB.total();
  document.getElementById("summaryTotal").textContent = formatPrice(total);

  document.getElementById("checkoutForm").addEventListener("submit", async (e) => {
    e.preventDefault();

    const submitBtn = e.target.querySelector("[type=submit]");
    if (submitBtn) submitBtn.disabled = true;

    try {
      // Wait until Supabase has saved the order before moving on.
      const email = user ? user.email : document.getElementById("checkoutEmail").value.trim();
      const order = await OrdersDB.create({
        userEmail: email,
        customerName: document.getElementById("checkoutName").value.trim(),
        phone: document.getElementById("checkoutPhone").value.trim(),
        address: document.getElementById("checkoutAddress").value.trim(),
        paymentMethod: document.getElementById("checkoutPayment").value,
        items: items.map((i) => ({
          productId: i.productId,
          name: i.product.name,
          color: i.color || "",
          price: i.product.price,
          qty: i.qty,
          lineTotal: i.lineTotal,
        })),
        total,
      });

      CartDB.clear();
      localStorage.setItem("dokan_last_order_id", order.id);
      // A guest can't read orders back from the database, so keep this one for the success page.
      try {
        localStorage.setItem("dokan_last_order", JSON.stringify(order));
      } catch (err) {
        /* storage blocked: the success page will say it can't find the order */
      }
      window.location.href = "success.html?orderId=" + order.id;
    } catch (err) {
      console.error("Dokan: order was not saved", err);
      alert("Sorry, we couldn't place your order: " + err.message);
      if (submitBtn) submitBtn.disabled = false;
    }
  });
});
