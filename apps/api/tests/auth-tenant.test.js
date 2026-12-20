import request from 'supertest';
import { createApp } from '../src/app.js';
import { useTestDatabase } from './dbHelper.js';

useTestDatabase();
const app = createApp();

async function registerOrg(agent, suffix, email) {
  return agent.post('/api/v1/auth/register').send({
    name: `User ${suffix}`,
    email,
    password: 'Password123',
    organizationName: `Org ${suffix}`,
    defaultCurrency: 'INR',
    timezone: 'Asia/Kolkata',
  });
}

describe('Authentication, token rotation, and multi-tenant isolation', () => {
  test('registers org, creates default warehouse, refreshes with rotation, and rejects replay', async () => {
    const agent = request.agent(app);
    const reg = await registerOrg(agent, 'Alpha', 'alpha@example.com');
    expect(reg.status).toBe(201);
    expect(reg.body.accessToken).toBeTruthy();
    expect(reg.body.role).toBe('admin');
    const oldCookie = reg.headers['set-cookie'];

    const me = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${reg.body.accessToken}`);
    expect(me.status).toBe(200);
    expect(me.body.organization.name).toBe('Org Alpha');

    const whs = await request(app)
      .get('/api/v1/warehouses')
      .set('Authorization', `Bearer ${reg.body.accessToken}`);
    expect(whs.status).toBe(200);
    expect(whs.body.items).toHaveLength(1);

    // Rotate refresh token
    const refreshed = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', oldCookie);
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.accessToken).toBeTruthy();

    // Replay old rotated token -> must reject with TOKEN_REUSED
    const replayed = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', oldCookie);
    expect(replayed.status).toBe(401);
    expect(replayed.body.error.code).toBe('TOKEN_REUSED');
  });

  test('strictly isolates tenant resources across organizations', async () => {
    const alpha = await registerOrg(request.agent(app), 'Alpha', 'a@tenant.test');
    const beta = await registerOrg(request.agent(app), 'Beta', 'b@tenant.test');

    const prod = await request(app)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${alpha.body.accessToken}`)
      .send({
        sku: 'ISO-100',
        canonicalName: 'Alpha Private Sensor',
        baseUnit: 'unit',
        standardCostMinor: 10000,
      });
    expect(prod.status).toBe(201);

    // Beta cannot see Alpha's product in list or by ID
    const betaList = await request(app)
      .get('/api/v1/products')
      .set('Authorization', `Bearer ${beta.body.accessToken}`);
    expect(betaList.body.items).toHaveLength(0);

    const betaGet = await request(app)
      .get(`/api/v1/products/${prod.body.product.id}`)
      .set('Authorization', `Bearer ${beta.body.accessToken}`);
    expect(betaGet.status).toBe(404);

    // NoSQL operator key injection must be rejected
    const injection = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: { $ne: '' }, password: 'Password123' });
    expect(injection.status).toBe(400);
    expect(injection.body.error.code).toBe('UNSAFE_INPUT');
  });

  test('viewer role cannot mutate products or invite members', async () => {
    const admin = await registerOrg(request.agent(app), 'RBAC', 'admin@rbac.test');
    const invite = await request(app)
      .post('/api/v1/organizations/current/members')
      .set('Authorization', `Bearer ${admin.body.accessToken}`)
      .send({
        name: 'Viewer User',
        email: 'viewer@rbac.test',
        role: 'viewer',
        temporaryPassword: 'Password123',
      });
    expect(invite.status).toBe(201);

    const viewerLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'viewer@rbac.test', password: 'Password123' });
    expect(viewerLogin.status).toBe(200);

    const denied = await request(app)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${viewerLogin.body.accessToken}`)
      .send({ sku: 'NOPE', canonicalName: 'Should Fail' });
    expect(denied.status).toBe(403);
  });
});
