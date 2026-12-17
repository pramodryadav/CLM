import type { Role } from '../lib/permissions';

declare global {
  namespace Express {
    interface Request {
      user?: { id: number; email: string; name: string; role: Role };
    }
  }
}

export {};
