package dev.mykelxu.framefind;

import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import io.grpc.Status;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class LibrarySearchHttpTest {

    @Test
    void invalidRequestsCannotReachDatabaseOrModel() throws Exception {
        var repository = mock(VideoRepository.class);
        var worker = mock(EmbeddingClient.class);
        var mvc = MockMvcBuilders.standaloneSetup(new LibrarySearchController(repository, worker)).build();
        for (var body : List.of(
            "{}",
            "{\"query\":\" \"}",
            "{\"query\":\"trees\",\"videoIds\":[]}",
            "{\"query\":\"trees\",\"limit\":25}",
            "{\"query\":\"trees\",\"perVideoLimit\":0}",
            "{\"query\":\"trees\",\"videoIds\":[null]}"
        )) {
            mvc.perform(
                post("/api/search/library").contentType(MediaType.APPLICATION_JSON).content(body)
            ).andExpect(status().isBadRequest());
        }
        verifyNoInteractions(repository, worker);
    }

    @Test
    void workerOutageReturnsServiceUnavailable() throws Exception {
        var repository = mock(VideoRepository.class);
        var worker = mock(EmbeddingClient.class);
        when(worker.text("trees")).thenThrow(Status.UNAVAILABLE.asRuntimeException());
        var mvc = MockMvcBuilders.standaloneSetup(new LibrarySearchController(repository, worker)).build();
        mvc.perform(
            post("/api/search/library")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"query\":\"trees\"}")
        ).andExpect(status().isServiceUnavailable());
        verifyNoInteractions(repository);
    }
}
