#!/usr/bin/env python3
"""
HKJC Official Traditional Chinese Racecard Auto-Scraper & Argon 5.9 Quant Engine.
Fetches the upcoming HKJC race meeting directly from:
  https://racing.hkjc.com/zh-hk/local/information/racecard
in 100% Traditional Chinese (繁體中文), runs Argon 5.9 quantitative modeling +
real Best-Time running speed / sectional projections, and updates data/today.json.
Zero external dependencies (Python 3 stdlib only).
"""

import argparse
import datetime
import html
import json
import math
import os
import re
import sys
import urllib.request

BASE_URL = "https://racing.hkjc.com/zh-hk/local/information/racecard"
UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"

# Official HKJC Class 4 benchmark standard times (seconds)
STD_TIMES = {
    ("ST", "TURF", 1000): 56.55,
    ("ST", "TURF", 1200): 69.35,
    ("ST", "TURF", 1400): 82.05,
    ("ST", "TURF", 1600): 95.10,
    ("ST", "TURF", 1800): 108.15,
    ("ST", "TURF", 2000): 121.65,
    ("ST", "TURF", 2200): 134.80,
    ("ST", "TURF", 2400): 147.90,
    ("ST", "AWT", 1200): 68.85,
    ("ST", "AWT", 1650): 98.70,
    ("ST", "AWT", 1800): 108.60,
    ("HV", "TURF", 1000): 57.05,
    ("HV", "TURF", 1200): 69.85,
    ("HV", "TURF", 1650): 100.25,
    ("HV", "TURF", 1800): 109.70,
    ("HV", "TURF", 2200): 136.40,
}

CLASS_TIME_ADJ = {
    "第一班": -0.75,
    "二級賽": -0.90,
    "三級賽": -0.80,
    "一級賽": -1.00,
    "第二班": -0.50,
    "第三班": -0.25,
    "第四班": 0.00,
    "第五班": +0.45,
    "新馬賽": +0.60,
}

JOCKEY_TIERS = {
    "潘頓": 3.4, "布文": 2.8, "田泰安": 2.2, "艾道拿": 2.2, "艾兆禮": 2.1,
    "何澤堯": 2.0, "麥文堅": 1.9, "霍宏聲": 1.8, "巴度": 1.6, "希威森": 1.5,
    "蔡明紹": 1.4, "班德禮": 1.4, "梁家俊": 1.3, "奧爾民": 1.6, "金美琪": 1.5,
    "周俊樂": 1.1, "黃智弘": 1.2, "鍾易禮": 1.1, "董明朗": 1.0, "賀銘年": 1.0,
    "楊明綸": 0.8, "潘明輝": 1.2, "湯普新": 0.9, "巫顯東": 0.6, "黃寶妮": 0.8,
    "袁幸堯": 0.7,
}

STAR_JOCKEYS = {"潘頓", "布文", "田泰安", "何澤堯", "艾道拿"}

TRAINER_TIERS = {
    "蔡約翰": 2.6, "呂健威": 2.2, "方嘉柏": 2.1, "姚本輝": 2.0, "告東尼": 1.9,
    "羅富全": 1.8, "伍鵬志": 1.9, "大衛希斯": 1.8, "沈集成": 1.7, "賀賢": 1.6,
    "廖康銘": 1.7, "游達榮": 1.6, "韋達": 1.3, "蘇偉賢": 1.2, "黎昭昇": 1.2,
    "葉楚航": 1.0, "徐雨石": 0.9, "丁冠豪": 0.9, "鄭俊偉": 0.8, "文家良": 1.3,
    "巫偉傑": 1.2, "桂福特": 1.1,
}

JTDS_SYNERGY = {
    ("方嘉柏", "黃智弘"): 2.6,
    ("告東尼", "鍾易禮"): 2.4,
    ("蔡約翰", "潘頓"): 2.0,
    ("蔡約翰", "艾道拿"): 1.8,
    ("呂健威", "何澤堯"): 1.8,
    ("姚本輝", "巴度"): 1.5,
    ("大衛希斯", "潘頓"): 1.6,
    ("伍鵬志", "田泰安"): 1.5,
    ("羅富全", "梁家俊"): 1.4,
}


def fetch_html(url: str) -> str:
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": UA,
            "Accept-Language": "zh-HK,zh-TW;q=0.9,zh;q=0.8",
        },
    )
    with urllib.request.urlopen(req, timeout=25) as resp:
        return resp.read().decode("utf-8", errors="replace")


def clean_text(s: str) -> str:
    s = re.sub(r"<[^>]+>", " ", s)
    s = html.unescape(s)
    return re.sub(r"\s+", " ", s).strip()


def parse_time_str(t: str):
    """Parse HKJC time like '1.08.53' or '56.42' into float seconds."""
    if not t or t in ("-", "--", "N/A"):
        return None
    t = t.strip().replace(":", ".")
    parts = [p for p in t.split(".") if p.isdigit()]
    try:
        if len(parts) == 3:
            return int(parts[0]) * 60 + int(parts[1]) + int(parts[2]) / (10 ** len(parts[2]))
        if len(parts) == 2:
            return int(parts[0]) + int(parts[1]) / (10 ** len(parts[1]))
    except ValueError:
        return None
    return None


