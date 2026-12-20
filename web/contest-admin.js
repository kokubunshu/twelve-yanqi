"use strict";

(() => {
  const root = document.getElementById("contest-admin");
  if (!root) return;

  const endpoint = "/api/admin/contest";
  const voterEndpoint = "/api/admin/contest/ballots";
  const steps = {
    nomination: ["提名中", "截止提名", "freeze", "按当前原始名单冻结提名。满 3 部的名单有效，截止后成员将不能修改提名。"],
    review: ["候选整理中", "开放海选", "open_audition", "开放后将锁定候选、分组和选票规则，无法再合并、删除或调整。"],
    audition: ["海选中", "截止海选", "close_audition", "停止接收海选选票，按各组最终票数确定 48 部晋级作品，并生成正式分组。"],
    qualified: ["海选已截止", "开放正式投票", "open_voting", "将公布 A–D 四组作品，成员可以开始比较。正式分组将锁定。"],
    voting: ["正式投票中", "截止正式投票", "close_voting", "停止接收正式选票，冻结最终得分。核对完排名后可单独发布。"],
    closed: ["结果待发布", "发布结果", "publish", "将向活动参与者公布最终排名和各档票数。发布后无法撤回。"],
    published: ["结果已发布"],
  };
  const letter = i => "ABCD"[i];
  const sourceName = w => w.source === "bangumi" ? "Bangumi" : "VNDB";
  const sourceLabel = w => sourceName(w) + " · " + w.source_id;
  const sources = w => w.sources?.length ? w.sources : [w];
  let data, candidates, byID, section, busy = false;
  let matchIndex = 0, query = "";
  let voters = null, votersLoading = false, votersError = "";
  let awardsData = null, awardsContestData = null, awardsLoading = false, awardsError = "", awardsCategory = "script";
  let voterFilter = "all", voterQuery = "", voterEligibleOnly = false, voterSort = "status", voterPage = 1;
  const VOTER_PAGE_SIZE = 12;
  const archive = document.getElementById("admin-archive");
  const archiveHost = document.getElementById("admin-archive-host");
  const archiveWorks = archive ? [...archive.querySelectorAll("#archive-works-body tr")] : [];
  const archiveMembers = archive ? [...archive.querySelectorAll("#archive-members-body tr")] : [];
  const archiveState = { tab: "works", query: "", page: 1 };
  const ARCHIVE_PAGE_SIZE = 12;

  function el(tag, className, ...children) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.append(...children.filter(child => child != null));
    return node;
  }

  function button(text, onClick, primary = false) {
    const node = el("button", primary ? "button compact" : "button compact outline", text);
    node.type = "button";
    node.addEventListener("click", onClick);
    return node;
  }

  const line = (...children) => el("div", "ca-line", ...children);
  const note = (...children) => el("p", "ca-note", ...children);
  const badge = text => el("span", "ca-badge", text);
  const heading = text => el("h3", "", text);
  function download(kind) {
    const node = el("a", "button compact outline", kind === "audition" ? "导出海选 CSV" : "导出总榜 CSV");
    node.href = endpoint + ".csv?kind=" + kind;
    node.download = "";
    return node;
  }

  const message = el("p", "ca-status");
  message.setAttribute("role", "status");
  const body = el("div", "ca-body");
  root.classList.add("admin-console");
  root.replaceChildren(message, body);

  function status(text = "", error = false) {
    message.textContent = text;
    message.classList.toggle("ca-error", error);
    if (error) message.scrollIntoView({ block: "center" });
  }

  async function request(changes, success) {
    if (busy) return;
    busy = true;
    body.inert = true;
    body.setAttribute("aria-busy", "true");
    status(changes ? "正在保存…" : "正在读取赛程…");
    try {
      const response = await fetch(endpoint, changes ? {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...changes, revision: data.revision }),
      } : {});
      const result = await response.json().catch(() => null);
      if (response.status === 401 || response.status === 403) {
        throw new Error("会话失效或管理权限已变更，请重新登录。");
      }
      if (!response.ok || !Object.hasOwn(steps, result?.phase)) {
        throw new Error(result?.message || "未能读取最新状态，请刷新数据核对后重试。");
      }
      // 阶段切换还会改变服务端渲染的阶段列表和提名概览。
      if (data && data.phase !== result.phase) {
        location.reload();
        return;
      }
      data = result;
      candidates = data.candidates || [];
      byID = new Map(candidates.map(work => [work.id, work]));
      if (needsVoterReport(data.phase) && (!voters || voters.phase !== data.phase)) await loadVoters();
      if (!section || !tabsFor(data.phase).includes(section)) section = defaultSection(data.phase);
      render();
      status(success);
    } catch (error) {
      const text = error instanceof TypeError ? "连接中断，请刷新数据确认操作结果。" : error.message;
      status(text, true);
      if (!data) {
        body.replaceChildren(el("div", "ca-empty-state",
          note("暂时无法读取后台数据。" + text),
          button("重新加载", () => location.reload(), true)));
      }
    } finally {
      busy = false;
      body.inert = false;
      body.removeAttribute("aria-busy");
    }
  }

  function confirmAction(title, explanation, accept, content) {
    const dialog = el("dialog", "ca-dialog");
    const label = el("h3", "", title);
    label.id = "ca-dialog-title";
    dialog.setAttribute("aria-labelledby", label.id);
    const cancel = button("取消", () => dialog.close());
    cancel.autofocus = true;
    const submit = el("button", "button compact", title);
    submit.type = "submit";
    const form = el("form", "ca-stack", label, note(explanation), content,
      el("div", "ca-actions", cancel, submit));
    form.addEventListener("submit", event => {
      event.preventDefault();
      const values = new FormData(form);
      dialog.close();
      accept(values);
    });
    dialog.append(form);
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    root.append(dialog);
    dialog.showModal();
  }

  function needsVoterReport(phase) {
    return ["audition", "qualified", "voting", "closed", "published"].includes(phase);
  }

  function tabsFor(phase) {
    if (phase === "nomination") return ["archive", "awards"];
    if (phase === "review") return ["review", "audition", "awards", "archive"];
    const tabs = ["voters", "audition"];
    if (phase !== "audition" && data.final_groups?.length) tabs.push("voting");
    if (["voting", "closed", "published"].includes(phase)) tabs.push("results");
    tabs.push("awards", "archive");
    return tabs;
  }

  function defaultSection(phase) {
    return ({
      nomination: "archive",
      review: "review",
      audition: "voters",
      qualified: "voting",
      voting: "voting",
      closed: "results",
      published: "results",
    })[phase] || "archive";
  }

  function tabLabel(id, phase) {
    if (id === "review") return "候选整理";
    if (id === "voters") return phase === "audition" ? "成员投票" : "海选投票";
    if (id === "audition") return phase === "review" ? "海选规则" : phase === "audition" ? "票数统计" : "海选名单";
    if (id === "voting") return "正式分组";
    if (id === "results") return ({ voting: "实时排名", closed: "总榜预览", published: "最终排名" }[phase] || "结果管理");
    if (id === "awards") return "单项奖统计";
    return "提名档案";
  }

  function phaseSummary(phase) {
    if (phase === "nomination") return "原始名单选满 3 部才计入海选。可先核对提名档案。";
    if (phase === "review") return `有效名单 ${data.eligible} 份 · 未满 3 部 ${data.excluded} 份 · 候选 ${candidates.length} 部`;
    if (phase === "audition") {
      if (voters) return `已登录 ${voters.total_members} 位 · 已提交 ${voters.submitted} · 草稿 ${voters.draft} · 未开始 ${voters.not_started}`;
      return `有效海选票 ${data.audition_ballots || 0} 张`;
    }
    if (phase === "published") return "结果已公布，可在总榜查看完整排名与各档票数。";
    return `有效海选票 ${data.audition_ballots || 0} 张 · 有效正式票 ${data.voting_ballots || 0} 张`;
  }

  function render() {
    if (!data) return;
    if (archive && archive.parentElement !== archiveHost) archiveHost.append(archive);
    const phase = data.phase;
    const [state, label, action, description] = steps[phase];
    const review = phase === "review";
    const tabs = tabsFor(phase);
    if (!tabs.includes(section)) section = defaultSection(phase);
    const pending = data.suggestions?.length || 0;
    let warning = "";
    if (review) {
      if (candidates.length < 48) warning = "还缺 " + (48 - candidates.length) + " 部有效候选，需至少 48 部才能开放海选。";
      else if (data.groups?.length !== data.count || data.groups.some(group => group.length < Math.max(data.max, 48 / data.count))) {
        warning = "请先检查分组和每组选票上限，确保每组作品充足。";
      }
    }
    if (phase === "audition" && !data.audition_ballots) warning = "尚无有效海选选票，暂时无法截止。";
    if (phase === "voting" && !data.voting_ballots) warning = "尚无有效正式选票，暂时无法截止。";

    const actions = el("div", "ca-side-actions");
    if (review) {
      actions.append(button("重新开放提名", () => confirmAction("重新开放提名",
        "将清除本次冻结生成的候选整理和分组，保留原始提名，成员可再次修改名单。",
        () => request({ action: "reopen" }))));
    }
    let advance = null;
    if (action) {
      advance = button(label, () => {
        let text = description;
        if (review) {
          text = candidates.length + " 部作品，" + data.count + " 组，每组选择 " + data.min + "–" + data.max +
            " 部，取前 " + 48 / data.count + " 部。" + (pending ? "还有 " + pending + " 对疑似重复未处理，将按独立作品参选。" : "") + text;
        }
        confirmAction(label, text, () => request({ action }));
      }, true);
      advance.disabled = !!warning;
      actions.append(advance);
    } else if (phase === "published") {
      const link = el("a", "button compact", "查看已发布总榜 ↗");
      link.href = "/voting";
      actions.append(link);
    }

    const sidebar = el("aside", "ca-sidebar");
    const summaryCard = el("section", "ca-side-card");
    summaryCard.append(el("span", "ca-eyebrow", "当前阶段"), heading(state), note(phaseSummary(phase)), actions);
    if (warning) summaryCard.append(el("p", "ca-warning", warning));
    sidebar.append(summaryCard);
    if (tabs.length > 1) {
      const nav = el("nav", "ca-nav");
      nav.setAttribute("aria-label", "后台视图");
      for (const id of tabs) {
        const tab = el("button", "ca-nav-item", tabLabel(id, phase));
        tab.type = "button";
        tab.setAttribute("aria-pressed", String(section === id));
        if (id === "review") tab.append(el("span", "ca-nav-count", String(candidates.length)));
        if (id === "voters" && voters) tab.append(el("span", "ca-nav-count", `${voters.submitted}/${voters.total_members}`));
        if (id === "audition" && phase === "audition") tab.append(el("span", "ca-nav-count", String(data.audition_ballots || 0)));
        if (id === "awards" && awardsData?.totals) tab.append(el("span", "ca-nav-count", String(awardsData.totals.entries || 0)));
        tab.addEventListener("click", () => {
          if (section === id) return;
          section = id;
          status();
          render();
          body.querySelector('.ca-nav-item[aria-pressed="true"]')?.focus({ preventScroll: true });
        });
        nav.append(tab);
      }
      sidebar.append(nav);
    }
    sidebar.append(el("div", "ca-side-foot", button("刷新后台数据", () => location.reload()),
      note("修改会实时保存；阶段切换后页面自动刷新。")));

    const main = el("section", "ca-main");
    const panel = el("div", "ca-stack ca-panel");
    main.append(panel);
    body.replaceChildren(el("div", "ca-workspace", sidebar, main));
    if (section === "review") candidatePanel(panel);
    else if (section === "audition") {
      if (review) rulesPanel(panel, advance);
      else standingsPanel(panel);
    } else if (section === "voters") votersPanel(panel);
    else if (section === "voting") finalGroupsPanel(panel);
    else if (section === "results") resultsPanel(panel);
    else if (section === "awards") awardsPanel(panel);
    else if (section === "archive") archivePanel(panel);
  }

  async function fetchVoterReport() {
    const response = await fetch(voterEndpoint, { headers: { Accept: "application/json" } });
    const result = await response.json().catch(() => null);
    if (response.status === 401 || response.status === 403) {
      throw new Error("会话失效或管理权限已变更，请重新登录。");
    }
    if (!response.ok || result?.stage !== "audition") {
      throw new Error(result?.message || "未能读取成员投票数据。");
    }
    return result;
  }

  async function loadVoters() {
    votersLoading = true;
    votersError = "";
    try {
      voters = await fetchVoterReport();
    } catch (error) {
      votersError = error instanceof TypeError ? "连接中断，未能读取成员投票数据。" : error.message;
    } finally {
      votersLoading = false;
    }
  }

  async function refreshVoters() {
    if (votersLoading) return;
    status("正在刷新成员投票数据…");
    votersLoading = true;
    render();
    await loadVoters();
    render();
    status(votersError || "成员投票数据已刷新。", Boolean(votersError));
  }

  function workByID(id) {
    return byID?.get(id) || { id, title: "作品 #" + id, original_title: "", cover_url: "" };
  }

  function formatVoterTime(unix) {
    if (!unix) return "";
    const date = new Date(unix * 1000);
    const options = { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false };
    if (date.getFullYear() !== new Date().getFullYear()) options.year = "numeric";
    return date.toLocaleString("zh-CN", options);
  }

  const VOTER_STATUS = {
    submitted: { label: "已提交", className: "is-submitted" },
    draft: { label: "草稿", className: "is-draft" },
    none: { label: "未开始", className: "is-none" },
  };

  function computeVoterStats(report) {
    const list = report.voters || [];
    const eligible = list.filter(item => item.eligible);
    return {
      total: report.total_members,
      submitted: report.submitted,
      draft: report.draft,
      none: report.not_started,
      modified: report.modified,
      eligibleTotal: report.eligible_members,
      eligibleSubmitted: eligible.filter(item => item.status === "submitted").length,
    };
  }

  function voterSearchText(member) {
    const ids = new Set();
    for (const ballot of [member.submitted, member.draft]) {
      for (const group of ballot?.groups || []) {
        for (const id of group || []) ids.add(id);
      }
    }
    const titles = [...ids].map(id => {
      const work = byID?.get(id);
      return work ? `${work.title} ${work.original_title || ""}` : "";
    }).join(" ");
    return `${member.name} ${titles}`.toLowerCase();
  }

  function voterRow(member) {
    const status = VOTER_STATUS[member.status] || VOTER_STATUS.none;
    const effective = member.submitted || member.draft;
    const name = el("div", "ca-voter-name", el("strong", "", member.name),
      el("span", "ca-voter-tag" + (member.eligible ? " is-eligible" : ""), member.eligible ? "有效提名成员" : "未参与有效提名"));
    name.setAttribute("role", "cell");
    const statusCell = el("div", "ca-voter-status", el("span", "ca-vote-pill " + status.className, status.label));
    if (member.modified) statusCell.append(el("span", "ca-change-flag", "有未提交改动"));
    statusCell.setAttribute("role", "cell");
    const progress = el("div", "ca-voter-progress");
    progress.setAttribute("role", "cell");
    if (effective) {
      for (let i = 0; i < (data.count || 0); i++) {
        const count = (effective.groups?.[i] || []).length;
        const complete = count >= data.min && count <= data.max;
        progress.append(el("span", "ca-group-count" + (complete ? " is-complete" : ""), `${letter(i)} ${count}/${data.max}`));
      }
    } else {
      progress.append(el("span", "admin-muted", "—"));
    }
    const time = el("div", "ca-voter-time");
    time.setAttribute("role", "cell");
    if (member.submitted_at) time.append(el("span", "", formatVoterTime(member.submitted_at)));
    else time.append(el("span", "admin-muted", member.status === "draft" ? "尚未提交" : "—"));
    if (member.modified) time.append(el("small", "", "按已提交版本计票"));
    else if (member.status === "draft") time.append(el("small", "", "草稿不计票"));
    const action = el("div", "ca-voter-action");
    action.setAttribute("role", "cell");
    const view = el("button", "ca-row-button", "查看");
    view.type = "button";
    view.setAttribute("aria-label", `查看 ${member.name} 的选票`);
    view.addEventListener("click", () => openVoterDialog(member));
    action.append(view);
    const row = el("div", "ca-voter-row", name, statusCell, progress, time, action);
    row.setAttribute("role", "row");
    return row;
  }

  function openVoterDialog(member) {
    const status = VOTER_STATUS[member.status] || VOTER_STATUS.none;
    const dialog = el("dialog", "ca-dialog ca-voter-dialog");
    const title = document.createElement("h3");
    title.textContent = member.name;
    title.id = "ca-voter-dialog-title";
    title.tabIndex = -1;
    dialog.setAttribute("aria-labelledby", title.id);
    const meta = [member.eligible ? "有效提名成员" : "未参与有效提名"];
    if (member.submitted_at) meta.push("提交于 " + formatVoterTime(member.submitted_at));
    dialog.append(el("div", "ca-voter-dialog-head",
      el("div", "", el("span", "ca-eyebrow", "成员选票"), title, note(meta.join(" · "))),
      el("span", "ca-vote-pill " + status.className, status.label)));
    let selectedMode = member.status === "draft" ? "draft" : "submitted";
    const segmented = el("div", "ca-segmented");
    segmented.setAttribute("role", "group");
    segmented.setAttribute("aria-label", "选择查看的选票版本");
    const ballotsHost = el("div", "ca-voter-ballot");
    function ballotFor(mode) {
      if (mode === "draft") return member.draft || member.submitted || null;
      return member.submitted || member.draft || null;
    }
    function drawBallot() {
      ballotsHost.replaceChildren();
      const ballot = ballotFor(selectedMode);
      if (!ballot) {
        ballotsHost.append(el("p", "admin-empty", "该成员尚未开始海选投票，尚未保存任何选择。"));
        return;
      }
      for (let i = 0; i < (data.count || 0); i++) {
        const ids = (ballot.groups?.[i] || []).slice();
        const works = ids.map(workByID).filter(Boolean).sort((a, b) => a.title.localeCompare(b.title, "zh-CN"));
        const total = data.groups?.[i]?.length || ids.length;
        const complete = ids.length >= data.min && ids.length <= data.max;
        const group = el("section", "ca-ballot-group");
        group.append(
          el("div", "ca-ballot-group-head", heading(letter(i) + " 组"),
            el("span", "ca-group-count" + (complete ? " is-complete" : ""), `${ids.length} / ${data.max} 部`)),
          note(`组内共 ${total} 部 · 规则选择 ${data.min}–${data.max} 部`));
        const list = el("div", "ca-choice-list");
        if (!works.length) list.append(note("本组尚未选择作品。"));
        for (const work of works) {
          const sourceLine = sources(work).filter(item => item?.source_id).map(sourceLabel).join(" · ");
          list.append(el("div", "ca-choice-row", cover(work),
            el("div", "ca-choice-copy",
              el("strong", "", work.title),
              work.original_title && work.original_title !== work.title ? el("small", "", work.original_title) : null,
              sourceLine ? el("small", "", sourceLine) : null)));
        }
        group.append(list);
        ballotsHost.append(group);
      }
    }
    function updateModes() {
      segmented.querySelectorAll("button").forEach(btn => btn.setAttribute("aria-pressed", String(btn.dataset.mode === selectedMode)));
      drawBallot();
    }
    if (member.modified && member.submitted && member.draft) {
      dialog.append(el("div", "ca-inline-warning", note("该成员提交后又保存了未提交的草稿；实时票数仍按「有效提交」计算。")));
      for (const [value, label] of [["submitted", "有效提交"], ["draft", "当前草稿"]]) {
        const btn = el("button", "", label);
        btn.type = "button";
        btn.dataset.mode = value;
        btn.addEventListener("click", () => {
          selectedMode = value;
          updateModes();
        });
        segmented.append(btn);
      }
      dialog.append(segmented);
    } else if (member.status === "draft") {
      dialog.append(el("div", "ca-inline-warning", note("这张选票仍是草稿，尚未提交，不计入实时票数。")));
    }
    dialog.append(ballotsHost);
    const close = button("关闭", () => dialog.close());
    dialog.append(el("div", "ca-dialog-foot", note("选票详情仅供后台核对。"), close));
    updateModes();
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    root.append(dialog);
    dialog.showModal();
    title.focus({ preventScroll: true });
    dialog.scrollTop = 0;
  }

  function votersPanel(panel) {
    const makeHead = actions => el("div", "ca-panel-head",
      el("div", "ca-panel-copy", el("span", "ca-eyebrow", "海选阶段 · 过程观察"), heading("成员投票情况"),
        note("查看每位成员的海选选票提交状态、选择进度与具体作品；只有「已提交」计入实时票数。")), actions);
    if (!voters) {
      panel.append(makeHead(null));
      if (votersLoading) panel.append(el("div", "ca-loading-state", note("正在读取成员投票数据…")));
      else panel.append(el("div", "ca-empty-state", note(votersError || "暂时没有成员投票数据。"),
        button("重新读取选票", refreshVoters, true)));
      return;
    }
    const stats = computeVoterStats(voters);
    const refreshButton = button(votersLoading ? "刷新中…" : "刷新选票", refreshVoters);
    refreshButton.disabled = votersLoading;
    const exportLink = el("a", "button compact outline", "导出成员投票 CSV");
    exportLink.href = endpoint + ".csv?kind=audition_voters";
    exportLink.download = "";
    panel.append(makeHead(line(refreshButton, exportLink)));
    if (votersError) panel.append(el("p", "ca-inline-error", votersError));

    const bar = el("div", "ca-progress-bar");
    bar.setAttribute("role", "img");
    bar.setAttribute("aria-label", `已提交 ${stats.submitted}，草稿 ${stats.draft}，未开始 ${stats.none}`);
    if (stats.total > 0) {
      for (const [key, value] of [["is-submitted", stats.submitted], ["is-draft", stats.draft], ["is-none", stats.none]]) {
        if (value > 0) {
          const segment = el("span", key);
          segment.style.width = `${(value / stats.total) * 100}%`;
          bar.append(segment);
        }
      }
    }
    const statCards = el("div", "ca-vote-stats",
      el("div", "ca-vote-stat", el("strong", "", String(stats.submitted), el("span", "", ` / ${stats.total}`)),
        el("small", "", `有效提名成员已提交 ${stats.eligibleSubmitted} / ${stats.eligibleTotal}`)),
      el("div", "ca-vote-stat is-draft", el("strong", "", String(stats.draft)), el("small", "", "已保存草稿，尚未计入票数")),
      el("div", "ca-vote-stat", el("strong", "", String(stats.none)), el("small", "", "已登录成员中尚未保存海选选票")),
      el("div", "ca-vote-stat is-modified", el("strong", "", String(stats.modified)), el("small", "", "提交后又改动草稿，票数仍按已提交版本")));
    panel.append(el("div", "ca-vote-overview",
      el("div", "ca-vote-overview-head", heading("提交进度"), note("海选票数口径：仅已提交的整票计入。")), bar, statCards));

    const filterDefs = [
      ["all", "全部", stats.total],
      ["submitted", "已提交", stats.submitted],
      ["draft", "草稿", stats.draft],
      ["none", "未开始", stats.none],
      ["modified", "有未提交改动", stats.modified],
    ];
    const filterTabs = el("div", "ca-filter-tabs");
    filterTabs.setAttribute("role", "group");
    filterTabs.setAttribute("aria-label", "按投票状态筛选");
    const filterButtons = new Map();
    for (const [key, text, count] of filterDefs) {
      const node = el("button", "ca-filter-button", text, el("span", "", String(count)));
      node.type = "button";
      node.setAttribute("aria-pressed", String(voterFilter === key));
      node.addEventListener("click", () => {
        voterFilter = key;
        voterPage = 1;
        updateList();
      });
      filterButtons.set(key, node);
      filterTabs.append(node);
    }
    const search = document.createElement("input");
    search.type = "search";
    search.placeholder = "搜索成员或所选作品";
    search.setAttribute("aria-label", "搜索成员或所选作品");
    search.value = voterQuery;
    const sort = document.createElement("select");
    sort.setAttribute("aria-label", "成员排序方式");
    for (const [value, text] of [["status", "状态优先"], ["name", "按姓名"], ["submitted", "最近提交"]]) sort.append(new Option(text, value));
    sort.value = voterSort;
    const eligibleToggle = document.createElement("input");
    eligibleToggle.type = "checkbox";
    eligibleToggle.checked = voterEligibleOnly;
    const resultCount = el("span", "ca-note ca-voter-result");
    const table = el("div", "ca-voter-table");
    table.setAttribute("role", "table");
    table.setAttribute("aria-label", "成员投票列表");
    const pager = el("div", "admin-pager");
    panel.append(el("div", "ca-voter-toolbar", filterTabs,
      el("div", "ca-voter-tools", search, sort, el("label", "ca-check-toggle", eligibleToggle, "仅有效提名成员"), resultCount)),
      table, pager);
    const searchIndex = new Map((voters.voters || []).map(member => [member, voterSearchText(member)]));
    search.addEventListener("input", () => { voterQuery = search.value; voterPage = 1; updateList(); });
    sort.addEventListener("change", () => { voterSort = sort.value; voterPage = 1; updateList(); });
    eligibleToggle.addEventListener("change", () => { voterEligibleOnly = eligibleToggle.checked; voterPage = 1; updateList(); });

    function filteredVoters() {
      const rank = { submitted: 0, draft: 1, none: 2 };
      const needle = voterQuery.trim().toLowerCase();
      const list = (voters.voters || []).filter(member => {
        if (voterEligibleOnly && !member.eligible) return false;
        if (voterFilter === "submitted" && member.status !== "submitted") return false;
        if (voterFilter === "draft" && member.status !== "draft") return false;
        if (voterFilter === "none" && member.status !== "none") return false;
        if (voterFilter === "modified" && !member.modified) return false;
        if (needle && !(searchIndex.get(member) || "").includes(needle)) return false;
        return true;
      });
      list.sort((a, b) => {
        if (voterSort === "name") return a.name.localeCompare(b.name, "zh-CN");
        if (voterSort === "submitted") return (b.submitted_at || 0) - (a.submitted_at || 0) || a.name.localeCompare(b.name, "zh-CN");
        return (rank[a.status] - rank[b.status]) || (Number(b.eligible) - Number(a.eligible)) || a.name.localeCompare(b.name, "zh-CN");
      });
      return list;
    }
    function updateList() {
      for (const [key, node] of filterButtons) node.setAttribute("aria-pressed", String(voterFilter === key));
      const list = filteredVoters();
      const pages = Math.max(1, Math.ceil(list.length / VOTER_PAGE_SIZE));
      voterPage = Math.min(Math.max(1, voterPage), pages);
      const start = (voterPage - 1) * VOTER_PAGE_SIZE;
      const visible = list.slice(start, start + VOTER_PAGE_SIZE);
      table.replaceChildren();
      if (!list.length) {
        const empty = el("div", "admin-empty", "没有符合条件的成员。");
        empty.setAttribute("role", "row");
        const cell = el("span", "", "没有符合条件的成员。");
        cell.setAttribute("role", "cell");
        empty.replaceChildren(cell);
        table.append(empty);
      } else {
        const headerRow = el("div", "ca-voter-head-row",
          el("span", "", "成员"), el("span", "", "状态"), el("span", "", "选择进度"), el("span", "", "提交时间"), el("span", "", "操作"));
        headerRow.setAttribute("role", "row");
        for (const cell of headerRow.children) cell.setAttribute("role", "columnheader");
        table.append(headerRow, ...visible.map(voterRow));
      }
      resultCount.textContent = list.length
        ? `显示 ${start + 1}–${Math.min(start + VOTER_PAGE_SIZE, list.length)} / ${list.length} 位`
        : `共 ${list.length} 位`;
      pager.replaceChildren();
      if (list.length) {
        const summary = note(`第 ${voterPage} / ${pages} 页 · 共 ${list.length} 位`);
        if (pages > 1) {
          const prev = button("上一页", () => { voterPage--; updateList(); });
          const next = button("下一页", () => { voterPage++; updateList(); });
          prev.disabled = voterPage <= 1;
          next.disabled = voterPage >= pages;
          pager.append(summary, line(prev, next));
        } else {
          pager.append(summary);
        }
      }
    }
    updateList();
  }

  function updateArchive() {
    if (!archive) return;
    const worksMode = archiveState.tab === "works";
    archive.querySelectorAll("[data-archive-tab]").forEach(node =>
      node.setAttribute("aria-pressed", String(node.dataset.archiveTab === archiveState.tab)));
    const worksPane = archive.querySelector("#archive-works-pane");
    const membersPane = archive.querySelector("#archive-members-pane");
    if (worksPane) worksPane.hidden = !worksMode;
    if (membersPane) membersPane.hidden = worksMode;
    const search = archive.querySelector("#archive-search");
    if (search) {
      if (search.value !== archiveState.query) search.value = archiveState.query;
      search.placeholder = worksMode ? "搜索作品、原名、来源或提名人" : "搜索成员或提名作品";
    }
    const exportLink = archive.querySelector("#archive-export");
    if (exportLink) {
      exportLink.href = "/api/admin/export.csv?kind=" + (worksMode ? "works" : "members");
      exportLink.textContent = worksMode ? "导出提名作品 CSV" : "导出提名成员 CSV";
    }
    const pane = worksMode ? worksPane : membersPane;
    const rows = worksMode ? archiveWorks : archiveMembers;
    const tbody = pane?.querySelector("tbody");
    if (!tbody) return;
    const needle = archiveState.query.trim().toLowerCase();
    const matched = needle ? rows.filter(row => (row.dataset.search || "").toLowerCase().includes(needle)) : rows;
    const pages = Math.max(1, Math.ceil(matched.length / ARCHIVE_PAGE_SIZE));
    archiveState.page = Math.min(Math.max(1, archiveState.page), pages);
    const start = (archiveState.page - 1) * ARCHIVE_PAGE_SIZE;
    const visible = new Set(matched.slice(start, start + ARCHIVE_PAGE_SIZE));
    for (const row of rows) row.hidden = !visible.has(row);
    const empty = pane.querySelector("[id$='-empty']");
    if (empty) empty.hidden = matched.length > 0;
    const pager = pane.querySelector(".admin-pager");
    if (pager) {
      pager.replaceChildren();
      if (matched.length) {
        const summary = note(`第 ${archiveState.page} / ${pages} 页 · 共 ${matched.length} 条` +
          (needle ? `（从 ${rows.length} 条中筛选）` : ""));
        if (pages > 1) {
          const prev = button("上一页", () => { archiveState.page--; updateArchive(); });
          const next = button("下一页", () => { archiveState.page++; updateArchive(); });
          prev.disabled = archiveState.page <= 1;
          next.disabled = archiveState.page >= pages;
          pager.append(summary, line(prev, next));
        } else {
          pager.append(summary);
        }
      } else {
        pager.append(note(`共 ${rows.length} 条记录`));
      }
    }
  }

  function initArchive() {
    if (!archive) return;
    archive.querySelectorAll("[data-archive-tab]").forEach(node => {
      node.addEventListener("click", () => {
        archiveState.tab = node.dataset.archiveTab;
        archiveState.query = "";
        archiveState.page = 1;
        updateArchive();
      });
    });
    const search = archive.querySelector("#archive-search");
    search?.addEventListener("input", () => {
      archiveState.query = search.value;
      archiveState.page = 1;
      updateArchive();
    });
  }

  function archivePanel(panel) {
    if (!archive) {
      panel.append(el("p", "admin-empty", "暂无提名档案。"));
      return;
    }
    panel.append(archive);
    updateArchive();
  }

  function cover(work) {
    const frame = el("span", "ca-cover");
    if (!work.cover_url) return frame;
    const image = new Image();
    image.alt = "";
    image.loading = "lazy";
    image.referrerPolicy = "no-referrer";
    if (!URL.canParse(work.cover_url, location.href)) return frame;
    const url = new URL(work.cover_url, location.href);
    const proxy = url.origin === "https://lain.bgm.tv";
    image.src = proxy ? "/api/catalog/bangumi-cover?path=" + encodeURIComponent(url.pathname) : url.href;
    image.addEventListener("error", () => {
      if (proxy && image.src !== url.href) image.src = url.href;
      else image.remove();
    });
    frame.append(image);
    return frame;
  }

  function workCard(work) {
    const meta = el("div", "ca-stack ca-meta", el("strong", "", work.title),
      work.original_title && work.original_title !== work.title ? note(work.original_title) : null);
    const links = line();
    for (const source of sources(work)) {
      const link = el("a", "ca-source", sourceLabel(source) + " ↗");
      link.href = source.source === "bangumi" ? "https://bgm.tv/subject/" + encodeURIComponent(source.source_id)
        : "https://vndb.org/" + encodeURIComponent(source.source_id);
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      links.append(link);
    }
    meta.append(links, note(work.nominations + " 人提名"));
    return el("div", "ca-work", cover(work), meta);
  }

  function merge(left, right) {
    const title = document.createElement("input");
    title.name = "title";
    title.required = true;
    title.value = left.title;
    title.addEventListener("input", () => title.setCustomValidity(title.value.trim() ? "" : "请填写展示名称。"));
    const pickTitle = line();
    const coverChoices = el("div", "ca-pair");
    const all = [...sources(left), ...sources(right)];
    const defaultCover = all.find(w => w.cover_url) || all[0];
    for (const work of all) {
      pickTitle.append(button("使用 " + sourceLabel(work) + " 标题", () => {
        title.value = work.title;
        title.setCustomValidity("");
      }));
      const radio = document.createElement("input");
      radio.type = "radio";
      radio.name = "cover_id";
      radio.value = work.id;
      radio.checked = work.id === defaultCover.id;
      coverChoices.append(el("label", "ca-work ca-choice", radio, cover(work),
        el("span", "ca-meta", el("strong", "", work.title), note(sourceLabel(work)))));
    }
    confirmAction("确认合并", "保留来源和原始提名，同一成员只计一次。合并后将重新按提名人数分组。",
      values => request({ action: "merge", left: left.id, right: right.id, title: String(values.get("title")).trim(),
        cover_id: Number(values.get("cover_id")) }, "已合并作品并更新分组。"),
      el("div", "ca-stack", el("label", "ca-field", "展示名称", title), pickTitle, heading("选择封面"), coverChoices));
  }

  // 手工合并与跨组互换都需要选中两部。筛选或滚动名单时保留第一次选择。
  function pairPicker(label, hint, perform) {
    const picked = new Map();
    const entries = [];
    const summary = note(hint);
    const submit = button(label, () => perform(...picked.values()), true);
    const clear = button("清空选择", () => { picked.clear(); update(); });
    const dock = el("div", "ca-dock", summary, line(clear, submit));
    function update() {
      const pair = [...picked.values()];
      summary.textContent = pair.length ? pair.map(w => "《" + w.title + "》").join(" 和 ") : hint;
      submit.disabled = picked.size !== 2;
      clear.disabled = !picked.size;
      for (const { input, work, group } of entries) {
        input.checked = picked.has(work.id);
        input.disabled = !input.checked && (picked.size >= 2 || (group != null && pair.some(w => w.group === group)));
      }
    }
    update();
    return { dock, checkbox(work, group) {
      const input = document.createElement("input");
      input.type = "checkbox";
      input.setAttribute("aria-label", "选择《" + work.title + "》");
      input.addEventListener("change", () => {
        if (input.checked) picked.set(work.id, { ...work, group });
        else picked.delete(work.id);
        update();
      });
      entries.push({ input, work, group });
      return input;
    } };
  }

  function candidatePanel(panel) {
    const matches = data.suggestions || [];
    const preview = el("div", "ca-stack ca-check");
    function showPair() {
      matchIndex = Math.min(matchIndex, matches.length - 1);
      const entry = matches[matchIndex];
      const left = byID.get(entry.left);
      const right = byID.get(entry.right);
      const previous = button("上一对", () => { matchIndex--; showPair(); });
      const next = button("下一对", () => { matchIndex++; showPair(); });
      previous.disabled = matchIndex <= 0;
      next.disabled = matchIndex >= matches.length - 1;
      const ignore = button("标记为不同作品", () => request({ action: "ignore", left: entry.left, right: entry.right },
        "已保留为两部作品。如需更改，可在下方手动合并。"));
      preview.replaceChildren(
        el("div", "ca-between", line(heading("疑似重复"), badge((matchIndex + 1) + " / " + matches.length)), line(previous, next)),
        note(entry.reason), el("div", "ca-pair", workCard(left), workCard(right)),
        el("div", "ca-actions", ignore, button("核对合并", () => merge(left, right), true)));
    }
    if (matches.length) {
      showPair();
      panel.append(preview);
    } else panel.append(note("没有待核对的疑似重复项。可在候选名单中手动合并。"));
    if (!candidates.length) return;
    const search = document.createElement("input");
    search.type = "search";
    search.placeholder = "搜索标题、原名或来源编号";
    search.setAttribute("aria-label", "筛选候选名单");
    search.value = query;
    const picked = new Map();
    const entries = [];
    const pickerHint = "勾选 1 部或多部可删除；选择两部可手动合并。";
    const summary = note(pickerHint);
    const mergeButton = button("合并所选", () => merge(...picked.values()));
    const deleteButton = button("删除所选", () => deleteSelected([...picked.values()]));
    deleteButton.classList.add("ca-danger");
    const clearButton = button("清空选择", () => { picked.clear(); updatePicker(); });
    const dock = el("div", "ca-dock", summary, line(clearButton, deleteButton, mergeButton));
    function updatePicker() {
      const selected = [...picked.values()];
      summary.textContent = selected.length
        ? `已选 ${selected.length} 部：` + selected.map(work => `《${work.title}》`).join("、")
        : pickerHint;
      mergeButton.disabled = selected.length !== 2;
      deleteButton.disabled = selected.length === 0;
      clearButton.disabled = selected.length === 0;
      for (const { input, work } of entries) input.checked = picked.has(work.id);
    }
    const picker = {
      dock,
      checkbox(work) {
        const input = document.createElement("input");
        input.type = "checkbox";
        input.setAttribute("aria-label", "选择《" + work.title + "》");
        input.addEventListener("change", () => {
          if (input.checked) picked.set(work.id, work);
          else picked.delete(work.id);
          updatePicker();
        });
        entries.push({ input, work });
        return input;
      },
    };
    updatePicker();
    const list = el("div", "ca-pair ca-list");
    const count = badge("");
    const empty = note("没有匹配的作品。");
    const rows = candidates.map(work => {
      const item = el("div", "ca-entry", picker.checkbox(work), workCard(work));
      if (sources(work).length > 1) {
        const split = button("撤销合并", () => confirmAction("撤销合并",
          "将《" + work.title + "》拆回全部原始条目，并按独立提名人数重新分组。",
          () => request({ action: "split", left: work.id }, "已恢复原始条目并更新分组。")));
        split.setAttribute("aria-label", "撤销合并《" + work.title + "》");
        item.append(split);
      }
      list.append(item);
      const keys = [work, ...sources(work)].flatMap(w => [w.title, w.original_title, sourceLabel(w)]);
      return { item, index: keys.join(" ").toLowerCase() };
    });
    function filter() {
      query = search.value;
      const needle = query.trim().toLowerCase();
      let visible = 0;
      for (const row of rows) {
        row.item.hidden = !row.index.includes(needle);
        if (!row.item.hidden) visible++;
      }
      count.textContent = visible + " / " + candidates.length;
      empty.hidden = !!visible;
    }
    search.addEventListener("input", filter);
    filter();
    panel.append(el("div", "ca-between", line(heading("候选名单"), count), search), list, empty, picker.dock);
  }

  function deleteSelected(selected) {
    if (!selected.length) return;
    const list = el("ul", "ca-delete-list");
    for (const work of selected) {
      list.append(el("li", "", el("strong", "", work.title),
        el("small", "", sources(work).map(sourceLabel).join(" / ") + " · " + work.nominations + " 人提名")));
    }
    confirmAction("删除所选候选",
      `将从本届候选名单中删除以下 ${selected.length} 部作品，并按剩余候选重新计算签号和分组。已有手动互换会重置；原始提名记录保留。`,
      () => request({ action: "delete", ids: selected.map(work => work.id) },
        `已删除 ${selected.length} 部候选，并更新分组。`), list);
  }

  function rulesPanel(panel, advance) {
    const count = document.createElement("select");
    count.append(new Option("两组", "2"), new Option("四组", "4"));
    count.value = data.count;
    function limit(value) {
      const input = document.createElement("input");
      input.type = "number";
      input.min = "1";
      input.required = true;
      input.value = value;
      return input;
    }
    const min = limit(data.min);
    const max = limit(data.max);
    const save = el("button", "button compact", "保存规则并重新分组");
    save.type = "submit";
    const rules = el("form", "ca-rules", el("label", "ca-field", "海选组数", count),
      el("label", "ca-field", "每组最少选", min), el("label", "ca-field", "每组最多选", max), save);
    const detail = note();
    const panelControls = el("div", "ca-stack");
    const blocked = advance.disabled;
    function update() {
      const n = Number(count.value);
      const changed = n !== data.count || min.valueAsNumber !== data.min || max.valueAsNumber !== data.max;
      const size = Math.floor(candidates.length / n);
      max.setCustomValidity(max.valueAsNumber < min.valueAsNumber ? "最高选择数不能低于最低选择数。" :
        max.valueAsNumber > size ? "上限不能超过最小组的作品数 " + size + "。" : "");
      save.disabled = !changed;
      save.textContent = n !== data.count ? "保存规则并重新分组" : "保存规则";
      detail.textContent = "每组取前 " + 48 / n + " 部，共 48 部晋级。" +
        (n !== data.count ? "组数已变更，保存后将覆盖手动互换。" :
          changed ? "选择数量尚未保存，保存后将保留现有分组。" : "按独立提名人数蛇形分组，可选择不同组的作品互换。");
      advance.disabled = changed || blocked;
      panelControls.hidden = changed;
    }
    rules.addEventListener("input", update);
    rules.addEventListener("submit", event => {
      event.preventDefault();
      const changes = { action: "configure", count: Number(count.value), min: min.valueAsNumber, max: max.valueAsNumber };
      if (changes.count === data.count) request(changes, "海选规则已保存。");
      else confirmAction("确认重新分组", "将保存本次规则，按提名人数重新分组并覆盖手动互换。",
        () => request(changes, "海选规则和分组已保存。"));
    });
    update();
    panel.append(rules, detail, panelControls);
    if (!data.groups?.length) return;
    const picker = pairPicker("互换分组", "请各选一部来自不同组的作品。", (a, b) =>
      request({ action: "swap", left: a.id, right: b.id }, "《" + a.title + "》与《" + b.title + "》已互换。"));
    const groups = groupGrid(data.groups, (id, i) => {
      const work = byID.get(id);
      return el("label", "ca-row ca-select", picker.checkbox(work, i), el("span", "", work.title,
        el("small", "admin-sub", "编号 " + work.id + " · 签号 " + work.lot)),
        el("small", "", work.nominations + " 人"));
    });
    panelControls.append(drawInfo(), groups, picker.dock);
  }

  function drawInfo() {
    return el("details", "ca-draw", el("summary", "", "抽签复核"),
      note("本次种子 ", el("code", "", data.seed)),
      note("将种子、英文冒号与候选编号拼接，计算 SHA-256 并按摘要升序排列。签号从 1 开始，开放海选后固定不变。海选 CSV 可导出复核。"));
  }

  function groupGrid(groups, makeRow) {
    const grid = el("div", groups.length === 4 ? "ca-groups ca-four" : "ca-groups");
    groups.forEach((group, i) => {
      const label = letter(i) + " 组";
      const section = el("section", "ca-group", el("div", "ca-between", heading(label),
        badge(group.length + " 部")));
      section.setAttribute("aria-label", label);
      group.forEach(item => section.append(makeRow(item, i)));
      grid.append(section);
    });
    return grid;
  }

  function standingsPanel(panel) {
    const active = data.phase === "audition";
    const search = document.createElement("input");
    search.type = "search";
    search.placeholder = "筛选作品标题或编号";
    search.setAttribute("aria-label", "筛选海选作品");
    panel.append(el("div", "ca-panel-head",
      el("div", "ca-panel-copy", el("span", "ca-eyebrow", active ? "海选阶段 · 票数" : "海选结果"),
        heading(active ? "海选实时票数" : "海选晋级名单"),
        note("每组选择 " + data.min + "–" + data.max + " 部，取前 " + 48 / data.count + " 部。票数相同依次比较独立提名人数和预先固定的签号，签号小者优先。")),
      line(search, download("audition"))));
    panel.append(drawInfo());
    const grid = groupGrid(data.standings || [], row => {
      const w = byID.get(row.id);
      const info = el("span", "", w.title, el("small", "admin-sub", "编号 " + w.id + " · " + w.nominations + " 人提名 · 签号 " + w.lot));
      if (row.qualified && data.audition_ballots) info.append(badge(active ? "暂列晋级" : "晋级"));
      const node = el("div", "ca-row", el("strong", "", data.audition_ballots ? row.rank : "—"), info, el("strong", "", row.votes + " 票"));
      node.dataset.search = `${w.title} ${w.original_title || ""} ${w.id}`.toLowerCase();
      return node;
    });
    search.addEventListener("input", () => {
      const needle = search.value.trim().toLowerCase();
      grid.querySelectorAll(".ca-row[data-search]").forEach(node => {
        node.hidden = Boolean(needle) && !node.dataset.search.includes(needle);
      });
    });
    panel.append(grid);
  }

  function finalGroupsPanel(panel) {
    const origins = new Map();
    (data.standings || []).forEach((group, i) => group.forEach(row => {
      origins.set(row.id, "海选 " + letter(i) + " 组 · 第 " + row.rank + " 名");
    }));
    panel.append(el("div", "ca-panel-head",
      el("div", "ca-panel-copy", el("span", "ca-eyebrow", "正式阶段"), heading("正式分组"),
        note("每组 12 部，从各海选组按组内名次轮转分配。每人完成四组后提交，每组 S、A、B、C 各 3 部。"))),
      groupGrid(data.final_groups || [], id => el("div", "ca-row", cover(byID.get(id)),
        el("span", "", byID.get(id).title, el("small", "admin-sub", origins.get(id))))));
  }

  function awardsPanel(panel) {
    const categories = awardsData?.categories || [
      { key: "script", label: "最佳剧本" },
      { key: "music", label: "最佳音乐" },
      { key: "art", label: "最佳原画" },
      { key: "character", label: "最佳角色" },
      { key: "practical", label: "年度最佳实用", spoiler: "（涩涩奖）" },
    ];
    const AWARDS_STEPS = {
      nomination: ["提名中", "截止提名并整理", "freeze", "按当前各单项原始提名聚合生成候选名单。截止后成员将无法修改单项奖提名。"],
      review: ["候选整理中", "开放单项奖海选", "open_audition", "开放海选后将锁定单项候选列表，成员可按单项选出晋级决赛名单。"],
      audition: ["海选中", "截止单项奖海选", "close_audition", "停止接收单项奖海选选票，按票数截取各单项晋级决赛名单。"],
      qualified: ["海选已截止", "开放正式投票", "open_voting", "各单项入围名单已确定，成员可进行两两对比排序投票。"],
      voting: ["正式投票中", "截止正式投票", "close_voting", "停止接收单项奖正式选票，冻结最终积分排名。"],
      closed: ["结果待公布", "公布单项奖结果", "publish", "将向全站成员公布年度单项奖最终榜单与得分。"],
      published: ["结果已公布"],
    };

    const refreshBtn = button(awardsLoading ? "刷新中…" : "刷新单项奖", async () => {
      if (awardsLoading) return;
      await loadAwards();
      render();
    });
    refreshBtn.disabled = awardsLoading;

    const ac = awardsContestData;
    const acPhase = ac?.phase || awardsData?.phase || "nomination";
    const [acStateLabel, acActionLabel, acActionKey, acActionDesc] = AWARDS_STEPS[acPhase] || AWARDS_STEPS.nomination;

    const actionBar = el("div", "ca-line");
    actionBar.append(refreshBtn);
    if (acPhase === "review") {
      actionBar.append(button("重新开放提名", () => confirmAction("重新开放单项奖提名",
        "将清除当前聚合的候选整理，保留成员原始单项奖提名。",
        () => sendAwardsAction({ action: "reopen" }, "已重新开放单项奖提名。"))));
    }
    if (acActionKey && ac) {
      actionBar.append(button(acActionLabel, () => confirmAction(acActionLabel, acActionDesc,
        () => sendAwardsAction({ action: acActionKey }, "单项奖阶段已更新。")), true));
    }
    if (acPhase === "nomination") {
      const csvAll = el("a", "button compact outline", "导出提名 CSV");
      csvAll.href = "/api/admin/awards.csv?category=all";
      csvAll.download = "";
      actionBar.append(csvAll);
    } else if (acPhase === "audition" || acPhase === "qualified") {
      const csvAud = el("a", "button compact outline", "导出海选 CSV");
      csvAud.href = "/api/admin/awards/contest.csv?kind=audition";
      csvAud.download = "";
      actionBar.append(csvAud);
    } else if (["voting", "closed", "published"].includes(acPhase)) {
      const csvVote = el("a", "button compact outline", "导出决赛 CSV");
      csvVote.href = "/api/admin/awards/contest.csv?kind=voting";
      csvVote.download = "";
      actionBar.append(csvVote);
    }

    panel.append(el("div", "ca-panel-head",
      el("div", "ca-panel-copy", el("span", "ca-eyebrow", "特别单元 · 三阶段流程"),
        heading(`年度单项奖管理 · ${acStateLabel}`),
        note(awardsData
          ? `原始提名 ${awardsData.totals.members} 人 / ${awardsData.totals.entries} 条` +
            (ac ? ` · 海选有效票 ${ac.audition_ballots || 0} 张 · 正式票 ${ac.voting_ballots || 0} 张` : "")
          : "管理五个年度单项奖的提名、海选与对比投票阶段。")),
      actionBar));

    if (!awardsData && !awardsLoading && !awardsError) {
      loadAwards().then(() => render());
    }
    if (awardsError) panel.append(el("p", "ca-status ca-error", awardsError));
    if (awardsLoading && !awardsData) {
      panel.append(el("p", "admin-empty", "正在读取单项奖数据…"));
      return;
    }
    if (!awardsData) return;

    if (acPhase === "review" && ac) {
      const maxSel = document.createElement("select");
      for (const n of [1, 2, 3, 4, 5]) {
        const opt = new Option(`海选每项最多选 ${n} 个`, String(n), false, ac.audition_max === n);
        maxSel.append(opt);
      }
      const finSel = document.createElement("select");
      for (const n of [3, 4, 5, 6, 8, 10, 12]) {
        const opt = new Option(`每项取前 ${n} 名进决赛`, String(n), false, ac.finalist_limit === n);
        finSel.append(opt);
      }
      const saveCfg = button("保存规则", () => sendAwardsAction({
        action: "configure",
        audition_max: Number(maxSel.value),
        finalist_limit: Number(finSel.value),
      }, "已保存单项奖海选与晋级规则。"));
      panel.append(el("div", "ca-awards-rules", maxSel, finSel, saveCfg));
    }

    const tabs = el("div", "ca-filter-tabs");
    tabs.setAttribute("role", "group");
    tabs.setAttribute("aria-label", "单项奖分类");
    for (const cat of categories) {
      const count = acPhase === "nomination"
        ? (awardsData.rankings?.[cat.key]?.length || 0)
        : (ac?.candidates?.[cat.key]?.length || 0);
      const tab = el("button", "ca-filter-button", cat.label);
      tab.type = "button";
      tab.setAttribute("aria-pressed", String(awardsCategory === cat.key));
      if (cat.spoiler) tab.append(el("span", "ca-awards-spoiler", cat.spoiler));
      tab.append(el("span", "", String(count)));
      tab.addEventListener("click", () => {
        if (awardsCategory === cat.key) return;
        awardsCategory = cat.key;
        render();
      });
      tabs.append(tab);
    }
    panel.append(tabs);

    const activeMeta = categories.find(c => c.key === awardsCategory) || categories[0];

    if (acPhase === "review" && ac) {
      const cands = ac.candidates?.[awardsCategory] || [];
      if (!cands.length) {
        panel.append(el("p", "admin-empty", "该单项暂时没有候选条目。"));
        return;
      }
      let pickA = null;
      const mergeHint = note("勾选两条重复候选可合并（如不同译名角色或跨库同作）。");
      const mergeBtn = button("合并选中两条", () => {
        if (!pickA || !pickB) return;
        confirmAction("确认合并候选", `将「${pickB.character_name || pickB.work.title}」并入「${pickA.character_name || pickA.work.title}」。`,
          () => sendAwardsAction({ action: "merge", category: awardsCategory, left: pickA.id, right: pickB.id }, "已合并候选。"));
      });
      mergeBtn.disabled = true;
      let pickB = null;
      const list = el("div", "ca-stack");
      for (const cand of cands) {
        const w = cand.work || {};
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.addEventListener("change", () => {
          const checked = [...list.querySelectorAll('input[type="checkbox"]:checked')].map(el => Number(el.value));
          pickA = cands.find(x => x.id === checked[0]) || null;
          pickB = cands.find(x => x.id === checked[1]) || null;
          mergeBtn.disabled = checked.length !== 2;
        });
        cb.value = String(cand.id);
        const delBtn = button("移除", () => confirmAction("确认移除候选", `确定移除「${cand.character_name || w.title}」？`,
          () => sendAwardsAction({ action: "remove", category: awardsCategory, left: cand.id }, "已移除候选。")));
        list.append(el("div", "ca-row ca-select",
          cb,
          cover(w),
          el("span", "", cand.character_name ? `${cand.character_name}（${w.title}）` : w.title,
            el("small", "admin-sub", `${cand.nominations} 人提名 · 签号 ${cand.lot} · ${(cand.members || []).join("、")}`)),
          delBtn));
      }
      panel.append(el("div", "ca-between", mergeHint, mergeBtn), list);
      return;
    }

    if ((acPhase === "audition" || acPhase === "qualified") && ac) {
      const standings = ac.standings?.[awardsCategory] || [];
      const byID = new Map((ac.candidates?.[awardsCategory] || []).map(c => [c.id, c]));
      if (!standings.length) {
        panel.append(el("p", "admin-empty", "该单项暂无海选排行数据。"));
        return;
      }
      const table = el("table", "admin-table");
      const head = el("tr", "", ...["名次", "候选", "来源", "海选票数", "状态"].map(h => {
        const th = el("th", "", h);
        th.scope = "col";
        return th;
      }));
      const tbody = el("tbody", "");
      for (const st of standings) {
        const cand = byID.get(st.id) || {};
        const w = cand.work || {};
        const titleWrap = el("div", "admin-record-title");
        if (w.cover_url) titleWrap.append(cover(w));
        const meta = el("div", "");
        meta.append(el("strong", "", cand.character_name || w.title || ""));
        if (cand.character_name) meta.append(el("small", "", "出自《" + (w.title || "") + "》"));
        titleWrap.append(meta);
        tbody.append(el("tr", st.qualified ? "ca-winner" : "",
          el("td", "admin-num", st.rank),
          el("td", "", titleWrap),
          el("td", "", el("span", "admin-source-badge", sourceLabel(w))),
          el("td", "", el("strong", "admin-num", st.votes), " 票"),
          el("td", "", st.qualified ? badge(acPhase === "audition" ? "暂列晋级" : "晋级决赛") : el("span", "admin-muted", "未入围"))));
      }
      table.append(el("thead", "", head), tbody);
      panel.append(el("div", "admin-table-wrap", table));
      return;
    }

    if (["voting", "closed", "published"].includes(acPhase) && ac) {
      const results = ac.results?.[awardsCategory] || [];
      if (!results.length) {
        panel.append(el("p", "admin-empty", ["closed", "published"].includes(acPhase) ? "本届空缺" : "该单项暂无决赛积分数据。"));
        return;
      }
      const table = el("table", "admin-table");
      const head = el("tr", "", ...["名次", "候选", "总分", "S", "A", "B"].map(h => {
        const th = el("th", "", h);
        th.scope = "col";
        return th;
      }));
      const tbody = el("tbody", "");
      for (const r of results) {
        const cand = r.candidate || {};
        const w = cand.work || {};
        const titleWrap = el("div", "admin-record-title");
        if (w.cover_url) titleWrap.append(cover(w));
        const meta = el("div", "");
        meta.append(el("strong", "", cand.character_name || w.title || ""));
        if (cand.character_name) meta.append(el("small", "", "出自《" + (w.title || "") + "》"));
        titleWrap.append(meta);
        tbody.append(el("tr", r.rank <= 3 ? "ca-winner" : "",
          el("td", "admin-num", r.rank),
          el("td", "", titleWrap),
          el("td", "", el("strong", "admin-num", r.points)),
          el("td", "admin-num", r.s),
          el("td", "admin-num", r.a),
          el("td", "admin-num", r.b)));
      }
      table.append(el("thead", "", head), tbody);
      panel.append(el("div", "admin-table-wrap", table));
      return;
    }

    const rows = awardsData.rankings?.[awardsCategory] || [];
    if (!rows.length) {
      panel.append(el("p", "admin-empty", "该单项暂时还没有成员填写。"));
      return;
    }

    const table = el("table", "admin-table");
    table.setAttribute("aria-label", activeMeta.label + "统计");
    const head = el("tr", "");
    const headers = activeMeta.key === "character"
      ? ["名次", "角色 / 出处", "来源", "票数", "投票成员", "简评"]
      : ["名次", "作品", "来源", "票数", "投票成员", activeMeta.key === "music" ? "推荐曲目 / 备注" : "简评"];
    for (const name of headers) {
      const th = el("th", "", name);
      th.scope = "col";
      head.append(th);
    }
    const tbody = el("tbody", "");
    for (const row of rows) {
      const w = row.work || {};
      const titleWrap = el("div", "admin-record-title");
      if (w.cover_url) titleWrap.append(cover(w));
      const titleMeta = el("div", "");
      if (activeMeta.key === "character") {
        titleMeta.append(el("strong", "", row.character_name || "未命名角色"));
        titleMeta.append(el("small", "", "出自《" + (w.title || "") + "》"));
      } else {
        titleMeta.append(el("strong", "", w.title || ""));
        if (w.original_title && w.original_title !== w.title) {
          titleMeta.append(el("small", "", w.original_title));
        }
      }
      titleWrap.append(titleMeta);

      const sourceCell = el("td", "");
      sourceCell.append(el("span", "admin-source-badge", sourceLabel(w)));
      if (w.source_url) {
        const link = el("a", "admin-record-link", "来源页 ↗");
        link.href = w.source_url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        sourceCell.append(link);
      }

      const membersCell = el("td", "admin-nominators");
      for (const mName of row.members || []) {
        membersCell.append(el("span", "", mName));
      }

      const notesCell = el("td", "");
      if (row.notes?.length) {
        const list = el("div", "ca-awards-notes");
        for (const item of row.notes) {
          list.append(el("span", "ca-awards-note-item", item.member + "：" + item.note));
        }
        notesCell.append(list);
      } else {
        notesCell.append(el("span", "admin-muted", "—"));
      }

      tbody.append(el("tr", row.rank <= 3 ? "ca-winner" : "",
        el("td", "admin-num", row.rank),
        el("td", "", titleWrap),
        sourceCell,
        el("td", "", el("strong", "admin-num", row.votes), " 票"),
        membersCell,
        notesCell));
    }
    table.append(el("thead", "", head), tbody);
    panel.append(el("div", "admin-table-wrap", table));
  }

  async function sendAwardsAction(payload, successMsg) {
    if (awardsLoading) return;
    awardsLoading = true;
    awardsError = "";
    status("正在更新单项奖阶段…");
    try {
      const response = await fetch("/api/admin/awards/contest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, revision: awardsContestData?.revision || 0 }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.phase) {
        throw new Error(result?.message || "操作失败，请重试。");
      }
      awardsContestData = result;
      await loadAwards();
      render();
      status(successMsg);
    } catch (error) {
      awardsError = error.message;
      status(error.message, true);
      render();
    } finally {
      awardsLoading = false;
    }
  }

  async function loadAwards() {
    awardsLoading = true;
    awardsError = "";
    try {
      const [statsRes, contestRes] = await Promise.all([
        fetch("/api/admin/awards", { headers: { Accept: "application/json" } }),
        fetch("/api/admin/awards/contest", { headers: { Accept: "application/json" } }),
      ]);
      const result = await statsRes.json().catch(() => null);
      const contestResult = await contestRes.json().catch(() => null);
      if (statsRes.status === 401 || statsRes.status === 403) {
        throw new Error("会话失效或管理权限已变更，请重新登录。");
      }
      if (!statsRes.ok || !result?.rankings) {
        throw new Error(result?.message || "未能读取单项奖统计数据。");
      }
      awardsData = result;
      if (contestRes.ok && contestResult?.phase) awardsContestData = contestResult;
    } catch (error) {
      awardsError = error instanceof TypeError ? "连接中断，未能读取单项奖统计数据。" : error.message;
    } finally {
      awardsLoading = false;
    }
  }

  function resultsPanel(panel) {
    const results = data.results || [];
    const title = { voting: "实时排名", closed: "总榜预览", published: "最终排名" }[data.phase];
    const topCount = results.filter(item => item.rank <= 12).length;
    panel.append(el("div", "ca-between", heading(title), download("voting")),
      note("S、A、B、C 每票分别计 4、3、2、1 分。同分依次比较 S、A、B 票数，仍相同则并列。"));
    if (!data.voting_ballots || !results.length) {
      panel.append(el("p", "admin-empty", "暂无有效正式选票。"));
      return;
    }
    panel.append(line(badge("前 12 名共 " + topCount + " 部"),
      note(data.phase === "published" ? "已向参与者公布。" : "仅管理员可见。")));
    const table = el("table", "admin-table");
    table.setAttribute("aria-label", title);
    const head = el("tr", "");
    for (const name of ["名次", "作品", "总分", "S", "A", "B", "C"]) {
      const cell = el("th", "", name);
      cell.scope = "col";
      head.append(cell);
    }
    const rows = el("tbody", "");
    for (const row of results) {
      rows.append(el("tr", row.rank <= 12 ? "ca-winner" : "",
        el("td", "admin-num", row.rank), el("th", "", row.work.title),
        ...[row.points, row.s, row.a, row.b, row.c].map(n => el("td", "admin-num", n))));
    }
    table.append(el("thead", "", head), rows);
    panel.append(el("div", "admin-table-wrap", table));
  }

  initArchive();
  request();
})();
