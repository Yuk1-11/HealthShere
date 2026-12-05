// ============================================
// HealthShare 心拍ダッシュボード
// ============================================
import { auth, db } from "./firebase.js";
import { onAuthStateChanged, signOut } from "firebase/auth";
import {
  collection,
  query,
  where,
  orderBy,
  limit,
  onSnapshot,
  writeBatch,
  doc,
  getDocs,
  arrayUnion,
  Timestamp,
  serverTimestamp
} from "firebase/firestore";
import Chart from "chart.js/auto";
import {
  TIME_RANGES,
  HEART_RATE_THRESHOLDS,
  getHeartRateStatus,
  bucketsToReadings,
  groupIntoBuckets,
  hourStart,
  BUCKET_COLLECTION,
  RETENTION_DAYS,
  filterByRange,
  computeStats,
  isStale,
  shouldAlert,
  toCsv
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

/** 起動直後に古い異常値で通知しないよう、この時間より新しい値だけ通知する */
const ALERT_FRESHNESS_MS = 10 * 60 * 1000;
/** 7日間 = 168 バケット。1回の表示で読むドキュメント数の上限 */
const MAX_BUCKETS = 200;
const HISTORY_ROWS = 50;

// ============================================
// 状態
// ============================================
const state = {
  user: null,
  targetUid: null,        // 表示中の人の UID
  readings: [],           // 表示中の人の読み取り（昇順）
  people: new Map(),      // uid -> 表示名（自分 + 見守っている人）
  unsubReadings: null,
  unsubShare: [],
  alertWatchers: new Map(), // uid -> unsubscribe
  lastAlerted: new Map(),   // uid -> reading id
  chart: null
};

const $ = (id) => document.getElementById(id);
const el = {
  authRequired: $("authRequired"),
  dashboard: $("dashboard"),
  userName: $("userName"),
  logoutBtn: $("logoutBtn"),
  notifyBtn: $("notifyBtn"),
  personSelect: $("personSelect"),
  liveIndicator: $("liveIndicator"),
  alertBanner: $("alertBanner"),
  alertText: $("alertText"),
  alertDismiss: $("alertDismiss"),
  currentHeartRate: $("currentHeartRate"),
  heartRateStatus: $("heartRateStatus"),
  lastUpdate: $("lastUpdate"),
  staleWarning: $("staleWarning"),
  avgHeartRate: $("avgHeartRate"),
  maxHeartRate: $("maxHeartRate"),
  minHeartRate: $("minHeartRate"),
  dataCount: $("dataCount"),
  timeRange: $("timeRange"),
  historyTableBody: $("historyTableBody"),
  noDataMessage: $("noDataMessage"),
  exportBtn: $("exportBtn"),
  testDataBtn: $("testDataBtn"),
  createInviteBtn: $("createInviteBtn"),
  inviteList: $("inviteList"),
  viewerList: $("viewerList"),
  acceptInviteForm: $("acceptInviteForm"),
  inviteCodeInput: $("inviteCodeInput"),
  watchingList: $("watchingList")
};

// ============================================
// 認証
// ============================================
onAuthStateChanged(auth, (user) => {
  teardown();
  state.user = user;

  if (!user) {
    el.authRequired.style.display = "flex";
    el.dashboard.style.display = "none";
    el.userName.textContent = "ゲスト";
    return;
  }

  el.authRequired.style.display = "none";
  el.dashboard.style.display = "flex";
  el.userName.textContent = user.displayName || user.email;

  state.people.set(user.uid, "自分");
  renderPersonSelect();
  selectPerson(user.uid);
  watchForAlerts(user.uid);
  setupSharing(user);
  deleteOldBuckets(user.uid);
});

function teardown() {
  state.unsubReadings?.();
  state.unsubReadings = null;
  state.unsubShare.forEach((u) => u());
  state.unsubShare = [];
  state.alertWatchers.forEach((u) => u());
  state.alertWatchers.clear();
  state.people.clear();
  state.readings = [];
}

// ============================================
// 心拍データの購読（表示中の人）
// ============================================
function selectPerson(uid) {
  state.targetUid = uid;
  el.personSelect.value = uid === state.user.uid ? "" : uid;
  el.testDataBtn.hidden = !(import.meta.env.DEV && uid === state.user.uid);
  subscribeReadings();
}

function subscribeReadings() {
  state.unsubReadings?.();
  state.readings = [];
  render();

  // 1時間ごとのバケットを読むので、24時間表示なら最大 25 ドキュメントの読み取りで済む
  const range = TIME_RANGES[el.timeRange.value] || TIME_RANGES["24h"];
  const since = hourStart(new Date(Date.now() - range.hours * 3600 * 1000));
  const q = query(
    collection(db, BUCKET_COLLECTION),
    where("userId", "==", state.targetUid),
    where("hourStart", ">=", Timestamp.fromDate(since)),
    orderBy("hourStart", "desc"),
    limit(MAX_BUCKETS)
  );

  state.unsubReadings = onSnapshot(
    q,
    (snap) => {
      state.readings = bucketsToReadings(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      el.liveIndicator.classList.remove("offline");
      render();
    },
    (error) => {
      console.error("心拍データの購読エラー:", error);
      el.liveIndicator.classList.add("offline");
      showBanner(
        error.code === "permission-denied"
          ? "このデータを見る権限がありません（共有が解除された可能性があります）"
          : `データの取得に失敗しました: ${error.message}`,
        "warning"
      );
    }
  );
}

// ============================================
// 描画
// ============================================
function render() {
  const readings = filterByRange(state.readings, el.timeRange.value);
  const latest = readings[readings.length - 1];

  // 現在値
  if (latest) {
    const status = getHeartRateStatus(latest.bpm);
    el.currentHeartRate.textContent = latest.bpm;
    el.heartRateStatus.textContent = status.label;
    el.heartRateStatus.className = `status-badge status-${status.class}`;
    el.lastUpdate.textContent = formatDateTime(latest.at);
  } else {
    el.currentHeartRate.textContent = "--";
    el.heartRateStatus.textContent = "不明";
    el.heartRateStatus.className = "status-badge status-unknown";
    el.lastUpdate.textContent = "--:--:--";
  }
  el.staleWarning.hidden = !(latest ? isStale(latest) : state.readings.length > 0);

  // 統計
  const stats = computeStats(readings);
  el.avgHeartRate.textContent = stats.avg ?? "--";
  el.maxHeartRate.textContent = stats.max ?? "--";
  el.minHeartRate.textContent = stats.min ?? "--";
  el.dataCount.textContent = stats.count;

  renderChart(readings);
  renderHistory(readings);
}

function renderChart(readings) {
  const longRange = el.timeRange.value === "7d";
  const labels = readings.map((r) => (longRange ? formatShortDateTime(r.at) : formatTime(r.at)));
  const values = readings.map((r) => r.bpm);
  const pointColors = readings.map((r) => statusColor(getHeartRateStatus(r.bpm).key));

  if (state.chart) {
    state.chart.data.labels = labels;
    state.chart.data.datasets[0].data = values;
    state.chart.data.datasets[0].pointBackgroundColor = pointColors;
    state.chart.update("none");
    return;
  }

  state.chart = new Chart($("heartRateChart"), {
    type: "line",
    data: {
      labels,
      datasets: [
        {
          label: "心拍数 (bpm)",
          data: values,
          borderColor: "#667eea",
          backgroundColor: "rgba(102, 126, 234, 0.1)",
          pointBackgroundColor: pointColors,
          borderWidth: 2,
          fill: true,
          tension: 0.3,
          pointRadius: 2,
          pointHoverRadius: 6
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          mode: "index",
          intersect: false,
          callbacks: { label: (ctx) => `心拍数: ${ctx.parsed.y} bpm` }
        }
      },
      scales: {
        x: { grid: { display: false }, ticks: { maxTicksLimit: 10 } },
        y: {
          suggestedMin: HEART_RATE_THRESHOLDS.CRITICAL_LOW,
          suggestedMax: HEART_RATE_THRESHOLDS.HIGH + 20,
          grid: { color: "rgba(0, 0, 0, 0.05)" },
          title: { display: true, text: "bpm" }
        }
      },
      interaction: { mode: "nearest", axis: "x", intersect: false }
    }
  });
}

function renderHistory(readings) {
  const recent = readings.slice(-HISTORY_ROWS).reverse();
  el.noDataMessage.style.display = recent.length ? "none" : "block";
  el.historyTableBody.parentElement.style.display = recent.length ? "table" : "none";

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
  return { danger: "#f56565", warning: "#ed8936", normal: "#667eea" }[key] || "#a0aec0";
}

// ============================================
// 異常アラート（自分 + 見守っている全員の最新値を監視）
// ============================================
function watchForAlerts(uid) {
  if (state.alertWatchers.has(uid)) return;
  // 最新の1バケットだけを監視（更新のたびに1回の読み取り）
  const q = query(
    collection(db, BUCKET_COLLECTION),
    where("userId", "==", uid),
    orderBy("hourStart", "desc"),
    limit(1)
  );
  const unsub = onSnapshot(
    q,
    (snap) => {
      const readings = bucketsToReadings(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      const latest = readings[readings.length - 1];
      if (!latest || Date.now() - latest.at.getTime() > ALERT_FRESHNESS_MS) return;
      const status = shouldAlert(latest, state.lastAlerted.get(uid));
      if (!status) return;
      state.lastAlerted.set(uid, latest.id);

      const who = uid === state.user?.uid ? "あなた" : (state.people.get(uid) || "共有相手");
      const message = `${status.label}: ${who}の心拍数が ${latest.bpm} bpm です（${formatTime(latest.at)}）`;
      showBanner(message, status.key);
      notify(`HealthShare ${status.label}`, message);
    },
    (error) => console.warn("アラート監視エラー:", uid, error.code)
  );
  state.alertWatchers.set(uid, unsub);
}

function unwatchAlerts(uid) {
  state.alertWatchers.get(uid)?.();
  state.alertWatchers.delete(uid);
}

function showBanner(message, kind = "warning") {
  el.alertText.textContent = message;
  el.alertBanner.className = `alert-banner alert-${kind}`;
  el.alertBanner.hidden = false;
}

function notify(title, body) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  try {
    new Notification(title, { body, tag: "healthshare-alert" });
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
  });
}

// ============================================
// 家族共有
// ============================================
function setupSharing(user) {
  state.unsubShare.push(
    watchMyInvites(user, (invites) => {
      el.inviteList.replaceChildren(
        ...invites.map((inv) =>
          listItem(
            [codeSpan(inv.code), ` 〜${formatShortDateTime(inv.expiresAt.toDate())}まで`],
            "取消",
            () => deleteInvite(inv.code)
          )
        )
      );
    }),
    watchMyViewers(user, (viewers) => {
      el.viewerList.replaceChildren(
        ...(viewers.length
          ? viewers.map((v) =>
              listItem([v.viewerName || "（名前未設定）"], "解除", async () => {
                if (confirm(`${v.viewerName || "この人"}への共有を解除しますか？`)) {
                  await removeSharing(v.id);
                }
              })
            )
          : [emptyItem("まだいません")])
      );
    }),
    watchPeopleIWatch(user, (shares) => {
      const current = new Set(shares.map((s) => s.ownerId));
      // 外れた人の監視を止める
      for (const uid of [...state.people.keys()]) {
        if (uid !== user.uid && !current.has(uid)) {
          state.people.delete(uid);
          unwatchAlerts(uid);
          if (state.targetUid === uid) selectPerson(user.uid);
        }
      }
      for (const s of shares) {
        state.people.set(s.ownerId, s.ownerName || "共有相手");
        watchForAlerts(s.ownerId);
      }
      renderPersonSelect();

      el.watchingList.replaceChildren(
        ...(shares.length
          ? shares.map((s) =>
              listItem([s.ownerName || "（名前未設定）"], "解除", async () => {
                if (confirm(`${s.ownerName || "この人"}の見守りをやめますか？`)) {
                  await removeSharing(s.id);
                }
              })
            )
          : [emptyItem("まだいません")])
      );
    })
  );
}

function renderPersonSelect() {
  const options = [...state.people.entries()].map(([uid, name]) => {
    const opt = document.createElement("option");
    opt.value = uid === state.user?.uid ? "" : uid;
    opt.textContent = uid === state.user?.uid ? "自分" : name;
    return opt;
  });
  el.personSelect.replaceChildren(...options);
  el.personSelect.value = state.targetUid === state.user?.uid ? "" : state.targetUid || "";
}

function listItem(content, actionLabel, onAction) {
  const li = document.createElement("li");
  const span = document.createElement("span");
  span.append(...content);
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "btn-secondary btn-sm";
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

function codeSpan(code) {
  const c = document.createElement("code");
  c.className = "invite-code";
  c.textContent = code;
  c.title = "クリックでコピー";
  c.addEventListener("click", () => navigator.clipboard?.writeText(code));
  return c;
}

// ============================================
// エクスポート / テストデータ
// ============================================
function handleExport() {
  const readings = filterByRange(state.readings, el.timeRange.value);
  if (!readings.length) {
    showBanner("エクスポートするデータがありません", "warning");
    return;
  }
  const blob = new Blob([toCsv(readings)], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `heartrate_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

/** 開発用: 直近 4 時間分のダミーデータ（5分間隔）を投入する */
async function addTestData(count = 48) {
  const now = Date.now();
  const readings = Array.from({ length: count }, (_, i) => ({
    at: new Date(now - i * 5 * 60 * 1000),
    bpm: Math.round(65 + 12 * Math.sin(i / 6) + Math.random() * 8),
    source: "manual"
  }));
  await writeBuckets(state.user.uid, readings);
}

/** 読み取りを1時間ごとにまとめて書き込む（バケット1つにつき1回の書き込み） */
async function writeBuckets(userId, readings) {
  const batch = writeBatch(db);
  for (const [id, bucket] of groupIntoBuckets(userId, readings)) {
    batch.set(
      doc(db, BUCKET_COLLECTION, id),
      {
        userId,
        hourStart: Timestamp.fromDate(bucket.hourStart),
        readings: arrayUnion(...bucket.readings),
        updatedAt: serverTimestamp()
      },
      { merge: true }
    );
  }
  await batch.commit();
}

/** 保存期間（90日）を過ぎた自分のバケットを削除して、無料枠の容量 1GiB を超えないようにする */
async function deleteOldBuckets(userId) {
  const key = `healthshare.cleanup.${userId}`;
  try {
    const last = Number(localStorage.getItem(key) || 0);
    if (Date.now() - last < 24 * 3600 * 1000) return; // 1日1回まで
    localStorage.setItem(key, String(Date.now()));
  } catch {
    // localStorage が使えない環境でもそのまま実行する
  }
  const cutoff = Timestamp.fromMillis(Date.now() - RETENTION_DAYS * 24 * 3600 * 1000);
  try {
    const snap = await getDocs(
      query(
        collection(db, BUCKET_COLLECTION),
        where("userId", "==", userId),
        where("hourStart", "<", cutoff),
        orderBy("hourStart", "desc"),
        limit(400)
      )
    );
    if (snap.empty) return;
    const batch = writeBatch(db);
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
  } catch (error) {
    console.warn("古いデータの削除に失敗しました:", error);
  }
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
  await signOut(auth);
  window.location.href = "index.html";
});
el.timeRange.addEventListener("change", subscribeReadings);
el.personSelect.addEventListener("change", () => {
  selectPerson(el.personSelect.value || state.user.uid);
});
el.alertDismiss.addEventListener("click", () => {
  el.alertBanner.hidden = true;
});
el.exportBtn.addEventListener("click", handleExport);
el.testDataBtn.addEventListener("click", async () => {
  el.testDataBtn.disabled = true;
  try {
    await addTestData();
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
    navigator.clipboard?.writeText(code).catch(() => {});
  } catch (e) {
    showBanner(`招待コードの発行に失敗しました: ${e.message}`, "warning");
  } finally {
    el.createInviteBtn.disabled = false;
  }
});
el.acceptInviteForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    const { ownerId, ownerName } = await acceptInvite(state.user, el.inviteCodeInput.value);
    el.inviteCodeInput.value = "";
    state.people.set(ownerId, ownerName || "共有相手");
    renderPersonSelect();
    selectPerson(ownerId);
    showBanner(`${ownerName || "共有相手"}の心拍を見守れるようになりました`, "normal");
  } catch (err) {
    showBanner(err.code === "permission-denied" ? "招待コードが無効か期限切れです" : err.message, "warning");
  }
});

// 時間経過で「データが途絶えている」表示や期間フィルタを更新する
setInterval(() => state.user && render(), 60 * 1000);
setupNotifyButton();
