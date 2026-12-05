#!/bin/sh
# Install the repo git hooks (secret-scanning pre-commit, etc.).
# Usage: sh tools/git-hooks/install.sh   (or: make install-hooks / yarn hooks)
#
# Sets core.hooksPath to tools/git-hooks so git uses the repo-tracked hooks
# instead of .git/hooks. This is per-clone config (not committed), which is
# correct — each contributor runs this once after cloning.
set -eu

REPO_ROOT=$(git rev-parse --show-toplevel 2>/dev/null || echo ".")
HOOKS_DIR="$REPO_ROOT/tools/git-hooks"

if [ ! -d "$HOOKS_DIR" ]; then
  echo "error: $HOOKS_DIR not found" >&2
  exit 1
fi

# Make all hook scripts executable.
chmod +x "$HOOKS_DIR"/* 2>/dev/null || true

git -C "$REPO_ROOT" config core.hooksPath tools/git-hooks

echo "✓ git hooks installed (core.hooksPath=tools/git-hooks)"
if command -v gitleaks >/dev/null 2>&1; then
  echo "✓ gitleaks $(gitleaks version 2>/dev/null | head -1) available — pre-commit secret scan active"
else
  echo "⚠️  gitleaks not on PATH — pre-commit will warn-and-allow; CI still gates."
  echo "   Install: https://github.com/gitleaks/gitleaks/releases"
fi
