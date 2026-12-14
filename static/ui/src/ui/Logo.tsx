// The BLACKOUT mark: a dark tile with a lamp, and the spaced wordmark. The lamp's amber is the
// one colour that is not a design token: it is the brand, and it reads on both themes.

const LAMP = '#F5A524';

interface Props {
  readonly wordmark?: boolean;
}

export function Logo({ wordmark = true }: Props) {
  return (
    <span className="bk-logo">
      <svg className="bk-logo__mark" viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
        <rect width="20" height="20" rx="5" className="bk-logo__tile" />
        <circle cx="10" cy="10" r="3.6" fill={LAMP} />
      </svg>
      {wordmark && <span className="bk-logo__word">BLACKOUT</span>}
    </span>
  );
}
