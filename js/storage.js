/**
 * HKJC Quant Dashboard — LocalStorage Persistence & CLV / Brier Calibration Engine
 */
(function (global) {
  const KEYS = {
    LOGS: 'hkjc_quant_logs_v1',
    THEME: 'hkjc_quant_theme_v1',
    RACING_DRAFT: 'hkjc_quant_racing_draft_v1',
    FOOTBALL_DRAFT: 'hkjc_quant_football_draft_v1'
  };

  function safeParse(raw, fallback) {
    try {
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function getLogs() {
    return safeParse(localStorage.getItem(KEYS.LOGS), []);
  }

  function saveLogs(logs) {
    localStorage.setItem(KEYS.LOGS, JSON.stringify(logs));
  }

  function addLog(entry) {
    const logs = getLogs();
    const record = {
      id: 'log_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      createdAt: new Date().toISOString(),
      domain: entry.domain, // 'racing' | 'football'
      title: entry.title,
      selection: entry.selection,
      pool: entry.pool || '',
      betOdds: Number(entry.betOdds) || 0,
      modelProb: Number(entry.modelProb) || 0, // 0..1
      stake: Number(entry.stake) || 0,
      verdict: entry.verdict || '',
      notes: entry.notes || '',
      status: 'pending', // 'pending' | 'win' | 'lose' | 'void'
      closingOdds: null,
      payout: null,
      attribution: ''
    };
    logs.unshift(record);
    saveLogs(logs);
    return record;
  }

  function settleLog(id, { status, closingOdds, payout, attribution }) {
    const logs = getLogs();
    const idx = logs.findIndex((l) => l.id === id);
    if (idx === -1) return null;
    const item = logs[idx];
    item.status = status;
    item.closingOdds = closingOdds ? Number(closingOdds) : null;
    if (status === 'win') {
      item.payout = payout !== '' && payout !== null && payout !== undefined
        ? Number(payout)
        : Number((item.stake * item.betOdds).toFixed(2));
    } else if (status === 'void') {
      item.payout = item.stake;
    } else {
      item.payout = 0;
    }
    item.attribution = attribution || '';
    saveLogs(logs);
    return item;
  }

  function deleteLog(id) {
    const logs = getLogs().filter((l) => l.id !== id);
    saveLogs(logs);
  }

  function clearAllLogs() {
    saveLogs([]);
  }

  function computeMetrics(logs) {
    const settled = logs.filter((l) => l.status === 'win' || l.status === 'lose');
    const totalStake = settled.reduce((s, l) => s + (Number(l.stake) || 0), 0);
    const totalPayout = settled.reduce((s, l) => s + (Number(l.payout) || 0), 0);
    const netPnL = totalPayout - totalStake;
    const roi = totalStake > 0 ? (netPnL / totalStake) * 100 : 0;

    // CLV = (Bet_Odds / Closing_Odds) - 1
    const clvItems = settled.filter((l) => l.closingOdds && l.closingOdds > 1 && l.betOdds > 1);
    const avgClv = clvItems.length
      ? (clvItems.reduce((s, l) => s + (l.betOdds / l.closingOdds - 1), 0) / clvItems.length) * 100
      : null;

    // Brier Score = (P_model - Y)^2
    const brierItems = settled.filter((l) => l.modelProb > 0 && l.modelProb < 1);
    const avgBrier = brierItems.length
      ? brierItems.reduce((s, l) => {
          const y = l.status === 'win' ? 1 : 0;
          return s + Math.pow(l.modelProb - y, 2);
        }, 0) / brierItems.length
      : null;

    const wins = settled.filter((l) => l.status === 'win').length;
    const hitRate = settled.length ? (wins / settled.length) * 100 : null;

    const racingCount = settled.filter((l) => l.domain === 'racing').length;
    const footballCount = settled.filter((l) => l.domain === 'football').length;

    // Loss attribution breakdown
    const losses = settled.filter((l) => l.status === 'lose' && l.attribution);
    const attrCounts = {};
    losses.forEach((l) => {
      attrCounts[l.attribution] = (attrCounts[l.attribution] || 0) + 1;
    });

    return {
      totalCount: logs.length,
      settledCount: settled.length,
      racingCount,
      footballCount,
      totalStake,
      totalPayout,
      netPnL,
      roi,
      hitRate,
      avgClv,
      avgBrier,
      attrCounts
    };
  }

  function exportJSON() {
    const payload = {
      exportedAt: new Date().toISOString(),
      version: 'hkjc-quant-pwa-v1',
      logs: getLogs(),
      racingDraft: safeParse(localStorage.getItem(KEYS.RACING_DRAFT), null),
      footballDraft: safeParse(localStorage.getItem(KEYS.FOOTBALL_DRAFT), null)
    };
    return JSON.stringify(payload, null, 2);
  }

  function importJSON(jsonText) {
    const parsed = JSON.parse(jsonText);
    if (Array.isArray(parsed.logs)) {
      saveLogs(parsed.logs);
    }
    if (parsed.racingDraft) {
      localStorage.setItem(KEYS.RACING_DRAFT, JSON.stringify(parsed.racingDraft));
    }
    if (parsed.footballDraft) {
      localStorage.setItem(KEYS.FOOTBALL_DRAFT, JSON.stringify(parsed.footballDraft));
    }
    return true;
  }

  function saveDraft(key, data) {
    localStorage.setItem(KEYS[key], JSON.stringify(data));
  }

  function loadDraft(key, fallback) {
    return safeParse(localStorage.getItem(KEYS[key]), fallback);
  }

  function getTheme() {
    return localStorage.getItem(KEYS.THEME) || 'dark';
  }

  function setTheme(theme) {
    localStorage.setItem(KEYS.THEME, theme);
  }

  global.QuantStorage = {
    getLogs,
    addLog,
    settleLog,
    deleteLog,
    clearAllLogs,
    computeMetrics,
    exportJSON,
    importJSON,
    saveDraft,
    loadDraft,
    getTheme,
    setTheme
  };
})(window);
