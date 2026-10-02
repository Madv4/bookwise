ALTER TABLE "Appointment" ADD COLUMN "currency" TEXT NOT NULL DEFAULT 'INR',
ADD COLUMN "serviceName" TEXT NOT NULL DEFAULT '';
UPDATE "Appointment" AS a SET "currency" = s."currency", "serviceName" = s."name"
FROM "Service" AS s WHERE s."id" = a."serviceId" AND s."tenantId" = a."tenantId";
