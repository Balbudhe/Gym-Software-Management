const { PrismaClient } = require('@prisma/client');

let prisma = global.__gymPrisma || null;

const getPrisma = () => {
  if (!prisma) {
    prisma = new PrismaClient();
    if (process.env.NODE_ENV !== 'production') {
      global.__gymPrisma = prisma;
    }
  }
  return prisma;
};

const connectDb = async () => {
  const client = getPrisma();
  await client.$connect();
  return client;
};

const disconnectDb = async () => {
  if (!prisma) return;
  await prisma.$disconnect();
  prisma = null;
  if (global.__gymPrisma) delete global.__gymPrisma;
};

module.exports = { getPrisma, connectDb, disconnectDb, prisma: new Proxy({}, {
  get(_target, prop) {
    return getPrisma()[prop];
  },
}) };
