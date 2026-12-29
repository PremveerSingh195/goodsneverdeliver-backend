import { env } from '../../config/env.js';
import type { AuthenticatedSession, AuthenticatedUser } from '../../types/express.js';
import type { AuthProvidersView, AuthSessionView } from './auth.types.js';

export class AuthService {
  getSessionView(user?: AuthenticatedUser, session?: AuthenticatedSession): AuthSessionView {
    if (!user || !session) {
      return {
        authenticated: false,
        user: null,
        session: null,
      };
    }

    return {
      authenticated: true,
      user,
      session: {
        id: session.id,
        expiresAt: session.expiresAt,
      },
    };
  }

  getEnabledProviders(): AuthProvidersView {
    return {
      emailPassword: true,
      google: env.GOOGLE_OAUTH_ENABLED,
      emailEnabled: env.RESEND_ENABLED,
      betterAuthBasePath: '/api/auth',
    };
  }
}

export const authService = new AuthService();
