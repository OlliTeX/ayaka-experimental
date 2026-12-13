# Makefile

MONOREPO_ROOT := ../
HERE=$(shell pwd)
# git-bridge is a self-contained multi-stage build living in its service dir;
# its build context (and .dockerignore) is there, not the monorepo root.
GITBRIDGE_DIR := $(MONOREPO_ROOT)services/git-bridge
export MONOREPO_REVISION := $(shell git rev-parse HEAD)
export BRANCH_NAME ?= $(shell git rev-parse --abbrev-ref HEAD)
export BRANCH_NAME_TAG_SAFE ?= $(subst /,--,$(BRANCH_NAME))

# ---------------------------------------------------------------------------
# Central image version/tag — defined HERE, not derived from the git branch.
# Every published image is tagged with this version (see the *_BRANCH / *_TAG
# definitions below). Change it once to retag everything, or override per run:
#   make all IMAGE_TAG=6.3.5
#   IMAGE_TAG=2026.12.1 make all
# ---------------------------------------------------------------------------
export IMAGE_TAG ?= 6.3.4
export IMAGE_TAG_REV ?= $(IMAGE_TAG)-$(MONOREPO_REVISION)
export OVERLEAF_BASE_BRANCH ?= ollitex/ayaka-experimental-base:$(IMAGE_TAG)
export OVERLEAF_BASE_LATEST ?= ollitex/ayaka-experimental-base:latest
export OVERLEAF_BASE_TAG ?= ollitex/ayaka-experimental-base:$(IMAGE_TAG_REV)
export OVERLEAF_BRANCH ?= ollitex/ayaka-experimental-main:$(IMAGE_TAG)
export OVERLEAF_LATEST ?= ollitex/ayaka-experimental-main:latest
export OVERLEAF_TAG ?= ollitex/ayaka-experimental-main:$(IMAGE_TAG_REV)

# Modified TexLive images (texlive-full, with the Overleaf CE png2pdf
# "slow PNG" protocol LatexMk). Dockerfiles live in $(TEXLIVE_DIR)/<year>.
# Tag scheme follows texlive-full: <year>.1, where .1 is the
# (image) version, not the month. Builds are tagged with the suffix
# (default -png2pdf) so they do not clobber upstream texlive-full:<year>.1.
TEXLIVE_DIR ?= $(MONOREPO_ROOT)texlive
export TEXLIVE_IMAGE ?= ollitex/ayaka-experimental-texlive
# Standalone default: the tlnet snapshot data image is built LOCALLY from
# $(TEXLIVE_DIR)/TlnetCache (fetch_tlnet.py mirrors the official texlive.info
# archive). No third-party registry is required. Override to reuse a registry
# copy, e.g.: make TLNET_CACHE_IMAGE=myrepo/tlnet-cache texlive-2026
export TLNET_CACHE_IMAGE ?= ollitex/ayaka-experimental-tlnet-cache
export TEXLIVE_TAG_SUFFIX ?= -png2pdf
# apt mirror for the texlive base images; default is stock Ubuntu. On
# networks where *.ubuntu.com:80 is blocked, e.g.
#   make texlive-2026 UBUNTU_MIRROR=http://mirrors.tuna.tsinghua.edu.cn/ubuntu
export UBUNTU_MIRROR ?= http://archive.ubuntu.com/ubuntu
export GRAMMAR_LLM_LATEST ?= ollitex/ayaka-experimental-grammar-llm:latest
export GRAMMAR_LLM_BRANCH ?= ollitex/ayaka-experimental-grammar-llm:$(IMAGE_TAG)
export GRAMMAR_LLM_TAG ?= ollitex/ayaka-experimental-grammar-llm:$(IMAGE_TAG_REV)
export OVERLEAF_PNG2PDF ?= ollitex/ayaka-experimental-png2pdf:2026-06-24
# The pandoc image carries the pandoc base version as its tag (we only add
# zip + users on top of pandoc/core). Bump PANDOC_BASE_VERSION together with
# the pinned FROM in Dockerfile-pandoc when upgrading pandoc.
PANDOC_BASE_VERSION ?= 3.14
export OVERLEAF_PANDOC_TAG ?= ollitex/ayaka-experimental-pandoc:$(PANDOC_BASE_VERSION)
export OVERLEAF_GITBRIDGE_TAG ?= ollitex/ayaka-experimental-git-bridge:latest
export OVERLEAF_GITBRIDGE_VERSION ?= ollitex/ayaka-experimental-git-bridge:$(IMAGE_TAG)
export OVERLEAF_TYPSF_BRANCH ?= ollitex/ayaka-experimental-typst:$(IMAGE_TAG)
export OVERLEAF_TYPSF_LATEST ?= ollitex/ayaka-experimental-typst:latest
export OVERLEAF_TYPSF_TAG ?= ollitex/ayaka-experimental-typst:$(IMAGE_TAG_REV)
export TINYMIST_REF ?= 4eef4a4c3929d27ac6444af447a1f78a0868f17b
export TYPST_BUILD_IMG ?= sharelatex/typst-build:$(IMAGE_TAG_REV)
all: build-base build-community build-grammar-llm build-png2pdf build-pandoc build-git-bridge build-typst texlive-2026
clean:
	-docker rmi --force $(OVERLEAF_BASE_TAG) $(OVERLEAF_TAG) $(GRAMMAR_LLM_TAG) $(OVERLEAF_PNG2PDF) $(OVERLEAF_PANDOC_TAG) $(OVERLEAF_GITBRIDGE_TAG) $(OVERLEAF_TYPSF_TAG) $(TYPST_BUILD_IMG)
	-docker images --format '{{.Repository}}:{{.Tag}}' | grep '^$(TEXLIVE_IMAGE):' | xargs -r docker rmi --force

