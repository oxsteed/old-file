const { verifyAccessTokenSignature } = require('../utils/accessToken');
const logger = require('../utils/logger');

const JWT_SECRET = process.env.JWT_SECRET;

if (!JWT_SECRET) {
  console.error('FATAL: JWT_SECRET is not set. Exiting.');
  process.exit(1);
}

function verifyToken(token) {
  return verifyAccessTokenSignature(token, JWT_SECRET);
}

module.exports = { verifyToken };
