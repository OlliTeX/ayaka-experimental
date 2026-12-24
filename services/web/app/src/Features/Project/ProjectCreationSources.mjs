/**
 * Values for the `source` property of the `project-created` analytics event,
 * which records where a new project came from.
 */
export const ProjectCreationSources = Object.freeze({
  // a new folder in a user's Dropbox, synced to Overleaf
  DROPBOX: 'dropbox',
  // a zip uploaded from the "New project" menu
  UPLOAD: 'upload',
  // a copy of an existing project
  DUPLICATE: 'duplicate',
  // a project created from the template gallery
  TEMPLATE: 'template',
  // the overleaf.new, tex.new and latex.new shortcut domains
  DOT_NEW: 'dot-new',
  IMPORT_DOCX: 'import-docx',
  IMPORT_MARKDOWN: 'import-markdown',
  // "Blank project" from the "New project" menu
  NEW_PROJECT_BLANK: 'new-project-blank',
  // "Example project" from the "New project" menu
  NEW_PROJECT_EXAMPLE: 'new-project-example',
  // imported from a GitHub repository
  GITHUB: 'github',
  // the Open in Overleaf (/docs) API; `openInOverleafSource` holds the
  // referring hostname, or `overleaf.com/learn` for the Learn wiki
  OPEN_IN_OVERLEAF: 'open-in-overleaf',
  // the IEEE Collabratec integration
  COLLABRATEC: 'collabratec',
  // the MCP server
  MCP: 'mcp',
  // anything else, e.g. admin scripts
  OTHER: 'other',
})