refresh-cache: refresh-cache-branch
refresh-cache-branch:
	docker inspect $(OVERLEAF_BASE_BRANCH) > /dev/null && docker pull $(OVERLEAF_BASE_BRANCH) || true
	docker inspect $(OVERLEAF_BRANCH) > /dev/null && docker pull $(OVERLEAF_BRANCH) || true
	docker inspect $(GRAMMAR_LLM_BRANCH) > /dev/null && docker pull $(GRAMMAR_LLM_BRANCH) || true
	docker inspect $(OVERLEAF_PNG2PDF) > /dev/null && docker pull $(OVERLEAF_PNG2PDF) || true
refresh-cache: refresh-cache-latest
refresh-cache-latest:
	docker inspect $(OVERLEAF_BASE_LATEST) > /dev/null && docker pull $(OVERLEAF_BASE_LATEST) || true
	docker inspect $(OVERLEAF_LATEST) > /dev/null && docker pull $(OVERLEAF_LATEST) || true
	docker inspect $(GRAMMAR_LLM_LATEST) > /dev/null && docker pull $(GRAMMAR_LLM_LATEST) || true
	docker inspect $(OVERLEAF_PNG2PDF) > /dev/null && docker pull $(OVERLEAF_PNG2PDF) || true

build-base:
	cp .dockerignore $(MONOREPO_ROOT)
	docker build \
	  --build-arg BUILDKIT_INLINE_CACHE=1 \
	  --progress=plain \
	  --file Dockerfile-base \
	  --pull \
	  --cache-from $(OVERLEAF_BASE_LATEST) \
	  --cache-from $(OVERLEAF_BASE_BRANCH) \
	  --tag $(OVERLEAF_BASE_TAG) \
	  --tag $(OVERLEAF_BASE_BRANCH) \
	  $(MONOREPO_ROOT)


build-community:
	bin/import_i18n_patch.sh
	cp .dockerignore $(MONOREPO_ROOT)
	docker build \
	  --build-arg BUILDKIT_INLINE_CACHE=1 \
	  --progress=plain \
	  --build-arg OVERLEAF_BASE_TAG \
	  --label "com.overleaf.ce.revision=$(MONOREPO_REVISION)" \
	  --cache-from $(OVERLEAF_LATEST) \
	  --cache-from $(OVERLEAF_BRANCH) \
	  --file Dockerfile \
	  --tag $(OVERLEAF_TAG) \
	  --tag $(OVERLEAF_BRANCH) \
	  $(MONOREPO_ROOT)

