"use strict";

const searchForm = document.querySelector("#catalog-search");
const nominationView = searchForm.closest("[data-view]");
const keyword = document.querySelector("#catalog-keyword");
const results = document.querySelector("#catalog-results");
const statusLine = document.querySelector("#catalog-status");
const selection = document.querySelector("#selection-list");
const selectionPanel = document.querySelector("#selected-works");
const selectionTitle = document.querySelector("#selection-title");
const selectionCount = document.querySelector("#selection-count");
const selectionEmpty = document.querySelector("#selection-empty");
const selectionHint = document.querySelector("#selection-hint");
const selectionStatus = document.querySelector("#selection-status");
const meterSegments = document.querySelectorAll("#selection-meter span");
const dock = document.querySelector("#selection-dock");
const openSelection = document.querySelector("#open-selection");
const dockCount = document.querySelector("#dock-count");
const draftEndpoint = "/api/nomination/draft";
const draftSync = document.querySelector("#draft-sync");
const dockSync = document.querySelector("#dock-sync");
const draftError = document.querySelector("#draft-error");
const retryDraft = document.querySelector("#retry-draft");
const exportButton = document.querySelector("#export-nomination");
const exportHint = document.querySelector("#export-hint");
const posterPreview = document.querySelector("#nomination-preview");
const posterStatus = document.querySelector("#nomination-preview-status");
const posterImage = document.querySelector("#nomination-preview-image");
const confirmExport = document.querySelector("#confirm-nomination-export");

const minWorks = 3;
const maxWorks = 12;
const sourceNames = { bangumi: "Bangumi", vndb: "VNDB" };
const selected = new Map();
const selectedRows = new Map();
const importing = new Set();
const removing = new Set();
const draftChanges = [];
const resultCards = new Map();
const compactLayout = window.matchMedia("(max-width: 1020px)");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
let currentSearch;
let searchedQuery;
let countFeedback;
let noticeTimer;
let draftLoaded = false;
let syncing = false;
let syncError = "";
let previewRequest;

function syncSelectionPanel() {
  if (compactLayout.matches) {
    dock.hidden = false;
    if (selectionPanel.open && !selectionPanel.matches(":modal")) selectionPanel.close();
  } else {
    dock.hidden = true;
    if (selectionPanel.matches(":modal")) selectionPanel.close();
    if (!selectionPanel.open) selectionPanel.show();
  }
}

syncSelectionPanel();
compactLayout.addEventListener("change", syncSelectionPanel);
openSelection.addEventListener("click", () => {
  selectionPanel.showModal();
  selectionTitle.focus({ preventScroll: true });
});
reducedMotion.addEventListener("change", () => countFeedback?.cancel());
retryDraft.addEventListener("click", () => {
  syncError = "";
  syncDraft();
});
exportButton.addEventListener("click", async () => {
  if (exportButton.disabled) return;
  const works = Array.from(selected.values());
  const request = new AbortController();
  previewRequest = request;
  posterStatus.textContent = "正在生成海报预览…";
  posterStatus.hidden = false;
  posterStatus.removeAttribute("data-error");
  posterPreview.showModal();
  updateDraftStatus();
  try {
    const { canvas, blob } = await renderNominationPoster(works, posterPreview.dataset.accountName, request.signal);
    if (request.signal.aborted || !posterPreview.open) return;
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", "十二盐器提名海报，包含 " + works.length + " 部作品");
    posterImage.replaceChildren(canvas);
    posterStatus.hidden = true;
    confirmExport.href = URL.createObjectURL(blob);
    confirmExport.hidden = false;
  } catch {
    if (request.signal.aborted) return;
    posterStatus.textContent = "暂时无法生成海报，请关闭后重试。";
    posterStatus.setAttribute("data-error", "");
  }
});
posterPreview.addEventListener("close", () => {
  previewRequest?.abort();
  previewRequest = undefined;
  const url = confirmExport.getAttribute("href");
  if (url) URL.revokeObjectURL(url);
  confirmExport.removeAttribute("href");
  confirmExport.hidden = true;
  posterImage.replaceChildren();
  updateDraftStatus();
  if (!nominationView.hidden && selectionPanel.open && !exportButton.disabled) {
    exportButton.focus({ preventScroll: true });
  }
});
function loadVisibleDraft() {
  if (nominationView.hidden) {
    for (const node of nominationView.querySelectorAll("[data-entering]")) {
      node.removeAttribute("data-entering");
    }
  } else if (!draftLoaded) {
    syncDraft();
  }
}
document.addEventListener("yanqi:viewchange", loadVisibleDraft);
loadVisibleDraft();

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function searchStatus(message, error = false) {
  statusLine.textContent = message;
  statusLine.toggleAttribute("data-error", error);
}

