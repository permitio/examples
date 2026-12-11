package com.example.blog.service;

import static java.net.HttpURLConnection.HTTP_CONFLICT;

import com.example.blog.web.ApiErrors.BadRequestException;
import com.example.blog.web.ApiErrors.PermitUnavailableException;
import com.example.blog.web.ApiErrors.UnauthorizedException;
import io.permit.sdk.Permit;
import io.permit.sdk.api.PermitApiError;
import io.permit.sdk.api.PermitContextError;
import io.permit.sdk.enforcement.User;
import java.io.IOException;
import java.util.List;
import java.util.regex.Pattern;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Service;

/** Creates users in Permit and gives them roles. */
@Service
public class UserService {

  /** The top-level roles that main.tf defines. */
  public static final List<String> ROLES = List.of("admin", "editor", "viewer");

  /** A user key: what sign-up accepts, and what the bearer token must be. */
  public static final Pattern USER_KEY = Pattern.compile("[A-Za-z0-9][A-Za-z0-9._@-]{0,127}");

  private final Permit permit;

  public UserService(Permit permit) {
    this.permit = permit;
  }

  /**
   * Creates the user in Permit, or updates it if the key exists: {@code permit.api.users.sync()}.
   *
   * @return the user key
   */
  public String signup(@Nullable String key) {
    if (key == null || !USER_KEY.matcher(key).matches()) {
      throw new BadRequestException(
          "key must be 1 to 128 letters, digits, '.', '_', '@' or '-', starting with a letter or"
              + " digit.");
    }
    try {
      permit.api.users.sync(new User.Builder(key).build());
    } catch (IOException | PermitApiError | PermitContextError e) {
      throw new PermitUnavailableException("permit.api.users.sync(" + key + ")", e);
    }
    return key;
  }

  /**
   * Gives the user a top-level role in the default tenant: {@code permit.api.users.assignRole}. A
   * role the user already has is not an error, so the walkthrough can run again.
   */
  public void assignRole(@Nullable User user, @Nullable String role) {
    if (user == null) {
      throw new UnauthorizedException();
    }
    if (role == null || !ROLES.contains(role)) {
      throw new BadRequestException("role must be one of " + String.join(", ", ROLES) + ".");
    }
    try {
      permit.api.users.assignRole(user.getKey(), role, Authorizer.TENANT);
    } catch (PermitApiError e) {
      if (e.getResponseCode() != HTTP_CONFLICT) {
        throw new PermitUnavailableException("permit.api.users.assignRole(" + role + ")", e);
      }
    } catch (IOException | PermitContextError e) {
      throw new PermitUnavailableException("permit.api.users.assignRole(" + role + ")", e);
    }
  }
}
