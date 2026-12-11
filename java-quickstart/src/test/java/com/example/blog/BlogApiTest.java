package com.example.blog;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;

import com.example.blog.FakePermit.Call;
import com.example.blog.FakePermit.Check;
import java.io.UnsupportedEncodingException;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.test.web.servlet.assertj.MvcTestResult;
import tools.jackson.databind.json.JsonMapper;

class BlogApiTest extends ApiTestBase {

  private static final JsonMapper JSON = JsonMapper.builder().build();

  /**
   * What main.tf grants, as far as these tests need. The role comes from the user key's prefix
   * ("viewer-1", "editor-1", "admin-1"); "nobody" has no role. "editor-moderator" stands for the
   * author of the blog a comment is on, whom Permit derives the moderator role for.
   */
  private static boolean policy(Check check) {
    String user = check.user();
    boolean isAuthor = user.equals(check.attributes().get("author"));
    boolean hasRole = !user.startsWith("nobody");
    return switch (check.action() + " " + check.type()) {
      case "read blog", "create comment" -> hasRole;
      case "create blog" -> user.startsWith("editor");
      case "update blog" -> user.startsWith("editor") && isAuthor;
      case "delete blog" -> user.startsWith("admin") || (user.startsWith("editor") && isAuthor);
      case "update comment" -> isAuthor;
      case "delete comment" ->
          user.startsWith("admin") || isAuthor || user.equals("editor-moderator");
      default -> false;
    };
  }

  @Test
  void listingBlogsNeedsAUser() {
    assertThat(mvc.perform(mvc.get().uri("/api/blogs"))).hasStatus(HttpStatus.UNAUTHORIZED);
    assertThat(PERMIT.checks()).isEmpty();
  }

  @Test
  void listingBlogsAsksPermitForReadOnTheBlogType() {
    PERMIT.allowWhen(BlogApiTest::policy);

    assertThat(mvc.perform(as("viewer-1", mvc.get().uri("/api/blogs")))).hasStatus(HttpStatus.OK);

    assertThat(PERMIT.checks())
        .containsExactly(new Check("viewer-1", "read", "blog", null, "default", Map.of()));
  }

  @Test
  void listingBlogsIsForbiddenWhenPermitDenies() {
    PERMIT.allowWhen(BlogApiTest::policy);

    assertThat(mvc.perform(as("nobody", mvc.get().uri("/api/blogs"))))
        .hasStatus(HttpStatus.FORBIDDEN)
        .bodyJson()
        .extractingPath("$.detail")
        .asString()
        .contains("nobody", "read", "blog");
  }

  @Test
  void anUnreachablePdpFailsClosed() {
    PERMIT.failOn("/allowed", 500);

    assertThat(mvc.perform(as("viewer-1", mvc.get().uri("/api/blogs"))))
        .hasStatus(HttpStatus.BAD_GATEWAY)
        .bodyJson()
        .extractingPath("$.detail")
        .asString()
        .isEqualTo("Permit request failed: permit.check(read).");
  }

  @Test
  void aBearerTokenThatIsNotAUserKeyIsNoUser() {
    PERMIT.allowWhen(BlogApiTest::policy);

    assertThat(mvc.perform(as("viewer-1 extra", mvc.get().uri("/api/blogs"))))
        .hasStatus(HttpStatus.UNAUTHORIZED);
    assertThat(PERMIT.checks()).isEmpty();
  }

  @Test
  void creatingABlogMakesItsInstanceAndTheAuthorRoleInPermit() throws Exception {
    PERMIT.allowWhen(BlogApiTest::policy);

    MvcTestResult result = createBlog("editor-1", "Hello");

    assertThat(result).hasStatus(HttpStatus.CREATED);
    assertThat(result).bodyJson().extractingPath("$.author").isEqualTo("editor-1");
    assertThat(result).bodyJson().extractingPath("$.content").isEqualTo("Hello");
    String id = idOf(result);
    List<Call> writes = PERMIT.factCalls();
    assertThat(writes).hasSize(2);
    assertThat(writes.get(0).path()).isEqualTo("/facts/resource_instances");
    assertThat(writes.get(0).body().path("key").asString()).isEqualTo(id);
    assertThat(writes.get(0).body().path("resource").asString()).isEqualTo("blog");
    assertThat(writes.get(0).body().path("tenant").asString()).isEqualTo("default");
    assertThat(writes.get(1).path()).isEqualTo("/facts/role_assignments");
    assertThat(writes.get(1).body().path("role").asString()).isEqualTo("author");
    assertThat(writes.get(1).body().path("user").asString()).isEqualTo("editor-1");
    assertThat(writes.get(1).body().path("resource_instance").asString()).isEqualTo("blog:" + id);
  }

