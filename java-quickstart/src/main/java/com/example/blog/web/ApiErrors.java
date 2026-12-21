package com.example.blog.web;

/** The errors the API answers with, each mapped to a status by {@link ApiExceptionHandler}. */
public final class ApiErrors {

  private ApiErrors() {}

  /** 400: the request body is missing a field or has an invalid value. */
  public static final class BadRequestException extends RuntimeException {
    private static final long serialVersionUID = 1L;

    public BadRequestException(String message) {
      super(message);
    }
  }

  /** 401: the request has no user. */
  public static final class UnauthorizedException extends RuntimeException {
    private static final long serialVersionUID = 1L;

    public UnauthorizedException() {
      super("Send the user key as a bearer token: Authorization: Bearer <user key>.");
    }
  }

  /** 403: Permit denied the action. */
  public static final class ForbiddenException extends RuntimeException {
    private static final long serialVersionUID = 1L;

    public ForbiddenException(String userKey, String action, String resource) {
      super("Permit denied " + userKey + " the action " + action + " on " + resource + ".");
    }
  }

  /** 404: no blog or comment with that ID. */
  public static final class NotFoundException extends RuntimeException {
    private static final long serialVersionUID = 1L;

    public NotFoundException(String message) {
      super(message);
    }
  }

  /**
   * 502: a call to the Permit API or the PDP failed, so the app cannot decide or record. The
   * message names the operation only; the cause, with its upstream details, goes to the log.
   */
  public static final class PermitUnavailableException extends RuntimeException {
    private static final long serialVersionUID = 1L;

    public PermitUnavailableException(String operation, Throwable cause) {
      super("Permit request failed: " + operation + ".", cause);
    }
  }
}
