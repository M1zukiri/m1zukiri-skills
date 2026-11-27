#!/usr/bin/env python3
"""审计 decisions.tsv：每个 PR 是否有有效 verdict、连续 PASS 段到哪。

用法:
    python audit_log.py decisions.tsv
    python audit_log.py decisions.tsv --json

退出码: 0 全部通过; 1 发现问题; 2 文件或格式错误。
"""

import csv
import json
import re
import sys
from pathlib import Path

REQUIRED = ["ts", "phase", "decision", "why", "evidence", "result"]
VERDICTS = {"PASS", "ISSUES", "BLOCKED"}
PR_RE = re.compile(r"^pr-(\d+)$")


def load(path):
    with open(path, encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f, delimiter="\t")
        missing = [c for c in REQUIRED if c not in (reader.fieldnames or [])]
        if missing:
            raise ValueError(f"缺少列: {', '.join(missing)}")
        rows = [r for r in reader if (r.get("phase") or "").strip()]
    return rows


def audit(rows):
    prs = {}
    for r in rows:
        m = PR_RE.match((r["phase"] or "").strip())
        if not m:
            continue
        num = int(m.group(1))
        prs.setdefault(num, []).append(r)

    report = {"prs": {}, "problems": [], "blocks": []}
    for num in sorted(prs):
        entries = prs[num]
        last = entries[-1]
        result = (last["result"] or "").strip()
        evidence = (last["evidence"] or "").strip()
        ok = result in VERDICTS and bool(evidence)
        report["prs"][num] = {"result": result, "evidence": evidence, "ok": ok}

        has_issue = any((e["result"] or "").strip() == "ISSUES" for e in entries)
        if has_issue and result != "PASS":
            report["problems"].append(f"pr-{num}: 出现过 ISSUES，但没有新的 PASS")

        if result not in VERDICTS:
            report["problems"].append(f"pr-{num}: 最后一行不是 verdict（{result or '空'}）")
        elif not evidence:
            report["problems"].append(f"pr-{num}: {result} 没有证据指针")

    run = []
    for num in sorted(prs):
        if report["prs"][num]["ok"] and report["prs"][num]["result"] == "PASS":
            run.append(num)
        else:
            break
    report["blocks"] = run

    merged = [
        r
        for r in rows
        if (r["phase"] or "").strip() == "merge" and (r["result"] or "").strip() == "PASS"
    ]
    if merged and run:
        top = max(run)
        for r in rows:
            m = PR_RE.match((r["phase"] or "").strip())
            if m and int(m.group(1)) > top and (r["result"] or "").strip() == "PASS":
                report["problems"].append(
                    f"pr-{m.group(1)} 在连续 PASS 段之外却有 PASS，检查合并顺序"
                )
                break
    return report


def main(argv):
    if len(argv) < 2:
        print("用法: python audit_log.py decisions.tsv [--json]", file=sys.stderr)
        return 2
    path = Path(argv[1])
    if not path.exists():
        print(f"找不到文件: {path}", file=sys.stderr)
        return 2
    try:
        rows = load(path)
    except (ValueError, csv.Error) as e:
        print(f"格式错误: {e}", file=sys.stderr)
        return 2

    report = audit(rows)
    if "--json" in argv:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        print(f"文件: {path}  行数: {len(rows)}")
        print("\nPR 状态:")
        if not report["prs"]:
            print("  (没有 pr-<id> 行)")
        for num, info in report["prs"].items():
            mark = "OK" if info["ok"] else "BAD"
            print(f"  pr-{num:<4} {info['result'] or '空':<8} {mark}  {info['evidence'] or '-'}")
        blocks = report["blocks"]
        print(f"\n连续 PASS 段: {('pr-' + ', pr-'.join(map(str, blocks))) if blocks else '无'}")
        if report["problems"]:
            print("\n问题:")
            for p in report["problems"]:
                print(f"  - {p}")
    return 0 if not report["problems"] else 1


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.exit(main(sys.argv))
