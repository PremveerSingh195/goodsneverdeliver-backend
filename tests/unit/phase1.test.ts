import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { fromMinorUnits, roundCurrency, toMinorUnits } from '../../src/utils/money.js';
import { slugify } from '../../src/utils/slug.js';

describe('Phase 1 Foundation', () => {
  it('returns healthy status from GET /api/v1/health with request correlation ID', async () => {
    const app = createApp();
    const res = await request(app).get('/api/v1/health');

    expect(res.status).toBe(200);
    expect(res.headers['x-request-id']).toBeDefined();
    expect(res.body.success).toBe(true);
    expect(res.body.data.status).toBe('ok');
  });

  it('returns standardized 404 JSON for unknown routes', async () => {
    const app = createApp();
    const res = await request(app).get('/api/v1/does-not-exist');

    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({
      success: false,
      errors: [],
    });
  });

  it('computes monetary values safely in integer minor units', () => {
    expect(toMinorUnits('199.99')).toBe(19999);
    expect(fromMinorUnits(19999)).toBe(199.99);
    expect(roundCurrency(0.1 + 0.2)).toBe(0.3);
  });

  it('slugifies product and category names cleanly', () => {
    expect(slugify("Men's Running Shoes (2026)")).toBe('mens-running-shoes-2026');
  });
});
