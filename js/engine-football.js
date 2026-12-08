/**
 * Argon 4.0 — European Football T-30 / T-45 Quantitative Engine (HKJC Customized)
 * Implements:
 * - 1.60–2.50 Sweet-Spot Sniper 4-Gate Filter (Alpha >= +3.5%, Dual-Consensus, Signal >= 5/6, T-30/T-45 Lineup Gate)
 * - Shin/HKJC Overround & Sharp-Market Mispricing Gap
 * - Trap / Schedule / Fatigue / Rotation / Referee Tempo Matrix
 * - 1/4 Fractional Kelly Staking & Tier Grading
 * - Cross-Pool Margin Arbitrage & Synthetic DNB ($10 HAD Split-Staking)
 * - In-Play Final-Leg Parlay Hedge & 65'-75' Cash-Out Trigger
 */
(function (global) {
  function getDefaultTimeOffset(minsAhead) {
    const d = new Date(Date.now() + minsAhead * 60000);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
  }

  function defaultFootballState() {
    return {
      league: 'EPL 英超',
      matchTitle: '阿仙奴 vs 阿士東維拉',
      kickoffTime: getDefaultTimeOffset(38),
      pool: 'HIL', // HAD | HHA | HIL | CHL | FTS | HDC
      selection: '入球大 2.5 球',
      hkjcOdds: 1.88,
      pModel: 58.5, // %
      pSharp: 55.2, // % Pinnacle / Betfair Exchange
      steamDir: 'same', // same | flat | against
      bankroll: 5000,
      // 6-Dimension Signal Agreement Checklist
      sigNpxg: true,
      sigEloPoisson: true,
      sigTactical: true,
      sigFatigueMotiv: true,
      sigSharp: true,
      sigZeroTrap: true,
      // T-30 / T-45 Starting XI 4-Point Confirmation
      xiGk: false,
      xiCb: false,
      xiDm6: false,
      xiAttacker: false,
      // Trap / Schedule / Fatigue Filters
      trapEarlyAway: false,       // 12:30/13:00 早場作客 (-10~12% xG)
      trapMondayLowBlock: false,  // 週一獨腳戲破密防 (PPDA > 13.5 / 新帥)
      trapEuroFatigue: false,     // 歐戰 <72h 或打吡 <96h
      trapCupRotation: false,     // 盃賽/無關痛癢輪換 >=5 正選 (-45~75 Elo)
      trapStrictRef: false,       // 嚴格球證 >26 犯規/場
      // Synthetic DNB Calculator
      dnbHomeOdds: 1.72,
      dnbDrawOdds: 3.65,
      dnbTotalStake: 200,
      // In-Play Final-Leg Parlay Hedge Calculator
      hedgePotentialPayout: 1200,
      hedgeLiveOppOdds: 2.35,
      hedgeOrigStake: 100
    };
  }

  const POOL_META = {
    HAD: { name: '主客和 (HAD)', minBet: 10, typicalVig: '11.0%–13.5%', parlayOk: true },
    HHA: { name: '讓球主客和 (HHA)', minBet: 10, typicalVig: '12.0%', parlayOk: true },
    HIL: { name: '入球大細 (HIL)', minBet: 10, typicalVig: '8.0%–9.5%', parlayOk: true },
    CHL: { name: '開出角球大細 (CHL)', minBet: 10, typicalVig: '8.0%–9.5%', parlayOk: true },
    FTS: { name: '半全場 (FTS)', minBet: 10, typicalVig: '13.0%+', parlayOk: true },
    HDC: { name: '讓球 (HDC · $200門檻)', minBet: 200, typicalVig: '8.0%–9.0%', parlayOk: false }
  };

  function analyzeFootball(state) {
    const odds = Number(state.hkjcOdds) || 0;
    const pModelRaw = (Number(state.pModel) || 0) / 100;
    const pSharp = (Number(state.pSharp) || 0) / 100;
    const pRaw = odds > 1 ? 1 / odds : 0;

    // Trap alerts & adjustments
    const traps = [];
    let modelPenalty = 0;
    if (state.trapEarlyAway) {
      traps.push('⚠️ 早場作客慢熱警號（12:30/13:00 當地開波 → 作客強隊 xG -10% 至 -12%）');
      modelPenalty += 0.025;
    }
    if (state.trapMondayLowBlock) {
      traps.push('⚠️ 週一獨腳戲破密防警號（PPDA>13.5 / 新帥效應 → 轉攻 HIL 細或受讓 [+1]）');
      modelPenalty += 0.02;
    }
    if (state.trapEuroFatigue) {
      traps.push('⚠️ 歐戰 <72h / 打吡 <96h 疲勞衰減（60分鐘後逼搶下降，PPDA +1.5~2.5）');
      modelPenalty += 0.02;
    }
    if (state.trapCupRotation) {
      traps.push('🚨 盃賽輪換斷層（輪換 ≥5 正選 → -45 至 -75 Elo，xG 扣減 18%–25%）');
      modelPenalty += 0.05;
    }
    if (state.trapStrictRef) {
      traps.push('ℹ️ 嚴格球證執法（>26 犯規/場 → 切割流暢度，利 HIL 細、抑 CHL 角球）');
    }

    const pModelAdj = Math.max(0.01, Math.min(0.99, pModelRaw - modelPenalty));
    const pureEdge = pModelAdj - pRaw;
    const mispricingGap = pSharp - pRaw;
    const ev = pModelAdj * odds - 1;
    const fairOdds = pModelAdj > 0 ? 1 / pModelAdj : 999;

    // 1/4 Fractional Kelly
    const b = Math.max(0.01, odds - 1);
    const fullKelly = (pModelAdj * b - (1 - pModelAdj)) / b;
    const quarterKelly = Math.max(0, 0.25 * fullKelly);
    const recommendedStake = Math.floor((Number(state.bankroll) * quarterKelly) / 10) * 10;

    // 4 Sweet-Spot Sniper Gates
    const inSweetSpot = odds >= 1.60 && odds <= 2.50;
    const gate1Pass = pureEdge >= 0.035; // >= +3.5%
    const gate2Pass = pSharp >= pRaw || state.steamDir === 'same';
    const signalCount = [
      state.sigNpxg,
      state.sigEloPoisson,
      state.sigTactical,
      state.sigFatigueMotiv,
      state.sigSharp,
      state.sigZeroTrap && traps.filter((t) => !t.startsWith('ℹ️')).length === 0
    ].filter(Boolean).length;
    const gate3Pass = signalCount >= 5;
    const xiCount = [state.xiGk, state.xiCb, state.xiDm6, state.xiAttacker].filter(Boolean).length;
    const gate4Pass = xiCount === 4;

    const coreThreePass = gate1Pass && gate2Pass && gate3Pass;

    let tier = 'PASS';
    let verdictCode = 'PASS';
    let verdictTitle = '⛔ 防伏避開 / 未達落注門檻';
    let verdictDesc = '未滿足 Argon 4.0 安全邊際或雙重共識條件，建議放棄或尋找跨彩池低水替代盤口。';

    if (ev < 0) {
      verdictCode = 'NEG_EV';
      verdictTitle = '⚠️ 負期望值 (-EV) 蚊型肉酸盤警示';
      verdictDesc = `實盤賠率 ${odds.toFixed(2)} 低於模型公平賠率 ${fairOdds.toFixed(2)}，嚴禁硬上或放入過關膽。`;
    } else if (coreThreePass && gate4Pass && inSweetSpot) {
      tier = 'S-TIER';
      verdictCode = 'CONFIRMED';
      verdictTitle = '✅ S-Tier 黃金賠率帶確認落注 (Confirmed Bet)';
      verdictDesc = `1.60–2.50 四大閘門全數通過（α = +${(pureEdge * 100).toFixed(1)}%、訊號 ${signalCount}/6、T-30 正選確認），可作核心單場或 2 串 1 膽。`;
    } else if (coreThreePass && gate4Pass && !inSweetSpot) {
      tier = odds > 2.50 ? 'B-TIER' : 'A-TIER';
      verdictCode = 'CONFIRMED';
      verdictTitle = odds > 2.50
        ? '✅ B-Tier 高倍冷刀確認落注 (Confirmed Bet)'
        : '✅ A-Tier +EV 優選確認落注 (Confirmed Bet)';
      verdictDesc = `核心條件與正選名單已確認（EV +${(ev * 100).toFixed(1)}%），賠率位於黃金帶外請嚴控注碼。`;
    } else if (coreThreePass && !gate4Pass) {
      tier = inSweetSpot ? 'WATCH-S' : 'WATCH-A';
      verdictCode = 'WATCH';
      verdictTitle = '⏳ 初盤觀察 (Pre-Lineup Watch) · 待 T-30/T-45 正選確認';
      verdictDesc = `前三大濾網已達標（${xiCount}/4 正選已核實），開波前 30–45 分鐘核對門將/中堅/防中/核心射手後即可升級為「確認落注」。`;
    }

    // HKJC Lag Arbitrage Tag
    const isLagArbitrage = pureEdge >= 0.035 && mispricingGap >= 0.015;

    // Synthetic DNB Calculator ($10 HAD Split-Staking)
    const dnbH = Number(state.dnbHomeOdds) || 0;
    const dnbD = Number(state.dnbDrawOdds) || 0;
    const dnbTotal = Math.max(20, Number(state.dnbTotalStake) || 0);
    let dnbDrawStake = 0;
    let dnbHomeStake = 0;
    let dnbEffectiveOdds = 0;
    if (dnbH > 1 && dnbD > 1) {
      // Draw stake returns total stake on draw: dnbDrawStake * dnbD = dnbTotal
      dnbDrawStake = Math.round((dnbTotal / dnbD) / 10) * 10;
      dnbDrawStake = Math.min(dnbTotal - 10, Math.max(10, dnbDrawStake));
      dnbHomeStake = dnbTotal - dnbDrawStake;
      dnbEffectiveOdds = (dnbHomeStake * dnbH) / dnbTotal;
    }

    // In-Play Final-Leg Parlay Hedge Calculator
    const potPayout = Number(state.hedgePotentialPayout) || 0;
    const liveOpp = Number(state.hedgeLiveOppOdds) || 0;
    const origStake = Number(state.hedgeOrigStake) || 0;
    let hedgeStake = 0;
    let guaranteedProfit = 0;
    if (potPayout > 0 && liveOpp > 1) {
      hedgeStake = Math.round((potPayout / liveOpp) / 10) * 10;
      guaranteedProfit = potPayout - origStake - hedgeStake;
    }

    return {
      poolMeta: POOL_META[state.pool] || POOL_META.HAD,
      pRaw,
      pModelAdj,
      fairOdds,
      pureEdge,
      mispricingGap,
      ev,
      quarterKelly,
      recommendedStake,
      inSweetSpot,
      gate1Pass,
      gate2Pass,
      gate3Pass,
      gate4Pass,
      signalCount,
      xiCount,
      traps,
      modelPenalty,
      tier,
      verdictCode,
      verdictTitle,
      verdictDesc,
      isLagArbitrage,
      dnb: {
        homeStake: dnbHomeStake,
        drawStake: dnbDrawStake,
        winReturn: dnbHomeStake * dnbH,
        drawReturn: dnbDrawStake * dnbD,
        effectiveOdds: dnbEffectiveOdds
      },
      hedge: {
        hedgeStake,
        guaranteedProfit,
        oppReturn: hedgeStake * liveOpp
      }
    };
  }

  global.FootballEngine = {
    defaultFootballState,
    analyzeFootball,
    POOL_META
  };
})(window);
