package dev.mykelxu.framefind;

import static dev.mykelxu.framefind.Models.*;

import dev.mykelxu.framefind.embeddings.v1.*;
import io.grpc.*;
import jakarta.annotation.PreDestroy;
import java.util.*;
import java.util.concurrent.TimeUnit;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public class EmbeddingClient {

    private final ManagedChannel channel;
    private final EmbeddingsGrpc.EmbeddingsBlockingStub stub;

    public EmbeddingClient(@Value("${framefind.worker-target}") String target) {
        channel = ManagedChannelBuilder.forTarget(target)
            .usePlaintext()
            .maxInboundMessageSize(9_000_000)
            .build();
        stub = EmbeddingsGrpc.newBlockingStub(channel);
    }

    public String text(String query) {
        var result = stub
            .withDeadlineAfter(15, TimeUnit.SECONDS)
            .embedText(
                EmbedTextRequest.newBuilder()
                    .setRequestId(UUID.randomUUID().toString())
                    .setText(query)
                    .setModelId(MODEL)
                    .build()
            );
        if (
            !result.getModelId().equals(MODEL) || result.getDimensions() != DIMENSIONS
        ) throw new IllegalArgumentException("Worker model does not match the frame index.");
        return vector(result.getValuesList());
    }

    public Iterator<IndexVideoEvent> index(UUID id) {
        return stub
            .withDeadlineAfter(240, TimeUnit.SECONDS)
            .indexVideo(IndexVideoRequest.newBuilder().setVideoId(id.toString()).setModelId(MODEL).build());
    }

    public ClipSearchResponse clips(UUID id, String query) {
        return stub
            .withDeadlineAfter(240, TimeUnit.SECONDS)
            .searchClips(ClipSearchRequest.newBuilder().setVideoId(id.toString()).setText(query).build());
    }

    @PreDestroy
    public void close() throws InterruptedException {
        channel.shutdownNow();
        channel.awaitTermination(3, TimeUnit.SECONDS);
    }
}
