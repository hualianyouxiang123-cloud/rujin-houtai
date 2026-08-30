import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { businessDate, dateKey } from "../lib/dates";

const prisma = new PrismaClient();
const DEFAULT_DATE = "2026-07-18";
const REASON = "regular purchases cleared; monthly performance retained";
const NOTE_MARKER = "Regular purchase cleared; performance retained.";

type PurchaseRow = {
  id: string;
  customerId: string;
  salespersonId: string;
  amountCents: bigint;
  specialTicketAmountCents: bigint;
  note: string | null;
};

function argValue(name: string) {
  const prefix = `--${name}=`;
  return process.argv.find((arg) => arg.startsWith(prefix))?.slice(prefix.length);
}

function hasArg(name: string) {
  return process.argv.includes(`--${name}`);
}

function yuan(cents: bigint) {
  const sign = cents < 0n ? "-" : "";
  const abs = cents < 0n ? -cents : cents;
  return `${sign}CNY ${abs / 100n}.${(abs % 100n).toString().padStart(2, "0")}`;
}

function appendNote(note: string | null, marker: string) {
  if (note?.includes(marker)) return note;
  return note && note.trim() ? `${note}\n${marker}` : marker;
}

function regularAmount(row: Pick<PurchaseRow, "amountCents" | "specialTicketAmountCents">) {
  const regular = row.amountCents - row.specialTicketAmountCents;
  return regular > 0n ? regular : 0n;
}

function addToMap(map: Map<string, bigint>, key: string, value: bigint) {
  map.set(key, (map.get(key) ?? 0n) + value);
}

async function summarize(targetDate: Date) {
  const rows = await prisma.purchase.findMany({
    where: { businessDate: targetDate, status: "ACTIVE" },
    select: { id: true, customerId: true, salespersonId: true, amountCents: true, specialTicketAmountCents: true, note: true },
    orderBy: [{ salesperson: { displayName: "asc" } }, { updatedAt: "asc" }],
  });
  const salespersonIds = [...new Set(rows.map((row) => row.salespersonId))];
  const salespeople = await prisma.user.findMany({
    where: { id: { in: salespersonIds } },
    select: { id: true, displayName: true, username: true },
  });
  const salespersonMap = new Map(salespeople.map((person) => [person.id, person]));
  const totals = new Map<string, { records: number; total: bigint; special: bigint; regular: bigint }>();
  for (const row of rows) {
    const current = totals.get(row.salespersonId) ?? { records: 0, total: 0n, special: 0n, regular: 0n };
    current.records += 1;
    current.total += row.amountCents;
    current.special += row.specialTicketAmountCents;
    current.regular += regularAmount(row);
    totals.set(row.salespersonId, current);
  }
  return { rows, totals, salespersonMap };
}

