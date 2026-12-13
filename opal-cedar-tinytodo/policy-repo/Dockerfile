# A git server inside the Compose stack, so OPAL tracks a repository you control without SSH keys
# or a GitHub account. It commits the mounted policy/ folder and serves it over git://.
FROM alpine:3.25.0
RUN apk add --no-cache git git-daemon \
  && adduser -D -u 10001 git \
  && mkdir -p /srv/git \
  && chown git:git /srv/git
COPY --chmod=0755 start.sh publish-policy.sh /usr/local/bin/
USER git
EXPOSE 9418
CMD ["start.sh"]
