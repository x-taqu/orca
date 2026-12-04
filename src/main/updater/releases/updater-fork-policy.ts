/** Fork builds ship from their own repository, so upstream Orca's releases must never replace one.
 *  Every path that could check for, download, install or restart for an upstream release reads this
 *  one policy: the upstream feed here is not this build's. */
export const FORK_DISABLES_UPSTREAM_UPDATES = true
