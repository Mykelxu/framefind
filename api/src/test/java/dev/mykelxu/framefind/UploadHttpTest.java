package dev.mykelxu.framefind;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.UUID;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class UploadHttpTest {

    @Test
    void rejectsOversizedBodiesAndInvalidSessionMetadataBeforeService() throws Exception {
        var uploads = mock(Uploads.class);
        var mvc = MockMvcBuilders.standaloneSetup(new UploadController(uploads)).build();
        mvc.perform(
            put("/api/uploads/" + UUID.randomUUID() + "/chunks?offset=0")
                .header("X-Chunk-SHA256", "0".repeat(64))
                .contentType(MediaType.APPLICATION_OCTET_STREAM)
                .content(new byte[Uploads.CHUNK_BYTES + 1])
        ).andExpect(status().isPayloadTooLarge());
        mvc.perform(post("/api/uploads").contentType(MediaType.APPLICATION_JSON).content("{}")).andExpect(
            status().isBadRequest()
        );
        verifyNoInteractions(uploads);
    }

    private MockHttpServletRequest chunkRequest() {
        var request = new MockHttpServletRequest();
        request.setContent(new byte[] { 1, 2 });
        return request;
    }

    @Test
    void boundsConcurrentChunkReadersAndReleasesSlots() throws Exception {
        var uploads = mock(Uploads.class);
        var controller = new UploadController(uploads);
        var entered = new CountDownLatch(2);
        var release = new CountDownLatch(1);
        when(uploads.append(any(), anyLong(), any(), any())).thenAnswer(invocation -> {
            entered.countDown();
            if (!release.await(10, TimeUnit.SECONDS)) throw new IllegalStateException("Fixture timed out");
            return null;
        });
        var pool = Executors.newFixedThreadPool(2);
        try {
            var first = pool.submit(() ->
                controller.chunk(UUID.randomUUID(), 0, "0".repeat(64), chunkRequest())
            );
            var second = pool.submit(() ->
                controller.chunk(UUID.randomUUID(), 0, "0".repeat(64), chunkRequest())
            );
            assertThat(entered.await(5, TimeUnit.SECONDS)).isTrue();
            assertThatThrownBy(() -> controller.chunk(UUID.randomUUID(), 0, "0".repeat(64), chunkRequest()))
                .isInstanceOf(org.springframework.web.server.ResponseStatusException.class)
                .hasMessageContaining("503");
            release.countDown();
            first.get(5, TimeUnit.SECONDS);
            second.get(5, TimeUnit.SECONDS);
            controller.chunk(UUID.randomUUID(), 0, "0".repeat(64), chunkRequest());
        } finally {
            release.countDown();
            pool.shutdownNow();
        }
    }
}
