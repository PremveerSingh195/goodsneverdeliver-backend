import type { AuthenticatedSession, AuthenticatedUser } from '../../types/express.js';

export interface AuthSessionView {
  authenticated: boolean;
  user: AuthenticatedUser | null;
  session: Pick<AuthenticatedSession, 'id' | 'expiresAt'> | null;
}

export interface AuthProvidersView {
  emailPassword: boolean;
  google: boolean;
  emailEnabled: boolean;
  betterAuthBasePath: string;
}
