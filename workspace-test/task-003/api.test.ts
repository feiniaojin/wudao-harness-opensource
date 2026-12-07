import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp, resetUsers, users } from './api.js';

describe('GET /health', () => {
  it('returns 200 with {status:"ok"}', async () => {
    const app = createApp();
    const res = await request(app).get('/health');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });
});

describe('GET /users', () => {
  beforeEach(() => {
    resetUsers();
  });

  it('returns 200 and the three seeded users', async () => {
    const app = createApp();
    const res = await request(app).get('/users');

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body).toHaveLength(3);
    expect(res.body).toEqual([
      { id: 1, name: 'Alice', email: 'alice@example.com' },
      { id: 2, name: 'Bob', email: 'bob@example.com' },
      { id: 3, name: 'Carol', email: 'carol@example.com' },
    ]);
  });

  it('responds with JSON content-type', async () => {
    const app = createApp();
    const res = await request(app).get('/users');

    expect(res.headers['content-type']).toMatch(/application\/json/);
  });
});

describe('POST /users', () => {
  beforeEach(() => {
    resetUsers();
  });

  it('creates a user and returns 201 with the created user', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/users')
      .send({ name: 'Dave', email: 'dave@example.com' });

    expect(res.status).toBe(201);
    expect(res.body).toEqual({ id: 4, name: 'Dave', email: 'dave@example.com' });
    expect(res.headers['content-type']).toMatch(/application\/json/);
  });

  it('persists the new user in memory', async () => {
    const app = createApp();
    await request(app).post('/users').send({ name: 'Dave', email: 'dave@example.com' });

    const res = await request(app).get('/users');
    expect(res.body).toHaveLength(4);
    expect(res.body[3]).toEqual({ id: 4, name: 'Dave', email: 'dave@example.com' });
    expect(users).toHaveLength(4);
  });

  it('assigns incrementing ids for successive creations', async () => {
    const app = createApp();
    const a = await request(app).post('/users').send({ name: 'Dave', email: 'dave@example.com' });
    const b = await request(app).post('/users').send({ name: 'Erin', email: 'erin@example.com' });

    expect(a.body.id).toBe(4);
    expect(b.body.id).toBe(5);
  });

  it('rejects a missing name with 400', async () => {
    const app = createApp();
    const res = await request(app).post('/users').send({ email: 'x@example.com' });

    expect(res.status).toBe(400);
    expect(res.body).toHaveProperty('error');
  });

  it('rejects a missing email with 400', async () => {
    const app = createApp();
    const res = await request(app).post('/users').send({ name: 'Dave' });

    expect(res.status).toBe(400);
    expect(res.body).toHaveProperty('error');
  });

  it('rejects a malformed email with 400', async () => {
    const app = createApp();
    const res = await request(app).post('/users').send({ name: 'Dave', email: 'not-an-email' });

    expect(res.status).toBe(400);
    expect(res.body).toHaveProperty('error');
  });

  it('does not mutate the store when validation fails', async () => {
    const app = createApp();
    await request(app).post('/users').send({ name: 'Dave' });

    const res = await request(app).get('/users');
    expect(res.body).toHaveLength(3);
  });

  it('rejects a duplicate email with 409', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/users')
      .send({ name: 'Alice2', email: 'alice@example.com' });

    expect(res.status).toBe(409);
    expect(res.body).toHaveProperty('error');
  });

  it('answers malformed JSON with a JSON 400, not an HTML error page', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/users')
      .set('Content-Type', 'application/json')
      .send('{"name": ');

    expect(res.status).toBe(400);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.body).toHaveProperty('error');
  });
});

describe('unknown route', () => {
  it('returns 404 for an unmapped path', async () => {
    const app = createApp();
    const res = await request(app).get('/nope');

    expect(res.status).toBe(404);
  });
});
