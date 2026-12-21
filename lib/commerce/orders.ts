import "server-only";

import { GiftCardStatus, OrderStatus, PaymentStatus, Prisma, ProductType } from "@prisma/client";
import { buildPurchaseEvent } from "@/lib/analytics/ecommerce";
import { recordAuditLog } from "@/lib/audit";
import { generateGiftCardCode } from "@/lib/commerce/gift-cards";
import { emitModuleEvent } from "@/lib/events/emit";
import { queueOrderReceiptEmail } from "@/lib/email";
import { prisma } from "@/lib/prisma";
import { canSettleCanceledGalleryOrder } from "@/lib/portfolio/selection-policy";
import { getCurrentSiteId } from "@/lib/site";

type CommerceTx = Prisma.TransactionClient;

type OrderWithItems = Prisma.OrderGetPayload<{
  include: {
    giftCardRedemptions: true;
    items: {
      include: {
        product: true;
        variant: true;
      };
    };
  };
}>;

type OrderTransitionOptions = {
  actorEmail?: string;
  fulfillmentCarrier?: string;
  fulfillmentTrackingNumber?: string;
  providerConfirmed?: boolean;
};

type IssuedPurchasedGiftCard = {
  amountCents: number;
  code: string;
  currency: string;
  giftCardId: string;
  orderItemId: string;
  recipientEmail: string;
};

function providerConfirmedStatus(status: OrderStatus) {
  return status === OrderStatus.PAID || status === OrderStatus.REFUNDED;
}

export const orderStatusTransitions: Record<OrderStatus, OrderStatus[]> = {
  [OrderStatus.DRAFT]: [OrderStatus.PENDING, OrderStatus.CANCELED],
  [OrderStatus.PENDING]: [OrderStatus.PAID, OrderStatus.CANCELED],
  [OrderStatus.PAID]: [OrderStatus.FULFILLED, OrderStatus.REFUNDED],
  [OrderStatus.FULFILLED]: [OrderStatus.REFUNDED],
  [OrderStatus.CANCELED]: [],
  [OrderStatus.REFUNDED]: []
};

export function nextOrderStatuses(status: OrderStatus, options: OrderTransitionOptions = {}) {
  const allowed = orderStatusTransitions[status];
  if (options.providerConfirmed) return allowed;
  return allowed.filter((candidate) => !providerConfirmedStatus(candidate));
}

function assertAllowedOrderStatusTransition(current: OrderStatus, next: OrderStatus, options: OrderTransitionOptions = {}) {
  if (current === next) return;

  if (!orderStatusTransitions[current].includes(next)) {
    throw new Error(`Cannot change ${current.toLowerCase()} to ${next.toLowerCase()}.`);
  }

  if (providerConfirmedStatus(next) && !options.providerConfirmed) {
    throw new Error(`Cannot mark an order ${next.toLowerCase()} until provider confirmation is recorded.`);
  }
}

async function syncDefaultVariantMirror(
  tx: CommerceTx,
  variant: { id: string; isDefault: boolean; productId: string } | null
) {
  if (!variant?.isDefault) return;

  const updatedVariant = await tx.productVariant.findUnique({
    where: { id: variant.id },
    select: { inventoryQuantity: true }
  });

  if (!updatedVariant) return;

  await tx.product.update({
    where: { id: variant.productId },
    data: { inventoryQuantity: updatedVariant.inventoryQuantity }
  });
}

