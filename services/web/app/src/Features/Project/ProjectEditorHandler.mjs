import _ from 'lodash'
import Path from 'node:path'
import resolveCompileImageName from '../../util/compileImageName.mjs'
let ProjectEditorHandler

export default ProjectEditorHandler = {
  trackChangesAvailable: false,

  /**
   * @param {object} [opts]
   * @param {boolean} [opts.fileTreeIsInHistory] - Leave the mongo file tree out: the
   *        editor builds it from the history snapshot instead, so sending it would be
   *        a second, diverging copy of the tree -- and on a large project, a large one.
   *        `rootDocPath` and `mainBibliographyDocPath` take the place of `rootDoc_id`
   *        and `mainBibliographyDoc_id`, whose mongo ids do not name anything in a tree
   *        built from history.
   * @param {string} [opts.rootDocPath]
   * @param {string} [opts.mainBibliographyDocPath]
   * @param {object} [opts.workspace] - the shared workspace the project belongs to
   */
  buildProjectModelView(
    project,
    ownerMember,
    members,
    invites,
    isRestrictedUser,
    accessRequestData = {},
    {
      fileTreeIsInHistory = false,
      rootDocPath,
      mainBibliographyDocPath,
      workspace = null,
    } = {}
  ) {
    // A stale stored image (no longer offered by the deployment) is
    // presented as the deployment default, so the compile settings match
    // what the project actually compiles with (see resolveCompileImageName).
    const imageName = resolveCompileImageName(project.imageName)
    const result = {
      _id: project._id,
      name: project.name,
      rootDoc_id: fileTreeIsInHistory ? undefined : project.rootDoc_id,
      rootDocPath: fileTreeIsInHistory ? rootDocPath : undefined,
      mainBibliographyDoc_id: fileTreeIsInHistory
        ? undefined
        : project.mainBibliographyDoc_id,
      mainBibliographyDocPath: fileTreeIsInHistory
        ? mainBibliographyDocPath
        : undefined,
      rootFolder: fileTreeIsInHistory
        ? undefined
        : [this.buildFolderModelView(project.rootFolder[0])],
      publicAccesLevel: project.publicAccesLevel,
      dropboxEnabled: !!project.existsInDropbox,
      compiler: project.compiler,
      description: project.description,
      spellCheckLanguage: project.spellCheckLanguage,
      referenceFormat: project.referenceFormat,
      // LanguageTool grammar check (project-wide settings — the Settings
      // modal reads these back through the project context; without them the
      // client never sees saved values and changes look "not stored").
      languageToolEnabled: project.languageToolEnabled,
      languageToolPicky: project.languageToolPicky,
      languageToolLanguage: project.languageToolLanguage,
      png2pdf: project.png2pdf ?? project.optimizedCompiles,
      optimizedCompiles: project.optimizedCompiles ?? project.png2pdf,
      deletedByExternalDataSource: project.deletedByExternalDataSource || false,
      imageName: imageName != null ? Path.basename(imageName) : undefined,
    }

    if (isRestrictedUser) {
      result.owner = { _id: project.owner_ref }
      result.members = []
      result.invites = []
    } else {
      result.owner = this.buildUserModelView(ownerMember)
      result.members = members.map(this.buildUserModelView)
      result.invites = this.buildInvitesView(invites)
      // Withheld from restricted (link-share) viewers, along with the member
      // list, since it names the group the project belongs to. The caller
      // also withholds it from collaborators outside the group.
      if (workspace) {
        result.workspace = {
          _id: workspace._id,
          name: workspace.name,
          privilegeLevel: workspace.privilegeLevel,
          isAdminOrManager: Boolean(workspace.isAdminOrManager),
          isAdmin: Boolean(workspace.isAdmin),
          hasLicense: Boolean(workspace.hasLicense),
          defaultPrivilegeLevel: workspace.defaultPrivilegeLevel,
        }
      }
    }

    if (accessRequestData.editAccessRequests !== undefined) {
      result.editAccessRequests = accessRequestData.editAccessRequests
    }
    if (accessRequestData.myAccessRequest !== undefined) {
      result.myAccessRequest = accessRequestData.myAccessRequest
    }

    result.features = _.defaults(ownerMember?.user?.features || {}, {
      collaborators: -1, // Infinite
      versioning: false,
      dropbox: false,
      compileTimeout: 60,
      compileGroup: 'standard',
      templates: false,
      references: false,
      referencesSearch: false,
      mendeley: false,
      trackChanges: false,
      trackChangesVisible: ProjectEditorHandler.trackChangesAvailable,
      symbolPalette: false,
    })

    if (result.features.trackChanges) {
      result.trackChangesState = project.track_changes || false
    }

    // Originally these two feature flags were both signalled by the now-deprecated `references` flag.
    // For older users, the presence of the `references` feature flag should still turn on these features.
    result.features.referencesSearch =
      result.features.referencesSearch || result.features.references
    result.features.mendeley =
      result.features.mendeley || result.features.references

    return result
  },

  buildUserModelView(member) {
    const user = member.user
    return {
      _id: user._id,
      first_name: user.first_name,
      last_name: user.last_name,
      email: user.email,
      privileges: member.privilegeLevel,
      signUpDate: user.signUpDate,
      pendingEditor: member.pendingEditor,
      pendingReviewer: member.pendingReviewer,
      source: member.source,
      // Whether the project's workspace also grants this member access, so the
      // share modal can stop the owner setting them below the workspace's
      // default, which would have no effect on their access.
      hasWorkspaceAccess: member.hasWorkspaceAccess,
      managingEditor: member.managingEditor,
    }
  },

  buildFolderModelView(folder) {
    const fileRefs = _.filter(folder.fileRefs || [], file => file != null)
    return {
      _id: folder._id,
      name: folder.name,
      folders: (folder.folders || []).map(childFolder =>
        this.buildFolderModelView(childFolder)
      ),
      fileRefs: fileRefs.map(file => this.buildFileModelView(file)),
      docs: (folder.docs || []).map(doc => this.buildDocModelView(doc)),
    }
  },

  buildFileModelView(file) {
    return {
      _id: file._id,
      name: file.name,
      linkedFileData: file.linkedFileData,
      created: file.created,
      hash: file.hash,
    }
  },

  buildDocModelView(doc) {
    return {
      _id: doc._id,
      name: doc.name,
    }
  },

  buildInvitesView(invites) {
    if (invites == null) {
      return []
    }
    return invites.map(invite => _.pick(invite, ['_id', 'email', 'privileges']))
  },
}
