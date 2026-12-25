// @ts-check
import _ from 'lodash'
import moment from 'moment'

import Metrics from '@overleaf/metrics'
import Settings from '@overleaf/settings'
import ProjectHelper from './ProjectHelper.mjs'
import ProjectGetter from './ProjectGetter.mjs'
import { effectiveProjectAccessLevel } from './ProjectAccessLevels.mjs'
import PrivilegeLevels from '../Authorization/PrivilegeLevels.mjs'
import SessionManager from '../Authentication/SessionManager.mjs'
import Sources from '../Authorization/Sources.mjs'
import UserGetter from '../User/UserGetter.mjs'
import SurveyHandler from '../Survey/SurveyHandler.mjs'
import TagsHandler from '../Tags/TagsHandler.mjs'
import { expressify } from '@overleaf/promise-utils'
import logger from '@overleaf/logger'
import Features from '../../infrastructure/Features.mjs'
import SubscriptionViewModelBuilder from '../Subscription/SubscriptionViewModelBuilder.mjs'
import NotificationsHandler from '../Notifications/NotificationsHandler.mjs'
import Modules from '../../infrastructure/Modules.mjs'
import { OError, V1ConnectionError } from '../Errors/Errors.js'
import { User } from '../../models/User.mjs'
import UserPrimaryEmailCheckHandler from '../User/UserPrimaryEmailCheckHandler.mjs'
import UserController from '../User/UserController.mjs'
import NotificationsBuilder from '../Notifications/NotificationsBuilder.mjs'
import { BILLING_REMEDIATION_TEMPLATE_KEYS } from '../Notifications/BillingRemediationTemplateKeys.mjs'
import GeoIpLookup from '../../infrastructure/GeoIpLookup.mjs'
import SplitTestHandler from '../SplitTests/SplitTestHandler.mjs'
import SplitTestSessionHandler from '../SplitTests/SplitTestSessionHandler.mts'
import TutorialHandler from '../Tutorial/TutorialHandler.mjs'
import SubscriptionHelper from '../Subscription/SubscriptionHelper.mjs'
import ResubscriptionPromptHandler from '../Subscription/ResubscriptionPromptHandler.mjs'
import CustomerIoPlanHelpers from '../Subscription/CustomerIoPlanHelpers.mjs'
import PermissionsManager from '../Authorization/PermissionsManager.mjs'
import AnalyticsManager from '../Analytics/AnalyticsManager.mjs'
import { OnboardingDataCollection } from '../../models/OnboardingDataCollection.mjs'
import UserSettingsHelper from './UserSettingsHelper.mjs'
import AccessRequestBanners from '../Collaborators/AccessRequestBanners.mjs'
import CollaboratorsGetter from '../Collaborators/CollaboratorsGetter.mjs'
import SharingPolicyHelper from '../Collaborators/SharingPolicyHelper.mjs'
import { parseReq, z, zz } from '../../infrastructure/Validation.mjs'

const getProjectsJsonSchema = z.object({
  body: z.strictObject({
    filters: z
      .strictObject({
        ownedByUser: z.boolean().optional(),
        sharedWithUser: z.boolean().optional(),
        archived: z.boolean().optional(),
        trashed: z.boolean().optional(),
        // null is a distinct, meaningful value (see _hasActiveFilter) --
        // not the same as the field being absent
        tag: z.string().nullish(),
        search: z.string().optional(),
      })
      .optional(),
    sort: z
      .strictObject({
        by: z.enum(['lastUpdated', 'title', 'owner']).optional(),
        order: z.enum(['asc', 'desc']).optional(),
      })
      .optional(),
    page: z
      .strictObject({
        size: z.number().int().positive().optional(),
        lastId: zz.objectId().optional(),
      })
      .optional(),
  }),
})

/**
 * @import { GetProjectsRequest, GetProjectsResponse, AllUsersProjects, WorkspaceProjects, MongoProject, FormattedProject, MongoTag } from "./types"
 * @import { Project, ProjectApi, ProjectAccessLevel, Filters, Page, Sort, UserRef } from "../../../../types/project/dashboard/api"
 * @import { Affiliation } from "../../../../types/affiliation"
 * @import { Source } from "../Authorization/types"
 * @import { Workspace } from "../../../../types/workspaces"
 */

/**
 * @param {Affiliation} affiliation
 * @param {any} session
 * @param {string[]} linkedInstitutionIds
 * @returns {boolean}
 * @private
 */
const _ssoAvailable = (affiliation, session, linkedInstitutionIds) => {
  if (!affiliation.institution) return false

  // institution.confirmed is for the domain being confirmed, not the email
  // Do not show SSO UI for unconfirmed domains
  if (!affiliation.institution.confirmed) return false

  // If ssoEnabled = true and group.domainCaptureEnabled = true
  // then Commons is migrating to group subscription and we do not want to prompt
  // linking through Commons SSO
  if (affiliation?.group?.domainCaptureEnabled) return false

  // Could have multiple emails at the same institution, and if any are
  // linked to the institution then do not show notification for others
  if (
    linkedInstitutionIds.indexOf(affiliation.institution.id.toString()) === -1
  ) {
    if (affiliation.institution.ssoEnabled) return true
    if (affiliation.institution.ssoBeta && session.samlBeta) return true
    return false
  }
  return false
}

/**
 * @param {Affiliation[]} affiliations
 * @returns {Array<{ name: string, url: string }>}
 */
