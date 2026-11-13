/** Локальная проверка интерфейса на отдельной тестовой базе. Каналы и рассылки не запускаются. */
if (
  !process.env.DATABASE_URL ||
  new URL(process.env.DATABASE_URL).pathname !== "/tiocrm_revision8_test"
)
  throw new Error("Нужна тестовая база");
const { prisma } = await import("../src/db");
const { createApp } = await import("../src/app");
const { seedBase, resetDb } = await import("../src/test/db");
await prisma.staffFeedback.deleteMany();
await prisma.photoAlbum.deleteMany();
await resetDb(prisma);
const { ACQUISITION_SOURCES } = await import("../src/lib/revision8");
await prisma.leadSource.createMany({
  data: ACQUISITION_SOURCES.map((name) => ({ name })),
});
const fixture = await seedBase(prisma);
await prisma.user.upsert({
  where: { email: "qa-revision8@example.test" },
  create: {
    name: "Проверка доработки 8",
    email: "qa-revision8@example.test",
    passwordHash: await Bun.password.hash("Revision8-QA-Only-2026"),
    role: "ADMIN",
  },
  update: { active: true },
});
await prisma.stage.update({
  where: { id: fixture.stages["В работе"].id },
  data: { name: "Цех", isWorkshop: true },
});
await prisma.deal.create({
  data: {
    title: "Белые кроссовки",
    clientId: fixture.clientId,
    pipelineId: fixture.pipeline.id,
    stageId: fixture.stages["В работе"].id,
    amount: 3000,
    ownWorkshop: true,
    readyAt: new Date(Date.now() + 86400000),
    publicToken: "revision8-public-test",
    items: {
      create: [
        {
          productId: fixture.productA.id,
          quantity: 1,
          price: 1000,
          lineTotal: 1000,
          itemName: "Кроссовки",
          itemBrand: "Nike",
          itemColor: "Белый",
        },
        {
          productId: fixture.productB.id,
          quantity: 1,
          price: 2000,
          lineTotal: 2000,
          itemName: "Кроссовки",
          itemBrand: "Nike",
          itemColor: "Белый",
        },
      ],
    },
  },
});
await prisma.photoAlbum.create({ data: { title: "Примеры работ" } });
export default {
  port: 3008,
  hostname: "127.0.0.1",
  fetch: createApp({ logger: false, audit: false }).fetch,
};
