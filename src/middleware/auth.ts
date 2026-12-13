import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { eq } from 'drizzle-orm';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import { profiles } from '../db/schema.ts';

export type UserRole = 'citizen' | 'relief_worker' | 'admin';

export interface ProfileRecord {
  id: number;
  uid: string;
  email: string;
  fullName: string;
  role: UserRole;
  assignedArea: string;
  preferredLanguage: string;
  isSuspended: boolean;
}

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
  profile?: ProfileRecord;
}

const BOOTSTRAP_ADMIN_EMAILS = new Set(['voidmsk48@gmail.com']);

export async function syncUserProfile(decoded: DecodedIdToken): Promise<ProfileRecord> {
  const email = (decoded.email ?? '').toLowerCase();
  const fullName = typeof decoded.name === 'string' ? decoded.name : email.split('@')[0] || 'User';
  const defaultRole: UserRole = BOOTSTRAP_ADMIN_EMAILS.has(email) ? 'admin' : 'citizen';

  try {
    const existing = await db
      .select()
      .from(profiles)
      .where(eq(profiles.uid, decoded.uid))
      .limit(1);

    if (existing.length > 0) {
      const row = existing[0];
      if (BOOTSTRAP_ADMIN_EMAILS.has(email) && row.role !== 'admin') {
        const updated = await db
          .update(profiles)
          .set({ role: 'admin', email, updatedAt: new Date() })
          .where(eq(profiles.id, row.id))
          .returning();
        const u = updated[0];
        return {
          id: u.id,
          uid: u.uid,
          email: u.email,
          fullName: u.fullName,
          role: u.role as UserRole,
          assignedArea: u.assignedArea,
          preferredLanguage: u.preferredLanguage,
          isSuspended: Boolean(u.isSuspended),
        };
      }
      return {
        id: row.id,
        uid: row.uid,
        email: row.email,
        fullName: row.fullName,
        role: row.role as UserRole,
        assignedArea: row.assignedArea,
        preferredLanguage: row.preferredLanguage,
        isSuspended: Boolean(row.isSuspended),
      };
    }

    const inserted = await db
      .insert(profiles)
      .values({
        uid: decoded.uid,
        email,
        fullName,
        role: defaultRole,
        assignedArea: 'All Areas',
        preferredLanguage: 'en',
      })
      .onConflictDoUpdate({
        target: profiles.uid,
        set: { email, updatedAt: new Date() },
      })
      .returning();

    const row = inserted[0];
    return {
      id: row.id,
      uid: row.uid,
      email: row.email,
      fullName: row.fullName,
      role: row.role as UserRole,
      assignedArea: row.assignedArea,
      preferredLanguage: row.preferredLanguage,
      isSuspended: Boolean(row.isSuspended),
    };
  } catch (error) {
    console.error('Database profile sync failed:', error);
    throw new Error('Unable to verify user profile at this time.', { cause: error });
  }
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Authentication token is empty.' });
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.user = decoded;
    req.profile = await syncUserProfile(decoded);
    if (req.profile.isSuspended) {
      res.status(403).json({
        error: 'This staff account has been suspended by an administrator. Contact governance support.',
      });
      return;
    }
    next();
  } catch (error) {
    console.error('Firebase token verification failed:', error);
    res.status(401).json({ error: 'Invalid or expired authentication session.' });
  }
};

export const optionalAuth = async (
  req: AuthRequest,
  _res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    next();
    return;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    next();
    return;
  }
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.user = decoded;
    const synced = await syncUserProfile(decoded);
    if (!synced.isSuspended) {
      req.profile = synced;
    }
  } catch (error) {
    console.warn('Optional auth token invalid, continuing as unauthenticated:', error);
  }
  next();
};

export const requireRole = (allowedRoles: UserRole[]) => {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.profile) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (req.profile.isSuspended) {
      res.status(403).json({
        error: 'This staff account has been suspended by an administrator. Contact governance support.',
      });
      return;
    }
    if (!allowedRoles.includes(req.profile.role)) {
      res.status(403).json({
        error: `Access denied. Required role: ${allowedRoles.join(' or ')}.`,
      });
      return;
    }
    next();
  };
};
