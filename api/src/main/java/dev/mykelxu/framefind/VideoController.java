package dev.mykelxu.framefind;

import static dev.mykelxu.framefind.Models.*;

import io.grpc.StatusRuntimeException;
import jakarta.validation.Valid;
import java.io.IOException;
import java.nio.file.*;
import java.util.*;
import org.springframework.core.io.*;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api")
public class VideoController {

    private final VideoRepository repository;
    private final Storage storage;
    private final EmbeddingClient embeddings;

    public VideoController(VideoRepository repository, Storage storage, EmbeddingClient embeddings) {
        this.repository = repository;
        this.storage = storage;
        this.embeddings = embeddings;
    }

    @GetMapping("/videos")
    public List<Video> list() {
        return repository.list();
    }

    @GetMapping("/videos/{id}")
    public Video get(@PathVariable UUID id) {
        return repository.get(id);
    }

    @PostMapping(value = "/videos", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<Video> upload(@RequestParam("file") MultipartFile file) throws IOException {
        if (file.isEmpty() || file.getSize() > 100L * 1024 * 1024) throw new ResponseStatusException(
            HttpStatus.BAD_REQUEST,
            "Choose a nonempty video smaller than 100 MB."
        );
        String original = Optional.ofNullable(file.getOriginalFilename()).orElse("video.mp4");
        if (
            !original.toLowerCase(Locale.ROOT).matches(".*\\.(mp4|mov|webm|mkv)$")
        ) throw new ResponseStatusException(
            HttpStatus.BAD_REQUEST,
            "Supported formats: MP4, MOV, WebM, and MKV."
        );
        String title = original
            .replaceAll(".*[/\\\\]", "")
            .replaceFirst("\\.[^.]+$", "")
            .replaceAll("[\\p{Cntrl}]", "")
            .strip();
        if (title.isBlank()) title = "Untitled video";
        title = title.substring(0, Math.min(160, title.length()));
        UUID id = repository.reserve(title);
        try {
            storage.store(id, file);
            repository.queue(id);
        } catch (IOException | RuntimeException error) {
            repository.removeReservation(id);
            throw error;
        }
        return ResponseEntity.accepted().body(repository.get(id));
    }

    @PostMapping("/videos/{id}/retry")
    public Video retry(@PathVariable UUID id) {
        Video video = repository.get(id);
        if (!video.status().equals("FAILED")) throw new ResponseStatusException(
            HttpStatus.CONFLICT,
            "Only failed videos can be retried."
        );
        if (!storage.exists(id)) throw new ResponseStatusException(
            HttpStatus.CONFLICT,
            "The original video is missing. Upload it again."
        );
        repository.retry(id);
        return repository.get(id);
    }

    @GetMapping("/videos/{id}/frames")
    public List<Frame> frames(@PathVariable UUID id) {
        return repository.frames(id);
    }

    @GetMapping("/videos/{id}/frames/{frameId}")
    public ResponseEntity<Resource> thumbnail(@PathVariable UUID id, @PathVariable UUID frameId) {
        return image(storage.thumbnail(id, repository.thumbnail(id, frameId)));
    }

    @GetMapping("/videos/{id}/poster")
    public ResponseEntity<Resource> poster(@PathVariable UUID id) {
        repository.get(id);
        return image(storage.poster(id));
    }

    private ResponseEntity<Resource> image(Path path) {
        if (!Files.isRegularFile(path)) throw new ResponseStatusException(
            HttpStatus.NOT_FOUND,
            "Frame is missing."
        );
        return ResponseEntity.ok()
            .contentType(MediaType.IMAGE_JPEG)
            .cacheControl(CacheControl.noCache())
            .body(new FileSystemResource(path));
    }

    @GetMapping("/videos/{id}/media")
    public ResponseEntity<Resource> media(@PathVariable UUID id) throws IOException {
        repository.get(id);
        Path path = storage.preview(id);
        if (!Files.isRegularFile(path)) throw new ResponseStatusException(
            HttpStatus.NOT_FOUND,
            "Video is missing."
        );
        // Spring's Resource handler supports HTTP range requests for seeking.
        return ResponseEntity.ok()
            .header(HttpHeaders.CONTENT_DISPOSITION, "inline")
            .contentType(MediaType.valueOf("video/mp4"))
            .body(new FileSystemResource(path));
    }

    @PostMapping("/search")
    public SearchResponse search(@Valid @RequestBody SearchRequest request) {
        Video video = repository.get(request.videoId());
        if (!video.status().equals("READY")) throw new ResponseStatusException(
            HttpStatus.CONFLICT,
            "This video is not indexed yet."
        );
        long start = System.nanoTime();
        try {
            String vector = embeddings.text(request.query().strip());
            var candidates = repository.candidates(video.id(), vector);
            return new SearchResponse(
                request.query().strip(),
                diversify(candidates, request.limit() == null ? 8 : request.limit(), 6),
                (System.nanoTime() - start) / 1_000_000.0,
                video.frameCount(),
                MODEL,
                candidates
                    .stream()
                    .sorted(Comparator.comparingDouble(Match::timestamp))
                    .map(m -> new FrameScore(m.id(), m.timestamp(), m.score()))
                    .toList(),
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

    @PostMapping("/search/frame")
    public SearchResponse searchFrame(@Valid @RequestBody FrameSearchRequest request) {
        Video video = repository.get(request.videoId());
        if (!video.status().equals("READY")) throw new ResponseStatusException(
            HttpStatus.CONFLICT,
            "This video is not indexed yet."
        );
        long start = System.nanoTime();
        double timestamp = repository.frameTimestamp(video.id(), request.frameId());
        var candidates = repository.candidates(
            video.id(),
            repository.frameVector(video.id(), request.frameId())
        );
        var alternatives = candidates
            .stream()
            .filter(m -> Math.abs(m.timestamp() - timestamp) >= 6)
            .toList();
        return new SearchResponse(
            String.format(Locale.ROOT, "Similar to %02d:%02d", (int) timestamp / 60, (int) timestamp % 60),
            diversify(alternatives, request.limit() == null ? 8 : request.limit(), 6),
            (System.nanoTime() - start) / 1_000_000.0,
            video.frameCount(),
            MODEL,
            candidates
                .stream()
                .sorted(Comparator.comparingDouble(Match::timestamp))
                .map(m -> new FrameScore(m.id(), m.timestamp(), m.score()))
                .toList(),
            "frame"
        );
    }
}
