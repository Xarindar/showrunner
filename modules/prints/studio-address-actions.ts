
"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getSiteSettings } from "@/lib/site";
import { shippingCountries } from "@/lib/prints/shipping-countries";
import { printAddressFromForm } from "@/lib/prints/studio-print-details";

type AddressResult = { error?: string; message?: string; revision?: number };

export async function saveStudioPrintAddress(_previous: AddressResult, form: FormData): Promise<AddressResult> {
  await requireAdmin("settings:update");
  const { siteId } = await getSiteSettings();
  const revision = Number(form.get("revision"));
  const address = printAddressFromForm(form);
  if (!address.success || !shippingCountries.some(country => country.code === address.data.country)) {
    return { error: "Enter a complete studio shipping address." };
  }
  try {
    if (revision === 0) {
      await prisma.whccStudioSettings.create({ data: { siteId, address: address.data } });
    } else {
      const saved = await prisma.whccStudioSettings.updateMany({
        where: { siteId, revision }, data: { address: address.data, revision: { increment: 1 } },
      });
      if (!saved.count) return { error: "The studio address changed. Reload this page before saving." };
    }
    revalidatePath("/admin/modules/settings/whcc");
    return { message: "Studio address saved.", revision: revision + 1 };
  } catch {
    return { error: "Could not save the studio address. Reload this page and try again." };
  }
}