build-png2pdf:
# Self-contained image (from the public pandoc/core base; no repo content),
# so the context is only needed so .dockerignore is resolved consistently.
# Tag must match PANDOC_IMAGE in develop/dev.env (consumed by clsi).
build-pandoc:
	cp .dockerignore $(MONOREPO_ROOT)
	docker build \
	  --build-arg BUILDKIT_INLINE_CACHE=1 \
	  --progress=plain \
	  --build-arg OVERLEAF_BASE_TAG \
	  --label "com.overleaf.ce.revision=$(MONOREPO_REVISION)" \
	  --cache-from $(OVERLEAF_PNG2PDF) \
	  --file Dockerfile-png2pdf \
	  --tag $(OVERLEAF_PNG2PDF) \
	  $(MONOREPO_ROOT)
	cp .dockerignore $(MONOREPO_ROOT)
	docker build \
	  --build-arg BUILDKIT_INLINE_CACHE=1 \
	  --progress=plain \
	  --pull \
	  --label "com.overleaf.ce.revision=$(MONOREPO_REVISION)" \
	  --file Dockerfile-pandoc \
	  --build-arg PANDOC_CORE_VERSION=$(PANDOC_BASE_VERSION) \
	  --tag $(OVERLEAF_PANDOC_TAG) \
	  $(MONOREPO_ROOT)
# Builds the git-bridge jar inside the image (mvn stage), then the runtime.
# Context is services/git-bridge (carries its own .dockerignore + pom.xml/src).
# Tag matches the image consumed by develop/docker-compose.yml.
build-git-bridge:
	docker build \
	  --build-arg BUILDKIT_INLINE_CACHE=1 \
	  --progress=plain \
	  --pull \
	  --label "com.overleaf.ce.revision=$(MONOREPO_REVISION)" \
	  --file $(GITBRIDGE_DIR)/Dockerfile \
	  --tag $(OVERLEAF_GITBRIDGE_TAG) \
	  --tag $(OVERLEAF_GITBRIDGE_VERSION) \
	  $(GITBRIDGE_DIR)
# texlive-base <base-tag>
# Make the texlive-full base image (Ubuntu + system deps + fonts + R)
# for a year family available locally: pull $(TEXLIVE_IMAGE):base-<base-tag>
# first; build $(TEXLIVE_DIR)/Base/Dockerfile.<base-tag> only if the pull fails
# (e.g. offline or registry unreachable).
define texlive_base
texlive-ensure-base-$(1):
	docker pull $(TEXLIVE_IMAGE):base-$(1) 2>/dev/null || \
	  docker build \
	    --build-arg BUILDKIT_INLINE_CACHE=1 \
	    --build-arg UBUNTU_MIRROR \
	    --progress=plain \
	    --pull \
	    --file $(TEXLIVE_DIR)/Base/Dockerfile.$(1) \
	    --tag $(TEXLIVE_IMAGE):base-$(1) \
	    $(TEXLIVE_DIR)/Base
endef
$(eval $(call texlive_base,20.04))
$(eval $(call texlive_base,22.04))
$(eval $(call texlive_base,24.04))
$(eval $(call texlive_base,2026))

# texlive-year <year> <base-tag>
# Build the modified full TeXLive image for <year> from $(TEXLIVE_DIR)/<year>.
define texlive_year
texlive-$(1): texlive-ensure-base-$(2)
	@docker image inspect $(TLNET_CACHE_IMAGE):$(1) >/dev/null 2>&1 || { echo "ERROR: tlnet snapshot image $(TLNET_CACHE_IMAGE):$(1) not available locally. Provision it with: python3 $(TEXLIVE_DIR)/TlnetCache/fetch_tlnet.py <YYYY/MM/DD> $(TEXLIVE_DIR)/TlnetCache && make texlive-tlnet-cache-$(1)" >&2; exit 1; }
	docker build \
	  --build-arg BUILDKIT_INLINE_CACHE=1 \
	  --build-arg TLNET_CACHE_IMAGE=$(TLNET_CACHE_IMAGE):$(1) \
	  --build-arg TEXLIVE_IMAGE=$(TEXLIVE_IMAGE):base-$(2) \
	  --progress=plain \
	  --tag $(TEXLIVE_IMAGE):$(1).1$(TEXLIVE_TAG_SUFFIX) \
	  $(TEXLIVE_DIR)/$(1)
endef
$(eval $(call texlive_year,2020,20.04))
$(eval $(call texlive_year,2021,20.04))
$(eval $(call texlive_year,2022,22.04))
$(eval $(call texlive_year,2023,22.04))
$(eval $(call texlive_year,2024,24.04))
$(eval $(call texlive_year,2025,24.04))
$(eval $(call texlive_year,2026,2026))

