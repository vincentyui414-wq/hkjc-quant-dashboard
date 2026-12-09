/**
 * HKJC Quant Dashboard PWA — AI-Fed Zero-Typing Application Controller (v1.1)
 */
(function () {
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  let slateData = null;
  let activeRaceIdx = 0;
  let activeMatchIdx = 0;

  let racingState = RacingEngine.defaultRacingState();
  let footballState = FootballEngine.defaultFootballState();

  let deferredInstallPrompt = null;
  let notifiedRacingT15 = false;
  let notifiedFootballT30 = false;

  /* ========================================================================
     Utilities & Toast
     ======================================================================== */
  let toastTimer = null;
  function showToast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function getHktNow() {
    const now = new Date();
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Hong_Kong',
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    }).formatToParts(now);
    const get = (t) => Number(parts.find((p) => p.type === t)?.value || 0);
    return { h: get('hour'), m: get('minute'), s: get('second') };
  }

  function secondsUntilHktTime(hhmm) {
    if (!hhmm || !hhmm.includes(':')) return null;
    const [th, tm] = hhmm.split(':').map(Number);
    const now = getHktNow();
    const nowSec = now.h * 3600 + now.m * 60 + now.s;
    let targetSec = th * 3600 + tm * 60;
    let diff = targetSec - nowSec;
    if (diff < -6 * 3600) diff += 24 * 3600;
    return diff;
  }

  function formatCountdown(sec) {
    if (sec === null) return '--:--';
    const neg = sec < 0;
    const abs = Math.abs(sec);
    const h = Math.floor(abs / 3600);
    const m = Math.floor((abs % 3600) / 60);
    const s = abs % 60;
    const mm = String(m).padStart(2, '0');
    const ss = String(s).padStart(2, '0');
    const prefix = neg ? '+' : 'T-';
    return h > 0 ? `${prefix}${h}:${mm}:${ss}` : `${prefix}${mm}:${ss}`;
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      showToast('已複製注單文字，可直接貼上或核對');
    } catch {
      showToast('無法自動複製，請手動選取文字');
    }
  }

  /* ========================================================================
     AI Cloud Slate Sync (data/today.json)
     ======================================================================== */
  async function syncFromCloud(showFeedback = false) {
    try {
      const res = await fetch(`./data/today.json?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      slateData = data;

      // Update banners
      $('#r-meeting-title').textContent = data.racingMeeting?.title || 'AI 賽馬賽日';
      $('#r-meeting-note').textContent = data.racingMeeting?.note || '';
      $('#r-sample-badge').style.display = data.isSample ? 'inline-flex' : 'none';
      $('#r-live-badge').style.display = data.isSample ? 'none' : 'inline-flex';

      $('#f-slate-title').textContent = data.footballSlate?.title || 'AI 歐足精選賽程';
      $('#f-slate-note').textContent = data.footballSlate?.note || '';
      $('#f-sample-badge').style.display = data.isSample ? 'inline-flex' : 'none';
      $('#f-live-badge').style.display = data.isSample ? 'none' : 'inline-flex';

      if (Array.isArray(data.races) && data.races.length > 0) {
        // Default to the main target race if available (e.g. R7 or first non-skip)
        const mainIdx = data.races.findIndex((r) => (r.tag || '').includes('主戰場'));
        activeRaceIdx = mainIdx >= 0 ? mainIdx : 0;
        selectRace(activeRaceIdx);
      }

      if (Array.isArray(data.matches) && data.matches.length > 0) {
        activeMatchIdx = 0;
        selectMatch(activeMatchIdx);
      }

      if (showFeedback) {
        showToast(data.isSample ? '已載入最新示範賽日（請在對話叫 AI 推送真實賽日）' : '✅ 已同步 AI 最新真實賽日數據！');
      }
    } catch {
      if (showFeedback) {
        showToast('同步失敗（離線中），使用本機快取資料');
      }
      renderRacing();
      renderFootball();
    }
  }

  function selectRace(idx) {
    if (!slateData?.races?.[idx]) return;
    activeRaceIdx = idx;
    racingState = JSON.parse(JSON.stringify(slateData.races[idx]));
    notifiedRacingT15 = false;
    syncRacingInputsFromState();
    renderRacePills();
    renderRacing();
    tickClocks();
  }

  function selectMatch(idx) {
    if (!slateData?.matches?.[idx]) return;
    activeMatchIdx = idx;
    footballState = JSON.parse(JSON.stringify(slateData.matches[idx]));
    notifiedFootballT30 = false;
    syncFootballInputsFromState();
    renderMatchPills();
    renderFootball();
    tickClocks();
  }

  function renderRacePills() {
    const bar = $('#racing-pill-bar');
    if (!slateData?.races?.length) {
      bar.innerHTML = '';
      return;
    }
    bar.innerHTML = slateData.races.map((race, idx) => {
      const preview = RacingEngine.analyzeRace(race);
      const isSkip = preview.isSkipRace;
      const isActive = idx === activeRaceIdx;
      const statusIcon = isSkip ? '⛔' : race.tag?.includes('主戰場') ? '🔥' : '✅';
      return `
        <button type="button" class="slate-pill ${isActive ? 'active' : ''} ${isSkip ? 'is-skip' : ''}" data-race-idx="${idx}">
          <div class="slate-pill-top">
            <span>${escapeHtml(race.shortLabel || race.id)}</span>
            <span>${statusIcon}</span>
          </div>
          <div class="slate-pill-sub">
            <span class="mono">${escapeHtml(race.postTime || '--:--')}</span>
            <span>${escapeHtml(race.tag || (isSkip ? 'SKIP' : '可買'))}</span>
          </div>
        </button>
      `;
    }).join('');
  }

  function renderMatchPills() {
    const bar = $('#football-pill-bar');
    if (!slateData?.matches?.length) {
      bar.innerHTML = '';
      return;
    }
    bar.innerHTML = slateData.matches.map((m, idx) => {
      const preview = FootballEngine.analyzeFootball(m);
      const isActive = idx === activeMatchIdx;
      const icon = preview.verdictCode === 'CONFIRMED' ? '✅' : preview.verdictCode === 'WATCH' ? '⏳' : '⛔';
      return `
        <button type="button" class="slate-pill ${isActive ? 'active' : ''}" data-match-idx="${idx}">
          <div class="slate-pill-top">
            <span>${escapeHtml(m.shortLabel || m.league)}</span>
            <span>${icon}</span>
          </div>
          <div class="slate-pill-sub">
            <span>${escapeHtml(m.matchTitle)}</span>
          </div>
        </button>
      `;
    }).join('');
  }

  /* ========================================================================
     Navigation, Theme, PWA Install & Offline Indicator
     ======================================================================== */
  function switchTab(tab) {
    $$('.view-panel').forEach((p) => p.classList.toggle('active', p.id === `view-${tab}`));
    $$('[data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    if (tab === 'journal') renderJournal();
    if (window.location.hash !== '#' + tab) {
      history.replaceState(null, '', '#' + tab);
    }
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    $('#btn-theme').textContent = theme === 'dark' ? '日間' : '夜間';
    QuantStorage.setTheme(theme);
  }

  function initPWA() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      $('#btn-install').style.display = 'inline-flex';
    });

    $('#btn-install').addEventListener('click', async () => {
      if (!deferredInstallPrompt) return;
      deferredInstallPrompt.prompt();
      const { outcome } = await deferredInstallPrompt.userChoice;
      if (outcome === 'accepted') {
        showToast('已開始安裝 HKJC Quant PWA');
        $('#btn-install').style.display = 'none';
      }
      deferredInstallPrompt = null;
    });

    const updateOnline = () => {
      $('#offline-banner').classList.toggle('visible', !navigator.onLine);
    };
    window.addEventListener('online', updateOnline);
    window.addEventListener('offline', updateOnline);
    updateOnline();
  }

  function initNotifications() {
    const btn = $('#btn-notify');
    const syncLabel = () => {
      if (!('Notification' in window)) {
        btn.style.display = 'none';
        return;
      }
      btn.textContent = Notification.permission === 'granted' ? '提醒開' : '提醒';
    };
    syncLabel();
    btn.addEventListener('click', async () => {
      if (!('Notification' in window)) return;
      const perm = await Notification.requestPermission();
      syncLabel();
      showToast(perm === 'granted' ? '已啟用 T-15 / T-30 到時通知' : '未授權系統通知');
    });
  }

  function sendNotification(title, body) {
    if ('Notification' in window && Notification.permission === 'granted') {
      try {
        new Notification(title, { body, icon: './assets/icon-192.png' });
      } catch {}
    }
    showToast(`${title}：${body}`);
  }

  /* ========================================================================
     Live HKT Clock & T-15 / T-30 Countdowns
     ======================================================================== */
  function tickClocks() {
    const now = getHktNow();
    $('#hkt-clock').textContent = `HKT ${String(now.h).padStart(2, '0')}:${String(now.m).padStart(2, '0')}:${String(now.s).padStart(2, '0')}`;

    const rSec = secondsUntilHktTime(racingState.postTime);
    const rEl = $('#racing-countdown');
    const rPhase = $('#racing-phase-badge');
    rEl.textContent = formatCountdown(rSec);
    $('#r-post-display').textContent = racingState.postTime || '--:--';
    if (rSec === null) {
      rPhase.className = 'badge badge-neutral';
      rPhase.textContent = '未設時間';
    } else if (rSec <= 0) {
      rPhase.className = 'badge badge-danger';
      rPhase.textContent = '已開閘';
      rEl.className = 'countdown-display num-neg';
    } else if (rSec <= 15 * 60) {
      rPhase.className = 'badge badge-pass';
      rPhase.textContent = '🔥 T-15 覆核窗口';
      rEl.className = 'countdown-display num-pos';
      if (!notifiedRacingT15 && rSec <= 15 * 60 && rSec > 14 * 60) {
        notifiedRacingT15 = true;
        sendNotification('賽馬 T-15 提醒', `${racingState.raceLabel} 距開跑不足 15 分鐘，請剔選 3 項確認！`);
      }
    } else if (rSec <= 30 * 60) {
      rPhase.className = 'badge badge-warn';
      rPhase.textContent = 'T-30 備戰';
      rEl.className = 'countdown-display num-warn';
    } else {
      rPhase.className = 'badge badge-info';
      rPhase.textContent = '早盤階段';
      rEl.className = 'countdown-display';
    }

    const fSec = secondsUntilHktTime(footballState.kickoffTime);
    const fEl = $('#football-countdown');
    const fPhase = $('#football-phase-badge');
    fEl.textContent = formatCountdown(fSec);
    $('#f-kickoff-display').textContent = footballState.kickoffTime || '--:--';
    if (fSec === null) {
      fPhase.className = 'badge badge-neutral';
      fPhase.textContent = '未設時間';
    } else if (fSec <= 0) {
      fPhase.className = 'badge badge-danger';
      fPhase.textContent = '已開波 · 走地模式';
      fEl.className = 'countdown-display num-neg';
    } else if (fSec <= 30 * 60) {
      fPhase.className = 'badge badge-pass';
      fPhase.textContent = '🔥 T-30 鎖定窗口';
      fEl.className = 'countdown-display num-pos';
      if (!notifiedFootballT30 && fSec <= 30 * 60 && fSec > 29 * 60) {
        notifiedFootballT30 = true;
        sendNotification('歐足 T-30 提醒', `${footballState.matchTitle} 距開波不足 30 分鐘，請確認正選名單！`);
      }
    } else if (fSec <= 45 * 60) {
      fPhase.className = 'badge badge-warn';
      fPhase.textContent = '📋 T-45 正選公佈';
      fEl.className = 'countdown-display num-warn';
    } else {
      fPhase.className = 'badge badge-info';
      fPhase.textContent = '初盤觀察';
      fEl.className = 'countdown-display';
    }
  }

  /* ========================================================================
     RACING VIEW (Argon 5.9 · Zero-Typing Execution)
     ======================================================================== */
  function syncRacingInputsFromState() {
    $('#r-label').value = racingState.raceLabel || '';
    $('#r-post-time').value = racingState.postTime || '';
    $('#r-venue').value = racingState.venue || 'ST_TURF';
    $('#r-course').value = racingState.course || 'C+3';
    $('#r-distance').value = String(racingState.distance || 1400);
    $('#r-going').value = racingState.going || 'G';
    $('#r-class').value = racingState.raceClass || 'C3';
    $('#r-debutants').value = racingState.debutants ?? 0;
    $('#r-outside-sweep').checked = !!racingState.outsideSweepConfirmed;
    $('#r-wet-qrate').checked = !!racingState.wetOutsideQRateHit;
    $('#r-gate-tactics').checked = !!racingState.gateTacticsPass;
    $('#r-gate-green').checked = !!racingState.gateGreenBoxChecked;
    $('#r-gate-bias').checked = !!racingState.gateTrackBiasPass;
  }

  function renderRacing() {
    // Sync back to active slate slot in memory so switching tabs keeps T-15 checks
    if (slateData?.races?.[activeRaceIdx]) {
      slateData.races[activeRaceIdx] = JSON.parse(JSON.stringify(racingState));
    }
    const res = RacingEngine.analyzeRace(racingState);

    $('#racing-leaders-badge').textContent = `天然領放 ${res.naturalLeaders} 匹${res.naturalLeaders <= 1 ? '（單騎偷襲）' : res.naturalLeaders >= 4 ? '（快步速互燒）' : ''}`;

    const vBadge = $('#racing-verdict-badge');
    if (res.verdictCode === 'SKIP') {
      vBadge.className = 'badge badge-danger';
      vBadge.textContent = '⛔ SKIP 唔好買';
    } else if (res.verdictCode === 'GO') {
      vBadge.className = 'badge badge-pass';
      vBadge.textContent = '✅ 確認可落注';
    } else {
      vBadge.className = 'badge badge-warn';
      vBadge.textContent = '⏳ 等 T-15 剔 3 格';
    }
    $('#racing-verdict-title').textContent = `${racingState.raceLabel} — ${res.verdictTitle}`;
    $('#racing-verdict-desc').textContent = res.verdictDesc;

    const aiBox = $('#racing-ai-summary');
    if (racingState.aiSummary) {
      aiBox.style.display = 'block';
      aiBox.innerHTML = `<strong>AI 賽前摘要：</strong>${escapeHtml(racingState.aiSummary)}`;
    } else {
      aiBox.style.display = 'none';
    }

    $('#r-kpi-top1').textContent = `${(res.top1 * 100).toFixed(1)}%`;
    $('#r-kpi-top1').className = `kpi-value ${res.top1 < 0.20 ? 'num-neg' : 'num-pos'}`;
    $('#r-kpi-red').textContent = String(res.redCards.length);
    $('#r-kpi-red').className = `kpi-value ${res.redCards.length > 0 ? 'num-neg' : ''}`;
    $('#r-kpi-sniper').textContent = String(res.snipers.length);
    $('#r-kpi-sniper').className = `kpi-value ${res.snipers.length > 0 ? 'num-warn' : ''}`;
    $('#r-kpi-vig').textContent = `${res.overroundPct.toFixed(1)}%`;

    const gateCount = [racingState.gateTacticsPass, racingState.gateGreenBoxChecked, racingState.gateTrackBiasPass].filter(Boolean).length;
    $('#r-gate-progress').textContent = `${gateCount} / 3`;
    $('#r-gate-progress').className = `badge mono ${gateCount === 3 ? 'badge-pass' : 'badge-neutral'}`;

    const biasEl = $('#racing-bias-readout');
    biasEl.className = `bias-readout ${res.bias.isFlip ? 'is-flip' : ''}`;
    biasEl.innerHTML = `<strong>本場跑道偏差：</strong><ul>${res.bias.notes.map((n) => `<li>${escapeHtml(n)}</li>`).join('')}</ul>`;

    // Quick Zero-Typing Horse Cards
    const quickEl = $('#racing-quick-horses');
    quickEl.innerHTML = res.evaluated.map((r, idx) => {
      const isCore = r === res.core1 || r === res.core2;
      const cardCls = r.redCard ? 'is-red' : isCore ? 'is-core' : r.isLongshotSniper ? 'is-sniper' : '';
      const evPct = r.ev * 100;
      const badges = [];
      if (isCore) badges.push('<span class="badge badge-pass">雙核</span>');
      if (r.redCard) badges.push('<span class="badge badge-danger">🟥 紅牌踢走</span>');
      if (r.isLongshotSniper) badges.push('<span class="badge badge-warn">💣 爆冷伏兵</span>');
      if (r.wpGreen) badges.push('<span class="badge badge-pass">WP綠格</span>');
      if (r.tacticsChanged) badges.push('<span class="badge badge-danger">改留後</span>');

      return `
        <div class="quick-horse-card ${cardCls}" data-qidx="${idx}">
          <div class="quick-horse-head">
            <span>#${r.no} ${escapeHtml(r.name)}</span>
            <span class="mono">${r.odds}倍</span>
          </div>
          <div class="quick-horse-meta mono">
            <span>${r.draw}檔 · ${r.weight}磅${r.claim ? `(-${r.claim})` : ''}</span>
            <span class="${evPct >= 0 ? 'num-pos' : 'num-neg'}">EV ${evPct >= 0 ? '+' : ''}${evPct.toFixed(0)}%</span>
          </div>
          <div class="tag-row">${badges.join('') || '<span class="badge badge-neutral">配腳</span>'}</div>
          <div class="tag-row" style="margin-top:2px;">
            <button type="button" class="mini-toggle ${r.wpGreen ? 'active-green' : ''}" data-qtoggle="wpGreen">臨場 WP 綠格</button>
            <button type="button" class="mini-toggle ${r.tacticsChanged ? 'active-red' : ''}" data-qtoggle="tacticsChanged">臨時改留後</button>
          </div>
        </div>
      `;
    }).join('');

    // Advanced manual table
    const tbody = $('#racing-runners-tbody');
    tbody.innerHTML = res.evaluated.map((r, idx) => {
      const evPct = r.ev * 100;
      const edgePct = r.pureEdge * 100;
      const statusBadges = [];
      if (r.redCard) statusBadges.push(`<span class="badge badge-danger">🟥 紅牌</span>`);
      if (r.isLongshotSniper) statusBadges.push(`<span class="badge badge-warn">💣 伏兵</span>`);
      if (r === res.core1 || r === res.core2) statusBadges.push(`<span class="badge badge-pass">雙核</span>`);
      if (!statusBadges.length) statusBadges.push(`<span class="badge badge-neutral">配腳</span>`);

      return `
        <tr data-idx="${idx}">
          <td>
            <div style="display:flex; gap:4px; align-items:center;">
              <input type="number" class="cell-input" style="width:46px;" data-field="no" value="${r.no}" min="1" max="14" />
              <input type="text" class="cell-input-wide" data-field="name" value="${escapeHtml(r.name)}" />
            </div>
          </td>
          <td><input type="number" class="cell-input" style="width:48px;" data-field="draw" value="${r.draw}" min="1" max="14" /></td>
          <td>
            <div style="display:flex; gap:4px;">
              <input type="number" class="cell-input" style="width:54px;" data-field="weight" value="${r.weight}" />
              <input type="number" class="cell-input" style="width:44px;" data-field="claim" value="${r.claim}" />
            </div>
          </td>
          <td>
            <select class="cell-input" style="width:72px;" data-field="style">
              <option value="lead" ${r.style === 'lead' ? 'selected' : ''}>領放</option>
              <option value="front" ${r.style === 'front' ? 'selected' : ''}>前置</option>
              <option value="mid" ${r.style === 'mid' ? 'selected' : ''}>居中</option>
              <option value="back" ${r.style === 'back' ? 'selected' : ''}>後上</option>
            </select>
          </td>
          <td><input type="number" class="cell-input" step="0.1" min="1.1" data-field="odds" value="${r.odds}" /></td>
          <td>
            <div style="display:flex; gap:4px;">
              <input type="number" class="cell-input" style="width:58px;" step="0.5" data-field="pModel" value="${(r.pModel * 100).toFixed(1)}" />
              <input type="number" class="cell-input" style="width:58px;" step="0.5" data-field="pPlace" value="${(r.pPlace * 100).toFixed(1)}" />
            </div>
          </td>
          <td class="mono">${(r.pDevig * 100).toFixed(1)}% / ${r.fairOdds < 200 ? r.fairOdds.toFixed(1) + 'x' : '--'}</td>
          <td class="mono">
            <span class="${edgePct >= 0 ? 'num-pos' : 'num-neg'}">${edgePct >= 0 ? '+' : ''}${edgePct.toFixed(1)}%</span> /
            <span class="${evPct >= 0 ? 'num-pos' : 'num-neg'}">${evPct >= 0 ? '+' : ''}${evPct.toFixed(1)}%</span>
          </td>
          <td>
            <div class="tag-row">
              <button type="button" class="mini-toggle ${r.lastWinAdd5 ? 'active-red' : ''}" data-toggle="lastWinAdd5">勝加5磅</button>
              <button type="button" class="mini-toggle ${r.firstTry ? 'active-red' : ''}" data-toggle="firstTry">初程/升班</button>
              <button type="button" class="mini-toggle ${r.maskedForm ? 'active' : ''}" data-toggle="maskedForm">假爛績</button>
              <button type="button" class="mini-toggle ${r.gearTrigger ? 'active' : ''}" data-toggle="gearTrigger">配備/試閘</button>
              <button type="button" class="mini-toggle ${r.wpGreen ? 'active-green' : ''}" data-toggle="wpGreen">WP綠格</button>
            </div>
          </td>
          <td><div class="tag-row">${statusBadges.join('')}</div></td>
          <td><button type="button" class="btn btn-sm" data-remove="${idx}">×</button></td>
        </tr>
      `;
    }).join('');

    // STEP 3: HK$200 Ticket Cards
    const plansEl = $('#racing-plans-container');
    if (res.isSkipRace) {
      plansEl.innerHTML = `
        <div class="plan-card" style="grid-column: 1 / -1; border-color: rgba(239,68,68,0.4);">
          <div class="plan-header">
            <span class="plan-title num-neg">⛔ SKIP 觀望場 — 今場唔好落注</span>
            <span class="badge badge-danger">嚴禁主力注碼</span>
          </div>
          <div style="font-size:0.85rem; color:var(--text-secondary);">觸發原因：${escapeHtml(res.skipReasons.join('；'))}。請點上方場次條切換去下一場強場。</div>
        </div>
      `;
    } else {
      const fmtHorse = (h) => (h ? `#${h.no} ${escapeHtml(h.name)} (${h.odds}x)` : '--');
      const boxStr = res.boxQP3.map((h) => `#${h.no} ${escapeHtml(h.name)}`).join(' / ') || '--';
      const trioStr = res.trio4.map((h) => `#${h.no} ${escapeHtml(h.name)}${h.isLongshotSniper ? '💣' : ''}`).join(' / ') || '--';

      plansEl.innerHTML = `
        <div class="plan-card">
          <div class="plan-header">
            <span class="plan-title">方案 B · 單場全殲雙核制（主戰場首選）</span>
            <span class="badge badge-pass mono">HK$200</span>
          </div>
          <div class="plan-row">
            <span>雙核分散獨贏（${fmtHorse(res.core1)} / ${fmtHorse(res.core2)}）</span>
            <span class="mono">$40 + $40 = $80</span>
          </div>
          <div class="plan-row">
            <span>3 駒 Box QP（${boxStr}）</span>
            <span class="mono">$20 × 3 = $60</span>
          </div>
          <div class="plan-row">
            <span>4 駒複式單 T（${trioStr}）</span>
            <span class="mono">$10 × 4 = $40</span>
          </div>
          <div class="plan-row">
            <span>雙核連贏 / 位置 Q 保險（#${res.core1?.no || '-'} × #${res.core2?.no || '-'}）</span>
            <span class="mono">$20</span>
          </div>
          <div class="plan-total">
            <span>方案 B 總本金</span>
            <span class="mono num-pos">HK$200</span>
          </div>
        </div>

        <div class="plan-card">
          <div class="plan-header">
            <span class="plan-title">方案 A · 跨時段雙錨穩健模式</span>
            <span class="badge badge-info mono">HK$200</span>
          </div>
          <div class="plan-row">
            <span>本場雙核分散獨贏（${fmtHorse(res.core1)} / ${fmtHorse(res.core2)}）</span>
            <span class="mono">$20 + $20 = $40</span>
          </div>
          <div class="plan-row">
            <span>本場 3 駒 Box QP（${boxStr}）</span>
            <span class="mono">$10 × 3 = $30</span>
          </div>
          <div class="plan-row">
            <span>另一黃金強場基礎防線（同結構）</span>
            <span class="mono">$70</span>
          </div>
          <div class="plan-row">
            <span>跨場 2×1 過關 4 組合（早段雙核 × 尾段雙核）</span>
            <span class="mono">$15 × 4 = $60</span>
          </div>
          <div class="plan-total">
            <span>方案 A 總本金</span>
            <span class="mono num-pos">HK$200</span>
          </div>
        </div>
      `;
    }
  }

  function bindRacingEvents() {
    $('#racing-pill-bar').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-race-idx]');
      if (btn) selectRace(Number(btn.dataset.raceIdx));
    });

    $('#racing-quick-horses').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-qtoggle]');
      if (!btn) return;
      const idx = Number(btn.closest('[data-qidx]').dataset.qidx);
      const key = btn.dataset.qtoggle;
      racingState.runners[idx][key] = !racingState.runners[idx][key];
      renderRacing();
      showToast(racingState.runners[idx][key]
        ? `已標記 #${racingState.runners[idx].no} ${racingState.runners[idx].name}，注單已自動更新`
        : `已取消 #${racingState.runners[idx].no} 標記`);
    });

    const mapField = (id, key, isNum = false, isCheck = false) => {
      const el = $(id);
      const evt = isCheck || el.tagName === 'SELECT' ? 'change' : 'input';
      el.addEventListener(evt, () => {
        racingState[key] = isCheck ? el.checked : isNum ? Number(el.value) : el.value;
        if (key === 'postTime') notifiedRacingT15 = false;
        renderRacing();
        renderRacePills();
        tickClocks();
      });
    };

    mapField('#r-label', 'raceLabel');
    mapField('#r-post-time', 'postTime');
    mapField('#r-venue', 'venue');
    mapField('#r-course', 'course');
    mapField('#r-distance', 'distance', true);
    mapField('#r-going', 'going');
    mapField('#r-class', 'raceClass');
    mapField('#r-debutants', 'debutants', true);
    mapField('#r-outside-sweep', 'outsideSweepConfirmed', false, true);
    mapField('#r-wet-qrate', 'wetOutsideQRateHit', false, true);
    mapField('#r-gate-tactics', 'gateTacticsPass', false, true);
    mapField('#r-gate-green', 'gateGreenBoxChecked', false, true);
    mapField('#r-gate-bias', 'gateTrackBiasPass', false, true);

    const tbody = $('#racing-runners-tbody');
    tbody.addEventListener('change', (e) => {
      const tr = e.target.closest('tr[data-idx]');
      if (!tr) return;
      const idx = Number(tr.dataset.idx);
      const field = e.target.dataset.field;
      if (!field) return;
      const numFields = ['no', 'draw', 'weight', 'claim', 'odds', 'pModel', 'pPlace'];
      racingState.runners[idx][field] = numFields.includes(field) ? Number(e.target.value) : e.target.value;
      renderRacing();
    });

    tbody.addEventListener('click', (e) => {
      const toggleBtn = e.target.closest('[data-toggle]');
      if (toggleBtn) {
        const idx = Number(toggleBtn.closest('tr[data-idx]').dataset.idx);
        const key = toggleBtn.dataset.toggle;
        racingState.runners[idx][key] = !racingState.runners[idx][key];
        renderRacing();
        return;
      }
      const remBtn = e.target.closest('[data-remove]');
      if (remBtn) {
        racingState.runners.splice(Number(remBtn.dataset.remove), 1);
        renderRacing();
      }
    });

    $('#btn-racing-add').addEventListener('click', () => {
      const nextNo = (racingState.runners.reduce((m, r) => Math.max(m, Number(r.no) || 0), 0) % 14) + 1;
      racingState.runners.push({
        no: nextNo, name: `馬匹 ${nextNo}`, draw: nextNo, weight: 120, claim: 0, odds: 15.0,
        pModel: 7.0, pPlace: 24.0, style: 'mid',
        lastWinAdd5: false, firstTry: false, starJockeyHoldUp: false,
        maskedForm: false, gearTrigger: false, nonStarJockey: false, wpGreen: false, tacticsChanged: false
      });
      renderRacing();
    });

    $('#btn-copy-racing').addEventListener('click', () => {
      const res = RacingEngine.analyzeRace(racingState);
      if (res.isSkipRace) {
        copyText(`${racingState.raceLabel}：⛔ SKIP 觀望場（不落注）`);
        return;
      }
      const txt = [
        `【${racingState.raceLabel} · Argon 5.9 方案 B HK$200】`,
        `獨贏：#${res.core1?.no} ${res.core1?.name} ($40) + #${res.core2?.no} ${res.core2?.name} ($40)`,
        `3駒 Box QP ($20x3=$60)：${res.boxQP3.map((h) => `#${h.no}${h.name}`).join(' / ')}`,
        `4駒複式單T ($10x4=$40)：${res.trio4.map((h) => `#${h.no}${h.name}`).join(' / ')}`,
        `雙核 Q/QP 保險 ($20)：#${res.core1?.no} x #${res.core2?.no}`
      ].join('\n');
      copyText(txt);
    });

    $('#btn-log-racing').addEventListener('click', () => {
      const res = RacingEngine.analyzeRace(racingState);
      const primary = res.core1;
      QuantStorage.addLog({
        domain: 'racing',
        title: racingState.raceLabel,
        selection: res.isSkipRace
          ? 'SKIP 觀望紀錄'
          : `雙核 #${res.core1?.no || '-'} ${res.core1?.name || ''} + #${res.core2?.no || '-'} ${res.core2?.name || ''}`,
        pool: res.isSkipRace ? 'SKIP' : '方案B HK$200',
        betOdds: primary?.odds || 0,
        modelProb: primary?.pModel || 0,
        stake: res.isSkipRace ? 0 : 200,
        verdict: res.verdictCode,
        notes: `${racingState.venue} ${racingState.course} ${racingState.distance}m`
      });
      showToast('已儲存至覆盤日誌');
    });
  }

  /* ========================================================================
     FOOTBALL VIEW (Argon 4.0 · Zero-Typing Execution)
     ======================================================================== */
  function syncFootballInputsFromState() {
    $('#f-league').value = footballState.league || 'EPL 英超';
    $('#f-match').value = footballState.matchTitle || '';
    $('#f-kickoff').value = footballState.kickoffTime || '';
    $('#f-pool').value = footballState.pool || 'HIL';
    $('#f-selection').value = footballState.selection || '';
    $('#f-odds').value = footballState.hkjcOdds || 1.85;
    $('#f-pmodel').value = footballState.pModel || 55;
    $('#f-psharp').value = footballState.pSharp || 53;
    $('#f-steam').value = footballState.steamDir || 'same';
    $('#f-bankroll').value = footballState.bankroll || 5000;

    $('#f-xi-gk').checked = !!footballState.xiGk;
    $('#f-xi-cb').checked = !!footballState.xiCb;
    $('#f-xi-dm6').checked = !!footballState.xiDm6;
    $('#f-xi-att').checked = !!footballState.xiAttacker;

    $('#f-sig-npxg').checked = !!footballState.sigNpxg;
    $('#f-sig-elo').checked = !!footballState.sigEloPoisson;
    $('#f-sig-tac').checked = !!footballState.sigTactical;
    $('#f-sig-fat').checked = !!footballState.sigFatigueMotiv;
    $('#f-sig-sharp').checked = !!footballState.sigSharp;
    $('#f-sig-trap').checked = !!footballState.sigZeroTrap;

    $('#f-trap-early').checked = !!footballState.trapEarlyAway;
    $('#f-trap-monday').checked = !!footballState.trapMondayLowBlock;
    $('#f-trap-euro').checked = !!footballState.trapEuroFatigue;
    $('#f-trap-cup').checked = !!footballState.trapCupRotation;
    $('#f-trap-ref').checked = !!footballState.trapStrictRef;

    $('#f-dnb-h').value = footballState.dnbHomeOdds || 1.75;
    $('#f-dnb-d').value = footballState.dnbDrawOdds || 3.60;
    $('#f-dnb-stake').value = footballState.dnbTotalStake || 200;

    $('#f-hedge-pot').value = footballState.hedgePotentialPayout || 1000;
    $('#f-hedge-opp').value = footballState.hedgeLiveOppOdds || 2.20;
    $('#f-hedge-orig').value = footballState.hedgeOrigStake || 100;
  }

  function renderFootball() {
    if (slateData?.matches?.[activeMatchIdx]) {
      slateData.matches[activeMatchIdx] = JSON.parse(JSON.stringify(footballState));
    }
    const res = FootballEngine.analyzeFootball(footballState);

    $('#f-pool-badge').textContent = `${res.poolMeta.name}`;
    $('#f-sweetspot-badge').className = `badge mono ${res.inSweetSpot ? 'badge-pass' : 'badge-neutral'}`;
    $('#f-sweetspot-badge').textContent = res.inSweetSpot ? '✓ 1.60–2.50 黃金帶' : '非黃金賠率帶';
    $('#f-lag-badge').style.display = res.isLagArbitrage ? 'inline-flex' : 'none';

    const vBadge = $('#football-verdict-badge');
    if (res.verdictCode === 'CONFIRMED') {
      vBadge.className = 'badge badge-pass';
      vBadge.textContent = `✅ ${res.tier} 確認落注`;
    } else if (res.verdictCode === 'WATCH') {
      vBadge.className = 'badge badge-warn';
      vBadge.textContent = '⏳ 等 T-30 剔 4 格正選';
    } else {
      vBadge.className = 'badge badge-danger';
      vBadge.textContent = '⛔ 避開 / 唔好買';
    }
    $('#football-verdict-title').textContent = `${footballState.matchTitle} — ${res.verdictTitle}`;
    $('#football-verdict-desc').textContent = res.verdictDesc;

    const aiBox = $('#football-ai-summary');
    if (footballState.aiSummary) {
      aiBox.style.display = 'block';
      aiBox.innerHTML = `<strong>AI 賽前摘要：</strong>${escapeHtml(footballState.aiSummary)}`;
    } else {
      aiBox.style.display = 'none';
    }

    const alphaPct = res.pureEdge * 100;
    const evPct = res.ev * 100;
    $('#f-kpi-pick').textContent = `${footballState.selection} @${Number(footballState.hkjcOdds).toFixed(2)}`;
    $('#f-kpi-alpha').textContent = `${alphaPct >= 0 ? '+' : ''}${alphaPct.toFixed(1)}% / ${evPct >= 0 ? '+' : ''}${evPct.toFixed(1)}%`;
    $('#f-kpi-alpha').className = `kpi-value ${alphaPct >= 3.5 ? 'num-pos' : alphaPct < 0 ? 'num-neg' : 'num-warn'}`;
    $('#f-kpi-kelly').textContent = `${(res.quarterKelly * 100).toFixed(2)}%`;
    $('#f-kpi-stake').textContent = `$${res.recommendedStake}`;

    $('#f-xi-progress').textContent = `${res.xiCount} / 4`;
    $('#f-xi-progress').className = `badge mono ${res.xiCount === 4 ? 'badge-pass' : 'badge-warn'}`;
    $('#f-sig-progress').textContent = `${res.signalCount} / 6`;

    $('#football-gates-grid').innerHTML = `
      <div class="gate-card ${res.gate1Pass ? 'pass' : 'fail'}">
        <div class="gate-card-head">
          <span>閘門 1 · 安全邊際 α ≥ +3.5%</span>
          <span class="badge ${res.gate1Pass ? 'badge-pass' : 'badge-danger'}">${res.gate1Pass ? 'PASS' : 'FAIL'}</span>
        </div>
        <div class="gate-card-val">${alphaPct >= 0 ? '+' : ''}${alphaPct.toFixed(1)}%</div>
        <div class="gate-card-sub">模型 ${(res.pModelAdj * 100).toFixed(1)}% vs 馬會 ${(res.pRaw * 100).toFixed(1)}%（公平 ${res.fairOdds.toFixed(2)}）</div>
      </div>

      <div class="gate-card ${res.gate2Pass ? 'pass' : 'fail'}">
        <div class="gate-card-head">
          <span>閘門 2 · 聰明錢雙重共識</span>
          <span class="badge ${res.gate2Pass ? 'badge-pass' : 'badge-danger'}">${res.gate2Pass ? 'PASS' : 'FAIL'}</span>
        </div>
        <div class="gate-card-val">${(res.mispricingGap * 100 >= 0 ? '+' : '')}${(res.mispricingGap * 100).toFixed(1)}%</div>
        <div class="gate-card-sub">P_sharp ${Number(footballState.pSharp).toFixed(1)}% · ${footballState.steamDir === 'same' ? '同向落飛' : footballState.steamDir === 'flat' ? '穩定' : '逆向升水'}</div>
      </div>

      <div class="gate-card ${res.gate3Pass ? 'pass' : 'fail'}">
        <div class="gate-card-head">
          <span>閘門 3 · 六維訊號 ≥ 5/6</span>
          <span class="badge ${res.gate3Pass ? 'badge-pass' : 'badge-danger'}">${res.gate3Pass ? 'PASS' : 'FAIL'}</span>
        </div>
        <div class="gate-card-val">${res.signalCount} / 6</div>
        <div class="gate-card-sub">${res.traps.length ? `已觸發 ${res.traps.length} 項防伏警報` : '六維指標零正面衝突'}</div>
      </div>

      <div class="gate-card ${res.gate4Pass ? 'pass' : 'watch'}">
        <div class="gate-card-head">
          <span>閘門 4 · T-30 正選確認</span>
          <span class="badge ${res.gate4Pass ? 'badge-pass' : 'badge-warn'}">${res.gate4Pass ? 'CONFIRMED' : 'WATCH'}</span>
        </div>
        <div class="gate-card-val">${res.xiCount} / 4</div>
        <div class="gate-card-sub">${res.gate4Pass ? 'GK / CB / #6 / 攻擊核心已確認' : '點上方 STEP 2 剔選 4 格'}</div>
      </div>
    `;

    const trapsEl = $('#football-traps-readout');
    if (res.traps.length > 0) {
      trapsEl.style.display = 'block';
      trapsEl.className = 'bias-readout is-flip';
      trapsEl.innerHTML = `<strong>防伏警報（模型勝率折讓 -${(res.modelPenalty * 100).toFixed(1)}%）：</strong><ul>${res.traps.map((t) => `<li>${escapeHtml(t)}</li>`).join('')}</ul>`;
    } else {
      trapsEl.style.display = 'none';
    }

    $('#f-dnb-result').innerHTML = `主勝注 <span class="mono num-pos">$${res.dnb.homeStake}</span> ＋ 和局注 <span class="mono num-info">$${res.dnb.drawStake}</span> → 等效 DNB <span class="mono num-pos">${res.dnb.effectiveOdds.toFixed(2)}</span>`;
    const gpClass = res.hedge.guaranteedProfit >= 0 ? 'num-pos' : 'num-neg';
    $('#f-hedge-result').innerHTML = `對家對沖 <span class="mono num-warn">$${res.hedge.hedgeStake}</span> → 鎖定淨利 <span class="mono ${gpClass}">${res.hedge.guaranteedProfit >= 0 ? '+' : ''}$${res.hedge.guaranteedProfit.toFixed(0)}</span>`;
  }

  function bindFootballEvents() {
    $('#football-pill-bar').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-match-idx]');
      if (btn) selectMatch(Number(btn.dataset.matchIdx));
    });

    $('#btn-xi-all').addEventListener('click', () => {
      footballState.xiGk = true;
      footballState.xiCb = true;
      footballState.xiDm6 = true;
      footballState.xiAttacker = true;
      syncFootballInputsFromState();
      renderFootball();
      renderMatchPills();
      showToast('已一鍵確認 4/4 正選核心！');
    });

    const mapField = (id, key, isNum = false, isCheck = false) => {
      const el = $(id);
      const evt = isCheck || el.tagName === 'SELECT' ? 'change' : 'input';
      el.addEventListener(evt, () => {
        footballState[key] = isCheck ? el.checked : isNum ? Number(el.value) : el.value;
        if (key === 'kickoffTime') notifiedFootballT30 = false;
        renderFootball();
        renderMatchPills();
        tickClocks();
      });
    };

    mapField('#f-league', 'league');
    mapField('#f-match', 'matchTitle');
    mapField('#f-kickoff', 'kickoffTime');
    mapField('#f-pool', 'pool');
    mapField('#f-selection', 'selection');
    mapField('#f-odds', 'hkjcOdds', true);
    mapField('#f-pmodel', 'pModel', true);
    mapField('#f-psharp', 'pSharp', true);
    mapField('#f-steam', 'steamDir');
    mapField('#f-bankroll', 'bankroll', true);

    mapField('#f-xi-gk', 'xiGk', false, true);
    mapField('#f-xi-cb', 'xiCb', false, true);
    mapField('#f-xi-dm6', 'xiDm6', false, true);
    mapField('#f-xi-att', 'xiAttacker', false, true);

    mapField('#f-sig-npxg', 'sigNpxg', false, true);
    mapField('#f-sig-elo', 'sigEloPoisson', false, true);
    mapField('#f-sig-tac', 'sigTactical', false, true);
    mapField('#f-sig-fat', 'sigFatigueMotiv', false, true);
    mapField('#f-sig-sharp', 'sigSharp', false, true);
    mapField('#f-sig-trap', 'sigZeroTrap', false, true);

    mapField('#f-trap-early', 'trapEarlyAway', false, true);
    mapField('#f-trap-monday', 'trapMondayLowBlock', false, true);
    mapField('#f-trap-euro', 'trapEuroFatigue', false, true);
    mapField('#f-trap-cup', 'trapCupRotation', false, true);
    mapField('#f-trap-ref', 'trapStrictRef', false, true);

    mapField('#f-dnb-h', 'dnbHomeOdds', true);
    mapField('#f-dnb-d', 'dnbDrawOdds', true);
    mapField('#f-dnb-stake', 'dnbTotalStake', true);

    mapField('#f-hedge-pot', 'hedgePotentialPayout', true);
    mapField('#f-hedge-opp', 'hedgeLiveOppOdds', true);
    mapField('#f-hedge-orig', 'hedgeOrigStake', true);

    $('#btn-copy-football').addEventListener('click', () => {
      const res = FootballEngine.analyzeFootball(footballState);
      const txt = `【${footballState.league} · ${footballState.matchTitle}】\n彩池：${res.poolMeta.name}\n選項：${footballState.selection} @${Number(footballState.hkjcOdds).toFixed(2)}\n狀態：${res.verdictTitle}\n建議注碼：HK$${res.recommendedStake}（1/4 凱利 ${(res.quarterKelly * 100).toFixed(2)}%）`;
      copyText(txt);
    });

    $('#btn-log-football').addEventListener('click', () => {
      const res = FootballEngine.analyzeFootball(footballState);
      QuantStorage.addLog({
        domain: 'football',
        title: `${footballState.league} · ${footballState.matchTitle}`,
        selection: footballState.selection,
        pool: footballState.pool,
        betOdds: Number(footballState.hkjcOdds),
        modelProb: res.pModelAdj,
        stake: Math.max(res.poolMeta.minBet, res.recommendedStake || 0),
        verdict: res.tier,
        notes: `α=${(res.pureEdge * 100).toFixed(1)}% · XI ${res.xiCount}/4`
      });
      showToast('已儲存至覆盤日誌');
    });
  }

  /* ========================================================================
     JOURNAL & CLV / BRIER VIEW
     ======================================================================== */
  const ATTRIBUTIONS = {
    racing: [
      'Traffic/Interference (受困/意外)',
      'Pace Script Miss (步速誤判)',
      'Track Bias Miss (跑道偏差誤判)',
      'Rating Overfit (實力高估)'
    ],
    football: [
      'Variance / xG Unlucky (射術/門將波動)',
      'Red Card / Early Shock (紅牌/早段意外)',
      'Lineup / Rotation Miss (正選/輪換誤判)',
      'Model Parameter Bias (模型參數偏差)'
    ]
  };

  function renderJournal() {
    const logs = QuantStorage.getLogs();
    const m = QuantStorage.computeMetrics(logs);

    $('#j-kpi-settled').textContent = `${m.settledCount} / ${m.hitRate !== null ? m.hitRate.toFixed(1) + '%' : '--%'}`;
    $('#j-kpi-pnl').textContent = `${m.netPnL >= 0 ? '+' : ''}$${m.netPnL.toFixed(0)} (${m.roi >= 0 ? '+' : ''}${m.roi.toFixed(1)}%)`;
    $('#j-kpi-pnl').className = `kpi-value ${m.netPnL >= 0 ? 'num-pos' : 'num-neg'}`;
    $('#j-kpi-clv').textContent = m.avgClv !== null ? `${m.avgClv >= 0 ? '+' : ''}${m.avgClv.toFixed(2)}%` : '--%';
    $('#j-kpi-clv').className = `kpi-value ${m.avgClv !== null && m.avgClv >= 0 ? 'num-pos' : m.avgClv !== null ? 'num-neg' : ''}`;
    $('#j-kpi-brier').textContent = m.avgBrier !== null ? m.avgBrier.toFixed(4) : '--';

    const pct = Math.min(100, (m.settledCount / 30) * 100);
    $('#j-guard-bar').style.width = `${pct}%`;
    $('#j-guard-text').textContent = m.settledCount >= 30
      ? `${m.settledCount} / 30 場（✅ 已達統計門檻）`
      : `${m.settledCount} / 30 場（未達調參門檻）`;

    const listEl = $('#journal-list');
    if (!logs.length) {
      listEl.innerHTML = `<div class="empty-state">尚未有決策紀錄。落注時按「💾 記錄至覆盤」即可自動追蹤 CLV 與 ROI。</div>`;
      return;
    }

    listEl.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>時間 / 項目</th>
              <th>選項與彩池</th>
              <th>落注 / 終盤賠率</th>
              <th>注碼 / 派彩</th>
              <th>CLV / Brier</th>
              <th>結算與歸因</th>
            </tr>
          </thead>
          <tbody>
            ${logs.map((l) => {
              const dt = new Date(l.createdAt).toLocaleString('zh-HK', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
              const clv = l.closingOdds && l.betOdds > 1 ? ((l.betOdds / l.closingOdds - 1) * 100) : null;
              const brier = (l.status === 'win' || l.status === 'lose') && l.modelProb > 0
                ? Math.pow(l.modelProb - (l.status === 'win' ? 1 : 0), 2)
                : null;
              const badgeCls = l.status === 'win' ? 'badge-pass' : l.status === 'lose' ? 'badge-danger' : l.status === 'void' ? 'badge-neutral' : 'badge-warn';
              const attrs = ATTRIBUTIONS[l.domain] || ATTRIBUTIONS.football;

              return `
                <tr data-log-id="${l.id}">
                  <td>
                    <div><span class="badge ${l.domain === 'racing' ? 'badge-warn' : 'badge-info'}">${l.domain === 'racing' ? '賽馬' : '歐足'}</span> <span class="mono" style="font-size:0.74rem; color:var(--text-secondary);">${dt}</span></div>
                    <div style="font-weight:600; margin-top:4px;">${escapeHtml(l.title)}</div>
                  </td>
                  <td>
                    <div>${escapeHtml(l.selection)}</div>
                    <div style="font-size:0.75rem; color:var(--text-secondary);">${escapeHtml(l.pool)}</div>
                  </td>
                  <td class="mono">
                    <div>@${Number(l.betOdds).toFixed(2)}</div>
                    <input type="number" step="0.01" placeholder="終盤賠率" class="cell-input" data-j="closing" value="${l.closingOdds ?? ''}" style="margin-top:4px;" />
                  </td>
                  <td class="mono">
                    <div>注 $${l.stake}</div>
                    <input type="number" step="1" placeholder="派彩$" class="cell-input" data-j="payout" value="${l.payout ?? ''}" style="margin-top:4px;" />
                  </td>
                  <td class="mono">
                    <div class="${clv !== null ? (clv >= 0 ? 'num-pos' : 'num-neg') : ''}">CLV ${clv !== null ? (clv >= 0 ? '+' : '') + clv.toFixed(1) + '%' : '--'}</div>
                    <div style="font-size:0.75rem; color:var(--text-secondary);">Brier ${brier !== null ? brier.toFixed(3) : '--'}</div>
                  </td>
                  <td>
                    <div style="display:flex; flex-direction:column; gap:6px;">
                      <div class="btn-row">
                        <span class="badge ${badgeCls}">${l.status.toUpperCase()}</span>
                        <button type="button" class="btn btn-sm" data-settle="win">贏</button>
                        <button type="button" class="btn btn-sm" data-settle="lose">輸</button>
                        <button type="button" class="btn btn-sm" data-settle="void">走</button>
                        <button type="button" class="btn btn-sm" data-del-log="${l.id}">×</button>
                      </div>
                      <select data-j="attr" style="font-size:0.76rem; padding:4px 6px;">
                        <option value="">-- 輸盤歸因標籤 --</option>
                        ${attrs.map((a) => `<option value="${escapeHtml(a)}" ${l.attribution === a ? 'selected' : ''}>${escapeHtml(a)}</option>`).join('')}
                      </select>
                    </div>
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  function bindJournalEvents() {
    $('#journal-list').addEventListener('click', (e) => {
      const settleBtn = e.target.closest('[data-settle]');
      if (settleBtn) {
        const tr = settleBtn.closest('tr[data-log-id]');
        QuantStorage.settleLog(tr.dataset.logId, {
          status: settleBtn.dataset.settle,
          closingOdds: tr.querySelector('[data-j="closing"]').value,
          payout: tr.querySelector('[data-j="payout"]').value,
          attribution: tr.querySelector('[data-j="attr"]').value
        });
        renderJournal();
        showToast('已更新結算');
        return;
      }
      const delBtn = e.target.closest('[data-del-log]');
      if (delBtn) {
        QuantStorage.deleteLog(delBtn.dataset.delLog);
        renderJournal();
      }
    });

    $('#btn-export-json').addEventListener('click', () => {
      const blob = new Blob([QuantStorage.exportJSON()], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `hkjc-quant-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('已匯出 JSON 備份檔');
    });

    $('#input-import-json').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        QuantStorage.importJSON(await file.text());
        renderJournal();
        showToast('已匯入備份');
      } catch {
        showToast('JSON 格式錯誤');
      }
      e.target.value = '';
    });

    $('#btn-clear-logs').addEventListener('click', () => {
      if (!confirm('確定要清空所有覆盤紀錄？')) return;
      QuantStorage.clearAllLogs();
      renderJournal();
    });
  }

  /* ========================================================================
     Bootstrap
     ======================================================================== */
  function init() {
    applyTheme(QuantStorage.getTheme());
    $('#btn-theme').addEventListener('click', () => {
      applyTheme(QuantStorage.getTheme() === 'dark' ? 'light' : 'dark');
    });

    $$('[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    ['#btn-sync-cloud', '#btn-sync-racing', '#btn-sync-football'].forEach((id) => {
      const el = $(id);
      if (el) el.addEventListener('click', () => syncFromCloud(true));
    });

    const hash = window.location.hash.replace('#', '');
    if (['racing', 'football', 'journal'].includes(hash)) {
      switchTab(hash);
    }

    bindRacingEvents();
    bindFootballEvents();
    bindJournalEvents();
    renderJournal();

    initPWA();
    initNotifications();
    syncFromCloud(false);
    tickClocks();
    setInterval(tickClocks, 1000);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
