// ============================================
// HealthShare 心拍ダッシュボード
// ============================================
import { auth, db, signOutAndClearCache } from "./firebase.js";
import { onAuthStateChanged } from "firebase/auth";
import {
  collection,
  query,
  where,
  orderBy,
  limit,
  onSnapshot,
  writeBatch,
  doc,
  Timestamp,
  serverTimestamp
} from "firebase/firestore";
import Chart from "chart.js/auto";
import {
  TIME_RANGES,
  HEART_RATE_THRESHOLDS,
  getHeartRateStatus,
  normalizeReadings,
  filterByRange,
  computeStats,
  isStale,
  toCsv,
  formatRelativeTime,
  retryDelayMs,
  isPermanentError,
  formatInviteCodeInput,
  heartRateDocId
} from "./heart-rate.js";
import {
  createInvite,
  deleteInvite,
  acceptInvite,
  watchMyInvites,
  watchPeopleIWatch,
  watchMyViewers,
  removeSharing
} from "./sharing.js";
import { purgeOldReadingsDaily } from "./data-cleanup.js";
import { assessHeartRate, decideNotification, alertMessage } from "./alert-policy.js";

/** 異常判定に使う直近の記録の件数（1 人 1 分 1 件なので、30 分ぶんより少し多め） */
const RECENT_LIMIT = 40;
/** 通知した状態（再読み込みで同じ異常を何度も通知しないよう、タブの間だけ保存） */
const ALERT_STATE_KEY = "healthshare.alertState";
const MAX_READINGS = 3000;
const HISTORY_ROWS = 50;
const RANGE_STORAGE_KEY = "healthshare.range";

// ============================================
// 状態
// ============================================
const state = {
  user: null,
  targetUid: null,          // 表示中の人の UID
  range: loadRange(),
  readings: [],             // 表示中の人の読み取り（昇順）
  loaded: false,            // 表示中の人の最初のデータが届いたか
  people: new Map(),        // uid -> 表示名（自分 + 見守っている人）
  latest: new Map(),        // uid -> 最新の読み取り
  stopReadings: null,
  unsubShare: [],
  latestWatchers: new Map(), // uid -> stop()
  alertState: loadAlertState(), // uid -> { level, readingId, notifiedAt }
  chart: null,
  conn: { fromCache: true, retrying: false }
};

const $ = (id) => document.getElementById(id);
const el = {
  authRequired: $("authRequired"),
  dashboard: $("dashboard"),
  userName: $("userName"),
  logoutBtn: $("logoutBtn"),
  notifyBtn: $("notifyBtn"),
  connStatus: $("connStatus"),
  peopleList: $("peopleList"),
  alertBanner: $("alertBanner"),
  alertText: $("alertText"),
  alertDismiss: $("alertDismiss"),
  nowCard: $("nowCard"),
  viewingName: $("viewingName"),
  currentHeartRate: $("currentHeartRate"),
  heartRateStatus: $("heartRateStatus"),
  lastUpdate: $("lastUpdate"),
  staleWarning: $("staleWarning"),
  avgHeartRate: $("avgHeartRate"),
  maxHeartRate: $("maxHeartRate"),
  minHeartRate: $("minHeartRate"),
  dataCount: $("dataCount"),
  timeRange: $("timeRange"),
  chartEmpty: $("chartEmpty"),
  historyTableBody: $("historyTableBody"),
  noDataMessage: $("noDataMessage"),
  exportBtn: $("exportBtn"),
  testDataBtn: $("testDataBtn"),
  createInviteBtn: $("createInviteBtn"),
  inviteList: $("inviteList"),
  viewerList: $("viewerList"),
  acceptInviteForm: $("acceptInviteForm"),
  inviteCodeInput: $("inviteCodeInput"),
  watchingList: $("watchingList"),
  toast: $("toast")
};

