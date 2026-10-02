CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE "Appointment" ADD CONSTRAINT appointment_no_overlap
EXCLUDE USING gist (
  "staffProfileId" WITH =,
  tstzrange("blockStartsAt", "blockEndsAt", '[)') WITH &&
) WHERE (status IN ('PENDING', 'CONFIRMED'));

ALTER TABLE "Appointment" ADD CONSTRAINT appointment_valid_interval CHECK (
  "blockStartsAt" <= "startsAt" AND "startsAt" < "endsAt" AND "endsAt" <= "blockEndsAt"
  AND "durationMinutes" > 0 AND "priceMinor" >= 0
);
ALTER TABLE "Appointment" ADD CONSTRAINT appointment_customer_or_guest CHECK (
  "customerMembershipId" IS NOT NULL OR ("guestName" IS NOT NULL AND "guestEmail" IS NOT NULL)
);
ALTER TABLE "Service" ADD CONSTRAINT service_positive_values CHECK (
  "durationMinutes" BETWEEN 5 AND 480 AND "priceMinor" >= 0
  AND "bufferBeforeMinutes" BETWEEN 0 AND 120 AND "bufferAfterMinutes" BETWEEN 0 AND 120
);
ALTER TABLE "StaffService" ADD CONSTRAINT staff_service_positive_overrides CHECK (
  ("priceOverrideMinor" IS NULL OR "priceOverrideMinor" >= 0)
  AND ("durationOverrideMinutes" IS NULL OR "durationOverrideMinutes" BETWEEN 5 AND 480)
);
ALTER TABLE "WorkingHours" ADD CONSTRAINT working_hours_valid CHECK (
  "weekday" BETWEEN 0 AND 6 AND "startTime" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
  AND "endTime" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND "startTime" < "endTime"
);
ALTER TABLE "BreakTime" ADD CONSTRAINT break_time_valid CHECK (
  "weekday" BETWEEN 0 AND 6 AND "startTime" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
  AND "endTime" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND "startTime" < "endTime"
);
ALTER TABLE "TimeOff" ADD CONSTRAINT time_off_valid CHECK ("startsAt" < "endsAt");
ALTER TABLE "Invoice" ADD CONSTRAINT invoice_amounts_valid CHECK (
  "subtotalMinor" >= 0 AND "taxMinor" >= 0 AND "totalMinor" = "subtotalMinor" + "taxMinor"
);
ALTER TABLE "UsageCounter" ADD CONSTRAINT usage_nonnegative CHECK (count >= 0);
ALTER TABLE "Tenant" ADD CONSTRAINT tenant_booking_settings_valid CHECK (
  "bookingLeadTimeMinutes" >= 0 AND "maxAdvanceBookingDays" BETWEEN 1 AND 365
  AND "cancellationWindowHours" >= 0 AND "slotIntervalMinutes" BETWEEN 5 AND 120
);

-- Tenant foreign keys are declared in Prisma and created by the initial migration.

ALTER TABLE "Appointment" ADD CONSTRAINT appointment_rescheduled_same_tenant
FOREIGN KEY ("tenantId", "rescheduledFromId") REFERENCES "Appointment"("tenantId", "id");
