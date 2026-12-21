#!/usr/bin/env python3
"""Compare two luno-bench JSON files. All metrics are lower-is-better.

usage: bench-compare.py BASE.json HEAD.json [--threshold PCT] [--min-abs MS]
Exit 1 if any metric regressed by more than THRESHOLD percent *and* by more than
MIN-ABS in absolute terms (filters timer noise on tiny metrics)."""
import json, os, sys


def load(p):
    with open(p) as f:
        return {b["name"]: b for b in json.load(f)["benchmarks"]}


def main(argv):
    pos = [a for a in argv if not a.startswith("--")]
    opt = lambda n, d: float(argv[argv.index(n) + 1]) if n in argv else d
    threshold, min_abs = opt("--threshold", 25.0), opt("--min-abs", 0.5)
    base, head = load(pos[0]), load(pos[1])
    rows, regress = [], []
    for name, h in head.items():
        b = base.get(name)
        if not b:
            rows.append((name, "-", h["value"], "new", h["unit"], ""))
            continue
        delta = h["value"] - b["value"]
        pct = (delta / b["value"] * 100) if b["value"] else 0.0
        bad = pct > threshold and delta > (min_abs if h["unit"] == "ms" else 0)
        if bad:
            regress.append(name)
        rows.append((name, b["value"], h["value"], f"{pct:+.1f}%", h["unit"], "REGRESSION" if bad else ""))
    w = max(len(r[0]) for r in rows)
    lines = [f"{'metric':<{w}}  {'base':>10}  {'head':>10}  {'change':>8}  unit"]
    for n, b, h, p, u, flag in rows:
        lines.append(f"{n:<{w}}  {b!s:>10}  {h!s:>10}  {p:>8}  {u}  {flag}")
    text = "\n".join(lines)
    print(text)
    summ = os.environ.get("GITHUB_STEP_SUMMARY")
    if summ:
        with open(summ, "a") as f:
            f.write(f"### Benchmarks (threshold {threshold}%)\n```\n{text}\n```\n")
    if regress:
        print(f"\nFAIL: regressions over {threshold}%: {', '.join(regress)}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