// ============================================
// 途切れても自動で再接続する購読
// onSnapshot はネットワーク断では自動で再接続するが、
// エラー（インデックス作成中・一時的な障害など）では止まってしまうので張り直す。
// ============================================
function resilientSnapshot(makeQuery, onData, { onPermanentError, label }) {
  let unsub = null;
  let timer = null;
  let attempt = 0;
  let stopped = false;

  const subscribe = () => {
    if (stopped) return;
    unsub = onSnapshot(
      makeQuery(),
      { includeMetadataChanges: true },
      (snap) => {
        attempt = 0;
        onData(snap);
      },
      (error) => {
        unsub = null;
        if (stopped) return;
        if (isPermanentError(error)) {
          onPermanentError?.(error);
          return;
        }
        const delay = retryDelayMs(attempt++);
        console.warn(`${label}: ${error.code ?? error.message}。${Math.round(delay / 1000)}秒後に再接続します`);
        setRetrying(true);
        timer = setTimeout(subscribe, delay);
      }
    );
  };
  subscribe();

  return () => {
    stopped = true;
    clearTimeout(timer);
    unsub?.();
  };
}

// ============================================
// 接続状態の表示
// ============================================
function setRetrying(value) {
  state.conn.retrying = value;
  renderConnection();
}

function renderConnection() {
  let s = "online";
  let text = "リアルタイム更新中";
  if (!navigator.onLine) {
    s = "offline";
    text = "オフライン（保存済みのデータを表示中）";
  } else if (state.conn.retrying) {
    s = "error";
    text = "再接続しています…";
  } else if (state.conn.fromCache) {
    s = "connecting";
    text = "接続中…";
  }
  el.connStatus.dataset.state = s;
  el.connStatus.querySelector(".conn-text").textContent = text;
}

window.addEventListener("online", renderConnection);
window.addEventListener("offline", renderConnection);

// ============================================
// 認証
// ============================================
onAuthStateChanged(auth, (user) => {
  teardown();
  state.user = user;

  // メール確認が済んでいないアカウントはルールで拒否されるので、ここでも入れない
  if (user && !user.emailVerified) {
    signOutAndClearCache().finally(() => window.location.replace("index.html"));
    return;
  }

  if (!user) {
    el.authRequired.style.display = "flex";
    el.dashboard.style.display = "none";
    el.userName.textContent = "ゲスト";
    el.connStatus.hidden = true;
    el.logoutBtn.hidden = true;
    return;
  }

  el.authRequired.style.display = "none";
  el.dashboard.style.display = "flex";
  el.connStatus.hidden = false;
  el.logoutBtn.hidden = false;
  el.userName.textContent = user.displayName || user.email;

  state.people.set(user.uid, "自分");
  selectPerson(user.uid);
  watchLatest(user.uid);
  setupSharing(user);
  // 90 日より古い自分の心拍を 1 日 1 回削除（無料枠の保存容量を節約）
  purgeOldReadingsDaily(user.uid).catch((e) => console.warn("古いデータの削除に失敗:", e));
});

function teardown() {
  state.stopReadings?.();
  state.stopReadings = null;
  state.unsubShare.forEach((u) => u());
  state.unsubShare = [];
  state.latestWatchers.forEach((stop) => stop());
  state.latestWatchers.clear();
  state.people.clear();
  state.latest.clear();
  state.readings = [];
}

// ============================================
// 表示する人・期間
// ============================================
function selectPerson(uid) {
  state.targetUid = uid;
  el.testDataBtn.hidden = !(import.meta.env.DEV && uid === state.user.uid);
  renderPeople();
  subscribeReadings();
}

function loadRange() {
  try {
    const saved = localStorage.getItem(RANGE_STORAGE_KEY);
    if (saved && TIME_RANGES[saved]) return saved;
  } catch {
    // プライベートブラウズなどで localStorage が使えない
  }
  return "24h";
}

function setRange(range) {
  if (!TIME_RANGES[range] || range === state.range) return;
  state.range = range;
  try { localStorage.setItem(RANGE_STORAGE_KEY, range); } catch { /* 保存できなくても動作は続ける */ }
  renderRangeControl();
  subscribeReadings();
}

