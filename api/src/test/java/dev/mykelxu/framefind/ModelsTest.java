package dev.mykelxu.framefind;

import static dev.mykelxu.framefind.Models.*;
import static org.assertj.core.api.Assertions.*;

import java.util.*;
import org.junit.jupiter.api.Test;

class ModelsTest {

    private final UUID video = UUID.randomUUID();

    private Match match(double timestamp, double score, UUID video) {
        return new Match(UUID.randomUUID(), video, timestamp, "", score, "Film");
    }

    @Test
    void neighboringFramesBecomeDistinctMoments() {
        var first = match(2, .9, video);
        var nearby = match(4, .8, video);
        var later = match(8, .7, video);
        var differentVideo = match(3, .6, UUID.randomUUID());
        assertThat(diversify(List.of(first, nearby, later, differentVideo), 8, 6)).containsExactly(
            first,
            later,
            differentVideo
        );
    }

    @Test
    void tiesAreOrderedByTimestamp() {
        var first = match(0, .8, video);
        var later = match(20, .8, video);
        assertThat(diversify(List.of(later, first), 8, 6)).containsExactly(first, later);
    }

    @Test
    void libraryDiversityCapsEachVideoWithoutSuppressingAnotherSource() {
        UUID other = UUID.randomUUID();
        var a = match(0, 1, video);
        var b = match(2, .99, video);
        var c = match(6, .98, video);
        var d = match(12, .97, video);
        var e = match(0, .5, other);
        assertThat(diversifyLibrary(List.of(a, b, c, d, e), 12, 2)).containsExactly(a, c, e);
    }

    @Test
    void vectorsMustBeNormalizedFiniteAndCompatible() {
        var unit = new ArrayList<>(Collections.nCopies(512, 0f));
        unit.set(0, 1f);
        assertThat(vector(unit)).startsWith("[1.0,0.0,");
        assertThatThrownBy(() -> vector(List.of(1f))).isInstanceOf(IllegalArgumentException.class);
        unit.set(1, Float.NaN);
        assertThatThrownBy(() -> vector(unit)).isInstanceOf(IllegalArgumentException.class);
        unit.set(1, 1f);
        assertThatThrownBy(() -> vector(unit)).isInstanceOf(IllegalArgumentException.class);
    }
}
