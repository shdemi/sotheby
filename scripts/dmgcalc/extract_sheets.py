"""
Reads the CN community damage spreadsheets in data/dmg_calc_data/*.xlsx and writes
data/dmg_calc_teams.json for the DMG Calc board (Team DPR tab and the Build Lab presets).

    pip install openpyxl
    python scripts/dmgcalc/extract_sheets.py

What is kept, per workbook (one workbook = one team):
  * every "<name>属性" sheet: the member's build inputs (base ATK, Technic, pattern,
    resonance level, piece counts, psychube stats, in-combat stats);
  * every damage sheet ("N塑造" or "伤害计算（…N塑…）"): boss stats, and one row per
    action with the factors the sheet multiplied together, plus the damage it cached;
  * the "塑造提升" sheet (DPR per portrait), the rotation sheets (循环 / 行动轴) as text
    grids and the buff summary sheet.

Each action row stores the factors in a form the browser can re-evaluate when the
user edits the boss (DEF, DMG reduction, Crit DEF):
    dmg = atkDef * (1 + dmgNet) * critTerm * k
where atkDef = atkSum - def * defCoef. `k` is whatever else the sheet multiplied in
(might, multiplier, afflatus, hits, special cases), solved from the cached damage, so
with the sheet's own boss the browser reproduces the sheet's damage exactly.
"""
import json
import os
import re
import sys

import openpyxl

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
SRC = os.path.join(ROOT, "data", "dmg_calc_data")
OUT = os.path.join(ROOT, "data", "dmg_calc_teams.json")

# Workbook -> team id and display metadata. The variant label is what the sheet
# itself calls the setup; names are filled from data/name_map.json.
TEAMS = [
    {"file": "【4.1】位移计算表.xlsx", "id": "evelyn-displacement", "patch": "4.1", "focus": "伊芙琳",
     "title": {"en": "Evelyn Displacement", "cn": "伊芙琳 位移队", "vi": "Evelyn Dịch chuyển"}},
    {"file": "【3.9】伊戈尔计算表.xlsx", "id": "igor-burn", "patch": "3.9", "focus": "伊戈尔",
     "title": {"en": "Igor Burn", "cn": "伊戈尔 燃烧队", "vi": "Igor Thiêu đốt"}},
    {"file": "3.9珐琅眼术具计算表.xlsx", "id": "coppelia-tools", "patch": "3.9", "focus": "珐琅眼",
     "title": {"en": "Coppélia Incant Tools", "cn": "珐琅眼 术具队", "vi": "Coppélia Thuật cụ"}},
    {"file": "余辉计算表-紫水晶.xlsx", "id": "beryl-afterglow-purple", "patch": "", "focus": "贝丽尔",
     "title": {"en": "Beryl Afterglow (Purple Crystal)", "cn": "贝丽尔 余辉队（紫水晶）", "vi": "Beryl Dư huy (Thủy tinh tím)"}},
    {"file": "余辉计算表-蓝水晶.xlsx", "id": "beryl-afterglow-blue", "patch": "", "focus": "贝丽尔",
     "title": {"en": "Beryl Afterglow (Blue Crystal)", "cn": "贝丽尔 余辉队（蓝水晶）", "vi": "Beryl Dư huy (Thủy tinh xanh)"}},
]

PIECE_KEYS = {
    "L": "L", "J": "J", "S": "S", "O": "O", "T/I": "TI", "三格": "tri", "双格": "duo",
    "增伤单格": "dmg1", "减伤单格": "red1", "Z": "Z",
}
STAT_COLS = ["atkPct", "dmgBonus", "critRate", "critDmg", "incantMight", "ultMight", "pen"]


def load_names():
    with open(os.path.join(ROOT, "data", "name_map.json"), encoding="utf-8") as fh:
        char = json.load(fh)["character"]
    inv = {v: k for k, v in char.items()}
    inv.setdefault("J", "J")
    return inv


def load_patterns():
    with open(os.path.join(ROOT, "data", "character_stats.json"), encoding="utf-8") as fh:
        pats = json.load(fh)["patterns"]
    zh = {}
    for shape in pats.values():
        for en, row in shape.items():
            if row.get("nameZh"):
                zh[row["nameZh"]] = en
    return zh


def num(v):
    if isinstance(v, bool) or v is None:
        return None
    if isinstance(v, (int, float)):
        return float(v)
    return None


