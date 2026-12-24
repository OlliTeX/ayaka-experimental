// A project the user owns with pending access requests, as shown in a banner
// on the project list.
export type AccessRequestBanner = {
  projectId: string
  projectName: string
  count: number
  // Only set when there is exactly one request, so it can be approved or
  // declined from the banner.
  request?: {
    userId: string
    email: string
    privilegeLevel: 'readAndWrite' | 'review'
  }
}
