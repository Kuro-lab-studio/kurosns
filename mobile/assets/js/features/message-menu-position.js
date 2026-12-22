/* Shared mobile floating-message-menu viewport positioning. */
export function calculateMessageMenuPosition({
  x = 8,
  y = 8,
  width = 1,
  height = 1,
  viewportWidth = 1,
  viewportHeight = 1,
  margin = 8
} = {}) {
  const finite = (value, fallback) => Number.isFinite(Number(value)) ? Number(value) : fallback;
  const vw = Math.max(1, finite(viewportWidth, 1));
  const vh = Math.max(1, finite(viewportHeight, 1));
  const safeMargin = Math.max(0, finite(margin, 8));
  const maxWidth = Math.max(1, vw - safeMargin * 2);
  const maxHeight = Math.max(1, vh - safeMargin * 2);
  const menuWidth = Math.min(Math.max(1, finite(width, 1)), maxWidth);
  const menuHeight = Math.min(Math.max(1, finite(height, 1)), maxHeight);
  const minLeft = Math.min(safeMargin, Math.max(0, (vw - menuWidth) / 2));
  const minTop = Math.min(safeMargin, Math.max(0, (vh - menuHeight) / 2));
  const maxLeft = Math.max(minLeft, vw - menuWidth - minLeft);
  const maxTop = Math.max(minTop, vh - menuHeight - minTop);
  const clamp = (value, min, max) => Math.max(min, Math.min(finite(value, min), max));
  return {
    left: clamp(x, minLeft, maxLeft),
    top: clamp(y, minTop, maxTop),
    maxWidth,
    maxHeight
  };
}

export function positionMessageMenu(menu, event) {
  if (!menu || !menu.style || typeof menu.getBoundingClientRect !== "function") return null;
  const viewportWidth = Math.max(1, window.innerWidth || document.documentElement.clientWidth || 1);
  const viewportHeight = Math.max(1, window.innerHeight || document.documentElement.clientHeight || 1);
  const margin = 8;
  const triggerRect = event && event.currentTarget && typeof event.currentTarget.getBoundingClientRect === "function"
    ? event.currentTarget.getBoundingClientRect()
    : null;
  const x = event && Number.isFinite(event.clientX) ? event.clientX : (triggerRect ? triggerRect.left : margin);
  const y = event && Number.isFinite(event.clientY) ? event.clientY : (triggerRect ? triggerRect.bottom : margin);

  // Remove stale coordinates before measuring the menu's current content.
  menu.style.left = "";
  menu.style.top = "";
  menu.style.maxHeight = "";
  menu.style.overflowY = "";
  menu.style.boxSizing = "border-box";
  menu.hidden = false;
  menu.style.maxHeight = Math.max(1, viewportHeight - margin * 2) + "px";
  menu.style.overflowY = "auto";

  const measured = menu.getBoundingClientRect();
  const position = calculateMessageMenuPosition({
    x,
    y,
    width: measured.width,
    height: measured.height,
    viewportWidth,
    viewportHeight,
    margin
  });
  menu.style.left = position.left + "px";
  menu.style.top = position.top + "px";
  return position;
}
