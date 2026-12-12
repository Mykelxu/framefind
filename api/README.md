# Java API

Planned Spring Boot service for uploads, indexing job state, search, and video metadata. No application code is implemented yet.

The API will own request validation and persistence. Search will use the shared gRPC embedding contract and pgvector, with explicit model/version compatibility checks so embeddings from different models cannot be mixed.
