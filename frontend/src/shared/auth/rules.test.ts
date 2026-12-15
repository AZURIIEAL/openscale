import { describe, expect, it } from 'vitest';
import {
  ssoErrorMessage,
  ssoStartUrl,
  allowed,
  apiErrorMessage,
  assignableRoles,
  canChangeMember,
  inviteUrl,
  passwordProblem,
  resetUrl,
  roleLabel,
} from './rules';

describe('allowed', () => {
  it('ranks roles owner > admin > editor > viewer', () => {
    expect(allowed('viewer', 'read')).toBe(true);
    expect(allowed('viewer', 'write')).toBe(false);
    expect(allowed('editor', 'write')).toBe(true);
    expect(allowed('editor', 'create_project')).toBe(true);
    expect(allowed('editor', 'admin_project')).toBe(false);
    expect(allowed('admin', 'manage_members')).toBe(true);
    expect(allowed('admin', 'manage_org')).toBe(false);
    expect(allowed('owner', 'manage_org')).toBe(true);
  });

  it('allows nothing without a role', () => {
    expect(allowed(undefined, 'read')).toBe(false);
  });
});

describe('canChangeMember', () => {
  it('lets owners manage anyone', () => {
    expect(canChangeMember('owner', 'owner', 'viewer')).toBe(true);
  });
  it('keeps admins away from owners', () => {
    expect(canChangeMember('admin', 'owner', 'admin')).toBe(false);
    expect(canChangeMember('admin', 'editor', 'owner')).toBe(false);
    expect(canChangeMember('admin', 'editor', 'admin')).toBe(true);
  });
  it('refuses editors and viewers', () => {
    expect(canChangeMember('editor', 'viewer', 'viewer')).toBe(false);
  });
});

describe('assignableRoles', () => {
  it('lists the roles an actor may grant, highest first', () => {
    expect(assignableRoles('owner')).toEqual(['owner', 'admin', 'editor', 'viewer']);
    expect(assignableRoles('admin')).toEqual(['admin', 'editor', 'viewer']);
    expect(assignableRoles('editor')).toEqual([]);
  });
});

describe('passwordProblem', () => {
  it('mirrors the server policy', () => {
    expect(passwordProblem('')).toMatch(/at least 10/);
    expect(passwordProblem('short')).toMatch(/at least 10/);
    expect(passwordProblem('1234567890')).toMatch(/digits/);
    expect(passwordProblem('a'.repeat(257))).toMatch(/at most 256/);
    expect(passwordProblem('long enough pass')).toBe('');
  });
});

describe('links', () => {
  it('builds invitation and reset links on the page origin', () => {
    expect(inviteUrl('https://data.acme.com', 'osl_abc')).toBe('https://data.acme.com/invite/osl_abc');
    expect(resetUrl('http://localhost:5173', 'osl_x/y')).toBe('http://localhost:5173/reset-password/osl_x%2Fy');
  });
});

describe('roleLabel', () => {
  it('capitalizes', () => {
    expect(roleLabel('admin')).toBe('Admin');
  });
});

describe('apiErrorMessage', () => {
  it('strips the method/path/status prefix the http client adds', () => {
    expect(apiErrorMessage(new Error('POST /api/auth/login failed: 401 email or password is incorrect'))).toBe(
      'email or password is incorrect',
    );
    expect(apiErrorMessage(new Error('plain'))).toBe('plain');
    expect(apiErrorMessage('x')).toBe('Something went wrong.');
  });
});

describe('single sign-on', () => {
  it('starts at the provider route, carrying where to come back to', () => {
    expect(ssoStartUrl('github', '/p/sales/home')).toBe('/api/auth/sso/github?next=%2Fp%2Fsales%2Fhome');
    expect(ssoStartUrl('google', '')).toBe('/api/auth/sso/google?next=%2F');
  });
  it('explains each way it can fail', () => {
    expect(ssoErrorMessage('no_account')).toMatch(/invit/i);
    expect(ssoErrorMessage('unverified')).toMatch(/verif/i);
    expect(ssoErrorMessage('cancelled')).toMatch(/cancel/i);
    expect(ssoErrorMessage('state')).toMatch(/try again/i);
    expect(ssoErrorMessage('whatever')).toMatch(/try again/i);
    expect(ssoErrorMessage(null)).toBe('');
  });
});
