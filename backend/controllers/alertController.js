const asyncHandler = require('../utils/asyncHandler');
const { expiryFilter, daysUntilExpiry } = require('../services/membershipService');
const { isSmtpConfigured, safeSendMembershipReminderEmail } = require('../services/emailService');
const { isTextbeeConfigured, safeSendTextbeeSms } = require('../services/textbeeService');
const { safeSendSms, isSmsConfigured } = require('../services/smsService');
const { toApi, toApiList } = require('../utils/serialize');

const AUDIENCES = {
  ending_soon: {
    key: 'ending_soon',
    label: 'Plans ending soon',
    description: 'Memberships expiring in the next 7 days',
  },
  expired: {
    key: 'expired',
    label: 'Expired members',
    description: 'Membership already lapsed',
  },
  active: {
    key: 'active',
    label: 'All active members',
    description: 'Members with a valid membership',
  },
  all_pickable: {
    key: 'all_pickable',
    label: 'Pick members',
    description: 'Choose specific members manually',
  },
};

const TEMPLATES = {
  renewal_reminder: {
    key: 'renewal_reminder',
    label: 'Renewal reminder',
    subject: 'Renew your membership at {{gymName}}',
    body:
      'Hi {{firstName}}, your membership at {{gymName}} ends on {{expiryDate}}. Renew soon to keep training without interruption.',
  },
  fee_reminder: {
    key: 'fee_reminder',
    label: 'Fee reminder',
    subject: 'Fee reminder from {{gymName}}',
    body:
      'Hi {{firstName}}, a friendly reminder from {{gymName}} about your membership fee. Please clear dues at your earliest convenience.',
  },
  membership_expired: {
    key: 'membership_expired',
    label: 'Membership expired',
    subject: 'Your membership at {{gymName}} has expired',
    body:
      'Hi {{firstName}}, your membership at {{gymName}} expired on {{expiryDate}}. Visit us to renew and continue your fitness journey.',
  },
  gym_notice: {
    key: 'gym_notice',
    label: 'Gym notice',
    subject: 'Notice from {{gymName}}',
    body: 'Hi {{firstName}}, a quick notice from {{gymName}}: {{customMessage}}',
  },
  festive_offer: {
    key: 'festive_offer',
    label: 'Offer / promotion',
    subject: 'Special offer from {{gymName}}',
    body:
      'Hi {{firstName}}, {{gymName}} has a special offer for you! {{customMessage}} Reply or visit the gym to know more.',
  },
};

const formatExpiry = (value) => {
  if (!value) return '—';
  return new Date(value).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
};

const firstNameOf = (name = '') => String(name).trim().split(/\s+/)[0] || 'there';

const personalize = (template, { firstName, gymName, expiryDate, customMessage }) =>
  String(template || '')
    .replace(/\{\{firstName\}\}/g, firstName || 'there')
    .replace(/\{\{gymName\}\}/g, gymName || 'our gym')
    .replace(/\{\{expiryDate\}\}/g, formatExpiry(expiryDate))
    .replace(/\{\{customMessage\}\}/g, customMessage || '');

const audienceWhere = (audienceKey, gymId, branchFilter) => {
  const base = { gymId, ...branchFilter, status: { not: 'inactive' } };
  if (audienceKey === 'ending_soon') return { ...base, ...expiryFilter('expiring', 7) };
  if (audienceKey === 'expired') return { ...base, ...expiryFilter('expired') };
  if (audienceKey === 'active') return { ...base, ...expiryFilter('active') };
  if (audienceKey === 'all_pickable') return base;
  return null;
};

const memberSelect = {
  id: true,
  name: true,
  phone: true,
  email: true,
  expiryDate: true,
  status: true,
  memberCode: true,
};

const wrapHtml = (text) =>
  `<div style="font-family:Arial,sans-serif;line-height:1.5;color:#0f172a;"><p>${String(text || '')
    .split('\n')
    .map((line) => line.replace(/</g, '&lt;').replace(/>/g, '&gt;'))
    .join('<br/>')}</p></div>`;

const sendSmsChannel = async ({ to, message }) => {
  if (isTextbeeConfigured()) {
    const result = await safeSendTextbeeSms({ to, message });
    return { sent: !!result?.sent, reason: result?.reason };
  }
  if (isSmsConfigured()) {
    const sent = await safeSendSms({ to, message });
    return { sent: !!sent, reason: sent ? null : 'sms_failed' };
  }
  return { sent: false, reason: 'not_configured' };
};

exports.listAudiences = asyncHandler(async (req, res) => {
  const gymId = req.user.gymId;
  const keys = ['ending_soon', 'expired', 'active', 'all_pickable'];
  const counts = await Promise.all(
    keys.map((key) => req.prisma.member.count({ where: audienceWhere(key, gymId, req.branchFilter) }))
  );
  res.json({
    items: keys.map((key, index) => ({
      ...AUDIENCES[key],
      count: counts[index],
    })),
  });
});

