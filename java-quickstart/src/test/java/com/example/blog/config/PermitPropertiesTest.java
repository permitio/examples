package com.example.blog.config;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullAndEmptySource;
import org.junit.jupiter.params.provider.ValueSource;

class PermitPropertiesTest {

  @ParameterizedTest
  @NullAndEmptySource
  @ValueSource(strings = {"  "})
  void aMissingApiKeyStopsTheAppWithTheFix(String apiKey) {
    assertThatThrownBy(() -> new PermitProperties(apiKey, "https://api.permit.io", "http://pdp"))
        .isInstanceOf(IllegalStateException.class)
        .hasMessageContaining("PERMIT_API_KEY")
        .hasMessageContaining(".env.example");
  }

  @ParameterizedTest
  @NullAndEmptySource
  void aMissingUrlStopsTheApp(String url) {
    assertThatThrownBy(() -> new PermitProperties("key", url, "http://pdp"))
        .hasMessageContaining("PERMIT_API_URL");
    assertThatThrownBy(() -> new PermitProperties("key", "https://api.permit.io", url))
        .hasMessageContaining("PERMIT_PDP_URL");
  }

  @Test
  void toStringLeavesTheKeyOut() {
    assertThat(new PermitProperties("secret-value", "https://api.permit.io", "http://pdp"))
        .asString()
        .doesNotContain("secret-value");
  }
}
