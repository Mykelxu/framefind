package dev.mykelxu.framefind;

import static org.assertj.core.api.Assertions.*;

import java.nio.file.*;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.mock.web.MockMultipartFile;

class StorageTest {

    @TempDir
    Path root;

    @Test
    void untrustedFilenameCannotChooseStorageLocation() throws Exception {
        Storage storage = new Storage(root.toString());
        UUID id = UUID.randomUUID();
        storage.store(
            id,
            new MockMultipartFile("file", "../../outside.mp4", "video/mp4", new byte[] { 1, 2, 3 })
        );
        assertThat(Files.readAllBytes(storage.source(id))).containsExactly(1, 2, 3);
        assertThat(storage.source(id)).isEqualTo(root.resolve(id.toString()).resolve("source"));
        assertThat(Files.exists(storage.directory(id).resolve("upload.tmp"))).isFalse();
    }

    @Test
    void thumbnailPathsAreStrictlyScoped() throws Exception {
        Storage storage = new Storage(root.toString());
        UUID id = UUID.randomUUID();
        assertThatThrownBy(() -> storage.thumbnail(id, "../source")).isInstanceOf(
            IllegalArgumentException.class
        );
        assertThat(storage.thumbnail(id, "0001.jpg")).isEqualTo(
            root.resolve(id.toString()).resolve("frames/0001.jpg")
        );
    }
}
