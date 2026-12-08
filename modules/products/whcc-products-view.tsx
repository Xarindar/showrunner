import Link from "next/link";
import { ArrowLeft, Pencil, Plus, RefreshCw } from "lucide-react";
import { ButtonAnchor, ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Pagination } from "@/components/ui/pagination";
import { Table } from "@/components/ui/table";
import { TableFilterBar } from "@/components/ui/table-filter-bar";
import { tablePageSize } from "@/lib/admin-table-pagination";
import { formatMoney } from "@/lib/format";
import { accountProducts, defaultProductCost, productDetail } from "@/lib/prints/catalog";
import { retailCents, studioOffers, type StudioOffer } from "@/lib/prints/pricing";
import { livePrintsEnabled } from "@/lib/prints/provider";
import { prisma } from "@/lib/prisma";
import { PrintPricingForm, RetryPrintHandoff } from "@/modules/prints/pricing-form";
import { AdminMobileHeaderSlot } from "@/shell/admin-mobile-header";
import studioStyles from "@/modules/scheduling/service-editor.module.css";

const settingsPath = "/admin/modules/settings/whcc";

export type WhccProductParams = { q?: string; status?: string; page?: string; pageSize?: string; ref?: string };

type CatalogProduct = Awaited<ReturnType<typeof accountProducts>>[number];
type PrintProduct = Pick<CatalogProduct, "ref" | "name"> & { completion?: CatalogProduct["completion"]; offers: StudioOffer[] };

function optionPrice(offer: StudioOffer, markup: number | null) {
  const cents = retailCents(offer, markup);
  if (cents === null) return "Price needed";
  return `${offer.dynamic && offer.fixedCents === null ? "From " : ""}${formatMoney(cents, "USD")}`;
}

