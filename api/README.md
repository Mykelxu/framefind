# Java API

Spring Boot owns the library, shared media storage, asynchronous indexing state, and pgvector retrieval. `Indexer` claims one queued video at a time and calls the Python service over gRPC. Frames are committed in small batches, but retrieval only includes videos marked `READY` after their expected frame count has been verified.

Run `./mvnw test` for unit tests. Set `FRAMEFIND_DB_TEST=true` with a real database for transactional integration tests. See [development setup](../docs/development.md) for connection variables and commands.
