package dev.mykelxu.framefind;

import static dev.mykelxu.framefind.Models.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import dev.mykelxu.framefind.embeddings.v1.ClipScore;
import dev.mykelxu.framefind.embeddings.v1.ClipSearchResponse;
import java.time.Instant;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

class ClipControllerTest {

    @Test
    void returnsDistinctPlayableIntervalsAndPreservesModelIdentity() {
        UUID id = UUID.randomUUID();
        var repository = mock(VideoRepository.class);
        var embeddings = mock(EmbeddingClient.class);
        when(repository.get(id)).thenReturn(
            new Video(id, "fixture", 12, 224, 224, "READY", 100, 6, Instant.now(), null, "media", "poster")
        );
        when(repository.frames(id)).thenReturn(
            List.of(new Frame(UUID.randomUUID(), id, 0, "zero"), new Frame(UUID.randomUUID(), id, 6, "six"))
        );
        when(embeddings.clips(id, "throwing an apple")).thenReturn(
            ClipSearchResponse.newBuilder()
                .setModelId("microsoft/xclip-base-patch32")
                .addClips(ClipScore.newBuilder().setStart(0).setEnd(4).setScore(.9))
                .addClips(ClipScore.newBuilder().setStart(2).setEnd(6).setScore(.8))
                .addClips(ClipScore.newBuilder().setStart(6).setEnd(10).setScore(.7))
                .build()
        );
        var response = new ClipController(repository, embeddings).search(
            new SearchRequest("throwing an apple", id, 5)
        );
        assertEquals(3, response.searchedClips());
        assertEquals("clip", response.kind());
        assertEquals(
            List.of(0., 6.),
            response.matches().stream().map(ClipController.ClipMatch::timestamp).toList()
        );
        assertEquals(
            List.of(4., 10.),
            response.matches().stream().map(ClipController.ClipMatch::endTimestamp).toList()
        );
        assertEquals(2, response.timeline().size());
        assertEquals("six", response.matches().get(1).thumbnailUrl());
    }

    @Test
    void refusesWorkerIntervalsBeyondTheUploadedVideo() {
        UUID id = UUID.randomUUID();
        var repository = mock(VideoRepository.class);
        var embeddings = mock(EmbeddingClient.class);
        when(repository.get(id)).thenReturn(
            new Video(id, "fixture", 5, 224, 224, "READY", 100, 3, Instant.now(), null, "media", "poster")
        );
        when(embeddings.clips(id, "query")).thenReturn(
            ClipSearchResponse.newBuilder()
                .setModelId("microsoft/xclip-base-patch32")
                .addClips(ClipScore.newBuilder().setStart(0).setEnd(100).setScore(.8))
                .build()
        );
        assertThrows(ResponseStatusException.class, () ->
            new ClipController(repository, embeddings).search(new SearchRequest("query", id, 5))
        );
    }
}