const _buildPortalTemplatesList = affiliations => {
  if (affiliations == null) {
    affiliations = []
  }

  const portalTemplates = []
  const uniqueAffiliations = _.uniqBy(affiliations, 'institution.id')
  for (const aff of uniqueAffiliations) {
    const hasSlug = aff.portal?.slug
    const hasTemplates = (aff.portal?.templates_count || 0) > 0

    if (hasSlug && hasTemplates) {
      const portalPath = aff.institution.isUniversity ? '/edu/' : '/org/'
      const portalTemplateURL = Settings.siteUrl + portalPath + aff.portal?.slug

      portalTemplates.push({
        name: aff.institution.name,
        url: portalTemplateURL,
      })
    }
  }
  return portalTemplates
}

/**
 * @param {import("express").Request} req
 */
function cleanupSession(req) {
  // cleanup redirects at the end of the redirect chain
  delete req.session.postCheckoutRedirect
  delete req.session.postLoginRedirect
  delete req.session.postOnboardingRedirect

  // cleanup details from register page
  delete req.session.sharedProjectData
  delete req.session.templateData
}

/**
 * @param {import("express").Request} req
 * @param {import("express").Response} res
 * @param {import("express").NextFunction} next
 * @returns {Promise<void>}
 */
async function projectListPage(req, res, next) {
  cleanupSession(req)

  // can have two values:
  // - undefined - when there's no "saas" feature or couldn't get subscription data
  // - object - the subscription data object
  let usersBestSubscription
  let usersIndividualSubscription
  /** @type {any[]} */
  let usersGroupSubscriptions = []
  /** @type {any[]} */
  let usersManagedGroupSubscriptions = []
  let survey
  let userIsMemberOfGroupSubscription = false
  /** @type {any[]} */
  let groupSubscriptionsPendingEnrollment = []
  /** @type {any | null} */
  let lapsedManagedGroupSubscription = null
  /** @type {import('../Subscription/ResubscriptionPromptHandler.mjs').ResubscriptionPrompt | null} */
  let resubscriptionPrompt = null

  const isSaas = Features.hasFeature('saas')

  const userId = SessionManager.getLoggedInUserId(req.session)

  if (isSaas) {
    const groupsWithEmails = (
      await Modules.promises.hooks.fire(
        'findDomainCaptureGroupsUserCouldBePartOf',
        userId
      )
    )?.[0]

    if (groupsWithEmails && groupsWithEmails.length > 0) {
      if (
        groupsWithEmails.some(
          (/** @type {any} */ { subscription }) =>
            subscription.managedUsersEnabled
        )
      ) {
        return res.redirect('/domain-capture')
      } else {
        // TODO show notification or anything else
      }
    }
  }

  const showAccessRequestBanners = await _showAccessRequestBanners(
    req,
    res,
    userId
  )

  const projectsBlobPending = _getProjects(req, res, userId, {
    includeOwnedAccessRequests: showAccessRequestBanners,
  }).catch(err => {
    logger.err({ err, userId }, 'projects listing in background failed')
    return undefined
  })
  // The page counts its own trashed projects from the prefetched list
  const trashPageTabCounts =
    req.route?.path === '/project/trashed'
      ? await getTrashPageTabCounts(req, res, userId, { countProjects: false })
      : undefined

  const user = await User.findById(
    userId,
    `email first_name last_name isAdmin emails features alphaProgram betaProgram lastPrimaryEmailCheck lastActive signUpDate ace refProviders${
      isSaas
        ? ' enrollment writefull completedTutorials aiFeatures labsProgram'
        : ''
    }`
  )

  // Handle case of deleted user
  if (user == null) {
    UserController.logout(req, res, next)
    return
  }

  user.refProviders = _.mapValues(user.refProviders, Boolean)

  let onboardingDataCollection
  let customerIoEnabled = false
  let subjectArea
  let usedLatex
  let primaryOccupation
  let role

  if (isSaas) {
    if (user.isAdmin) {
      await _checkForOldDebugProjects(userId).catch(err => {
        logger.warn(
          { err, userId },
          'failed to check old debug projects/managing notifications'
        )
      })
    }

    await SplitTestSessionHandler.promises.sessionMaintenance(req, user)

    try {
      ;({
        bestSubscription: usersBestSubscription,
        individualSubscription: usersIndividualSubscription,
        memberGroupSubscriptions: usersGroupSubscriptions,
        managedGroupSubscriptions: usersManagedGroupSubscriptions,
      } = await SubscriptionViewModelBuilder.promises.getUsersSubscriptionDetails(
        { _id: userId }
      ))
    } catch (error) {
      logger.err(
        { err: error, userId },
        "Failed to get user's best subscription"
      )
    }

    userIsMemberOfGroupSubscription =
      usersGroupSubscriptions.length > 0 ||
      usersManagedGroupSubscriptions.length > 0

    if (user.enrollment?.managedBy) {
      const allSubscriptions = usersGroupSubscriptions.concat(
        usersManagedGroupSubscriptions
      )
      const enrolledSubscription = allSubscriptions.find(
        sub => sub._id.toString() === user.enrollment?.managedBy?.toString()
      )
      if (enrolledSubscription?.lifecycle?.state === 'lapsed') {
        lapsedManagedGroupSubscription = {
          groupId: enrolledSubscription._id,
          groupName: enrolledSubscription.teamName || null,
          scheduledForSoftDeletionAt:
            enrolledSubscription.lifecycle.scheduledForSoftDeletionAt?.toISOString() ||
            null,
        }
      }
    } else {
      groupSubscriptionsPendingEnrollment = usersGroupSubscriptions.filter(
        subscription =>
          subscription.groupPlan && subscription.managedUsersEnabled
      )
    }

    try {
      resubscriptionPrompt =
        await ResubscriptionPromptHandler.promises.getResubscriptionPrompt(
          userId,
          {
            bestSubscription: usersBestSubscription,
            memberGroupSubscriptions: usersGroupSubscriptions,
            managedGroupSubscriptions: usersManagedGroupSubscriptions,
          }
        )
    } catch (error) {
      logger.err(
        { err: error, userId },
        'Failed to check resubscription prompt eligibility'
      )
    }

    try {
      survey = await SurveyHandler.promises.getSurvey(userId)
    } catch (error) {
      logger.err({ err: error, userId }, 'Failed to load the active survey')
    }

    if (
      user &&
      UserPrimaryEmailCheckHandler.requiresPrimaryEmailCheck({
        email: user.email,
        emails: user.emails,
        lastPrimaryEmailCheck: user.lastPrimaryEmailCheck,
        signUpDate: user.signUpDate,
        enrollment: user.enrollment,
      })
    ) {
      return res.redirect('/user/emails/primary-email-check')
    }

    onboardingDataCollection = await OnboardingDataCollection.findById(
      userId,
      'subjectArea usedLatex primaryOccupation role'
    )

    if (onboardingDataCollection) {
      subjectArea = onboardingDataCollection.subjectArea
      usedLatex = onboardingDataCollection.usedLatex
      primaryOccupation = onboardingDataCollection.primaryOccupation
      role = onboardingDataCollection.role
    }

    customerIoEnabled = true

    AnalyticsManager.setUserPropertyForSessionInBackground(
      req.session,
      'customer-io-integration',
      true
    )
  }

  const tags = await TagsHandler.promises.getAllTags(userId)

  /** @type {{ list: any[], allInReconfirmNotificationPeriods?: any[], error?: any }} */
  let userEmailsData = {
    list: [],
  }

  try {
    const fullEmails = await UserGetter.promises.getUserFullEmails(userId)

    if (!Features.hasFeature('affiliations')) {
      userEmailsData.list = fullEmails
    } else {
      try {
        const results = await Modules.promises.hooks.fire(
          'allInReconfirmNotificationPeriodsForUser',
          fullEmails
        )

        const allInReconfirmNotificationPeriods = (results && results[0]) || []

        userEmailsData = {
          list: fullEmails,
          allInReconfirmNotificationPeriods,
        }
      } catch (error) {
        userEmailsData.error = error
      }
    }
  } catch (error) {
    if (!(error instanceof V1ConnectionError)) {
      logger.error({ err: error, userId }, 'Failed to get user full emails')
    }
  }

  const userEmails = userEmailsData.list || []

  const userAffiliations = userEmails
    .filter(emailData => !!emailData.affiliation)
    .map(emailData => {
      const result = emailData.affiliation
      result.email = emailData.email
      return result
    })

  const commonsInstitution = userAffiliations.find(
    affiliation => affiliation.institution?.commonsAccount
  )?.institution?.name

  const portalTemplates = _buildPortalTemplatesList(userAffiliations)

  const { allInReconfirmNotificationPeriods } = userEmailsData

  /** @type {Array<{ _id: string, templateKey: string, messageOpts?: Record<string, any>, html?: string }>} */
  const allNotifications =
    await NotificationsHandler.promises.getUserNotifications(userId)
  // Shown as a modal rather than in the notification list.
  const billingRemediationNotifications = allNotifications
    .filter(n => BILLING_REMEDIATION_TEMPLATE_KEYS.includes(n.templateKey))
    .map(({ _id, templateKey, messageOpts }) => ({
      _id,
      templateKey,
      messageOpts,
    }))
  const notifications = await _removeInvitesBlockedBySharingPolicy(
    userId,
    allNotifications.filter(
      n => !BILLING_REMEDIATION_TEMPLATE_KEYS.includes(n.templateKey)
    )
  )

  for (const notification of notifications) {
    notification.html = req.i18n.translate(
      notification.templateKey,
      notification.messageOpts
    )
  }

  const notificationsInstitution = []
  // Institution and group SSO Notifications
  let groupSsoSetupSuccess
  let viaDomainCapture
  let joinedGroupName = ''
  let reconfirmedViaSAML
  if (Features.hasFeature('saml')) {
    reconfirmedViaSAML = _.get(req.session, ['saml', 'reconfirmed'])
    const samlSession = req.session.saml
    // Notification: SSO Available
    /** @type {string[]} */
    const linkedInstitutionIds = []
    userEmails.forEach(email => {
      if (email.samlProviderId) {
        linkedInstitutionIds.push(email.samlProviderId)
      }
    })
    if (Array.isArray(userAffiliations)) {
      userAffiliations.forEach(affiliation => {
        if (_ssoAvailable(affiliation, req.session, linkedInstitutionIds)) {
          notificationsInstitution.push({
            email: affiliation.email,
            institutionId: affiliation.institution.id,
            institutionName: affiliation.institution.name,
            templateKey: 'notification_institution_sso_available',
          })
        }
      })
    }

    if (samlSession) {
      // Notification institution SSO: After SSO Linked
      if (samlSession.linked) {
        let templateKey = 'notification_institution_sso_linked'

        if (
          samlSession.userCreatedViaDomainCapture &&
          samlSession.managedUsersEnabled
        ) {
          templateKey =
            'notification_account_created_via_group_domain_capture_and_managed_users_enabled'
        } else if (samlSession.domainCaptureEnabled) {
          templateKey = 'notification_group_sso_linked'
        }
        notificationsInstitution.push({
          email: samlSession.institutionEmail,
          institutionName:
            samlSession.linked.universityName ||
            samlSession.linked.providerName,
          templateKey,
        })
      }

      // Notification group SSO: After SSO Linked
      if (samlSession.linkedGroup) {
        groupSsoSetupSuccess = true
        viaDomainCapture = samlSession.domainCaptureJoin
        joinedGroupName = samlSession.universityName
      }

      // Notification institution SSO: After SSO Linked or Logging in
      // The requested email does not match primary email returned from
      // the institution
      if (
        samlSession.requestedEmail &&
        samlSession.emailNonCanonical &&
        !samlSession.error
      ) {
        notificationsInstitution.push({
          institutionEmail: samlSession.emailNonCanonical,
          requestedEmail: samlSession.requestedEmail,
          templateKey: 'notification_institution_sso_non_canonical',
        })
      }

      // Notification institution SSO: Tried to register, but account already existed
      // registerIntercept is set before the institution callback.
      // institutionEmail is set after institution callback.
      // Check for both in case SSO flow was abandoned
      if (
        samlSession.registerIntercept &&
        samlSession.institutionEmail &&
        !samlSession.error
      ) {
        notificationsInstitution.push({
          email: samlSession.institutionEmail,
          templateKey: 'notification_institution_sso_already_registered',
        })
      }

      // Notification: When there is a session error
      if (samlSession.error) {
        notificationsInstitution.push({
          templateKey: 'notification_institution_sso_error',
          error: samlSession.error,
        })
      }
    }
    delete req.session.saml
  }

  const projectsResult = await projectsBlobPending
  const prefetchedProjectsBlob = projectsResult && {
    totalSize: projectsResult.totalSize,
    projects: projectsResult.projects,
  }
  const accessRequestBanners = await _getAccessRequestBanners(
    userId,
    projectsResult?.ownedProjects
  )
  Metrics.inc('project-list-prefetch-projects', 1, {
    status: prefetchedProjectsBlob ? 'success' : 'error',
  })

  // in v2 add notifications for matching university IPs
  if (Settings.overleaf != null && req.ip !== user.lastLoginIp) {
    try {
      await NotificationsBuilder.promises
        .ipMatcherAffiliation(user._id.toString())
        .create(req.ip)
    } catch (err) {
      logger.error(
        { err },
        'failed to create institutional IP match notification'
      )
    }
  }

  const hasPaidAffiliation = userAffiliations.some(
    affiliation => affiliation.licence && affiliation.licence !== 'free'
  )

  const inactiveTutorials = TutorialHandler.getInactiveTutorials(user)

  const usGovBannerHooksResponse = await Modules.promises.hooks.fire(
    'getUSGovBanner',
    userEmails,
    hasPaidAffiliation,
    inactiveTutorials
  )

  const usGovBanner = (usGovBannerHooksResponse &&
    usGovBannerHooksResponse[0]) || {
    showUSGovBanner: false,
    usGovBannerVariant: null,
  }

  const { showUSGovBanner, usGovBannerVariant } = usGovBanner

  const isUser30DaysOld = moment.utc().diff(user.signUpDate, 'days') > 30

  const showGroupsAndEnterpriseBanner =
    Features.hasFeature('saas') &&
    !showUSGovBanner &&
    !userIsMemberOfGroupSubscription &&
    !hasPaidAffiliation &&
    !inactiveTutorials.includes('groups-enterprise-banner-repeat') &&
    isUser30DaysOld

  const groupsAndEnterpriseBannerVariant =
    showGroupsAndEnterpriseBanner &&
    _.sample(['on-premise', 'FOMO', 'FOMO', 'FOMO'])

  let showInrGeoBanner = false
  let showLATAMBanner = false
  let recommendedCurrency
  let countryCode
  let currencyCode
  if (isSaas) {
    const currencyData = await GeoIpLookup.promises.getCurrencyCode(req.ip)
    countryCode = currencyData.countryCode
    currencyCode = currencyData.currencyCode
  }

  if (
    usersBestSubscription?.type === 'free' ||
    usersBestSubscription?.type === 'standalone-ai-add-on'
  ) {
    if (countryCode === 'IN') {
      showInrGeoBanner = true
    }

    showLATAMBanner =
      !!countryCode && ['MX', 'CO', 'CL', 'PE'].includes(countryCode)
    // LATAM Banner needs to know which currency to display
    if (showLATAMBanner) {
      recommendedCurrency = currencyCode
    }
  }

  let hasIndividualPaidSubscription = false

  try {
    hasIndividualPaidSubscription =
      SubscriptionHelper.isIndividualActivePaidSubscription(
        usersIndividualSubscription
      )
  } catch (error) {
    logger.error({ err: error }, 'Failed to get individual subscription')
  }

  const aiBlocked =
    Features.hasFeature('saas') && !(await _canUseAIAssist(user))
  const hasUnlimitedAi =
    Features.hasFeature('saas') && (await _userHasUnlimitedAiTier(user))

  const splitTests = [
    // Split tests that will be made available to the frontend
    'import-docx',
    'import-markdown',
    'shared-workspace',
    'other-paywalls-design',
  ].filter(Boolean)

  await Promise.all(
    splitTests.map(splitTestName =>
      SplitTestHandler.promises.getAssignment(req, res, splitTestName)
    )
  )

  /** @type {Workspace[]} */
  let workspaces = []
  let workspacesLoaded = false
  if (isSaas) {
    const { variant: sharedWorkspaceVariant } =
      await SplitTestHandler.promises.getAssignment(
        req,
        res,
        'shared-workspace'
      )
    if (sharedWorkspaceVariant === 'enabled') {
      try {
        ;[workspaces = []] = await Modules.promises.hooks.fire(
          'getWorkspacesForUser',
          userId
        )
        workspacesLoaded = true
      } catch (err) {
        logger.err({ err, userId }, 'Failed to load workspaces for user')
      }
    }
  }

  const userSettings = await UserSettingsHelper.buildUserSettings(
    req,
    res,
    user
  )

  let groupRole
  if (userIsMemberOfGroupSubscription) {
    const userIdStr = userId.toString()
    const isGroupAdmin = usersManagedGroupSubscriptions?.some(
      sub => sub.admin_id?._id?.toString() === userIdStr
    )
    const isGroupManager =
      usersManagedGroupSubscriptions?.length > 0 ||
      usersGroupSubscriptions?.some(sub => sub.userIsGroupManager)
    if (isGroupAdmin) {
      groupRole = 'admin'
    } else if (isGroupManager) {
      groupRole = 'manager'
    } else {
      groupRole = 'member'
    }
  }

  let splitTestUserProperties
  if (isSaas) {
    try {
      ;[splitTestUserProperties] = await Modules.promises.hooks.fire(
        'getSplitTestUserProperties',
        userId
      )
    } catch (err) {
      logger.error(
        { err, userId },
        'Failed to build split test user properties for customer.io'
      )
    }
  }

  Modules.promises.hooks
    .fire('setUserProperties', userId, {
      overleaf_id: userId,
      last_active: user.lastActive
        ? Math.floor(user.lastActive.getTime() / 1000)
        : null,
      sign_up_date: user.signUpDate
        ? Math.floor(user.signUpDate.getTime() / 1000)
        : null,
      ...(usersBestSubscription?.type && {
        best_subscription_type: usersBestSubscription.type,
      }),
      ai_blocked: aiBlocked,
      has_ai_assist: hasUnlimitedAi,
      ...(subjectArea && { subject_area: subjectArea }),
      ...(role && { role }),
      ...(primaryOccupation && { primary_occupation: primaryOccupation }),
      ...(usedLatex && { used_latex: usedLatex }),
      ...(countryCode && { country: countryCode }),
      ...(commonsInstitution && { commons_institution: commonsInstitution }),
      ...CustomerIoPlanHelpers.getAffiliationProperties(userEmails),
      ...(groupRole && { group_role: groupRole }),
      ...(workspacesLoaded && {
        has_shared_workspace_access: workspaces.length > 0,
      }),
      is_managed_user: Boolean(user.enrollment?.managedBy),
      ...(user.email && { email: user.email }),
      ...splitTestUserProperties,
    })
    .catch(err => {
      logger.error({ err }, 'Failed to set user properties for customer.io')
    })

  res.render('project/list-react', {
    title: 'your_projects',
    usersBestSubscription,
    notifications,
    billingRemediationNotifications,
    notificationsInstitution,
    user,
    userAffiliations,
    userEmails,
    userSettings,
    initialTheme: UserSettingsHelper.getInitialTheme(userSettings.overallTheme),
    reconfirmedViaSAML,
    allInReconfirmNotificationPeriods,
    survey,
    tags,
    portalTemplates,
    prefetchedProjectsBlob,
    accessRequestBanners,
    trashPageTabCounts,
    showGroupsAndEnterpriseBanner,
    groupsAndEnterpriseBannerVariant,
    showUSGovBanner,
    usGovBannerVariant,
    showLATAMBanner,
    recommendedCurrency,
    showInrGeoBanner,
    projectDashboardReact: true, // used in navbar
    groupSsoSetupSuccess,
    joinedGroupName,
    viaDomainCapture,
    groupSubscriptionsPendingEnrollment:
      groupSubscriptionsPendingEnrollment.map(subscription => ({
        groupId: subscription._id,
        groupName: subscription.teamName,
      })),
    lapsedManagedGroupSubscription,
    resubscriptionPrompt,
    hasIndividualPaidSubscription,
    userRestrictions: Array.from(req.userRestrictions || []),
    customerIoEnabled,
    inactiveTutorials,
    workspaces,
  })
}

