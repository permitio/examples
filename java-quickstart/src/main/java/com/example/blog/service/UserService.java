package com.example.blog.service;

import com.example.blog.web.ApiErrors.BadRequestException;
import com.example.blog.web.ApiErrors.PermitUnavailableException;
import com.example.blog.web.ApiErrors.UnauthorizedException;
import io.permit.client.ConflictException;
import io.permit.client.Permit;
import io.permit.client.PermitException;
import io.permit.client.User;
import io.permit.client.model.UserCreate;
import io.permit.client.model.UserRoleCreate;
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
   * Creates the user in Permit, or updates it if the key exists: {@code permit.users().sync()}.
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
      permit.users().sync(UserCreate.builder(key).build());
    } catch (PermitException e) {
      throw new PermitUnavailableException("permit.users().sync(" + key + ")", e);
    }
    return key;
  }

  /**
   * Gives the user a top-level role in the default tenant: {@code permit.users().assignRole()}. A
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
      permit
          .users()
          .assignRole(user.key(), UserRoleCreate.builder(role).tenant(Authorizer.TENANT).build());
    } catch (ConflictException e) {
      // Another request gave the user this role at the same moment.
    } catch (PermitException e) {
      throw new PermitUnavailableException("permit.users().assignRole(" + role + ")", e);
    }
  }
}
