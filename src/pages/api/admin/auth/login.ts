import type { APIRoute } from 'astro';
import { z } from 'zod';
import { db } from '../../../../db';
import { users } from '../../../../db/schema';
import { eq } from 'drizzle-orm';
import { verifyPassword, createSessionToken, COOKIE_NAME } from '../../../../lib/auth';

const loginSchema = z.object({
  email: z.string().email('Format email tidak valid'),
  password: z.string().min(1, 'Password wajib diisi'),
});

// Simple in-memory rate limiter (per IP, max 5 failed attempts per 15 minutes)
const MAX_ATTEMPTS = 5;
const WINDOW_MS = 15 * 60 * 1000;
const loginAttempts = new Map<string, { count: number; resetAt: number }>();

function getClientIp(request: Request): string {
  return (
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip') ||
    'unknown'
  );
}

export const POST: APIRoute = async ({ request, cookies }) => {
  try {
    const clientIp = getClientIp(request);
    const now = Date.now();
    const record = loginAttempts.get(clientIp);

    if (record && now < record.resetAt && record.count >= MAX_ATTEMPTS) {
      const retryAfterSec = Math.ceil((record.resetAt - now) / 1000);
      return new Response(
        JSON.stringify({ error: 'Terlalu banyak percobaan login. Silakan coba lagi nanti.' }),
        {
          status: 429,
          headers: {
            'Content-Type': 'application/json',
            'Retry-After': String(retryAfterSec),
          },
        }
      );
    }

    const body = await request.json();
    const parsed = loginSchema.safeParse(body);

    if (!parsed.success) {
      return new Response(JSON.stringify({ error: 'Email dan password wajib diisi dengan format yang valid' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const { email, password } = parsed.data;

    const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1);

    const recordFailedAttempt = () => {
      const current = loginAttempts.get(clientIp);
      if (!current || now >= current.resetAt) {
        loginAttempts.set(clientIp, { count: 1, resetAt: now + WINDOW_MS });
      } else {
        current.count += 1;
      }
    };

    if (!user) {
      recordFailedAttempt();
      return new Response(JSON.stringify({ error: 'Kredensial tidak valid' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const isMatch = await verifyPassword(password, user.passwordHash);
    if (!isMatch) {
      recordFailedAttempt();
      return new Response(JSON.stringify({ error: 'Kredensial tidak valid' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Reset attempts on successful login
    loginAttempts.delete(clientIp);

    const token = await createSessionToken({
      userId: user.id,
      email: user.email,
      name: user.name,
    });

    cookies.set(COOKIE_NAME, token, {
      path: '/',
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 60 * 60 * 24 * 7, // 7 days
    });

    return new Response(
      JSON.stringify({
        success: true,
        user: { id: user.id, name: user.name, email: user.email },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  } catch (err) {
    console.error('Login error:', err);
    return new Response(JSON.stringify({ error: 'Terjadi kesalahan sistem' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
};

