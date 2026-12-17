"use client";


export function VideoPrefetch({ urls }: { urls: Array<string | null> }) {
  const unique = [...new Set(urls.filter((u): u is string => Boolean(u)))];
  return (
    <>
      {unique.map((url) => (
        <video
          key={url}
          src={url}
          preload="auto"
          muted
          playsInline
          className="hidden"
          aria-hidden
        />
      ))}
    </>
  );
}
