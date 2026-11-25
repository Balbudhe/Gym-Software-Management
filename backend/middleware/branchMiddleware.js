const { getPrisma } = require('../config/prisma');

const branchScope = async (req, res, next) => {
  try {
    if (req.user.role === 'TRAINER') {
      if (!req.user.branchId) {
        return res.status(403).json({ message: 'Trainer is not assigned to a branch' });
      }
      req.branchId = req.user.branchId;
      req.branchFilter = { branchId: req.user.branchId };
      return next();
    }

    const selected = req.headers['x-branch-id'] || req.query.branchId;
    if (!selected || selected === 'ALL') {
      req.branchId = null;
      req.branchFilter = {};
      return next();
    }

    const prisma = req.prisma || getPrisma();
    const branch = await prisma.branch.findFirst({
      where: { id: String(selected), gymId: req.user.gymId },
    });
    if (!branch) {
      return res.status(400).json({ message: 'Branch does not belong to this gym' });
    }

    req.branchId = branch.id;
    req.branchFilter = { branchId: branch.id };
    next();
  } catch (error) {
    next(error);
  }
};

module.exports = { branchScope };
