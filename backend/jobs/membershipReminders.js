const { getPrisma } = require('../config/prisma');
const { startOfIstDay, addDays } = require('../utils/dates');
const { daysUntilExpiry } = require('../services/membershipService');
const { REMINDER_KINDS } = require('../services/membershipReminderMessages');
const { isSmtpConfigured } = require('../services/emailService');
const { isTextbeeConfigured } = require('../services/textbeeService');
const { sendMembershipReminder } = require('../services/membershipReminderService');

const kindForOffset = Object.fromEntries(
  Object.entries(REMINDER_KINDS).map(([kind, offset]) => [String(offset), kind])
);

const processGym = async (gym) => {
  const prisma = getPrisma();
  const today = startOfIstDay();
  // Cover before_3 … after_2 window (offsets +3 to -2).
  const from = startOfIstDay(addDays(today, -2));
  const to = startOfIstDay(addDays(today, 3));

  const members = await prisma.member.findMany({
    where: {
      gymId: gym.id,
      status: { not: 'inactive' },
      expiryDate: { gte: from, lte: to },
    },
  });

  let sent = 0;
  let skipped = 0;
  let failed = 0;
  let notDue = 0;

  for (const member of members) {
    if (member.status === 'inactive') continue;
    const offset = daysUntilExpiry(member.expiryDate);
    const kind = kindForOffset[String(offset)];
    if (!kind) {
      notDue += 1;
      continue;
    }
    if (!member.email && !member.phone) {
      skipped += 1;
      continue;
    }

    try {
      const result = await sendMembershipReminder({
        member,
        gymName: gym.name,
        force: false,
        source: 'auto',
        prisma,
      });
      if (result.skipped) {
        skipped += 1;
        continue;
      }
      sent += 1;
      console.log(
        `Auto reminder ${result.kind} → ${member.name} (${gym.slug}) email=${result.emailSent} sms=${result.smsSent}`
      );
    } catch (error) {
      failed += 1;
      console.error(`Auto reminder failed for ${member.name} (${gym.slug}):`, error.message);
    }
  }

  return { sent, skipped, failed, notDue, candidates: members.length };
};

const runMembershipReminders = async () => {
  if (!isSmtpConfigured() && !isTextbeeConfigured()) {
    console.warn(
      'Membership reminders skipped: configure SMTP_* and/or TEXTBEE_API_KEY in backend/.env'
    );
    return 0;
  }

  const prisma = getPrisma();
  const gyms = await prisma.gym.findMany({ where: { status: 'active' } });
  let totalSent = 0;
  let totalFailed = 0;
  let totalCandidates = 0;

  for (const gym of gyms) {
    try {
      const result = await processGym(gym);
      totalSent += result.sent;
      totalFailed += result.failed;
      totalCandidates += result.candidates;
      console.log(
        `Reminders ${gym.slug}: candidates=${result.candidates} sent=${result.sent} skipped=${result.skipped} failed=${result.failed}`
      );
    } catch (error) {
      console.error(`Membership reminders failed for ${gym.slug}:`, error.message);
    }
  }

  console.log(
    `Membership reminders finished. candidates=${totalCandidates} sent=${totalSent} failed=${totalFailed}`
  );
  return totalSent;
};

const istNow = () => {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const pick = (type) => parts.find((part) => part.type === type)?.value;
  return {
    hour: Number(pick('hour')),
    key: `${pick('year')}-${pick('month')}-${pick('day')}`,
  };
};

const startMembershipReminderJob = () => {
  const runHour = Number(process.env.REMINDER_HOUR_IST || 9);
  let lastRunKey = '';

  const maybeRun = async (force = false) => {
    const { hour, key } = istNow();
    if (!force && (hour < runHour || lastRunKey === key)) return;
    lastRunKey = key;
    try {
      await runMembershipReminders();
    } catch (error) {
      console.error('Membership reminder job failed:', error.message);
    }
  };

  // Startup catch-up, then check every 15 minutes after REMINDER_HOUR_IST.
  setTimeout(() => maybeRun(true), 8000);
  setInterval(() => maybeRun(false), 15 * 60 * 1000);
  console.log(
    `Membership reminder job scheduled (daily from ${runHour}:00 IST, plus a startup run). Offsets: 3/2/1 days before, expiry day, 1–2 days after.`
  );
};

module.exports = { runMembershipReminders, startMembershipReminderJob };