def text(v):
    if v is None:
        return ""
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    return str(v).strip()


def cell_formula(ws_f, coord):
    v = ws_f[coord].value
    v = getattr(v, "text", v)
    return v if isinstance(v, str) else ""


def parse_member_sheet(ws, names, patterns):
    """`<name>属性`: inputs and the stats the damage sheets read."""
    g = lambda c: ws[c].value
    pieces = {}
    for r in range(9, 19):
        label = text(g(f"B{r}"))
        key = PIECE_KEYS.get(label)
        if key:
            pieces[key] = int(num(g(f"J{r}")) or 0)
    main_pattern_zh = text(g("B8"))
    psychube = {k: num(g(f"{col}22")) or 0 for k, col in zip(["atk"] + STAT_COLS, "BCDEFGHI")}
    triggered = {k: num(g(f"{col}30")) or 0 for k, col in zip(["atk"] + STAT_COLS, "BCDEFGHI")}
    def stats(row):
        return {
            "atk": num(g(f"B{row}")) or 0,
            "dmgBonus": num(g(f"C{row}")) or 0,
            "critRate": num(g(f"D{row}")) or 0,
            "critDmg": num(g(f"E{row}")) or 0,
            "incantMight": num(g(f"F{row}")) or 0,
            "ultMight": num(g(f"G{row}")) or 0,
            "pen": num(g(f"H{row}")) or 0,
        }
    return {
        "baseAtk": num(g("C3")) or 0,
        "technic": num(g("C4")) or 0,
        "insight2": {"stat": text(g("E3")), "value": num(g("F3")) or 0},
        "shapeZh": text(g("L4")),
        "resonance": int(num(g("L6")) or 15),
        "cells": int(num(g("J6")) or 0),
        "pattern": patterns.get(main_pattern_zh, main_pattern_zh),
        "patternZh": main_pattern_zh,
        "pieces": pieces,
        "psychube": psychube,
        "triggered": triggered,
        "preBattle": stats(26),
        "inBattle": stats(34),
    }


HEADER_KEYS = {
    "回合": "turn", "行动": "action", "暴击技巧": "technic", "攻击": "atk", "防御": "def",
    "穿透率": "pen", "攻防项总计": "atkDef", "创伤加成": "dmg", "受创减免": "red",
    "增伤项总计": "dmgNet", "暴击率": "cr", "暴击创伤": "cd", "暴击防御": "cdef",
    "术法威力": "incant", "仪式威力": "ult", "倍率": "mult", "克制": "aff", "次数": "hits", "伤害": "out",
}


def header_map(ws, row):
    cols = []
    for c in ws[row]:
        if c.value is None:
            continue
        label = re.sub(r"\s+", "", text(c.value))
        key = HEADER_KEYS.get(label)
        if key:
            cols.append((c.column, key))
    return cols


def group_total(ws, sub_row, start, end):
    """Column of the '总计' sub-header inside [start, end], else None."""
    for col in range(start, end + 1):
        if re.sub(r"\s+", "", text(ws.cell(sub_row, col).value)) == "总计":
            return col
    return None


