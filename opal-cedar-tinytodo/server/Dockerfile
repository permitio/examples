FROM rust:1.100.1-slim-trixie AS build
WORKDIR /src
# rust-toolchain.toml stays out: the image already is that toolchain, and rustup would fetch
# clippy and rustfmt for it.
COPY Cargo.toml Cargo.lock ./
COPY src ./src
RUN cargo build --release --locked

FROM debian:trixie-20261123-slim
RUN useradd --uid 10001 --no-create-home app
WORKDIR /app
COPY --from=build /src/target/release/tiny-todo-server /usr/local/bin/tiny-todo-server
COPY entities.json ./
USER app
EXPOSE 8080
CMD ["tiny-todo-server"]
