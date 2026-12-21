"use client";

import { useState } from "react";
import Link from "next/link";
import {
  Award, Building2, ChartNoAxesColumn, ChevronRight, CodeXml, CreditCard, ListPlus, HardDrive,
  Image as ImageIcon, Mail, Palette, PanelLeft, Printer, Search, ShieldCheck, Tag, Users
} from "lucide-react";
import { Input } from "@/components/ui/field";
import styles from "./settings.module.css";

export function SettingsList({ businessName, contactEmail, showExtras, hasAccessSettings }: {
  businessName: string;
  contactEmail: string;
  showExtras: boolean;
  hasAccessSettings: boolean;
}) {
  const [query, setQuery] = useState("");
  const terms = query.toLowerCase().trim().split(/\s+/);
  const groups = [
    {
      title: "Sales",
      items: [
        { icon: CreditCard, title: "Payments", detail: "Payment accounts, checkout and coupons", href: "/admin/modules/payments?from=settings", keywords: "stripe square paypal tax discount card getting paid" },
        { icon: Printer, title: "Print orders", detail: "Print lab and shipping address", href: "/admin/modules/settings/whcc", keywords: "whcc order status fulfillment delivery" },
        { icon: Tag, title: "Print pricing", detail: "Default markup and price rounding", href: "?section=pricing", keywords: "whcc cost prices profit percentage .99" },
        { icon: ListPlus, title: "Session extras", detail: "Extra photos, locations and outfits", href: "/admin/modules/settings/modules?section=extras", keywords: "gallery galleries portfolio prices pricing digital downloads extra photo outfit changes add-ons addons", hidden: !showExtras }
      ]
    },
    {
      title: "Business",
      items: [
        { icon: Building2, title: "Business details", detail: businessName, href: "?section=business", keywords: "name contact email " + contactEmail },
        { icon: ImageIcon, title: "Logos", detail: "Website and email headers", href: "?section=logos", keywords: "brand image upload" },
        { icon: Palette, title: "Appearance", detail: "Brand color and style", href: "?section=theme", keywords: "theme preset website booking portal" },
        { icon: Mail, title: "Email", detail: "Sending account and replies", href: "/admin/modules/settings/email", keywords: "smtp gmail ionos provider sender reply address" },
        { icon: Users, title: "Client statuses", detail: "Labels and the default for new clients", href: "/admin/modules/settings/modules", keywords: "module settings order booked paid" },
        { icon: Award, title: "VIP clients", detail: "Badges and qualification rules", href: "/admin/modules/settings/modules?section=vip", keywords: "loyalty appointments spend customer" }
      ]
    },
    {
      title: "Administration",
      items: [
        { icon: PanelLeft, title: "Sidebar tools", detail: "Choose which tools are available", href: "?section=tools", keywords: "enable disable modules navigation" },
        { icon: ShieldCheck, title: "Record access", detail: "Choose what each team role can see", href: "?section=access", keywords: "permissions privacy staff photographer own records", hidden: !hasAccessSettings }
      ]
    },
    {
      title: "Advanced",
      items: [
        { icon: ChartNoAxesColumn, title: "Analytics and privacy", detail: "Tracking IDs and data retention", href: "?section=analytics", keywords: "ga4 google ads search console meta pixel verification" },
        { icon: HardDrive, title: "Media storage", detail: "Where uploads are stored", href: "?section=storage", keywords: "mode driver server s3 cloudflare r2 assets" },
        { icon: CodeXml, title: "Developer settings", detail: "Embeds and public API keys", href: "?section=developer", keywords: "origins widgets revoke" }
      ]
    }
  ].map(group => ({
    ...group,
    items: group.items.filter(item => {
      const text = [group.title, item.title, item.detail, item.keywords].join(" ").toLowerCase();
      return !item.hidden && terms.every(term => text.includes(term));
    })
  })).filter(group => group.items.length);

  return <div className={styles.directory}>
    <label className="ui-settings-search">
      <Search aria-hidden="true" size={17} />
      <Input type="search" aria-label="Search settings" placeholder="Search settings" value={query}
        onChange={event => setQuery(event.target.value)} />
    </label>
    <nav aria-label="Settings sections" className={styles.groups}>
      {groups.map(group => <section key={group.title}>
        <h2>{group.title}</h2>
        <div className={styles.list}>
          {group.items.map(({ icon: Icon, title, href, detail }) => (
            <Link key={href} href={href} className={styles.row}>
              <Icon aria-hidden="true" size={19} strokeWidth={1.75} />
              <span className={styles.copy}><strong>{title}</strong><span>{detail}</span></span>
              <ChevronRight aria-hidden="true" size={16} />
            </Link>
          ))}
        </div>
      </section>)}
    </nav>
    <div role="status" className={groups.length ? "ui-sr-only" : undefined}>
      {!groups.length ? "No settings found. Try “print”, “email” or “logo”." :
        query.trim() ? groups.reduce((count, group) => count + group.items.length, 0) + " matching settings" : ""}
    </div>
  </div>;
}