async function decrementInventoryForPaidOrder(tx: CommerceTx, order: OrderWithItems) {
  for (const item of order.items) {
    if (item.variant) {
      if (!item.variant.trackInventory) continue;

      const updated = await tx.productVariant.updateMany({
        where: {
          id: item.variant.id,
          trackInventory: true,
          inventoryQuantity: { gte: item.quantity }
        },
        data: { inventoryQuantity: { decrement: item.quantity } }
      });

      if (updated.count !== 1) {
        throw new Error(`Not enough inventory is available for ${item.name}.`);
      }

      await syncDefaultVariantMirror(tx, item.variant);
      continue;
    }

    if (!item.product.trackInventory) continue;

    const updated = await tx.product.updateMany({
      where: {
        id: item.productId,
        trackInventory: true,
        inventoryQuantity: { gte: item.quantity }
      },
      data: { inventoryQuantity: { decrement: item.quantity } }
    });

    if (updated.count !== 1) {
      throw new Error(`Not enough inventory is available for ${item.name}.`);
    }
  }
}

async function syncPaymentsForOrderStatus(tx: CommerceTx, orderId: string, status: OrderStatus) {
  if (status === OrderStatus.PAID) {
    await tx.payment.updateMany({
      where: {
        orderId,
        status: { in: [PaymentStatus.PENDING, PaymentStatus.AUTHORIZED] }
      },
      data: { status: PaymentStatus.PAID }
    });
  }

  if (status === OrderStatus.REFUNDED) {
    await tx.payment.updateMany({
      where: {
        orderId,
        status: { in: [PaymentStatus.PAID, PaymentStatus.AUTHORIZED, PaymentStatus.PENDING] }
      },
      data: { status: PaymentStatus.REFUNDED }
    });
  }

  if (status === OrderStatus.CANCELED) {
    await tx.payment.updateMany({
      where: {
        orderId,
        status: PaymentStatus.PENDING
      },
      data: { status: PaymentStatus.FAILED }
    });
  }
}

async function consumeCouponRedemptionForPaidOrder(tx: CommerceTx, order: { couponId: string | null; siteId: string }) {
  if (!order.couponId) return;

  for (let attempt = 0; attempt < 4; attempt += 1) {
    const coupon = await tx.coupon.findFirst({
      where: { id: order.couponId, siteId: order.siteId },
      select: {
        id: true,
        isActive: true,
        maxRedemptions: true,
        redemptionCount: true
      }
    });

    if (!coupon || !coupon.isActive) {
      throw new Error("The applied coupon is no longer available.");
    }

    if (coupon.maxRedemptions !== null && coupon.redemptionCount >= coupon.maxRedemptions) {
      throw new Error("The applied coupon has reached its redemption limit.");
    }

    const claimed = await tx.coupon.updateMany({
      where: {
        id: coupon.id,
        redemptionCount: coupon.redemptionCount
      },
      data: { redemptionCount: { increment: 1 } }
    });

    if (claimed.count === 1) return;
  }

  throw new Error("Could not confirm coupon redemption. Please retry.");
}

async function restoreGiftCardRedemptionsForCanceledOrder(
  tx: CommerceTx,
  redemptions: { amountCents: number; giftCardId: string; id: string; restoredAt: Date | null }[]
) {
  const restoredAt = new Date();

  for (const redemption of redemptions) {
    if (redemption.restoredAt) continue;

    const marked = await tx.giftCardRedemption.updateMany({
      where: { id: redemption.id, restoredAt: null },
      data: { restoredAt }
    });
    if (marked.count !== 1) continue;

    await tx.giftCard.update({
      where: { id: redemption.giftCardId },
      data: { balanceCents: { increment: redemption.amountCents } }
    });
  }
}

