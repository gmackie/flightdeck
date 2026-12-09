// Copyright (c) 2026 Runway contributors
// SPDX-License-Identifier: MPL-2.0

(() => {
  const key = "runway-theme";
  const root = document.documentElement;
  const system = matchMedia("(prefers-color-scheme: dark)");
  const colors = document.querySelector('meta[name="theme-color"]');
  const picker = "[data-theme-picker]";

  function readPreference() {
    try {
      const value = localStorage.getItem(key) ?? localStorage.getItem("flightdeck-theme");
      if (value === "light" || value === "dark") return value;
    } catch {
      // The picker still works for this page if storage is unavailable.
    }
    return "system";
  }

  let preference = readPreference();

  function apply() {
    const theme = preference === "system" ? (system.matches ? "dark" : "light") : preference;
    root.dataset.theme = theme;
    root.dataset.themePreference = preference;
    const color = colors?.dataset[theme];
    if (color) colors.content = color;
    document.querySelectorAll(picker).forEach((select) => {
      select.value = preference;
    });
  }

  document.addEventListener("DOMContentLoaded", apply, { once: true });
  document.addEventListener("change", (event) => {
    const select = event.target;
    if (!(select instanceof HTMLSelectElement) || !select.matches(picker)) return;
    preference = select.value;
    try {
      localStorage.setItem(key, preference);
    } catch {
      // Apply the selected appearance even if it cannot be saved.
    }
    apply();
  });
  system.addEventListener("change", apply);
  window.addEventListener("storage", (event) => {
    if (event.key !== key && event.key !== null) return;
    preference = readPreference();
    apply();
  });
  apply();
})();
