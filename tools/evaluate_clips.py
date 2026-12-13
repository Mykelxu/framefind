"""Compare frame and temporal search against human-labeled time intervals.

No weights are downloaded. Requires the local full app and an annotation JSON:
{"videoId":"UUID", "cases":[{"query":"throwing an apple", "intervals":[[12,16]]}]}
Labels must be written before inspecting either model's ranked results.
"""
import argparse
import json
import math
from pathlib import Path
import urllib.request
import uuid


def iou(a, b):
    intersection = max(0., min(a[1], b[1]) - max(a[0], b[0]))
    return intersection / (max(a[1], b[1]) - min(a[0], b[0]))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('annotations', type=Path)
    parser.add_argument('--api', default='http://127.0.0.1:8081')
    parser.add_argument('--output', type=Path, default=Path('.qa/clip-evaluation.json'))
    args = parser.parse_args()
    annotation = json.loads(args.annotations.read_text(encoding='utf-8'))
    video = str(uuid.UUID(annotation['videoId']))
    with urllib.request.urlopen(args.api.rstrip('/') + '/api/videos/' + video, timeout=15) as response:
        duration = json.load(response)['duration']
    cases = annotation['cases']
    if not cases:
        raise ValueError('Provide at least one labeled query.')
    for case in cases:
        if not isinstance(case['query'], str) or not 1 <= len(case['query'].strip()) <= 300:
            raise ValueError('Each query must contain 1-300 characters.')
        for a, b in case['intervals']:
            if not all(math.isfinite(x) for x in (a, b)) or not 0 <= a < b <= 180:
                raise ValueError('Invalid labeled interval.')
    records = []
    for case in cases:
        row = {'query': case['query'], 'intervals': case['intervals'], 'models': {}}
        for mode in ('frames', 'clips'):
            path = '/api/search' + ('/clips' if mode == 'clips' else '')
            body = json.dumps({'query': case['query'], 'videoId': video, 'limit': 5}).encode()
            request = urllib.request.Request(args.api.rstrip('/') + path, data=body, headers={'Content-Type':'application/json'})
            with urllib.request.urlopen(request, timeout=250) as response:
                result = json.load(response)
            # Both models retrieve four-second windows for a fair temporal comparison.
            intervals = [(m['timestamp'], m.get('endTimestamp', min(duration, m['timestamp'] + 4))) for m in result['matches']]
            hits = [any(iou(span, label) >= .3 for label in case['intervals']) for span in intervals]
            metrics = {'results': result['matches'], 'elapsedMs': result['elapsedMs'], 'model': result['model']}
            if case['intervals']:
                metrics.update(hitAt1=bool(hits and hits[0]), hitAt5=any(hits), reciprocalRank=1/(hits.index(True)+1) if any(hits) else 0)
            else:
                metrics['note'] = 'Absent query: rankers still return candidates; scores are not calibrated detection probabilities.'
            row['models'][mode] = metrics
        records.append(row)
        print(case['query'], {k:v.get('hitAt5') for k,v in row['models'].items()}, flush=True)
    positive = [r for r in records if r['intervals']]
    summary = {mode: {metric: sum(r['models'][mode][metric] for r in positive)/len(positive)
        for metric in ('hitAt1', 'hitAt5', 'reciprocalRank')} for mode in ('frames','clips')} if positive else {}
    report = {'scope':'Local labeled comparison; not a public benchmark. IoU threshold 0.3, top 5, four-second windows.',
        'videoId':video, 'positiveQueries':len(positive), 'absentQueries':len(records)-len(positive), 'summary':summary, 'cases':records}
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, indent=2)+'\n', encoding='utf-8')
    print(json.dumps(summary, indent=2))


if __name__ == '__main__':
    main()