async function issueGiftCardsForPaidOrder(tx: CommerceTx, order: OrderWithItems): Promise<IssuedPurchasedGiftCard[]> {
  const issued: IssuedPurchasedGiftCard[] = [];

  for (const item of order.items) {
    if (item.product.type !== ProductType.GIFT_CARD || item.lineTotalCents <= 0) continue;

    const existing = await tx.giftCard.findUnique({
      where: { saleOrderItemId: item.id },
      select: { id: true }
    });
    if (existing) continue;

    const recipientEmail = item.giftCardRecipientEmail || order.customerEmail;
    const giftCard = await tx.giftCard.create({
      data: {
        balanceCents: item.lineTotalCents,
        code: await generateGiftCardCode(tx, order.siteId),
        currency: order.currency,
        initialAmountCents: item.lineTotalCents,
        note: item.giftCardMessage,
        purchaserEmail: order.customerEmail,
        purchaserName: order.customerName,
        recipientEmail,
        recipientName: item.giftCardRecipientName || order.customerName,
        saleOrderItemId: item.id,
        siteId: order.siteId,
        status: GiftCardStatus.ACTIVE
      },
      select: {
        balanceCents: true,
        code: true,
        currency: true,
        id: true,
        recipientEmail: true,
        saleOrderItemId: true
      }
    });

    issued.push({
      amountCents: giftCard.balanceCents,
      code: giftCard.code,
      currency: giftCard.currency,
      giftCardId: giftCard.id,
      orderItemId: giftCard.saleOrderItemId || item.id,
      recipientEmail: giftCard.recipientEmail
    });
  }

  return issued;
}

