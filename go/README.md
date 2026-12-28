# Go module

This checkout retains the Go git-bridge and the configuration foundation for the
later dynamic-configuration work. The old collection of unused Go service and
shared-library ports has been removed; their history remains in git.

## Layout

```text
cmd/gitbridge/                 # git-bridge executable
 go/services/gitbridge/        # git-bridge implementation and tests
 go/libraries/configschema/    # configuration registry and defaults
 go/libraries/configstore/     # PostgreSQL/SQLite configuration storage
 go/libraries/configres/       # configuration resolution
```

The module is `ollitex` at the repository root (`go.mod`, Go 1.27). The current
git-bridge does not import `go/libraries`; the three configuration packages are
preserved deliberately for the dynamic-configuration phase.

## Build and test

From the repository root:

```sh
go build ./cmd/gitbridge
go test ./cmd/gitbridge ./go/services/gitbridge/... \
  ./go/libraries/configschema ./go/libraries/configstore ./go/libraries/configres
```

Use `go mod tidy` after changing the retained package set, and keep the
git-bridge image's cgo/SQLite toolchain unchanged.
