# ============================================================================
# ollitex/ayaka-experimental-golang-builder-amd64 — Go 1.27.1 toolchain on
# debian bookworm (GLIBC). Sibling of the alpine/musl spike variant kept in
# the the_diff tree; this is the glibc builder the ayaka lineage compiles with.
#
# WHY GLIBC, NOT MUSL: the ayaka runtime images are ubuntu:26.04 (glibc).
# A cgo-enabled binary compiled against musl is dynamically linked against
# /lib/ld-musl-x86_64.so.1, which does not exist on a glibc runtime — the
# alpine builder is therefore fine for static/CGO_ENABLED=0 output but would
# produce a binary the ubuntu:26.04 runtime cannot execute for cgo builds
# (mattn/go-sqlite3 in cmd/gitbridge). The golang:1.27.1-bookworm official
# image already ships the full gcc/g++ cgo toolchain, so this builder adds
# only the cache-mount conventions shared with the other builders.
#
# Repeated builds reuse host-persistent module + build caches (BuildKit):
#     --mount=type=cache,target=/gocache/mod,id=ol-go-mod
#     --mount=type=cache,target=/gocache/build,id=ol-go-build
#
# Local tag: ollitex/ayaka-experimental-golang-builder-amd64:6.3.4-<sha>
# ============================================================================
FROM golang:1.27.1-bookworm

# cgo needs the C toolchain + headers; bookworm's golang image ships gcc/g++,
# add make/pkgconf for source builds that shell out.
RUN apt-get update \
    && apt-get install -y --no-install-recommends make pkgconf ca-certificates \
    && rm -rf /var/lib/apt/lists/*

ENV GOTOOLCHAIN=local \
    CGO_ENABLED=1 \
    GOMODCACHE=/gocache/mod \
    GOCACHE=/gocache/build \
    GOFLAGS=-mod=mod

# Conventional, host-cache-mountable locations (same ids as the other builders
# so build steps work unchanged).
RUN mkdir -p /gocache/mod /gocache/build

WORKDIR /src
CMD ["sh"]