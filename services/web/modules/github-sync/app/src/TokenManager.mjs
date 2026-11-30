import logger from '@overleaf/logger'
import OError from '@overleaf/o-error'
import AccessTokenEncryptor from '@overleaf/access-token-encryptor'
import { User } from '../../../../app/src/models/User.mjs'
import { InvalidTokenError } from './GitSyncErrors.mjs'
import GitHubApiClient from './GitHubApiClient.mjs'

// encrypt / decrypt helpers
const accessTokenEncryptor = new AccessTokenEncryptor({
  cipherLabel: process.env.GITHUB_TOKEN_CIPHER_LABEL || "2026.3-v3",
  cipherPasswords: {
    [process.env.GITHUB_TOKEN_CIPHER_LABEL || "2026.3-v3"]: process.env.GITHUB_TOKEN_CIPHER_PASSWORD,
  },
})

async function encryptAccessToken(accessToken) {
  try {
    return await accessTokenEncryptor.promises.encryptJson(accessToken)
  } catch (err) {
    throw OError.tag('failed to encrypt token', err)
  }
}

async function decryptAccessToken(tokenEncrypted) {
  try {
    return await accessTokenEncryptor.promises.decryptToJson(tokenEncrypted)
  } catch (err) {
    throw new InvalidTokenError('failed to decrypt token', { status: 401 }, err)
  }
}

// ------------------------- exports -------------------------- //
async function getUserToken(userId) {
  const user = await User.findById(userId).select('+gitSync').lean()
  const encrypted = user?.gitSync?.github
  if (!encrypted) throw new InvalidTokenError('no user token', { userId, status: 400 })
  return await decryptAccessToken(encrypted)
}

async function saveUserToken(userId, accessToken) {
  const tokenEncrypted = await encryptAccessToken(accessToken)
  const previous = await User.findOne({ _id: userId }).select('+gitSync').lean()
  const result = await User.updateOne(
    { _id: userId },
    { $set: { 'gitSync.github': tokenEncrypted } }
  )
  if (result.matchedCount !== 1) {
    throw new InvalidTokenError('user not found', { userId, status: 404 })
  }
  // linking again (e.g. another account) replaces the token: revoke the old
  // one, fire-and-forget like removeUserToken
  if (previous?.gitSync?.github) {
    decryptAccessToken(previous.gitSync.github)
      .then(token => GitHubApiClient.revokeToken(token))
      .catch(err => {
        logger.warn({ err, userId }, 'failed to revoke replaced user token')
      })
  }
}

// Try to revoke user's token, then remove it
async function removeUserToken(userId) {
  let token
  try {
    token = await getUserToken(userId)
  } catch (err) {
    logger.warn({ err, userId }, 'failed to get user token')
  }
  // fire-and-forget, but still handle errors
  if (token) {
    GitHubApiClient.revokeToken(token).catch(err => {
      logger.warn({ err, userId }, 'failed to revoke user token')
    })
  }
  await User.updateOne({ _id: userId }, { $unset: { 'gitSync.github': '' } })
  return
}

export default {
  saveUserToken,
  getUserToken,
  removeUserToken
}
