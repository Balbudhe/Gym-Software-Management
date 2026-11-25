const asyncHandler = require('../utils/asyncHandler');
const { parsePagination, paginated } = require('../utils/pagination');
const { startOfDay, workingHours, workingHoursDecimal, formatTime } = require('../utils/dates');
const {
  attendanceStatusForCheckIn,
  attendanceDateKey,
  statusForCompletedShift,
  closeStaleShifts,
  statusForMissingDay,
} = require('../services/attendanceService');
const { toPublicPath } = require('../config/cloudStorage');
const {
  assertWithinAssignedHours,
  attendanceWindow,
  requiredMinutesForBatch,
  formatMinutes,
} = require('../utils/trainerBatches');
const {
  requireAttendanceLocation,
  parseAttendanceLocation,
  withAddress,
  isOutsideCheckInArea,
  distanceMeters,
  GEOFENCE_METERS,
} = require('../utils/geoLocation');
const {
  notifyTrainerLeftGym,
  notifyTrainerLoggedOutDuringShift,
  safeNotify,
} = require('../services/trainerAlertService');
const { toApi } = require('../utils/serialize');

const findOpenShift = (req, trainerId = req.user.trainerId) =>
  req.prisma.trainerAttendance.findFirst({
    where: {
      gymId: req.user.gymId,
      trainerId,
      date: attendanceDateKey(),
      checkInTime: { not: null },
      checkOutTime: null,
    },
  });

const decorate = (doc) => {
  const item = toApi(doc);
  item.workingHours = workingHours(item.checkInTime, item.checkOutTime);
  item.checkInLabel = formatTime(item.checkInTime);
  item.checkOutLabel = formatTime(item.checkOutTime);
  item.requiredLabel = item.requiredMinutes != null ? formatMinutes(item.requiredMinutes) : null;
  item.workedLabel = item.workedMinutes != null ? formatMinutes(item.workedMinutes) : null;
  return item;
};

exports.listAttendance = asyncHandler(async (req, res) => {
  const gymId = req.user.gymId;
  await closeStaleShifts(req.prisma, { gymId, ...req.branchFilter });
  const { page, limit, skip } = parsePagination(req);
  const where = { gymId, ...req.branchFilter };
  if (req.query.trainerId) where.trainerId = req.query.trainerId;
  if (req.query.status) where.status = req.query.status;
  if (req.query.date) {
    where.date = attendanceDateKey(new Date(req.query.date));
  } else if (req.query.from || req.query.to) {
    where.date = {};
    if (req.query.from) where.date.gte = startOfDay(new Date(req.query.from));
    if (req.query.to) where.date.lte = startOfDay(new Date(req.query.to));
  }

  const includeAbsent = req.query.includeAbsent === 'true';
  const date = req.query.date ? attendanceDateKey(new Date(req.query.date)) : attendanceDateKey();

  if (includeAbsent) {
    const trainers = await req.prisma.trainer.findMany({
      where: {
        gymId,
        ...req.branchFilter,
        status: 'active',
        ...(req.query.trainerId ? { id: req.query.trainerId } : {}),
      },
      include: { branch: { select: { id: true, name: true } } },
    });

    const records = await req.prisma.trainerAttendance.findMany({
      where: {
        gymId,
        ...req.branchFilter,
        date,
        ...(req.query.trainerId ? { trainerId: req.query.trainerId } : {}),
      },
    });

    const byTrainer = new Map(records.map((r) => [String(r.trainerId), r]));
    let items = trainers.map((trainer) => {
      const record = byTrainer.get(String(trainer.id));
      const trainerApi = toApi({ ...trainer, branch: trainer.branch });
      if (record) {
        return decorate({
          ...record,
          trainer,
          branch: trainer.branch,
        });
      }
      return {
        _id: `absent-${trainer.id}`,
        id: `absent-${trainer.id}`,
        trainerId: trainerApi,
        branchId: trainerApi.branchId,
        date,
        checkInTime: null,
        checkOutTime: null,
        checkInLocation: null,
        checkOutLocation: null,
        lastKnownLocation: null,
        outsideGym: false,
        status: statusForMissingDay(date),
        absentReason: statusForMissingDay(date) === 'absent' ? 'no_check_in' : null,
        workingHours: null,
        checkInLabel: null,
        checkOutLabel: null,
      };
    });

    if (req.query.status) {
      items = items.filter((i) => i.status === req.query.status);
    }

    const total = items.length;
    const paged = items.slice(skip, skip + limit);
    return res.json(paginated({ items: paged, total, page, limit }));
  }

  const [rows, total] = await Promise.all([
    req.prisma.trainerAttendance.findMany({
      where,
      include: {
        trainer: { select: { id: true, name: true, phone: true, specialization: true } },
        branch: { select: { id: true, name: true, branchCode: true } },
      },
      orderBy: [{ date: 'desc' }, { checkInTime: 'asc' }],
      skip,
      take: limit,
    }),
    req.prisma.trainerAttendance.count({ where }),
  ]);

  res.json(paginated({ items: rows.map(decorate), total, page, limit }));
});

