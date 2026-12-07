/** A person: their photo when there is one, else their initial on gold. */
export function Avatar({
  name,
  src,
  large = false,
}: {
  name: string;
  src?: string | null | undefined;
  large?: boolean;
}) {
  const size = large ? "size-24 t-large-title" : "size-8 t-label";
  // Only photos this server keeps: an address set elsewhere could track whoever sees it.
  if (src?.startsWith("/api/avatars/")) {
    return (
      <img
        src={src}
        alt=""
        aria-hidden="true"
        loading="lazy"
        className={`flex-none rounded-full bg-raised-2 object-cover ${size}`}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={`flex flex-none items-center justify-center rounded-full bg-accent text-on-accent ${size}`}
    >
      {name.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}
