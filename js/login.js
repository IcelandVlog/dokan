/* ============================================================
   DOKAN — login.js
   ============================================================ */

whenReady(() => {
  renderHeader({ showSearch: false });
  renderFooter();

  if (SessionDB.currentUser()) {
    window.location.href = "index.html";
    return;
  }

  const form = document.getElementById("loginForm");
  const errorBox = document.getElementById("formError");

  // Skip button: a visitor who only wants to open a shop can go straight to
  // the seller application form without signing in.
  const params0 = new URLSearchParams(window.location.search);
  const wantsShop = (params0.get("redirect") || "").startsWith("seller");
  const skipBox = document.getElementById("skipBox");
  if (skipBox) {
    // Came from a product's "Buy now"? Skip returns to that product page.
    // Otherwise skip goes to the home page.
    let lastProduct = null;
    try {
      lastProduct = sessionStorage.getItem("dokan_last_product");
    } catch (err) {
      lastProduct = null;
    }
    const wantsCheckout = (params0.get("redirect") || "") === "checkout.html";
    const skipTarget = wantsShop ? "apply.html" : wantsCheckout ? "checkout.html" : lastProduct || "index.html";
    const skipText = wantsShop
      ? "Skip — apply to open a shop"
      : wantsCheckout
        ? "Skip — buy without signing in"
        : lastProduct
          ? "Skip — back to the product"
          : "Skip for now";
    skipBox.innerHTML = `<a class="btn btn-outline btn-block btn-lg" href="${escapeHtml(skipTarget)}">${skipText}</a>`;
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = document.getElementById("loginEmail").value.trim();
    const password = document.getElementById("loginPassword").value;

    const result = await login({ email, password });
    if (!result.ok) {
      errorBox.textContent = result.message;
      errorBox.style.display = "block";
      return;
    }

    const params = new URLSearchParams(window.location.search);
    const redirect = params.get("redirect") || "index.html";
    window.location.href = redirect;
  });

  document.getElementById("googleBtn").addEventListener("click", async () => {
    const params = new URLSearchParams(window.location.search);
    try {
      await signInWithGoogle(params.get("redirect") || "index.html");
    } catch (err) {
      errorBox.textContent = "Google sign-in isn't available right now: " + err.message;
      errorBox.style.display = "block";
    }
  });
});