exports.today = asyncHandler(async (req, res) => {
  const trainerId = req.user.role === 'TRAINER' ? req.user.trainerId : req.query.trainerId;
  if (!trainerId) return res.status(400).json({ message: 'Trainer not specified' });
  const gymId = req.user.gymId;
  await closeStaleShifts(req.prisma, { gymId, trainerId });
  const [item, trainer] = await Promise.all([
    req.prisma.trainerAttendance.findFirst({
      where: {
        gymId,
        trainerId,
        date: attendanceDateKey(),
        ...req.branchFilter,
      },
      include: {
        branch: { select: { id: true, name: true } },
        trainer: { select: { id: true, name: true } },
      },
    }),
    req.prisma.trainer.findFirst({ where: { id: trainerId, gymId } }),
  ]);
  const decorated = item ? decorate(item) : null;
  const onShift = !!(decorated?.checkInTime && !decorated?.checkOutTime);
  res.json({
    item: decorated,
    batches: trainer?.batches || [],
    attendanceWindow: attendanceWindow(trainer?.batches || [], decorated),
    onShift,
    geofenceMeters: GEOFENCE_METERS,
    trainerCreatedAt: trainer?.createdAt || null,
    trainerJoiningDate: trainer?.joiningDate || null,
  });
});

exports.checkIn = asyncHandler(async (req, res) => {
  if (req.user.role !== 'TRAINER') {
    return res.status(403).json({ message: 'Only trainers can check in' });
  }
  const gymId = req.user.gymId;
  const trainer = await req.prisma.trainer.findFirst({
    where: { id: req.user.trainerId, gymId },
  });
  if (!trainer) return res.status(404).json({ message: 'Trainer not found' });
  const now = new Date();
  const activeBatch = assertWithinAssignedHours(trainer.batches || [], now, 'Check-in');

  const date = attendanceDateKey();
  const existing = await req.prisma.trainerAttendance.findFirst({
    where: { gymId, trainerId: req.user.trainerId, date },
  });
  if (existing?.checkInTime) {
    return res.status(400).json({ message: 'Already checked in today' });
  }

  const photo = req.file ? toPublicPath('attendance', req.file.filename) : null;
  const status = 'in_progress';
  const lateCheckIn = attendanceStatusForCheckIn(now, activeBatch) === 'late';
  const checkInLocation = await requireAttendanceLocation(req.body);

  const tracking = {
    lastKnownLocation: checkInLocation,
    lastLocationAt: now,
    outsideGym: false,
    outsideAlertSentAt: null,
    logoutAlertSentAt: null,
    batchName: activeBatch.name,
    batchStartTime: activeBatch.startTime,
    batchEndTime: activeBatch.endTime,
    requiredMinutes: requiredMinutesForBatch(activeBatch),
    workedMinutes: null,
    lateCheckIn,
    absentReason: null,
  };

  const item = existing
    ? await req.prisma.trainerAttendance.update({
        where: { id: existing.id },
        data: {
          checkInTime: now,
          checkInPhoto: photo,
          checkInLocation,
          status,
          branchId: req.user.branchId,
          ...tracking,
        },
      })
    : await req.prisma.trainerAttendance.create({
        data: {
          gymId,
          branchId: req.user.branchId,
          trainerId: req.user.trainerId,
          date,
          checkInTime: now,
          checkInPhoto: photo,
          checkInLocation,
          status,
          ...tracking,
        },
      });

  res.status(201).json({ item: decorate(item) });
});

