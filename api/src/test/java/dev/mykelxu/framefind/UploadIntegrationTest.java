package dev.mykelxu.framefind;

import static org.assertj.core.api.Assertions.*;

import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.web.server.ResponseStatusException;

@SpringBootTest(
    properties = { "framefind.indexing-enabled=false", "framefind.storage-root=target/upload-test-data" }
)
@EnabledIfEnvironmentVariable(named = "FRAMEFIND_DB_TEST", matches = "true")
class UploadIntegrationTest {

    @Autowired
    Uploads uploads;

    @Autowired
    VideoRepository videos;

    @Autowired
    Storage storage;

    @Autowired
    JdbcTemplate jdbc;

    @MockitoBean
    EmbeddingClient embeddings;

    private final byte[] data = { 1, 2, 3, 4, 5, 6, 7, 8 };

    @BeforeEach
    void clean() {
        if (
            !"framefind_test".equals(jdbc.queryForObject("SELECT current_database()", String.class))
        ) throw new IllegalStateException("Tests require framefind_test.");
        jdbc.update("DELETE FROM videos");
    }

    private Uploads.Session create() {
        return uploads.create(UUID.randomUUID(), "Video.mp4", data.length, Uploads.sha256(data));
    }

    private Uploads.Session append(UUID id, int offset, byte[] bytes) {
        return uploads.append(id, offset, bytes, Uploads.sha256(bytes));
    }

    @Test
    void createAndChunkResponseLossDoNotAllocateOrAppendTwice() throws Exception {
        UUID key = UUID.randomUUID();
        var first = uploads.create(key, "Video.mp4", data.length, Uploads.sha256(data));
        assertThat(uploads.create(key, "Video.mp4", data.length, Uploads.sha256(data)).id()).isEqualTo(
            first.id()
        );
        assertThat(jdbc.queryForObject("SELECT count(*) FROM videos", Integer.class)).isEqualTo(1);
        byte[] half = Arrays.copyOfRange(data, 0, 4);
        append(first.id(), 0, half);
        assertThat(append(first.id(), 0, half).receivedBytes()).isEqualTo(4);
        assertThat(Files.readAllBytes(storage.directory(first.id()).resolve("resumable.part"))).isEqualTo(
            half
        );
        assertThatThrownBy(() -> append(first.id(), 0, new byte[] { 9, 9, 9, 9 }))
            .isInstanceOf(ResponseStatusException.class)
            .hasMessageContaining("409");
        assertThatThrownBy(() -> uploads.create(key, "Other.mp4", 4, Uploads.sha256(half)))
            .isInstanceOf(ResponseStatusException.class)
            .hasMessageContaining("409");
    }

    @Test
    void restartPreservesTheOffsetAndDiscardsOnlyAnUncommittedTail() throws Exception {
        var session = create();
        append(session.id(), 0, Arrays.copyOfRange(data, 0, 4));
        Path partial = storage.directory(session.id()).resolve("resumable.part");
        Files.write(partial, new byte[] { 99, 99, 99 }, StandardOpenOption.APPEND);
        videos.recover();
        assertThat(videos.get(session.id()).status()).isEqualTo("UPLOADING");
        assertThat(uploads.get(session.id()).receivedBytes()).isEqualTo(4);
        append(session.id(), 4, Arrays.copyOfRange(data, 4, 8));
        assertThat(uploads.complete(session.id()).status()).isEqualTo("QUEUED");
        assertThat(Files.readAllBytes(storage.source(session.id()))).isEqualTo(data);
        assertThat(Files.exists(partial)).isFalse();
    }

    @Test
    void completionRecoversAMoveBeforeCommitAndNeverResetsAnActiveJob() throws Exception {
        var session = create();
        append(session.id(), 0, data);
        Files.move(storage.directory(session.id()).resolve("resumable.part"), storage.source(session.id()));
        uploads.complete(session.id());
        assertThat(videos.claim()).isEqualTo(session.id());
        assertThat(uploads.complete(session.id()).status()).isEqualTo("EXTRACTING");
        assertThat(append(session.id(), 0, data).receivedBytes()).isEqualTo(data.length);
        assertThat(
            jdbc.queryForObject("SELECT attempts FROM videos WHERE id=?", Integer.class, session.id())
        ).isEqualTo(1);
    }

    @Test
    void checksumOffsetsAndIncompleteCompletionCannotPublishBadMedia() {
        var session = create();
        assertThatThrownBy(() -> uploads.append(session.id(), 0, data, "0".repeat(64)))
            .isInstanceOf(ResponseStatusException.class)
            .hasMessageContaining("400");
        assertThatThrownBy(() -> append(session.id(), 1, new byte[] { 1 }))
            .isInstanceOf(ResponseStatusException.class)
            .hasMessageContaining("409");
        assertThatThrownBy(() -> uploads.complete(session.id()))
            .isInstanceOf(ResponseStatusException.class)
            .hasMessageContaining("409");
        assertThat(uploads.get(session.id()).receivedBytes()).isZero();
        byte[] wrong = { 8, 7, 6, 5, 4, 3, 2, 1 };
        append(session.id(), 0, wrong);
        assertThatThrownBy(() -> uploads.complete(session.id()))
            .isInstanceOf(ResponseStatusException.class)
            .hasMessageContaining("422");
        assertThat(videos.get(session.id()).status()).isEqualTo("UPLOADING");
    }

    @Test
    void concurrentDuplicateChunksAndCompletionsAreIdempotent() throws Exception {
        var session = create();
        var pool = Executors.newFixedThreadPool(2);
        try {
            var a = pool.submit(() -> append(session.id(), 0, data));
            var b = pool.submit(() -> append(session.id(), 0, data));
            assertThat(a.get(10, TimeUnit.SECONDS).receivedBytes()).isEqualTo(8);
            assertThat(b.get(10, TimeUnit.SECONDS).receivedBytes()).isEqualTo(8);
            var c = pool.submit(() -> uploads.complete(session.id()));
            var d = pool.submit(() -> uploads.complete(session.id()));
            assertThat(c.get(10, TimeUnit.SECONDS).status()).isEqualTo("QUEUED");
            assertThat(d.get(10, TimeUnit.SECONDS).status()).isEqualTo("QUEUED");
            assertThat(Files.readAllBytes(storage.source(session.id()))).isEqualTo(data);
        } finally {
            pool.shutdownNow();
        }
    }
}