/**
 * Load user's projects with pagination, sorting and filters
 *
 * @param {GetProjectsRequest} req the request
 * @param {GetProjectsResponse} res the response
 * @returns {Promise<void>}
 */
async function getProjectsJson(req, res) {
  const { body } = parseReq(req, getProjectsJsonSchema, { logOnly: true })
  const { filters, page, sort } = body
  const userId = SessionManager.getLoggedInUserId(req.session)
  const projectsPage = await _getProjects(req, res, userId, {
    filters,
    sort,
    page,
  })
  res.json(projectsPage)
}

/**
 * @param {import("express").Request} req
 * @param {import("express").Response} res
 * @param {string} userId
 * @param {{ countProjects?: boolean }} [options]
 * @returns {Promise<Record<string, number> | undefined>}
 */
async function getTrashPageTabCounts(
  req,
  res,
  userId,
  { countProjects = true } = {}
) {
  try {
    const [projectsResult, moduleCounts] = await Promise.all([
      countProjects ? _getFormattedProjects(req, res, userId) : undefined,
      Modules.promises.hooks.fire('getTrashPageTabCounts', userId),
    ])
    const counts = projectsResult
      ? {
          projects: _applyFilters(
            projectsResult.formattedProjects,
            [],
            { trashed: true },
            userId
          ).length,
        }
      : {}
    return Object.assign(counts, ...moduleCounts)
  } catch (err) {
    logger.warn({ err, userId }, 'failed to get trash page tab counts')
    return undefined
  }
}

