try {
  const response = await fetch("/auth/config", { credentials: "same-origin" });
  if (!response.ok) throw new Error("unavailable");
  const configuration = await response.json();
  document.querySelector("#sign-in").hidden = !configuration.signInReady;
  document.querySelector("#login-status").textContent = configuration.signInReady
    ? "Nathan will request application access and a separate Gatekeeper authorization grant."
    : "Sign-in setup is pending. Your workspace owner needs to finish the identity and authorization connections.";
} catch {
  document.querySelector("#login-status").textContent =
    "Sign-in availability could not be established. Please refresh in a moment.";
}
