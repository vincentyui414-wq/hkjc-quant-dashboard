/**
 * HKJC Quant Dashboard PWA — Main Application Controller
 */
(function () {
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  let racingState = QuantStorage.loadDraft('RACING_DRAFT', null) || RacingEngine.defaultRacingState();
  let footballState = QuantStorage.loadDraft('FOOTBALL_DRAFT', null) || FootballEngine.defaultFootballState();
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
    // Format current time in Asia/Hong_Kong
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
    // Handle midnight wrap (e.g., 23:30 looking at 03:00 European football)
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
      btn.textContent = Notification.permission === 'granted' ? '提醒已開' : '開啟提醒';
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

    // Racing T-15 Countdown
    const rSec = secondsUntilHktTime(racingState.postTime);
    const rEl = $('#racing-countdown');
    const rPhase = $('#racing-phase-badge');
    rEl.textContent = formatCountdown(rSec);
    if (rSec === null) {
      rPhase.className = 'badge badge-neutral';
      rPhase.textContent = '請設定開跑時間';
    } else if (rSec <= 0) {
      rPhase.className = 'badge badge-danger';
      rPhase.textContent = '已開閘 / 賽後覆盤';
      rEl.className = 'countdown-display num-neg';
    } else if (rSec <= 15 * 60) {
      rPhase.className = 'badge badge-pass';
      rPhase.textContent = '🔥 T-15 黃金覆核窗口';
      rEl.className = 'countdown-display num-pos';
      if (!notifiedRacingT15 && rSec <= 15 * 60 && rSec > 14 * 60) {
        notifiedRacingT15 = true;
        sendNotification('賽馬 T-15 覆核提醒', `${racingState.raceLabel} 距離開跑不足 15 分鐘，請即檢查跑法申報與 WP 綠格！`);
      }
    } else if (rSec <= 30 * 60) {
      rPhase.className = 'badge badge-warn';
      rPhase.textContent = 'T-30 備戰掃描';
      rEl.className = 'countdown-display num-warn';
    } else {
      rPhase.className = 'badge badge-info';
      rPhase.textContent = '早盤模擬階段';
      rEl.className = 'countdown-display';
    }

    // Football T-30 / T-45 Countdown
    const fSec = secondsUntilHktTime(footballState.kickoffTime);
    const fEl = $('#football-countdown');
    const fPhase = $('#football-phase-badge');
    fEl.textContent = formatCountdown(fSec);
    if (fSec === null) {
      fPhase.className = 'badge badge-neutral';
      fPhase.textContent = '請設定開波時間';
    } else if (fSec <= 0) {
      fPhase.className = 'badge badge-danger';
      fPhase.textContent = '已開波 · 走地對沖模式';
      fEl.className = 'countdown-display num-neg';
    } else if (fSec <= 30 * 60) {
      fPhase.className = 'badge badge-pass';
      fPhase.textContent = '🔥 T-30 終極鎖定窗口';
      fEl.className = 'countdown-display num-pos';
      if (!notifiedFootballT30 && fSec <= 30 * 60 && fSec > 29 * 60) {
        notifiedFootballT30 = true;
        sendNotification('歐足 T-30 閘門提醒', `${footballState.matchTitle} 距開波不足 30 分鐘，請確認正選名單並鎖定注碼！`);
      }
    } else if (fSec <= 45 * 60) {
      fPhase.className = 'badge badge-warn';
      fPhase.textContent = '📋 T-45 正選名單公佈';
      fEl.className = 'countdown-display num-warn';
    } else {
      fPhase.className = 'badge badge-info';
      fPhase.textContent = '初盤觀察 (Pre-Lineup)';
      fEl.className = 'countdown-display';
    }
  }

  /* ========================================================================
     RACING VIEW (Argon 5.9)
     ======================================================================== */
  function syncRacingInputsFromState() {
    $('#r-label').value = racingState.raceLabel;
    $('#r-post-time').value = racingState.postTime;
    $('#r-venue').value = racingState.venue;
    $('#r-course').value = racingState.course;
    $('#r-distance').value = String(racingState.distance);
    $('#r-going').value = racingState.going;
    $('#r-class').value = racingState.raceClass;
    $('#r-debutants').value = racingState.debutants;
    $('#r-outside-sweep').checked = !!racingState.outsideSweepConfirmed;
    $('#r-wet-qrate').checked = !!racingState.wetOutsideQRateHit;
    $('#r-gate-tactics').checked = !!racingState.gateTacticsPass;
    $('#r-gate-green').checked = !!racingState.gateGreenBoxChecked;
    $('#r-gate-bias').checked = !!racingState.gateTrackBiasPass;
  }

  function renderRacing() {
    QuantStorage.saveDraft('RACING_DRAFT', racingState);
    const res = RacingEngine.analyzeRace(racingState);

    // Header badges & KPIs
    $('#racing-overround-badge').textContent = `抽水 Overround ${res.overroundPct >= 0 ? '+' : ''}${res.overroundPct.toFixed(1)}%`;
    $('#racing-leaders-badge').textContent = `天然領放 ${res.naturalLeaders} 匹${res.naturalLeaders <= 1 ? '（單騎偷襲）' : res.naturalLeaders >= 4 ? '（快步速互燒）' : ''}`;

    const vBadge = $('#racing-verdict-badge');
    if (res.verdictCode === 'SKIP') {
      vBadge.className = 'badge badge-danger';
      vBadge.textContent = '⛔ SKIP 觀望';
    } else if (res.verdictCode === 'GO') {
      vBadge.className = 'badge badge-pass';
      vBadge.textContent = '✅ 確認執行';
    } else {
      vBadge.className = 'badge badge-warn';
      vBadge.textContent = '⏳ 等待 T-15 覆核';
    }
    $('#racing-verdict-title').textContent = res.verdictTitle;
    $('#racing-verdict-desc').textContent = res.verdictDesc;

    $('#r-kpi-top1').textContent = `${(res.top1 * 100).toFixed(1)}%`;
    $('#r-kpi-top1').className = `kpi-value ${res.top1 < 0.20 ? 'num-neg' : 'num-pos'}`;
    $('#r-kpi-gap').textContent = `${(res.gap14 * 100).toFixed(1)}%`;
    $('#r-kpi-gap').className = `kpi-value ${res.gap14 < 0.025 ? 'num-neg' : 'num-pos'}`;
    $('#r-kpi-red').textContent = String(res.redCards.length);
    $('#r-kpi-red').className = `kpi-value ${res.redCards.length > 0 ? 'num-neg' : ''}`;
    $('#r-kpi-sniper').textContent = String(res.snipers.length);
    $('#r-kpi-sniper').className = `kpi-value ${res.snipers.length > 0 ? 'num-warn' : ''}`;

    const gateCount = [racingState.gateTacticsPass, racingState.gateGreenBoxChecked, racingState.gateTrackBiasPass].filter(Boolean).length;
    $('#r-gate-progress').textContent = `${gateCount} / 3`;
    $('#r-gate-progress').className = `badge mono ${gateCount === 3 ? 'badge-pass' : 'badge-neutral'}`;

    // Bias readout
    const biasEl = $('#racing-bias-readout');
    biasEl.className = `bias-readout ${res.bias.isFlip ? 'is-flip' : ''}`;
    biasEl.innerHTML = `<strong>當日跑道偏差生效規則：</strong><ul>${res.bias.notes.map((n) => `<li>${escapeHtml(n)}</li>`).join('')}</ul>`;

    // Runners table
    const tbody = $('#racing-runners-tbody');
    tbody.innerHTML = res.evaluated.map((r, idx) => {
      const evPct = r.ev * 100;
      const edgePct = r.pureEdge * 100;
      const statusBadges = [];
      if (r.redCard) statusBadges.push(`<span class="badge badge-danger" title="${escapeHtml(r.redReasons.join(' / '))}">🟥 紅牌大熱</span>`);
      if (r.awtExempt) statusBadges.push(`<span class="badge badge-info">泥地減磅豁免</span>`);
      if (r.isLongshotSniper) statusBadges.push(`<span class="badge badge-warn" title="${escapeHtml(r.sniperGenes.join(' + '))}">💣 伏兵 (${r.sniperGenes.length}/5)</span>`);
      if (r.wpGreen) statusBadges.push(`<span class="badge badge-pass">WP 綠格</span>`);
      if (r.tacticsChanged) statusBadges.push(`<span class="badge badge-danger">改留後降級</span>`);
      if (r === res.core1 || r === res.core2) statusBadges.push(`<span class="badge badge-pass">雙核</span>`);
      if (!statusBadges.length) statusBadges.push(`<span class="badge badge-neutral">一般配腳</span>`);

      return `
        <tr data-idx="${idx}">
          <td>
            <div style="display:flex; gap:4px; align-items:center;">
              <input type="number" class="cell-input" style="width:48px;" data-field="no" value="${r.no}" min="1" max="14" />
              <input type="text" class="cell-input-wide" data-field="name" value="${escapeHtml(r.name)}" />
            </div>
          </td>
          <td><input type="number" class="cell-input" style="width:52px;" data-field="draw" value="${r.draw}" min="1" max="14" /></td>
          <td>
            <div style="display:flex; gap:4px;">
              <input type="number" class="cell-input" style="width:56px;" data-field="weight" value="${r.weight}" min="105" max="135" title="實負磅" />
              <input type="number" class="cell-input" style="width:46px;" data-field="claim" value="${r.claim}" min="0" max="10" title="減磅" />
            </div>
          </td>
          <td>
            <select class="cell-input" style="width:74px;" data-field="style">
              <option value="lead" ${r.style === 'lead' ? 'selected' : ''}>領放</option>
              <option value="front" ${r.style === 'front' ? 'selected' : ''}>前置</option>
              <option value="mid" ${r.style === 'mid' ? 'selected' : ''}>居中</option>
              <option value="back" ${r.style === 'back' ? 'selected' : ''}>後上</option>
            </select>
          </td>
          <td><input type="number" class="cell-input" step="0.1" min="1.1" data-field="odds" value="${r.odds}" /></td>
          <td>
            <div style="display:flex; gap:4px;">
              <input type="number" class="cell-input" style="width:60px;" step="0.5" data-field="pModel" value="${(r.pModel * 100).toFixed(1)}" title="模型勝率%" />
              <input type="number" class="cell-input" style="width:60px;" step="0.5" data-field="pPlace" value="${(r.pPlace * 100).toFixed(1)}" title="模型三甲率%" />
            </div>
          </td>
          <td class="mono">
            <div>${(r.pDevig * 100).toFixed(1)}%</div>
            <div style="font-size:0.74rem; color:var(--text-secondary);">${r.fairOdds < 200 ? r.fairOdds.toFixed(1) + 'x' : '--'}</div>
          </td>
          <td class="mono">
            <div class="${edgePct >= 0 ? 'num-pos' : 'num-neg'}">${edgePct >= 0 ? '+' : ''}${edgePct.toFixed(1)}%</div>
            <div class="${evPct >= 0 ? 'num-pos' : 'num-neg'}" style="font-size:0.76rem;">EV ${evPct >= 0 ? '+' : ''}${evPct.toFixed(1)}%</div>
          </td>
          <td>
            <div class="tag-row">
              <button type="button" class="mini-toggle ${r.lastWinAdd5 ? 'active-red' : ''}" data-toggle="lastWinAdd5">勝加5磅</button>
              <button type="button" class="mini-toggle ${r.firstTry ? 'active-red' : ''}" data-toggle="firstTry">初程/升班</button>
              <button type="button" class="mini-toggle ${r.starJockeyHoldUp ? 'active-red' : ''}" data-toggle="starJockeyHoldUp">內檔塞車風險</button>
              <button type="button" class="mini-toggle ${r.tacticsChanged ? 'active-red' : ''}" data-toggle="tacticsChanged">改留後</button>
              <button type="button" class="mini-toggle ${r.maskedForm ? 'active' : ''}" data-toggle="maskedForm">假爛績</button>
              <button type="button" class="mini-toggle ${r.gearTrigger ? 'active' : ''}" data-toggle="gearTrigger">配備/試閘</button>
              <button type="button" class="mini-toggle ${r.nonStarJockey ? 'active' : ''}" data-toggle="nonStarJockey">無明星稅</button>
              <button type="button" class="mini-toggle ${r.wpGreen ? 'active-green' : ''}" data-toggle="wpGreen">WP綠格</button>
            </div>
          </td>
          <td>
            <div class="tag-row">${statusBadges.join('')}</div>
          </td>
          <td>
            <button type="button" class="btn btn-sm" data-remove="${idx}" title="刪除此駒">×</button>
          </td>
        </tr>
      `;
    }).join('');

    // Symmetric HK$200 Plan A vs Plan B
    const plansEl = $('#racing-plans-container');
    if (res.isSkipRace) {
      plansEl.innerHTML = `
        <div class="plan-card" style="grid-column: 1 / -1; border-color: rgba(239,68,68,0.4);">
          <div class="plan-header">
            <span class="plan-title num-neg">⛔ 本場觸發混戰 SKIP 過濾器（模組 17）</span>
            <span class="badge badge-danger">嚴禁配置主力注碼</span>
          </div>
          <div style="font-size:0.85rem; color:var(--text-secondary);">觸發原因：${escapeHtml(res.skipReasons.join('；'))}。按 Argon 5.9 鐵律，保留本場排位紀錄作賽後覆盤，轉戰下一場高確信度賽事。</div>
        </div>
      `;
    } else {
      const fmtHorse = (h) => (h ? `#${h.no} ${escapeHtml(h.name)} (${h.odds}x)` : '--');
      const boxStr = res.boxQP3.map((h) => `#${h.no} ${escapeHtml(h.name)}`).join(' / ') || '--';
      const trioStr = res.trio4.map((h) => `#${h.no} ${escapeHtml(h.name)}${h.isLongshotSniper ? '💣' : ''}`).join(' / ') || '--';

      plansEl.innerHTML = `
        <div class="plan-card">
          <div class="plan-header">
            <span class="plan-title">方案 A · 跨時段雙錨穩健模式</span>
            <span class="badge badge-info mono">HK$200</span>
          </div>
          <div class="plan-row">
            <span>本場基礎防線：雙核分散獨贏（${fmtHorse(res.core1)} / ${fmtHorse(res.core2)}）</span>
            <span class="mono">$20 + $20 = $40</span>
          </div>
          <div class="plan-row">
            <span>本場 3 駒 Box QP（${boxStr}）</span>
            <span class="mono">$10 × 3 = $30</span>
          </div>
          <div class="plan-row">
            <span>另一黃金時段強場基礎防線（同結構）</span>
            <span class="mono">$70</span>
          </div>
          <div class="plan-row">
            <span>跨場 2 串 1 過關引擎（早段雙核 × 尾段雙核 4 組合）</span>
            <span class="mono">$15 × 4 = $60</span>
          </div>
          <div class="plan-total">
            <span>方案 A 總本金</span>
            <span class="mono num-pos">HK$200</span>
          </div>
        </div>

        <div class="plan-card">
          <div class="plan-header">
            <span class="plan-title">方案 B · 單場全殲「無死膽雙核制」</span>
            <span class="badge badge-pass mono">HK$200</span>
          </div>
          <div class="plan-row">
            <span>3 駒 Box QP（已踢除紅牌塞車大熱：${boxStr}）</span>
            <span class="mono">$20 × 3 = $60</span>
          </div>
          <div class="plan-row">
            <span>4 駒複式單 T（優先嵌入 💣 伏兵：${trioStr}）</span>
            <span class="mono">$10 × 4 = $40</span>
          </div>
          <div class="plan-row">
            <span>雙核連贏 / 位置 Q 保險（#${res.core1?.no || '-'} × #${res.core2?.no || '-'}）</span>
            <span class="mono">$20</span>
          </div>
          <div class="plan-row">
            <span>雙核各半注分散獨贏（${fmtHorse(res.core1)} / ${fmtHorse(res.core2)}）</span>
            <span class="mono">$40 + $40 = $80</span>
          </div>
          <div class="plan-total">
            <span>方案 B 總本金</span>
            <span class="mono num-pos">HK$200</span>
          </div>
        </div>
      `;
    }
  }

  function bindRacingEvents() {
    const mapField = (id, key, isNum = false, isCheck = false) => {
      const el = $(id);
      const evt = isCheck || el.tagName === 'SELECT' ? 'change' : 'input';
      el.addEventListener(evt, () => {
        racingState[key] = isCheck ? el.checked : isNum ? Number(el.value) : el.value;
        if (key === 'postTime') notifiedRacingT15 = false;
        renderRacing();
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
        const idx = Number(remBtn.dataset.remove);
        racingState.runners.splice(idx, 1);
        renderRacing();
      }
    });

    $('#btn-racing-add').addEventListener('click', () => {
      const nextNo = (racingState.runners.reduce((m, r) => Math.max(m, Number(r.no) || 0), 0) % 14) + 1;
      racingState.runners.push({
        no: nextNo, name: `新馬 ${nextNo}`, draw: nextNo, weight: 120, claim: 0, odds: 15.0,
        pModel: 7.0, pPlace: 24.0, style: 'mid',
        lastWinAdd5: false, firstTry: false, starJockeyHoldUp: false,
        maskedForm: false, gearTrigger: false, nonStarJockey: false, wpGreen: false, tacticsChanged: false
      });
      renderRacing();
    });

    $('#btn-racing-sample').addEventListener('click', () => {
      racingState = RacingEngine.defaultRacingState();
      syncRacingInputsFromState();
      renderRacing();
      tickClocks();
      showToast('已重設為 Argon 5.9 範例賽事');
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
        notes: `場地 ${racingState.venue} ${racingState.course} ${racingState.distance}m ${racingState.going}`
      });
      showToast('已儲存賽馬 T-15 決策至覆盤日誌');
    });
  }

  /* ========================================================================
     FOOTBALL VIEW (Argon 4.0)
     ======================================================================== */
  function syncFootballInputsFromState() {
    $('#f-league').value = footballState.league;
    $('#f-match').value = footballState.matchTitle;
    $('#f-kickoff').value = footballState.kickoffTime;
    $('#f-pool').value = footballState.pool;
    $('#f-selection').value = footballState.selection;
    $('#f-odds').value = footballState.hkjcOdds;
    $('#f-pmodel').value = footballState.pModel;
    $('#f-psharp').value = footballState.pSharp;
    $('#f-steam').value = footballState.steamDir;
    $('#f-bankroll').value = footballState.bankroll;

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

    $('#f-dnb-h').value = footballState.dnbHomeOdds;
    $('#f-dnb-d').value = footballState.dnbDrawOdds;
    $('#f-dnb-stake').value = footballState.dnbTotalStake;

    $('#f-hedge-pot').value = footballState.hedgePotentialPayout;
    $('#f-hedge-opp').value = footballState.hedgeLiveOppOdds;
    $('#f-hedge-orig').value = footballState.hedgeOrigStake;
  }

  function renderFootball() {
    QuantStorage.saveDraft('FOOTBALL_DRAFT', footballState);
    const res = FootballEngine.analyzeFootball(footballState);

    $('#f-pool-badge').textContent = `${res.poolMeta.name} · 抽水 ${res.poolMeta.typicalVig}`;
    $('#f-sweetspot-badge').className = `badge mono ${res.inSweetSpot ? 'badge-pass' : 'badge-neutral'}`;
    $('#f-sweetspot-badge').textContent = res.inSweetSpot ? '✓ 位於 1.60–2.50 黃金帶' : '非黃金賠率帶';
    $('#f-lag-badge').style.display = res.isLagArbitrage ? 'inline-flex' : 'none';

    const vBadge = $('#football-verdict-badge');
    if (res.verdictCode === 'CONFIRMED') {
      vBadge.className = 'badge badge-pass';
      vBadge.textContent = `✅ ${res.tier} 確認落注`;
    } else if (res.verdictCode === 'WATCH') {
      vBadge.className = 'badge badge-warn';
      vBadge.textContent = '⏳ 初盤觀察 (Pre-Lineup)';
    } else {
      vBadge.className = 'badge badge-danger';
      vBadge.textContent = '⛔ 避開 / -EV';
    }
    $('#football-verdict-title').textContent = res.verdictTitle;
    $('#football-verdict-desc').textContent = res.verdictDesc;

    const alphaPct = res.pureEdge * 100;
    const evPct = res.ev * 100;
    $('#f-kpi-alpha').textContent = `${alphaPct >= 0 ? '+' : ''}${alphaPct.toFixed(1)}%`;
    $('#f-kpi-alpha').className = `kpi-value ${alphaPct >= 3.5 ? 'num-pos' : alphaPct < 0 ? 'num-neg' : 'num-warn'}`;
    $('#f-kpi-ev').textContent = `${evPct >= 0 ? '+' : ''}${evPct.toFixed(1)}%`;
    $('#f-kpi-ev').className = `kpi-value ${evPct >= 0 ? 'num-pos' : 'num-neg'}`;
    $('#f-kpi-kelly').textContent = `${(res.quarterKelly * 100).toFixed(2)}%`;
    $('#f-kpi-stake').textContent = `$${res.recommendedStake}`;

    $('#f-xi-progress').textContent = `${res.xiCount} / 4`;
    $('#f-xi-progress').className = `badge mono ${res.xiCount === 4 ? 'badge-pass' : 'badge-warn'}`;
    $('#f-sig-progress').textContent = `${res.signalCount} / 6`;
    $('#f-sig-progress').className = `badge mono ${res.signalCount >= 5 ? 'badge-pass' : 'badge-danger'}`;

    // 4 Sweet-Spot Sniper Gates
    $('#football-gates-grid').innerHTML = `
      <div class="gate-card ${res.gate1Pass ? 'pass' : 'fail'}">
        <div class="gate-card-head">
          <span>閘門 1 · 安全邊際 α ≥ +3.5%</span>
          <span class="badge ${res.gate1Pass ? 'badge-pass' : 'badge-danger'}">${res.gate1Pass ? 'PASS' : 'FAIL'}</span>
        </div>
        <div class="gate-card-val">${alphaPct >= 0 ? '+' : ''}${alphaPct.toFixed(1)}%</div>
        <div class="gate-card-sub">調整後模型 ${(res.pModelAdj * 100).toFixed(1)}% vs 馬會隱含 ${(res.pRaw * 100).toFixed(1)}%（公平 ${res.fairOdds.toFixed(2)}）</div>
      </div>

      <div class="gate-card ${res.gate2Pass ? 'pass' : 'fail'}">
        <div class="gate-card-head">
          <span>閘門 2 · 聰明錢雙重共識</span>
          <span class="badge ${res.gate2Pass ? 'badge-pass' : 'badge-danger'}">${res.gate2Pass ? 'PASS' : 'FAIL'}</span>
        </div>
        <div class="gate-card-val">${(res.mispricingGap * 100 >= 0 ? '+' : '')}${(res.mispricingGap * 100).toFixed(1)}%</div>
        <div class="gate-card-sub">P_sharp ${Number(footballState.pSharp).toFixed(1)}% vs P_raw ${(res.pRaw * 100).toFixed(1)}% · 走勢 ${footballState.steamDir === 'same' ? '同向落飛' : footballState.steamDir === 'flat' ? '穩定' : '逆向'}</div>
      </div>

      <div class="gate-card ${res.gate3Pass ? 'pass' : 'fail'}">
        <div class="gate-card-head">
          <span>閘門 3 · 六維訊號 ≥ 5/6</span>
          <span class="badge ${res.gate3Pass ? 'badge-pass' : 'badge-danger'}">${res.gate3Pass ? 'PASS' : 'FAIL'}</span>
        </div>
        <div class="gate-card-val">${res.signalCount} / 6</div>
        <div class="gate-card-sub">${res.traps.length ? `已觸發 ${res.traps.length} 項防伏因子` : '六維指標零正面衝突'}</div>
      </div>

      <div class="gate-card ${res.gate4Pass ? 'pass' : 'watch'}">
        <div class="gate-card-head">
          <span>閘門 4 · T-30/T-45 正選確認</span>
          <span class="badge ${res.gate4Pass ? 'badge-pass' : 'badge-warn'}">${res.gate4Pass ? 'CONFIRMED' : 'WATCH'}</span>
        </div>
        <div class="gate-card-val">${res.xiCount} / 4</div>
        <div class="gate-card-sub">${res.gate4Pass ? 'GK / CB / #6 / 核心攻擊手全數確認' : '等待正選名單核實後升級落注'}</div>
      </div>
    `;

    // Traps Readout
    const trapsEl = $('#football-traps-readout');
    if (res.traps.length > 0) {
      trapsEl.style.display = 'block';
      trapsEl.className = 'bias-readout is-flip';
      trapsEl.innerHTML = `<strong>已觸發防伏警報（模型勝率折讓 -${(res.modelPenalty * 100).toFixed(1)}%）：</strong><ul>${res.traps.map((t) => `<li>${escapeHtml(t)}</li>`).join('')}</ul>`;
    } else {
      trapsEl.style.display = 'none';
    }

    // Synthetic DNB Readout
    $('#f-dnb-result').innerHTML = `
      <strong>Synthetic DNB 分注結果（免 HDC $200 門檻）：</strong>
      主勝注 <span class="mono num-pos">$${res.dnb.homeStake}</span> ＋ 和局保本注 <span class="mono num-info">$${res.dnb.drawStake}</span>
      → 主勝回報 <span class="mono">$${res.dnb.winReturn.toFixed(0)}</span>（等效 DNB 賠率 <span class="mono num-pos">${res.dnb.effectiveOdds.toFixed(2)}</span>），和局回本 <span class="mono">$${res.dnb.drawReturn.toFixed(0)}</span>。
    `;

    // Hedge Readout
    const gpClass = res.hedge.guaranteedProfit >= 0 ? 'num-pos' : 'num-neg';
    $('#f-hedge-result').innerHTML = `
      <strong>過關尾關鎖利公式：</strong>
      走地對家對沖注額 <span class="mono num-warn">$${res.hedge.hedgeStake}</span>
      → 無論賽果鎖定淨利 <span class="mono ${gpClass}">${res.hedge.guaranteedProfit >= 0 ? '+' : ''}$${res.hedge.guaranteedProfit.toFixed(0)}</span>
      （65'–75' 危險區間若讓球方僅領先剛好盤口且換出前鋒，即啟動「派彩快」或對沖）。
    `;
  }

  function bindFootballEvents() {
    const mapField = (id, key, isNum = false, isCheck = false) => {
      const el = $(id);
      const evt = isCheck || el.tagName === 'SELECT' ? 'change' : 'input';
      el.addEventListener(evt, () => {
        footballState[key] = isCheck ? el.checked : isNum ? Number(el.value) : el.value;
        if (key === 'kickoffTime') notifiedFootballT30 = false;
        renderFootball();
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
        notes: `α=${(res.pureEdge * 100).toFixed(1)}% · Signal ${res.signalCount}/6 · XI ${res.xiCount}/4`
      });
      showToast('已儲存歐足 T-30 決策至覆盤日誌');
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
      ? `${m.settledCount} / 30 場（✅ 已達統計門檻，可進行權重微調）`
      : `${m.settledCount} / 30 場（未達調參門檻，嚴禁因單日波動過度調參）`;

    const listEl = $('#journal-list');
    if (!logs.length) {
      listEl.innerHTML = `<div class="empty-state">尚未有決策紀錄。請於「賽馬 T-15」或「歐足 T-30」頁面點擊「記錄至覆盤日誌」。</div>`;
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
              <th>結算與 4 類輸盤歸因</th>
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
                    <div><span class="badge ${l.domain === 'racing' ? 'badge-warn' : 'badge-info'}">${l.domain === 'racing' ? '賽馬 T-15' : '歐足 T-30'}</span> <span class="mono" style="font-size:0.74rem; color:var(--text-secondary);">${dt}</span></div>
                    <div style="font-weight:600; margin-top:4px;">${escapeHtml(l.title)}</div>
                  </td>
                  <td>
                    <div>${escapeHtml(l.selection)}</div>
                    <div style="font-size:0.75rem; color:var(--text-secondary);">${escapeHtml(l.pool)} · ${escapeHtml(l.notes)}</div>
                  </td>
                  <td class="mono">
                    <div>@${Number(l.betOdds).toFixed(2)}</div>
                    <div style="margin-top:4px;">
                      <input type="number" step="0.01" placeholder="終盤賠率" class="cell-input" data-j="closing" value="${l.closingOdds ?? ''}" />
                    </div>
                  </td>
                  <td class="mono">
                    <div>注 $${l.stake}</div>
                    <div style="margin-top:4px;">
                      <input type="number" step="1" placeholder="派彩$" class="cell-input" data-j="payout" value="${l.payout ?? ''}" />
                    </div>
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
                        <button type="button" class="btn btn-sm" data-del-log="${l.id}" title="刪除">×</button>
                      </div>
                      <select data-j="attr" style="font-size:0.76rem; padding:4px 6px;">
                        <option value="">-- 輸盤歸因標籤（輸盤必填） --</option>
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
        const id = tr.dataset.logId;
        const status = settleBtn.dataset.settle;
        const closingOdds = tr.querySelector('[data-j="closing"]').value;
        const payout = tr.querySelector('[data-j="payout"]').value;
        const attribution = tr.querySelector('[data-j="attr"]').value;
        QuantStorage.settleLog(id, { status, closingOdds, payout, attribution });
        renderJournal();
        showToast(`已更新結算狀態為 ${status.toUpperCase()}`);
        return;
      }
      const delBtn = e.target.closest('[data-del-log]');
      if (delBtn) {
        QuantStorage.deleteLog(delBtn.dataset.delLog);
        renderJournal();
        showToast('已刪除該筆紀錄');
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
        const text = await file.text();
        QuantStorage.importJSON(text);
        racingState = QuantStorage.loadDraft('RACING_DRAFT', racingState);
        footballState = QuantStorage.loadDraft('FOOTBALL_DRAFT', footballState);
        syncRacingInputsFromState();
        syncFootballInputsFromState();
        renderRacing();
        renderFootball();
        renderJournal();
        showToast('已成功匯入備份資料');
      } catch {
        showToast('匯入失敗：JSON 格式錯誤');
      }
      e.target.value = '';
    });

    $('#btn-clear-logs').addEventListener('click', () => {
      if (!confirm('確定要清空所有覆盤與 CLV 紀錄？建議先匯出 JSON 備份。')) return;
      QuantStorage.clearAllLogs();
      renderJournal();
      showToast('已清空所有紀錄');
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

    const hash = window.location.hash.replace('#', '');
    if (['racing', 'football', 'journal'].includes(hash)) {
      switchTab(hash);
    }

    syncRacingInputsFromState();
    syncFootballInputsFromState();
    bindRacingEvents();
    bindFootballEvents();
    bindJournalEvents();
    renderRacing();
    renderFootball();
    renderJournal();

    initPWA();
    initNotifications();
    tickClocks();
    setInterval(tickClocks, 1000);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