function renderRangeControl() {
  for (const btn of el.timeRange.querySelectorAll("[data-range]")) {
    const on = btn.dataset.range === state.range;
    btn.setAttribute("aria-checked", String(on));
    btn.tabIndex = on ? 0 : -1;
  }
}

// ============================================
// 心拍データの購読（表示中の人・選んだ期間）
// ============================================
function subscribeReadings() {
  state.stopReadings?.();
  state.readings = [];
  state.loaded = false;
  render();

  const targetUid = state.targetUid;
  const range = TIME_RANGES[state.range] || TIME_RANGES["24h"];
  state.stopReadings = resilientSnapshot(
    () => query(
      collection(db, "heartRates"),
      where("userId", "==", targetUid),
      where("timestamp", ">=", Timestamp.fromMillis(Date.now() - range.hours * 3600 * 1000)),
      orderBy("timestamp", "desc"),
      limit(MAX_READINGS)
    ),
    (snap) => {
      state.readings = normalizeReadings(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      state.loaded = true;
      state.conn.fromCache = snap.metadata.fromCache;
      state.conn.retrying = false;
      renderConnection();
      render();
    },
    {
      label: "心拍データの購読",
      onPermanentError: (error) => {
        state.loaded = true;
        render();
        showBanner(
          error.code === "permission-denied"
            ? "このデータを見る権限がありません（共有が解除された可能性があります）"
            : `データの取得に失敗しました: ${error.message}`,
          "warning"
        );
      }
    }
  );
}

// ============================================
// 描画
// ============================================
function render() {
  const readings = filterByRange(state.readings, state.range);
  const latest = state.latest.get(state.targetUid) ?? readings[readings.length - 1];
  const loading = !state.loaded && !latest;

  el.dashboard.classList.toggle("is-loading", loading);
  el.dashboard.setAttribute("aria-busy", String(loading));

  renderNow(latest);

  const stats = computeStats(readings);
  el.avgHeartRate.textContent = stats.avg ?? "--";
  el.maxHeartRate.textContent = stats.max ?? "--";
  el.minHeartRate.textContent = stats.min ?? "--";
  el.dataCount.textContent = stats.count;

  renderChart(readings);
  renderHistory(readings);
  el.chartEmpty.hidden = !state.loaded || readings.length > 0;
}

function renderNow(latest) {
  const name = state.targetUid === state.user?.uid ? "自分" : (state.people.get(state.targetUid) || "共有相手");
  el.viewingName.textContent = name;

  if (latest) {
    const status = getHeartRateStatus(latest.bpm);
    const stale = isStale(latest);
    el.currentHeartRate.textContent = latest.bpm;
    el.heartRateStatus.textContent = status.label;
    el.heartRateStatus.className = `status-badge status-${status.class}`;
    el.lastUpdate.textContent = `${formatRelativeTime(latest.at)}（${formatShortDateTime(latest.at)}）`;
    el.lastUpdate.dateTime = latest.at.toISOString();
    el.lastUpdate.title = formatDateTime(latest.at);
    el.nowCard.dataset.status = status.key;
    el.nowCard.dataset.stale = String(stale);
    el.staleWarning.hidden = !stale;
    document.title = `${latest.bpm} bpm ・ ${name} - HealthShare`;
  } else {
    el.currentHeartRate.textContent = "--";
    el.heartRateStatus.textContent = "不明";
    el.heartRateStatus.className = "status-badge status-unknown";
    el.lastUpdate.textContent = state.loaded ? "データなし" : "読み込み中…";
    el.lastUpdate.removeAttribute("title");
    el.nowCard.dataset.status = "unknown";
    el.nowCard.dataset.stale = "false";
    el.staleWarning.hidden = true;
    document.title = "HealthShare - 心拍ダッシュボード";
  }
}

/** 自分 + 見守っている人のカード（クリックで表示を切り替え） */
function renderPeople() {
  const focusedUid = el.peopleList.contains(document.activeElement) ? document.activeElement.dataset.uid : null;
  const cards = [...state.people.entries()].map(([uid, name]) => {
    const latest = state.latest.get(uid);
    const status = latest ? getHeartRateStatus(latest.bpm) : null;
    const stale = latest ? isStale(latest) : false;
    const selected = uid === state.targetUid;

    const card = document.createElement("button");
    card.type = "button";
    card.className = "person-card";
    card.setAttribute("role", "tab");
    card.setAttribute("aria-selected", String(selected));
    card.tabIndex = selected ? 0 : -1;
    card.dataset.uid = uid;
    card.dataset.status = status?.key ?? "unknown";
    card.dataset.stale = String(stale);

    const nameEl = document.createElement("span");
    nameEl.className = "person-name";
    nameEl.textContent = uid === state.user?.uid ? "自分" : name;

    const meta = document.createElement("span");
    meta.className = "person-meta";
    meta.textContent = latest
      ? `${status.label} ・ ${formatRelativeTime(latest.at)}${stale ? "（途絶）" : ""}`
      : "データなし";

    const bpm = document.createElement("span");
    bpm.className = "person-bpm";
    bpm.append(latest ? String(latest.bpm) : "--");
    const unit = document.createElement("small");
    unit.textContent = "bpm";
    bpm.append(unit);

    card.setAttribute("aria-label",
      `${nameEl.textContent}: ${latest ? `${latest.bpm} bpm、${status.label}、${formatRelativeTime(latest.at)}` : "データなし"}`);
    card.append(nameEl, bpm, meta);
    card.addEventListener("click", () => {
      if (state.targetUid !== uid) selectPerson(uid);
    });
    return card;
  });
  el.peopleList.replaceChildren(...cards);
  // 描き直してもキーボードのフォーカス位置を保つ
  if (focusedUid) el.peopleList.querySelector(`[data-uid="${focusedUid}"]`)?.focus();
}

/** グラフの色は CSS のトークンから取る（ダークモードに追従） */
function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/** 正常範囲（50〜100 bpm）を帯で塗る */
const normalBandPlugin = {
  id: "normalBand",
  beforeDatasetsDraw(chart) {
    const { ctx, chartArea, scales } = chart;
    if (!chartArea) return;
    const top = scales.y.getPixelForValue(HEART_RATE_THRESHOLDS.HIGH);
    const bottom = scales.y.getPixelForValue(HEART_RATE_THRESHOLDS.LOW);
    ctx.save();
    ctx.fillStyle = cssVar("--ok-soft");
    ctx.fillRect(chartArea.left, Math.max(top, chartArea.top), chartArea.width,
      Math.min(bottom, chartArea.bottom) - Math.max(top, chartArea.top));
    ctx.restore();
  }
};

function renderChart(readings) {
  const longRange = state.range === "7d";
  const labels = readings.map((r) => (longRange ? formatShortDateTime(r.at) : formatTime(r.at)));
  const values = readings.map((r) => r.bpm);
  const pointColors = readings.map((r) => statusColor(getHeartRateStatus(r.bpm).key));
  // 異常値だけ点を大きくして目立たせる
  const pointRadius = readings.map((r) => (getHeartRateStatus(r.bpm).key === "normal" ? 0 : 3.5));

  if (state.chart) {
    const ds = state.chart.data.datasets[0];
    state.chart.data.labels = labels;
    ds.data = values;
    ds.pointBackgroundColor = pointColors;
    ds.pointBorderColor = pointColors;
    ds.pointRadius = pointRadius;
    state.chart.update("none");
    return;
  }

  const accent = cssVar("--accent");
  const grid = cssVar("--border");
  const text = cssVar("--text-muted");
  state.chart = new Chart($("heartRateChart"), {
    type: "line",
    data: {
      labels,
      datasets: [
        {
          label: "心拍数 (bpm)",
          data: values,
          borderColor: accent,
          backgroundColor: "transparent",
          pointBackgroundColor: pointColors,
          pointBorderColor: pointColors,
          borderWidth: 2,
          tension: 0.35,
          pointRadius,
          pointHoverRadius: 6
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      color: text,
      plugins: {
        legend: { display: false },
        tooltip: {
          mode: "index",
          intersect: false,
          displayColors: false,
          callbacks: {
            label: (ctx) => `${ctx.parsed.y} bpm（${getHeartRateStatus(ctx.parsed.y).label}）`
          }
        }
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: { maxTicksLimit: 8, color: text, maxRotation: 0 },
          border: { color: grid }
        },
        y: {
          suggestedMin: HEART_RATE_THRESHOLDS.CRITICAL_LOW,
          suggestedMax: HEART_RATE_THRESHOLDS.HIGH + 20,
          grid: { color: grid },
          ticks: { color: text },
          border: { display: false }
        }
      },
      interaction: { mode: "nearest", axis: "x", intersect: false }
    },
    plugins: [normalBandPlugin]
  });
}

// ダーク / ライトが切り替わったら、グラフを新しい色で作り直す
window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
  state.chart?.destroy();
  state.chart = null;
  if (state.user) render();
});

