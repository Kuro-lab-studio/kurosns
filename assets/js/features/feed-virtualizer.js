function buildPrefix(heights) {
  const prefix = [0];
  for (const height of heights) prefix.push(prefix[prefix.length - 1] + Math.max(1, Number(height) || 1));
  return prefix;
}

function indexAt(prefix, position) {
  let low = 0, high = prefix.length - 1;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (prefix[middle + 1] <= position) low = middle + 1;
    else high = middle;
  }
  return Math.min(low, prefix.length - 1);
}

function selectVirtualWindow(prefix, count, viewportStart, viewportEnd, overscan, maxItems) {
  if (!count) return { start: 0, end: 0, topHeight: 0, bottomHeight: 0, totalHeight: 0 };
  const visibleStartPosition = Math.max(0, Number(viewportStart) || 0);
  const visibleEndPosition = Math.max(visibleStartPosition, Number(viewportEnd) || visibleStartPosition);
  let start = indexAt(prefix, Math.max(0, visibleStartPosition - overscan));
  let end = Math.min(count, indexAt(prefix, visibleEndPosition + overscan) + 1);
  if (end - start > maxItems) {
    const visibleStart = indexAt(prefix, visibleStartPosition);
    const visibleEnd = Math.min(count, indexAt(prefix, visibleEndPosition) + 1);
    const visibleCount = Math.min(maxItems, visibleEnd - visibleStart);
    start = Math.max(0, Math.min(visibleStart - Math.floor((maxItems - visibleCount) / 2), count - maxItems));
    end = Math.min(count, start + maxItems);
  }
  return {
    start,
    end,
    topHeight: prefix[start],
    bottomHeight: prefix[count] - prefix[end],
    totalHeight: prefix[count]
  };
}

export function calculateVirtualWindow(heights, viewportStart, viewportEnd, options = {}) {
  const prefix = buildPrefix(heights);
  return selectVirtualWindow(
    prefix,
    heights.length,
    viewportStart,
    viewportEnd,
    Math.max(0, Number(options.overscan) || 0),
    Math.max(1, Math.floor(Number(options.maxItems) || 50))
  );
}

