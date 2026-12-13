package dev.mykelxu.framefind;

import static dev.mykelxu.framefind.Models.*;

import dev.mykelxu.framefind.embeddings.v1.IndexVideoEvent;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.*;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

@Repository
public class VideoRepository {

    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;

    public VideoRepository(JdbcTemplate jdbc, TransactionTemplate tx) {
        this.jdbc = jdbc;
        this.tx = tx;
    }

    private final RowMapper<Video> videoMapper = (r, n) -> {
        UUID id = r.getObject("id", UUID.class);
        return new Video(
            id,
            r.getString("title"),
            r.getDouble("duration"),
            r.getInt("width"),
            r.getInt("height"),
            r.getString("status"),
            r.getInt("progress"),
            r.getInt("frame_count"),
            r.getTimestamp("created_at").toInstant(),
            r.getString("error"),
            "/api/videos/" + id + "/media",
            r.getInt("frame_count") > 0 ? "/api/videos/" + id + "/poster" : ""
        );
    };

    public List<Video> list() {
        return jdbc.query(
            "SELECT * FROM videos WHERE status <> 'UPLOADING' ORDER BY created_at DESC",
            videoMapper
        );
    }

    public Video get(UUID id) {
        return jdbc
            .query("SELECT * FROM videos WHERE id = ?", videoMapper, id)
            .stream()
            .findFirst()
            .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Video not found."));
    }

    public UUID reserve(String title) {
        return tx.execute(status -> {
            jdbc.execute("SELECT pg_advisory_xact_lock(6824101)");
            if (
                jdbc.queryForObject("SELECT count(*) FROM videos", Integer.class) >= 20
            ) throw new ResponseStatusException(
                HttpStatus.TOO_MANY_REQUESTS,
                "The local library is limited to 20 videos."
            );
            UUID id = UUID.randomUUID();
            jdbc.update(
                "INSERT INTO videos(id,title,status,model_id) VALUES (?,?,'UPLOADING',?)",
                id,
                title,
                MODEL
            );
            return id;
        });
    }

    public void queue(UUID id) {
        jdbc.update(
            "UPDATE videos SET status='QUEUED',progress=0,error=null,attempts=0,next_attempt_at=now(),updated_at=now() WHERE id=?",
            id
        );
    }

    public void retry(UUID id) {
        if (
            jdbc.update(
                "UPDATE videos SET status='QUEUED',progress=0,error=null,attempts=0,next_attempt_at=now(),updated_at=now() WHERE id=? AND status='FAILED'",
                id
            ) != 1
        ) throw new ResponseStatusException(HttpStatus.CONFLICT, "Only failed videos can be retried.");
    }

    public void removeReservation(UUID id) {
        jdbc.update("DELETE FROM videos WHERE id=? AND status='UPLOADING'", id);
    }

    public void recover() {
        // A single API instance owns this private workspace. Requeue interrupted jobs.
        jdbc.update(
            "UPDATE videos SET status=CASE WHEN attempts < 3 THEN 'QUEUED' ELSE 'FAILED' END,progress=0,error='Indexing was interrupted. Retry limit reached or waiting to resume.',next_attempt_at=now(),updated_at=now() WHERE status IN ('EXTRACTING','EMBEDDING')"
        );
        jdbc.update(
            "UPDATE videos SET status='FAILED',error='Upload was interrupted. Add the video again.',updated_at=now() WHERE status='UPLOADING' AND NOT EXISTS (SELECT 1 FROM uploads u WHERE u.video_id=videos.id)"
        );
    }

    public UUID claim() {
        return tx.execute(status -> {
            var ids = jdbc.query(
                "WITH next AS (SELECT id FROM videos WHERE status='QUEUED' AND next_attempt_at <= now() ORDER BY next_attempt_at,created_at FOR UPDATE SKIP LOCKED LIMIT 1) UPDATE videos v SET status='EXTRACTING',progress=2,attempts=attempts+1,frame_count=0,expected_frames=0,updated_at=now() FROM next WHERE v.id=next.id RETURNING v.id",
                (r, n) -> r.getObject(1, UUID.class)
            );
            if (ids.isEmpty()) return null;
            jdbc.update("DELETE FROM frames WHERE video_id=?", ids.get(0));
            return ids.get(0);
        });
    }

    public void accept(UUID id, IndexVideoEvent event) {
        tx.executeWithoutResult(status -> {
            String stage = event.getStage();
            if (
                !Set.of("EXTRACTING", "EMBEDDING", "READY").contains(stage)
            ) throw new IllegalArgumentException("Unknown worker stage.");
            for (var frame : event.getFramesList()) {
                var embedding = frame.getEmbedding();
                if (
                    !embedding.getModelId().equals(MODEL) ||
                    embedding.getDimensions() != DIMENSIONS ||
                    !frame.getFilename().matches("[0-9]{4}\\.jpg") ||
                    !Double.isFinite(frame.getTimestamp()) ||
                    frame.getTimestamp() < 0 ||
                    frame.getTimestamp() >= 180.1
                ) throw new IllegalArgumentException("Worker returned invalid frame metadata.");
                jdbc.update(
                    "INSERT INTO frames(id,video_id,timestamp,filename,embedding) VALUES (?,?,?,?,?::vector)",
                    UUID.fromString(frame.getFrameId()),
                    id,
                    frame.getTimestamp(),
                    frame.getFilename(),
                    vector(embedding.getValuesList())
                );
            }
            if (event.getDuration() > 0) {
                if (
                    event.getDuration() > 180 ||
                    !Double.isFinite(event.getDuration()) ||
                    event.getWidth() < 16 ||
                    event.getHeight() < 16
                ) throw new IllegalArgumentException("Worker returned invalid video metadata.");
                jdbc.update(
                    "UPDATE videos SET duration=?,width=?,height=?,expected_frames=? WHERE id=?",
                    event.getDuration(),
                    event.getWidth(),
                    event.getHeight(),
                    event.getTotalFrames(),
                    id
                );
            }
            int count = jdbc.queryForObject(
                "SELECT count(*) FROM frames WHERE video_id=?",
                Integer.class,
                id
            );
            if (stage.equals("READY")) {
                int expected = jdbc.queryForObject(
                    "SELECT expected_frames FROM videos WHERE id=?",
                    Integer.class,
                    id
                );
                if (
                    expected < 1 || expected > 90 || count != expected || count != event.getTotalFrames()
                ) throw new IllegalArgumentException("Worker returned an incomplete index.");
            }
            jdbc.update(
                "UPDATE videos SET status=?,progress=?,frame_count=?,updated_at=now() WHERE id=?",
                stage,
                Math.min(100, event.getProgress()),
                count,
                id
            );
        });
    }