export async function WhccProductsView({ siteId, params }: {
  siteId: string;
  params: WhccProductParams;
}) {
  function whccHref(values: WhccProductParams = {}) {
    const query = new URLSearchParams();
    for (const [name, value] of Object.entries(values)) {
      if (typeof value === "string" && value) query.set(name, value);
    }
    return query.size ? `${settingsPath}?${query}` : settingsPath;
  }

  const ref = typeof params.ref === "string" && /^[\w-]{1,100}$/.test(params.ref) ? params.ref : undefined;
  const connection = Promise.all([
    livePrintsEnabled(siteId),
    prisma.whccConnection.findUnique({ where: { siteId }, select: { mocked: true } })
  ]).then(([live, test]) => live || Boolean(test && !test.mocked));

  const [pricing, connected, detail, catalog, pending] = await Promise.all([
    prisma.printPricing.findUnique({ where: { siteId } }),
    connection,
    ref ? connection.then(active => active ? productDetail(siteId, ref).catch(() => null) : null) : null,
    ref ? [] : connection.then(active => active ? accountProducts(siteId).catch(() => null) : []),
    ref ? [] : prisma.order.findMany({
      where: { siteId, status: "PAID", printLabName: "WHCC", printLabHandoffAt: null },
      select: { id: true, orderNumber: true },
      take: 100,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }]
    })
  ]);

  const offers = studioOffers.parse(pricing?.offers ?? []);
  const revision = pricing?.revision ?? 0;
  const markup = pricing?.markupBps ?? null;

  if (ref) {
    const options = offers.filter(offer => offer.ref === ref);
    const configured = options.find(offer => offer.dynamic);
    const currentCost = detail?.completion === "api" ? await defaultProductCost(siteId, ref).catch(() => null) : null;
    const name = detail?.name ?? options[0]?.name ?? "WHCC product";
    const backHref = whccHref({ q: params.q, status: params.status, page: params.page, pageSize: params.pageSize });
    return (
      <div className={`${studioStyles.page} stack product-studio-page product-editor-page service-editor-page has-mobile-shell-header`}>
        <AdminMobileHeaderSlot backHref={backHref} title={name} />
        <header className="page-header service-studio-header">
          <div className={studioStyles.heading}>
            <ButtonLink href={backHref} size="sm" variant="ghost"><ArrowLeft size={15} /> WHCC settings</ButtonLink>
            <h1>{name}</h1>
            {options.length > 0 && <span className="ui-badge ui-badge-success">Configured</span>}
          </div>
        </header>
        {detail && <PrintPricingForm key={detail.ref} detail={detail} revision={revision} markup={markup}
          fixedCents={configured?.fixedCents ?? null} costCents={currentCost ?? configured?.costCents ?? null}
          costIsSaved={currentCost === null && configured?.costCents != null} />}
        <section aria-labelledby="whcc-variants" className="ui-data-table-shell">
          <header className="ui-data-table-titlebar"><h2 id="whcc-variants">Variants</h2></header>
          <Table aria-label="Print variants" tableClassName="ui-data-table">
            <thead><tr><th scope="col">Size</th><th scope="col">Finish</th><th scope="col">Lab cost</th><th scope="col">Retail price</th></tr></thead>
            <tbody>
              {options.map(offer => (
                <tr key={offer.id}><td>{offer.size}</td><td>{offer.finish}</td><td>{offer.costCents === null ? "—" : formatMoney(offer.costCents, "USD")}</td><td>{optionPrice(offer, markup)}</td></tr>
              ))}
              {!options.length && <tr><td colSpan={4}>No variants configured.</td></tr>}
            </tbody>
          </Table>
        </section>
        {!detail && (
          <Card>
            <div className="ui-inline-actions">
              <p>{connected ? "This product is unavailable from the WHCC catalog." : "Connect WHCC to configure this product."}</p>
              {connected && <ButtonAnchor href={whccHref({ ...params, ref })} variant="secondary">Reload product</ButtonAnchor>}
            </div>
          </Card>
        )}
      </div>
    );
  }

  const products = new Map<string, PrintProduct>();
  for (const product of catalog ?? []) products.set(product.ref, { ...product, offers: [] });
  for (const offer of offers) {
    const product = products.get(offer.ref);
    if (product) product.offers.push(offer);
    else products.set(offer.ref, { ref: offer.ref, name: offer.name, offers: [offer] });
  }

  const query = typeof params.q === "string" ? params.q.trim().slice(0, 120) : "";
  const status = params.status === "configured" || params.status === "available" ? params.status : "all";
  const matching = [...products.values()].filter(product =>
    (!query || [product.name, product.ref].some(value => value.toLowerCase().includes(query.toLowerCase()))) &&
    (status === "all" || Boolean(product.offers.length) === (status === "configured"))
  ).sort((a, b) => a.name.localeCompare(b.name) || a.ref.localeCompare(b.ref));
  const pageSize = tablePageSize(params.pageSize);
  const requestedPage = Number(params.page);
  const pageCount = Math.max(1, Math.ceil(matching.length / pageSize));
  const page = Number.isInteger(requestedPage) ? Math.max(1, Math.min(pageCount, requestedPage)) : 1;
  const start = (page - 1) * pageSize;
  const visible = matching.slice(start, start + pageSize);
  const filter = { q: query, status: status === "all" ? undefined : status };

  return (
    <div className="stack">
      <section aria-labelledby="whcc-products" className="ui-data-table-shell">
        <div className="ui-data-table-header">
          <div className="ui-data-table-titlebar">
            <h2 id="whcc-products">WHCC print products</h2>
          </div>
          <TableFilterBar action={settingsPath} clearHref={whccHref()}
            searchId="whcc-product-search" searchPlaceholder="Search WHCC products" searchValue={query} showClear={Boolean(query || status !== "all")}
            selects={[{
              id: "whcc-product-status", label: "Status", name: "status", value: status,
              options: [{ value: "all", label: "All" }, { value: "configured", label: "Configured" }, { value: "available", label: "Available to configure" }]
            }]} />
        </div>
        <Table aria-label="WHCC product catalog" className="ui-data-table-scroll" tableClassName="ui-data-table" mobileLayout="columns">
          <thead>
            <tr><th data-mobile-column scope="col">Product</th><th data-mobile-column scope="col">Status</th><th scope="col">Variants</th><th data-mobile-column scope="col">Actions</th></tr>
          </thead>
          <tbody>
            {visible.map(product => {
              const href = whccHref({ ...filter, ref: product.ref, page: String(page), pageSize: String(pageSize) });
              const action = `${product.offers.length ? "Edit" : "Configure"} ${product.name}`;
              return (
                <tr key={product.ref}>
                  <td data-mobile-column><Link href={href} prefetch={false}><strong>{product.name}</strong></Link></td>
                  <td data-mobile-column>{product.offers.length ? "Configured" : product.completion === "editor" ? "WHCC editor required" : "Available"}</td>
                  <td>{product.offers.some(offer => offer.dynamic) ? "Catalog options" : product.offers.length}</td>
                  <td data-mobile-column>
                    <ButtonLink aria-label={action} title={action} href={href} prefetch={false} size="sm" variant="secondary">
                      {product.offers.length ? <Pencil size={15} aria-hidden="true" /> : <Plus size={15} aria-hidden="true" />}
                    </ButtonLink>
                  </td>
                </tr>
              );
            })}
            {!visible.length && <tr><td colSpan={4}>{query || status !== "all" ? "No products match these filters." : "No WHCC products available."}</td></tr>}
          </tbody>
        </Table>
        {pageCount > 1 && (
          <div className="ui-data-table-footer">
            <Pagination page={page} pageCount={pageCount} pageSize={pageSize} label="WHCC product pages"
              nextHref={whccHref({ ...filter, page: String(Math.min(page + 1, pageCount)) })}
              previousHref={whccHref({ ...filter, page: String(Math.max(page - 1, 1)) })} />
          </div>
        )}
      </section>
      {(!connected || catalog === null) && (
        <Card>
          <div className="ui-inline-actions">
            <p>{connected ? "The WHCC catalog is unavailable." : "Connect a WHCC account in Settings to browse its catalog."}</p>
            {connected && <ButtonAnchor href={whccHref(params)} size="sm" variant="secondary"><RefreshCw size={15} /> Reload catalog</ButtonAnchor>}
          </div>
        </Card>
      )}
      {pending.length > 0 && (
        <section aria-labelledby="whcc-handoff" className="ui-data-table-shell">
          <header className="ui-data-table-titlebar"><h2 id="whcc-handoff">Paid orders awaiting WHCC</h2></header>
          <Table aria-label="Paid orders awaiting WHCC" tableClassName="ui-data-table">
            <thead><tr><th scope="col">Order</th><th scope="col">Actions</th></tr></thead>
            <tbody>{pending.map(order => (
              <tr key={order.id}><td>{order.orderNumber}</td><td><RetryPrintHandoff orderId={order.id} /></td></tr>
            ))}</tbody>
          </Table>
        </section>
      )}
    </div>
  );
}
