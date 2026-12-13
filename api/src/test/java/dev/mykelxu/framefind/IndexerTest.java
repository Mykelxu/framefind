package dev.mykelxu.framefind;

import static org.mockito.Mockito.*;

import dev.mykelxu.framefind.embeddings.v1.IndexVideoEvent;
import io.grpc.Status;
import java.util.*;
import org.junit.jupiter.api.Test;

class IndexerTest {

    @Test
    void temporaryOutagesRetryButBadMediaAndTimeoutsFailImmediately() {
        for (var status : List.of(
            Status.UNAVAILABLE,
            Status.RESOURCE_EXHAUSTED,
            Status.INVALID_ARGUMENT,
            Status.DEADLINE_EXCEEDED
        )) {
            var repository = mock(VideoRepository.class);
            var worker = mock(EmbeddingClient.class);
            var id = UUID.randomUUID();
            when(repository.claim()).thenReturn(id);
            when(worker.index(id)).thenThrow(status.withDescription("Fixture").asRuntimeException());
            var indexer = new Indexer(repository, worker, true);
            indexer.recover();
            indexer.tick();
            if (status == Status.UNAVAILABLE || status == Status.RESOURCE_EXHAUSTED) {
                verify(repository).retryTransient(eq(id), anyString());
                verify(repository, never()).fail(any(), anyString());
            } else {
                verify(repository).fail(eq(id), anyString());
                verify(repository, never()).retryTransient(any(), anyString());
            }
        }
    }

    @Test
    void droppedStreamAfterPartialFramesQueuesARebuild() {
        var repository = mock(VideoRepository.class);
        var worker = mock(EmbeddingClient.class);
        var id = UUID.randomUUID();
        when(repository.claim()).thenReturn(id);
        var event = IndexVideoEvent.newBuilder().setStage("EMBEDDING").build();
        Iterator<IndexVideoEvent> stream = new Iterator<>() {
            boolean sent;

            public boolean hasNext() {
                if (sent) throw Status.UNAVAILABLE.asRuntimeException();
                return true;
            }

            public IndexVideoEvent next() {
                sent = true;
                return event;
            }
        };
        when(worker.index(id)).thenReturn(stream);
        var indexer = new Indexer(repository, worker, true);
        indexer.recover();
        indexer.tick();
        verify(repository).accept(id, event);
        verify(repository).retryTransient(eq(id), anyString());
    }
}
