package com.project.devsphere.gantt;

import java.net.URI;
import java.net.http.HttpClient;
import java.time.Duration;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.util.UriComponentsBuilder;
import tools.jackson.databind.JsonNode;

@Component
@Profile("gantt")
class GitHubUserOAuth {
    record User(long id, String login) {}
    private final RestClient http;
    private final String clientId;
    private final String secret;
    private final String callback;

    GitHubUserOAuth(@Value("${devsphere.github.oauth-client-id:}") String clientId,
                   @Value("${devsphere.github.oauth-client-secret:}") String secret,
                   @Value("${devsphere.github.oauth-callback-url:}") String callback) {
        this.clientId = clientId;
        this.secret = secret;
        this.callback = callback;
        var factory = new JdkClientHttpRequestFactory(HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(4)).build());
        factory.setReadTimeout(Duration.ofSeconds(6));
        http = RestClient.builder().requestFactory(factory).build();
    }

    boolean configured() {
        if (clientId.isBlank() || secret.isBlank() || callback.isBlank()) return false;
        try {
            URI uri = URI.create(callback);
            boolean loopback = "http".equals(uri.getScheme()) && ("localhost".equals(uri.getHost()) || "127.0.0.1".equals(uri.getHost()));
            return ("https".equals(uri.getScheme()) || loopback) && uri.getHost() != null && uri.getUserInfo() == null
                    && "/api/github/account/callback".equals(uri.getPath()) && uri.getQuery() == null && uri.getFragment() == null;
        } catch (IllegalArgumentException ignored) { return false; }
    }

    String authorize(String state, String challenge) {
        return UriComponentsBuilder.fromUriString("https://github.com/login/oauth/authorize")
                .queryParam("client_id", clientId).queryParam("redirect_uri", callback).queryParam("state", state)
                .queryParam("code_challenge", challenge).queryParam("code_challenge_method", "S256").build().encode().toUriString();
    }

    User identify(String code, String verifier) {
        try {
            var form = new LinkedMultiValueMap<String, String>();
            form.add("client_id", clientId);
            form.add("client_secret", secret);
            form.add("redirect_uri", callback);
            form.add("code", code);
            form.add("code_verifier", verifier);
            JsonNode token = http.post().uri("https://github.com/login/oauth/access_token").accept(MediaType.APPLICATION_JSON)
                    .contentType(MediaType.APPLICATION_FORM_URLENCODED).body(form).retrieve().body(JsonNode.class);
            if (token == null || token.path("access_token").asText().isBlank()) throw unavailable();
            JsonNode user = http.get().uri("https://api.github.com/user").headers(headers -> headers.setBearerAuth(token.path("access_token").asText()))
                    .retrieve().body(JsonNode.class);
            if (user == null || user.path("id").asLong() < 1 || !"User".equals(user.path("type").asText())
                    || !user.path("login").asText().matches("[A-Za-z0-9-]{1,80}")) throw unavailable();
            return new User(user.path("id").asLong(), user.path("login").asText());
        } catch (RestClientException failure) { throw unavailable(); }
    }

    private ResponseStatusException unavailable() {
        return new ResponseStatusException(HttpStatus.BAD_GATEWAY, "GitHub could not verify this account. Start the link again.");
    }
}
