package dev.mykelxu.framefind;

import static dev.mykelxu.framefind.Models.*;

import io.grpc.StatusRuntimeException;
import jakarta.validation.Valid;
import java.util.*;
import java.util.stream.Collectors;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/search")
public class LibrarySearchController {

    private final VideoRepository repository;
    private final EmbeddingClient embeddings;

    public LibrarySearchController(VideoRepository repository, EmbeddingClient embeddings) {
        this.repository = repository;
        this.embeddings = embeddings;
    }

    @PostMapping("/library")
    public LibrarySearchResponse search(@Valid @RequestBody LibrarySearchRequest request) {
        long start = System.nanoTime();
        String query = request.query().strip();
        try {
            // One text embedding serves the whole library, not one model call per video.
            var candidates = repository.libraryCandidates(embeddings.text(query), request.videoIds());
            return response(
                query,
                candidates,
                candidates,
                request.limit() == null ? 12 : request.limit(),
                request.perVideoLimit() == null ? 3 : request.perVideoLimit(),
                start,
                "text"
            );
        } catch (StatusRuntimeException error) {
            throw new ResponseStatusException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "The inference worker is unavailable or busy. Try again shortly."
            );
        } catch (IllegalArgumentException error) {
            throw new ResponseStatusException(
                HttpStatus.BAD_GATEWAY,
                "The worker returned an incompatible embedding."
            );
        }
    }

    @PostMapping("/library/frame")
    public LibrarySearchResponse similar(@Valid @RequestBody FrameSearchRequest request) {
        long start = System.nanoTime();
        Video source = repository.get(request.videoId());
        if (!source.status().equals("READY")) throw new ResponseStatusException(
            HttpStatus.CONFLICT,
            "This video is not indexed yet."
        );
        double timestamp = repository.frameTimestamp(source.id(), request.frameId());
        var candidates = repository.libraryCandidates(
            repository.frameVector(source.id(), request.frameId()),
            null
        );
        var alternatives = candidates
            .stream()
            .filter(m -> !m.videoId().equals(source.id()) || Math.abs(m.timestamp() - timestamp) >= 6)
            .toList();
        String query = String.format(
            Locale.ROOT,
            "Similar to %s at %02d:%02d",
            source.title(),
            (int) timestamp / 60,
            (int) timestamp % 60
        );
        return response(
            query,
            candidates,
            alternatives,
            request.limit() == null ? 12 : request.limit(),
            3,
            start,
            "frame"
        );
    }

    private LibrarySearchResponse response(
        String query,
        List<Match> candidates,
        List<Match> rankingCandidates,
        int limit,
        int perVideoLimit,
        long start,
        String kind
    ) {
        var matches = diversifyLibrary(rankingCandidates, limit, perVideoLimit);
        var groups = candidates.stream().collect(Collectors.groupingBy(Match::videoId));
        var videos = groups
            .entrySet()
            .stream()
            .map(entry ->
                new SearchVideo(
                    entry.getKey(),
                    entry.getValue().get(0).title(),
                    entry.getValue().size(),
                    (int) matches
                        .stream()
                        .filter(m -> m.videoId().equals(entry.getKey()))
                        .count()
                )
            )
            .sorted(Comparator.comparing(SearchVideo::title).thenComparing(v -> v.videoId().toString()))
            .toList();
        var timeline = candidates
            .stream()
            .sorted(
                Comparator.comparing((Match m) -> m.videoId().toString()).thenComparingDouble(
                    Match::timestamp
                )
            )
            .map(m -> new LibraryFrameScore(m.id(), m.videoId(), m.timestamp(), m.score()))
            .toList();
        return new LibrarySearchResponse(
            query,
            matches,
            (System.nanoTime() - start) / 1_000_000.0,
            candidates.size(),
            videos.size(),
            MODEL,
            timeline,
            videos,
            kind,
            "library"
        );
    }
}
