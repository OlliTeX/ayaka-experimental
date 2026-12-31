import CollaboratorsController from './CollaboratorsController.mjs'
import AuthenticationController from '../Authentication/AuthenticationController.mjs'
import AuthorizationMiddleware from '../Authorization/AuthorizationMiddleware.mjs'
import CollaboratorsInviteController from './CollaboratorsInviteController.mjs'
import SharingLinkController from './SharingLinkController.mjs'
import { RateLimiter } from '../../infrastructure/RateLimiter.mjs'
import RateLimiterMiddleware from '../Security/RateLimiterMiddleware.mjs'
import AnalyticsRegistrationSourceMiddleware from '../Analytics/AnalyticsRegistrationSourceMiddleware.mjs'
import Features from '../../infrastructure/Features.mjs'

const rateLimiters = {
  inviteToProjectByProjectId: new RateLimiter(
    'invite-to-project-by-project-id',
    { points: 100, duration: 60 * 10 }
  ),
  inviteToProjectByIp: new RateLimiter('invite-to-project-by-ip', {
    points: 100,
    duration: 60 * 10,
  }),
  checkInviteeByProjectId: new RateLimiter('check-invitee-by-project-id', {
    points: 100,
    duration: 60 * 10,
  }),
  checkInviteeByIp: new RateLimiter('check-invitee-by-ip', {
    points: 100,
    duration: 60 * 10,
  }),
  resendInvite: new RateLimiter('resend-invite', {
    points: 200,
    duration: 60 * 10,
  }),
  getProjectTokens: new RateLimiter('get-project-tokens', {
    points: 200,
    duration: 60 * 10,
  }),
  viewProjectInvite: new RateLimiter('view-project-invite', {
    points: 20,
    duration: 60,
  }),
  acceptProjectInvite: new RateLimiter('accept-project-invite', {
    points: 25, // just over view-project-invite
    duration: 60,
  }),
  validateSharingLink: new RateLimiter('validate-sharing-link', {
    points: 25, // just over view-project-invite
    duration: 60,
  }),
  requestAccess: new RateLimiter('request-access', {
    points: 10,
    duration: 60 * 10,
  }),
  actOnAccessRequests: new RateLimiter('act-on-access-requests', {
    points: 100,
    duration: 60 * 10,
  }),
}

