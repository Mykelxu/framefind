package dev.mykelxu.framefind;

import jakarta.validation.constraints.*;
import java.time.Instant;
import java.util.*;

public final class Models {

    private Models() {}

    public static final String MODEL = "openai/clip-vit-base-patch32";
    public static final int DIMENSIONS = 512;

    public record Video(
        UUID id,
        String title,
        double duration,
        int width,
        int height,
        String status,
        int progress,
        int frameCount,
        Instant createdAt,
        String error,
        String mediaUrl,
        String posterUrl
    ) {}

    public record Frame(UUID id, UUID videoId, double timestamp, String thumbnailUrl) {}

    public record Match(
        UUID id,
        UUID videoId,
        double timestamp,
        String thumbnailUrl,
        double score,
        String title
    ) {}

    public record SearchRequest(
        @NotBlank @Size(max = 300) String query,
        @NotNull UUID videoId,
        @Min(1) @Max(12) Integer limit
    ) {}

    public record LibrarySearchRequest(
        @NotBlank @Size(max = 300) String query,
        @Size(min = 1, max = 20) List<@NotNull UUID> videoIds,
        @Min(1) @Max(24) Integer limit,
        @Min(1) @Max(8) Integer perVideoLimit
    ) {}

    public record LibraryFrameScore(UUID frameId, UUID videoId, double timestamp, double score) {}

    public record SearchVideo(UUID videoId, String title, int searchedFrames, int returnedMatches) {}

    public record LibrarySearchResponse(
        String query,
        List<Match> matches,
        double elapsedMs,
        int searchedFrames,
        int searchedVideos,
        String model,
        List<LibraryFrameScore> timeline,
        List<SearchVideo> videos,
        String kind,
        String scope
    ) {}

    public record FrameScore(UUID frameId, double timestamp, double score) {}

    public record ProjectionPoint(UUID frameId, double x, double y, double timestamp, String thumbnailUrl) {}

    public record Projection(List<ProjectionPoint> points, double explainedVariance, String method) {}

    public record FrameSearchRequest(
        @NotNull UUID videoId,
        @NotNull UUID frameId,
        @Min(1) @Max(12) Integer limit
    ) {}

    public record SearchResponse(
        String query,
        List<Match> matches,
        double elapsedMs,
        int searchedFrames,
        String model,
        List<FrameScore> timeline,
        String kind
    ) {}

    public static String vector(List<Float> values) {
        if (values.size() != DIMENSIONS) throw new IllegalArgumentException(
            "Embedding dimensions do not match."
        );
        double norm = 0;
        StringJoiner result = new StringJoiner(",", "[", "]");
        for (float value : values) {
            if (!Float.isFinite(value)) throw new IllegalArgumentException(
                "Embedding contains a non-finite value."
            );
            norm += value * value;
            result.add(Float.toString(value));
        }
        if (Math.abs(norm - 1) > .02) throw new IllegalArgumentException("Embedding is not normalized.");
        return result.toString();
    }

    public static List<Match> diversifyLibrary(List<Match> candidates, int limit, int perVideoLimit) {
        List<Match> selected = new ArrayList<>();
        Map<UUID, Integer> counts = new HashMap<>();
        for (Match candidate : candidates
            .stream()
            .sorted(
                Comparator.comparingDouble(Match::score)
                    .reversed()
                    .thenComparing(m -> m.videoId().toString())
                    .thenComparingDouble(Match::timestamp)
                    .thenComparing(m -> m.id().toString())
            )
            .toList()) {
            if (counts.getOrDefault(candidate.videoId(), 0) >= perVideoLimit) continue;
            if (
                selected
                    .stream()
                    .anyMatch(
                        other ->
                            other.videoId().equals(candidate.videoId()) &&
                            Math.abs(other.timestamp() - candidate.timestamp()) < 6
                    )
            ) continue;
            selected.add(candidate);
            counts.merge(candidate.videoId(), 1, Integer::sum);
            if (selected.size() == limit) break;
        }
        return List.copyOf(selected);
    }

    public static List<Match> diversify(List<Match> candidates, int limit, double gap) {
        List<Match> selected = new ArrayList<>();
        for (Match candidate : candidates
            .stream()
            .sorted(Comparator.comparingDouble(Match::score).reversed().thenComparingDouble(Match::timestamp))
            .toList()) {
            if (
                selected
                    .stream()
                    .noneMatch(
                        other ->
                            other.videoId().equals(candidate.videoId()) &&
                            Math.abs(other.timestamp() - candidate.timestamp()) < gap
                    )
            ) {
                selected.add(candidate);
                if (selected.size() == limit) break;
            }
        }
        return List.copyOf(selected);
    }
}
