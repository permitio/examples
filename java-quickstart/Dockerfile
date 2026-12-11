# Two images from one file: `app` (the Spring Boot API) and `setup` (Terraform applies main.tf).
FROM eclipse-temurin:25.0.5.1_2-jdk-noble AS build
WORKDIR /src
# The wrapper checks the Gradle download against its SHA-256, and Gradle checks every dependency
# against gradle/verification-metadata.xml.
COPY gradlew settings.gradle build.gradle gradle.properties gradle.lockfile \
  buildscript-gradle.lockfile ./
COPY gradle ./gradle
RUN --mount=type=cache,target=/root/.gradle ./gradlew --no-daemon --quiet dependencies > /dev/null
COPY src ./src
RUN --mount=type=cache,target=/root/.gradle ./gradlew --no-daemon --quiet bootJar \
  && cp build/libs/java-quickstart-*.jar /src/app.jar

FROM eclipse-temurin:25.0.5.1_2-jre-noble AS app
RUN useradd --system --uid 10001 --no-create-home app
COPY --from=build /src/app.jar /app/app.jar
USER app
EXPOSE 8080
ENTRYPOINT ["java", "-jar", "/app/app.jar"]

FROM hashicorp/terraform:1.17.3 AS setup
RUN adduser -D -u 10001 setup && mkdir /setup /state && chown setup:setup /setup /state
WORKDIR /setup
COPY --chown=setup:setup main.tf .terraform.lock.hcl setup/setup.sh ./
USER setup
# Downloads the Permit provider at build time into a local mirror, which `terraform init` then
# installs from (checked against .terraform.lock.hcl), so setup does not need the registry.
RUN terraform providers mirror /home/setup/terraform-providers \
  && printf 'provider_installation {\n  filesystem_mirror {\n    path = "%s"\n  }\n}\n' \
    /home/setup/terraform-providers > /home/setup/.terraformrc
ENTRYPOINT ["/bin/sh", "/setup/setup.sh"]