export async function updateOrderStatus(input: {
  actorEmail?: string;
  fulfillmentCarrier?: string;
  fulfillmentTrackingNumber?: string;
  orderId: string;
  status: OrderStatus;
  siteId?: string;
  providerConfirmed?: boolean;
  expiredCheckoutId?: string;
}) {
  const siteId = input.siteId || (await getCurrentSiteId());
  const providerConfirmed = input.providerConfirmed ?? false;
  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${input.orderId} AND "siteId" = ${siteId} FOR UPDATE`;
    const order = await tx.order.findFirst({
      where: { id: input.orderId, siteId },
      include: {
        coupon: true,
        gallerySelectionPurchase: { select: { id: true } },
        payments: true,
        giftCardRedemptions: true,
        items: {
          include: {
            product: true,
            variant: true
          }
        }
      }
    });

    if (!order) throw new Error("Order not found.");
    const verifiedLateGalleryPayment = canSettleCanceledGalleryOrder({ isGallery: Boolean(order.gallerySelectionPurchase), providerConfirmed, targetStatus: input.status, order });
    if (!verifiedLateGalleryPayment) assertAllowedOrderStatusTransition(order.status, input.status, { providerConfirmed });

    const becamePaid = input.status === OrderStatus.PAID && order.status !== OrderStatus.PAID;
    const becameCanceled = input.status === OrderStatus.CANCELED && order.status !== OrderStatus.CANCELED;
    const becameFulfilled = input.status === OrderStatus.FULFILLED && order.status !== OrderStatus.FULFILLED;

    if (becamePaid) {
      if (!order.couponReservedAt) await consumeCouponRedemptionForPaidOrder(tx, order);
      // Extras select more images from an already purchased package, not new package inventory.
      if (!order.gallerySelectionPurchase) await decrementInventoryForPaidOrder(tx, order);
    }

    if (becameFulfilled && !order.items.some((item) => item.product.requiresShipping || item.product.type === ProductType.PHYSICAL)) {
      throw new Error("Only orders with physical products can be fulfilled.");
    }

    if (becameCanceled) {
      await restoreGiftCardRedemptionsForCanceledOrder(tx, order.giftCardRedemptions);
    }
    // Only release once the processor confirms this checkout is no longer payable.
    const releaseCoupon = input.status === "CANCELED" && order.couponId && order.couponReservedAt &&
      Boolean(input.expiredCheckoutId && order.payments.some(payment => payment.externalCheckoutSession === input.expiredCheckoutId) &&
        order.payments.every(payment => payment.status === "FAILED"));
    if (releaseCoupon) await tx.coupon.updateMany({
      where: { id: order.couponId!, siteId, redemptionCount: { gt: 0 } },
      data: { redemptionCount: { decrement: 1 } },
    });

    const issuedGiftCards = becamePaid && !order.gallerySelectionPurchase && order.payments.some(payment => payment.providerVerifiedLive === true && payment.status === "PAID") && !order.payments.some(payment => payment.confirmedRefundAt || payment.disputedAt) ? await issueGiftCardsForPaidOrder(tx, order) : [];

    const updatedOrder = await tx.order.update({
      where: { id: order.id },
      data: {
        fulfilledAt: input.status === OrderStatus.FULFILLED ? order.fulfilledAt || new Date() : undefined,
        fulfillmentCarrier: input.status === OrderStatus.FULFILLED ? input.fulfillmentCarrier?.trim() || order.fulfillmentCarrier : undefined,
        fulfillmentTrackingNumber:
          input.status === OrderStatus.FULFILLED ? input.fulfillmentTrackingNumber?.trim() || order.fulfillmentTrackingNumber : undefined,
        status: input.status,
        ...(releaseCoupon && { couponReservedAt: null, couponId: null }),
        placedAt: input.status === OrderStatus.PAID ? order.placedAt || new Date() : undefined
      },
      include: { payments: true }
    });

    await syncPaymentsForOrderStatus(tx, order.id, input.status);

    return {
      becamePaid,
      becameFulfilled,
      issuedGiftCards,
      order: updatedOrder,
      sourceOrder: order
    };
  });

  if (result.becamePaid) {
    await Promise.all([
      queueOrderReceiptEmail(result.order),
      ...result.issuedGiftCards.map((giftCard) =>
        recordAuditLog({
          action: "gift_card.issued",
          actor: null,
          metadata: {
            amountCents: giftCard.amountCents,
            currency: giftCard.currency,
            orderNumber: result.order.orderNumber,
            recipientEmail: giftCard.recipientEmail,
            source: "paid_order"
          },
          siteId: result.order.siteId,
          targetId: giftCard.giftCardId,
          targetLabel: giftCard.giftCardId,
          targetType: "gift_card"
        })
      ),
      emitModuleEvent("order.paid", {
        siteId: result.order.siteId,
        actorEmail: result.order.customerEmail,
        currency: result.order.currency,
        idempotencyKey: `order:${result.order.id}:paid`,
        metadata: {
          ...buildPurchaseEvent({
            coupon: result.sourceOrder.coupon?.code || undefined,
            currency: result.order.currency,
            items: result.sourceOrder.items.map((item) => ({
              item_id: item.productId,
              item_name: item.name,
              item_variant: item.variant && !item.variant.isDefault ? item.variant.name : undefined,
              price: Number((item.unitPriceCents / 100).toFixed(2)),
              quantity: item.quantity
            })),
            totalCents: result.order.totalCents,
            transactionId: result.order.orderNumber
          }),
          orderNumber: result.order.orderNumber,
          paymentProvider: result.order.payments[0]?.provider || ""
        },
        relatedId: result.order.id,
        relatedType: "order",
        valueCents: result.order.totalCents
      })
    ]);
  }

  if (result.becameFulfilled) {
    await emitModuleEvent("order.fulfilled", {
      siteId: result.order.siteId,
      actorEmail: input.actorEmail || "",
      currency: result.order.currency,
      idempotencyKey: `order:${result.order.id}:fulfilled`,
      metadata: {
        carrier: result.order.fulfillmentCarrier,
        fulfilledAt: result.order.fulfilledAt?.toISOString() || "",
        orderNumber: result.order.orderNumber,
        trackingNumber: result.order.fulfillmentTrackingNumber
      },
      relatedId: result.order.id,
      relatedType: "order",
      valueCents: result.order.totalCents
    });
  }

  if (input.providerConfirmed && input.status === OrderStatus.PAID && result.order.printLabName === "WHCC" && (result.order.orderNumber.startsWith("PR-") || result.order.orderNumber.startsWith("PHOTO-"))) {
    const { fulfillPaidPrint } = await import("@/lib/prints/checkout");
    await fulfillPaidPrint(siteId, result.order.id);
  }
  return result.order;
}