def parse_damage_sheet(ws, ws_f, member_names_zh, names):
    boss = {}
    for r in range(2, 8):
        label = text(ws.cell(r, 2).value)
        val = num(ws.cell(r, 3).value)
        if label == "防御":
            boss["def"] = val
        elif label == "攻击":
            boss["atk"] = val
        elif label == "受创减免":
            boss["dmgRed"] = val
        elif label == "暴击防御":
            boss["critDef"] = val
    # Result block: total damage, DPR and turn count.
    total = dpr = None
    turns = None
    for r in range(2, 8):
        for c in range(4, 8):
            label = text(ws.cell(r, c).value)
            val = num(ws.cell(r, c + 1).value)
            if label.endswith("总伤害") and val is not None:
                total = val
                m = re.match(r"(\d+)T", label)
                if m:
                    turns = int(m.group(1))
            elif label == "DPR" and val is not None:
                dpr = val
                f = cell_formula(ws_f, ws.cell(r, c + 1).coordinate)
                m = re.search(r"/(\d+)\s*$", f)
                if m and not turns:
                    turns = int(m.group(1))

    rows = []
    captured = set()
    out_cols = set()
    r = 1
    max_row = ws.max_row
    while r <= max_row:
        label = text(ws.cell(r, 2).value)
        if label in member_names_zh and r + 1 <= max_row:
            hdr = header_map(ws, r + 1)
            if any(k == "out" for _, k in hdr):
                member = label
                cols = dict((k, c) for c, k in hdr)
                order = [c for c, _ in hdr]
                def span(key):
                    start = cols[key]
                    later = [c for c in order if c > start]
                    end = (later[0] - 1) if later else start
                    return start, end
                sub = r + 2
                rr = r + 3
                while rr <= max_row:
                    action = text(ws.cell(rr, cols["action"]).value)
                    out_val = num(ws.cell(rr, cols["out"]).value)
                    if not action or out_val is None:
                        break
                    captured.add(rr)
                    out_cols.add(cols["out"])
                    row = {"member": names.get(member, member), "memberZh": member, "action": action, "dmg": out_val}
                    if "turn" in cols:
                        row["turn"] = text(ws.cell(rr, cols["turn"]).value)
                    a0, a1 = span("atk")
                    atk_sum = sum(num(ws.cell(rr, c).value) or 0 for c in range(a0, a1 + 1))
                    atk_def = num(ws.cell(rr, cols["atkDef"]).value) or 0
                    bdef = boss.get("def") or 0
                    row["atkSum"] = atk_sum
                    row["atkDef"] = atk_def
                    row["defCoef"] = (atk_sum - atk_def) / bdef if bdef else 0
                    d0, d1 = span("dmg")
                    dmg_total_col = group_total(ws, sub, d0, d1)
                    if "dmgNet" in cols:
                        dmg_net = num(ws.cell(rr, cols["dmgNet"]).value) or 0
                    else:
                        dmg_tot = num(ws.cell(rr, dmg_total_col or d0).value) or 0
                        red = num(ws.cell(rr, cols["red"]).value) or 0 if "red" in cols else 0
                        dmg_net = dmg_tot - red
                    row["dmgNet"] = dmg_net
                    c0, c1 = span("cr")
                    crc = group_total(ws, sub, c0, c1) or c0
                    row["critRate"] = num(ws.cell(rr, crc).value) or 0
                    k0, k1 = span("cd")
                    cdc = group_total(ws, sub, k0, k1) or k0
                    cd_total = num(ws.cell(rr, cdc).value) or 0
                    if "cdef" in cols:  # separate Crit DEF column, subtracted in the formula
                        cd_total -= num(ws.cell(rr, cols["cdef"]).value) or 0
                    row["critDmgNet"] = cd_total
                    for key in ("incant", "ult"):
                        if key in cols:
                            s0, s1 = span(key)
                            tc = group_total(ws, sub, s0, s1) or s0
                            row[key + "Might"] = num(ws.cell(rr, tc).value) or 0
                    for key in ("mult", "aff", "hits"):
                        if key in cols:
                            v = num(ws.cell(rr, cols[key]).value)
                            row[key] = v if v is not None else 1
                    formula = cell_formula(ws_f, ws.cell(rr, cols["out"]).coordinate)
                    if "IF(" in formula.upper():
                        crit_mode = "expected"
                    else:
                        cd_letter = openpyxl.utils.get_column_letter(cdc)
                        crit_mode = "always" if re.search(rf"\b{cd_letter}{rr}\b", formula) else "none"
                    row["critMode"] = crit_mode
                    rows.append(row)
                    rr += 1
                r = rr
                continue
        r += 1

    # Rows outside the member blocks, in the damage column: Hedone's copy damage (a share of
    # every other row) and fixed extras such as burn or halo ticks ("特殊" in the Afterglow sheets).
    for col in sorted(out_cols):
        for rr in range(1, max_row + 1):
            if rr in captured:
                continue
            val = num(ws.cell(rr, col).value)
            if val is None:
                continue
            label = text(ws.cell(rr, col - 1).value)
            f = cell_formula(ws_f, ws.cell(rr, col).coordinate)
            if label == "复制伤害":
                m = re.search(r"\*\s*([0-9.]+)\s*(%?)\s*$", f)
                ratio = float(m.group(1)) / (100 if m and m.group(2) else 1) if m else None
                rows.append({"member": None, "memberZh": None, "action": label, "dmg": val, "derived": "copy", "ratio": ratio})
            else:
                rows.append({"member": None, "memberZh": None, "action": label or "—", "dmg": val, "derived": "fixed"})
    plain = [x for x in rows if not x.get("derived")]
    summed = sum(x["dmg"] for x in rows)
    if total is None:
        total = summed
    if not turns and dpr:
        turns = round(total / dpr)
    return {"boss": boss, "turns": turns, "total": total, "dpr": dpr if dpr else (total / turns if turns else total), "rows": rows,
            "check": {"sumRows": summed, "sheetTotal": total}}


