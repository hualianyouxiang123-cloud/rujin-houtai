-- Archived customers may reuse their contact details after explicit confirmation.
-- Active and paused customers must remain unique, including concurrent requests.
CREATE UNIQUE INDEX "Customer_active_phoneHash_key"
ON "Customer"("phoneHash")
WHERE "phoneHash" IS NOT NULL
  AND "deletedAt" IS NULL
  AND "status" <> 'ARCHIVED';

CREATE UNIQUE INDEX "Customer_active_wechatHash_key"
ON "Customer"("wechatHash")
WHERE "wechatHash" IS NOT NULL
  AND "deletedAt" IS NULL
  AND "status" <> 'ARCHIVED';
