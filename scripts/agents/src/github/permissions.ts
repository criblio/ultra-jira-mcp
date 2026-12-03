import type { Octokit } from '@octokit/rest';

/**
 * Repository permissions that count as a maintainer. Triage can apply
 * labels too, so it doesn't count: every agent gate keys on write access.
 */
export const WRITE_PERMISSIONS: ReadonlySet<string> = new Set(['admin', 'maintain', 'write']);

/**
 * Whether a login has write access, cached for one run. Anything that
 * fails, such as a login that isn't a collaborator, counts as no.
 */
export function writerCheck(octokit: Octokit, owner: string, repo: string): (login: string) => Promise<boolean> {
  const cache = new Map<string, Promise<boolean>>();
  return (login) => {
    if (!cache.has(login)) {
      cache.set(
        login,
        octokit.repos
          .getCollaboratorPermissionLevel({ owner, repo, username: login })
          .then(({ data }) => WRITE_PERMISSIONS.has(data.permission))
          .catch(() => false)
      );
    }
    return cache.get(login)!;
  };
}
