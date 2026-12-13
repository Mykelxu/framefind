# Java API

Spring Boot owns the library, shared media storage, asynchronous indexing state, and pgvector retrieval. `Indexer` claims one queued video at a time and calls the Python service over gRPC. Frames are committed in small batches, but retrieval only includes videos marked `READY` after their expected frame count has been verified.

Run `./mvnw test` for unit tests. Set `FRAMEFIND_DB_TEST=true` with `DATABASE_URL=jdbc:postgresql://127.0.0.1:55435/framefind_test` for transactional integration tests. Create this dedicated test database first; other database names are rejected. See [development setup](../docs/development.md) for connection variables and commands.