function renderHistory(readings) {
  const recent = readings.slice(-HISTORY_ROWS).reverse();
  el.noDataMessage.style.display = state.loaded && !recent.length ? "block" : "none";
  el.historyTableBody.closest(".history-table-wrapper").style.display = recent.length ? "block" : "none";

  el.historyTableBody.replaceChildren(
    ...recent.map((r) => {
      const status = getHeartRateStatus(r.bpm);
      const tr = document.createElement("tr");
      const tdTime = document.createElement("td");
      tdTime.textContent = formatDateTime(r.at);
      const tdBpm = document.createElement("td");
      const strong = document.createElement("strong");
      strong.textContent = r.bpm;
      tdBpm.append(strong, " bpm");
      const tdStatus = document.createElement("td");
      const badge = document.createElement("span");
      badge.className = `status-badge status-${status.class}`;
      badge.textContent = status.label;
      tdStatus.append(badge);
      tr.append(tdTime, tdBpm, tdStatus);
      return tr;
    })
  );
}

function statusColor(key) {
  return { danger: cssVar("--danger"), warning: cssVar("--warn"), normal: cssVar("--accent") }[key]
    || cssVar("--text-muted");
}

// ============================================
// 最新値の監視（人のカード・異常アラート用）
// ============================================
function watchLatest(uid) {
  if (state.latestWatchers.has(uid)) return;
  const stop = resilientSnapshot(
    () => query(
      collection(db, "heartRates"),
      where("userId", "==", uid),
      orderBy("timestamp", "desc"),
      limit(RECENT_LIMIT)
    ),
    (snap) => {
      // まとめて届いた記録の途中にある異常も判定できるよう、最新 1 件ではなく直近の記録を見る
      const recent = normalizeReadings(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      const latest = recent[recent.length - 1];
      if (latest) state.latest.set(uid, latest);
      else state.latest.delete(uid);
      renderPeople();
      if (uid === state.targetUid) render();
      maybeAlert(uid, recent);
    },
    {
      label: `最新値の監視（${uid}）`,
      onPermanentError: (error) => console.warn("最新値の監視を停止:", uid, error.code)
    }
  );
  state.latestWatchers.set(uid, stop);
}

function unwatchLatest(uid) {
  state.latestWatchers.get(uid)?.();
  state.latestWatchers.delete(uid);
  state.latest.delete(uid);
}

/**
 * 直近の記録から異常を判定して知らせる（alert-policy.js。iOS アプリと同じ規則）。
 * 危険はすぐ・注意は続いたときだけ。悪化したらすぐ、続くときは 30 分おき、正常に戻ったらそれも知らせる。
 */
function maybeAlert(uid, recent) {
  const assessment = assessHeartRate(recent);
  const decision = decideNotification(assessment, state.alertState.get(uid) ?? null);
  if (decision.state) state.alertState.set(uid, decision.state);
  saveAlertState();
  if (!decision.notify) return;

  const who = uid === state.user?.uid ? "あなた" : `${state.people.get(uid) || "共有相手"}さん`;
  const { title, body } = alertMessage(decision.kind, assessment, who);
  showBanner(body, decision.kind === "recovered" ? "normal" : assessment.level);
  notify(title, body, { tag: `alert-${uid}`, requireInteraction: assessment.level === "danger" && decision.kind !== "recovered" });
}

function loadAlertState() {
  try {
    return new Map(Object.entries(JSON.parse(sessionStorage.getItem(ALERT_STATE_KEY) || "{}")));
  } catch {
    return new Map();
  }
}

function saveAlertState() {
  try {
    sessionStorage.setItem(ALERT_STATE_KEY, JSON.stringify(Object.fromEntries(state.alertState)));
  } catch { /* 保存できなくても通知は動く */ }
}

// ============================================
// お知らせ（バナー・トースト・通知）
// ============================================
let bannerTimer = null;
function showBanner(message, kind = "warning") {
  clearTimeout(bannerTimer);
  el.alertText.textContent = message;
  el.alertBanner.className = `alert-banner alert-${kind}`;
  el.alertBanner.hidden = false;
  // 異常値の警告は閉じるまで残す。お知らせは時間で消す
  if (kind === "normal") bannerTimer = setTimeout(() => { el.alertBanner.hidden = true; }, 8000);
}

let toastTimer = null;
function showToast(message) {
  clearTimeout(toastTimer);
  el.toast.textContent = message;
  el.toast.hidden = false;
  toastTimer = setTimeout(() => { el.toast.hidden = true; }, 2500);
}

function notify(title, body, { tag = "healthshare-alert", requireInteraction = false } = {}) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  try {
    // 同じ人の通知は tag で置き換え。危険は閉じるまで残す
    new Notification(title, { body, tag, renotify: true, requireInteraction });
  } catch {
    // 一部のモバイルブラウザは Service Worker 経由でしか通知できない
  }
}

