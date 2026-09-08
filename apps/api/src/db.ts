import { PrismaClient } from "@prisma/client";

// Единственный экземпляр Prisma на процесс (в dev с --watch переиспользуем глобальный).
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: ["warn", "error"],
  });

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;
