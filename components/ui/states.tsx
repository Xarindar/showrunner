import type { HTMLAttributes } from "react";
import { Inbox, Upload } from "lucide-react";
import { Button } from "./button";
import { cx } from "./utils";

type SkeletonProps = HTMLAttributes<HTMLSpanElement> & {
  width?: "short" | "medium" | "long" | "full";
};

export function SkeletonLine({ className, width = "full", ...props }: SkeletonProps) {
  return <span className={cx("ui-skeleton-line", `ui-skeleton-${width}`, className)} {...props} />;
}

export function SkeletonBlock({ className, ...props }: HTMLAttributes<HTMLSpanElement>) {
  return <span className={cx("ui-skeleton-block", className)} {...props} />;
}

type EmptyStateProps = HTMLAttributes<HTMLDivElement> & {
  description?: string;
  title: string;
};

export function EmptyState({ children, className, description, title, ...props }: EmptyStateProps) {
  return (
    <div className={cx("ui-empty-state", className)} {...props}>
      <Inbox size={20} aria-hidden="true" />
      <span>
        <strong>{title}</strong>
        <small>{description || ""}</small>
      </span>
      {children}
    </div>
  );
}

export function MediaDirectoryEmpty({ onUpload }: { onUpload?: () => void }) {
  return <div className="ui-media-directory-empty">
    <h3>No assets in this directory</h3>
    {onUpload && <Button type="button" size="sm" onClick={onUpload}><Upload aria-hidden="true" size={15} /> Upload</Button>}
  </div>;
}

type StatTileProps = HTMLAttributes<HTMLDivElement> & {
  detail: string;
  href?: string;
  label: string;
  value: string | number;
};

export function StatTile({ className, detail, href, label, value, ...props }: StatTileProps) {
  const content = (
    <>
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{detail}</small>
    </>
  );

  if (href) {
    return (
      <a className={cx("ui-stat-tile", className)} href={href}>
        {content}
      </a>
    );
  }

  return (
    <div className={cx("ui-stat-tile", className)} {...props}>
      {content}
    </div>
  );
}
