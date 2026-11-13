import { expect, test } from "bun:test";
import type { Prisma } from "@prisma/client";
import { awardForDeal } from "./loyalty";

function database(bonusPaid = 0) {
  const operations: {
    id: string;
    type: string;
    amount: number;
    remaining: number;
  }[] = [];
  let account: any = null;
  const db = {
    setting: { findUnique: async () => null },
    deal: {
      findUnique: async () => ({
        id: "order",
        clientId: "client",
        amount: 3000,
        payments: bonusPaid ? [{ method: "BONUS", amount: bonusPaid }] : [],
      }),
    },
    loyaltyTxn: {
      findFirst: async () => operations.find((t) => t.type === "EARN") ?? null,
      create: async ({ data }: any) => {
        const txn = { ...data, id: String(operations.length) };
        operations.push(txn);
        return txn;
      },
    },
    loyaltyAccount: {
      findUnique: async ({ where }: any) =>
        account && (where.clientId === "client" || where.id === account.id)
          ? account
          : null,
      create: async ({ data }: any) => {
        account = {
          ...data,
          id: "account",
          lifetimeSpend: 0,
          balance: 0,
          referredById: null,
        };
        return account;
      },
      findUniqueOrThrow: async () => account,
      update: async ({ data }: any) => {
        account = {
          ...account,
          ...data,
          balance: account.balance + (data.balance?.increment ?? 0),
        };
        return account;
      },
    },
  };
  return {
    db: db as unknown as Prisma.TransactionClient,
    operations,
    getAccount: () => account,
  };
}
test("успех автоматически подключает клиента и начисляет 5% суммы заказа", async () => {
  const fixture = database();
  expect(await awardForDeal(fixture.db, "order")).toBe(150);
  expect(fixture.getAccount().balance).toBe(150);
  expect(await awardForDeal(fixture.db, "order")).toBeNull();
  expect(fixture.operations).toHaveLength(1);
});
test("оплаченная бонусами часть не приносит новые бонусы", async () => {
  const fixture = database(1000);
  expect(await awardForDeal(fixture.db, "order")).toBe(100);
});