exports.checkOut = asyncHandler(async (req, res) => {
  if (req.user.role !== 'TRAINER') {
    return res.status(403).json({ message: 'Only trainers can check out' });
  }
  const gymId = req.user.gymId;
  const item = await req.prisma.trainerAttendance.findFirst({
    where: { gymId, trainerId: req.user.trainerId, date: attendanceDateKey() },
  });
  if (!item?.checkInTime) {
    return res.status(400).json({ message: 'Check in first' });
  }
  if (item.checkOutTime) {
    return res.status(400).json({ message: 'Already checked out today' });
  }
  const trainer = await req.prisma.trainer.findFirst({
    where: { id: req.user.trainerId, gymId },
  });
  if (!trainer) return res.status(404).json({ message: 'Trainer not found' });

  const checkOutTime = new Date();
  const checkOutLocation = await requireAttendanceLocation(req.body);
  const result = statusForCompletedShift(
    { ...item, checkOutTime },
    trainer.batches || []
  );

  const updated = await req.prisma.trainerAttendance.update({
    where: { id: item.id },
    data: {
      checkOutTime,
      checkOutPhoto: req.file ? toPublicPath('attendance', req.file.filename) : null,
      checkOutLocation,
      lastKnownLocation: checkOutLocation,
      lastLocationAt: checkOutTime,
      outsideGym: false,
      workedMinutes: result.workedMinutes,
      requiredMinutes: result.requiredMinutes,
      status: result.status,
      absentReason: result.absentReason,
    },
  });
  res.json({ item: decorate(updated) });
});

exports.locationPing = asyncHandler(async (req, res) => {
  if (req.user.role !== 'TRAINER') {
    return res.status(403).json({ message: 'Only trainers can send location updates' });
  }
  const item = await findOpenShift(req);
  if (!item) {
    return res.status(400).json({ message: 'No open check-in. Location tracking is only active during a shift.' });
  }

  const parsed = parseAttendanceLocation(req.body);
  if (!parsed) {
    return res.status(400).json({ message: 'Location is required' });
  }

  const now = new Date();
  const moved = distanceMeters(item.lastKnownLocation, parsed);
  const needsAddress =
    !item.lastKnownLocation?.address || (moved != null && moved > 25);
  const current = needsAddress
    ? await withAddress(parsed)
    : { ...parsed, address: item.lastKnownLocation?.address || '' };

  const { outside, distance, radius } = isOutsideCheckInArea(item.checkInLocation, current);
  const wasOutside = !!item.outsideGym;

  let alertSent = false;
  let outsideAlertSentAt = item.outsideAlertSentAt;
  if (outside && item.checkInLocation) {
    const cooldownMs = 20 * 60 * 1000;
    const lastAlert = item.outsideAlertSentAt ? new Date(item.outsideAlertSentAt).getTime() : 0;
    const shouldAlert = !wasOutside || Date.now() - lastAlert > cooldownMs;
    if (shouldAlert) {
      const trainer = await req.prisma.trainer.findFirst({
        where: { id: req.user.trainerId, gymId: req.user.gymId },
      });
      await safeNotify(() =>
        notifyTrainerLeftGym({
          gym: req.gym,
          trainer,
          attendance: { ...item, lastKnownLocation: current },
          currentLocation: current,
          distance,
        })
      );
      outsideAlertSentAt = now;
      alertSent = true;
    }
  }

  const updated = await req.prisma.trainerAttendance.update({
    where: { id: item.id },
    data: {
      lastKnownLocation: current,
      lastLocationAt: now,
      outsideGym: outside,
      outsideAlertSentAt,
    },
  });

  res.json({
    item: decorate(updated),
    onShift: true,
    outsideGym: updated.outsideGym,
    distanceMeters: distance,
    geofenceMeters: radius || GEOFENCE_METERS,
    alertSent,
  });
});

exports.unexpectedLogout = asyncHandler(async (req, res) => {
  if (req.user.role !== 'TRAINER' || !req.user.trainerId) {
    return res.json({ ok: true, notified: false });
  }
  const item = await findOpenShift(req);
  if (!item) return res.json({ ok: true, notified: false });
  if (item.logoutAlertSentAt) return res.json({ ok: true, notified: false });

  const trainer = await req.prisma.trainer.findFirst({
    where: { id: req.user.trainerId, gymId: req.user.gymId },
  });
  await safeNotify(() =>
    notifyTrainerLoggedOutDuringShift({
      gym: req.gym,
      trainer,
      attendance: item,
      reason: req.body?.reason || 'logged-out',
    })
  );
  await req.prisma.trainerAttendance.update({
    where: { id: item.id },
    data: { logoutAlertSentAt: new Date() },
  });
  res.json({ ok: true, notified: true });
});

exports.hoursHelper = workingHoursDecimal;
