import http from 'node:http';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../server.ts';
import {
  buildWhatsAppChecklistMessage,
  buildWhatsAppShareUrl,
  computeNextDueDateOnDone,
  filterDueTodayPlants,
  formatWhatsAppPhone,
  getLocalTodayYYYYMMDD,
  type SupabasePlantRow,
} from '../src/lib/supabase.ts';

describe('Supabase Real Plants Due Filtering, Done Date Math & WhatsApp Formatting', () => {
  const today = '2026-12-12';

  const realPlants: SupabasePlantRow[] = [
    {
      id: 'pl-1',
      user_id: 'user-1',
      name: 'Areca Palm',
      task_type: 'watering',
      frequency_days: 4,
      next_due_date: '2026-12-11', // overdue -> due
      completed_today: false,
    },
    {
      id: 'pl-2',
      user_id: 'user-1',
      name: 'Curry Leaf',
      task_type: 'fertilizing',
      frequency_days: 14,
      next_due_date: '2026-12-12', // due today
      completed_today: false,
    },
    {
      id: 'pl-3',
      user_id: 'user-1',
      name: 'Snake Plant',
      task_type: 'watering',
      frequency_days: 14,
      next_due_date: '2026-12-12',
      completed_today: true, // already marked completed today -> excluded
    },
    {
      id: 'pl-4',
      user_id: 'user-1',
      name: 'Jade Plant',
      task_type: 'pruning',
      frequency_days: 30,
      next_due_date: '2026-12-18', // future -> excluded
      completed_today: false,
    },
  ];

  it('filters strictly for next_due_date <= today and completed_today === false', () => {
    const due = filterDueTodayPlants(realPlants, today);
    expect(due.map((p) => p.id)).toEqual(['pl-1', 'pl-2']);
  });

  it('computes next_due_date by adding frequency_days to today in YYYY-MM-DD format', () => {
    expect(computeNextDueDateOnDone(4, '2026-12-12')).toBe('2026-12-16');
    expect(computeNextDueDateOnDone(30, '2026-12-12')).toBe('2027-01-11');
    expect(computeNextDueDateOnDone(0, '2026-12-12')).toBe('2026-12-13'); // minimum 1 day
  });

  it('formats local YYYY-MM-DD consistently', () => {
    const sample = new Date(2026, 11, 12, 23, 55, 0);
    expect(getLocalTodayYYYYMMDD(sample)).toBe('2026-12-12');
  });

  it('builds a clean WhatsApp checklist and wa.me URL only for real due tasks', () => {
    const due = filterDueTodayPlants(realPlants, today);
    const message = buildWhatsAppChecklistMessage('Ananya', due, today);
    expect(message).toContain('Hi Ananya');
    expect(message).toContain('- [ ] Areca Palm (Watering)');
    expect(message).toContain('- [ ] Curry Leaf (Fertilizing)');
    expect(message).not.toContain('Snake Plant');
    expect(message).not.toContain('Jade Plant');

    expect(formatWhatsAppPhone('+91 98765-43210')).toBe('919876543210');
    expect(formatWhatsAppPhone('12345')).toBe('');

    const url = buildWhatsAppShareUrl('+91 98765-43210', message);
    expect(url).toBe(`https://wa.me/919876543210?text=${encodeURIComponent(message)}`);
    expect(buildWhatsAppShareUrl('+91 98765-43210', '')).toBeNull();
    expect(buildWhatsAppShareUrl('123', message)).toBeNull();
  });

  it('authenticates Express routes using verified Supabase Bearer tokens', async () => {
    const origEnv = { ...process.env };
    const origFetch = globalThis.fetch;

    process.env.NODE_ENV = 'test';
    process.env.SUPABASE_URL = 'https://example-proj.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'anon-test-key';

    globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/auth/v1/user')) {
        const headers = (input instanceof Request ? Object.fromEntries(input.headers.entries()) : {}) as Record<string, string>;
        void headers;
        return new Response(
          JSON.stringify({
            id: 'supa-uid-123',
            email: 'keeper@example.com',
            email_confirmed_at: '2026-12-01T00:00:00Z',
          }),
          { status: 200 },
        );
      }
      return origFetch(input);
    }) as typeof fetch;

    const app = createApp();
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      // Missing Bearer -> 401
      const unauthResp = await origFetch(`${baseUrl}/api/planner/cron-status`);
      expect(unauthResp.status).toBe(401);

      // Valid Supabase token -> 200
      const authResp = await origFetch(`${baseUrl}/api/planner/cron-status`, {
        headers: { Authorization: 'Bearer header.eyJpYXQiOjE3NjAwMDAwMDB9.sig' },
      });
      expect(authResp.status).toBe(200);
    } finally {
      globalThis.fetch = origFetch;
      process.env = origEnv;
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
