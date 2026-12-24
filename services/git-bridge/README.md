# git-bridge (Go)

This service is the Golang replacement of sharelatex/git-bridge (Java).

- Go module sources live at the repo root: go.mod, go.sum, go/ (package
  ollitex/go/services/gitbridge), cmd/gitbridge/main.go.
- The image is built from the repo ROOT context with this Dockerfile:
  docker build -f services/git-bridge/Dockerfile -t ollitex/git-bridge . 
  (or make build-git-bridge from server-ce/).
- Runtime config is a JSON file mounted at /conf/runtime.json; see
  develop/gitbridge-runtime.json (dev) and tests/e2e/gitbridge-runtime.json.
- The Java implementation (pom.xml/src) was removed in this commit; it remains
  in git history at the tag/commit before this one.
