/**
 * Argon 5.9 — Hong Kong Horse Racing T-15 Quantitative Engine
 * Implements:
 * - Power/Shin-style HKJC pari-mutuel de-vigging
 * - Module 22 (Sha Tin / Happy Valley A/B/C/C+3 rail bias + outside-sweep trigger)
 * - Module 19 (Wet-Turf outside-rail flip) & Module 21 (Wet-Slow AWT lightweight boost)
 * - Module 15 (<3.2x Public Favorite Red-Card Filter + AWT 1200m >=7lb claimer exemption)
 * - Module 23 (15-40x Longshot Sniper 5-Gene Detector)
 * - Module 17 (Chaos-Race SKIP Filter)
 * - Module 16 (T-15 3-Point Pre-Race Gatekeeper)
 * - Symmetric HK$200 Plan A vs Plan B Generator
 */
(function (global) {
  function defaultRacingState() {
    return {
      raceLabel: 'ST R7 · 二班 1400m',
      postTime: getDefaultTimeOffset(18),
      venue: 'ST_TURF', // ST_TURF | ST_AWT | HV_TURF
      course: 'C+3',    // A | A+2 | A+3 | B | B+2 | B+3 | C | C+3 | AWT
      distance: 1400,
      going: 'G',       // GF | G | GY | Y | S | SL_AWT
      raceClass: 'C2',  // G1 | G2 | G3 | C1 | C2 | C3 | C4 | C5
      debutants: 1,
      outsideSweepConfirmed: false, // 同日首4場轉彎草地 >=3場由8檔外勝出
      wetOutsideQRateHit: false,    // 首3場草地 >=8檔入Q率 >=65%
      gateTacticsPass: false,
      gateGreenBoxChecked: false,
      gateTrackBiasPass: false,
      runners: [
        {
          no: 1, name: '驕陽明駒', draw: 9, weight: 133, claim: 0, odds: 2.5,
          pModel: 26.5, pPlace: 58.0, style: 'mid',
          lastWinAdd5: true, firstTry: false, starJockeyHoldUp: false,
          maskedForm: false, gearTrigger: false, nonStarJockey: false, wpGreen: false,
          tacticsChanged: false
        },
        {
          no: 4, name: '銀進快駒', draw: 2, weight: 121, claim: 0, odds: 5.8,
          pModel: 21.0, pPlace: 52.0, style: 'front',
          lastWinAdd5: false, firstTry: false, starJockeyHoldUp: false,
          maskedForm: false, gearTrigger: false, nonStarJockey: false, wpGreen: false,
          tacticsChanged: false
        },
        {
          no: 7, name: '快步前進', draw: 3, weight: 116, claim: 7, odds: 8.5,
          pModel: 16.5, pPlace: 44.0, style: 'lead',
          lastWinAdd5: false, firstTry: false, starJockeyHoldUp: false,
          maskedForm: true, gearTrigger: false, nonStarJockey: true, wpGreen: true,
          tacticsChanged: false
        },
        {
          no: 10, name: '金鎗新星', draw: 7, weight: 118, claim: 0, odds: 22.0,
          pModel: 8.2, pPlace: 27.5, style: 'back',
          lastWinAdd5: false, firstTry: false, starJockeyHoldUp: false,
          maskedForm: true, gearTrigger: true, nonStarJockey: true, wpGreen: true,
          tacticsChanged: false
        },
        {
          no: 2, name: '星際戰神', draw: 5, weight: 129, claim: 0, odds: 6.4,
          pModel: 14.0, pPlace: 39.0, style: 'front',
          lastWinAdd5: false, firstTry: false, starJockeyHoldUp: false,
          maskedForm: false, gearTrigger: false, nonStarJockey: false, wpGreen: false,
          tacticsChanged: false
        },
        {
          no: 5, name: '雷霆先鋒', draw: 6, weight: 125, claim: 0, odds: 9.8,
          pModel: 9.0, pPlace: 28.0, style: 'mid',
          lastWinAdd5: false, firstTry: false, starJockeyHoldUp: false,
          maskedForm: false, gearTrigger: false, nonStarJockey: false, wpGreen: false,
          tacticsChanged: false
        },
        {
          no: 8, name: '飛躍之星', draw: 10, weight: 119, claim: 0, odds: 14.0,
          pModel: 6.0, pPlace: 20.0, style: 'back',
          lastWinAdd5: false, firstTry: false, starJockeyHoldUp: false,
          maskedForm: false, gearTrigger: false, nonStarJockey: false, wpGreen: false,
          tacticsChanged: false
        },
        {
          no: 11, name: '風雲再起', draw: 11, weight: 115, claim: 2, odds: 19.0,
          pModel: 4.8, pPlace: 18.0, style: 'back',
          lastWinAdd5: false, firstTry: false, starJockeyHoldUp: false,
          maskedForm: false, gearTrigger: false, nonStarJockey: true, wpGreen: false,
          tacticsChanged: false
        }
      ]
    };
  }

  function getDefaultTimeOffset(minsAhead) {
    const d = new Date(Date.now() + minsAhead * 60000);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
  }

  /**
   * Power-method de-vigging for HKJC pari-mutuel win pool
   */
  function computeDeVig(runners) {
    const valid = runners.filter((r) => Number(r.odds) > 1);
    const rawSum = valid.reduce((s, r) => s + 1 / Number(r.odds), 0);
    const overroundPct = rawSum > 0 ? (rawSum - 1) * 100 : 0;

    // Solve sum((1/odds)^k) = 1 via bisection (Power Method handles fav-longshot bias cleanly)
    let lo = 0.5, hi = 2.5, k = 1.0;
    if (rawSum > 1.001) {
      for (let iter = 0; iter < 30; iter++) {
        const mid = (lo + hi) / 2;
        const val = valid.reduce((s, r) => s + Math.pow(1 / Number(r.odds), mid), 0);
        if (val > 1) lo = mid;
        else hi = mid;
      }
      k = (lo + hi) / 2;
    }

    const devigMap = new Map();
    valid.forEach((r) => {
      const pRaw = 1 / Number(r.odds);
      const pDevig = rawSum > 1.001 ? Math.pow(pRaw, k) : pRaw / (rawSum || 1);
      devigMap.set(r, { pRaw, pDevig });
    });
    return { overroundPct, rawSum, k, devigMap };
  }

  /**
   * Module 22 / 19 / 21 Track & Rail Bias Evaluator
   */
  function evaluateTrackBias(state) {
    const notes = [];
    let isFlip = false;
    let outsideAdvantage = false;
    const { venue, course, distance, going, outsideSweepConfirmed, wetOutsideQRateHit } = state;

    if (venue === 'ST_AWT') {
      if (going === 'SL_AWT') {
        isFlip = true;
        notes.push('【模組 21 濕慢泥地啟動】115–120 磅底磅馬負磅優勢倍增（Win +6.5% / Place +9.0%），≥130 磅重磅馬末段疲勞懲罰加倍。');
      } else {
        notes.push('沙田全天候好地：注重前速與 1–6 檔貼欄守位；1200m 減磅快馬享紅牌豁免條款。');
      }
    } else if (venue === 'ST_TURF') {
      const isWet = ['GY', 'Y', 'S'].includes(going);
      if (isWet || wetOutsideQRateHit) {
        isFlip = true;
        outsideAdvantage = true;
        notes.push('【模組 19 雨後黃金外欄翻轉】立即關閉 1–3 檔內欄前置加成；翻轉給予 6–12 檔 + 負磅 ≤124 磅 + 末段 400m 前 30% 後上馬（Win +5.5% / Place +8.0%）。');
      } else if (course === 'C' || course === 'C+3') {
        if (Number(distance) === 1000) {
          outsideAdvantage = true;
          notes.push('沙田 C/C+3 1000m 直路：10–14 檔外欄優勢（Win +5.0%）；內欄極輕磅保護：1–3 檔且實負 ≤115 磅速度馬取消扣分。');
        } else {
          if (outsideSweepConfirmed) {
            isFlip = true;
            outsideAdvantage = true;
            notes.push('【好地外疊順暢衝刺觸發】首 4 場轉彎草地 ≥3 場由 8 檔外勝出 → 外檔懲罰歸零，外疊無遮擋後上馬 +2.0%！');
          } else {
            notes.push('沙田 C/C+3 轉彎途程（1200–1600m）：1–4 檔前置（Win +4.0% / Place +5.5%）；≥10 檔預設懲罰 -1.0%。');
          }
        }
      } else if (course === 'B' || course === 'B+2') {
        notes.push('沙田 B/B+2 欄：1400–1600m 1–6 檔守好位優勢（Win +2.5% / Place +3.5%）。');
      } else {
        notes.push('沙田 A/A+2/A+3 闊跑道（30.5m–27.5m，直路 430m）：好地標準公平格局，後上馬有充足發力空間。');
      }
    } else if (venue === 'HV_TURF') {
      if (course === 'C' || course === 'C+3') {
        notes.push('跑馬地 C/C+3 窄欄急彎（22.5–19.5m）：1000–1200m 1–4 檔前置/領放極度有利（Win +5.5% / Place +7.5%），9–12 檔外檔重罰 -5.0%。');
      } else if (course === 'B' || course === 'B+2' || course === 'B+3') {
        notes.push('跑馬地 B/B+2/B+3（直路 338m 最長）：1650m 1–3 檔且 ≤125 磅前速馬（Win +4.5% / Place +6.5%），直路衝刺馬亦獲補償。');
      } else {
        notes.push('跑馬地 A/A+2 欄（30.5–28.5m）：容許 5–9 檔中段變奏後上馬正常發揮。');
      }
    }

    if (state.raceClass === 'G3') {
      notes.push('【G3 讓磅賽加成】評分 85–98 分、負 115–121 磅底磅後上馬享 +6.0%（與濕地/輕磅互斥，取單一最高項）。');
    }

    return { notes, isFlip, outsideAdvantage };
  }

  /**
   * Evaluate full Argon 5.9 racecard
   */
  function analyzeRace(state) {
    const bias = evaluateTrackBias(state);
    const { overroundPct, devigMap } = computeDeVig(state.runners);
    const naturalLeaders = state.runners.filter((r) => r.style === 'lead').length;
    const hasSub28Fav = state.runners.some((r) => Number(r.odds) > 1 && Number(r.odds) < 2.8);

    const evaluated = state.runners.map((r) => {
      const odds = Number(r.odds) || 0;
      const pModel = (Number(r.pModel) || 0) / 100;
      const pPlace = (Number(r.pPlace) || 0) / 100;
      const dv = devigMap.get(r) || { pRaw: odds > 0 ? 1 / odds : 0, pDevig: 0 };
      const fairOdds = pModel > 0 ? 1 / pModel : 999;
      const pureEdge = pModel - dv.pRaw; // decimal
      const ev = pModel * odds - 1;      // decimal
      const marketToFair = fairOdds > 0 ? odds / fairOdds : 0;

      // Module 15: Sub-3.2x Public Favorite Red-Card Filter
      const redReasons = [];
      let redCard = false;
      let awtExempt = false;
      let excludeFromBoxQP = false;

      if (odds > 1 && odds < 3.2) {
        if (Number(r.draw) >= 6) redReasons.push('排≥6檔蝕位');
        if (r.lastWinAdd5) redReasons.push('上仗勝加≥5磅');
        if (r.firstTry) redReasons.push('初角此場地/途程/升班');
        if (fairOdds >= odds * 1.25) redReasons.push('公平賠率高於實盤≥25% (-EV)');
        if (r.starJockeyHoldUp && odds < 2.8 && Number(r.draw) <= 4 && (r.style === 'mid' || r.style === 'back') && bias.outsideAdvantage) {
          redReasons.push('冠軍騎師內檔留後遇外欄偏差(塞車高危)');
          excludeFromBoxQP = true;
        }
        if (state.venue === 'ST_AWT' && Number(state.distance) === 1200 && Number(r.claim) >= 7) {
          awtExempt = true;
        }
        if (redReasons.length > 0 && !awtExempt) {
          redCard = true;
          if (Number(r.draw) >= 8 && ev < -0.15) {
            excludeFromBoxQP = true;
          }
        }
      }

      // Tactics changed at T-15
      if (r.tacticsChanged) {
        redReasons.push('T-15 申報改留後→取消獨贏');
      }

      // Module 23: 15-40x (12-40x) Longshot Sniper 5-Gene Detector
      const sniperGenes = [];
      if (odds >= 12 && odds <= 45) {
        if (hasSub28Fav && pModel >= 0.06 && pPlace >= 0.22 && marketToFair >= 1.50) {
          sniperGenes.push('彩池虹吸錯價≥1.5x');
        }
        if (Number(r.weight) >= 109 && Number(r.weight) <= 125 && (r.nonStarJockey || Number(r.claim) >= 7)) {
          sniperGenes.push('輕磅+無明星稅/減磅');
        }
        if (r.maskedForm) {
          sniperGenes.push('假爛績掩護');
        }
        if (r.gearTrigger) {
          sniperGenes.push('配備觸發/試閘盲點');
        }
        const fastPaceBack = naturalLeaders >= 4 && Number(r.draw) >= 6 && Number(r.draw) <= 10 && r.style === 'back' && Number(r.weight) <= 124;
        const slowPaceFront = naturalLeaders <= 1 && (state.course === 'C' || state.course === 'C+3') && Number(r.draw) <= 3 && (r.style === 'lead' || r.style === 'front') && Number(r.weight) <= 122;
        if (fastPaceBack || slowPaceFront) {
          sniperGenes.push('步速反劇本紅利');
        }
      }
      const isLongshotSniper = sniperGenes.length >= 3;

      return {
        ...r,
        pModel,
        pPlace,
        pRaw: dv.pRaw,
        pDevig: dv.pDevig,
        fairOdds,
        pureEdge,
        ev,
        redCard,
        awtExempt,
        excludeFromBoxQP,
        redReasons,
        sniperGenes,
        isLongshotSniper
      };
    });

    // Sort by model win prob descending for SKIP filter & selection
    const byProb = [...evaluated].sort((a, b) => b.pModel - a.pModel);
    const top1 = byProb[0]?.pModel || 0;
    const top4 = byProb[3]?.pModel || 0;
    const gap14 = top1 - top4;

    // Module 17: Chaos-Race SKIP Filter
    const skipReasons = [];
    if (evaluated.length >= 4) {
      if (top1 < 0.20) skipReasons.push(`最高模擬勝率 ${(top1 * 100).toFixed(1)}% < 20.0%`);
      if (gap14 < 0.025) skipReasons.push(`第 1 與第 4 名勝率差 ${(gap14 * 100).toFixed(1)}% < 2.5%`);
      if ((state.raceClass === 'C5' || Number(state.debutants) > 4) && naturalLeaders >= 4) {
        skipReasons.push(`五班/多初出馬(${state.debutants}) + 天然領放馬 ≥4 匹`);
      }
    }
    const isSkipRace = skipReasons.length > 0;

    // Select Dual-Core + Box QP 3 + Trio 4th leg (Module 23 priority)
    const eligibleForCore = evaluated
      .filter((r) => !r.redCard && !r.tacticsChanged)
      .sort((a, b) => {
        const aPrimary = a.odds < 15 ? 1 : 0;
        const bPrimary = b.odds < 15 ? 1 : 0;
        if (aPrimary !== bPrimary) return bPrimary - aPrimary;
        const scoreA = a.pModel * 0.65 + Math.max(-0.2, Math.min(0.4, a.ev)) * 0.35;
        const scoreB = b.pModel * 0.65 + Math.max(-0.2, Math.min(0.4, b.ev)) * 0.35;
        return scoreB - scoreA;
      });

    const core1 = eligibleForCore[0] || byProb[0];
    const core2 = eligibleForCore.find((r) => r !== core1) || byProb[1];

    const boxQPPool = evaluated
      .filter((r) => !r.excludeFromBoxQP && !(r.redCard && r.ev < -0.10))
      .sort((a, b) => {
        // Force WP green-box longshots or high place prob into Box QP
        const scoreA = (a === core1 || a === core2 ? 10 : 0) + (a.wpGreen ? 1.5 : 0) + a.pPlace * 2 + a.ev;
        const scoreB = (b === core1 || b === core2 ? 10 : 0) + (b.wpGreen ? 1.5 : 0) + b.pPlace * 2 + b.ev;
        return scoreB - scoreA;
      });
    const boxQP3 = boxQPPool.slice(0, 3);

    // 4th leg for 4-horse Box Trio: prioritize Module 23 Sniper, then WP Green, then highest +EV
    const remaining = evaluated.filter((r) => !boxQP3.includes(r));
    const sniper4th =
      remaining.find((r) => r.isLongshotSniper) ||
      remaining.find((r) => r.wpGreen) ||
      remaining.sort((a, b) => b.ev - a.ev)[0];
    const trio4 = [...boxQP3, ...(sniper4th ? [sniper4th] : [])];

    const allT15GatesPassed = state.gateTacticsPass && state.gateGreenBoxChecked && state.gateTrackBiasPass;

    // Overall Verdict
    let verdictCode = 'WATCH';
    let verdictTitle = '初盤備戰 · 等待 T-15 三項覆核';
    let verdictDesc = '請於開跑前 15–30 分鐘完成跑法申報、WP 綠格及當日跑道偏差確認。';

    if (isSkipRace) {
      verdictCode = 'SKIP';
      verdictTitle = '⛔ SKIP 觀望場（嚴禁主力落注）';
      verdictDesc = `觸發混戰場過濾：${skipReasons.join('；')}。僅保留模擬與伏兵紀錄作賽後覆盤。`;
    } else if (allT15GatesPassed) {
      verdictCode = 'GO';
      verdictTitle = '✅ T-15 閘門全數通過 · 確認執行 HK$200 雙方案';
      verdictDesc = `雙核鎖定 #${core1?.no || '-'} ${core1?.name || ''} ＋ #${core2?.no || '-'} ${core2?.name || ''}，${sniper4th?.isLongshotSniper ? `單 T 第 4 腳已嵌入 💣 伏兵 #${sniper4th.no} ${sniper4th.name}` : '已排除紅牌陷阱大熱'}。`;
    }

    return {
      bias,
      overroundPct,
      naturalLeaders,
      hasSub28Fav,
      evaluated,
      top1,
      gap14,
      isSkipRace,
      skipReasons,
      allT15GatesPassed,
      verdictCode,
      verdictTitle,
      verdictDesc,
      core1,
      core2,
      boxQP3,
      trio4,
      snipers: evaluated.filter((r) => r.isLongshotSniper),
      redCards: evaluated.filter((r) => r.redCard)
    };
  }

  global.RacingEngine = {
    defaultRacingState,
    analyzeRace
  };
})(window);
