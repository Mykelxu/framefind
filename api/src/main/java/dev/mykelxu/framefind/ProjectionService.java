package dev.mykelxu.framefind;

import static dev.mykelxu.framefind.Models.*;

import java.util.*;
import org.apache.commons.math3.linear.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/** PCA is only a visual overview. Retrieval always uses the original 512 dimensions. */
@Service
public class ProjectionService {

    private final VideoRepository repository;
    private final JdbcTemplate jdbc;

    public ProjectionService(VideoRepository repository, JdbcTemplate jdbc) {
        this.repository = repository;
        this.jdbc = jdbc;
    }

    public Projection project(UUID videoId) {
        if (!repository.get(videoId).status().equals("READY")) throw new ResponseStatusException(
            HttpStatus.CONFLICT,
            "This video is not indexed yet."
        );
        List<Frame> frames = repository.frames(videoId);
        List<double[]> vectors = jdbc.query(
            "SELECT embedding::text FROM frames WHERE video_id=? ORDER BY timestamp",
            (r, n) ->
                Arrays.stream(r.getString(1).replace("[", "").replace("]", "").split(","))
                    .mapToDouble(Double::parseDouble)
                    .toArray(),
            videoId
        );
        var coordinates = coordinates(vectors);
        List<ProjectionPoint> points = new ArrayList<>();
        for (int i = 0; i < frames.size(); i++) {
            Frame frame = frames.get(i);
            points.add(
                new ProjectionPoint(
                    frame.id(),
                    coordinates.xy()[i][0],
                    coordinates.xy()[i][1],
                    frame.timestamp(),
                    frame.thumbnailUrl()
                )
            );
        }
        return new Projection(points, coordinates.explainedVariance(), "PCA");
    }

    public record Coordinates(double[][] xy, double explainedVariance) {}

    static Coordinates coordinates(List<double[]> vectors) {
        int count = vectors.size();
        if (count < 2) return new Coordinates(new double[count][2], 0);
        int dimensions = vectors.get(0).length;
        if (dimensions == 0 || count > 90) throw new IllegalArgumentException(
            "Invalid projection dimensions."
        );
        double[] mean = new double[dimensions];
        for (var vector : vectors) {
            if (vector.length != dimensions) throw new IllegalArgumentException(
                "Inconsistent projection vectors."
            );
            for (int d = 0; d < dimensions; d++) {
                if (!Double.isFinite(vector[d])) throw new IllegalArgumentException(
                    "Non-finite projection vector."
                );
                mean[d] += vector[d] / count;
            }
        }
        double[][] centered = new double[count][dimensions];
        for (int i = 0; i < count; i++) for (int d = 0; d < dimensions; d++) centered[i][d] =
            vectors.get(i)[d] - mean[d];
        double[][] gram = new double[count][count];
        double trace = 0;
        for (int i = 0; i < count; i++) {
            for (int j = i; j < count; j++) {
                double value = 0;
                for (int d = 0; d < dimensions; d++) value += centered[i][d] * centered[j][d];
                gram[i][j] = gram[j][i] = value;
            }
            trace += gram[i][i];
        }
        if (trace < 1e-12) return new Coordinates(new double[count][2], 0);
        EigenDecomposition eig = new EigenDecomposition(new Array2DRowRealMatrix(gram, false));
        var order = new ArrayList<Integer>();
        for (int i = 0; i < count; i++) order.add(i);
        order.sort(Comparator.comparingDouble((Integer i) -> eig.getRealEigenvalue(i)).reversed());
        double[][] xy = new double[count][2];
        double total = 0,
            max = 0;
        for (int axis = 0; axis < 2; axis++) {
            int index = order.get(axis);
            double value = Math.max(0, eig.getRealEigenvalue(index));
            if (value < trace * 1e-12) value = 0;
            total += value;
            double[] direction = eig.getEigenvector(index).toArray();
            int anchor = 0;
            for (int i = 1; i < count; i++) if (Math.abs(direction[i]) > Math.abs(direction[anchor])) anchor =
                i;
            double sign = direction[anchor] < 0 ? -1 : 1;
            for (int i = 0; i < count; i++) {
                xy[i][axis] = direction[i] * Math.sqrt(value) * sign;
                max = Math.max(max, Math.abs(xy[i][axis]));
            }
        }
        if (max > 0) for (var point : xy) for (int axis = 0; axis < 2; axis++) point[axis] /= max;
        return new Coordinates(xy, Math.min(1, total / trace));
    }
}
