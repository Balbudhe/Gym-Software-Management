require('dotenv').config();
const bcrypt = require('bcryptjs');
const { connectDb, disconnectDb, getPrisma } = require('../config/prisma');
const { addDays, startOfDay } = require('../utils/dates');

const DEFAULT_BATCHES = [
  { name: 'morning', startTime: '06:00', endTime: '10:00' },
  { name: 'evening', startTime: '17:00', endTime: '21:00' },
];

const wipeGymData = async (prisma) => {
  await prisma.auditLog.deleteMany();
  await prisma.membershipPayment.deleteMany();
  await prisma.trainerAttendance.deleteMany();
  // Break circular Member ↔ Membership and User ↔ Trainer FKs
  await prisma.member.updateMany({ data: { membershipId: null } });
  await prisma.user.updateMany({ data: { trainerId: null } });
  await prisma.membership.deleteMany();
  await prisma.member.deleteMany();
  await prisma.membershipPlan.deleteMany();
  await prisma.trainer.deleteMany();
  await prisma.user.deleteMany();
  await prisma.branch.deleteMany();
  await prisma.gym.deleteMany();
  await prisma.platformAdmin.deleteMany();
};

const seedGym = async (prisma, { gym, owner, branches, trainers, members }) => {
  const created = await prisma.gym.create({ data: gym });

  const branchDocs = {};
  for (const [index, branch] of branches.entries()) {
    branchDocs[branch.key] = await prisma.branch.create({
      data: {
        gymId: created.id,
        name: branch.name,
        branchCode: `BR${String(index + 1).padStart(3, '0')}`,
        city: branch.city,
        state: branch.state,
        address: branch.address,
        phone: branch.phone,
        status: 'active',
      },
    });
  }

  const hashedOwner = await bcrypt.hash(owner.password, 10);
  await prisma.user.create({
    data: {
      gymId: created.id,
      name: owner.name,
      email: owner.email,
      password: hashedOwner,
      role: 'OWNER',
      isActive: true,
    },
  });

  const planData = [
    { name: 'Monthly', durationValue: 1, durationUnit: 'month', price: 1500, status: 'active' },
    { name: 'Quarterly', durationValue: 3, durationUnit: 'month', price: 4000, status: 'active' },
    { name: 'Yearly', durationValue: 1, durationUnit: 'year', price: 14000, status: 'active' },
  ];
  const plans = [];
  for (const plan of planData) {
    plans.push(
      await prisma.membershipPlan.create({
        data: { gymId: created.id, ...plan },
      })
    );
  }

  const trainerDocs = {};
  for (const trainer of trainers) {
    const hashed = await bcrypt.hash(trainer.password, 10);
    const user = await prisma.user.create({
      data: {
        gymId: created.id,
        name: trainer.name,
        email: trainer.email,
        password: hashed,
        role: 'TRAINER',
        branchId: branchDocs[trainer.branchKey].id,
        isActive: true,
      },
    });
    const doc = await prisma.trainer.create({
      data: {
        gymId: created.id,
        userId: user.id,
        branchId: branchDocs[trainer.branchKey].id,
        name: trainer.name,
        email: trainer.email,
        phone: trainer.phone,
        specialization: trainer.specialization,
        experience: trainer.experience,
        joiningDate: addDays(new Date(), -120),
        status: 'active',
        batches: DEFAULT_BATCHES,
      },
    });
    await prisma.user.update({
      where: { id: user.id },
      data: { trainerId: doc.id },
    });
    trainerDocs[trainer.key] = doc;
  }

  let i = 1;
  for (const member of members) {
    const start = member.daysAgo ? addDays(new Date(), -member.daysAgo) : new Date();
    const expiry = addDays(start, member.durationDays || 30);
    const branchId = branchDocs[member.branchKey].id;
    const createdBy = trainerDocs[member.createdByKey]?.id || null;
    const assigned = trainerDocs[member.assignedKey]?.id || createdBy;
    const plan = plans[member.planIndex || 0];
    const mem = await prisma.member.create({
      data: {
        gymId: created.id,
        memberCode: `MEM-${String(i).padStart(4, '0')}`,
        branchId,
        name: member.name,
        phone: member.phone,
        email: member.email,
        gender: member.gender || 'male',
        createdByTrainerId: createdBy,
        assignedTrainerId: assigned,
        joiningDate: start,
        expiryDate: expiry,
        status: expiry < startOfDay() ? 'expired' : 'active',
        healthIssue: member.healthIssue || 'None',
      },
    });
    const membership = await prisma.membership.create({
      data: {
        gymId: created.id,
        memberId: mem.id,
        branchId,
        membershipPlanId: plan.id,
        startDate: start,
        expiryDate: expiry,
        status: expiry < startOfDay() ? 'expired' : 'active',
        createdByTrainerId: createdBy,
      },
    });
    await prisma.member.update({
      where: { id: mem.id },
      data: { membershipId: membership.id },
    });
    i += 1;
  }

  for (const trainer of Object.values(trainerDocs)) {
    const present = Math.random() > 0.25;
    if (!present) continue;
    const checkIn = new Date();
    checkIn.setHours(6 + Math.floor(Math.random() * 3), Math.floor(Math.random() * 50), 0, 0);
    await prisma.trainerAttendance.create({
      data: {
        gymId: created.id,
        branchId: trainer.branchId,
        trainerId: trainer.id,
        date: startOfDay(),
        checkInTime: checkIn,
        status: checkIn.getHours() >= 10 ? 'late' : 'present',
      },
    });
  }

  return created;
};

