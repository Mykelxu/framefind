"""Evaluate library retrieval against human-labeled video/time intervals.

Labels: [{"query":"a person waving", "relevant":[{"videoId":"UUID",
"start":12,"end":18}]}, {"query":"a lunar rover", "absent":true}]
Absent queries are reported separately: similarity scores are not calibrated
probabilities and this evaluator does not invent a rejection threshold.
"""
import argparse
import json
import math
from pathlib import Path
import statistics
import time
import urllib.request


def validate(cases):
    if not isinstance(cases, list) or not cases:
        raise ValueError("Supply a nonempty JSON array of labeled queries.")
    for case in cases:
        if not isinstance(case, dict):
            raise ValueError("Each query case must be an object.")
        if not isinstance(case.get("query"), str) or not 1 <= len(case["query"].strip()) <= 300:
            raise ValueError("Every query must contain 1-300 characters.")
        relevant = case.get("relevant", [])
        if case.get("absent") is True:
            if relevant:
                raise ValueError("Absent queries cannot have relevant intervals.")
        elif not relevant:
            raise ValueError("Positive queries need at least one relevant interval.")
        for interval in relevant:
            if not isinstance(interval.get("videoId"), str):
                raise ValueError("Each interval needs a videoId.")
            a, b = interval.get("start"), interval.get("end")
            if not isinstance(a, (int, float)) or not isinstance(b, (int, float)) or not 0 <= a <= b <= 180:
                raise ValueError("Intervals must satisfy 0 <= start <= end <= 180.")


def score(matches, relevant, tolerance):
    def is_relevant(match):
        return any(match["videoId"] == label["videoId"] and
            label["start"] - tolerance <= match["timestamp"] <= label["end"] + tolerance
            for label in relevant)
    ranks = [i + 1 for i, match in enumerate(matches[:12]) if is_relevant(match)]
    rank = min(ranks) if ranks else None
    expected_videos = {label["videoId"] for label in relevant}
    found_videos = {match["videoId"] for match in matches[:12] if is_relevant(match)}
    return {"firstRelevantRank": rank, "hitAt1": int(rank is not None and rank <= 1),
        "hitAt5": int(rank is not None and rank <= 5), "hitAt12": int(rank is not None and rank <= 12),
        "reciprocalRankAt12": 1 / rank if rank else 0,
        "videoRecallAt12": len(found_videos) / len(expected_videos) if expected_videos else 0}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("labels", type=Path)
    parser.add_argument("--url", default="http://127.0.0.1:8081")
    parser.add_argument("--output", type=Path, default=Path(".qa/library-evaluation.json"))
    parser.add_argument("--tolerance", type=float, default=1)
    args = parser.parse_args()
    if not 0 <= args.tolerance <= 3:
        parser.error("--tolerance must be between zero and three seconds.")
    cases = json.loads(args.labels.read_text(encoding="utf-8"))
    validate(cases)
    rows = []
    for case in cases:
        data = json.dumps({"query": case["query"].strip(), "limit": 12, "perVideoLimit": 3}).encode()
        request = urllib.request.Request(args.url.rstrip("/") + "/api/search/library", data=data,
            headers={"Content-Type": "application/json"})
        start = time.perf_counter()
        with urllib.request.urlopen(request, timeout=30) as response:
            result = json.load(response)
        row = {"query": case["query"], "absent": case.get("absent", False),
            "wallMs": (time.perf_counter() - start) * 1000,
            "serverMs": result["elapsedMs"], "searchedVideos": result["searchedVideos"],
            "topScore": result["matches"][0]["score"] if result["matches"] else None,
            "matches": result["matches"]}
        if not row["absent"]:
            row.update(score(result["matches"], case["relevant"], args.tolerance))
        rows.append(row)
    positive = [row for row in rows if not row["absent"]]
    latencies = sorted(row["wallMs"] for row in rows)
    report = {"positiveQueries": len(positive), "absentQueries": len(rows) - len(positive),
        "frameToleranceSeconds": args.tolerance, "limit": 12, "perVideoLimit": 3,
        "meanMetrics": {key: statistics.mean(row[key] for row in positive) for key in
            ["hitAt1", "hitAt5", "hitAt12", "reciprocalRankAt12", "videoRecallAt12"]} if positive else {},
        "medianWallMs": statistics.median(latencies),
        "p95WallMs": latencies[max(0, math.ceil(.95 * len(latencies)) - 1)],
        "rows": rows,
        "limitations": "Accuracy depends on the supplied human labels and video corpus. Absent queries have no calibrated rejection threshold. Latency includes the current machine and model warmup."}
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({key: value for key, value in report.items() if key != "rows"}, indent=2))


if __name__ == "__main__":
    main()