exports.listMembers = asyncHandler(async (req, res) => {
  const audience = String(req.query.audience || 'ending_soon');
  const where = audienceWhere(audience, req.user.gymId, req.branchFilter);
  if (!where) {
    return res.status(400).json({ message: 'Invalid audience' });
  }
  const members = await req.prisma.member.findMany({
    where,
    orderBy: [{ expiryDate: 'asc' }, { name: 'asc' }],
    take: 500,
    select: memberSelect,
  });
  res.json({
    items: members.map((m) => ({
      ...toApi(m),
      daysLeft: daysUntilExpiry(m.expiryDate),
    })),
  });
});

exports.listTemplates = asyncHandler(async (_req, res) => {
  res.json({
    items: Object.values(TEMPLATES).map((t) => ({
      key: t.key,
      label: t.label,
      subject: t.subject,
      bodyPreview: t.body,
      placeholders: ['firstName', 'gymName', 'expiryDate', 'customMessage'],
    })),
  });
});

exports.sendAlert = asyncHandler(async (req, res) => {
  const gymId = req.user.gymId;
  const audienceKey = String(req.body.audienceKey || '').trim();
  const templateKey = String(req.body.templateKey || '').trim();
  const customMessage = String(req.body.customMessage || '').trim();
  const memberIds = Array.isArray(req.body.memberIds)
    ? req.body.memberIds.map((id) => String(id)).filter(Boolean)
    : [];

  const audience = AUDIENCES[audienceKey];
  const template = TEMPLATES[templateKey];
  if (!audience) return res.status(400).json({ message: 'Invalid audience' });
  if (!template) return res.status(400).json({ message: 'Invalid template' });

  let members = [];
  if (memberIds.length) {
    members = await req.prisma.member.findMany({
      where: {
        gymId,
        ...req.branchFilter,
        id: { in: memberIds },
        status: { not: 'inactive' },
      },
      select: memberSelect,
    });
  } else if (audienceKey !== 'all_pickable') {
    members = await req.prisma.member.findMany({
      where: audienceWhere(audienceKey, gymId, req.branchFilter),
      orderBy: [{ expiryDate: 'asc' }, { name: 'asc' }],
      take: 500,
      select: memberSelect,
    });
  }

  if (!members.length) {
    return res.status(400).json({ message: 'No members selected for this alert' });
  }

  const [gym, sender] = await Promise.all([
    req.prisma.gym.findUnique({
      where: { id: gymId },
      select: { name: true },
    }),
    req.user.userId
      ? req.prisma.user.findUnique({
          where: { id: req.user.userId },
          select: { id: true, name: true },
        })
      : null,
  ]);
  const gymName = gym?.name || req.gym?.name || 'our gym';
  const sentByUserId = sender?.id || req.user.userId || null;
  const sentByName = sender?.name || null;

  const recipients = [];
  let deliveredCount = 0;
  let failedCount = 0;

  for (const member of members) {
    const firstName = firstNameOf(member.name);
    const text = personalize(template.body, {
      firstName,
      gymName,
      expiryDate: member.expiryDate,
      customMessage,
    });
    const subject = personalize(template.subject, {
      firstName,
      gymName,
      expiryDate: member.expiryDate,
      customMessage,
    });

    let emailSent = false;
    let smsSent = false;
    const problems = [];

    if (member.email) {
      if (!isSmtpConfigured()) {
        problems.push('email_not_configured');
      } else {
        const emailResult = await safeSendMembershipReminderEmail({
          to: member.email,
          subject,
          text,
          html: wrapHtml(text),
        });
        emailSent = !!emailResult?.sent;
        if (!emailSent) problems.push(emailResult?.reason || 'email_failed');
      }
    }

    if (member.phone) {
      const smsResult = await sendSmsChannel({ to: member.phone, message: text });
      smsSent = !!smsResult.sent;
      if (!smsSent) problems.push(smsResult.reason || 'sms_failed');
    }

    const ok = emailSent || smsSent;
    if (ok) deliveredCount += 1;
    else failedCount += 1;

    recipients.push({
      memberId: member.id,
      name: member.name,
      phone: member.phone || null,
      email: member.email || null,
      emailSent,
      smsSent,
      ok,
      problems,
    });
  }

  const preview = personalize(template.body, {
    firstName: firstNameOf(members[0].name),
    gymName,
    expiryDate: members[0].expiryDate,
    customMessage,
  });

  const campaign = await req.prisma.alertCampaign.create({
    data: {
      gymId,
      title: template.label,
      templateKey,
      audienceKey,
      audienceLabel: audience.label,
      messagePreview: preview.slice(0, 500),
      sentByUserId,
      sentByName,
      sentCount: members.length,
      deliveredCount,
      failedCount,
      recipients,
    },
  });

  res.status(201).json({
    campaign: toApi(campaign),
    sentCount: members.length,
    deliveredCount,
    failedCount,
  });
});

exports.listCampaigns = asyncHandler(async (req, res) => {
  const items = await req.prisma.alertCampaign.findMany({
    where: { gymId: req.user.gymId },
    orderBy: { createdAt: 'desc' },
    take: 100,
  });
  res.json({ items: toApiList(items) });
});

exports.getCampaign = asyncHandler(async (req, res) => {
  const campaign = await req.prisma.alertCampaign.findFirst({
    where: { id: req.params.id, gymId: req.user.gymId },
  });
  if (!campaign) return res.status(404).json({ message: 'Campaign not found' });
  res.json({ campaign: toApi(campaign) });
});
