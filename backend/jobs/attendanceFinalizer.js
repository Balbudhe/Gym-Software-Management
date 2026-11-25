const { getPrisma } = require('../config/prisma');
const { closeStaleShifts, markMissedDays } = require('../services/attendanceService');
const { ymdIst } = require('../utils/dates');

const LOOKBACK_DAYS = Number(process.env.ATTENDANCE_LOOKBACK_DAYS || 14);

const finalizeGym = async (gym) => {
  const prisma = getPrisma();
  const closed = await closeStaleShifts(prisma, { gymId: gym.id });
  const created = await markMissedDays(prisma, { gymId: gym.id, days: LOOKBACK_DAYS });
  return { closed: closed.count || 0, created };
};

const runAttendanceFinalizer = async () => {
  const prisma = getPrisma();
  const gyms = await prisma.gym.findMany({ where: { status: 'active' } });
  let closed = 0;
  let created = 0;
  for (const gym of gyms) {
    try {
      const result = await finalizeGym(gym);
      closed += result.closed;
      created += result.created;
    } catch (error) {
      console.error(`Attendance finalizer failed for ${gym.slug}:`, error.message);
    }
  }
  console.log(
    `Attendance finalizer finished. Missed check-outs marked absent: ${closed}. Missed days recorded: ${created}`
  );
};

const startAttendanceFinalizerJob = () => {
  let lastRunKey = '';
  const maybeRun = async (force = false) => {
    const key = ymdIst();
    if (!force && lastRunKey === key) return;
    lastRunKey = key;
    try {
      await runAttendanceFinalizer();
    } catch (error) {
      console.error('Attendance finalizer job failed:', error.message);
    }
  };

  setTimeout(() => maybeRun(true), 10000);
  setInterval(() => maybeRun(false), 15 * 60 * 1000);
  console.log('Attendance finalizer scheduled (after midnight IST daily, plus a startup run)');
};

module.exports = { runAttendanceFinalizer, startAttendanceFinalizerJob };