export function createFeedVirtualizer({ container, scrollRoot, renderItem, keyOf = item => item && item.id, estimateHeight = 320, maxRenderedItems = 50 }) {
  if (!container || !scrollRoot || typeof renderItem !== "function") throw new TypeError("A feed container, scroll root, and renderer are required.");
  const estimate = Math.max(1, Number(estimateHeight) || 320);
  const heights = new Map();
  const entries = [];
  const byKey = new Map();
  const mounted = new Map();
  const topSpacer = document.createElement("div");
  const bottomSpacer = document.createElement("div");
  const originalOverflowAnchor = container.style.overflowAnchor;
  const originalScrollRootOverflowAnchor = scrollRoot.style.overflowAnchor;
  let prefix = [0];
  let rangeStart = 0;
  let rangeEnd = 0;
  let visibleStart = 0;
  let frame = 0;
  let destroyed = false;

  for (const spacer of [topSpacer, bottomSpacer]) {
    spacer.className = "feed-virtual-spacer";
    spacer.setAttribute("aria-hidden", "true");
    spacer.style.cssText = "display:block;flex:none;height:0;pointer-events:none";
  }
  container.style.overflowAnchor = "none";
  scrollRoot.style.overflowAnchor = "none";
  container.replaceChildren(topSpacer, bottomSpacer);

  const rowHeight = entry => heights.get(entry.key) || estimate;
  const rebuildPrefix = () => { prefix = buildPrefix(entries.map(rowHeight)); };
  const indexAtPosition = position => indexAt(prefix, Math.max(0, position));
  function listGeometry() {
    const rootRect = scrollRoot.getBoundingClientRect();
    const listRect = container.getBoundingClientRect();
    return {
      listTop: scrollRoot.scrollTop + listRect.top - rootRect.top,
      viewportStart: scrollRoot.scrollTop,
      viewportEnd: scrollRoot.scrollTop + Math.max(scrollRoot.clientHeight, 600)
    };
  }
  function measureHeight(node) {
    const rect = node.getBoundingClientRect();
    const style = getComputedStyle(node);
    return Math.max(1, rect.height + (Number.parseFloat(style.marginTop) || 0) + (Number.parseFloat(style.marginBottom) || 0));
  }
  function updateHeight(key, height, adjustScroll = true) {
    const index = byKey.get(key);
    if (index === undefined) return false;
    const previous = heights.get(key) || estimate;
    if (Math.abs(previous - height) < 0.5) return false;
    heights.set(key, height);
    if (adjustScroll && index < visibleStart) scrollRoot.scrollTop = Math.max(0, scrollRoot.scrollTop + height - previous);
    return true;
  }
  const resizeObserver = typeof ResizeObserver === "function" ? new ResizeObserver(records => {
    let changed = false;
    for (const record of records) {
      const key = record.target.dataset.feedVirtualKey;
      if (key && byKey.has(key)) changed = updateHeight(key, measureHeight(record.target)) || changed;
    }
    if (changed) {
      rebuildPrefix();
      updateSpacers();
      scheduleRender();
    }
  }) : null;
  function mount(index) {
    const entry = entries[index];
    let node = mounted.get(entry.key);
    if (!node) {
      node = renderItem(entry.item);
      if (!node || node.nodeType !== 1) throw new TypeError("The feed renderer must return an element.");
      node.dataset.feedVirtualKey = entry.key;
      mounted.set(entry.key, node);
      if (resizeObserver) resizeObserver.observe(node);
    }
    return node;
  }
  function updateSpacers() {
    topSpacer.style.height = `${prefix[rangeStart] || 0}px`;
    bottomSpacer.style.height = `${Math.max(0, prefix[entries.length] - (prefix[rangeEnd] || 0))}px`;
  }
  function renderWindow() {
    frame = 0;
    if (destroyed) return;
    if (!entries.length) {
      for (const node of mounted.values()) {
        if (resizeObserver) resizeObserver.unobserve(node);
        node.remove();
      }
      mounted.clear();
      rangeStart = rangeEnd = visibleStart = 0;
      updateSpacers();
      return;
    }
    const geometry = listGeometry();
    const startInList = Math.max(0, geometry.viewportStart - geometry.listTop);
    const endInList = Math.max(startInList, geometry.viewportEnd - geometry.listTop);
    visibleStart = indexAtPosition(startInList);
    const window = calculateWindowFromPrefix(startInList, endInList);
    const nextStart = window.start, nextEnd = window.end;
    const desired = new Set(entries.slice(nextStart, nextEnd).map(entry => entry.key));
    for (const [key, node] of mounted) {
      if (!desired.has(key)) {
        if (resizeObserver) resizeObserver.unobserve(node);
        node.remove();
        mounted.delete(key);
      }
    }
    let reference = bottomSpacer;
    for (let index = nextEnd - 1; index >= nextStart; index--) {
      const node = mount(index);
      if (node.nextSibling !== reference) container.insertBefore(node, reference);
      reference = node;
    }
    if (topSpacer.nextSibling !== reference) container.insertBefore(topSpacer, reference);
    rangeStart = nextStart;
    rangeEnd = nextEnd;
    updateSpacers();
    let changed = false;
    for (let index = rangeStart; index < rangeEnd; index++) {
      const entry = entries[index], node = mounted.get(entry.key);
      if (node) changed = updateHeight(entry.key, measureHeight(node)) || changed;
    }
    if (changed) {
      rebuildPrefix();
      updateSpacers();
      scheduleRender();
    }
  }
  function calculateWindowFromPrefix(viewportStart, viewportEnd) {
    return selectVirtualWindow(
      prefix,
      entries.length,
      viewportStart,
      viewportEnd,
      Math.max(scrollRoot.clientHeight, 600),
      Math.max(1, Math.floor(Number(maxRenderedItems) || 50))
    );
  }
  function scheduleRender() {
    if (frame || destroyed) return;
    frame = requestAnimationFrame(renderWindow);
  }
  function setItems(items) {
    const retainedHeights = new Map(heights);
    for (const node of mounted.values()) {
      if (resizeObserver) resizeObserver.unobserve(node);
      node.remove();
    }
    mounted.clear();
    entries.length = 0;
    byKey.clear();
    heights.clear();
    (Array.isArray(items) ? items : []).forEach((item, index) => {
      const rawKey = keyOf(item);
      const key = String(rawKey == null || rawKey === "" ? `feed-item-${index}` : rawKey);
      const existing = byKey.get(key);
      if (existing !== undefined) {
        Object.assign(entries[existing].item, item);
        return;
      }
      byKey.set(key, entries.length);
      entries.push({ key, item });
      if (retainedHeights.has(key)) heights.set(key, retainedHeights.get(key));
    });
    rebuildPrefix();
    rangeStart = rangeEnd = 0;
    renderWindow();
  }
  function append(items) {
    let changed = false;
    (Array.isArray(items) ? items : []).forEach((item, index) => {
      const rawKey = keyOf(item);
      const key = String(rawKey == null || rawKey === "" ? `feed-item-${entries.length + index}` : rawKey);
      const existing = byKey.get(key);
      if (existing !== undefined) Object.assign(entries[existing].item, item);
      else {
        byKey.set(key, entries.length);
        entries.push({ key, item });
        changed = true;
      }
    });
    if (changed) rebuildPrefix();
    scheduleRender();
  }
  function prepend(items, preserveScroll = false) {
    const incoming = [];
    (Array.isArray(items) ? items : [items]).forEach(item => {
      const rawKey = keyOf(item);
      const key = String(rawKey == null || rawKey === "" ? `feed-item-${incoming.length}` : rawKey);
      const existing = byKey.get(key);
      if (existing !== undefined) Object.assign(entries[existing].item, item);
      else incoming.push({ key, item });
    });
    if (!incoming.length) return;
    if (preserveScroll) scrollRoot.scrollTop += incoming.length * estimate;
    incoming.forEach(entry => heights.set(entry.key, estimate));
    entries.unshift(...incoming);
    entries.forEach((entry, index) => byKey.set(entry.key, index));
    rebuildPrefix();
    scheduleRender();
  }
  function remove(keys) {
    const removed = new Set((keys instanceof Set ? [...keys] : Array.isArray(keys) ? keys : [keys]).map(String));
    if (!removed.size) return;
    const geometry = listGeometry();
    const firstVisible = indexAtPosition(Math.max(0, geometry.viewportStart - geometry.listTop));
    let removedAbove = 0;
    const kept = [];
    entries.forEach((entry, index) => {
      if (!removed.has(entry.key)) kept.push(entry);
      else {
        if (index < firstVisible) removedAbove += rowHeight(entry);
        heights.delete(entry.key);
        const node = mounted.get(entry.key);
        if (node) {
          if (resizeObserver) resizeObserver.unobserve(node);
          node.remove();
          mounted.delete(entry.key);
        }
      }
    });
    if (kept.length === entries.length) return;
    entries.length = 0;
    kept.forEach(entry => entries.push(entry));
    byKey.clear();
    entries.forEach((entry, index) => byKey.set(entry.key, index));
    scrollRoot.scrollTop = Math.max(0, scrollRoot.scrollTop - removedAbove);
    rebuildPrefix();
    renderWindow();
  }
  function update(key, values) {
    const index = byKey.get(String(key));
    if (index === undefined) return false;
    Object.assign(entries[index].item, values);
    return true;
  }
  function has(key) {
    return byKey.has(String(key));
  }
  function getNode(key) {
    return mounted.get(String(key)) || null;
  }
  function scrollTo(key) {
    const index = byKey.get(String(key));
    if (index === undefined) return false;
    const geometry = listGeometry();
    scrollRoot.scrollTop = Math.max(0, geometry.listTop + prefix[index]);
    scheduleRender();
    return true;
  }
  function destroy() {
    destroyed = true;
    if (frame) cancelAnimationFrame(frame);
    if (resizeObserver) resizeObserver.disconnect();
    scrollRoot.removeEventListener("scroll", scheduleRender);
    window.removeEventListener("resize", scheduleRender);
    container.replaceChildren();
    container.style.overflowAnchor = originalOverflowAnchor;
    scrollRoot.style.overflowAnchor = originalScrollRootOverflowAnchor;
  }

  rebuildPrefix();
  scrollRoot.addEventListener("scroll", scheduleRender, { passive: true });
  window.addEventListener("resize", scheduleRender, { passive: true });
  return {
    setItems,
    append,
    prepend,
    remove,
    update,
    has,
    getNode,
    scrollTo,
    clear: () => { setItems([]); scrollRoot.scrollTop = 0; },
    destroy,
    get count() { return entries.length; }
  };
}
