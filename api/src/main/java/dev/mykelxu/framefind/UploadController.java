package dev.mykelxu.framefind;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.io.IOException;
import java.util.UUID;
import java.util.concurrent.Semaphore;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/uploads")
public class UploadController {

    public record CreateUpload(
        @NotNull UUID requestKey,
        @NotBlank @Size(max = 255) String filename,
        @Min(1) @Max(104857600) long totalBytes,
        @NotNull @Pattern(regexp = "[0-9a-f]{64}") String sha256
    ) {}

    private final Uploads uploads;
    private final Semaphore chunkReaders = new Semaphore(2);

    public UploadController(Uploads uploads) {
        this.uploads = uploads;
    }

    @PostMapping
    public Uploads.Session create(@Valid @RequestBody CreateUpload body) {
        return uploads.create(body.requestKey(), body.filename(), body.totalBytes(), body.sha256());
    }

    @GetMapping("/{id}")
    public Uploads.Session get(@PathVariable UUID id) {
        return uploads.get(id);
    }

    @PutMapping(value = "/{id}/chunks", consumes = MediaType.APPLICATION_OCTET_STREAM_VALUE)
    public Uploads.Session chunk(
        @PathVariable UUID id,
        @RequestParam long offset,
        @RequestHeader("X-Chunk-SHA256") String checksum,
        HttpServletRequest request
    ) throws IOException {
        if (request.getContentLengthLong() > Uploads.CHUNK_BYTES) throw new ResponseStatusException(
            HttpStatus.PAYLOAD_TOO_LARGE,
            "Chunks are limited to 4 MiB."
        );
        if (!chunkReaders.tryAcquire()) throw new ResponseStatusException(
            HttpStatus.SERVICE_UNAVAILABLE,
            "Upload slots are busy. Retry shortly."
        );
        try {
            byte[] data = request.getInputStream().readNBytes(Uploads.CHUNK_BYTES + 1);
            if (data.length > Uploads.CHUNK_BYTES) throw new ResponseStatusException(
                HttpStatus.PAYLOAD_TOO_LARGE,
                "Chunks are limited to 4 MiB."
            );
            return uploads.append(id, offset, data, checksum);
        } finally {
            chunkReaders.release();
        }
    }

    @PostMapping("/{id}/complete")
    public Models.Video complete(@PathVariable UUID id) {
        return uploads.complete(id);
    }
}
