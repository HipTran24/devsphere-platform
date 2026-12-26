package com.project.devsphere.ai.application;

import com.project.devsphere.ai.domain.AiProviderType;
import com.project.devsphere.ai.infrastructure.AiProperties;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.mock.env.MockEnvironment;

import java.net.URI;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class AiEndpointValidatorTest {

    @ParameterizedTest
    @ValueSource(strings = {
            "https://169.254.169.254",
            "http://169.254.169.254/latest/meta-data",
            "https://169.254.170.2",
            "https://100.100.100.200",
            "https://[fd00:ec2::254]",
            "https://[::ffff:169.254.169.254]",
            "https://[::ffff:127.0.0.1]",
            "http://[::ffff:127.0.0.1]:8000",
            "https://100.64.0.1",
            "https://198.18.0.1",
            "https://metadata.google.internal",
            "https://metadata",
            "https://instance-data",
            "https://instance-data.ec2.internal",
            "https://169.254.10.20",
            "https://[fe80::1]",
            "https://224.0.0.1",
            "https://[ff02::1]",
            "https://0.0.0.0",
            "https://[::]",
            "https://user:pass@api.openai.com",
            "https://api.openai.com?token=abc",
            "https://api.openai.com#frag",
            "https://2130706433",
            "https://0177.0.0.1",
            "https://0x7f000001",
            "https://127.1",
            "ftp://api.openai.com",
            "/",
            "///",
            "relative/path/",
            "not a uri"
    })
    @DisplayName("Rejects metadata, link-local, multicast, unspecified, credentialed, and obfuscated URLs even when loopback self-host is allowed")
    void rejectsForbiddenEndpointsAlways(String url) {
        assertThatThrownBy(() -> AiEndpointValidator.validate(url, AiProviderType.OPENAI, true))
                .isInstanceOf(AiException.class);
        assertThatThrownBy(() -> AiEndpointValidator.validate(url, AiProviderType.VLLM_SELF_HOST, true))
                .isInstanceOf(AiException.class);
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "http://api.openai.com",
            "https://localhost:8443",
            "https://127.0.0.1:8443",
            "https://[::1]:8443",
            "https://[::ffff:127.0.0.1]:8443",
            "https://10.0.1.50",
            "https://172.16.0.10",
            "https://192.168.1.20",
            "https://[fd00::1]"
    })
    @DisplayName("OPENAI strictly requires HTTPS and rejects loopback/private addresses even when allowLoopbackSelfHost=true")
    void openAiRejectsHttpLoopbackAndPrivateAddresses(String url) {
        assertThatThrownBy(() -> AiEndpointValidator.validate(url, AiProviderType.OPENAI, true))
                .isInstanceOf(AiException.class);
    }

    @Test
    @DisplayName("OPENAI accepts public HTTPS endpoint and strips trailing slash")
    void openAiAcceptsPublicHttps() {
        URI validated = AiEndpointValidator.validate("https://api.openai.com/", AiProviderType.OPENAI, false);
        assertThat(validated.toString()).isEqualTo("https://api.openai.com");
    }

    @ParameterizedTest
    @EnumSource(value = AiProviderType.class, names = {"DEEPSEEK", "CODEX", "GEMINI", "CLAUDE"})
    void officialProvidersPinTheBase(AiProviderType provider) {
        var validator = new AiEndpointValidator(true);
        String official = provider.officialBaseUrl();
        assertThat(validator.validate(null, provider)).hasToString(official);
        assertThat(validator.validate(official + "/", provider)).hasToString(official);
        for (String url : new String[] {"https://different.example/v1", official + "/proxy",
                official.replace("https:", "http:"), official.replace("/v1", ":444/v1"), official + "?key=fixture"}) {
            assertThatThrownBy(() -> validator.validate(url, provider)).isInstanceOf(AiException.class);
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"https://10.0.1.50", "https://192.168.1.20", "https://[fd00::1]"})
    void customAndPersonalSelfHostedRejectPrivateRanges(String url) {
        var validator = new AiEndpointValidator(true);
        assertThatThrownBy(() -> validator.validate(url, AiProviderType.CUSTOM)).isInstanceOf(AiException.class);
        assertThatThrownBy(() -> validator.validatePersonal(url, AiProviderType.VLLM_SELF_HOST))
                .isInstanceOf(AiException.class);
        assertThat(validator.validate(url, AiProviderType.VLLM_SELF_HOST)).hasToString(url);
    }

    @Test
    void onlySelfHostedCanUseDevelopmentLoopback() {
        var validator = new AiEndpointValidator(true);
        String loopback = "http://localhost:8000";
        assertThatThrownBy(() -> validator.validate(loopback, AiProviderType.CUSTOM)).isInstanceOf(AiException.class);
        assertThat(validator.validatePersonal(loopback, AiProviderType.VLLM_SELF_HOST)).hasToString(loopback);
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "http://vllm.internal.example:8000",
            "http://127.0.0.1:8000",
            "https://127.0.0.1:8000",
            "https://localhost:8000",
            "https://[::1]:8000"
    })
    @DisplayName("VLLM_SELF_HOST rejects HTTP and loopback when allowLoopbackSelfHost=false")
    void vllmRejectsHttpAndLoopbackWhenDisabled(String url) {
        assertThatThrownBy(() -> AiEndpointValidator.validate(url, AiProviderType.VLLM_SELF_HOST, false))
                .isInstanceOf(AiException.class);
    }

    @Test
    @DisplayName("VLLM_SELF_HOST allows HTTPS private VPC endpoints always, and HTTP/loopback only when enabled")
    void vllmAllowsHttpsAlwaysAndLoopbackWhenEnabled() {
        assertThat(AiEndpointValidator.validate("https://10.0.1.50:8443/", AiProviderType.VLLM_SELF_HOST, false).toString())
                .isEqualTo("https://10.0.1.50:8443");
        assertThat(AiEndpointValidator.validate("http://127.0.0.1:8000/", AiProviderType.VLLM_SELF_HOST, true).toString())
                .isEqualTo("http://127.0.0.1:8000");
        assertThat(AiEndpointValidator.validate("http://localhost:8000", AiProviderType.VLLM_SELF_HOST, true).getHost())
                .isEqualTo("localhost");
        assertThat(AiEndpointValidator.validate("http://[::1]:8000", AiProviderType.VLLM_SELF_HOST, true).getPort())
                .isEqualTo(8000);
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "http://vllm.internal.example:8000",
            "http://10.0.1.50:8000",
            "http://vllm.example.com"
    })
    @DisplayName("BLOCKER-6: VLLM_SELF_HOST rejects plain http:// to non-loopback hosts even when allowLoopbackSelfHost=true")
    void vllmRejectsPlainHttpToNonLoopbackHosts(String url) {
        assertThatThrownBy(() -> AiEndpointValidator.validate(url, AiProviderType.VLLM_SELF_HOST, true))
                .isInstanceOf(AiException.class);
    }

    @Test
    @DisplayName("BLOCKER-6: prod profile hard-disables loopback and plain HTTP even if allowLoopbackSelfHost=true")
    void prodProfileHardDisablesLoopbackSelfHost() {
        AiProperties props = new AiProperties();
        props.setAllowLoopbackSelfHost(true);
        MockEnvironment prodEnv = new MockEnvironment();
        prodEnv.setActiveProfiles("prod");

        AiEndpointValidator validator = new AiEndpointValidator(props, prodEnv);
        assertThat(validator.isLoopbackSelfHostAllowed()).isFalse();

        assertThatThrownBy(() -> validator.validate("http://127.0.0.1:8000", AiProviderType.VLLM_SELF_HOST))
                .isInstanceOf(AiException.class);
        assertThatThrownBy(() -> validator.validate("http://localhost:8000", AiProviderType.VLLM_SELF_HOST))
                .isInstanceOf(AiException.class);
        assertThatThrownBy(() -> validator.validate("https://127.0.0.1:8000", AiProviderType.VLLM_SELF_HOST))
                .isInstanceOf(AiException.class);
        assertThat(validator.validate("https://10.0.1.50:8443", AiProviderType.VLLM_SELF_HOST).toString())
                .isEqualTo("https://10.0.1.50:8443");
    }
}