/**
 * @param {string} userId
 * @private
 */
async function _checkForOldDebugProjects(userId) {
  const exists = await ProjectGetter.promises.existUsersDebugProjectsOlderThan(
    userId,
    7
  )
  if (exists) {
    await NotificationsBuilder.promises.oldDebugProjects(userId).create()
  } else {
    await NotificationsBuilder.promises.oldDebugProjects(userId).read()
  }
}

/**
 * @typedef {object} GetProjectsOptions
 * @property {Filters} [filters]
 * @property {Partial<Sort>} [sort]
 * @property {Partial<Page>} [page]
 * @property {boolean} [includeOwnedAccessRequests] also return the raw owned
 *   projects with their access requests, for the request banners
 */

/**
 * @param {import("express").Request} req
 * @param {import("express").Response} res
 * @param {string} userId
 * @param {GetProjectsOptions} [options]
 * @returns {Promise<{totalSize: number, projects: Project[], ownedProjects?: any[]}>}
 * @private
 */
async function _getProjects(
  req,
  res,
  userId,
  {
    filters = {},
    sort = { by: 'lastUpdated', order: 'desc' },
    page = { size: 20 },
    includeOwnedAccessRequests = false,
  } = {}
) {
  const [{ allProjects, formattedProjects }, tags] = await Promise.all([
    _getFormattedProjects(req, res, userId, { includeOwnedAccessRequests }),
    TagsHandler.promises.getAllTags(userId),
  ])

  const filteredProjects = _applyFilters(
    formattedProjects,
    tags,
    filters,
    userId
  )
  const pagedProjects = _sortAndPaginate(filteredProjects, sort, page)

  const projects = await _injectProjectUsers(pagedProjects)

  return {
    totalSize: filteredProjects.length,
    projects,
    ...(includeOwnedAccessRequests && { ownedProjects: allProjects.owned }),
  }
}

