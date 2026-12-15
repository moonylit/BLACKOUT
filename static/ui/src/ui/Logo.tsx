// The BLACKOUT mark: the amber B monogram and the spaced wordmark. Its amber is the one colour
// that is not a design token. The mark has no ground; the wordmark follows the host theme.

const AMBER = '#F5A524';
const MONOGRAM =
  'M23 18 H57 L77 35 L62 49 L80 66 L58 82 H23 Z M35 30 V43 H53 L63 35 L53 30 Z M35 56 V70 H54 L65 65 L54 56 Z';

interface Props {
  readonly wordmark?: boolean;
}

export function Logo({ wordmark = true }: Props) {
  return (
    <span className="bk-logo">
      {/* The artwork's own 100-unit grid, cropped to the letter's edges. */}
      <svg className="bk-logo__mark" viewBox="23 18 57 64" width="18" height="20" aria-hidden="true">
        <path d={MONOGRAM} fill={AMBER} fillRule="evenodd" />
      </svg>
      {wordmark && <span className="bk-logo__word">BLACKOUT</span>}
    </span>
  );
}
