package com.project.devsphere.gantt;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.json.JsonMapper;

class GitHubAiReviewTests {
    @Test
    void matchesFindingsToAddedLinesAndRejectsInventedEvidence() {
        var patches = List.of(new GitHubAiReview.FilePatch("src/Task.java", """
                @@ -5,2 +5,3 @@
                 void update() {
                +    save(task);
                 }
                """));
        var json = JsonMapper.builder().build();
        var unsupported = json.readTree("""
                [{"file":"src/Task.java","line":5,"severity":"blocker","evidence":"void update() {","message":"Unmatched line."}]
                """);
        assertThrows(ResponseStatusException.class, () -> GitHubAiReview.validate(unsupported, patches));
        var supported = json.readTree("""
                [{"file":"src/Task.java","line":6,"severity":"suggestion","evidence":"    save(task);","message":"Add a test."}]
                """);
        assertEquals(List.of(new GitHubAiReview.Finding("src/Task.java", 6, "suggestion", "    save(task);", "Add a test.")),
                GitHubAiReview.validate(supported, patches));
    }
}