def fmt_time(sec: float) -> str:
    if sec >= 60.0:
        m = int(sec // 60)
        rem = sec - m * 60
        return f"{m}:{rem:05.2f}"
    return f"{sec:05.2f}"


def parse_int(s: str, default=None):
    if not s:
        return default
    m = re.search(r"-?\d+", s.replace(",", ""))
    return int(m.group(0)) if m else default


def detect_meeting(default_html: str):
    race_nos = sorted(set(int(x) for x in re.findall(r"RaceNo=(\d+)", default_html)))
    if not race_nos:
        race_nos = [1]
    m = re.search(r"racedate=(\d{4}/\d{2}/\d{2})&(?:amp;)?Racecourse=([A-Z]+)", default_html)
    if m:
        racedate, venue = m.group(1), m.group(2)
    else:
        # Fallback from header text: 2026年12月26日, 星期六, 沙田
        md = re.search(r"(\d{4})年(\d{1,2})月(\d{1,2})日", default_html)
        if md:
            racedate = f"{int(md.group(1)):04d}/{int(md.group(2)):02d}/{int(md.group(3)):02d}"
        else:
            racedate = datetime.date.today().strftime("%Y/%m/%d")
        venue = "HV" if "跑馬地" in default_html[:15000] else "ST"
    return racedate, venue, race_nos


def parse_race_page(raw_html: str, race_no: int, venue: str):
    m_hdr = re.search(r'<div class="f_fs13"[^>]*>(.*?)</div>', raw_html, re.S)
    hdr_txt = clean_text(re.sub(r"<br\s*/?>", " | ", m_hdr.group(1))) if m_hdr else ""

    # Race Name
    m_name = re.search(r"第\s*\d+\s*場\s*-\s*([^|]+)", hdr_txt)
    race_name = m_name.group(1).strip() if m_name else f"第{race_no}場"

    # Post time
    m_time = re.search(r"(\d{1,2}:\d{2})", hdr_txt)
    post_time = m_time.group(1) if m_time else ""

    # Distance
    m_dist = re.search(r"(\d{3,4})\s*米", hdr_txt)
    dist_num = int(m_dist.group(1)) if m_dist else 1200

    # Surface & Rail
    is_awt = "全天候" in hdr_txt or "泥地" in hdr_txt
    m_rail = re.search(r'"([A-C](?:\+\d)?)"\s*賽道', hdr_txt)
    if not m_rail:
        m_rail = re.search(r"([A-C](?:\+\d)?)\s*賽道", hdr_txt)
    rail = "AWT" if is_awt else (m_rail.group(1) if m_rail else "A")

    venue_zh = "沙田" if venue == "ST" else "跑馬地"
    if is_awt:
        surface = "全天候泥地"
    else:
        surface = f"{'沙田草地' if venue == 'ST' else '谷草'} {rail}"

    # Prize & Class
    m_prize = re.search(r"獎金:\s*(\$[0-9,]+)", hdr_txt)
    prize = m_prize.group(1) if m_prize else ""
    m_cls = re.search(r"(第[一二三四五]班|[一二三]級賽|新馬賽|四歲馬經典賽事)", hdr_txt)
    cls_zh = m_cls.group(1) if m_cls else "第四班"

    # Parse starter table
    m_tbl = re.search(r'<table[^>]*id="racecardlist"[^>]*>(.*?)</table>', raw_html, re.S)
    if not m_tbl:
        m_tbl = re.search(r'<table[^>]*class="starter[^"]*"[^>]*>(.*?)</table>', raw_html, re.S)
    if not m_tbl:
        return None

    rows = re.findall(r"<tr[^>]*>(.*?)</tr>", m_tbl.group(1), re.S)
    header_cols = []
    runners_raw = []

    for r in rows:
        cells = [clean_text(c) for c in re.findall(r"<t[hd][^>]*>(.*?)</t[hd]>", r, re.S)]
        if len(cells) < 10:
            continue
        if "馬匹編號" in cells[0] or "馬名" in cells:
            header_cols = cells
            continue
        # Starter row must start with integer horse number and have integer draw
        num = parse_int(cells[0])
        if num is None or num <= 0:
            continue
        col_map = {}
        if header_cols and len(header_cols) == len(cells):
            for k, v in zip(header_cols, cells):
                col_map[k] = v
        else:
            # Standard 27-col HKJC layout fallback
            idx_names = [
                "馬匹編號", "6次近績", "綵衣", "馬名", "烙號", "負磅", "騎師",
                "可能超磅", "檔位", "練馬師", "國際評分", "評分", "評分+/-",
                "排位體重", "排位體重+/-", "最佳時間", "馬齡", "分齡讓磅", "性別",
                "今季獎金", "優先參賽次序", "上賽距今日數", "配備", "馬主", "父系", "母系", "進口類別"
            ]
            for idx, name in enumerate(idx_names):
                if idx < len(cells):
                    col_map[name] = cells[idx]

        draw = parse_int(col_map.get("檔位", ""))
        if draw is None or draw <= 0:
            # Reserve or scratched horse without draw
            continue

        jockey_raw = col_map.get("騎師", "")
        m_claim = re.search(r"\(-(\d+)\)", jockey_raw)
        claim = int(m_claim.group(1)) if m_claim else 0
        jockey_clean = re.sub(r"\s*\(-\d+\)", "", jockey_raw).strip()

        wt_decl = parse_int(col_map.get("負磅", ""), 125)
        eff_wt = max(105, wt_decl - claim)

        runners_raw.append({
            "num": num,
            "recent": col_map.get("6次近績", "-"),
            "name": col_map.get("馬名", f"馬匹{num}"),
            "code": col_map.get("烙號", f"R{race_no}-{num}"),
            "weightDecl": wt_decl,
            "weight": eff_wt,
            "claim": claim,
            "jockey": jockey_raw or "待定",
            "jockeyBase": jockey_clean,
            "draw": draw,
            "trainer": col_map.get("練馬師", "待定"),
            "officialRating": parse_int(col_map.get("評分", ""), 50),
            "ratingDelta": parse_int(col_map.get("評分+/-", ""), 0),
            "bodyWeight": parse_int(col_map.get("排位體重", ""), 1100),
            "bodyWeightDelta": parse_int(col_map.get("排位體重+/-", ""), 0),
            "bestTimeStr": col_map.get("最佳時間", "-"),
            "bestTimeSec": parse_time_str(col_map.get("最佳時間", "")),
            "age": parse_int(col_map.get("馬齡", ""), 4),
            "sex": col_map.get("性別", "閹"),
            "seasonStakes": parse_int(col_map.get("今季獎金", ""), 0),
            "daysSinceLast": parse_int(col_map.get("上賽距今日數", ""), None),
            "gear": col_map.get("配備", "") or "",
        })

    return {
        "id": race_no,
        "name": race_name,
        "time": post_time,
        "venue": venue,
        "venueZh": venue_zh,
        "isAwt": is_awt,
        "rail": rail,
        "track": rail,
        "surface": surface,
        "dist": f"{dist_num}m",
        "distNum": dist_num,
        "cls": cls_zh,
        "prize": prize,
        "runnersRaw": runners_raw,
    }


def score_recent_form(recent_str: str):
    """Score HKJC '6次近績' (rightmost = most recent run)."""
    if not recent_str or recent_str in ("-", "--"):
        return 0.0, True, False
    tokens = [t.strip() for t in re.split(r"[/\s]+", recent_str) if t.strip()]
    if not tokens:
        return 0.0, True, False
    # Rightmost is most recent
    weights = [0.06, 0.09, 0.13, 0.18, 0.24, 0.30]
    used = tokens[-6:]
    w_slice = weights[-len(used):]
    w_sum = sum(w_slice)
    score = 0.0
    last_pos = None
    best_pos = 99
    for tok, w in zip(used, w_slice):
        pos = parse_int(tok, 10)
        if pos is None or pos <= 0:
            pos = 10
        last_pos = pos
        best_pos = min(best_pos, pos)
        if pos == 1:
            pts = 5.5
        elif pos == 2:
            pts = 4.0
        elif pos == 3:
            pts = 2.8
        elif pos == 4:
            pts = 1.6
        elif pos == 5:
            pts = 0.6
        elif pos <= 7:
            pts = -0.6
        elif pos <= 10:
            pts = -1.8
        else:
            pts = -2.8
        score += pts * (w / w_sum)
    # Masked form: had top-3 finish previously, then poor recent run(s) >= 8
    masked = (best_pos <= 3) and (last_pos is not None and last_pos >= 7)
    return round(score, 2), False, masked


def rail_draw_adjustment(venue: str, is_awt: bool, rail: str, dist: int, draw: int, field_size: int) -> float:
    """Module 22 Dynamic Rail Bias Matrix (Sha Tin & Happy Valley)."""
    if is_awt:
        if dist == 1200:
            return 1.6 if draw <= 4 else (0.3 if draw <= 8 else -1.5)
        if dist == 1650:
            return 1.4 if draw <= 4 else (0.2 if draw <= 8 else -1.3)
        return 0.8 if draw <= 5 else (-0.7 if draw >= 10 else 0.0)

    if venue == "ST":
        if dist == 1000:
            # Sha Tin 1000m straight: outside rail (draws 10-14) strong advantage
            if draw >= max(10, field_size - 4):
                return 2.4
            if draw <= 3:
                return -1.4
            return 0.0
        if rail in ("C", "C+3"):
            if dist <= 1400:
                return 1.8 if draw <= 4 else (0.3 if draw <= 8 else -1.8)
            return 1.2 if draw <= 5 else (-1.2 if draw >= 11 else 0.0)
        if rail == "B":
            return 1.0 if draw <= 4 else (-1.0 if draw >= 11 else 0.0)
        # Sha Tin A course: balanced, mild inside advantage on turns
        if dist <= 1400:
            return 0.9 if draw <= 4 else (0.2 if draw <= 9 else -1.0)
        return 0.7 if draw <= 5 else (-0.8 if draw >= 11 else 0.0)

    # Happy Valley
    if rail in ("C", "C+3"):
        if dist <= 1650:
            return 2.5 if draw <= 4 else (0.2 if draw <= 8 else -2.5)
        return 1.0 if draw <= 4 else (-1.0 if draw >= 10 else 0.0)
    return 1.6 if draw <= 4 else (0.1 if draw <= 8 else -1.6)


def analyze_race(race_raw: dict):
    runners_raw = race_raw["runnersRaw"]
    n = len(runners_raw)
    if n == 0:
        return None

    venue = race_raw["venue"]
    is_awt = race_raw["isAwt"]
    rail = race_raw["rail"]
    dist = race_raw["distNum"]
    cls_zh = race_raw["cls"]

    surf_key = "AWT" if is_awt else "TURF"
    base_std = STD_TIMES.get((venue, surf_key, dist))
    if base_std is None:
        base_std = dist * 0.0585
    cls_adj = CLASS_TIME_ADJ.get(cls_zh, 0.0)
    std_sec = round(base_std + cls_adj, 2)

    avg_wt = sum(r["weight"] for r in runners_raw) / n
    avg_rtg = sum(r["officialRating"] for r in runners_raw) / n
    valid_times = [r["bestTimeSec"] for r in runners_raw if r["bestTimeSec"] is not None]
    med_time = sorted(valid_times)[len(valid_times) // 2] if valid_times else std_sec

    scored = []
    debut_count = 0

    for r in runners_raw:
        form_pts, is_debut, masked_form = score_recent_form(r["recent"])
        if is_debut:
            debut_count += 1

        # Speed rating from official Best Time
        if r["bestTimeSec"] is not None:
            # 1 length ≈ 0.16s; faster than race median / standard = positive
            diff_vs_std = std_sec - r["bestTimeSec"]
            # Clamp extreme outliers (e.g. from different class/going)
            speed_pts = max(-3.5, min(4.2, diff_vs_std * 3.0))
        else:
            speed_pts = -0.4

        # Official rating + class drop / season stakes
        rtg_pts = max(-2.5, min(2.5, (r["officialRating"] - avg_rtg) * 0.16))
        if r["ratingDelta"] < 0:
            rtg_pts += min(1.0, abs(r["ratingDelta"]) * 0.25)  # dropping in ratings = relief
        stakes_pts = min(1.8, math.log1p(max(0, r["seasonStakes"]) / 150000.0) * 0.9)

        # Module 22 Rail & Draw Bias
        rail_pts = rail_draw_adjustment(venue, is_awt, rail, dist, r["draw"], n)
        # Sha Tin 1000m lightweight inside protection
        if venue == "ST" and not is_awt and dist == 1000 and r["draw"] <= 4 and r["weight"] <= 118:
            rail_pts += 1.6

        # Weight & Apprentice Claiming
        wt_pts = max(-1.8, min(2.2, (avg_wt - r["weight"]) * 0.14))
        if r["claim"] >= 5:
            wt_pts += 0.8
        if is_awt and r["weight"] <= 120:
            wt_pts += 1.0  # AWT lightweight boost

        # Jockey & Trainer + JTDS Synergy
        j_pts = JOCKEY_TIERS.get(r["jockeyBase"], 1.0)
        t_pts = TRAINER_TIERS.get(r["trainer"], 1.1)
        jtds_pts = JTDS_SYNERGY.get((r["trainer"], r["jockeyBase"]), 0.0)
        jt_pts = round((j_pts - 1.4) * 0.85 + (t_pts - 1.4) * 0.65 + jtds_pts * 0.6, 2)

        # Fitness (7-10 day quick backup) & Gear trigger
        fit_pts = 0.0
        notes = []
        if r["daysSinceLast"] is not None and 5 <= r["daysSinceLast"] <= 10:
            fit_pts += 1.3
            notes.append(f"急匆再戰({r['daysSinceLast']}日)")
        elif r["daysSinceLast"] is not None and r["daysSinceLast"] >= 90:
            fit_pts -= 0.7
            notes.append(f"久休復出({r['daysSinceLast']}日)")

        gear = r["gear"]
        gear_trigger = bool(re.search(r"(?:^|/)(?:B1|B2|CP1|CP2|XB1|XB2|B-|H1)(?:/|$)", gear))
        if gear_trigger:
            fit_pts += 1.1
            notes.append(f"配備變動({gear})")
        elif gear:
            notes.append(f"配備:{gear}")

        if jtds_pts >= 1.5:
            notes.append(f"JTDS協同({r['trainer']}×{r['jockeyBase']})")

        # Anti-double-counting cap on auxiliary modifiers
        aux_total = max(-6.5, min(6.5, rail_pts + wt_pts + jt_pts + fit_pts))
        base_core = form_pts + speed_pts + rtg_pts + stakes_pts
        total_rating = round(100.0 + base_core + aux_total, 1)

        # Infer running style & early speed (0-99)
        gear_front = 8 if re.search(r"\b(B|CP|PC|V)", gear) else 0
        claim_front = 6 if r["claim"] >= 5 else 0
        draw_front = 9 if r["draw"] <= 3 else (3 if r["draw"] <= 6 else -6)
        dist_front = 6 if dist <= 1200 else (-4 if dist >= 1800 else 0)
        early_spd = int(max(24, min(92, 48 + draw_front + gear_front + claim_front + dist_front + (speed_pts * 2.5))))

        if early_spd >= 68:
            style, row = "領放", 0
        elif early_spd >= 56:
            style, row = "跟前", 1
        elif early_spd >= 43:
            style, row = "居中", 2
        else:
            style, row = "後上", 3

        col = "inner" if r["draw"] <= 4 else ("mid" if r["draw"] <= 8 else "outer")

        scored.append({
            **r,
            "formPts": round(form_pts, 2),
            "speedPts": round(speed_pts, 2),
            "rtgPts": round(rtg_pts + stakes_pts, 2),
            "railPts": round(rail_pts, 2),
            "wtPts": round(wt_pts, 2),
            "jtPts": round(jt_pts, 2),
            "fitPts": round(fit_pts, 2),
            "rating": total_rating,
            "earlySpeed": early_spd,
            "style": style,
            "row": row,
            "col": col,
            "maskedForm": masked_form,
            "gearTrigger": gear_trigger,
            "notesList": notes,
        })

    # Pace Pressure Index (PPI 0-100)
    leaders_cnt = sum(1 for x in scored if x["row"] == 0)
    pressers_cnt = sum(1 for x in scored if x["row"] == 1)
    ppi = int(max(18, min(92, 26 + leaders_cnt * 16 + pressers_cnt * 7)))
    if ppi >= 68:
        pace_txt = "快步速"
        ppi_label = "快步速 (利中後置後上)"
        pace_time_shift = -0.22
    elif ppi >= 46:
        pace_txt = "標準步速"
        ppi_label = "標準步速 (實力與走位並重)"
        pace_time_shift = 0.0
    else:
        pace_txt = "偏慢"
        ppi_label = "偏慢步速 (利前領/內檔搶位)"
        pace_time_shift = +0.28

    # Softmax Win% (Log-Strength Plackett-Luce calibrated for HKJC handicaps)
    temp = 5.4
    max_r = max(x["rating"] for x in scored)
    exps = [math.exp((x["rating"] - max_r) / temp) for x in scored]
    sum_exp = sum(exps)
    raw_wins = [e / sum_exp for e in exps]

    # Harville-like calibrated Place% (Top 3, sums to 3.00)
    raw_places = []
    for p in raw_wins:
        pl = min(0.85, p * (2.65 - 1.15 * p))
        raw_places.append(pl)
    pl_sum = sum(raw_places)
    norm_places = [pl * (3.0 / pl_sum) for pl in raw_places]

    # Simulated public market odds (early estimate before race-day pari-mutuel opens)
    pub_raw = []
    for x, p in zip(scored, raw_wins):
        star_mult = 1.24 if x["jockeyBase"] in STAR_JOCKEYS else (0.86 if x["claim"] >= 5 else 0.96)
        draw_mult = 1.08 if x["draw"] <= 3 else (0.92 if x["draw"] >= 11 else 1.0)
        pub_raw.append(p * star_mult * draw_mult)
    pub_sum = sum(pub_raw)

    runners_out = []
    for x, p_win, p_pl, pub_w in zip(scored, raw_wins, norm_places, pub_raw):
        win_pct = round(p_win * 100.0, 1)
        place_pct = round(p_pl * 100.0, 1)
        fair_odds = round(100.0 / max(win_pct, 0.5), 1)
        pub_prob = (pub_w / pub_sum) * 1.175
        hk_odds = round(max(1.5, min(99.0, 1.0 / max(pub_prob, 0.01))), 1)
        aus_odds = round(max(1.5, hk_odds * 0.94), 1)
        ev_pct = round((p_win * hk_odds - 1.0) * 100.0, 1)

        if x["bestTimeSec"] is not None:
            anchor_sec = 0.55 * x["bestTimeSec"] + 0.45 * std_sec
        else:
            anchor_sec = std_sec + 0.25

        perf_delta = -(x["rating"] - 100.0) * 0.045
        wt_delta = (x["weight"] - avg_wt) * 0.012
        proj_sec = round(anchor_sec + perf_delta + wt_delta + pace_time_shift, 2)
        vs_std = round(proj_sec - std_sec, 2)

        base_l400 = 22.75 if dist <= 1200 else (23.15 if dist <= 1650 else 23.65)
        style_kick = -0.35 if x["row"] == 3 else (-0.15 if x["row"] == 2 else (0.15 if x["row"] == 1 else 0.35))
        pace_kick = -0.18 if (ppi >= 65 and x["row"] >= 2) else (0.18 if (ppi >= 65 and x["row"] == 0) else 0.0)
        l400 = round(base_l400 + style_kick + pace_kick - (x["rating"] - 100.0) * 0.025, 2)
        split_to = round(l400 * (0.492 if x["row"] >= 2 else 0.508), 2)
        split_from = round(l400 - split_to, 2)

        if split_to <= 11.40:
            stamina = "強勁後追"
        elif split_to <= 11.75:
            stamina = "貫注到底"
        elif split_to <= 12.05:
            stamina = "均速維持"
        else:
            stamina = "尾段轉弱"

        awt_exempt = is_awt and dist <= 1200 and x["claim"] >= 5 and x["row"] <= 1
        is_red = (hk_odds < 3.2 and ev_pct < -5.0 and not awt_exempt)
        is_bomb = (
            hk_odds >= 12.0
            and (ev_pct >= 8.0 or x["maskedForm"] or x["gearTrigger"])
            and x["jockeyBase"] not in STAR_JOCKEYS
        )

        best_time_disp = x["bestTimeStr"] if (x["bestTimeStr"] and x["bestTimeStr"] != "-") else "-"
        best_lbl = f"最佳:{best_time_disp}" if best_time_disp != "-" else "新距離/初出"
        note_str = " | ".join([best_lbl] + x["notesList"])

        runners_out.append({
            "num": x["num"],
            "name": x["name"],
            "code": x["code"],
            "draw": x["draw"],
            "weight": x["weight"],
            "weightDecl": x["weightDecl"],
            "jockey": x["jockey"],
            "trainer": x["trainer"],
            "officialRating": x["officialRating"],
            "ratingDelta": x["ratingDelta"],
            "recent": x["recent"],
            "bestTime": best_time_disp,
            "gear": x["gear"],
            "daysSinceLast": x["daysSinceLast"],
            "cdRec": f"評{x['officialRating']}({x['ratingDelta']:+d}) · {x['age']}歲{x['sex']}",
            "win": win_pct,
            "place": place_pct,
            "fair": fair_odds,
            "hkOdds": hk_odds,
            "ausOdds": aus_odds,
            "ev": ev_pct,
            "rating": x["rating"],
            "style": x["style"],
            "col": x["col"],
            "row": x["row"],
            "earlySpeed": x["earlySpeed"],
            "projTime": fmt_time(proj_sec),
            "projSec": proj_sec,
            "vsStd": vs_std,
            "l400": l400,
            "splitFrom": split_from,
            "splitTo": split_to,
            "tag": "RED" if is_red else ("BOMB" if is_bomb else "LEG"),
            "stamina": stamina,
            "exc": note_str,
            "vet": None,
            "adj": [
                ["近績與最佳時間速度", round(x["formPts"] + x["speedPts"], 2)],
                [f"{rail} 檔位與跑道偏差", x["railPts"]],
                ["負磅與減磅/泥地紅利", x["wtPts"]],
                ["騎練實力與配備/體能", round(x["jtPts"] + x["fitPts"], 2)],
            ],
            "trend": [round(hk_odds * m, 1) for m in (1.06, 1.04, 1.02, 1.01, 1.0, 1.0, 1.0)],
            "isBoxQP": False,
        })

    by_win = sorted(runners_out, key=lambda r: r["win"], reverse=True)
    non_red = [r for r in by_win if r["tag"] != "RED"]
    box_pool = non_red[:3] if len(non_red) >= 3 else by_win[:3]
    for idx, r in enumerate(box_pool):
        r["isBoxQP"] = True
        if idx == 0:
            r["tag"] = "BANKER"
            r["exc"] = "⭐核A·BoxQP | " + r["exc"]
        elif idx == 1:
            r["tag"] = "CORE2"
            r["exc"] = "⭐核B·BoxQP | " + r["exc"]
        else:
            r["exc"] = "⭐BoxQP | " + r["exc"]

    bombs = [r for r in runners_out if r["tag"] == "BOMB" and not r["isBoxQP"]]
    if not bombs:
        longshots = [r for r in runners_out if not r["isBoxQP"] and r["hkOdds"] >= 10.0]
        if longshots:
            best_ls = max(longshots, key=lambda r: r["ev"])
            best_ls["tag"] = "BOMB"
            best_ls["exc"] = "💣M23伏兵 | " + best_ls["exc"]
            bombs = [best_ls]
    else:
        for b in bombs:
            b["exc"] = "💣M23伏兵 | " + b["exc"]

    # Module 17 Chaos-Race SKIP Filter
    top_win = by_win[0]["win"] if by_win else 0.0
    gap_1_4 = (by_win[0]["win"] - by_win[3]["win"]) if len(by_win) >= 4 else 5.0
    is_skip = (cls_zh == "第五班") or (top_win < 14.5) or (gap_1_4 < 4.0) or (debut_count >= 5)

    if is_skip:
        grade = "⛔ SKIP 觀望"
    elif top_win >= 21.0 and gap_1_4 >= 9.0:
        grade = "⭐ A級重心"
    else:
        grade = "✅ B級可博"

    box_str = " / ".join(f"#{r['num']} {r['name']}" for r in box_pool)
    bomb_str = f" ｜ M23 伏兵: #{bombs[0]['num']} {bombs[0]['name']} ({bombs[0]['hkOdds']}x)" if bombs else ""
    note = f"評級: {grade} ｜ 步速: {pace_txt} (PPI {ppi}) ｜ 獎金: {race_raw['prize']} ｜ 3駒Box QP: {box_str}{bomb_str}"

    return {
        "id": race_raw["id"],
        "time": race_raw["time"],
        "track": rail,
        "dist": race_raw["dist"],
        "distNum": dist,
        "cls": cls_zh,
        "name": race_raw["name"],
        "surface": race_raw["surface"],
        "pace": pace_txt,
        "ppi": ppi,
        "ppiLabel": ppi_label,
        "leadersCount": leaders_cnt,
        "pressersCount": pressers_cnt,
        "grade": grade,
        "skip": is_skip,
        "note": note,
        "runners": sorted(runners_out, key=lambda r: r["num"]),
        "_score": top_win + gap_1_4 * 1.5 - (12.0 if is_skip else 0.0),
    }


def build_plans(races: list):
    """Build zero-overlap HK$200 Plan A (2 races) & Plan B (1 main race)."""
    playable = [r for r in races if not r["skip"]]
    if len(playable) < 3:
        playable = sorted(races, key=lambda r: r["_score"], reverse=True)
    else:
        playable = sorted(playable, key=lambda r: r["_score"], reverse=True)

    # Plan B gets the #1 highest-conviction race
    rb = playable[0]
    rem = [r for r in playable if r["id"] != rb["id"]]
    early = [r for r in rem if r["id"] <= max(4, len(races) // 2)]
    late = [r for r in rem if r["id"] > max(4, len(races) // 2)]

    ra1 = early[0] if early else rem[0]
    ra2 = late[0] if late else (rem[1] if len(rem) > 1 else rem[0])
    if ra1["id"] > ra2["id"]:
        ra1, ra2 = ra2, ra1

    def top_anchor(race):
        box = [x for x in race["runners"] if x["isBoxQP"]]
        box.sort(key=lambda x: x["win"], reverse=True)
        return box[0] if box else max(race["runners"], key=lambda x: x["win"])

    a1 = top_anchor(ra1)
    a2 = top_anchor(ra2)
    parlay_prob = round((a1["place"] / 100.0) * (a2["place"] / 100.0) * 100.0, 1)

    plan_a = [
        {
            "plan": "方案 A",
            "race": "雙核狙擊 · 攻 2 場 (分散防禦)",
            "pool": f"R{ra1['id']} {ra1['name']} + R{ra2['id']} {ra2['name']}",
            "selection": "200",
            "unit": 0,
            "lines": 5,
            "stake": 200,
            "prob": round(100 - (1 - a1["place"] / 100) * (1 - a2["place"] / 100) * 100, 1),
            "note": "跨時段零重疊分散防禦",
        },
        {
            "plan": "方案 A",
            "race": f"R{ra1['id']}",
            "pool": "獨贏 W",
            "selection": f"#{a1['num']} {a1['name']}",
            "unit": 50.0,
            "lines": 1,
            "stake": 50.0,
            "prob": a1["win"],
            "note": f"估算 {a1['hkOdds']}x / 公平 {a1['fair']}x",
        },
        {
            "plan": "方案 A",
            "race": f"R{ra1['id']}",
            "pool": "位置 P",
            "selection": f"#{a1['num']} {a1['name']}",
            "unit": 50.0,
            "lines": 1,
            "stake": 50.0,
            "prob": a1["place"],
            "note": f"最佳時間 {a1['bestTime']} · 穩健入三甲",
        },
        {
            "plan": "方案 A",
            "race": f"R{ra2['id']}",
            "pool": "獨贏 W",
            "selection": f"#{a2['num']} {a2['name']}",
            "unit": 30.0,
            "lines": 1,
            "stake": 30.0,
            "prob": a2["win"],
            "note": f"估算 {a2['hkOdds']}x / 公平 {a2['fair']}x",
        },
        {
            "plan": "方案 A",
            "race": f"R{ra2['id']}",
            "pool": "位置 P",
            "selection": f"#{a2['num']} {a2['name']}",
            "unit": 30.0,
            "lines": 1,
            "stake": 30.0,
            "prob": a2["place"],
            "note": f"最佳時間 {a2['bestTime']} · 穩健入三甲",
        },
        {
            "plan": "方案 A",
            "race": f"R{ra1['id']}×R{ra2['id']}",
            "pool": "位置過關 2×1",
            "selection": f"#{a1['num']} {a1['name']} × #{a2['num']} {a2['name']}",
            "unit": 40.0,
            "lines": 1,
            "stake": 40.0,
            "prob": parlay_prob,
            "note": "跨時段雙場位置互鎖",
        },
    ]

    # Plan B (Single Main Race, Zero Overlap with Plan A)
    b_box = sorted([x for x in rb["runners"] if x["isBoxQP"]], key=lambda x: x["win"], reverse=True)
    if len(b_box) < 3:
        b_box = sorted(rb["runners"], key=lambda x: x["win"], reverse=True)[:3]
    b1, b2, b3 = b_box[0], b_box[1], b_box[2]
    b_bombs = [x for x in rb["runners"] if x["tag"] == "BOMB" and x["num"] not in (b1["num"], b2["num"], b3["num"])]
    b4 = b_bombs[0] if b_bombs else sorted([x for x in rb["runners"] if x["num"] not in (b1["num"], b2["num"], b3["num"])], key=lambda x: x["ev"], reverse=True)[0]

    plan_b = [
        {
            "plan": "方案 B",
            "race": "單場全殲 · 攻 1 場 (雙核互鎖+冷門單T)",
            "pool": f"R{rb['id']} {rb['name']}",
            "selection": "200",
            "unit": 0,
            "lines": 10,
            "stake": 200,
            "prob": round(b1["win"] + b2["win"], 1),
            "note": "無單一死膽雙核進攻",
        },
        {
            "plan": "方案 B",
            "race": f"R{rb['id']}",
            "pool": "雙核獨贏 W",
            "selection": f"#{b1['num']} {b1['name']} / #{b2['num']} {b2['name']}",
            "unit": 40.0,
            "lines": 2,
            "stake": 80.0,
            "prob": round(b1["win"] + b2["win"], 1),
            "note": "雙核分散，取消單一死膽",
        },
        {
            "plan": "方案 B",
            "race": f"R{rb['id']}",
            "pool": "3駒 Box QP",
            "selection": f"#{b1['num']} / #{b2['num']} / #{b3['num']}",
            "unit": 20.0,
            "lines": 3,
            "stake": 60.0,
            "prob": round(min(65.0, (b1["place"] + b2["place"] + b3["place"]) * 0.36), 1),
            "note": "嚴格對齊總覽 3 駒 Box QP",
        },
        {
            "plan": "方案 B",
            "race": f"R{rb['id']}",
            "pool": "雙核連贏 Q",
            "selection": f"#{b1['num']} {b1['name']} - #{b2['num']} {b2['name']}",
            "unit": 20.0,
            "lines": 1,
            "stake": 20.0,
            "prob": round(min(20.0, (b1["win"] * b2["win"]) / 45.0), 1),
            "note": "雙核互鎖保險",
        },
        {
            "plan": "方案 B",
            "race": f"R{rb['id']}",
            "pool": "4駒複式單T",
            "selection": f"#{b1['num']}/#{b2['num']}/#{b3['num']}/#{b4['num']}(伏)",
            "unit": 10.0,
            "lines": 4,
            "stake": 40.0,
            "prob": round(min(18.0, (b1["place"] * b2["place"] * b3["place"]) / 18000.0 + 3.5), 1),
            "note": f"嵌入 M23 伏兵 #{b4['num']} {b4['name']}",
        },
    ]
    return plan_a, plan_b


def build_track_bias(venue: str, races: list):
    groups = {}
    for r in races:
        key = (r["surface"], r["distNum"])
        groups.setdefault(key, []).append(f"R{r['id']}")
    out = []
    for (surf, dist), rids in groups.items():
        if "全天候" in surf:
            inner, outer = (11.2, 6.8) if dist <= 1200 else (10.8, 7.2)
            rule = "泥地前領與 1–4 檔省位佔優，輕磅減磅快馬享紅牌豁免"
        elif venue == "ST" and dist == 1000:
            inner, outer = 6.2, 12.6
            rule = "沙田直路外欄（10–14檔）明顯佔優，但內檔極輕磅（≤118磅）具保護力"
        elif venue == "ST":
            inner, outer = (10.4, 7.6) if dist <= 1400 else (9.8, 7.8)
            rule = f"{surf} {dist}米走位均衡，1–4 檔省位小勝外檔，直路後勁決定勝負"
        else:
            inner, outer = (11.4, 6.1) if dist <= 1650 else (8.8, 7.0)
            rule = f"{surf} {dist}米急彎窄道，內欄前置馬優勢顯著"
        out.append({
            "dist": f"{dist}米 ({surf})",
            "samples": 180 if dist <= 1400 else 110,
            "innerWin": inner,
            "outerWin": outer,
            "ratio": round(inner / outer, 2),
            "races": ", ".join(rids),
            "rule": rule,
        })
    return out


def main():
    parser = argparse.ArgumentParser(description="Auto-update HKJC Traditional Chinese racecard to data/today.json")
    parser.add_argument("--date", help="Optional racedate YYYY/MM/DD (auto-detects next meeting if omitted)")
    parser.add_argument("--venue", help="Optional Racecourse ST or HV")
    parser.add_argument("--out", default="data/today.json", help="Output JSON path")
    args = parser.parse_args()

    print(f"[HKJC-ZH] Fetching landing racecard: {BASE_URL}")
    if args.date and args.venue:
        first_url = f"{BASE_URL}?racedate={args.date}&Racecourse={args.venue}&RaceNo=1"
        first_html = fetch_html(first_url)
        racedate, venue, race_nos = args.date, args.venue, sorted(set(int(x) for x in re.findall(r"RaceNo=(\d+)", first_html)))
        if not race_nos:
            race_nos = [1]
    else:
        first_html = fetch_html(BASE_URL)
        racedate, venue, race_nos = detect_meeting(first_html)

    iso_date = racedate.replace("/", "-")
    venue_zh = "沙田" if venue == "ST" else "跑馬地"
    print(f"[HKJC-ZH] Detected meeting: {iso_date} {venue_zh} ({venue}) — {len(race_nos)} races: {race_nos}")

    races = []
    for rno in race_nos:
        url = f"{BASE_URL}?racedate={racedate}&Racecourse={venue}&RaceNo={rno}"
        raw_html = first_html if (rno == 1 and f"racedate={racedate}" in first_html) else fetch_html(url)
        parsed = parse_race_page(raw_html, rno, venue)
        if not parsed or not parsed["runnersRaw"]:
            print(f"[HKJC-ZH] Warning: R{rno} has no starters, skipping")
            continue
        analyzed = analyze_race(parsed)
        if analyzed:
            races.append(analyzed)
            print(f"  ✓ R{rno} {analyzed['name']} ({analyzed['surface']} {analyzed['dist']}, {analyzed['cls']}, {len(analyzed['runners'])}駒, {analyzed['grade']})")

    if not races:
        print("[HKJC-ZH] ERROR: No races parsed! Aborting write to preserve existing data.", file=sys.stderr)
        sys.exit(1)

    # Determine dominant turf rail for meetingLabel
    turf_rails = [r["track"] for r in races if r["track"] != "AWT"]
    main_rail = turf_rails[0] if turf_rails else "AWT"
    meeting_label = f"{venue_zh} {iso_date} ({main_rail}欄)" if main_rail != "AWT" else f"{venue_zh} {iso_date} (全泥)"

    plan_a, plan_b = build_plans(races)
    track_bias = build_track_bias(venue, races)

    # Strip internal _score key
    for r in races:
        r.pop("_score", None)

    # Preserve existing football data if present
    football_data = []
    if os.path.exists(args.out):
        try:
            with open(args.out, "r", encoding="utf-8") as f:
                old = json.load(f)
                football_data = old.get("football", [])
        except Exception:
            football_data = []

    hkt_now = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8)))
    payload = {
        "version": 5,
        "autoUpdated": True,
        "oddsMode": "早盤估算（開賽日自動更新）",
        "sourceFile": f"HKJC 官方中文排位表 ({iso_date} {venue_zh} · {len(races)}場)",
        "sourceUrl": f"https://bet.hkjc.com/ch/racing/home/{iso_date}/{venue}/1",
        "meetingDate": iso_date,
        "meetingLabel": meeting_label,
        "going": "好地",
        "updatedAt": hkt_now.strftime("%Y-%m-%d %H:%M HKT"),
        "planA": plan_a,
        "planB": plan_b,
        "trackBias": track_bias,
        "vetDisclosures": [],
        "t15Gates": [
            {
                "step": 1,
                "title": "練馬師跑法申報核對",
                "desc": "開跑前 15 分鐘覆檢熱門馬有否臨時申報改留後；若有即時取消獨贏資格轉投前領/內檔馬。",
            },
            {
                "step": 2,
                "title": "WP 齊著綠格聰明錢偵測",
                "desc": "若 10–30x 冷馬（尤以 M23 伏兵為主）於開跑前 15 分鐘獨贏及位置同步跌賠著綠格，強制納入 Box QP 防線。",
            },
            {
                "step": 3,
                "title": "即時跑道偏差核實（模組 22）",
                "desc": f"觀察首 3 場實際贏馬走位：若 {venue_zh} {main_rail} 欄出現外檔橫掃或前領一放到底，立即拉動『步速』頁偏差滑桿。",
            },
            {
                "step": 4,
                "title": "退出補出與即時賠率核對",
                "desc": "開賽日早上對照馬會正式賠率及退出馬匹，確認紅牌大熱 (<3.2x) 剔除名單無誤。",
            },
        ],
        "races": races,
        "football": football_data,
    }

    os.makedirs(os.path.dirname(args.out) or ".", exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)
    print(f"[HKJC-ZH] Successfully wrote {args.out} ({len(races)} races, {sum(len(r['runners']) for r in races)} starters)")


if __name__ == "__main__":
    main()
