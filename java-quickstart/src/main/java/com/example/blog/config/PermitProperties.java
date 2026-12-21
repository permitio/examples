package com.example.blog.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Where the app reaches Permit, from {@code application.yaml} and the environment.
 *
 * @param apiKey an environment-level API key ({@code PERMIT_API_KEY})
 * @param apiUrl the Permit API, where users, roles and resource instances are written
 * @param pdpUrl the policy decision point that answers {@code permit.check()}
 */
@ConfigurationProperties(prefix = "permit")
public record PermitProperties(String apiKey, String apiUrl, String pdpUrl) {

  public PermitProperties {
    if (apiKey == null || apiKey.isBlank()) {
      throw new IllegalStateException(
          "PERMIT_API_KEY is not set. Copy .env.example to .env and set an environment-level API"
              + " key from Permit (Settings > API Keys).");
    }
    if (apiUrl == null || apiUrl.isBlank()) {
      throw new IllegalStateException("permit.api-url is empty: set PERMIT_API_URL.");
    }
    if (pdpUrl == null || pdpUrl.isBlank()) {
      throw new IllegalStateException("permit.pdp-url is empty: set PERMIT_PDP_URL.");
    }
  }

  @Override
  public String toString() {
    return "PermitProperties[apiUrl=" + apiUrl + ", pdpUrl=" + pdpUrl + "]";
  }
}
