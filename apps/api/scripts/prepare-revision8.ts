/** Классификация существующих партнёрских диалогов. По умолчанию — только отчёт. */
import { PrismaClient } from "@prisma/client";
import {
  samePartnerContact,
  isPartnerBusinessName,
} from "../src/lib/revision8";
const prisma = new PrismaClient();
try {
  const partners = await prisma.partner.findMany({
    select: { name: true, contact: true, phoneNorm: true },
  });
  const conversations = await prisma.conversation.findMany({
    where: { kind: "LEAD" },
    select: {
      id: true,
      contactName: true,
      contactHandle: true,
      clientId: true,
    },
  });
  const matches = conversations.filter(
    (c) =>
      isPartnerBusinessName(c.contactName) ||
      partners.some((p) =>
        samePartnerContact({ name: c.contactName, phone: c.contactHandle }, p),
      ),
  );
  // Названных заказчиком людей определяем только при единственном совпадении.
  const norm = (name: string | null) =>
    name?.trim().toLowerCase().replace(/ё/g, "е") ?? "";
  let ambiguous = 0;
  for (const name of ["миросла", "мирослава", "василий"]) {
    const candidates = conversations.filter(
      (c) => norm(c.contactName) === name,
    );
    const identities = new Set(candidates.map((c) => c.clientId ?? c.id));
    if (identities.size === 1)
      for (const c of candidates) {
        if (!matches.some((m) => m.id === c.id)) matches.push(c);
      }
    else if (identities.size > 1) ambiguous += candidates.length;
  }
  const clientIds = matches
    .map((c) => c.clientId)
    .filter((id): id is string => !!id);
  const deals = clientIds.length
    ? await prisma.deal.findMany({
        where: {
          clientId: { in: clientIds },
          amount: 0,
          stage: { kind: "OPEN", isJunk: false },
          items: { none: {} },
          payments: { none: {} },
        },
        select: { id: true, pipelineId: true },
      })
    : [];
  const junk = await prisma.stage.findMany({
    where: { isJunk: true },
    select: { id: true, pipelineId: true },
  });
  const toMove = deals.filter((d) =>
    junk.some((s) => s.pipelineId === d.pipelineId),
  );
  console.log(
    JSON.stringify(
      {
        mode: process.argv.includes("--apply") ? "apply" : "dry-run",
        partnerConversations: matches.length,
        emptyLeadsToJunk: toMove.length,
        unmoved: deals.length - toMove.length,
        ambiguousNamedContacts: ambiguous,
      },
      null,
      2,
    ),
  );
  if (process.argv.includes("--apply")) {
    await prisma.$transaction(async (tx) => {
      await tx.conversation.updateMany({
        where: { id: { in: matches.map((c) => c.id) }, kind: "LEAD" },
        data: { kind: "PARTNER" },
      });
      for (const d of toMove)
        await tx.deal.updateMany({
          where: {
            id: d.id,
            amount: 0,
            stage: { kind: "OPEN", isJunk: false },
            items: { none: {} },
            payments: { none: {} },
          },
          data: {
            stageId: junk.find((s) => s.pipelineId === d.pipelineId)!.id,
            acceptedAt: null,
          },
        });
    });
    console.log(
      "Партнёрские диалоги исключены из лидов. Заказы с услугами и оплатами сохранены.",
    );
  }
} finally {
  await prisma.$disconnect();
}
