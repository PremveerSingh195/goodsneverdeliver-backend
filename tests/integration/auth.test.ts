import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { ROLES } from '../../src/constants/index.js';
import { type AuthEmailJob, registerAuthEmailHandler } from '../../src/lib/email-dispatcher.js';
import { prisma } from '../../src/lib/prisma.js';
import { resetDatabase } from '../helpers/db.js';

describe('Phase 3 Authentication & Security', () => {
  const app = createApp();
  const capturedEmails: AuthEmailJob[] = [];

  beforeEach(async () => {
    capturedEmails.length = 0;
    registerAuthEmailHandler(async (job) => {
      capturedEmails.push(job);
    });
    await resetDatabase();
  });

  afterAll(async () => {
    await resetDatabase();
  });

  it('registers a customer, blocks role escalation, requires email verification, then signs in', async () => {
    const signUpRes = await request(app).post('/api/auth/sign-up/email').send({
      name: 'Priya Verma',
      email: 'priya@example.com',
      password: 'Password@123',
      role: 'ADMIN', // Attempted mass-assignment privilege escalation
    });

    expect(signUpRes.status).toBe(200);
    expect(signUpRes.body.user).toBeDefined();
    expect(signUpRes.body.user.email).toBe('priya@example.com');
    expect(signUpRes.body.user.role).toBe(ROLES.CUSTOMER);

    const dbUser = await prisma.user.findUniqueOrThrow({
      where: { email: 'priya@example.com' },
    });
    expect(dbUser.role).toBe('CUSTOMER');
    expect(dbUser.emailVerified).toBe(false);

    // Captures welcome + verification email dispatch
    const verificationEmail = capturedEmails.find((e) => e.type === 'verification');
    const welcomeEmail = capturedEmails.find((e) => e.type === 'welcome');
    expect(welcomeEmail).toBeDefined();
    expect(verificationEmail).toBeDefined();

    // Sign-in should fail before email verification
    const unverifiedLogin = await request(app).post('/api/auth/sign-in/email').send({
      email: 'priya@example.com',
      password: 'Password@123',
    });
    expect(unverifiedLogin.status).toBe(403);

    // Verify email using token emitted to callback
    if (verificationEmail?.type !== 'verification') {
      throw new Error('Verification email not captured');
    }
    const verifyRes = await request(app)
      .get('/api/auth/verify-email')
      .query({ token: verificationEmail.token });
    expect(verifyRes.status).toBe(200);

    // Now sign-in succeeds and issues session cookie
    const agent = request.agent(app);
    const loginRes = await agent.post('/api/auth/sign-in/email').send({
      email: 'priya@example.com',
      password: 'Password@123',
    });
    expect(loginRes.status).toBe(200);
    expect(loginRes.headers['set-cookie']).toBeDefined();

    // Verify /api/v1/auth/session returns active user
    const sessionRes = await agent.get('/api/v1/auth/session');
    expect(sessionRes.status).toBe(200);
    expect(sessionRes.body.data.authenticated).toBe(true);
    expect(sessionRes.body.data.user.email).toBe('priya@example.com');
    expect(sessionRes.body.data.user.role).toBe('CUSTOMER');

    // Sign out clears session
    const signOutRes = await agent
      .post('/api/auth/sign-out')
      .set('Origin', 'http://localhost:3000');
    expect(signOutRes.status).toBe(200);

    const postSignOutSession = await agent.get('/api/v1/auth/session');
    expect(postSignOutSession.status).toBe(200);
    expect(postSignOutSession.body.data.authenticated).toBe(false);
  });

  it('supports forgot password and password reset flow', async () => {
    const signUpRes = await request(app).post('/api/auth/sign-up/email').send({
      name: 'Reset User',
      email: 'reset@example.com',
      password: 'OldPassword@123',
    });
    expect(signUpRes.status).toBe(200);

    const verificationEmail = capturedEmails.find((e) => e.type === 'verification');
    if (verificationEmail?.type === 'verification') {
      await request(app).get('/api/auth/verify-email').query({ token: verificationEmail.token });
    }

    // Establish an active session before resetting the password
    const agent = request.agent(app);
    const initialLogin = await agent.post('/api/auth/sign-in/email').send({
      email: 'reset@example.com',
      password: 'OldPassword@123',
    });
    expect(initialLogin.status).toBe(200);

    const activeBeforeReset = await agent.get('/api/auth/get-session');
    expect(activeBeforeReset.status).toBe(200);
    expect(activeBeforeReset.body?.user?.email).toBe('reset@example.com');

    const forgotRes = await request(app).post('/api/auth/request-password-reset').send({
      email: 'reset@example.com',
      redirectTo: 'http://localhost:3000/reset-password',
    });
    expect(forgotRes.status).toBe(200);

    const resetEmail = capturedEmails.find((e) => e.type === 'password-reset');
    expect(resetEmail).toBeDefined();
    if (resetEmail?.type !== 'password-reset') {
      throw new Error('Password reset email not captured');
    }

    const resetRes = await request(app).post('/api/auth/reset-password').send({
      token: resetEmail.token,
      newPassword: 'NewPassword@456',
    });
    expect(resetRes.status).toBe(200);

    // Existing sessions must be revoked after password reset
    const sessionAfterReset = await agent.get('/api/auth/get-session');
    expect(sessionAfterReset.status).toBe(200);
    expect(sessionAfterReset.body).toBeNull();

    const oldLogin = await request(app).post('/api/auth/sign-in/email').send({
      email: 'reset@example.com',
      password: 'OldPassword@123',
    });
    expect(oldLogin.status).toBe(401);

    const newLogin = await request(app).post('/api/auth/sign-in/email').send({
      email: 'reset@example.com',
      password: 'NewPassword@456',
    });
    expect(newLogin.status).toBe(200);
  });

  it('exposes enabled auth providers', async () => {
    const res = await request(app).get('/api/v1/auth/providers');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      emailPassword: true,
      google: true,
      emailEnabled: true,
      betterAuthBasePath: '/api/auth',
    });
  });
});
