package com.example.blog;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.function.Predicate;
import org.jspecify.annotations.Nullable;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * A stand-in for Permit on a local port: the API's key-scope endpoint, and the PDP's {@code
 * /allowed} and {@code /facts} endpoints. It records every request, answers checks with the policy
 * a test sets, and can fail on demand. The SDK under test sends real HTTP requests to it.
 */
final class FakePermit implements AutoCloseable {

  /** A request the fake received. {@code body} is empty JSON when the request had none. */
  record Call(String method, String path, @Nullable String query, JsonNode body) {}

  /** A {@code permit.check()} the PDP received. */
  record Check(
      String user,
      String action,
      String type,
      @Nullable String key,
      @Nullable String tenant,
      Map<String, Object> attributes) {}

  private static final JsonMapper JSON = JsonMapper.builder().build();
  private static final String ID = "00000000-0000-4000-8000-000000000000";
  private static final String TIME = "2026-01-01T00:00:00+00:00";

  /** The fields that name another object, for which Permit's answer also holds its ID. */
  private static final List<String> REFERENCES =
      List.of(
          "object",
          "relation",
          "resource",
          "resource_instance",
          "role",
          "subject",
          "tenant",
          "user");

  private final HttpServer server;
  private final List<Call> calls = new CopyOnWriteArrayList<>();
  private final List<Check> checks = new CopyOnWriteArrayList<>();
  private final List<ObjectNode> instances = new CopyOnWriteArrayList<>();
  private volatile Predicate<Check> policy = check -> false;
  private volatile @Nullable String failingPath;
  private volatile int failingStatus;

  FakePermit() throws IOException {
    server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
    server.createContext("/", this::handle);
    server.start();
  }

  String url() {
    return "http://127.0.0.1:" + server.getAddress().getPort();
  }

  /** Forgets every call and check, denies everything and stops failing. */
  void reset() {
    calls.clear();
    checks.clear();
    instances.clear();
    policy = check -> false;
    failingPath = null;
  }

  void allowWhen(Predicate<Check> newPolicy) {
    policy = newPolicy;
  }

  /** Answers every request whose path starts with {@code pathPrefix} with {@code status}. */
  void failOn(String pathPrefix, int status) {
    failingPath = pathPrefix;
    failingStatus = status;
  }

  /** Resource instances that {@code GET /facts/resource_instances} lists. */
  void addInstance(String resource, String key) {
    instances.add(
        stored(
            JSON.createObjectNode()
                .put("resource", resource)
                .put("key", key)
                .put("tenant", "default")));
  }

  List<Call> calls() {
    return List.copyOf(calls);
  }

  /** The calls to the PDP's facts endpoints, which the SDK sends Permit's data writes to. */
  List<Call> factCalls() {
    return calls.stream().filter(call -> call.path().startsWith("/facts/")).toList();
  }

  List<Check> checks() {
    return List.copyOf(checks);
  }

  @Override
  public void close() {
    server.stop(0);
  }

  private void handle(HttpExchange exchange) throws IOException {
    try (exchange) {
      String method = exchange.getRequestMethod();
      String path = exchange.getRequestURI().getPath();
      String query = exchange.getRequestURI().getQuery();
      byte[] raw = exchange.getRequestBody().readAllBytes();
      JsonNode body = raw.length == 0 ? JSON.createObjectNode() : JSON.readTree(raw);
      calls.add(new Call(method, path, query, body));

      String failing = failingPath;
      if (failing != null && path.startsWith(failing)) {
        respond(exchange, failingStatus, "{\"detail\":\"fake failure\"}");
        return;
      }
      if (method.equals("GET") && path.equals("/v2/api-key/scope")) {
        respond(
            exchange,
            200,
            "{\"organization_id\":\"org\",\"project_id\":\"proj\",\"environment_id\":\"env\"}");
      } else if (method.equals("POST") && path.equals("/allowed")) {
        Check check = toCheck(body);
        checks.add(check);
        respond(exchange, 200, "{\"allow\":" + policy.test(check) + "}");
      } else if (method.equals("GET") && path.equals("/facts/resource_instances")) {
        respond(exchange, 200, JSON.writeValueAsString(page(query)));
      } else if (method.equals("DELETE") && path.startsWith("/facts/")) {
        respond(exchange, 204, null);
      } else if (method.equals("PUT") && path.startsWith("/facts/users/")) {
        respond(exchange, 201, JSON.writeValueAsString(stored(body)));
      } else if (method.equals("POST") && path.matches("/facts/users/[^/]+/roles")) {
        ObjectNode assignment = JSON.createObjectNode().put("user", path.split("/", -1)[3]);
        assignment.setAll((ObjectNode) body);
        respond(exchange, 200, JSON.writeValueAsString(stored(assignment)));
      } else if (path.startsWith("/facts/")) {
        respond(exchange, 200, JSON.writeValueAsString(stored(body)));
      } else {
        respond(exchange, 404, "{\"detail\":\"not faked: " + method + " " + path + "\"}");
      }
    }
  }

  /** What Permit answers for an object it stored: the request's fields, and the ones it adds. */
  private static ObjectNode stored(JsonNode request) {
    ObjectNode object =
        JSON.createObjectNode()
            .put("id", ID)
            .put("organization_id", ID)
            .put("project_id", ID)
            .put("environment_id", ID)
            .put("created_at", TIME)
            .put("updated_at", TIME);
    for (String reference : REFERENCES) {
      if (request.has(reference)) {
        object.put(reference + "_id", ID);
      }
    }
    object.setAll((ObjectNode) request);
    return object;
  }

  private List<ObjectNode> page(@Nullable String query) {
    int page = 1;
    int perPage = 100;
    if (query != null) {
      for (String pair : query.split("&", -1)) {
        String[] parts = pair.split("=", 2);
        if (parts.length == 2 && parts[0].equals("page")) {
          page = Integer.parseInt(parts[1]);
        } else if (parts.length == 2 && parts[0].equals("per_page")) {
          perPage = Integer.parseInt(parts[1]);
        }
      }
    }
    List<ObjectNode> all = new ArrayList<>(instances);
    int from = Math.min((page - 1) * perPage, all.size());
    return all.subList(from, Math.min(from + perPage, all.size()));
  }

  private static Check toCheck(JsonNode body) {
    JsonNode resource = body.path("resource");
    Map<String, Object> attributes =
        resource.path("attributes").isObject()
            ? JSON.convertValue(resource.path("attributes"), JsonMapTypeRef.INSTANCE)
            : Map.of();
    return new Check(
        body.path("user").path("key").asString(),
        body.path("action").asString(),
        resource.path("type").asString(),
        textOrNull(resource.path("key")),
        textOrNull(resource.path("tenant")),
        attributes);
  }

  private static @Nullable String textOrNull(JsonNode node) {
    return node.isString() ? node.asString() : null;
  }

  private static void respond(HttpExchange exchange, int status, @Nullable String body)
      throws IOException {
    if (body == null) {
      exchange.sendResponseHeaders(status, -1);
      return;
    }
    byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
    exchange.getResponseHeaders().set("Content-Type", "application/json");
    exchange.sendResponseHeaders(status, bytes.length);
    try (OutputStream out = exchange.getResponseBody()) {
      out.write(bytes);
    }
  }

  private static final class JsonMapTypeRef
      extends tools.jackson.core.type.TypeReference<Map<String, Object>> {
    static final JsonMapTypeRef INSTANCE = new JsonMapTypeRef();
  }
}
