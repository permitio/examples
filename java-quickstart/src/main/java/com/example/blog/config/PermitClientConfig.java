package com.example.blog.config;

import io.permit.client.Permit;
import java.time.Duration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** The one {@link Permit} client the app shares. Spring closes it when the app stops. */
@Configuration
public class PermitClientConfig {

  /** How long a write through the PDP waits for the PDP to have the new data. */
  private static final Duration FACTS_SYNC_TIMEOUT = Duration.ofSeconds(10);

  /**
   * Checks go to the PDP. So do the writes (users, role assignments, resource instances,
   * relationships): the PDP forwards each to the Permit API and answers once its own copy has the
   * change, so the next check already sees it.
   */
  @Bean
  public Permit permit(PermitProperties properties) {
    return Permit.builder()
        .apiKey(properties.apiKey())
        .apiUrl(properties.apiUrl())
        .pdpUrl(properties.pdpUrl())
        .factsViaPdp(true)
        .waitForSync(FACTS_SYNC_TIMEOUT)
        .build();
  }
}
