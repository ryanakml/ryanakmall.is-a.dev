const root = document.documentElement;
const systemTheme = matchMedia("(prefers-color-scheme: dark)");
const browserColor = document.querySelector('meta[name="theme-color"]');
const favicon = document.querySelector("#site-icon");
let revealing = false;
let queuedToggle = null;

function currentTheme() {
  return root.dataset.theme || (systemTheme.matches ? "dark" : "light");
}

function updateBrowserAppearance() {
  browserColor.content = getComputedStyle(root).getPropertyValue("--theme-background").trim();
  const icon = currentTheme() === "dark" ? "/favicon-dark-96x96.png" : "/favicon-96x96.png";
  if (favicon.getAttribute("href") !== icon) favicon.setAttribute("href", icon);
}

systemTheme.addEventListener("change", updateBrowserAppearance);
updateBrowserAppearance();

function applyTheme(theme) {
  root.dataset.theme = theme;
  try {
    localStorage.setItem("ryan_theme", theme);
  } catch {
    // The selected theme still applies when storage is unavailable.
  }
}

export async function toggleTheme(button) {
  if (revealing) {
    queuedToggle = queuedToggle ? null : button;
    return;
  }

  const next = currentTheme() === "dark" ? "light" : "dark";
  if (!document.startViewTransition) {
    applyTheme(next);
    updateBrowserAppearance();
    return;
  }

  const dot = button.querySelector(".theme-dot").getBoundingClientRect();
  const x = dot.left + dot.width / 2;
  const y = dot.top + dot.height / 2;
  const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  root.style.setProperty("--theme-reveal-center", `${x}px ${y}px`);
  root.style.setProperty("--theme-reveal-radius", `${Math.ceil(radius) + 1}px`);
  root.classList.add("theme-revealing");
  revealing = true;

  try {
    const reveal = document.startViewTransition(() => applyTheme(next));
    reveal.ready.catch(() => {});
    await reveal.finished;
  } catch {
    applyTheme(next);
  } finally {
    root.classList.remove("theme-revealing");
    root.style.removeProperty("--theme-reveal-center");
    root.style.removeProperty("--theme-reveal-radius");
    revealing = false;
    updateBrowserAppearance();

    const queuedButton = queuedToggle;
    queuedToggle = null;
    if (queuedButton) toggleTheme(queuedButton);
  }
}