texlive-slim:
	docker build \
	  --build-arg BUILDKIT_INLINE_CACHE=1 \
	  --progress=plain \
	  --tag $(TEXLIVE_IMAGE):slim.1$(TEXLIVE_TAG_SUFFIX) \
	  $(TEXLIVE_DIR)/Slim

# Local TeXLive tlnet snapshot data image (FROM scratch, data only).
# The year's tlnet snapshot must already have been fetched into
# $(TEXLIVE_DIR)/TlnetCache (see fetch_tlnet.py); otherwise docker builds
# pull $(TLNET_CACHE_IMAGE):<year> from the registry instead.
texlive-tlnet-cache:
	docker build \
	  --progress=plain \
	  --tag $(TLNET_CACHE_IMAGE):$(TEXLIVE_YEAR) \
	  $(TEXLIVE_DIR)/TlnetCache

texlive-tlnet-cache-2026: TEXLIVE_YEAR=2026
texlive-tlnet-cache-2026: texlive-tlnet-cache
$(foreach y,2025 2024 2023 2022 2021 2020,$(eval texlive-tlnet-cache-$(y): TEXLIVE_YEAR=$(y))$(eval texlive-tlnet-cache-$(y): texlive-tlnet-cache))

push:
	docker push $(OVERLEAF_BASE_TAG)
	docker push $(OVERLEAF_BASE_BRANCH)
	docker push $(OVERLEAF_TAG)
	docker push $(OVERLEAF_BRANCH)

push-texlive:
	docker push $(TEXLIVE_IMAGE):2026.1$(TEXLIVE_TAG_SUFFIX)
	docker push $(TEXLIVE_IMAGE):base-2026
	docker push $(GRAMMAR_LLM_TAG)
	docker push $(GRAMMAR_LLM_BRANCH)
	docker push $(GRAMMAR_LLM_LATEST)
	docker push $(OVERLEAF_PNG2PDF)
	docker push $(OVERLEAF_PANDOC_TAG)
	docker push $(OVERLEAF_GITBRIDGE_TAG)
	docker push $(OVERLEAF_GITBRIDGE_VERSION)
build-grammar-llm:
	docker build \
	  --build-arg BUILDKIT_INLINE_CACHE=1 \
	  --build-arg NODE_TAG=24 \
	  --progress=plain \
	  --pull \
	  --cache-from $(GRAMMAR_LLM_LATEST) \
	  --cache-from $(GRAMMAR_LLM_BRANCH) \
	  --file $(MONOREPO_ROOT)tools/containers/grammar-llm/Dockerfile \
	  --label "com.grammar-llm.revision=$(MONOREPO_REVISION)" \
	  --tag $(GRAMMAR_LLM_TAG) \
	  --tag $(GRAMMAR_LLM_BRANCH) \
	  --tag $(GRAMMAR_LLM_LATEST) \
	  $(MONOREPO_ROOT)tools/containers/grammar-llm


# --- Typst (clsi-typst sibling service + standalone runtime image) ----------
# The typst compiler (tinymist, `synctex` branch) is NOT committed to the repo
# (source tree + built binary are far too large). It is fetched (git clone of
# the `synctex` branch, pinned to TINYMIST_REF) and compiled (cargo, static
# musl) inside the `typst-build` stage of ./Dockerfile at build time. The
# branch carries the unmerged `--synctex` feature; clsi-typst adapts the
# resulting `output.synctex.gz` to the `output.sourcemap.json` sidecar (see
# services/clsi-typst/app/js/SynctexAdapter.js).
build-typst: ## Build the standalone Typst runtime image (typst-runtime stage) for clsi-typst sandboxed compiles
	cp .dockerignore $(MONOREPO_ROOT)
	docker build \
	  --build-arg BUILDKIT_INLINE_CACHE=1 \
	  --progress=plain \
	  --build-arg TINYMIST_REF=$(TINYMIST_REF) \
	  --label "com.overleaf.ce.revision=$(MONOREPO_REVISION)" \
	  --cache-from $(OVERLEAF_TYPSF_LATEST) \
	  --cache-from $(OVERLEAF_TYPSF_BRANCH) \
	  --target typst-runtime \
	  --file Dockerfile \
	  --tag $(OVERLEAF_TYPSF_TAG) \
	  --tag $(OVERLEAF_TYPSF_BRANCH) \
	  $(MONOREPO_ROOT)
	@echo "Built standalone Typst image: $(OVERLEAF_TYPSF_TAG)  (TINYMIST_REF=$(TINYMIST_REF))"

