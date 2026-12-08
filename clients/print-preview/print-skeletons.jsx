/** @param {{ width?: string, height?: string }} props */
export function SkeletonLine({ width, height }) {
  return <span className="skeleton-block skeleton-line" aria-hidden="true"
    style={{ '--skeleton-width': width, '--skeleton-height': height }} />;
}

export function FrameGallerySkeleton() {
  return <div className="print-frames">
    <span className="skeleton-status" role="status">Loading frames</span>
    <div className="print-frames__tools" aria-hidden="true">
      <span className="skeleton-block print-frames-skeleton-search" />
      <div className="print-frames__filters">
        {[0, 1, 2].map(index => <span className="skeleton-block print-frames-skeleton-filter" key={index} />)}
      </div>
    </div>
    <p><SkeletonLine width="8rem" /></p>
    <div className="print-frames__grid" aria-hidden="true">
      {Array.from({ length: 6 }, (_, index) => <div className="print-frame-skeleton" key={index}>
        <span className="skeleton-block print-frame-skeleton-photo" />
        <SkeletonLine width="7.25rem" />
      </div>)}
    </div>
  </div>;
}

export function PrintOptionsSkeleton() {
  return <>
    <span className="skeleton-status" role="status">Loading print options</span>
    <div className="print-wizard__catalog-field" aria-hidden="true">
      <div className="print-wizard__field-heading"><SkeletonLine width="2.25rem" /></div>
      <div className="print-wizard__choices print-wizard__size-buttons">
        {[0, 1, 2, 3].map(size => <span className="skeleton-block print-option-skeleton" key={size} />)}
      </div>
      <SkeletonLine width="5.5rem" />
      <div className="skeleton-block print-option-skeleton" />
    </div>
    <div className="print-wizard__catalog-field" aria-hidden="true">
      <div className="print-wizard__field-heading"><SkeletonLine width="3rem" /></div>
      <div className="skeleton-block print-option-skeleton" />
    </div>
    <div className="print-wizard__editor-total" aria-hidden="true">
      <SkeletonLine width="4.5rem" height="1.5rem" />
      <div className="skeleton-block print-option-skeleton print-option-skeleton-action" />
    </div>
  </>;
}
