/**
 * The JEBI Partner mark: the logo's tag in one colour (currentColor) with the seed cut out, the same
 * geometry as design/logo (tag path and seed). Used next to "JEBI Partner" wherever a creator JEBI
 * vetted itself is shown (CallGetResponse.creator.partner); it is not a DOJANG verification.
 */
export const PARTNER_LABEL = 'JEBI Partner';

const TAG = 'M3.2 0H37.6a1.6 1.6 0 0 1 1.3 2.5L33.6 10l5.3 7.5a1.6 1.6 0 0 1-1.3 2.5H3.2A3.2 3.2 0 0 1 0 16.8V3.2A3.2 3.2 0 0 1 3.2 0Z';
const SEED = 'M4.7 10a2.7 2.7 0 1 0 5.4 0a2.7 2.7 0 1 0 -5.4 0Z';

export function PartnerMark({ width = 18, className }: { width?: number; className?: string }) {
  return (
    <svg className={className} width={width} height={width / 2} viewBox="0 0 40 20" aria-hidden="true" focusable="false" style={{ display: 'block', flex: 'none' }}>
      <path fillRule="evenodd" d={`${TAG} ${SEED}`} fill="currentColor" />
    </svg>
  );
}
