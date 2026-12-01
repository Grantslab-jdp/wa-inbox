"use client";
import { useState } from "react";
import type { AdSource } from "@/lib/types";

// Shows which ad (or post) a chat started from, using Meta's referral data.
export function AdSourceCard({ source }: { source: AdSource }) {
  const [open, setOpen] = useState(false);
  const [imgOk, setImgOk] = useState(true);
  const thumb = source.thumbnail_url || source.image_url;
  const link = source.video_url || source.source_url;
  const kind = source.source_type === "ad" ? "From an ad" : `From a ${source.source_type ?? "post"}`;
  return (
    <div className="mx-4 mt-1 mb-0.5 rounded-xl bg-panel border border-line text-xs">
      <button type="button" onClick={() => setOpen((o) => !o)} className="w-full flex items-center gap-2 px-2 py-1.5 text-left" aria-expanded={open}>
        {thumb && imgOk ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={thumb} alt="" onError={() => setImgOk(false)} className="h-8 w-8 rounded object-cover shrink-0" />
        ) : (
          <span className="h-8 w-8 rounded bg-line shrink-0 flex items-center justify-center text-muted">Ad</span>
        )}
        <span className="min-w-0 flex-1">
          <span className="block text-accent font-medium">{kind}</span>
          <span className="block truncate text-text">{source.headline || source.body || "No headline"}</span>
        </span>
        <span className="text-muted shrink-0">{open ? "Less" : "More"}</span>
      </button>
      {open && (
        <div className="px-3 pb-2 space-y-1 text-muted">
          {source.body && <p className="whitespace-pre-wrap text-text">{source.body}</p>}
          <p>
            {source.media_type ? `${source.media_type[0].toUpperCase()}${source.media_type.slice(1)} ad` : "Ad"}
            {source.source_id ? ` · ad ID ${source.source_id}` : ""}
          </p>
          {link && <a href={link} target="_blank" rel="noreferrer" className="text-accent underline">See the ad</a>}
        </div>
      )}
    </div>
  );
}

