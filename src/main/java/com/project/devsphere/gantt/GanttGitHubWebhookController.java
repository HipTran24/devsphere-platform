package com.project.devsphere.gantt;

import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import org.springframework.context.annotation.Profile;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;

@RestController
@Profile("gantt")
class GanttGitHubWebhookController {
    private static final int MAX_EVENT_BYTES = 25 * 1024 * 1024;
    private final ProjectGitHubStore store;

    GanttGitHubWebhookController(ProjectGitHubStore store) { this.store = store; }

    @PostMapping("/api/v1/integrations/github/webhook")
    ResponseEntity<Void> receive(@RequestHeader(value = "X-GitHub-Delivery", required = false) String delivery,
                                 @RequestHeader(value = "X-GitHub-Event", required = false) String event,
                                 @RequestHeader(value = "X-Hub-Signature-256", required = false) String signature,
                                 HttpServletRequest request) throws IOException {
        if (request.getContentLengthLong() > MAX_EVENT_BYTES) return ResponseEntity.status(413).build();
        byte[] body = request.getInputStream().readNBytes(MAX_EVENT_BYTES + 1);
        if (body.length > MAX_EVENT_BYTES) return ResponseEntity.status(413).build();
        return store.receive(delivery, event, signature, body) ? ResponseEntity.accepted().build() : ResponseEntity.ok().build();
    }
}
