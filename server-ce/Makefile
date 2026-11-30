# Makefile

MONOREPO_ROOT := ../
HERE=$(shell pwd)
# git-bridge is a self-contained multi-stage build living in its service dir;
# its build context (and .dockerignore) is there, not the monorepo root.
GITBRIDGE_DIR := $(MONOREPO_ROOT)services/git-bridge
export MONOREPO_REVISION := $(shell git rev-parse HEAD)
export BRANCH_NAME ?= $(shell git rev-parse --abbrev-ref HEAD)
export BRANCH_NAME_TAG_SAFE ?= $(subst /,--,$(BRANCH_NAME))
export OVERLEAF_BASE_BRANCH ?= sharelatex/sharelatex-base:$(BRANCH_NAME_TAG_SAFE)
export OVERLEAF_BASE_LATEST ?= sharelatex/sharelatex-base
export OVERLEAF_BASE_TAG ?= sharelatex/sharelatex-base:$(BRANCH_NAME_TAG_SAFE)-$(MONOREPO_REVISION)
export OVERLEAF_BRANCH ?= sharelatex/sharelatex:$(BRANCH_NAME_TAG_SAFE)
export OVERLEAF_LATEST ?= sharelatex/sharelatex
export OVERLEAF_TAG ?= sharelatex/sharelatex:$(BRANCH_NAME_TAG_SAFE)-$(MONOREPO_REVISION)
export GRAMMAR_LLM_LATEST ?= grammar-llm
export GRAMMAR_LLM_BRANCH ?= grammar-llm:$(BRANCH_NAME_TAG_SAFE)
export GRAMMAR_LLM_TAG ?= grammar-llm:$(BRANCH_NAME_TAG_SAFE)-$(MONOREPO_REVISION)
export OVERLEAF_PNG2PDF ?= sharelatex/png2pdf:2026-06-24
export OVERLEAF_PANDOC_TAG ?= overleaf-pandoc:local
export OVERLEAF_GITBRIDGE_TAG ?= sharelatex/git-bridge:latest
export OVERLEAF_TYPSF_BRANCH ?= ollitex/typst:$(BRANCH_NAME_TAG_SAFE)
export OVERLEAF_TYPSF_LATEST ?= ollitex/typst:latest
export OVERLEAF_TYPSF_TAG ?= ollitex/typst:$(BRANCH_NAME_TAG_SAFE)-$(MONOREPO_REVISION)
export TINYMIST_REF ?= 4eef4a4c3929d27ac6444af447a1f78a0868f17b
export TYPST_BUILD_IMG ?= sharelatex/typst-build:$(BRANCH_NAME_TAG_SAFE)-$(MONOREPO_REVISION)
all: build-base build-community build-grammar-llm build-png2pdf build-pandoc build-git-bridge build-typst
clean:
	-docker rmi --force $(OVERLEAF_BASE_TAG) $(OVERLEAF_TAG) $(GRAMMAR_LLM_TAG) $(OVERLEAF_PNG2PDF) $(OVERLEAF_PANDOC_TAG) $(OVERLEAF_GITBRIDGE_TAG) $(OVERLEAF_TYPSF_TAG) $(TYPST_BUILD_IMG)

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
	  $(GITBRIDGE_DIR)
push:
	docker push $(OVERLEAF_BASE_TAG)
	docker push $(OVERLEAF_BASE_BRANCH)
	docker push $(OVERLEAF_TAG)
	docker push $(OVERLEAF_BRANCH)
	docker push $(GRAMMAR_LLM_TAG)
	docker push $(GRAMMAR_LLM_BRANCH)
	docker push $(GRAMMAR_LLM_LATEST)
	docker push $(OVERLEAF_PNG2PDF)
	docker push $(OVERLEAF_PANDOC_TAG)
	docker push $(OVERLEAF_GITBRIDGE_TAG)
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
	shellcheck shellcheck_fix