/**
 * @param {import("express").Request} req
 * @param {import("express").Response} res
 * @param {string} userId
 * @param {{ includeOwnedAccessRequests?: boolean }} [options]
 * @returns {Promise<{ allProjects: AllUsersProjects, formattedProjects: FormattedProject[] }>}
 * @private
 */
async function _getFormattedProjects(
  req,
  res,
  userId,
  { includeOwnedAccessRequests = false } = {}
) {
  const PROJECT_FIELDS =
    'name lastUpdated lastUpdatedBy publicAccesLevel archived trashed owner_ref tokens workspace_ref workspaceTrashed workspacePrivilegeLevel compiler'
  // Access requests are only read for owned projects here (managing editors'
  // projects are loaded separately), so they can't reach collaborators.
  const ownedFields = includeOwnedAccessRequests
    ? `${PROJECT_FIELDS} editAccessRequests`
    : undefined

  const { variant: sharedWorkspaceVariant } =
    await SplitTestHandler.promises.getAssignment(req, res, 'shared-workspace')
  const sharedWorkspaceEnabled = sharedWorkspaceVariant === 'enabled'

  /** @type {AllUsersProjects} */
  const allProjects = await ProjectGetter.promises.findAllUsersProjects(
    userId,
    PROJECT_FIELDS,
    { ownedFields }
  )

  /** @type {WorkspaceProjects | undefined} */
  let workspaceProjects
  /** @type {Record<string, string> | undefined} */
  let workspaceLevels
  if (sharedWorkspaceEnabled) {
    const [projectResults, levelResults] = await Promise.all([
      Modules.promises.hooks.fire(
        'getUserWorkspaceProjects',
        userId,
        PROJECT_FIELDS
      ),
      Modules.promises.hooks.fire('getUserWorkspaceLevels', userId),
    ])
    workspaceProjects = projectResults[0]
    workspaceLevels = levelResults[0]
  }

  const formattedProjects = _formatProjects(
    allProjects,
    userId,
    workspaceProjects,
    workspaceLevels
  )
  return { allProjects, formattedProjects }
}

