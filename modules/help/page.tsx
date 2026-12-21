import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { getPlatformStatus, type PlatformWarningSeverity } from "@/lib/platform-status";
import { getSiteSettings } from "@/lib/site";
import { Badge, ButtonLink, Card, Table } from "@/components/ui";

export const dynamic = "force-dynamic";

const commonWorkflows = [
{
  label: "Add or edit services",
  href: "/admin/modules/services",
  detail: "Edit sessions, prices and included photos."
},
{
  label: "Set appointment rules",
  href: "/admin/modules/appointments/schedule",
  detail: "Manage weekly hours, team resources, blockouts, reminders, and calendar connections."
},
{
  label: "Manage a new booking",
  href: "/admin/modules/appointments",
  detail: "Open the customer, then confirm, cancel, complete, or add internal notes."
},
{
  label: "Review a returning client",
  href: "/admin/modules/clients",
  detail: "Open the client record, then review notes and appointment history."
},
{
  label: "Change homepage copy",
  href: "/admin/modules/content",
  detail: "Edit homepage text and hero image fields, then check the public homepage."
},
{
  label: "Create a client gallery",
  href: "/admin/modules/clients",
  detail: "Open the client and add photos to their session gallery. Check selection options before sharing the private link."
},
{
  label: "Review conversion activity",
  href: "/admin/modules/analytics",
  detail: "See where visitors came from and which actions they took."
}];


export default async function HelpPage() {
  const settings = await getSiteSettings();
  const platformStatus = await getPlatformStatus(settings);
  const warningPriority = { critical: 0, warning: 1, info: 2 } satisfies Record<PlatformWarningSeverity, number>;
  const warnings = [...platformStatus.warnings].sort((left, right) => warningPriority[left.severity] - warningPriority[right.severity]);
  const enabledRoutes = new Set(platformStatus.modules.filter(item => item.enabled).map(item => item.module.href));
  const workflows = commonWorkflows.filter(item => [...enabledRoutes].some(route => item.href === route || item.href.startsWith(route + "/")));

  return (
    <div className="stack">
      <header className="page-header">
        <div>
          <h1>Help</h1>
        </div>
        <ButtonLink href="/admin/modules/settings" variant="secondary">
          Settings
        </ButtonLink>
      </header>

      <Card as="section">
        <div className="page-header">
          <div>
            <h2 className="section-title">Needs attention</h2>
          </div>
        </div>
        {warnings.length ?
        <Table>
            <thead>
              <tr>
                <th>Issue</th>
                <th>What to do</th>
              </tr>
            </thead>
            <tbody>
              {warnings.map((item) =>
            <tr key={`${item.moduleId || "platform"}-${item.title}`}>
                  <td>
                    <strong>{item.title}</strong>
                    {item.severity === "critical" && <Badge tone="danger">Urgent</Badge>}
                  </td>
                  <td>{item.detail} {item.href && <Link href={item.href}>Review {item.title.toLowerCase()}</Link>}</td>
                </tr>
            )}
            </tbody>
          </Table> :

        <p className="empty-state">No issues need attention.</p>
        }
      </Card>

      <Card as="section">
        <h2 className="section-title">Common workflows</h2>
        <Table>
          <tbody>
            {workflows.map((workflow) =>
            <tr key={workflow.label}>
                <td><Link href={workflow.href}>{workflow.label}</Link></td>
                <td>{workflow.detail}</td>
              </tr>
            )}
          </tbody>
        </Table>
      </Card>

      <details className="ui-disclosure">
        <summary>
          <span>If a time is missing from booking</span>
          <small>Quick checklist</small>
          <ChevronDown aria-hidden="true" className="ui-disclosure-caret" size={16} />
        </summary>
        <p className="ui-disclosure-note">
          Check the session is active and the time falls within your booking hours and notice rules. Then check for other bookings or closures.
        </p>
      </details>
    </div>);

}