  @Test
  void aViewerCannotCreateABlog() {
    PERMIT.allowWhen(BlogApiTest::policy);

    assertThat(createBlog("viewer-1", "Hello")).hasStatus(HttpStatus.FORBIDDEN);
    assertThat(PERMIT.factCalls()).isEmpty();
  }

  @Test
  void aBlogNeedsContent() {
    PERMIT.allowWhen(BlogApiTest::policy);

    assertThat(
            mvc.perform(as("editor-1", json(mvc.post().uri("/api/blogs"), "{\"content\":\" \"}"))))
        .hasStatus(HttpStatus.BAD_REQUEST);
    assertThat(mvc.perform(as("editor-1", json(mvc.post().uri("/api/blogs"), "not json"))))
        .hasStatus(HttpStatus.BAD_REQUEST);
  }

  @Test
  void aBlogIsNotKeptWhenPermitFailsToRecordIt() throws Exception {
    PERMIT.allowWhen(BlogApiTest::policy);
    PERMIT.failOn("/facts/role_assignments", 500);

    assertThat(createBlog("editor-1", "Lost")).hasStatus(HttpStatus.BAD_GATEWAY);

    MvcTestResult list = mvc.perform(as("viewer-1", mvc.get().uri("/api/blogs")));
    assertThat(list.getResponse().getContentAsString()).doesNotContain("Lost");
  }

  @Test
  void readingABlogById() throws Exception {
    PERMIT.allowWhen(BlogApiTest::policy);
    String id = idOf(createBlog("editor-1", "Hello"));

    assertThat(mvc.perform(as("viewer-1", mvc.get().uri("/api/blogs/" + id))))
        .hasStatus(HttpStatus.OK)
        .bodyJson()
        .extractingPath("$.content")
        .isEqualTo("Hello");
    assertThat(mvc.perform(as("viewer-1", mvc.get().uri("/api/blogs/999999"))))
        .hasStatus(HttpStatus.NOT_FOUND);
  }

  @Test
  void anEditorUpdatesOwnBlogOnlyAndPermitGetsTheAuthorAttribute() throws Exception {
    PERMIT.allowWhen(BlogApiTest::policy);
    String id = idOf(createBlog("editor-1", "Hello"));
    PERMIT.reset();
    PERMIT.allowWhen(BlogApiTest::policy);

    assertThat(updateBlog("editor-1", id, "Changed")).hasStatus(HttpStatus.OK);
    assertThat(updateBlog("editor-2", id, "Hijacked")).hasStatus(HttpStatus.FORBIDDEN);
    assertThat(updateBlog("editor-1", "999999", "Nothing")).hasStatus(HttpStatus.NOT_FOUND);

    Check own = PERMIT.checks().getFirst();
    assertThat(own.key()).isEqualTo(id);
    assertThat(own.tenant()).isEqualTo("default");
    assertThat(own.attributes()).containsEntry("author", "editor-1");
    assertThat(mvc.perform(as("viewer-1", mvc.get().uri("/api/blogs/" + id))))
        .bodyJson()
        .extractingPath("$.content")
        .isEqualTo("Changed");
  }

  @Test
  void deletingABlogDeletesItAndItsCommentsInPermit() throws Exception {
    PERMIT.allowWhen(BlogApiTest::policy);
    String id = idOf(createBlog("editor-1", "Hello"));
    String commentId = idOf(addComment("viewer-1", id, "Nice"));
    PERMIT.reset();
    PERMIT.allowWhen(BlogApiTest::policy);

    assertThat(mvc.perform(as("editor-2", mvc.delete().uri("/api/blogs/" + id))))
        .hasStatus(HttpStatus.FORBIDDEN);
    assertThat(mvc.perform(as("admin-1", mvc.delete().uri("/api/blogs/" + id))))
        .hasStatus(HttpStatus.NO_CONTENT);

    assertThat(PERMIT.factCalls())
        .extracting(Call::method, Call::path)
        .containsExactly(
            tuple("DELETE", "/facts/resource_instances/comment:" + commentId),
            tuple("DELETE", "/facts/resource_instances/blog:" + id));
    assertThat(mvc.perform(as("viewer-1", mvc.get().uri("/api/blogs/" + id))))
        .hasStatus(HttpStatus.NOT_FOUND);
    assertThat(mvc.perform(as("admin-1", mvc.delete().uri("/api/blogs/" + id))))
        .hasStatus(HttpStatus.NOT_FOUND);
  }

