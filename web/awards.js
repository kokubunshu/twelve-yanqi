"use strict";

(() => {
  const awardsView = document.querySelector('[data-view="/awards"]');
  const awardsSection = document.querySelector("#awards-view");
  if (!awardsView || !awardsSection) return;

  const stageTabsHost = document.querySelector("#awards-stage-tabs");
  const tabsHost = document.querySelector("#awards-tabs");
  const stageState = document.querySelector("#awards-stage-state");
  const leadLine = document.querySelector("#awards-lead");

  const nominationPanel = document.querySelector("#awards-nomination-panel");
  const auditionPanel = document.querySelector("#awards-audition-panel");
  const votingPanel = document.querySelector("#awards-voting-panel");

  const closedPanel = document.querySelector("#awards-closed-panel");
  const searchForm = document.querySelector("#awards-search");
  const keywordInput = document.querySelector("#awards-keyword");
  const searchStatusLine = document.querySelector("#awards-search-status");
  const resultsHost = document.querySelector("#awards-results");

  const selectionPanel = document.querySelector("#awards-selected-panel");
  const selectionTitle = document.querySelector("#awards-selection-title");
  const selectionCount = document.querySelector("#awards-selection-count");
  const selectionHint = document.querySelector("#awards-selection-hint");
  const selectionEmpty = document.querySelector("#awards-selection-empty");
  const selectionList = document.querySelector("#awards-selection-list");
  const meterSegments = document.querySelectorAll("#awards-meter span");
  const syncLine = document.querySelector("#awards-sync");
  const retryBtn = document.querySelector("#awards-retry");
  const errorLine = document.querySelector("#awards-error");
  const exportBtn = document.querySelector("#export-awards");
  const exportHint = document.querySelector("#awards-export-hint");

  const dock = document.querySelector("#awards-dock");
  const dockSync = document.querySelector("#awards-dock-sync");
  const dockCount = document.querySelector("#awards-dock-count");
  const openSelectionBtn = document.querySelector("#awards-open-selection");
  const noticeLine = document.querySelector("#awards-notice");

  const posterPreview = document.querySelector("#awards-preview");
  const posterStatus = document.querySelector("#awards-preview-status");
  const posterImage = document.querySelector("#awards-preview-image");
  const confirmExport = document.querySelector("#confirm-awards-export");

  const navBadge = document.querySelector("#nav-awards-count");
  const banner = document.querySelector("#dashboard-awards-banner");
  const bannerPills = document.querySelector("#awards-banner-pills");
  const bannerState = document.querySelector("#awards-banner-state");
  const bannerStages = document.querySelector("#awards-banner-stages");
  const bannerCta = document.querySelector("#awards-banner-cta");

  const sourceNames = { bangumi: "Bangumi", vndb: "VNDB" };
  const compactLayout = window.matchMedia("(max-width: 1020px)");
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  const DEFAULT_CATEGORIES = [
    { key: "script", label: "最佳剧本", short: "剧本", limit: 3, requires_character: false, note_label: "推荐理由（可选）", note_placeholder: "可选：一句话推荐理由" },
    { key: "music", label: "最佳音乐", short: "音乐", limit: 3, requires_character: false, note_label: "推荐曲名（可选）", note_placeholder: "可选：推荐曲名，如 OP / ED / 某首 BGM" },
    { key: "art", label: "最佳原画", short: "原画", limit: 3, requires_character: false, note_label: "简评（可选）", note_placeholder: "可选：喜欢的画风、立绘或 CG 亮点" },
    { key: "character", label: "最佳角色", short: "角色", limit: 3, requires_character: true, note_label: "简评（可选）", note_placeholder: "可选：角色魅力或印象深刻的名台词" },
    { key: "practical", label: "年度最佳实用", short: "最佳实用", spoiler: "（涩涩奖）", limit: 3, requires_character: false, note_label: "简评（可选）", note_placeholder: "可选：实用点或推荐理由" },
  ];

  const PHASE_BADGE = {
    nomination: "提名已开放",
    review: "候选整理中",
    audition: "海选已开放",
    qualified: "海选已截止",
    voting: "投票已开放",
    closed: "结果待公布",
    published: "结果已公布",
  };

  let state = {
    open: true,
    phase: awardsSection.dataset.awardsPhase || "nomination",
    categories: DEFAULT_CATEGORIES,
    entries: { script: [], music: [], art: [], character: [], practical: [] },
  };
  let activeStage = defaultStageForPhase(state.phase);
  let stageInitialized = false;
  let activeCategory = "script";

  let loaded = false;
  let loading = false;
  let busy = false;
  let loadError = "";
  let currentSearch = null;
  let searchedQuery = "";
  let resultEntries = [];
  let noticeTimer = 0;
  let previewRequest = null;
  let countFeedback = null;
  const pendingAddKeys = new Set();
  const pendingRemoveIds = new Set();
  const editingNoteIds = new Set();
  let composingWorkKey = "";

  // Audition & Voting state
  let auditionData = null;
  let auditionDraft = null; // { categories: { script: [id...] } }
  let auditionLoading = false;
  let auditionSaving = false;
  let auditionDirty = false;
  let auditionSubmitting = false;
  let auditionError = "";

  let votingData = null;
  let votingDraft = null; // { categories: { script: { order, answers, picks, skipped } } }
  let votingLoading = false;
  let votingSaving = false;
  let votingDirty = false;
  let votingSubmitting = false;
  let votingError = "";
  let answerDuel = null;
  let undoDuel = null;

  function defaultStageForPhase(phase) {
    if (phase === "audition" || phase === "qualified") return "audition";
    if (phase === "voting" || phase === "closed" || phase === "published") return "voting";
    return "nomination";
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function workKey(work) {
    return work.source + ":" + work.source_id;
  }

  function currentCatMeta() {
    return state.categories.find((c) => c.key === activeCategory) || state.categories[0];
  }

  function entriesFor(catKey) {
    return Array.isArray(state.entries?.[catKey]) ? state.entries[catKey] : [];
  }

  function totalPicks() {
    return state.categories.reduce((sum, cat) => sum + entriesFor(cat.key).length, 0);
  }

  function maxTotalPicks() {
    return state.categories.reduce((sum, cat) => sum + (cat.limit || 3), 0);
  }

  function notify(message, isError = false) {
    clearTimeout(noticeTimer);
    noticeLine.textContent = message;
    noticeLine.toggleAttribute("data-error", isError);
    noticeTimer = setTimeout(() => { noticeLine.textContent = ""; }, isError ? 6500 : 3300);
  }

  function setSearchStatus(message, isError = false) {
    searchStatusLine.textContent = message;
    searchStatusLine.toggleAttribute("data-error", isError);
  }

  function syncSelectionPanel() {
    if (!dock || !selectionPanel) return;
    if (compactLayout.matches && activeStage === "nomination") {
      dock.hidden = false;
      if (selectionPanel.open && !selectionPanel.matches(":modal")) selectionPanel.close();
    } else {
      dock.hidden = true;
      if (selectionPanel.matches(":modal")) selectionPanel.close();
      if (!selectionPanel.open && activeStage === "nomination") selectionPanel.show();
    }
  }

  syncSelectionPanel();
  compactLayout.addEventListener("change", syncSelectionPanel);
  openSelectionBtn?.addEventListener("click", () => {
    selectionPanel.showModal();
    selectionTitle?.focus({ preventScroll: true });
  });
  reducedMotion.addEventListener("change", () => countFeedback?.cancel());

  // 海苔涂黑遮罩：桌面端悬停/聚焦显影，移动端点击切换显影。
  document.addEventListener("click", (event) => {
    const spoiler = event.target.closest("[data-spoiler]");
    if (!spoiler) return;
    const insideTab = spoiler.closest(".awards-tab");
    if (!insideTab) {
      event.preventDefault();
      event.stopPropagation();
    }
    spoiler.classList.toggle("is-revealed");
  });

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    const spoiler = event.target.closest("[data-spoiler]");
    if (!spoiler || spoiler.closest(".awards-tab")) return;
    event.preventDefault();
    spoiler.classList.toggle("is-revealed");
  });

  if (banner) {
    banner.addEventListener("click", (event) => {
      if (event.target.closest("a, button, [data-spoiler]")) return;
      banner.querySelector(".awards-banner-cta")?.click();
    });
  }

  // Pairwise insertion sort helpers (matching contest_logic.go & ballot.js).
  const INSERTION_PREFIX = "i";

  function replayInsertion(ids, answers) {
    if (!ids.length) return { blocks: [] };
    const blocks = [[ids[0]]];
    let at = 1;
    for (const id of ids.slice(1)) {
      let low = 0;
      let high = blocks.length;
      let tied = false;
      while (low < high) {
        const middle = Math.floor((low + high) / 2);
        const answer = answers[at++];
        if (!answer) return { blocks, pair: [[id], blocks[middle]] };
        if (answer === "3") {
          blocks[middle].push(id);
          tied = true;
          break;
        }
        if (answer === "1") high = middle;
        else low = middle + 1;
      }
      if (!tied) blocks.splice(low, 0, [id]);
    }
    return { blocks };
  }

  function awardTierBounds(n) {
    if (n <= 0) return [0, 0];
    if (n === 1) return [1, 1];
    if (n === 2) return [1, 2];
    const sCount = Math.floor((n + 2) / 3);
    const aCount = Math.floor((n - sCount + 1) / 2);
    return [sCount, sCount + aCount];
  }

  function tierForIndex(pos, n) {
    const [sLimit, aLimit] = awardTierBounds(n);
    if (pos < sLimit) return "S";
    if (pos < aLimit) return "A";
    return "B";
  }

  function distributeAwards(blocks, picks, total) {
    const [sLimit, aLimit] = awardTierBounds(total);
    const ids = [];
    let at = 0;
    const boundaryAt = (len) => (len < sLimit ? sLimit : len < aLimit ? aLimit : total);
    for (const block of blocks) {
      const left = block.slice();
      while (left.length > boundaryAt(ids.length) - ids.length) {
        const idx = left.indexOf(picks[at++]);
        if (idx < 0) {
          return {
            ids,
            left,
            tier: tierForIndex(ids.length, total),
            need: boundaryAt(ids.length) - ids.length,
          };
        }
        ids.push(...left.splice(idx, 1));
      }
      ids.push(...left);
    }
    return { ids };
  }

  function confirmDialog(message, action) {
    return new Promise((resolve) => {
      const close = (val) => () => dialog.close(val);
      const dialog = el("dialog", "bl-confirm");
      dialog.append(
        el("h2", "", action),
        el("p", "", message),
        (() => {
          const row = el("div", "bl-tools");
          const c = el("button", "button outline", "取消");
          c.type = "button";
          c.addEventListener("click", close("cancel"));
          const ok = el("button", "button", "确认" + action);
          ok.type = "button";
          ok.addEventListener("click", close("ok"));
          row.append(c, ok);
          return row;
        })()
      );
      dialog.addEventListener("close", () => {
        resolve(dialog.returnValue === "ok");
        dialog.remove();
      }, { once: true });
      awardsSection.append(dialog);
      dialog.showModal();
    });
  }

  function updateSummaryBadges() {
    const phase = state.phase || "nomination";
    const total = totalPicks();
    const maxTotal = maxTotalPicks();
    if (navBadge) {
      if (phase === "nomination") {
        navBadge.textContent = total + "/" + maxTotal;
        navBadge.hidden = !loaded;
        navBadge.classList.toggle("is-nonzero", total > 0);
      } else {
        navBadge.textContent = PHASE_BADGE[phase] || phase;
        navBadge.hidden = !loaded;
        navBadge.classList.toggle("is-nonzero", phase === "audition" || phase === "voting" || phase === "published");
      }
    }
    if (bannerState) {
      bannerState.textContent = PHASE_BADGE[phase] || "进行中";
      bannerState.classList.toggle("active", phase === "nomination" || phase === "audition" || phase === "voting");
    }
    if (bannerStages) {
      const order = { nomination: 0, review: 0, audition: 1, qualified: 1, voting: 2, closed: 2, published: 2 };
      const curIdx = order[phase] ?? 0;
      for (const chip of bannerStages.querySelectorAll("[data-stage]")) {
        const sIdx = order[chip.dataset.stage] ?? 0;
        chip.classList.toggle("is-active", sIdx === curIdx);
        chip.classList.toggle("is-done", sIdx < curIdx);
      }
    }
    if (bannerCta) {
      const ctaMap = {
        nomination: "进入单项奖提名",
        review: "查看单项奖提名",
        audition: "进入单项奖海选",
        qualified: "查看单项奖进度",
        voting: "进入单项奖投票",
        closed: "查看单项奖状态",
        published: "查看单项奖榜单",
      };
      bannerCta.replaceChildren(document.createTextNode((ctaMap[phase] || "进入单项奖") + " "), el("span", "", "↗"));
      bannerCta.lastChild.setAttribute("aria-hidden", "true");
    }
    if (bannerPills) {
      const nodes = [];
      for (const cat of state.categories) {
        const count = entriesFor(cat.key).length;
        const limit = cat.limit || 3;
        const pill = el("span", "awards-mini-pill");
        if (count >= limit) pill.classList.add("is-full");
        else if (count > 0) pill.classList.add("has-picks");
        pill.append(el("span", "", cat.short), el("strong", "", count + "/" + limit));
        nodes.push(pill);
      }
      bannerPills.replaceChildren(...nodes);
    }
  }

  function renderStageTabs() {
    if (!stageTabsHost) return;
    const phase = state.phase || "nomination";
    const badgeLabels = {
      nomination: phase === "nomination" ? "进行中" : "已截止",
      audition: phase === "audition" ? "进行中" : (phase === "nomination" || phase === "review") ? "未开放" : "已截止",
      voting: phase === "voting" ? "进行中" : phase === "published" ? "已公布" : phase === "closed" ? "待公布" : "未开放",
    };
    for (const btn of stageTabsHost.querySelectorAll("[data-awards-stage]")) {
      const s = btn.dataset.awardsStage;
      btn.setAttribute("aria-selected", String(s === activeStage));
      const badge = btn.querySelector("[data-stage-badge]");
      if (badge) {
        badge.textContent = badgeLabels[s] || "";
        badge.classList.toggle("is-open", badgeLabels[s] === "进行中" || badgeLabels[s] === "已公布");
      }
    }
  }

  function switchStage(nextStage) {
    if (activeStage === nextStage) return;
    activeStage = nextStage;
    renderStageTabs();
    renderTabs();
    syncStagePanels();
    if (activeStage === "audition" && !auditionData && !auditionLoading) loadAudition();
    if (activeStage === "voting" && !votingData && !votingLoading) loadVoting();
  }

  function syncStagePanels() {
    if (nominationPanel) nominationPanel.hidden = activeStage !== "nomination";
    if (auditionPanel) auditionPanel.hidden = activeStage !== "audition";
    if (votingPanel) votingPanel.hidden = activeStage !== "voting";
    syncSelectionPanel();
    if (activeStage === "audition") renderAuditionPanel();
    if (activeStage === "voting") renderVotingPanel();
  }

  stageTabsHost?.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-awards-stage]");
    if (!btn) return;
    switchStage(btn.dataset.awardsStage);
  });

  function updateSyncStatus() {
    const pending = loading || busy || pendingAddKeys.size > 0 || pendingRemoveIds.size > 0;
    const syncState = loadError ? "error" : !loaded || pending ? "pending" : "saved";
    const label = loadError ? (loaded ? "保存失败" : "读取失败")
      : !loaded ? "正在读取评选" : pending ? "同步中" : "已自动保存";
    for (const indicator of [syncLine, dockSync]) {
      if (!indicator) continue;
      if (indicator.textContent !== label) indicator.textContent = label;
      indicator.dataset.state = syncState;
    }
    if (errorLine) {
      errorLine.textContent = loadError;
      errorLine.hidden = !loadError;
    }
    if (retryBtn) retryBtn.hidden = !loadError;

    const total = totalPicks();
    const maxTotal = maxTotalPicks();
    if (exportBtn) {
      exportBtn.disabled = Boolean(previewRequest) || !loaded || total === 0;
    }
    if (exportHint) {
      exportHint.textContent = total === 0
        ? "已选 0 / " + maxTotal + "，任意填写至少 1 项即可导出汇总海报。"
        : "已选 " + total + " / " + maxTotal + "，点击可生成汇总 PNG 海报。";
    }
  }

  function categoryTabBadge(cat) {
    if (activeStage === "audition" && auditionData?.phase === "audition" && auditionDraft) {
      const picks = auditionDraft.categories?.[cat.key]?.length || 0;
      const limit = Math.min(auditionData.audition_max || 3, (auditionData.candidates?.[cat.key] || []).length);
      return { text: picks + "/" + limit, full: limit > 0 && picks >= limit };
    }
    if (activeStage === "voting" && votingData?.phase === "voting" && votingDraft) {
      const cands = votingData.candidates?.[cat.key] || [];
      if (!cands.length) return { text: "空", full: false };
      const cb = votingDraft.categories?.[cat.key] || { order: [], answers: INSERTION_PREFIX, skipped: false };
      if (cb.skipped) return { text: "已跳过", full: false };
      if (cands.length === 1 || (cb.order && cb.order.length === cands.length)) return { text: "✓ 已分档", full: true };
      const steps = Math.max(0, (cb.answers || INSERTION_PREFIX).length - 1);
      return { text: steps > 0 ? steps + " 次" : "待排序", full: false };
    }
    if (activeStage === "voting" && votingData?.phase === "published") {
      const rows = votingData.results?.[cat.key] || [];
      return { text: rows.length ? rows.length + " 项" : "本届空缺", full: rows.length > 0 };
    }
    const count = entriesFor(cat.key).length;
    const limit = cat.limit || 3;
    return { text: count + "/" + limit, full: count >= limit };
  }

  function renderTabs() {
    if (!tabsHost) return;
    const buttons = [];
    for (const cat of state.categories) {
      const badge = categoryTabBadge(cat);
      const btn = el("button", "awards-tab");
      btn.type = "button";
      btn.role = "tab";
      btn.dataset.category = cat.key;
      btn.setAttribute("aria-selected", String(cat.key === activeCategory));
      if (badge.full) btn.classList.add("is-full");

      btn.append(el("span", "", cat.label));
      if (cat.spoiler) {
        const spoiler = el("span", "awards-spoiler", cat.spoiler);
        spoiler.dataset.spoiler = "";
        btn.append(spoiler);
      }
      btn.append(el("span", "awards-tab-count", badge.text));
      btn.addEventListener("click", () => switchCategory(cat.key));
      buttons.push(btn);
    }
    tabsHost.replaceChildren(...buttons);
  }

  function switchCategory(nextKey) {
    if (nextKey === activeCategory) return;
    activeCategory = nextKey;
    composingWorkKey = "";
    editingNoteIds.clear();
    renderAll();
    updateResultCards();
    if (activeStage === "audition") renderAuditionPanel();
    if (activeStage === "voting") renderVotingPanel();
  }

  function renderSelectedPanel() {
    const cat = currentCatMeta();
    const items = entriesFor(cat.key);
    const limit = cat.limit || 3;
    const count = items.length;
    const nomOpen = state.phase === "nomination";

    if (stageState) {
      stageState.textContent = PHASE_BADGE[state.phase] || "进行中";
      stageState.classList.toggle("active", state.phase === "nomination" || state.phase === "audition" || state.phase === "voting");
    }
    if (leadLine) {
      leadLine.textContent = nomOpen
        ? "每项可选 1–3 个，不强制全填；与主榜独立运行「提名 → 海选 → 对比投票」三阶段。"
        : state.phase === "published"
          ? "选择奖项查看排名和各档票数。"
          : "单项奖提名已截止。可切换到当前开放的海选或投票阶段继续参与。";
    }
    if (closedPanel) closedPanel.hidden = nomOpen;
    if (searchForm) {
      searchForm.hidden = !nomOpen;
      searchForm.inert = !nomOpen;
    }
    if (resultsHost) resultsHost.hidden = !nomOpen;

    selectionTitle.textContent = cat.label;
    const prevCount = selectionCount.textContent;
    selectionCount.textContent = String(count);
    dockCount.textContent = cat.short + " " + count + " / " + limit;

    if (prevCount !== String(count) && !reducedMotion.matches) {
      countFeedback?.cancel();
      const counter = compactLayout.matches ? dockCount : selectionCount;
      countFeedback = counter.animate(
        [{ transform: "translateY(3px)", opacity: .6 }, { transform: "none", opacity: 1 }],
        { duration: 160, easing: "cubic-bezier(.23, 1, .32, 1)" }
      );
    }

    meterSegments.forEach((seg, idx) => seg.classList.toggle("filled", idx < count));
    selectionHint.textContent = count === 0
      ? "可选 1–" + limit + " 个，不填也不影响其他单项。"
      : count >= limit
        ? "本单项已选满 " + limit + " 个。"
        : "还可再选 " + (limit - count) + " 个。";
    selectionHint.hidden = false;
    selectionEmpty.hidden = count !== 0;

    const cards = items.map((entry) => buildSelectedCard(entry, cat, nomOpen));
    selectionList.replaceChildren(...cards);
  }

  function buildSelectedCard(entry, cat, nomOpen) {
    const work = entry.work;
    const row = el("li", "work-card has-work-details");
    const cover = el("div", "work-cover", "暂无封面");
    cover.setAttribute("aria-hidden", "true");
    if (work.cover_url) {
      const img = catalogCoverImage(work);
      if (img) cover.append(img);
    }

    const description = el("div");
    const title = el("h3", "work-title");
    if (cat.requires_character) {
      title.textContent = entry.character_name;
      description.append(title);
      const workTrigger = workDetailsTrigger(work);
      const workSub = el("p", "awards-entry-sub");
      workSub.append("出自 ", workTrigger);
      description.append(workSub);
    } else {
      title.append(workDetailsTrigger(work));
      description.append(title);
      if (work.original_title && work.original_title !== work.title) {
        description.append(el("p", "work-original", work.original_title));
      }
    }
    const sourceLink = el("a", "work-source", (sourceNames[work.source] || work.source) + " · " + work.source_id);
    sourceLink.href = work.source_url;
    sourceLink.target = "_blank";
    sourceLink.rel = "noopener noreferrer";
    description.append(sourceLink);

    const removeBtn = el("button", "button outline compact", pendingRemoveIds.has(entry.id) ? "移除中" : "移除");
    removeBtn.type = "button";
    removeBtn.hidden = !nomOpen;
    removeBtn.disabled = pendingRemoveIds.has(entry.id);
    removeBtn.setAttribute("aria-label", "移除 " + (entry.character_name || work.title));
    removeBtn.addEventListener("click", () => removeEntry(cat.key, entry));
    removeBtn.classList.add("work-action");

    const noteRow = el("div", "awards-note-row");
    const isEditing = nomOpen && editingNoteIds.has(entry.id);
    if (isEditing) {
      const form = el("form", "awards-note-form");
      const input = el("input", "awards-note-input");
      input.type = "text";
      input.maxLength = 120;
      input.value = entry.note || "";
      input.placeholder = cat.note_placeholder || "可选：补充简评";
      input.setAttribute("aria-label", cat.note_label || "备注");

      const actions = el("div", "awards-note-actions");
      const cancelBtn = el("button", "button outline compact", "取消");
      cancelBtn.type = "button";
      cancelBtn.addEventListener("click", () => {
        editingNoteIds.delete(entry.id);
        renderSelectedPanel();
      });
      const saveBtn = el("button", "button compact", "保存");
      saveBtn.type = "submit";
      actions.append(cancelBtn, saveBtn);
      form.append(input, actions);
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        saveNote(cat.key, entry, input.value, saveBtn);
      });
      noteRow.append(form);
      queueMicrotask(() => input.focus());
    } else if (nomOpen || entry.note) {
      const noteText = entry.note
        ? (cat.key === "music" ? "♪ " + entry.note : entry.note)
        : (cat.key === "music" ? "添加推荐曲名（可选）" : "添加简评（可选）");
      const pill = el(nomOpen ? "button" : "div", "awards-note-pill" + (entry.note ? " has-note" : ""));
      if (nomOpen) pill.type = "button";
      pill.append(el("span", "", noteText));
      if (nomOpen) {
        pill.append(el("span", "awards-note-edit-label", entry.note ? "编辑" : "+ 补充"));
        pill.addEventListener("click", () => {
          editingNoteIds.add(entry.id);
          renderSelectedPanel();
        });
      }
      noteRow.append(pill);
    }

    row.append(cover, description, removeBtn);
    if (noteRow.childElementCount > 0) row.append(noteRow);
    return row;
  }

  function renderAll() {
    renderStageTabs();
    renderTabs();
    renderSelectedPanel();
    syncStagePanels();
    updateSummaryBadges();
    updateSyncStatus();
  }

  async function fetchState() {
    if (loading) return;
    loading = true;
    loadError = "";
    updateSyncStatus();
    try {
      const response = await fetch("/api/awards");
      if (response.status === 401) throw new Error("登录已失效，请重新登录。");
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.entries) {
        throw new Error(data?.message || "暂时无法读取单项奖，请重试。");
      }
      state = data;
      loaded = true;
      if (!stageInitialized) {
        stageInitialized = true;
        activeStage = defaultStageForPhase(state.phase);
      }
      renderAll();
      updateResultCards();
      if (activeStage === "audition" && !auditionData) loadAudition();
      if (activeStage === "voting" && !votingData) loadVoting();
    } catch (error) {
      loadError = error instanceof TypeError ? "网络暂不可用，请重试。" : error.message;
      updateSyncStatus();
    } finally {
      loading = false;
      updateSyncStatus();
    }
  }

  async function createEntry(catKey, work, characterName, note) {
    const key = workKey(work);
    if (!loaded || state.phase !== "nomination" || pendingAddKeys.has(key)) return;
    pendingAddKeys.add(key);
    updateResultCards();
    updateSyncStatus();
    try {
      const response = await fetch("/api/awards/" + encodeURIComponent(catKey), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          source: work.source,
          source_id: work.source_id,
          character_name: characterName || "",
          note: note || "",
        }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        if (data?.entries) {
          state = data;
          renderAll();
        }
        notify(data?.message || "暂时无法加入，请重试。", true);
        return;
      }
      state = data;
      composingWorkKey = "";
      renderAll();
      notify(characterName ? "已加入角色「" + characterName + "」。" : "已加入「" + work.title + "」。");
    } catch {
      notify("网络暂不可用，请重试。", true);
    } finally {
      pendingAddKeys.delete(key);
      updateResultCards();
      updateSyncStatus();
    }
  }

  async function saveNote(catKey, entry, nextNote, submitBtn) {
    if (busy) return;
    busy = true;
    if (submitBtn) submitBtn.disabled = true;
    updateSyncStatus();
    try {
      const response = await fetch("/api/awards/" + encodeURIComponent(catKey) + "/" + entry.id, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note: nextNote }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        notify(data?.message || "暂时无法保存备注，请重试。", true);
        return;
      }
      state = data;
      editingNoteIds.delete(entry.id);
      renderAll();
      notify("已更新备注。");
    } catch {
      notify("网络暂不可用，请重试。", true);
    } finally {
      busy = false;
      updateSyncStatus();
    }
  }

  async function removeEntry(catKey, entry) {
    if (pendingRemoveIds.has(entry.id)) return;
    pendingRemoveIds.add(entry.id);
    renderSelectedPanel();
    updateSyncStatus();
    try {
      const response = await fetch("/api/awards/" + encodeURIComponent(catKey) + "/" + entry.id, {
        method: "DELETE",
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        notify(data?.message || "暂时无法移除，请重试。", true);
        return;
      }
      state = data;
      editingNoteIds.delete(entry.id);
      renderAll();
      updateResultCards();
      notify("已移除「" + (entry.character_name || entry.work?.title || "") + "」。");
    } catch {
      notify("网络暂不可用，请重试。", true);
    } finally {
      pendingRemoveIds.delete(entry.id);
      renderSelectedPanel();
      updateSyncStatus();
    }
  }

  function updateResultCards() {
    const cat = currentCatMeta();
    const items = entriesFor(cat.key);
    const limit = cat.limit || 3;
    const full = items.length >= limit;
    const nomOpen = state.phase === "nomination";

    for (const item of resultEntries) {
      const { work, row, button, composerHost } = item;
      const key = workKey(work);
      const pending = pendingAddKeys.has(key);
      const matchingEntries = items.filter((entry) => entry.work && workKey(entry.work) === key);
      const alreadyAddedWork = !cat.requires_character && matchingEntries.length > 0;
      const isComposing = cat.requires_character && composingWorkKey === key;

      row.classList.toggle("is-composing", isComposing);
      row.toggleAttribute("data-selected", matchingEntries.length > 0);
      button.classList.toggle("is-importing", pending);

      const disabled = !loaded || !nomOpen || pending || full || alreadyAddedWork;
      button.setAttribute("aria-disabled", String(disabled));
      button.tabIndex = disabled ? -1 : 0;

      if (pending) button.textContent = "加入中";
      else if (alreadyAddedWork) button.textContent = "已加入";
      else if (full) button.textContent = "名额已满";
      else if (cat.requires_character) {
        button.textContent = isComposing ? "收起输入" : matchingEntries.length ? "继续选角" : "选择角色";
      } else {
        button.textContent = "加入" + cat.short;
      }
      button.setAttribute("aria-label", button.textContent + " " + work.title);

      if (isComposing && !composerHost.childElementCount) {
        composerHost.append(buildCharacterComposer(work, cat));
      } else if (!isComposing && composerHost.childElementCount) {
        composerHost.replaceChildren();
      }
    }
  }

  function buildCharacterComposer(work, cat) {
    const form = el("form", "awards-char-composer");
    const charLabel = el("label", "", "角色名（必填）");
    const charInput = el("input");
    charInput.type = "text";
    charInput.maxLength = 80;
    charInput.required = true;
    charInput.placeholder = "例如：亚托莉 / 绪方理奈";
    charLabel.append(charInput);

    const noteLabel = el("label", "", cat.note_label || "简评（可选）");
    const noteInput = el("input");
    noteInput.type = "text";
    noteInput.maxLength = 120;
    noteInput.placeholder = cat.note_placeholder || "可选：补充简评";
    noteLabel.append(noteInput);

    const actions = el("div", "awards-char-actions");
    const cancelBtn = el("button", "button outline compact", "取消");
    cancelBtn.type = "button";
    cancelBtn.addEventListener("click", () => {
      composingWorkKey = "";
      updateResultCards();
    });
    const submitBtn = el("button", "button compact", "确认加入");
    submitBtn.type = "submit";
    actions.append(cancelBtn, submitBtn);

    form.append(charLabel, noteLabel, actions);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const charName = charInput.value.trim();
      if (!charName) {
        charInput.focus();
        return;
      }
      createEntry(cat.key, work, charName, noteInput.value.trim());
    });
    queueMicrotask(() => charInput.focus());
    return form;
  }

  function showEmpty(title, details) {
    const empty = el("div", "catalog-empty");
    const icon = el("span", "search-symbol");
    icon.setAttribute("aria-hidden", "true");
    empty.append(icon, el("h2", "", title), el("p", "", details));
    resultEntries = [];
    resultsHost.replaceChildren(empty);
  }

  function showSearchSkeletons() {
    const list = el("ul", "work-list result-list");
    list.setAttribute("aria-hidden", "true");
    for (let index = 0; index < 4; index++) {
      const row = el("li", "work-card skeleton-card");
      const desc = el("div");
      desc.append(el("span", "skeleton-line"), el("span", "skeleton-line"));
      row.append(el("span", "work-cover"), desc, el("span", "work-action"));
      list.append(row);
    }
    resultsHost.replaceChildren(list);
  }

  function showResults(groups, query, successful) {
    const works = groups.flatMap((group) => group.works.map((work, rank) => ({ work, rank })))
      .sort((a, b) => a.rank - b.rank);
    const unavailable = groups.filter((group) => group.unavailable).map((group) => sourceNames[group.source]);
    const warning = unavailable.length ? unavailable.join("、") + " 暂不可用。" : "";

    if (!successful) {
      showEmpty("搜索暂不可用", "请稍后重试，或切换到其他来源。");
      setSearchStatus(warning || "暂时无法搜索作品。", true);
      return;
    }

    const seen = new Set();
    const uniqueWorks = [];
    for (const { work } of works) {
      const key = workKey(work);
      if (seen.has(key)) continue;
      seen.add(key);
      uniqueWorks.push(work);
    }

    setSearchStatus("「" + query + "」找到 " + uniqueWorks.length + " 部作品。" + warning);
    if (!uniqueWorks.length) {
      showEmpty("没有匹配的作品", "试试作品原名、较短的关键词，或切换搜索来源。");
      return;
    }

    resultEntries = [];
    composingWorkKey = "";
    const list = el("ul", "work-list result-list");
    list.setAttribute("aria-label", "匹配的作品");

    for (const work of uniqueWorks) {
      const key = workKey(work);
      const row = el("li", "work-card has-work-details awards-result-card");
      const cover = el("div", "work-cover", "暂无封面");
      cover.setAttribute("aria-hidden", "true");
      if (work.cover_url) {
        const image = catalogCoverImage(work);
        if (image) cover.append(image);
      }

      const description = el("div");
      const title = el("h3", "work-title");
      title.append(workDetailsTrigger(work));
      description.append(title);
      if (work.original_title && work.original_title !== work.title) {
        description.append(el("p", "work-original", work.original_title));
      }
      const link = el("a", "work-source", (sourceNames[work.source] || work.source) + " · " + work.source_id);
      link.href = work.source_url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      description.append(link);

      const actionBtn = el("button", "button outline compact work-action");
      actionBtn.type = "button";
      actionBtn.addEventListener("click", () => {
        if (actionBtn.getAttribute("aria-disabled") === "true") return;
        const cat = currentCatMeta();
        if (cat.requires_character) {
          composingWorkKey = composingWorkKey === key ? "" : key;
          updateResultCards();
        } else {
          createEntry(cat.key, work, "", "");
        }
      });

      const composerHost = el("div", "awards-composer-host");
      row.append(cover, description, actionBtn, composerHost);
      resultEntries.push({ work, row, button: actionBtn, composerHost });
      list.append(row);
    }

    updateResultCards();
    if (!awardsView.hidden) {
      list.setAttribute("data-entering", "");
      const lastAnimated = list.children[Math.min(list.children.length, 4) - 1];
      lastAnimated?.addEventListener("animationend", () => list.removeAttribute("data-entering"), { once: true });
    }
    resultsHost.replaceChildren(list);
  }

  /* ---------- 海选阶段（/api/awards/audition） ---------- */

  async function loadAudition() {
    if (auditionLoading) return;
    auditionLoading = true;
    auditionError = "";
    renderAuditionPanel();
    try {
      const response = await fetch("/api/awards/audition", { cache: "no-store" });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data) throw new Error(data?.message || "暂时无法读取单项奖海选。");
      auditionData = data;
      state.phase = data.phase;
      const initial = data.draft || data.submitted || {};
      auditionDraft = { categories: {} };
      for (const cat of state.categories) {
        auditionDraft.categories[cat.key] = Array.isArray(initial.categories?.[cat.key])
          ? initial.categories[cat.key].slice() : [];
      }
      auditionDirty = false;
      renderStageTabs();
      renderTabs();
      updateSummaryBadges();
    } catch (err) {
      auditionError = err.message;
    } finally {
      auditionLoading = false;
      renderAuditionPanel();
    }
  }

  async function saveAuditionDraft() {
    if (auditionSaving || auditionSubmitting || !auditionData) return;
    auditionSaving = true;
    try {
      while (auditionDirty) {
        auditionDirty = false;
        renderAuditionPanel();
        const response = await fetch("/api/awards/audition/draft", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...auditionDraft, revision: auditionData.revision }),
        });
        const saved = await response.json().catch(() => null);
        if (!response.ok || !saved) throw new Error(saved?.message || "保存海选草稿失败。");
        auditionData.revision = saved.revision;
        auditionError = "";
      }
    } catch (err) {
      auditionError = err.message;
      auditionDirty = true;
    } finally {
      auditionSaving = false;
      renderAuditionPanel();
    }
  }

  async function submitAuditionBallot() {
    if (auditionSubmitting || auditionSaving || auditionDirty || !auditionData) return;
    const total = Object.values(auditionDraft.categories).reduce((s, arr) => s + arr.length, 0);
    if (!total) {
      notify("请至少在一个单项中选择支持对象后再提交。", true);
      return;
    }
    if (!await confirmDialog(`确认提交单项奖海选选票（共选择 ${total} 项）？截止前仍可修改并重新提交。`, "提交")) return;
    auditionSubmitting = true;
    renderAuditionPanel();
    try {
      const response = await fetch("/api/awards/audition/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...auditionDraft, revision: auditionData.revision }),
      });
      const saved = await response.json().catch(() => null);
      if (!response.ok || !saved) throw new Error(saved?.message || "提交失败，请重试。");
      auditionData.revision = saved.revision;
      auditionData.submitted = structuredClone(auditionDraft);
      auditionError = "";
      notify("已提交单项奖海选选票。");
    } catch (err) {
      auditionError = err.message;
      notify(err.message, true);
    } finally {
      auditionSubmitting = false;
      renderAuditionPanel();
    }
  }

  function buildCandidateCover(work) {
    const box = el("span", "bl-cover");
    if (work?.cover_url) {
      const img = catalogCoverImage(work);
      if (img) box.append(img);
    }
    return box;
  }

  function renderAuditionPanel() {
    if (!auditionPanel || activeStage !== "audition") return;
    if (auditionLoading && !auditionData) {
      auditionPanel.replaceChildren(el("p", "bl-note", "正在读取单项奖海选…"));
      return;
    }
    if (auditionError && !auditionData) {
      const retry = el("button", "button outline compact", "重新读取");
      retry.type = "button";
      retry.addEventListener("click", loadAudition);
      auditionPanel.replaceChildren(el("div", "bl-box", el("p", "bl-note", auditionError), retry));
      return;
    }
    if (!auditionData) return;
    if (auditionData.phase !== "audition") {
      const ended = ["qualified", "voting", "closed", "published"].includes(auditionData.phase);
      const box = el("div", "bl-box");
      box.append(
        el("h2", "", ended ? "单项奖海选已截止" : "单项奖海选暂未开放"),
        el("p", "bl-note", ended
          ? (auditionData.submitted ? "已收到你的单项奖海选选票，请等待或进入排名投票。" : "海选阶段已结束。")
          : "当前正在进行提名或候选整理，开放海选后可在此分组投票。")
      );
      const refresh = el("button", "button outline compact", "刷新状态");
      refresh.type = "button";
      refresh.addEventListener("click", loadAudition);
      box.append(refresh);
      auditionPanel.replaceChildren(box);
      return;
    }

    const cat = currentCatMeta();
    const cands = auditionData.candidates?.[cat.key] || [];
    const selectedIDs = auditionDraft.categories[cat.key] || [];
    const maxPick = Math.min(auditionData.audition_max || 3, cands.length);

    const head = el("div", "awards-stage-head");
    const titleBox = el("div");
    titleBox.append(
      el("h2", "", cat.label + " · 海选"),
      el("p", "bl-note", cands.length
        ? `本单项共 ${cands.length} 位候选，最多选 ${maxPick} 个（也可跳过本项）。`
        : "本单项暂无候选。")
    );
    head.append(titleBox);

    const grid = el("div", "bl-grid");
    for (const cand of cands) {
      const isSelected = selectedIDs.includes(cand.id);
      const atLimit = selectedIDs.length >= maxPick;
      const btn = el("button", "bl-select");
      btn.type = "button";
      btn.setAttribute("aria-pressed", String(isSelected));
      btn.disabled = !isSelected && atLimit;
      btn.append(buildCandidateCover(cand.work));

      const meta = el("div", "awards-cand-meta");
      meta.append(el("span", "awards-cand-title", cand.character_name || cand.work.title));
      if (cand.character_name) {
        meta.append(el("span", "awards-cand-sub", "出自《" + cand.work.title + "》"));
      } else if (cand.work.original_title && cand.work.original_title !== cand.work.title) {
        meta.append(el("span", "awards-cand-sub", cand.work.original_title));
      }
      if (cand.note_texts?.length) {
        const prefix = cat.key === "music" ? "♪ " : "";
        meta.append(el("span", "awards-cand-note", prefix + cand.note_texts.slice(0, 2).join(" · ")));
      }
      btn.append(meta);
      btn.addEventListener("click", () => {
        const list = auditionDraft.categories[cat.key];
        const idx = list.indexOf(cand.id);
        if (idx >= 0) list.splice(idx, 1);
        else if (list.length < maxPick) list.push(cand.id);
        auditionDirty = true;
        renderTabs();
        renderAuditionPanel();
        saveAuditionDraft();
      });

      const poster = el("div", "bl-poster");
      poster.append(btn, workDetailsTrigger(cand.work));
      grid.append(poster);
    }

    const totalSelected = Object.values(auditionDraft.categories).reduce((s, arr) => s + arr.length, 0);
    const dockBar = el("div", "bl-dock");
    const statusText = auditionError ? "保存失败：" + auditionError
      : auditionSubmitting ? "正在提交选票…"
      : auditionSaving || auditionDirty ? "正在保存草稿…"
      : auditionData.submitted ? "✓ 已提交 · 截止前可修改重投" : "✓ 草稿已同步 · 提交后计票";
    const st = el("p", "bl-status" + (auditionError ? " bl-error" : ""), statusText);
    const submitBtn = el("button", "button", auditionData.submitted ? "重新提交海选选票" : "提交单项奖海选选票");
    submitBtn.type = "button";
    submitBtn.disabled = totalSelected === 0 || auditionDirty || auditionSaving || auditionSubmitting;
    submitBtn.addEventListener("click", submitAuditionBallot);
    dockBar.append(st, submitBtn);

    auditionPanel.replaceChildren(head, cands.length ? grid : el("p", "bl-note", "本单项没有入围候选，可切换其他单项投票。"), dockBar);
  }

  /* ---------- 排名投票与结果公布（/api/awards/voting） ---------- */

  async function loadVoting() {
    if (votingLoading) return;
    votingLoading = true;
    votingError = "";
    renderVotingPanel();
    try {
      const response = await fetch("/api/awards/voting", { cache: "no-store" });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data) throw new Error(data?.message || "暂时无法读取单项奖投票。");
      votingData = data;
      state.phase = data.phase;
      const initial = data.draft || data.submitted || {};
      votingDraft = { categories: {} };
      for (const cat of state.categories) {
        const cands = data.candidates?.[cat.key] || [];
        const saved = initial.categories?.[cat.key] || {};
        votingDraft.categories[cat.key] = {
          order: Array.isArray(saved.order) ? saved.order.slice()
            : (cands.length === 1 ? [cands[0].id] : []),
          answers: typeof saved.answers === "string" && saved.answers.startsWith(INSERTION_PREFIX)
            ? saved.answers : INSERTION_PREFIX,
          picks: Array.isArray(saved.picks) ? saved.picks.slice() : [],
          skipped: Boolean(saved.skipped),
        };
      }
      votingDirty = false;
      renderStageTabs();
      renderTabs();
      updateSummaryBadges();
    } catch (err) {
      votingError = err.message;
    } finally {
      votingLoading = false;
      renderVotingPanel();
    }
  }

  async function saveVotingDraft() {
    if (votingSaving || votingSubmitting || !votingData) return;
    votingSaving = true;
    try {
      while (votingDirty) {
        votingDirty = false;
        renderVotingPanel();
        const response = await fetch("/api/awards/voting/draft", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...votingDraft, revision: votingData.revision }),
        });
        const saved = await response.json().catch(() => null);
        if (!response.ok || !saved) throw new Error(saved?.message || "保存投票草稿失败。");
        votingData.revision = saved.revision;
        votingError = "";
      }
    } catch (err) {
      votingError = err.message;
      votingDirty = true;
    } finally {
      votingSaving = false;
      renderVotingPanel();
    }
  }

  async function submitVotingBallot() {
    if (votingSubmitting || votingSaving || votingDirty || !votingData) return;
    const completed = state.categories.filter((cat) => {
      const cands = votingData.candidates?.[cat.key] || [];
      const cb = votingDraft.categories[cat.key];
      return cands.length > 0 && !cb.skipped && cb.order.length === cands.length;
    }).length;
    if (!completed) {
      notify("请至少完成一个单项的对比排序后再提交。", true);
      return;
    }
    if (!await confirmDialog(`确认提交单项奖排名选票（已完成 ${completed} 个单项排序）？`, "提交")) return;
    votingSubmitting = true;
    renderVotingPanel();
    try {
      const response = await fetch("/api/awards/voting/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...votingDraft, revision: votingData.revision }),
      });
      const saved = await response.json().catch(() => null);
      if (!response.ok || !saved) throw new Error(saved?.message || "提交失败，请重试。");
      votingData.revision = saved.revision;
      votingData.submitted = structuredClone(votingDraft);
      votingError = "";
      notify("已提交单项奖排名选票。");
    } catch (err) {
      votingError = err.message;
      notify(err.message, true);
    } finally {
      votingSubmitting = false;
      renderVotingPanel();
    }
  }

  function renderPublishedResults(cat) {
    const rows = votingData.results?.[cat.key] || [];
    // Each complete ballot grades every finalist in this category once.
    const ballots = rows.length ? rows[0].s + rows[0].a + rows[0].b : 0;
    const head = el("div", "awards-stage-head");
    const left = el("div");
    left.append(
      el("h2", "", cat.label + " · 最终榜单"),
      el("p", "bl-note", `本项有效选票 ${ballots} 张 · S 档 3 分、A 档 2 分、B 档 1 分。`)
    );
    const csvLink = el("a", "button outline compact", "导出结果 CSV ↓");
    csvLink.href = "/api/admin/awards/contest.csv?kind=voting";
    csvLink.download = "";
    head.append(left);

    if (!rows.length) {
      votingPanel.replaceChildren(head, el("p", "bl-note", "本届空缺"));
      return;
    }

    const list = el("div", "awards-result-list");
    for (const row of rows) {
      const cand = row.candidate || {};
      const work = cand.work || {};
      const item = el("div", "awards-result-row" + (row.rank <= 3 ? " is-top" : ""));
      const medal = row.rank === 1 ? "🥇" : row.rank === 2 ? "🥈" : row.rank === 3 ? "🥉" : "#" + row.rank;
      const rankEl = el("div", "awards-result-rank", medal);

      const coverEl = el("div", "awards-result-cover");
      if (work.cover_url) {
        const img = catalogCoverImage(work);
        if (img) coverEl.append(img);
      } else {
        coverEl.textContent = "无图";
      }

      const info = el("div");
      if (cand.character_name) {
        info.append(el("strong", "awards-cand-title", cand.character_name));
        const sub = el("div", "awards-cand-sub");
        sub.append("出自 ", workDetailsTrigger(work));
        info.append(sub);
      } else {
        const titleWrap = el("div", "awards-cand-title");
        titleWrap.append(work.source_id ? workDetailsTrigger(work) : el("strong", "", work.title || ""));
        info.append(titleWrap);
        if (work.original_title && work.original_title !== work.title) {
          info.append(el("div", "awards-cand-sub", work.original_title));
        }
      }
      if (cand.note_texts?.length) {
        const prefix = cat.key === "music" ? "♪ " : "";
        info.append(el("span", "awards-cand-note", prefix + cand.note_texts.slice(0, 3).join(" · ")));
      }

      const score = el("div", "awards-result-score");
      score.append(
        el("strong", "", row.points + " 分"),
        el("span", "", `S ${row.s} · A ${row.a} · B ${row.b}`)
      );

      item.append(rankEl, coverEl, info, score);
      list.append(item);
    }
    votingPanel.replaceChildren(head, list);
  }

  function renderVotingPanel() {
    answerDuel = null;
    undoDuel = null;
    if (!votingPanel || activeStage !== "voting") return;
    if (votingLoading && !votingData) {
      votingPanel.replaceChildren(el("p", "bl-note", "正在读取单项奖投票…"));
      return;
    }
    if (votingError && !votingData) {
      const retry = el("button", "button outline compact", "重新读取");
      retry.type = "button";
      retry.addEventListener("click", loadVoting);
      votingPanel.replaceChildren(el("div", "bl-box", el("p", "bl-note", votingError), retry));
      return;
    }
    if (!votingData) return;

    const cat = currentCatMeta();
    if (votingData.phase === "published") {
      renderPublishedResults(cat);
      return;
    }
    if (votingData.phase !== "voting") {
      const ended = votingData.phase === "closed";
      const box = el("div", "bl-box");
      box.append(
        el("h2", "", ended ? "单项奖排名投票已截止" : "单项奖排名投票暂未开放"),
        el("p", "bl-note", ended
          ? "投票已结束，结果正在核对中。"
          : "海选晋级后将在此开启「两两对比」排序与 S / A / B 分档。")
      );
      const refresh = el("button", "button outline compact", "刷新状态");
      refresh.type = "button";
      refresh.addEventListener("click", loadVoting);
      box.append(refresh);
      votingPanel.replaceChildren(box);
      return;
    }

    const cands = votingData.candidates?.[cat.key] || [];
    const byID = new Map(cands.map((c) => [c.id, c]));
    const cb = votingDraft.categories[cat.key];
    const ids = cands.map((c) => c.id);

    const head = el("div", "awards-stage-head");
    const left = el("div");
    left.append(
      el("h2", "", cat.label + " · 两两对比决选"),
      el("p", "bl-note", cands.length
        ? `从本单项 ${cands.length} 名入围候选中通过两两对比排出 S / A / B 分档。`
        : "本单项暂无入围候选。")
    );
    const skipToggle = el("button", "button outline compact", cb.skipped ? "恢复参与本单项" : "跳过本单项");
    skipToggle.type = "button";
    skipToggle.hidden = cands.length === 0;
    skipToggle.addEventListener("click", () => {
      cb.skipped = !cb.skipped;
      votingDirty = true;
      renderTabs();
      renderVotingPanel();
      saveVotingDraft();
    });
    head.append(left, skipToggle);

    const stageArea = el("div", "bl-area");
    if (!cands.length) {
      stageArea.append(el("p", "bl-note", "本单项没有晋级候选，可切换其他单项。"));
    } else if (cb.skipped) {
      const box = el("div", "bl-box");
      box.append(
        el("h3", "", "已跳过「" + cat.label + "」"),
        el("p", "bl-note", "跳过该单项不会影响其他单项的投票与提交。")
      );
      stageArea.append(box);
    } else if (cands.length === 1) {
      cb.order = [cands[0].id];
      const box = el("div", "bl-box");
      box.append(el("h3", "", "仅 1 名候选入围，自动列为 S 档"), el("p", "bl-note", cands[0].character_name || cands[0].work.title));
      stageArea.append(box);
    } else {
      const replay = replayInsertion(ids, (cb.answers || INSERTION_PREFIX).replace(/!$/, ""));
      if (replay.pair) {
        const leftCand = byID.get(replay.pair[0][0]);
        const rightCand = byID.get(replay.pair[1][0]);

        const buildDuelCard = (cand, choiceCode) => {
          const side = el("div", "bl-side");
          const card = el("button", "bl-choice");
          card.type = "button";
          card.append(buildCandidateCover(cand.work));
          const titleBox = el("div", "bl-choice-title");
          const copy = el("span", "", cand.character_name || cand.work.title);
          const kbd = el("kbd", "", choiceCode === "1" ? "1" : "2");
          titleBox.append(copy, kbd);
          card.append(titleBox);
          card.addEventListener("click", () => answerChoice(choiceCode));
          side.append(card);
          const extra = [];
          if (cand.character_name) extra.push("《" + cand.work.title + "》");
          if (cand.note_texts?.length) extra.push((cat.key === "music" ? "♪ " : "") + cand.note_texts[0]);
          if (extra.length) side.append(el("p", "bl-more", extra.join(" · ")));
          return side;
        };

        const answerChoice = (code) => {
          cb.answers = (cb.answers || INSERTION_PREFIX) + code;
          const next = replayInsertion(ids, cb.answers);
          if (!next.pair) {
            const dist = distributeAwards(next.blocks, cb.picks, ids.length);
            if (!dist.left) cb.order = dist.ids;
          }
          votingDirty = true;
          renderTabs();
          renderVotingPanel();
          saveVotingDraft();
        };

        const undoChoice = () => {
          if ((cb.answers || INSERTION_PREFIX).length <= 1) return;
          cb.answers = cb.answers.slice(0, -1);
          cb.order = [];
          cb.picks = [];
          votingDirty = true;
          renderTabs();
          renderVotingPanel();
          saveVotingDraft();
        };

        answerDuel = answerChoice;
        undoDuel = undoChoice;

        const duel = el("div", "bl-compare");
        duel.append(
          buildDuelCard(leftCand, "1"),
          buildDuelCard(rightCand, "2")
        );

        const actions = el("div", "awards-duel-actions");
        const b1 = el("button", "button outline compact", "1 左边更好");
        b1.type = "button";
        b1.addEventListener("click", () => answerChoice("1"));
        const b3 = el("button", "button outline compact", "3 两者相当");
        b3.type = "button";
        b3.addEventListener("click", () => answerChoice("3"));
        const b2 = el("button", "button outline compact", "2 右边更好");
        b2.type = "button";
        b2.addEventListener("click", () => answerChoice("2"));
        const undoBtn = el("button", "button outline compact", "撤销上一步");
        undoBtn.type = "button";
        undoBtn.disabled = (cb.answers || INSERTION_PREFIX).length <= 1;
        undoBtn.addEventListener("click", undoChoice);
        actions.append(b1, b3, b2, undoBtn);

        stageArea.append(
          el("p", "bl-step", `已完成 ${Math.max(0, (cb.answers || INSERTION_PREFIX).length - 1)} 次比较 · 支持键盘 1 / 3 / 2 与 Backspace`),
          duel,
          actions
        );
      } else {
        const dist = distributeAwards(replay.blocks, cb.picks, ids.length);
        if (dist.left) {
          const box = el("div", "bl-box");
          box.append(
            el("h3", "", `请从以下并列候选中选出 ${dist.need} 个放入 ${dist.tier} 档`),
            el("p", "bl-note", "这些候选在对比中评价相当，但跨过了分档边界。")
          );
          const pickRow = el("div", "bl-options");
          for (const id of dist.left) {
            const cand = byID.get(id);
            const pBtn = el("button", "button outline compact", cand.character_name || cand.work.title);
            pBtn.type = "button";
            pBtn.addEventListener("click", () => {
              cb.picks.push(id);
              const nextDist = distributeAwards(replay.blocks, cb.picks, ids.length);
              if (!nextDist.left) cb.order = nextDist.ids;
              votingDirty = true;
              renderTabs();
              renderVotingPanel();
              saveVotingDraft();
            });
            pickRow.append(pBtn);
          }
          box.append(pickRow);
          stageArea.append(box);
        } else {
          if (!cb.answers.endsWith("!")) cb.order = dist.ids;
          const doneBar = el("div", "bl-row");
          const resetBtn = el("button", "button outline compact", "重新对比本单项");
          resetBtn.type = "button";
          resetBtn.addEventListener("click", () => {
            cb.answers = INSERTION_PREFIX;
            cb.picks = [];
            cb.order = [];
            votingDirty = true;
            renderTabs();
            renderVotingPanel();
            saveVotingDraft();
          });
          doneBar.append(el("p", "bl-note", "拖动或依次点选两项交换位置，提交后计票。"), resetBtn);
          stageArea.append(doneBar);
        }
      }

      // Live provisional S / A / B tier board
      const finalOrder = cb.order?.length === ids.length
        ? cb.order
        : replay.blocks.flat();
      if (finalOrder.length) {
        const board = el("div", "bl-board awards-tier-board");
        board.append(el("h3", "", cb.order?.length === ids.length ? "最终分档（S / A / B）" : "当前暂定梯队"));
        const tiersWrap = el("div", "awards-tier-shelf");
        const [sLim, aLim] = awardTierBounds(finalOrder.length);
        const tierGroups = [
          { name: "S", ids: finalOrder.slice(0, sLim) },
          { name: "A", ids: finalOrder.slice(sLim, aLim) },
          { name: "B", ids: finalOrder.slice(aLim) },
        ];
        for (const tg of tierGroups) {
          const row = el("div", "awards-tier-row");
          row.append(el("span", "awards-tier-grade", tg.name));
          const chips = el("div", "awards-tier-chips");
          for (const id of tg.ids) {
            const cand = byID.get(id);
            if (!cand) continue;
            const chip = el(cb.order.length === ids.length ? "button" : "span", "awards-tier-chip", cand.character_name || cand.work.title);
            if (chip.tagName === "BUTTON") chip.type = "button";
            chips.append(chip);
          }
          if (!tg.ids.length) chips.append(el("span", "bl-note", "—"));
          row.append(chips);
          tiersWrap.append(row);
        }
        if (cb.order.length === ids.length) {
          const chips = [...tiersWrap.querySelectorAll("button.awards-tier-chip")];
          bindTierSwaps(chips, chips, (from, to) => {
            if (votingSubmitting) return;
            [cb.order[from], cb.order[to]] = [cb.order[to], cb.order[from]];
            if (!cb.answers.endsWith("!")) cb.answers += "!";
            votingDirty = true;
            saveVotingDraft();
          });
        }
        board.append(tiersWrap);
        stageArea.append(board);
      }
    }

    const completedCount = state.categories.filter((c) => {
      const list = votingData.candidates?.[c.key] || [];
      const item = votingDraft.categories[c.key];
      return list.length > 0 && !item.skipped && item.order.length === list.length;
    }).length;
    const dockBar = el("div", "bl-dock");
    const statusText = votingError ? "保存失败：" + votingError
      : votingSubmitting ? "正在提交选票…"
      : votingSaving || votingDirty ? "正在保存进度…"
      : votingData.submitted ? "✓ 已提交 · 截止前可修改重投"
      : `✓ 草稿已同步 · 已完成 ${completedCount} 个单项`;
    const st = el("p", "bl-status" + (votingError ? " bl-error" : ""), statusText);
    const submitBtn = el("button", "button", votingData.submitted ? "重新提交排名选票" : "提交单项奖排名选票");
    submitBtn.type = "button";
    submitBtn.disabled = completedCount === 0 || votingDirty || votingSaving || votingSubmitting;
    submitBtn.addEventListener("click", submitVotingBallot);
    dockBar.append(st, submitBtn);

    votingPanel.replaceChildren(head, stageArea, dockBar);
  }

  document.addEventListener("keydown", (event) => {
    if (awardsView.hidden || activeStage !== "voting") return;
    if (event.target.closest("input, textarea, select, dialog")) return;
    if (event.key === "1" || event.key === "2" || event.key === "3") {
      if (answerDuel) {
        event.preventDefault();
        answerDuel(event.key);
      }
    } else if (event.key === "Backspace" && undoDuel) {
      event.preventDefault();
      undoDuel();
    }
  });

  searchForm?.addEventListener("change", (event) => {
    if (event.target.name === "source" && searchedQuery === keywordInput.value.trim()) {
      searchForm.requestSubmit();
    }
  });

  searchForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const params = new URLSearchParams(new FormData(searchForm));
    const query = params.get("q").trim();
    if (!query) {
      setSearchStatus("请输入作品名称。", true);
      keywordInput.focus();
      return;
    }
    params.set("q", query);
    currentSearch?.abort();
    const search = new AbortController();
    currentSearch = search;
    searchedQuery = query;
    resultsHost.setAttribute("aria-busy", "true");
    if (!resultEntries.length && !resultsHost.querySelector(".skeleton-card")) showSearchSkeletons();
    setSearchStatus("正在搜索「" + query + "」…");
    try {
      const response = await fetch("/api/catalog/search?" + params, { signal: search.signal });
      const data = await response.json();
      if (currentSearch !== search) return;
      if (!Array.isArray(data.sources)) {
        showEmpty("搜索暂不可用", "请确认登录状态后重试。");
        setSearchStatus(data.message || "暂时无法搜索作品。", true);
        return;
      }
      showResults(data.sources, query, response.ok);
    } catch (error) {
      if (error.name !== "AbortError" && currentSearch === search) {
        showEmpty("搜索暂不可用", "请稍后重试，或切换到其他来源。");
        setSearchStatus("暂时无法连接作品来源。", true);
      }
    } finally {
      if (currentSearch === search) {
        resultsHost.removeAttribute("aria-busy");
        currentSearch = null;
      }
    }
  });

  retryBtn?.addEventListener("click", () => {
    loadError = "";
    fetchState();
  });

  exportBtn?.addEventListener("click", async () => {
    if (exportBtn.disabled || typeof renderAwardsPoster !== "function") return;
    const request = new AbortController();
    previewRequest = request;
    posterStatus.textContent = "正在生成单项奖海报预览…";
    posterStatus.hidden = false;
    posterStatus.removeAttribute("data-error");
    posterPreview.showModal();
    updateSyncStatus();
    try {
      const { canvas, blob } = await renderAwardsPoster(state.entries, posterPreview.dataset.accountName, request.signal);
      if (request.signal.aborted || !posterPreview.open) return;
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", "十二盐器年度单项奖海报");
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

  posterPreview?.addEventListener("close", () => {
    previewRequest?.abort();
    previewRequest = null;
    const url = confirmExport.getAttribute("href");
    if (url) URL.revokeObjectURL(url);
    confirmExport.removeAttribute("href");
    confirmExport.hidden = true;
    posterImage.replaceChildren();
    updateSyncStatus();
    if (!awardsView.hidden && selectionPanel.open && !exportBtn.disabled) {
      exportBtn.focus({ preventScroll: true });
    }
  });

  document.addEventListener("yanqi:viewchange", () => {
    if (!awardsView.hidden && !loaded && !loading) {
      fetchState();
    }
  });

  renderAll();
  fetchState();
})();