function setupNotifyButton() {
  if (!("Notification" in window) || Notification.permission !== "default") return;
  el.notifyBtn.hidden = false;
  el.notifyBtn.addEventListener("click", async () => {
    const result = await Notification.requestPermission();
    el.notifyBtn.hidden = true;
    if (result === "granted") notify("HealthShare", "異常な心拍数を検知すると通知します");
    else showToast("通知はブラウザの設定からいつでもオンにできます");
  });
}

// ============================================
// 家族共有
// ============================================
function setupSharing(user) {
  const onShareError = (error) => {
    console.error("共有情報の購読エラー:", error);
    showBanner("家族共有の情報を取得できませんでした。ページを再読み込みしてください。", "warning");
  };

  state.unsubShare.push(
    watchMyInvites(user, (invites) => {
      el.inviteList.replaceChildren(...invites.map(inviteItem));
    }, onShareError),
    watchMyViewers(user, (viewers) => {
      el.viewerList.replaceChildren(
        ...(viewers.length
          ? viewers.map((v) =>
              listItem([v.viewerName || "（名前未設定）"], "解除", async () => {
                if (confirm(`${v.viewerName || "この人"}への共有を解除しますか？`)) {
                  await removeSharing(v.id);
                  showToast("共有を解除しました");
                }
              })
            )
          : [emptyItem("まだいません")])
      );
    }, onShareError),
    watchPeopleIWatch(user, (shares) => {
      const current = new Set(shares.map((s) => s.ownerId));
      // 外れた人の監視を止める
      for (const uid of [...state.people.keys()]) {
        if (uid !== user.uid && !current.has(uid)) {
          state.people.delete(uid);
          unwatchLatest(uid);
          if (state.targetUid === uid) selectPerson(user.uid);
        }
      }
      for (const s of shares) {
        state.people.set(s.ownerId, s.ownerName || "共有相手");
        watchLatest(s.ownerId);
      }
      renderPeople();

      el.watchingList.replaceChildren(
        ...(shares.length
          ? shares.map((s) =>
              listItem([s.ownerName || "（名前未設定）"], "解除", async () => {
                if (confirm(`${s.ownerName || "この人"}の見守りをやめますか？`)) {
                  await removeSharing(s.id);
                  showToast("見守りをやめました");
                }
              })
            )
          : [emptyItem("まだいません")])
      );
    }, onShareError)
  );
}