    /** A retry round is at most three claims, including interrupted claims. */
    public void retryTransient(UUID id, String message) {
        jdbc.update(
            "UPDATE videos SET status=CASE WHEN attempts < 3 THEN 'QUEUED' ELSE 'FAILED' END," +
                "progress=0,error=?,next_attempt_at=now() + CASE WHEN attempts=1 THEN interval '5 seconds' ELSE interval '20 seconds' END," +
                "updated_at=now() WHERE id=? AND status IN ('EXTRACTING','EMBEDDING')",
            message.substring(0, Math.min(500, message.length())),
            id
        );
    }

    public void fail(UUID id, String message) {
        jdbc.update(
            "UPDATE videos SET status='FAILED',error=?,updated_at=now() WHERE id=?",
            message.substring(0, Math.min(500, message.length())),
            id
        );
    }

    public List<Frame> frames(UUID id) {
        if (!get(id).status().equals("READY")) return List.of();
        return jdbc.query(
            "SELECT * FROM frames WHERE video_id=? ORDER BY timestamp",
            (r, n) ->
                new Frame(
                    r.getObject("id", UUID.class),
                    id,
                    r.getDouble("timestamp"),
                    "/api/videos/" + id + "/frames/" + r.getObject("id")
                ),
            id
        );
    }

    public String thumbnail(UUID videoId, UUID frameId) {
        return jdbc
            .query(
                "SELECT filename FROM frames WHERE video_id=? AND id=?",
                (r, n) -> r.getString(1),
                videoId,
                frameId
            )
            .stream()
            .findFirst()
            .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Frame not found."));
    }

    public String poster(UUID id) {
        return jdbc
            .query(
                "SELECT filename FROM frames WHERE video_id=? ORDER BY timestamp LIMIT 1",
                (r, n) -> r.getString(1),
                id
            )
            .stream()
            .findFirst()
            .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Poster not ready."));
    }

    public String frameVector(UUID id, UUID frameId) {
        return jdbc
            .query(
                "SELECT f.embedding::text FROM frames f JOIN videos v ON v.id=f.video_id WHERE v.id=? AND f.id=? AND v.status='READY' AND v.model_id=?",
                (r, n) -> r.getString(1),
                id,
                frameId,
                MODEL
            )
            .stream()
            .findFirst()
            .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Frame not found."));
    }

    public double frameTimestamp(UUID id, UUID frameId) {
        return jdbc
            .query(
                "SELECT timestamp FROM frames WHERE video_id=? AND id=?",
                (r, n) -> r.getDouble(1),
                id,
                frameId
            )
            .stream()
            .findFirst()
            .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Frame not found."));
    }

    public List<Match> libraryCandidates(String queryVector, List<UUID> videoIds) {
        List<Object> args = new ArrayList<>();
        args.add(queryVector);
        args.add(MODEL);
        String filter = "";
        if (videoIds != null) {
            if (videoIds.isEmpty()) return List.of();
            var ids = videoIds.stream().distinct().toList();
            filter = " AND v.id IN (" + String.join(",", Collections.nCopies(ids.size(), "?")) + ")";
            args.addAll(ids);
        }
        // The local library is bounded to 20 videos x 90 frames. Read every eligible
        // frame in one statement/snapshot; truncating a global top-K first can starve
        // other videos when temporal diversity and per-video limits are applied.
        return jdbc.query(
            "SELECT f.*,v.title,1-(f.embedding <=> ?::vector) AS score FROM frames f " +
                "JOIN videos v ON v.id=f.video_id WHERE v.status='READY' AND v.model_id=?" +
                filter,
            (row, n) ->
                new Match(
                    row.getObject("id", UUID.class),
                    row.getObject("video_id", UUID.class),
                    row.getDouble("timestamp"),
                    "/api/videos/" + row.getObject("video_id") + "/frames/" + row.getObject("id"),
                    row.getDouble("score"),
                    row.getString("title")
                ),
            args.toArray()
        );
    }

    public List<Match> candidates(UUID id, String queryVector) {
        var candidates = jdbc.query(
            "SELECT f.*,v.title,1-(f.embedding <=> ?::vector) AS score FROM frames f JOIN videos v ON v.id=f.video_id WHERE v.id=? AND v.status='READY' AND v.model_id=? ORDER BY f.embedding <=> ?::vector,f.timestamp LIMIT 90",
            (r, n) ->
                new Match(
                    r.getObject("id", UUID.class),
                    id,
                    r.getDouble("timestamp"),
                    "/api/videos/" + id + "/frames/" + r.getObject("id"),
                    r.getDouble("score"),
                    r.getString("title")
                ),
            queryVector,
            id,
            MODEL,
            queryVector
        );
        return candidates;
    }
}
