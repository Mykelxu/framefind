package dev.mykelxu.framefind;

import static dev.mykelxu.framefind.Models.*;

import java.util.UUID;
import org.springframework.web.bind.annotation.*;

@RestController
public class ProjectionController {

    private final ProjectionService service;

    public ProjectionController(ProjectionService service) {
        this.service = service;
    }

    @GetMapping("/api/videos/{id}/projection")
    public Projection project(@PathVariable UUID id) {
        return service.project(id);
    }
}
