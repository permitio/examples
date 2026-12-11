package com.example.blog.config;

import io.permit.sdk.Permit;
import io.permit.sdk.PermitConfig;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** The one {@link Permit} client the app shares. */
@Configuration
public class PermitClientConfig {

  /** How long a write through the PDP waits for the PDP to have the new data, in seconds. */
  private static final int FACTS_SYNC_TIMEOUT_SECONDS = 10;

  /**
   * Checks go to the PDP. So do the writes (users, role assignments, resource instances,
   * relationships): the PDP forwards each to the Permit API and answers once its own copy has the
   * change, so the next check already sees it.
   */
  @Bean
  public Permit permit(PermitProperties properties) {
    return new Permit(
        new PermitConfig.Builder(properties.apiKey())
            .withApiUrl(properties.apiUrl())
            .withPdpAddress(properties.pdpUrl())
            .withProxyFactsViaPdp(true)
            .withFactsSyncTimeout(FACTS_SYNC_TIMEOUT_SECONDS)
            .withDebugMode(false)
            .build());
  }
}
