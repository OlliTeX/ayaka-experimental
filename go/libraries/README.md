# Preserved configuration libraries

Only the configuration foundation is retained here:

- `configschema` — registry, defaults, and schema pins.
- `configstore` — PostgreSQL-primary configuration storage with explicit SQLite
  offline support and encryption helpers.
- `configres` — resolution over `configstore`.

These packages are the foundation for the later dynamic-configuration item.
They are not imported by the current `cmd/gitbridge`; no other former shared
library ports are retained in this tree.
