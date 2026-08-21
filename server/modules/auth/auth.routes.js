import { Router } from 'express';
import { database } from '../../db/connection.js';
import { HttpError } from '../../lib/http-error.js';
import { authenticate } from '../../middleware/authenticate.js';
import { verifyPassword } from '../../security/password.js';
import { createSessionToken, hashSessionToken } from '../../security/session.js';

const findUser = database.prepare(`
  SELECT id, username, password_hash AS passwordHash,
         display_name AS displayName, role, is_active AS isActive
  FROM users WHERE username = ? COLLATE NOCASE
`);
const insertSession = database.prepare(`
  INSERT INTO auth_sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)
`);
const deleteSession = database.prepare('DELETE FROM auth_sessions WHERE token_hash = ?');
const deleteExpiredSessions = database.prepare('DELETE FROM auth_sessions WHERE expires_at <= ?');

export const authRouter = Router();

authRouter.post('/login', (request, response) => {
  const username = typeof request.body?.username === 'string' ? request.body.username.trim() : '';
  const password = typeof request.body?.password === 'string' ? request.body.password : '';
  const remember = request.body?.remember === true;
  if (!username || !password) throw new HttpError(422, 'Username and password are required');

  const user = findUser.get(username);
  if (!user || !user.isActive || !verifyPassword(password, user.passwordHash)) {
    throw new HttpError(401, 'Invalid username or password');
  }

  const token = createSessionToken();
  const duration = remember ? 30 * 24 * 60 * 60 * 1000 : 12 * 60 * 60 * 1000;
  const expiresAt = new Date(Date.now() + duration).toISOString();
  deleteExpiredSessions.run(new Date().toISOString());
  insertSession.run(hashSessionToken(token), user.id, expiresAt);

  response.json({
    token,
    expiresAt,
    user: { id: user.id, username: user.username, displayName: user.displayName, role: user.role },
  });
});

authRouter.get('/me', authenticate, (request, response) => {
  response.json({ user: request.auth.user });
});

authRouter.post('/logout', authenticate, (request, response) => {
  deleteSession.run(request.auth.tokenHash);
  response.status(204).end();
});