/**
 * @param {import("express").Request} req
 * @param {import("express").Response} res
 * @param {string} userId
 * @return {Promise<boolean>}
 */
async function _showAccessRequestBanners(req, res, userId) {
  try {
    const { variant } = await SplitTestHandler.promises.getAssignment(
      req,
      res,
      'access-request-banners'
    )
    return variant === 'enabled'
  } catch (err) {
    logger.error({ err, userId }, 'failed to check access request banners')
    return false
  }
}

/**
 * `ownedProjects` is only set when the banners split test is on.
 *
 * @param {string} userId
 * @param {any[] | undefined} ownedProjects
 * @return {Promise<any[]>}
 */
async function _getAccessRequestBanners(userId, ownedProjects) {
  if (!ownedProjects) {
    return []
  }
  try {
    const managedProjects =
      await ProjectGetter.promises.findManagedProjectsWithAccessRequests(
        userId,
        'name trashed workspaceTrashed workspace_ref editAccessRequests'
      )
    const projects = await _keepAccessRequestRecipientProjects(userId, [
      ...ownedProjects,
      ...managedProjects,
    ])
    return await AccessRequestBanners.build(userId, projects)
  } catch (err) {
    logger.error({ err, userId }, 'failed to build access request banners')
    return []
  }
}

/**
 * @param {string} userId
 * @param {any[]} projects
 * @return {Promise<any[]>}
 */
async function _keepAccessRequestRecipientProjects(userId, projects) {
  const needsCheck = (/** @type {any} */ project) =>
    project.workspace_ref && project.editAccessRequests?.length
  const projectAccessById =
    await CollaboratorsGetter.promises.getProjectAccessForProjects(
      projects.filter(needsCheck).map(project => project._id)
    )
  return projects.filter(
    project =>
      !needsCheck(project) ||
      projectAccessById
        .get(project._id.toString())
        ?.accessRequestRecipientIds()
        .includes(userId.toString())
  )
}

/**
 * Invites sent before the owner's group restricted email sharing can no longer
 * be accepted, so their notifications are hidden. They are kept rather than
 * deleted in case the policy is relaxed again.
 *
 * @template {{ templateKey: string, messageOpts?: Record<string, any> }} N
 * @param {string} userId
 * @param {N[]} notifications
 * @return {Promise<N[]>}
 */
