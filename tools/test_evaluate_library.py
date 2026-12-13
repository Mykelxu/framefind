import unittest
from evaluate_library import score, validate


class EvaluationTest(unittest.TestCase):
    def test_same_timestamp_in_wrong_video_is_not_a_hit(self):
        labels = [{"videoId": "a", "start": 10, "end": 12}]
        matches = [{"videoId": "b", "timestamp": 11}, {"videoId": "a", "timestamp": 9}]
        result = score(matches, labels, 1)
        self.assertEqual(result["firstRelevantRank"], 2)
        self.assertEqual(result["hitAt1"], 0)
        self.assertEqual(result["reciprocalRankAt12"], .5)

    def test_video_coverage_requires_a_relevant_moment(self):
        labels = [{"videoId": "a", "start": 0, "end": 2}, {"videoId": "b", "start": 10, "end": 12}]
        result = score([{"videoId": "a", "timestamp": 0}, {"videoId": "b", "timestamp": 30}], labels, 0)
        self.assertEqual(result["videoRecallAt12"], .5)

    def test_absent_labels_cannot_be_counted_as_successful_retrieval(self):
        validate([{"query": "a rover", "absent": True}])
        with self.assertRaises(ValueError):
            validate([{"query": "a rover", "absent": True, "relevant": [{"videoId": "a", "start": 0, "end": 1}]}])
        with self.assertRaises(ValueError):
            validate([{"query": "an unlabeled query"}])


if __name__ == "__main__":
    unittest.main()
