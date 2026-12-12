// The blog post's test file. `pnpm test` runs it against the mock PDP (e2e/mock-pdp.ts);
// `pnpm test:pdp` runs it against your PDP and the policy setup wrote, as the post does.
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { describe, test } from 'vitest';
import app from '#src/app';

const secret = process.env['ACCESS_TOKEN_SECRET'] ?? '';
const tokenFor = (username: string) =>
  'Bearer ' + jwt.sign({ username }, secret, { algorithm: 'HS256', expiresIn: '15m' });

describe('API Test', () => {
  const token = tokenFor('admin@permit-blog.app');
  const writer = tokenFor('writer@permit-blog.app');
  const approvedWriter = tokenFor('approved_writer@permit-blog.app');
  const commenter = tokenFor('commenter@permit-blog.app');

  test('CRUD Post', async () => {
    await request(app).get('/post').expect(200);
    await request(app).get('/post/1').expect(200);
    await request(app).post('/post').expect(401);
    await request(app).put('/post/1').expect(401);
    await request(app).delete('/post/1').expect(401);

    await request(app).post('/post').set('Authorization', token).expect(200);
    await request(app).put('/post/1').set('Authorization', token).expect(200);
    await request(app).delete('/post/1').set('Authorization', token).expect(200);
  });

  test('CRUD Post by writer and commenter', async () => {
    await request(app)
      .post('/post')
      .send({ published: false })
      .set('Authorization', writer)
      .expect(200);
    await request(app)
      .put('/post/1')
      .send({ published: false })
      .set('Authorization', writer)
      .expect(200);
    await request(app).delete('/post/1').set('Authorization', writer).expect(200);
    await request(app).post('/post').set('Authorization', commenter).expect(403);
    await request(app).put('/post/1').set('Authorization', commenter).expect(403);
    await request(app).delete('/post/1').set('Authorization', commenter).expect(403);
  });

  test('a writer may not publish a post', async () => {
    await request(app)
      .post('/post')
      .send({ published: true })
      .set('Authorization', writer)
      .expect(403);
    await request(app).post('/post').set('Authorization', writer).expect(403);
  });

  test('CRUD Post by approved writer', async () => {
    await request(app)
      .post('/post')
      .send({ published: true })
      .set('Authorization', approvedWriter)
      .expect(200);
    await request(app)
      .put('/post/1')
      .send({ published: true })
      .set('Authorization', approvedWriter)
      .expect(200);
  });

  test('CRUD Author', async () => {
    await request(app).get('/author').expect(200);
    await request(app).get('/author/1').expect(200);
    await request(app).post('/author').expect(401);
    await request(app).put('/author/1').expect(401);
    await request(app).delete('/author/1').expect(401);

    await request(app).post('/author').set('Authorization', token).expect(200);
    await request(app).put('/author/1').set('Authorization', token).expect(200);
    await request(app).delete('/author/1').set('Authorization', token).expect(200);
    for (const user of [writer, approvedWriter, commenter])
      await request(app).post('/author').set('Authorization', user).expect(403);
  });

  test('CRUD Comment', async () => {
    await request(app).get('/comment').expect(200);
    await request(app).get('/comment/1').expect(200);
    await request(app).post('/comment').expect(401);
    await request(app).put('/comment/1').expect(401);
    await request(app).delete('/comment/1').expect(401);

    await request(app).post('/comment').set('Authorization', token).expect(200);
    await request(app).put('/comment/1').set('Authorization', token).expect(200);
    await request(app).delete('/comment/1').set('Authorization', token).expect(200);
  });

  test('a commenter may create comments but not change them; a writer may not create one', async () => {
    await request(app).post('/comment').set('Authorization', commenter).expect(200);
    await request(app).put('/comment/1').set('Authorization', commenter).expect(403);
    await request(app).delete('/comment/1').set('Authorization', commenter).expect(403);
    await request(app).post('/comment').set('Authorization', writer).expect(403);
  });
});
