import { prismaAdapter } from '@better-auth/prisma-adapter';
import { betterAuth } from 'better-auth';
import { env } from '../config/env.js';
import { ROLES } from '../constants/index.js';
import { dispatchAuthEmail } from './email-dispatcher.js';
import { createModuleLogger } from './logger.js';
import { prisma } from './prisma.js';

const log = createModuleLogger('auth');

export const auth = betterAuth({
  appName: env.APP_NAME,
  baseURL: env.BETTER_AUTH_URL,
  secret: env.BETTER_AUTH_SECRET,
  trustedOrigins: env.ALLOWED_ORIGINS,

  database: prismaAdapter(prisma, {
    provider: 'postgresql',
    transaction: true,
  }),

  user: {
    additionalFields: {
      role: {
        type: 'string',
        required: false,
        defaultValue: ROLES.CUSTOMER,
        input: false, // Prevents mass-assignment of ADMIN role during public signup
      },
      phone: {
        type: 'string',
        required: false,
        input: true,
      },
      isActive: {
        type: 'boolean',
        required: false,
        defaultValue: true,
        input: false,
      },
    },
  },

  emailAndPassword: {
    enabled: true,
    requireEmailVerification: true,
    minPasswordLength: 8,
    maxPasswordLength: 128,
    resetPasswordTokenExpiresIn: 60 * 60, // 1 hour
    revokeSessionsOnPasswordReset: true,
    sendResetPassword: async ({ user, url, token }) => {
      try {
        await dispatchAuthEmail({
          type: 'password-reset',
          to: user.email,
          name: user.name,
          url,
          token,
        });
        log.info({ userId: user.id }, 'Password reset email dispatched');
      } catch (err) {
        log.error({ userId: user.id, err }, 'Failed to dispatch password reset email');
      }
    },
  },

  emailVerification: {
    sendOnSignUp: true,
    autoSignInAfterVerification: true,
    expiresIn: 60 * 60 * 24, // 24 hours
    sendVerificationEmail: async ({ user, url, token }) => {
      try {
        await dispatchAuthEmail({
          type: 'verification',
          to: user.email,
          name: user.name,
          url,
          token,
        });
        log.info({ userId: user.id }, 'Verification email dispatched');
      } catch (err) {
        log.error({ userId: user.id, err }, 'Failed to dispatch verification email');
      }
    },
  },

  ...(env.GOOGLE_OAUTH_ENABLED
    ? {
        socialProviders: {
          google: {
            clientId: env.GOOGLE_CLIENT_ID!,
            clientSecret: env.GOOGLE_CLIENT_SECRET!,
            prompt: 'select_account' as const,
          },
        },
      }
    : {}),

  account: {
    accountLinking: {
      enabled: true,
      trustedProviders: ['google', 'email-password'],
      allowDifferentEmails: false,
    },
  },

  session: {
    expiresIn: 60 * 60 * 24 * 7, // 7 days
    updateAge: 60 * 60 * 24, // Refresh expiration daily on active requests
  },

  advanced: {
    useSecureCookies: env.IS_PRODUCTION,
    crossSubDomainCookies: env.COOKIE_DOMAIN
      ? {
          enabled: true,
          domain: env.COOKIE_DOMAIN,
        }
      : {
          enabled: false,
        },
    defaultCookieAttributes: {
      httpOnly: true,
      sameSite: env.IS_PRODUCTION ? 'none' : 'lax',
      secure: env.IS_PRODUCTION,
    },
  },

  databaseHooks: {
    user: {
      create: {
        after: async (user) => {
          log.info({ userId: user.id, role: user.role }, 'New user account created');
          try {
            await dispatchAuthEmail({
              type: 'welcome',
              to: user.email,
              name: user.name,
              userId: user.id,
            });
          } catch (err) {
            log.warn({ userId: user.id, err }, 'Failed to queue welcome email');
          }
        },
      },
    },
    session: {
      create: {
        after: async (session) => {
          log.info({ userId: session.userId, sessionId: session.id }, 'User session established');
        },
      },
    },
  },
});

export type BetterAuthInstance = typeof auth;
