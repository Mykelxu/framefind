package dev.mykelxu.framefind;

import static dev.mykelxu.framefind.Models.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

import dev.mykelxu.framefind.embeddings.v1.*;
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
    properties = { "framefind.indexing-enabled=false", "framefind.storage-root=target/test-data" }
)
@EnabledIfEnvironmentVariable(named = "FRAMEFIND_DB_TEST", matches = "true")
class PipelineIntegrationTest {

    @Autowired
    VideoRepository repository;

    @Autowired
    VideoController controller;

    @Autowired
    JdbcTemplate jdbc;

    @MockitoBean
    EmbeddingClient embeddings;

    @BeforeEach
    void clean() {
        jdbc.update("DELETE FROM videos");
    }

    private List<Float> unit() {
        var v = new ArrayList<>(Collections.nCopies(512, 0f));
        v.set(0, 1f);
        return v;
    }

    private UUID prepare(int expected) {
        UUID id = repository.reserve("Film");
        repository.queue(id);
        assertThat(repository.claim()).isEqualTo(id);
        repository.accept(
            id,
            IndexVideoEvent.newBuilder()
                .setStage("EMBEDDING")
                .setProgress(20)
                .setDuration(30)
                .setWidth(160)
                .setHeight(90)
                .setTotalFrames(expected)
                .build()
        );
        return id;
    }

    private IndexedFrame frame(double time, String filename, List<Float> values) {
        return IndexedFrame.newBuilder()
            .setFrameId(UUID.randomUUID().toString())
            .setFilename(filename)
            .setTimestamp(time)
            .setEmbedding(Embedding.newBuilder().setModelId(MODEL).setDimensions(512).addAllValues(values))
            .build();
    }

    @Test
    void partialIndexCannotBeSearchedOrMarkedReady() {
        UUID id = prepare(2);
        repository.accept(
            id,
            IndexVideoEvent.newBuilder()
                .setStage("EMBEDDING")
                .setProgress(50)
                .addFrames(frame(0, "0001.jpg", unit()))
                .build()
        );
        assertThat(repository.frames(id)).isEmpty();
        assertThatThrownBy(() -> controller.search(new SearchRequest("rabbit", id, 8)))
            .isInstanceOf(ResponseStatusException.class)
            .hasMessageContaining("409");
        assertThatThrownBy(() ->
            repository.accept(
                id,
                IndexVideoEvent.newBuilder().setStage("READY").setProgress(100).setTotalFrames(2).build()
            )
        ).isInstanceOf(IllegalArgumentException.class);
        assertThat(repository.get(id).status()).isEqualTo("EMBEDDING");
        verifyNoInteractions(embeddings);
    }

    @Test
    void readyIndexUsesPgvectorAndGroupsNearbyFrames() {
        UUID id = prepare(3);
        repository.accept(
            id,
            IndexVideoEvent.newBuilder()
                .setStage("EMBEDDING")
                .setProgress(99)
                .addFrames(frame(0, "0001.jpg", unit()))
                .addFrames(frame(2, "0002.jpg", unit()))
                .addFrames(frame(10, "0003.jpg", unit()))
                .build()
        );
        repository.accept(
            id,
            IndexVideoEvent.newBuilder().setStage("READY").setProgress(100).setTotalFrames(3).build()
        );
        when(embeddings.text("rabbit")).thenReturn(vector(unit()));
        var response = controller.search(new SearchRequest("rabbit", id, 8));
        assertThat(response.matches()).extracting(Match::timestamp).containsExactly(0., 10.);
        assertThat(response.matches()).allSatisfy(m -> assertThat(m.score()).isCloseTo(1., within(.00001)));
        assertThat(response.searchedFrames()).isEqualTo(3);
        assertThat(repository.frames(id)).hasSize(3);
    }