def portrait_of(sheet_name):
    m = re.search(r"(\d)塑", sheet_name)
    return m.group(1) if m else None


def grid(ws, max_cols=16):
    out = []
    for row in ws.iter_rows(max_col=max_cols):
        vals = [text(c.value) for c in row]
        while vals and not vals[-1]:
            vals.pop()
        if vals and vals[0] == "":
            vals = vals[1:]  # the sheets leave column A empty
        out.append(vals)
    while out and not any(out[-1]):
        out.pop()
    while out and not any(out[0]):
        out.pop(0)
    return out


def main():
    names = load_names()
    patterns = load_patterns()
    teams = []
    for meta in TEAMS:
        path = os.path.join(SRC, meta["file"])
        if not os.path.exists(path):
            print("missing", path, file=sys.stderr)
            continue
        wb_v = openpyxl.load_workbook(path, data_only=True)
        wb_f = openpyxl.load_workbook(path, data_only=False)
        members = []
        member_zh = []
        for name in wb_v.sheetnames:
            if name.endswith("属性"):
                zh = name[: -len("属性")]
                member_zh.append(zh)
                m = parse_member_sheet(wb_v[name], names, patterns)
                m["name"] = names.get(zh, zh)
                m["nameZh"] = zh
                members.append(m)
        portraits = {}
        for name in wb_v.sheetnames:
            p = portrait_of(name)
            if p is None or "行动轴" in name or name == "塑造提升":
                continue
            ws = wb_v[name]
            if not any(text(ws.cell(r, 2).value) == "防御" for r in range(2, 8)):
                continue
            sheet = parse_damage_sheet(ws, wb_f[name], set(member_zh), names)
            sheet["sheet"] = name
            portraits[p] = sheet
            chk = sheet["check"]
            if abs(chk["sumRows"] - chk["sheetTotal"]) > 1e-6 * max(1, chk["sheetTotal"]):
                print(f"warn {meta['id']} {name}: rows sum {chk['sumRows']:.0f} != sheet {chk['sheetTotal']:.0f}", file=sys.stderr)
        curve = []
        if "塑造提升" in wb_v.sheetnames:
            ws = wb_v["塑造提升"]
            for row in ws.iter_rows(values_only=True):
                vals = [v for v in row if v is not None]
                if len(vals) >= 2 and isinstance(vals[0], (int, float)) and isinstance(vals[1], (int, float)):
                    curve.append({"p": str(int(vals[0])), "dpr": float(vals[1])})
        rotations = []
        for name in wb_v.sheetnames:
            if name.startswith("循环") or name.startswith("行动轴"):
                rotations.append({"sheet": name, "grid": grid(wb_v[name])})
        buffs = []
        for name in wb_v.sheetnames:
            if "buff" in name.lower():
                buffs.append({"sheet": name, "grid": grid(wb_v[name], 12)})
        teams.append({
            "id": meta["id"],
            "title": meta["title"],
            "patch": meta["patch"],
            "source": meta["file"],
            "focus": names.get(meta["focus"], meta["focus"]),
            "members": members,
            "portraits": portraits,
            "curve": curve,
            "rotations": rotations,
            "buffs": buffs,
        })
        print(f"{meta['id']}: {len(members)} members, portraits {sorted(portraits)}, curve {len(curve)}")
    zh_terms = sorted({n for t in teams for m in t["members"] for n in [m["nameZh"]]})
    out = {
        "_note": "Generated by scripts/dmgcalc/extract_sheets.py from data/dmg_calc_data/*.xlsx. Do not edit by hand.",
        "nameZh": {z: names.get(z, z) for z in zh_terms},
        "teams": teams,
    }
    with open(OUT, "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False, separators=(",", ":"))
    print("wrote", OUT, os.path.getsize(OUT), "bytes")


if __name__ == "__main__":
    main()