export default {
  apply(webRouter) {
    webRouter.post(
      '/project/:Project_id/leave',
      AuthenticationController.requireLogin(),
      CollaboratorsController.removeSelfFromProject
    )

    webRouter.put(
      '/project/:Project_id/users/:user_id',
      AuthenticationController.requireLogin(),
      AuthorizationMiddleware.ensureUserCanManageProjectAccess,
      CollaboratorsController.setCollaboratorInfo
    )

    webRouter.delete(
      '/project/:Project_id/users/:user_id',
      AuthenticationController.requireLogin(),
      AuthorizationMiddleware.ensureUserCanManageProjectAccess,
      CollaboratorsController.removeUserFromProject
    )

    webRouter.get(
      '/project/:Project_id/members',
      AuthenticationController.requireLogin(),
      AuthorizationMiddleware.blockRestrictedUserFromProject,
      AuthorizationMiddleware.ensureUserCanReadProject,
      CollaboratorsController.getAllMembers
    )

    webRouter.post(
      '/project/:Project_id/request-access',
      AuthenticationController.requireLogin(),
      AuthorizationMiddleware.ensureUserCanReadProject,
      RateLimiterMiddleware.rateLimit(rateLimiters.requestAccess, {
        params: ['Project_id'],
      }),
      CollaboratorsController.requestAccess
    )

    webRouter.get(
      '/project/:Project_id/access-requests',
      AuthenticationController.requireLogin(),
      AuthorizationMiddleware.ensureUserCanManageProjectAccess,
      CollaboratorsController.getAccessRequests
    )

    webRouter.post(
      '/project/:Project_id/access-requests/grant',
      AuthenticationController.requireLogin(),
      AuthorizationMiddleware.ensureUserCanManageProjectAccess,
      RateLimiterMiddleware.rateLimit(rateLimiters.actOnAccessRequests, {
        params: ['Project_id'],
      }),
      CollaboratorsController.grantAccessRequests
    )

    webRouter.post(
      '/project/:Project_id/access-requests/decline',
      AuthenticationController.requireLogin(),
      AuthorizationMiddleware.ensureUserCanManageProjectAccess,
      RateLimiterMiddleware.rateLimit(rateLimiters.actOnAccessRequests, {
        params: ['Project_id'],
      }),
      CollaboratorsController.declineAccessRequests
    )

    webRouter.delete(
      '/project/:Project_id/access-requests/:user_id',
      AuthenticationController.requireLogin(),
      AuthorizationMiddleware.ensureUserCanManageProjectAccess,
      RateLimiterMiddleware.rateLimit(rateLimiters.actOnAccessRequests, {
        params: ['Project_id'],
      }),
      CollaboratorsController.declineAccessRequest
    )

    webRouter.post(
      '/project/:Project_id/access-requests/:user_id/grant',
      AuthenticationController.requireLogin(),
      AuthorizationMiddleware.ensureUserCanManageProjectAccess,
      RateLimiterMiddleware.rateLimit(rateLimiters.actOnAccessRequests, {
        params: ['Project_id'],
      }),
      CollaboratorsController.grantAccessRequest
    )

    webRouter.post(
      '/project/:Project_id/transfer-ownership',
      AuthenticationController.requireLogin(),
      AuthorizationMiddleware.ensureUserCanAdminProject,
      CollaboratorsController.transferOwnership
    )

    // invites
    webRouter.post(
      '/project/:Project_id/invite',
      RateLimiterMiddleware.rateLimit(rateLimiters.inviteToProjectByProjectId, {
        params: ['Project_id'],
      }),
      RateLimiterMiddleware.rateLimit(rateLimiters.inviteToProjectByIp, {
        ipOnly: true,
      }),
      AuthenticationController.requireLogin(),
      AuthorizationMiddleware.ensureUserCanManageProjectAccess,
      CollaboratorsInviteController.inviteToProject
    )

    webRouter.post(
      '/project/:Project_id/invite/check',
      RateLimiterMiddleware.rateLimit(rateLimiters.checkInviteeByProjectId, {
        params: ['Project_id'],
      }),
      RateLimiterMiddleware.rateLimit(rateLimiters.checkInviteeByIp, {
        ipOnly: true,
      }),
      AuthenticationController.requireLogin(),
      AuthorizationMiddleware.ensureUserCanManageProjectAccess,
      CollaboratorsInviteController.checkInvitee
    )

    webRouter.get(
      '/project/:Project_id/invites',
      AuthenticationController.requireLogin(),
      AuthorizationMiddleware.ensureUserCanManageProjectAccess,
      CollaboratorsInviteController.getAllInvites
    )

    webRouter.post(
      '/project/:Project_id/sharing-link',
      AuthenticationController.requireLogin(),
      AuthorizationMiddleware.ensureUserCanManageProjectAccess,
      SharingLinkController.updateSharingLink
    )

    webRouter.delete(
      '/project/:Project_id/invite/:invite_id',
      AuthenticationController.requireLogin(),
      AuthorizationMiddleware.ensureUserCanManageProjectAccess,
      CollaboratorsInviteController.revokeInvite
    )

    webRouter.post(
      '/project/:Project_id/invite/:invite_id/resend',
      RateLimiterMiddleware.rateLimit(rateLimiters.resendInvite, {
        params: ['Project_id'],
      }),
      AuthenticationController.requireLogin(),
      AuthorizationMiddleware.ensureUserCanManageProjectAccess,
      CollaboratorsInviteController.generateNewInvite
    )

    webRouter.get(
      '/project/:Project_id/invite/token/:token',
      AnalyticsRegistrationSourceMiddleware.setSource(
        'collaboration',
        'project-invite'
      ),
      RateLimiterMiddleware.rateLimit(rateLimiters.viewProjectInvite),
      CollaboratorsInviteController.viewInvite,
      AnalyticsRegistrationSourceMiddleware.clearSource()
    )

    webRouter.post(
      '/project/:Project_id/invite/token/:token/accept',
      AnalyticsRegistrationSourceMiddleware.setSource(
        'collaboration',
        'project-invite'
      ),
      AuthenticationController.requireLogin(),
      RateLimiterMiddleware.rateLimit(rateLimiters.acceptProjectInvite),
      CollaboratorsInviteController.acceptInvite,
      AnalyticsRegistrationSourceMiddleware.clearSource()
    )

    if (Features.hasFeature('link-sharing')) {
      webRouter.get(
        '/project/:Project_id/sharing-link',
        AuthenticationController.requireLogin(),
        AuthorizationMiddleware.ensureUserCanManageProjectAccess,
        SharingLinkController.getSharingLink
      )

      webRouter.get(
        '/project/:Project_id/share',
        AnalyticsRegistrationSourceMiddleware.setSource(
          'collaboration',
          'project-invite'
        ),
        RateLimiterMiddleware.rateLimit(rateLimiters.viewProjectInvite),
        SharingLinkController.viewSharingLink,
        AnalyticsRegistrationSourceMiddleware.clearSource()
      )

      webRouter.post(
        '/project/:Project_id/share',
        AnalyticsRegistrationSourceMiddleware.setSource(
          'collaboration',
          'project-invite'
        ),
        AuthenticationController.requireLogin(),
        RateLimiterMiddleware.rateLimit(rateLimiters.acceptProjectInvite),
        SharingLinkController.acceptSharingLink,
        AnalyticsRegistrationSourceMiddleware.clearSource()
      )

      webRouter.post(
        '/project/:Project_id/share/validate',
        AnalyticsRegistrationSourceMiddleware.setSource(
          'collaboration',
          'project-invite'
        ),
        RateLimiterMiddleware.rateLimit(rateLimiters.validateSharingLink),
        SharingLinkController.validateSharingLink,
        AnalyticsRegistrationSourceMiddleware.clearSource()
      )
    }

    webRouter.get(
      '/project/:Project_id/tokens',
      RateLimiterMiddleware.rateLimit(rateLimiters.getProjectTokens),
      AuthorizationMiddleware.ensureUserCanReadProject,
      CollaboratorsController.getShareTokens
    )
  },
}