async function _removeInvitesBlockedBySharingPolicy(userId, notifications) {
  const allowed = await Promise.all(
    notifications.map(async notification => {
      if (notification.templateKey !== 'notification_project_invite') {
        return true
      }
      const projectId = notification.messageOpts?.projectId
      try {
        const ownerId =
          await CollaboratorsGetter.promises.getProjectOwnerId(projectId)
        const policy =
          await SharingPolicyHelper.promises.getSharingPolicy(ownerId)
        return await SharingPolicyHelper.promises.isInviteeAllowed(
          policy,
          userId
        )
      } catch (err) {
        logger.warn(
          { err, userId, projectId },
          'failed to check project invite against the sharing policy'
        )
        return true
      }
    })
  )
  return notifications.filter((_notification, i) => allowed[i])
}

/**
 * @param {AllUsersProjects} projects
 * @param {string} userId
 * @param {WorkspaceProjects} [workspaceProjects]
 * @param {Record<string, string>} [workspaceLevels]
 * @returns {FormattedProject[]}
 * @private
 */
function _formatProjects(projects, userId, workspaceProjects, workspaceLevels) {
  const {
    owned,
    review,
    readAndWrite,
    readOnly,
    tokenReadAndWrite,
    tokenReadOnly,
    linkSharing,
  } = projects

  const {
    workspaceReadOnly = [],
    workspaceReview = [],
    workspaceReadAndWrite = [],
    workspaceTrashed: workspaceTrashedProjects = [],
  } = workspaceProjects ?? {}

  /** @type {FormattedProject[]} */
  const formattedProjects = []

  /**
   * @param {MongoProject} project
   * @param {ProjectAccessLevel} accessLevel
   * @param {Source} source
   * @param {boolean} [joined]
   */
  const add = (project, accessLevel, source, joined = true) => {
    formattedProjects.push(
      _formatProjectInfo(
        project,
        accessLevel,
        source,
        userId,
        workspaceLevels,
        joined
      )
    )
  }

  /**
   * Adds only if the project is not already listed.
   *
   * @param {MongoProject} project
   * @param {ProjectAccessLevel} accessLevel
   * @param {Source} source
   * @param {boolean} [joined]
   */
  const addIfAbsent = (project, accessLevel, source, joined = true) => {
    if (formattedProjects.some(p => p.id === project._id.toString())) {
      return
    }
    add(project, accessLevel, source, joined)
  }

  for (const project of owned) {
    add(project, 'owner', Sources.OWNER)
  }
  // Invite-access
  for (const project of readAndWrite) {
    add(project, 'readWrite', Sources.INVITE)
  }
  for (const project of review) {
    add(project, 'review', Sources.INVITE)
  }
  for (const project of readOnly) {
    add(project, 'readOnly', Sources.INVITE)
  }
  // Token-access
  for (const project of tokenReadAndWrite) {
    addIfAbsent(project, 'readAndWrite', Sources.TOKEN)
  }
  for (const project of tokenReadOnly) {
    addIfAbsent(project, 'readOnly', Sources.TOKEN)
  }
  // Workspace-access
  for (const project of workspaceReadAndWrite) {
    addIfAbsent(project, 'readWrite', Sources.WORKSPACE)
  }
  for (const project of workspaceReview) {
    addIfAbsent(project, 'review', Sources.WORKSPACE)
  }
  for (const project of workspaceReadOnly) {
    addIfAbsent(project, 'readOnly', Sources.WORKSPACE)
  }
  const linkSharingIds = new Set(
    (linkSharing || []).map(project => project._id.toString())
  )
  for (const project of workspaceTrashedProjects) {
    addIfAbsent(
      project,
      'readOnly',
      Sources.WORKSPACE,
      Boolean(project.workspaceMember_refs?.length) ||
        linkSharingIds.has(project._id.toString())
    )
  }
  // Link-sharing members. Prototype: labelled readOnly for the dashboard badge;
  // the effective privilege is derived from the sharing link when the
  // project is opened, so an editor-link member may still get edit access.
  for (const project of linkSharing || []) {
    if (!formattedProjects.some(p => p.id === project._id.toString())) {
      formattedProjects.push(
        _formatProjectInfo(project, 'readOnly', Sources.LINK_SHARING, userId)
      )
    }
  }

  return formattedProjects
}

/**
 * @param {FormattedProject[]} projects
 * @param {MongoTag[]} tags
 * @param {Filters} filters
 * @param {string} userId
 * @returns {FormattedProject[]}
 * @private
 */
function _applyFilters(projects, tags, filters, userId) {
  if (!_hasActiveFilter(filters)) {
    return projects
  }
  return projects.filter(project => _matchesFilters(project, tags, filters))
}

/**
 * @param {FormattedProject[]} projects
 * @param {Partial<Sort>} sort
 * @param {Partial<Page>} page
 * @returns {FormattedProject[]}
 * @private
 */
function _sortAndPaginate(projects, sort, page) {
  if (
    (sort.by && !['lastUpdated', 'title', 'owner'].includes(sort.by)) ||
    (sort.order && !['asc', 'desc'].includes(sort.order))
  ) {
    throw new OError('Invalid sorting criteria', { sort })
  }
  const sortedProjects = _.orderBy(
    projects,
    [sort.by || 'lastUpdated'],
    [sort.order || 'desc']
  )
  // TODO handle pagination
  return sortedProjects
}

/**
 * @param {MongoProject} project
 * @param {ProjectAccessLevel} accessLevel
 * @param {Source} source
 * @param {string} userId
 * @param {Record<string, string>} [workspaceLevels]
 * @param {boolean} [joined]
 * @returns {FormattedProject}
 * @private
 */
