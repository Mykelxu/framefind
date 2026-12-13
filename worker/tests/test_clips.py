import numpy as np
import pytest
from framefind.clips import windows, select_indices


def test_windows_cover_tail_without_mostly_padded_clips():
    assert windows(9.1) == [(0., 4.), (2., 6.), (4., 8.), (5.1, 9.1)]
    assert windows(2) == [(0., 2)]
    spans = windows(180)
    assert len(spans) == 89
    assert spans[-1] == (176., 180)
    assert all(end - start == 4 for start, end in spans)


def test_sampling_preserves_time_order_and_short_clips_stay_in_bounds():
    np.testing.assert_array_equal(select_indices(2, 6, 20), np.arange(4, 12))
    short = select_indices(0, .1, 1)
    assert short.tolist() == [0] * 8
    tail = select_indices(5.1, 9.1, 18)
    assert tail.max() < 18 and np.all(np.diff(tail) >= 0)


@pytest.mark.parametrize('duration', [0, -1, 181, float('inf'), float('nan')])
def test_invalid_duration_is_rejected(duration):
    with pytest.raises(ValueError):
        windows(duration)
