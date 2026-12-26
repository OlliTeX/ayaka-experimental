export CHAT_HOST=127.0.0.1
export CLSI_HOST=127.0.0.1
export CLSI_TYPST_HOST=127.0.0.1
export CLSI_TYPST_PORT=3014
export DOCSTORE_HOST=127.0.0.1
export DOCUMENT_UPDATER_HOST=127.0.0.1
export DOCUPDATER_HOST=127.0.0.1
export FILESTORE_HOST=127.0.0.1
export HISTORY_V1_HOST=127.0.0.1
export LINKED_URL_PROXY_HOST=127.0.0.1
export NOTIFICATIONS_HOST=127.0.0.1
export PROJECT_HISTORY_HOST=127.0.0.1
export REALTIME_HOST=127.0.0.1
export NEXTCLOUD_SYNC_HOST=127.0.0.1
export WEB_HOST=127.0.0.1
export WEB_API_HOST=127.0.0.1

# Sandboxed compiles are enforced in code (services/clsi/config/settings.defaults.cjs
# hard-gates on a host-dir setting). The monolith image must provide one or the
# throw at settings load crash-loops clsi (3013 refused -> every compile 500s).
# Default matches the image data root; override per-deployment as needed. For
# sibling-container sandboxed compiles the deployment must also mount
# /var/run/docker.sock and bind-mount this path from the host (see
# doc/deployment-checklist.md).
export SANDBOXED_COMPILES_HOST_DIR="${SANDBOXED_COMPILES_HOST_DIR:-/var/lib/overleaf/data}"
export SANDBOXED_COMPILES_HOST_DIR_CACHE="${SANDBOXED_COMPILES_HOST_DIR_CACHE:-/var/lib/overleaf/data}"
export SANDBOXED_COMPILES_HOST_DIR_OUTPUT="${SANDBOXED_COMPILES_HOST_DIR_OUTPUT:-/var/lib/overleaf/data}"

# If SANDBOXED_COMPILES_SIBLING_CONTAINERS is set to true, 
# we need to set the TEXLIVE_IMAGE_USER to www-data so that the
# sandboxed compiles container can access the files 
# created by the web container.
if [ "${SANDBOXED_COMPILES_SIBLING_CONTAINERS:-}" = "true" ]; then
  export TEXLIVE_IMAGE_USER=www-data
fi