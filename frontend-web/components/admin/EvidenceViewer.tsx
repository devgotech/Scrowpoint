"use client";

import React, { useState } from "react";
import { Camera, FileWarning, Film } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * EvidenceViewer Component (Phase 6 §1 - Arbitration Room)
 *
 * Requirements (5_screen_flows.md & 4_ui_system.md):
 * - Split-pane image & diagnostic report inspector for mediator rulings.
 * - Displays unboxing video clips, IMEI screenshots, battery health diagnostics.
 */

export interface EvidenceAsset {
  id: string;
  title: string;
  source: "buyer" | "seller" | "staff";
  type: "diagnostic" | "photo" | "waybill" | "video";
  url: string;
  notes: string;
  /** A video's poster image. */
  poster?: string;
  /** The file as uploaded, when url is a smaller copy. */
  originalUrl?: string;
  /** Set when the file can't be opened; says why. The rest still shows. */
  unavailableReason?: string;
}

/** Component sandbox only. */
export const SAMPLE_EVIDENCE: EvidenceAsset[] = [
  {
    id: "ev-1",
    title: "Buyer Unboxing Battery Diagnostic",
    source: "buyer",
    type: "diagnostic",
    url: "https://images.unsplash.com/photo-1598327105666-5b89351aff97?w=800&auto=format&fit=crop&q=80",
    notes: "Screenshot shows iOS Settings > Battery Health reporting 78% Maximum Capacity Service warning.",
  },
  {
    id: "ev-2",
    title: "Seller Pre-Shipment IMEI Proof",
    source: "seller",
    type: "photo",
    url: "https://images.unsplash.com/photo-1678685888221-cda773a3dcdb?w=800&auto=format&fit=crop&q=80",
    notes: "Photo of clean rear housing and box serial number PHN-APL-IP14PM.",
  },
  {
    id: "ev-3",
    title: "GIG Logistics Tamper-Seal Photo",
    source: "seller",
    type: "waybill",
    url: "https://images.unsplash.com/photo-1611186871348-b1ce696e52c9?w=800&auto=format&fit=crop&q=80",
    notes: "Signed courier handoff waybill with intact security seal.",
  },
];

export interface EvidenceViewerProps {
  evidence?: EvidenceAsset[];
  isLoading?: boolean;
  error?: string | null;
  className?: string;
}

export function EvidenceViewer({
  evidence,
  isLoading = false,
  error,
  className,
}: EvidenceViewerProps) {
  const assets = evidence ?? [];
  const [activeAssetId, setActiveAssetId] = useState<string>(assets[0]?.id || "");
  const activeAsset = assets.find((e) => e.id === activeAssetId) || assets[0];

  return (
    <div
      className={cn(
        "border border-ink-faint bg-surface flex flex-col h-[520px] overflow-hidden rounded-ui",
        className
      )}
    >
      {/* Header */}
      <div className="flex items-center justify-between p-4 border-b border-ink-faint bg-paper">
        <div className="flex items-center gap-2">
          <Camera className="h-4 w-4 text-ink" />
          <h4 className="font-primary text-xs font-bold text-ink tracking-[-0.02em]">
            Evidence ({assets.length})
          </h4>
        </div>
        <span className="label">
          Private files
        </span>
      </div>

      {/* Main preview: a black media stage in both themes (like a video player), so its text stays white. */}
      <div className="flex-1 bg-scrim relative flex items-center justify-center p-4 overflow-hidden">
        {isLoading ? (
          <p role="status" className="text-sm text-white/75">Loading private evidence...</p>
        ) : error ? (
          <p role="alert" className="max-w-sm text-center text-sm text-white/80">{error}</p>
        ) : !activeAsset ? (
          <p className="text-sm text-white/75">No evidence has been submitted for this dispute.</p>
        ) : activeAsset.unavailableReason ? (
          <div role="status" className="flex max-w-sm flex-col items-center gap-2 text-center text-white/80">
            <FileWarning className="h-6 w-6" aria-hidden="true" />
            <p className="text-sm font-semibold text-white">File unavailable</p>
            <p className="text-sm">{activeAsset.unavailableReason}</p>
          </div>
        ) : activeAsset.type === "video" ? (
          <video
            key={activeAsset.id}
            src={activeAsset.url}
            poster={activeAsset.poster}
            controls
            playsInline
            preload="metadata"
            className="max-h-full max-w-full"
          />
        ) : (
          <img
            src={activeAsset.url}
            alt={activeAsset.title}
            className="max-h-full max-w-full object-contain"
          />
        )}

        {activeAsset && !isLoading && !error && (
          <div className="absolute bottom-3 inset-x-3 bg-scrim/85 backdrop-blur-xs text-white p-2.5 text-xs font-secondary flex items-center justify-between gap-2">
            <div>
              <span className="font-primary font-bold text-xs block">
                {activeAsset.title}
              </span>
              <span className="text-meta text-white/75">
                {activeAsset.notes}
              </span>
              {activeAsset.originalUrl && (
                <a
                  href={activeAsset.originalUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="block text-meta text-trust underline mt-0.5"
                >
                  Open the original file
                </a>
              )}
            </div>
            <span className="font-mono text-caption uppercase font-bold px-2 py-0.5 bg-white/15 text-trust">
              {activeAsset.source} evidence
            </span>
          </div>
        )}
      </div>

      {/* Thumbnail Strip */}
      {assets.length > 0 && (
        <div className="p-3 bg-surface border-t border-ink-faint flex items-center gap-2 overflow-x-auto">
          {assets.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveAssetId(item.id)}
              className={cn(
                "h-16 w-20 border overflow-hidden shrink-0 relative transition-all duration-200 ease-out cursor-pointer",
                activeAssetId === item.id
                  ? "border-ink ring-2 ring-ink"
                  : "border-ink/15 opacity-75 hover:opacity-100"
              )}
            >
              {item.unavailableReason ? (
                <div className="h-full w-full flex items-center justify-center bg-paper text-ink-medium">
                  <FileWarning className="h-5 w-5" aria-label="File unavailable" />
                </div>
              ) : item.type === "video" ? (
                <div className="h-full w-full flex items-center justify-center bg-scrim text-white relative">
                  {item.poster && (
                    <img src={item.poster} alt="" className="absolute inset-0 h-full w-full object-cover opacity-80" />
                  )}
                  <Film className="h-5 w-5 relative" />
                </div>
              ) : (
                <img src={item.url} alt={item.title} className="h-full w-full object-cover" />
              )}
              <span className="absolute bottom-0 inset-x-0 bg-scrim/75 text-[8px] font-mono text-white text-center py-0.5 uppercase">
                {item.source}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default EvidenceViewer;
