package dev.mykelxu.framefind;

import static dev.mykelxu.framefind.Models.*;

import io.grpc.StatusRuntimeException;
import jakarta.validation.Valid;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/search")
public class ClipController {

    private final VideoRepository repository;
    private final EmbeddingClient embeddings;

    public ClipController(VideoRepository repository, EmbeddingClient embeddings) {
        this.repository = repository;
        this.embeddings = embeddings;
    }

    public record ClipMatch(
        UUID id,
        UUID videoId,
        double timestamp,
        double endTimestamp,
        String thumbnailUrl,
        double score,
        String title
    ) {}

    public record Response(
        String query,
        List<ClipMatch> matches,
        double elapsedMs,
        int searchedFrames,
        int searchedClips,
        String model,
        List<FrameScore> timeline,
        String kind
    ) {}

    @PostMapping("/clips")
    public Response search(@Valid @RequestBody SearchRequest request) {
        Video video = repository.get(request.videoId());
        if (!video.status().equals("READY")) throw new ResponseStatusException(
            HttpStatus.CONFLICT,
            "Wait for this video to finish indexing."
        );
        long started = System.nanoTime();
        try {
            var result = embeddings.clips(video.id(), request.query().strip());
            if (
                !result.getModelId().equals("microsoft/xclip-base-patch32")
            ) throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Unexpected clip model.");
            var frames = repository.frames(video.id());
            List<ClipMatch> selected = new ArrayList<>();
            int limit = request.limit() == null ? 8 : request.limit();
            var clips = result
                .getClipsList()
                .stream()
                .sorted(
                    Comparator.comparingDouble(
                        dev.mykelxu.framefind.embeddings.v1.ClipScore::getScore
                    ).reversed()
                )
                .toList();
            for (var clip : clips) {
                if (
                    !Double.isFinite(clip.getScore()) ||
                    !Double.isFinite(clip.getStart()) ||
                    !Double.isFinite(clip.getEnd()) ||
                    clip.getStart() < 0 ||
                    clip.getEnd() <= clip.getStart() ||
                    clip.getEnd() > video.duration() + .05
                ) throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Invalid clip result.");
                if (
                    selected
                        .stream()
                        .anyMatch(m -> clip.getStart() < m.endTimestamp() && clip.getEnd() > m.timestamp())
                ) continue;
                var frame = frames
                    .stream()
                    .min(Comparator.comparingDouble(f -> Math.abs(f.timestamp() - clip.getStart())))
                    .orElseThrow();
                selected.add(
                    new ClipMatch(
                        frame.id(),
                        video.id(),
                        clip.getStart(),
                        clip.getEnd(),
                        frame.thumbnailUrl(),
                        clip.getScore(),
                        video.title()
                    )
                );
                if (selected.size() == limit) break;
            }
            var timeline = frames
                .stream()
                .map(frame -> {
                    double score = clips
                        .stream()
                        .filter(c -> frame.timestamp() >= c.getStart() && frame.timestamp() <= c.getEnd())
                        .mapToDouble(c -> c.getScore())
                        .max()
                        .orElse(0);
                    return new FrameScore(frame.id(), frame.timestamp(), score);
                })
                .toList();
            return new Response(
                request.query().strip(),
                List.copyOf(selected),
                (System.nanoTime() - started) / 1_000_000.0,
                video.frameCount(),
                clips.size(),
                result.getModelId(),
                timeline,
                "clip"
            );
        } catch (StatusRuntimeException error) {
            throw new ResponseStatusException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "Clip search is unavailable. The video model may still need setup, or another clip search is running."
            );
        }
    }
}
