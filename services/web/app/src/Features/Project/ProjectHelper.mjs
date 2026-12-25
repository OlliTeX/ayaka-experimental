import mongodb from 'mongodb-legacy'

import _ from 'lodash'
import Settings from '@overleaf/settings'
import OError from '@overleaf/o-error'
import SplitTestHandler from '../SplitTests/SplitTestHandler.mjs'

const { ObjectId } = mongodb

/**
 * @import { MongoProject } from "./types"
 * @import { SplitTestUser } from "../SplitTests/SplitTestUserGetter.mts"
 */

const ENGINE_TO_COMPILER_MAP = {
  latex_dvipdf: 'latex',
  pdflatex: 'pdflatex',
  xelatex: 'xelatex',
  lualatex: 'lualatex',
}

export default {
  compilerFromV1Engine,
  isArchived,
  isTrashed,
  isWorkspaceTrashed,
  isArchivedOrTrashed,
  isTrackChangesEnabledForUser,
  getAllowedImagesForUser,
  getAllowedImagesForMongoUser,
  getCheckpointImageNames,
  ensureNameIsUnique,
}

function compilerFromV1Engine(engine) {
  return ENGINE_TO_COMPILER_MAP[engine]
}

/**
 @param {MongoProject} project
 @param {string} rawUserId
 * @returns {boolean}
 */
function isArchived(project, rawUserId) {
  const userId = new ObjectId(rawUserId)

  return (project.archived || []).some(id => id.equals(userId))
}

/**
 * @param {MongoProject} project
 * @param {string} rawUserId
 * @returns {boolean}
 */
function isTrashed(project, rawUserId) {
  const userId = new ObjectId(rawUserId)

  return (project.trashed || []).some(id => id.equals(userId))
}

/**
 * Whether the project was trashed for the whole workspace it belongs to.
 * Unlike `trashed` this is not per-user: it trashes the project for every
 * member of the workspace, including those who join later. Collaborators
 * from outside the group are unaffected, so callers must check workspace
 * membership themselves.
 *
 * @param {MongoProject} project
 * @returns {boolean}
 */
function isWorkspaceTrashed(project) {
  return Boolean(project.workspace_ref && project.workspaceTrashed)
}

/**
 * @param {MongoProject} project
 * @param {string} userId
 * @returns {boolean}
 */
function isArchivedOrTrashed(project, userId) {
  return isArchived(project, userId) || isTrashed(project, userId)
}

/**
 * Whether track changes is enabled for the given user, from the project's
 * track_changes state: `true` means on for everyone (legacy format),
 * otherwise it is an object keyed by user id.
 *
 * @param {boolean | Record<string, boolean> | undefined} trackChangesState
 * @param {string | ObjectId | null} userId
 * @returns {boolean}
 */
function isTrackChangesEnabledForUser(trackChangesState, userId) {
  return (
    trackChangesState === true ||
    (userId != null && trackChangesState?.[userId.toString()] === true)
  )
}

/**
 * @param {string[]} nameList
 * @param {string} name
 * @param {string[]} suffixes
 * @param {number} maxLength
 * @returns string
 */
function ensureNameIsUnique(nameList, name, suffixes, maxLength) {
  // create a set of all project names
  if (suffixes == null) {
    suffixes = []
  }
  const allNames = new Set(nameList)
  const isUnique = x => !allNames.has(x)
  // check if the supplied name is already unique
  if (isUnique(name)) {
    return name
  }
  // the name already exists, try adding the user-supplied suffixes to generate a unique name
  for (const suffix of suffixes) {
    const candidateName = _addSuffixToProjectName(name, suffix, maxLength)
    if (isUnique(candidateName)) {
      return candidateName
    }
  }
  // if there are no (more) suffixes, use a numeric one
  const uniqueName = _addNumericSuffixToProjectName(name, allNames, maxLength)
  if (uniqueName != null) {
    return uniqueName
  } else {
    throw new OError('Failed to generate a unique name', { name })
  }
}

function _addSuffixToProjectName(name, suffix, maxLength) {
  // append the suffix and truncate the project title if needed
  if (suffix == null) {
    suffix = ''
  }
  const truncatedLength = maxLength - suffix.length
  return name.substr(0, truncatedLength) + suffix
}

/**
 * @param {string} name
 * @param {Set<string>} allProjectNames
 * @param {number} maxLength
 */
function _addNumericSuffixToProjectName(name, allProjectNames, maxLength) {
  const NUMERIC_SUFFIX_MATCH = / \((\d+)\)$/
  const suffixedName = function (basename, number) {
    const suffix = ` (${number})`
    return basename.substr(0, maxLength - suffix.length) + suffix
  }

  const match = name.match(NUMERIC_SUFFIX_MATCH)
  let basename = name
  let n = 1

  if (match != null) {
    basename = name.replace(NUMERIC_SUFFIX_MATCH, '')
    n = parseInt(match[1])
  }

  const prefixMatcher = new RegExp(`^${_.escapeRegExp(basename)} \\(\\d+\\)$`)

  const projectNamesWithSamePrefix = Array.from(allProjectNames).filter(name =>
    prefixMatcher.test(name)
  )
  const last = allProjectNames.size + n
  const nIsLikelyAYear = n > 1000 && projectNamesWithSamePrefix.length < n / 2
  if (nIsLikelyAYear) {
    basename = name
    n = 1
  }

  while (n <= last) {
    const candidate = suffixedName(basename, n)
    if (!allProjectNames.has(candidate)) {
      return candidate
    }
    n += 1
  }

  return null
}

async function _monthlyExperimentalImageAllowed(req, res) {
  return await SplitTestHandler.promises.featureFlagEnabled(
    req,
    res,
    'monthly-texlive'
  )
}

function _imageAllowed(
  image,
  alphaImagesAllowed,
  monthlyExperimentalImagesAllowed
) {
  if (image.alphaOnly && !alphaImagesAllowed) {
    return false
  }
  if (image.monthlyExperimental && !monthlyExperimentalImagesAllowed) {
    return false
  }
  return true
}

async function getAllowedImagesForUser(req, res, user) {
  return _allowedImages(
    Boolean(user?.alphaProgram),
    await _monthlyExperimentalImageAllowed(req, res)
  )
}

/**
 * As getAllowedImagesForUser, for a request without a session, such as one
 * made with an OAuth token.
 *
 * @param {SplitTestUser} user an already-fetched mongo user
 */
async function getAllowedImagesForMongoUser(user) {
  return _allowedImages(
    Boolean(user.alphaProgram),
    await SplitTestHandler.promises.featureFlagEnabledForMongoUser(
      user,
      'monthly-texlive'
    )
  )
}

function _allowedImages(alphaImagesAllowed, monthlyExperimentalImagesAllowed) {
  const images = Settings.allowedImageNames || []
  return images.map(image => {
    return {
      ...image,
      allowed: _imageAllowed(
        image,
        alphaImagesAllowed,
        monthlyExperimentalImagesAllowed
      ),
      rolling: image.monthlyExperimental,
    }
  })
}

// the bare image names of every image that has a checkpointing build, in the
// same form as the project's imageName on the frontend
function getCheckpointImageNames() {
  return (Settings.allowedImageNames || [])
    .filter(image => image.hasCheckpointing)
    .map(image => image.imageName)
}
