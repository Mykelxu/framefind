package dev.mykelxu.framefind;

import java.io.IOException;
import java.nio.file.*;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.web.multipart.MultipartFile;

@Component
public class Storage {

    private final Path root;

    public Storage(@Value("${framefind.storage-root}") String root) throws IOException {
        this.root = Path.of(root).toAbsolutePath().normalize();
        Files.createDirectories(this.root);
    }

    public Path directory(UUID id) {
        return root.resolve(id.toString());
    }

    public Path source(UUID id) {
        return directory(id).resolve("source");
    }

    public Path preview(UUID id) {
        return directory(id).resolve("preview.mp4");
    }

    public Path poster(UUID id) {
        return directory(id).resolve("poster.jpg");
    }

    public Path thumbnail(UUID id, String filename) {
        if (!filename.matches("[0-9]{4}\\.jpg")) throw new IllegalArgumentException(
            "Invalid thumbnail filename."
        );
        return directory(id).resolve("frames").resolve(filename);
    }

    public void store(UUID id, MultipartFile file) throws IOException {
        Files.createDirectories(directory(id));
        Path temp = directory(id).resolve("upload.tmp");
        try {
            file.transferTo(temp);
            if (Files.size(temp) != file.getSize()) throw new IOException("Incomplete upload.");
            Files.move(temp, source(id), StandardCopyOption.REPLACE_EXISTING);
        } finally {
            Files.deleteIfExists(temp);
        }
    }

    public boolean exists(UUID id) {
        return Files.isRegularFile(source(id));
    }
}