# Build just the typst-build stage (download + compile) in isolation —
# warms the BuildKit cargo cache and produces a reusable stage image.
typst-build:
	cp .dockerignore $(MONOREPO_ROOT)
	docker build \
	  --build-arg BUILDKIT_INLINE_CACHE=1 \
	  --progress=plain \
	  --build-arg TINYMIST_REF=$(TINYMIST_REF) \
	  --cache-from $(TYPST_BUILD_IMG) \
	  --target typst-build \
	  --tag $(TYPST_BUILD_IMG) \
	  --file Dockerfile \
	  $(MONOREPO_ROOT)
	@echo "Built typst-build stage: $(TYPST_BUILD_IMG)  (TINYMIST_REF=$(TINYMIST_REF))"

# Prove the built compiler emits the SyncTeX sidecar: run it with --synctex
# and confirm output.synctex.gz appears next to the compiled PDF.
typst-verify:
	docker run --rm $(TYPST_BUILD_IMG) sh -c ' \
	  B=/app/target/release/tinymist; \
	  "$$B" --version; \
	  cd /tmp && printf "= T\n\n#let x = 42\n\nThe value is #x.\n" > t.typ && \
	  "$$B" compile --synctex t.typ o.pdf && \
	  echo "--- output.pdf + synctex sidecar ---" && \
	  ls -la o.pdf o.synctex.gz && \
	  echo "--- synctex (first 200 bytes) ---" && \
	  head -c 200 o.synctex.gz | od -c | head -5'

SHELLCHECK_OPTS = \
	--shell=bash \
	--external-sources \
	--exclude=SC1091
SHELLCHECK_COLOR := $(if $(CI),--color=never,--color)
SHELLCHECK_FILES := { git ls-files "*.sh" -z; git grep -Plz "\A\#\!.*bash"; } | sort -zu

shellcheck:
	@$(SHELLCHECK_FILES) | xargs -0 -r docker run --rm -v $(HERE):/mnt -w /mnt \
		koalaman/shellcheck:stable $(SHELLCHECK_OPTS) $(SHELLCHECK_COLOR)

shellcheck_fix:
	@$(SHELLCHECK_FILES) | while IFS= read -r -d '' file; do \
		diff=$$(docker run --rm -v $(HERE):/mnt -w /mnt koalaman/shellcheck:stable $(SHELLCHECK_OPTS) --format=diff "$$file" 2>/dev/null); \
		if [ -n "$$diff" ] && ! echo "$$diff" | patch -p1 >/dev/null 2>&1; then echo "\033[31m$$file\033[0m"; \
		elif [ -n "$$diff" ]; then echo "$$file"; \
		else echo "\033[2m$$file\033[0m"; fi \
	done

.PHONY: all \
	build-base build-community build-grammar-llm build-png2pdf build-pandoc build-git-bridge \
	texlive-2020 texlive-2021 texlive-2022 texlive-2023 texlive-2024 texlive-2025 texlive-2026 \
	texlive-ensure-base-20.04 texlive-ensure-base-22.04 texlive-ensure-base-24.04 texlive-ensure-base-2026 \
	texlive-slim texlive-tlnet-cache texlive-tlnet-cache-2020 texlive-tlnet-cache-2021 texlive-tlnet-cache-2022 texlive-tlnet-cache-2023 texlive-tlnet-cache-2024 texlive-tlnet-cache-2025 texlive-tlnet-cache-2026 \
	push push-texlive \
	shellcheck shellcheck_fix

# Quality gates — mirrors the CI code-quality workflow (repo-root ratchet
# tools). make lint / make typecheck to check; make lint-baseline /
# make typecheck-baseline to refresh after deliberate improvement.
lint:
	node $(MONOREPO_ROOT)/tools/lint-ratchet.mjs

typecheck:
	node $(MONOREPO_ROOT)/tools/typecheck-ratchet.mjs

lint-baseline:
	node $(MONOREPO_ROOT)/tools/lint-ratchet.mjs --update

typecheck-baseline:
	node $(MONOREPO_ROOT)/tools/typecheck-ratchet.mjs --update
