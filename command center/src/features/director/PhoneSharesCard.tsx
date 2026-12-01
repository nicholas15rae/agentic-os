import { ExternalLink, FileAudio, FileText, Image as ImageIcon, Smartphone, Video } from "lucide-react";
import { Card } from "@/components/ui";
import { cc, useCollection } from "@/lib/cc-api";
import { mb } from "@/features/share/share-route";
import { phoneShares, sharedKind, type SharedDoc } from "./phone-shares";

const ICON = { video: Video, image: ImageIcon, audio: FileAudio, file: FileText } as const;

/** How many to show before "and N more". */
const SHOW = 8;

/**
 * Section 27.1: the Director media bin's "From your phone" list. Media shared from the phone's share
 * sheet lands in Documents tagged for the Director; this lists it (newest first) with an Open link.
 * Read-only: nothing is moved, copied into the project or deleted from here.
 */
export function PhoneSharesCard() {
  const { items, loaded } = useCollection<SharedDoc>("documents");
  const shared = phoneShares(items);
  return (
    <Card title="From your phone" hint="Media you shared to Gabagoul from your phone for the Director. It waits in Documents; open one to look at it.">
      {!shared.length ? (
        <p className="flex items-center gap-2 fs-12 text-ink-3">
          <Smartphone size={13} /> {loaded ? "Nothing shared from your phone yet. On the phone: Share → Gabagoul → Director media." : "Loading…"}
        </p>
      ) : (
        <ul className="space-y-1" aria-label="Media shared from your phone">
          {shared.slice(0, SHOW).map((d) => {
            const I = ICON[sharedKind(d.mime)];
            const when = d._created ? new Date(d._created * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "";
            return (
              <li key={d.id} className="flex items-center gap-2 r-8 px-1.5 py-1 hover:bg-white/[0.03]">
                <I size={14} className="shrink-0 text-ink-3" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate fs-12 text-ink" title={d.title}>
                    {d.title || "Shared file"}
                  </span>
                  <span className="block fs-10 text-ink-3">{[when, d.size ? mb(d.size) : null].filter(Boolean).join(" · ")}</span>
                </span>
                <a href={cc.fileUrl(d.fileId!)} target="_blank" rel="noreferrer" className="inline-grid size-7 shrink-0 place-items-center rounded-full text-ink-3 hover:text-teal" aria-label={`Open ${d.title || "shared file"}`} title="Open">
                  <ExternalLink size={13} />
                </a>
              </li>
            );
          })}
          {shared.length > SHOW && <li className="px-1.5 fs-11 text-ink-3">and {shared.length - SHOW} more in Documents</li>}
        </ul>
      )}
    </Card>
  );
}
