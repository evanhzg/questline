// A build's picture (5.17.1): its 3D model drawn flat (the thumbnail route), or a dashed outline when it
// has none yet. The picture is decoration: the build's name always stands beside it.

export const thumbHref = (key: string, packKey = "atmons") =>
  `/api/atmons/models/${encodeURIComponent(key)}/thumb${packKey !== "atmons" ? `?pack=${encodeURIComponent(packKey)}` : ""}`;

export function BuildThumb({
  build,
  model,
  packKey = "atmons",
  className,
}: {
  build: string;
  model: boolean;
  packKey?: string;
  className?: string;
}) {
  return model ? (
    // eslint-disable-next-line @next/next/no-img-element -- an SVG drawn by our own route
    <img
      className={`build-thumb${className ? ` ${className}` : ""}`}
      src={thumbHref(build, packKey)}
      alt=""
      loading="lazy"
      decoding="async"
    />
  ) : (
    <span className={`build-thumb none${className ? ` ${className}` : ""}`} aria-hidden="true">
      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.2">
        <path
          d="M10 2.5 17 6.25v7.5L10 17.5 3 13.75v-7.5Zm-7 3.75L10 10l7-3.75M10 10v7.5"
          strokeDasharray="2 2"
        />
      </svg>
    </span>
  );
}
