// The subclasses extend Origin, so everything in this family imports from here
// and never from ./origin.ts directly: that way Origin always finishes loading
// before any subclass does.
import Origin, { EDITOR_ORIGIN_KIND } from './origin.ts'
import RestoreOrigin from './restore_origin.ts'
import RestoreFileOrigin from './restore_file_origin.ts'
import RestoreProjectOrigin from './restore_project_origin.ts'

export {
  Origin,
  EDITOR_ORIGIN_KIND,
  RestoreOrigin,
  RestoreFileOrigin,
  RestoreProjectOrigin,
}
