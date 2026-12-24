export type WorkspacePrivilegeLevel = 'readOnly' | 'review' | 'readAndWrite'

export type Workspace = {
  _id: string
  subscriptionId: string
  name: string | null
  privilegeLevel: WorkspacePrivilegeLevel
  isAdminOrManager?: boolean
}
