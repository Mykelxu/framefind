package dev.mykelxu.framefind;

import static org.assertj.core.api.Assertions.*;

import java.util.List;
import org.junit.jupiter.api.Test;

class ProjectionTest {

    @Test
    void collinearFeaturesStayCollinearAndPreserveOrderUpToReflection() {
        var result = ProjectionService.coordinates(
            List.of(new double[] { -2, 0, 0 }, new double[] { 0, 0, 0 }, new double[] { 2, 0, 0 })
        );
        assertThat(result.explainedVariance()).isCloseTo(1, within(1e-8));
        assertThat(result.xy()[1][0]).isCloseTo(0, within(1e-8));
        assertThat(result.xy()[0][0]).isCloseTo(-result.xy()[2][0], within(1e-8));
        for (var point : result.xy()) assertThat(point[1]).isCloseTo(0, within(1e-8));
    }

    @Test
    void identicalAndSingleFramesDoNotProduceNonFiniteCoordinates() {
        var repeated = ProjectionService.coordinates(List.of(new double[] { 1, 2 }, new double[] { 1, 2 }));
        assertThat(repeated.explainedVariance()).isZero();
        for (var point : repeated.xy()) assertThat(point).containsExactly(0, 0);
        assertThat(ProjectionService.coordinates(List.of(new double[] { 1, 2 })).xy()[0]).containsExactly(
            0,
            0
        );
    }

    @Test
    void centeringMakesProjectionInvariantToTranslation() {
        var a = ProjectionService.coordinates(
            List.of(new double[] { 1, 0 }, new double[] { 0, 1 }, new double[] { -1, 0 })
        );
        var b = ProjectionService.coordinates(
            List.of(new double[] { 11, 10 }, new double[] { 10, 11 }, new double[] { 9, 10 })
        );
        assertThat(a.explainedVariance()).isCloseTo(b.explainedVariance(), within(1e-8));
        for (int i = 0; i < 3; i++) assertThat(a.xy()[i]).containsExactly(b.xy()[i], within(1e-8));
    }
}