    @Test
    void referenceFrameSearchUsesStoredVectorsAndExcludesTheSourceMoment() {
        UUID id = prepare(3);
        var anchor = frame(0, "0001.jpg", unit());
        repository.accept(
            id,
            IndexVideoEvent.newBuilder()
                .setStage("EMBEDDING")
                .setProgress(99)
                .addFrames(anchor)
                .addFrames(frame(2, "0002.jpg", unit()))
                .addFrames(frame(10, "0003.jpg", unit()))
                .build()
        );
        repository.accept(
            id,
            IndexVideoEvent.newBuilder().setStage("READY").setProgress(100).setTotalFrames(3).build()
        );
        var response = controller.searchFrame(
            new FrameSearchRequest(id, UUID.fromString(anchor.getFrameId()), 8)
        );
        assertThat(response.kind()).isEqualTo("frame");
        assertThat(response.matches()).extracting(Match::timestamp).containsExactly(10.);
        assertThat(response.timeline()).hasSize(3);
        verifyNoInteractions(embeddings);
    }

    @Test
    void invalidEmbeddingRollsBackWholeBatch() {
        UUID id = prepare(2);
        assertThatThrownBy(() ->
            repository.accept(
                id,
                IndexVideoEvent.newBuilder()
                    .setStage("EMBEDDING")
                    .setProgress(50)
                    .addFrames(frame(0, "0001.jpg", unit()))
                    .addFrames(frame(2, "0002.jpg", List.of(1f)))
                    .build()
            )
        ).isInstanceOf(IllegalArgumentException.class);
        assertThat(
            jdbc.queryForObject("SELECT count(*) FROM frames WHERE video_id=?", Integer.class, id)
        ).isZero();
        assertThat(repository.get(id).frameCount()).isZero();
    }

    @Test
    void recoveryAndRetryReplaceAnInterruptedIndex() {
        UUID id = prepare(2);
        repository.accept(
            id,
            IndexVideoEvent.newBuilder()
                .setStage("EMBEDDING")
                .setProgress(50)
                .addFrames(frame(0, "0001.jpg", unit()))
                .build()
        );
        repository.recover();
        assertThat(repository.claim()).isEqualTo(id);
        assertThat(
            jdbc.queryForObject("SELECT count(*) FROM frames WHERE video_id=?", Integer.class, id)
        ).isZero();
        assertThat(repository.get(id).frameCount()).isZero();
    }

    @Test
    void twoSchedulersCannotClaimTheSameVideo() throws Exception {
        UUID id = repository.reserve("Claim fixture");
        repository.queue(id);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            var a = pool.submit(repository::claim);
            var b = pool.submit(repository::claim);
            var claims = Arrays.asList(a.get(5, TimeUnit.SECONDS), b.get(5, TimeUnit.SECONDS));
            assertThat(claims.stream().filter(Objects::nonNull).toList()).containsExactly(id);
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void concurrentUploadsCannotExceedTheLibraryLimit() throws Exception {
        for (int i = 0; i < 19; i++) repository.reserve("Existing " + i);
        ExecutorService pool = Executors.newFixedThreadPool(6);
        try {
            List<Future<Boolean>> requests = new ArrayList<>();
            for (int i = 0; i < 6; i++) requests.add(
                pool.submit(() -> {
                    try {
                        repository.reserve("Concurrent upload");
                        return true;
                    } catch (ResponseStatusException error) {
                        assertThat(error.getStatusCode().value()).isEqualTo(429);
                        return false;
                    }
                })
            );
            int successes = 0;
            for (var request : requests) if (request.get(10, TimeUnit.SECONDS)) successes++;
            assertThat(successes).isEqualTo(1);
            assertThat(jdbc.queryForObject("SELECT count(*) FROM videos", Integer.class)).isEqualTo(20);
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void retryCannotResetAnAlreadyQueuedOrActiveJob() {
        UUID id = prepare(1);
        repository.fail(id, "Fixture failure");
        repository.retry(id);
        assertThatThrownBy(() -> repository.retry(id))
            .isInstanceOf(ResponseStatusException.class)
            .hasMessageContaining("409");
        assertThat(repository.claim()).isEqualTo(id);
        assertThatThrownBy(() -> repository.retry(id))
            .isInstanceOf(ResponseStatusException.class)
            .hasMessageContaining("409");
        assertThat(repository.get(id).status()).isEqualTo("EXTRACTING");
    }

    @Test
    void boundedLibraryRejectsTheTwentyFirstUpload() {
        for (int i = 0; i < 20; i++) repository.reserve("Film " + i);
        assertThatThrownBy(() -> repository.reserve("One too many"))
            .isInstanceOf(ResponseStatusException.class)
            .hasMessageContaining("429");
    }
}