function listItem(content, actionLabel, onAction) {
  const li = document.createElement("li");
  const span = document.createElement("span");
  span.append(...content);
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "btn btn-danger-ghost btn-sm";
  btn.textContent = actionLabel;
  btn.addEventListener("click", async () => {
    btn.disabled = true;
    try {
      await onAction();
    } catch (e) {
      showBanner(`操作に失敗しました: ${e.message}`, "warning");
    } finally {
      btn.disabled = false;
    }
  });
  li.append(span, btn);
  return li;
}

function emptyItem(text) {
  const li = document.createElement("li");
  li.className = "empty";
  li.textContent = text;
  return li;
}

const displayCode = (code) => `${code.slice(0, 4)}-${code.slice(4)}`;

async function copyCode(code) {
  try {
    await navigator.clipboard.writeText(displayCode(code));
    showToast(`招待コード ${displayCode(code)} をコピーしました`);
  } catch {
    showToast("コピーできませんでした。コードを書き写して伝えてください");
  }
}

function inviteItem(inv) {
  const li = document.createElement("li");

  const code = document.createElement("code");
  code.className = "invite-code";
  code.textContent = displayCode(inv.code);
  code.title = "クリックでコピー";
  code.addEventListener("click", () => copyCode(inv.code));

  const expiry = document.createElement("span");
  expiry.className = "invite-expiry";
  expiry.textContent = `${formatShortDateTime(inv.expiresAt.toDate())} まで有効`;

  const actions = document.createElement("span");
  actions.className = "invite-actions";
  const copyBtn = document.createElement("button");
  copyBtn.type = "button";
  copyBtn.className = "btn btn-ghost btn-sm";
  copyBtn.textContent = "コピー";
  copyBtn.addEventListener("click", () => copyCode(inv.code));
  actions.append(copyBtn);

  if (navigator.share) {
    const shareBtn = document.createElement("button");
    shareBtn.type = "button";
    shareBtn.className = "btn btn-ghost btn-sm";
    shareBtn.textContent = "送る";
    shareBtn.addEventListener("click", () => {
      navigator.share({
        title: "HealthShare の招待コード",
        text: `HealthShare で私の心拍を見守ってください。招待コード: ${displayCode(inv.code)}（24時間有効）`
      }).catch(() => {});
    });
    actions.append(shareBtn);
  }

  const cancelBtn = document.createElement("button");
  cancelBtn.type = "button";
  cancelBtn.className = "btn btn-danger-ghost btn-sm";
  cancelBtn.textContent = "取消";
  cancelBtn.addEventListener("click", async () => {
    cancelBtn.disabled = true;
    try {
      await deleteInvite(inv.code);
    } catch (e) {
      cancelBtn.disabled = false;
      showBanner(`取り消せませんでした: ${e.message}`, "warning");
    }
  });
  actions.append(cancelBtn);

  li.append(code, expiry, actions);
  return li;
}