function notify(message, error = false) {
  clearTimeout(noticeTimer);
  selectionStatus.textContent = message;
  selectionStatus.toggleAttribute("data-error", error);
  noticeTimer = setTimeout(() => { selectionStatus.textContent = ""; }, error ? 6500 : 3300);
}

function workKey(work) {
  return work.source + ":" + work.source_id;
}

function workCard(work, action) {
  const row = element("li", "work-card");
  const cover = element("div", "work-cover", "暂无封面");
  cover.setAttribute("aria-hidden", "true");
  if (work.cover_url) {
    const image = catalogCoverImage(work);
    if (image) cover.append(image);
  }
  const description = element("div");
  const title = element("h3", "work-title");
  title.append(workDetailsTrigger(work));
  row.classList.add("has-work-details");
  description.append(title);
  if (work.original_title && work.original_title !== work.title) {
    description.append(element("p", "work-original", work.original_title));
  }
  const link = element("a", "work-source", sourceNames[work.source] + " · " + work.source_id);
  link.href = work.source_url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  description.append(link);
  action.classList.add("work-action");
  row.append(cover, description, action);
  return row;
}

function updateResultCards() {
  const full = selected.size >= maxWorks;
  const noSpace = selected.size + importing.size >= maxWorks;
  for (const [key, { button, row, title }] of resultCards) {
    const added = selected.has(key);
    const pending = importing.has(key);
    const disabled = !draftLoaded || added || pending || noSpace;
    button.setAttribute("aria-disabled", String(disabled));
    button.tabIndex = disabled ? -1 : 0;
    row.toggleAttribute("data-selected", added);
    button.classList.toggle("is-importing", pending);
    button.textContent = added ? "已加入" : pending ? "加入中" : full ? "名单已满" : noSpace ? "等待加入" : "加入名单";
    button.setAttribute("aria-label", button.textContent + " " + title);
  }
}

function updateSelection() {
  const count = selected.size;
  const remaining = minWorks - count;
  const hint = remaining > 0 ? "还需选择 " + remaining + " 部作品。"
    : count === maxWorks ? "已选满 12 部作品。" : "已达到最低数量，可继续添加。";
  const countChanged = selectionCount.textContent !== String(count);
  selectionCount.textContent = String(count);
  dockCount.textContent = count + " / " + maxWorks;
  selectionHint.textContent = hint;
  selectionHint.hidden = false;
  selectionEmpty.hidden = count !== 0;
  meterSegments.forEach((segment, index) => segment.classList.toggle("filled", index < count));
  if (countChanged && !reducedMotion.matches) {
    countFeedback?.cancel();
    const counter = compactLayout.matches ? dockCount : selectionCount;
    countFeedback = counter.animate(
      [{ transform: "translateY(3px)", opacity: .6 }, { transform: "none", opacity: 1 }],
      { duration: 160, easing: "cubic-bezier(.23, 1, .32, 1)" },
    );
  }
}

function selectedCard(work) {
  const key = workKey(work);
  const remove = element("button", "button outline compact", "移除");
  remove.type = "button";
  remove.hidden = nominationView.querySelector("#catalog").dataset.open === "false";
  remove.setAttribute("aria-label", "移除 " + work.title);
  const row = workCard(work, remove);
  if (!nominationView.hidden && selectionPanel.open) {
    row.setAttribute("data-entering", "");
    row.addEventListener("animationend", () => row.removeAttribute("data-entering"), { once: true });
  }
  remove.addEventListener("click", () => {
    if (removing.has(key)) return;
    removing.add(key);
    remove.setAttribute("aria-disabled", "true");
    remove.textContent = "移除中";
    draftChanges.push({ work, key, add: false });
    syncDraft();
  });
  return row;
}

