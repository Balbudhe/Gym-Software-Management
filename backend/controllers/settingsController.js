const asyncHandler = require('../utils/asyncHandler');
const { toApi } = require('../utils/serialize');

const publicGym = (gym) => ({
  id: gym.id || gym._id,
  name: gym.name,
  slug: gym.slug,
  ownerName: gym.ownerName,
  email: gym.email,
  phone: gym.phone,
  status: gym.status,
  paymentsEnabled: Boolean(gym.paymentsEnabled),
});

exports.getSettings = asyncHandler(async (req, res) => {
  res.json({ gym: publicGym(req.gym) });
});

exports.updateSettings = asyncHandler(async (req, res) => {
  const data = {};
  if (req.body.name) data.name = req.body.name;
  if (req.body.ownerName) data.ownerName = req.body.ownerName;
  if (req.body.phone) data.phone = req.body.phone;
  if (req.body.paymentsEnabled !== undefined) {
    data.paymentsEnabled = req.body.paymentsEnabled === true || req.body.paymentsEnabled === 'true';
  }

  const gym = await req.prisma.gym.update({
    where: { id: req.gym.id },
    data,
  });

  if (req.body.ownerName) {
    await req.prisma.user.update({
      where: { id: req.user.userId },
      data: { name: req.body.ownerName },
    });
  }

  req.gym = gym;
  res.json({ gym: publicGym(gym) });
});

exports.updateProfile = asyncHandler(async (req, res) => {
  const user = await req.prisma.user.findFirst({
    where: { id: req.user.userId, gymId: req.user.gymId },
  });
  if (!user) return res.status(404).json({ message: 'User not found' });

  const userData = {};
  if (req.body.name) userData.name = req.body.name;
  const updatedUser = Object.keys(userData).length
    ? await req.prisma.user.update({ where: { id: user.id }, data: userData })
    : user;

  if (req.user.role === 'TRAINER' && req.user.trainerId) {
    const trainerData = {};
    if (req.body.name) trainerData.name = req.body.name;
    if (req.body.phone) trainerData.phone = req.body.phone;
    if (req.body.specialization) trainerData.specialization = req.body.specialization;

    const trainer = await req.prisma.trainer.update({
      where: { id: req.user.trainerId },
      data: trainerData,
      include: { branch: { select: { id: true, name: true } } },
    });

    return res.json({
      user: {
        id: updatedUser.id,
        name: updatedUser.name,
        email: updatedUser.email,
        role: updatedUser.role,
        branchId: updatedUser.branchId,
        trainerId: updatedUser.trainerId,
      },
      trainer: toApi(trainer),
    });
  }

  res.json({
    user: {
      id: updatedUser.id,
      name: updatedUser.name,
      email: updatedUser.email,
      role: updatedUser.role,
    },
  });
});