  @Test
  void commentingMakesTheCommentAChildOfTheBlog() throws Exception {
    PERMIT.allowWhen(BlogApiTest::policy);
    String id = idOf(createBlog("editor-1", "Hello"));
    PERMIT.reset();
    PERMIT.allowWhen(BlogApiTest::policy);

    MvcTestResult result = addComment("viewer-1", id, "Nice");

    assertThat(result).hasStatus(HttpStatus.CREATED);
    String commentId = idOf(result);
    List<Call> writes = PERMIT.factCalls();
    assertThat(writes).hasSize(2);
    assertThat(writes.get(0).body().path("key").asString()).isEqualTo(commentId);
    assertThat(writes.get(0).body().path("resource").asString()).isEqualTo("comment");
    assertThat(writes.get(1).path()).isEqualTo("/facts/relationship_tuples");
    assertThat(writes.get(1).body().path("subject").asString()).isEqualTo("blog:" + id);
    assertThat(writes.get(1).body().path("relation").asString()).isEqualTo("parent");
    assertThat(writes.get(1).body().path("object").asString()).isEqualTo("comment:" + commentId);
    assertThat(addComment("viewer-1", "999999", "Lost")).hasStatus(HttpStatus.NOT_FOUND);
    assertThat(addComment("nobody", id, "Spam")).hasStatus(HttpStatus.FORBIDDEN);
  }

  @Test
  void onlyTheCommentAuthorUpdatesIt() throws Exception {
    PERMIT.allowWhen(BlogApiTest::policy);
    String id = idOf(createBlog("editor-1", "Hello"));
    String commentId = idOf(addComment("viewer-1", id, "Nice"));
    String path = "/api/blogs/" + id + "/comments/" + commentId;

    assertThat(mvc.perform(as("viewer-1", json(mvc.put().uri(path), "{\"content\":\"Nicer\"}"))))
        .hasStatus(HttpStatus.OK);
    assertThat(mvc.perform(as("viewer-2", json(mvc.put().uri(path), "{\"content\":\"Bad\"}"))))
        .hasStatus(HttpStatus.FORBIDDEN);
    assertThat(mvc.perform(as("editor-1", json(mvc.put().uri(path), "{\"content\":\"Bad\"}"))))
        .hasStatus(HttpStatus.FORBIDDEN);
    assertThat(
            mvc.perform(
                as(
                    "viewer-1",
                    json(
                        mvc.put().uri("/api/blogs/" + id + "/comments/999999"),
                        "{\"content\":\"x\"}"))))
        .hasStatus(HttpStatus.NOT_FOUND);
  }

  @Test
  void deletingACommentSendsItsKeyForTheModeratorRole() throws Exception {
    PERMIT.allowWhen(BlogApiTest::policy);
    String id = idOf(createBlog("editor-moderator", "Hello"));
    String commentId = idOf(addComment("viewer-1", id, "Rude"));
    String path = "/api/blogs/" + id + "/comments/" + commentId;
    PERMIT.reset();
    PERMIT.allowWhen(BlogApiTest::policy);

    assertThat(mvc.perform(as("viewer-2", mvc.delete().uri(path)))).hasStatus(HttpStatus.FORBIDDEN);
    assertThat(mvc.perform(as("editor-moderator", mvc.delete().uri(path))))
        .hasStatus(HttpStatus.NO_CONTENT);

    Check moderator = PERMIT.checks().getLast();
    assertThat(moderator.type()).isEqualTo("comment");
    assertThat(moderator.key()).isEqualTo(commentId);
    assertThat(moderator.attributes()).containsEntry("author", "viewer-1");
    assertThat(PERMIT.factCalls().getLast().path())
        .isEqualTo("/facts/resource_instances/comment:" + commentId);
    assertThat(mvc.perform(as("editor-moderator", mvc.delete().uri(path))))
        .hasStatus(HttpStatus.NOT_FOUND);
  }

  private MvcTestResult createBlog(String userKey, String content) {
    return mvc.perform(
        as(userKey, json(mvc.post().uri("/api/blogs"), "{\"content\":\"" + content + "\"}")));
  }

  private MvcTestResult updateBlog(String userKey, String id, String content) {
    return mvc.perform(
        as(userKey, json(mvc.put().uri("/api/blogs/" + id), "{\"content\":\"" + content + "\"}")));
  }

  private MvcTestResult addComment(String userKey, String blogId, String content) {
    return mvc.perform(
        as(
            userKey,
            json(
                mvc.post().uri("/api/blogs/" + blogId + "/comments"),
                "{\"content\":\"" + content + "\"}")));
  }

  private static String idOf(MvcTestResult result) throws UnsupportedEncodingException {
    return JSON.readTree(result.getResponse().getContentAsString()).path("id").asString();
  }
}
