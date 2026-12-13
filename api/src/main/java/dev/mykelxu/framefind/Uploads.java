package dev.mykelxu.framefind;

import static dev.mykelxu.framefind.Models.*;

import java.io.*;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.file.*;
import java.security.*;
import java.time.Instant;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

@Service
public class Uploads {

    public static final int CHUNK_BYTES = 4 * 1024 * 1024;

    public record Session(
        UUID id,
        String filename,
        long totalBytes,
        long receivedBytes,
        int chunkBytes,
        boolean completed,
        Instant updatedAt
    ) {}

    private record State(Session session, String sha256) {}

    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;
    private final VideoRepository videos;
    private final Storage storage;

    public Uploads(JdbcTemplate jdbc, TransactionTemplate tx, VideoRepository videos, Storage storage) {
        this.jdbc = jdbc;
        this.tx = tx;
        this.videos = videos;
        this.storage = storage;
    }

    public Session create(UUID key, String filename, long total, String digest) {
        if (
            key == null ||
            total < 1 ||
            total > 100L * 1024 * 1024 ||
            !validDigest(digest) ||
            filename == null ||
            filename.length() > 255 ||
            !filename.toLowerCase(Locale.ROOT).matches(".*\\.(mp4|mov|webm|mkv)$")
        ) throw problem(
            HttpStatus.BAD_REQUEST,
            "Choose a supported video up to 100 MB with its SHA-256 checksum."
        );
        return tx.execute(status -> {
            // Share the existing reservation lock so response-loss retries cannot
            // allocate a second video or race the workspace quota.
            jdbc.execute("SELECT pg_advisory_xact_lock(6824101)");
            var existing = jdbc.query(
                "SELECT video_id FROM uploads WHERE request_key=?",
                (r, n) -> r.getObject(1, UUID.class),
                key
            );
            if (!existing.isEmpty()) {
                var old = state(existing.get(0), false);
                if (old.session.totalBytes() != total || !old.sha256.equals(digest)) throw problem(
                    HttpStatus.CONFLICT,
                    "This upload key belongs to a different file."
                );
                return old.session;
            }
            String title = filename
                .replaceAll(".*[/\\\\]", "")
                .replaceFirst("\\.[^.]+$", "")
                .replaceAll("[\\p{Cntrl}]", "")
                .strip();
            if (title.isBlank()) title = "Untitled video";
            UUID id = videos.reserve(title.substring(0, Math.min(160, title.length())));
            jdbc.update(
                "INSERT INTO uploads(video_id,request_key,filename,total_bytes,sha256) VALUES (?,?,?,?,?)",
                id,
                key,
                filename,
                total,
                digest
            );
            return state(id, false).session;
        });
    }

    public Session get(UUID id) {
        return state(id, false).session;
    }

    private State state(UUID id, boolean lock) {
        return jdbc
            .query(
                "SELECT * FROM uploads WHERE video_id=?" + (lock ? " FOR UPDATE" : ""),
                (r, n) ->
                    new State(
                        new Session(
                            id,
                            r.getString("filename"),
                            r.getLong("total_bytes"),
                            r.getLong("received_bytes"),
                            CHUNK_BYTES,
                            r.getBoolean("completed"),
                            r.getTimestamp("updated_at").toInstant()
                        ),
                        r.getString("sha256")
                    ),
                id
            )
            .stream()
            .findFirst()
            .orElseThrow(() -> problem(HttpStatus.NOT_FOUND, "Upload session not found."));
    }

