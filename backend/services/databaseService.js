const { getPrisma, connectDb, disconnectDb } = require('../config/prisma');

module.exports = {
  getPrisma,
  connectDb,
  disconnectDb,
};
