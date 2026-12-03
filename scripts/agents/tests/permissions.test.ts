import { describe, it, expect, vi } from 'vitest';
import type { Octokit } from '@octokit/rest';
import { writerCheck } from '../src/github/permissions.js';

function octokitWith(permissions: Record<string, string>) {
  const get = vi.fn(async ({ username }: { username: string }) => {
    if (!(username in permissions)) throw new Error('Not Found');
    return { data: { permission: permissions[username] } };
  });
  return { octokit: { repos: { getCollaboratorPermissionLevel: get } } as unknown as Octokit, get };
}

describe('writerCheck', () => {
  it.each([
    ['admin', true],
    ['maintain', true],
    ['write', true],
    ['triage', false],
    ['read', false],
  ])('%s -> %s', async (permission, expected) => {
    const { octokit } = octokitWith({ someone: permission });
    expect(await writerCheck(octokit, 'o', 'r')('someone')).toBe(expected);
  });

  it("says no for a login that isn't a collaborator", async () => {
    const { octokit } = octokitWith({});
    expect(await writerCheck(octokit, 'o', 'r')('stranger')).toBe(false);
  });

  it('asks GitHub once per login', async () => {
    const { octokit, get } = octokitWith({ someone: 'write' });
    const isWriter = writerCheck(octokit, 'o', 'r');
    await isWriter('someone');
    await isWriter('someone');
    expect(get).toHaveBeenCalledTimes(1);
  });
});
