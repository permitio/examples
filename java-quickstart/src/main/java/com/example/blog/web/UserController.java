package com.example.blog.web;

import static com.example.blog.web.CurrentUserInterceptor.USER_ATTRIBUTE;

import com.example.blog.service.UserService;
import io.permit.sdk.enforcement.User;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** Sign-up and role assignment: a stand-in for a real user directory. */
@RestController
@RequestMapping("/api/users")
public class UserController {

  private final UserService userService;

  public UserController(UserService userService) {
    this.userService = userService;
  }

  /** The body of a sign-up request. */
  public record SignupRequest(@Nullable String key) {}

  /** The user that sign-up created in Permit. */
  public record SignupResponse(String key) {}

  /** The body of a role assignment request. */
  public record RoleRequest(@Nullable String role) {}

  @PostMapping("/signup")
  @ResponseStatus(HttpStatus.CREATED)
  public SignupResponse signup(@RequestBody SignupRequest body) {
    return new SignupResponse(userService.signup(body.key()));
  }

  /**
   * Gives the calling user a role. Anyone can give themselves any role here: it stands in for an
   * admin screen, so that the walkthrough needs no second tool.
   */
  @PostMapping("/assign-role")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  public void assignRole(
      @RequestAttribute(name = USER_ATTRIBUTE, required = false) @Nullable User user,
      @RequestBody RoleRequest body) {
    userService.assignRole(user, body.role());
  }
}
