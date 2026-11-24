/**
 * SentinelGuard — Aurora Light AI Security Dashboard Application
 *
 * Real-time adaptive security monitoring with automatic live polling (every 2s).
 *
 * Fetches real data from:
 *   GET /api/security/stats/
 *   GET /api/security/logs/
 *
 * Read-only. Does not modify any security state or expose sensitive credentials.
 */

(function () {
  'use strict';

  const BACKEND_URL = 'http://127.0.0.1:8000';
  const STATS_API = `${BACKEND_URL}/api/security/stats/`;
  const LOGS_API = `${BACKEND_URL}/api/security/logs/`;
  const POLL_INTERVAL_MS = 2000;

  // Circumference for Donut Chart (r = 72)
  const DONUT_CIRCUMFERENCE = 2 * Math.PI * 72; // ~452.39

  // ============================================================
  // State
  // ============================================================

  const logsMap = new Map();       // id -> log object  (deduplication)
  let renderedLogIds = [];         // ids currently displayed in DOM
  let pollIntervalId = null;       // single interval handle
  let isCycleInProgress = false;   // concurrency guard
  let hasLoadedInitialData = false;
  let activeFilter = 'ALL';        // 'ALL' | 'ALLOW' | 'OTP' | 'BLOCK'
  let selectedLog = null;          // log shown in the detail drawer
  let wasOffline = false;          // tracks prev connection state for "restored" toast

  // Per-KPI animation tracking — true after first count-up animation
  const hasAnimated = {
    totalEvents: false,
    totalDecisions: false,
    totalAllowed: false,
    totalOtp: false,
    totalBlocked: false,
  };

  // ============================================================
  // DOM References
  // ============================================================

  const statusDot       = document.getElementById('statusDot');
  const statusText      = document.getElementById('statusText');
  const liveIndicator   = document.getElementById('liveIndicator');
  const lastUpdated     = document.getElementById('lastUpdated');
  const refreshBtn      = document.getElementById('refreshBtn');
  const connBanner      = document.getElementById('connBanner');
  const toastContainer  = document.getElementById('toastContainer');
  const sidebarStatusDot  = document.getElementById('sidebarStatusDot');
  const sidebarStatusText = document.getElementById('sidebarStatusText');

  // KPI cards
  const totalEvents    = document.getElementById('totalEvents');
  const totalDecisions = document.getElementById('totalDecisions');
  const totalAllowed   = document.getElementById('totalAllowed');
  const totalOtp       = document.getElementById('totalOtp');
  const totalBlocked   = document.getElementById('totalBlocked');

  // Donut chart elements
  const donutTotalDecisions = document.getElementById('donutTotalDecisions');
  const donutSegAllow       = document.getElementById('donutSegAllow');
  const donutSegOtp         = document.getElementById('donutSegOtp');
  const donutSegBlock       = document.getElementById('donutSegBlock');
  const donutAllowCount     = document.getElementById('donutAllowCount');
  const donutAllowPct       = document.getElementById('donutAllowPct');
  const donutOtpCount       = document.getElementById('donutOtpCount');
  const donutOtpPct         = document.getElementById('donutOtpPct');
  const donutBlockCount     = document.getElementById('donutBlockCount');
  const donutBlockPct       = document.getElementById('donutBlockPct');

  // Area chart elements
  const riskAreaFill = document.getElementById('riskAreaFill');
  const riskAreaLine = document.getElementById('riskAreaLine');

  // Logs table body
  const logsBody = document.getElementById('logsBody');

  // Detail drawer
  const detailDrawer   = document.getElementById('detailDrawer');
  const drawerBackdrop = document.getElementById('drawerBackdrop');
  const drawerClose    = document.getElementById('drawerClose');
  const drawerBody     = document.getElementById('drawerBody');

  // Filter buttons
  const filterAll   = document.getElementById('filterAll');
  const filterAllow = document.getElementById('filterAllow');
  const filterOtp   = document.getElementById('filterOtp');
  const filterBlock = document.getElementById('filterBlock');

  // ============================================================
  // Utility & Formatting Helpers
  // ============================================================

  function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function formatTimeHHMMSS(date) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  }

  function formatTimestamp(isoStr) {
    if (!isoStr) return '—';
    try {
      const d = new Date(isoStr);
      if (isNaN(d.getTime())) return isoStr;
      return d.toLocaleString('en-US', {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      });
    } catch (_) {
      return isoStr;
    }
  }

  function getRiskClass(score) {
    const num = Number(score) || 0;
    if (num < 0.30) return 'risk-low';
    if (num < 0.70) return 'risk-med';
    return 'risk-high';
  }

  function getActionBadgeClass(action) {
    switch (action) {
      case 'ALLOW': return 'allow';
      case 'OTP':   return 'otp';
      case 'BLOCK': return 'block';
      default:      return '';
    }
  }

  function truncateSessionId(sid) {
    if (!sid || sid.length <= 18) return sid || '—';
    return sid.substring(0, 16) + '…';
  }

  // ============================================================
  // Toast Notification System
  // ============================================================

  function showToast(message, type) {
    type = type || 'info';
    if (!toastContainer) return;

    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.setAttribute('role', 'alert');
    toast.setAttribute('aria-live', 'assertive');
    toast.textContent = message;

    toastContainer.appendChild(toast);

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        toast.classList.add('toast-visible');
      });
    });

    setTimeout(() => {
      toast.classList.remove('toast-visible');
      toast.classList.add('toast-hiding');
      toast.addEventListener('transitionend', () => {
        if (toast.parentNode) toast.parentNode.removeChild(toast);
      }, { once: true });
      setTimeout(() => {
        if (toast.parentNode) toast.parentNode.removeChild(toast);
      }, 400);
    }, 3000);
  }

  // ============================================================
  // KPI Counter Animation
  // ============================================================

  function animateCounter(el, targetValue, duration) {
    if (!el) return;
    const startTime = performance.now();
    const startValue = 0;
    const endValue = Number(targetValue) || 0;

    function step(now) {
      const elapsed = now - startTime;
      const progress = Math.min(elapsed / duration, 1);
      // Cubic ease-out
      const eased = 1 - Math.pow(1 - progress, 3);
      const current = Math.round(startValue + (endValue - startValue) * eased);
      el.textContent = String(current);
      if (progress < 1) {
        requestAnimationFrame(step);
      } else {
        el.textContent = String(endValue);
      }
    }

    requestAnimationFrame(step);
  }

  // ============================================================
  // Connection / Status Management
  // ============================================================

  function setLiveStatus(isLive) {
    if (isLive) {
      if (liveIndicator) liveIndicator.className = 'live-pill';
      if (statusDot)     statusDot.className  = 'live-dot';
      if (statusText)    statusText.textContent = 'LIVE';

      if (sidebarStatusDot)  sidebarStatusDot.className  = 'sidebar-status-dot';
      if (sidebarStatusText) sidebarStatusText.textContent = 'System Online';

      if (connBanner) connBanner.classList.remove('visible');

      if (wasOffline) {
        showToast('Connection restored', 'success');
        wasOffline = false;
      }
    } else {
      if (liveIndicator) liveIndicator.className = 'live-pill offline';
      if (statusDot)     statusDot.className  = 'live-dot';
      if (statusText)    statusText.textContent = 'OFFLINE';

      if (sidebarStatusDot)  sidebarStatusDot.className  = 'sidebar-status-dot dot-red';
      if (sidebarStatusText) sidebarStatusText.textContent = 'Backend unreachable';

      if (connBanner) connBanner.classList.add('visible');

      wasOffline = true;
    }
  }

  // ============================================================
  // Skeleton Rows
  // ============================================================

  function showSkeletonRows() {
    if (!logsBody) return;
    const row = () =>
      `<tr class="skeleton-row">` +
      `<td><span class="skeleton-cell" style="width:68px;">&nbsp;</span></td>` +
      `<td><span class="skeleton-cell" style="width:72px;">&nbsp;</span></td>` +
      `<td><span class="skeleton-cell" style="width:130px;">&nbsp;</span></td>` +
      `<td><span class="skeleton-cell" style="width:90px;">&nbsp;</span></td>` +
      `<td><span class="skeleton-cell" style="width:180px;">&nbsp;</span></td>` +
      `<td><span class="skeleton-cell" style="width:110px;">&nbsp;</span></td>` +
      `</tr>`;
    logsBody.innerHTML = Array.from({ length: 5 }, row).join('');
  }

  function clearSkeletonRows() {
    if (!logsBody) return;
    const skeletons = logsBody.querySelectorAll('.skeleton-row');
    skeletons.forEach((s) => s.remove());
  }

  // ============================================================
  // Data Fetching
  // ============================================================

  async function fetchStats() {
    const response = await fetch(STATS_API, { cache: 'no-store' });
    if (!response.ok) throw new Error(`Stats API returned ${response.status}`);
    return response.json();
  }

  async function fetchLogs() {
    const response = await fetch(LOGS_API, { cache: 'no-store' });
    if (!response.ok) throw new Error(`Logs API returned ${response.status}`);
    return response.json();
  }

  // ============================================================
  // Rendering — Stats, Donut & Area Charts
  // ============================================================

  function renderStats(data) {
    if (!data || !data.stats) return;
    const stats = data.stats;

    // 1. Update 4 KPI Cards
    const kpiMap = [
      { el: totalEvents,    key: 'total_events',    id: 'totalEvents'    },
      { el: totalDecisions, key: 'total_decisions', id: 'totalDecisions' },
      { el: totalAllowed,   key: 'allowed',         id: 'totalAllowed'   },
      { el: totalOtp,       key: 'otp',             id: 'totalOtp'       },
      { el: totalBlocked,   key: 'blocked',         id: 'totalBlocked'   },
    ];

    for (const kpi of kpiMap) {
      if (!kpi.el) continue;
      const numValue = Number(stats[kpi.key]) || 0;

      if (!hasAnimated[kpi.id]) {
        hasAnimated[kpi.id] = true;
        animateCounter(kpi.el, numValue, 600);
      } else {
        const strValue = String(numValue);
        if (kpi.el.textContent !== strValue) {
          kpi.el.textContent = strValue;
        }
      }
    }

    // 2. Update Decision Distribution Donut Chart (Section 9)
    const allowed = Number(stats.allowed) || 0;
    const otp     = Number(stats.otp)     || 0;
    const blocked = Number(stats.blocked) || 0;
    const total   = Number(stats.total_decisions) || (allowed + otp + blocked) || 0;

    if (donutTotalDecisions) {
      donutTotalDecisions.textContent = String(total);
    }

    const allowPct = total > 0 ? (allowed / total) : 0;
    const otpPct   = total > 0 ? (otp     / total) : 0;
    const blockPct = total > 0 ? (blocked / total) : 0;

    if (donutAllowCount) donutAllowCount.textContent = String(allowed);
    if (donutAllowPct)   donutAllowPct.textContent   = (allowPct * 100).toFixed(1) + '%';
    if (donutOtpCount)   donutOtpCount.textContent   = String(otp);
    if (donutOtpPct)     donutOtpPct.textContent     = (otpPct * 100).toFixed(1) + '%';
    if (donutBlockCount) donutBlockCount.textContent = String(blocked);
    if (donutBlockPct)   donutBlockPct.textContent   = (blockPct * 100).toFixed(1) + '%';

    // SVG stroke-dasharray updates
    const allowLen = allowPct * DONUT_CIRCUMFERENCE;
    const otpLen   = otpPct   * DONUT_CIRCUMFERENCE;
    const blockLen = blockPct * DONUT_CIRCUMFERENCE;

    if (donutSegAllow) {
      donutSegAllow.style.strokeDasharray = `${allowLen} ${DONUT_CIRCUMFERENCE}`;
      donutSegAllow.style.strokeDashoffset = '0';
    }
    if (donutSegOtp) {
      donutSegOtp.style.strokeDasharray = `${otpLen} ${DONUT_CIRCUMFERENCE}`;
      donutSegOtp.style.strokeDashoffset = `-${allowLen}`;
    }
    if (donutSegBlock) {
      donutSegBlock.style.strokeDasharray = `${blockLen} ${DONUT_CIRCUMFERENCE}`;
      donutSegBlock.style.strokeDashoffset = `-${allowLen + otpLen}`;
    }
  }

  /**
   * renderRiskAreaChart(logs)
   * Dynamically constructs a smooth SVG area curve across risk scores [0.0 - 1.0]
   * based on real log entries.
   */
  function renderRiskAreaChart(logs) {
    if (!riskAreaFill || !riskAreaLine) return;

    // Default curve if no data
    if (!logs || logs.length === 0) {
      const baseline = 'M0,135 Q150,130 250,132 T500,135';
      riskAreaLine.setAttribute('d', baseline);
      riskAreaFill.setAttribute('d', baseline + ' L500,140 L0,140 Z');
      return;
    }

    // Bin logs into 5 segments: [0-0.2), [0.2-0.4), [0.4-0.6), [0.6-0.8), [0.8-1.0]
    const bins = [0, 0, 0, 0, 0];
    for (const log of logs) {
      const score = Math.max(0, Math.min(1, Number(log.risk_score) || 0));
      const binIdx = Math.min(4, Math.floor(score * 5));
      bins[binIdx]++;
    }

    const maxCount = Math.max(1, ...bins);

    // Map bin frequencies to SVG coordinates (width=500, height=140)
    // Y range: 20 (high peak) to 130 (near bottom)
    const points = [
      { x: 0,   y: 130 - (bins[0] / maxCount) * 85 },
      { x: 125, y: 130 - (bins[1] / maxCount) * 95 },
      { x: 250, y: 130 - (bins[2] / maxCount) * 90 },
      { x: 375, y: 130 - (bins[3] / maxCount) * 95 },
      { x: 500, y: 130 - (bins[4] / maxCount) * 85 },
    ];

    // Build smooth cubic Bézier curve
    let d = `M ${points[0].x},${points[0].y}`;
    for (let i = 0; i < points.length - 1; i++) {
      const p0 = points[i];
      const p1 = points[i + 1];
      const midX = (p0.x + p1.x) / 2;
      d += ` C ${midX},${p0.y} ${midX},${p1.y} ${p1.x},${p1.y}`;
    }

    riskAreaLine.setAttribute('d', d);
    riskAreaFill.setAttribute('d', d + ' L500,140 L0,140 Z');
  }

  // ============================================================
  // Rendering — Logs Table
  // ============================================================

  function renderLogsTable(logs, newLogIds) {
    newLogIds = newLogIds || new Set();
    if (!logsBody) return;

    // Apply active filter
    const filtered = activeFilter === 'ALL'
      ? logs
      : logs.filter((log) => log.action_taken === activeFilter);

    if (filtered.length === 0) {
      logsBody.innerHTML = `<tr><td colspan="6" class="empty-state">` +
        (logsMap.size === 0
          ? 'No security events recorded yet. Trigger a login attempt to generate telemetry.'
          : `No security logs match the filter: <strong>${escapeHtml(activeFilter)}</strong>.`) +
        `</td></tr>`;
      return;
    }

    const fragment = document.createDocumentFragment();

    for (const log of filtered) {
      const tr = document.createElement('tr');
      tr.setAttribute('data-log-id', String(log.id));
      tr.style.cursor = 'pointer';

      if (newLogIds.has(log.id)) {
        tr.classList.add('sg-new');
      }

      const scoreNum = Number(log.risk_score) || 0;
      const scorePct = Math.min(100, Math.round(scoreNum * 100));
      const riskClass = getRiskClass(scoreNum);
      const actionClass = getActionBadgeClass(log.action_taken);

      tr.innerHTML =
        `<td><span class="action-badge ${actionClass}">${escapeHtml(log.action_taken)}</span></td>` +
        `<td>` +
          `<div class="risk-cell ${riskClass}">` +
            `<span>${scoreNum.toFixed(4)}</span>` +
            `<div class="risk-bar-mini"><div class="risk-bar-mini-fill" style="width:${scorePct}%;"></div></div>` +
          `</div>` +
        `</td>` +
        `<td>` +
          `<span class="session-mono" title="${escapeHtml(log.session_id || '')}">` +
            `${escapeHtml(truncateSessionId(log.session_id))}` +
          `</span>` +
        `</td>` +
        `<td style="font-weight:600;">${escapeHtml(log.username_attempted || 'anonymous')}</td>` +
        `<td><span class="reason-text" title="${escapeHtml(log.reason || '')}">${escapeHtml(log.reason || '—')}</span></td>` +
        `<td><span class="timestamp">${escapeHtml(formatTimestamp(log.timestamp))}</span></td>`;

      // Row-click opens detail drawer
      tr.addEventListener('click', () => openDrawer(log));

      fragment.appendChild(tr);
    }

    logsBody.innerHTML = '';
    logsBody.appendChild(fragment);

    if (typeof lucide !== 'undefined') lucide.createIcons();
  }

  // ============================================================
  // Log State Update & Deduplication
  // ============================================================

  function updateLogs(data) {
    const incoming = data && Array.isArray(data.logs) ? data.logs : [];
    const previousIds = new Set(logsMap.keys());

    // Merge by unique id
    for (const log of incoming) {
      if (log && log.id !== undefined && log.id !== null) {
        logsMap.set(log.id, log);
      }
    }

    if (logsMap.size === 0) {
      if (renderedLogIds.length !== 0 || !logsBody.querySelector('.empty-state')) {
        renderedLogIds = [];
        clearSkeletonRows();
        renderLogsTable([]);
        renderRiskAreaChart([]);
      }
      return;
    }

    // Sort descending by timestamp (newest log first)
    const sortedLogs = Array.from(logsMap.values()).sort((a, b) => {
      const tA = new Date(a.timestamp).getTime();
      const tB = new Date(b.timestamp).getTime();
      if (tB !== tA) return tB - tA;
      return String(b.id).localeCompare(String(a.id));
    });

    const displayLogs = sortedLogs.slice(0, 50);

    // Prune memory if cache exceeds 100
    if (logsMap.size > 100) {
      const keepIds = new Set(displayLogs.map((l) => l.id));
      for (const id of logsMap.keys()) {
        if (!keepIds.has(id)) logsMap.delete(id);
      }
    }

    // Update Risk Score Area Chart
    renderRiskAreaChart(displayLogs);

    // Check if table order/contents changed to avoid unnecessary DOM rebuilding
    const newIds = displayLogs.map((l) => l.id);
    const isIdentical =
      newIds.length === renderedLogIds.length &&
      newIds.every((id, i) => id === renderedLogIds[i]);

    if (!isIdentical) {
      let newLogIds = new Set();
      if (hasLoadedInitialData) {
        for (const id of newIds) {
          if (!previousIds.has(id)) newLogIds.add(id);
        }
      }

      renderedLogIds = newIds;
      clearSkeletonRows();
      renderLogsTable(displayLogs, newLogIds);
    } else {
      clearSkeletonRows();
    }
  }

  // ============================================================
  // Event Detail Drawer
  // ============================================================

  function openDrawer(log) {
    if (!detailDrawer || !drawerBackdrop || !log) return;
    selectedLog = log;

    const sessionId = log.session_id || '';
    const scoreNum = Number(log.risk_score) || 0;
    const riskClass = getRiskClass(scoreNum);
    const actionClass = getActionBadgeClass(log.action_taken);

    if (drawerBody) {
      drawerBody.innerHTML =
        `<div class="drawer-field">` +
          `<span class="drawer-label">Security Decision</span>` +
          `<div><span class="action-badge ${actionClass}">${escapeHtml(log.action_taken)}</span></div>` +
        `</div>` +

        `<div class="drawer-field">` +
          `<span class="drawer-label">Behavioral Risk Score</span>` +
          `<div class="drawer-value ${riskClass}" style="font-weight:700; font-size:16px;">${scoreNum.toFixed(4)}</div>` +
        `</div>` +

        `<div class="drawer-field">` +
          `<span class="drawer-label">Session Identifier</span>` +
          `<div style="display:flex; align-items:center; gap:8px;">` +
            `<span class="session-mono" style="word-break:break-all;">${escapeHtml(sessionId || '—')}</span>` +
            (sessionId
              ? `<button id="copyDrawerSessionBtn" class="btn-icon-copy" title="Copy Session ID" aria-label="Copy Session ID">` +
                  `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>` +
                `</button>`
              : '') +
          `</div>` +
        `</div>` +

        `<div class="drawer-field">` +
          `<span class="drawer-label">Username Attempted</span>` +
          `<div class="drawer-value">${escapeHtml(log.username_attempted || 'anonymous')}</div>` +
        `</div>` +

        `<div class="drawer-field">` +
          `<span class="drawer-label">Evaluation Reason</span>` +
          `<div class="drawer-value">${escapeHtml(log.reason || '—')}</div>` +
        `</div>` +

        `<div class="drawer-field">` +
          `<span class="drawer-label">Audit Timestamp</span>` +
          `<div class="drawer-value">${escapeHtml(formatTimestamp(log.timestamp))}</div>` +
        `</div>`;

      // Copy session button
      const copyBtn = drawerBody.querySelector('#copyDrawerSessionBtn');
      if (copyBtn && sessionId) {
        copyBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          navigator.clipboard.writeText(sessionId).then(() => {
            showToast('Session ID copied to clipboard', 'success');
          }).catch(() => {
            showToast('Unable to copy session ID', 'error');
          });
        });
      }
    }

    detailDrawer.classList.add('open');
    drawerBackdrop.classList.add('open');
    document.body.style.overflow = 'hidden';

    if (typeof lucide !== 'undefined') lucide.createIcons();
  }

  function closeDrawer() {
    if (!detailDrawer || !drawerBackdrop) return;
    detailDrawer.classList.remove('open');
    drawerBackdrop.classList.remove('open');
    document.body.style.overflow = '';
    selectedLog = null;
  }

  // ============================================================
  // Polling Cycle
  // ============================================================

  async function pollCycle() {
    if (isCycleInProgress) return;
    isCycleInProgress = true;

    try {
      const [statsResult, logsResult] = await Promise.allSettled([
        fetchStats(),
        fetchLogs(),
      ]);

      const statsFulfilled = statsResult.status === 'fulfilled';
      const logsFulfilled  = logsResult.status  === 'fulfilled';

      if (statsFulfilled) {
        renderStats(statsResult.value);
      } else {
        console.warn('[SentinelGuard] Stats poll error:', statsResult.reason);
      }

      if (logsFulfilled) {
        updateLogs(logsResult.value);
      } else {
        console.warn('[SentinelGuard] Logs poll error:', logsResult.reason);
      }

      const anySuccess = statsFulfilled || logsFulfilled;

      if (anySuccess) {
        hasLoadedInitialData = true;
        setLiveStatus(true);
        if (lastUpdated) {
          lastUpdated.textContent = formatTimeHHMMSS(new Date());
        }
      } else {
        setLiveStatus(false);
        if (!hasLoadedInitialData && logsMap.size === 0) {
          clearSkeletonRows();
          if (logsBody) {
            logsBody.innerHTML =
              `<tr><td colspan="6" class="empty-state">` +
              `Cannot connect to backend at ${escapeHtml(BACKEND_URL)}. Reconnecting automatically…` +
              `</td></tr>`;
          }
        }
      }
    } catch (err) {
      console.error('[SentinelGuard] Polling loop error:', err);
      setLiveStatus(false);
    } finally {
      isCycleInProgress = false;
    }
  }

  function startPolling() {
    if (pollIntervalId !== null) return;
    pollIntervalId = setInterval(pollCycle, POLL_INTERVAL_MS);
  }

  function stopPolling() {
    if (pollIntervalId !== null) {
      clearInterval(pollIntervalId);
      pollIntervalId = null;
    }
  }

  // ============================================================
  // Filter Button State
  // ============================================================

  function setActiveFilter(filter) {
    activeFilter = filter;

    const btnMap = {
      ALL:   filterAll,
      ALLOW: filterAllow,
      OTP:   filterOtp,
      BLOCK: filterBlock,
    };

    for (const [key, btn] of Object.entries(btnMap)) {
      if (!btn) continue;
      if (key === filter) {
        btn.classList.add('active');
        btn.setAttribute('aria-selected', 'true');
      } else {
        btn.classList.remove('active');
        btn.setAttribute('aria-selected', 'false');
      }
    }

    const sortedLogs = Array.from(logsMap.values()).sort((a, b) => {
      const tA = new Date(a.timestamp).getTime();
      const tB = new Date(b.timestamp).getTime();
      if (tB !== tA) return tB - tA;
      return String(b.id).localeCompare(String(a.id));
    }).slice(0, 50);

    renderLogsTable(sortedLogs, new Set());
  }

  // ============================================================
  // Event Listeners & Setup
  // ============================================================

  if (filterAll)   filterAll.addEventListener('click',   () => setActiveFilter('ALL'));
  if (filterAllow) filterAllow.addEventListener('click', () => setActiveFilter('ALLOW'));
  if (filterOtp)   filterOtp.addEventListener('click',   () => setActiveFilter('OTP'));
  if (filterBlock) filterBlock.addEventListener('click', () => setActiveFilter('BLOCK'));

  if (drawerClose)    drawerClose.addEventListener('click', closeDrawer);
  if (drawerBackdrop) drawerBackdrop.addEventListener('click', closeDrawer);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeDrawer();
  });

  if (refreshBtn) {
    refreshBtn.addEventListener('click', async () => {
      refreshBtn.disabled = true;
      refreshBtn.classList.add('rotating');

      let waited = 0;
      while (isCycleInProgress && waited < 2000) {
        await new Promise((r) => setTimeout(r, 100));
        waited += 100;
      }

      await pollCycle();

      refreshBtn.disabled = false;
      refreshBtn.classList.remove('rotating');
    });
  }

  window.addEventListener('beforeunload', stopPolling);
  window.addEventListener('unload', stopPolling);

  // ============================================================
  // Initialization
  // ============================================================

  (function init() {
    showSkeletonRows();
    renderRiskAreaChart([]);

    if (statusDot)       statusDot.className  = 'live-dot';
    if (statusText)      statusText.textContent = 'CONNECTING';
    if (sidebarStatusDot)  sidebarStatusDot.className  = 'sidebar-status-dot';
    if (sidebarStatusText) sidebarStatusText.textContent = 'Connecting…';

    if (filterAll) filterAll.classList.add('active');

    pollCycle().then(() => {
      startPolling();
    });
  })();

})();
