const KEPT_AFTER_EXPIRY_MS = 30 * 24 * 60 * 60 * 1000

/**
 * Explore leaves out what expired more than 30 days ago (issue #130). Only Explore: the Dashboard needs the same
 * opportunities to find and value what a wallet still holds.
 */
export function isListedInExplore({ expiry }: { expiry?: Date }, now = new Date()): boolean {
  return !expiry || now.getTime() - expiry.getTime() <= KEPT_AFTER_EXPIRY_MS
}