function _formatProjectInfo(
  project,
  accessLevel,
  source,
  userId,
  workspaceLevels,
  joined = true
) {
  const workspaceId = project.workspace_ref?.toString() ?? null
  const isWorkspaceMember =
    workspaceId != null &&
    workspaceLevels != null &&
    workspaceId in workspaceLevels
  // Workspace members trash a project for the whole workspace and cannot
  // archive it, so their personal `trashed`/`archived` entries (e.g. left
  // from before they joined the group) are ignored while they are members.
  const archived =
    !isWorkspaceMember && ProjectHelper.isArchived(project, userId)
  // If a project is simultaneously trashed and archived, we will consider it archived but not trashed.
  const trashed = isWorkspaceMember
    ? ProjectHelper.isWorkspaceTrashed(project)
    : ProjectHelper.isTrashed(project, userId) && !archived
  const effectiveAccessLevel = /** @type {ProjectAccessLevel} */ (
    effectiveProjectAccessLevel(
      accessLevel,
      workspaceId,
      workspaceLevels,
      project.workspacePrivilegeLevel
    )
  )
  const readOnlyTokenAccess =
    effectiveAccessLevel === PrivilegeLevels.READ_ONLY &&
    source === Sources.TOKEN

  return {
    id: project._id.toString(),
    name: project.name,
    owner_ref: readOnlyTokenAccess ? null : project.owner_ref,
    lastUpdated: project.lastUpdated,
    lastUpdatedBy: readOnlyTokenAccess ? null : project.lastUpdatedBy,
    accessLevel: effectiveAccessLevel,
    source,
    archived,
    trashed,
    workspaceId,
    joined,
    // Pass the compiler through so list rows can distinguish Typst projects
    // (project-list-table-row.tsx reads project.compiler === 'typst').
    // Narrow the schema's string to the consumer's literal union here.
    compiler:
      project.compiler === 'typst' || project.compiler === 'latex'
        ? project.compiler
        : undefined,
  }
}

/**
 * @param {FormattedProject[]} projects
 * @returns {Promise<Project[]>}
 * @private
 */
async function _injectProjectUsers(projects) {
  const userIds = new Set()
  for (const project of projects) {
    if (project.owner_ref != null) {
      userIds.add(project.owner_ref.toString())
    }
    if (project.lastUpdatedBy != null) {
      userIds.add(project.lastUpdatedBy.toString())
    }
  }

  const projection = {
    first_name: 1,
    last_name: 1,
    email: 1,
  }
  /** @type {Record<string, UserRef>} */
  const users = {}
  for (const user of await UserGetter.promises.getUsers(userIds, projection)) {
    const userId = user._id.toString()
    users[userId] = {
      id: userId,
      email: user.email,
      firstName: user.first_name,
      lastName: user.last_name,
    }
  }

  return projects.map(project => ({
    id: project.id,
    name: project.name,
    archived: project.archived,
    trashed: project.trashed,
    accessLevel: project.accessLevel,
    source: project.source,
    workspaceId: project.workspaceId ?? undefined,
    joined: project.joined,
    compiler: project.compiler || 'latex',
    lastUpdated: project.lastUpdated.toISOString(),
    lastUpdatedBy:
      project.lastUpdatedBy == null
        ? null
        : users[project.lastUpdatedBy.toString()] || null,
    owner:
      project.owner_ref == null
        ? undefined
        : users[project.owner_ref.toString()],
    owner_ref: undefined,
  }))
}

/**
 * @param {any} project
 * @param {MongoTag[]} tags
 * @param {Filters} filters
 * @private
 */
function _matchesFilters(project, tags, filters) {
  if (filters.ownedByUser && project.accessLevel !== 'owner') {
    return false
  }
  if (filters.sharedWithUser && project.accessLevel === 'owner') {
    return false
  }
  if (filters.archived && !project.archived) {
    return false
  }
  if (filters.trashed && !project.trashed) {
    return false
  }
  if (
    filters.tag &&
    !_.find(
      tags,
      tag =>
        filters.tag === tag.name && (tag.project_ids || []).includes(project.id)
    )
  ) {
    return false
  }
  if (
    filters.search?.length &&
    project.name.toLowerCase().indexOf(filters.search.toLowerCase()) === -1
  ) {
    return false
  }
  return true
}

/**
 * @param {Filters} filters
 * @returns {boolean}
 * @private
 */
function _hasActiveFilter(filters) {
  return Boolean(
    filters.ownedByUser ||
    filters.sharedWithUser ||
    filters.archived ||
    filters.trashed ||
    filters.tag === null ||
    filters.tag?.length ||
    filters.search?.length
  )
}

/**
 * @param {any} user
 */
async function _userHasUnlimitedAiTier(user) {
  const hasPremiumAiFeatures =
    user.features?.aiUsageQuota === Settings.aiFeatures.unlimitedQuota

  // Check if the user has highest tier version of our AI features
  if (hasPremiumAiFeatures) {
    return true
  }

  // Check if the user has Unlimited AI quota via Writefull
  const { isPremium: hasUnlimitedAiViaWritefull } =
    await UserGetter.promises.getWritefullData(user._id)
  if (hasUnlimitedAiViaWritefull) {
    return true
  }
  return false
}

// Determines if user is able to enable AI assist
// based on their permissions and settings
// It does NOT determine if the user has AI Assist enabled
/**
 * @param {any} user
 */
async function _canUseAIAssist(user) {
  // Check if the assistant has been manually disabled by the user
  // post https://github.com/overleaf/internal/pull/31273 we can rely on user.aiFeatures being populated
  if (user.aiFeatures?.enabled === false) {
    return false
  }

  // Check if the user can use AI features (policy check)
  return await PermissionsManager.promises.checkUserPermissions(user, [
    'use-ai',
  ])
}

export default {
  projectListPage: expressify(projectListPage),
  getProjectsJson: expressify(getProjectsJson),
  getTrashPageTabCounts,
}
