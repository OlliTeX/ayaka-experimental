import type { RequestInit, Response } from 'node-fetch'
import type {
  StripeLookupKeyVersion,
  LocalizedPlanPricing,
} from '../../../types/subscription/plan'
import type { ProjectStructureChanges } from '../Features/Project/types'

export type V1RequestOptions = Omit<RequestInit, 'method'> & {
  uri: string
  qs?: Record<string, string | undefined>
  expectJson?: boolean
  expectedStatusCodes?: number[]
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH'
}

export interface KnownHookSignatures {
  makeV1Request: (
    options: V1RequestOptions
  ) => Promise<{ body: unknown; response: Response }>

  /**
   * A project's file tree changed. Fired by ProjectStructureNotifier, which
   * every structural operation goes through.
   */
  projectStructureChanged: (change: {
    projectId: string
    changes: ProjectStructureChanges
  }) => Promise<void>

  /** A project was opened in the editor. */
  projectOpened: (projectId: string) => Promise<void>

  getLocalizedPlanPricing: (
    version: StripeLookupKeyVersion
  ) => Promise<LocalizedPlanPricing>
}

export type HookName = keyof KnownHookSignatures | string

export type HookParameters<K extends HookName> =
  K extends keyof KnownHookSignatures
    ? Parameters<KnownHookSignatures[K]>
    : any[]

export type HookReturnType<K extends HookName> =
  K extends keyof KnownHookSignatures
    ? Awaited<ReturnType<KnownHookSignatures[K]>>
    : any
