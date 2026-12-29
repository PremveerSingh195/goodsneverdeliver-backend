import type { UserRole } from '../constants/index.js';

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  emailVerified: boolean;
  image: string | null;
  role: UserRole;
  isActive: boolean;
}

export interface AuthenticatedSession {
  id: string;
  userId: string;
  token: string;
  expiresAt: Date;
}

export interface ValidatedRequestData {
  body?: unknown;
  query?: unknown;
  params?: unknown;
}

declare global {
  namespace Express {
    interface Request {
      id?: string;
      rawBody?: Buffer;
      user?: AuthenticatedUser;
      authSession?: AuthenticatedSession;
      validated?: ValidatedRequestData;
    }
  }
}

export {};
