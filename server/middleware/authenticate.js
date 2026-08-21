import { database } from '../db/connection.js';
import { HttpError } from '../lib/http-error.js';
import { hashSessionToken } from '../security/session.js';

const findSession = database.prepare(`
  SELECT s.token_hash AS tokenHash, s.expires_at AS expiresAt,
         u.id, u.username, u.display_name AS displayName, u.role
  FROM auth_sessions s
  JOIN users u ON u.id = s.user_id
  WHERE s.token_hash = ? AND u.is_active = 1
`);
const deleteSession = database.prepare('DELETE FROM auth_sessions WHERE token_hash = ?');

export function authenticate(request, _response, next) {
  const authorization = request.get('authorization') || '';
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  if (!match) throw new HttpError(401, 'Authentication required');

  const tokenHash = hashSessionToken(match[1]);
  const session = findSession.get(tokenHash);
  if (!session || Date.parse(session.expiresAt) <= Date.now()) {
    if (session) deleteSession.run(tokenHash);
    throw new HttpError(401, 'Session expired or invalid');
  }

  request.auth = {
    tokenHash,
    user: {
      id: session.id,
      username: session.username,
      displayName: session.displayName,
      role: session.role,
    },
  };
  next();
}
