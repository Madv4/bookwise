import { PrismaClient } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { hash } from 'bcryptjs';
import { FREE_LIMITS, PRO_LIMITS, wallTimeInstants, localDayRange } from '@bookwise/shared';
// Seed is an explicit cross-tenant infrastructure operation. Deterministic IDs make reruns additive.
const db = new PrismaClient();
const id = (name: string) => {
  const h = createHash('sha256')
    .update('bookwise-demo-v1:' + name)
    .digest('hex');
  return (
    h.slice(0, 8) +
    '-' +
    h.slice(8, 12) +
    '-4' +
    h.slice(13, 16) +
    '-a' +
    h.slice(17, 20) +
    '-' +
    h.slice(20, 32)
  );
};
const password = 'BookWiseDemo123!';
const logins: string[] = [];
try {
  for (const plan of [
    { key: 'FREE' as const, name: 'Free', priceMinor: 0, limits: FREE_LIMITS },
    { key: 'PRO' as const, name: 'Pro', priceMinor: 99900, limits: PRO_LIMITS },
  ])
    await db.plan.upsert({ where: { key: plan.key }, create: plan, update: plan });
  const passwordHash = await hash(password, 12);
  for (const [slug, name, names, services] of [
    [
      'lotus-wellness',
      'Lotus Wellness',
      ['Ananya Rao', 'Rohan Shah', 'Meera Iyer'],
      ['Wellness consultation', 'Physiotherapy session', 'Follow-up consultation'],
    ],
    [
      'studio-indigo',
      'Studio Indigo',
      ['Aarav Patel', 'Diya Kapoor'],
      ['Haircut and styling', 'Hair treatment', 'Express styling'],
    ],
  ] as const) {
    const tenantId = id(slug);
    const now = new Date();
    await db.tenant.upsert({
      where: { id: tenantId },
      update: {},
      create: {
        id: tenantId,
        slug,
        name,
        businessType: slug === 'lotus-wellness' ? 'CLINIC' : 'SALON',
        address: 'Demo location, Bengaluru',
        timezone: 'Asia/Kolkata',
      },
    });
    await db.subscription.upsert({
      where: { tenantId },
      update: {},
      create: {
        tenantId,
        planKey: 'PRO',
        currentPeriodStart: now,
        currentPeriodEnd: new Date(now.getFullYear() + 1, now.getMonth(), now.getDate()),
      },
    });
    for (let i = 0; i <= names.length; i++) {
      const customer = i === names.length,
        label = customer ? 'customer' : i === 0 ? 'admin' : 'staff' + i;
      const userId = id(slug + label),
        membershipId = id(slug + label + 'membership');
      const email = label + '@' + slug + '.demo';
      await db.user.upsert({
        where: { id: userId },
        update: {},
        create: {
          id: userId,
          email,
          name: customer ? 'Priya Sharma' : names[i]!,
          passwordHash,
          emailVerifiedAt: now,
        },
      });
      await db.membership.upsert({
        where: { id: membershipId },
        update: {},
        create: {
          id: membershipId,
          tenantId,
          userId,
          role: customer ? 'CUSTOMER' : i === 0 ? 'ADMIN' : 'STAFF',
        },
      });
      if (!customer) {
        const staffProfileId = id(slug + 'staff' + i);
        await db.staffProfile.upsert({
          where: { id: staffProfileId },
          update: {},
          create: { id: staffProfileId, tenantId, membershipId, displayName: names[i]! },
        });
        for (let weekday = 0; weekday < 7; weekday++)
          await db.workingHours.upsert({
            where: { id: id(slug + 'hours' + i + weekday) },
            update: {},
            create: {
              id: id(slug + 'hours' + i + weekday),
              tenantId,
              staffProfileId,
              weekday,
              startTime: '09:00',
              endTime: '18:00',
            },
          });
      }
      logins.push(label + ': ' + email + ' / ' + password);
    }
    for (let i = 0; i < services.length; i++) {
      const serviceId = id(slug + 'service' + i);
      await db.service.upsert({
        where: { id: serviceId },
        update: {},
        create: {
          id: serviceId,
          tenantId,
          name: services[i]!,
          durationMinutes: 30 + i * 15,
          priceMinor: 50000 + i * 25000,
        },
      });
      for (let j = 0; j < names.length; j++)
        await db.staffService.upsert({
          where: {
            staffProfileId_serviceId: { staffProfileId: id(slug + 'staff' + j), serviceId },
          },
          update: {},
          create: { tenantId, staffProfileId: id(slug + 'staff' + j), serviceId },
        });
    }
    // 180 appointments per business across six months, with repeat guests and a registered customer.
    // Existing fixtures retain their dates and never overwrite user edits on subsequent seeds.
    for (let i = 0; i < 180; i++) {
      const date = new Date(now);
      date.setUTCDate(date.getUTCDate() - 1 - i);
      const day = date.toISOString().slice(0, 10),
        hour = 9 + (i % 8);
      const startsAt = wallTimeInstants(
        day,
        String(hour).padStart(2, '0') + ':00',
        'Asia/Kolkata',
      )[0]!;
      const serviceIndex = i % 3,
        durationMinutes = 30 + serviceIndex * 15,
        priceMinor = 50000 + serviceIndex * 25000;
      const endsAt = new Date(+startsAt + durationMinutes * 60000),
        appointmentId = id(slug + 'appointment' + i);
      const status = i % 10 === 0 ? 'CANCELLED' : i % 10 === 1 ? 'NO_SHOW' : 'COMPLETED';
      await db.appointment.upsert({
        where: { id: appointmentId },
        update: {},
        create: {
          id: appointmentId,
          tenantId,
          staffProfileId: id(slug + 'staff' + (i % names.length)),
          serviceId: id(slug + 'service' + serviceIndex),
          serviceName: services[serviceIndex]!,
          startsAt,
          endsAt,
          blockStartsAt: startsAt,
          blockEndsAt: endsAt,
          status,
          priceMinor,
          currency: 'INR',
          durationMinutes,
          publicToken: createHash('sha256').update(randomBytes(32)).digest('hex'),
          ...(i % 7 === 0
            ? { customerMembershipId: id(slug + 'customermembership') }
            : {
                guestName: ['Kabir Singh', 'Isha Menon', 'Arjun Kumar', 'Neha Joshi', 'Vikram Rao'][
                  i % 5
                ]!,
                guestEmail: 'guest' + (i % 23) + '@example.test',
              }),
          createdAt: new Date(+startsAt - 86400000 * 3),
          ...(status === 'CANCELLED'
            ? {
                cancelledAt: new Date(+startsAt - 86400000),
                cancellationReason: 'Schedule changed',
              }
            : {}),
        },
      });
      if (status === 'COMPLETED')
        await db.invoice.upsert({
          where: { appointmentId },
          update: {},
          create: {
            id: id(slug + 'invoice' + i),
            tenantId,
            appointmentId,
            number: 'DEMO-' + String(i + 1).padStart(4, '0'),
            subtotalMinor: priceMinor,
            taxMinor: 0,
            totalMinor: priceMinor,
            currency: 'INR',
            status: i % 13 === 0 ? 'ISSUED' : 'PAID',
            issuedAt: endsAt,
            paidAt: i % 13 === 0 ? null : endsAt,
            paymentMethod: i % 13 === 0 ? null : i % 2 === 0 ? 'UPI' : 'CASH',
            createdAt: endsAt,
          },
        });
    }
    // Counters use creation month, just like live booking writes. Preserve live counters on rerun.
    const appointments = await db.appointment.findMany({
      where: { tenantId },
      select: { createdAt: true },
    });
    const counts = new Map<string, number>();
    for (const row of appointments) {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
      }).formatToParts(row.createdAt);
      const month =
        parts.find((p) => p.type === 'year')!.value +
        '-' +
        parts.find((p) => p.type === 'month')!.value +
        '-01';
      counts.set(month, (counts.get(month) ?? 0) + 1);
    }
    for (const [month, count] of counts) {
      const periodStart = localDayRange(month, 'Asia/Kolkata').start;
      await db.usageCounter.upsert({
        where: {
          tenantId_metric_periodStart: { tenantId, metric: 'APPOINTMENTS_CREATED', periodStart },
        },
        create: { tenantId, metric: 'APPOINTMENTS_CREATED', periodStart, count },
        update: {},
      });
    }
    logins.push(
      'Public booking: ' + (process.env.WEB_URL ?? 'http://localhost:3000') + '/b/' + slug,
    );
  }
  for (const line of logins) console.log(line);
  console.log(
    'Demo seed complete: 2 tenants, 5 staff, 6 services, 360 historical appointments. Local demo credentials only.',
  );
} finally {
  await db.$disconnect();
}