function applyDraft(works) {
  const focused = selection.contains(document.activeElement) ? document.activeElement : null;
  const focusedRow = focused?.closest(".work-card");
  const focusIndex = Array.from(selection.children).indexOf(focusedRow);
  selected.clear();
  for (const work of works) selected.set(workKey(work), work);
  for (const [key, row] of selectedRows) {
    if (selected.has(key)) continue;
    row.remove();
    selectedRows.delete(key);
  }
  let position = 0;
  for (const [key, work] of selected) {
    if (!selectedRows.has(key)) selectedRows.set(key, selectedCard(work));
    const row = selectedRows.get(key);
    const atPosition = selection.children[position] || null;
    if (row !== atPosition) selection.insertBefore(row, atPosition);
    position++;
  }
  if (focused && document.activeElement !== focused) {
    const nextRow = selection.children[Math.min(focusIndex, selection.children.length - 1)];
    const next = focused.isConnected ? focused : nextRow?.querySelector("button");
    (next || selectionTitle).focus({ preventScroll: true });
  }
  updateSelection();
  updateResultCards();
}

function updateDraftStatus() {
  const pending = syncing || draftChanges.length || importing.size;
  const state = syncError ? "error" : !draftLoaded || pending ? "pending" : "saved";
  const label = syncError ? (draftLoaded ? "保存失败" : "读取失败")
    : !draftLoaded ? "正在读取名单" : pending ? "保存中" : "已同步";
  for (const indicator of [draftSync, dockSync]) {
    if (indicator.textContent !== label) indicator.textContent = label;
    indicator.dataset.state = state;
  }
  draftError.textContent = syncError;
  draftError.hidden = !syncError;
  retryDraft.hidden = !syncError;
  const enoughWorks = selected.size >= minWorks;
  exportButton.disabled = Boolean(previewRequest) || state !== "saved" || !enoughWorks;
  exportHint.textContent = !enoughWorks ? "名单自动保存。选满 3 部后可导出分享图。"
    : state === "saved" ? "名单随操作自动保存。" : "名单同步后可导出分享图。";
}

async function readDraftResponse(response) {
  if (response.status === 401) throw new Error("登录已失效，请重新登录。");
  if (response.status >= 500) throw new Error("暂时无法连接，请重试同步。");
  const data = await response.json().catch(() => null);
  if (!Array.isArray(data?.works)) throw new Error(data?.message || "暂时无法同步，请重试。");
  return data;
}

async function syncDraft() {
  if (syncing || syncError) return;
  syncing = true;
  updateDraftStatus();
  try {
    if (!draftLoaded) {
      const response = await fetch(draftEndpoint);
      const data = await readDraftResponse(response);
      draftLoaded = true;
      applyDraft(data.works);
    }
    while (draftChanges.length) {
      const { work, key, add } = draftChanges[0];
      const response = await fetch(draftEndpoint + "/" + work.id, {
        method: add ? "PUT" : "DELETE",
        keepalive: true,
      });
      const data = await readDraftResponse(response);
      draftChanges.shift();
      if (add) importing.delete(key);
      else removing.delete(key);
      applyDraft(data.works);
      if (!response.ok) notify(data.message || "暂时无法同步这部作品。", true);
      else notify((add ? "已加入「" : "已移除「") + work.title + "」。");
    }
  } catch (error) {
    syncError = error instanceof TypeError ? "网络暂不可用，请重试同步。" : error.message;
  } finally {
    syncing = false;
    updateDraftStatus();
  }
}

async function selectWork(work) {
  const key = workKey(work);
  if (!draftLoaded || selected.has(key) || importing.has(key) || selected.size + importing.size >= maxWorks) return;
  importing.add(key);
  updateResultCards();
  updateDraftStatus();
  let queued = false;
  try {
    const response = await fetch("/api/catalog/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source: work.source, source_id: work.source_id }),
    });
    const data = await response.json();
    if (!response.ok) {
      notify(data.message || "暂时无法加入，请重试。", true);
      return;
    }
    if (!Number.isSafeInteger(data.id) || data.id < 1) throw new Error("Invalid work ID");
    draftChanges.push({ work: data, key, add: true });
    queued = true;
    syncDraft();
  } catch {
    notify("暂时无法加入，请重试。", true);
  } finally {
    if (!queued) importing.delete(key);
    updateResultCards();
    updateDraftStatus();
  }
}

