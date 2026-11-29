import { defineMiddleware } from 'astro:middleware';
import { verifySessionToken, COOKIE_NAME } from './lib/auth';

const ALLOWED_BOTS = /googlebot|bingbot|slurp|duckduckbot|baiduspider|yandexbot|facebot|twitterbot|linkedinbot|whatsapp|telegrambot/i;
const BLOCKED_SCRAPERS = /python-requests|python-urllib|scrapy|curl\/|wget\/|httpie|go-http-client|axios\/|node-fetch|puppeteer|playwright|headlesschrome|phantomjs/i;

const RATE_LIMIT_WINDOW_MS = 60 * 1000; // 1 minute
const RATE_LIMIT_MAX = 45; // max 45 requests/min per IP
const ipRequests = new Map<string, { count: number; resetAt: number }>();

export const onRequest = defineMiddleware(async (context, next) => {
  const { pathname } = context.url;
  const userAgent = context.request.headers.get('user-agent') || '';

  // Anti-scraping & rate limiting on public content routes (keep Googlebot & verified bots allowed)
  const isContentRoute = pathname.startsWith('/article') || pathname.startsWith('/projects');
  if (isContentRoute && !ALLOWED_BOTS.test(userAgent)) {
    if (!userAgent || BLOCKED_SCRAPERS.test(userAgent)) {
      return new Response('Forbidden: Automated scraping is not allowed.', { status: 403 });
    }

    const clientIp =
      context.request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      context.request.headers.get('x-real-ip') ||
      'unknown';
    const now = Date.now();
    const record = ipRequests.get(clientIp);

    if (!record || now >= record.resetAt) {
      ipRequests.set(clientIp, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    } else {
      record.count += 1;
      if (record.count > RATE_LIMIT_MAX) {
        const retryAfter = Math.ceil((record.resetAt - now) / 1000);
        return new Response('Too Many Requests', {
          status: 429,
          headers: { 'Retry-After': String(retryAfter) },
        });
      }
    }
  }

  // Only protect admin routes and admin APIs
  const isAdminRoute = pathname.startsWith('/admin');
  const isAdminApi = pathname.startsWith('/api/admin');

  // Allow login page and login API without auth
  const isLoginPage = pathname === '/admin/login';
  const isLoginApi = pathname === '/api/admin/auth/login';

  if ((isAdminRoute && !isLoginPage) || (isAdminApi && !isLoginApi)) {
    const sessionCookie = context.cookies.get(COOKIE_NAME);
    const token = sessionCookie?.value;

    if (!token) {
      if (isAdminApi) {
        return new Response(JSON.stringify({ error: 'Unauthorized: Session missing' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return context.redirect('/admin/login');
    }

    const payload = await verifySessionToken(token);
    if (!payload) {
      context.cookies.delete(COOKIE_NAME, { path: '/' });
      if (isAdminApi) {
        return new Response(JSON.stringify({ error: 'Unauthorized: Session invalid or expired' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return context.redirect('/admin/login');
    }

    // Attach admin info to Astro locals
    context.locals.admin = payload;
  }

  // If already logged in and visiting /admin/login, redirect to /admin
  if (isLoginPage) {
    const sessionCookie = context.cookies.get(COOKIE_NAME);
    if (sessionCookie?.value) {
      const payload = await verifySessionToken(sessionCookie.value);
      if (payload) {
        return context.redirect('/admin');
      }
    }
  }

  return next();
});