async function main() {
  const dateArg = argValue("date") ?? DEFAULT_DATE;
  const commit = hasArg("commit");
  const targetDate = businessDate(dateArg);
  const targetKey = dateKey(targetDate);
  const { rows, totals, salespersonMap } = await summarize(targetDate);
  const affectedRows = rows.filter((row) => regularAmount(row) > 0n);
  const pureRegularRows = affectedRows.filter((row) => row.specialTicketAmountCents <= 0n);
  const mixedRows = affectedRows.filter((row) => row.specialTicketAmountCents > 0n);
  const adjustmentMap = new Map<string, bigint>();
  for (const row of affectedRows) addToMap(adjustmentMap, row.salespersonId, regularAmount(row));
  const clearedRegularTotal = [...adjustmentMap.values()].reduce((sum, value) => sum + value, 0n);
  const specialBefore = rows.reduce((sum, row) => sum + row.specialTicketAmountCents, 0n);
  const totalBefore = rows.reduce((sum, row) => sum + row.amountCents, 0n);

  console.log(`Mode: ${commit ? "COMMIT" : "DRY_RUN"}`);
  console.log(`Target date: ${targetKey}`);
  console.log(`Active records before: ${rows.length}`);
  console.log(`Total before: ${yuan(totalBefore)} | special before: ${yuan(specialBefore)} | regular to clear: ${yuan(clearedRegularTotal)}`);
  console.log(`Pure regular rows to void: ${pureRegularRows.length}`);
  console.log(`Mixed rows to keep as special only: ${mixedRows.length}`);
  console.log("By salesperson:");
  for (const [salespersonId, total] of [...totals.entries()].sort((a, b) => Number(b[1].regular - a[1].regular))) {
    const person = salespersonMap.get(salespersonId);
    console.log(`- ${person?.displayName ?? salespersonId} (${person?.username ?? "-"}) records=${total.records} total=${yuan(total.total)} special=${yuan(total.special)} regular=${yuan(total.regular)}`);
  }

  if (!commit) {
    console.log("Dry-run only. Re-run with --commit to write changes.");
    return;
  }
  if (affectedRows.length === 0) {
    console.log("No active regular amount found. Nothing to clear.");
    return;
  }

  const now = new Date();
  const noteMarker = `${NOTE_MARKER} date=${targetKey}`;
  await prisma.$transaction(async (tx) => {
    await tx.salesPerformanceAdjustment.createMany({
      data: [...adjustmentMap.entries()].map(([salespersonId, amountCents]) => ({
        salespersonId,
        businessDate: targetDate,
        amountCents,
        dedupeKey: `regular-clear:${targetKey}:${salespersonId}`,
        reason: `${targetKey} ${REASON}`,
      })),
      skipDuplicates: true,
    });
    for (const row of pureRegularRows) {
      await tx.purchase.update({
        where: { id: row.id },
        data: {
          status: "VOIDED",
          regularPaymentMethod: null,
          note: appendNote(row.note, noteMarker),
          version: { increment: 1 },
        },
      });
    }
    for (const row of mixedRows) {
      await tx.purchase.update({
        where: { id: row.id },
        data: {
          amountCents: row.specialTicketAmountCents,
          regularPaymentMethod: null,
          note: appendNote(row.note, noteMarker),
          version: { increment: 1 },
        },
      });
    }
    await tx.dailyClose.updateMany({
      where: { businessDate: targetDate, salespersonId: { in: [...adjustmentMap.keys()] }, status: "CONFIRMED" },
      data: {
        status: "PENDING",
        confirmedAt: null,
        changedAfterConfirmation: true,
        reopenedAt: now,
        version: { increment: 1 },
      },
    });
  }, { timeout: 60000 });

  const after = await prisma.purchase.aggregate({
    where: { businessDate: targetDate, status: "ACTIVE" },
    _count: { _all: true },
    _sum: { amountCents: true, specialTicketAmountCents: true },
  });
  const afterPaymentGroups = await prisma.purchase.groupBy({
    by: ["regularPaymentMethod"],
    where: { businessDate: targetDate, status: "ACTIVE", regularPaymentMethod: { not: null } },
    _sum: { amountCents: true, specialTicketAmountCents: true },
  });
  const activeRegularAfter = afterPaymentGroups.reduce((sum, item) => {
    const amount = (item._sum.amountCents ?? 0n) - (item._sum.specialTicketAmountCents ?? 0n);
    return amount > 0n ? sum + amount : sum;
  }, 0n);
  const adjustments = await prisma.salesPerformanceAdjustment.aggregate({
    where: { businessDate: targetDate, dedupeKey: { startsWith: `regular-clear:${targetKey}:` } },
    _sum: { amountCents: true },
  });
  console.log("Committed.");
  console.log(`Active records after: ${after._count._all}`);
  console.log(`Active total after: ${yuan(after._sum.amountCents ?? 0n)} | special after: ${yuan(after._sum.specialTicketAmountCents ?? 0n)} | active regular after: ${yuan(activeRegularAfter)}`);
  console.log(`Performance adjustments on ${targetKey}: ${yuan(adjustments._sum.amountCents ?? 0n)}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