const run = async () => {
  await connectDb();
  const prisma = getPrisma();
  await wipeGymData(prisma);

  const adminHash = await bcrypt.hash('Admin@12345', 10);
  await prisma.platformAdmin.create({
    data: {
      name: 'Platform Admin',
      email: 'admin@platform.local',
      password: adminHash,
    },
  });

  await seedGym(prisma, {
    gym: {
      name: 'FitZone',
      slug: 'fitzone',
      ownerName: 'Arjun Mehta',
      email: 'owner@fitzone.local',
      phone: '9876500001',
      status: 'active',
    },
    owner: { name: 'Arjun Mehta', email: 'owner@fitzone.local', password: 'Owner@123' },
    branches: [
      { key: 'pune', name: 'Pune Main Branch', city: 'Pune', state: 'Maharashtra', address: 'FC Road', phone: '0201111111' },
      { key: 'mumbai', name: 'Mumbai Branch', city: 'Mumbai', state: 'Maharashtra', address: 'Andheri West', phone: '0222222222' },
      { key: 'nagpur', name: 'Nagpur Branch', city: 'Nagpur', state: 'Maharashtra', address: 'Dharampeth', phone: '0712222333' },
    ],
    trainers: [
      { key: 'amit', branchKey: 'pune', name: 'Amit', email: 'amit@fitzone.local', password: 'Trainer@123', phone: '9000000001', specialization: 'Strength', experience: '5 years' },
      { key: 'rahul', branchKey: 'pune', name: 'Rahul', email: 'rahul@fitzone.local', password: 'Trainer@123', phone: '9000000002', specialization: 'Cardio', experience: '4 years' },
      { key: 'sneha', branchKey: 'mumbai', name: 'Sneha', email: 'sneha@fitzone.local', password: 'Trainer@123', phone: '9000000003', specialization: 'Yoga', experience: '6 years' },
      { key: 'rohit', branchKey: 'mumbai', name: 'Rohit', email: 'rohit@fitzone.local', password: 'Trainer@123', phone: '9000000004', specialization: 'HIIT', experience: '3 years' },
      { key: 'karan', branchKey: 'nagpur', name: 'Karan', email: 'karan@fitzone.local', password: 'Trainer@123', phone: '9000000005', specialization: 'CrossFit', experience: '4 years' },
    ],
    members: [
      { name: 'Rahul Sharma', phone: '9811111111', email: 'rs@demo.local', branchKey: 'pune', createdByKey: 'amit', assignedKey: 'rahul', daysAgo: 10, durationDays: 30 },
      { name: 'Vijay Patil', phone: '9811111112', email: 'vp@demo.local', branchKey: 'pune', createdByKey: 'amit', assignedKey: 'amit', daysAgo: 40, durationDays: 30 },
      { name: 'Karan Joshi', phone: '9811111113', email: 'kj@demo.local', branchKey: 'pune', createdByKey: 'rahul', assignedKey: 'rahul', daysAgo: 5, durationDays: 8 },
      { name: 'Sneha Kulkarni', phone: '9811111114', email: 'sk@demo.local', branchKey: 'pune', createdByKey: 'amit', assignedKey: 'rahul', daysAgo: 2, durationDays: 90 },
      { name: 'Vijay Nair', phone: '9822222221', email: 'vn@demo.local', branchKey: 'mumbai', createdByKey: 'sneha', assignedKey: 'rohit', daysAgo: 12, durationDays: 30 },
      { name: 'Meera Shah', phone: '9822222222', email: 'ms@demo.local', branchKey: 'mumbai', createdByKey: 'sneha', assignedKey: 'sneha', daysAgo: 80, durationDays: 30 },
      { name: 'Rohit Desai', phone: '9822222223', email: 'rd@demo.local', branchKey: 'mumbai', createdByKey: 'rohit', assignedKey: 'rohit', daysAgo: 3, durationDays: 6 },
      { name: 'Karan Gupta', phone: '9833333331', email: 'kg@demo.local', branchKey: 'nagpur', createdByKey: 'karan', assignedKey: 'karan', daysAgo: 20, durationDays: 30 },
      { name: 'Ananya Rao', phone: '9833333332', email: 'ar@demo.local', branchKey: 'nagpur', createdByKey: 'karan', assignedKey: 'karan', daysAgo: 50, durationDays: 30 },
    ],
  });

  await seedGym(prisma, {
    gym: {
      name: 'Iron House',
      slug: 'ironhouse',
      ownerName: 'Neha Kapoor',
      email: 'owner@ironhouse.local',
      phone: '9876500002',
      status: 'active',
    },
    owner: { name: 'Neha Kapoor', email: 'owner@ironhouse.local', password: 'Owner@123' },
    branches: [
      { key: 'delhi', name: 'Delhi Branch', city: 'Delhi', state: 'Delhi', address: 'CP', phone: '0111111111' },
      { key: 'noida', name: 'Noida Branch', city: 'Noida', state: 'UP', address: 'Sector 18', phone: '0120222333' },
    ],
    trainers: [
      { key: 'dev', branchKey: 'delhi', name: 'Dev', email: 'dev@ironhouse.local', password: 'Trainer@123', phone: '9100000001', specialization: 'Powerlifting', experience: '7 years' },
      { key: 'isha', branchKey: 'noida', name: 'Isha', email: 'isha@ironhouse.local', password: 'Trainer@123', phone: '9100000002', specialization: 'Zumba', experience: '4 years' },
    ],
    members: [
      { name: 'Aakash Singh', phone: '9844444441', email: 'as@demo.local', branchKey: 'delhi', createdByKey: 'dev', assignedKey: 'dev', daysAgo: 8, durationDays: 30 },
      { name: 'Priya Verma', phone: '9844444442', email: 'pv@demo.local', branchKey: 'noida', createdByKey: 'isha', assignedKey: 'isha', daysAgo: 70, durationDays: 30 },
    ],
  });

  console.log('Seed complete.');
  console.log('Gym A  slug=fitzone     owner@fitzone.local     Owner@123');
  console.log('        trainer amit@fitzone.local              Trainer@123');
  console.log('Gym B  slug=ironhouse   owner@ironhouse.local   Owner@123');

  await disconnectDb();
  process.exit(0);
};

run().catch(async (error) => {
  console.error(error);
  await disconnectDb().catch(() => {});
  process.exit(1);
});
