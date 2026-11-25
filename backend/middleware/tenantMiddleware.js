const { getPrisma } = require('../config/prisma');

const tenant = async (req, res, next) => {
  try {
    if (!req.user?.gymId) {
      return res.status(401).json({ message: 'Gym context missing' });
    }
    req.prisma = getPrisma();
    req.gymId = req.user.gymId;
    next();
  } catch (error) {
    next(error);
  }
};

module.exports = { tenant };
