package com.project.devsphere.identity.api;

import com.project.devsphere.identity.application.SessionService;
import com.project.devsphere.identity.application.UserProfileService;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.time.Duration;
import java.util.Objects;
import java.util.UUID;

/**
 * Serves authenticated user avatar binaries with strict workspace-scoped visibility.
 */
@RestController
@RequestMapping("/api/v1/users")
public class UserAvatarController {

    private final UserProfileService userProfileService;

    public UserAvatarController(UserProfileService userProfileService) {
        this.userProfileService = Objects.requireNonNull(userProfileService, "userProfileService must not be null");
    }

    @GetMapping("/{userId}/avatar")
    public ResponseEntity<byte[]> getUserAvatar(
            @AuthenticationPrincipal SessionService.Principal principal,
            @PathVariable UUID userId) {
        return userProfileService.getUserAvatar(principal, userId)
                .map(avatar -> ResponseEntity.ok()
                        .contentType(MediaType.parseMediaType(avatar.contentType()))
                        .cacheControl(CacheControl.maxAge(Duration.ofMinutes(5)).cachePrivate())
                        .header(HttpHeaders.CONTENT_DISPOSITION, "inline")
                        .header("X-Content-Type-Options", "nosniff")
                        .body(avatar.data()))
                .orElseGet(() -> ResponseEntity.notFound()
                        .cacheControl(CacheControl.noStore())
                        .build());
    }
}
