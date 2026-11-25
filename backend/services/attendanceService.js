const { startOfDay, addDays } = require('../utils/dates');
const {
  attendanceStatusForBatch,
  findActiveBatch,
  requiredMinutesForBatch,
  isSunday,
} = require('../utils/trainerBatches');

const LATE_HOUR = 10;
const PRESENT_STATUSES = ['present', 'late', 'in_progress'];

const attendanceStatusForCheckIn = (checkInTime, batch) => {
  if (!checkInTime) return 'absent';
  if (batch) return attendanceStatusForBatch(checkInTime, batch);
  const hour = new Date(checkInTime).getHours();
  return hour >= LATE_HOUR ? 'late' : 'present';
};

const attendanceDateKey = (date = new Date()) => startOfDay(date);

const workedMinutesBetween = (checkIn, checkOut) => {
  if (!checkIn || !checkOut) return 0;
  const ms = new Date(checkOut) - new Date(checkIn);
  return ms > 0 ? Math.floor(ms / 60000) : 0;
};

const requiredMinutesForShift = (item, batches = []) => {
  if (item?.requiredMinutes != null) return item.requiredMinutes;
  const batch = findActiveBatch(batches, item?.checkInTime || new Date());
  return batch ? requiredMinutesForBatch(batch) : 0;
};

const statusForCompletedShift = (item, batches = []) => {
  const workedMinutes = workedMinutesBetween(item.checkInTime, item.checkOutTime);
  const requiredMinutes = requiredMinutesForShift(item, batches);
  const complete = workedMinutes >= requiredMinutes;
  return {
    workedMinutes,
    requiredMinutes,
    status: complete ? 'present' : 'absent',
    absentReason: complete ? null : 'short_hours',
  };
};

const closeStaleShifts = async (prisma, { gymId, ...filter } = {}) => {
  if (!gymId) throw new Error('gymId is required to close stale shifts');
  return prisma.trainerAttendance.updateMany({
    where: {
      gymId,
      ...filter,
      date: { lt: attendanceDateKey() },
      checkInTime: { not: null },
      checkOutTime: null,
      status: { not: 'absent' },
    },
    data: { status: 'absent', absentReason: 'no_check_out', outsideGym: false },
  });
};

const statusForMissingDay = (date) => (isSunday(date) ? 'holiday' : 'absent');

const markMissedDays = async (prisma, { gymId, days = 14 } = {}) => {
  if (!gymId) throw new Error('gymId is required to mark missed days');
  const today = attendanceDateKey();
  const trainers = await prisma.trainer.findMany({
    where: { gymId, status: 'active' },
    select: { id: true, branchId: true, createdAt: true, joiningDate: true },
  });
  if (!trainers.length) return 0;

  let created = 0;
  for (let offset = days; offset >= 1; offset -= 1) {
    const date = attendanceDateKey(addDays(today, -offset));
    const status = statusForMissingDay(date);
    for (const trainer of trainers) {
      const createdDay = startOfDay(trainer.createdAt || date);
      const joinedDay = trainer.joiningDate ? startOfDay(trainer.joiningDate) : createdDay;
      if (date <= createdDay || date < joinedDay) continue;
      try {
        await prisma.trainerAttendance.create({
          data: {
            gymId,
            trainerId: trainer.id,
            branchId: trainer.branchId,
            date,
            status,
            absentReason: status === 'absent' ? 'no_check_in' : null,
          },
        });
        created += 1;
      } catch (error) {
        // Unique constraint = already recorded for that trainer/day
        if (error?.code !== 'P2002') throw error;
      }
    }
  }
  return created;
};

module.exports = {
  LATE_HOUR,
  PRESENT_STATUSES,
  attendanceStatusForCheckIn,
  attendanceDateKey,
  workedMinutesBetween,
  statusForCompletedShift,
  closeStaleShifts,
  statusForMissingDay,
  markMissedDays,
};