    public Session append(UUID id, long offset, byte[] data, String checksum) {
        if (
            offset < 0 ||
            data.length < 1 ||
            data.length > CHUNK_BYTES ||
            !validDigest(checksum) ||
            !sha256(data).equals(checksum)
        ) throw problem(HttpStatus.BAD_REQUEST, "Invalid chunk size, offset, or SHA-256 checksum.");
        return tx.execute(status -> {
            var state = state(id, true);
            var upload = state.session;
            if (offset > upload.totalBytes() - data.length) throw problem(
                HttpStatus.CONFLICT,
                "The chunk exceeds the declared file size."
            );
            Path partial = partial(id);
            if (offset < upload.receivedBytes()) {
                // The prior response may have been lost. A duplicate is accepted
                // only if it is fully committed and byte-for-byte identical.
                if (offset + data.length > upload.receivedBytes()) throw problem(
                    HttpStatus.CONFLICT,
                    "Chunk overlaps the committed upload offset."
                );
                Path committed = Files.isRegularFile(partial) ? partial : storage.source(id);
                try (var file = FileChannel.open(committed, StandardOpenOption.READ)) {
                    ByteBuffer bytes = ByteBuffer.allocate(data.length);
                    file.position(offset);
                    while (bytes.hasRemaining() && file.read(bytes) != -1) {}
                    if (bytes.hasRemaining() || !Arrays.equals(data, bytes.array())) throw problem(
                        HttpStatus.CONFLICT,
                        "A different chunk is already stored at this offset."
                    );
                } catch (IOException error) {
                    throw new UncheckedIOException(error);
                }
                return upload;
            }
            if (upload.completed() || offset != upload.receivedBytes()) throw problem(
                HttpStatus.CONFLICT,
                "Resume from the server's committed upload offset."
            );
            try {
                Files.createDirectories(storage.directory(id));
                try (
                    var file = FileChannel.open(partial, StandardOpenOption.CREATE, StandardOpenOption.WRITE)
                ) {
                    if (file.size() < offset) throw problem(
                        HttpStatus.CONFLICT,
                        "The partial file is missing committed bytes."
                    );
                    // Recover a write that reached disk before its DB transaction committed.
                    file.truncate(offset);
                    file.position(offset);
                    ByteBuffer bytes = ByteBuffer.wrap(data);
                    while (bytes.hasRemaining()) file.write(bytes);
                    file.force(true);
                }
            } catch (IOException error) {
                throw new UncheckedIOException(error);
            }
            jdbc.update(
                "UPDATE uploads SET received_bytes=?,updated_at=now() WHERE video_id=?",
                offset + data.length,
                id
            );
            return state(id, false).session;
        });
    }

    public Video complete(UUID id) {
        return tx.execute(status -> {
            var state = state(id, true);
            if (state.session.completed()) return videos.get(id);
            if (state.session.receivedBytes() != state.session.totalBytes()) throw problem(
                HttpStatus.CONFLICT,
                "Upload all bytes before finishing."
            );
            Path partial = partial(id);
            Path source = storage.source(id);
            Path file = Files.isRegularFile(partial) ? partial : source;
            try {
                if (
                    Files.size(file) != state.session.totalBytes() || !digest(file).equals(state.sha256)
                ) throw problem(
                    HttpStatus.UNPROCESSABLE_ENTITY,
                    "The full-file checksum did not match. Start a new upload."
                );
                if (file.equals(partial)) {
                    try {
                        Files.move(partial, source, StandardCopyOption.ATOMIC_MOVE);
                    } catch (AtomicMoveNotSupportedException unsupported) {
                        Files.move(partial, source);
                    }
                }
            } catch (IOException error) {
                throw new UncheckedIOException(error);
            }
            // A crash after the move is safe: retry hashes the source and commits
            // the queue transition. Duplicate completion never resets an active job.
            videos.queue(id);
            jdbc.update("UPDATE uploads SET completed=true,updated_at=now() WHERE video_id=?", id);
            return videos.get(id);
        });
    }

    private Path partial(UUID id) {
        return storage.directory(id).resolve("resumable.part");
    }

    private static boolean validDigest(String value) {
        return value != null && value.matches("[0-9a-f]{64}");
    }

    public static String sha256(byte[] data) {
        return HexFormat.of().formatHex(hash().digest(data));
    }

    private static MessageDigest hash() {
        try {
            return MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException error) {
            throw new IllegalStateException(error);
        }
    }

    private static String digest(Path path) throws IOException {
        var hash = hash();
        try (var stream = Files.newInputStream(path)) {
            byte[] bytes = new byte[64 * 1024];
            int count;
            while ((count = stream.read(bytes)) != -1) hash.update(bytes, 0, count);
        }
        return HexFormat.of().formatHex(hash.digest());
    }

    private static ResponseStatusException problem(HttpStatus status, String message) {
        return new ResponseStatusException(status, message);
    }
}
