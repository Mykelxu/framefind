package dev.mykelxu.framefind;

import io.grpc.Context;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import java.util.UUID;
import org.slf4j.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
public class Indexer {

    private static final Logger log = LoggerFactory.getLogger(Indexer.class);
    private final VideoRepository repository;
    private final EmbeddingClient worker;
    private final boolean enabled;
    private volatile boolean ready;

    public Indexer(
        VideoRepository repository,
        EmbeddingClient worker,
        @Value("${framefind.indexing-enabled}") boolean enabled
    ) {
        this.repository = repository;
        this.worker = worker;
        this.enabled = enabled;
    }

    @EventListener(ApplicationReadyEvent.class)
    public void recover() {
        if (enabled) repository.recover();
        ready = true;
    }

    @Scheduled(fixedDelay = 2000)
    public void tick() {
        if (!ready || !enabled) return;
        UUID id = repository.claim();
        if (id == null) return;
        try (Context.CancellableContext context = Context.current().withCancellation()) {
            context.run(() -> {
                var events = worker.index(id);
                boolean complete = false;
                while (events.hasNext()) {
                    var event = events.next();
                    repository.accept(id, event);
                    if (event.getStage().equals("READY")) complete = true;
                }
                if (!complete) throw new IllegalStateException("Worker ended without a complete index.");
                log.info("Indexed video {}", id);
            });
        } catch (Exception error) {
            log.warn("Indexing failed for {}: {}", id, error.toString());
            String message = "Indexing failed. You can retry this video.";
            if (error instanceof StatusRuntimeException rpc) {
                if (rpc.getStatus().getCode() == Status.Code.INVALID_ARGUMENT) message = rpc
                    .getStatus()
                    .getDescription();
                else if (rpc.getStatus().getCode() == Status.Code.UNAVAILABLE) message =
                    "The inference worker is offline. Start it, then retry.";
                else if (rpc.getStatus().getCode() == Status.Code.DEADLINE_EXCEEDED) message =
                    "Indexing exceeded the four-minute limit. Try a shorter video.";
            }
            boolean transientFailure =
                error instanceof StatusRuntimeException rpc &&
                (rpc.getStatus().getCode() == Status.Code.UNAVAILABLE ||
                    rpc.getStatus().getCode() == Status.Code.RESOURCE_EXHAUSTED);
            if (transientFailure) {
                repository.retryTransient(
                    id,
                    "Worker temporarily unavailable. Automatic retries are limited to three attempts; retry manually if needed."
                );
            } else {
                repository.fail(id, message == null ? "Indexing failed." : message);
            }
        }
    }
}