function showEmpty(title, details) {
  const empty = element("div", "catalog-empty");
  const icon = element("span", "search-symbol");
  icon.setAttribute("aria-hidden", "true");
  empty.append(icon, element("h2", "", title), element("p", "", details));
  resultCards.clear();
  results.replaceChildren(empty);
}

function showSearchSkeletons() {
  const list = element("ul", "work-list result-list");
  list.setAttribute("aria-hidden", "true");
  for (let index = 0; index < 4; index++) {
    const row = element("li", "work-card skeleton-card");
    const description = element("div");
    description.append(element("span", "skeleton-line"), element("span", "skeleton-line"));
    row.append(element("span", "work-cover"), description, element("span", "work-action"));
    list.append(row);
  }
  results.replaceChildren(list);
}

function showResults(groups, query, successful) {
  const works = groups.flatMap((group) => group.works.map((work, rank) => ({ work, rank })))
    .sort((first, second) => first.rank - second.rank);
  const unavailable = groups.filter((group) => group.unavailable).map((group) => sourceNames[group.source]);
  const count = works.length;
  const warning = unavailable.length ? unavailable.join("、") + " 暂不可用。" : "";
  if (!successful) {
    showEmpty("搜索暂不可用", "请稍后重试，或切换到其他来源。");
    searchStatus(warning || "暂时无法搜索作品。", true);
    return;
  }

  searchStatus("「" + query + "」找到 " + count + " 部作品。" + warning);
  if (!count) {
    showEmpty("没有匹配的作品", "试试作品原名、较短的关键词，或切换搜索来源。");
    return;
  }

  resultCards.clear();
  const list = element("ul", "work-list result-list");
  list.setAttribute("aria-label", "匹配的作品");
  for (const { work } of works) {
    const key = workKey(work);
    if (resultCards.has(key)) continue;
    const button = element("button", "button outline compact");
    button.type = "button";
    button.addEventListener("click", () => selectWork(work));
    const row = workCard(work, button);
    resultCards.set(key, { button, row, title: work.title });
    list.append(row);
  }
  updateResultCards();
  if (!nominationView.hidden) {
    list.setAttribute("data-entering", "");
    const lastAnimatedRow = list.children[Math.min(list.children.length, 4) - 1];
    lastAnimatedRow.addEventListener("animationend", () => list.removeAttribute("data-entering"), { once: true });
  }
  results.replaceChildren(list);
}

searchForm.addEventListener("change", (event) => {
  if (event.target.name === "source" && searchedQuery === keyword.value.trim()) searchForm.requestSubmit();
});

searchForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const params = new URLSearchParams(new FormData(searchForm));
  const query = params.get("q").trim();
  if (!query) {
    searchStatus("请输入作品名称。", true);
    keyword.focus();
    return;
  }
  params.set("q", query);
  currentSearch?.abort();
  const search = new AbortController();
  currentSearch = search;
  searchedQuery = query;
  results.setAttribute("aria-busy", "true");
  if (!resultCards.size && !results.querySelector(".skeleton-card")) showSearchSkeletons();
  searchStatus("正在搜索「" + query + "」…");
  try {
    const response = await fetch("/api/catalog/search?" + params, { signal: search.signal });
    const data = await response.json();
    if (currentSearch !== search) return;
    if (!Array.isArray(data.sources)) {
      showEmpty("搜索暂不可用", "请确认登录状态后重试。");
      searchStatus(data.message || "暂时无法搜索作品。", true);
      return;
    }
    showResults(data.sources, query, response.ok);
  } catch (error) {
    if (error.name !== "AbortError" && currentSearch === search) {
      showEmpty("搜索暂不可用", "请稍后重试，或切换到其他来源。");
      searchStatus("暂时无法连接作品来源。", true);
    }
  } finally {
    if (currentSearch === search) {
      results.removeAttribute("aria-busy");
      currentSearch = undefined;
    }
  }
});