// ============================================
// エクスポート / テストデータ
// ============================================
function handleExport() {
  const readings = filterByRange(state.readings, state.range);
  if (!readings.length) {
    showToast("この期間にダウンロードできるデータがありません");
    return;
  }
  const blob = new Blob([toCsv(readings)], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const who = state.targetUid === state.user?.uid ? "me" : "family";
  a.href = url;
  a.download = `heartrate_${who}_${state.range}_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

/** 開発用: 直近 4 時間分のダミーデータ（5分間隔）を投入する */
async function addTestData(count = 48) {
  const batch = writeBatch(db);
  const now = Date.now();
  for (let i = 0; i < count; i++) {
    const bpm = Math.round(65 + 12 * Math.sin(i / 6) + Math.random() * 8);
    const ms = now - i * 5 * 60 * 1000;
    // ID は「UID_分の通し番号」（ルールで強制。1 人 1 分に 1 件まで）
    batch.set(doc(db, "heartRates", heartRateDocId(state.user.uid, ms)), {
      userId: state.user.uid,
      heartRate: bpm,
      timestamp: Timestamp.fromMillis(ms),
      source: "manual",
      status: getHeartRateStatus(bpm).key,
      createdAt: serverTimestamp()
    });
  }
  await batch.commit();
}

// ============================================
// 日時フォーマット
// ============================================
const formatTime = (d) =>
  d.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const formatShortDateTime = (d) =>
  d.toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
const formatDateTime = (d) =>
  d.toLocaleString("ja-JP", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  });

// ============================================
// イベント
// ============================================
el.logoutBtn.addEventListener("click", async () => {
  el.logoutBtn.disabled = true;
  teardown();
  // 通知した状態も消す（次に別のアカウントでログインしたときに持ち越さない）
  state.alertState.clear();
  try { sessionStorage.removeItem(ALERT_STATE_KEY); } catch { /* 無視 */ }
  await signOutAndClearCache();
  window.location.href = "index.html";
});

el.timeRange.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-range]");
  if (btn) setRange(btn.dataset.range);
});
// ラジオグループは矢印キーで選択を動かす
el.timeRange.addEventListener("keydown", (e) => {
  if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
  const keys = Object.keys(TIME_RANGES);
  const next = keys[(keys.indexOf(state.range) + (e.key === "ArrowRight" ? 1 : keys.length - 1)) % keys.length];
  setRange(next);
  el.timeRange.querySelector(`[data-range="${next}"]`).focus();
  e.preventDefault();
});

// 人のカードも矢印キーで移動できるようにする
el.peopleList.addEventListener("keydown", (e) => {
  if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
  const cards = [...el.peopleList.querySelectorAll(".person-card")];
  const i = cards.indexOf(document.activeElement);
  if (i < 0) return;
  const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : -1;
  const next = cards[(i + step + cards.length) % cards.length];
  next.focus();
  next.click();
  e.preventDefault();
});

el.alertDismiss.addEventListener("click", () => {
  el.alertBanner.hidden = true;
});
el.exportBtn.addEventListener("click", handleExport);
el.testDataBtn.addEventListener("click", async () => {
  el.testDataBtn.disabled = true;
  try {
    await addTestData();
    showToast("テストデータを追加しました");
  } catch (e) {
    showBanner(`テストデータの追加に失敗しました: ${e.message}`, "warning");
  } finally {
    el.testDataBtn.disabled = false;
  }
});

el.createInviteBtn.addEventListener("click", async () => {
  el.createInviteBtn.disabled = true;
  try {
    const { code } = await createInvite(state.user);
    await copyCode(code);
  } catch (e) {
    showBanner(e.message, "warning");
  } finally {
    el.createInviteBtn.disabled = false;
  }
});

el.inviteCodeInput.addEventListener("input", () => {
  const formatted = formatInviteCodeInput(el.inviteCodeInput.value);
  if (formatted !== el.inviteCodeInput.value) el.inviteCodeInput.value = formatted;
});

el.acceptInviteForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const submitBtn = el.acceptInviteForm.querySelector("button[type=submit]");
  submitBtn.disabled = true;
  try {
    const { ownerId, ownerName } = await acceptInvite(state.user, el.inviteCodeInput.value);
    el.inviteCodeInput.value = "";
    state.people.set(ownerId, ownerName || "共有相手");
    watchLatest(ownerId);
    selectPerson(ownerId);
    showBanner(`${ownerName || "共有相手"}の心拍を見守れるようになりました`, "normal");
    window.scrollTo({ top: 0, behavior: "smooth" });
  } catch (err) {
    showBanner(err.message, "warning");
  } finally {
    submitBtn.disabled = false;
  }
});

// 時間経過で「○分前」「データが途絶えている」の表示を更新する
const refreshTimes = () => {
  if (!state.user) return;
  renderPeople();
  render();
};
setInterval(refreshTimes, 60 * 1000);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") refreshTimes();
});

renderRangeControl();
renderConnection();
setupNotifyButton();
