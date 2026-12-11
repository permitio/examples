package com.example.blog.service;

import com.example.blog.web.ApiErrors.ForbiddenException;
import com.example.blog.web.ApiErrors.PermitUnavailableException;
import com.example.blog.web.ApiErrors.UnauthorizedException;
import io.permit.sdk.Permit;
import io.permit.sdk.api.PermitApiError;
import io.permit.sdk.enforcement.Resource;
import io.permit.sdk.enforcement.User;
import java.io.IOException;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Service;

/** Asks the PDP whether a user may do an action, and stops the request when it may not. */
@Service
public class Authorizer {

  /** The Permit tenant every user, role and resource instance of this example lives in. */
  public static final String TENANT = "default";

  private final Permit permit;

  public Authorizer(Permit permit) {
    this.permit = permit;
  }

  /**
   * Runs {@code permit.check(user, action, resource)}.
   *
   * @throws UnauthorizedException when there is no user
   * @throws ForbiddenException when the PDP denies the action
   * @throws PermitUnavailableException when the PDP cannot be reached or answers with an error
   */
  public void authorize(@Nullable User user, String action, Resource resource) {
    if (user == null) {
      throw new UnauthorizedException();
    }
    boolean permitted;
    try {
      permitted = permit.check(user, action, resource);
    } catch (IOException | PermitApiError e) {
      throw new PermitUnavailableException("permit.check(" + action + ")", e);
    }
    if (!permitted) {
      String target =
          resource.getKey() == null
              ? resource.getType()
              : resource.getType() + ":" + resource.getKey();
      throw new ForbiddenException(user.getKey(), action, target);
    }
  }
}
