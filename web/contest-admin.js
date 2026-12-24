"use strict";

(() => {
  const root = document.getElementById("contest-admin");
  if (!root) return;

  const endpoint = "/api/admin/contest";
  const voterEndpoint = "/api/admin/contest/ballots";
  const inReview = phase => ["qualified", "closed"].includes(phase);
  const steps = {
    nomination: ["提名中", "截止提名", "freeze", "按当前原始名单冻结提名。满 3 部的名单有效，截止后成员将不能修改提名。"],
    review: ["候选整理中", "开放海选", "open_audition", "开放后锁定分组规则，仍可在作品调整中合并或删除。"],
    audition: ["海选中", "截止海选", "close_audition", "停止接收海选选票，按各组最终票数确定 48 部晋级作品，并进入晋级名单整理期，暂不开放排名投票。"],
    qualified: ["晋级名单整理期", "结束整理并开放排名", "open_voting", "将公布 A–D 四组作品，成员可以开始比较。"],
    voting: ["排名投票中", "截止排名投票", "close_voting", "停止接收排名选票，进入最终榜单整理期。核对完成前不会公布。"],
    closed: ["最终榜单整理期", "结束整理并发布", "publish", "将向活动参与者公布最终排名和各档票数。发布后无法撤回。"],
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
  let voterFilter = "all", voterQuery = "", voterStage = null, voterSort = "status", voterPage = 1;
  const VOTER_PAGE_SIZE = 8;
  const ranking = () => voterStage === "voting";
  const stageLabel = () => ranking() ? "排名" : "海选";
  const finalPool = () => data.final_candidates || candidates.filter(w => data.final_groups.flat().includes(w.id));
  const finalByID = id => data.final_candidates?.find(w => w.id === id) || byID.get(id);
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
      if (needsVoterReport(data.phase)) {
        voterStage ||= ["voting", "closed", "published"].includes(data.phase) ? "voting" : "audition";
        await loadVoters();
      }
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
    const tabs = ["voters"];
    if (["voting", "closed", "published"].includes(phase)) tabs.push("results");
    if (phase !== "published") tabs.push("adjust");
    if (phase !== "audition") tabs.push("voting");
    tabs.push("audition", "archive", "awards");
    return tabs;
  }

  function defaultSection(phase) {
    return ({
      nomination: "archive",
      review: "review",
      audition: "voters",
      qualified: "adjust",
      voting: "voters",
      closed: "adjust",
      published: "results",
    })[phase] || "archive";
  }

  function tabLabel(id, phase) {
    if (id === "review") return "候选整理";
    if (id === "voters") return "参与记录";
    if (id === "adjust") return inReview(phase) ? "名单核对" : "作品调整";
    if (id === "audition") return phase === "review" ? "海选规则" : phase === "audition" ? "票数统计" : "海选名单";
    if (id === "voting") return "排名分组";
    if (id === "results") return ({ voting: "实时排名", closed: "总榜预览", published: "最终排名" }[phase] || "结果管理");
    if (id === "awards") return "单项奖统计";
    return "提名档案";
  }

  function phaseSummary(phase) {
    if (phase === "nomination") return "原始名单选满 3 部才计入海选。可先核对提名档案。";
    if (phase === "review") return `有效名单 ${data.eligible} 份 · 未满 3 部 ${data.excluded} 份 · 候选 ${candidates.length} 部`;
    return phase === "audition" ? `海选已计票 ${data.audition_ballots || 0} 人` :
      `海选已计票 ${data.audition_ballots || 0} 人 · 排名已计票 ${data.voting_ballots || 0} 人`;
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
    if (phase === "audition" && !data.audition_ballots) warning = "尚无海选计票记录，暂时无法截止。";
    if (phase === "voting" && !data.voting_ballots) warning = "尚无排名计票记录，暂时无法截止。";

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
        if (inReview(phase)) {
          text = `当前共 ${finalPool().length} 部作品。` + (pending ? `仍有 ${pending} 对待核对，继续将按不同作品保留。` : "") + text;
        }
        confirmAction(label, text, () => request({ action, reviewed: inReview(phase) }));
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
        const label = { voters: "投票概览", adjust: "名单管理", archive: "历史查询", awards: "独立活动" }[id];
        if (label) nav.append(el("span", "ca-nav-label", label));
        const tab = el("button", "ca-nav-item", tabLabel(id, phase));
        tab.type = "button";
        tab.setAttribute("aria-pressed", String(section === id));
        if (id === "adjust" && pending) tab.append(el("span", "ca-nav-count", pending + " 对"));
        if (id === "review") tab.append(el("span", "ca-nav-count", String(candidates.length)));
        if (id === "voters" && voters) tab.append(el("span", "ca-nav-count", `${stageLabel()} ${voters.submitted + voters.draft}`));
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
    if (section === "review" || section === "adjust") candidatePanel(panel);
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
    const response = await fetch(voterEndpoint + "?stage=" + voterStage, { headers: { Accept: "application/json" } });
    const result = await response.json().catch(() => null);
    if (response.status === 401 || response.status === 403) {
      throw new Error("会话失效或管理权限已变更，请重新登录。");
    }
    if (!response.ok || result?.stage !== voterStage) {
      throw new Error(result?.message || "未能读取成员投票数据。");
    }
    return result;
  }

  async function loadVoters() {
    votersLoading = true;
    votersError = "";
    voters = null;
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
    await request(null, "已刷新参与记录和排名。");
  }

  function workByID(id) {
    return (ranking() ? finalByID(id) : byID.get(id)) || { id, title: "作品 #" + id, original_title: "", cover_url: "" };
  }

  function formatVoterTime(unix) {
    if (!unix) return "";
    const date = new Date(unix * 1000);
    const options = { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false };
    if (date.getFullYear() !== new Date().getFullYear()) options.year = "numeric";
    return date.toLocaleString("zh-CN", options);
  }

  const VOTER_STATUS = {
    submitted: { label: "已计票", className: "is-submitted" },
    draft: { label: "未完成", className: "is-draft" },
    none: { label: "未开始", className: "is-none" },
  };

  function computeVoterStats(report) {
    return { total: report.submitted + report.draft, submitted: report.submitted, draft: report.draft, modified: report.modified };
  }

    function voterSearchText(member) {
    const ids = new Set();
    for (const ballot of [member.submitted, member.draft]) {
      for (const group of ballot?.groups || []) {
        for (const id of group || []) ids.add(id);
      }
    }
    const titles = [...ids].map(id => {
      const work = workByID(id);
      return work ? `${work.title} ${work.original_title || ""}` : "";
    }).join(" ");
    return `${member.name} ${titles}`.toLowerCase();
  }

  function voterRow(member) {
    const status = VOTER_STATUS[member.status] || VOTER_STATUS.none;
    const effective = member.submitted || member.draft;
    const name = el("div", "ca-voter-name", el("strong", "", member.name));
    name.setAttribute("role", "cell");
    const statusCell = el("div", "ca-voter-status", el("span", "ca-vote-pill " + status.className, status.label));
    if (member.modified) statusCell.append(el("span", "ca-change-flag", "进度有变更"));
    statusCell.setAttribute("role", "cell");
    const progress = el("div", "ca-voter-progress");
    progress.setAttribute("role", "cell");
    if (effective) {
      for (let i = 0; i < (ranking() ? 4 : data.count); i++) {
        const count = (effective.groups?.[i] || []).length;
        const max = ranking() ? data.final_groups[i].length : data.max;
        const complete = ranking() ? count === max : count >= data.min && count <= max;
        progress.append(el("span", "ca-group-count" + (complete ? " is-complete" : ""), `${letter(i)} ${ranking() && !count ? (effective.answers?.[i]?.replace(/^i/, "").length || 0) + "次" : count + "/" + max}`));
      }
    } else {
      progress.append(el("span", "admin-muted", "—"));
    }
    const time = el("div", "ca-voter-time");
    time.setAttribute("role", "cell");
    if (member.submitted_at) time.append(el("span", "", formatVoterTime(member.submitted_at)));
    else time.append(el("span", "admin-muted", member.status === "draft" ? "暂未计票" : "—"));
    if (member.modified) time.append(el("small", "", "按已计票版本计票"));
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
    const meta = [stageLabel() + "投票"];
    if (member.submitted_at) meta.push("计票于 " + formatVoterTime(member.submitted_at));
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
      for (let i = 0; i < (ranking() ? 4 : data.count); i++) {
        const ids = (ballot.groups?.[i] || []).slice();
        const works = ids.map(workByID);
        if (!ranking()) works.sort((a, b) => a.title.localeCompare(b.title, "zh-CN"));
        const total = data.groups?.[i]?.length || ids.length;
        const max = ranking() ? data.final_groups[i].length : data.max;
        const complete = ranking() ? ids.length === max : ids.length >= data.min && ids.length <= max;
        const group = el("section", "ca-ballot-group");
        group.append(
          el("div", "ca-ballot-group-head", heading(letter(i) + " 组"),
            el("span", "ca-group-count" + (complete ? " is-complete" : ""), `${ids.length} / ${max} 部`)),
          note(ranking() ? (complete ? "按分档顺序显示" : `已比较 ${ballot.answers?.[i]?.replace(/^i/, "").length || 0} 次`) : `组内共 ${total} 部 · 规则选择 ${data.min}–${data.max} 部`));
        const list = el("div", "ca-choice-list");
        if (!works.length) list.append(note("本组尚未选择作品。"));
        for (const [position, work] of works.entries()) {
          const sourceLine = sources(work).filter(item => item?.source_id).map(sourceLabel).join(" · ");
          list.append(el("div", "ca-choice-row", cover(work),
            el("div", "ca-choice-copy",
              ranking() ? badge("SABC"[Math.floor(position / 3)] + " 档") : null,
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
      dialog.append(el("div", "ca-inline-warning", note("当前进度与计票版本不同。仍按上次完整选票计票。")));
      for (const [value, label] of [["submitted", "已计票"], ["draft", "当前草稿"]]) {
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
      dialog.append(el("div", "ca-inline-warning", note("选票尚未完成，已保存进度，暂不计票。")));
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
    const switcher = el("div", "ca-segmented");
    for (const [stage, label] of [["audition", "海选"], ["voting", "排名"]]) {
      if (stage === "voting" && ["audition", "qualified"].includes(data.phase)) continue;
      const tab = button(label, () => {
        if (votersLoading || stage === voterStage) return;
        voterStage = stage;
        voterFilter = "all";
        voterQuery = "";
        voterPage = 1;
        voters = null;
        refreshVoters();
      });
      tab.className = "";
      tab.setAttribute("aria-pressed", String(stage === voterStage));
      switcher.append(tab);
    }
    const makeHead = actions => el("div", "ca-panel-head",
      el("div", "ca-panel-copy", heading("参与记录"), switcher), actions);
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
    exportLink.href = endpoint + ".csv?kind=" + voterStage + "_voters";
    exportLink.download = "";
    panel.append(makeHead(line(refreshButton, exportLink)));
    if (votersError) panel.append(el("p", "ca-inline-error", votersError));

    const statsRow = el("div", "ca-vote-stats");
    for (const [key, label] of [["total", "参与人数"], ["submitted", "已计票"], ["draft", "未完成"], ["modified", "进度有变更"]]) {
      statsRow.append(el("div", "ca-vote-stat is-" + key, el("strong", "", String(stats[key])), el("small", "", label)));
    }
    panel.append(el("div", "ca-vote-overview", statsRow,
      note(stageLabel() + "自由参加，保存进度即算参与，每人只计一次。完成全部分组自动计票，未完成的修改保留上次完整票。")));

    const filterDefs = [
      ["all", "全部", stats.total],
      ["submitted", "已计票", stats.submitted],
      ["draft", "未完成", stats.draft],

      ["modified", "进度有变更", stats.modified],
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
    for (const [value, text] of [["status", "状态优先"], ["name", "按姓名"], ["submitted", "最近计票"]]) sort.append(new Option(text, value));
    sort.value = voterSort;
    const resultCount = el("span", "ca-note ca-voter-result");
    const table = el("div", "ca-voter-table");
    table.setAttribute("role", "table");
    table.setAttribute("aria-label", "成员投票列表");
    const pager = el("div", "admin-pager");
    panel.append(el("div", "ca-voter-toolbar", filterTabs,
      el("div", "ca-voter-tools", search, sort, resultCount)),
      table, pager);
    const searchIndex = new Map((voters.voters || []).map(member => [member, voterSearchText(member)]));
    search.addEventListener("input", () => { voterQuery = search.value; voterPage = 1; updateList(); });
    sort.addEventListener("change", () => { voterSort = sort.value; voterPage = 1; updateList(); });

    function filteredVoters() {
      const rank = { submitted: 0, draft: 1, none: 2 };
      const needle = voterQuery.trim().toLowerCase();
      const list = (voters.voters || []).filter(member => {
        if (member.status === "none") return false;
        if (voterFilter === "submitted" && member.status !== "submitted") return false;
        if (voterFilter === "draft" && member.status !== "draft") return false;

        if (voterFilter === "modified" && !member.modified) return false;
        if (needle && !(searchIndex.get(member) || "").includes(needle)) return false;
        return true;
      });
      list.sort((a, b) => {
        if (voterSort === "name") return a.name.localeCompare(b.name, "zh-CN");
        if (voterSort === "submitted") return (b.submitted_at || 0) - (a.submitted_at || 0) || a.name.localeCompare(b.name, "zh-CN");
        return (rank[a.status] - rank[b.status]) || a.name.localeCompare(b.name, "zh-CN");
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
          el("span", "", "成员"), el("span", "", "状态"), el("span", "", "选择进度"), el("span", "", "计票时间"), el("span", "", "操作"));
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

  function adjustmentWarning(merging) {
    if (data.phase === "review") return "保留原始提名，按剩余候选重新抽签分组。已有手动互换会重置。";
    const prefix = merging ? "保留所选主作品的编号和组别。" : "";
    if (data.phase === "audition") return prefix + (merging ? "两部作品的选择合并去重。" : "移除所选作品的得票。") +
      "保留其他选择和已计票记录，不重新分组。作品数低于下限的选票仍计票，下次更新时需补足。操作不可撤销。";
    if (data.phase === "qualified") return prefix + "只调整排名名单，不回改海选结果，不自动递补。操作不可撤销。";
    return prefix + (merging ? "同组合并保留较高位置，跨组保留主作品的位置。" : "") +
      "受影响组按原顺序补位，可能改变档位和得分。该组未完成的比较需重做，已计票记录和海选历史保留。操作不可撤销。";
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
    confirmAction("确认合并", "保留《" + left.title + "》#" + left.id + "，并入《" + right.title + "》#" + right.id + "。" + adjustmentWarning(true),
      values => request({ action: "merge", adjust: data.phase !== "review", left: left.id, right: right.id, title: String(values.get("title")).trim(),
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
    const live = data.phase !== "review";
    const finals = live && data.phase !== "audition";
    const pool = finals ? finalPool() : candidates;
    const groupOf = new Map();
    (finals ? data.final_groups : data.groups).forEach((group, i) => group.forEach(id => groupOf.set(id, i)));
    if (inReview(data.phase)) {
      const pre = data.phase === "qualified";
      panel.append(el("div", "ca-stack ca-check",
        el("span", "ca-eyebrow", pre ? "海选截止 → 名单核对 → 开放排名" : "排名截止 → 榜单核对 → 发布结果"),
        heading(pre ? "核对晋级名单" : "核对最终榜单"),
        line(badge(pool.length + " 部作品"), badge((data.suggestions?.length || 0) + " 对待核对")),
        note("投票已暂停。核对本篇、FD 和角色专版，可分别保留、合并或勾选删除。每组至少保留 10 部。管理员结束整理前不会进入下一阶段。"),
        button(pre ? "查看排名分组" : "预览调整后榜单", () => { section = pre ? "voting" : "results"; render(); })));
    } else if (live) panel.append(heading(finals ? "排名作品调整" : "海选作品调整"),
      note(finals ? "当前仍在投票。建议等截止后在榜单整理期合并，避免打断成员比较。每组至少留 10 部。" : "保留现有分组，每组至少留 " + Math.max(48 / data.count, data.max) + " 部。"));
    const matches = data.suggestions || [];
    const preview = el("div", "ca-stack ca-check");
    function showPair() {
      matchIndex = Math.min(matchIndex, matches.length - 1);
      const entry = matches[matchIndex];
      const left = finals ? finalByID(entry.left) : byID.get(entry.left);
      const right = finals ? finalByID(entry.right) : byID.get(entry.right);
      const previous = button("上一对", () => { matchIndex--; showPair(); });
      const next = button("下一对", () => { matchIndex++; showPair(); });
      previous.disabled = matchIndex <= 0;
      next.disabled = matchIndex >= matches.length - 1;
      const ignore = button("标记为不同作品", () => request({ action: "ignore", left: entry.left, right: entry.right },
        "已保留为两部作品。如需更改，可在下方手动合并。"));
      preview.replaceChildren(
        el("div", "ca-between", line(heading("疑似重复"), badge((matchIndex + 1) + " / " + matches.length)), line(previous, next)),
        note(entry.reason), el("div", "ca-pair", ...[left, right].map(work =>
          el("div", "ca-stack", badge(letter(groupOf.get(work.id)) + " 组 · #" + work.id), workCard(work)))),
        el("div", "ca-actions", ignore, finals ? button("保留右侧编号合并", () => merge(right, left)) : null, button(finals ? "保留左侧编号合并" : "核对合并", () => merge(left, right), true)));
    }
    if (matches.length) {
      showPair();
      panel.append(preview);
    } else if (!live) panel.append(note("没有待核对的疑似重复项。可在候选名单中手动合并。"));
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
    const rows = pool.map(work => {
      const item = el("div", "ca-entry", picker.checkbox(work), workCard(work));
      if (live) item.querySelector(".ca-meta").prepend(badge(letter(groupOf.get(work.id)) + " 组 · #" + work.id));
      if (!live && sources(work).length > 1) {
        const split = button("撤销合并", () => confirmAction("撤销合并",
          "将《" + work.title + "》拆回全部原始条目，并按独立提名人数重新分组。",
          () => request({ action: "split", left: work.id }, "已恢复原始条目并更新分组。")));
        split.setAttribute("aria-label", "撤销合并《" + work.title + "》");
        item.append(split);
      }
      list.append(item);
      const keys = [work, ...sources(work)].flatMap(w => [w.title, w.original_title, sourceLabel(w), "#" + work.id, letter(groupOf.get(work.id)) + "组"]);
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
      count.textContent = visible + " / " + pool.length;
      empty.hidden = !!visible;
    }
    search.addEventListener("input", filter);
    filter();
    panel.append(el("div", "ca-between", line(heading(live ? "本轮作品" : "候选名单"), count), search), list, empty, picker.dock);
  }

  function deleteSelected(selected) {
    if (!selected.length) return;
    const list = el("ul", "ca-delete-list");
    for (const work of selected) {
      list.append(el("li", "", el("strong", "", work.title),
        el("small", "", sources(work).map(sourceLabel).join(" / ") + " · " + work.nominations + " 人提名")));
    }
    confirmAction("删除所选候选",
      `将从本轮删除以下 ${selected.length} 部作品。` + adjustmentWarning(false),
      () => request({ action: "delete", adjust: data.phase !== "review", ids: selected.map(work => work.id) },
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
      el("div", "ca-panel-copy", el("span", "ca-eyebrow", "排名阶段"), heading("排名分组"),
        note("完成四组后自动计票。每档最多 3 部，比较结束后可拖动封面交换档位。"))),
      groupGrid(data.final_groups || [], id => el("div", "ca-row", cover(finalByID(id)),
        el("span", "", finalByID(id).title, el("small", "admin-sub", origins.get(id))))));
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
      qualified: ["海选已截止", "开放排名投票", "open_voting", "各单项入围名单已确定，成员可进行两两对比排序投票。"],
      voting: ["排名投票中", "截止排名投票", "close_voting", "停止接收单项奖排名选票，冻结最终积分排名。"],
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
            (ac ? ` · 海选提交 ${ac.audition_ballots || 0} 人 · 排名提交 ${ac.voting_ballots || 0} 人` : "")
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
      panel.append(el("p", "admin-empty", "暂无排名计票记录。"));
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
    const search = document.createElement("input");
    search.type = "search";
    search.placeholder = "搜索排名作品";
    search.setAttribute("aria-label", search.placeholder);
    search.oninput = () => {
      const q = search.value.trim().toLowerCase();
      [...rows.rows].forEach(row => { row.hidden = !row.cells[1].textContent.toLowerCase().includes(q); });
    };
    panel.append(search, el("div", "admin-table-wrap ca-results-scroll", table));
  }

  initArchive();
  request();
})();
